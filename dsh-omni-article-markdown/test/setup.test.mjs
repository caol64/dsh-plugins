import assert from "node:assert/strict";
import { test } from "node:test";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { installBrowser, pythonFor, tail } from "../src/setup.mjs";

test("pythonFor reads the mdcli shebang", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-setup-"));
    const bin = join(dir, "mdcli");
    await writeFile(bin, "#!/opt/venv/bin/python\nprint(1)\n", { mode: 0o755 });
    assert.equal(await pythonFor(bin), "/opt/venv/bin/python");
    assert.equal(await pythonFor("mdcli"), null);
    assert.equal(await pythonFor(join(dir, "missing")), null);
});

test("installBrowser runs playwright install with mdcli's interpreter", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omni-setup-"));
    const argsFile = join(dir, "args.txt");
    const python = join(dir, "fake-python");
    await writeFile(python, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(argsFile)}\n`, { mode: 0o755 });
    await chmod(python, 0o755);
    const bin = join(dir, "mdcli");
    await writeFile(bin, `#!${python}\n`, { mode: 0o755 });
    await chmod(bin, 0o755);

    const outcome = await installBrowser({ bin, timeoutMs: 20_000 });
    assert.equal(outcome.ok, true);
    assert.deepEqual((await readFile(argsFile, "utf8")).trim().split("\n"), [
        "-m",
        "playwright",
        "install",
        "chromium",
    ]);
});

test("tail keeps the last informative lines", () => {
    assert.equal(tail("a\nb\n\nc\nd\ne", 3), "c | d | e");
    assert.equal(tail(""), "");
});
