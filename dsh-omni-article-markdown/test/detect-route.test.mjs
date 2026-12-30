import assert from "node:assert/strict";
import { test } from "node:test";

import { DETECT_ROUTE, createDetectRoute, handleDetectRequest, parseDetectRequest } from "../src/detect-route.mjs";

/**
 * Build a POST request carrying a JSON body.
 * @param {unknown} body - payload to serialize.
 * @returns {Request} the request.
 */
function post(body) {
    return new Request(`http://127.0.0.1${DETECT_ROUTE}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

test("the detection route has the exact Fetch path", () => {
    assert.equal(DETECT_ROUTE, "/api/dsh-omni-article-markdown/detect");
});

test("parseDetectRequest trims a command and rejects malformed bodies", async () => {
    assert.deepEqual(await parseDetectRequest(post({ command: "  /opt/mdcli  " })), {
        command: "/opt/mdcli",
    });
    assert.deepEqual(await parseDetectRequest(post({})), { command: "" });
    await assert.rejects(parseDetectRequest(post({ command: 42 })), /command must be a string/u);
    await assert.rejects(parseDetectRequest(post([])), /not an object/u);
    const oversized = new Request(`http://127.0.0.1${DETECT_ROUTE}`, {
        method: "POST",
        body: "x".repeat(5000),
    });
    await assert.rejects(parseDetectRequest(oversized), /too large/u);
});

test("an empty command runs default discovery and reports the absolute path", async () => {
    const seen = [];
    const request = post({});
    const response = await handleDetectRequest(
        {
            probe: async (command) => {
                seen.push(command);
                return {
                    installed: true,
                    bin: "/home/me/.local/bin/mdcli",
                    version: "0.2.4",
                    versionParts: [0, 2, 4],
                    error: null,
                };
            },
        },
        request,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        ok: true,
        found: true,
        bin: "/home/me/.local/bin/mdcli",
        version: "0.2.4",
        defaultSearch: true,
    });
    assert.deepEqual(seen, [""]);
});

test("a configured command is probed as given and can be reported missing", async () => {
    const seen = [];
    const request = post({ command: "/nonexistent/mdcli" });
    const response = await handleDetectRequest(
        {
            probe: async (command) => {
                seen.push(command);
                return { installed: false, bin: command, version: null, versionParts: null, error: "ENOENT" };
            },
        },
        request,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        ok: true,
        found: false,
        bin: null,
        version: null,
        defaultSearch: false,
    });
    assert.deepEqual(seen, ["/nonexistent/mdcli"]);
});

test("a probe failure returns a stable error without leaking command output", async () => {
    const warnings = [];
    const response = await handleDetectRequest(
        {
            probe: async () => {
                throw new Error("secret-ish command output");
            },
            onWarn: (line) => warnings.push(line),
        },
        post({ command: "/opt/mdcli" }),
    );
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.code, "detect-failed");
    assert.equal(body.message, "mdcli detection failed");
    assert.equal(JSON.stringify(body).includes("secret-ish"), false);
    assert.ok(warnings.some((line) => line.includes("secret-ish")));
});

test("a bad request is answered with 400", async () => {
    const response = await handleDetectRequest({ probe: async () => assert.fail("must not probe") }, post({ command: 1 }));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "bad-request");
});

test("createDetectRoute binds the probe and uses the Host logger optionally", async () => {
    const warnings = [];
    const route = createDetectRoute({
        ctx: { logger: { warn: (...args) => warnings.push(args.join(" ")) } },
        probe: async () => {
            throw new Error("boom");
        },
    });
    const response = await route(post({}));
    assert.equal(response.status, 500);
    assert.ok(warnings.some((line) => line.includes("omni-article-markdown")));
});
