/**
 * One `md_article` conversion: resolve the target, make sure mdcli is usable,
 * run it, retry once on transient failures, and project the canonical result.
 *
 * The target normalization mirrors the MCP server from the upstream project:
 * trim the input, accept http(s) URLs or local `.html` / `.htm` / `.xhtml`
 * files (plain or `file://` paths), and reject other targets. The plugin only
 * adds DSH-specific path resolution against the session working directory.
 */
import { stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { supportsTruncate } from "./env.mjs";
import { classifyFailure, shouldRetry } from "./errors.mjs";
import { buildArgs, isTokenBudget, runMdcli } from "./run.mjs";

/** Failure text that means mdcli needs a Playwright browser. */
const BROWSER_HINT = /playwright|chromium|executable doesn't exist/i;

/** Remote targets are used verbatim; everything else is a local path. */
const REMOTE = /^https?:\/\//iu;

/** Any other scheme is a mistake worth naming, never a relative file path. */
const FOREIGN_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu;

/** Local files accepted by the MCP server and this plugin. */
const HTML_EXTENSIONS = new Set([".html", ".htm", ".xhtml"]);

/**
 * @typedef {{ target: string, truncateTokens?: unknown, noVerifySsl?: boolean }} RunRequest
 * @typedef {import('./env.mjs').ProbeResult} ProbeResult
 */

/**
 * Thin seam over the modules that touch the OS, so tests can substitute them.
 * @typedef {{ probe: () => Promise<ProbeResult>, invalidateProbe: () => void,
 *   installBrowser: (bin: string, signal: AbortSignal | undefined) => Promise<{ ok: boolean, output: string }>,
 *   run: (options: Parameters<typeof runMdcli>[0]) => ReturnType<typeof runMdcli> }} Runtime
 */

/**
 * @typedef {{ exec: { signal: AbortSignal },
 *   cwd: string, runtime: Runtime,
 *   limits: { timeoutMs: number, noVerifySsl?: boolean },
 *   text: import('./tool.mjs').Strings }} ConvertContext
 */

/**
 * Validate and resolve the tool's `url_or_path` argument.
 * @param {unknown} urlOrPath - target as given by the model.
 * @param {string} cwd - working directory for relative local paths.
 * @param {import('./tool.mjs').Strings} text - localized wording.
 * @returns {Promise<string>} the remote URL or the absolute local file path.
 * @throws {Error} when the target is empty, the wrong type, or missing on disk.
 */
export async function resolveTarget(urlOrPath, cwd, text) {
    const target = typeof urlOrPath === "string" ? urlOrPath.trim() : "";
    if (target === "") throw new Error(text.invalidUrl);
    if (REMOTE.test(target)) return target;

    let local = target;
    if (/^file:\/\//iu.test(target)) {
        try {
            local = fileURLToPath(target);
        } catch {
            throw new Error(text.invalidTargetType);
        }
    } else {
        const scheme = FOREIGN_SCHEME.exec(target);
        if (scheme) throw new Error(text.badScheme(scheme[0]));
    }

    if (!HTML_EXTENSIONS.has(extname(local).toLowerCase())) {
        throw new Error(text.invalidTargetType);
    }
    const absolute = resolve(cwd, local);
    let info;
    try {
        info = await stat(absolute);
    } catch {
        throw new Error(text.targetNotFound(absolute));
    }
    if (!info.isFile()) throw new Error(text.targetNotFound(absolute));
    return absolute;
}

/**
 * Project a successful attempt into the tool's canonical output value.
 * @param {Extract<import('./run.mjs').RunResult, { kind: 'ok' }>} result - successful attempt.
 * @param {import('./tool.mjs').Strings} text - wording.
 * @returns {{ markdown: string }} schema-conforming value.
 * @throws {Error} when a successful run produced nothing usable.
 */
export function projectResult(result, text) {
    if (result.stdout.trim() === "") throw new Error(text.emptyOutput);
    return { markdown: result.stdout };
}

/**
 * Convert one article.
 * @param {{ url_or_path?: string, truncate_tokens?: number }} args - tool arguments.
 * @param {ConvertContext} context - runtime seam, working directory, limits, and wording.
 * @returns {Promise<{ markdown: string }>} canonical tool output.
 * @throws {Error} with model-actionable guidance on failure.
 */
export async function convertArticle(args, context) {
    const { exec, cwd, runtime, limits, text } = context;
    const raw = typeof args?.url_or_path === "string" ? args.url_or_path.trim() : "";
    if (raw === "") throw new Error(text.invalidUrl);
    if (args.truncate_tokens !== undefined && !isTokenBudget(args.truncate_tokens)) {
        throw new Error(text.invalidTruncate);
    }

    /** @type {RunRequest} */
    const request = {
        target: await resolveTarget(raw, cwd, text),
        truncateTokens: args.truncate_tokens,
        noVerifySsl: limits.noVerifySsl === true,
    };

    const attempt = () => runAttempt(request, { exec, cwd, runtime, limits, text });

    await ensureTool(request, context);
    let result = await attempt();

    if (result.kind === "error" && BROWSER_HINT.test(result.message)) {
        const info = await runtime.probe();
        const install = await runtime.installBrowser(info.bin, exec.signal);
        if (install.ok && !exec.signal.aborted) {
            result = await attempt();
        }
    }

    if (result.kind === "aborted") throw new DOMException("md_article aborted", "AbortError");
    if (result.kind === "ok") return projectResult(result, text);

    const failure =
        result.kind === "timeout" ? classifyFailure("", { kind: "timeout" }) : classifyFailure(result.message);
    if (!shouldRetry(failure) || exec.signal.aborted) throw new Error(failure.message);

    const retried = await attempt();
    if (retried.kind === "aborted") throw new DOMException("md_article aborted", "AbortError");
    if (retried.kind === "ok") return projectResult(retried, text);
    throw new Error(text.retryFailed(failure.message, describe(retried)));
}

/**
 * Describe a non-ok attempt inside a retry summary.
 * @param {import('./run.mjs').RunResult} result - finished attempt.
 * @returns {string} one-line description.
 */
function describe(result) {
    if (result.kind === "timeout") return "mdcli timeout";
    if (result.kind === "error") return result.message;
    return "mdcli did not finish";
}

/**
 * Ensure mdcli is available and the requested options are supported.
 * @param {RunRequest} request - normalized request.
 * @param {ConvertContext} context - runtime seam and wording.
 * @returns {Promise<ProbeResult>} the usable probe result.
 * @throws {Error} when mdcli is missing or too old.
 */
async function ensureTool(request, { runtime, text }) {
    const info = await runtime.probe();
    if (!info.installed) throw new Error(text.notInstalled);
    if (request.truncateTokens !== undefined && !supportsTruncate(info)) {
        throw new Error(text.oldVersion(info.version ?? "unknown"));
    }
    return info;
}

/**
 * Run mdcli once for a request whose tooling is already ensured.
 * @param {RunRequest} request - normalized request.
 * @param {ConvertContext} context - runtime seam and working directory.
 * @returns {Promise<import('./run.mjs').RunResult>} classified outcome.
 */
async function runAttempt(request, { exec, cwd, runtime, limits }) {
    const info = await runtime.probe();
    return runtime.run({
        bin: info.bin,
        args: buildArgs(request),
        cwd,
        timeoutMs: limits.timeoutMs,
        signal: exec.signal,
    });
}
