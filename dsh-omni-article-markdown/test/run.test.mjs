import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { buildArgs, errorMessage, isTokenBudget, runMdcli } from "../src/run.mjs";

const FAKE = fileURLToPath(new URL("./fixtures/fake-mdcli.mjs", import.meta.url));

/** Run the fake binary with knobs and return its classified outcome. */
async function run(dir, { args = ["parse", "https://example.com"], env = {}, timeoutMs = 10_000, signal } = {}) {
    const previous = {};
    for (const [key, value] of Object.entries(env)) {
        previous[key] = process.env[key];
        process.env[key] = value;
    }
    try {
        return await runMdcli({ bin: FAKE, args, cwd: dir, timeoutMs, signal });
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

test("buildArgs omits --truncate unless a budget is a positive integer", () => {
    assert.deepEqual(buildArgs({ target: "u" }), ["parse", "u"]);
    assert.deepEqual(buildArgs({ target: "u", truncateTokens: 0 }), ["parse", "u"]);
    assert.deepEqual(buildArgs({ target: "u", truncateTokens: "300" }), ["parse", "u"]);
    assert.deepEqual(buildArgs({ target: "u", truncateTokens: 300 }), ["parse", "u", "--truncate", "300"]);
    assert.deepEqual(buildArgs({ target: "u", truncateTokens: 800 }), ["parse", "u", "--truncate", "800"]);
});

test("buildArgs maps the server-level noVerifySsl option", () => {
    assert.deepEqual(buildArgs({ target: "u", noVerifySsl: true }), ["parse", "u", "--no-verify-ssl"]);
    assert.deepEqual(buildArgs({ target: "u", truncateTokens: 300, noVerifySsl: true }), [
        "parse",
        "u",
        "--truncate",
        "300",
        "--no-verify-ssl",
    ]);
});

test("isTokenBudget rejects zero, floats, and non-numbers", () => {
    assert.equal(isTokenBudget(1), true);
    assert.equal(isTokenBudget(0), false);
    assert.equal(isTokenBudget(1.5), false);
    assert.equal(isTokenBudget("300"), false);
    assert.equal(isTokenBudget(undefined), false);
});

test("errorMessage prefers the last Error: line", () => {
    assert.equal(
        errorMessage("Traceback\nValueError\nError: Failed to extract article content.\n", 1),
        "Failed to extract article content.",
    );
    assert.equal(errorMessage("", 3), "mdcli exited with code 3 and no error message");
});

test("runMdcli returns Markdown and the truncated Markdown unchanged", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-run-"));
    const plain = await run(dir);
    assert.equal(plain.kind, "ok");
    assert.match(plain.stdout, /^# Title/u);

    const truncated = await run(dir, { args: ["parse", "https://example.com", "--truncate", "300"] });
    assert.equal(truncated.kind, "ok");
    assert.ok(truncated.stdout.trimEnd().endsWith("…[truncated]"));
});

test("runMdcli classifies a failure with its exit code", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-run-"));
    const result = await run(dir, { env: { FAKE_MDCLI_MODE: "error" } });
    assert.equal(result.kind, "error");
    assert.equal(result.exitCode, 1);
    assert.equal(result.message, "Failed to extract article content.");
});

test("runMdcli survives an empty successful run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-run-"));
    const result = await run(dir, { env: { FAKE_MDCLI_MODE: "empty" } });
    assert.equal(result.kind, "ok");
    assert.equal(result.stdout, "");
});

test("runMdcli times out and kills the child", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-run-"));
    const started = Date.now();
    const result = await run(dir, { env: { FAKE_MDCLI_SLEEP_MS: "5000" }, timeoutMs: 150 });
    assert.equal(result.kind, "timeout");
    assert.ok(Date.now() - started < 4000, "should not wait for the child to finish");
});

test("runMdcli reports an abort as aborted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-run-"));
    const controller = new AbortController();
    const pending = run(dir, { env: { FAKE_MDCLI_SLEEP_MS: "5000" }, signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    const result = await pending;
    assert.equal(result.kind, "aborted");
});

test("runMdcli fails cleanly when the binary does not exist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-run-"));
    const result = await runMdcli({ bin: join(dir, "missing-mdcli"), args: ["parse", "u"], cwd: dir, timeoutMs: 1000 });
    assert.equal(result.kind, "error");
    assert.match(result.message, /ENOENT|no such file/u);
});
