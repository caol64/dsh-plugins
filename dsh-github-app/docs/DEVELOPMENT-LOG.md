# 开发记录：dsh-github-app

本插件复刻仓库外的 `github_app.py`（GitHub App Installation Token 管理与 `gh`/`git` 命令包装），按 DSH 插件约定重写为 Node ESM。目标是功能对等、零运行时依赖，并作为本仓库后续新插件的模板。

---

## 1. 背景与目标

原脚本 `github_app.py` 提供三个子命令：

- `token`：签发短时效 Installation Token，支持按仓库与权限收窄、按作用域缓存、强制刷新；
- `status`：查看配置与缓存状态，不输出明文 token；
- `exec`：把 token 注入 `GH_TOKEN` / `GITHUB_TOKEN` / 临时 `GIT_ASKPASS` 等环境变量后执行命令，不修改 `~/.gitconfig`。

在 DSH 中初版映射为三个原生工具（`github_app_token`、`github_app_status`、`github_app_exec`）。评审后认为模型只需要 `github_app_exec`：token 只在子进程内部使用更安全、更少工具选择歧义；`token` 子命令不再暴露，`status` 信息移到 Settings → GitHub App 设置页（配置表单 + 令牌缓存摘要）。因此当前模型工具只有 `github_app_exec`。

## 2. 模块职责

每个文件只有一个理由存在：

- `index.mjs`：Host 薄入口。声明 `name="github-app"`、`inject=["tools"]`、`Config`（Schemastery），创建 store/token manager，注册 `github_app_exec`，经 `ctx.inject(["connection"], ...)` 挂设置路由。可选服务（`i18n`、`logger`、`workingDirectory`、`effect`）通过 `ctx.get` 守卫读取。
- `client.js`：Client 半。`window.__ModuleLoader__.load({ id: "dsh-github-app", factory(require) { ... } })`，只 `require("react")`；`inject: ["slots", "locale"]`；注册 `settings.section`（id `github-app`，order 30）。
- `src/config.mjs`：字段校验与归一化（App ID / Installation ID / API base / 私钥路径）、仓库/权限 scope 归一化、从 store 加载配置。
- `src/store.mjs`：插件自有存储（`<DSH_HOME>/storages/dsh-github-app/`），`config.json` 与 `tokens/`，0700/0600、原子写。
- `src/settings.mjs`、`src/settings-route.mjs`：设置操作（settings/save/clear）与唯一 exact Fetch 路由。
- `src/jwt.mjs`：RS256 JWT 签发（`node:crypto`）。
- `src/cache.mjs`：作用域缓存文件路径、条目校验、有效期判断、原子写。
- `src/token.mjs`：缓存命中/刷新、single-flight、GitHub API 请求与错误映射；只暴露 `getToken`。
- `src/tool.mjs`：`github_app_exec` 的参数/输出 schema、描述与 render。
- `src/exec.mjs`：带 token 环境的子进程执行、askpass 临时文件、输出截断、取消、清理。
- `src/tool.mjs`：`github_app_exec` 的 VALUE SCHEMA DSL 参数/输出 schema、描述、render 与展示文案。

依赖方向单向：`index → {config, store, settings-route, token, exec, tool}`；`settings-route → settings → config/store`；`token → {jwt, cache}`。设置、token、exec 模块本身不读宿主服务。

## 3. 关键设计决策

### 3.1 设置页 + 插件自有存储，取代 `config.env`

- 用户要求：不再使用 `config.env`；新增设置页/凭据存储；`PRIVATE_KEY_PATH` 仍只保存路径；与 `dsh-zhihu-global-search` 一样把凭据数据放在插件自己的目录内。
- 因此 `APP_ID`、`INSTALLATION_ID`、`PRIVATE_KEY_PATH`、`GITHUB_API_BASE` 统一由 **Settings → GitHub App** 编辑，存于 `<DSH_HOME>/storages/dsh-github-app/config.json`。
- **不读取四者的环境变量**，也不读取 `config.env`；设置页是唯一配置来源（`DSH_HOME` 只用于定位默认存储根）。这避免半隐藏的配置覆盖，让设置页反映真实生效值。
- `PRIVATE_KEY_PATH` 只保存路径字符串（保存时展开 `~` 并规范化为绝对路径）。私钥文件内容永不进入 `config.json`、浏览器路由、日志或工具输出；保存时只做 `stat`/`access` 检查（存在、可读、普通文件）。权限过宽会在视图 `warnings` 中提示 `chmod 600`，不阻止保存。
- 清除设置时删除 `config.json` 与 `tokens/`（让缓存的安装令牌一并失效），但**不删除用户的私钥文件**。

### 3.2 存储目录与权限

- 目录：`<DSH_HOME>/storages/dsh-github-app/`；`DSH_HOME` 缺省时 `~/.dsh`；`storeDir` 插件配置可覆盖整个目录（测试/多实例）。
- `config.json`：`0600`，原子写（同目录临时文件 `wx` + `chmod 0600` + `rename` + 失败清理临时文件）。
- `tokens/token-<hash>.json`：`0600`，`tokens/` 目录 `0700`。
- 写入前 `mkdir(..., mode: 0700)` 后**显式 chmod**：`mkdir` 的 mode 受 umask 影响，且对已存在目录不生效。
- 文件缺失 = 未配置；损坏 JSON、非对象、版本不符、字段非法 = **错误**，由 `loadAppConfig` 附加可行动提示（Settings → GitHub App），不能静默当成未配置。

### 3.3 设置页：Host 路由 + Client 半

- Host 路由固定 `POST /api/dsh-github-app/settings`，body `{ op: "settings" | "save" | "clear", value? }`，响应带 `cache-control: no-store`；`save` 的 `value` 为 `{ appId, installationId, privateKeyPath, apiBase }`。
- 校验错误返回 `400`（`code: "invalid-settings"`），存储 I/O 错误 `500`（`store-failed`），无存储 `503`（`store-unavailable`），解析错误 `400`（`bad-request`）。
- 设置视图返回非私钥字段（App ID、Installation ID、私钥路径、API Base）供页面回填，以及 `location`、`warnings`、`failed/error`。**私钥内容与 token 永不经过路由**。
- 路由通过 `ctx.inject(["connection"], ...)` 在 web carrier 上挂载；`connection` 不进 `inject`，所以 headless 宿主仍能激活插件并注册工具。
- Client 半遵循 `dsh-zhihu-global-search` 踩坑总结：只 `require("react")` 平台种子；`ctx.locale` 是服务（`getSnapshot()/subscribe()/register()`，没有 `getLocale()`）；样式用 `ctx.effect` 插入 `<style>`；注册 `settings.section` 的条目必须是 `(ownerProps) => renderPageSafely(ownerProps, ctx)` 返回**元素树**（返回函数会整页空白）；页面渲染包 try/catch 显示错误；可见文案走 locale（zh-CN + en）。
- 测试用仅解析平台种子的 `require` 加载 factory，再用真实 `react` + `react-dom/server` 渲染断言，防止“注册成功但页面空白”。

### 3.4 RS256 JWT：`node:crypto` 取代 `openssl`

- 原 Python 脚本调用 `openssl dgst -sha256 -sign`；Node 内置 `crypto.createSign("RSA-SHA256")` 等价且不需要外部二进制，保持零运行时依赖。
- JWT claims 与原脚本一致：header `{alg: "RS256", typ: "JWT"}`，payload `iat=now-60`、`exp=now+540`、`iss=appId`；`Buffer.toString("base64url")` 生成无 padding 的 base64url。
- 私钥读取/签名失败信息带路径与原因，不含私钥内容。

### 3.5 单个工具与描述

- 初版把三个子命令 1:1 映射为三个工具；后来收敛为只保留 `github_app_exec`：
  - `github_app_token` 会把明文 token 放进会话记录，而 `gh`/`git`/`curl`/`gh api` 都可以在 `exec` 的子进程环境里使用 token，没有必须让模型持有原始 token 的场景；
  - `github_app_status` 的诊断信息改为设置页的 `tokenCache` 摘要和提示，模型不需要在每次执行前额外查询；
  - 工具列表更短、选择歧义更少，并且从设计上保证 token 不进入模型上下文。
- `github_app_exec` 返回 `{ exit_code, stdout, stderr, truncated }`，非零退出码作为数据返回而不是工具错误；token 只通过临时文件注入子进程环境。
- 参数使用 VALUE SCHEMA DSL：属性级 `required: true`、对象节点显式 `additionalProperties`；`permissions` 用对象 map（`additionalProperties: true`，级别由核心校验 read/write/admin）。
- 描述保持精简：能干什么 / 何时用它 / 怎么调，不冗长重复。
- `github_app_exec` 含 `execTimeoutMs`（默认 120000 ms）超时，防止 `git` 等命令等待网络/凭据时挂住。

### 3.6 Token 流程与缓存

- 缓存键字段：`app_id`、`installation_id`、`api_base`、`repositories`、`permissions` 规范化 JSON 的 SHA-256 前 16 位；文件 `token-<hash>.json`。
- 有效期：`remaining_seconds > refreshBufferSeconds`（默认 300）；否则视为需刷新；`force` 跳过读取。
- 缓存损坏：token 流程忽略并重新获取；设置页缓存摘要把损坏文件放进 `tokenCache.errors` 显示。
- 写缓存失败只通过 logger 告警，不阻塞 token 返回。
- 进程内 single-flight：同一缓存键的并发刷新共享一个请求；按等待者计数，最后一个等待者取消才中止共享请求；单个调用者取消会立即以 `AbortError` 返回。
- HTTP 请求 headers：`Accept: application/vnd.github+json`、`Authorization: Bearer <jwt>`、`X-GitHub-Api-Version: 2022-11-28`、`User-Agent`、`Content-Type: application/json`；body 仅在非空时携带 `repositories`（传给 API 的纯仓库名，去重排序）与 `permissions`（键排序）。401/404/422 保留 GitHub `message` 并附对应提示。

### 3.7 `github_app_exec` 环境注入

- `command` 为 argv 数组（`spawn(argv[0], argv.slice(1))`，`shell: false`），模型需要 shell 功能时显式传 `["bash","-lc","..."]`。
- 临时目录 `mkdtemp` 后显式 chmod `0700`；`token` 文件 `0600`；`askpass.sh` `0700`（POSIX shell 分支从 `$GITHUB_APP_TOKEN_FILE` 读取 token）。
- 子环境继承 `process.env`，注入 `GH_TOKEN`、`GITHUB_TOKEN`、`GIT_ASKPASS`、`GIT_ASKPASS_REQUIRE=force`、`GIT_TERMINAL_PROMPT=0`、`GITHUB_APP_TOKEN_FILE`，并追加 `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n=credential.helper`/`GIT_CONFIG_VALUE_n=""` 屏蔽既有 credential helper。
- 非交互编辑器：注入 `GIT_EDITOR=:`、`GIT_SEQUENCE_EDITOR=:`、`GIT_MERGE_AUTOEDIT=no`，优先级高于 `core.editor` / `VISUAL` / `EDITOR`；需要消息的 `commit`/annotated `tag` 必须带 `-m`，否则 Git 立即报错而不是打开编辑器等待。插件不修改用户的 Git 配置。若 stderr 出现 `no tag message?` / `Aborting commit due to empty commit message` / `problem with the editor` 等编辑器/空消息错误，`editorHintFor()` 会在 stderr 末尾追加“请使用 `-m <message>`”的提示。插件不针对任何外部交互式工具做专用处理；这类工具引起的挂起由通用超时与进程组终止机制兜底。
- stdout/stderr 分别按 `maxOutputChars` 保留尾部并置 `truncated`（使用 `StringDecoder` 避免 UTF-8 多字节被切断）；取消时 SIGTERM，2 秒后 SIGKILL，最终抛 `AbortError`；`finally` 始终删除临时目录。
- 命令执行超时由 `execTimeoutMs`（默认 120000 ms）控制。子进程以 `detached: true` 启动成为进程组组长，abort/timeout 用 `process.kill(-child.pid, …)` 向整个进程组发 SIGTERM，2 秒后 SIGKILL（覆盖 git 启动的编辑器或其他孙进程）。另设硬兜底定时器：SIGKILL 宽限后再等 250 ms 即强制 settle，并销毁 stdout/stderr 读流、`child.unref()`，不依赖 `close` 事件；这样即使有孙进程继承管道不放，工具也会在限定时间内报超时/AbortError 并清理临时目录。超时错误带命令与配置键名（提示在 `cordis.patch.yml` 调大 `execTimeoutMs`）。
- 仅 POSIX 支持（macOS/Linux）；Windows 明确报错。`cwd` 默认取可选的 `workingDirectory` 服务解析出的会话工作目录，失败退回 `process.cwd()`；传入相对 `cwd` 按基准目录解析。
- `github_app_exec` 的 `force` 会跳过有效缓存。

### 3.8 设置页的令牌缓存摘要

- `src/cache.mjs` 增加 `readTokenCacheStatus(tokensDir, { refreshBufferSeconds, nowMs })`：扫描 `tokens/token-*.json`，返回 `{ directory, entries, errors }`。每个 entry 只含 `file`、`repositories`、`permissions`、`repositorySelection`、`expiresAt`、`fetchedAt`、`remainingSeconds`、`valid`；**不包含 token**。损坏文件进入 `errors`。
- `createSettingsOperations({ store, refreshBufferSeconds, now })` 把该摘要作为 `tokenCache` 加入 `settings` / `save` / `clear` 的视图；`createSettingsRoute` 与 `index.mjs` 把 `config.refreshBufferSeconds` 透传下去，使页面“需刷新”的判定与实际 token 刷新阈值一致。
- `client.js` 在设置表单下方渲染“令牌缓存”区：每条列出有效性徽标、仓库范围、权限范围、到期时间、剩余时间；损坏缓存显示错误；提供“刷新状态”按钮（只重新读取 settings，不覆盖正在编辑的草稿）。文案 zh-CN / en 均有。
- 旧 `tokenManager.status()` 已删除，避免内部保留一条会返回 status 的模型工具路径；缓存摘要只服务设置页。
- 任何时刻缓存摘要、页面、错误和日志都不得包含 token 值；测试断言 `JSON.stringify(summary)` 与设置视图不包含缓存中的 token。

### 3.9 令牌缓存自动清理

- 背景：缓存文件只在同一作用域重新签发时覆盖；旧的仓库/权限 scope 以及修改 App 配置前的 scope 会一直留在 `tokens/` 直到过期，而原实现没有删除逻辑（`clear` 还会把配置一起清掉），导致过期 token 文件长期堆积。
- 对比过“缓存放系统临时目录、交给 OS 清理”的方案，未采用：macOS/Linux 的临时目录清理时机不可控，tmpfs 重启即丢缓存，卸载/清除语义和 `DSH_HOME` 隔离也会变弱，且现有 `tokens/` 历史文件仍需清理。最终保留插件自有存储 + 自动清理。
- `pruneExpiredTokenCache(tokensDir, { nowMs })` 在 `src/cache.mjs`：
  - 删除 `expires_at <= now` 的 `token-*.json`；
  - 删除无法解析/结构非法的缓存文件（本来不可复用，下次会重新签发）；
  - 删除 mtime 超过 10 分钟的 `.token.*.tmp`（`writeCacheEntry` 的原子写临时文件，进程崩溃时可能遗留）；
  - 保留仍有效的条目和仅进入 `refreshBufferSeconds`“需刷新”窗口的条目；非缓存命名文件/目录不动。
  - 返回 `{ removed: [{ file, reason }], errors: [{ file, error }] }`；目录不存在返回空结果；不抛异常，错误可被上层记日志。
- 并发安全：读取文件前先 `stat`，删除前再次 `stat` 比对 inode/mtime/size；期间被并发刷新替换的新文件会跳过。原子写用随机临时文件 + rename，因此新文件 inode 不同。
- 触发点：`apply` 启动时异步执行一次（不阻塞激活，错误 `logger.warn`）；`ctx.effect` 注册每 30 分钟定时器（`unref()`，卸载时 clearInterval）；设置页读取缓存摘要前执行一次（`settings.mjs` 的 `tokenCache()`），保证页面看到清理后的列表。
- 不新增配置键；30 分钟是固定间隔。需要立即清理可重启或刷新设置页。
- 测试：`test/cache-prune.test.mjs`（过期/损坏/临时文件删除、需刷新与有效保留、无关文件/目录保留、目录缺失、非目录错误）；`test/settings.test.mjs`（读取视图前清掉过期和损坏文件）；`test/plugin.test.mjs`（apply 启动清理）。

### 3.10 版本门禁与依赖

- 最初在 `0.3.0-rc.2` 上开发时 `engines.dsh` 为 `^0.3.0-rc.2`；升级到 `0.4.0-rc.1` 后改为 `^0.3.0-rc.2 || ^0.4.0-rc.1`（覆盖 0.3.0-rc.2..<0.4.0 与 0.4.0-rc.1..<0.5.0；0.4.0-alpha 不在范围内）。DSH 以此作为唯一兼容门禁；不匹配时 bundle 会被跳过。
- Host 使用 `@deepseek-ai/dsh-tools` 的 `defineTool` 与 `@deepseek-ai/schemastery` 的 `Config`；peer 声明为 cordis `^4.2.0`、dsh-agent/dsh-tools `^0.3.0-rc.2 || ^0.4.0-rc.1`、schemastery `^3.20.0`。devDependencies 固定到 `0.4.0-rc.1`（cordis 4.3.0、schemastery 3.21.0）跑单测。`react`/`react-dom` 仅 devDependencies 供渲染测试。
- 无运行时 `dependencies`。

### 3.11 测试隔离

- `pnpm test` 脚本把 `HOME` 与 `DSH_HOME` 都指向临时目录并在退出时清理，避免默认 store 路径读/写真实用户目录。
- 全部离线：API 请求用注入的 `fetch` 替身；RSA 密钥在测试运行时用 `generateKeyPairSync` 生成到临时目录；设置页用真实 React 渲染；插件入口用会拒绝未注入服务的 Proxy 假 ctx。
- 自测薄壳 `scripts/dev.sh` 转给仓库根共享 `../scripts/dev.sh`；`check` 读取 `package.json` 的 `dsh.tools` 断言 `github_app_exec` 在真实隔离 headless 宿主中注册。

### 3.12 App name、Git 提交身份与 SSH→HTTPS 重写

- 背景：本机已登录 `git` / `gh` 时，`github_app_exec` 的 token 只影响 HTTPS/API 认证；SSH remote 走本机 SSH Key，commit author/committer 来自 `user.name` / `user.email`，因此本机提交看起来仍是用户身份。服务器无登录、remote 走 HTTPS 且身份配置不同，才显示 App 身份。
- **App name（必填）**：设置页新增 `appName`（GitHub App slug，不含 `[bot]`），保存时必填；格式限制为字母、数字、点、下划线、连字符。为兼容升级前配置，读取旧 `config.json` 时允许缺失并按空字符串处理，设置视图会给出“请补填 App name”的 warning；保存时必须填写。
- **默认 Git 提交身份**：`src/identity.mjs` 的 `resolveGitIdentity()` 按优先级解析：
  1. 设置页显式填写了 `gitUserName` + `gitUserEmail` → 直接使用（不查 API）；
  2. 两者留空且 `appName` 非空 → 默认 `<appName>[bot]` 与 `<bot-user-id>+<appName>[bot]@users.noreply.github.com`；`<bot-user-id>` 通过公开 `GET {apiBase}/users/<appName>[bot]` 查询（`fetchBotUserId`），并在插件进程内按 `apiBase + appName` 缓存；查询失败会给出可行动错误并提示手动填写邮箱；
  3. 两者留空且 `appName` 为空（旧配置）→ 返回空 identity，沿用本机 Git 配置。
  `github_app_exec` 子进程注入 `GIT_AUTHOR_NAME/EMAIL`、`GIT_COMMITTER_NAME/EMAIL`，不改 `~/.gitconfig`。
- **SSH→HTTPS 自动重写**：`buildChildEnv()` 根据 `apiBase`（仅 `https`）生成 `url.https://<webHost>/.insteadOf` 的 `GIT_CONFIG_*` 条目，覆盖 `git@<host>:`、`ssh://git@<host>/`、`ssh://git@<host>:22/`；默认 api.github.com → github.com，GHE 用 apiBase 的 hostname。只作用于子进程环境，不修改仓库 remote / `.git/config`，因此用户手动 SSH 操作不受影响。
- 设置页/Client：新增 `App name` 必填输入框与两个可选 Git 身份输入框；身份输入框占位提示随 `appName` 动态变为 `<app-name>[bot]` 与 `<bot-user-id>+<app-name>[bot]@users.noreply.github.com`；`normalizeSettingsInput` 要求 appName、校验身份成对与邮箱格式；`parseStoredConfig` 允许旧配置缺少 appName。
- 测试：`identity.test.mjs`（显式优先、默认 bot 解析与缓存、旧配置不覆盖、404/畸形/网络错误）；`config`（appName 必填/slug 格式、旧 config 缺省为空、身份成对校验）；`settings`（appName 保存/回填、遗留配置 warning）；`exec`（identity 注入、SSH URL 子 git 重写、GHE/http 行为）；`plugin`（显式 identity 与自动 bot identity 传递、查询缓存）；`client-render`（App name 字段、动态占位与身份输入框）。

### 3.13 DSH 0.4.0-rc.1 适配

- 升级后首次 `check` 报 `Plugin dsh-github-app@0.1.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"^0.3.0-rc.2"}`；这是版本门禁，不是运行时 API 失败。
- 对照当前安装的 `0.4.0-rc.1` upgrade-guide（`v0.3.0-rc.2` 至 `v0.4.0-alpha.3`）及实际依赖接口：`defineTool` 参数/输出 DSL、`ctx.tools.register`、exact Fetch 路由 `connection.fetch.register`、`settings.section` slot、`window.__ModuleLoader__.load({ id, factory })` lazy-CJS 注册、`ctx.locale` 的 `getSnapshot/subscribe/register`、`ctx.workingDirectory.ensure`、`ctx.get/inject/effect` 均保留兼容；插件没有使用 upgrade guide 列出的被移除面。
- 版本声明改为 `engines.dsh: "^0.3.0-rc.2 || ^0.4.0-rc.1"`；peer 范围改为 cordis `^4.2.0`、dsh-agent/dsh-tools `^0.3.0-rc.2 || ^0.4.0-rc.1`、schemastery `^3.20.0`；devDependencies 升级到 0.4.0-rc.1（Cordis 4.3.0、schemastery 3.21.0）并更新 lockfile。
- 0.4 的 `ToolCallKind` 仍是 `read/edit/delete/move/search/execute/fetch/other`；原先 `presentCall` 返回的 `kind: "github"` 并不是合法值，这次改为 `kind: "execute"`（同时兼容 0.3/0.4），并补了断言。
- 0.4 新增的 Tool `host` 模式未改变插件默认：`github_app_exec` 运行在本地宿主进程，不使用远程 execution host；这是符合插件本地私钥/store 设计的选择。
- 验证：`pnpm test` 93/93（0.4 devDeps）；`DSH_BIN=<0.4.0-rc.1>` 与 `DSH_BIN=<0.3.0-rc.2>` 的 headless `check`/`check:installed` 均通过；两个版本的真实 Web 宿主都通过无头 Chromium 打开 Settings → GitHub App 并断言全部表单字段/缓存区可见；0.4 下 `POST /api/dsh-github-app/settings` 返回 200。

## 4. 踩坑记录

### 4.1 设置页需要回填“非秘密”字段，但不能回填私钥

- 与 `dsh-zhihu-global-search` 不同：知乎的 Access Secret 是秘密，页面永不回显；本插件的 App ID / Installation ID / 私钥路径 / API Base 需要用户核对和修改，因此视图返回这些字段，但私钥文件**内容**永不读取/返回。实现中把 `inspectPrivateKeyFile` 限制为 `stat`/`access`，测试断言保存后的视图和 `config.json` 不含 PEM 内容。
- 最初在 `inspectPrivateKeyFile` 只判断 `ENOENT`，当路径经过一个文件（如 `key.pem/missing`）时 `stat` 返回 `ENOTDIR`，错误文案变成“无法读取私钥文件信息”。改为把 `ENOENT`/`ENOTDIR` 都归类为“私钥文件不存在”。

### 4.2 single-flight 的取消语义

- 仅用共享 `fetch` 信号会让先取消的调用者一直等到共享请求结束。实现改为每个调用者用 `Promise.race([flight.promise, abortPromise])`，取消立即抛 `AbortError`；共享请求只在最后一个等待者取消时 abort。

### 4.3 Schemastery `Config` 不拒绝未知键

- 实测 `Schema.object({...})` 会保留未知键（如多传一个 `apiToken`）。因此在 `index.mjs` 的 `apply` 里额外检查未知 config key 并抛错，确保配置错误响亮，也防止误把密钥字段塞进配置。

### 4.4 设置路由/存储问题的历史经验（来自 zhihu 插件）

- 不要把 `connection` 放进 Host `inject`，否则 headless 无法激活；用 `ctx.inject(["connection"], ...)`。
- 可选服务读取要用 `ctx.get(key)`；直接 `ctx[key]` 在真实 Cordis 上对未注入服务会抛 “cannot get property without inject”，导致可选能力永远读不到。
- Client 的 `locale` 是服务不是模块；`require("locale")` 会让整个 client 条目失败。`slot` 组件返回函数会整页空白；必须返回元素树并在 try/catch 中渲染可见错误。
- 设置操作不应依赖宿主凭据服务：直接读写插件自有 store，测试用真实临时目录。

### 4.5 DSH 0.3 的 tools 查询 API 变了

- 共享自测探针 `../scripts/dev.sh` 原来在 `agent/pre-step` 调用 `ctx.tools.definitions()`；在当前 `0.3.0-rc.2` 宿主上该函数已不存在（报 `ctx.tools.definitions is not a function`）。已改为优先 `ctx.tools.getAll()`，旧版回退 `ctx.tools.definitions()`；`check` 才真正验证到 `github_app_exec` 注册。

### 4.6 超时 timer 触发了但工具永远不返回

- 现场：`git tag` 卡在编辑器；给 `github_app_exec` 加了 `execTimeoutMs` 后，调用方反馈过了 2 分钟仍永久卡住，而不是返回超时错误。
- 根因：旧实现只对直接子进程 `child.kill("SIGTERM"/"SIGKILL")`；`git` 打开编辑器（vim 等）后，编辑器是孙进程且继承了 `git` 的 stdout/stderr 管道。杀掉 `git` 后编辑器仍存活并持有管道写端，Node 的 `child` 只发 `exit` 不发 `close`；Promise 只在 `close` 里 settle，于是 timer 触发了也永远不会 reject/resolve。若调用方安装的还是加超时之前的旧副本，则更直接：根本没有超时。
- 修复：
  1. `spawn(..., { detached: true })` 让子进程成为进程组组长，终止时用负 PID 杀掉整个进程组（git 及其启动的编辑器/其他子进程）；
  2. SIGKILL 后再设硬兜底定时器（2s + 250ms）强制 settle，并销毁管道读流/`unref` 子进程，不再只等 `close`；
  3. 同时注入 `GIT_EDITOR=:` 等环境变量，从源头避免进入编辑器（详见 3.7）。
- 测试：`test/exec.test.mjs` 覆盖“孙进程继承 stdio 管道”和“detached 孙进程逃出进程组但仍持有 stdio 管道”两种场景：前者约 110 ms 由进程组终止结束，后者约 2.36 s（2 s SIGKILL 宽限 + 250 ms 硬 settle）强制返回超时错误；旧实现会永久挂住。另断言子环境里的 `GIT_EDITOR`/`GIT_SEQUENCE_EDITOR`/`GIT_MERGE_AUTOEDIT`。
- 教训：子进程超时不能只 `kill(pid)` 后等 `close`；必须处理进程树 + 管道继承 + 硬 settle。以后修改 `exec.mjs` 时保留这个用例。

### 4.7 认证身份与提交身份是两件事

- `github_app_exec` 的 token 只改变 HTTPS/API 认证身份；SSH remote 本来就不看 token，commit 的 author/committer 也不看 token。只注入 token 不能让本机提交变成 App 身份：需要 (1) HTTPS 或自动重写 SSH URL，(2) 配置/传入 Git 提交身份。
- 插件不处理外部交互式工具，也不应为其添加专用逻辑或文档；这些工具（或 Git 自身）可能因等待输入而挂起，统一由通用的超时、进程组终止与硬 settle 兜底（见 4.6）。测试只验证通用挂起行为，不依赖任何具体外部工具。

### 4.8 自动清理不要误删刚刷新的缓存

- 清理和 token 刷新可能并发：清理读到旧文件后，刷新可能已用 `rename` 原子写入新文件。直接用旧内容判断后 `rm` 会把新 token 删掉。实现选择“读前 `stat`、删前按 inode/mtime/size 复检”，变化就跳过；加上清理发生在启动/定时/设置页，进一步降低竞争概率。测试覆盖了正常清理，但并发替换分支靠代码审查与上述约束保证；若以后改成高频清理，建议加文件锁或让 `writeCacheEntry` 与 prune 共享同一 in-flight 序列化。

## 5. 验证记录

- `pnpm test`：93 个离线单测全部通过（涵盖 identity、config、store、settings（含缓存摘要、读取前清理、appName 必填与遗留配置 warning）、settings-route、jwt、cache、token、exec（含命令超时、孙进程与 detached 进程占管道、非交互编辑器环境、SSH→HTTPS 重写与 `-m` 提示）、plugin（含启动清理、显式/自动 bot identity 与缓存）、manifest、client 渲染（含缓存 UI、App name 与动态占位））。
- `pnpm run check` / `check:installed`：分别用真实 headless 宿主 **DSH 0.4.0-rc.1** 与 **DSH 0.3.0-rc.2**（`DSH_BIN` 指向旧版 `lib/bin.js`）验证，`github_app_exec` 均注册成功、安装副本文件集一致。
- 真实 Web 宿主验证：0.4.0-rc.1 的启动图包含 `dsh-github-app` client，`POST /api/dsh-github-app/settings` 返回 200；用无头 Chromium 分别打开 0.4.0-rc.1 与 0.3.0-rc.2 的 Settings → GitHub App，均渲染出全部表单字段、保存/清除/刷新按钮与令牌缓存区，无 slot 渲染错误。
- `pnpm run check:installed`：安装副本与源码一致、不含 test 资产。
- `pnpm pack`：打包清单包含 `index.mjs`、`client.js`、`src/`（10 个模块，含 `identity.mjs`）、`locale/*.json`、`icon.svg`、`cordis.patch.yml`、`README.md`、`LICENSE`，不含 test/docs/scripts。
- 隔离 `dsh web --no-open --port 0` 启动成功（无 client 条目激活失败）；设置路由需要宿主认证，未做真实浏览器交互测试。
- 未做真实 GitHub API 调用（需用户提供 App 配置）与真实 Web UI 点击验证；交付后需在宿主的 Settings → GitHub App 页面确认设置页渲染，并重启宿主使新代码加载。

## 6. 已知限制

- `github_app_exec` 仅 POSIX（macOS/Linux）；Windows 不支持 `GIT_ASKPASS` shell 脚本。
- `github_app_exec` 是非交互环境：不打开编辑器；缺少 commit/tag 消息时快速失败并提示使用 `-m`。插件不管理外部交互式工具或口令输入；若子进程或其子进程挂起，由 `execTimeoutMs`、进程组终止和硬 settle 兜底。
- SSH→HTTPS 重写只覆盖配置的 GitHub HTTPS API host 的标准 SSH URL（`git@host:`、`ssh://git@host/`、`ssh://git@host:22/`）；`~/.ssh/config` 别名、自定义 SSH 端口和非 HTTPS apiBase 不在范围内。插件不会修改本机全局 Git 配置。
- 默认 Git bot 身份在首次执行时通过公开 API 查询 `/users/<appName>[bot]`，结果仅缓存在进程内；App name 必须是 GitHub App slug（不是显示名称/App ID）。查询失败（离线、限流、GHE 不公开该端点等）时命令会报错，此时可在设置页显式填写 Git 提交身份邮箱（或稍后重试）。GitHub Enterprise 环境下若 bot 用户查询不可用，需要手动填写身份。
- 设置页只编辑本机路径；私钥文件必须由用户自行放在本机并限制权限；同用户下的代理仍可能直接读取该文件（与原脚本相同的安全边界）。
- 不提供跨用户 broker/物理隔离；需要强隔离时按原脚本 README 的 `gh-broker` + `sudo` 方案在插件外部署。
- 模型工具只保留 `github_app_exec`，不提供原始 token / status 查询工具；token 只在子进程内部使用。
