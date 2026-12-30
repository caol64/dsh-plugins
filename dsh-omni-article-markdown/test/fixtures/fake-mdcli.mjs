#!/usr/bin/env node
/**
 * Stand-in for mdcli used by the plugin tests. Behavior is driven by
 * environment variables so a test can script one call at a time:
 *
 *   FAKE_MDCLI_VERSION    version reported by --version (default 0.2.4)
 *   FAKE_MDCLI_LOG        file that receives one JSON argv line per call
 *   FAKE_MDCLI_MODE       ok | error | empty | browser
 *   FAKE_MDCLI_SLEEP_MS   delay before acting (timeout tests)
 */
import { appendFileSync } from "node:fs";

const argv = process.argv.slice(2);
const log = process.env.FAKE_MDCLI_LOG;
if (log) appendFileSync(log, `${JSON.stringify(argv)}\n`);

const version = process.env.FAKE_MDCLI_VERSION ?? "0.2.4";
const mode = process.env.FAKE_MDCLI_MODE ?? "ok";
const sleepMs = Number(process.env.FAKE_MDCLI_SLEEP_MS ?? "0");

if (argv.includes("--version")) {
    process.stdout.write(`mdcli, version ${version}\n`);
    process.exit(0);
}

const wait = () => new Promise((resolve) => setTimeout(resolve, sleepMs));

await wait();

switch (mode) {
    case "error":
        process.stderr.write("Error: Failed to extract article content.\n");
        process.exit(1);
        break;
    case "browser":
        process.stderr.write("Error: Executable doesn't exist at chromium-1200. Run playwright install.\n");
        process.exit(1);
        break;
    case "empty":
        process.exit(0);
        break;
    default: {
        const truncated = argv.includes("--truncate");
        const body = truncated
            ? "# Title\n\nFirst paragraph only.\n\n…[truncated]"
            : "# Title\n\nFirst paragraph.\n\nSecond paragraph.";
        process.stdout.write(`${body}\n`);
        process.exit(0);
    }
}
