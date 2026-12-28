import assert from "node:assert/strict";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { createSettingsOperations, SettingsError } from "../src/settings.mjs";
import { resolveScope } from "../src/config.mjs";
import { tokenCacheFile, writeCacheEntry } from "../src/cache.mjs";
import { createStore } from "../src/store.mjs";
import { makeKey, makeTempDir } from "./helpers.mjs";

async function fixture(t) {
    const root = await makeTempDir(t);
    const key = await makeKey(t, root);
    const store = createStore({ dir: path.join(root, "store") });
    return { root, key, store, operations: createSettingsOperations({ store, env: { HOME: root } }) };
}

test("an empty store reports unconfigured and writable", async (t) => {
    const { store, operations } = await fixture(t);
    assert.deepEqual(await operations.settings(), {
        configured: false,
        writable: true,
        store: "plugin",
        location: store.directory,
        tokenCache: { directory: store.tokensDir, entries: [], errors: [] },
    });
});

test("the settings view includes cached token state without token values", async (t) => {
    const { root, key, store } = await fixture(t);
    const config = {
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
    };
    await store.writeConfig(config);
    const now = 1_800_000_000_000;
    const scope = resolveScope({ repositories: ["owner/repo"], permissions: { contents: "read" } });
    const file = tokenCacheFile(store.tokensDir, { appConfig: config, scope });
    await writeCacheEntry(file, {
        token: "secret-token-value",
        expires_at: new Date(now + 3_600_000).toISOString(),
        fetched_at: new Date(now).toISOString(),
        permissions: { contents: "read" },
        repository_selection: "selected",
        repositories: ["owner/repo"],
    });
    const expiredFile = tokenCacheFile(store.tokensDir, {
        appConfig: config,
        scope: resolveScope({ repositories: ["old/repo"] }),
    });
    await writeCacheEntry(expiredFile, {
        token: "expired-secret",
        expires_at: new Date(now - 60_000).toISOString(),
        fetched_at: new Date(now - 3_700_000).toISOString(),
        permissions: { contents: "read" },
        repository_selection: "selected",
        repositories: ["old/repo"],
    });
    const brokenFile = path.join(store.tokensDir, "token-broken.json");
    await mkdir(store.tokensDir, { recursive: true, mode: 0o700 });
    await writeFile(brokenFile, "{bad", { mode: 0o600 });

    const operations = createSettingsOperations({
        store,
        env: { HOME: root },
        refreshBufferSeconds: 300,
        now: () => now,
    });
    const view = await operations.settings();
    assert.equal(view.configured, true);
    assert.equal(JSON.stringify(view).includes("secret-token-value"), false);
    assert.equal(JSON.stringify(view).includes("expired-secret"), false);
    assert.equal(view.tokenCache.directory, store.tokensDir);
    assert.equal(view.tokenCache.entries.length, 1);
    const entry = view.tokenCache.entries[0];
    assert.equal(entry.file, path.basename(file));
    assert.equal(entry.valid, true);
    assert.equal(entry.remainingSeconds, 3600);
    assert.deepEqual(entry.repositories, ["owner/repo"]);
    assert.deepEqual(entry.permissions, { contents: "read" });
    assert.equal(entry.repositorySelection, "selected");
    assert.equal(typeof entry.expiresAt, "string");
    assert.equal(entry.token, undefined);
    assert.deepEqual(view.tokenCache.errors, []);
    await assert.rejects(() => stat(expiredFile));
    await assert.rejects(() => stat(brokenFile));
    assert.equal((await stat(file)).isFile(), true);
});

test("save validates and writes settings, and the view never contains the private key contents", async (t) => {
    const { key, store, operations } = await fixture(t);
    const view = await operations.save({
        appId: " 123 ",
        installationId: " 456 ",
        appName: " my-app ",
        privateKeyPath: "~/private-key.pem",
        apiBase: "",
        gitUserName: " my-app[bot] ",
        gitUserEmail: " 123+my-app[bot]@users.noreply.github.com ",
    });
    assert.equal(view.configured, true);
    assert.equal(view.appId, "123");
    assert.equal(view.installationId, "456");
    assert.equal(view.appName, "my-app");
    assert.equal(view.privateKeyPath, key.privatePath);
    assert.equal(view.apiBase, "https://api.github.com");
    assert.equal(view.gitUserName, "my-app[bot]");
    assert.equal(view.gitUserEmail, "123+my-app[bot]@users.noreply.github.com");
    assert.equal(view.location, store.directory);
    assert.equal(JSON.stringify(view).includes(key.privateKeyPem), false);

    const document = JSON.parse(await readFile(store.configFile, "utf8"));
    assert.equal(document.privateKeyPath, key.privatePath);
    assert.equal(document.gitUserName, "my-app[bot]");
    assert.equal(document.gitUserEmail, "123+my-app[bot]@users.noreply.github.com");
    assert.equal(JSON.stringify(document).includes("PRIVATE KEY"), false);
    assert.deepEqual(await operations.settings(), view);
});

test("save rejects invalid fields and missing or unreadable private key paths", async (t) => {
    const { key, operations } = await fixture(t);
    await assert.rejects(
        () => operations.save({ appId: "x", installationId: "2", appName: "my-app", privateKeyPath: key.privatePath }),
        (error) => error instanceof SettingsError && error.status === 400 && /APP_ID/u.test(error.message),
    );
    await assert.rejects(
        () => operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: key.privatePath, unknown: 1 }),
        (error) => error.status === 400 && /未知的设置字段/u.test(error.message),
    );
    await assert.rejects(
        () => operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: key.privatePath, apiBase: "ftp://x" }),
        (error) => error.status === 400 && /只支持 http/u.test(error.message),
    );
    await assert.rejects(
        () => operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: path.join(key.privatePath, "missing") }),
        (error) => error.status === 400 && /不存在/u.test(error.message),
    );
    await assert.rejects(
        () => operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: path.dirname(key.privatePath) }),
        (error) => error.status === 400 && /不是文件/u.test(error.message),
    );
    await assert.rejects(
        () =>
            operations.save({
                appId: "1",
                installationId: "2",
                appName: "my-app",
                privateKeyPath: key.privatePath,
                gitUserName: "only-name",
            }),
        (error) => error.status === 400 && /同时填写/u.test(error.message),
    );
});

test("save returns a warning when the private key file is group/world readable", async (t) => {
    const { key, operations } = await fixture(t);
    await chmod(key.privatePath, 0o644);
    const view = await operations.save({
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: key.privatePath,
    });
    assert.equal(view.configured, true);
    assert.ok(Array.isArray(view.warnings));
    assert.match(view.warnings.join(" "), /chmod 600/u);
});

test("save failures are surfaced with a store error status", async (t) => {
    const root = await makeTempDir(t);
    const key = await makeKey(t, root);
    const warnings = [];
    const operations = createSettingsOperations({
        store: {
            directory: root,
            describe: async () => ({ configured: false, writable: true, location: root }),
            writeConfig: async () => {
                throw new Error("disk full");
            },
            clear: async () => {},
            readConfig: async () => undefined,
        },
        env: { HOME: root },
        logger: { warn: (message) => warnings.push(message) },
    });
    await assert.rejects(
        () => operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: key.privatePath }),
        (error) =>
            error instanceof SettingsError &&
            error.status === 500 &&
            error.code === "store-failed" &&
            /disk full/u.test(error.message),
    );
    assert.match(warnings.join(" "), /disk full/u);
});

test("a corrupt store is reported as failed instead of unconfigured", async (t) => {
    const { store, operations } = await fixture(t);
    await mkdir(store.directory, { recursive: true, mode: 0o700 });
    await writeFile(store.configFile, "{broken", { mode: 0o600 });
    const view = await operations.settings();
    assert.equal(view.failed, true);
    assert.equal(view.configured, false);
    assert.equal(typeof view.error, "string");
});

test("a configured store with a missing key file reports a warning", async (t) => {
    const { store, operations, key } = await fixture(t);
    await store.writeConfig({
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
    });
    await rm(key.privatePath);
    const view = await operations.settings();
    assert.equal(view.configured, true);
    assert.match(view.warnings.join(" "), /不存在/u);
});

test("clear removes settings and cached tokens but keeps the private key file", async (t) => {
    const { key, store, operations } = await fixture(t);
    await operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: key.privatePath });
    await mkdir(store.tokensDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(store.tokensDir, "token-x.json"), "{}", { mode: 0o600 });

    const view = await operations.clear();
    assert.equal(view.configured, false);
    assert.equal((await stat(key.privatePath)).isFile(), true);
    await assert.rejects(() => stat(path.join(store.tokensDir, "token-x.json")));
});

test("without a store operations answer safely and reject writes with 503", async (t) => {
    const root = await makeTempDir(t);
    const key = await makeKey(t, root);
    const operations = createSettingsOperations({ store: undefined, env: { HOME: root } });
    assert.deepEqual(await operations.settings(), { configured: false, writable: false, store: false });
    await assert.rejects(
        () => operations.save({ appId: "1", installationId: "2", appName: "my-app", privateKeyPath: key.privatePath }),
        (error) => error.status === 503 && error.code === "store-unavailable",
    );
    await assert.rejects(
        () => operations.clear(),
        (error) => error.status === 503 && error.code === "store-unavailable",
    );
});

test("a legacy config without appName still loads with a warning", async (t) => {
    const { store, operations, key } = await fixture(t);
    await store.writeConfig({
        appId: "1",
        installationId: "2",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
    });
    const view = await operations.settings();
    assert.equal(view.configured, true);
    assert.equal(view.appName, "");
    assert.match(view.warnings.join(" "), /App name.*未填写/u);
});
