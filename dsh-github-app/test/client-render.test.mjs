import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { capturedRegistration, PLATFORM_SEEDS } from "./client-seeds.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SOURCE = readFileSync(path.join(ROOT, "client.js"), "utf8");

function mount({ source = SOURCE, localeId = "zh-CN" } = {}) {
    const registration = capturedRegistration(source);
    const instance = registration.factory((spec) => {
        if (spec === PLATFORM_SEEDS[0]) return React;
        throw new Error(`client-modules: require("${spec}") missed the module table`);
    });
    const registered = [];
    const locale = {
        getSnapshot: () => ({ id: localeId, locales: [localeId], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
    const ctx = {
        locale,
        get: (key) => (key === "locale" ? locale : undefined),
        slots: {
            register: (options, Component) => {
                registered.push({ options, Component });
                return () => {};
            },
        },
        effect: (fn) => fn(),
    };
    instance.apply(ctx);
    assert.equal(registered.length, 1, "expected exactly one settings.section registration");
    return { Entry: registered[0].Component, options: registered[0].options };
}

test("real React renders the settings page in Chinese", () => {
    const { Entry } = mount();
    const html = renderToStaticMarkup(React.createElement(Entry, { close() {} }));
    assert.ok(html.length > 0);
    assert.match(html, /GitHub App/u);
    assert.match(html, /App ID/u);
    assert.match(html, /Installation ID/u);
    assert.match(html, /私钥文件路径/u);
    assert.match(html, /GitHub API Base URL/u);
    assert.match(html, /App name（GitHub App slug，必填）/u);
    assert.match(html, /placeholder="&lt;app-name&gt;\[bot\]"/u);
    assert.match(html, /placeholder="&lt;bot-user-id&gt;\+&lt;app-name&gt;\[bot\]@users\.noreply\.github\.com"/u);
    assert.match(html, /Git 提交身份：姓名（可选）/u);
    assert.match(html, /Git 提交身份：邮箱（可选）/u);
    assert.match(html, /不会修改 ~\/\.gitconfig/u);
    assert.match(html, /保存/u);
    assert.match(html, /清除/u);
});

test("real React renders the settings page in English", () => {
    const { Entry } = mount({ localeId: "en" });
    const html = renderToStaticMarkup(React.createElement(Entry, { close() {} }));
    assert.match(html, /Private key path/u);
    assert.match(html, /Git commit identity: name \(optional\)/u);
    assert.match(html, /Git commit identity: email \(optional\)/u);
    assert.match(html, /Save/u);
    assert.match(html, /Clear/u);
});

test("the entry returns an element tree that React accepts", () => {
    const { Entry } = mount();
    const tree = Entry({ close() {} });
    assert.notEqual(typeof tree, "function");
    const errors = [];
    const original = console.error;
    console.error = (...args) => errors.push(args.map(String).join(" "));
    let html;
    try {
        html = renderToStaticMarkup(React.createElement(Entry, { close() {} }));
    } finally {
        console.error = original;
    }
    assert.ok(html.length > 0);
    assert.deepEqual(errors.filter((line) => /valid as a React child/u.test(line)), []);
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
        html = renderToStaticMarkup(React.createElement(Entry, { close() {} }));
    } finally {
        console.error = original;
    }
    assert.match(html, /页面渲染失败/u);
    assert.match(html, /boom-from-settings-page/u);
});

test("the settings page renders cached token summaries without token values", () => {
    const initialState = {
        status: "ready",
        configured: true,
        writable: true,
        store: "plugin",
        location: "/store",
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: "/tmp/private-key.pem",
        apiBase: "https://api.github.com",
        gitUserName: "my-app[bot]",
        gitUserEmail: "123+my-app[bot]@users.noreply.github.com",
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
    const draftMarker = `const [draft, setDraft] = useState({
                appId: "",
                appName: "",
                installationId: "",
                privateKeyPath: "",
                apiBase: "",
                gitUserName: "",
                gitUserEmail: "",
            });`;
    const source = SOURCE.replace(marker, `const [state, setState] = useState(${JSON.stringify(initialState)});`).replace(
        draftMarker,
        `const [draft, setDraft] = useState(${JSON.stringify({
            appId: "1",
            installationId: "2",
            appName: "my-app",
            privateKeyPath: "/tmp/private-key.pem",
            apiBase: "https://api.github.com",
            gitUserName: "my-app[bot]",
            gitUserEmail: "123+my-app[bot]@users.noreply.github.com",
        })});`,
    );
    assert.notEqual(source, SOURCE, "could not inject the ready state");
    assert.ok(source.includes('"gitUserName":"my-app[bot]"'), "could not inject the draft identity");
    const { Entry } = mount({ source });
    const html = renderToStaticMarkup(React.createElement(Entry, { close() {} }));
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
    assert.match(html, /value="my-app\[bot\]"/u);
    assert.match(html, /value="123\+my-app\[bot\]@users\.noreply\.github\.com"/u);
    assert.match(html, /placeholder="my-app\[bot\]"/u);
    assert.match(html, /placeholder="&lt;bot-user-id&gt;\+my-app\[bot\]@users\.noreply\.github\.com"/u);
    assert.equal(html.includes("secret-token"), false);

    const english = mount({ source, localeId: "en" });
    const englishHtml = renderToStaticMarkup(React.createElement(english.Entry, { close() {} }));
    assert.match(englishHtml, /Token cache/u);
    assert.match(englishHtml, /Refresh/u);
    assert.match(englishHtml, /Valid/u);
    assert.match(englishHtml, /Needs refresh/u);
});
