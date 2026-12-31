import assert from "node:assert/strict";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { resolveScope } from "../src/config.mjs";
import {
    isCacheEntryValid,
    parseCacheEntry,
    readCacheEntry,
    readTokenCacheStatus,
    remainingSeconds,
    tokenCacheFile,
    writeCacheEntry,
} from "../src/cache.mjs";
import { createTokenManager, requestInstallationToken } from "../src/token.mjs";
import { createStore } from "../src/store.mjs";
import { makeKey, makeStoreWithConfig, makeTempDir } from "./helpers.mjs";

const NOW = 1_800_000_000_000;
const iso = (ms) => new Date(ms).toISOString();
const fakeResponse = (status, payload) => ({
    ok: status >= 200 && status < 300,
    status,
    async text() {
        return typeof payload === "string" ? payload : JSON.stringify(payload);
    },
});

test("tokenCacheFile is scope-specific and stays under tokens/", async () => {
    const scope = resolveScope({ repositories: ["owner/repo"], permissions: { contents: "read" } });
    const base = { appId: "1", installationId: "2", apiBase: "https://api.github.com" };
    const a = tokenCacheFile("/store/tokens", { appConfig: base, scope });
    const b = tokenCacheFile("/store/tokens", { appConfig: { ...base, appId: "9" }, scope });
    const c = tokenCacheFile("/store/tokens", {
        appConfig: base,
        scope: resolveScope({ repositories: ["owner/repo"], permissions: { contents: "write" } }),
    });
    assert.match(path.basename(a), /^token-[0-9a-f]{16}\.json$/u);
    assert.equal(path.dirname(a), "/store/tokens");
    assert.notEqual(a, b);
    assert.notEqual(a, c);
});

test("parseCacheEntry rejects malformed entries and normalizes optional fields", () => {
    const valid = {
        token: "t",
        expires_at: iso(NOW + 3_600_000),
        permissions: { contents: "read" },
        repository_selection: "selected",
        repositories: ["a/b"],
    };
    assert.deepEqual(parseCacheEntry(valid), {
        token: "t",
        expires_at: valid.expires_at,
        fetched_at: "",
        permissions: { contents: "read" },
        repository_selection: "selected",
        repositories: ["a/b"],
    });
    assert.throws(() => parseCacheEntry(null), /结构不正确/u);
    assert.throws(() => parseCacheEntry({ token: "", expires_at: iso(NOW) }), /缺少 token/u);
    assert.throws(() => parseCacheEntry({ token: "t", expires_at: "nope" }), /expires_at/u);
});

test("readCacheEntry and writeCacheEntry handle missing, valid, corrupt and atomic writes", async (t) => {
    const dir = await makeTempDir(t);
    const file = path.join(dir, "tokens", "token-x.json");
    assert.deepEqual(await readCacheEntry(file), { kind: "missing" });
    const entry = { token: "t", expires_at: iso(NOW + 3_600_000), fetched_at: iso(NOW), permissions: {}, repository_selection: "all", repositories: [] };
    await writeCacheEntry(file, entry);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await stat(path.dirname(file))).mode & 0o777, 0o700);
    assert.deepEqual(await readCacheEntry(file), { kind: "found", entry });
    await writeFile(file, "{bad", { mode: 0o600 });
    const invalid = await readCacheEntry(file);
    assert.equal(invalid.kind, "invalid");
    assert.equal(isCacheEntryValid(entry, { refreshBufferSeconds: 300, nowMs: NOW }), true);
    assert.equal(remainingSeconds(entry, NOW), 3600);
    assert.equal(isCacheEntryValid({ expires_at: iso(NOW + 100_000) }, { refreshBufferSeconds: 300, nowMs: NOW }), false);
});

test("requestInstallationToken sends the expected request and normalizes the response", async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push({ url, options });
        return fakeResponse(201, {
            token: "tok-1",
            expires_at: iso(NOW + 3_600_000),
            permissions: { contents: "write" },
            repository_selection: "selected",
        });
    };
    const appConfig = { appId: "1", installationId: "2", apiBase: "https://api.github.com" };
    const scope = resolveScope({ repositories: ["owner/repo"], permissions: { contents: "read", issues: "write" } });
    const entry = await requestInstallationToken({
        appConfig,
        scope,
        jwt: "jwt-1",
        fetchImpl,
        nowMs: NOW,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.github.com/app/installations/2/access_tokens");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(calls[0].options.headers.Authorization, "Bearer jwt-1");
    assert.equal(calls[0].options.headers.Accept, "application/vnd.github+json");
    assert.equal(calls[0].options.headers["X-GitHub-Api-Version"], "2022-11-28");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
        repositories: ["repo"],
        permissions: { contents: "read", issues: "write" },
    });
    assert.equal(entry.token, "tok-1");
    assert.equal(entry.fetched_at, iso(NOW));
    assert.deepEqual(entry.permissions, { contents: "write" });
    assert.equal(entry.repository_selection, "selected");
    assert.deepEqual(entry.repositories, ["owner/repo"]);
});

test("requestInstallationToken maps HTTP, network, timeout and malformed responses", async () => {
    const appConfig = { appId: "1", installationId: "2", apiBase: "https://api.github.com" };
    const scope = resolveScope({});
    const base = { appConfig, scope, jwt: "jwt" };
    for (const [status, hint] of [
        [401, /App ID.*私钥路径/u],
        [404, /Installation ID/u],
        [422, /repositories.*permissions/u],
    ]) {
        await assert.rejects(
            () => requestInstallationToken({ ...base, fetchImpl: async () => fakeResponse(status, { message: "oops" }) }),
            (error) => error.message.includes(`HTTP ${status}`) && hint.test(error.message) && error.message.includes("oops"),
        );
    }
    await assert.rejects(
        () => requestInstallationToken({ ...base, fetchImpl: async () => { throw new Error("boom"); } }),
        /请求 GitHub API 失败：boom/u,
    );
    await assert.rejects(
        () =>
            requestInstallationToken({
                ...base,
                timeoutMs: 10,
                fetchImpl: async (_url, options) =>
                    new Promise((_resolve, reject) => {
                        const timer = setTimeout(() => reject(new Error("timeout signal did not fire")), 1_000);
                        options.signal.addEventListener("abort", () => {
                            clearTimeout(timer);
                            reject(options.signal.reason);
                        }, { once: true });
                    }),
            }),
        /超时（10 ms）/u,
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
        () => requestInstallationToken({ ...base, signal: controller.signal, fetchImpl: async () => fakeResponse(200, {}) }),
        (error) => error.name === "AbortError",
    );
    await assert.rejects(
        () => requestInstallationToken({ ...base, fetchImpl: async () => fakeResponse(200, { token: "t" }) }),
        /缺少有效的 token 或 expires_at/u,
    );
});

test("token manager caches, refreshes with force, and cache summary never exposes the token", async (t) => {
    const { store, config } = await makeStoreWithConfig(t);
    let now = NOW;
    let calls = 0;
    const fetchImpl = async () => {
        calls += 1;
        return fakeResponse(201, {
            token: `tok-${calls}`,
            expires_at: iso(now + 3_600_000),
            permissions: { contents: "read" },
            repository_selection: "selected",
        });
    };
    const manager = createTokenManager({ store, fetchImpl, now: () => now });
    const scope = resolveScope({ repositories: ["owner/repo"], permissions: { contents: "read" } });

    const first = await manager.getToken({ appConfig: config, scope });
    assert.equal(first.token, "tok-1");
    assert.equal(calls, 1);
    const cacheFile = tokenCacheFile(store.tokensDir, { appConfig: config, scope });
    assert.equal((await stat(cacheFile)).mode & 0o777, 0o600);

    const second = await manager.getToken({ appConfig: config, scope });
    assert.equal(second.token, "tok-1");
    assert.equal(calls, 1);

    const forced = await manager.getToken({ appConfig: config, scope, force: true });
    assert.equal(forced.token, "tok-2");
    assert.equal(calls, 2);

    const summary = await readTokenCacheStatus(store.tokensDir, {
        refreshBufferSeconds: 300,
        nowMs: now,
    });
    assert.equal(summary.entries.length, 1);
    assert.equal(summary.entries[0].valid, true);
    assert.equal(summary.entries[0].permissions.contents, "read");
    assert.equal(JSON.stringify(summary).includes("tok-2"), false);

    now = NOW + 3_600_000 - 100_000;
    const refreshed = await manager.getToken({ appConfig: config, scope });
    assert.equal(refreshed.token, "tok-3");
    assert.equal(calls, 3);
});

test("token manager ignores corrupt caches and warns when the cache cannot be written", async (t) => {
    const { store, config } = await makeStoreWithConfig(t);
    const scope = resolveScope({});
    const cacheFile = tokenCacheFile(store.tokensDir, { appConfig: config, scope });
    await mkdir(path.dirname(cacheFile), { recursive: true, mode: 0o700 });
    await writeFile(cacheFile, "{broken", { mode: 0o600 });

    const fetchImpl = async () => fakeResponse(201, { token: "tok", expires_at: iso(NOW + 3_600_000) });
    const manager = createTokenManager({ store, fetchImpl, now: () => NOW });
    const entry = await manager.getToken({ appConfig: config, scope });
    assert.equal(entry.token, "tok");

    const summary = await readTokenCacheStatus(store.tokensDir, {
        refreshBufferSeconds: 300,
        nowMs: NOW,
    });
    assert.equal(summary.entries.length, 1);
    assert.equal(summary.entries[0].valid, true);

    // A tokens path that is a file makes the atomic cache write fail; the tool
    // must still return the freshly issued token and log the failure.
    const dir = await makeTempDir(t);
    const brokenStore = createStore({ dir });
    await mkdir(brokenStore.directory, { recursive: true, mode: 0o700 });
    await writeFile(brokenStore.tokensDir, "blocker", { mode: 0o600 });
    const warnings = [];
    const manager2 = createTokenManager({
        store: brokenStore,
        fetchImpl,
        logger: { warn: (message) => warnings.push(message) },
        now: () => NOW,
    });
    const entry2 = await manager2.getToken({ appConfig: config, scope });
    assert.equal(entry2.token, "tok");
    assert.match(warnings.join(" "), /token cache unavailable/u);

    await writeFile(cacheFile, "{broken", { mode: 0o600 });
    const corrupt = await readTokenCacheStatus(store.tokensDir, {
        refreshBufferSeconds: 300,
        nowMs: NOW,
    });
    assert.equal(corrupt.entries.length, 0);
    assert.equal(corrupt.errors.length, 1);
    assert.equal(typeof corrupt.errors[0].error, "string");
});

test("token manager shares one in-flight refresh between concurrent callers", async (t) => {
    const { store, config } = await makeStoreWithConfig(t);
    let calls = 0;
    let release;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    const fetchImpl = async () => {
        calls += 1;
        await gate;
        return fakeResponse(201, { token: "tok-shared", expires_at: iso(NOW + 3_600_000) });
    };
    const manager = createTokenManager({ store, fetchImpl, now: () => NOW });
    const scope = resolveScope({});
    const first = manager.getToken({ appConfig: config, scope });
    const second = manager.getToken({ appConfig: config, scope });
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.token, "tok-shared");
    assert.equal(b.token, "tok-shared");
    assert.equal(calls, 1);
});

test("aborting the last waiter aborts the shared fetch", async (t) => {
    const { store, config } = await makeStoreWithConfig(t);
    const controller = new AbortController();
    let observedSignal;
    const fetchImpl = async (_url, options) => {
        observedSignal = options.signal;
        await new Promise((_resolve, reject) => {
            options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
        });
    };
    const manager = createTokenManager({ store, fetchImpl, now: () => NOW });
    const pending = manager.getToken({ appConfig: config, scope: resolveScope({}), signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    await assert.rejects(() => pending, (error) => error.name === "AbortError");
    assert.equal(observedSignal.aborted, true);
});
