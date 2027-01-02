/**
 * Browser half of dsh-github-app: the plugin's detail-page settings.
 *
 * App settings (App ID, Installation ID, private key path, API base and optional
 * Git identity) are volatile Cordis Config fields. DSH's settings service
 * projects them into `ctx.configForms`; edits are written to the profile's
 * `cordis.patch.yml` without remounting the plugin. The private key file itself
 * is never read or copied by this page.
 *
 * The cached installation tokens and a legacy `config.json` remain plugin-store
 * data. They reach the page through the Host's exact Fetch route
 * `POST /api/dsh-github-app/settings`, which also clears the token cache. A
 * legacy config is prefilled once into the native form and removed after a
 * successful save.
 *
 * Static client bundles can only `require` platform seed modules. This file
 * uses `react` from the module table and the declared client services
 * (`slots`, `locale`, `configForms`).
 */
window.__ModuleLoader__.load({
    id: "dsh-github-app",
    factory(require) {
        const React = require("react");
        const h = (...args) => React.createElement(...args);
        const { useState, useEffect, useRef } = React;

        const NS = "github-app";
        /** Must equal package.json `name`: the plugin manager keys the bundle page by it. */
        const PACKAGE_NAME = "dsh-github-app";
        /** The profile row id, also the Host settings namespace. */
        const ENTRY_ID = "github-app";
        /** Relative URL so the request follows the page's own mount. */
        const SETTINGS_URL = "api/dsh-github-app/settings";

        const TEXT = {
            "zh-CN": {
                appIdLabel: "App ID",
                appIdPlaceholder: "GitHub App 的数字 ID",
                installationIdLabel: "Installation ID",
                installationIdPlaceholder: "安装页 URL 末尾的数字",
                privateKeyLabel: "私钥文件路径（PRIVATE_KEY_PATH）",
                privateKeyPlaceholder: "~/.config/github-app-token-manager/private-key.pem",
                apiBaseLabel: "GitHub API Base URL",
                apiBasePlaceholder: "https://api.github.com",
                gitUserNameLabel: "Git 用户名（可选）",
                gitUserNamePlaceholder: "Your Name",
                gitUserEmailLabel: "Git 用户邮箱（可选）",
                gitUserEmailPlaceholder: "you@example.com",
                gitIdentityHint:
                    "可选；留空时沿用本机 git.config 的 user.name / user.email。填写后仅对 github_app_exec 内执行的 commit/tag 生效（GIT_AUTHOR_* / GIT_COMMITTER_*），不会修改 ~/.gitconfig。",
                pathHint:
                    "支持 ~ 开头的路径，运行时展开为绝对路径；建议先执行 chmod 600 保护私钥文件。",
                save: "保存",
                saving: "保存中…",
                reload: "重新载入",
                saved: "已保存，下一次工具调用生效。",
                nothingChanged: "没有需要保存的修改。",
                saveFailed: "保存失败：",
                conflict: "配置已在其它页面或配置文件中改变，页面草稿未覆盖它；请重新载入后再保存。",
                configLoading: "正在读取配置…",
                configUnavailable: "当前宿主没有提供可编辑的配置表单。",
                configNotWritable: "当前 profile 的配置不可写，无法从此页面保存。",
                invalidAppId: "App ID 必须是数字。",
                invalidInstallationId: "Installation ID 必须是数字。",
                privateKeyRequired: "私钥文件路径不能为空（填写路径，不是私钥内容）。",
                invalidPrivateKeyPath: "私钥文件路径不能包含换行符。",
                invalidApiBase: "API Base URL 非法，必须为 http(s) URL 或留空使用默认值。",
                invalidGitUserName: "Git 用户名不能包含换行符。",
                invalidGitEmail: "Git 用户邮箱格式非法。",
                loadFailed: "无法读取令牌缓存状态：",
                clearFailed: "清除令牌缓存失败：",
                noStore: "当前环境没有可用的插件存储，无法读取或清除令牌缓存。",
                warningsHeading: "提示：",
                legacyError: "旧版设置文件读取失败：",
                legacyPrefill:
                    "检测到旧版插件存储中的设置，已填入本页；保存后会写入 cordis.patch.yml，并清理旧版 config.json。",
                clearHint: "清除只会删除本插件缓存的安装令牌，不删除 Cordis 配置和你的私钥文件。",
                cacheCleared: "已清除缓存的安装令牌。",
                cacheHeading: "令牌缓存",
                cacheRefresh: "刷新状态",
                cacheRefreshing: "刷新中…",
                cacheClear: "清除令牌缓存",
                cacheClearing: "清除中…",
                cacheEmpty: "暂无缓存的安装令牌。",
                cacheErrorsHeading: "缓存文件异常：",
                cacheValid: "有效",
                cacheInvalid: "需刷新",
                cacheExpired: "已过期",
                cacheSeconds: (n) => `${n} 秒`,
                cacheMinutes: (n) => `${n} 分钟`,
                cacheHours: (h, m) => (m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`),
                cacheRepositories: "仓库",
                cacheAllRepositories: "全部已安装仓库",
                cachePermissions: "权限",
                cacheDefaultPermissions: "App 默认权限",
                cacheExpires: "到期",
                cacheRemaining: "剩余",
                cacheDirectory: (dir) => `缓存目录：${dir}`,
                cacheRefreshFailed: "刷新缓存状态失败：",
                settingsLink: "在 GitHub 设置中创建 GitHub App",
            },
            en: {
                appIdLabel: "App ID",
                appIdPlaceholder: "Numeric GitHub App ID",
                installationIdLabel: "Installation ID",
                installationIdPlaceholder: "Number at the end of the installation URL",
                privateKeyLabel: "Private key path (PRIVATE_KEY_PATH)",
                privateKeyPlaceholder: "~/.config/github-app-token-manager/private-key.pem",
                apiBaseLabel: "GitHub API base URL",
                apiBasePlaceholder: "https://api.github.com",
                gitUserNameLabel: "Git username (optional)",
                gitUserNamePlaceholder: "Your Name",
                gitUserEmailLabel: "Git email (optional)",
                gitUserEmailPlaceholder: "you@example.com",
                gitIdentityHint:
                    "Optional; leave fields blank to use user.name / user.email from your local git.config. When set, applies only to commits/tags created inside github_app_exec (GIT_AUTHOR_* / GIT_COMMITTER_*); ~/.gitconfig is never modified.",
                pathHint:
                    "Paths starting with ~ are expanded at runtime. Run chmod 600 on the private key file to protect it.",
                save: "Save",
                saving: "Saving…",
                reload: "Reload",
                saved: "Saved; the next tool call uses these settings.",
                nothingChanged: "There are no changes to save.",
                saveFailed: "Could not save: ",
                conflict: "The configuration changed elsewhere, so this draft did not overwrite it. Reload, then save again.",
                configLoading: "Reading the configuration…",
                configUnavailable: "This Host does not provide an editable configuration form.",
                configNotWritable: "This profile does not accept configuration writes, so the page cannot save.",
                invalidAppId: "App ID must be numeric.",
                invalidInstallationId: "Installation ID must be numeric.",
                privateKeyRequired: "A private key path is required (the path, not the key contents).",
                invalidPrivateKeyPath: "The private key path must be a single line.",
                invalidApiBase: "The API base URL must be a valid http(s) URL or blank for the default.",
                invalidGitUserName: "The Git username must be a single line.",
                invalidGitEmail: "The Git email address is not valid.",
                loadFailed: "Could not read the token-cache state: ",
                clearFailed: "Could not clear the token cache: ",
                noStore: "No plugin store is available, so the token cache cannot be read or cleared.",
                warningsHeading: "Notes:",
                legacyError: "Could not read the legacy settings file: ",
                legacyPrefill:
                    "Legacy plugin settings were found and filled into this page; saving writes them to cordis.patch.yml and removes the old config.json.",
                clearHint:
                    "Clearing removes only this plugin's cached installation tokens, not the Cordis config or your private key file.",
                cacheCleared: "Cached installation tokens cleared.",
                cacheHeading: "Token cache",
                cacheRefresh: "Refresh",
                cacheRefreshing: "Refreshing…",
                cacheClear: "Clear token cache",
                cacheClearing: "Clearing…",
                cacheEmpty: "No cached installation tokens.",
                cacheErrorsHeading: "Cache file problems:",
                cacheValid: "Valid",
                cacheInvalid: "Needs refresh",
                cacheExpired: "Expired",
                cacheSeconds: (n) => `${n} s`,
                cacheMinutes: (n) => `${n} min`,
                cacheHours: (h, m) => (m > 0 ? `${h} h ${m} min` : `${h} h`),
                cacheRepositories: "Repositories",
                cacheAllRepositories: "All installed repositories",
                cachePermissions: "Permissions",
                cacheDefaultPermissions: "App default permissions",
                cacheExpires: "Expires",
                cacheRemaining: "Remaining",
                cacheDirectory: (dir) => `Cache directory: ${dir}`,
                cacheRefreshFailed: "Could not refresh cache status: ",
                settingsLink: "Create a GitHub App in GitHub settings",
            },
        };

        function pickText(locale) {
            const id = String(locale ?? "");
            if (/^zh/iu.test(id)) return TEXT["zh-CN"];
            return TEXT.en;
        }

        function localeService(ctx) {
            try {
                const service = ctx.locale;
                return typeof service?.getSnapshot === "function" ? service : undefined;
            } catch {
                return undefined;
            }
        }

        function activeLocaleId(snapshot) {
            const id = snapshot?.active ?? snapshot?.id;
            return typeof id === "string" && id !== "" ? id : "zh-CN";
        }

        function insertStyles(css) {
            if (typeof document === "undefined") return () => {};
            const element = document.createElement("style");
            element.textContent = css;
            document.head.append(element);
            return () => element.remove();
        }

        function messageOf(error) {
            if (error && typeof error.message === "string" && error.message !== "") return error.message;
            return String(error);
        }

        const CSS = `
.gha-section { display: flex; flex-direction: column; gap: 14px; }
.gha-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.gha-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.gha-field { display: flex; flex-direction: column; gap: 5px; }
.gha-label { font-size: 13px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.gha-input { box-sizing: border-box; width: min(100%, 520px); height: 32px; padding: 0 10px; font-size: 13px;
    color: var(--dsw-alias-text-primary, inherit); background: var(--dsw-alias-surface-base, transparent);
    border: 1px solid var(--dsw-alias-border-default, rgba(127,127,127,.45)); border-radius: 8px; }
.gha-input:focus-visible { outline: 2px solid var(--dsw-alias-accent-primary, #247bbf); outline-offset: 1px; }
.gha-input:disabled { opacity: .6; cursor: not-allowed; }
.gha-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.gha-btn { height: 32px; padding: 0 14px; font-size: 13px; border-radius: 8px; cursor: pointer;
    border: 1px solid var(--dsw-alias-border-default, rgba(127,127,127,.45));
    background: var(--dsw-alias-surface-raised, transparent); color: var(--dsw-alias-text-primary, inherit); }
.gha-btn[data-variant="primary"] { border-color: transparent;
    background: var(--dsw-alias-accent-primary, #247bbf); color: var(--dsw-alias-text-on-accent, #fff); }
.gha-btn:disabled { opacity: .55; cursor: not-allowed; }
.gha-btn:focus-visible { outline: 2px solid var(--dsw-alias-accent-primary, #247bbf); outline-offset: 1px; }
.gha-hint { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-text-tertiary, var(--dsw-alias-text-secondary, inherit)); }
.gha-link { color: var(--dsw-alias-accent-primary, #247bbf); text-decoration: none; }
.gha-link:hover { text-decoration: underline; }
.gha-status { margin: 0; font-size: 12px; line-height: 1.55; }
.gha-status[data-tone="ok"] { color: var(--dsw-alias-feedback-success, inherit); }
.gha-status[data-tone="error"] { color: var(--dsw-alias-feedback-danger, inherit); }
.gha-warning { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-feedback-warning, inherit); }
.gha-cache { display: flex; flex-direction: column; gap: 8px; padding-top: 12px;
    border-top: 1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.25)); }
.gha-cache-list { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.gha-cache-item { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 12px;
    line-height: 1.5; color: var(--dsw-alias-text-secondary, inherit); }
.gha-badge { display: inline-block; padding: 0 6px; border-radius: 999px; font-size: 11px;
    border: 1px solid currentColor; }
.gha-badge[data-valid="true"] { color: var(--dsw-alias-feedback-success, #2e7d32); }
.gha-badge[data-valid="false"] { color: var(--dsw-alias-feedback-warning, #b26a00); }
.gha-cache-meta { color: var(--dsw-alias-text-tertiary, var(--dsw-alias-text-secondary, inherit)); }
`;

        async function callSettings(op) {
            const response = await fetch(SETTINGS_URL, {
                method: "POST",
                credentials: "same-origin",
                cache: "no-store",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ op }),
            });
            const payload = await response.json().catch(() => ({}));
            if (response.ok !== true || payload?.ok !== true) {
                throw new Error(payload?.message ?? `HTTP ${response.status}`);
            }
            return payload;
        }

        const CONFIG_FALLBACKS = {
            appId: "",
            installationId: "",
            privateKeyPath: "",
            apiBase: "",
            gitUserName: "",
            gitUserEmail: "",
        };

        /** Read the six volatile Config values with safe fallbacks for an early render. */
        function valuesFromConfig(value) {
            const config = value && typeof value === "object" ? value : {};
            const read = (key) => (typeof config[key] === "string" ? config[key].trim() : CONFIG_FALLBACKS[key]);
            return {
                appId: read("appId"),
                installationId: read("installationId"),
                privateKeyPath: read("privateKeyPath"),
                apiBase: read("apiBase"),
                gitUserName: read("gitUserName"),
                gitUserEmail: read("gitUserEmail"),
            };
        }

        function draftFromValues(values) {
            return {
                appId: values.appId,
                installationId: values.installationId,
                privateKeyPath: values.privateKeyPath,
                apiBase: values.apiBase,
                gitUserName: values.gitUserName,
                gitUserEmail: values.gitUserEmail,
            };
        }

        function parseConfigDraft(draft, text) {
            const appId = String(draft.appId ?? "").trim();
            if (!/^\d+$/u.test(appId)) throw new Error(text.invalidAppId);
            const installationId = String(draft.installationId ?? "").trim();
            if (!/^\d+$/u.test(installationId)) throw new Error(text.invalidInstallationId);
            const privateKeyPath = String(draft.privateKeyPath ?? "").trim();
            if (privateKeyPath === "") throw new Error(text.privateKeyRequired);
            if (/[\r\n]/u.test(privateKeyPath)) throw new Error(text.invalidPrivateKeyPath);
            const apiBase = String(draft.apiBase ?? "").trim();
            if (apiBase !== "") {
                try {
                    const parsed = new URL(apiBase);
                    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
                        throw new Error("unsupported protocol");
                    }
                } catch {
                    throw new Error(text.invalidApiBase);
                }
            }
            const gitUserName = String(draft.gitUserName ?? "").trim();
            if (/[\r\n]/u.test(gitUserName)) throw new Error(text.invalidGitUserName);
            const gitUserEmail = String(draft.gitUserEmail ?? "").trim();
            if (gitUserEmail !== "" && !/^[^\s<>@]+@[^\s<>@]+$/u.test(gitUserEmail)) {
                throw new Error(text.invalidGitEmail);
            }
            return { appId, installationId, privateKeyPath, apiBase, gitUserName, gitUserEmail };
        }

        function changedConfigOperations(next, previous) {
            const ops = [];
            for (const field of ["appId", "installationId", "privateKeyPath", "apiBase", "gitUserName", "gitUserEmail"]) {
                if (next[field] !== previous[field]) ops.push({ op: "set", path: [field], value: next[field] });
            }
            return ops;
        }

        function allBlank(values) {
            return Object.values(values).every((value) => String(value ?? "").trim() === "");
        }

        function formatRemaining(seconds, text) {
            const value = Number(seconds);
            if (!Number.isFinite(value) || value <= 0) return text.cacheExpired;
            const minutes = Math.floor(value / 60);
            if (minutes < 1) return text.cacheSeconds(Math.max(0, Math.floor(value)));
            if (minutes < 60) return text.cacheMinutes(minutes);
            const hours = Math.floor(minutes / 60);
            return text.cacheHours(hours, minutes % 60);
        }

        function scopeText(repositories, text) {
            return Array.isArray(repositories) && repositories.length > 0
                ? repositories.join(", ")
                : text.cacheAllRepositories;
        }

        function permissionsText(permissions, text) {
            if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
                return text.cacheDefaultPermissions;
            }
            const entries = Object.entries(permissions);
            return entries.length > 0
                ? entries.map(([scope, level]) => `${scope}: ${String(level)}`).join(", ")
                : text.cacheDefaultPermissions;
        }

        function renderPageSafely(ownerProps, ctx, form) {
            try {
                return SettingsPage(ownerProps, ctx, form);
            } catch (error) {
                try {
                    console.error("github-app: settings page crashed", error);
                } catch {
                    /* logging is best effort */
                }
                return h(
                    "section",
                    { className: "gha-section", role: "alert" },
                    h("h3", { className: "gha-title" }, "GitHub App · 页面渲染失败"),
                    h("p", { className: "gha-status", "data-tone": "error" }, String(error?.message ?? error)),
                );
            }
        }

        function SettingsPage(_owner, ctx, form) {
            const localeCtx = localeService(ctx);
            const [localeId, setLocaleId] = useState(() => {
                if (!localeCtx) return "zh-CN";
                try {
                    return activeLocaleId(localeCtx.getSnapshot());
                } catch {
                    return "zh-CN";
                }
            });
            useEffect(() => {
                if (!localeCtx) return undefined;
                try {
                    if (typeof localeCtx.subscribe === "function") {
                        return localeCtx.subscribe(() => {
                            try {
                                setLocaleId(activeLocaleId(localeCtx.getSnapshot()));
                            } catch {
                                /* keep previous locale */
                            }
                        });
                    }
                } catch {
                    /* initial snapshot is enough */
                }
                return undefined;
            }, []);

            const text = pickText(localeId);
            const first = form.getSnapshot();
            const [configSnapshot, setConfigSnapshot] = useState(first);
            const [configDraft, setConfigDraft] = useState(() => draftFromValues(valuesFromConfig(first.value)));
            const [configBase, setConfigBase] = useState(() => ({
                revision: first.revision,
                values: valuesFromConfig(first.value),
            }));
            const [configBusy, setConfigBusy] = useState(false);
            const [configNotice, setConfigNotice] = useState(null);
            const configDirtyRef = useRef(false);
            const legacyApplied = useRef(false);
            const [legacyPrefill, setLegacyPrefill] = useState(false);

            const [state, setState] = useState({ status: "loading" });
            const [busy, setBusy] = useState(false);
            const [refreshing, setRefreshing] = useState(false);
            const [notice, setNotice] = useState(null);
            const alive = useRef(true);

            const configDirty =
                JSON.stringify(configDraft) !== JSON.stringify(draftFromValues(configBase.values));
            configDirtyRef.current = configDirty;

            useEffect(() => {
                alive.current = true;
                let cancelled = false;
                callSettings("settings")
                    .then((next) => {
                        if (cancelled || !alive.current) return;
                        setState({ status: "ready", ...next });
                    })
                    .catch((error) => {
                        if (cancelled || !alive.current) return;
                        setState({ status: "error", message: text.loadFailed + messageOf(error) });
                    });
                return () => {
                    cancelled = true;
                    alive.current = false;
                };
            }, []);

            useEffect(() => {
                const sync = () => {
                    if (!alive.current) return;
                    const next = form.getSnapshot();
                    setConfigSnapshot(next);
                    if (next.status === "ready" && !configDirtyRef.current) {
                        const values = valuesFromConfig(next.value);
                        setConfigDraft(draftFromValues(values));
                        setConfigBase({ revision: next.revision, values });
                    }
                };
                const unsubscribe = typeof form.subscribe === "function" ? form.subscribe(sync) : undefined;
                sync();
                return () => {
                    if (typeof unsubscribe === "function") unsubscribe();
                };
            }, []);

            useEffect(() => {
                if (legacyApplied.current) return;
                if (state.status !== "ready" || !state.legacyConfig) return;
                if (configSnapshot.status !== "ready") return;
                legacyApplied.current = true;
                if (configDirtyRef.current) return;
                if (!allBlank(configBase.values)) return;
                setConfigDraft(draftFromValues(valuesFromConfig(state.legacyConfig)));
                setLegacyPrefill(true);
            }, [state.status, state.legacyConfig, configSnapshot.status, configSnapshot.value, configBase.values]);

            const configReady = configSnapshot.status === "ready";
            const configWritable = configReady && configSnapshot.writable === true;
            const configDisabled = configBusy || !configWritable;

            const updateConfigField = (field) => (event) => {
                const value = event.currentTarget.value;
                setConfigNotice(null);
                setConfigDraft((current) => ({ ...current, [field]: value }));
            };

            const reloadConfig = () => {
                const next = form.getSnapshot();
                setConfigSnapshot(next);
                if (next.status === "ready") {
                    const values = valuesFromConfig(next.value);
                    setConfigDraft(draftFromValues(values));
                    setConfigBase({ revision: next.revision, values });
                }
                setLegacyPrefill(false);
                setConfigNotice(null);
            };

            const saveConfig = async () => {
                if (!configReady) {
                    setConfigNotice({ tone: "error", text: text.configUnavailable });
                    return;
                }
                if (!configWritable) {
                    setConfigNotice({ tone: "error", text: text.configNotWritable });
                    return;
                }
                let nextValues;
                try {
                    nextValues = parseConfigDraft(configDraft, text);
                } catch (error) {
                    setConfigNotice({ tone: "error", text: error?.message ?? String(error) });
                    return;
                }
                const ops = changedConfigOperations(nextValues, configBase.values);
                if (ops.length === 0) {
                    setConfigNotice({ tone: "ok", text: text.nothingChanged });
                    return;
                }
                setConfigBusy(true);
                setConfigNotice(null);
                try {
                    const accepted = await form.mutate(ops, configBase.revision);
                    if (!alive.current) return;
                    if (!accepted) {
                        setConfigSnapshot(form.getSnapshot());
                        setConfigNotice({ tone: "error", text: text.conflict });
                        return;
                    }
                    const latest = form.getSnapshot();
                    setConfigSnapshot(latest);
                    if (latest.status === "ready") {
                        const values = valuesFromConfig(latest.value);
                        setConfigDraft(draftFromValues(values));
                        setConfigBase({ revision: latest.revision, values });
                    }
                    setLegacyPrefill(false);
                    setConfigNotice({ tone: "ok", text: text.saved });
                    // Remove the legacy config.json and refresh warnings/cache
                    // against the newly active config. Cleanup failure must not
                    // turn an accepted save into an error.
                    try {
                        const next = await callSettings("clear-legacy");
                        if (alive.current) setState({ status: "ready", ...next });
                    } catch {
                        /* the save itself succeeded; the cache view can be refreshed */
                    }
                } catch (error) {
                    if (!alive.current) return;
                    setConfigNotice({ tone: "error", text: text.saveFailed + messageOf(error) });
                } finally {
                    if (alive.current) setConfigBusy(false);
                }
            };

            const refreshStatus = async () => {
                if (refreshing || busy) return;
                setRefreshing(true);
                try {
                    const next = await callSettings("settings");
                    if (!alive.current) return;
                    setState({ status: "ready", ...next });
                    setNotice(null);
                } catch (error) {
                    if (alive.current) {
                        setNotice({ tone: "error", text: text.cacheRefreshFailed + messageOf(error) });
                    }
                } finally {
                    if (alive.current) setRefreshing(false);
                }
            };

            const clearCache = async () => {
                if (busy) return;
                setBusy(true);
                setNotice(null);
                try {
                    const next = await callSettings("clear");
                    if (!alive.current) return;
                    setState({ status: "ready", ...next });
                    setNotice({ tone: "ok", text: text.cacheCleared });
                } catch (error) {
                    if (!alive.current) return;
                    setNotice({ tone: "error", text: text.clearFailed + messageOf(error) });
                } finally {
                    if (alive.current) setBusy(false);
                }
            };

            const ready = state.status === "ready";
            const failed = ready && state.failed === true;
            const noStore = ready && state.store === false;
            const warnings = Array.isArray(state.warnings) ? state.warnings : [];
            const tokenCache =
                ready && state.tokenCache && typeof state.tokenCache === "object" ? state.tokenCache : undefined;
            const cacheEntries = Array.isArray(tokenCache?.entries) ? tokenCache.entries : [];
            const cacheErrors = Array.isArray(tokenCache?.errors) ? tokenCache.errors : [];
            const errorLine =
                state.status === "error"
                    ? state.message
                    : ready && state.failed === true
                      ? state.error ?? text.loadFailed
                      : "";

            return h(
                "section",
                { className: "gha-section" },
                h(
                    "label",
                    { className: "gha-field" },
                    h("span", { className: "gha-label" }, text.appIdLabel),
                    h("input", {
                        className: "gha-input",
                        name: "appId",
                        type: "text",
                        inputMode: "numeric",
                        autoComplete: "off",
                        spellCheck: false,
                        value: configDraft.appId,
                        disabled: configDisabled,
                        placeholder: text.appIdPlaceholder,
                        onChange: updateConfigField("appId"),
                    }),
                ),
                h(
                    "label",
                    { className: "gha-field" },
                    h("span", { className: "gha-label" }, text.installationIdLabel),
                    h("input", {
                        className: "gha-input",
                        name: "installationId",
                        type: "text",
                        inputMode: "numeric",
                        autoComplete: "off",
                        spellCheck: false,
                        value: configDraft.installationId,
                        disabled: configDisabled,
                        placeholder: text.installationIdPlaceholder,
                        onChange: updateConfigField("installationId"),
                    }),
                ),
                h(
                    "label",
                    { className: "gha-field" },
                    h("span", { className: "gha-label" }, text.privateKeyLabel),
                    h("input", {
                        className: "gha-input",
                        name: "privateKeyPath",
                        type: "text",
                        autoComplete: "off",
                        spellCheck: false,
                        value: configDraft.privateKeyPath,
                        disabled: configDisabled,
                        placeholder: text.privateKeyPlaceholder,
                        onChange: updateConfigField("privateKeyPath"),
                    }),
                    h("p", { className: "gha-hint" }, text.pathHint),
                ),
                h(
                    "label",
                    { className: "gha-field" },
                    h("span", { className: "gha-label" }, text.apiBaseLabel),
                    h("input", {
                        className: "gha-input",
                        name: "apiBase",
                        type: "url",
                        autoComplete: "off",
                        spellCheck: false,
                        value: configDraft.apiBase,
                        disabled: configDisabled,
                        placeholder: text.apiBasePlaceholder,
                        onChange: updateConfigField("apiBase"),
                    }),
                ),
                h(
                    "label",
                    { className: "gha-field" },
                    h("span", { className: "gha-label" }, text.gitUserNameLabel),
                    h("input", {
                        className: "gha-input",
                        name: "gitUserName",
                        type: "text",
                        autoComplete: "off",
                        spellCheck: false,
                        value: configDraft.gitUserName,
                        disabled: configDisabled,
                        placeholder: text.gitUserNamePlaceholder,
                        onChange: updateConfigField("gitUserName"),
                    }),
                ),
                h(
                    "label",
                    { className: "gha-field" },
                    h("span", { className: "gha-label" }, text.gitUserEmailLabel),
                    h("input", {
                        className: "gha-input",
                        name: "gitUserEmail",
                        type: "text",
                        autoComplete: "off",
                        spellCheck: false,
                        value: configDraft.gitUserEmail,
                        disabled: configDisabled,
                        placeholder: text.gitUserEmailPlaceholder,
                        onChange: updateConfigField("gitUserEmail"),
                    }),
                    h("p", { className: "gha-hint" }, text.gitIdentityHint),
                ),
                h(
                    "div",
                    { className: "gha-actions" },
                    h(
                        "button",
                        {
                            className: "gha-btn",
                            type: "button",
                            "data-variant": "primary",
                            disabled: configDisabled || !configReady,
                            onClick: () => {
                                if (!configBusy) void saveConfig();
                            },
                        },
                        configBusy ? text.saving : text.save,
                    ),
                    h(
                        "button",
                        {
                            className: "gha-btn",
                            type: "button",
                            disabled: configBusy || !configReady,
                            onClick: () => {
                                if (!configBusy) reloadConfig();
                            },
                        },
                        text.reload,
                    ),
                ),
                legacyPrefill ? h("p", { className: "gha-hint" }, text.legacyPrefill) : null,
                !configReady && configSnapshot.status === "loading"
                    ? h("p", { className: "gha-hint" }, text.configLoading)
                    : null,
                !configReady && configSnapshot.status === "unavailable"
                    ? h(
                          "p",
                          { className: "gha-status", role: "alert", "data-tone": "error" },
                          text.configUnavailable,
                      )
                    : null,
                configReady && configSnapshot.writable !== true
                    ? h(
                          "p",
                          { className: "gha-status", role: "alert", "data-tone": "error" },
                          text.configNotWritable,
                      )
                    : null,
                configNotice
                    ? h(
                          "p",
                          { className: "gha-status", role: "status", "data-tone": configNotice.tone },
                          configNotice.text,
                      )
                    : null,
                warnings.length > 0
                    ? h(
                          "div",
                          { className: "gha-warnings" },
                          h("p", { className: "gha-hint" }, text.warningsHeading),
                          ...warnings.map((warning, index) =>
                              h("p", { key: String(index), className: "gha-warning" }, String(warning)),
                          ),
                      )
                    : null,
                ready && typeof state.legacyError === "string"
                    ? h("p", { className: "gha-warning" }, text.legacyError + state.legacyError)
                    : null,
                ready && noStore ? h("p", { className: "gha-hint" }, text.noStore) : null,
                errorLine
                    ? h("p", { className: "gha-status", role: "alert", "data-tone": "error" }, errorLine)
                    : null,
                tokenCache
                    ? h(
                          "div",
                          { className: "gha-cache" },
                          h(
                              "div",
                              { className: "gha-row" },
                              h("span", { className: "gha-label" }, text.cacheHeading),
                              h(
                                  "button",
                                  {
                                      className: "gha-btn",
                                      type: "button",
                                      disabled: busy || refreshing || !ready,
                                      onClick: () => {
                                          if (!busy && !refreshing) void refreshStatus();
                                      },
                                  },
                                  refreshing ? text.cacheRefreshing : text.cacheRefresh,
                              ),
                              h(
                                  "button",
                                  {
                                      className: "gha-btn",
                                      type: "button",
                                      disabled: busy || noStore || !ready,
                                      onClick: () => {
                                          if (!busy) void clearCache();
                                      },
                                  },
                                  busy ? text.cacheClearing : text.cacheClear,
                              ),
                          ),
                          cacheEntries.length === 0
                              ? h("p", { className: "gha-hint" }, text.cacheEmpty)
                              : h(
                                    "ul",
                                    { className: "gha-cache-list" },
                                    ...cacheEntries.map((entry, index) => {
                                        const key = typeof entry.file === "string" ? entry.file : String(index);
                                        const valid = entry.valid === true;
                                        return h(
                                            "li",
                                            { key, className: "gha-cache-item" },
                                            h(
                                                "span",
                                                { className: "gha-badge", "data-valid": valid ? "true" : "false" },
                                                valid ? text.cacheValid : text.cacheInvalid,
                                            ),
                                            h(
                                                "span",
                                                { className: "gha-cache-meta" },
                                                `${text.cacheRepositories}: ${scopeText(entry.repositories, text)}`,
                                            ),
                                            h(
                                                "span",
                                                { className: "gha-cache-meta" },
                                                `${text.cachePermissions}: ${permissionsText(entry.permissions, text)}`,
                                            ),
                                            h(
                                                "span",
                                                { className: "gha-cache-meta" },
                                                `${text.cacheExpires}: ${String(entry.expiresAt ?? "")}`,
                                            ),
                                            h(
                                                "span",
                                                { className: "gha-cache-meta" },
                                                `${text.cacheRemaining}: ${formatRemaining(entry.remainingSeconds, text)}`,
                                            ),
                                        );
                                    }),
                                ),
                          cacheErrors.length > 0
                              ? h(
                                    "div",
                                    { className: "gha-warnings" },
                                    h("p", { className: "gha-hint" }, text.cacheErrorsHeading),
                                    ...cacheErrors.map((item, index) =>
                                        h(
                                            "p",
                                            { key: String(index), className: "gha-warning" },
                                            `${String(item.file ?? "")}: ${String(item.error ?? "")}`,
                                        ),
                                    ),
                                )
                              : null,
                          typeof tokenCache.directory === "string"
                              ? h("p", { className: "gha-hint" }, text.cacheDirectory(tokenCache.directory))
                              : null,
                      )
                    : null,
                h("p", { className: "gha-hint" }, text.clearHint),
                notice
                    ? h("p", { className: "gha-status", role: "status", "data-tone": notice.tone }, notice.text)
                    : null,
                h(
                    "p",
                    { className: "gha-hint" },
                    h(
                        "a",
                        {
                            className: "gha-link",
                            href: "https://github.com/settings/apps",
                            target: "_blank",
                            rel: "noreferrer",
                        },
                        text.settingsLink,
                    ),
                ),
            );
        }

        const DICTS = { zh: TEXT["zh-CN"], en: TEXT.en };

        return {
            inject: ["slots", "locale", "configForms"],
            apply(ctx) {
                ctx.effect(() => insertStyles(CSS));
                const localeCtx = localeService(ctx);
                if (localeCtx && typeof localeCtx.register === "function") {
                    ctx.effect(() => localeCtx.register(NS, DICTS));
                }
                const form = ctx.configForms.get(ENTRY_ID);
                ctx.effect(() =>
                    ctx.configForms.whileServed([ENTRY_ID], () =>
                        ctx.slots.inject("plugins.bundle.config", () =>
                            ctx.slots.register(
                                {
                                    name: "plugins.bundle.config",
                                    key: PACKAGE_NAME,
                                },
                                (ownerProps) => renderPageSafely(ownerProps, ctx, form),
                            ),
                        ),
                    ),
                );
            },
        };
    },
});
