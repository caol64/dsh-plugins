import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { capturedRegistration, PLATFORM_SEEDS, requiredModules, seedRequire } from "./client-seeds.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SOURCE = readFileSync(path.join(ROOT, "client.js"), "utf8");

function localeStub(id) {
    return {
        id,
        getSnapshot: () => ({ active: id, locales: [id], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
}

function fakeForm() {
    const snapshot = {
        status: "ready",
        value: {
            appId: "1",
            installationId: "2",
            privateKeyPath: "/tmp/private-key.pem",
            apiBase: "https://api.github.com",
            gitUserName: "",
            gitUserEmail: "",
        },
        revision: 1,
        writable: true,
    };
    return {
        getSnapshot: () => snapshot,
        subscribe: () => () => {},
        mutate: async () => true,
    };
}

test("the client half only requires platform seeds", () => {
    const modules = requiredModules(SOURCE);
    assert.deepEqual(modules, ["react"]);
    for (const spec of modules) assert.ok(PLATFORM_SEEDS.includes(spec), `${spec} is not a platform seed`);
});

test("the factory registers one plugins.bundle.config through the client context", () => {
    const registration = capturedRegistration(SOURCE);
    assert.equal(registration.id, "dsh-github-app");
    assert.equal(typeof registration.factory, "function");
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    assert.deepEqual(instance.inject, ["slots", "locale", "configForms"]);

    const registered = [];
    const injectedSlots = [];
    const watched = [];
    const formRequests = [];
    const registeredLocales = [];
    let localeId = "zh-CN";
    const locale = {
        getSnapshot: () => ({ active: localeId, locales: [localeId], revision: 0 }),
        subscribe: () => () => {},
        register: (ns, dicts) => {
            registeredLocales.push([ns, dicts]);
            return () => {};
        },
    };
    const styleElements = [];
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement: () => {
            const element = { textContent: "", remove() {} };
            styleElements.push(element);
            return element;
        },
        head: { append: () => {} },
    };
    try {
        const ctx = {
            locale,
            get: (key) => (key === "locale" ? locale : undefined),
            effect: (fn) => fn(),
            configForms: {
                get: (id) => {
                    formRequests.push(id);
                    return fakeForm();
                },
                whileServed: (namespaces, register) => {
                    watched.push([...namespaces]);
                    return register(new Set(namespaces));
                },
            },
            slots: {
                register: (options, Component) => {
                    registered.push({ options, Component });
                    return () => {};
                },
                inject: (key, callback) => {
                    injectedSlots.push(key);
                    callback();
                    return () => {};
                },
            },
        };
        instance.apply(ctx);
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }

    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
    assert.equal(registered[0].options.key, "dsh-github-app");
    assert.equal("id" in registered[0].options, false);
    assert.equal("label" in registered[0].options, false);
    assert.deepEqual(injectedSlots, ["plugins.bundle.config"]);
    assert.deepEqual(watched, [["github-app"]]);
    assert.deepEqual(formRequests, ["github-app"]);
    assert.equal(typeof registered[0].Component, "function");
    assert.equal(styleElements.length, 1);
    assert.match(styleElements[0].textContent, /gha-section/u);
    // The page is rendered flush inside the plugin detail page: no card box and
    // no fixed max width/padding of its own.
    assert.equal(styleElements[0].textContent.includes(".gha-card"), false);
    assert.equal(/max-width:\s*680px/u.test(styleElements[0].textContent), false);
    // Component spacing follows the omni article configuration page: 14px
    // between components, 5px between a field's label and its input.
    assert.match(styleElements[0].textContent, /\.gha-section \{ display: flex; flex-direction: column; gap: 14px; \}/u);
    assert.match(styleElements[0].textContent, /\.gha-field \{ display: flex; flex-direction: column; gap: 5px; \}/u);
    assert.equal(registeredLocales.length, 1);
    assert.equal(registeredLocales[0][0], "github-app");
    assert.ok(registeredLocales[0][1].zh);
    assert.ok(registeredLocales[0][1].en);
});

test("the page waits for the settings namespace and the plugin detail slot", () => {
    const registration = capturedRegistration(SOURCE);
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    const registered = [];
    const pending = [];
    const pendingServed = [];
    const locale = localeStub("zh-CN");
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement: () => ({ textContent: "", remove() {} }),
        head: { append: () => {} },
    };
    try {
        instance.apply({
            locale,
            effect: (fn) => fn(),
            configForms: {
                get: () => fakeForm(),
                whileServed: (namespaces, register) => {
                    pendingServed.push({ namespaces, register });
                    return () => {};
                },
            },
            slots: {
                register: (options, Component) => (registered.push({ options, Component }), () => {}),
                inject: (key, callback) => (pending.push({ key, callback }), () => {}),
            },
        });
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
    assert.equal(registered.length, 0, "must not register before the namespace is served");
    assert.equal(pendingServed.length, 1);
    assert.deepEqual(pendingServed[0].namespaces, ["github-app"]);
    pendingServed[0].register(new Set(["github-app"]));
    assert.equal(registered.length, 0, "must not register before the slot is declared");
    assert.deepEqual(pending.map((entry) => entry.key), ["plugins.bundle.config"]);
    pending[0].callback();
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
    assert.equal(registered[0].options.key, "dsh-github-app");
});

test("the registered entry returns an element tree rather than a function", () => {
    const registration = capturedRegistration(SOURCE);
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    const registered = [];
    const locale = localeStub("zh-CN");
    instance.apply({
        locale,
        effect: (fn) => fn(),
        configForms: {
            get: () => fakeForm(),
            whileServed: (namespaces, register) => register(new Set(namespaces)),
        },
        slots: {
            register: (options, Component) => (registered.push({ options, Component }), () => {}),
            inject: (key, callback) => {
                callback();
                return () => {};
            },
        },
    });
    const Component = registered[0].Component;
    const tree = Component({ view: "page" });
    assert.notEqual(typeof tree, "function", "returning a function would render nothing in React");
    assert.equal(typeof tree, "object");
});
