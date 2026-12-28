import assert from "node:assert/strict";
import { test } from "node:test";

import { fetchBotUserId, resolveGitIdentity } from "../src/identity.mjs";

function response(status, body) {
    return {
        ok: status >= 200 && status < 300,
        status,
        async text() {
            return typeof body === "string" ? body : JSON.stringify(body);
        },
    };
}

test("resolveGitIdentity prefers explicit name and email without calling GitHub", async () => {
    let calls = 0;
    const identity = await resolveGitIdentity({
        appConfig: {
            appName: "my-app",
            apiBase: "https://api.github.com",
            gitUserName: "custom[bot]",
            gitUserEmail: "custom@example.com",
        },
        fetchImpl: async () => {
            calls += 1;
            return response(200, { id: 1 });
        },
    });
    assert.deepEqual(identity, { name: "custom[bot]", email: "custom@example.com" });
    assert.equal(calls, 0);
});

test("resolveGitIdentity derives the App bot identity and caches the bot user ID", async () => {
    const cache = new Map();
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(String(url));
        return response(200, { id: 555, login: "my-app[bot]" });
    };
    const appConfig = { appName: "my-app", apiBase: "https://api.github.com" };
    const first = await resolveGitIdentity({ appConfig, cache, fetchImpl });
    assert.deepEqual(first, {
        name: "my-app[bot]",
        email: "555+my-app[bot]@users.noreply.github.com",
    });
    assert.deepEqual(calls, ["https://api.github.com/users/my-app%5Bbot%5D"]);

    const second = await resolveGitIdentity({ appConfig, cache, fetchImpl });
    assert.deepEqual(second, first);
    assert.equal(calls.length, 1);
});

test("resolveGitIdentity leaves the local identity alone for legacy configs without appName", async () => {
    let calls = 0;
    const identity = await resolveGitIdentity({
        appConfig: { appName: "", apiBase: "https://api.github.com" },
        fetchImpl: async () => {
            calls += 1;
            return response(200, { id: 1 });
        },
    });
    assert.deepEqual(identity, {});
    assert.equal(calls, 0);
});

test("fetchBotUserId reports missing apps, malformed payloads and network errors actionably", async () => {
    await assert.rejects(
        () => fetchBotUserId({ appName: "missing", fetchImpl: async () => response(404, { message: "Not Found" }) }),
        /未找到.*my-app|未找到.*missing/iu,
    );
    await assert.rejects(
        () => fetchBotUserId({ appName: "my-app", fetchImpl: async () => response(200, { login: "no-id" }) }),
        /缺少有效的数字 id/u,
    );
    await assert.rejects(
        () =>
            fetchBotUserId({
                appName: "my-app",
                fetchImpl: async () => {
                    throw new Error("offline");
                },
            }),
        /查询 GitHub App bot 用户失败.*offline/u,
    );
    await assert.rejects(
        () => fetchBotUserId({ appName: "", fetchImpl: async () => response(200, { id: 1 }) }),
        /App name.*不能为空/u,
    );
});
