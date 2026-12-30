# AGENTS.md — dsh-zhihu-global-search

仅记录本插件的开发约束；通用规则见 [`../AGENTS.md`](../AGENTS.md)。

## 结构与命令

- `index.mjs` 注册工具与配置；`src/search.mjs` 编排请求，`endpoint.mjs` 组请求，`respond.mjs` 解析响应，`secret-store.mjs` 管密钥，`settings*.mjs` 实现设置页 Host 路由。
- `client.js` 注册插件详情页配置。`pnpm test` 使用离线 fetch 替身并以真实 React SSR 验证页面；`pnpm run check` 使用隔离 headless 宿主验证 `zhihu_global_search` 已注册。
- `check:installed`、`dev:boot`、`dev:dump`、`clean` 委托根共享脚本；不复制自测实现。工具名变更同步 `package.json` 的 `dsh.tools`。

## 必须保持的行为

- Host 只将 `tools` 作为必需 inject；可选服务安全读取，`connection` 异步等待。缺少 Web carrier 不得阻止工具注册。
- Access Secret 只从插件自有 store 读取；无环境变量回退。存于 `<DSH_HOME>/storages/dsh-zhihu-global-search/`（可配置目录），目录/文件权限为 `0700`/`0600`，原子写；损坏数据显式报错。禁止写共享凭据文件。
- 密钥不可进入配置、日志、错误、设置页状态、路由响应、工具输出或模型上下文。Client 只提交 secret 到唯一 exact Fetch 路由；可选 Config 走 `configForms`。保存留空代表不变；不要新增移除按钮或读取密钥的接口。
- 设置页通过 `plugins.bundle.config` 注册；Client 只能 require 已验证的宿主种子模块，`locale`/`configForms` 是服务。注册项返回元素树；页面用真实 React SSR 测试，手写 hook 替身不能代替。
- 响应解析保留候选键/容器兼容；结构无法识别时保留原始 `Data` 于 `items[0].raw`。由于按次计费，仅 timeout/network/upstream 各重试一次；auth/quota/risk/argument 不重试。
- `search_db` 限定为 `all`/`realtime`/`static`；不要虚构分页游标。工具描述需清晰表达相对内置 `web_search` 的优先使用理由与失败回退，并由测试守护长度和文案。
- 不注册 skill，不增加运行时依赖。配置键、API/错误映射或外部行为变化时，同步 README、patch 注释、开发记录与测试；新增运行时文件同步 package `files` 与 manifest 测试。

设计决策与踩坑记录见 [`docs/DEVELOPMENT-LOG.md`](docs/DEVELOPMENT-LOG.md)。
