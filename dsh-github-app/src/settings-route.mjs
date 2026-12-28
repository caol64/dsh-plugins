/**
 * The one Host route the GitHub App settings page calls.
 *
 * A static `dsh.client` bundle reaches the Host only through an exact Fetch
 * route (`POST /api/dsh-github-app/settings`). This module owns the wire
 * contract — path, request parsing, status mapping — so `index.mjs` stays a
 * thin mount and the browser has one documented endpoint.
 *
 * Only non-secret settings (App ID, Installation ID, private key PATH, API
 * base) cross this route. The private key contents and cached installation
 * tokens never do.
 */
import { createSettingsOperations } from "./settings.mjs";

/**
 * The exact Fetch route. Includes the `/api` prefix and satisfies the carrier's
 * `/api/<segment>/<segment>` grammar (`[A-Za-z0-9_$.-]+` per segment).
 */
export const SETTINGS_ROUTE = "/api/dsh-github-app/settings";

/** Operations accepted in the POST body's `op` field. */
export const SETTINGS_OPERATIONS = Object.freeze(["settings", "save", "clear"]);

/** Upper bound for the JSON request body. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * JSON response that must never be cached.
 * @param {unknown} body - payload.
 * @param {number} [status] - HTTP status.
 * @returns {Response} response.
 */
function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
}

/**
 * Parse one request body into `{ op, value }`.
 * @param {Request | { text: () => Promise<string> }} request - incoming request.
 * @returns {Promise<{ op: string, value: unknown }>} requested operation.
 * @throws {Error} for oversized, non-JSON, non-object bodies or unknown ops.
 */
export async function parseSettingsRequest(request) {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) throw new Error("request body is too large");
    let body;
    try {
        body = text.trim() === "" ? {} : JSON.parse(text);
    } catch {
        throw new Error("request body is not JSON");
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("request body is not an object");
    }
    const op = typeof body.op === "string" ? body.op : "settings";
    if (!SETTINGS_OPERATIONS.includes(op)) throw new Error(`unknown operation ${JSON.stringify(op)}`);
    return { op, value: body.value };
}

/**
 * Handle one settings request.
 * @param {{ operations: { settings: Function, save: Function, clear: Function },
 *   onWarn?: (message: string) => void }} dependencies - bound operations and logger hook.
 * @param {Request | { text: () => Promise<string> }} request - incoming request.
 * @returns {Promise<Response>} response.
 */
export async function handleSettingsRequest({ operations, onWarn }, request) {
    let parsed;
    try {
        parsed = await parseSettingsRequest(request);
    } catch (error) {
        return json({ ok: false, code: "bad-request", message: error?.message ?? String(error) }, 400);
    }
    try {
        const view =
            parsed.op === "save"
                ? await operations.save(parsed.value)
                : parsed.op === "clear"
                  ? await operations.clear()
                  : await operations.settings();
        return json({ ok: true, ...view });
    } catch (error) {
        onWarn?.(`settings ${parsed.op} failed: ${error?.message ?? String(error)}`);
        const status = typeof error?.status === "number" ? error.status : 500;
        const code = typeof error?.code === "string" ? error.code : "settings-failed";
        return json({ ok: false, code, message: error?.message ?? String(error) }, status);
    }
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
        /* fall through to the property form for hosts without `get` */
    }
    try {
        return ctx[key];
    } catch {
        return undefined;
    }
}

/**
 * Create the request handler for one plugin instance.
 * @param {{ ctx: object, store?: object, env?: Record<string, string | undefined>,
 *   refreshBufferSeconds?: number, now?: () => number }} options - route context, store, environment and cache settings.
 * @returns {(request: Request) => Promise<Response>} handler.
 */
export function createSettingsRoute({ ctx, store, env = process.env, refreshBufferSeconds = 300, now }) {
    const logger = optional(ctx, "logger");
    const operations = createSettingsOperations({ store, env, logger, refreshBufferSeconds, now });
    const onWarn = (message) => optional(ctx, "logger")?.warn?.(`github-app: ${message}`);
    return (request) => handleSettingsRequest({ operations, onWarn }, request);
}
