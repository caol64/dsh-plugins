# 开发复盘：把 omni-article-markdown skill 做成 DSH 插件

> 记录时间：2026-11-18；2026-12-30 按上游 MCP Server 接口重构，并新增插件详情页配置页（随后迁移到 native Config 表单；再移除 mdcli 自动安装，改为配置页自动探测）
> 插件版本：0.5.2（`@yz-tech/dsh-omni-article-markdown`）
> 运行环境：DSH 0.3.0 / 0.4.0-rc.1 · Node 24.14.1 · pnpm 10.33.0 · mdcli 0.2.4+

---

## 1. 背景与目标

起点是一份**纯提示词 skill**：

- skill 只包含“怎么用 `mdcli`”的说明书；
- 模型读完说明书后，自己用 bash 拼命令、用 `command -v` 检查安装、自己处理 `-s` 路径与截断。

这套方式能跑，但每次调用都在“重新推导流程”：安装检查、路径解析、错误处理全靠模型临场发挥，难以稳定。

本次开发把它升级为一个 **DSH 插件**，交付物只有一个：原生工具 **`md_article`**。

```
调用方（模型） ── md_article(url_or_path, truncate_tokens?) ──┐
                                                                 │
                     index.mjs（薄注册层：校验配置、注册工具）      │
                                                                 ▼
                     src/convert.mjs（一次转换的完整生命周期）
                        ├─ env.mjs    定位 mdcli、版本门禁
                        ├─ setup.mjs  仅在缺浏览器时补装 Playwright Chromium
                        ├─ run.mjs    子进程调用、超时、取消、退出码
                        └─ errors.mjs 失败分类 → 可行动的提示文案
```

---

## 2. 模块职责（每个文件只有一个理由存在）

| 文件 | 唯一职责 | 关键导出 |
|---|---|---|
| `index.mjs` | 薄注册层：注册工具、定义 `presentCall`、监听 volatile 更新并同步工具 timeout | `name` `inject` `Config` `apply` |
| `client.js` | 插件详情页的配置页；只依赖平台种子 `react`，经 `ctx.configForms` 读写 | `window.__ModuleLoader__` 注册项 |
| `src/config.mjs` | 配置契约：Schemastery `Config`（4 个字段全部 `.volatile()`）、默认值、行 id | `ROW_ID` `DEFAULTS` `Config` |
| `src/detect-route.mjs` | 配置页只读探测路由：默认位置发现 mdcli、返回路径/版本，不保存配置 | `DETECT_ROUTE` `createDetectRoute` |
| `src/convert.mjs` | 一次调用的完整生命周期（解析目标 → 确保工具 → 执行 → 重试 → 投影结果） | `convertArticle` `resolveTarget` `projectResult` |
| `src/env.mjs` | 定位 `mdcli`（默认搜索返回绝对路径）并解析版本；`--truncate` 能力门禁 | `probeMdcli` `supportsTruncate` `TRUNCATE_MIN_VERSION` |
| `src/run.mjs` | 参数数组组装、spawn、超时、SIGTERM→SIGKILL、stderr 解析 | `buildArgs` `runMdcli` `isTokenBudget` |
| `src/errors.mjs` | mdcli 失败文本 → 分类 + 是否值得重试 + 可行动文案 | `classifyFailure` `shouldRetry` |
| `src/setup.mjs` | 仅 Playwright Chromium 补装（定位 mdcli 的 shebang 解释器） | `installBrowser` `pythonFor` |
| `src/tool.mjs` | 工具描述、参数 authoring DSL、输出 schema、中英文文案 | `DESCRIPTION` `PARAMETERS` `OUTPUT_SCHEMA` `stringsFor` |

依赖方向是单向的：`index → {convert, config, detect-route}`，`convert → {run, env, errors}`，`setup` 只通过 `index` 注入的 runtime 被 `convert` 调用。没有任何文件反向依赖 `index`，也没有循环。

**为什么 `index.mjs` 必须薄**：它是插件被 Cordis 加载的唯一入口，任何在这里抛出的异常都会导致插件激活失败（见 §4.2）。业务逻辑一旦堆进来，出错半径就会从“一次调用失败”扩大为“整个服务起不来”。

---

## 3. 关键设计决策

### 3.1 不注册 skill（原方案有，后删除）

最初把 skill 正文也注册进了 skill 目录，理由是“兼容原有工作流、方便排查”。复盘后判定三条理由都不成立：

- DSH 的 skill 与 Claude Code 的 skill 不互通，兼容性说法不成立；
- `bundled` 来源优先级更高，反而**覆盖**了用户原有的 skill；
- 工具描述本身已经进入模型上下文，skill 摘要是在重复它。

能力已经落成代码，再挂一个“只列不加载”的目录条目，既占目录空间又容易造成“到底哪份是准的”的混淆。因此删除 `src/skill.md` 与全部注册代码（`index.mjs` 238 → 178 行），并在测试里加了守护断言：**插件不得注册 skill、不得声明 skill 依赖、不得打包 skill 资源**。

### 3.2 `inject` 只放 `tools`，其余服务走守卫

`inject` 声明的是**必需**服务。把 `skills`、`i18n`、`workingDirectory`、`effect` 列进去，等于告诉 Cordis“缺了任何一个都别启动”，而插件对它们是可降级的。所以：

```js
export const inject = ['tools'];

function optional(ctx, key) {
  try {
    const viaGet = ctx.get?.(key);
    if (viaGet !== undefined) return viaGet;
  } catch { /* fall through */ }
  try { return ctx[key]; }
  catch { return undefined; }   // Cordis 对未注入服务的访问会抛错
}
```

这是本次最重要的教训，详见 §4.2。

### 3.3 截断交给 mdcli，插件只做版本门禁

`mdcli 0.2.4` 起提供 `--truncate [N]`：按空行分块收尾、代码围栏不被劈坏、末尾 `…[truncated]`。插件**不自研截断**（早期 0.2.2 时代曾设计过 `truncate.mjs`，0.2.4 后整体删除），只做两件事：

- 未传 `truncate_tokens` 时**不**附加该参数（裸 `--truncate` 会启用 800 的默认值）；
- 版本 < 0.2.4 且请求了截断时，直接给出升级指令，而不是静默降级或传入未知选项。

`truncate_tokens` 必须是 ≥1 的整数；非法值在调用 mdcli 之前直接拒绝，与 MCP Server 的 `Field(ge=1)` 一致。

### 3.4 与上游 MCP Server 的工具接口对齐

上游同时提供 `mdcli mcp`（stdio MCP Server）和 DSH 插件两种接入方式，底层都是同一套 mdcli 转换能力。DSH 插件的价值在于**不需要保持一个长期运行的 MCP 进程**，每次工具调用按需启动一次 mdcli。

因此插件的模型工具与 MCP Server 完全对齐：只暴露 `md_article(url_or_path, truncate_tokens?)`，返回 Markdown 文本。早期插件额外暴露的 `save` / `raw_html` / `prettify` / 工具级 `no_verify_ssl` 已被移除；其中 SSL 校验开关改由插件配置 `noVerifySsl` 承担，对应 `mdcli mcp --no-verify-ssl` 这一服务器启动选项。

目标校验也与 MCP 的 `_normalize_target` 一致：去空白、拒绝空值；接受 `http(s)://`、`file://` 以及 `.html` / `.htm` / `.xhtml` 本地文件（后缀不区分大小写），其他扩展名或缺失文件返回可行动错误。相对路径由 DSH 插件按会话工作目录解析，比 MCP 依赖宿主进程 cwd 更适合会话场景。

### 3.5 失败一律翻译成“下一步该做什么”

`classifyFailure()` 把 stderr 映射为 `extract` / `browser` / `timeout` / `ssl` / `unsupported-option` / `other`，每类附带可执行建议，并标注是否值得自动重试一次。SSL 与网络类各重试一次；提取失败不重试（重试也没有意义）。提示文案不再引用已移除的工具参数；SSL 提示改为插件配置 `noVerifySsl`。

### 3.6 探测与安装策略

**插件不安装 mdcli**。配置 `command` 留空时，默认搜索当前 `PATH`、`PIPX_BIN_DIR` / `UV_TOOL_BIN_DIR`、`~/.local/bin`、`~/.local/pipx/bin`、`/opt/homebrew/bin`、`/usr/local/bin`，并返回找到的绝对路径；配置了 `command` 时只探测该命令。缺失时工具直接报错并给出手动安装命令，配置页则显示红色叉号。Chromium 仍是唯一会自动安装的运行时：只在 mdcli 明确报缺失时补装，且用 mdcli 自身的 shebang 解释器安装。

### 3.7 配置页（2026-12-30 新增，随后迁移到 native Config 表单）

4 个原本只能写在 `cordis.patch.yml` 的配置键，现在可在 Web GUI 的 **Plugins → Omni article → Settings** 编辑。页面注册在 `plugins.bundle.config`（`key` 为包名 `dsh-omni-article-markdown`），**不使用** `settings.section`，因此只出现在插件详情页。

bundle 级配置页只收到 `{view:'page'}`，没有统一的表单对象。最初版本因此自己写了一条 exact Fetch 路由，把完整配置交给 `configEditor.edit()` 并重载插件。随后按 DSH 官方模式统一：`src/config.mjs` 导出 Schemastery `Config`，4 个字段全部 `.volatile()`；运行时逐次读 `.get()`，Client 注入 `slots`/`locale`/`configForms`，通过 `ctx.configForms.get("omni-article-markdown")` 读写、`whileServed` 和 `slots.inject` 等待命名空间/槽位。保存只提交改动字段，经 ConfigEditor 写 profile patch，**不再重载插件**。

volatile 带来的运行时约束：`command` 变化要失效 probe 缓存；`timeoutMs` 变化要重新注册工具的固定 `timeoutMs`（工具定义的 deadline 不是动态属性）；`installTimeoutMs` 只在补装 Chromium 时读取。Client 只使用平台种子 `react`，不引入独立存储。页面通过只读的 `POST /api/dsh-omni-article-markdown/detect` 让 Host 在 `command` 为空时搜索默认位置，找到后自动填入文本框；状态用内联 SVG 的绿色对勾 / 红色叉号表示，不使用 emoji。

---

## 4. 踩坑记录（真实发生，逐条含根因与回归手段）

### 4.1 假 ctx 太宽松，掩盖了 `defineTool` 的 schema 契约

**现象**：单测全绿，但用真实 `@deepseek-ai/dsh-tools` 校验时报 `JsonSchemaError: parameters.type must be a value schema object`。

**根因**：`defineTool.parameters` 接受的是 **authoring DSL**（属性映射，键上标 `required: true`），不是 JSON Schema：

```js
// 错误：JSON Schema 形状
{ type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }
// 正确：defineTool 的 authoring DSL
{ url: { type: 'string', required: true } }
```

**修复**：改写 `PARAMETERS`；**回归手段**改为拿真实 `defineTool` 跑一次编译，而不是用替身。

### 4.2 访问未注入的服务 → 整个 web 服务启动失败

**现象**：重启后插件无任何反应；`~/.dsh/logs/startup-*.log`：

```
omni-article-markdown (dsh-omni-article-markdown)
    Error: cannot get property "i18n" without inject
```

**根因**：`apply()` 读了 `ctx.i18n?.locale`，但 `inject` 未声明 `i18n`。Cordis 对未注入服务的属性访问**直接抛错**；又因为 `inject` 列的是必需服务，该异常让插件激活失败，并升级为 **整个 web 进程启动失败**（`2 required plugins did not activate`）。

**修复**：`inject` 仅保留 `tools`，可选服务改用 `optional()` 守卫。

**回归手段**：用 `Proxy` 构造一个“访问未注入服务就抛错”的 ctx，复现真实 Cordis 规则——这是原来的普通对象假 ctx 永远测不出来的。

### 4.3 `engines.dsh` 用了普通范围，bundle 被静默跳过

**现象**：插件文件齐全、模块可导入、profile 里也有 bundle 条目，但工具就是不出现，且没有任何报错。

**根因**：`engines.dsh: ">=0.2.1"` 在 semver 语义下**匹配不到预发布版本** `0.2.2-rc.1`（范围里没有预发布锚点时，预发布版本不参与匹配）。dsh 把 `engines.dsh` 当作唯一兼容门禁，不满足就**静默跳过整个 bundle**。

**修复**：历史版本曾用 `>0.2.0-0 <0.2.2 || >=0.2.2-0 <0.3.0`；后续按运行中的 DSH 升级为 `^0.3.0-rc.2 || ^0.4.0-rc.1`，同时覆盖 0.3.0 系列与 0.4.0 系列（包括 `0.3.0-rc.2` 与 `0.4.0-rc.1`），并用 `DSH_BIN` 对两个真实宿主分别跑 `check`。

### 4.4 bundle patch 内联整份 config，覆盖语义是“替换”

**根因**：patch 里写了一整块 `config`，而用户在 profile 里覆盖时是**整体替换**不是深合并——一条只写 `allowInstall` 的覆盖行会把 `timeoutMs` 等重置为默认值。

**修复**：bundle patch 只写 `id` + `name`，全部走默认值；README 注明“覆盖时只写要改的键”。

### 4.5 历史：save 模式曾需要预先落盘目录

早期版本暴露了 MCP 没有的 `save` / `raw_html` / `prettify` 工具参数。`save` 曾因 mdcli 只把已存在的目录当目录而错误地写成文件，后来通过 `resolveSaveTarget()` 修复；在 2026-12-30 按 MCP Server 对齐接口时，整个 `save` / `read` 能力被移除，`resolveSaveTarget()` 与相关测试一并删除。当前插件只转换并返回 Markdown。

### 4.6 验证手段本身有漏洞

**现象**：连续三次“自测通过”，但真实 host 里插件从未生效。

**根因**：验证链上每一环都可能与真实环境不一致——

- 假 ctx 不校验 `inject`；
- 直接 `import` 模块不等于 Cordis 会加载它；
- `dsh --dump-config` 只做组装、**不启动**，看不到激活失败；
- 运行中的旧进程不会因为文件改动而重新加载。

**结论**：判断“插件能否加载”必须用**真实 host 启动**，且探针要在宿主进程内读取 `ctx.tools.definitions()`。

---

### 4.7 自测链路自身会给出假结果（建立 `dev.sh` 时暴露）

搭建无人值守自测时，连续踩到四个让“自测通过”失去意义的问题：

**现象 1：探针永不退出。** 在隔离 HOME 启动 `dsh web` 后进程一直挂着。
**根因**：`web` 应用启动后不会跑任何模型步，挂在 `agent/pre-step` 的探针永远不会被调用。
**修复**：工具注册改用 `headless` 应用验证（它会执行一次模型步），`web` 只用于人工看 UI。

**现象 2：把故障注入后 check 仍然通过（假阳性）。**
**根因**：pnpm 按版本号缓存 `file:` 包；源码改了但版本号没变，`pnpm install` 复用了旧拷贝，测的其实还是旧代码。
**修复**：每次 check 前 `rm -rf <profile>/node_modules/<pkg>`，强制从源码重新拷贝。

**现象 3：`--patch` / `--profile` 各种参数错误。**
**根因**：`dsh <app>` 本身就是 `--profile <app>` 的简写，应用名即 profile 名，`--profile` 只允许出现一次；`--patch` 是启动器参数，必须与显式 `--profile` 搭配且写在应用参数前；`--no-open`/`--port` 只属于 web 应用。
**修复**：脚本固定写成 `dsh --profile <app> --patch <file> [web-only flags]`。

**现象 4：隔离启动仍想绑定 3080。**
**根因**：web 服务器端口来自 `webStartup.port ?? 3080`，与环境变量无关。
**修复**：用 web 应用自带的 `--port 0`（OS 分配空闲端口）与 `--no-open`。

**另外的教训**：验证过程中曾在 `~/.dsh/profiles/web` 误执行 `pnpm add`（已核实无副作用）。`dev.sh` 因此加了守卫——任何操作路径落在 `~/.dsh` 下直接拒绝执行。

---

### 4.8 文档里写了一个不存在的 pnpm spec：`github:<owner>/<repo>/<subdir>`

**现象**：按 README 执行 `dsh plugin --profile web add "github:caol64/dsh-plugins/dsh-omni-article-markdown"`，得到
`ERR_PNPM_GIT_RESOLVE_FAILED`，git 去拉的仓库是 `github.com/caol64/dsh-plugins/dsh-omni-article-markdown.git`。

**根因**：pnpm 的 `github:` 解析器只认 `owner/repo`（可选 `#ref`），**没有子目录语法**；第三段被当作仓库名的一部分。README 当时凭印象写了“pnpm 支持 `<owner>/<repo>/<subdir>`”，属于事实性错误——用户撞上后才发现。

**修复与约束**：

- 仓库内所有文档只使用四种合法 spec：npm 包名、Release `.tgz` URL、本地路径（`./x`、`file:$HOME/x`）、`github:<owner>/<repo>#path:/<subdir>`。
- 已实测：`github:caol64/dsh-plugins#path:/dsh-omni-article-markdown` 解析正确；不带 `#path:` 时报的是“仓库不存在”。
- 由于一仓库多插件、根目录无 `package.json`，`github:owner/repo`（整仓）不可用；且即便补成 pnpm workspace，git 安装时 workspace 子包的 peer/engines 也不会被装上，版本门禁会“看起来通过”。
- 当时的分发方式：npm（发布时显式 `--registry https://registry.npmjs.org`，本机默认是 npmmirror 镜像，不能发布）+ 旧版 `.github/workflows/release.yml` 把 `pnpm pack` 产物挂到 Release。现行独立发布流程见 §8。

**另一处同类误判**：`dsh plugin add ./相对路径` 是否可用，取决于调用时的 cwd——`anchorPathSpec` 在 launcher 里完成解析，profile 目录执行 pnpm 时已经是绝对路径。自测时必须**从仓库外**（例如 `/`）执行，才能复现用户真实操作。

### 4.9 固化了"验证方法"却不保护"验证器"：两份 dev.sh 漂移，自测出现假阳性

**背景**：`dsh-zhihu-global-search` 出现后，`scripts/dev.sh` 被整个复制了一份。基线比对显示差异并不只是
包名：`dev:dump` 的行提取在 omni 副本里是错的（`awk` 的 `keep` 在首个不匹配的 banner 之后**永久为真**，
会打印整棵树）；同时两份副本的探针断言写法不同。为了"每个插件都真的会被断言"，决定把实现收敛到仓库根的
[`scripts/dev.sh`](../../scripts/dev.sh)，插件目录只留转参薄壳。

**收敛过程中暴露的三个真实缺陷**（都发生在共享脚本里，全部已修）：

1. **`pnpm run <script>` 会把脚本名再追加进参数**：`pnpm run dev:check` 实际执行
   `bash scripts/dev.sh dev:check`。薄壳若把 `$@` 原样转发，共享脚本收到的是
   `<plugin-dir> dev:check`，动作变成路径——于是只打印 usage。更糟的是：若薄壳"过滤掉像脚本名的参数"来
   绕过它，真正的 `check` 也会被一起过滤掉。正确做法是只丢掉**第一个**且形如 `dev:*` / `*/dev.sh` /
   `scripts/*` 的参数。
2. **探针的断言语义有两条分支，检查却只做子串匹配**：探针在"没有声明任何工具"时也会打印
   `present=true`，而 `check` 用 `grep 'DEVPROBE .*present=true'` 判断——于是**任何**情况都能通过。
3. **同一个概念有两个变量**：`TOOLS`（真正传进探针的值）和 `TOOL`（只用于显示标签）。故障注入时拷了旧
   脚本到临时备份，回滚把 `TOOLS` 也一起还原，`TOOL` 却仍带着被注入的假值，一度把"注入了假工具名却通过"
   归因给了 grep。

**修复**：

- 单一变量 `TOOLS`（来自 `package.json` 的 `dsh.tools`），`check` 解析探针那一行：声明了工具就必须出现
  `tool=<该工具> present=true`，出现 `present=false` 一律失败。
- 安装副本比对不再用 `diff` + `sed` 拼字符串（mac 的 BSD sed 对含 `/` 的路径转义直接报
  `bad flag in substitute command`，而该错误被 `2>/dev/null` 吞掉，等于**从不报告缺失文件**），改为一个
  Node 比较器：逐字节比对 + 用 `files` 规则（含单段 `*`）找出"应该发布但缺失"的文件，退出码区分
  `1=内容不同` / `2=缺发布文件`。
- 沙箱位置统一到仓库根 `.dev/`，`clean` 幂等。

**回归手段**：故障注入必须**真的注入到实际生效的变量**，并在两个入口（`pnpm run check`、`bash
scripts/dev.sh check`）各验一次：`dsh.tools` 写成不存在的工具名时，两者都必须以非 0 退出并打印
`DEVPROBE missing=<名>`。只改显示标签不算注入——这次就是这样发现 `TOOL`/`TOOLS` 双变量问题的。

**教训**：把"验证方法"产品化成脚本时，脚本本身就是被验证的对象。「自测全绿」只有在有人真的用坏输入把
它打红过之后，才是一个结论。

### 4.10 文档说配置页会收到 `form`，bundle 级页面实际只拿到 `view`

DSH 0.4.0-rc.1 的插件管理页文档说明自定义插件页面可从 owner 接收 `form.state` / `form.mutate`。但阅读插件管理页实际渲染代码（`lib/client.js`）可见：`plugins.bundle.config` 的渲染调用只传 `{view:'page'}` 和 `entryKey`，**没有 `form`**；带表单的是行级配置路径（`plugins.row.config`）。如果照着文档把页面写成读取 `ownerProps.form`，运行时必然拿到 `undefined`，页面会空白或不可保存。

**当时的修复**：保留 bundle 级页面，改用本插件自己的 exact Fetch 路由 + Host 的 `configEditor`，验证保存后插件会重载。**2026-12-30 后续**：这条路被 native Config 表单替代——bundle 级页面依旧拿不到 owner `form`，但 Client 可以直接从 `ctx.configForms.get(entryId)` 取得该 entry 的 live form（不需要 `ownerProps.form`），因此用 `whileServed` 等命名空间出现、用 form 的 `mutate` 保存。回归保留为：真实 React SSR + 原生 `configForms` 服务替身 + 隔离 Web 宿主实际保存一次，核对 patch 与页面状态。

### 4.11 移除 mdcli 自动安装，强化配置页探测

**需求**：不再替用户安装 mdcli，保留 Chromium 自动补装；配置页在 `command` 留空时于默认位置自动探索，找到后把路径填入文本框，并用绿色对勾表示成功、红色叉号表示失败（均不得使用 emoji）。

**实现**：

- 删除 `allowInstall` 配置与全部 mdcli 安装代码（`installMdcli`、`createInstallCache` 和 `installTimeoutMs` 的安装语义）；`installTimeoutMs` 保留给 Chromium 补装。旧 patch 里的 `allowInstall` 在激活期忽略并记录警告，避免已有用户在升级后插件直接激活失败。
- `probeMdcli("")` 从默认搜索目录逐项检查可执行文件，返回绝对路径；`PIPX_BIN_DIR` / `UV_TOOL_BIN_DIR` 也纳入搜索。显式 `command` 保持只探测该命令，不回退到默认路径。
- 新增只读路由 `POST /api/dsh-omni-article-markdown/detect`：接收当前草稿里的 `command`，空值走默认搜索，返回 `found/bin/version`。它不保存配置、不安装任何东西，失败也不把子进程原始输出透给页面。
- `client.js` 在页面就绪、`command` 变化或点击「重新载入」后防抖探测；探测发现而文本框仍为空时自动填入。状态行用内联 SVG 绘制对勾/叉号，颜色来自成功/危险语义 token，源码中不出现 emoji 字符。
- 测试拆掉了 3 条“自动安装成功/失败/禁用”用例，新增：只读探测路由的解析与错误映射（7 条）、默认发现返回绝对路径（1 条）、Chromium 补装使用 mdcli 解释器（1 条）、配置页对勾/叉号 SSR（2 条）。`pnpm test` 81/81。

## 5. 验证方法论（可直接复用）

分三层，**下一层不能靠上一层的结论推出来**。这三层现已固化进 `scripts/dev.sh`。

### 5.1 单元测试

```bash
pnpm test        # 81 个用例，全程离线
```

用 `test/fixtures/fake-mdcli.mjs` 以环境变量驱动 mdcli 的各分支（成功 / 截断 / 报错 / 超时 / 浏览器缺失）；真实 mdcli 0.2.7 的本地 HTML 转换也已手工验证（`md_article` 返回 Markdown 并支持截断）。`test/plugin.test.mjs` 覆盖 `Config` 的 volatile 字段、校验与 timeout 变更后的工具重注册；`test/client.test.mjs` 与 `test/client-render.test.mjs` 守护“只 require 平台种子”、`whileServed`/slot 等待、真实 React SSR 和页面抛错保底。

### 5.2 隔离 DSH_HOME 自测（`pnpm run check`）

不碰 `~/.dsh`、不占 3080、不需要凭据、不需要重启 GUI：

```bash
pnpm run check              # 断言 md_article 已注册
pnpm run check:installed    # 追加校验安装副本文件集
```

实现要点（都是实测出来的约束，别“优化”掉）：

- `DSH_HOME` 指向仓库内 `.dev/home`，profile 由脚本按应用模板生成；
- `dsh <app>` 等价于 `--profile <app>`，应用名即 profile 名，`--profile` 只能出现一次；
- `--patch` 是启动器参数，必须显式 `--profile`，且要写在应用参数之前；
- **`web` 应用启动后不跑模型步**，`agent/pre-step` 探针永不触发 → 用 `headless` 应用验证工具注册；
- `--no-open` / `--port 0` 只属于 web 应用，用于 `pnpm run dev:boot` 人工看 UI；
- 每次 check 前 `rm -rf` 安装副本：pnpm 按版本号缓存 `file:` 包，版本号不变时会复用旧代码，导致**假阳性**；
- 脚本内置守卫：任何操作路径落在 `~/.dsh` 下直接拒绝。

探针在宿主进程内读取 `ctx.tools.getAll()`（旧版回退 `definitions()`）；当前用隔离 headless 分别对 **DSH 0.4.0-rc.1** 与 **DSH 0.3.0-rc.2** 验证 `md_article` 均注册成功：

| 宿主 | 结果 |
|---|---|
| DSH 0.4.0-rc.1 | `DEVPROBE tools=29 tool=md_article present=true` |
| DSH 0.3.0-rc.2 | `DEVPROBE tools=30 tool=md_article present=true` |
| 故意注入未知配置键 | `md_article=false`，退出码 1，并打印根因 |

> 探针与临时 HOME 由脚本在结束时清理；手工验证同样必须删除。

### 5.3 交付后确认

安装到 `~/.dsh/profiles/web` 后，副本一致性可先本地核对：

```bash
diff -r ~/.dsh/profiles/web/node_modules/dsh-omni-article-markdown . \
  -x test -x docs -x scripts -x node_modules -x .dev -x .DS_Store -x AGENTS.md
```

自测能证明“工具已注册”，**不能**证明 GUI 渲染效果；那一步仍需用户重启宿主后确认。

### 5.4 端到端

对真实站点跑：全文 / `truncate_tokens` 截断 / 错误目标（`ftp://`、不存在的文件、非 HTML 扩展名）；本地 HTML 可先用临时文件离线验证（`mdcli parse <file>`），不依赖网络。

配置页已在隔离 Web 宿主中验证：打开 **Plugins → Omni article → Settings**，页面预填 4 个默认值；空白 `command` 自动填入 `/Users/lei/.local/bin/mdcli` 并显示绿色对勾；受限 `HOME`/`PATH` 下默认探测失败显示红色叉号与手动安装提示；无效路径也显示叉号；保存自动填入的路径后，隔离 profile 的 `cordis.patch.yml` 只写入 `command` 一个键。此前也验证过把 `installTimeoutMs`（77777）、`timeoutMs`（54321）和 `noVerifySsl` 改掉后保存，页面显示“已保存，修改已生效”，只写入这三个改动键，插件未重载且输入框仍显示新值。没有改动真实 `~/.dsh`，也没有占用 3080 端口。

---

## 6. 已知限制

- Web GUI 有插件详情页的设置页签，但没有专属的调用卡片；转换结果仍以 Markdown 文本呈现。
- 用户原有的 `~/.agents/skills/omni-article-markdown/SKILL.md` 与工具描述功能重复；是否移除由用户决定，插件不再覆盖它。
- `file:` 安装是**拷贝**而非软链：改完源码必须重新 `pnpm add` 才会同步到 profile；直接改源码后重启服务**不会**生效。
- `pnpm run check` 只验证“插件能被加载并注册工具”；配置页由真实 React SSR 单测和隔离 Web 宿主验证覆盖，后续 UI 改动仍需重新做这两层验证。
- 隔离沙箱需要一个可用的 `dsh` 可执行文件（默认取 `PATH`，其次 `~/Library/pnpm/dsh`），可通过 `DSH_BIN` 指定。

---

## 7. 依赖与包管理器核查（npm 全局清理结论）

| 检查项 | 结论 |
|---|---|
| 插件依赖 | **零运行时依赖**，项目下没有 `node_modules`，从未执行过 install |
| 本次安装动作 | 仅有 `pnpm add "file:…"`（profile）与 `pnpm remove`，**未使用** `npm install` / `npm i` / `npx` |
| npm 全局根 `~/Library/pnpm/nodejs/24.14.1/lib/node_modules` | 只有 `@google`、`@qwen-code`、`corepack`、`npm`，安装时间 2026-04/05，与本次开发无关 |
| `~/.npm` 缓存（476 MB） | 用户既有缓存，**不含**本项目任何制品 |
| pnpm 全局 store | 没有 `omni-article-markdown` 相关制品；`dsh-skill`、`semver` 等 mtime 早于本次开发 |

**结论：本次开发没有向全局 npm 仓库写入任何依赖或环境，无需清理。**
唯一需要纠正的是文档里误用的 `npm test`，已改为 `pnpm test`。请**不要**为了“清理”而删除 `~/.npm`——那是用户长期积累的缓存。

## 8. 独立发布（2026-12-31）

通过 **Release · Omni Article Markdown** 或 `dsh-omni-article-markdown-v<版本>` 发布。README 的新下载地址使用插件专属标签；旧 `v0.1.0` 标签保持原样。共享打包流程与重试规则见[发布手册](../../RELEASING.md)。

## 9. 迁移到 scoped npm 包（2026-12-31）

- 包名改为 `@yz-tech/dsh-omni-article-markdown`；仓库目录仍为 `dsh-omni-article-markdown`。
- bundle patch 的 `name`、Client 注册 id 和 `plugins.bundle.config` key 同步改为新包名；配置行 id `omni-article-markdown`、locale namespace 和只读探测路由保持不变，避免现有配置和页面行为回归。
- Release Tag 继续使用目录名 `dsh-omni-article-markdown-v<版本>`；scoped 包的实际 tarball 文件名为 `yz-tech-dsh-omni-article-markdown-<版本>.tgz`。`release-omni.yml` 通过 `_release.yml` 的 `publish_npm` 任务使用 GitHub Actions OIDC Trusted Publishing 发布 npm 包；调用方和 npm job 都授予 `id-token: write`，不保存 npm token。由于 npm 只能为已存在的包配置 Trusted Publisher，首次发布需要先完成一次存在性引导，再在 npm 包设置中绑定 `release-omni.yml`。
- README 增加 scoped 包名安装、旧包名卸载和 npm/GitHub Release 安装说明；`.github/workflows/ci.yml` 与发布校验脚本接受 `@scope/<目录名>` 形式的包名。

## 10. v0.5.1 元数据文案优化（2027-01-02）

- 优化 `locale/en.json` 与 `locale/zh.json` 的标题和描述：英文移除面向模型的抓取/回退指令，中文移除突兀的 `fetch_api` 引用。
- 两个语言版本统一说明本地免费转换、正文去噪、浏览器回退，以及 mdcli 需单独安装并可在设置页自动探测。

## 11. v0.5.2 语言切换修复（2027-01-02）

- 修正 Client locale 读取：DSH 0.3/0.4 的 `LocaleSnapshot` 使用 `active`，不再读取不存在的 `id`；同时同步修复 `dsh-zhihu-global-search` 与 `dsh-github-app` 的同类问题。
- locale 字典注册键改为 DSH 基线 `zh`/`en`，配置页在浏览器切换英文后显示英文文案。
- 在 `locale/en.json` 与 `locale/zh.json` 声明 `meta.detail`，让插件详情页分别加载 `README.en.md` 与 `README.md`。
