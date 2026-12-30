import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyFailure, shouldRetry } from "../src/errors.mjs";

test("extraction failures are not retried and do not mention removed options", () => {
    const failure = classifyFailure("Failed to extract article content.");
    assert.equal(failure.kind, "extract");
    assert.equal(shouldRetry(failure), false);
    assert.match(failure.message, /不适合作为文章提取/u);
    assert.doesNotMatch(failure.message, /raw_html|max_tokens|no_verify_ssl/u);
});

test("browser failures name the Chromium install command", () => {
    const failure = classifyFailure("Executable doesn't exist at ~/Library/Caches/ms-playwright/chromium-1200");
    assert.equal(failure.kind, "browser");
    assert.equal(shouldRetry(failure), false);
    assert.match(failure.message, /playwright install chromium/u);
});

test("SSL failures are retried once and point at the plugin noVerifySsl option", () => {
    const failure = classifyFailure("SSLError: certificate verify failed");
    assert.equal(failure.kind, "ssl");
    assert.equal(shouldRetry(failure), true);
    assert.match(failure.message, /noVerifySsl: true/u);
    assert.match(failure.message, /cordis\.patch\.yml/u);
});

test("network timeouts are retryable", () => {
    const failure = classifyFailure("Connection reset by peer");
    assert.equal(failure.kind, "timeout");
    assert.equal(shouldRetry(failure), true);
    const explicit = classifyFailure("", { kind: "timeout" });
    assert.equal(explicit.kind, "timeout");
    assert.match(explicit.message, /超时/u);
});

test("an unknown --truncate option names the minimum version", () => {
    const failure = classifyFailure("No such option: --truncate");
    assert.equal(failure.kind, "unsupported-option");
    assert.match(failure.message, /0\.2\.4/u);
});

test("other failures keep the message and the issue link", () => {
    const failure = classifyFailure("Weird parser state");
    assert.equal(failure.kind, "other");
    assert.match(failure.message, /Weird parser state/u);
    assert.match(failure.message, /github\.com\/caol64\/omni-article-markdown\/issues/u);
});
