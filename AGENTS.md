# AGENTS.md

本文件只规定所有 DSH 插件通用的约束；项目专属设计见对应目录的 `AGENTS.md`。动手前读完 §0–1。

## 0. 不可违反

### pnpm only

安装、移除依赖及运行脚本一律使用 `pnpm`；禁止 npm、yarn、bun、npx。只读查询除外。不要生成 `package-lock.json`。

### 保护用户环境

- 禁止为开发或验证修改真实 `~/.dsh`、`~/.npmrc`、`~/.agents` 等用户配置。
- 自测必须使用隔离的 `DSH_HOME`。只有用户明确要求交付/启用插件时才可写入用户 profile；这是跨工作区操作，须先获授权。
- 不删除用户缓存或全局包。临时清理只针对已确认的具体路径。

### 零运行时依赖

插件只使用宿主提供的 peer；新增运行时依赖前，先确认宿主能力无法满足需求。

## 1. DSH 共通约束

- **兼容门禁**：`engines.dsh` 是唯一门禁，版本不匹配的 bundle 会被静默跳过。支持预发布版本时，范围要包含预发布锚点（如 `>=0.2.2-0 <0.3.0`）；普通 `>=0.2.1` 不匹配 `0.2.2-rc.1`。
- **服务注入**：`inject` 只声明激活所必需的服务；可选服务通过 `ctx.get(key)` 安全读取。未注入服务的 `ctx[key]` 可能抛错，只能作为没有 `get` 的旧宿主回退。
- **工具 schema**：`defineTool` 的 `parameters` 与 `output.schema` 使用 value DSL，不是 JSON Schema。对象必须显式声明 `additionalProperties: true|false`；必填属性写 `required: true`；不要写根级 `required`。输出 schema 必须与实际返回值一致，避免额外字段被静默丢弃。细节以已安装 `dsh-tools` 的 schema 编译器为准。
- **Client 模块与服务**：Client 只能 `require` 当前宿主确实提供的模块；`external` 不会提供模块。`host`、`locale`、`styles` 不是可随意 require 的模块：`locale` 是服务，样式自行插入。Host 通信使用精确 Fetch 路由。配置页用 `plugins.bundle.config` keyed slot（key 为包名），通过 `slots.inject` 等待 slot 声明；不要用会同时出现在全局设置中的 `settings.section`。注册项必须返回元素树，渲染验证使用真实 React。
- **凭据与存储**：插件自有密钥存插件专属目录，不写共享凭据文档。自建敏感存储须限制目录/文件权限、原子写入；损坏或版本不符要显式报错。环境变量只作只读回退，除非项目规则另有明确设计。
- **配置覆盖**：`cordis.patch.yml` 只写 `id` 和 `name`，不要内联整份 `config`；用户覆盖是替换而非深合并。
- **CLI 与本地包**：`dsh <app>` 等价于 `--profile <app>`，`--profile` 只能出现一次；使用 `--patch` 时显式指定 profile。`file:` 安装是拷贝且 pnpm 按版本缓存；刷新前只删除目标 profile 中该插件的安装副本。
- **工具描述**：与内置工具能力重叠时，简洁写清返回内容、优先使用本工具的理由及失败后的回退方式；重要文案应由测试守护。
- **测试隔离**：默认读写 `<DSH_HOME>` 或用户 home 的测试必须传临时目录或固定临时 `DSH_HOME`，不可依赖用户数据。

## 2. 验证与共享自测

验证不能把“模块可导入”当成“插件已激活”：

1. 纯逻辑用 `node --test`；子进程、网络用 fixture 替身。假 ctx 应模拟未注入服务会报错等真实限制。
2. 在临时 `DSH_HOME` 中启动真实宿主并断言插件激活。工具注册用 `headless`（它会跑模型步）；`web` 不会跑模型步。不同应用使用各自 profile。`--dump-config` 不证明插件已激活。
3. 交付后由用户重启宿主确认；自测不能覆盖用户环境中的 UI。验证完清理临时 home、探针和残留进程。

仓库自测实现只有根目录 [`scripts/dev.sh`](scripts/dev.sh)。每个插件的 `scripts/dev.sh` 应是薄壳：

```bash
exec bash "$PLUGIN_DIR/../scripts/dev.sh" "$PLUGIN_DIR" "${args[@]}"
```

共享脚本从插件 `package.json` 读取 `name`、`dsh.tools` 和 `dsh.client`；注册原生工具的插件必须声明 `dsh.tools`。各插件完整命令见其 `AGENTS.md`；通用入口为 `check`、`boot`、`dump`、`clean`，`check --with-installed` 还会验证安装副本。

隔离 home 位于仓库 `.dev/`，示例：

```bash
DSH_HOME=<repo>/.dev/home dsh --profile <app> --patch ./probe.patch.yml "noop"
```

`web` 自测使用 `--no-open --port 0`，不要占用固定端口。共享脚本负责隔离守卫、安装副本刷新与比对；不要为单个插件复制实现。

## 3. 新插件与交付

- 新插件提供自己的 `AGENTS.md`、共享自测薄壳，并在下方索引登记；通用规则不要复制到项目文档。
- 必须提交插件目录的 `pnpm-lock.yaml`：release workflow 使用它配置 pnpm 缓存并执行 `pnpm install --frozen-lockfile`。
- 新插件目录名以 `dsh-` 开头；包名可以等于目录名，也可以是 `@scope/<目录名>`。在 `.github/workflows/` 增加独立入口，复用 `_release.yml`。以插件 `package.json` 为版本来源；为兼容含 `/` 的 scoped 包名，Tag 和 GitHub Release 标识始终使用目录名 `<目录名>-v<版本>`。需要发布 npm 时显式启用 `publish_npm`，使用 GitHub Actions OIDC Trusted Publishing（`id-token: write`），不要保存 npm token；首次新包需先完成 npm 存在性引导并配置 Trusted Publisher。按[发布手册](RELEASING.md)预演；未经明确授权不推送 Tag、不正式发布。已发布版本禁止覆盖。
- 改动后跑该插件完整自测。配置键、版本门禁或对外行为变化时，同步更新 README 与开发记录。
- 用户 profile 安装需要明确授权；安装后提醒用户重启正在运行的宿主。

## 4. 项目索引

| 目录 | 用途 | 专属规则 |
|---|---|---|
| `dsh-omni-article-markdown/` | 将 `mdcli` 封装为 `md_article`，含插件详情页配置 | [`AGENTS.md`](dsh-omni-article-markdown/AGENTS.md) |
| `dsh-zhihu-global-search/` | 知乎全网搜索工具及插件详情页配置 | [`AGENTS.md`](dsh-zhihu-global-search/AGENTS.md) |
| `dsh-github-app/` | GitHub App 安装令牌管理及 `github_app_exec` | [`AGENTS.md`](dsh-github-app/AGENTS.md) |
| `scripts/` | 共享自测、CI 范围选择与发布脚本 | [发布手册](RELEASING.md) |
