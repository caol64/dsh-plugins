import { generateKeyPairSync } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createStore } from "../src/store.mjs";

/** Create a temp directory removed when the test ends. */
export async function makeTempDir(t, prefix = "gha-test-") {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => rm(dir, { recursive: true, force: true }).catch(() => {}));
    return dir;
}

/** Generate a fresh RSA keypair and write the private key to `dir/private-key.pem`. */
export async function makeKey(t, dir) {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privatePath = path.join(dir, "private-key.pem");
    await writeFile(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    await chmod(privatePath, 0o600);
    return {
        privatePath,
        publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
        privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    };
}

/** Create a store under `root/store` with a saved configuration and temp private key. */
export async function makeStoreWithConfig(t, overrides = {}) {
    const root = await makeTempDir(t);
    const key = await makeKey(t, root);
    const store = createStore({ dir: path.join(root, "store") });
    const config = {
        appId: "12345",
        installationId: "67890",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
        ...overrides,
    };
    await store.writeConfig(config);
    return { root, store, config, ...key };
}

/**
 * A fake Cordis context reproducing the real activation rule: reading a service
 * that was not injected throws unless it is a built-in property.
 */
export function fakeContext({ services = {}, visible = ["tools"], routes = [], tools = [] } = {}) {
    const allServices = { tools: { register: (definition) => (tools.push(definition), () => {}) }, ...services };
    const injected = new Set(["tools", ...visible]);
    const record = { tools, routes, effects: [], injectedDeps: [], logs: [] };
    const make = (own, visibleSet) =>
        new Proxy(own, {
            get(object, property) {
                if (property in object) return object[property];
                if (typeof property !== "string") return undefined;
                if (property === "get") return (key) => allServices[key];
                if (visibleSet.has(property)) return allServices[property];
                throw new Error(`cannot get property "${property}" without inject`);
            },
            has(object, property) {
                return property in object || visibleSet.has(property);
            },
        });
    const base = {
        logger: {
            info: (...args) => record.logs.push(args.join(" ")),
            warn: (...args) => record.logs.push(args.join(" ")),
        },
        effect: (fn) => {
            const dispose = fn();
            record.effects.push(dispose);
            return () => (typeof dispose === "function" ? dispose() : undefined);
        },
        inject: (deps, callback) => {
            record.injectedDeps.push([...deps]);
            if (!deps.every((key) => allServices[key] !== undefined)) return undefined;
            return callback(make({ ...base }, new Set([...injected, ...deps])));
        },
    };
    const ctx = make(base, injected);
    return { ctx, record, services: allServices };
}
