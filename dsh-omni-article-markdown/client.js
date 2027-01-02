/**
 * Browser half of @yz-tech/dsh-omni-article-markdown: the configuration page shown on
 * the plugin's own detail page under Settings.
 *
 * The fields are declared as volatile Config on the Host, so DSH's settings
 * service projects them into `ctx.configForms`. The page stages edits and sends
 * one atomic `mutate(ops, expectedRevision)`; the Host validates the complete
 * Config, writes the profile's `cordis.patch.yml`, and commits the volatile
 * references without remounting the plugin.
 *
 * Static client bundles can only `require` platform seed modules. This file
 * uses `react` from the module table and the declared client services
 * (`slots`, `locale`, `configForms`).
 */
window.__ModuleLoader__.load({
    id: "@yz-tech/dsh-omni-article-markdown",
    factory(require) {
        const React = require("react");
        const h = (...args) => React.createElement(...args);
        const { useState, useEffect, useRef } = React;

        const NS = "omni-article-markdown";
        /** Must equal package.json `name`: the plugin manager keys the bundle page by it. */
        const PACKAGE_NAME = "@yz-tech/dsh-omni-article-markdown";
        /** The profile row id, also the Host settings namespace. */
        const ENTRY_ID = "omni-article-markdown";
        /** The Host route that reports whether mdcli is executable. */
        const DETECT_ROUTE = "/api/dsh-omni-article-markdown/detect";

        const TEXT = {
            "zh-CN": {
                commandLabel: "mdcli 可执行文件",
                commandPlaceholder: "留空自动探测，例如 /usr/local/bin/mdcli",
                commandHint:
                    "留空时自动在 PATH、pipx 与 uv 工具目录中查找；不会自动安装 mdcli。",
                installTimeoutLabel: "Chromium 补装超时（毫秒）",
                installTimeoutHint: "mdcli 报告缺少 Playwright/Chromium 时，下载浏览器的最长等待时间。",
                timeoutLabel: "单次转换超时（毫秒）",
                timeoutHint: "调用 mdcli 转换一篇文章的最长时间。",
                noVerifySslLabel: "跳过 SSL 证书校验",
                noVerifySslHint: "仅在目标站证书链异常时使用，不推荐；保存后对后续 mdcli 调用生效。",
                detectLoading: "正在探测 mdcli…",
                detectFound: (version) => (version ? `已找到 mdcli ${version}` : "已找到 mdcli"),
                detectMissingDefault: "未找到 mdcli。请手动安装后重新载入，或填写可执行文件路径。",
                detectMissingCommand: "该命令无法执行。请检查路径，或清空后自动探测。",
                detectFailed: "探测失败，请稍后重试。",
                save: "保存",
                saving: "保存中…",
                reload: "重新载入",
                saved: "已保存，修改已生效。",
                nothingChanged: "没有需要保存的修改。",
                saveFailed: "保存失败：",
                conflict: "配置已在其它页面或配置文件中改变，页面草稿未覆盖它；请重新载入后再保存。",
                loading: "正在读取配置…",
                unavailable: "当前宿主没有提供可编辑的配置表单。",
                notWritable: "当前 profile 的配置不可写，无法从此页面保存。",
                invalidNumber: (label) => `${label}必须是大于 0 的数字。`,
                reloadHint: "保存后会写入 profile 的 cordis.patch.yml；这些字段支持热更新，无需重启插件。",
            },
            en: {
                commandLabel: "mdcli executable",
                commandPlaceholder: "Leave empty to auto-detect, e.g. /usr/local/bin/mdcli",
                commandHint:
                    "When empty, PATH, pipx and uv tool directories are searched and a found path is filled in; mdcli is never installed automatically.",
                installTimeoutLabel: "Chromium install timeout (milliseconds)",
                installTimeoutHint:
                    "Longest wait for downloading the browser after mdcli reports that Playwright/Chromium is missing.",
                timeoutLabel: "Conversion timeout (milliseconds)",
                timeoutHint: "Longest wait for mdcli to convert one article.",
                noVerifySslLabel: "Skip SSL certificate verification",
                noVerifySslHint:
                    "Use only when the target site's certificate chain is broken; not recommended. Applies to later mdcli calls after saving.",
                detectLoading: "Detecting mdcli…",
                detectFound: (version) => (version ? `mdcli ${version} found` : "mdcli found"),
                detectMissingDefault:
                    "mdcli was not found. Install it manually and reload, or enter the executable path.",
                detectMissingCommand: "That command cannot be executed. Check the path, or clear it to auto-detect.",
                detectFailed: "Detection failed. Please try again.",
                save: "Save",
                saving: "Saving…",
                reload: "Reload",
                saved: "Saved; the change is active.",
                nothingChanged: "There are no changes to save.",
                saveFailed: "Could not save: ",
                conflict: "The configuration changed elsewhere, so this draft did not overwrite it. Reload, then save again.",
                loading: "Reading the configuration…",
                unavailable: "This Host does not provide an editable configuration form.",
                notWritable: "This profile does not accept configuration writes, so the page cannot save.",
                invalidNumber: (label) => `${label} must be a number greater than 0.`,
                reloadHint:
                    "Saving writes the profile's cordis.patch.yml; these fields are live and take effect without restarting the plugin.",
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

        const CSS = `
.oam-section { display: flex; flex-direction: column; gap: 14px; }
.oam-field { display: flex; flex-direction: column; gap: 5px; }
.oam-label { font-size: 13px; font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.oam-input { box-sizing: border-box; width: min(100%, 520px); height: 32px; padding: 0 10px; font-size: 13px;
    color: var(--dsw-alias-text-primary, inherit); background: var(--dsw-alias-surface-base, transparent);
    border: 1px solid var(--dsw-alias-border-default, rgba(127,127,127,.45)); border-radius: 8px; }
.oam-input:focus-visible { outline: 2px solid var(--dsw-alias-accent-primary, #247bbf); outline-offset: 1px; }
.oam-input:disabled { opacity: .6; cursor: not-allowed; }
.oam-check { display: flex; align-items: center; gap: 8px; min-height: 24px; font-size: 13px;
    font-weight: 600; color: var(--dsw-alias-text-primary, inherit); }
.oam-check input { width: 15px; height: 15px; margin: 0; accent-color: var(--dsw-alias-accent-primary, #247bbf); }
.oam-check input:disabled { opacity: .6; cursor: not-allowed; }
.oam-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.oam-btn { height: 32px; padding: 0 14px; font-size: 13px; border-radius: 8px; cursor: pointer;
    border: 1px solid transparent; background: var(--dsw-alias-accent-primary, #247bbf);
    color: var(--dsw-alias-text-on-accent, #fff); }
.oam-btn[data-variant="secondary"] { border-color: var(--dsw-alias-border-default, rgba(127,127,127,.45));
    background: var(--dsw-alias-surface-raised, transparent);
    color: var(--dsw-alias-text-primary, inherit); }
.oam-btn:disabled { opacity: .55; cursor: not-allowed; }
.oam-btn:focus-visible { outline: 2px solid var(--dsw-alias-accent-primary, #247bbf); outline-offset: 2px; }
.oam-hint { margin: 0; font-size: 12px; line-height: 1.55;
    color: var(--dsw-alias-text-tertiary, var(--dsw-alias-text-secondary, inherit)); }
.oam-status { margin: 0; font-size: 12px; line-height: 1.55; }
.oam-status[data-tone="ok"] { color: var(--dsw-alias-feedback-success, inherit); }
.oam-status[data-tone="error"] { color: var(--dsw-alias-feedback-danger, inherit); }
.oam-detect { display: flex; align-items: center; gap: 6px; margin: 0; min-height: 18px; font-size: 12px; line-height: 1.55; }
.oam-detect[data-tone="ok"] { color: var(--dsw-alias-feedback-success, #1a7f37); }
.oam-detect[data-tone="error"] { color: var(--dsw-alias-feedback-danger, #cf222e); }
.oam-detect[data-tone="muted"] { color: var(--dsw-alias-text-tertiary, var(--dsw-alias-text-secondary, inherit)); }
.oam-detect-mark { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; flex: 0 0 16px; }
.oam-detect-mark svg { display: block; width: 16px; height: 16px; }
`;

        const FALLBACK_VALUES = {
            command: "",
            installTimeoutMs: 600_000,
            timeoutMs: 120_000,
            noVerifySsl: false,
        };

        /** Read the plain values from a form snapshot; missing fields keep sane fallbacks. */
        function valuesFromConfig(value) {
            const config = value && typeof value === "object" ? value : {};
            return {
                command: typeof config.command === "string" ? config.command.trim() : FALLBACK_VALUES.command,
                installTimeoutMs:
                    typeof config.installTimeoutMs === "number" && Number.isFinite(config.installTimeoutMs)
                        ? config.installTimeoutMs
                        : FALLBACK_VALUES.installTimeoutMs,
                timeoutMs:
                    typeof config.timeoutMs === "number" && Number.isFinite(config.timeoutMs)
                        ? config.timeoutMs
                        : FALLBACK_VALUES.timeoutMs,
                noVerifySsl:
                    typeof config.noVerifySsl === "boolean" ? config.noVerifySsl : FALLBACK_VALUES.noVerifySsl,
            };
        }

        function draftFromValues(values) {
            return {
                command: values.command,
                installTimeoutMs: String(values.installTimeoutMs),
                timeoutMs: String(values.timeoutMs),
                noVerifySsl: values.noVerifySsl,
            };
        }

        function parseDraft(draft, text) {
            const installTimeoutMs = Number(String(draft.installTimeoutMs ?? "").trim());
            if (!Number.isFinite(installTimeoutMs) || installTimeoutMs <= 0) {
                throw new Error(text.invalidNumber(text.installTimeoutLabel));
            }
            const timeoutMs = Number(String(draft.timeoutMs ?? "").trim());
            if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
                throw new Error(text.invalidNumber(text.timeoutLabel));
            }
            return {
                command: String(draft.command ?? "").trim(),
                installTimeoutMs,
                timeoutMs,
                noVerifySsl: draft.noVerifySsl === true,
            };
        }

        function changedOperations(next, previous) {
            const ops = [];
            if (next.command !== previous.command) {
                ops.push({ op: "set", path: ["command"], value: next.command });
            }
            if (next.installTimeoutMs !== previous.installTimeoutMs) {
                ops.push({ op: "set", path: ["installTimeoutMs"], value: next.installTimeoutMs });
            }
            if (next.timeoutMs !== previous.timeoutMs) {
                ops.push({ op: "set", path: ["timeoutMs"], value: next.timeoutMs });
            }
            if (next.noVerifySsl !== previous.noVerifySsl) {
                ops.push({ op: "set", path: ["noVerifySsl"], value: next.noVerifySsl });
            }
            return ops;
        }

        /**
         * Draw the status mark as an inline SVG so it is not an emoji and
         * inherits the green/red status color from its parent.
         * @param {"ok" | "error"} tone - found or missing/failed.
         * @returns {unknown} React element.
         */
        function detectMark(tone) {
            const path = tone === "ok" ? "M3.5 8.5l3 3 6.5-7" : "M4 4l8 8M12 4l-8 8";
            return h(
                "span",
                { className: "oam-detect-mark", "data-tone": tone, "aria-hidden": "true" },
                h(
                    "svg",
                    { viewBox: "0 0 16 16", fill: "none", focusable: "false" },
                    h("path", {
                        d: path,
                        stroke: "currentColor",
                        strokeWidth: "2",
                        strokeLinecap: "round",
                        strokeLinejoin: "round",
                    }),
                ),
            );
        }

        /**
         * Render the current mdcli detection state.
         * @param {{ status: string, version?: string | null }} detection - last detection result.
         * @param {typeof TEXT.en} text - active locale table.
         * @param {string} command - current draft command.
         * @returns {unknown} React element.
         */
        function detectionLine(detection, text, command) {
            if (detection.status === "found") {
                return h(
                    "p",
                    { className: "oam-detect", "data-tone": "ok", role: "status" },
                    detectMark("ok"),
                    h("span", null, text.detectFound(detection.version ?? null)),
                );
            }
            if (detection.status === "missing") {
                return h(
                    "p",
                    { className: "oam-detect", "data-tone": "error", role: "status" },
                    detectMark("error"),
                    h("span", null, command === "" ? text.detectMissingDefault : text.detectMissingCommand),
                );
            }
            if (detection.status === "error") {
                return h(
                    "p",
                    { className: "oam-detect", "data-tone": "error", role: "status" },
                    detectMark("error"),
                    h("span", null, text.detectFailed),
                );
            }
            return h(
                "p",
                { className: "oam-detect", "data-tone": "muted", role: "status" },
                h("span", null, text.detectLoading),
            );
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
            const first = form.getSnapshot();
            const [snapshot, setSnapshot] = useState(first);
            const [draft, setDraft] = useState(() => draftFromValues(valuesFromConfig(first.value)));
            const [base, setBase] = useState(() => ({
                revision: first.revision,
                values: valuesFromConfig(first.value),
            }));
            const [busy, setBusy] = useState(false);
            const [notice, setNotice] = useState(null);
            const [detection, setDetection] = useState({ status: "loading" });
            const [detectNonce, setDetectNonce] = useState(0);
            const alive = useRef(true);
            const dirtyRef = useRef(false);

            const dirty = JSON.stringify(draft) !== JSON.stringify(draftFromValues(base.values));
            dirtyRef.current = dirty;

            useEffect(() => {
                alive.current = true;
                const sync = () => {
                    if (!alive.current) return;
                    const next = form.getSnapshot();
                    setSnapshot(next);
                    if (next.status === "ready" && !dirtyRef.current) {
                        const values = valuesFromConfig(next.value);
                        setDraft(draftFromValues(values));
                        setBase({ revision: next.revision, values });
                    }
                };
                const unsubscribe = typeof form.subscribe === "function" ? form.subscribe(sync) : undefined;
                sync();
                return () => {
                    alive.current = false;
                    if (typeof unsubscribe === "function") unsubscribe();
                };
            }, []);

            const ready = snapshot.status === "ready";
            const writable = ready && snapshot.writable === true;
            const disabled = busy || !writable;

            useEffect(() => {
                if (!ready) return undefined;
                const requested = draft.command;
                let cancelled = false;
                setDetection({ status: "loading" });
                const timer = setTimeout(async () => {
                    try {
                        const response = await fetch(DETECT_ROUTE, {
                            method: "POST",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ command: requested }),
                        });
                        if (!response.ok) throw new Error(`HTTP ${response.status}`);
                        const payload = await response.json();
                        if (cancelled) return;
                        if (!payload || payload.ok !== true) throw new Error("detection failed");
                        if (payload.found === true) {
                            setDetection({
                                status: "found",
                                version: typeof payload.version === "string" ? payload.version : null,
                            });
                            const foundBin = typeof payload.bin === "string" ? payload.bin : "";
                            if (requested === "" && foundBin !== "") {
                                // Only fill an empty field, and never overwrite what
                                // the user typed while the probe was in flight.
                                setDraft((current) =>
                                    current.command === "" ? { ...current, command: foundBin } : current,
                                );
                            }
                        } else {
                            setDetection({ status: "missing" });
                        }
                    } catch {
                        if (!cancelled) setDetection({ status: "error" });
                    }
                }, 350);
                return () => {
                    cancelled = true;
                    clearTimeout(timer);
                };
            }, [ready, draft.command, detectNonce]);

            const updateField = (field) => (event) => {
                const value = event.currentTarget.value;
                setNotice(null);
                setDraft((current) => ({ ...current, [field]: value }));
            };
            const updateChecked = (field) => (event) => {
                const value = event.currentTarget.checked;
                setNotice(null);
                setDraft((current) => ({ ...current, [field]: value }));
            };

            const reload = () => {
                const next = form.getSnapshot();
                setSnapshot(next);
                if (next.status === "ready") {
                    const values = valuesFromConfig(next.value);
                    setDraft(draftFromValues(values));
                    setBase({ revision: next.revision, values });
                }
                setNotice(null);
                setDetectNonce((current) => current + 1);
            };

            const save = async () => {
                if (!ready) {
                    setNotice({ tone: "error", text: text.unavailable });
                    return;
                }
                if (!writable) {
                    setNotice({ tone: "error", text: text.notWritable });
                    return;
                }
                let nextValues;
                try {
                    nextValues = parseDraft(draft, text);
                } catch (error) {
                    setNotice({ tone: "error", text: error?.message ?? String(error) });
                    return;
                }
                const ops = changedOperations(nextValues, base.values);
                if (ops.length === 0) {
                    setNotice({ tone: "ok", text: text.nothingChanged });
                    return;
                }
                setBusy(true);
                setNotice(null);
                try {
                    const accepted = await form.mutate(ops, base.revision);
                    if (!alive.current) return;
                    if (!accepted) {
                        setSnapshot(form.getSnapshot());
                        setNotice({ tone: "error", text: text.conflict });
                        return;
                    }
                    const latest = form.getSnapshot();
                    setSnapshot(latest);
                    if (latest.status === "ready") {
                        const values = valuesFromConfig(latest.value);
                        setDraft(draftFromValues(values));
                        setBase({ revision: latest.revision, values });
                    }
                    setNotice({ tone: "ok", text: text.saved });
                } catch (error) {
                    if (!alive.current) return;
                    setNotice({ tone: "error", text: text.saveFailed + (error?.message ?? String(error)) });
                } finally {
                    if (alive.current) setBusy(false);
                }
            };

            return h(
                "section",
                { className: "oam-section" },
                h(
                    "label",
                    { className: "oam-field" },
                    h("span", { className: "oam-label" }, text.commandLabel),
                    h("input", {
                        className: "oam-input",
                        name: "command",
                        type: "text",
                        autoComplete: "off",
                        spellCheck: false,
                        value: draft.command,
                        disabled,
                        placeholder: text.commandPlaceholder,
                        onChange: updateField("command"),
                    }),
                    h("p", { className: "oam-hint" }, text.commandHint),
                    detectionLine(detection, text, draft.command),
                ),
                h(
                    "label",
                    { className: "oam-field" },
                    h("span", { className: "oam-label" }, text.installTimeoutLabel),
                    h("input", {
                        className: "oam-input",
                        name: "installTimeoutMs",
                        type: "number",
                        min: "1",
                        step: "1",
                        inputMode: "numeric",
                        autoComplete: "off",
                        value: draft.installTimeoutMs,
                        disabled,
                        onChange: updateField("installTimeoutMs"),
                    }),
                    h("p", { className: "oam-hint" }, text.installTimeoutHint),
                ),
                h(
                    "label",
                    { className: "oam-field" },
                    h("span", { className: "oam-label" }, text.timeoutLabel),
                    h("input", {
                        className: "oam-input",
                        name: "timeoutMs",
                        type: "number",
                        min: "1",
                        step: "1",
                        inputMode: "numeric",
                        autoComplete: "off",
                        value: draft.timeoutMs,
                        disabled,
                        onChange: updateField("timeoutMs"),
                    }),
                    h("p", { className: "oam-hint" }, text.timeoutHint),
                ),
                h(
                    "div",
                    { className: "oam-field" },
                    h(
                        "label",
                        { className: "oam-check" },
                        h("input", {
                            name: "noVerifySsl",
                            type: "checkbox",
                            checked: draft.noVerifySsl,
                            disabled,
                            onChange: updateChecked("noVerifySsl"),
                        }),
                        h("span", { className: "oam-label" }, text.noVerifySslLabel),
                    ),
                    h("p", { className: "oam-hint" }, text.noVerifySslHint),
                ),
                h(
                    "div",
                    { className: "oam-actions" },
                    h(
                        "button",
                        {
                            className: "oam-btn",
                            type: "button",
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
                            className: "oam-btn",
                            type: "button",
                            "data-variant": "secondary",
                            disabled: busy || !ready,
                            onClick: () => {
                                if (!busy) reload();
                            },
                        },
                        text.reload,
                    ),
                ),
                h("p", { className: "oam-hint" }, text.reloadHint),
                !ready && snapshot.status === "loading" ? h("p", { className: "oam-hint" }, text.loading) : null,
                !ready && snapshot.status === "unavailable"
                    ? h("p", { className: "oam-status", role: "alert", "data-tone": "error" }, text.unavailable)
                    : null,
                ready && snapshot.writable !== true
                    ? h("p", { className: "oam-status", role: "alert", "data-tone": "error" }, text.notWritable)
                    : null,
                notice
                    ? h(
                          "p",
                          { className: "oam-status", role: "status", "data-tone": notice.tone },
                          notice.text,
                      )
                    : null,
            );
        }

        function renderPageSafely(ownerProps, ctx, form) {
            try {
                return SettingsPage(ownerProps, ctx, form);
            } catch (error) {
                try {
                    console.error("omni-article-markdown: settings page crashed", error);
                } catch {
                    /* logging is best effort */
                }
                return h(
                    "section",
                    { className: "oam-section", role: "alert" },
                    h(
                        "p",
                        { className: "oam-status", "data-tone": "error" },
                        `墨探 · 页面渲染失败: ${String(error?.message ?? error)}`,
                    ),
                );
            }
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
