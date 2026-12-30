/**
 * Host half of the settings page: the credential operations the browser may drive.
 *
 * The page never receives the secret value. It asks for a status view, submits a
 * new value, or clears the stored one. The value lives in THIS plugin's own
 * store (`src/secret-store.mjs`), which is the only source of the Access Secret:
 * there is no environment-variable fallback anymore.
 */
import { redact } from "./errors.mjs";

/** Upper bound on a submitted secret; the platform issues far shorter values. */
export const MAX_SECRET_CHARS = 4096;

/**
 * @typedef {{ configured: boolean, source?: string, writable: boolean,
 *   store: string | false, location?: string, failed?: boolean }} SettingsView
 */

/**
 * Normalize a submitted value.
 * @param {unknown} input - `{ value }` from the browser.
 * @returns {string} the trimmed value.
 * @throws {Error} when the value is blank, not a string, or oversized.
 */
export function normalizeSubmittedSecret(input) {
    const value = input && typeof input === "object" ? input.value : undefined;
    if (typeof value !== "string" || value.trim() === "") {
        throw new Error("Access Secret 不能为空。");
    }
    const trimmed = value.trim();
    if (trimmed.length > MAX_SECRET_CHARS) throw new Error(`Access Secret 过长（上限 ${MAX_SECRET_CHARS} 字符）。`);
    if (/[\r\n]/u.test(trimmed)) throw new Error("Access Secret 不能包含换行符。");
    return trimmed;
}

/**
 * Build the view returned to the browser: never a value.
 * @param {{ configured: boolean, source?: string, writable: boolean, failed?: boolean } | undefined} info - store status.
 * @param {string | false} store - `"plugin"` when the store answers, false otherwise.
 * @param {string} [location] - the store directory, for the page's diagnostics.
 * @returns {SettingsView} status view.
 */
export function toSettingsView(info, store, location) {
    return {
        configured: info?.configured === true,
        ...(info?.source ? { source: String(info.source) } : {}),
        writable: info?.writable === true,
        store,
        ...(typeof location === "string" && location !== "" ? { location } : {}),
        ...(info?.failed === true ? { failed: true } : {}),
    };
}

/**
 * Create the settings operations bound to one plugin instance.
 *
 * Every operation is total: it resolves to a view or rejects with a message that
 * carries no secret (the store's own error text is redacted against the
 * submitted value before it can reach the page).
 * @param {{ store: { describe: Function, write: Function, clear: Function, directory: string } | undefined,
 *   logger?: { warn: Function } }} options - the plugin's own store and a logger.
 * @returns {{ settings: () => Promise<SettingsView>, save: (input: unknown) => Promise<SettingsView>, clear: () => Promise<SettingsView> }} operations.
 */
export function createSettingsOperations({ store, logger }) {
    /**
     * Current status from the only secret source: the plugin store.
     * @returns {Promise<SettingsView>} the view.
     */
    const view = async () => {
        if (!store) return toSettingsView({ configured: false, writable: false }, false);
        return toSettingsView(await store.describe(), "plugin", store.directory);
    };

    return {
        settings: view,

        async save(input) {
            const value = normalizeSubmittedSecret(input);
            if (!store) throw new Error("当前环境没有可用的插件存储。");
            try {
                await store.write(value);
            } catch (error) {
                const message = redact(error?.message ?? String(error), [value]);
                logger?.warn?.("zhihu-global-search: saving the secret failed: %s", message);
                throw new Error(message === "" ? "写入插件存储失败。" : message);
            }
            return view();
        },

        async clear() {
            if (!store) throw new Error("当前环境没有可用的插件存储。");
            try {
                await store.clear();
            } catch (error) {
                const message = error?.message ?? String(error);
                logger?.warn?.("zhihu-global-search: clearing the secret failed: %s", message);
                throw new Error(message === "" ? "移除插件存储中的密钥失败。" : message);
            }
            return view();
        },
    };
}
