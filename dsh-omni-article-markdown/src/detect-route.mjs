/**
 * Read-only mdcli detection route for the plugin's settings page.
 *
 * The page cannot inspect Host paths, so an empty command field asks this
 * exact Fetch route to search the default locations. The response reports the
 * resolved absolute path and version so the page can auto-fill the field and
 * show a found/missing indicator. This route never saves configuration and
 * never installs mdcli.
 */
import { probeMdcli } from "./env.mjs";

/** The exact Fetch route used by the settings page. */
export const DETECT_ROUTE = "/api/dsh-omni-article-markdown/detect";

/** Upper bound for the request body; the body is one short JSON object. */
const MAX_BODY_BYTES = 4 * 1024;

/** Upper bound for a submitted command; the field is a path or executable name. */
const MAX_COMMAND_LENGTH = 4096;

/**
 * JSON response that must never be cached.
 * @param {unknown} body - payload.
 * @param {number} [status] - HTTP status.
 * @returns {Response} the response.
 */
function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
}

/**
 * Parse one detection request into `{ command }`.
 * @param {Request | { text: () => Promise<string> }} request - incoming request.
 * @returns {Promise<{ command: string }>} the trimmed command; empty means default discovery.
 * @throws {Error} for an oversized body, non-JSON, a non-object body, or a bad command type.
 */
export async function parseDetectRequest(request) {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw new Error("request body is too large");
    let body;
    try {
        body = text.trim() === "" ? {} : JSON.parse(text);
    } catch {
        throw new Error("request body is not JSON");
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("request body is not an object");
    }
    if (body.command !== undefined && typeof body.command !== "string") {
        throw new Error("command must be a string");
    }
    const command = typeof body.command === "string" ? body.command.trim() : "";
    if (command.length > MAX_COMMAND_LENGTH) throw new Error("command is too long");
    return { command };
}

/**
 * Handle one detection request.
 * @param {{ probe?: (command: string) => Promise<import('./env.mjs').ProbeResult>,
 *   onWarn?: (message: string) => void }} dependencies - probe function and logger hook.
 * @param {Request | { text: () => Promise<string> }} request - incoming request.
 * @returns {Promise<Response>} the response.
 */
export async function handleDetectRequest({ probe = probeMdcli, onWarn }, request) {
    let parsed;
    try {
        parsed = await parseDetectRequest(request);
    } catch (error) {
        return json({ ok: false, code: "bad-request", message: error?.message ?? String(error) }, 400);
    }
    try {
        const result = await probe(parsed.command);
        const found = result?.installed === true;
        return json({
            ok: true,
            found,
            bin: found && typeof result.bin === "string" ? result.bin : null,
            version: found && typeof result.version === "string" ? result.version : null,
            defaultSearch: parsed.command === "",
        });
    } catch (error) {
        // Do not forward arbitrary command output to the page; keep the error
        // detail in the Host log and give the page a stable failure shape.
        onWarn?.(`detect failed: ${error?.message ?? String(error)}`);
        return json({ ok: false, code: "detect-failed", message: "mdcli detection failed" }, 500);
    }
}

/**
 * Create the request handler for one plugin instance.
 * @param {{ ctx?: object, probe?: (command: string) => Promise<import('./env.mjs').ProbeResult> }} [options] -
 *   route context and optional probe function for tests.
 * @returns {(request: Request) => Promise<Response>} the handler.
 */
export function createDetectRoute({ ctx, probe = probeMdcli } = {}) {
    const onWarn = (message) => optional(ctx, "logger")?.warn?.("omni-article-markdown: %s", message);
    return (request) => handleDetectRequest({ probe, onWarn }, request);
}

/**
 * Read an optional Cordis service without triggering its "without inject" guard.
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
