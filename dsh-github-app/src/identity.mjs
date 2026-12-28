/**
 * Resolve the GitHub App bot identity used for default Git author/committer
 * values. The bot username is `<app-name>[bot]`; its numeric user ID (needed
 * for the noreply email GitHub links to the bot) is looked up once via the
 * public `/users/<app-name>[bot]` endpoint and cached in memory.
 */
const API_HEADERS = Object.freeze({
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "dsh-github-app",
});

/**
 * Look up the numeric user ID of a GitHub App's bot user.
 * @param {{ appName: string, apiBase?: string, timeoutMs?: number, signal?: AbortSignal,
 *   fetchImpl?: typeof fetch }} options - app slug and request options.
 * @returns {Promise<string>} decimal bot user ID.
 */
export async function fetchBotUserId({
    appName,
    apiBase = "https://api.github.com",
    timeoutMs = 20_000,
    signal,
    fetchImpl = globalThis.fetch,
}) {
    if (typeof appName !== "string" || appName.trim() === "") {
        throw new Error("App name（GitHub App slug）不能为空，无法解析 bot 用户 ID。");
    }
    if (typeof fetchImpl !== "function") {
        throw new Error("当前环境不支持 fetch，无法解析 GitHub App bot 用户 ID；请手动填写 Git 提交身份邮箱。");
    }
    const base = String(apiBase || "https://api.github.com").replace(/\/+$/u, "");
    const url = `${base}/users/${encodeURIComponent(`${appName.trim()}[bot]`)}`;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    let response;
    try {
        response = await fetchImpl(url, { method: "GET", headers: API_HEADERS, signal: combinedSignal });
    } catch (error) {
        if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");
        if (timeoutSignal.aborted) {
            throw new Error(
                `查询 GitHub App bot 用户超时（超过 ${timeoutMs} ms）：${url}。可手动填写 Git 提交身份邮箱绕过解析。`,
            );
        }
        throw new Error(
            `查询 GitHub App bot 用户失败：${error?.message ?? String(error)}。可手动填写 Git 提交身份邮箱绕过解析。`,
        );
    }
    let text;
    try {
        text = await response.text();
    } catch (error) {
        if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");
        if (timeoutSignal.aborted) {
            throw new Error(
                `查询 GitHub App bot 用户超时（超过 ${timeoutMs} ms）：${url}。可手动填写 Git 提交身份邮箱绕过解析。`,
            );
        }
        throw new Error(`读取 GitHub App bot 用户响应失败：${error?.message ?? String(error)}`);
    }
    if (!response.ok) {
        let message = "";
        try {
            const parsed = JSON.parse(text);
            if (typeof parsed?.message === "string") message = parsed.message;
        } catch {
            /* keep the status-only error */
        }
        if (response.status === 404) {
            throw new Error(
                `无法解析 GitHub App bot 用户：未找到 ${url}（请确认 App name 是 GitHub App 的 slug）` +
                    `${message ? `：${message}` : ""}。可手动填写 Git 提交身份邮箱绕过解析。`,
            );
        }
        throw new Error(
            `查询 GitHub App bot 用户失败（HTTP ${response.status}）${message ? `：${message}` : ""}。` +
                "可手动填写 Git 提交身份邮箱绕过解析。",
        );
    }
    let payload;
    try {
        payload = JSON.parse(text);
    } catch {
        throw new Error("GitHub 返回的 bot 用户信息不是合法的 JSON；请手动填写 Git 提交身份邮箱。");
    }
    if (!Number.isSafeInteger(payload?.id) || payload.id <= 0) {
        throw new Error("GitHub 返回的 bot 用户信息缺少有效的数字 id；请手动填写 Git 提交身份邮箱。");
    }
    return String(payload.id);
}

/**
 * Resolve the effective Git author/committer identity for one exec call.
 *
 * Priority:
 * 1. explicit `gitUserName` + `gitUserEmail` from the settings page;
 * 2. otherwise, when `appName` is set, the GitHub App bot default:
 *    `<appName>[bot]` and `<bot-user-id>+<appName>[bot]@users.noreply.github.com`;
 * 3. otherwise (legacy config without appName) no override — local Git config.
 * @param {{ appConfig: { appName?: string, apiBase?: string, gitUserName?: string, gitUserEmail?: string },
 *   cache?: Map<string, string>, timeoutMs?: number, signal?: AbortSignal,
 *   fetchImpl?: typeof fetch }} options - settings and request options.
 * @returns {Promise<{ name: string, email: string } | {}>} identity to inject.
 */
export async function resolveGitIdentity({
    appConfig,
    cache = new Map(),
    timeoutMs = 20_000,
    signal,
    fetchImpl = globalThis.fetch,
} = {}) {
    const explicitName = typeof appConfig?.gitUserName === "string" ? appConfig.gitUserName : "";
    const explicitEmail = typeof appConfig?.gitUserEmail === "string" ? appConfig.gitUserEmail : "";
    if (explicitName !== "" || explicitEmail !== "") {
        if (explicitName === "" || explicitEmail === "") {
            throw new Error("Git 提交身份姓名和邮箱必须同时提供，或同时留空。");
        }
        return { name: explicitName, email: explicitEmail };
    }
    const appName = typeof appConfig?.appName === "string" ? appConfig.appName.trim() : "";
    if (appName === "") return {};
    const apiBase =
        typeof appConfig?.apiBase === "string" && appConfig.apiBase.trim() !== ""
            ? appConfig.apiBase
            : "https://api.github.com";
    const key = `${apiBase}\u0000${appName}`;
    let botUserId = cache.get(key);
    if (!botUserId) {
        botUserId = await fetchBotUserId({ appName, apiBase, timeoutMs, signal, fetchImpl });
        cache.set(key, botUserId);
    }
    return {
        name: `${appName}[bot]`,
        email: `${botUserId}+${appName}[bot]@users.noreply.github.com`,
    };
}
