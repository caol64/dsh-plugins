# AGENTS.md — dsh-github-app

本文件只写**本项目独有**的内容。通用规则（pnpm-only、隔离自测、DSH 插件坑位）见上级 [`../AGENTS.md`](../AGENTS.md)，不要在此重复。

## 1. 这个插件做什么

把 GitHub App Installation Token 管理（原 `github_app.py` 的核心能力）封装成 DSH 原生工具 **`github_app_exec`**，并提供 **Settings → GitHub App** 设置页（含配置表单、Git 提交身份与令牌缓存状态）。模型工具只有 `github_app_exec`：token 不进入模型上下文；原 CLI 的 `token` / `status` 不再作为工具暴露。

不注册 skill。设置保存在插件自有目录，不读 `config.env`，不写共享凭据文件。项目同时是新插件的参考模板：Host 薄入口 + `src/` 单一职责模块 + Client 设置页 + 离线测试 + 共享 `dev.sh` 薄壳。

```
index.mjs              Host 薄入口：name / inject / Config；创建 store 与 token manager；注册 github_app_exec；经 connection 挂设置路由
client.js              Client 半：window.__ModuleLoader__ 懒工厂；settings.section 页面（Settings → GitHub App）；只 require("react")
src/config.mjs         字段校验（App ID / Installation ID / App name / API base / 私钥路径 / Git 提交身份）、scope 归一化、读取 store 配置
src/store.mjs          插件自有存储：<DSH_HOME>/storages/dsh-github-app/{config.json,tokens/}，0700/0600，原子写
src/settings.mjs       Host 设置操作 settings / save / clear；视图含非私钥字段与不含 token 的缓存摘要；不读取私钥内容
src/settings-route.mjs 唯一 Host 路由 POST /api/dsh-github-app/settings（exact Fetch route）
src/jwt.mjs            RS256 JWT（node:crypto，无 openssl 子进程）
src/cache.mjs          按作用域缓存的 installation token：键哈希、校验、原子写、自动清理（pruneExpiredTokenCache）、设置页缓存摘要（readTokenCacheStatus）
src/token.mjs          缓存命中/刷新、single-flight、GitHub API 调用与错误映射（只暴露 getToken）
src/exec.mjs           子进程注入 token（GH_TOKEN/GITHUB_TOKEN/GIT_ASKPASS/…）、Git 提交身份、SSH→HTTPS 重写、-m 提示、临时 askpass、截断、进程组取消、清理
src/identity.mjs       解析 Git 提交身份：显式姓名/邮箱，或按 appName 查 /users/<appName>[bot] 生成 bot 默认身份并缓存
src/tool.mjs           github_app_exec 的 VALUE SCHEMA DSL 参数/输出 schema、描述、render 与展示文案
locale/{zh,en}.json    插件列表页 meta.title / meta.description（不进模型上下文）
icon.svg               原创 36×36 密钥图标（不复用 GitHub 商标）
scripts/dev.sh         薄壳：把参数转给仓库根的共享自测脚本 ../scripts/dev.sh
docs/DEVELOPMENT-LOG.md  设计决策与踩坑（改设计前先读）
```

依赖方向单向：`index → {config, store, settings-route, token, exec, identity, tool}`；`settings-route → settings → {config, cache, store}`；`token → {jwt, cache}`；`settings.mjs` / `token.mjs` / `exec.mjs` / `identity.mjs` 均不依赖宿主服务（宿主服务只在 `index.mjs` 通过守卫读取）。

## 2. 命令

```bash
pnpm test                    # 离线单测（固定临时 HOME/DSH_HOME；本地 fetch 替身；真实 React 渲染设置页）
pnpm run check               # 隔离 DSH_HOME 启动 headless 宿主，断言 github_app_exec 已注册
pnpm run check:installed     # 追加校验安装副本文件集
pnpm run dev:boot            # 隔离 dsh web（OS 分配端口、不打开浏览器），人工看设置页
pnpm run dev:dump            # 打印组合后的 profile 树中本项目那一行
pnpm run clean               # 停掉隔离进程并删除 .dev/
```

隔离沙箱在仓库根 `.dev/`（已 gitignore）。自测实现全部在 `../scripts/dev.sh`，本目录 `scripts/dev.sh` 只是薄壳。**新增或改名工具时必须同步 `package.json` 的 `dsh.tools`**，否则 `check` 对着旧名字断言。`pnpm-lock.yaml` 必须提交（release workflow 需要）。

交付到用户 profile（跨工作区写入，需用户授权，之后重启宿主）：

```bash
rm -rf ~/.dsh/profiles/web/node_modules/dsh-github-app   # pnpm 按版本号缓存 file: 拷贝
dsh plugin --profile web add "$HOME/work/projects/dsh-plugins/dsh-github-app"
```

本仓库一仓库多插件，**不要**用 `github:<owner>/<repo>/<subdir>`（pnpm 会把子目录当仓库名）；git 方式必须 `github:caol64/dsh-plugins#path:/dsh-github-app`。

## 3. 本项目专属红线

1. **配置唯一来源是插件 store**：不读 `config.env`，不读 `APP_ID` / `INSTALLATION_ID` / `PRIVATE_KEY_PATH` / `GITHUB_API_BASE` 环境变量；插件配置只保留 `storeDir` / `refreshBufferSeconds` / `apiTimeoutMs` / `execTimeoutMs` / `maxOutputChars`。不要重新引入 config.env 或把凭据塞回 cordis 配置。
2. **`PRIVATE_KEY_PATH` 只保存路径**：`config.json` 只存路径字符串（规范化后的绝对路径）；私钥文件内容永不进入 store、浏览器、日志、错误文案或工具输出。设置保存只 `stat`/`access` 校验文件存在可读。不要“为了方便”把 PEM 内容读进设置页。
3. **存储权限与完整性**：`<DSH_HOME>/storages/dsh-github-app/` 目录 `0700`、`config.json` 与 `tokens/*.json` `0600`，每次写入显式 chmod + 临时文件 + rename；已存在的目录 mode 不认 umask，必须显式设置；损坏/版本不符/字段非法必须报错，不能当“未配置”。`clear` 删除 `config.json` 与 `tokens/`，**不能删用户的私钥文件**。
   - **缓存自动清理**：`pruneExpiredTokenCache()` 负责删除真正过期（`expires_at <= now`）的 `token-*.json`、损坏/非法缓存、mtime 超过 10 分钟的 `.token.*.tmp` 遗留临时文件；仍有效或仅进入 `refreshBufferSeconds`“需刷新”窗口的条目必须保留。清理触发点：`apply` 启动时异步一次、每 30 分钟定时一次（`ctx.effect` 注册清理，timer `unref()`）、设置页读取缓存状态前一次。删除前必须比对 inode/mtime/size，避免与并发刷新竞争；错误只记录日志/摘要，不得包含 token。
4. **Host `inject` 只能有 `tools`**：`i18n`、`workingDirectory`、`effect`、`logger` 经 `ctx.get` 守卫读取；`connection` 用 `ctx.inject(["connection"], …)` 等待，不进 `inject`（headless 无 web carrier 时工具仍要能注册）。Client 半 `inject` 是 `["slots", "locale"]`。
5. **设置页路由契约固定**：`POST /api/dsh-github-app/settings`，`op` 只有 `settings` / `save` / `clear`；返回 `cache-control: no-store`；只传非私钥的设置字段与不含 token 的 `tokenCache` 摘要（作用域、到期/剩余时间、是否有效、错误）；错误映射带稳定 `code` 与安全 `message`。不要改成 RPC/多路由。
6. **Client 半只能 `require` 平台种子**：`client.js` 只 `require("react")`，不得 `require("host"|"locale"|"styles"|...)`；`locale` 是服务（`ctx.locale.getSnapshot()/subscribe()/register()`，没有 `getLocale()`）；样式经 `ctx.effect` 插 `<style>`。注册项必须是 `(ownerProps) => renderPageSafely(ownerProps, ctx)` 返回**元素树**，绝不能返回函数（否则 React 报 “Functions are not valid as a React child” 整页空白）；页面渲染包 try/catch 让错误可见。渲染证明必须用真实 `react` + `react-dom/server`（`test/client-render.test.mjs`）。
7. **`github_app_exec` 安全与非交互**：`command` 是 argv 数组，`spawn` 不经 shell，且以 `detached: true` 让子进程成为进程组组长；token 只通过临时目录（`0700`）里的 `0600` 文件和 `0700` askpass 传给子进程，注入 `GH_TOKEN`/`GITHUB_TOKEN`/`GIT_ASKPASS`/`GIT_ASKPASS_REQUIRE=force`/`GIT_TERMINAL_PROMPT=0`/`GIT_EDITOR=:`/`GIT_SEQUENCE_EDITOR=:`/`GIT_MERGE_AUTOEDIT=no`，追加 `GIT_CONFIG_*` 空 `credential.helper` 及 GitHub SSH→HTTPS `url.<https>/.insteadOf`（仅子进程，按 apiBase host；非 https 不加），并注入 `resolveGitIdentity()` 解析出的 Git 提交身份（显式姓名/邮箱或 App bot 默认值）到 `GIT_AUTHOR_NAME/EMAIL`、`GIT_COMMITTER_NAME/EMAIL`（不改本机 git config）；`finally` 必须清理临时目录；仅 POSIX（Windows 明确报错）；非零退出码作为数据返回不抛错；**命令执行必须有 `execTimeoutMs` 超时**（默认 120000 ms）。abort/timeout 必须向**整个进程组**发 SIGTERM→2s SIGKILL（`process.kill(-child.pid, …)`），并在 SIGKILL 宽限后再加硬兜底定时器强制 settle，不能只等 `close` 事件（git 的编辑器或其他孙进程可能继承 stdout/stderr 管道并永久阻塞 `close`）；分别返回 `AbortError` / 超时错误。
   - **编辑器/缺少消息报错处理**：非零退出且 stderr 匹配 `no tag message?`、`Aborting commit due to empty commit message`、`problem with the editor` 时，`editorHintFor()` 在 stderr 末尾追加“请传入 `-m <message>`”提示。插件不针对任何外部交互式工具做专用逻辑或文档，也不修改用户的 Git 配置；这类工具（或 Git 自身）挂起时只依靠通用超时、进程组终止和硬 settle 兜底。
8. **模型可见的工具只有 `github_app_exec`**：不要再加回返回明文 token 或查询状态的工具；token 只在 `exec` 内部使用。设置页 `tokenCache` 摘要、错误消息、日志、工具输出均不得包含 token 值；私钥内容同样不得出现。App name 只用于默认提交身份解析，不得用于拼接/泄露凭据。
9. **`index.mjs` 保持薄**：业务逻辑放 `src/`；入口抛异常会让插件激活失败。工具 schema 用 VALUE SCHEMA DSL：`required: true` 放属性上、`object` 必须显式 `additionalProperties: true|false`。
10. **不注册 skill**；不新增运行时依赖（宿主 peer 由 `peerDependencies` + `devDependencies` 声明：cordis `^4.2.0`、dsh-agent/dsh-tools `^0.3.0-rc.2 || ^0.4.0-rc.1`、schemastery `^3.20.0`；devDependencies 按 0.4.0-rc.1 验证）。测试页面用 react/react-dom 仅作 devDependency。

## 4. 领域约束

- `engines.dsh` 同时支持 0.3 与 0.4：`^0.3.0-rc.2 || ^0.4.0-rc.1`（覆盖 0.3.0-rc.2..<0.4.0 与 0.4.0-rc.1..<0.5.0；0.4.0-alpha 不在范围内）。DSH 用 `engines.dsh` 作为唯一门禁并静默跳过不匹配的 bundle；升级 DSH 后先读 upgrade guide、对照插件使用的 API，再扩展范围。`DSH_BIN` 可指定旧版 `dsh` 可执行文件做反向验证（例如 0.3.0-rc.2 的 `lib/bin.js`）。
- Token JWT：`alg=RS256`、`iat=now-60`、`exp=now+540`、`iss=appId`；用 `node:crypto` 签名（不调用 openssl）。
- API：`POST {apiBase}/app/installations/{installationId}/access_tokens`，headers 含 `Accept: application/vnd.github+json`、`Authorization: Bearer <jwt>`、`X-GitHub-Api-Version: 2022-11-28`、`User-Agent`、`Content-Type: application/json`；body 只在非空时带 `repositories`（纯仓库名、去重排序）与 `permissions`（键排序）。
- 缓存键：`{ app_id, installation_id, api_base, repositories, permissions }` 规范化 JSON 的 sha256 前 16 位；`expires_at - now > refreshBufferSeconds` 才视为有效；`force` 跳过读取；进程内 single-flight 合并并发刷新（最后一个等待者取消才中止共享请求）。
- HTTP 401/404/422 必须给出对应的可行动提示（错误消息保留 GitHub `message`）；网络/超时错误可行动；响应缺 `token`/`expires_at` 报错。
- 缓存自动清理由 `pruneExpiredTokenCache(tokensDir, { nowMs })` 执行，返回 `{ removed: [{ file, reason }], errors: [{ file, error }] }`（`reason` 为 `expired` / `invalid` / `stale-temp`）；目录不存在返回空结果，不抛错。清理不会删除非 `token-*.json` / `.token.*.tmp` 文件或目录项。
- 设置页 `tokenCache` 摘要由 `readTokenCacheStatus(store.tokensDir, { refreshBufferSeconds, nowMs })` 生成：`entries` 每项含 `file`、`repositories`、`permissions`、`repositorySelection`、`expiresAt`、`fetchedAt`、`remainingSeconds`、`valid`（`remaining_seconds > refreshBufferSeconds` 才算有效）；`errors` 记录损坏缓存文件与错误。`repositories: []` 表示全部已安装仓库，`permissions: {}` 表示 App 默认权限；摘要永不包含 token 值。
- 设置页路由创建时把 `refreshBufferSeconds` 传给 `createSettingsRoute`，保证"需刷新"判定与实际 token 刷新阈值一致。
- 设置页保存的字段：`appId`、`installationId`、`appName`、`privateKeyPath`、`apiBase`、`gitUserName`、`gitUserEmail`；`apiBase` 留空表示默认 `https://api.github.com`；私钥权限过宽时在 `warnings` 中提示 `chmod 600`。
  - `appName`：**保存时必填**，必须是 GitHub App slug（`/^[A-Za-z0-9][A-Za-z0-9._-]*$/u`，不含 `[bot]`）；用于生成默认 Git 提交身份。`parseStoredConfig` 为兼容旧配置允许缺失/为空，视图会 warning 提示补填；不要把它改成解析时硬失败。
  - `gitUserName` / `gitUserEmail` 可选且必须同时为空或同时非空；`gitUserName` 单行、`gitUserEmail` 为单行 `a@b` 形式；两者写入 `config.json`（版本仍为 1）。
- Git 提交身份解析（`src/identity.mjs` 的 `resolveGitIdentity`）：
  1. `gitUserName` + `gitUserEmail` 都非空 → 直接使用（不查 API）；
  2. 都为空且 `appName` 非空 → 默认 bot 身份 `<appName>[bot]` 与 `<bot-user-id>+<appName>[bot]@users.noreply.github.com`；`<bot-user-id>` 通过公开 `GET {apiBase}/users/<appName>[bot]` 解析，在插件进程内 Map 按 apiBase+appName 缓存；查询失败要给出可行动错误并提示可在设置页手动填邮箱；
  3. 都为空且 `appName` 为空（旧配置）→ 返回空 identity，不覆盖本机 Git 配置。
  只在 `github_app_exec` 子进程里通过 `GIT_AUTHOR_*` / `GIT_COMMITTER_*` 注入（`GIT_AUTHOR_*` 覆盖新提交作者，`GIT_COMMITTER_*` 覆盖提交者/tagger）；不修改 `~/.gitconfig`。设置页占位提示随 `appName` 动态变化为 `<app-name>[bot]` / `<bot-user-id>+<app-name>[bot]@users.noreply.github.com`。
- SSH→HTTPS 重写只对 `https` 的 apiBase 生效：默认 `api.github.com` → `github.com`，其他 host 使用 apiBase 的 hostname；重写 `git@<host>:`、`ssh://git@<host>/`、`ssh://git@<host>:22/`。不覆盖 `~/.ssh/config` 别名、非 22 端口或非 GitHub host；只改子进程环境，不写 `.git/config`。

## 5. 改动后同步

- 配置键、路由、工具参数/输出、错误文案、DSH 版本门禁/peer 变化 → 同步更新 `README.md`、`cordis.patch.yml` 注释、`docs/DEVELOPMENT-LOG.md` 与相关测试。
- 修改 `engines.dsh` 或宿主依赖后，至少用当前 `dsh` 与 `DSH_BIN=<旧版 dsh>` 各跑一次 `pnpm run check`；Web 端还要启动隔离 `dsh web` 检查 client 激活与设置路由。
- 新增运行时文件 → 同步 `package.json` 的 `files` 与 `test/manifest.test.mjs` 的 `RUNTIME_FILES`。
- 新的踩坑经验 → 追加到 `docs/DEVELOPMENT-LOG.md` 第 4 节并补一条能复现它的用例。
- 作为模板复制到新插件时：改包名/插件 `name`/patch 行 `id`/`dsh.tools`、替换 `src/` 业务模块与 `client.js` 域名文案、更新 `locale/`/`icon.svg`/README/AGENTS，并重新 `pnpm install` 生成 `pnpm-lock.yaml`。
