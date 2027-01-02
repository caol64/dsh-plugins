/**
 * The Client half, exercised the way the browser module system loads it.
 *
 * The regression this file guards: `client.js` used to `require("locale")`,
 * `require("host")` and `require("styles")`, and every one of those throws
 * `missed the module table` in the browser, so the whole client half — and, for
 * an `immediately: true` entry, the web boot — failed. The factory is therefore
 * run here with a `require` that resolves ONLY the platform seeds and throws the
 * real error text otherwise, which makes a re-introduced bare module fail the
 * test exactly as it fails the browser.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { capturedRegistration, PLATFORM_SEEDS, requiredModules, seedRequire, stripComments } from "./client-seeds.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const SOURCE = readFileSync(path.join(ROOT, "client.js"), "utf8");

/** The factory never runs this long outside a test. */
const BOOT_TIMEOUT_MS = 200;

/**
 * A locale service shaped exactly like the shipped one (LocaleFace).
 * @param {string} id - the active language id.
 * @returns {object} the stub.
 */
function realLocaleService(id) {
    return {
        getSnapshot: () => ({ active: id, locales: [id], revision: 0 }),
        subscribe: () => () => {},
        register: () => () => {},
    };
}

/**
 * A service that throws on any unknown property, like a real Cordis service
 * object (whose service proxy rejects missing members).
 * @param {object} members - the implemented members.
 * @returns {Proxy} the strict service.
 */
function strictService(members) {
    return new Proxy(members, {
        get(object, property) {
            if (property in object) return object[property];
            if (typeof property !== "string") return undefined;
            throw new TypeError(`this.locale.${property} is not a function`);
        },
    });
}

/** The client's own Config form; only the shape the page reads is needed here. */
function fakeForm(snapshot) {
    let current = snapshot ?? {
        status: "ready",
        value: {
            secretStoreDir: "",
            baseURL: "https://developer.zhihu.com",
            timeoutMs: 30_000,
        },
        revision: 1,
        writable: true,
    };
    return {
        getSnapshot: () => current,
        subscribe: () => () => {},
        mutate: async () => true,
    };
}

/**
 * The React stand-in handed to the factory.
 *
 * Hooks are GLOBAL slots, exactly like React's dispatcher: `Component()` runs
 * outside the current call stack, so a per-render closure would be lost. Each
 * render test resets the slots synchronously before calling the component.
 */

const hooks = {
    /** @type {Array<{ value: unknown }>} */
    cells: [],
    index: 0,
    /** @type {Function[]} */
    pending: [],
    /**
     * Start a fresh render pass. The hook cells persist (a re-render keeps its
     * state); only the index and the effect queue restart, like a React mount.
     */
    startPass() {
        this.index = 0;
        this.pending = [];
    },
    /** Forget every cell: a different component instance (the preview render). */
    newInstance() {
        this.cells = [];
        this.startPass();
    },
    useState(initial) {
        const cell = (this.cells[this.index] ??= { value: typeof initial === "function" ? initial() : initial });
        this.index += 1;
        return [
            cell.value,
            (next) => {
                cell.value = typeof next === "function" ? next(cell.value) : next;
            },
        ];
    },
    useEffect(effect) {
        this.pending.push(effect);
        this.index += 1;
    },
    useRef(initial) {
        const cell = (this.cells[this.index] ??= { value: { current: initial } });
        this.index += 1;
        return cell.value;
    },
    useCallback(callback) {
        this.index += 1;
        return callback;
    },
    /** Run the effects queued by the last render. */
    runEffects() {
        for (const effect of this.pending.splice(0)) effect();
    },
};

/**
 * A minimal class-component base, like `React.Component`: framework code that
 * uses an error boundary needs it, and a stub without it is not React-shaped.
 */
class ShimComponent {
    constructor(props) {
        this.props = props;
    }
}

const ReactShim = {
    Component: ShimComponent,
    createElement: (type, props, ...children) => {
        // Render function components eagerly; a class component is rendered
        // through `render()`, which is what React itself does.
        if (typeof type === "function") {
            if (type.prototype?.isReactComponent === undefined && type.prototype?.render === undefined) return type(props);
            const instance = new type(props);
            instance.props = props;
            return type.prototype.render.call(instance);
        }
        return { type, props: { ...props, children } };
    },
    useState: (initial) => hooks.useState(initial),
    useEffect: (effect) => hooks.useEffect(effect),
    useRef: (initial) => hooks.useRef(initial),
    useCallback: (callback) => hooks.useCallback(callback),
};

/**
 * Run the client factory with the given `require` and a minimal host.
 * @param {(spec: string) => unknown} require - the module resolver.
 * @param {{ locale?: object, deferInject?: boolean }} [options] - service overrides.
 * @returns {{ ctx: object, registered: { options: object, Component: Function }[], registry: object }} the fake host.
 */
function bootClient(requireFn, options = {}) {
    const registration = capturedRegistration(SOURCE);
    const registered = [];
    const injectedSlots = [];
    const pendingInject = [];
    const watchedNamespaces = [];
    const pendingServed = [];
    const styles = [];
    // The real service is the slot system's LocaleFace: `getSnapshot()` +
    // `subscribe()` + `register()`. It has NO `getLocale()`.
    const locale = options.locale ?? realLocaleService("zh-CN");
    const form = options.form ?? fakeForm();
    const ctx = {
        inject: ["slots", "locale", "configForms"],
        get: (key) => (key === "locale" ? locale : undefined),
        locale,
        configForms: {
            get: () => form,
            whileServed: (namespaces, register) => {
                watchedNamespaces.push([...namespaces]);
                if (options.deferServed === true) {
                    pendingServed.push({ namespaces: [...namespaces], register });
                    return () => {};
                }
                return register(new Set(namespaces));
            },
        },
        slots: {
            register: (options_, Component) => {
                registered.push({ options: options_, Component });
                return () => {};
            },
            // The real service invokes the callback once the slot is declared.
            // `deferInject` keeps it pending so a test can assert that the page
            // waits for the declaration instead of registering too early.
            inject: (key, callback) => {
                injectedSlots.push(key);
                if (options.deferInject === true) {
                    pendingInject.push({ key, callback });
                    return () => {};
                }
                callback();
                return () => {};
            },
        },
        effect: (fn) => {
            const dispose = fn();
            return typeof dispose === "function" ? dispose : () => {};
        },
    };
    // A host-shaped `document` so the stylesheet helper can run.
    const previousDocument = globalThis.document;
    globalThis.document = {
        head: { append: (element) => styles.push(element) },
        createElement: () => ({
            textContent: "",
            remove() {
                this.removed = true;
            },
        }),
        querySelectorAll: () => [],
    };
    try {
        const instance = registration.factory((spec) => (spec === "react" ? ReactShim : requireFn(spec)));
        instance.inject = instance.inject ?? ctx.inject;
        instance.apply(ctx);
        // The shell renders the registered component; a component that throws
        // blanks the section without failing registration, so render it here.
        // The registered component is NOT rendered here: the hand-written hook
        // stub is more permissive than React (it happily renders a returned
        // function, which React refuses), so rendering proofs live in
        // test/client-render.test.mjs with real react-dom. This file asserts the
        // registration contract only.
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
    return {
        ctx,
        registered,
        registry: {
            styles,
            registration,
            injectedSlots,
            pendingInject,
            watchedNamespaces,
            pendingServed,
        },
    };
}

test("the factory id is the package name", () => {
    assert.equal(capturedRegistration(SOURCE).id, "dsh-zhihu-global-search");
});

test("the client half requires only platform seeds", () => {
    const modules = requiredModules(SOURCE);
    assert.ok(modules.length > 0, "expected at least one require");
    for (const name of modules) assert.ok(PLATFORM_SEEDS.includes(name), `${name} is not a platform seed`);
    assert.deepEqual(modules, ["react"]);
});

test("require() appears only as code, never in the doc comments that explain the rule", () => {
    const code = stripComments(SOURCE);
    assert.equal(requiredModules(SOURCE).length, [...code.matchAll(/\brequire\(/gu)].length);
    // The comments still carry the explanation, which is the point.
    assert.match(SOURCE, /There is no `host`, no `styles` and no `locale` module/u);
    assert.match(SOURCE, /`missed the module table`/u);
});

test("the factory loads with only the platform seeds available", () => {
    const { registered, registry } = bootClient(seedRequire(PLATFORM_SEEDS));
    assert.equal(registered.length, 1, "expected exactly one slot registration");
    // The configuration page belongs to the plugin's own detail page, keyed by
    // the bundle package name — not to the global Settings list.
    assert.equal(registered[0].options.name, "plugins.bundle.config");
    assert.equal(registered[0].options.key, "dsh-zhihu-global-search");
    assert.equal("id" in registered[0].options, false);
    assert.equal("label" in registered[0].options, false);
    assert.deepEqual(registry.injectedSlots, ["plugins.bundle.config"]);
    assert.deepEqual(registry.watchedNamespaces, [["zhihu-global-search"]]);
    assert.equal(registry.styles.length, 1);
    assert.match(registry.styles[0].textContent, /--dsw-alias-/u);
    // The page renders flush in the plugin detail page: no card box and no
    // fixed max width/padding of its own.
    assert.equal(registry.styles[0].textContent.includes(".zgs-card"), false);
    assert.equal(/max-width:\s*640px/u.test(registry.styles[0].textContent), false);
    // Never place two text inputs on one row in the configuration page.
    assert.equal(/grid-template-columns/u.test(registry.styles[0].textContent), false);
    assert.match(registry.styles[0].textContent, /\.zgs-config \{ display: flex; flex-direction: column;/u);
    // Component spacing follows the omni article configuration page: 14px
    // between components, 5px between a field's label and its input.
    assert.match(registry.styles[0].textContent, /\.zgs-section \{ display: flex; flex-direction: column; gap: 14px; \}/u);
    assert.match(registry.styles[0].textContent, /\.zgs-field \{ display: flex; flex-direction: column; gap: 5px; \}/u);
});

test("the page waits for the plugin detail page to declare its slot", () => {
    // `plugins.bundle.config` is declared by the plugin-manager bundle, which
    // can load after this plugin. Registering straight into an undeclared slot
    // throws at load, so the client uses `slots.inject` and registers on the
    // declaration callback.
    const { registered, registry } = bootClient(seedRequire(PLATFORM_SEEDS), { deferInject: true });
    assert.equal(registered.length, 0, "must not register before the slot is declared");
    assert.deepEqual(registry.pendingInject.map((pending) => pending.key), ["plugins.bundle.config"]);
    registry.pendingInject[0].callback();
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
    assert.equal(registered[0].options.key, "dsh-zhihu-global-search");
});

test("the page waits for its Host settings namespace before registering", () => {
    const { registered, registry } = bootClient(seedRequire(PLATFORM_SEEDS), { deferServed: true });
    assert.equal(registered.length, 0, "must not register before the namespace is served");
    assert.deepEqual(registry.watchedNamespaces, [["zhihu-global-search"]]);
    registry.pendingServed[0].register(new Set(["zhihu-global-search"]));
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
    assert.equal(registered[0].options.key, "dsh-zhihu-global-search");
});

test("the page is no longer registered in the global settings list", () => {
    const { registered } = bootClient(seedRequire(PLATFORM_SEEDS));
    assert.equal(registered.some((entry) => entry.options.name === "settings.section"), false);
    assert.equal(stripComments(SOURCE).includes("settings.section"), false);
});

test("a host without the locale service still mounts the page", () => {
    // `{}` is what an older host without `locale` behaves like: no members.
    const { registered } = bootClient(seedRequire(PLATFORM_SEEDS, { react: ReactShim }), { locale: {} });
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
});

test("a strict locale service does not break mounting", () => {
    // Calling a member the service does not have throws; mounting must not
    // reach for one just to register the page.
    const { registered } = bootClient(seedRequire(PLATFORM_SEEDS, { react: ReactShim }), {
        locale: strictService(realLocaleService("zh-CN")),
    });
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.name, "plugins.bundle.config");
});

test("a bare `require(\"locale\")` fails exactly as the browser would", () => {
    // This is the regression itself: prove the harness can see it. Each of the
    // three modules the client half used to require is put back, one at a time.
    for (const spec of ["locale", "host", "styles"]) {
        const broken = SOURCE.replace(
            'const React = require("react");',
            `const React = require("react");\n        const extra = require("${spec}");`,
        );
        assert.notEqual(broken, SOURCE, `could not inject a ${spec} require`);
        const registration = capturedRegistration(broken);
        assert.throws(
            () => registration.factory(seedRequire(PLATFORM_SEEDS)),
            new RegExp(`require\\("${spec}"\\) missed the module table`, "u"),
            spec,
        );
    }
});

test("the settings page calls the Host's exact fetch route", () => {
    assert.match(SOURCE, /fetch\(SETTINGS_URL/u);
    assert.match(SOURCE, /api\/dsh-zhihu-global-search\/settings/u);
    // No client-side RPC surface, which the browser cannot reach anyway.
    assert.equal(stripComments(SOURCE).includes("remote.credentials"), false);
});
test("the installed web frontend's module baseline covers every module this client requires (drift guard)", () => {
    const bundle = locateInstalledFrontend();
    if (bundle === null) {
        // Report, never silently pass: this guard only runs where a harness
        // installation (or a plugin-local copy) is visible.
        console.warn("seed drift guard skipped: no installed @deepseek-ai/dsh-web-frontend found");
        return;
    }
    const seeds = seedsFromFrontendForTest(bundle);
    assert.notEqual(seeds, undefined, `could not read staticModules from ${bundle}; update seedsFromFrontendForTest()`);
    // In 0.3/0.4 React and the UI modules are no longer baked into the shell's
    // static table: the immediately rows (`ui-react`, `ui-slots`, ...) provide
    // them. The shared baseline is the union of both. Check the union covers
    // what this client requires rather than demanding an exact seed table.
    const baseline = new Set([...seeds, ...providedModules().flatMap((entry) => entry.modules)]);
    for (const name of requiredModules(SOURCE)) {
        assert.ok(baseline.has(name), `client requires "${name}", which the installed module table does not serve`);
    }
    // Every static shell seed must still be a name this test's fake table knows.
    for (const name of seeds) assert.ok(PLATFORM_SEEDS.includes(name), `unknown static seed "${name}"; update PLATFORM_SEEDS`);
});

/**
 * Locate the installed web frontend's main bundle.
 *
 * Resolution order: the plugin's own node_modules, then the harness global
 * store under `~/Library/pnpm/global/5/.pnpm` (a developer machine), then
 * `/root/.cache`-style none. Reading is read-only and best effort.
 * @returns {string | null} the bundle path, or null when not found.
 */
function locateInstalledFrontend() {
    const { homedir } = os;
    const pluginLocal = path.join(ROOT, "node_modules", "@deepseek-ai", "dsh-web-frontend");
    const globalStore = path.join(homedir(), "Library", "pnpm", "global", "5", ".pnpm");
    const candidates = [pluginLocal];
    if (existsSync(globalStore)) {
        for (const entry of readdirSync(globalStore)) {
            if (entry.startsWith("@deepseek-ai+dsh-web-frontend@")) {
                candidates.push(path.join(globalStore, entry, "node_modules", "@deepseek-ai", "dsh-web-frontend"));
            }
        }
    }
    for (const root of candidates) {
        const index = path.join(root, "dist", "index.html");
        if (!existsSync(index)) continue;
        const assets = readdirSync(path.join(root, "dist", "assets")).filter((name) => /^index-.*\.js$/u.test(name));
        if (assets.length === 0) continue;
        // Newest first: several installs coexist across releases.
        assets.sort();
        return path.join(root, "dist", "assets", assets[assets.length - 1]);
    }
    return null;
}

/**
 * Read the seed table out of the built frontend.
 * @param {string} bundle - bundle path.
 * @returns {string[] | undefined} seed names.
 */
function seedsFromFrontendForTest(bundle) {
    const source = readFileSync(bundle, "utf8");
    const call = source.indexOf("staticModules:");
    if (call < 0) return undefined;
    const factory = /staticModules:\s*([A-Za-z_$][\w$]*)\(\)/u.exec(source.slice(call));
    if (factory === null) return undefined;
    const name = factory[1].replace(/\$/gu, "\\$");
    // 0.3/0.4 factories return `Object.values({ ... })`; older shells returned a
    // bare object literal. Accept both shapes.
    const body = new RegExp(
        `function ${name}\\(\\)\\s*\\{\\s*return\\s*(?:Object\\.values\\()?\\{([\\s\\S]*?)\\}\\s*\\)?\\s*\\}`,
        "u",
    ).exec(source);
    if (body === null) return undefined;
    return [...body[1].matchAll(/(?:"([^"]+)"|([A-Za-z_$][\w$]*))(?=\s*:)/gu)]
        .map((match) => match[1] ?? match[2])
        .filter(Boolean);
}

/**
 * Module ids the installed immediately-tier rows register under `provides`.
 *
 * DSH 0.3+ moved React and friends out of the shell's static seed table into
 * `ui-react` (and the UI kit rows), so the baseline a client may require is
 * the union of the static table and these provided ids.
 * @returns {Array<{ package: string, modules: string[] }>} providers and their ids.
 */
function providedModules() {
    const { homedir } = os;
    const globalStore = path.join(homedir(), "Library", "pnpm", "global", "5", ".pnpm");
    if (!existsSync(globalStore)) return [];
    const found = [];
    for (const entry of readdirSync(globalStore)) {
        const match = /^@deepseek-ai\+dsh-client-(ui-react|ui-slots|ui-primitives|ui-dockkit)@/u.exec(entry);
        if (match === null) continue;
        const pkg = `@deepseek-ai/dsh-client-${match[1]}`;
        const client = path.join(globalStore, entry, "node_modules", pkg, "lib", "client.js");
        if (!existsSync(client)) continue;
        const source = readFileSync(client, "utf8");
        const at = source.indexOf("provides:");
        if (at < 0) continue;
        const fragment = source.slice(at, at + 1200);
        const modules = [...fragment.matchAll(/["`]([^"`]+)["`]\s*:\s*require\s*=>/gu)].map((m) => m[1]);
        if (modules.length > 0) found.push({ package: pkg, modules });
    }
    return found;
}
