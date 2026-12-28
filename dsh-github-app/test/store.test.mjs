import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { createStore, harnessHome, resolveStoreDir, STORE_DIR_NAME } from "../src/store.mjs";
import { makeKey, makeTempDir } from "./helpers.mjs";

test("resolveStoreDir defaults under DSH_HOME/storages and honors an explicit override", () => {
    assert.equal(
        resolveStoreDir({ env: { DSH_HOME: "/tmp/dsh-home", HOME: "/home/u" } }),
        path.join("/tmp/dsh-home", "storages", STORE_DIR_NAME),
    );
    assert.equal(
        resolveStoreDir({ env: { HOME: "/home/u" } }),
        path.join("/home/u", ".dsh", "storages", STORE_DIR_NAME),
    );
    assert.equal(harnessHome({ DSH_HOME: " /x ", HOME: "/h" }), "/x");
    assert.equal(resolveStoreDir({ dir: " ./custom-store ", env: {} }), path.resolve("./custom-store"));
});

test("writeConfig creates 0700/0600 files atomically and stores only the private key path", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const store = createStore({ dir: path.join(dir, "store") });
    const config = {
        appId: "123",
        installationId: "456",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
        gitUserName: "my-app[bot]",
        gitUserEmail: "123+my-app[bot]@users.noreply.github.com",
    };
    await store.writeConfig(config);

    const dirInfo = await stat(store.directory);
    assert.equal(dirInfo.mode & 0o777, 0o700);
    const fileInfo = await stat(store.configFile);
    assert.equal(fileInfo.mode & 0o777, 0o600);

    const document = JSON.parse(await readFile(store.configFile, "utf8"));
    assert.deepEqual(document, {
        version: 1,
        appId: "123",
        installationId: "456",
        appName: "my-app",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
        gitUserName: "my-app[bot]",
        gitUserEmail: "123+my-app[bot]@users.noreply.github.com",
    });
    assert.equal(JSON.stringify(document).includes(key.privateKeyPem), false, "the key contents never enter the store");
    assert.deepEqual(await store.readConfig(), config);
    assert.deepEqual(await store.describe(), {
        configured: true,
        writable: true,
        location: store.directory,
        config,
    });
});

test("a missing config reads as undefined while corrupt or wrong-version documents are errors", async (t) => {
    const dir = await makeTempDir(t);
    const store = createStore({ dir });
    assert.equal(await store.readConfig(), undefined);
    assert.deepEqual(await store.describe(), { configured: false, writable: true, location: dir });

    await mkdir(store.directory, { recursive: true });
    await writeFile(store.configFile, "{broken", { mode: 0o600 });
    await assert.rejects(() => store.readConfig(), /不是合法的 JSON/u);
    const broken = await store.describe();
    assert.equal(broken.failed, true);
    assert.equal(broken.configured, false);

    await writeFile(
        store.configFile,
        JSON.stringify({ version: 99, appId: "1", installationId: "2", privateKeyPath: "/k" }),
        { mode: 0o600 },
    );
    await assert.rejects(() => store.readConfig(), /版本不受支持/u);
});

test("clear removes settings and cached tokens but leaves the private key file alone", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const store = createStore({ dir: path.join(dir, "store") });
    await store.writeConfig({
        appId: "1",
        installationId: "2",
        privateKeyPath: key.privatePath,
        apiBase: "https://api.github.com",
    });
    await mkdir(store.tokensDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(store.tokensDir, "token-abc.json"), "{}", { mode: 0o600 });

    await store.clear();
    assert.equal(await store.readConfig(), undefined);
    const dirInfo = await stat(key.privatePath);
    assert.equal(dirInfo.isFile(), true, "clear must not delete the user's private key file");
});

test("writeConfig reports failures instead of pretending to save", async (t) => {
    const dir = await makeTempDir(t);
    const blocker = path.join(dir, "not-a-directory");
    await writeFile(blocker, "x");
    const store = createStore({ dir: blocker });
    await assert.rejects(() =>
        store.writeConfig({
            appId: "1",
            installationId: "2",
            privateKeyPath: "/k",
            apiBase: "https://api.github.com",
        }),
    );
});
