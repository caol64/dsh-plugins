import assert from "node:assert/strict";
import { test } from "node:test";

import {
    createSettingsRoute,
    handleSettingsRequest,
    parseSettingsRequest,
    SETTINGS_OPERATIONS,
    SETTINGS_ROUTE,
} from "../src/settings-route.mjs";
import { makeTempDir } from "./helpers.mjs";

const ENDPOINT_SEGMENT = /^[A-Za-z0-9_$.-]+$/u;
const post = (body) => ({ text: async () => body });

function operations(state = {}) {
    const calls = [];
    return {
        calls,
        async settings() {
            calls.push(["settings"]);
            return { store: "plugin", configured: state.configured === true, writable: true };
        },
        async save(input) {
            calls.push(["save", input]);
            if (state.fail) throw state.fail;
            state.configured = true;
            return this.settings();
        },
        async clear() {
            calls.push(["clear"]);
            state.configured = false;
            return this.settings();
        },
    };
}

test("the route path satisfies the carrier's exact-route grammar", () => {
    assert.match(SETTINGS_ROUTE, /^\/api\/[^/]+\/[^/]+$/u);
    const [, first, second] = SETTINGS_ROUTE.split("/");
    for (const segment of [first, second]) assert.match(segment, ENDPOINT_SEGMENT);
    assert.equal(SETTINGS_ROUTE, "/api/dsh-github-app/settings");
});

test("the operations are exactly settings, save and clear", () => {
    assert.deepEqual([...SETTINGS_OPERATIONS], ["settings", "save", "clear"]);
});

test("parseSettingsRequest defaults to settings and carries save/clear payloads", async () => {
    assert.deepEqual(await parseSettingsRequest(post("")), { op: "settings", value: undefined });
    assert.deepEqual(await parseSettingsRequest(post('{"op":"settings"}')), { op: "settings", value: undefined });
    const value = { appId: "1", installationId: "2", privateKeyPath: "/k", apiBase: "" };
    assert.deepEqual(await parseSettingsRequest(post(JSON.stringify({ op: "save", value }))), {
        op: "save",
        value,
    });
    assert.deepEqual(await parseSettingsRequest(post('{"op":"clear"}')), { op: "clear", value: undefined });
});

test("parseSettingsRequest refuses malformed, oversized and unknown requests", async () => {
    await assert.rejects(parseSettingsRequest(post("{not json")), /not JSON/u);
    await assert.rejects(parseSettingsRequest(post("[]")), /not an object/u);
    await assert.rejects(parseSettingsRequest(post('{"op":"drop"}')), /unknown operation/u);
    await assert.rejects(parseSettingsRequest(post(`{"op":"save","value":"${"x".repeat(20_000)}"}`)), /too large/u);
});

test("handleSettingsRequest returns the view with no-store headers", async () => {
    const ops = operations({ configured: true });
    const response = await handleSettingsRequest({ operations: ops }, post('{"op":"settings"}'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-type"), /application\/json/u);
    assert.deepEqual(await response.json(), { ok: true, store: "plugin", configured: true, writable: true });
});

test("handleSettingsRequest forwards save and clear", async () => {
    const ops = operations();
    const saved = await handleSettingsRequest({ operations: ops }, post('{"op":"save","value":{"appId":"1"}}'));
    assert.equal(saved.status, 200);
    assert.deepEqual(ops.calls[0], ["save", { appId: "1" }]);
    assert.equal((await saved.json()).configured, true);

    const cleared = await handleSettingsRequest({ operations: ops }, post('{"op":"clear"}'));
    assert.ok(ops.calls.some((call) => call[0] === "clear"));
    assert.equal((await cleared.json()).configured, false);
});

test("handleSettingsRequest maps bad requests and settings errors to status codes", async () => {
    const ops = operations({
        fail: Object.assign(new Error("bad app id"), { status: 400, code: "invalid-settings" }),
    });
    const bad = await handleSettingsRequest({ operations: ops, onWarn: () => {} }, post("[]"));
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { ok: false, code: "bad-request", message: "request body is not an object" });

    const warned = [];
    const rejected = await handleSettingsRequest(
        { operations: ops, onWarn: (message) => warned.push(message) },
        post('{"op":"save","value":{}}'),
    );
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { ok: false, code: "invalid-settings", message: "bad app id" });
    assert.match(warned.join(" "), /settings save failed/u);
});

test("createSettingsRoute wires operations to the store without host services", async (t) => {
    const root = await makeTempDir(t, "gha-route-");
    const { createStore } = await import("../src/store.mjs");
    const store = createStore({ dir: root });
    const handler = createSettingsRoute({ ctx: { get: () => undefined, logger: { warn() {} } }, store });
    const response = await handler(post('{"op":"settings"}'));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.store, "plugin");
    assert.equal(body.location, root);
});
