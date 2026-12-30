import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import * as plugin from "../index.mjs";
import { tokenCacheFile, writeCacheEntry } from "../src/cache.mjs";
import { createStore } from "../src/store.mjs";
import { makeKey, makeTempDir, fakeContext } from "./helpers.mjs";

test("the plugin declares only the tools service and the github_app_exec tool", () => {
    assert.equal(plugin.name, "github-app");
    assert.deepEqual(plugin.inject, ["tools"]);
    assert.deepEqual(Object.keys(plugin.DEFAULTS).sort(), [
        "apiBase",
        "apiTimeoutMs",
        "appId",
        "execTimeoutMs",
        "gitUserEmail",
        "gitUserName",
        "installationId",
        "maxOutputChars",
        "privateKeyPath",
        "refreshBufferSeconds",
        "storeDir",
    ]);
    assert.equal(plugin.DEFAULTS.execTimeoutMs, 120_000);
    const config = plugin.Config({});
    assert.equal(config.storeDir, plugin.DEFAULTS.storeDir);
    assert.equal(config.refreshBufferSeconds, 300);
    assert.equal(config.apiTimeoutMs, 20_000);
    assert.equal(config.execTimeoutMs, 120_000);
    assert.equal(config.maxOutputChars, 64_000);
    assert.equal(config.appId.get(), "");
    assert.equal(config.installationId.get(), "");
    assert.equal(config.privateKeyPath.get(), "");
    assert.equal(config.apiBase.get(), "");
    assert.equal(config.gitUserName.get(), "");
    assert.equal(config.gitUserEmail.get(), "");
    for (const field of ["appId", "installationId", "privateKeyPath", "apiBase", "gitUserName", "gitUserEmail"]) {
        assert.equal(plugin.Config.dict[field].meta.volatile, true, `${field} must be a live settings field`);
    }
});

test("Config rejects invalid numeric values", () => {
    assert.throws(() => plugin.Config({ refreshBufferSeconds: -1 }), /refreshBufferSeconds/u);
    assert.throws(() => plugin.Config({ apiTimeoutMs: 0 }), /apiTimeoutMs/u);
    assert.throws(() => plugin.Config({ execTimeoutMs: 0 }), /execTimeoutMs/u);
    assert.throws(() => plugin.Config({ maxOutputChars: 1.5 }), /maxOutputChars/u);
});

test("apply registers exactly the github_app_exec tool and mounts the settings route", async (t) => {
    const dir = await makeTempDir(t);
    const tools = [];
    const routes = [];
    const { ctx, record } = fakeContext({
        tools,
        services: {
            connection: {
                fetch: {
                    register: (options) => {
                        routes.push(options);
                        return () => {};
                    },
                },
            },
        },
    });
    plugin.apply(ctx, plugin.Config({ storeDir: dir }));
    assert.deepEqual(tools.map((tool) => tool.name), ["github_app_exec"]);
    assert.equal(tools[0].presentCall({ command: ["gh", "pr", "list"] }).kind, "execute");
    assert.equal(routes.length, 1);
    assert.equal(routes[0].path, "/api/dsh-github-app/settings");
    assert.deepEqual(routes[0].methods, ["POST"]);
    assert.equal(routes[0].requestBody, "buffered");
    assert.equal(record.injectedDeps.some((deps) => deps.includes("connection")), true);

    const response = await routes[0].fetch({ text: async () => '{"op":"settings"}' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.store, "plugin");
    assert.equal(body.configured, false);
    assert.equal(body.location, dir);
    assert.deepEqual(body.tokenCache, {
        directory: path.join(dir, "tokens"),
        entries: [],
        errors: [],
    });
});

test("apply still registers the tool without a web connection carrier", async (t) => {
    const dir = await makeTempDir(t);
    const tools = [];
    const { ctx, record } = fakeContext({ tools });
    plugin.apply(ctx, plugin.Config({ storeDir: dir }));
    assert.deepEqual(tools.map((tool) => tool.name), ["github_app_exec"]);
    assert.equal(record.injectedDeps.some((deps) => deps.includes("connection")), true);
});

test("apply rejects unknown config keys loudly", async (t) => {
    const dir = await makeTempDir(t);
    const { ctx } = fakeContext({ tools: [] });
    assert.throws(
        () => plugin.apply(ctx, plugin.Config({ storeDir: dir, apiToken: "x" })),
        /unknown config key "apiToken"/u,
    );
});

test("github_app_exec reports an unconfigured app with a settings hint", async (t) => {
    const dir = await makeTempDir(t);
    const tools = [];
    const { ctx } = fakeContext({ tools });
    plugin.apply(ctx, plugin.Config({ storeDir: dir }));
    const execTool = tools.find((tool) => tool.name === "github_app_exec");
    await assert.rejects(
        () => execTool.execute({ command: ["true"] }, { signal: undefined }),
        /尚未配置 GitHub App.*Plugins → GitHub App → Settings/u,
    );
});

test("github_app_exec uses the stored settings and injects the token into the child", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const store = createStore({ dir: path.join(dir, "store") });
    await store.writeConfig({
        appId: "1",
        installationId: "2",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
        gitUserName: "Lei",
        gitUserEmail: "lei@example.com",
    });
    const tools = [];
    const { ctx } = fakeContext({ tools });
    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    globalThis.fetch = async (url) => {
        requestedUrl = String(url);
        return {
            ok: true,
            status: 201,
            async text() {
                return JSON.stringify({
                    token: "tok-from-plugin",
                    expires_at: "2099-01-01T00:00:00Z",
                    permissions: { contents: "read" },
                    repository_selection: "all",
                });
            },
        };
    };
    try {
        plugin.apply(ctx, plugin.Config({ storeDir: store.directory }));
        const tool = tools.find((entry) => entry.name === "github_app_exec");
        const script = `
            process.stdout.write(JSON.stringify({
                token: process.env.GH_TOKEN,
                author: process.env.GIT_AUTHOR_NAME,
                email: process.env.GIT_AUTHOR_EMAIL,
                committer: process.env.GIT_COMMITTER_NAME,
                committerEmail: process.env.GIT_COMMITTER_EMAIL,
            }));
        `;
        const value = await tool.execute(
            {
                command: [process.execPath, "-e", script],
                repositories: ["owner/repo"],
                permissions: { contents: "read" },
            },
            {},
        );
        assert.equal(value.exit_code, 0);
        assert.deepEqual(JSON.parse(value.stdout), {
            token: "tok-from-plugin",
            author: "Lei",
            email: "lei@example.com",
            committer: "Lei",
            committerEmail: "lei@example.com",
        });
        assert.equal(requestedUrl, "https://api.github.com/app/installations/2/access_tokens");
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("apply sweeps expired token cache files on startup", async (t) => {
    const dir = await makeTempDir(t);
    const store = createStore({ dir: path.join(dir, "store") });
    const file = tokenCacheFile(store.tokensDir, {
        appConfig: { appId: "1", installationId: "2", apiBase: "https://api.github.com" },
        scope: { repositories: [], permissions: {} },
    });
    await writeCacheEntry(file, {
        token: "expired-secret",
        expires_at: new Date(Date.now() - 60_000).toISOString(),
        fetched_at: new Date(Date.now() - 3_700_000).toISOString(),
        permissions: {},
        repository_selection: "all",
        repositories: [],
    });

    const tools = [];
    const { ctx, record } = fakeContext({ tools });
    plugin.apply(ctx, plugin.Config({ storeDir: store.directory }));
    try {
        const deadline = Date.now() + 2_000;
        let removed = false;
        while (Date.now() < deadline) {
            try {
                await stat(file);
                await new Promise((resolve) => setTimeout(resolve, 20));
            } catch {
                removed = true;
                break;
            }
        }
        assert.equal(removed, true, "startup sweep should remove expired cache files");
        assert.ok(record.effects.length > 0, "periodic sweep should register an effect cleanup");
    } finally {
        for (const dispose of record.effects) {
            if (typeof dispose === "function") dispose();
            else if (dispose && typeof dispose.dispose === "function") dispose.dispose();
        }
    }
});
