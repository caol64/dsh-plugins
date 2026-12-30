/**
 * This plugin's own settings and token-cache store.
 *
 * DSH profiles may be shared by several plugins, so this plugin never writes
 * into the machine-wide credential document or the user's `~/.config`. Its
 * files live under the harness storage root, in a directory named after this
 * package:
 *
 *     <DSH_HOME>/storages/dsh-github-app/
 *       config.json              (0600)  App ID, Installation ID, private key path, API base, optional Git identity
 *       tokens/token-<hash>.json (0600, dir 0700)  short-lived installation tokens
 *
 * The private key itself is NOT stored here — `config.json` contains only its
 * path. Isolation properties:
 *  - the directory is `0700` and files are `0600` (set explicitly on every write);
 *  - writes use a same-directory temporary file + atomic rename;
 *  - removing the directory removes all plugin data;
 *  - a corrupt or unreadable document is an ERROR, never "not configured".
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { parseStoredConfig } from "./config.mjs";

/** Directory name under the harness storage root; equals the package name. */
export const STORE_DIR_NAME = "dsh-github-app";

/** The settings document this plugin owns. */
export const CONFIG_FILE_NAME = "config.json";

/** Subdirectory for cached installation tokens. */
export const TOKENS_DIR_NAME = "tokens";

/** Version of the settings document, so future changes can migrate explicitly. */
export const STORE_VERSION = 1;

/** Owner-only modes. Explicit chmod is required: mkdir honors umask and ignores existing dirs. */
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

/**
 * The harness home used when no explicit store directory is configured.
 * @param {Record<string, string | undefined>} [env] - environment to read.
 * @returns {string} the effective DSH home.
 */
export function harnessHome(env = process.env) {
    const fromEnv = typeof env.DSH_HOME === "string" && env.DSH_HOME.trim() !== "" ? env.DSH_HOME.trim() : undefined;
    return fromEnv ?? path.join(env.HOME ?? env.USERPROFILE ?? ".", ".dsh");
}

/**
 * Resolve the plugin store directory.
 * @param {{ dir?: string, env?: Record<string, string | undefined> }} [options] - explicit override and environment.
 * @returns {string} absolute directory path.
 */
export function resolveStoreDir({ dir = "", env = process.env } = {}) {
    if (typeof dir === "string" && dir.trim() !== "") return path.resolve(dir.trim());
    return path.join(path.resolve(harnessHome(env)), "storages", STORE_DIR_NAME);
}

/**
 * Create the plugin-owned store.
 * @param {{ dir: string }} options - store directory.
 * @returns {{
 *   directory: string, configFile: string, tokensDir: string,
 *   readConfig: () => Promise<{ appId: string, installationId: string, privateKeyPath: string, apiBase: string,
 *     gitUserName: string, gitUserEmail: string } | undefined>,
 *   writeConfig: (config: object) => Promise<void>,
 *   clearTokens: () => Promise<void>,
 *   clearLegacyConfig: () => Promise<void>,
 *   clear: () => Promise<void>,
 *   describe: () => Promise<{ configured: boolean, writable: boolean, location: string, config?: object, failed?: boolean, error?: string }>
 * }} store.
 */
export function createStore({ dir }) {
    if (typeof dir !== "string" || dir.trim() === "") throw new Error("插件存储目录不能为空。");
    const directory = path.resolve(dir);
    const configFile = path.join(directory, CONFIG_FILE_NAME);
    const tokensDir = path.join(directory, TOKENS_DIR_NAME);

    const ensureDirectory = async () => {
        await mkdir(directory, { recursive: true, mode: DIR_MODE });
        await chmod(directory, DIR_MODE);
    };

    const readConfig = async () => {
        let text;
        try {
            text = await readFile(configFile, "utf8");
        } catch (error) {
            if (error?.code === "ENOENT") return undefined;
            throw new Error(`读取插件存储失败（${configFile}）：${error?.message ?? String(error)}`);
        }
        let document;
        try {
            document = JSON.parse(text);
        } catch {
            throw new Error(
                `插件存储文件不是合法的 JSON，已拒绝使用（${configFile}）。请到 Plugins → GitHub App → Settings 重新保存配置，或删除该文件。`,
            );
        }
        return parseStoredConfig(document);
    };

    const writeConfig = async (config) => {
        const document = { version: STORE_VERSION, ...parseStoredConfig({ version: STORE_VERSION, ...config }) };
        await ensureDirectory();
        const temporary = path.join(directory, `.${CONFIG_FILE_NAME}.${process.pid}.${randomUUID()}.tmp`);
        try {
            await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, {
                encoding: "utf8",
                mode: FILE_MODE,
                flag: "wx",
            });
            await chmod(temporary, FILE_MODE);
            await rename(temporary, configFile);
        } finally {
            await rm(temporary, { force: true }).catch(() => {});
        }
    };

    const clear = async () => {
        try {
            await rm(configFile, { force: true });
            await rm(tokensDir, { recursive: true, force: true });
        } catch (error) {
            throw new Error(`清除插件存储失败：${error?.message ?? String(error)}`);
        }
    };

    const clearTokens = async () => {
        try {
            await rm(tokensDir, { recursive: true, force: true });
        } catch (error) {
            throw new Error(`清除令牌缓存失败：${error?.message ?? String(error)}`);
        }
    };

    const clearLegacyConfig = async () => {
        try {
            await rm(configFile, { force: true });
        } catch (error) {
            throw new Error(`清除旧版设置文件失败：${error?.message ?? String(error)}`);
        }
    };

    const describe = async () => {
        try {
            const config = await readConfig();
            return config === undefined
                ? { configured: false, writable: true, location: directory }
                : { configured: true, writable: true, location: directory, config };
        } catch (error) {
            return {
                configured: false,
                writable: true,
                location: directory,
                failed: true,
                error: error?.message ?? String(error),
            };
        }
    };

    return {
        directory,
        configFile,
        tokensDir,
        readConfig,
        writeConfig,
        clearTokens,
        clearLegacyConfig,
        clear,
        describe,
    };
}
