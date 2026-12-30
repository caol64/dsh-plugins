# AGENTS.md — dsh-github-app

仅记录本插件的开发约束；通用规则见 [`../AGENTS.md`](../AGENTS.md)。

## 结构与命令

- `index.mjs` 是薄入口；`src/` 放配置、存储、令牌、命令执行与工具逻辑；`client.js` 是详情页配置 UI。
- `pnpm test`：隔离环境离线测试，含真实 React SSR。
- `pnpm run check`：隔离 headless 宿主验证激活与 `github_app_exec` 注册。
- `pnpm run check:installed`：追加安装副本检查；`dev:boot` / `dev:dump` / `clean` 由根共享脚本执行。
- 自测实现只能放在 `../scripts/dev.sh`；本目录 `scripts/dev.sh` 保持薄壳。改工具名时同步 `package.json` 的 `dsh.tools`。

## 必须保持的行为

- 模型唯一工具是 `github_app_exec`；不注册 skill，不暴露 token/status 工具。
- Host `inject` 只声明 `tools`；`connection` 通过 `ctx.inject()` 等待，其他可选服务用 `ctx.get()` 守卫读取。
- App ID、Installation ID、私钥路径、API Base、Git 身份是 volatile Config；其他运行参数仍由 bundle config 提供。设置页通过 `plugins.bundle.config` 和 `configForms` 保存，运行期路由只处理缓存状态/清理与旧配置迁移。
- 私钥只保存路径；token 与私钥内容不得进入日志、错误、Client、工具输出或路由响应。令牌缓存放在 `<DSH_HOME>/storages/dsh-github-app/`，写入须 `0700`/`0600`、原子替换；损坏数据显式报错。
- `github_app_exec` 接收 argv 数组并用 `spawn`（不经 shell）；token 仅在子进程使用。必须清理临时凭据，并对取消/超时终止整个进程组；超时后即使管道未关闭也须结束等待。仅支持 POSIX。
- 不修改用户 Git 配置。Git 身份只使用用户显式填写的值；空字段沿用本机 Git 默认值。SSH→HTTPS 重写只影响目标子进程。
- Client 只 require 宿主提供的模块；注册组件返回元素树，页面必须用真实 `react` + `react-dom/server` 测试。
- Schema 使用 value DSL：属性级 `required: true`，对象显式 `additionalProperties`。不要返回明文 token 的字段。
- 支持范围为 `^0.3.0-rc.2 || ^0.4.0-rc.1`。改兼容门禁或宿主依赖时，针对当前与旧版宿主分别运行隔离 `check`；项目版本/对外行为变更同步 README、patch 注释、开发记录与测试。

新插件模板参考可看本项目结构；设计决策和历史故障见 [`docs/DEVELOPMENT-LOG.md`](docs/DEVELOPMENT-LOG.md)。
