/**
 * What a static `dsh.client` bundle may require, checked against the platform
 * module table. The browser resolves seeds, materialized modules and registered
 * package factories; anything else throws `missed the module table`, which
 * breaks an `immediately: true` client entry and can fail the web boot.
 *
 * @module dsh-github-app/test/client-seeds
 */

/** Platform seed module names for the targeted DSH release (0.3.x). */
export const PLATFORM_SEEDS = Object.freeze([
    "react",
    "react/jsx-runtime",
    "react-dom",
    "react-dom/client",
    "@deepseek-ai/cordis",
    "zod",
    "@tanstack/react-virtual",
    "@deepseek-ai/dsh-client-store",
    "@deepseek-ai/dsh-client-ui-slots",
    "@deepseek-ai/dsh-client-ui-primitives",
    "@deepseek-ai/dsh-client-ui-dockkit",
]);

/** Strip comments so doc comments that mention disallowed requires are not flagged. */
export function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .replace(/(^|[^:])\/\/[^\n]*/gu, "$1");
}

/** Every module name the client requires at runtime. */
export function requiredModules(source) {
    const code = stripComments(source);
    const found = [];
    for (const match of code.matchAll(/\brequire\(\s*(?:"([^"]+)"|'([^']+)')\s*\)/gu)) {
        found.push(match[1] ?? match[2]);
    }
    return found;
}

/** Load `client.js` in a VM-like wrapper and capture the module registration. */
export function capturedRegistration(source) {
    let registration;
    const window = {
        __ModuleLoader__: {
            load: (load) => {
                registration = load;
            },
        },
    };
    const run = new Function("window", `${source}\n`);
    run(window);
    if (registration === undefined) throw new Error("client.js did not call window.__ModuleLoader__.load()");
    return registration;
}

/** A `require` that resolves only the given seeds/stubs and throws the browser's error otherwise. */
export function seedRequire(seeds, stubs = {}) {
    const table = new Map(seeds.map((name) => [name, minimalModule(name)]));
    for (const [name, value] of Object.entries(stubs)) table.set(name, value);
    return (spec) => {
        if (table.has(spec)) return table.get(spec);
        throw new Error(
            `client-modules: require("${spec}") missed the module table — not a platform seed word, ` +
                "not a materialized module, and no registered package factory",
        );
    };
}

function minimalModule(name) {
    if (name === "react") {
        const createElement = () => ({});
        return { createElement, useState: () => [undefined, () => {}], useEffect: () => {}, useRef: () => ({}) };
    }
    return {};
}
