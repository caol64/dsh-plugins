/**
 * GitHub App installation-token lifecycle: cache lookup, single-flight refresh
 * and the GitHub API call. Tokens are handed only to the exec command's temp
 * files/environment and cached in the plugin store; they never appear in the
 * model-visible output or settings view.
 */
import { createAppJwt } from "./jwt.mjs";
import {
    isCacheEntryValid,
    readCacheEntry,
    tokenCacheFile,
    writeCacheEntry,
} from "./cache.mjs";

/** Headers GitHub expects on API requests. */
const API_HEADERS = Object.freeze({
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "dsh-github-app",
});

/** User-facing hints for the common HTTP failures from the token endpoint. */
function httpHint(status) {
    if (status === 401) {
        return "（检查 Plugins → GitHub App → Settings 里的 App ID、私钥路径，以及系统时间是否准确）";
    }
    if (status === 404) return "（检查 Installation ID 是否存在，并确认 App 仍安装在该账号下）";
    if (status === 422) return "（检查 repositories 是否已授权给该 App，以及 permissions 是否超出 App 的授权上限）";
    return "";
}

/**
 * Request one installation access token from GitHub.
 * @param {{ appConfig: { appId: string, installationId: string, apiBase: string },
 *   scope: { repositories: string[], apiRepositories: string[], permissions: Record<string, string> },
 *   jwt: string,
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   nowMs?: number }} options - request inputs.
 * @returns {Promise<object>} normalized cache entry.
 */
export async function requestInstallationToken({
    appConfig,
    scope,
    jwt,
    signal,
    timeoutMs = 20_000,
    fetchImpl = globalThis.fetch,
    nowMs = Date.now(),
}) {
    if (typeof fetchImpl !== "function") throw new Error("当前 Node 运行时不支持 fetch，无法请求 GitHub API。");
    const url = `${appConfig.apiBase.replace(/\/+$/u, "")}/app/installations/${appConfig.installationId}/access_tokens`;
    const body = {};
    if (scope.apiRepositories.length > 0) body.repositories = scope.apiRepositories;
    if (Object.keys(scope.permissions).length > 0) body.permissions = scope.permissions;

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");

    let response;
    try {
        response = await fetchImpl(url, {
            method: "POST",
            headers: { ...API_HEADERS, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: combinedSignal,
        });
    } catch (error) {
        if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");
        if (timeoutSignal.aborted) throw new Error(`请求 GitHub API 超时（${timeoutMs} ms）：${url}`);
        throw new Error(`请求 GitHub API 失败：${error?.message ?? String(error)}`);
    }

    let text;
    try {
        text = await response.text();
    } catch (error) {
        if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");
        throw new Error(`读取 GitHub API 响应失败：${error?.message ?? String(error)}`);
    }
    let payload;
    try {
        payload = text.trim() === "" ? {} : JSON.parse(text);
    } catch {
        payload = undefined;
    }
    if (!response.ok) {
        const detail =
            payload && typeof payload.message === "string" && payload.message.trim() !== ""
                ? payload.message.trim()
                : text.trim().slice(0, 500);
        throw new Error(
            `GitHub API 返回 HTTP ${response.status}${httpHint(response.status)}${detail ? `：${detail}` : ""}`,
        );
    }
    if (
        payload === null ||
        typeof payload !== "object" ||
        typeof payload.token !== "string" ||
        payload.token.trim() === "" ||
        typeof payload.expires_at !== "string" ||
        !Number.isFinite(Date.parse(payload.expires_at))
    ) {
        throw new Error("GitHub API 响应缺少有效的 token 或 expires_at。");
    }
    const permissions =
        payload.permissions !== null &&
        typeof payload.permissions === "object" &&
        !Array.isArray(payload.permissions)
            ? payload.permissions
            : scope.permissions;
    return {
        token: payload.token,
        expires_at: payload.expires_at,
        fetched_at: new Date(nowMs).toISOString(),
        permissions,
        repository_selection:
            typeof payload.repository_selection === "string"
                ? payload.repository_selection
                : scope.apiRepositories.length > 0
                  ? "selected"
                  : "all",
        repositories: scope.repositories,
    };
}

/**
 * Create the token manager for one plugin instance. All tools share it so a
 * concurrent request for the same scope is fetched once.
 * @param {{ store: ReturnType<import("./store.mjs").createStore>,
 *   refreshBufferSeconds?: number, apiTimeoutMs?: number,
 *   fetchImpl?: typeof fetch, logger?: { warn?: Function }, now?: () => number }} options - manager dependencies.
 * @returns {{ getToken: (options: object) => Promise<object> }} manager.
 */
export function createTokenManager({
    store,
    refreshBufferSeconds = 300,
    apiTimeoutMs = 20_000,
    fetchImpl = globalThis.fetch,
    logger,
    now = () => Date.now(),
}) {
    /** @type {Map<string, { controller: AbortController, waiters: number, promise: Promise<object> }>} */
    const inFlight = new Map();

    /**
     * Share one refresh among concurrent callers of the same scope. Cancelling
     * one caller only affects itself; the shared request is aborted when its
     * last waiter cancels.
     */
    async function shared(cacheFile, signal, task) {
        let flight = inFlight.get(cacheFile);
        if (!flight) {
            const controller = new AbortController();
            const created = {
                controller,
                waiters: 0,
                promise: Promise.resolve()
                    .then(() => task(controller.signal))
                    .finally(() => {
                        if (inFlight.get(cacheFile) === created) inFlight.delete(cacheFile);
                    }),
            };
            inFlight.set(cacheFile, created);
            flight = created;
        }
        flight.waiters += 1;
        let released = false;
        const release = (abort) => {
            if (released) return;
            released = true;
            flight.waiters -= 1;
            if (abort && flight.waiters === 0) flight.controller.abort();
        };
        let rejectOnAbort;
        const abortPromise = new Promise((_resolve, reject) => {
            rejectOnAbort = reject;
        });
        const onAbort = () => {
            release(true);
            rejectOnAbort(new DOMException("github_app aborted", "AbortError"));
        };
        if (signal?.aborted) {
            release(true);
            throw new DOMException("github_app aborted", "AbortError");
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
            // Race per caller so a cancelled caller returns immediately even
            // while another waiter keeps the shared refresh alive.
            return await Promise.race([flight.promise, abortPromise]);
        } finally {
            signal?.removeEventListener("abort", onAbort);
            release(false);
        }
    }

    async function getToken({ appConfig, scope, force = false, signal }) {
        if (!store) throw new Error("当前环境没有可用的插件存储，无法签发 GitHub App 令牌。");
        const cacheFile = tokenCacheFile(store.tokensDir, { appConfig, scope });
        if (!force) {
            const cached = await readCacheEntry(cacheFile);
            if (cached.kind === "found" && isCacheEntryValid(cached.entry, { refreshBufferSeconds, nowMs: now() })) {
                return cached.entry;
            }
        }
        return shared(cacheFile, signal, async (sharedSignal) => {
            // A second lookup after joining covers a token refreshed by another
            // caller just before we entered the single-flight group.
            if (!force) {
                const cached = await readCacheEntry(cacheFile);
                if (cached.kind === "found" && isCacheEntryValid(cached.entry, { refreshBufferSeconds, nowMs: now() })) {
                    return cached.entry;
                }
            }
            const jwt = await createAppJwt(appConfig.appId, appConfig.privateKeyPath);
            const entry = await requestInstallationToken({
                appConfig,
                scope,
                jwt,
                signal: sharedSignal,
                timeoutMs: apiTimeoutMs,
                fetchImpl,
                nowMs: now(),
            });
            try {
                await writeCacheEntry(cacheFile, entry);
            } catch (error) {
                logger?.warn?.(`github-app: token cache unavailable (${cacheFile}): ${error?.message ?? String(error)}`);
            }
            return entry;
        });
    }

    return { getToken };
}
