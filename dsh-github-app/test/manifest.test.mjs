import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const patch = readFileSync(join(root, "cordis.patch.yml"), "utf8");

const RUNTIME_FILES = [
    "index.mjs",
    "client.js",
    "cordis.patch.yml",
    "README.md",
    "LICENSE",
    "icon.svg",
    "src/cache.mjs",
    "src/config.mjs",
    "src/exec.mjs",
    "src/jwt.mjs",
    "src/settings-route.mjs",
    "src/settings.mjs",
    "src/store.mjs",
    "src/token.mjs",
    "src/tool.mjs",
];

/** A file-list entry covers a path when it is the exact file, a directory, or a `dir/*` pattern. */
function covers(entry, relative) {
    if (entry === relative) return true;
    if (!entry.includes("/")) return relative === entry || relative.startsWith(`${entry}/`);
    const pattern = new RegExp(
        "^" + entry.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*") + "$",
        "u",
    );
    return pattern.test(relative);
}

test("the test script pins HOME and DSH_HOME to a throwaway directory", () => {
    const script = manifest.scripts.test;
    assert.match(script, /HOME=/u);
    assert.match(script, /DSH_HOME=/u);
    assert.match(script, /mktemp/u);
    assert.doesNotMatch(script, /\/Users\/|\$HOME\/\.dsh/u);
});

test("the manifest is a DSH bundle with a client half and one native tool", () => {
    assert.equal(manifest.name, "dsh-github-app");
    assert.equal(manifest.type, "module");
    assert.equal(manifest.main, "index.mjs");
    assert.equal(manifest.dsh.bundle.patch, "./cordis.patch.yml");
    assert.deepEqual(manifest.dsh.client, {
        platform: "web",
        inject: ["@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-settings"],
    });
    assert.deepEqual(manifest.dsh.tools, ["github_app_exec"]);
});

test("engines declare 0.3 and 0.4 support and the Node floor", () => {
    assert.equal(manifest.engines.node, ">=22.19.0");
    assert.equal(manifest.engines.dsh, "^0.3.0-rc.2 || ^0.4.0-rc.1");
});

test("the plugin declares host-provided peers and no runtime dependencies", () => {
    assert.equal(manifest.dependencies, undefined);
    assert.equal(manifest.optionalDependencies, undefined);
    assert.deepEqual(Object.keys(manifest.peerDependencies ?? {}).sort(), [
        "@deepseek-ai/cordis",
        "@deepseek-ai/dsh-agent",
        "@deepseek-ai/dsh-tools",
        "@deepseek-ai/schemastery",
    ]);
    assert.equal(manifest.peerDependencies["@deepseek-ai/dsh-agent"], "^0.3.0-rc.2 || ^0.4.0-rc.1");
    assert.equal(manifest.peerDependencies["@deepseek-ai/dsh-tools"], "^0.3.0-rc.2 || ^0.4.0-rc.1");
    assert.equal(manifest.devDependencies.react, "19.3.1");
    assert.equal(manifest.devDependencies["react-dom"], "19.3.1");
});

test("exports expose the host, client, patch, locales, icon and manifest", () => {
    assert.deepEqual(manifest.exports, {
        ".": "./index.mjs",
        "./client": "./client.js",
        "./cordis.patch.yml": "./cordis.patch.yml",
        "./locale/*.json": "./locale/*.json",
        "./icon": "./icon.svg",
        "./package.json": "./package.json",
    });
    assert.equal(manifest.icon, "icon.svg");
});

test("every runtime file is shipped and test assets are not", () => {
    for (const file of RUNTIME_FILES) {
        assert.ok(
            manifest.files.some((entry) => covers(entry, file)),
            `${file} is not covered by package.json files`,
        );
    }
    assert.equal(manifest.files.some((entry) => /^test\b|^docs\b|^scripts\b/u.test(entry)), false);
    assert.equal(RUNTIME_FILES.some((file) => /skill/iu.test(file)), false);
});

test("the patch inserts one row named after the package and no config", () => {
    const rows = [...patch.matchAll(/^\s*- id: (\S+)$/gmu)].map((match) => match[1]);
    assert.deepEqual(rows, ["github-app"]);
    assert.ok(patch.includes(`name: ${manifest.name}`));
    assert.doesNotMatch(patch, /^\s+config:/mu);
});

test("display metadata exists in Chinese and English", () => {
    for (const language of ["zh", "en"]) {
        const meta = JSON.parse(readFileSync(join(root, "locale", `${language}.json`), "utf8")).meta;
        assert.equal(typeof meta.title, "string", language);
        assert.ok(meta.title.length > 0, language);
        assert.equal(typeof meta.description, "string", language);
        assert.ok(meta.description.length > 0, language);
        assert.equal(meta.detail, undefined, language);
    }
    const zh = JSON.parse(readFileSync(join(root, "locale", "zh.json"), "utf8")).meta;
    assert.match(zh.title, /GitHub App/u);
    assert.doesNotMatch(zh.description, /max_tokens|raw_html/u);
});

test("the icon is the requested self-contained SVG", () => {
    const iconPath = join(root, "icon.svg");
    const icon = readFileSync(iconPath, "utf8");
    assert.ok(statSync(iconPath).size < 256 * 1024);
    assert.match(icon, /<svg\b/u);
    assert.match(icon, /viewBox="0 0 1024 1024"/u);
    assert.doesNotMatch(icon, /<(script|style|text|foreignObject|image)\b/iu);
    assert.doesNotMatch(icon, /\son[a-z]+=/iu);
});

test("the lockfile and docs exist for the shared release workflow", () => {
    assert.ok(existsSync(join(root, "pnpm-lock.yaml")));
    assert.ok(existsSync(join(root, "README.md")));
    assert.ok(existsSync(join(root, "AGENTS.md")));
    assert.ok(existsSync(join(root, "docs", "DEVELOPMENT-LOG.md")));
});
