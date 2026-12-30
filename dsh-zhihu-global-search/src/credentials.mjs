/**
 * Secret resolution for the Zhihu Access Secret.
 *
 * The harness rule is "configuration carries references, never values", and this
 * plugin extends it: the secret lives in THIS plugin's own store
 * (`src/secret-store.mjs`), not in the machine-wide credential document. See
 * `docs/DEVELOPMENT-LOG.md` §4.14 for why.
 *
 * The Access Secret is stored ONLY in this plugin's own store and saved from
 * the configuration page; there is no environment-variable fallback. The value
 * is read per call, so a save reaches the next search without a restart.
 *
 * Nothing here puts the value into a returned view, a log line, or an error
 * message: callers receive the secret only to build a request header.
 */

/**
 * Reject configuration that would place a literal secret in the patch file.
 * @param {Record<string, unknown>} raw - loader config.
 * @param {string[]} allowed - known keys.
 * @throws {Error} naming the offending key and the supported alternatives.
 */
export function assertNoLiteralSecret(raw, allowed) {
    for (const key of Object.keys(raw ?? {})) {
        if (allowed.includes(key)) continue;
        if (/secret|token|api.?key|password/iu.test(key)) {
            throw new Error(
                `zhihu-global-search: config "${key}" is not supported — secrets never go in configuration. ` +
                    "Open Plugins → Zhihu global search → Settings and save the Access Secret there " +
                    "(it is stored in this plugin's own store).",
            );
        }
        throw new Error(`zhihu-global-search: unknown config key "${key}" (expected: ${allowed.join(", ")})`);
    }
}

/**
 * Build the per-call secret resolver used by the search pipeline.
 * @param {{ store?: { read: () => Promise<string | undefined> } | undefined }} options - the plugin's own store.
 * @returns {{ resolve: () => Promise<{ value: string, source: string } | undefined> }} resolver.
 */
export function createSecretResolver({ store }) {
    return {
        async resolve() {
            if (store && typeof store.read === "function") {
                try {
                    const stored = await store.read();
                    if (typeof stored === "string" && stored.trim() !== "") {
                        return { value: stored.trim(), source: "plugin" };
                    }
                } catch (error) {
                    // A broken store must not be silently skipped: the user would
                    // otherwise see "not configured" while a secret file exists.
                    throw new Error(
                        `读取插件存储失败：${error?.message ?? String(error)}。` +
                            "请在 插件 → 知乎全网搜索 → 设置 中检查并重新保存，或修复/删除损坏的存储文件后重试。",
                    );
                }
            }
            return undefined;
        },
    };
}