/**
 * Install the missing browser runtime on demand.
 *
 * This plugin never installs mdcli. Playwright Chromium is installed only
 * after mdcli itself reports that the browser is missing, using the Python
 * interpreter that owns the configured mdcli executable.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/**
 * Run a command and capture its combined output, never rejecting.
 * @param {string} bin - executable.
 * @param {string[]} args - argument vector.
 * @param {{ timeoutMs: number, signal?: AbortSignal }} options - limits.
 * @returns {Promise<{ ok: boolean, code: number | null, output: string }>} outcome.
 */
export function runCommand(bin, args, { timeoutMs, signal }) {
    return new Promise((resolve) => {
        execFile(
            bin,
            args,
            { timeout: timeoutMs, signal, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" },
            (error, stdout, stderr) => {
                const output = `${stdout ?? ""}${stderr ?? ""}`.trim();
                if (error) {
                    resolve({
                        ok: false,
                        code: typeof error.code === "number" ? error.code : null,
                        output: output || error.message,
                    });
                    return;
                }
                resolve({ ok: true, code: 0, output });
            },
        );
    });
}

/**
 * Derive the Python interpreter that owns an mdcli entry point, so Playwright
 * is installed into the same virtual environment.
 * @param {string} bin - mdcli executable path (absolute) or bare name.
 * @param {string} cwd - working directory used to resolve a relative path.
 * @returns {Promise<string | null>} interpreter path, or null when unknown.
 */
export async function pythonFor(bin, cwd) {
    if (!bin.includes("/")) return null;
    try {
        const shebang = (await readFile(bin, "utf8")).split("\n", 1)[0] ?? "";
        const match = /^#!\s*(\S+)/.exec(shebang);
        return match ? match[1] : null;
    } catch {
        return null;
    }
}

/**
 * Install Playwright Chromium with the interpreter that owns mdcli.
 * @param {{ bin: string, timeoutMs: number, signal?: AbortSignal,
 *   onProgress?: (line: string) => void, cwd?: string }} options - install controls.
 * @returns {Promise<{ ok: boolean, output: string }>} outcome and captured output.
 */
export async function installBrowser({ bin, timeoutMs, signal, onProgress = () => {} }) {
    const python = (await pythonFor(bin, process.cwd())) ?? "python3";
    onProgress(`尝试用 ${python} -m playwright install chromium 安装浏览器…`);
    const result = await runCommand(python, ["-m", "playwright", "install", "chromium"], { timeoutMs, signal });
    if (!result.ok) return { ok: false, output: tail(result.output) };
    return { ok: true, output: tail(result.output) };
}

/**
 * Keep the last few informative lines of a command transcript.
 * @param {string} output - combined stdout/stderr.
 * @param {number} [lines] - how many trailing lines to keep.
 * @returns {string} trimmed tail.
 */
export function tail(output, lines = 4) {
    const kept = String(output ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-lines);
    return kept.join(" | ");
}
