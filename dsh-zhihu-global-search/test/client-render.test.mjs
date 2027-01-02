/**
 * The settings page, rendered by REAL React.
 *
 * Why this file exists: the hand-written hook stub in `client.test.mjs` proved
 * the factory loads, but it could not catch the defect that made the page blank
 * — the registration returned a FUNCTION where React expects an element, so
 * React printed "Functions are not valid as a React child" and rendered
 * nothing. A stub that "renders any function it meets" is more permissive than
 * React, so it must not be the last word on whether a page renders.
 *
 * Here the plugin factory is loaded exactly as the browser loads it (only the
 * platform seeds resolve; anything else throws the real `missed the module
 * table` error) and rendered with `react-dom/server`, which is the same React
 * the page runs. `react` and `react-dom` are DEV dependencies: the plugin ships
 * them never, the test needs the real thing rather than a stand-in.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { capturedRegistration, PLATFORM_SEEDS } from "./client-seeds.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SOURCE = readFileSync(path.join(ROOT, "client.js"), "utf8");

/**
 * Load the plugin the way the browser module table does.
 * @param {string} [source] - client source to load (defaults to the real one).
 * @returns {{ registration: object, instance: object }} the factory and plugin.
 */
function loadPlugin(source = SOURCE) {
    const registration = capturedRegistration(source);
    const instance = registration.factory((spec) => {
        if (spec === "react") return React;
        throw new Error(`client-modules: require("${spec}") missed the module table`);
    });
    return { registration, instance };
}

/**
 * Apply the client half against a host-shaped context and return the entry.
 * @param {{ source?: string, localeId?: string }} [options] - overrides.
 * @returns {{ Entry: Function, options: object, ctx: object }} the registered entry.
 */
function mount({ source = SOURCE, localeId = "zh-CN" } = {}) {
    const registered = [];
    const locale = {
        getSnapshot: () => ({ active: localeId, locales: [localeId], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
    const form = {
        getSnapshot: () => ({
            status: "ready",
            value: {
                secretStoreDir: "",
                baseURL: "https://developer.zhihu.com",
                timeoutMs: 30_000,
            },
            revision: 1,
            writable: true,
        }),
        subscribe: () => () => {},
        mutate: async () => true,
    };
    const ctx = {
        locale,
        configForms: {
            get: () => form,
            whileServed: (namespaces, register) => register(new Set(namespaces)),
        },
        slots: {
            register: (options, Component) => (registered.push({ options, Component }), () => {}),
            inject: (key, callback) => {
                callback();
                return () => {};
            },
        },
        effect: (fn) => fn(),
    };
    const previousDocument = globalThis.document;
    globalThis.document = { head: { append() {} }, createElement: () => ({ remove() {} }), querySelectorAll: () => [] };
    try {
        loadPlugin(source).instance.apply(ctx);
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
    assert.equal(registered.length, 1, "expected exactly one plugins.bundle.config registration");
    return { Entry: registered[0].Component, options: registered[0].options, ctx };
}

test("real React renders the settings page (not an empty section)", () => {
    const { Entry } = mount();
    // The plugin detail page renders bundle-config entries with `view: 'page'`.
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.ok(html.length > 0, "the page rendered no markup at all — this is the blank-page regression");
    assert.match(html, /Access Secret/u);
    assert.match(html, /type="password"/u);
    assert.match(html, /保存/u);
    assert.doesNotMatch(html, />移除</u);
    assert.match(html, /https:\/\/developer\.zhihu\.com/u);
    // The detail page owns the title/breadcrumb; the form is the whole content:
    // no page title, intro, status line or card wrapper.
    assert.doesNotMatch(html, /class="zgs-(?:title|intro|card|state)"/u);
    assert.doesNotMatch(html, /可信全网搜索，支持知乎站内及全网优质内容综合检索/u);
    assert.doesNotMatch(html, /已配置/u);
});

test("the page exposes the optional configuration fields", () => {
    const { Entry } = mount();
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    for (const name of ["secretStoreDir", "baseURL", "timeoutMs"]) {
        assert.match(html, new RegExp(`name="${name}"`, "u"), `missing config field ${name}`);
    }
    // The environment-variable fallback and its config field are gone.
    assert.doesNotMatch(html, /name="accessSecretEnv"/u);
    assert.doesNotMatch(html, /环境变量/u);
    assert.match(html, /可选配置/u);
    assert.doesNotMatch(html, /重新载入/u);
    assert.match(html, /value="https:\/\/developer\.zhihu\.com"/u);
    assert.match(html, /value="30000"/u);
    assert.match(html, /无需重启插件/u);
});

test("the saved Access Secret uses the blank-keeps-it placeholder and has no local buttons", () => {
    const source = SOURCE.replace(
        '            const [secret, setSecret] = useState({ status: "loading" });',
        '            const [secret, setSecret] = useState({ status: "ready", configured: true, writable: true, store: "plugin" });',
    );
    assert.notEqual(source, SOURCE, "could not inject the saved-secret state");
    const { Entry } = mount({ source });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /placeholder="已保存，留空则不变"/u);
    // Only the single bottom Save button remains, and no per-secret submit/remove.
    assert.doesNotMatch(html, /type="submit"/u);
    assert.doesNotMatch(html, />移除</u);
    assert.doesNotMatch(html, /重新载入/u);
    assert.equal(html.match(/>保存</gu)?.length ?? 0, 1);
});

test("real React accepts the registered entry as a component", () => {
    // The defect was a component whose render returned a FUNCTION: React warns
    // "Functions are not valid as a React child" and emits nothing. Rendering
    // through react-dom is what proves the returned value is an element tree.
    const { Entry } = mount();
    const errors = [];
    const original = console.error;
    console.error = (...args) => errors.push(args.map(String).join(" "));
    try {
        const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
        assert.ok(html.length > 0);
    } finally {
        console.error = original;
    }
    assert.deepEqual(errors.filter((line) => /valid as a React child/u.test(line)), []);
});

test("an English locale renders English copy", () => {
    const { Entry } = mount({ localeId: "en" });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /Access Secret/u);
    assert.match(html, /Save/u);
    assert.doesNotMatch(html, /class="zgs-(?:title|intro|card|state)"/u);
    assert.doesNotMatch(html, /Zhihu global search/u);
    assert.doesNotMatch(html, /Searches the whole web through the Zhihu Open Platform\. The Access Secret/u);
});

test("a page that throws renders the explanation instead of nothing", () => {
    // The guard is what makes a future failure diagnosable: without it the slot
    // renderer swallows the error and the panel is empty with no text at all.
    const broken = SOURCE.replace(
        "            const localeCtx = localeService(ctx);",
        '            throw new Error("boom-from-page");\n            const localeCtx = localeService(ctx);',
    );
    assert.notEqual(broken, SOURCE, "could not inject the fault");
    const { Entry } = mount({ source: broken });
    const original = console.error;
    console.error = () => {};
    let html;
    try {
        html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    } finally {
        console.error = original;
    }
    assert.match(html, /页面渲染失败/u);
    assert.match(html, /boom-from-page/u);
});

test("the page explains a disabled field when the Host reports no credential store", () => {
    // A disabled input with no explanation is what the user hit; the hint must
    // name the cause (Host has no plugin store) and the way in. SSR cannot run
    // the credential effect, so pin its ready result for this render.
    const source = SOURCE.replace(
        '            const [secret, setSecret] = useState({ status: "loading" });',
        '            const [secret, setSecret] = useState({ status: "ready", configured: false, writable: false, store: false });',
    );
    assert.notEqual(source, SOURCE, "could not inject the missing-store state");
    const { Entry } = mount({ source });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /type="password"/u);
    assert.match(html, /disabled=""[^>]*name="zhihu-access-secret"/u);
    assert.match(html, /当前环境没有可用的插件存储/u);
});
