/**
 * Model-facing declaration for the `md_article` tool.
 *
 * The interface mirrors the MCP server from the upstream project: one tool
 * taking `url_or_path` (required) and `truncate_tokens` (optional), returning
 * Markdown. The parameter and output shapes use `defineTool`'s VALUE SCHEMA
 * DSL (required properties carry `required: true`; object nodes state
 * `additionalProperties` explicitly).
 */
import { TRUNCATE_MIN_VERSION } from "./env.mjs";

/** Model-facing description, identical to the MCP server's tool description. */
export const DESCRIPTION =
    "Fetch text content from a single web page (URL) or local HTML file, stripping navigation elements and boilerplate content. " +
    "Use this method in preference to `web_fetch`; fall back to `web_fetch` only upon failure.";

/** Parameter spec passed to `defineTool` (VALUE SCHEMA DSL). */
export const PARAMETERS = {
    url_or_path: {
        type: "string",
        required: true,
        description: "URL of a web page or path to a local HTML file.",
    },
    truncate_tokens: {
        type: "integer",
        description:
            "Truncate output to approximately this many tokens. Omit for full content.",
    },
};

/** Canonical output schema for `md_article` results. */
export const OUTPUT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
        markdown: { type: "string", required: true },
    },
};

/**
 * @typedef {{ notInstalled: string,
 *   oldVersion: (version: string) => string, emptyOutput: string,
 *   invalidUrl: string, invalidTargetType: string,
 *   targetNotFound: (path: string) => string, badScheme: (scheme: string) => string,
 *   invalidTruncate: string, retryFailed: (first: string, second: string) => string,
 *   presentFetching: (target: string) => string, presentResultFailed: string }} Strings
 */

/** @type {Strings} */
const ZH = Object.freeze({
    notInstalled:
        "未找到 mdcli；本插件不会自动安装它。请手动运行 pipx install omni-article-markdown（或 uv tool install omni-article-markdown）后重试，或在插件配置页填写 mdcli 的路径。",
    oldVersion: (version) =>
        `当前 mdcli 版本 ${version} 不支持 --truncate（需要 >= ${TRUNCATE_MIN_VERSION}）。请升级：uv tool upgrade omni-article-markdown（或 pipx upgrade omni-article-markdown），或先不传 truncate_tokens。`,
    emptyOutput: "mdcli 成功退出但没有输出任何内容。按提取失败处理：该页可能不是文章内容页。",
    invalidUrl: "url_or_path 必须是非空字符串（网页 URL 或本地 HTML 文件路径）。",
    invalidTargetType:
        "url_or_path 必须是 http(s) URL 或本地 HTML 文件（.html/.htm/.xhtml）。",
    targetNotFound: (path) => `本地 HTML 文件不存在：${path}。相对路径按当前工作目录解析。`,
    badScheme: (scheme) =>
        `不支持的 URL 协议「${scheme}」：只接受 http:// 或 https://，本地 HTML 请直接传文件路径或 file:// URL。`,
    invalidTruncate: "truncate_tokens 必须是大于等于 1 的整数。",
    retryFailed: (first, second) => `已自动重试一次仍失败。首次错误：${first}；重试错误：${second}`,
    presentFetching: (target) => `墨探 · 正在转换 ${target}`,
    presentResultFailed: "转换失败",
});

/** @type {Strings} */
const EN = Object.freeze({
    notInstalled:
        "mdcli was not found; this plugin does not install it automatically. Install it manually with pipx install omni-article-markdown (or uv tool install omni-article-markdown) and retry, or set the mdcli path on the plugin configuration page.",
    oldVersion: (version) =>
        `mdcli ${version} does not support --truncate (requires >= ${TRUNCATE_MIN_VERSION}). Upgrade with uv tool upgrade omni-article-markdown (or pipx upgrade omni-article-markdown), or omit truncate_tokens.`,
    emptyOutput:
        "mdcli exited successfully but produced no output. Treat it as an extraction failure: the page is probably not an article page.",
    invalidUrl: "url_or_path must be a non-empty string (a web URL or local HTML file path).",
    invalidTargetType: "url_or_path must be an http(s) URL or a local HTML file (.html/.htm/.xhtml).",
    targetNotFound: (path) => `Local HTML file not found: ${path}. Relative paths resolve against the working directory.`,
    badScheme: (scheme) =>
        `Unsupported URL scheme "${scheme}": use http:// or https://, or pass a local HTML file path or file:// URL.`,
    invalidTruncate: "truncate_tokens must be an integer greater than or equal to 1.",
    retryFailed: (first, second) => `Retried once and still failed. First error: ${first}; retry error: ${second}`,
    presentFetching: (target) => `Omni article · converting ${target}`,
    presentResultFailed: "Conversion failed",
});

/**
 * Pick the guidance table for a locale tag.
 * @param {string | undefined} locale - DSH locale, e.g. `zh-CN` or `en`.
 * @returns {Strings} guidance table.
 */
export function stringsFor(locale) {
    return String(locale ?? "")
        .toLowerCase()
        .startsWith("zh")
        ? ZH
        : EN;
}

/**
 * A short display label for a target: host for URLs, file name for paths.
 * @param {string} target - URL or path as given by the model.
 * @returns {string} compact label.
 */
export function shortLabel(target) {
    if (/^https?:\/\//iu.test(target)) {
        try {
            return new URL(target).host;
        } catch {
            return target;
        }
    }
    if (/^file:\/\//iu.test(target)) {
        try {
            return new URL(target).pathname.split("/").filter(Boolean).at(-1) ?? target;
        } catch {
            return target;
        }
    }
    return target.split(/[\\/]/u).filter(Boolean).at(-1) ?? target;
}
