import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";

// The host normally provides @deepseek-ai/dsh-tools; stand it in so the plugin
// can be exercised without a full Harness installation.
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "@deepseek-ai/dsh-tools") {
            return { url: "data:text/javascript,export const defineTool = (options) => options;", shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
});

const { apply, Config, DEFAULTS, inject, mountSettingsRoute, name } = await import("../index.mjs");
const { resolveCurrentStoreDir } = await import("../src/config.mjs");
const { SETTINGS_ROUTE } = await import("../src/settings-route.mjs");

/**
 * Minimal stand-in for a Cordis context that reproduces the real activation
 * rule: reading a service that was neither injected nor provided throws.
 * @param {{ inject?: string[], services?: Record<string, unknown> }} [options] - context shape.
 */
function fakeContext(options = {}) {
    const injected = new Set(options.inject ?? ["tools"]);
    const listeners = new Map();
    const services = {
        tools: {
            register: (definition) => {
                record.tools.push(definition);
                return () => {
                    record.disposals += 1;
                };
            },
        },
        i18n: { locale: "zh-CN" },
        ...options.services,
    };
    const record = {
        tools: [],
        registered: [],
        warnings: [],
        infos: [],
        effects: [],
        disposals: 0,
        injectedDeps: [],
        pendingDeps: [],
    };
    const base = {
        logger: {
            info: (...args) => record.infos.push(args.join(" ")),
            warn: (...args) => record.warnings.push(args.join(" ")),
        },
        effect: (fn) => {
            const dispose = fn();
            record.effects.push(dispose);
            return () => (typeof dispose === "function" ? dispose() : undefined);
        },
        on: (event, listener) => {
            const current = listeners.get(event) ?? [];
            current.push(listener);
            listeners.set(event, current);
            return () => {
                listeners.set(
                    event,
                    (listeners.get(event) ?? []).filter((item) => item !== listener),
                );
            };
        },
        /**
         * Cordis `ctx.inject(deps, cb)`: waits for every dep, then runs the
         * callback with a child that reads exactly those deps. An absent dep
         * leaves the callback pending, which is the behavior under test.
         */
        inject: (deps, callback) => {
            record.injectedDeps.push([...deps]);
            if (!deps.every((key) => services[key] !== undefined)) {
                record.pendingDeps.push([...deps]);
                return undefined;
            }
            return callback(makeContext({ ...base, ...Object.fromEntries(deps.map((key) => [key, services[key]])) }, new Set([...injected, ...deps])));
        },
    };
    record.emit = (event, ...args) => {
        for (const listener of listeners.get(event) ?? []) listener(...args);
    };
    return { ctx: makeContext(base, injected), record };

    /**
     * @param {object} own - properties that exist on this context.
     * @param {Set<string>} visible - service names readable as plain properties.
     */
    function makeContext(own, visible) {
        return new Proxy(own, {
            get(object, property) {
                if (property in object) return object[property];
                if (typeof property !== "string") return undefined;
                // `ctx.get(name)`: the guarded lookup, answers for any mounted service.
                if (property === "get") return (key) => services[key];
                // Plain property access needs an injection, like Cordis.
                if (visible.has(property)) return services[property];
                throw new Error(`cannot get property "${property}" without inject`);
            },
            has(object, property) {
                return property in object || visible.has(property);
            },
        });
    }
}

test("inject lists only the required service", () => {
    assert.deepEqual(inject, ["tools"]);
});

test("Config exposes live fields with defaults and validates values", () => {
    const config = Config({});
    assert.equal(config.secretStoreDir.get(), "");
    assert.equal(config.baseURL.get(), "https://developer.zhihu.com");
    assert.equal(config.timeoutMs.get(), 30_000);
    for (const field of ["secretStoreDir", "baseURL", "timeoutMs"]) {
        assert.equal(Config.dict[field].meta.volatile, true, `${field} must be a live settings field`);
    }
    assert.match(resolveCurrentStoreDir(config.secretStoreDir.get()), /storages[\\/]dsh-zhihu-global-search$/u);
    assert.equal(
        resolveCurrentStoreDir(" /tmp/zhihu-store "),
        "/tmp/zhihu-store",
        "an explicit store directory wins and is trimmed",
    );
    assert.throws(() => Config({ baseURL: "ftp://x" }), /expect string to match regexp/u);
    assert.throws(() => Config({ timeoutMs: 0 }), /expected number >= 1/u);
    assert.throws(() => Config({ timeoutMs: "10" }), /expected number/u);
});

test("a literal secret in configuration is refused at activation, never stored", async () => {
    for (const key of ["accessSecret", "apiKey", "token"]) {
        await assert.rejects(
            apply(fakeContext().ctx, Config({ [key]: "abc" })),
            /secrets never go in configuration/u,
            key,
        );
    }
});

test("a legacy accessSecretEnv config is ignored instead of failing activation", async () => {
    const { ctx, record } = fakeContext();
    await assert.doesNotReject(() => apply(ctx, Config({ accessSecretEnv: "ZHIHU_TEAM_SECRET" })));
    assert.equal(record.tools.length, 1);
    assert.ok(
        record.warnings.some((line) => /ignoring legacy config key "accessSecretEnv"/u.test(line)),
        "the ignored legacy key must be reported",
    );
});

test("apply registers exactly one tool and nothing else", async () => {
    const { ctx, record } = fakeContext();
    await apply(ctx, Config({}));

    assert.equal(record.tools.length, 1);
    const tool = record.tools[0];
    assert.equal(tool.name, "zhihu_global_search");
    assert.equal(typeof tool.execute, "function");
    assert.equal(typeof tool.output.render, "function");
    assert.equal(typeof tool.output.presentationMeta, "function");
    assert.equal(tool.isConcurrencySafe(), true);
    assert.ok(tool.timeoutMs > 30_000);
    assert.match(tool.description, /Zhihu Open Platform/u);
});

test("apply survives a context that lacks every optional service", async () => {
    // Only `tools` is injected: i18n, credentials, credentialsController,
    // logger and effect are all absent, and reading them must not throw.
    const tools = { register: () => () => {} };
    const ctx = new Proxy(
        { tools },
        {
            get(object, property) {
                if (property in object) return object[property];
                throw new Error(`cannot get property "${String(property)}" without inject`);
            },
        },
    );
    await assert.doesNotReject(apply(ctx, Config({})));
});

test("execution without a secret reports the settings page and never calls the network", async () => {
    // Isolation matters: with the DEFAULT store directory this test reads the
    // developer's real ~/.dsh store, finds a real secret, and hits the network.
    // Every test that runs the tool must point `secretStoreDir` at a temp dir.
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const emptyDir = await mkdtemp(path.join(tmpdir(), "zgs-empty-"));
    const { ctx, record } = fakeContext();
    await apply(ctx, Config({ secretStoreDir: emptyDir }));
    const tool = record.tools[0];
    const originalFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
        called = true;
        throw new Error("must not be called");
    };
    try {
        await assert.rejects(
            tool.execute({ query: "知乎" }, { signal: new AbortController().signal }),
            /尚未配置知乎 Access Secret/u,
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
    assert.equal(called, false);
    await rm(emptyDir, { recursive: true, force: true });
});

test("a secret saved into this plugin's own store reaches the request", async () => {
    const calls = [];
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { createSecretStore } = await import("../src/secret-store.mjs");
    const dir = await mkdtemp(path.join(tmpdir(), "zgs-plugin-"));
    const store = createSecretStore({ dir });
    await store.write("s3cret");
    const { ctx, record } = fakeContext({ inject: ["tools"] });
    await apply(ctx, Config({ secretStoreDir: dir }));
    const tool = record.tools[0];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), init });
        return { ok: true, status: 200, text: async () => JSON.stringify({ Code: 0, Data: { Items: [] } }) };
    };
    try {
        const output = await tool.execute({ query: "知乎" }, { signal: new AbortController().signal });
        assert.equal(output.query, "知乎");
        // An empty container is a genuine empty result, not an unknown shape.
        assert.deepEqual(output.items, []);
        assert.deepEqual(output.warnings, []);
    } finally {
        globalThis.fetch = originalFetch;
        await rm(dir, { recursive: true, force: true });
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.headers.Authorization, "Bearer s3cret");
    assert.match(calls[0].url, /\/api\/v1\/content\/global_search\?Query=/u);
});

test("presentCall and presentResult never throw and never leak a payload", async () => {
    const { ctx, record } = fakeContext();
    await apply(ctx, Config({}));
    const tool = record.tools[0];
    assert.deepEqual(tool.presentCall({ query: "知乎 搜索" }), {
        card: "generic",
        kind: "search",
        // `i18n` is now really reachable through ctx.get, so the zh-CN table
        // applies (before the guard fix, this silently fell back to English).
        title: "知乎全网搜索 · 知乎 搜索",
    });
    assert.doesNotThrow(() => tool.presentCall(undefined));
    assert.equal(tool.presentResult({}, { isError: false }), undefined);
    const failed = tool.presentResult({}, { isError: true, error: { message: "s3cret" } });
    assert.equal(JSON.stringify(failed).includes("s3cret"), false);
});

test("a volatile timeout change re-registers the tool with the new deadline", async () => {
    const config = Config({});
    const { ctx, record } = fakeContext();
    await apply(ctx, config);
    assert.equal(record.tools.length, 1);
    assert.equal(record.tools[0].timeoutMs, 30_000 * 2 + 30_000);

    config.timeoutMs[Symbol.for("cosmokit.volatile.write")](5_000);
    record.emit("loader/volatile-update", [["timeoutMs"]]);
    assert.equal(record.tools.length, 2);
    assert.equal(record.disposals, 1);
    assert.equal(record.tools[1].timeoutMs, 5_000 * 2 + 30_000);
});

test("unloading the plugin disposes the tool registration", async () => {
    let disposed = false;
    const { ctx, record } = fakeContext({
        services: { tools: { register: () => () => (disposed = true) } },
    });
    await apply(ctx, Config({}));
    assert.equal(disposed, false);
    for (const cleanup of record.effects) if (typeof cleanup === "function") cleanup();
    assert.equal(disposed, true);
    assert.equal(name, "zhihu-global-search");
    assert.equal(DEFAULTS.secretStoreDir, "");
});

test("the settings route is mounted on the connection carrier and writes the plugin store", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { createSecretStore } = await import("../src/secret-store.mjs");
    const dir = await mkdtemp(path.join(tmpdir(), "zgs-mount-"));
    const store = createSecretStore({ dir });
    const routes = [];
    const { ctx, record } = fakeContext({
        // `connection` is requested through ctx.inject only; the route needs no
        // other host service, which is what makes it immune to composition.
        inject: ["tools"],
        services: {
            connection: {
                fetch: {
                    register: (route) => {
                        routes.push(route);
                        return async () => {};
                    },
                },
            },
        },
    });
    await apply(ctx, Config({ secretStoreDir: dir }));

    // `connection` is requested through ctx.inject, never listed in `inject`.
    // Only the secret route remains: optional configuration uses configForms.
    assert.deepEqual(record.injectedDeps, [["connection"]]);
    assert.equal(inject.includes("connection"), false);
    assert.deepEqual(routes.map((route) => route.path), [SETTINGS_ROUTE]);
    for (const route of routes) {
        assert.deepEqual(route.methods, ["POST"]);
        assert.equal(route.requestBody, "buffered");
    }

    const response = await routes[0].fetch(new Request("http://127.0.0.1/api/dsh-zhihu-global-search/settings", {
        method: "POST",
        body: JSON.stringify({ op: "save", value: "value-1" }),
    }));
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.equal(view.ok, true);
    assert.equal(view.store, "plugin");
    // The value reached this plugin's own store, and nowhere else.
    assert.equal(await store.read(), "value-1");

    await rm(dir, { recursive: true, force: true });
});

test("a host without a connection carrier keeps the tool working", async () => {
    const { ctx, record } = fakeContext();
    await apply(ctx, Config({}));
    assert.equal(record.tools.length, 1);
    assert.deepEqual(record.injectedDeps, [["connection"]]);
    assert.equal(record.warnings.length, 0);
});

test("mountSettingsRoute mounts one route per carrier and needs no credential service", () => {
    const routes = [];
    const { ctx } = fakeContext({
        services: {
            connection: { fetch: { register: (route) => (routes.push(route), async () => {}) } },
        },
    });
    mountSettingsRoute(ctx, { store: undefined });
    assert.equal(routes.length, 1);
    assert.equal(routes[0].path, SETTINGS_ROUTE);
    // A host with no carrier simply has no route; activation must not fail.
    assert.doesNotThrow(() => mountSettingsRoute(fakeContext().ctx, { store: undefined }));
});
