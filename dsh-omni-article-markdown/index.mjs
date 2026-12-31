/**
 * @yz-tech/dsh-omni-article-markdown — expose the 墨探 (mdcli) article-to-Markdown
 * converter as a native DeepSeek Harness tool.
 *
 * It mirrors the upstream MCP server's single `md_article(url_or_path,
 * truncate_tokens?)` tool as a native DSH tool, so no long-lived MCP process is
 * needed. The plugin locates `mdcli`, resolves local paths against the working
 * directory, forwards `--truncate`, retries once on transient failures, and
 * turns stderr into actionable guidance. It never installs mdcli; it installs
 * Playwright Chromium only when mdcli reports the browser is missing. It
 * registers no skill.
 *
 * @module @yz-tech/dsh-omni-article-markdown
 */
import { convertArticle } from "./src/convert.mjs";
import { Config, DEFAULTS } from "./src/config.mjs";
import { DETECT_ROUTE, createDetectRoute } from "./src/detect-route.mjs";
import { createProbeCache, probeMdcli } from "./src/env.mjs";
import { installBrowser } from "./src/setup.mjs";
import { DESCRIPTION, OUTPUT_SCHEMA, PARAMETERS, shortLabel, stringsFor } from "./src/tool.mjs";

/** Stable Cordis plugin row name; the npm package name is scoped. */
export const name = "omni-article-markdown";

/**
 * Required services. Cordis refuses (and throws on) property access to a
 * service that was not injected, so every `ctx.<service>` this plugin reads
 * must be listed here — an omitted one fails plugin activation and, because
 * `inject` lists required services, takes the whole startup down.
 *
 * Optional services (`workingDirectory`, `i18n`, `effect`) are deliberately
 * NOT listed: listing them would make the plugin mandatory for them, and this
 * package ships to deployments that may lack them.
 */
export const inject = ["tools"];

/**
 * Read an optional Cordis service without triggering its "without inject"
 * guard. A missing service yields `undefined` so the plugin can degrade.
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
 * Mount the read-only mdcli detection route used by the settings page to
 * auto-fill an empty command field and show a found/missing indicator.
 *
 * `connection` is not part of `inject`: headless hosts have no web carrier and
 * must still load the tool. The route carries no configuration writes and no
 * credentials; it only reports whether a candidate executable runs.
 * @param {object} ctx - plugin context.
 * @returns {void}
 */
export function mountDetectRoute(ctx) {
    if (typeof ctx?.inject !== "function") return;
    ctx.inject(["connection"], (inner) => {
        const connection = optional(inner, "connection");
        if (typeof connection?.fetch?.register !== "function") return;
        const dispose = connection.fetch.register({
            path: DETECT_ROUTE,
            methods: ["POST"],
            requestBody: "buffered",
            fetch: createDetectRoute({ ctx: inner }),
        });
        if (typeof dispose === "function") {
            optional(ctx, "effect")?.(() => () => {
                void dispose();
            });
        }
    });
}

export { Config, DEFAULTS } from "./src/config.mjs";

/**
 * Mount the `md_article` tool.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @param {Record<string, unknown>} [rawConfig] - loader config.
 * @returns {Promise<void>} after registration.
 */
export async function apply(ctx, config = {}) {
    const logger = optional(ctx, "logger");
    for (const key of Object.keys(config)) {
        if (key === "allowInstall") {
            logger?.warn?.(
                "%s: legacy config key allowInstall is ignored; mdcli is no longer installed automatically",
                name,
            );
            continue;
        }
        if (!Object.hasOwn(DEFAULTS, key)) {
            throw new Error(`${name}: unknown config key "${key}" (expected: ${Object.keys(DEFAULTS).join(", ")})`);
        }
    }
    const text = stringsFor(optional(ctx, "i18n")?.locale);

    const probe = createProbeCache(() => probeMdcli(String(config.command.get() ?? "").trim()));

    const { defineTool } = await import("@deepseek-ai/dsh-tools");

    const runtime = {
        probe: () => probe.get(),
        invalidateProbe: () => probe.invalidate(),
        installBrowser: (bin, signal) =>
            installBrowser({
                bin,
                timeoutMs: config.installTimeoutMs.get(),
                signal,
                onProgress: (line) => logger?.info?.("%s: chromium install: %s", name, line),
            }),
        run: (options) => import("./src/run.mjs").then(({ runMdcli }) => runMdcli(options)),
    };

    const buildTool = () =>
        defineTool({
            name: "md_article",
            description: DESCRIPTION,
            parameters: PARAMETERS,
            output: {
                schema: OUTPUT_SCHEMA,
                render(_args, value) {
                    return [{ type: "text", text: value.markdown }];
                },
            },
            async execute(args, exec) {
                let cwd = process.cwd();
                const workingDirectory = optional(ctx, "workingDirectory");
                if (exec.agent && workingDirectory?.ensure) {
                    try {
                        cwd = await workingDirectory.ensure(exec.agent, exec.signal);
                    } catch (error) {
                        logger?.warn?.(
                            "%s: working directory unavailable, using process cwd: %s",
                            name,
                            error.message,
                        );
                    }
                }
                const limits = {
                    timeoutMs: config.timeoutMs.get(),
                    noVerifySsl: config.noVerifySsl.get(),
                };
                return convertArticle(args, {
                    exec,
                    cwd,
                    runtime,
                    limits,
                    text,
                });
            },
            isConcurrencySafe: () => true,
            timeoutMs: config.timeoutMs.get() * 2 + 60_000,
            presentCall(args) {
                const target = shortLabel(String(args?.url_or_path ?? ""));
                return { card: "generic", title: text.presentFetching(target), kind: "fetch" };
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
            if (changed.has("command")) probe.invalidate();
            if (changed.has("timeoutMs")) registerTool();
        });
    }

    mountDetectRoute(ctx);

    optional(ctx, "effect")?.(() => () => {
        disposeTool?.();
        probe.invalidate();
    });
}
