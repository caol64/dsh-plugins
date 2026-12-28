/**
 * Run one command with a short-lived GitHub App installation token injected into
 * its environment. Nothing is written to the user's git config or `gh` state:
 * credentials live in a per-command temporary directory (mode 0700) and are
 * removed when the command ends, exactly like the original CLI's `exec`.
 */
import { spawn } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

/** Time a SIGTERM'd child gets before SIGKILL. */
const KILL_GRACE_MS = 2_000;

/** Extra time after SIGKILL before the tool settles even without a `close` event. */
const HARD_SETTLE_MARGIN_MS = 250;

/** Askpass script: answers git's username/password prompts from the temp token file. */
const ASKPASS_SCRIPT = `#!/bin/sh
case "$1" in
  *Username*|*username*|*用户名*) printf "%s\\n" "x-access-token" ;;
  *Password*|*password*|*密码*) cat "$GITHUB_APP_TOKEN_FILE" ;;
  *) printf "\\n" ;;
esac
`;

/**
 * Validate a command argv array.
 * @param {unknown} command - model-supplied argv.
 * @returns {string[]} validated argv.
 * @throws {Error} when empty or not an array of strings.
 */
export function validateCommand(command) {
    if (!Array.isArray(command) || command.length === 0) {
        throw new Error("command 必须是非空的参数数组，例如 [\"gh\", \"pr\", \"list\"]。");
    }
    const argv = command.map((item, index) => {
        if (typeof item !== "string") throw new Error(`command[${index}] 必须是字符串。`);
        if (item === "") throw new Error(`command[${index}] 不能为空字符串。`);
        return item;
    });
    return argv;
}

/**
 * Git config overrides that make GitHub SSH remotes inside the child use the
 * injected HTTPS token instead. The rewrite stays in this process environment
 * and never edits the repository's `.git/config`.
 * @param {string} [apiBase] - configured GitHub API base.
 * @returns {Array<[string, string]>} `[key, value]` GIT_CONFIG entries.
 */
function sshToHttpsConfig(apiBase = "https://api.github.com") {
    let url;
    try {
        url = new URL(apiBase);
    } catch {
        return [];
    }
    if (url.protocol !== "https:") return [];
    const webHost = url.hostname === "api.github.com" ? "github.com" : url.hostname;
    const base = `https://${webHost}/`;
    return [
        [`url.${base}.insteadOf`, `git@${webHost}:`],
        [`url.${base}.insteadOf`, `ssh://git@${webHost}/`],
        [`url.${base}.insteadOf`, `ssh://git@${webHost}:22/`],
    ];
}

/**
 * Build the environment for the child process, including the temporary
 * credential handoff, the credential.helper override, SSH→HTTPS URL rewrites
 * and an optional Git author/committer identity.
 * @param {Record<string, string | undefined>} baseEnv - process environment.
 * @param {{ token: string, tokenFile: string, askpass: string, apiBase?: string,
 *   identity?: { name?: string, email?: string } }} credentials - temp credential paths and optional settings.
 * @returns {Record<string, string | undefined>} child environment.
 */
export function buildChildEnv(baseEnv, { token, tokenFile, askpass, apiBase, identity }) {
    const env = {
        ...baseEnv,
        GH_TOKEN: token,
        GITHUB_TOKEN: token,
        GIT_ASKPASS: askpass,
        GIT_ASKPASS_REQUIRE: "force",
        GIT_TERMINAL_PROMPT: "0",
        // Commands run without a TTY/editor; fail fast instead of waiting on an editor.
        GIT_EDITOR: ":",
        GIT_SEQUENCE_EDITOR: ":",
        GIT_MERGE_AUTOEDIT: "no",
        GITHUB_APP_TOKEN_FILE: tokenFile,
    };
    if (identity?.name) {
        env.GIT_AUTHOR_NAME = identity.name;
        env.GIT_COMMITTER_NAME = identity.name;
    }
    if (identity?.email) {
        env.GIT_AUTHOR_EMAIL = identity.email;
        env.GIT_COMMITTER_EMAIL = identity.email;
    }
    const configs = [["credential.helper", ""], ...sshToHttpsConfig(apiBase)];
    const parsedCount = Number.parseInt(baseEnv.GIT_CONFIG_COUNT ?? "", 10);
    const count = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : 0;
    env.GIT_CONFIG_COUNT = String(count + configs.length);
    for (const [index, [key, value]] of configs.entries()) {
        env[`GIT_CONFIG_KEY_${count + index}`] = key;
        env[`GIT_CONFIG_VALUE_${count + index}`] = value;
    }
    return env;
}

/**
 * Detect Git failures caused by a missing commit/tag message requiring an
 * editor, and return an actionable hint recommending `-m`.
 * @param {string} stderr - captured Git stderr.
 * @returns {string} hint text, or empty string when not applicable.
 */
export function editorHintFor(stderr) {
    const text = String(stderr ?? "");
    const matches = [
        /no tag message\?/iu,
        /Aborting commit due to empty commit message/iu,
        /empty commit message/iu,
        /problem with the editor/iu,
    ];
    if (!matches.some((pattern) => pattern.test(text))) return "";
    return (
        "提示：Git 需要 commit/tag 消息但当前是非交互执行，无法打开编辑器；" +
        '请为 commit 或 annotated tag 传入 -m <message>（例如 git tag -a v0.2.7 -m "release v0.2.7"）。'
    );
}

/**
 * Run an argv command with a scoped token in its environment.
 * @param {{ command: string[], cwd: string,
 *   appConfig: object, scope: object, force?: boolean, signal?: AbortSignal,
 *   tokenManager: { getToken: Function }, timeoutMs?: number, maxOutputChars?: number,
 *   gitIdentity?: { name?: string, email?: string },
 *   env?: Record<string, string | undefined>, platform?: string }} options - command and token context.
 * @returns {Promise<{ exit_code: number, stdout: string, stderr: string, truncated: boolean }>} command result.
 */
export async function runWithToken({
    command,
    cwd,
    appConfig,
    scope,
    force = false,
    signal,
    tokenManager,
    timeoutMs = 120_000,
    gitIdentity,
    maxOutputChars = 64_000,
    env = process.env,
    platform = process.platform,
}) {
    const argv = validateCommand(command);
    if (platform === "win32") {
        throw new Error("github_app_exec 目前仅支持 macOS / Linux（依赖 GIT_ASKPASS shell 脚本）。");
    }
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new Error("timeoutMs 必须是正数（毫秒）。");
    }
    if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");

    const entry = await tokenManager.getToken({ appConfig, scope, force, signal });
    if (signal?.aborted) throw new DOMException("github_app aborted", "AbortError");
    let temporaryDir;
    let abortListener;
    let killTimer;
    let forceTimer;
    try {
        temporaryDir = await mkdtemp(path.join(os.tmpdir(), "dsh-github-app-"));
        await chmod(temporaryDir, 0o700);
        const tokenFile = path.join(temporaryDir, "token");
        const askpass = path.join(temporaryDir, "askpass.sh");
        await writeFile(tokenFile, `${entry.token}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
        await chmod(tokenFile, 0o600);
        await writeFile(askpass, ASKPASS_SCRIPT, { encoding: "utf8", mode: 0o700, flag: "wx" });
        await chmod(askpass, 0o700);

        const childEnv = buildChildEnv(env, {
            token: entry.token,
            tokenFile,
            askpass,
            apiBase: appConfig?.apiBase,
            identity: gitIdentity,
        });
        return await new Promise((resolve, reject) => {
            let settled = false;
            let aborted = false;
            let timedOut = false;
            let truncated = false;
            let timeoutTimer;
            let stdout = "";
            let stderr = "";
            const stdoutDecoder = new StringDecoder("utf8");
            const stderrDecoder = new StringDecoder("utf8");
            const append = (current, chunk) => {
                const next = current + chunk;
                if (next.length <= maxOutputChars) return next;
                truncated = true;
                return next.slice(next.length - maxOutputChars);
            };
            const finish = (handler, value) => {
                if (settled) return;
                settled = true;
                if (timeoutTimer) clearTimeout(timeoutTimer);
                if (killTimer) clearTimeout(killTimer);
                if (forceTimer) clearTimeout(forceTimer);
                if (abortListener) signal?.removeEventListener("abort", abortListener);
                handler(value);
            };
            const timeoutError = () =>
                new Error(
                    `github_app_exec 超时（超过 ${timeoutMs} ms），已终止命令：${argv.join(" ")}。` +
                        "可在 profile 的 cordis.patch.yml 调大 execTimeoutMs。",
                );

            let child;
            try {
                child = spawn(argv[0], argv.slice(1), {
                    cwd,
                    env: childEnv,
                    stdio: ["ignore", "pipe", "pipe"],
                    windowsHide: true,
                    // Make the child a process-group leader so termination also reaches
                    // editors or other grandchildren that may hold the stdio pipes.
                    detached: true,
                });
            } catch (error) {
                finish(reject, new Error(`无法启动命令 ${argv[0]}：${error?.message ?? String(error)}`));
                return;
            }

            const killGroup = (killSignal) => {
                if (!child?.pid) return;
                try {
                    process.kill(-child.pid, killSignal);
                } catch (error) {
                    if (error?.code !== "ESRCH") {
                        try {
                            child.kill(killSignal);
                        } catch {
                            /* already gone */
                        }
                    }
                }
            };
            const terminate = (reason) => {
                if (reason === "aborted") aborted = true;
                else timedOut = true;
                killGroup("SIGTERM");
                if (!killTimer) {
                    killTimer = setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
                }
                if (!forceTimer) {
                    // A surviving grandchild can keep the stdio pipes open so `close`
                    // never fires; guarantee the tool settles after the SIGKILL grace.
                    forceTimer = setTimeout(() => {
                        child.stdout?.destroy();
                        child.stderr?.destroy();
                        child.unref?.();
                        if (aborted) finish(reject, new DOMException("github_app aborted", "AbortError"));
                        else finish(reject, timeoutError());
                    }, KILL_GRACE_MS + HARD_SETTLE_MARGIN_MS);
                }
            };

            abortListener = () => terminate("aborted");
            signal?.addEventListener("abort", abortListener, { once: true });
            timeoutTimer = setTimeout(() => terminate("timeout"), timeoutMs);

            child.stdout?.on("data", (chunk) => {
                stdout = append(stdout, stdoutDecoder.write(chunk));
            });
            child.stderr?.on("data", (chunk) => {
                stderr = append(stderr, stderrDecoder.write(chunk));
            });
            child.on("error", (error) => {
                finish(reject, new Error(`无法启动命令 ${argv[0]}：${error?.message ?? String(error)}`));
            });
            child.on("close", (code) => {
                stdout = append(stdout, stdoutDecoder.end());
                stderr = append(stderr, stderrDecoder.end());
                if (aborted) {
                    finish(reject, new DOMException("github_app aborted", "AbortError"));
                    return;
                }
                if (timedOut) {
                    finish(reject, timeoutError());
                    return;
                }
                const exitCode = code ?? 1;
                const hint = exitCode !== 0 ? editorHintFor(stderr) : "";
                if (hint !== "") {
                    stderr = `${stderr}${stderr === "" || stderr.endsWith("\n") ? "" : "\n"}${hint}\n`;
                }
                finish(resolve, { exit_code: exitCode, stdout, stderr, truncated });
            });
            if (signal?.aborted) abortListener();
        });
    } finally {
        if (temporaryDir) await rm(temporaryDir, { recursive: true, force: true }).catch(() => {});
    }
}
