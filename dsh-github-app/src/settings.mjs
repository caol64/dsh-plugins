/**
 * Host-side operations for the parts of the GitHub App page that are NOT
 * Cordis configuration:
 *
 *  - the token-cache status shown beside the form, and
 *  - clearing that cache;
 *  - a read-only view of a legacy `config.json` so the page can prefill the
 *    native Config form once for migration.
 *
 * App settings themselves now live in volatile Cordis Config and are edited
 * through DSH's generated `configForms`; this module never writes them. The
 * private key contents never cross here; the settings document/Config holds
 * only the key's path.
 */
import { pruneExpiredTokenCache, readTokenCacheStatus } from "./cache.mjs";
import { inspectPrivateKeyFile } from "./config.mjs";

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
 * Create the runtime settings operations bound to one plugin instance.
 * @param {{ store?: ReturnType<import("./store.mjs").createStore>,
 *   getAppConfig?: () => Promise<object>,
 *   logger?: { warn?: (message: string) => void },
 *   refreshBufferSeconds?: number,
 *   now?: () => number }} [options] - dependencies.
 * @returns {{ settings: () => Promise<object>, clear: () => Promise<object>,
 *   clearLegacy: () => Promise<object> }} operations.
 */
export function createSettingsOperations({
    store,
    getAppConfig,
    logger,
    refreshBufferSeconds = 300,
    now = () => Date.now(),
} = {}) {
    /** Cache summary shown on the page; never contains token values. */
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
    /** The token-cache and legacy-migration view. Never carries token values. */
    const view = async () => {
        if (!store) return { configured: false, writable: false, store: false };
        let cache;
        try {
            cache = await tokenCache();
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
        const withCache = cache === undefined ? {} : { tokenCache: cache };

        let configured = false;
        const warnings = [];
        if (typeof getAppConfig === "function") {
            try {
                const appConfig = await getAppConfig();
                configured = true;
                const checked = await inspectPrivateKeyFile(appConfig.privateKeyPath);
                warnings.push(...(checked.ok ? checked.warnings : [checked.error]));
            } catch {
                /* the native Config form reports missing/invalid app settings itself */
            }
        }

        let legacyConfig;
        let legacyError;
        if (typeof store.readConfig === "function") {
            try {
                legacyConfig = await store.readConfig();
            } catch (error) {
                legacyError = error?.message ?? String(error);
            }
        }

        return {
            configured,
            writable: true,
            store: "plugin",
            location: store.directory,
            ...withCache,
            ...(legacyConfig ? { legacyConfig } : {}),
            ...(legacyError ? { legacyError } : {}),
            ...(warnings.length > 0 ? { warnings: [...new Set(warnings)] } : {}),
        };
    };

    return {
        settings: view,

        /**
         * Remove only cached installation tokens. The App configuration lives
         * in Cordis Config now, and the legacy config.json (when present) stays
         * for migration fallback.
         * @returns {Promise<object>} resulting view.
         */
        async clear() {
            if (!store) {
                throw new SettingsError("当前环境没有可用的插件存储，无法清除令牌缓存。", {
                    status: 503,
                    code: "store-unavailable",
                });
            }
            try {
                await store.clearTokens();
            } catch (error) {
                const message = error?.message ?? String(error);
                logger?.warn?.(`github-app: clearing token cache failed: ${message}`);
                throw new SettingsError(`清除令牌缓存失败：${message}`, { status: 500, code: "store-failed" });
            }
            return view();
        },

        /**
         * Drop the legacy `config.json` once the native Config form has been
         * saved. It is no longer a fallback after that point; keeping it could
         * make an old configuration reappear if every form field is cleared.
         * Token cache files and the user's private key file are untouched.
         * @returns {Promise<object>} resulting view.
         */
        async clearLegacy() {
            if (!store) {
                throw new SettingsError("当前环境没有可用的插件存储，无法清理旧版设置。", {
                    status: 503,
                    code: "store-unavailable",
                });
            }
            try {
                if (typeof store.clearLegacyConfig === "function") await store.clearLegacyConfig();
            } catch (error) {
                const message = error?.message ?? String(error);
                logger?.warn?.(`github-app: clearing legacy settings failed: ${message}`);
                throw new SettingsError(`清除旧版设置失败：${message}`, { status: 500, code: "store-failed" });
            }
            return view();
        },
    };
}
