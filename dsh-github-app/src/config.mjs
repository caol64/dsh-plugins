/**
 * GitHub App configuration values and request-scope normalization.
 *
 * App settings (App ID, Installation ID, private key path, API base and the
 * optional Git commit identity) are volatile Cordis Config fields edited by
 * the native settings form. Older releases stored them in the plugin-owned
 * `config.json`; that document remains a read-only migration fallback until
 * the user saves the config form. Token cache data stays in the plugin store.
 */
import { access, stat } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Default GitHub API base, used when the settings page leaves the field empty. */
export const DEFAULT_API_BASE = "https://api.github.com";

/** Permission levels accepted by the GitHub installation-token API. */
export const PERMISSION_LEVELS = Object.freeze(["read", "write", "admin"]);

/** Where the user configures this plugin when it is not configured yet. */
export const SETTINGS_HINT =
    "请打开 Plugins → GitHub App → Settings 填写 App ID、Installation ID 和私钥路径";

/** A GitHub App ID or installation ID is a decimal number. */
const DIGITS = /^\d+$/u;

/** A single repository-name segment accepted by GitHub. */
const REPO_SEGMENT = /^[A-Za-z0-9_.-]+$/u;

/** The home directory used to expand `~` in a private-key path. */
function homeDir(env) {
    return env.HOME ?? env.USERPROFILE ?? os.homedir();
}

/**
 * Expand `~` and resolve a path to absolute form.
 * @param {string} value - path as entered by the user.
 * @param {Record<string, string | undefined>} [env] - environment for HOME lookup.
 * @returns {string} absolute path.
 */
export function expandHome(value, env = process.env) {
    const trimmed = value.trim();
    if (trimmed === "~") return path.resolve(homeDir(env));
    if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
        return path.resolve(path.join(homeDir(env), trimmed.slice(2)));
    }
    return path.resolve(trimmed);
}

/**
 * Validate and normalize an App ID.
 * @param {unknown} value - settings value.
 * @returns {string} decimal string.
 * @throws {Error} when the value is missing or not numeric.
 */
export function normalizeAppId(value) {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    if (!DIGITS.test(text)) throw new Error("APP_ID 必须是数字（GitHub App 的 App ID）。");
    return text;
}

/**
 * Validate and normalize an Installation ID.
 * @param {unknown} value - settings value.
 * @returns {string} decimal string.
 * @throws {Error} when the value is missing or not numeric.
 */
export function normalizeInstallationId(value) {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    if (!DIGITS.test(text)) {
        throw new Error("INSTALLATION_ID 必须是数字（GitHub App 安装页 URL 末尾的数字）。");
    }
    return text;
}

/**
 * Validate and normalize the GitHub API base URL.
 * @param {unknown} value - settings value; empty uses {@link DEFAULT_API_BASE}.
 * @returns {string} base URL without trailing slashes.
 * @throws {Error} when the value is not an http(s) URL.
 */
export function normalizeApiBase(value) {
    const text = typeof value === "string" ? value.trim() : "";
    const candidate = text === "" ? DEFAULT_API_BASE : text;
    let url;
    try {
        url = new URL(candidate);
    } catch {
        throw new Error(`API base URL 非法：${candidate}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(`API base 只支持 http:// 或 https://：${candidate}`);
    }
    return candidate.replace(/\/+$/u, "");
}

/**
 * Validate and normalize the private key path. Only the path is stored; the key
 * contents are never copied into the plugin store.
 * @param {unknown} value - settings value.
 * @param {Record<string, string | undefined>} [env] - environment for HOME lookup.
 * @returns {string} absolute path.
 * @throws {Error} when the value is blank or contains a line break.
 */
export function normalizePrivateKeyPath(value, env = process.env) {
    if (typeof value !== "string" || value.trim() === "") {
        throw new Error("PRIVATE_KEY_PATH 不能为空（填写私钥文件的路径，不是私钥内容）。");
    }
    if (/[\r\n]/u.test(value)) throw new Error("PRIVATE_KEY_PATH 不能包含换行符。");
    return expandHome(value, env);
}

/**
 * Validate and normalize an optional Git commit identity name.
 * @param {unknown} value - settings value; empty/undefined means "use local git config".
 * @returns {string} trimmed name or empty string.
 * @throws {Error} when the value is not a single-line string.
 */
export function normalizeGitUserName(value) {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw new Error("Git 用户名（gitUserName）必须是字符串。");
    const text = value.trim();
    if (text === "") return "";
    if (/[\r\n]/u.test(text)) throw new Error("Git 用户名不能包含换行符。");
    return text;
}

/**
 * Validate and normalize an optional Git commit identity email.
 * @param {unknown} value - settings value; empty/undefined means "use local git config".
 * @returns {string} trimmed email or empty string.
 * @throws {Error} when the value is not a single-line email-like string.
 */
export function normalizeGitUserEmail(value) {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw new Error("Git 用户邮箱（gitUserEmail）必须是字符串。");
    const text = value.trim();
    if (text === "") return "";
    if (/[\r\n]/u.test(text)) throw new Error("Git 用户邮箱不能包含换行符。");
    if (!/^[^\s<>@]+@[^\s<>@]+$/u.test(text)) throw new Error("Git 用户邮箱格式非法。");
    return text;
}

/**
 * Inspect the private key file without reading its contents.
 * @param {string} filePath - absolute path.
 * @returns {Promise<{ ok: true, warnings: string[] } | { ok: false, error: string }>} outcome.
 */
export async function inspectPrivateKeyFile(filePath) {
    let info;
    try {
        info = await stat(filePath);
    } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
            return { ok: false, error: `私钥文件不存在：${filePath}` };
        }
        return { ok: false, error: `无法读取私钥文件信息（${filePath}）：${error?.message ?? String(error)}` };
    }
    if (!info.isFile()) return { ok: false, error: `私钥路径不是文件：${filePath}` };
    try {
        await access(filePath, fsConstants.R_OK);
    } catch {
        return { ok: false, error: `私钥文件不可读：${filePath}` };
    }
    const warnings = [];
    if ((info.mode & 0o077) !== 0) {
        const mode = (info.mode & 0o777).toString(8).padStart(3, "0");
        warnings.push(`私钥文件权限过宽（${mode}），建议在终端执行：chmod 600 ${filePath}`);
    }
    return { ok: true, warnings };
}

/**
 * Validate a stored settings document and return the usable app configuration.
 * @param {unknown} document - parsed `config.json`.
 * @returns {{ appId: string, installationId: string, privateKeyPath: string, apiBase: string,
 *   gitUserName: string, gitUserEmail: string }} app config.
 * @throws {Error} when the document is corrupt or has invalid fields.
 */
export function parseStoredConfig(document) {
    if (document === null || typeof document !== "object" || Array.isArray(document)) {
        throw new Error("插件存储文件结构不正确（应为对象）。请到 Plugins → GitHub App → Settings 重新保存配置。");
    }
    if (document.version !== 1) {
        throw new Error("插件存储文件版本不受支持（期望 1）。请到 Plugins → GitHub App → Settings 重新保存配置。");
    }
    let appId;
    let installationId;
    let privateKeyPath;
    let apiBase;
    let gitUserName;
    let gitUserEmail;
    try {
        appId = normalizeAppId(document.appId);
        installationId = normalizeInstallationId(document.installationId);
        privateKeyPath = normalizePrivateKeyPath(document.privateKeyPath);
        apiBase = normalizeApiBase(document.apiBase);
        gitUserName = normalizeGitUserName(document.gitUserName);
        gitUserEmail = normalizeGitUserEmail(document.gitUserEmail);
    } catch (error) {
        throw new Error(`插件存储文件字段无效：${error?.message ?? String(error)}。请到 Plugins → GitHub App → Settings 重新保存配置。`);
    }
    return { appId, installationId, privateKeyPath, apiBase, gitUserName, gitUserEmail };
}

/**
 * Validate and normalize a settings-page submission.
 * @param {unknown} input - submitted object.
 * @param {{ env?: Record<string, string | undefined> }} [options] - environment for `~` expansion.
 * @returns {{ appId: string, installationId: string, privateKeyPath: string, apiBase: string,
 *   gitUserName: string, gitUserEmail: string }} normalized app config.
 * @throws {Error} on missing, wrong-type, or unknown fields.
 */
export function normalizeSettingsInput(input, { env = process.env } = {}) {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("设置内容必须是对象。");
    }
    const allowed = new Set([
        "appId",
        "installationId",
        "privateKeyPath",
        "apiBase",
        "gitUserName",
        "gitUserEmail",
    ]);
    for (const key of Object.keys(input)) {
        if (!allowed.has(key)) throw new Error(`未知的设置字段：${key}`);
    }
    const appId = normalizeAppId(input.appId);
    const installationId = normalizeInstallationId(input.installationId);
    const privateKeyPath = normalizePrivateKeyPath(input.privateKeyPath, env);
    const apiBase = normalizeApiBase(input.apiBase);
    const gitUserName = normalizeGitUserName(input.gitUserName);
    const gitUserEmail = normalizeGitUserEmail(input.gitUserEmail);
    return { appId, installationId, privateKeyPath, apiBase, gitUserName, gitUserEmail };
}

/**
 * Normalize the repositories argument of a tool call.
 * @param {unknown} repositories - `string[]` of `owner/repo` or `repo`.
 * @returns {{ repositories: string[], apiRepositories: string[] }} display list and API repository names.
 * @throws {Error} on invalid entries.
 */
export function normalizeRepositories(repositories) {
    if (repositories === undefined || repositories === null) return { repositories: [], apiRepositories: [] };
    if (!Array.isArray(repositories)) throw new Error("repositories 必须是字符串数组（如 [\"owner/repo\"]）。");
    const display = new Set();
    const api = new Set();
    for (const item of repositories) {
        if (typeof item !== "string") throw new Error("repositories 中的每一项都必须是字符串。");
        const value = item.trim();
        if (value === "") continue;
        const parts = value.split("/");
        if (parts.length === 1 && REPO_SEGMENT.test(parts[0])) {
            display.add(value);
            api.add(parts[0]);
        } else if (parts.length === 2 && REPO_SEGMENT.test(parts[0]) && REPO_SEGMENT.test(parts[1])) {
            display.add(value);
            api.add(parts[1]);
        } else {
            throw new Error(`仓库名格式非法：${value}（应为 owner/repo 或 repo）`);
        }
    }
    return { repositories: [...display].sort(), apiRepositories: [...api].sort() };
}

/**
 * Normalize the permissions argument of a tool call.
 * @param {unknown} permissions - object mapping scope to `read` / `write` / `admin`.
 * @returns {Record<string, string>} sorted permissions map.
 * @throws {Error} on invalid shape, scope or level.
 */
export function normalizePermissions(permissions) {
    if (permissions === undefined || permissions === null) return {};
    if (typeof permissions !== "object" || Array.isArray(permissions)) {
        throw new Error("permissions 必须是对象，例如 {\"contents\":\"read\"}。");
    }
    const parsed = {};
    for (const [rawScope, rawLevel] of Object.entries(permissions)) {
        const scope = rawScope.trim();
        if (scope === "") throw new Error("permissions 的权限名不能为空。");
        const level = typeof rawLevel === "string" ? rawLevel.trim().toLowerCase() : "";
        if (!PERMISSION_LEVELS.includes(level)) {
            throw new Error(`权限值非法：${scope}=${JSON.stringify(rawLevel)}（级别仅支持 read / write / admin）`);
        }
        parsed[scope] = level;
    }
    return Object.fromEntries(Object.keys(parsed).sort().map((key) => [key, parsed[key]]));
}

/**
 * Normalize both scope arguments of a tool call.
 * @param {Record<string, unknown>} args - tool arguments.
 * @returns {{ repositories: string[], apiRepositories: string[], permissions: Record<string, string> }} scope.
 */
export function resolveScope(args = {}) {
    const { repositories, apiRepositories } = normalizeRepositories(args.repositories);
    const permissions = normalizePermissions(args.permissions);
    return { repositories, apiRepositories, permissions };
}

/**
 * Read the app configuration from the plugin store for a tool call.
 * @param {{ readConfig: () => Promise<object | undefined> } | undefined} store - plugin store.
 * @returns {Promise<{ appId: string, installationId: string, privateKeyPath: string, apiBase: string }>} config.
 * @throws {Error} with an actionable message when missing or corrupt.
 */
export async function loadAppConfig(store) {
    if (!store) throw new Error(`当前环境没有可用的插件存储。${SETTINGS_HINT}。`);
    let config;
    try {
        config = await store.readConfig();
    } catch (error) {
        const message = error?.message ?? String(error);
        throw new Error(message.includes("Settings") ? message : `${message}。${SETTINGS_HINT}。`);
    }
    if (!config) throw new Error(`尚未配置 GitHub App。${SETTINGS_HINT}。`);
    return config;
}

/**
 * Read the live app fields from volatile Config references (or plain values).
 * @param {Record<string, unknown>} config - resolved plugin Config.
 * @returns {{ appId: string, installationId: string, privateKeyPath: string, apiBase: string,
 *   gitUserName: string, gitUserEmail: string }} raw app fields.
 */
export function readLiveAppSettings(config) {
    const value = (field) => {
        const source = config?.[field];
        return source && typeof source === "object" && typeof source.get === "function" ? source.get() : source;
    };
    return {
        appId: String(value("appId") ?? "").trim(),
        installationId: String(value("installationId") ?? "").trim(),
        privateKeyPath: String(value("privateKeyPath") ?? "").trim(),
        apiBase: String(value("apiBase") ?? "").trim(),
        gitUserName: String(value("gitUserName") ?? "").trim(),
        gitUserEmail: String(value("gitUserEmail") ?? "").trim(),
    };
}

/**
 * Resolve the app configuration used by a tool call.
 *
 * The live Config fields win. When every field is empty, an older
 * `config.json` in the plugin store is accepted as a migration fallback. A
 * partially filled Config is validated as-is, so a typo never silently falls
 * back to stale values.
 * @param {Record<string, unknown>} config - resolved plugin Config (volatile references or plain values).
 * @param {{ readConfig: () => Promise<object | undefined> } | undefined} store - plugin store for legacy config.
 * @param {{ env?: Record<string, string | undefined> }} [options] - environment for `~` expansion.
 * @returns {Promise<{ appId: string, installationId: string, privateKeyPath: string, apiBase: string,
 *   gitUserName: string, gitUserEmail: string }>} normalized app config.
 * @throws {Error} with an actionable message when missing or invalid.
 */
export async function loadConfiguredAppConfig(config, store, { env = process.env } = {}) {
    const raw = readLiveAppSettings(config);
    const configured = Object.values(raw).some((value) => value !== "");
    if (configured) {
        try {
            return normalizeSettingsInput(raw, { env });
        } catch (error) {
            throw new Error(`${error?.message ?? String(error)}。${SETTINGS_HINT}。`);
        }
    }
    if (store) {
        let legacy;
        try {
            legacy = await store.readConfig();
        } catch (error) {
            const message = error?.message ?? String(error);
            throw new Error(message.includes("Settings") ? message : `${message}。${SETTINGS_HINT}。`);
        }
        if (legacy) return legacy;
    }
    throw new Error(`尚未配置 GitHub App。${SETTINGS_HINT}。`);
}
