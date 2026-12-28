/**
 * Scoped installation-token cache inside the plugin's own store.
 *
 * Entries live beside `config.json` in `<storeDir>/tokens/token-<hash>.json`.
 * The cache key covers app, installation, API base, repositories and
 * permissions, so different scopes never share a token. Files are `0600` in a
 * `0700` directory and written atomically, matching `config.json`'s rules.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const STALE_TEMP_MS = 10 * 60_000;

/**
 * Path of the cache file for one token scope.
 * @param {string} tokensDir - the plugin store's `tokens/` directory.
 * @param {{ appConfig: { appId: string, installationId: string, apiBase: string },
 *   scope: { repositories: string[], permissions: Record<string, string> } }} options - token scope.
 * @returns {string} absolute cache file path.
 */
export function tokenCacheFile(tokensDir, { appConfig, scope }) {
    const canonical = {
        app_id: appConfig.appId,
        installation_id: appConfig.installationId,
        api_base: appConfig.apiBase,
        repositories: scope.repositories,
        permissions: scope.permissions,
    };
    const digest = createHash("sha256")
        .update(JSON.stringify(canonical))
        .digest("hex")
        .slice(0, 16);
    return path.join(tokensDir, `token-${digest}.json`);
}

/**
 * Validate a parsed cache entry.
 * @param {unknown} document - parsed JSON.
 * @returns {object} normalized entry.
 * @throws {Error} when the cache file is corrupt.
 */
export function parseCacheEntry(document) {
    if (document === null || typeof document !== "object" || Array.isArray(document)) {
        throw new Error("缓存文件结构不正确");
    }
    if (typeof document.token !== "string" || document.token.trim() === "") {
        throw new Error("缓存文件缺少 token");
    }
    if (typeof document.expires_at !== "string" || !Number.isFinite(Date.parse(document.expires_at))) {
        throw new Error("缓存文件的 expires_at 无效");
    }
    const permissions =
        document.permissions !== null &&
        typeof document.permissions === "object" &&
        !Array.isArray(document.permissions)
            ? document.permissions
            : {};
    const repositories = Array.isArray(document.repositories)
        ? document.repositories.filter((item) => typeof item === "string")
        : [];
    return {
        token: document.token,
        expires_at: document.expires_at,
        fetched_at: typeof document.fetched_at === "string" ? document.fetched_at : "",
        permissions,
        repository_selection: typeof document.repository_selection === "string" ? document.repository_selection : "",
        repositories,
    };
}

/**
 * Read one cache file without throwing for missing or corrupt entries.
 * @param {string} file - cache file path.
 * @returns {Promise<{ kind: "missing" } | { kind: "found", entry: object } | { kind: "invalid", error: string }>} outcome.
 */
export async function readCacheEntry(file) {
    let text;
    try {
        text = await readFile(file, "utf8");
    } catch (error) {
        if (error?.code === "ENOENT") return { kind: "missing" };
        return { kind: "invalid", error: `读取缓存失败：${error?.message ?? String(error)}` };
    }
    let document;
    try {
        document = JSON.parse(text);
    } catch (error) {
        return { kind: "invalid", error: `缓存文件不是合法的 JSON：${error?.message ?? String(error)}` };
    }
    try {
        return { kind: "found", entry: parseCacheEntry(document) };
    } catch (error) {
        return { kind: "invalid", error: error?.message ?? String(error) };
    }
}

/**
 * Seconds until the cached token expires (negative once expired).
 * @param {{ expires_at: string }} entry - cache entry.
 * @param {number} [nowMs] - current time in milliseconds.
 * @returns {number} remaining seconds.
 */
export function remainingSeconds(entry, nowMs = Date.now()) {
    return Math.floor((Date.parse(entry.expires_at) - nowMs) / 1000);
}

/**
 * Whether a cached token is still valid with the configured refresh buffer.
 * @param {{ expires_at: string }} entry - cache entry.
 * @param {{ refreshBufferSeconds?: number, nowMs?: number }} [options] - validity settings.
 * @returns {boolean} true while more than the buffer remains.
 */
export function isCacheEntryValid(entry, { refreshBufferSeconds = 300, nowMs = Date.now() } = {}) {
    return remainingSeconds(entry, nowMs) > refreshBufferSeconds;
}

/**
 * Atomically write one cache entry (directory `0700`, file `0600`).
 * @param {string} file - cache file path.
 * @param {object} entry - cache entry.
 * @returns {Promise<void>} resolves after rename.
 */
export async function writeCacheEntry(file, entry) {
    const directory = path.dirname(file);
    await mkdir(directory, { recursive: true, mode: DIR_MODE });
    await chmod(directory, DIR_MODE);
    const temporary = path.join(directory, `.token.${process.pid}.${randomUUID()}.tmp`);
    try {
        await writeFile(temporary, `${JSON.stringify(entry, null, 2)}\n`, {
            encoding: "utf8",
            mode: FILE_MODE,
            flag: "wx",
        });
        await chmod(temporary, FILE_MODE);
        await rename(temporary, file);
    } finally {
        await rm(temporary, { force: true }).catch(() => {});
    }
}

/**
 * Summarize every cached installation token for the settings page. The summary
 * never contains token values — only scope, expiry and validity.
 * @param {string} tokensDir - the plugin store's `tokens/` directory.
 * @param {{ refreshBufferSeconds?: number, nowMs?: number }} [options] - validity settings.
 * @returns {Promise<{ directory: string, entries: Array<{ file: string, repositories: string[],
 *   permissions: Record<string, unknown>, repositorySelection: string, expiresAt: string,
 *   fetchedAt: string, remainingSeconds: number, valid: boolean }>,
 *   errors: Array<{ file: string, error: string }> }>} cache status summary.
 */
export async function readTokenCacheStatus(tokensDir, { refreshBufferSeconds = 300, nowMs = Date.now() } = {}) {
    let names;
    try {
        names = await readdir(tokensDir);
    } catch (error) {
        if (error?.code === "ENOENT") return { directory: tokensDir, entries: [], errors: [] };
        return {
            directory: tokensDir,
            entries: [],
            errors: [{ file: tokensDir, error: `无法读取令牌缓存目录：${error?.message ?? String(error)}` }],
        };
    }
    const entries = [];
    const errors = [];
    for (const name of names.filter((item) => /^token-.*\.json$/u.test(item)).sort()) {
        const file = path.join(tokensDir, name);
        const read = await readCacheEntry(file);
        if (read.kind === "found") {
            const remaining = remainingSeconds(read.entry, nowMs);
            entries.push({
                file: name,
                repositories: read.entry.repositories,
                permissions: read.entry.permissions,
                repositorySelection: read.entry.repository_selection,
                expiresAt: read.entry.expires_at,
                fetchedAt: read.entry.fetched_at,
                remainingSeconds: Math.max(0, remaining),
                valid: remaining > refreshBufferSeconds,
            });
        } else if (read.kind === "invalid") {
            errors.push({ file: name, error: read.error });
        }
    }
    entries.sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt));
    return { directory: tokensDir, entries, errors };
}


/**
 * Remove one cache file only if it still has the same identity/metadata seen
 * before reading, so a concurrent refresh that atomically replaced the file is
 * never deleted by mistake.
 * @param {string} file - path to remove.
 * @param {import("node:fs").Stats} expected - stat captured before the read.
 * @returns {Promise<boolean>} true when the file was removed.
 */
async function removeIfUnchanged(file, expected) {
    let current;
    try {
        current = await stat(file);
    } catch (error) {
        if (error?.code === "ENOENT") return false;
        throw error;
    }
    if (
        current.ino !== expected.ino ||
        current.mtimeMs !== expected.mtimeMs ||
        current.size !== expected.size
    ) {
        return false;
    }
    await rm(file, { force: true });
    return true;
}

/**
 * Remove expired install-token cache files, corrupt cache files and stale
 * atomic-write temp files from `tokens/`. Valid cache entries and unrelated
 * files are left untouched. Never logs or returns token values.
 * @param {string} tokensDir - the plugin store's `tokens/` directory.
 * @param {{ nowMs?: number }} [options] - current time in milliseconds.
 * @returns {Promise<{ removed: Array<{ file: string, reason: string }>,
 *   errors: Array<{ file: string, error: string }> }>} cleanup result.
 */
export async function pruneExpiredTokenCache(tokensDir, { nowMs = Date.now() } = {}) {
    const removed = [];
    const errors = [];
    let names;
    try {
        names = await readdir(tokensDir);
    } catch (error) {
        if (error?.code === "ENOENT") return { removed, errors };
        errors.push({ file: tokensDir, error: `无法读取令牌缓存目录：${error?.message ?? String(error)}` });
        return { removed, errors };
    }

    for (const name of names.sort()) {
        const file = path.join(tokensDir, name);
        try {
            let before;
            try {
                before = await stat(file);
            } catch (error) {
                if (error?.code === "ENOENT") continue;
                throw error;
            }
            if (!before.isFile()) continue;

            if (/^\.token\..+\.tmp$/u.test(name)) {
                if (nowMs - before.mtimeMs <= STALE_TEMP_MS) continue;
                if (await removeIfUnchanged(file, before)) {
                    removed.push({ file: name, reason: "stale-temp" });
                }
                continue;
            }
            if (!/^token-.*\.json$/u.test(name)) continue;

            let text;
            try {
                text = await readFile(file, "utf8");
            } catch (error) {
                if (error?.code === "ENOENT") continue;
                throw error;
            }
            let reason;
            try {
                const entry = parseCacheEntry(JSON.parse(text));
                if (Date.parse(entry.expires_at) <= nowMs) reason = "expired";
            } catch {
                reason = "invalid";
            }
            if (!reason) continue;
            if (await removeIfUnchanged(file, before)) {
                removed.push({ file: name, reason });
            }
        } catch (error) {
            errors.push({ file: name, error: error?.message ?? String(error) });
        }
    }
    return { removed, errors };
}
