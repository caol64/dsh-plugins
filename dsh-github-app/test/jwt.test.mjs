import assert from "node:assert/strict";
import { createVerify } from "node:crypto";
import path from "node:path";
import { test } from "node:test";

import { createAppJwt, createJwtParts } from "../src/jwt.mjs";
import { makeKey, makeTempDir } from "./helpers.mjs";

function decodePart(part) {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

test("createJwtParts uses the GitHub App RS256 claim timestamps", () => {
    const now = 1_700_000_000;
    const { signingInput, payload } = createJwtParts("12345", now);
    assert.deepEqual(payload, { iat: now - 60, exp: now + 540, iss: "12345" });
    const [headerPart, payloadPart] = signingInput.split(".");
    assert.deepEqual(decodePart(headerPart), { alg: "RS256", typ: "JWT" });
    assert.deepEqual(decodePart(payloadPart), payload);
});

test("createAppJwt signs a verifiable RS256 token with the configured key", async (t) => {
    const dir = await makeTempDir(t);
    const key = await makeKey(t, dir);
    const jwt = await createAppJwt("12345", key.privatePath, { nowSeconds: 1_700_000_000 });
    const [header, payload, signature] = jwt.split(".");
    assert.equal(header && payload && signature ? 3 : 0, 3);
    assert.equal(decodePart(payload).iss, "12345");

    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    verifier.end();
    assert.equal(verifier.verify(key.publicKeyPem, Buffer.from(signature, "base64url")), true);
});

test("missing or invalid private keys produce actionable errors without key contents", async (t) => {
    const dir = await makeTempDir(t);
    const missing = path.join(dir, "missing.pem");
    await assert.rejects(() => createAppJwt("1", missing), /私钥文件不存在.*Plugins → GitHub App → Settings/u);
    const bad = path.join(dir, "bad.pem");
    await (await import("node:fs/promises")).writeFile(bad, "not a pem key", { mode: 0o600 });
    await assert.rejects(() => createAppJwt("1", bad), /签名失败.*PEM 私钥/u);
});
