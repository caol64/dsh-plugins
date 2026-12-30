/**
 * RS256 JWT creation for a GitHub App.
 *
 * Uses Node's built-in `node:crypto` instead of shelling out to `openssl` (the
 * original Python script's approach): no external binary is required, and the
 * plugin keeps its zero-runtime-dependency promise.
 */
import { createSign } from "node:crypto";
import { readFile } from "node:fs/promises";

/** Base64url encoding without padding, as JWT requires. */
function base64url(input) {
    return Buffer.from(input).toString("base64url");
}

/**
 * Create the unsigned input and payload for a GitHub App JWT.
 * @param {string} appId - GitHub App ID (digits).
 * @param {number} [nowSeconds] - current time in Unix seconds.
 * @returns {{ signingInput: string, payload: { iat: number, exp: number, iss: string } }} parts.
 */
export function createJwtParts(appId, nowSeconds = Math.floor(Date.now() / 1000)) {
    const header = { alg: "RS256", typ: "JWT" };
    const payload = { iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId };
    const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
    return { signingInput, payload };
}

/**
 * Read the private key file and sign an RS256 JWT.
 * @param {string} appId - GitHub App ID.
 * @param {string} privateKeyPath - path to the PEM private key.
 * @param {{ nowSeconds?: number }} [options] - fixed time for tests.
 * @returns {Promise<string>} compact JWT.
 * @throws {Error} with an actionable message when the key is missing, unreadable or invalid.
 */
export async function createAppJwt(appId, privateKeyPath, { nowSeconds } = {}) {
    let privateKey;
    try {
        privateKey = await readFile(privateKeyPath, "utf8");
    } catch (error) {
        if (error?.code === "ENOENT") {
            throw new Error(`私钥文件不存在：${privateKeyPath}。请在 Plugins → GitHub App → Settings 检查私钥路径。`);
        }
        throw new Error(`读取私钥文件失败（${privateKeyPath}）：${error?.message ?? String(error)}`);
    }
    const { signingInput } = createJwtParts(appId, nowSeconds);
    try {
        const signer = createSign("RSA-SHA256");
        signer.update(signingInput);
        signer.end();
        const signature = signer.sign(privateKey);
        return `${signingInput}.${base64url(signature)}`;
    } catch (error) {
        throw new Error(
            `使用私钥文件签名失败（${privateKeyPath}）：${error?.message ?? String(error)}。请确认该文件是 GitHub App 的 PEM 私钥。`,
        );
    }
}
