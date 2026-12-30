/**
 * Configuration contract for the Host entry and DSH's generated settings form.
 *
 * The row id is the key the bundle patch inserts and the namespace the Host
 * exposes through `settings` / `configForms`. Every user-editable field is
 * volatile so the page can apply it without remounting the plugin; the runtime
 * reads `.get()` for each operation.
 */
import Schema from "@deepseek-ai/schemastery";

/** Row id declared by `cordis.patch.yml`, also used by the ConfigEditor. */
export const ROW_ID = "omni-article-markdown";

/** Defaults for every configuration key; also the documented contract. */
export const DEFAULTS = Object.freeze({
    command: "",
    installTimeoutMs: 600_000,
    timeoutMs: 120_000,
    noVerifySsl: false,
});

/**
 * Schemastery schema exported as `Config`, which Cordis validates and projects
 * into a live settings form. `.volatile()` turns each field into a stable
 * reference the plugin reads with `.get()`.
 */
export const Config = Schema.object({
    command: Schema.string()
        .default(DEFAULTS.command)
        .description("mdcli executable; empty auto-detects it")
        .volatile(),
    installTimeoutMs: Schema.number()
        .min(1)
        .default(DEFAULTS.installTimeoutMs)
        .description("Timeout for installing Playwright Chromium, in milliseconds")
        .volatile(),
    timeoutMs: Schema.number()
        .min(1)
        .default(DEFAULTS.timeoutMs)
        .description("Timeout for one conversion, in milliseconds")
        .volatile(),
    noVerifySsl: Schema.boolean()
        .default(DEFAULTS.noVerifySsl)
        .description("Skip SSL certificate verification for mdcli")
        .volatile(),
});
