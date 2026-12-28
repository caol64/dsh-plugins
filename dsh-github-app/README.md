# dsh-github-app

DeepSeek Harness 插件：为代理按需签发**短时效、按仓库和权限收窄**的 GitHub App Installation Token，并在注入了令牌的环境中执行 `gh` / `git` 命令。同时提供一个设置页填写 GitHub App 配置。

本插件复刻本地 `github_app.py` 脚本的核心能力（签发短时效、按仓库与权限收窄的 Installation Token 并执行命令），改用 Node ESM 重写，零运行时依赖，并遵循 DSH 的插件、工具、设置页与存储约定。它同时作为本仓库新插件的**参考模板**：Host 薄入口 + 单一职责的 `src/` 模块 + Client 设置页 + 离线测试 + 隔离自测薄壳。

## 功能

- **一个原生工具**（不注册 skill）：`github_app_exec`——在注入令牌的环境中执行命令（`gh` / `git` 等），token 不进入对话与会话记录。原 CLI 的 `token` / `status` 子命令不再作为模型工具暴露：原始 token 由 `exec` 内部使用；缓存状态放进设置页。
- **设置页**（Settings → GitHub App）：填写 App ID、**App name（GitHub App slug，必填）**、Installation ID、私钥**文件路径**、API Base URL，以及可选的 **Git 提交身份**（姓名/邮箱），保存后下一次工具调用立即生效；同时显示**令牌缓存状态**（每个作用域的仓库/权限、到期时间、剩余时间、是否有效、缓存目录），可点击刷新；**永不显示 token**。
- **App bot 默认 Git 提交身份**：`App name` 必填（GitHub App 的 slug，例如 `my-app`）。Git 提交身份姓名/邮箱留空时，`github_app_exec` 默认使用：
  - 姓名：`<app-name>[bot]`
  - 邮箱：`<bot-user-id>+<app-name>[bot]@users.noreply.github.com`

  `<bot-user-id>`（GitHub 上的 bot 用户数字 ID，不是 App ID）在首次执行时通过 `GET {apiBase}/users/<app-name>[bot]` 解析并缓存在进程内；也可在设置页填写姓名+邮箱覆盖默认值。只对 `github_app_exec` 内执行的 `commit` / annotated `tag` 注入 `GIT_AUTHOR_*` / `GIT_COMMITTER_*`，**不会修改** `~/.gitconfig`。
- **SSH remote 自动 HTTPS 重写**：`github_app_exec` 只对子进程注入 `url.https://<host>/.insteadOf`，把 `git@github.com:` / `ssh://git@github.com/` 等 GitHub SSH URL 自动改写为 HTTPS，由 `GIT_ASKPASS` 提供 App token；不修改仓库 `.git/config`，你手动使用 SSH 时不受影响。
- **插件自有存储**（不写 `config.env`、不写共享的 `~/.dsh/.credentials.yaml`）：
  - `<DSH_HOME>/storages/dsh-github-app/config.json`（设置，`0600`）
  - `<DSH_HOME>/storages/dsh-github-app/tokens/token-<hash>.json`（按作用域缓存的安装令牌，`0600`）
  - 目录 `0700`；原子写（临时文件 + rename）；损坏/版本不符视为**错误**，不会当成“未配置”。
- **令牌缓存自动清理**：启动时异步清理一次、运行期间每 30 分钟清理一次、打开/刷新设置页读取缓存状态前再清理一次。删除已过期（`expires_at <= now`）的 `token-*.json`、损坏/结构非法的缓存文件，以及崩溃遗留的临时写入文件（mtime 超过 10 分钟）；仍有效以及处于“需刷新”窗口内但尚未过期的缓存保留。删除前比对文件 inode/mtime/size，避免误删并发刷新刚写入的新文件；错误只写日志（不含 token）。
- **私钥只保存路径**：`PRIVATE_KEY_PATH` 指向的文件（PEM）始终留在磁盘上；私钥内容不会进入插件存储、浏览器页面、日志或工具输出。插件只在签发 JWT 时从该路径读取。
- **不暴露原始 token**：模型无法直接拿到 token；token 只写入子进程的临时 `0600` 文件与注入环境，随命令结束清理。
- **非交互命令环境**：子进程注入 `GIT_EDITOR=:`、`GIT_SEQUENCE_EDITOR=:`、`GIT_MERGE_AUTOEDIT=no`，commit/annotated tag 必须带 `-m`；不会打开编辑器。当 Git 因缺少消息/无法打开编辑器失败时，返回的 stderr 会附带“请使用 `-m <message>`”的提示。插件不管理外部交互工具的输入或凭据；若子进程及其后代挂起，由通用超时与进程组终止/硬 settle 保护处理。
- **不依赖外部工具**：RS256 JWT 用 Node 内置 `node:crypto` 签发，不需要 `openssl` 子进程。
- **HTTP 调用**：用 Node 内置 `fetch` 请求 GitHub API，支持超时、取消与 401/404/422 的可行动错误提示；进程内并发请求同一作用域只拉取一次 token。

## 安装

本仓库是“一仓库多插件”，插件位于子目录。合法安装方式（使用 pnpm / `dsh plugin`，不要用 npm）：

```bash
# 1) 清掉可能被 pnpm 版本缓存而复用的旧拷贝
rm -rf ~/.dsh/profiles/web/node_modules/dsh-github-app

# 2) 安装（会同步 dsh.profile.bundles）
dsh plugin --profile web add "$HOME/work/projects/dsh-plugins/dsh-github-app"

# 3) 重启宿主（正在运行的宿主不会加载新代码）
```

也可以使用 git 子目录写法（必须带 `#path:`）：

```bash
dsh plugin --profile web add "github:caol64/dsh-plugins#path:/dsh-github-app"
```

安装到 `~/.dsh/profiles/<profile>` 属于跨工作区写入，请自行确认。卸载：

```bash
dsh plugin --profile web remove dsh-github-app
```

## 准备 GitHub App

1. 打开 GitHub **Settings → Developer settings → GitHub Apps → New GitHub App**。
2. 取消勾选 **Webhook Active**（本插件只需要签发 token，不需要接收 Webhook）。
3. 在 **Repository permissions** 中按最小权限配置，例如：
   - **Contents**: `Read and write`（`git push`、读写文件）
   - **Issues**: `Read and write`
   - **Pull requests**: `Read and write`
   - **Metadata**: `Read-only`（默认必需）
4. 在 App 设置页记录 **App ID**，并点击 **Generate a private key** 下载 `.pem` 私钥文件，放到服务器/本机安全位置并限制权限：

   ```bash
   chmod 600 /path/to/private-key.pem
   ```

5. 在 App 设置页左侧 **Install App** 安装到目标账号或组织，选择可访问的仓库。
6. 安装完成后，浏览器地址栏 URL 末尾的数字（`.../settings/installations/<INSTALLATION_ID>`）就是 **Installation ID**。

## 配置（设置页）

重启宿主后打开 **Settings → GitHub App**，填写：

| 字段 | 说明 |
|---|---|
| App ID | GitHub App 的数字 ID |
| App name（`appName`，**必填**） | GitHub App 的 **slug**（App 设置页 URL 中的名称，不含 `[bot]`），例如 `my-app`；用于生成默认 Git 提交身份 |
| Installation ID | 安装页 URL 末尾的数字 |
| 私钥文件路径（`PRIVATE_KEY_PATH`） | `.pem` 私钥文件的本地路径；支持 `~`，保存时规范化为绝对路径 |
| GitHub API Base URL | 默认 `https://api.github.com`；GitHub Enterprise Server 可改成 `https://ghe.example.com/api/v3` |
| Git 提交身份：姓名（`gitUserName`，可选） | 覆盖默认姓名；占位提示按 App name 显示为 `<app-name>[bot]`。与邮箱必须同时填写或同时留空 |
| Git 提交身份：邮箱（`gitUserEmail`，可选） | 覆盖默认邮箱；占位提示按 App name 显示为 `<bot-user-id>+<app-name>[bot]@users.noreply.github.com` |

> Commit/tag 的 author/committer 与 token 认证是两回事。`github_app_exec` 的 token 只决定 HTTPS/API 的认证身份；填写 App name 后，Git 提交身份留空即默认使用 GitHub App bot 身份（自动查询 bot 用户 ID）。也可以手动填写姓名/邮箱覆盖默认值，或在命令中用 `-c user.name=... -c user.email=...` 临时指定。只对插件子进程生效，不会改 `~/.gitconfig`。GitHub App bot 的 `<bot-user-id>` 也可通过 `gh api "/users/<app-slug>[bot]" --jq .id` 查询（参见 [actions/create-github-app-token 文档](https://github.com/actions/create-github-app-token#configure-git-cli-for-an-apps-bot-user)）。

保存时 Host 会校验：App ID / Installation ID 必须是数字；App name 必填且必须是 GitHub App slug 格式（字母、数字、点、下划线、连字符，不能含空格）；私钥路径必须指向存在且可读的普通文件；API Base 必须是 `http(s)` URL；Git 提交身份若填写，姓名与邮箱必须同时提供，邮箱需为单行 `a@b` 形式。旧版本保存的配置若缺少 App name 仍可读取并在设置页提示补填，但保存前必须填写。**私钥内容不会被读取或上传到浏览器**；若私钥文件对组/其他用户可读，页面会提示执行 `chmod 600`。

设置变化无需重启：每次工具调用都会实时读取插件存储中的配置。

设置页底部显示**令牌缓存状态**：列出 `tokens/token-<hash>.json` 中每个作用域对应的仓库、权限、到期时间、剩余秒数（格式化显示）、是否有效（距过期不足 `refreshBufferSeconds` 显示为"需刷新"）；可点击"刷新状态"重新读取。读取前会自动清理过期、损坏和遗留临时缓存文件，因此正常情况下过期条目不会出现在列表里；若清理失败（如权限问题），损坏条目仍会显示错误。缓存状态只包含作用域与有效期元数据，**不包含 token 值**。

点击**清除**会删除 `config.json` 与缓存的安装令牌（`tokens/`），但不会删除你的私钥文件。

> **不再使用 `config.env`**：原脚本的 `config.env` 已由设置页 + 插件自有存储取代；插件也不读取 `APP_ID` / `INSTALLATION_ID` / `PRIVATE_KEY_PATH` / `GITHUB_API_BASE` 环境变量。`DSH_HOME` 仅用于定位默认存储根目录。

### 可选插件配置

在 profile 的 `cordis.patch.yml` 里覆盖（只写要改的键；config 是**整体替换**语义，不是深合并）：

```yaml
- id: github-app
  config:
    storeDir: /absolute/path/to/store   # 默认 <DSH_HOME>/storages/dsh-github-app
    refreshBufferSeconds: 300           # 距过期不足该秒数时刷新 token
    apiTimeoutMs: 20000                 # 单次 GitHub API 请求超时
    execTimeoutMs: 120000               # github_app_exec 命令执行超时（默认 2 分钟）
    maxOutputChars: 64000               # github_app_exec 每路输出保留的字符上限
```

## 工具参考

只有一个模型工具：

| 工具 | 参数 | 行为 |
|---|---|---|
| `github_app_exec` | `command`（必填，argv 字符串数组）、`cwd?`、`repositories?`、`permissions?`、`force?` | 先签发/复用作用域匹配的 token，解析 Git 提交身份（显式设置或 App bot 默认值），再在子进程环境中注入 `GH_TOKEN`、`GITHUB_TOKEN`、`GIT_ASKPASS`、非交互编辑器、Git 提交身份并执行 `command`（**不经过 shell**）；同时把 GitHub SSH URL 重写为 HTTPS。返回 `{ exit_code, stdout, stderr, truncated }`。非零退出码作为数据返回；标准输出/错误超过 `maxOutputChars` 时保留尾部并置 `truncated: true`；若因缺少 commit/tag 消息而失败，stderr 会附带使用 `-m` 的提示。命令执行超过 `execTimeoutMs`（默认 120000 ms）会终止**整个子进程组**（SIGTERM，2 秒后 SIGKILL，包含 git 启动的编辑器或其他子进程），即使遗留子进程仍占用 stdout/stderr 管道，也会在宽限时间后强制结束并返回超时错误。 |

参数说明：
- `repositories`：`owner/repo` 或 `repo` 数组（去重排序）；省略表示 App 安装可访问的全部仓库。
- `permissions`：`{ "contents": "read" }` 形式的对象，级别为 `read` / `write` / `admin`；省略表示使用 App 安装时的默认权限。
- `force`：`true` 时忽略仍有效的缓存，重新签发 token。
- `cwd`：命令工作目录；相对路径按会话工作目录解析；省略使用会话工作目录。

调用示例（由模型选择）：

- `github_app_exec`，`command: ["gh", "pr", "list", "-R", "owner/repo"]`：用 token 跑 `gh`。
- `github_app_exec`，`command: ["gh", "api", "repos/owner/repo"]`：调用 GitHub API。
- `github_app_exec`，`command: ["git", "push", "origin", "HEAD"]`，`cwd: "/path/to/repo"`：用 token 推送 HTTPS remote。
- `github_app_exec`，`command: ["git", "tag", "-a", "v0.2.7", "-m", "release v0.2.7"]`：创建带消息的 annotated tag。
- `github_app_exec`，`command: ["bash", "-lc", "curl -fsS -H \"Authorization: Bearer $GH_TOKEN\" https://api.github.com/user"]`：需要 shell 特性时显式使用 `bash -lc`。

> 没有 `github_app_token` / `github_app_status` 工具：token 只在子进程内部使用，不进入模型上下文；配置与缓存状态在 Settings → GitHub App 查看。

## 安全边界与限制

- **同用户部署（防误触）**：如果 DSH Agent 与私钥文件属于同一个 Linux/macOS 用户，`chmod 600` 只能阻止其他系统用户，无法阻止同用户下拥有任意 Shell 权限的代理读取私钥文件或修改设置。此模式下务必在 GitHub App 后台严格勾选最小仓库集合与最小权限。
- **跨用户强隔离（推荐生产）**：若希望代理完全接触不到 `.pem` 私钥，可新建专用账号（如 `gh-broker`）保存私钥与配置，并通过 `sudo` 只放行受限命令；插件本身不提供跨进程 broker。
- `github_app_exec` 依赖 POSIX 的 `GIT_ASKPASS` 机制，**仅支持 macOS / Linux**；Windows 会返回明确的“不支持”错误。
- `github_app_exec` 默认单条命令执行超时 `execTimeoutMs = 120000`（2 分钟）；超时会终止子进程并报错。较慢的 `git clone` / 大仓库推送可在 profile 的 `cordis.patch.yml` 里调大该值。
- Token 不能直接用于 SSH 认证。`github_app_exec` 在子进程内把 GitHub 的 `git@github.com:`、`ssh://git@github.com/`（含 22 端口）等 SSH URL 自动重写为对应 HTTPS URL（默认 github.com；GitHub Enterprise 使用配置的 API host），再用 token 认证；只影响该子进程，不改仓库 remote。`~/.ssh/config` 里的自定义别名、非标准 SSH 端口，以及非 HTTPS 的 `apiBase` 不在重写范围内。
- 默认 Git 提交身份会查询 `GET {apiBase}/users/<app-name>[bot]`（公开 API，不携带 token）；查询结果只在进程内缓存，不写入 `config.json`。查询失败（App name 不是 slug、网络错误、API 限制等）时工具会报错并提示可在设置页手动填写 Git 提交身份邮箱绕过解析。
- 设置页与存储目录中的 `config.json` 只保存私钥**路径**；`tokens/` 中缓存的是短时效安装令牌（同样按 `0700`/`0600` 保护），清除设置或删除插件存储目录即可一并清理。
- 设置页路由为 `POST /api/dsh-github-app/settings`，只返回非私钥的设置字段（App ID、Installation ID、私钥路径、API Base、Git 提交身份姓名/邮箱）以及**不含 token 的缓存摘要**（作用域、到期/剩余时间、是否有效、错误信息）；私钥文件内容与 token 永不经过该路由。

## 版本兼容

- `engines.dsh` 为 `^0.3.0-rc.2 || ^0.4.0-rc.1`：支持 **DSH 0.3.0**（包括 `0.3.0-rc.2`）与 **DSH 0.4.0**（包括 `0.4.0-rc.1`）系列。
- 0.4 适配基于 `dsh-tools` / Cordis 的现有工具注册、精确 Fetch 路由、`settings.section` Client slot 与 lazy-CJS client 注册接口；devDependencies 使用 `0.4.0-rc.1` 验证，同时用真实 `0.3.0-rc.2` 宿主反向检查。两个版本的真实 Web 宿主均已验证设置页渲染与设置路由。
- `0.4.0-alpha.*` 不在当前范围内；升级到 `0.4.0` 正式版或更高系列前，应检查 DSH upgrade guide 并重新运行 `pnpm test` 与 `pnpm run check`。

## 开发与自测

```bash
pnpm install               # 生成/更新 pnpm-lock.yaml（CI 需要）
pnpm test                  # 离线单测（临时 HOME/DSH_HOME；本地 HTTP/fetch 替身；真实 React 渲染设置页）
pnpm run check             # 隔离 DSH_HOME 启动 headless 宿主，断言 github_app_exec 已注册
pnpm run check:installed   # 追加校验安装副本文件集
pnpm run dev:boot          # 隔离 dsh web（OS 分配端口、不打开浏览器），人工看设置页
pnpm run dev:dump          # 打印组合后的 profile 树中本项目对应的一行
pnpm run clean             # 停掉隔离进程并删除 .dev/
```

自测实现（隔离 `DSH_HOME`、`~/.dsh` 守卫、pnpm 缓存清理、安装副本比对）在仓库根的共享脚本 [`../scripts/dev.sh`](../scripts/dev.sh)，本目录的 `scripts/dev.sh` 只是转参薄壳；隔离沙箱在仓库根 `.dev/`（已 gitignore），不会碰 `~/.dsh`。`check` 断言的工具名来自 `package.json` 的 `dsh.tools`。

## 作为新插件模板

- **Host 入口** `index.mjs` 保持薄：声明 `name` / `inject` / `Config`，创建 store 与 token manager，注册工具、挂载设置路由；业务逻辑放在 `src/`。
- **单一职责模块**：`config.mjs`（字段校验与 scope 归一化）、`store.mjs`（插件自有存储）、`settings.mjs` + `settings-route.mjs`（设置操作与唯一 Host 路由）、`jwt.mjs` / `cache.mjs` / `token.mjs`（GitHub 协议）、`exec.mjs`（子进程注入）、`tool.mjs`（工具 schema 与文案）。
- **Client 半** `client.js` 只 `require("react")`，通过 `ctx.slots.register("settings.section", ...)` 注册页面，用 `ctx.locale` 服务与同源 `fetch`；注册项返回**元素树**，页面渲染包 try/catch。
- **测试**：每个模块都有离线测试；设置页用真实 React + `react-dom/server` 渲染断言；插件入口用会拒绝未注入服务的 Proxy 假 ctx 验证。

项目专属规则与红线见 [AGENTS.md](AGENTS.md)，设计决策与踩坑见 [docs/DEVELOPMENT-LOG.md](docs/DEVELOPMENT-LOG.md)。

## 许可

MIT。功能复刻自本地的 `github_app.py` 脚本，按其行为用 Node ESM 重新实现；本插件不包含任何第三方运行时依赖。
