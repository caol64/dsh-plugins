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
        "apiTimeoutMs",
        "execTimeoutMs",
        "maxOutputChars",
        "refreshBufferSeconds",
        "storeDir",
    ]);
    assert.equal(plugin.DEFAULTS.execTimeoutMs, 120_000);
    assert.deepEqual(plugin.Config({}), plugin.DEFAULTS);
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
    plugin.apply(ctx, { storeDir: dir });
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
    plugin.apply(ctx, { storeDir: dir });
    assert.deepEqual(tools.map((tool) => tool.name), ["github_app_exec"]);
    assert.equal(record.injectedDeps.some((deps) => deps.includes("connection")), true);
});

test("apply rejects unknown config keys loudly", async (t) => {
    const dir = await makeTempDir(t);
    const { ctx } = fakeContext({ tools: [] });
    assert.throws(() => plugin.apply(ctx, { storeDir: dir, apiToken: "x" }), /unknown config key "apiToken"/u);
});

test("github_app_exec reports an unconfigured app with a settings hint", async (t) => {
    const dir = await makeTempDir(t);
    const tools = [];
    const { ctx } = fakeContext({ tools });
    plugin.apply(ctx, { storeDir: dir });
    const execTool = tools.find((tool) => tool.name === "github_app_exec");
    await assert.rejects(
        () => execTool.execute({ command: ["true"] }, { signal: undefined }),
        /尚未配置 GitHub App.*Settings → GitHub App/u,
    );
});

test("github_app_exec uses the stored settings and injects the token into the child", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const store = createStore({ dir: path.join(dir, "store") });
    await store.writeConfig({
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
        gitUserName: "my-app[bot]",
        gitUserEmail: "123+my-app[bot]@users.noreply.github.com",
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
        plugin.apply(ctx, { storeDir: store.directory });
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
            author: "my-app[bot]",
            email: "123+my-app[bot]@users.noreply.github.com",
            committer: "my-app[bot]",
            committerEmail: "123+my-app[bot]@users.noreply.github.com",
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
    plugin.apply(ctx, { storeDir: store.directory });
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

test("github_app_exec derives the App bot identity when git identity is left blank", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const store = createStore({ dir: path.join(dir, "store") });
    await store.writeConfig({
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
    });
    const tools = [];
    const { ctx } = fakeContext({ tools });
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url) => {
        const target = String(url);
        calls.push(target);
        if (target.includes("/users/")) {
            return {
                ok: true,
                status: 200,
                async text() {
                    return JSON.stringify({ id: 555, login: "my-app[bot]" });
                },
            };
        }
        return {
            ok: true,
            status: 201,
            async text() {
                return JSON.stringify({
                    token: "tok-auto",
                    expires_at: "2099-01-01T00:00:00Z",
                    permissions: { contents: "read" },
                    repository_selection: "all",
                });
            },
        };
    };
    const script = `
        process.stdout.write(JSON.stringify({
            author: process.env.GIT_AUTHOR_NAME,
            email: process.env.GIT_AUTHOR_EMAIL,
            committer: process.env.GIT_COMMITTER_NAME,
            committerEmail: process.env.GIT_COMMITTER_EMAIL,
        }));
    `;
    try {
        plugin.apply(ctx, { storeDir: store.directory });
        const tool = tools.find((entry) => entry.name === "github_app_exec");
        const args = { command: [process.execPath, "-e", script] };
        const first = await tool.execute(args, {});
        assert.equal(first.exit_code, 0);
        assert.deepEqual(JSON.parse(first.stdout), {
            author: "my-app[bot]",
            email: "555+my-app[bot]@users.noreply.github.com",
            committer: "my-app[bot]",
            committerEmail: "555+my-app[bot]@users.noreply.github.com",
        });
        assert.equal(calls.includes("https://api.github.com/users/my-app%5Bbot%5D"), true);
        assert.equal(calls.length, 2);

        const second = await tool.execute(args, {});
        assert.equal(second.exit_code, 0);
        assert.deepEqual(JSON.parse(second.stdout), JSON.parse(first.stdout));
        assert.equal(calls.length, 2, "bot user ID and token are both cached");
    } finally {
        globalThis.fetch = originalFetch;
    }
});
