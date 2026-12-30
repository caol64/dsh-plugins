import assert from "node:assert/strict";
import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { createSettingsOperations, SettingsError } from "../src/settings.mjs";
import { resolveScope } from "../src/config.mjs";
import { tokenCacheFile, writeCacheEntry } from "../src/cache.mjs";
import { createStore } from "../src/store.mjs";
import { makeKey, makeTempDir } from "./helpers.mjs";

async function fixture(t, { legacy = false, keyMode = 0o600 } = {}) {
    const root = await makeTempDir(t);
    const key = await makeKey(t, root);
    await chmod(key.privatePath, keyMode);
    const store = createStore({ dir: path.join(root, "store") });
    const config = {
        appId: "1",
        installationId: "2",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
        gitUserName: "",
        gitUserEmail: "",
    };
    if (legacy) await store.writeConfig(config);
    const operations = createSettingsOperations({
        store,
        getAppConfig: async () => config,
    });
    return { root, key, store, config, operations };
}

test("an empty store reports unconfigured and writable with its token cache", async (t) => {
    const { store } = await fixture(t);
    const operations = createSettingsOperations({ store });
    assert.deepEqual(await operations.settings(), {
        configured: false,
        writable: true,
        store: "plugin",
        location: store.directory,
        tokenCache: { directory: store.tokensDir, entries: [], errors: [] },
    });
});

test("the settings view includes cached token state without token values", async (t) => {
    const { store, config } = await fixture(t);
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
        getAppConfig: async () => config,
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

test("a readable legacy config is offered for one-time form prefill", async (t) => {
    const { store, config, operations } = await fixture(t, { legacy: true });
    const view = await operations.settings();
    assert.deepEqual(view.legacyConfig, config);
    assert.equal(view.configured, true);
});

test("a corrupt legacy config is reported without hiding the token cache", async (t) => {
    const { store, operations, config } = await fixture(t);
    await mkdir(store.directory, { recursive: true, mode: 0o700 });
    await writeFile(store.configFile, "{broken", { mode: 0o600 });
    const view = await operations.settings();
    assert.equal(view.configured, true);
    assert.equal(view.writable, true);
    assert.equal(typeof view.legacyError, "string");
    assert.equal(view.tokenCache.directory, store.tokensDir);
    assert.equal(typeof config.privateKeyPath, "string");
});

test("a missing private key file is reported as a warning", async (t) => {
    const { store, key, config } = await fixture(t);
    await writeFile(key.privatePath, await key.privateKeyPem, { mode: 0o600 });
    await import("node:fs/promises").then(({ rm }) => rm(key.privatePath));
    const operations = createSettingsOperations({ store, getAppConfig: async () => config });
    const view = await operations.settings();
    assert.equal(view.configured, true);
    assert.match(view.warnings.join(" "), /不存在/u);
});

test("a group/world-readable private key file produces a chmod warning", async (t) => {
    const { store, operations } = await fixture(t, { keyMode: 0o644 });
    const view = await operations.settings();
    assert.equal(view.configured, true);
    assert.match(view.warnings.join(" "), /chmod 600/u);
});

test("clear removes only cached tokens, not legacy config or the private key file", async (t) => {
    const { store, key, config } = await fixture(t, { legacy: true });
    const file = tokenCacheFile(store.tokensDir, { appConfig: config, scope: resolveScope({}) });
    await writeCacheEntry(file, {
        token: "cached",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        fetched_at: new Date().toISOString(),
        permissions: {},
        repository_selection: "all",
        repositories: [],
    });
    const operations = createSettingsOperations({ store, getAppConfig: async () => ({ privateKeyPath: key.privatePath }) });

    const view = await operations.clear();
    assert.equal(view.configured, true);
    assert.equal((await stat(key.privatePath)).isFile(), true);
    await assert.rejects(() => stat(file));
    assert.equal((await stat(store.configFile)).isFile(), true);
});

test("clearLegacy removes only the legacy config and keeps the token cache and private key", async (t) => {
    const { store, key, config } = await fixture(t, { legacy: true });
    const file = tokenCacheFile(store.tokensDir, { appConfig: config, scope: resolveScope({}) });
    await writeCacheEntry(file, {
        token: "cached",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        fetched_at: new Date().toISOString(),
        permissions: {},
        repository_selection: "all",
        repositories: [],
    });
    const operations = createSettingsOperations({ store, getAppConfig: async () => ({ privateKeyPath: key.privatePath }) });

    const view = await operations.clearLegacy();
    assert.equal(view.legacyConfig, undefined);
    assert.equal(view.configured, true);
    await assert.rejects(() => stat(store.configFile));
    assert.equal((await stat(file)).isFile(), true);
    assert.equal((await stat(key.privatePath)).isFile(), true);
});

test("without a store operations answer safely and reject writes with 503", async () => {
    const operations = createSettingsOperations({ store: undefined });
    assert.deepEqual(await operations.settings(), { configured: false, writable: false, store: false });
    for (const operation of ["clear", "clearLegacy"]) {
        await assert.rejects(
            () => operations[operation](),
            (error) => error instanceof SettingsError && error.status === 503 && error.code === "store-unavailable",
            operation,
        );
    }
});

test("clear and clearLegacy surface store failures with a stable code", async (t) => {
    const root = await makeTempDir(t);
    const warnings = [];
    const operations = createSettingsOperations({
        store: {
            directory: root,
            tokensDir: path.join(root, "tokens"),
            readConfig: async () => undefined,
            clearTokens: async () => {
                throw new Error("disk full");
            },
            clearLegacyConfig: async () => {
                throw new Error("permission denied");
            },
        },
        logger: { warn: (message) => warnings.push(message) },
    });
    for (const operation of ["clear", "clearLegacy"]) {
        await assert.rejects(
            () => operations[operation](),
            (error) => error instanceof SettingsError && error.status === 500 && error.code === "store-failed",
            operation,
        );
    }
    assert.match(warnings.join(" "), /disk full.*permission denied/u);
});
