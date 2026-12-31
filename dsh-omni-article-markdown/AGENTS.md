# AGENTS.md — @yz-tech/dsh-omni-article-markdown

仅记录本插件的开发约束；通用规则见 [`../AGENTS.md`](../AGENTS.md)。

## 结构与命令

- `index.mjs` 负责注册；`src/convert.mjs` 编排转换，`run.mjs` 管理子进程，`env.mjs` 探测 mdcli，`errors.mjs` 生成可行动错误。
- `client.js` 提供插件详情页配置；`src/detect-route.mjs` 只读探测 mdcli。
- `pnpm test`：离线 fixture 测试；`pnpm run check`：隔离 headless 宿主验证激活及 `md_article` 注册。
- `check:installed`、`dev:boot`、`dev:dump`、`clean` 委托根目录共享脚本；不要复制自测实现。工具名变更同步 `package.json` 的 `dsh.tools`。
- 包名是 `@yz-tech/dsh-omni-article-markdown`；目录名仍为发布 Tag 和仓库路径 `dsh-omni-article-markdown`。bundle patch 的 `name` 与 Client 注册 id、`plugins.bundle.config` key 必须随包名保持一致；配置行 id、locale namespace 和探测路由保持稳定。

## 必须保持的行为

- 唯一工具为 `md_article(url_or_path, truncate_tokens?)`；不注册 skill，不恢复已移除参数。
- 输入只接受 HTTP(S)/`file://` URL 或存在的 `.html`、`.htm`、`.xhtml` 文件；相对路径按 DSH 会话工作目录解析。`truncate_tokens` 必须是正整数。
- 插件探测但不安装/升级 mdcli。仅当 mdcli 报告缺 Playwright/Chromium 时，才可通过 mdcli 自身解释器安装 Chromium；不得安装 mdcli。
- `--truncate` 需要 mdcli `>=0.2.4`；不支持时返回升级提示。超时、SSL、连接类故障各重试一次，提取失败不重试；stderr 转成可行动文案。
- 配置由 volatile Schemastery Config + `configForms` 提供；页面使用 `plugins.bundle.config`，只读探测仍可走现有路由。Client 注册项返回元素树，页面用真实 React SSR 测试。
- 页面只提交变化字段；运行期按需读取 Config。修改 `command` 时使探测缓存失效，修改 `timeoutMs` 时同步工具超时。
- 改配置键或外部行为时同步 README、`cordis.patch.yml` 注释、开发记录与相关测试；新增运行时文件同步 package `files` 和 manifest 测试。

项目决策与故障记录见 [`docs/DEVELOPMENT-LOG.md`](docs/DEVELOPMENT-LOG.md)。
