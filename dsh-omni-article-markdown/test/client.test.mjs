import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { capturedRegistration, PLATFORM_SEEDS, requiredModules, seedRequire } from "./client-seeds.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SOURCE = readFileSync(path.join(ROOT, "client.js"), "utf8");
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

function localeStub(id) {
    return {
        id,
        getSnapshot: () => ({ id, locales: [id], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
}

function fakeForm() {
    const snapshot = {
        status: "ready",
        value: {
            command: "",
            installTimeoutMs: 600_000,
            timeoutMs: 120_000,
            noVerifySsl: false,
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

test("the page probes mdcli through the read-only Host detection route", () => {
    assert.match(SOURCE, /const DETECT_ROUTE = "\/api\/dsh-omni-article-markdown\/detect";/u);
    assert.match(SOURCE, /method: "POST"/u);
    assert.match(SOURCE, /JSON\.stringify\(\{ command: requested \}\)/u);
    assert.equal(SOURCE.includes("allowInstall"), false, "the removed auto-install control must not return");
});

test("the factory registers one plugins.bundle.config through the client context", () => {
    const registration = capturedRegistration(SOURCE);
    assert.equal(registration.id, "@yz-tech/dsh-omni-article-markdown");
    assert.equal(registration.id, MANIFEST.name, "the client registration id must equal the package name");
    assert.equal(typeof registration.factory, "function");
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    assert.deepEqual(instance.inject, ["slots", "locale", "configForms"]);

    const registered = [];
    const injectedSlots = [];
    const watched = [];
    const formRequests = [];
    const registeredLocales = [];
    const locale = {
        getSnapshot: () => ({ id: "zh-CN", locales: ["zh-CN"], revision: 0 }),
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
    assert.equal(registered[0].options.key, "@yz-tech/dsh-omni-article-markdown");
    assert.equal("id" in registered[0].options, false);
    assert.equal("label" in registered[0].options, false);
    assert.deepEqual(injectedSlots, ["plugins.bundle.config"]);
    assert.deepEqual(watched, [["omni-article-markdown"]], "the page follows its Host settings namespace");
    assert.deepEqual(formRequests, ["omni-article-markdown"]);
    assert.equal(typeof registered[0].Component, "function");
    assert.equal(styleElements.length, 1);
    assert.match(styleElements[0].textContent, /\.oam-section/u);
    // The page is rendered flush inside the plugin detail page: no card box and
    // no fixed max width/padding of its own.
    assert.equal(styleElements[0].textContent.includes(".oam-card"), false);
    assert.equal(/max-width:\s*680px/u.test(styleElements[0].textContent), false);
    assert.equal(registeredLocales.length, 1);
    assert.equal(registeredLocales[0][0], "omni-article-markdown");
    assert.ok(registeredLocales[0][1]["zh-CN"]);
    assert.ok(registeredLocales[0][1].en);
});

test("the page waits for the settings namespace and the plugin detail slot", () => {
    const registration = capturedRegistration(SOURCE);
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    const registered = [];
    const watched = [];
    const pendingSlots = [];
    let registerPage;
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
                    watched.push([...namespaces]);
                    registerPage = register;
                    return () => {};
                },
            },
            slots: {
                register: (options, Component) => (registered.push({ options, Component }), () => {}),
                inject: (key, callback) => (pendingSlots.push({ key, callback }), () => {}),
            },
        });
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
    assert.equal(registered.length, 0, "must not register before the settings namespace exists");
    assert.deepEqual(watched, [["omni-article-markdown"]]);
    registerPage(new Set(["omni-article-markdown"]));
    assert.equal(registered.length, 0, "must not register before the slot is declared");
    assert.deepEqual(pendingSlots.map((entry) => entry.key), ["plugins.bundle.config"]);
    pendingSlots[0].callback();
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
    assert.equal(registered[0].options.key, "@yz-tech/dsh-omni-article-markdown");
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
