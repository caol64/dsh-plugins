/**
 * Host-side settings operations for the GitHub App settings page.
 *
 * The page drives exactly three operations: read the current settings, save a
 * new configuration, or clear it. All values live in THIS plugin's own store
 * (`./store.mjs`), which needs no host service; a broken or missing store is
 * reported instead of being mistaken for "unconfigured".
 *
 * The private key itself never crosses this module: the settings document keeps
 * only the key's path, and saving checks that the file exists and is readable.
 */
import { pruneExpiredTokenCache, readTokenCacheStatus } from "./cache.mjs";
import { inspectPrivateKeyFile, normalizeSettingsInput } from "./config.mjs";

/** A user-visible settings failure with an HTTP status for the route. */
export class SettingsError extends Error {
    /**
     * @param {string} message - safe to show to the user (never key contents).
     * @param {{ status?: number, code?: string }} [options] - HTTP status and stable code.
     */
    constructor(message, { status = 500, code = "settings-failed" } = {}) {
        super(message);
        this.name = "SettingsError";
        this.status = status;
        this.code = code;
    }
}

/**
 * Create the settings operations bound to one plugin instance.
 * @param {{ store?: ReturnType<import("./store.mjs").createStore>,
 *   env?: Record<string, string | undefined>,
 *   logger?: { warn?: (message: string) => void },
 *   refreshBufferSeconds?: number,
 *   now?: () => number }} [options] - dependencies.
 * @returns {{ settings: () => Promise<object>, save: (input: unknown) => Promise<object>, clear: () => Promise<object> }} operations.
 */
export function createSettingsOperations({
    store,
    env = process.env,
    logger,
    refreshBufferSeconds = 300,
    now = () => Date.now(),
} = {}) {
    /** Cache summary shown on the settings page; never contains token values. */
    const tokenCache = async () => {
        if (!store || typeof store.tokensDir !== "string") return undefined;
        const nowMs = now();
        const pruned = await pruneExpiredTokenCache(store.tokensDir, { nowMs });
        if (pruned.errors.length > 0) {
            logger?.warn?.(
                `github-app: token cache cleanup had errors: ${pruned.errors.map((item) => item.file).join(", ")}`,
            );
        }
        return readTokenCacheStatus(store.tokensDir, { refreshBufferSeconds, nowMs });
    };
    /**
     * Current view returned to the settings page. It contains the non-secret
     * settings values so the page can prefill the form; the private key
     * contents are never read here.
     * @param {string[]} [extraWarnings] - warnings from the operation that produced the view.
     * @returns {Promise<object>} settings view.
     */
    const view = async (extraWarnings = []) => {
        if (!store) return { configured: false, writable: false, store: false };
        let described;
        try {
            described = await store.describe();
        } catch (error) {
            return {
                configured: false,
                writable: true,
                store: "plugin",
                location: store.directory,
                failed: true,
                error: error?.message ?? String(error),
            };
        }
        const cache = await tokenCache();
        const withCache = cache === undefined ? {} : { tokenCache: cache };
        if (described.failed === true) {
            return {
                configured: false,
                writable: true,
                store: "plugin",
                location: described.location,
                ...withCache,
                failed: true,
                error: described.error ?? "插件存储文件不可用，请重新保存配置。",
            };
        }
        if (described.configured !== true || !described.config) {
            return {
                configured: false,
                writable: true,
                store: "plugin",
                location: described.location,
                ...withCache,
            };
        }
        const config = described.config;
        const checked = await inspectPrivateKeyFile(config.privateKeyPath);
        const warnings = [
            ...extraWarnings,
            ...(config.appName === ""
                ? ["App name（GitHub App slug）未填写；请填写后保存（用于生成默认 Git 提交身份）。"]
                : []),
            ...(checked.ok ? checked.warnings : [checked.error]),
        ];
        return {
            configured: true,
            writable: true,
            store: "plugin",
            location: described.location,
            appId: config.appId,
            installationId: config.installationId,
            appName: config.appName,
            privateKeyPath: config.privateKeyPath,
            apiBase: config.apiBase,
            gitUserName: config.gitUserName,
            gitUserEmail: config.gitUserEmail,
            ...withCache,
            ...(warnings.length > 0 ? { warnings: [...new Set(warnings)] } : {}),
        };
    };

    return {
        settings: () => view(),

        /**
         * Validate and persist a settings submission. The private key path must
         * point to an existing readable file; its contents are not copied.
         * @param {unknown} input - `{ appId, installationId, appName, privateKeyPath, apiBase, gitUserName, gitUserEmail }`.
         * @returns {Promise<object>} updated view.
         */
        async save(input) {
            let config;
            try {
                config = normalizeSettingsInput(input, { env });
            } catch (error) {
                throw new SettingsError(error?.message ?? String(error), { status: 400, code: "invalid-settings" });
            }
            const checked = await inspectPrivateKeyFile(config.privateKeyPath);
            if (!checked.ok) {
                throw new SettingsError(checked.error, { status: 400, code: "invalid-settings" });
            }
            if (!store) {
                throw new SettingsError("当前环境没有可用的插件存储，无法保存设置。", {
                    status: 503,
                    code: "store-unavailable",
                });
            }
            try {
                await store.writeConfig(config);
            } catch (error) {
                const message = error?.message ?? String(error);
                logger?.warn?.(`github-app: saving settings failed: ${message}`);
                throw new SettingsError(`写入插件存储失败：${message}`, { status: 500, code: "store-failed" });
            }
            return view(checked.warnings);
        },

        /**
         * Remove the stored settings and cached installation tokens. The private
         * key file the path points at is owned by the user and is left untouched.
         * @returns {Promise<object>} resulting view.
         */
        async clear() {
            if (!store) {
                throw new SettingsError("当前环境没有可用的插件存储，无法清除设置。", {
                    status: 503,
                    code: "store-unavailable",
                });
            }
            try {
                await store.clear();
            } catch (error) {
                const message = error?.message ?? String(error);
                logger?.warn?.(`github-app: clearing settings failed: ${message}`);
                throw new SettingsError(`清除插件存储失败：${message}`, { status: 500, code: "store-failed" });
            }
            return view();
        },
    };
}
