import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { capturedRegistration, PLATFORM_SEEDS } from "./client-seeds.mjs";

const ROOT = join(import.meta.dirname, "..");
const SOURCE = readFileSync(join(ROOT, "client.js"), "utf8");

const READY_VALUES = {
    appId: "1",
    installationId: "2",
    privateKeyPath: "/tmp/private-key.pem",
    apiBase: "https://api.github.com",
    gitUserName: "",
    gitUserEmail: "",
};

function fakeForm(snapshot) {
    return {
        getSnapshot: () => snapshot,
        subscribe: () => () => {},
        mutate: async () => true,
    };
}

function mount({ source = SOURCE, localeId = "zh-CN", snapshot } = {}) {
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
            revision: 3,
            writable: true,
        },
    );
    const ctx = {
        locale,
        get: (key) => (key === "locale" ? locale : undefined),
        configForms: {
            get: () => form,
            whileServed: (namespaces, register) => register(new Set(namespaces)),
        },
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
        effect: (fn) => fn(),
    };
    instance.apply(ctx);
    assert.equal(registered.length, 1, "expected exactly one plugins.bundle.config registration");
    return { Entry: registered[0].Component, options: registered[0].options };
}

test("real React renders the settings page in Chinese", () => {
    const { Entry } = mount();
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.ok(html.length > 0);
    assert.match(html, /App ID/u);
    assert.match(html, /Installation ID/u);
    assert.match(html, /私钥文件路径/u);
    assert.match(html, /GitHub API Base URL/u);
    assert.match(html, /placeholder="Your Name"/u);
    assert.match(html, /placeholder="you@example\.com"/u);
    assert.match(html, /Git 用户名（可选）/u);
    assert.match(html, /Git 用户邮箱（可选）/u);
    assert.match(html, /git\.config 的 user\.name \/ user\.email/u);
    assert.match(html, /不会修改 ~\/\.gitconfig/u);
    assert.match(html, /保存/u);
    assert.match(html, /重新载入/u);
    // The detail page already owns the title/breadcrumb; the form is the whole
    // content. No page title, intro paragraph, status line, or card wrapper.
    assert.doesNotMatch(html, /class="gha-(?:title|intro|card|state)"/u);
    assert.doesNotMatch(html, /设置保存在本插件自己的存储目录中/u);
    assert.doesNotMatch(html, /已配置/u);
});

test("real React renders the settings page in English", () => {
    const { Entry } = mount({ localeId: "en" });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /Private key path/u);
    assert.match(html, /Git username \(optional\)/u);
    assert.match(html, /Git email \(optional\)/u);
    assert.match(html, /git\.config/u);
    assert.match(html, /Save/u);
    assert.match(html, /Reload/u);
    assert.doesNotMatch(html, /class="gha-(?:title|intro|card|state)"/u);
    assert.doesNotMatch(html, /Settings live in this plugin's own store/u);
    assert.doesNotMatch(html, /Configured/u);
});

test("the Native Config form renders its values and save controls", () => {
    const { Entry } = mount();
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /value="1"/u);
    assert.match(html, /value="2"/u);
    assert.match(html, /value="\/tmp\/private-key\.pem"/u);
    assert.match(html, /value="https:\/\/api\.github\.com"/u);
    assert.match(html, /name="appId"/u);
    assert.match(html, /name="installationId"/u);
    assert.match(html, /name="privateKeyPath"/u);
    assert.match(html, /name="apiBase"/u);
    assert.match(html, /name="gitUserName"/u);
    assert.match(html, /name="gitUserEmail"/u);
    assert.doesNotMatch(html, /disabled=""[^>]*name="appId"/u);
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
    assert.match(html, /disabled=""[^>]*name="appId"/u);
    assert.match(html, /<button[^>]*disabled=""[^>]*>保存<\/button>/u);
});

test("a page that throws renders the explanation instead of blank", () => {
    const broken = SOURCE.replace(
        "            const localeCtx = localeService(ctx);",
        '            throw new Error("boom-from-settings-page");\n            const localeCtx = localeService(ctx);',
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
    assert.match(html, /boom-from-settings-page/u);
});

test("the settings page renders cached token summaries without token values", () => {
    const state = {
        status: "ready",
        configured: true,
        writable: true,
        store: "plugin",
        location: "/store",
        tokenCache: {
            directory: "/store/tokens",
            entries: [
                {
                    file: "token-abc.json",
                    repositories: ["owner/repo"],
                    permissions: { contents: "read" },
                    repositorySelection: "selected",
                    expiresAt: "2099-01-01T00:00:00.000Z",
                    fetchedAt: "2026-01-01T00:00:00.000Z",
                    remainingSeconds: 3600,
                    valid: true,
                },
                {
                    file: "token-old.json",
                    repositories: [],
                    permissions: {},
                    repositorySelection: "all",
                    expiresAt: "2020-01-01T00:00:00.000Z",
                    fetchedAt: "2019-12-31T00:00:00.000Z",
                    remainingSeconds: 0,
                    valid: false,
                },
            ],
            errors: [{ file: "token-broken.json", error: "缓存文件结构不正确" }],
        },
    };
    const marker = 'const [state, setState] = useState({ status: "loading" });';
    const source = SOURCE.replace(marker, `const [state, setState] = useState(${JSON.stringify(state)});`);
    assert.notEqual(source, SOURCE, "could not inject the ready cache state");
    const { Entry } = mount({ source });
    const html = renderToStaticMarkup(React.createElement(Entry, { view: "page" }));
    assert.match(html, /令牌缓存/u);
    assert.match(html, /刷新状态/u);
    assert.match(html, /有效/u);
    assert.match(html, /需刷新/u);
    assert.match(html, /owner\/repo/u);
    assert.match(html, /contents: read/u);
    assert.match(html, /全部已安装仓库/u);
    assert.match(html, /App 默认权限/u);
    assert.match(html, /缓存文件异常/u);
    assert.match(html, /token-broken\.json/u);
    assert.match(html, /清除令牌缓存/u);
    assert.equal(html.includes("secret-token"), false);

    const english = mount({ source, localeId: "en" });
    const englishHtml = renderToStaticMarkup(React.createElement(english.Entry, { view: "page" }));
    assert.match(englishHtml, /Token cache/u);
    assert.match(englishHtml, /Refresh/u);
    assert.match(englishHtml, /Valid/u);
    assert.match(englishHtml, /Needs refresh/u);
    assert.match(englishHtml, /Clear token cache/u);
});
