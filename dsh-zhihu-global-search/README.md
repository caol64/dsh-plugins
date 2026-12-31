---
description: "DeepSeek Harness plugin exposing Zhihu Open Platform global search as a native tool, with the Access Secret kept in the plugin's own store."
---

# dsh-zhihu-global-search

通过知乎开放平台全网搜索接口提供 DSH 工具 `zhihu_global_search`。搜索按次计费；请使用有额度限制的 Access Secret，并谨慎控制调用频率。

## 安装与卸载

安装到 Web profile：

```bash
dsh plugin --profile web add "github:caol64/dsh-plugins#path:/dsh-zhihu-global-search"
```

或从 [Releases](https://github.com/caol64/dsh-plugins/releases) 安装指定版本。找到 `dsh-zhihu-global-search-v` 开头的标签，将下面两处 `<version>` 替换为同一版本号（不含 `v`）：

```bash
dsh plugin --profile web add "https://github.com/caol64/dsh-plugins/releases/download/dsh-zhihu-global-search-v<version>/dsh-zhihu-global-search-<version>.tgz"
```

也可安装本地目录：

```bash
dsh plugin --profile web add "/path/to/dsh-zhihu-global-search"
```

安装后重启宿主；更新后同样需要重启。

```bash
dsh plugin --profile web remove dsh-zhihu-global-search
```

要求 Node.js `>=22.19.0`、DSH `0.3.0` 或 `0.4.0` 系列。

## 配置 Access Secret

先在 [知乎开放平台](https://developer.zhihu.com) 申请 Access Secret。重启后打开 **Plugins → 知乎全网搜索 → Settings**，粘贴密钥并使用页面底部的 **保存 / Save** 按钮保存。

- 密钥保存在插件自己的目录：默认 `<DSH_HOME>/storages/dsh-zhihu-global-search/secret.json`，目录权限 `0700`、文件权限 `0600`；页面会显示实际存储位置。
- 已配置时留空表示保留当前密钥；输入新值会替换。密钥不会显示在页面、日志或工具结果中。
- 插件不读取环境变量，也不把密钥写入 profile 配置或共享凭据文件。
- 要清除密钥，按页面显示的位置删除 `secret.json`。若卸载插件后也要删除本地密钥，需自行清理对应存储文件/目录。

同一设置页的可选项也使用底部 **保存 / Save** 保存：

| 设置 | 默认值 | 说明 |
|---|---|---|
| `secretStoreDir` | 插件默认目录 | 自定义密钥目录；修改不会搬移已有密钥 |
| `baseURL` | `https://developer.zhihu.com` | API 网关/代理，必须为 HTTP(S) URL |
| `timeoutMs` | `30000` | 单次请求超时（毫秒） |

保存后立即生效，无需重启。也可在 profile 的 `cordis.patch.yml` 覆盖可选配置；该配置块使用替换语义，修改时保留需要的其他字段。

## 使用工具

| 参数 | 说明 |
|---|---|
| `query` | 必填搜索词 |
| `count` | 结果数，范围 `1–20`，越界会钳制 |
| `filter` | 可选，上游过滤表达式 |
| `search_db` | `all`、`realtime` 或 `static` |
| `max_chars` | 渲染文本预算 |

返回结构化结果，包括标题、链接、摘要、作者、时间及上游原始对象。若上游结构无法识别，原始数据仍会保留。工具不提供分页游标。

模型在知乎或广泛网页搜索时会优先使用此工具；仅在搜索失败时回退到内置 `web_search`。

网络、超时或上游服务故障最多重试一次；认证、额度、风控和参数错误不重试。额度错误通常需要在知乎平台检查密钥状态或可用额度。

## 许可证

MIT。
