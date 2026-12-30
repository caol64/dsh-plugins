/**
 * Configuration contract for the Host entry and DSH's generated settings form.
 *
 * The row id is the key the bundle patch inserts and the namespace the Host
 * exposes through `settings` / `configForms`. Every user-editable field is
 * volatile so the page can apply it without remounting the plugin. The Access
 * Secret itself is not a config field: it stays in the plugin store.
 */
import Schema from "@deepseek-ai/schemastery";

import { harnessHome, resolveStoreDir } from "./secret-store.mjs";

/** Row id declared by `cordis.patch.yml`, also used by the ConfigEditor. */
export const ROW_ID = "zhihu-global-search";

/** Defaults for every configuration key; also the documented contract. */
export const DEFAULTS = Object.freeze({
    secretStoreDir: "",
    baseURL: "https://developer.zhihu.com",
    timeoutMs: 30_000,
});

/** Schemastery schema exported as `Config`; every page field is live. */
export const Config = Schema.object({
    secretStoreDir: Schema.string()
        .default(DEFAULTS.secretStoreDir)
        .description("Plugin store directory; empty uses the default under the harness storage root")
        .volatile(),
    baseURL: Schema.string()
        .default(DEFAULTS.baseURL)
        .pattern(/^\s*https?:\/\/[^\s]+\s*$/u)
        .description("Zhihu API base URL")
        .volatile(),
    timeoutMs: Schema.number()
        .min(1)
        .default(DEFAULTS.timeoutMs)
        .description("Timeout for one search request, in milliseconds")
        .volatile(),
});

/**
 * Resolve the current secret-store directory from a live config value.
 * An explicit path wins; an empty value keeps the package directory under
 * `<DSH_HOME>/storages`.
 * @param {unknown} value - current `secretStoreDir` value.
 * @returns {string} absolute directory.
 */
export function resolveCurrentStoreDir(value) {
    const configured = typeof value === "string" ? value.trim() : "";
    return (
        resolveStoreDir({ dir: configured }) ??
        resolveStoreDir({ storageRoot: `${harnessHome()}/storages` }) ??
        ""
    );
}
