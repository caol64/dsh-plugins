import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import { convertArticle, projectResult, resolveTarget } from "../src/convert.mjs";
import { stringsFor } from "../src/tool.mjs";

const text = stringsFor("zh-CN");

/**
 * Build a runtime seam that replays scripted outcomes.
 * @param {Array<object>} script - outcomes returned by successive `run` calls.
 * @param {object} [overrides] - probe/install overrides.
 */
function fakeRuntime(script, overrides = {}) {
    const calls = { run: [], browser: 0 };
    let index = 0;
    const runtime = {
        calls,
        probe: async () => ({
            installed: overrides.installed ?? true,
            bin: "/fake/mdcli",
            version: overrides.version ?? "0.2.4",
            versionParts: (overrides.version ?? "0.2.4").split(".").map(Number),
            error: null,
        }),
        invalidateProbe: () => {},
        installBrowser: async () => {
            calls.browser += 1;
            return { ok: true, output: "" };
        },
        run: async (options) => {
            calls.run.push(options);
            const outcome = script[Math.min(index, script.length - 1)];
            index += 1;
            return outcome;
        },
    };
    return runtime;
}

const exec = () => ({
    signal: new AbortController().signal,
});

const ok = (stdout) => ({
    kind: "ok",
    stdout,
    stderrLines: [],
    argv: [],
});
const failed = (message) => ({
    kind: "error",
    exitCode: 1,
    signal: null,
    message,
    stderr: message,
    stderrLines: [],
    argv: [],
});
const limited = (runtime, overrides = {}) => ({ timeoutMs: 1000, ...overrides });

test("resolveTarget keeps http(s) URLs verbatim", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    assert.equal(await resolveTarget("https://example.com/a", dir, text), "https://example.com/a");
    assert.equal(await resolveTarget("  http://example.com/b  ", dir, text), "http://example.com/b");
});

test("resolveTarget resolves local HTML files against the working directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    for (const name of ["page.html", "UPPER.HTM", "doc.xhtml"]) {
        await writeFile(join(dir, name), "<html></html>");
        assert.equal(await resolveTarget(name, dir, text), join(dir, name));
    }
});

test("resolveTarget accepts file:// URLs for HTML files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const file = join(dir, "local.html");
    await writeFile(file, "<html></html>");
    assert.equal(await resolveTarget(pathToFileURL(file).href, dir, text), file);
});

test("resolveTarget rejects empty targets and non-HTML local files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    await writeFile(join(dir, "page.html"), "<html></html>");
    await writeFile(join(dir, "page.txt"), "text");
    await assert.rejects(resolveTarget("   ", dir, text), new RegExp(text.invalidUrl.slice(0, 10), "u"));
    await assert.rejects(resolveTarget("page.txt", dir, text), /\.html\/\.htm\/\.xhtml/u);
    await assert.rejects(resolveTarget("no-extension", dir, text), /\.html\/\.htm\/\.xhtml/u);
});

test("resolveTarget reports missing files and directories with HTML names", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    await assert.rejects(resolveTarget("nope.html", dir, text), /nope\.html/u);
    await mkdir(join(dir, "folder.html"));
    await assert.rejects(resolveTarget("folder.html", dir, text), /folder\.html/u);
});

test("resolveTarget names a foreign scheme instead of treating it as a path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    await assert.rejects(resolveTarget("ftp://example.com/a", dir, text), /ftp:\/\//u);
});

test("a successful conversion returns Markdown for the resolved target", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([ok("# T\n\nbody\n")]);
    const value = await convertArticle(
        { url_or_path: "https://example.com" },
        { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
    );
    assert.deepEqual(value, { markdown: "# T\n\nbody\n" });
    assert.deepEqual(runtime.calls.run[0].args, ["parse", "https://example.com"]);
    assert.equal(runtime.calls.run[0].cwd, dir);
});

test("truncate_tokens is forwarded to mdcli only when requested", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([ok("# T\n\n…[truncated]")]);
    const value = await convertArticle(
        { url_or_path: "https://example.com", truncate_tokens: 400 },
        { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
    );
    assert.equal(value.markdown, "# T\n\n…[truncated]");
    assert.deepEqual(runtime.calls.run[0].args, ["parse", "https://example.com", "--truncate", "400"]);
});

test("the noVerifySsl plugin option adds --no-verify-ssl", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([ok("# T\n")]);
    await convertArticle(
        { url_or_path: "https://example.com" },
        { exec: exec(), cwd: dir, runtime, limits: limited(runtime, { noVerifySsl: true }), text },
    );
    assert.deepEqual(runtime.calls.run[0].args, ["parse", "https://example.com", "--no-verify-ssl"]);
});

test("invalid truncate_tokens values are rejected before running mdcli", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    for (const value of [0, -1, 1.5, "300"]) {
        const runtime = fakeRuntime([ok("# never\n")]);
        await assert.rejects(
            convertArticle(
                { url_or_path: "https://example.com", truncate_tokens: value },
                { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
            ),
            new RegExp(text.invalidTruncate.slice(0, 12), "u"),
        );
        assert.equal(runtime.calls.run.length, 0);
    }
});

test("a local HTML path is resolved before invoking mdcli", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    await writeFile(join(dir, "article.html"), "<html></html>");
    const runtime = fakeRuntime([ok("# Local\n")]);
    const value = await convertArticle(
        { url_or_path: "article.html" },
        { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
    );
    assert.equal(value.markdown, "# Local\n");
    assert.deepEqual(runtime.calls.run[0].args, ["parse", join(dir, "article.html")]);
});

test("an extraction failure is mapped, not retried", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([failed("Failed to extract article content.")]);
    await assert.rejects(
        convertArticle(
            { url_or_path: "https://example.com" },
            { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
        ),
        /不适合作为文章提取/u,
    );
    assert.equal(runtime.calls.run.length, 1);
});

test("a timeout is retried once and then reported", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const timeout = { kind: "timeout", argv: [], stderrLines: [] };
    const runtime = fakeRuntime([timeout, timeout]);
    await assert.rejects(
        convertArticle(
            { url_or_path: "https://example.com" },
            { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
        ),
        /超时/u,
    );
    assert.equal(runtime.calls.run.length, 2);
});

test("a transient failure recovers on the single retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([failed("Timeout while fetching"), ok("# ok\n")]);
    const value = await convertArticle(
        { url_or_path: "https://example.com" },
        { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
    );
    assert.equal(value.markdown, "# ok\n");
    assert.equal(runtime.calls.run.length, 2);
});

test("a missing browser triggers one Chromium install and a retry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([failed("Executable doesn't exist at chromium-1200"), ok("# fixed\n")]);
    const value = await convertArticle(
        { url_or_path: "https://example.com" },
        { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
    );
    assert.equal(value.markdown, "# fixed\n");
    assert.equal(runtime.calls.browser, 1);
});

test("an old mdcli refuses truncation with upgrade guidance", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([ok("# never\n")], { version: "0.2.2" });
    await assert.rejects(
        convertArticle(
            { url_or_path: "https://example.com", truncate_tokens: 300 },
            { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
        ),
        /0\.2\.2.*--truncate/u,
    );
    assert.equal(runtime.calls.run.length, 0);
});

test("a missing mdcli reports manual installation guidance and is never installed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([ok("# never\n")], { installed: false });
    await assert.rejects(
        convertArticle(
            { url_or_path: "https://example.com" },
            { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
        ),
        /pipx install/u,
    );
    assert.equal(runtime.calls.run.length, 0);
    assert.equal(runtime.install, undefined);
});

test("an aborted run surfaces as AbortError", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-conv-"));
    const runtime = fakeRuntime([{ kind: "aborted", argv: [], stderrLines: [] }]);
    await assert.rejects(
        convertArticle(
            { url_or_path: "https://example.com" },
            { exec: exec(), cwd: dir, runtime, limits: limited(runtime), text },
        ),
        { name: "AbortError" },
    );
});

test("projectResult rejects an empty successful body", () => {
    assert.throws(
        () => projectResult(ok("  \n"), text),
        new RegExp(text.emptyOutput.slice(0, 8), "u"),
    );
});
