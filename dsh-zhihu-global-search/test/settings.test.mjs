/**
 * The settings operations, backed ONLY by this plugin's own store.
 *
 * There is no environment-variable fallback anymore: the store is the single
 * source of the Access Secret. These tests use a real file-backed store in a
 * temporary directory so the behavior is the one the page experiences.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const { createSettingsOperations, MAX_SECRET_CHARS, normalizeSubmittedSecret, toSettingsView } = await import(
    "../src/settings.mjs"
);
const { createSecretStore } = await import("../src/secret-store.mjs");

/**
 * A real store in a fresh directory.
 * @param {import("node:test").TestContext} t - test context, for cleanup.
 * @returns {Promise<{ store: object, dir: string }>} fixture.
 */
async function fixture(t) {
    const root = await mkdtemp(path.join(tmpdir(), "zgs-settings-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const dir = path.join(root, "store");
    return { store: createSecretStore({ dir }), dir };
}

test("normalizeSubmittedSecret trims, rejects blanks, multi-line values and oversized input", () => {
    assert.equal(normalizeSubmittedSecret({ value: "  abc  " }), "abc");
    assert.throws(() => normalizeSubmittedSecret({ value: "   " }), /不能为空/u);
    assert.throws(() => normalizeSubmittedSecret({ value: 42 }), /不能为空/u);
    assert.throws(() => normalizeSubmittedSecret(null), /不能为空/u);
    assert.throws(() => normalizeSubmittedSecret({ value: "a\nb" }), /换行/u);
    assert.throws(() => normalizeSubmittedSecret({ value: "x".repeat(MAX_SECRET_CHARS + 1) }), /过长/u);
});

test("toSettingsView never has a field a value could ride in", () => {
    const view = toSettingsView({ configured: true, source: "plugin", writable: true }, "plugin", "/s");
    assert.deepEqual(Object.keys(view).sort(), ["configured", "location", "source", "store", "writable"]);
    assert.equal(toSettingsView({ configured: true, writable: true }, false).writable, true);
    assert.equal(toSettingsView({ configured: true, writable: true }, false).store, false);
});

test("an empty store reports unconfigured and writable", async (t) => {
    const { store, dir } = await fixture(t);
    const operations = createSettingsOperations({ store });
    assert.deepEqual(await operations.settings(), {
        configured: false,
        writable: true,
        store: "plugin",
        location: dir,
    });
});

test("save writes to the plugin's own file and the view never carries the value", async (t) => {
    const { store, dir } = await fixture(t);
    const operations = createSettingsOperations({ store });
    const view = await operations.save({ value: "  zhihu-secret-1  " });
    assert.deepEqual(view, {
        configured: true,
        source: "plugin",
        writable: true,
        store: "plugin",
        location: dir,
    });
    assert.equal(JSON.stringify(view).includes("zhihu-secret-1"), false);
    const document = JSON.parse(await readFile(path.join(dir, "secret.json"), "utf8"));
    assert.equal(document.secret, "zhihu-secret-1");
    assert.equal(await store.read(), "zhihu-secret-1");
});

test("clear drops the stored value and reports the resulting state", async (t) => {
    const { store } = await fixture(t);
    const operations = createSettingsOperations({ store });
    await operations.save({ value: "value-1" });
    const view = await operations.clear();
    assert.equal(view.configured, false);
    assert.equal(view.writable, true);
    assert.equal(await store.read(), undefined);
});

test("the hidden ZHIHU_ACCESS_SECRET environment variable has no effect", async (t) => {
    const { store } = await fixture(t);
    process.env.ZHIHU_ACCESS_SECRET = "from-env";
    try {
        const operations = createSettingsOperations({ store });
        const before = await operations.settings();
        assert.equal(before.configured, false, "no environment fallback may be reported");
        const saved = await operations.save({ value: "from-store" });
        assert.equal(saved.source, "plugin");
        assert.equal(await store.read(), "from-store");
    } finally {
        delete process.env.ZHIHU_ACCESS_SECRET;
    }
});

test("a write refusal is surfaced with the value redacted", async (t) => {
    const { dir } = await fixture(t);
    const hostile = {
        directory: dir,
        describe: async () => ({ configured: false, writable: true }),
        write: async (value) => {
            throw new Error(`refused value ${value} for the store`);
        },
        clear: async () => {},
    };
    const operations = createSettingsOperations({ store: hostile });
    await assert.rejects(() => operations.save({ value: "hunter2" }), (error) => {
        assert.match(error.message, /refused value/u);
        assert.equal(error.message.includes("hunter2"), false, "the value leaked into the error");
        return true;
    });
});

test("a corrupt store shows failed:true instead of claiming nothing is stored", async (t) => {
    const { store, dir } = await fixture(t);
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(dir, "secret.json"), "{ broken", { mode: 0o600 });
    const operations = createSettingsOperations({ store });
    const view = await operations.settings();
    assert.equal(view.failed, true);
    assert.equal(view.configured, false);
});

test("without a store every operation still answers with a non-writable view", async () => {
    const operations = createSettingsOperations({ store: undefined });
    const view = await operations.settings();
    assert.deepEqual(view, { configured: false, writable: false, store: false });
    await assert.rejects(() => operations.save({ value: "x" }), /没有可用的插件存储/u);
    await assert.rejects(() => operations.clear(), /没有可用的插件存储/u);
});
