/**
 * Browser half of dsh-github-app: a settings page under Settings → GitHub App.
 *
 * The page edits the four non-secret settings (App ID, Installation ID, private
 * key PATH, API base) and saves them through the Host's exact Fetch route
 * `POST /api/dsh-github-app/settings`. The private key itself stays in the file
 * named by the path and never crosses this page or the plugin store.
 *
 * Static client bundles can only `require` platform seed modules. This file
 * uses `react` from the module table, `ctx.locale` as a service (declared in
 * `inject`) and same-origin `fetch` for Host communication.
 */
window.__ModuleLoader__.load({
    id: "dsh-github-app",
    factory(require) {
        const React = require("react");
        const h = (...args) => React.createElement(...args);
        const { useState, useEffect, useRef } = React;

        const NS = "github-app";
        /** Relative URL so the request follows the page's own mount. */
        const SETTINGS_URL = "api/dsh-github-app/settings";

        const TEXT = {
            "zh-CN": {
                nav: "GitHub App",
                title: "GitHub App",
                intro:
                    "按仓库与权限范围签发短时效 GitHub App Installation Token，并可在注入令牌的环境中执行 gh / git 命令。" +
                    "设置保存在本插件自己的存储目录中；私钥文件仍留在原路径，这里只保存路径，不会读取或上传私钥内容。",
                stateLoading: "读取设置中…",
                stateConfigured: "已配置",
                stateUnconfigured: "尚未配置",
                stateFailed: "设置读取失败",
                appIdLabel: "App ID",
                appIdPlaceholder: "GitHub App 的数字 ID",
                appNameLabel: "App name（GitHub App slug，必填）",
                appNamePlaceholder: "my-app",
                appNameHint:
                    "GitHub App 的 slug（App 设置页 URL 中的名称），用于生成默认 Git 提交身份；不包含 [bot] 后缀。",
                installationIdLabel: "Installation ID",
                installationIdPlaceholder: "安装页 URL 末尾的数字",
                privateKeyLabel: "私钥文件路径（PRIVATE_KEY_PATH）",
                privateKeyPlaceholder: "~/.config/github-app-token-manager/private-key.pem",
                apiBaseLabel: "GitHub API Base URL",
                apiBasePlaceholder: "https://api.github.com",
                gitUserNameLabel: "Git 提交身份：姓名（可选）",
                gitUserNamePlaceholder: "<app-name>[bot]",
                gitUserEmailLabel: "Git 提交身份：邮箱（可选）",
                gitUserEmailPlaceholder: "<bot-user-id>+<app-name>[bot]@users.noreply.github.com",
                gitIdentityHint:
                    "留空时默认使用 GitHub App bot 身份：<app-name>[bot] 与 <bot-user-id>+<app-name>[bot]@users.noreply.github.com；<bot-user-id> 会在首次执行时通过 GitHub API 解析。填写时姓名与邮箱必须同时提供。仅对 github_app_exec 内的 commit/tag 生效，不会修改 ~/.gitconfig。",
                gitIdentityPair: "Git 提交身份的姓名和邮箱必须同时填写，或同时留空。",
                pathHint:
                    "支持 ~ 开头的路径，保存时会规范化为绝对路径；建议先执行 chmod 600 保护私钥文件。",
                save: "保存",
                saving: "保存中…",
                clear: "清除",
                clearing: "清除中…",
                saved: "已保存，下一次工具调用生效。",
                removed: "已清除设置和缓存的安装令牌。",
                saveFailed: "保存失败：",
                clearFailed: "清除失败：",
                loadFailed: "无法读取设置：",
                emptyField: (label) => `${label} 不能为空。`,
                storageAt: (dir) => `存储位置：${dir}`,
                noStore: "当前环境没有可用的插件存储，无法保存设置。",
                unavailable: "设置尚未读取完成，暂时不能修改。",
                settingsLink: "在 GitHub 设置中创建 GitHub App",
                warningsHeading: "提示：",
                clearHint: "清除会删除已保存的设置和本插件缓存的安装令牌，但不会删除你的私钥文件。",
                cacheHeading: "令牌缓存",
                cacheRefresh: "刷新状态",
                cacheRefreshing: "刷新中…",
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
            },
            en: {
                nav: "GitHub App",
                title: "GitHub App",
                intro:
                    "Issues short-lived, repository- and permission-scoped GitHub App installation tokens and runs gh / git " +
                    "commands with a token injected into the environment. Settings live in this plugin's own store; the " +
                    "private key stays in its file — only its path is saved, and the key contents are never read or uploaded here.",
                stateLoading: "Loading settings…",
                stateConfigured: "Configured",
                stateUnconfigured: "Not configured",
                stateFailed: "Could not read settings",
                appIdLabel: "App ID",
                appIdPlaceholder: "Numeric GitHub App ID",
                appNameLabel: "App name (GitHub App slug, required)",
                appNamePlaceholder: "my-app",
                appNameHint:
                    "The GitHub App slug (the name in the app settings URL) used to derive the default Git commit identity; omit the [bot] suffix.",
                installationIdLabel: "Installation ID",
                installationIdPlaceholder: "Number at the end of the installation URL",
                privateKeyLabel: "Private key path (PRIVATE_KEY_PATH)",
                privateKeyPlaceholder: "~/.config/github-app-token-manager/private-key.pem",
                apiBaseLabel: "GitHub API base URL",
                apiBasePlaceholder: "https://api.github.com",
                gitUserNameLabel: "Git commit identity: name (optional)",
                gitUserNamePlaceholder: "<app-name>[bot]",
                gitUserEmailLabel: "Git commit identity: email (optional)",
                gitUserEmailPlaceholder: "<bot-user-id>+<app-name>[bot]@users.noreply.github.com",
                gitIdentityHint:
                    "Leave both blank to use the GitHub App bot identity: <app-name>[bot] and <bot-user-id>+<app-name>[bot]@users.noreply.github.com; <bot-user-id> is resolved via the GitHub API on first use. If filled, both name and email are required. Applies only to commits/tags created inside github_app_exec; ~/.gitconfig is never modified.",
                gitIdentityPair: "Provide both the Git commit identity name and email, or leave both blank.",
                pathHint:
                    "Paths starting with ~ are expanded when saved. Run chmod 600 on the private key file to protect it.",
                save: "Save",
                saving: "Saving…",
                clear: "Clear",
                clearing: "Clearing…",
                saved: "Saved; the next tool call uses these settings.",
                removed: "Settings and cached installation tokens cleared.",
                saveFailed: "Could not save: ",
                clearFailed: "Could not clear: ",
                loadFailed: "Could not read settings: ",
                emptyField: (label) => `${label} is required.`,
                storageAt: (dir) => `Store location: ${dir}`,
                noStore: "No plugin store is available here, so settings cannot be saved.",
                unavailable: "Settings have not finished loading yet; they cannot be changed right now.",
                settingsLink: "Create a GitHub App in GitHub settings",
                warningsHeading: "Notes:",
                clearHint:
                    "Clearing removes the saved settings and cached installation tokens, but leaves your private key file in place.",
                cacheHeading: "Token cache",
                cacheRefresh: "Refresh",
                cacheRefreshing: "Refreshing…",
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
            const id = snapshot?.id;
            return typeof id === "string" && id !== "" ? id : "zh-CN";
        }

        function insertStyles(css) {
            if (typeof document === "undefined") return () => {};
            const element = document.createElement("style");
            element.textContent = css;
            document.head.append(element);
            return () => element.remove();
        }

        const CSS = `
.gha-section { display: flex; flex-direction: column; gap: 16px; max-width: 680px; padding: 4px 0 24px; }
.gha-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.gha-intro { margin: 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-text-secondary, inherit); }
.gha-card { display: flex; flex-direction: column; gap: 12px; padding: 16px;
    border: 1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.3)); border-radius: 10px;
    background: var(--dsw-alias-surface-raised, transparent); }
.gha-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.gha-state { font-size: 12px; color: var(--dsw-alias-text-secondary, inherit); }
.gha-field { display: flex; flex-direction: column; gap: 4px; }
.gha-label { font-size: 13px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.gha-input { height: 32px; padding: 0 10px; font-size: 13px; color: var(--dsw-alias-text-primary, inherit);
    background: var(--dsw-alias-surface-base, transparent);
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

        async function callSettings(op, value) {
            const response = await fetch(SETTINGS_URL, {
                method: "POST",
                credentials: "same-origin",
                cache: "no-store",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(op === "save" ? { op, value } : { op }),
            });
            const payload = await response.json().catch(() => ({}));
            if (response.ok !== true || payload?.ok !== true) {
                throw new Error(payload?.message ?? `HTTP ${response.status}`);
            }
            return payload;
        }

        function messageOf(error) {
            if (error && typeof error.message === "string" && error.message !== "") return error.message;
            return String(error);
        }

        function draftFrom(state) {
            return {
                appId: typeof state?.appId === "string" ? state.appId : "",
                appName: typeof state?.appName === "string" ? state.appName : "",
                installationId: typeof state?.installationId === "string" ? state.installationId : "",
                privateKeyPath: typeof state?.privateKeyPath === "string" ? state.privateKeyPath : "",
                apiBase: typeof state?.apiBase === "string" ? state.apiBase : "",
                gitUserName: typeof state?.gitUserName === "string" ? state.gitUserName : "",
                gitUserEmail: typeof state?.gitUserEmail === "string" ? state.gitUserEmail : "",
            };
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

        function SettingsPage(_owner, ctx) {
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
            const [state, setState] = useState({ status: "loading" });
            const [draft, setDraft] = useState({
                appId: "",
                appName: "",
                installationId: "",
                privateKeyPath: "",
                apiBase: "",
                gitUserName: "",
                gitUserEmail: "",
            });
            const [busy, setBusy] = useState(false);
            const [refreshing, setRefreshing] = useState(false);
            const [notice, setNotice] = useState(null);
            const alive = useRef(true);

            useEffect(() => {
                alive.current = true;
                let cancelled = false;
                callSettings("settings")
                    .then((next) => {
                        if (cancelled || !alive.current) return;
                        setState({ status: "ready", ...next });
                        setDraft(draftFrom(next));
                    })
                    .catch((error) => {
                        if (cancelled || !alive.current) return;
                        setState({ status: "error", message: messageOf(error) });
                    });
                return () => {
                    cancelled = true;
                    alive.current = false;
                };
            }, []);

            const ready = state.status === "ready";
            const failed = ready && state.failed === true;
            const configured = ready && state.configured === true;
            const writable = ready && state.writable === true;
            const disabled = busy || !writable;

            const updateField = (field) => (event) => {
                const value = event.currentTarget.value;
                setDraft((current) => ({ ...current, [field]: value }));
            };

            const save = async () => {
                if (!ready) {
                    setNotice({ tone: "error", text: state.message ?? text.unavailable });
                    return;
                }
                if (draft.appId.trim() === "") {
                    setNotice({ tone: "error", text: text.emptyField(text.appIdLabel) });
                    return;
                }
                if (draft.appName.trim() === "") {
                    setNotice({ tone: "error", text: text.emptyField(text.appNameLabel) });
                    return;
                }
                if (draft.installationId.trim() === "") {
                    setNotice({ tone: "error", text: text.emptyField(text.installationIdLabel) });
                    return;
                }
                if (draft.privateKeyPath.trim() === "") {
                    setNotice({ tone: "error", text: text.emptyField(text.privateKeyLabel) });
                    return;
                }
                const identityName = draft.gitUserName.trim();
                const identityEmail = draft.gitUserEmail.trim();
                if ((identityName === "") !== (identityEmail === "")) {
                    setNotice({ tone: "error", text: text.gitIdentityPair });
                    return;
                }
                setBusy(true);
                setNotice(null);
                try {
                    const next = await callSettings("save", {
                        appId: draft.appId,
                        installationId: draft.installationId,
                        appName: draft.appName,
                        privateKeyPath: draft.privateKeyPath,
                        apiBase: draft.apiBase,
                        gitUserName: draft.gitUserName,
                        gitUserEmail: draft.gitUserEmail,
                    });
                    if (!alive.current) return;
                    setState({ status: "ready", ...next });
                    setDraft(draftFrom(next));
                    setNotice({ tone: "ok", text: text.saved });
                } catch (error) {
                    if (!alive.current) return;
                    setNotice({ tone: "error", text: text.saveFailed + messageOf(error) });
                } finally {
                    if (alive.current) setBusy(false);
                }
            };

            const clear = async () => {
                setBusy(true);
                setNotice(null);
                try {
                    const next = await callSettings("clear");
                    if (!alive.current) return;
                    setState({ status: "ready", ...next });
                    setDraft(draftFrom(next));
                    setNotice({ tone: "ok", text: text.removed });
                } catch (error) {
                    if (!alive.current) return;
                    setNotice({ tone: "error", text: text.clearFailed + messageOf(error) });
                } finally {
                    if (alive.current) setBusy(false);
                }
            };

            const refreshStatus = async () => {
                if (refreshing || busy || !ready) return;
                setRefreshing(true);
                try {
                    const next = await callSettings("settings");
                    if (!alive.current) return;
                    setState({ status: "ready", ...next });
                } catch (error) {
                    if (alive.current) {
                        setNotice({ tone: "error", text: text.cacheRefreshFailed + messageOf(error) });
                    }
                } finally {
                    if (alive.current) setRefreshing(false);
                }
            };

            const stateLine =
                state.status === "loading"
                    ? text.stateLoading
                    : state.status === "error"
                      ? text.stateFailed
                      : failed
                        ? text.stateFailed
                        : configured
                          ? text.stateConfigured
                          : text.stateUnconfigured;
            const errorLine =
                state.status === "error"
                    ? text.loadFailed + state.message
                    : failed && typeof state.error === "string"
                      ? state.error
                      : "";
            const noStore = ready && state.store === false;
            const warnings = Array.isArray(state.warnings) ? state.warnings : [];
            const tokenCache =
                ready && state.tokenCache && typeof state.tokenCache === "object" ? state.tokenCache : undefined;
            const cacheEntries = Array.isArray(tokenCache?.entries) ? tokenCache.entries : [];
            const cacheErrors = Array.isArray(tokenCache?.errors) ? tokenCache.errors : [];
            const appName = draft.appName.trim();
            const gitUserNamePlaceholder =
                appName === "" ? text.gitUserNamePlaceholder : `${appName}[bot]`;
            const gitUserEmailPlaceholder =
                appName === ""
                    ? text.gitUserEmailPlaceholder
                    : `<bot-user-id>+${appName}[bot]@users.noreply.github.com`;

            return h(
                "section",
                { className: "gha-section", "aria-labelledby": "gha-title" },
                h("h3", { className: "gha-title", id: "gha-title" }, text.title),
                h("p", { className: "gha-intro" }, text.intro),
                h(
                    "div",
                    { className: "gha-card" },
                    h(
                        "div",
                        { className: "gha-row" },
                        h("span", { className: "gha-state", "data-state": configured ? "configured" : "unconfigured" }, stateLine),
                    ),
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
                            value: draft.appId,
                            disabled,
                            placeholder: text.appIdPlaceholder,
                            onChange: updateField("appId"),
                        }),
                    ),
                    h(
                        "label",
                        { className: "gha-field" },
                        h("span", { className: "gha-label" }, text.appNameLabel),
                        h("input", {
                            className: "gha-input",
                            name: "appName",
                            type: "text",
                            autoComplete: "off",
                            spellCheck: false,
                            value: draft.appName,
                            disabled,
                            placeholder: text.appNamePlaceholder,
                            onChange: updateField("appName"),
                        }),
                        h("p", { className: "gha-hint" }, text.appNameHint),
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
                            value: draft.installationId,
                            disabled,
                            placeholder: text.installationIdPlaceholder,
                            onChange: updateField("installationId"),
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
                            value: draft.privateKeyPath,
                            disabled,
                            placeholder: text.privateKeyPlaceholder,
                            onChange: updateField("privateKeyPath"),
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
                            value: draft.apiBase,
                            disabled,
                            placeholder: text.apiBasePlaceholder,
                            onChange: updateField("apiBase"),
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
                            value: draft.gitUserName,
                            disabled,
                            placeholder: gitUserNamePlaceholder,
                            onChange: updateField("gitUserName"),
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
                            value: draft.gitUserEmail,
                            disabled,
                            placeholder: gitUserEmailPlaceholder,
                            onChange: updateField("gitUserEmail"),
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
                                disabled: disabled || !ready,
                                onClick: () => {
                                    if (!busy) void save();
                                },
                            },
                            busy ? text.saving : text.save,
                        ),
                        h(
                            "button",
                            {
                                className: "gha-btn",
                                type: "button",
                                disabled: busy || !ready || (!configured && !failed) || !writable,
                                onClick: () => {
                                    if (!busy) void clear();
                                },
                            },
                            busy ? text.clearing : text.clear,
                        ),
                    ),
                    noStore ? h("p", { className: "gha-hint" }, text.noStore) : null,
                    ready && !failed && typeof state.location === "string"
                        ? h("p", { className: "gha-hint", "data-kind": "location" }, text.storageAt(state.location))
                        : null,
                    errorLine ? h("p", { className: "gha-status", role: "alert", "data-tone": "error" }, errorLine) : null,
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
                    notice
                        ? h("p", { className: "gha-status", role: "status", "data-tone": notice.tone }, notice.text)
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
                ),
            );
        }

        function renderPageSafely(ownerProps, ctx) {
            try {
                return SettingsPage(ownerProps, ctx);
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

        const DICTS = { "zh-CN": TEXT["zh-CN"], en: TEXT.en };

        return {
            inject: ["slots", "locale"],
            apply(ctx) {
                ctx.effect(() => insertStyles(CSS));
                const localeCtx = localeService(ctx);
                if (localeCtx && typeof localeCtx.register === "function") {
                    ctx.effect(() => localeCtx.register(NS, DICTS));
                }
                ctx.effect(() =>
                    ctx.slots.register(
                        {
                            name: "settings.section",
                            id: NS,
                            order: 30,
                            label: () => {
                                try {
                                    const snapshot = localeService(ctx)?.getSnapshot?.();
                                    return pickText(activeLocaleId(snapshot)).nav;
                                } catch {
                                    return TEXT["zh-CN"].nav;
                                }
                            },
                        },
                        (ownerProps) => renderPageSafely(ownerProps, ctx),
                    ),
                );
            },
        };
    },
});
