import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { buildChildEnv, editorHintFor, runWithToken, validateCommand } from "../src/exec.mjs";
import { makeTempDir } from "./helpers.mjs";

function tokenManager(token = "tok-exec") {
    const calls = [];
    return {
        calls,
        async getToken(options) {
            calls.push(options);
            return { token, expires_at: "2099-01-01T00:00:00Z", fetched_at: new Date().toISOString(), permissions: {}, repository_selection: "all", repositories: [] };
        },
    };
}

test("validateCommand requires a non-empty argv array of strings", () => {
    assert.deepEqual(validateCommand(["gh", "pr", "list"]), ["gh", "pr", "list"]);
    assert.throws(() => validateCommand([]), /非空/u);
    assert.throws(() => validateCommand("gh pr list"), /非空/u);
    assert.throws(() => validateCommand(["gh", 1]), /command\[1\]/u);
    assert.throws(() => validateCommand(["gh", ""]), /command\[1\]/u);
});

test("buildChildEnv injects token credentials, overrides credential helpers and rewrites GitHub SSH URLs", () => {
    const env = buildChildEnv(
        { PATH: "/bin", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "a", GIT_CONFIG_VALUE_0: "b", KEEP: "yes" },
        { token: "tok", tokenFile: "/tmp/token", askpass: "/tmp/askpass.sh" },
    );
    assert.equal(env.GH_TOKEN, "tok");
    assert.equal(env.GITHUB_TOKEN, "tok");
    assert.equal(env.GIT_ASKPASS, "/tmp/askpass.sh");
    assert.equal(env.GIT_ASKPASS_REQUIRE, "force");
    assert.equal(env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(env.GIT_EDITOR, ":");
    assert.equal(env.GIT_SEQUENCE_EDITOR, ":");
    assert.equal(env.GIT_MERGE_AUTOEDIT, "no");
    assert.equal(env.GITHUB_APP_TOKEN_FILE, "/tmp/token");
    assert.equal(env.GIT_CONFIG_COUNT, "6");
    assert.equal(env.GIT_CONFIG_KEY_2, "credential.helper");
    assert.equal(env.GIT_CONFIG_VALUE_2, "");
    assert.equal(env.GIT_CONFIG_KEY_3, "url.https://github.com/.insteadOf");
    assert.equal(env.GIT_CONFIG_VALUE_3, "git@github.com:");
    assert.equal(env.GIT_CONFIG_KEY_4, "url.https://github.com/.insteadOf");
    assert.equal(env.GIT_CONFIG_VALUE_4, "ssh://git@github.com/");
    assert.equal(env.GIT_CONFIG_KEY_5, "url.https://github.com/.insteadOf");
    assert.equal(env.GIT_CONFIG_VALUE_5, "ssh://git@github.com:22/");
    assert.equal(env.KEEP, "yes");
    assert.equal(env.GIT_AUTHOR_NAME, undefined);
    assert.equal(env.GIT_COMMITTER_EMAIL, undefined);

    const fresh = buildChildEnv({}, { token: "t", tokenFile: "/t", askpass: "/a" });
    assert.equal(fresh.GIT_CONFIG_COUNT, "4");
    assert.equal(fresh.GIT_CONFIG_KEY_0, "credential.helper");
    assert.equal(fresh.GIT_CONFIG_VALUE_0, "");

    const identified = buildChildEnv(
        {},
        {
            token: "t",
            tokenFile: "/t",
            askpass: "/a",
            identity: { name: "Lei", email: "lei@example.com" },
        },
    );
    assert.equal(identified.GIT_AUTHOR_NAME, "Lei");
    assert.equal(identified.GIT_AUTHOR_EMAIL, "lei@example.com");
    assert.equal(identified.GIT_COMMITTER_NAME, "Lei");
    assert.equal(identified.GIT_COMMITTER_EMAIL, "lei@example.com");

    const nameOnly = buildChildEnv(
        {},
        { token: "t", tokenFile: "/t", askpass: "/a", identity: { name: "Lei" } },
    );
    assert.equal(nameOnly.GIT_AUTHOR_NAME, "Lei");
    assert.equal(nameOnly.GIT_COMMITTER_NAME, "Lei");
    assert.equal(nameOnly.GIT_AUTHOR_EMAIL, undefined);
    assert.equal(nameOnly.GIT_COMMITTER_EMAIL, undefined);

    const emailOnly = buildChildEnv(
        {},
        { token: "t", tokenFile: "/t", askpass: "/a", identity: { email: "lei@example.com" } },
    );
    assert.equal(emailOnly.GIT_AUTHOR_EMAIL, "lei@example.com");
    assert.equal(emailOnly.GIT_COMMITTER_EMAIL, "lei@example.com");
    assert.equal(emailOnly.GIT_AUTHOR_NAME, undefined);
    assert.equal(emailOnly.GIT_COMMITTER_NAME, undefined);

    const inherited = buildChildEnv(
        { GIT_AUTHOR_NAME: "local-name" },
        { token: "t", tokenFile: "/t", askpass: "/a" },
    );
    assert.equal(inherited.GIT_AUTHOR_NAME, "local-name");

    const ghe = buildChildEnv(
        {},
        { token: "t", tokenFile: "/t", askpass: "/a", apiBase: "https://ghe.example.com/api/v3" },
    );
    assert.equal(ghe.GIT_CONFIG_KEY_1, "url.https://ghe.example.com/.insteadOf");
    assert.equal(ghe.GIT_CONFIG_VALUE_1, "git@ghe.example.com:");

    const httpBase = buildChildEnv(
        {},
        { token: "t", tokenFile: "/t", askpass: "/a", apiBase: "http://ghe.example.com/api/v3" },
    );
    assert.equal(httpBase.GIT_CONFIG_COUNT, "1");
});

test("runWithToken injects credentials through temp files, returns output and cleans up", async () => {
    const manager = tokenManager();
    const script = `
        const fs = require("node:fs");
        const askpass = process.env.GIT_ASKPASS;
        const tokenFile = process.env.GITHUB_APP_TOKEN_FILE;
        console.log(JSON.stringify({
            gh: process.env.GH_TOKEN,
            github: process.env.GITHUB_TOKEN,
            askpass,
            tokenFile,
            askpassMode: (fs.statSync(askpass).mode & 0o777).toString(8),
            tokenMode: (fs.statSync(tokenFile).mode & 0o777).toString(8),
            askpassHasTokenRef: fs.readFileSync(askpass, "utf8").includes("GITHUB_APP_TOKEN_FILE"),
            token: fs.readFileSync(tokenFile, "utf8").trim(),
            helperKey: process.env.GIT_CONFIG_KEY_0,
            helperValue: process.env.GIT_CONFIG_VALUE_0,
            term: process.env.GIT_TERMINAL_PROMPT,
            require: process.env.GIT_ASKPASS_REQUIRE,
            editor: process.env.GIT_EDITOR,
            sequenceEditor: process.env.GIT_SEQUENCE_EDITOR,
            mergeAutoEdit: process.env.GIT_MERGE_AUTOEDIT,
            kept: process.env.KEEP_ME,
        }));
    `;
    const result = await runWithToken({
        command: [process.execPath, "-e", script],
        cwd: process.cwd(),
        appConfig: {},
        scope: {},
        tokenManager: manager,
        env: { PATH: process.env.PATH, KEEP_ME: "yes" },
    });
    assert.equal(result.exit_code, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.truncated, false);
    const info = JSON.parse(result.stdout);
    assert.equal(info.gh, "tok-exec");
    assert.equal(info.github, "tok-exec");
    assert.equal(info.askpassMode, "700");
    assert.equal(info.tokenMode, "600");
    assert.equal(info.askpassHasTokenRef, true);
    assert.equal(info.token, "tok-exec");
    assert.equal(info.helperKey, "credential.helper");
    assert.equal(info.helperValue, "");
    assert.equal(info.editor, ":");
    assert.equal(info.sequenceEditor, ":");
    assert.equal(info.mergeAutoEdit, "no");
    assert.equal(info.term, "0");
    assert.equal(info.require, "force");
    assert.equal(info.kept, "yes");
    await assert.rejects(() => access(info.askpass));
    await assert.rejects(() => access(info.tokenFile));
    assert.equal(manager.calls.length, 1);
});

test("runWithToken returns non-zero exit codes as data and bounds output", async () => {
    const manager = tokenManager();
    const failing = await runWithToken({
        command: [process.execPath, "-e", "process.stdout.write('out');process.stderr.write('err');process.exit(3)"],
        cwd: process.cwd(),
        appConfig: {},
        scope: {},
        tokenManager: manager,
        maxOutputChars: 2,
    });
    assert.equal(failing.exit_code, 3);
    assert.equal(failing.stdout, "ut");
    assert.equal(failing.stderr, "rr");
    assert.equal(failing.truncated, true);
});

test("runWithToken resolves cwd and reports spawn failures", async (t) => {
    const dir = await makeTempDir(t);
    const manager = tokenManager();
    const result = await runWithToken({
        command: [process.execPath, "-e", "console.log(process.cwd())"],
        cwd: dir,
        appConfig: {},
        scope: {},
        tokenManager: manager,
    });
    assert.equal(result.exit_code, 0);
    assert.ok(result.stdout.trim().endsWith(dir.split("/").at(-1)));

    await assert.rejects(
        () =>
            runWithToken({
                command: ["definitely-not-a-command-xyz"],
                cwd: dir,
                appConfig: {},
                scope: {},
                tokenManager: manager,
            }),
        /无法启动命令/u,
    );
});

test("runWithToken kills a hung command after timeoutMs and reports the timeout", async () => {
    const manager = tokenManager();
    const started = Date.now();
    await assert.rejects(
        () =>
            runWithToken({
                command: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
                cwd: process.cwd(),
                appConfig: {},
                scope: {},
                tokenManager: manager,
                timeoutMs: 100,
            }),
        (error) => /github_app_exec 超时（超过 100 ms）/u.test(error.message) && /execTimeoutMs/u.test(error.message),
    );
    assert.ok(Date.now() - started < 5_000, "timed-out command should be terminated promptly");
});

test("runWithToken times out even when a grandchild keeps stdout/stderr open", { timeout: 8_000 }, async () => {
    const manager = tokenManager();
    const script = `
        const { spawn } = require("node:child_process");
        spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
        setInterval(() => {}, 1000);
    `;
    const started = Date.now();
    await assert.rejects(
        () =>
            runWithToken({
                command: [process.execPath, "-e", script],
                cwd: process.cwd(),
                appConfig: {},
                scope: {},
                tokenManager: manager,
                timeoutMs: 100,
            }),
        /github_app_exec 超时（超过 100 ms）/u,
    );
    assert.ok(Date.now() - started < 6_000, "timeout must settle without waiting for an orphaned editor");
});

test("runWithToken kills the child on abort and rejects AbortError", async () => {
    const controller = new AbortController();
    const manager = tokenManager();
    const pending = runWithToken({
        command: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
        cwd: process.cwd(),
        appConfig: {},
        scope: {},
        tokenManager: manager,
        signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    controller.abort();
    await assert.rejects(() => pending, (error) => error.name === "AbortError");
});

test("runWithToken refuses Windows and an already-aborted signal", async () => {
    const manager = tokenManager();
    await assert.rejects(
        () =>
            runWithToken({
                command: ["gh"],
                cwd: process.cwd(),
                appConfig: {},
                scope: {},
                tokenManager: manager,
                platform: "win32",
            }),
        /仅支持 macOS \/ Linux/u,
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
        () =>
            runWithToken({
                command: ["gh"],
                cwd: process.cwd(),
                appConfig: {},
                scope: {},
                tokenManager: manager,
                signal: controller.signal,
            }),
        (error) => error.name === "AbortError",
    );
    assert.equal(manager.calls.length, 0);
});

test("runWithToken rewrites a GitHub SSH remote to HTTPS for child git commands", async () => {
    const result = await runWithToken({
        command: ["git", "ls-remote", "--get-url", "git@github.com:owner/repo.git"],
        cwd: process.cwd(),
        appConfig: { apiBase: "https://api.github.com" },
        scope: {},
        tokenManager: tokenManager(),
    });
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal(result.stdout.trim(), "https://github.com/owner/repo.git");
});

test("editorHintFor recommends -m only for editor/message failures", () => {
    assert.match(editorHintFor("fatal: no tag message?"), /-m <message>/u);
    assert.match(editorHintFor("Aborting commit due to empty commit message."), /-m <message>/u);
    assert.equal(editorHintFor("fatal: something else"), "");
});

test("runWithToken returns a -m hint when git needs a message and cannot open an editor", { timeout: 10_000 }, async (t) => {
    const dir = await makeTempDir(t);
    const manager = tokenManager();
    const env = {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_SYSTEM: "/dev/null",
    };
    const run = (command) =>
        runWithToken({
            command,
            cwd: dir,
            appConfig: { apiBase: "https://api.github.com" },
            scope: {},
            tokenManager: manager,
            env,
        });
    let result = await run(["git", "init", "-q"]);
    assert.equal(result.exit_code, 0, result.stderr);
    result = await run([
        "git",
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "-m",
        "init",
    ]);
    assert.equal(result.exit_code, 0, result.stderr);
    result = await run([
        "git",
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
    ]);
    assert.notEqual(result.exit_code, 0);
    assert.match(result.stderr, /empty commit message|editor/iu);
    assert.match(result.stderr, /提示：Git 需要 commit\/tag 消息/u);
    assert.match(result.stderr, /-m <message>/u);
});

test("runWithToken leaves missing identity fields to git.config", { timeout: 10_000 }, async (t) => {
    const dir = await makeTempDir(t);
    const manager = tokenManager();
    const env = {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_SYSTEM: "/dev/null",
    };
    const run = (command, extra = {}) =>
        runWithToken({
            command,
            cwd: dir,
            appConfig: { apiBase: "https://api.github.com" },
            scope: {},
            tokenManager: manager,
            env,
            ...extra,
        });
    const logIdentity = async () => {
        const result = await run(["git", "log", "-1", "--format=%an%n%ae%n%cn%n%ce"]);
        assert.equal(result.exit_code, 0, result.stderr);
        return result.stdout.trim().split(/\r?\n/u);
    };
    let result = await run(["git", "init", "-q"]);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal((await run(["git", "config", "user.name", "Local Name"])).exit_code, 0);
    assert.equal((await run(["git", "config", "user.email", "local@example.com"])).exit_code, 0);
    result = await run(["git", "commit", "--allow-empty", "-m", "local"]);
    assert.equal(result.exit_code, 0, result.stderr);
    assert.deepEqual(await logIdentity(), [
        "Local Name",
        "local@example.com",
        "Local Name",
        "local@example.com",
    ]);

    result = await run(["git", "commit", "--allow-empty", "-m", "name-only"], {
        gitIdentity: { name: "Override Name" },
    });
    assert.equal(result.exit_code, 0, result.stderr);
    assert.deepEqual(await logIdentity(), [
        "Override Name",
        "local@example.com",
        "Override Name",
        "local@example.com",
    ]);
});

test("runWithToken times out even when a detached grandchild keeps stdout/stderr open", { timeout: 10_000 }, async (t) => {
    const dir = await makeTempDir(t);
    const pidFile = path.join(dir, "grandchild.pid");
    const script = `
        const { spawn } = require("node:child_process");
        const fs = require("node:fs");
        const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
            stdio: ["ignore", "inherit", "inherit"],
            detached: true,
        });
        fs.writeFileSync(process.env.PIDFILE, String(child.pid));
        child.unref();
        setInterval(() => {}, 1000);
    `;
    let grandchildPid;
    try {
        const started = Date.now();
        await assert.rejects(
            () =>
                runWithToken({
                    command: [process.execPath, "-e", script],
                    cwd: process.cwd(),
                    appConfig: {},
                    scope: {},
                    tokenManager: tokenManager(),
                    timeoutMs: 100,
                    env: { PATH: process.env.PATH, PIDFILE: pidFile },
                }),
            /github_app_exec 超时（超过 100 ms）/u,
        );
        assert.ok(Date.now() - started < 8_000, "hard settle must return even when a detached child keeps pipes");
    } finally {
        try {
            grandchildPid = Number.parseInt(await readFile(pidFile, "utf8"), 10);
        } catch {
            /* process may not have started */
        }
        if (Number.isInteger(grandchildPid) && grandchildPid > 0) {
            try {
                process.kill(grandchildPid, "SIGKILL");
            } catch {
                /* already gone */
            }
        }
    }
});
