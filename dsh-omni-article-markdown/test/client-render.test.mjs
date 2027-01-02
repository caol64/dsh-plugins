import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { capturedRegistration, PLATFORM_SEEDS } from "./client-seeds.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SOURCE = readFileSync(path.join(ROOT, "client.js"), "utf8");

const READY_VALUES = {
    command: "/opt/mdcli",
    installTimeoutMs: 600_000,
    timeoutMs: 120_000,
    noVerifySsl: true,
};

function fakeForm(snapshot) {
    return {
        getSnapshot: () => snapshot,
        subscribe: () => () => {},
        mutate: async () => true,
    };
}

function mount({ source = SOURCE, localeId = "zh", snapshot } = {}) {
    const registration = capturedRegistration(source);
    const instance = registration.factory((spec) => {
        if (spec === PLATFORM_SEEDS[0]) return React;
        throw new Error(`client-modules: require("${spec}") missed the module table`);
    });
    const registered = [];
    const locale = {
        getSnapshot: () => ({ active: localeId, locales: [localeId], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
    const form = fakeForm(
        snapshot ?? {
            status: "ready",
            value: READY_VALUES,
            revision: 7,
            writable: true,
        },
    );
    const ctx = {
        locale,
        get: (key) => (key === "locale" ? locale : undefined),
        slots: {
            register: (options, Component) => {
                registered.push({ options, Component });
                return () => {};
            },
            inject: (key, callback) => {
                callback();
                return () => {};
            },
        },
        configForms: {
            get: () => form,
            whileServed: (namespaces, register) => register(new Set(namespaces)),
        },
        effect: (fn) => fn(),
    };
    instance.apply(ctx);
    assert.equal(registered.length, 1, "expected exactly one plugins.bundle.config registration");
    return { Entry: registered[0].Component, options: registered[0].options };
}

test("real React renders the configuration page in Chinese", () => {
    const { Entry } = mount();
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.ok(html.length > 0);
    assert.match(html, /mdcli 可执行文件/u);
    assert.match(html, /不会自动安装 mdcli/u);
    assert.match(html, /Chromium 补装超时（毫秒）/u);
    assert.match(html, /单次转换超时（毫秒）/u);
    assert.match(html, /跳过 SSL 证书校验/u);
    assert.match(html, /保存/u);
    assert.match(html, /重新载入/u);
    assert.match(html, /无需重启插件/u);
    // The detail page owns the title, breadcrumb and tab; the form is the whole
    // content, with no card wrapper.
    assert.doesNotMatch(html, /class="oam-(?:title|intro|card)"/u);
});

test("real React renders the configuration page in English", () => {
    const { Entry } = mount({ localeId: "en" });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /mdcli executable/u);
    assert.match(html, /mdcli is never installed automatically/u);
    assert.match(html, /Chromium install timeout \(milliseconds\)/u);
    assert.match(html, /Conversion timeout \(milliseconds\)/u);
    assert.match(html, /Skip SSL certificate verification/u);
    assert.match(html, /Save/u);
    assert.match(html, /Reload/u);
    assert.match(html, /without restarting the plugin/u);
});

test("the entry returns an element tree that React accepts", () => {
    const { Entry } = mount();
    const tree = Entry({ view: "page" });
    assert.notEqual(typeof tree, "function");
    const errors = [];
    const original = console.error;
    console.error = (...args) => errors.push(args.map(String).join(" "));
    let html;
    try {
        html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    } finally {
        console.error = original;
    }
    assert.ok(html.length > 0);
    assert.deepEqual(errors.filter((line) => /valid as a React child/u.test(line)), []);
});

test("the ready form renders Host values and is editable", () => {
    const { Entry } = mount();
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /value="\/opt\/mdcli"/u);
    assert.match(html, /value="600000"/u);
    assert.match(html, /value="120000"/u);
    assert.match(html, /name="noVerifySsl"[^>]*checked=""|checked=""[^>]*name="noVerifySsl"/u);
    assert.doesNotMatch(html, /disabled=""[^>]*name="command"/u);
    assert.match(html, />保存<\/button>/u);
    assert.match(html, />重新载入<\/button>/u);
    assert.equal(html.includes('name="allowInstall"'), false);
});

test("a found mdcli renders a green check mark, not an emoji", () => {
    const source = SOURCE.replace(
        '            const [detection, setDetection] = useState({ status: "loading" });',
        '            const [detection, setDetection] = useState({ status: "found", version: "0.2.5" });',
    );
    assert.notEqual(source, SOURCE, "could not inject the found state");
    const { Entry } = mount({ source });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /data-tone="ok"/u);
    assert.match(html, /已找到 mdcli 0\.2\.5/u);
    assert.match(html, /<svg/u);
    assert.equal(html.includes("✅"), false);
    assert.equal(html.includes("❌"), false);
});

test("a missing mdcli renders a red cross mark and actionable guidance", () => {
    const source = SOURCE.replace(
        '            const [detection, setDetection] = useState({ status: "loading" });',
        '            const [detection, setDetection] = useState({ status: "missing" });',
    );
    assert.notEqual(source, SOURCE, "could not inject the missing state");
    const { Entry } = mount({
        source,
        snapshot: {
            status: "ready",
            value: { ...READY_VALUES, command: "" },
            revision: 7,
            writable: true,
        },
    });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /data-tone="error"/u);
    assert.match(html, /未找到 mdcli/u);
    assert.match(html, /<svg/u);
    assert.equal(html.includes("✅"), false);
    assert.equal(html.includes("❌"), false);
});

test("a Host that does not serve a writable form disables saving and explains why", () => {
    const { Entry } = mount({
        snapshot: {
            status: "ready",
            value: READY_VALUES,
            revision: 2,
            writable: false,
        },
    });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /当前 profile 的配置不可写/u);
    assert.match(html, /disabled=""[^>]*name="command"/u);
    assert.match(html, /<button[^>]*disabled=""[^>]*>保存<\/button>/u);
});

test("a page that throws renders the explanation instead of blank", () => {
    const broken = SOURCE.replace(
        "            const first = form.getSnapshot();",
        '            throw new Error("boom-from-config-page");\n            const first = form.getSnapshot();',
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
    assert.match(html, /boom-from-config-page/u);
});
