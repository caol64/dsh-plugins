import assert from "node:assert/strict";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import {
    DEFAULT_API_BASE,
    expandHome,
    inspectPrivateKeyFile,
    loadAppConfig,
    normalizeApiBase,
    normalizeAppId,
    normalizeInstallationId,
    normalizePermissions,
    normalizePrivateKeyPath,
    normalizeRepositories,
    normalizeSettingsInput,
    parseStoredConfig,
    resolveScope,
} from "../src/config.mjs";
import { createStore } from "../src/store.mjs";
import { makeKey, makeTempDir } from "./helpers.mjs";

test("App ID and Installation ID must be decimal strings", () => {
    assert.equal(normalizeAppId(" 12345 "), "12345");
    assert.equal(normalizeAppId(12345), "12345");
    assert.equal(normalizeInstallationId("67890"), "67890");
    for (const valid of ["", "abc", "12a", null, undefined, "12 34"]) {
        if (valid === undefined) {
            assert.throws(() => normalizeAppId(undefined), /APP_ID/u);
        } else {
            assert.throws(() => normalizeAppId(valid), /APP_ID/u);
        }
    }
    assert.throws(() => normalizeInstallationId("abc"), /INSTALLATION_ID/u);
});

test("API base defaults, strips trailing slashes and only accepts http(s)", () => {
    assert.equal(normalizeApiBase(""), DEFAULT_API_BASE);
    assert.equal(normalizeApiBase(undefined), DEFAULT_API_BASE);
    assert.equal(normalizeApiBase("https://ghe.example.com/api/v3///"), "https://ghe.example.com/api/v3");
    assert.throws(() => normalizeApiBase("ftp://example.com"), /只支持 http/u);
    assert.throws(() => normalizeApiBase("not a url"), /非法/u);
});

test("private key paths expand ~ and resolve to absolute paths", async (t) => {
    const home = await makeTempDir(t);
    const expanded = normalizePrivateKeyPath("~/keys/app.pem", { HOME: home });
    assert.equal(expanded, path.join(home, "keys", "app.pem"));
    assert.equal(expandHome("~", { HOME: home }), home);
    const relative = normalizePrivateKeyPath("./key.pem", { HOME: home });
    assert.equal(path.isAbsolute(relative), true);
    assert.throws(() => normalizePrivateKeyPath(""), /PRIVATE_KEY_PATH/u);
    assert.throws(() => normalizePrivateKeyPath("a\nb"), /换行/u);
});

test("inspectPrivateKeyFile checks existence, type and permissions without reading content", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const ok = await inspectPrivateKeyFile(key.privatePath);
    assert.deepEqual(ok, { ok: true, warnings: [] });

    await chmod(key.privatePath, 0o644);
    const loose = await inspectPrivateKeyFile(key.privatePath);
    assert.equal(loose.ok, true);
    assert.match(loose.warnings[0], /chmod 600/u);

    const missing = await inspectPrivateKeyFile(path.join(dir, "missing.pem"));
    assert.equal(missing.ok, false);
    assert.match(missing.error, /不存在/u);

    const folder = path.join(dir, "folder");
    await mkdir(folder);
    const notFile = await inspectPrivateKeyFile(folder);
    assert.equal(notFile.ok, false);
    assert.match(notFile.error, /不是文件/u);
});

test("parseStoredConfig rejects corrupt, wrong-version and invalid documents", () => {
    const valid = {
        version: 1,
        appId: "1",
        installationId: "2",
        privateKeyPath: "~/key.pem",
        apiBase: "https://api.github.com/",
    };
    const parsed = parseStoredConfig(valid);
    assert.equal(parsed.appId, "1");
    assert.equal(parsed.installationId, "2");
    assert.equal(parsed.apiBase, "https://api.github.com");
    assert.equal(path.isAbsolute(parsed.privateKeyPath), true);
    assert.equal(parsed.gitUserName, "");
    assert.equal(parsed.gitUserEmail, "");
    assert.equal(parsed.appName, "");

    const withIdentity = parseStoredConfig({
        ...valid,
        appName: " my-app ",
        gitUserName: " my-app[bot] ",
        gitUserEmail: " 123+my-app[bot]@users.noreply.github.com ",
    });
    assert.equal(withIdentity.appName, "my-app");
    assert.equal(withIdentity.gitUserName, "my-app[bot]");
    assert.equal(withIdentity.gitUserEmail, "123+my-app[bot]@users.noreply.github.com");

    assert.throws(() => parseStoredConfig(null), /结构不正确/u);
    assert.throws(() => parseStoredConfig({ ...valid, version: 2 }), /版本不受支持/u);
    assert.throws(() => parseStoredConfig({ ...valid, appId: "abc" }), /字段无效/u);
    assert.throws(() => parseStoredConfig({ ...valid, apiBase: "ftp://x" }), /字段无效/u);
    assert.throws(() => parseStoredConfig({ ...valid, gitUserName: "only-name" }), /同时填写/u);
    assert.throws(() => parseStoredConfig({ ...valid, gitUserName: "x", gitUserEmail: "not-an-email" }), /邮箱格式非法/u);
    assert.throws(() => parseStoredConfig({ ...valid, appName: "my app" }), /App name 格式非法/u);
});

test("normalizeSettingsInput validates fields, optional git identity and rejects unknown keys", () => {
    const normalized = normalizeSettingsInput({
        appId: " 1 ",
        installationId: " 2 ",
        appName: " my-app ",
        privateKeyPath: "~/key.pem",
        apiBase: "",
    });
    assert.deepEqual(normalized, {
        appId: "1",
        installationId: "2",
        privateKeyPath: path.resolve(path.join(process.env.HOME ?? "", "key.pem")),
        apiBase: DEFAULT_API_BASE,
        appName: "my-app",
        gitUserName: "",
        gitUserEmail: "",
    });
    const withIdentity = normalizeSettingsInput({
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: "~/key.pem",
        apiBase: "",
        gitUserName: " my-app[bot] ",
        gitUserEmail: " 123+my-app[bot]@users.noreply.github.com ",
    });
    assert.equal(withIdentity.gitUserName, "my-app[bot]");
    assert.equal(withIdentity.gitUserEmail, "123+my-app[bot]@users.noreply.github.com");
    assert.throws(
        () =>
            normalizeSettingsInput({
                appId: "1",
                installationId: "2",
                appName: "",
                privateKeyPath: "~/key.pem",
            }),
        /App name.*不能为空/u,
    );
    assert.throws(
        () =>
            normalizeSettingsInput({
                appId: "1",
                installationId: "2",
                appName: "not a slug",
                privateKeyPath: "~/key.pem",
            }),
        /App name 格式非法/u,
    );
    assert.throws(() => normalizeSettingsInput([]), /必须是对象/u);
    assert.throws(() => normalizeSettingsInput({ appId: "1", extra: true }), /未知的设置字段/u);
    assert.throws(() => normalizeSettingsInput({ appId: "x", installationId: "2", privateKeyPath: "~/k" }), /APP_ID/u);
    assert.throws(
        () =>
            normalizeSettingsInput({
                appId: "1",
                installationId: "2",
                appName: "my-app",
                privateKeyPath: "~/k",
                gitUserName: "only-name",
            }),
        /同时填写/u,
    );
    assert.throws(
        () =>
            normalizeSettingsInput({
                appId: "1",
                installationId: "2",
                appName: "my-app",
                privateKeyPath: "~/k",
                gitUserEmail: "a@b.example",
            }),
        /同时填写/u,
    );
    assert.throws(
        () =>
            normalizeSettingsInput({
                appId: "1",
                installationId: "2",
                appName: "my-app",
                privateKeyPath: "~/k",
                gitUserName: "x",
                gitUserEmail: "bad email",
            }),
        /邮箱格式非法/u,
    );
});

test("repositories accept owner/repo or repo, dedupe and sort; API receives names only", () => {
    assert.deepEqual(normalizeRepositories(undefined), { repositories: [], apiRepositories: [] });
    assert.deepEqual(normalizeRepositories(["b", "owner/a", " owner/a ", "", "a"]), {
        repositories: ["a", "b", "owner/a"],
        apiRepositories: ["a", "b"],
    });
    assert.throws(() => normalizeRepositories("a"), /字符串数组/u);
    assert.throws(() => normalizeRepositories([1]), /每一项/u);
    assert.throws(() => normalizeRepositories(["owner/repo/extra"]), /格式非法/u);
    assert.throws(() => normalizeRepositories(["bad repo"]), /格式非法/u);
});

test("permissions validate levels, lowercase them and sort by scope", () => {
    assert.deepEqual(normalizePermissions(undefined), {});
    assert.deepEqual(normalizePermissions({ contents: "READ", Issues: "write", metadata: "admin" }), {
        contents: "read",
        Issues: "write",
        metadata: "admin",
    });
    assert.throws(() => normalizePermissions([]), /必须是对象/u);
    assert.throws(() => normalizePermissions({ "": "read" }), /不能为空/u);
    assert.throws(() => normalizePermissions({ contents: "owner" }), /级别仅支持/u);
});

test("resolveScope combines both scope arguments", () => {
    assert.deepEqual(resolveScope({ repositories: ["owner/repo"], permissions: { contents: "read" } }), {
        repositories: ["owner/repo"],
        apiRepositories: ["repo"],
        permissions: { contents: "read" },
    });
});

test("loadAppConfig reports missing, corrupt and valid configurations", async (t) => {
    await assert.rejects(() => loadAppConfig(undefined), /没有可用的插件存储/u);
    const dir = await makeTempDir(t);
    const store = createStore({ dir });
    await assert.rejects(() => loadAppConfig(store), /尚未配置 GitHub App.*Settings → GitHub App/u);

    await writeFile(store.configFile, "{broken", { mode: 0o600 });
    await assert.rejects(() => loadAppConfig(store), /不是合法的 JSON.*Settings → GitHub App/u);

    const key = await makeKey(t, dir);
    const config = {
        appId: "1",
        installationId: "2",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: DEFAULT_API_BASE,
        gitUserName: "my-app[bot]",
        gitUserEmail: "123+my-app[bot]@users.noreply.github.com",
    };
    await store.writeConfig(config);
    assert.deepEqual(await loadAppConfig(store), config);
});
