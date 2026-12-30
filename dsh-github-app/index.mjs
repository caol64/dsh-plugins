/**
 * dsh-github-app — GitHub App installation tokens and authenticated command
 * execution as native DeepSeek Harness tools.
 *
 * The plugin owns one native tool (`github_app_exec`) and a settings page
 * (in `./client`) that also shows the cached-token summary. App settings are
 * stored in this plugin's own directory (`<DSH_HOME>/storages/dsh-github-app`);
 * the private key file stays where the user put it and only its path is saved.
 *
 * @module dsh-github-app
 */
import path from "node:path";

import Schema from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";

import { pruneExpiredTokenCache } from "./src/cache.mjs";
import { loadConfiguredAppConfig, resolveScope } from "./src/config.mjs";
import { runWithToken } from "./src/exec.mjs";
import { createSettingsRoute, SETTINGS_ROUTE } from "./src/settings-route.mjs";
import { createStore, resolveStoreDir } from "./src/store.mjs";
import { createTokenManager } from "./src/token.mjs";
import {
    commandLabel,
    DESCRIPTION,
    OUTPUT_SCHEMA,
    PARAMETERS,
    renderExec,
    stringsFor,
} from "./src/tool.mjs";

/** Stable Cordis plugin name. The client config page is keyed by the package name (`dsh-github-app`). */
export const name = "github-app";

/** Background sweep interval for expired token-cache files (30 minutes). */
const CACHE_SWEEP_INTERVAL_MS = 30 * 60_000;

/**
 * Required services. Cordis throws on property access to an un-injected service,
 * so only `tools` is required; `i18n`, `workingDirectory`, `effect`, `logger`
 * and `connection` are read through guarded access.
 */
export const inject = ["tools"];

/** Default plugin configuration values; also the documented contract. */
export const DEFAULTS = Object.freeze({
    storeDir: "",
    refreshBufferSeconds: 300,
    apiTimeoutMs: 20_000,
    execTimeoutMs: 120_000,
    maxOutputChars: 64_000,
    appId: "",
    installationId: "",
    privateKeyPath: "",
    apiBase: "",
    gitUserName: "",
    gitUserEmail: "",
});

/** Schemastery schema exported as `Config` (validated by Cordis at activation). */
export const Config = Schema.object({
    storeDir: Schema.string().default(DEFAULTS.storeDir),
    refreshBufferSeconds: Schema.natural().default(DEFAULTS.refreshBufferSeconds),
    apiTimeoutMs: Schema.natural().min(1).default(DEFAULTS.apiTimeoutMs),
    execTimeoutMs: Schema.natural().min(1).default(DEFAULTS.execTimeoutMs),
    maxOutputChars: Schema.natural().min(1).default(DEFAULTS.maxOutputChars),
    appId: Schema.string()
        .default(DEFAULTS.appId)
        .pattern(/^\s*\d*\s*$/u)
        .description("GitHub App ID")
        .volatile(),
    installationId: Schema.string()
        .default(DEFAULTS.installationId)
        .pattern(/^\s*\d*\s*$/u)
        .description("GitHub App installation ID")
        .volatile(),
    privateKeyPath: Schema.string()
        .default(DEFAULTS.privateKeyPath)
        .pattern(/^[^\r\n]*$/u)
        .description("Path to the App private key file")
        .volatile(),
    apiBase: Schema.string()
        .default(DEFAULTS.apiBase)
        .pattern(/^\s*(?:https?:\/\/[^\s]+)?\s*$/u)
        .description("GitHub API base URL; empty uses https://api.github.com")
        .volatile(),
    gitUserName: Schema.string()
        .default(DEFAULTS.gitUserName)
        .pattern(/^[^\r\n]*$/u)
        .description("Optional Git commit author name")
        .volatile(),
    gitUserEmail: Schema.string()
        .default(DEFAULTS.gitUserEmail)
        .pattern(/^\s*(?:[^\s<>@]+@[^\s<>@]+)?\s*$/u)
        .description("Optional Git commit author email")
        .volatile(),
});

/**
 * Read an optional Cordis service without triggering its "without inject" guard.
 * `ctx.get(key)` is tried first because property access on an un-injected
 * service throws on a real Cordis context.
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
 * Resolve the working directory for `github_app_exec`.
 * @param {object} ctx - plugin context.
 * @param {Record<string, unknown>} args - tool arguments.
 * @param {{ agent?: object, signal?: AbortSignal }} exec - tool execution context.
 * @param {{ warn?: Function } | undefined} logger - optional logger.
 * @returns {Promise<string>} absolute working directory.
 */
async function resolveWorkingDirectory(ctx, args, exec, logger) {
    let base = process.cwd();
    const workingDirectory = optional(ctx, "workingDirectory");
    if (exec?.agent && workingDirectory?.ensure) {
        try {
            base = await workingDirectory.ensure(exec.agent, exec.signal);
        } catch (error) {
            logger?.warn?.(`${name}: working directory unavailable, using process cwd: ${error?.message ?? String(error)}`);
        }
    }
    const requested = typeof args?.cwd === "string" ? args.cwd.trim() : "";
    return requested === "" ? base : path.resolve(base, requested);
}

/**
 * Mount the settings route on the connection carrier when one exists. Headless
 * hosts have no connection and still load the tools; `connection` is therefore
 * not in `inject`.
 * @param {object} ctx - plugin context.
 * @param {ReturnType<typeof createStore>} store - plugin store.
 * @param {{ refreshBufferSeconds?: number, getAppConfig?: () => Promise<object> }} [options] - settings/cache options.
 * @returns {void}
 */
function mountSettingsRoute(ctx, store, options = {}) {
    if (typeof ctx?.inject !== "function") return;
    ctx.inject(["connection"], (inner) => {
        const connection = optional(inner, "connection");
        if (!connection?.fetch?.register) return;
        const dispose = connection.fetch.register({
            path: SETTINGS_ROUTE,
            methods: ["POST"],
            requestBody: "buffered",
            fetch: createSettingsRoute({
                ctx: inner,
                store,
                refreshBufferSeconds: options.refreshBufferSeconds,
                getAppConfig: options.getAppConfig,
            }),
        });
        if (typeof dispose === "function") {
            optional(ctx, "effect")?.(() => () => {
                void dispose();
            });
        }
    });
}

/**
 * Mount the `github_app_exec` tool and the settings route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {Record<string, unknown>} [rawConfig] - resolved Cordis config (volatile references for page fields).
 * @returns {void}
 */
export function apply(ctx, rawConfig = {}) {
    const config = rawConfig ?? {};
    const known = new Set(Object.keys(DEFAULTS));
    for (const key of Object.keys(config)) {
        if (!known.has(key)) {
            throw new Error(`${name}: unknown config key "${key}" (expected: ${[...known].join(", ")})`);
        }
    }
    const store = createStore({ dir: resolveStoreDir({ dir: config.storeDir, env: process.env }) });
    const text = stringsFor(optional(ctx, "i18n")?.locale);
    const logger = optional(ctx, "logger");
    const tokenManager = createTokenManager({
        store,
        refreshBufferSeconds: config.refreshBufferSeconds,
        apiTimeoutMs: config.apiTimeoutMs,
        logger,
    });
    const loadConfig = () => loadConfiguredAppConfig(config, store);

    const sweepTokenCache = async () => {
        try {
            const result = await pruneExpiredTokenCache(store.tokensDir);
            if (result.errors.length > 0) {
                logger?.warn?.(
                    `github-app: token cache cleanup had errors: ${result.errors
                        .map((item) => item.file)
                        .join(", ")}`,
                );
            }
        } catch (error) {
            logger?.warn?.(`github-app: token cache cleanup failed: ${error?.message ?? String(error)}`);
        }
    };
    void sweepTokenCache();
    const effect = optional(ctx, "effect");
    if (typeof effect === "function") {
        effect(() => {
            const timer = setInterval(() => {
                void sweepTokenCache();
            }, CACHE_SWEEP_INTERVAL_MS);
            timer.unref?.();
            return () => clearInterval(timer);
        });
    }

    const failedResult = () => ({
        card: "generic",
        content: [{ type: "text", text: text.presentResultFailed }],
    });

    ctx.tools.register(
        defineTool({
            name: "github_app_exec",
            description: DESCRIPTION,
            parameters: PARAMETERS,
            output: {
                schema: OUTPUT_SCHEMA,
                render: (_args, value) => renderExec(value),
            },
            async execute(args, exec) {
                const appConfig = await loadConfig();
                const scope = resolveScope(args);
                const cwd = await resolveWorkingDirectory(ctx, args, exec, logger);
                return runWithToken({
                    command: args.command,
                    cwd,
                    appConfig,
                    scope,
                    force: args.force === true,
                    signal: exec?.signal,
                    tokenManager,
                    timeoutMs: config.execTimeoutMs,
                    maxOutputChars: config.maxOutputChars,
                    gitIdentity: {
                        name: appConfig.gitUserName,
                        email: appConfig.gitUserEmail,
                    },
                });
            },
            isConcurrencySafe: () => true,
            presentCall(args) {
                return { card: "generic", title: text.presentExec(commandLabel(args?.command)), kind: "execute" };
            },
            presentResult(_args, result) {
                if (!result?.isError) return undefined;
                return failedResult();
            },
        }),
    );

    mountSettingsRoute(ctx, store, {
        refreshBufferSeconds: config.refreshBufferSeconds,
        getAppConfig: loadConfig,
    });
}

export { mountSettingsRoute };
