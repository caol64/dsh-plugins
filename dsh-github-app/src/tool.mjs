/**
 * Model-facing declaration for the `github_app_exec` tool: parameter spec,
 * output schema, description, render function and UI presentation strings.
 *
 * The parameter and output shapes use `defineTool`'s VALUE SCHEMA DSL (not raw
 * JSON Schema): required properties carry `required: true`, object nodes state
 * `additionalProperties` explicitly, and a DSL mistake throws `JsonSchemaError`
 * at activation time.
 */

/** Parameter spec passed to `defineTool` (VALUE SCHEMA DSL). */
export const PARAMETERS = {
    command: {
        type: "array",
        items: { type: "string" },
        required: true,
        description:
            'Command argv, e.g. ["gh","pr","list"]; executed without a shell. ' +
            'Use ["bash","-lc","..."] when shell features are needed.',
    },
    cwd: {
        type: "string",
        description:
            "Working directory for the command; a relative path resolves against the session working directory.",
    },
    repositories: {
        type: "array",
        items: { type: "string" },
        description:
            "Restrict the token to these repositories (`owner/repo` or `repo`); duplicates are merged. " +
            "Omit for every repository the installation can access.",
    },
    permissions: {
        type: "object",
        additionalProperties: true,
        description:
            'Narrow the token permissions, e.g. {"contents":"read"}; values may be "read", "write" or "admin". ' +
            "Omit to use the GitHub App installation's permissions.",
    },
    force: {
        type: "boolean",
        description: "Ignore a valid cached token and request a fresh installation token.",
    },
};

/** Canonical output schema for `github_app_exec` (VALUE SCHEMA DSL). */
export const OUTPUT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
        exit_code: { type: "integer", required: true },
        stdout: { type: "string", required: true },
        stderr: { type: "string", required: true },
        truncated: { type: "boolean", required: true },
    },
};

/** Model-facing description, kept short and focused on when to choose this tool. */
export const DESCRIPTION =
    "Run a command such as gh or git with a short-lived, scope-restricted GitHub App installation token " +
    "injected into its environment. Prefer this so the token stays out of the conversation; returns stdout, " +
    "stderr and the exit code. Commands run non-interactively (no editor prompts); pass -m for commit/tag " +
    "messages. GitHub SSH remotes are transparently rewritten to HTTPS with the token.";

/**
 * Render the exec tool result: exit code followed by bounded stdout/stderr.
 * @param {Record<string, unknown>} value - canonical value.
 * @returns {Array<{ type: "text", text: string }>} content blocks.
 */
export function renderExec(value) {
    const lines = [`exit_code: ${String(value.exit_code)}`];
    if (typeof value.stdout === "string" && value.stdout !== "") lines.push(value.stdout.replace(/\s+$/u, ""));
    if (typeof value.stderr === "string" && value.stderr !== "") lines.push(value.stderr.replace(/\s+$/u, ""));
    if (value.truncated === true) lines.push("[output truncated]");
    if (lines.length === 1) lines.push("(no output)");
    return [{ type: "text", text: lines.join("\n") }];
}

/** @typedef {{ presentExec: (label: string) => string, presentResultFailed: string }} Strings */

/** @type {Strings} */
const ZH = Object.freeze({
    presentExec: (label) => `GitHub App · ${label}`,
    presentResultFailed: "GitHub App 操作失败",
});

/** @type {Strings} */
const EN = Object.freeze({
    presentExec: (label) => `GitHub App · ${label}`,
    presentResultFailed: "GitHub App operation failed",
});

/**
 * Pick the UI presentation table for a locale tag.
 * @param {string | undefined} locale - DSH locale, e.g. `zh-CN` or `en`.
 * @returns {Strings} presentation strings.
 */
export function stringsFor(locale) {
    return String(locale ?? "")
        .toLowerCase()
        .startsWith("zh")
        ? ZH
        : EN;
}

/**
 * Short label for the exec call title.
 * @param {unknown} command - argv array or command string.
 * @returns {string} bounded label.
 */
export function commandLabel(command) {
    const first = Array.isArray(command) ? command[0] : command;
    const text = String(first ?? "").trim();
    return text === "" ? "…" : text.slice(0, 40);
}
