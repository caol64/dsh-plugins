/**
 * dsh-zhihu-global-search — expose the Zhihu Open Platform global search API
 * as a native DeepSeek Harness tool.
 *
 * The host half owns four jobs: hold the configuration (never a secret), build
 * the per-call secret resolver over THIS PLUGIN'S OWN store, register
 * `zhihu_global_search`, and project results for the model and the UI. The
 * settings page that writes the Access Secret lives in `./client`.
 *
 * Security contract enforced here:
 *  - configuration carries no secret literal; a key that looks like one is
 *    rejected at activation;
 *  - the Access Secret lives ONLY in `<DSH_HOME>/storages/dsh-zhihu-global-search/`
 *    (mode 0700/0600, atomic writes), saved from the configuration page — there
 *    is no environment-variable fallback and no machine-wide credential document;
 *  - the value is resolved per call, so a saved secret reaches the next search
 *    without a restart;
 *  - no failure message, log line, or result carries the secret.
 *
 * The settings page (`./client`) drives three operations — `settings`, `save`,
 * `clear` — over one exact Fetch route bound in {@link apply} to the host-owned
 * reference name; the browser never names a credential and never reads a value.
 *
 * @module dsh-zhihu-global-search
 */
import { assertNoLiteralSecret, createSecretResolver } from "./src/credentials.mjs";
import { ArgumentError, normalizeBaseURL } from "./src/endpoint.mjs";
import { Config, DEFAULTS, resolveCurrentStoreDir } from "./src/config.mjs";
import { createDynamicSecretStore } from "./src/secret-store.mjs";
import { SearchFailure, searchGlobal } from "./src/search.mjs";
import { createSettingsRoute, SETTINGS_ROUTE } from "./src/settings-route.mjs";
import {
    maxCharsOf,
    OUTPUT_SCHEMA,
    PARAMETERS,
    presentationMeta,
    renderOutput,
    shortQuery,
    stringsFor,
} from "./src/tool.mjs";

export { Config, DEFAULTS } from "./src/config.mjs";

/** Stable Cordis plugin name. The client config page is keyed by the package name (`dsh-zhihu-global-search`). */
export const name = "zhihu-global-search";

/**
 * Required services. Cordis throws on property access to a service that was not
 * injected, and a throw during activation fails the plugin — so only `tools`
 * is listed. `credentials`, `credentialsController`, `i18n` and `effect` are
 * optional and read through {@link optional}.
 */
export const inject = ["tools"];

/**
 * Read an optional Cordis service.
 *
 * `ctx.get(key)` is tried FIRST: on a real Cordis context, property access to a
 * service this plugin did not inject throws "cannot get property without
 * inject", so the old `try { ctx[key] }` form always yielded undefined. That
 * silently disabled both the credential lookup used by the tool and the settings
 * route (§4.14). The property form remains a fallback for hosts without `get`.
 * @param {object} ctx - plugin context.
 * @param {string} key - service name.
 * @returns {unknown} the service, or undefined.
 */
function optional(ctx, key) {
    try {
        const viaGet = ctx.get?.(key);
        if (viaGet !== undefined) return viaGet;
    } catch {
        /* fall through */
    }
    try {
        return ctx[key];
    } catch {
        return undefined;
    }
}

/**
 * The call view shown while a search runs.
 * @param {import("./src/tool.mjs").Strings} text - text table.
 * @param {unknown} args - tool arguments.
 * @returns {{ card: "generic", kind: "search", title: string }} call view.
 */
function callView(text, args) {
    return { card: "generic", kind: "search", title: text.presentSearching(shortQuery(args?.query)) };
}

/**
 * Mount the settings route on the connection carrier.
 *
 * `ctx.inject(["connection"], …)` delays the callback until a web carrier exists
 * and unloads it when that carrier goes away, so a headless host keeps the
 * plugin loaded with no route and no failure. `connection` is therefore NOT in
 * the plugin's `inject`: a missing web carrier must not stop the search tool.
 *
 * This replaced an earlier attempt to discover a "package RPC bridge" by
 * probing context keys (`remote`, `rpc`, `hostRpc`, `packageRpc`). None of them
 * exists on this host, and the browser half's `require("host")` did not exist
 * either — the settings page never mounted. The exact Fetch route below is the
 * supported bridge for a static `dsh.client` bundle (see `docs/DEVELOPMENT-LOG.md`
 * §4.10).
 * @param {object} ctx - plugin context.
 * @param {{ store?: object }} options - the plugin's own store.
 * @returns {void}
 */
export function mountSettingsRoute(ctx, { store }) {
    // A host that exposes no `inject` at all (a minimal test host, an older
    // runtime) simply has no carrier to mount on. Reading it through the guarded
    // accessor keeps a "cannot get without inject" host from failing activation.
    const cordisCtx = /** @type {{ inject?: Function } | undefined} */ (optional(ctx, "inject") === undefined
        ? undefined
        : ctx);
    if (typeof cordisCtx?.inject !== "function") return;
    cordisCtx.inject(["connection"], (inner) => {
        // A refused route means the settings page cannot work at all, so this is
        // NOT swallowed: failing activation is more honest than looking loaded
        // while every request 404s.
        const dispose = inner.connection.fetch.register({
            path: SETTINGS_ROUTE,
            methods: ["POST"],
            requestBody: "buffered",
            // The route runs against this plugin's own store, so it needs no
            // host service beyond a logger.
            fetch: createSettingsRoute({ ctx: inner, store }),
        });
        if (typeof dispose === "function") optional(ctx, "effect")?.(() => () => {
            void dispose();
        });
        optional(inner, "logger")?.info?.("%s: settings route mounted at %s", name, SETTINGS_ROUTE);
    });
}

/**
 * Fold one execution into the canonical failure content.
 * Argument problems are reported as-is; everything else is already actionable.
 * @param {Record<string, unknown>} args - tool arguments.
 * @param {import("./src/tool.mjs").Strings} text - text table.
 * @param {number} maxChars - text budget.
 * @param {unknown} ctx - host context (for logging).
 * @returns {(error: unknown) => Promise<never>} a rejecting handler.
 */
function failureHandler(args, text, maxChars, ctx) {
    return async (error) => {
        if (error instanceof ArgumentError) throw error;
        if (error instanceof SearchFailure) {
            optional(ctx, "logger")?.warn?.("%s: %s", name, error.message);
            throw error;
        }
        if (error?.name === "AbortError") throw error;
        const message = error instanceof Error ? error.message : String(error);
        optional(ctx, "logger")?.warn?.("%s: unexpected failure: %s", name, message);
        throw new Error(`${text.presentResultFailed}：${message}`);
    };
}

/**
 * Mount the `zhihu_global_search` tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {Record<string, unknown>} [config] - resolved Cordis config (volatile references for page fields).
 * @returns {Promise<void>} after registration.
 */
export async function apply(ctx, config = {}) {
    // Schemastery preserves unknown keys, so the old literal-secret guard still
    // rejects a secret accidentally written into the configuration file. A
    // legacy `accessSecretEnv` from earlier versions is ignored: the Access
    // Secret now comes only from this plugin's own store (saved on the page).
    const configForValidation = { ...config };
    const hadLegacySecretEnv = Object.prototype.hasOwnProperty.call(configForValidation, "accessSecretEnv");
    delete configForValidation.accessSecretEnv;
    assertNoLiteralSecret(configForValidation, Object.keys(DEFAULTS));
    if (hadLegacySecretEnv) {
        optional(ctx, "logger")?.warn?.(
            "zhihu-global-search: ignoring legacy config key \"accessSecretEnv\"; the Access Secret is now read only from the plugin store.",
        );
    }
    const text = stringsFor(optional(ctx, "i18n")?.locale);
    // The plugin's own store. It needs no host service, so the settings page can
    // never be disabled by a composition that omits one (§4.14).
    const store = createDynamicSecretStore({
        resolveDir: () => resolveCurrentStoreDir(config.secretStoreDir.get()),
    });

    const { defineTool } = await import("@deepseek-ai/dsh-tools");

    const buildTool = () =>
        defineTool({
            name: "zhihu_global_search",
            description: text.description,
            parameters: PARAMETERS,
            output: {
                schema: OUTPUT_SCHEMA,
                render: renderOutput,
                presentationMeta,
            },
            async execute(args, exec) {
                const maxChars = maxCharsOf(args);
                return (async () => {
                    const timeoutMs = config.timeoutMs.get();
                    const baseURL = normalizeBaseURL(String(config.baseURL.get() ?? "").trim());
                    const secrets = createSecretResolver({ store });
                    return searchGlobal(args, {
                        config: { baseURL, timeoutMs },
                        resolveSecret: () => secrets.resolve(),
                        signal: exec?.signal,
                        maxChars,
                    });
                })().catch(failureHandler(args, text, maxChars, ctx));
            },
            isConcurrencySafe: () => true,
            timeoutMs: config.timeoutMs.get() * 2 + 30_000,
            presentCall(args) {
                return callView(text, args);
            },
            presentResult(_args, result) {
                // Presentation may replay arbitrary logged values: never throw here.
                if (!result?.isError) return undefined;
                return { card: "generic", content: [{ type: "text", text: text.presentResultFailed }] };
            },
        });

    let disposeTool;
    const registerTool = () => {
        disposeTool?.();
        disposeTool = ctx.tools.register(buildTool());
    };
    registerTool();

    const on = optional(ctx, "on");
    if (typeof on === "function") {
        on.call(ctx, "loader/volatile-update", (paths) => {
            const changed = new Set((paths ?? []).map((path) => path?.[0]));
            if (changed.has("timeoutMs")) registerTool();
        });
    }

    optional(ctx, "effect")?.(() => () => {
        disposeTool?.();
    });

    mountSettingsRoute(ctx, { store });
}
