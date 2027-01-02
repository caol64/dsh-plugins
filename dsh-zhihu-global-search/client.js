/**
 * Browser half of dsh-zhihu-global-search: the plugin's detail-page settings.
 *
 * Two different kinds of data share this page:
 *  - optional Cordis configuration is declared as volatile Config on the Host;
 *    DSH projects it into `ctx.configForms` and writes edits through ConfigEditor
 *    to the profile's `cordis.patch.yml`, without remounting the plugin;
 *  - the Access Secret remains in this plugin's own store. Its value never
 *    enters the configuration document, a form response, or the browser state;
 *    it crosses only the Host's exact Fetch route and is cleared from the input
 *    as soon as the write settles.
 *
 * Static client bundles may only `require` platform seed modules (`react`
 * here); the declared services are `slots`, `locale` and `configForms`.
 * There is no `host`, no `styles` and no `locale` module: `locale` is a Client
 * service, styles are inserted by the plugin, and Host communication uses an
 * exact Fetch route. A non-seed require makes the factory fail with
 * `missed the module table`, which is what this module's tests guard against.
 */
window.__ModuleLoader__.load({
    id: "dsh-zhihu-global-search",
    factory(require) {
        const React = require("react");
        const h = (...args) => React.createElement(...args);
        const { useState, useEffect, useRef } = React;

        const NS = "zhihu-global-search";
        /** Must equal package.json `name`: the plugin manager keys the bundle page by it. */
        const PACKAGE_NAME = "dsh-zhihu-global-search";
        /** The profile row id, also the Host settings namespace. */
        const ENTRY_ID = "zhihu-global-search";
        /** The Access Secret route; relative so it follows the page's mount. */
        const SETTINGS_URL = "api/dsh-zhihu-global-search/settings";
        const DOCS_URL = "https://developer.zhihu.com";

        const TEXT = {
            "zh-CN": {
                secretLabel: "Access Secret",
                placeholderEmpty: "粘贴知乎 Access Secret",
                placeholderSet: "已保存，留空则不变",
                storedAt: (dir) => `存储位置：${dir}`,
                docs: "获取 Access Secret",
                billing: "全网搜索按次计费，每日有免费额度；额度用尽后调用会失败，不会自动重试。",
                save: "保存",
                saving: "保存中…",
                saved: "已保存，下一次搜索立即生效。",
                saveFailed: "保存失败：",
                loadFailed: "无法读取密钥状态：",
                stateUnknown: "无法读取密钥状态，暂时不能修改。",
                noStore: "当前环境没有可用的插件存储。",
                saveRejected: "凭据存储没有接受这次写入。",
                configHeading: "可选配置",
                storeDirLabel: "插件存储目录",
                storeDirHint: "留空使用默认目录；修改后已有密钥仍留在旧目录，需要在新目录重新保存。",
                baseUrlLabel: "API Base URL",
                baseUrlPlaceholder: "https://developer.zhihu.com",
                timeoutLabel: "请求超时（毫秒）",
                configSaved: "已保存，修改已生效。",
                configNothingChanged: "没有需要保存的修改。",
                configConflict: "配置已在其它页面或配置文件中改变，本次未覆盖它；请刷新页面后再保存。",
                configSaveFailed: "保存配置失败：",
                configLoading: "正在读取配置…",
                configUnavailable: "当前宿主没有提供可编辑的配置表单。",
                configNotWritable: "当前 profile 的配置不可写，无法从此页面保存。",
                configInvalidNumber: "请求超时必须大于 0。",
                configInvalidBaseUrl: "API Base URL 必须是 http:// 或 https:// 开头的合法 URL。",
                configLiveHint: "保存后会写入 profile 的 cordis.patch.yml；这些字段支持热更新，无需重启插件。",
                unavailable: "插件未完全加载，无法保存密钥。",
            },
            en: {
                secretLabel: "Access Secret",
                placeholderEmpty: "Paste your Zhihu Access Secret",
                placeholderSet: "Saved; leave blank to keep it unchanged",
                storedAt: (dir) => `Stored at: ${dir}`,
                docs: "Get an Access Secret",
                billing:
                    "Each global search is billed per request and draws on a daily free quota; once it runs out calls fail and are not retried automatically.",
                save: "Save",
                saving: "Saving…",
                saved: "Saved; the next search uses it immediately.",
                saveFailed: "Could not save: ",
                loadFailed: "Could not read the credential state: ",
                stateUnknown: "Could not read the credential state, so it cannot be changed right now.",
                noStore: "No plugin store is available here.",
                saveRejected: "The credential store did not accept the write.",
                configHeading: "Optional configuration",
                storeDirLabel: "Plugin store directory",
                storeDirHint: "Leave blank for the default directory; changing it leaves an already stored secret in the old directory.",
                baseUrlLabel: "API base URL",
                baseUrlPlaceholder: "https://developer.zhihu.com",
                timeoutLabel: "Request timeout (milliseconds)",
                configSaved: "Saved; the change is active.",
                configNothingChanged: "There are no changes to save.",
                configConflict:
                    "The configuration changed elsewhere, so this save did not overwrite it. Refresh the page, then save again.",
                configSaveFailed: "Could not save the configuration: ",
                configLoading: "Reading the configuration…",
                configUnavailable: "This Host does not provide an editable configuration form.",
                configNotWritable: "This profile does not accept configuration writes, so the page cannot save.",
                configInvalidNumber: "The request timeout must be greater than 0.",
                configInvalidBaseUrl: "The API base URL must be a valid http:// or https:// URL.",
                configLiveHint:
                    "Saving writes the profile's cordis.patch.yml; these fields are live and take effect without restarting the plugin.",
                unavailable: "The plugin is not fully loaded, so the secret cannot be saved.",
            },
        };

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
            return () => {
                element.remove();
            };
        }

        function pickText(locale) {
            const id = String(locale ?? "");
            if (/^zh/iu.test(id)) return TEXT["zh-CN"];
            const base = id.split("-")[0];
            return TEXT[base] ?? TEXT.en;
        }

        function messageOf(error) {
            if (error && typeof error.message === "string" && error.message !== "") return error.message;
            return String(error);
        }

        const CSS = `
.zgs-section { display: flex; flex-direction: column; gap: 14px; }
.zgs-title { margin: 0; font-size: 16px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.zgs-subtitle { margin: 0; font-size: 13px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.zgs-label { font-size: 13px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.zgs-form { display: flex; gap: 8px; flex-wrap: wrap; }
.zgs-config { display: flex; flex-direction: column; gap: 14px; }
.zgs-field { display: flex; flex-direction: column; gap: 5px; }
.zgs-field .zgs-input { flex: none; width: 100%; box-sizing: border-box; }
.zgs-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.zgs-input { flex: 1 1 260px; min-width: 0; height: 32px; padding: 0 10px; font-size: 13px;
    color: var(--dsw-alias-text-primary, inherit); background: var(--dsw-alias-surface-base, transparent);
    border: 1px solid var(--dsw-alias-border-default, rgba(127,127,127,.45)); border-radius: 8px; }
.zgs-input:focus-visible { outline: 2px solid var(--dsw-alias-accent-primary, #247bbf); outline-offset: 1px; }
.zgs-input:disabled { opacity: .6; cursor: not-allowed; }
.zgs-btn { height: 32px; padding: 0 14px; font-size: 13px; border-radius: 8px; cursor: pointer;
    border: 1px solid var(--dsw-alias-border-default, rgba(127,127,127,.45));
    background: var(--dsw-alias-surface-raised, transparent); color: var(--dsw-alias-text-primary, inherit); }
.zgs-btn[data-variant="primary"] { border-color: transparent;
    background: var(--dsw-alias-accent-primary, #247bbf); color: var(--dsw-alias-text-on-accent, #fff); }
.zgs-btn:disabled { opacity: .55; cursor: not-allowed; }
.zgs-btn:focus-visible { outline: 2px solid var(--dsw-alias-accent-primary, #247bbf); outline-offset: 1px; }
.zgs-hint { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-text-tertiary, var(--dsw-alias-text-secondary, inherit)); }
.zgs-link { color: var(--dsw-alias-accent-primary, #247bbf); text-decoration: none; }
.zgs-link:hover { text-decoration: underline; }
.zgs-status { margin: 0; font-size: 12px; line-height: 1.55; }
.zgs-status[data-tone="ok"] { color: var(--dsw-alias-feedback-success, inherit); }
.zgs-status[data-tone="error"] { color: var(--dsw-alias-feedback-danger, inherit); }
`;

        /**
         * Call one credential operation on the Host. The response is only the
         * status view; no code path can return a stored secret value.
         * @param {"settings" | "clear" | "save"} op - the operation.
         * @param {string} [value] - the Access Secret, for `save` only.
         * @returns {Promise<object>} status view.
         */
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

        /** Read the current credential state. */
        function loadState() {
            return callSettings("settings");
        }

        const CONFIG_FALLBACKS = {
            secretStoreDir: "",
            baseURL: "https://developer.zhihu.com",
            timeoutMs: 30_000,
        };

        /** Plain volatile config values with safe fallbacks for an early render. */
        function valuesFromConfig(value) {
            const config = value && typeof value === "object" ? value : {};
            return {
                secretStoreDir:
                    typeof config.secretStoreDir === "string"
                        ? config.secretStoreDir.trim()
                        : CONFIG_FALLBACKS.secretStoreDir,
                baseURL: typeof config.baseURL === "string" ? config.baseURL.trim() : CONFIG_FALLBACKS.baseURL,
                timeoutMs:
                    typeof config.timeoutMs === "number" && Number.isFinite(config.timeoutMs)
                        ? config.timeoutMs
                        : CONFIG_FALLBACKS.timeoutMs,
            };
        }

        function draftFromValues(values) {
            return {
                secretStoreDir: values.secretStoreDir,
                baseURL: values.baseURL,
                timeoutMs: String(values.timeoutMs),
            };
        }

        function parseConfigDraft(draft, text) {
            const baseURL = String(draft.baseURL ?? "").trim();
            try {
                const parsed = new URL(baseURL);
                if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
                    throw new Error("unsupported protocol");
                }
            } catch {
                throw new Error(text.configInvalidBaseUrl);
            }
            const timeoutMs = Number(String(draft.timeoutMs ?? "").trim());
            if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
                throw new Error(text.configInvalidNumber);
            }
            return {
                secretStoreDir: String(draft.secretStoreDir ?? "").trim(),
                baseURL,
                timeoutMs,
            };
        }

        function changedConfigOperations(next, previous) {
            const ops = [];
            if (next.secretStoreDir !== previous.secretStoreDir) {
                ops.push({ op: "set", path: ["secretStoreDir"], value: next.secretStoreDir });
            }
            if (next.baseURL !== previous.baseURL) {
                ops.push({ op: "set", path: ["baseURL"], value: next.baseURL });
            }
            if (next.timeoutMs !== previous.timeoutMs) {
                ops.push({ op: "set", path: ["timeoutMs"], value: next.timeoutMs });
            }
            return ops;
        }

        function secretIdentity(values) {
            return JSON.stringify([values.secretStoreDir]);
        }

        function renderPageSafely(ownerProps, ctx, form) {
            try {
                return ZhihuSearchSettings(ownerProps, ctx, form);
            } catch (error) {
                try {
                    console.error("zhihu-global-search: settings page crashed", error);
                } catch {
                    /* logging is best effort */
                }
                const message = String(error?.message ?? error);
                return h(
                    "section",
                    { className: "zgs-section", role: "alert" },
                    h("h3", { className: "zgs-title" }, "知乎全网搜索 · 页面渲染失败"),
                    h("p", { className: "zgs-status", "data-tone": "error" }, message),
                    h("p", { className: "zgs-hint" }, "请把这段文字反馈给插件作者；浏览器控制台有完整堆栈。"),
                );
            }
        }

        function ZhihuSearchSettings(_owner, ctx, form) {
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
                                /* keep the previous locale */
                            }
                        });
                    }
                } catch {
                    /* the initial snapshot is enough */
                }
                return undefined;
            }, []);

            const text = pickText(localeId);
            const [secret, setSecret] = useState({ status: "loading" });
            const [secretDraft, setSecretDraft] = useState("");
            const [busy, setBusy] = useState(false);
            const [notice, setNotice] = useState(null);
            const alive = useRef(true);

            const firstConfig = form.getSnapshot();
            const [configSnapshot, setConfigSnapshot] = useState(firstConfig);
            const [configDraft, setConfigDraft] = useState(() =>
                draftFromValues(valuesFromConfig(firstConfig.value)),
            );
            const [configBase, setConfigBase] = useState(() => ({
                revision: firstConfig.revision,
                values: valuesFromConfig(firstConfig.value),
            }));
            const configDirtyRef = useRef(false);
            const secretKeyRef = useRef(secretIdentity(valuesFromConfig(firstConfig.value)));

            const configDirty =
                JSON.stringify(configDraft) !== JSON.stringify(draftFromValues(configBase.values));
            configDirtyRef.current = configDirty;

            useEffect(() => {
                alive.current = true;
                let cancelled = false;
                loadState()
                    .then((next) => {
                        if (!cancelled && alive.current) setSecret({ status: "ready", ...next });
                    })
                    .catch((error) => {
                        if (cancelled || !alive.current) return;
                        setSecret({
                            status: "ready",
                            configured: false,
                            writable: false,
                            error: text.loadFailed + messageOf(error),
                        });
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
                if (configSnapshot.status !== "ready") return;
                const values = valuesFromConfig(configSnapshot.value);
                const key = secretIdentity(values);
                if (secretKeyRef.current === key) return;
                secretKeyRef.current = key;
                loadState()
                    .then((next) => {
                        if (alive.current) setSecret({ status: "ready", ...next });
                    })
                    .catch((error) => {
                        if (alive.current) {
                            setSecret({
                                status: "ready",
                                configured: false,
                                writable: false,
                                error: text.loadFailed + messageOf(error),
                            });
                        }
                    });
            }, [configSnapshot.status, configSnapshot.value]);

            const ready = secret.status === "ready";
            const configured = ready && secret.configured === true;
            const writable = ready && secret.writable === true;

            const failed = ready && secret.failed === true;
            const noStore = ready && secret.store === false;
            const hint = noStore ? text.noStore : "";
            const location =
                ready && !failed && typeof secret.location === "string" ? text.storedAt(secret.location) : "";

            const configReady = configSnapshot.status === "ready";
            const configWritable = configReady && configSnapshot.writable === true;
            const configDisabled = busy || !configWritable;

            const updateConfigField = (field) => (event) => {
                const value = event.currentTarget.value;
                setNotice(null);
                setConfigDraft((current) => ({ ...current, [field]: value }));
            };

            const hasSecretDraft = secretDraft.trim() !== "";
            const canSave = (configReady && configWritable && configDirty) || (hasSecretDraft && writable);

            const saveAll = async () => {
                const secretValue = secretDraft.trim();
                if (secretValue === "" && !configDirty) {
                    setNotice({ tone: "ok", text: text.configNothingChanged });
                    return;
                }
                if (secretValue !== "") {
                    if (!ready) {
                        setNotice({ tone: "error", text: text.unavailable });
                        return;
                    }
                    if (!writable) {
                        setNotice({ tone: "error", text: text.saveRejected });
                        return;
                    }
                }
                let ops = [];
                if (configDirty) {
                    if (!configReady) {
                        setNotice({ tone: "error", text: text.configUnavailable });
                        return;
                    }
                    if (!configWritable) {
                        setNotice({ tone: "error", text: text.configNotWritable });
                        return;
                    }
                    let nextValues;
                    try {
                        nextValues = parseConfigDraft(configDraft, text);
                    } catch (error) {
                        setNotice({ tone: "error", text: error?.message ?? String(error) });
                        return;
                    }
                    ops = changedConfigOperations(nextValues, configBase.values);
                }
                if (ops.length === 0 && secretValue === "") {
                    setNotice({ tone: "ok", text: text.configNothingChanged });
                    return;
                }
                setBusy(true);
                setNotice(null);
                let configSaved = false;
                try {
                    if (ops.length > 0) {
                        let accepted;
                        try {
                            accepted = await form.mutate(ops, configBase.revision);
                        } catch (error) {
                            if (!alive.current) return;
                            setNotice({ tone: "error", text: text.configSaveFailed + messageOf(error) });
                            return;
                        }
                        if (!alive.current) return;
                        if (!accepted) {
                            setConfigSnapshot(form.getSnapshot());
                            setNotice({ tone: "error", text: text.configConflict });
                            return;
                        }
                        const latest = form.getSnapshot();
                        setConfigSnapshot(latest);
                        if (latest.status === "ready") {
                            const values = valuesFromConfig(latest.value);
                            setConfigDraft(draftFromValues(values));
                            setConfigBase({ revision: latest.revision, values });
                            if (secretValue !== "") {
                                // We are about to save the secret ourselves; do not
                                // let the store-dir effect race it with an older read.
                                secretKeyRef.current = secretIdentity(values);
                            }
                        }
                        configSaved = true;
                    }
                    if (secretValue !== "") {
                        let next;
                        try {
                            next = await callSettings("save", secretValue);
                        } catch (error) {
                            throw new Error(messageOf(error));
                        }
                        if (!next || next.configured !== true) throw new Error(text.saveRejected);
                        if (!alive.current) return;
                        setSecret({ status: "ready", ...next });
                        setSecretDraft("");
                        setNotice({ tone: "ok", text: text.saved });
                    } else if (configSaved) {
                        setNotice({ tone: "ok", text: text.configSaved });
                    }
                } catch (error) {
                    if (!alive.current) return;
                    setNotice({ tone: "error", text: text.saveFailed + messageOf(error) });
                } finally {
                    if (alive.current) setBusy(false);
                }
            };

            return h(
                "section",
                { className: "zgs-section" },
                h("label", { className: "zgs-label", htmlFor: "zhihu-access-secret" }, text.secretLabel),
                h(
                    "form",
                    {
                        className: "zgs-form",
                        onSubmit: (event) => {
                            event.preventDefault();
                            if (!busy && canSave) void saveAll();
                        },
                    },
                    h("input", {
                        id: "zhihu-access-secret",
                        className: "zgs-input",
                        type: "password",
                        name: "zhihu-access-secret",
                        autoComplete: "new-password",
                        spellCheck: false,
                        "aria-label": text.secretLabel,
                        value: secretDraft,
                        disabled: busy || !writable,
                        placeholder: configured ? text.placeholderSet : text.placeholderEmpty,
                        onChange: (event) => setSecretDraft(event.currentTarget.value),
                    }),
                ),
                failed ? h("p", { className: "zgs-status", "data-tone": "error" }, text.stateUnknown) : null,
                hint ? h("p", { className: "zgs-hint" }, hint) : null,
                location ? h("p", { className: "zgs-hint", "data-kind": "location" }, location) : null,
                ready && secret.error ? h("p", { className: "zgs-status", "data-tone": "error" }, secret.error) : null,
                h("h4", { className: "zgs-subtitle" }, text.configHeading),
                h(
                    "div",
                    { className: "zgs-config" },
                    h(
                        "label",
                        { className: "zgs-field" },
                        h("span", { className: "zgs-label" }, text.storeDirLabel),
                        h("input", {
                            className: "zgs-input",
                            type: "text",
                            name: "secretStoreDir",
                            autoComplete: "off",
                            spellCheck: false,
                            value: configDraft.secretStoreDir,
                            disabled: configDisabled,
                            onChange: updateConfigField("secretStoreDir"),
                        }),
                        h("p", { className: "zgs-hint" }, text.storeDirHint),
                    ),
                    h(
                        "label",
                        { className: "zgs-field" },
                        h("span", { className: "zgs-label" }, text.baseUrlLabel),
                        h("input", {
                            className: "zgs-input",
                            type: "url",
                            name: "baseURL",
                            autoComplete: "off",
                            spellCheck: false,
                            value: configDraft.baseURL,
                            disabled: configDisabled,
                            placeholder: text.baseUrlPlaceholder,
                            onChange: updateConfigField("baseURL"),
                        }),
                    ),
                    h(
                        "label",
                        { className: "zgs-field" },
                        h("span", { className: "zgs-label" }, text.timeoutLabel),
                        h("input", {
                            className: "zgs-input",
                            type: "number",
                            inputMode: "numeric",
                            min: "1",
                            step: "1",
                            name: "timeoutMs",
                            autoComplete: "off",
                            spellCheck: false,
                            value: configDraft.timeoutMs,
                            disabled: configDisabled,
                            onChange: updateConfigField("timeoutMs"),
                        }),
                    ),
                ),
                h(
                    "div",
                    { className: "zgs-actions" },
                    h(
                        "button",
                        {
                            className: "zgs-btn",
                            type: "button",
                            "data-variant": "primary",
                            disabled: busy || !canSave,
                            onClick: () => {
                                if (!busy && canSave) void saveAll();
                            },
                        },
                        busy ? text.saving : text.save,
                    ),
                ),
                notice
                    ? h("p", { className: "zgs-status", role: "status", "data-tone": notice.tone }, notice.text)
                    : null,
                h("p", { className: "zgs-hint" }, text.configLiveHint),
                !configReady && configSnapshot.status === "loading"
                    ? h("p", { className: "zgs-hint" }, text.configLoading)
                    : null,
                !configReady && configSnapshot.status === "unavailable"
                    ? h(
                          "p",
                          { className: "zgs-status", role: "alert", "data-tone": "error" },
                          text.configUnavailable,
                      )
                    : null,
                configReady && configSnapshot.writable !== true
                    ? h(
                          "p",
                          { className: "zgs-status", role: "alert", "data-tone": "error" },
                          text.configNotWritable,
                      )
                    : null,
                h(
                    "p",
                    { className: "zgs-hint" },
                    h("a", { className: "zgs-link", href: DOCS_URL, target: "_blank", rel: "noreferrer" }, text.docs),
                ),
                h("p", { className: "zgs-hint" }, text.billing),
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
