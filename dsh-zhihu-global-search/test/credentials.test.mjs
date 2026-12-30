import assert from "node:assert/strict";
import { test } from "node:test";

const { assertNoLiteralSecret, createSecretResolver } = await import("../src/credentials.mjs");

const ALLOWED = ["secretStoreDir", "baseURL", "timeoutMs"];

test("a config key that looks like a secret is rejected with the right guidance", () => {
    for (const key of ["accessSecretEnv", "accessSecret", "apiKey", "api_key", "token", "authPassword"]) {
        assert.throws(
            () => assertNoLiteralSecret({ [key]: "literal" }, ALLOWED),
            /secrets never go in configuration/u,
            key,
        );
    }
    // Unknown non-secret keys still fail, just with the plain message.
    assert.throws(() => assertNoLiteralSecret({ nope: 1 }, ALLOWED), /unknown config key "nope"/u);
    assert.doesNotThrow(() => assertNoLiteralSecret({ baseURL: "https://example.com" }, ALLOWED));
});

test("the resolver reads the plugin store and never consults the environment", async () => {
    let reads = 0;
    const resolver = createSecretResolver({
        store: {
            read: async () => {
                reads += 1;
                return "from-plugin-store";
            },
        },
    });
    process.env.ZHIHU_ACCESS_SECRET = "from-env";
    try {
        assert.deepEqual(await resolver.resolve(), { value: "from-plugin-store", source: "plugin" });
        assert.equal(reads, 1);
    } finally {
        delete process.env.ZHIHU_ACCESS_SECRET;
    }
});

test("an empty store resolves to undefined even when ZHIHU_ACCESS_SECRET is set", async () => {
    process.env.ZHIHU_ACCESS_SECRET = "  from-env  ";
    try {
        const empty = createSecretResolver({ store: { read: async () => undefined } });
        assert.equal(await empty.resolve(), undefined);
        // An empty stored value counts as absent, not as a fallback trigger.
        const blank = createSecretResolver({ store: { read: async () => "   " } });
        assert.equal(await blank.resolve(), undefined);
    } finally {
        delete process.env.ZHIHU_ACCESS_SECRET;
    }
});

test("a broken store is reported, never silently treated as unconfigured", async () => {
    process.env.ZHIHU_ACCESS_SECRET = "from-env";
    try {
        const resolver = createSecretResolver({
            store: {
                read: async () => {
                    throw new Error("插件存储文件不是合法的 JSON");
                },
            },
        });
        await assert.rejects(() => resolver.resolve(), /读取插件存储失败/u);
    } finally {
        delete process.env.ZHIHU_ACCESS_SECRET;
    }
});

test("an unconfigured store resolves to undefined, never to a blank string", async () => {
    const resolver = createSecretResolver({ store: undefined });
    assert.equal(await resolver.resolve(), undefined);
});

test("no resolution result carries anything but the value and its source", async () => {
    const resolver = createSecretResolver({ store: { read: async () => "secret-value" } });
    const hit = await resolver.resolve();
    assert.deepEqual(Object.keys(hit).sort(), ["source", "value"]);
});
