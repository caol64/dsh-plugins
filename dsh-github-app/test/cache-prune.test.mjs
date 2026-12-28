import assert from "node:assert/strict";
import { mkdir, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { pruneExpiredTokenCache, tokenCacheFile, writeCacheEntry } from "../src/cache.mjs";
import { makeTempDir } from "./helpers.mjs";

function entry(overrides = {}) {
    return {
        token: "secret-token-value",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        fetched_at: new Date().toISOString(),
        permissions: { contents: "read" },
        repository_selection: "selected",
        repositories: ["owner/repo"],
        ...overrides,
    };
}

test("pruneExpiredTokenCache removes expired, invalid and stale temp files but keeps useful ones", async (t) => {
    const root = await makeTempDir(t);
    const tokensDir = path.join(root, "tokens");
    await mkdir(tokensDir, { recursive: true, mode: 0o700 });
    const now = Date.now();

    const validFile = tokenCacheFile(tokensDir, {
        appConfig: { appId: "1", installationId: "2", apiBase: "https://api.github.com" },
        scope: { repositories: [], permissions: {} },
    });
    await writeCacheEntry(validFile, entry());
    const needRefreshFile = path.join(tokensDir, "token-need-refresh.json");
    await writeCacheEntry(
        needRefreshFile,
        entry({ expires_at: new Date(now + 60_000).toISOString() }),
    );
    const expiredFile = path.join(tokensDir, "token-expired.json");
    await writeCacheEntry(expiredFile, entry({ expires_at: new Date(now - 1_000).toISOString() }));
    const invalidFile = path.join(tokensDir, "token-invalid.json");
    await writeFile(invalidFile, "{broken", { mode: 0o600 });

    const staleTempFile = path.join(tokensDir, ".token.1.stale.tmp");
    await writeFile(staleTempFile, "{\"token\":\"stale\"}", { mode: 0o600 });
    const old = new Date(now - 11 * 60_000);
    await utimes(staleTempFile, old, old);
    const freshTempFile = path.join(tokensDir, ".token.2.fresh.tmp");
    await writeFile(freshTempFile, "{\"token\":\"fresh\"}", { mode: 0o600 });
    const unrelated = path.join(tokensDir, "notes.txt");
    await writeFile(unrelated, "keep me", { mode: 0o600 });
    const unrelatedDirectory = path.join(tokensDir, "token-directory.json");
    await mkdir(unrelatedDirectory, { mode: 0o700 });

    const result = await pruneExpiredTokenCache(tokensDir, { nowMs: now });
    assert.deepEqual(
        result.removed
            .map((item) => [item.file, item.reason])
            .sort((a, b) => a[0].localeCompare(b[0])),
        [
            [".token.1.stale.tmp", "stale-temp"],
            ["token-expired.json", "expired"],
            ["token-invalid.json", "invalid"],
        ],
    );
    assert.deepEqual(result.errors, []);
    assert.equal(JSON.stringify(result).includes("secret-token-value"), false);

    assert.equal((await stat(validFile)).isFile(), true);
    assert.equal((await stat(needRefreshFile)).isFile(), true);
    assert.equal((await stat(freshTempFile)).isFile(), true);
    assert.equal((await stat(unrelated)).isFile(), true);
    assert.equal((await stat(unrelatedDirectory)).isDirectory(), true);
    await assert.rejects(() => stat(expiredFile));
    await assert.rejects(() => stat(invalidFile));
    await assert.rejects(() => stat(staleTempFile));
});

test("pruneExpiredTokenCache tolerates a missing cache directory", async (t) => {
    const root = await makeTempDir(t);
    assert.deepEqual(await pruneExpiredTokenCache(path.join(root, "missing")), {
        removed: [],
        errors: [],
    });
});

test("pruneExpiredTokenCache reports unreadable cache locations without throwing", async (t) => {
    const root = await makeTempDir(t);
    const blocker = path.join(root, "tokens");
    await writeFile(blocker, "not a directory", { mode: 0o600 });
    const result = await pruneExpiredTokenCache(blocker);
    assert.deepEqual(result.removed, []);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].error, /无法读取令牌缓存目录/u);
});
