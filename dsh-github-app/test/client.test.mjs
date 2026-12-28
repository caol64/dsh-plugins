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
        getSnapshot: () => ({ id, locales: [id], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
}

test("the client half only requires platform seeds", () => {
    const modules = requiredModules(SOURCE);
    assert.deepEqual(modules, ["react"]);
    for (const spec of modules) assert.ok(PLATFORM_SEEDS.includes(spec), `${spec} is not a platform seed`);
});

test("the factory registers one settings.section through the client context", () => {
    const registration = capturedRegistration(SOURCE);
    assert.equal(registration.id, "dsh-github-app");
    assert.equal(typeof registration.factory, "function");
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    assert.deepEqual(instance.inject, ["slots", "locale"]);

    const registered = [];
    const registeredLocales = [];
    let localeId = "zh-CN";
    const locale = {
        getSnapshot: () => ({ id: localeId, locales: [localeId], revision: 0 }),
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
            slots: {
                register: (options, Component) => {
                    registered.push({ options, Component });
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
    assert.equal(registered[0].options.name, "settings.section");
    assert.equal(registered[0].options.id, "github-app");
    assert.equal(registered[0].options.order, 30);
    assert.equal(registered[0].options.label(), "GitHub App");
    assert.equal(typeof registered[0].Component, "function");
    assert.equal(styleElements.length, 1);
    assert.match(styleElements[0].textContent, /gha-section/u);
    assert.equal(registeredLocales.length, 1);
    assert.equal(registeredLocales[0][0], "github-app");
    assert.ok(registeredLocales[0][1]["zh-CN"]);
    assert.ok(registeredLocales[0][1].en);
});

test("the registered entry returns an element tree rather than a function", () => {
    const registration = capturedRegistration(SOURCE);
    const instance = registration.factory(seedRequire(PLATFORM_SEEDS));
    const registered = [];
    const locale = localeStub("zh-CN");
    instance.apply({
        locale,
        get: () => locale,
        effect: (fn) => fn(),
        slots: { register: (options, Component) => (registered.push({ options, Component }), () => {}) },
    });
    const Component = registered[0].Component;
    const tree = Component({ close() {} });
    assert.notEqual(typeof tree, "function", "returning a function would render nothing in React");
    assert.equal(typeof tree, "object");
});
