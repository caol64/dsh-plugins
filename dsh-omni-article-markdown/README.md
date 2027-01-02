# @yz-tech/dsh-omni-article-markdown

[English](README.en.md) | 简体中文

将网页文章或本地 HTML 转成 Markdown 的 DSH 插件，提供唯一工具 `md_article`。插件调用本机的 [墨探 `mdcli`](https://github.com/caol64/omni-article-markdown)，不启动常驻 MCP 进程。

## 为什么 Agent 需要墨探

Agent 用 `curl` 之类的纯本地工具抓取网页时，拿到的是混杂着 HTML 标签、广告、脚本和样式噪声的原始内容，难以直接使用；而 `web_fetch` 这类客户端内置抓取工具往往依赖云端，并按调用次数或数据量计费。

墨探恰好补上这一环：抓取、正文提取与 Markdown 转换全部在本机完成，纯本地运行、免费，输出的干净 Markdown 可以直接交给 Agent。同时，它也适合大规模批量抓取，不会产生额外费用。

## 安装与卸载

推荐从 npm 安装：

```bash
dsh plugin --profile web add "@yz-tech/dsh-omni-article-markdown"
```

也可安装 GitHub 子目录（应用名同时是 profile 名；Web GUI 使用 `web`）：

```bash
dsh plugin --profile web add "github:caol64/dsh-plugins#path:/dsh-omni-article-markdown"
```

或从 [Releases](https://github.com/caol64/dsh-plugins/releases) 安装指定版本。找到 `dsh-omni-article-markdown-v` 开头的标签，将下面两处 `<version>` 替换为同一版本号（不含 `v`）：

```bash
dsh plugin --profile web add "https://github.com/caol64/dsh-plugins/releases/download/dsh-omni-article-markdown-v<version>/yz-tech-dsh-omni-article-markdown-<version>.tgz"
```

也可安装本地目录：

```bash
dsh plugin --profile web add "/path/to/dsh-omni-article-markdown"
```

安装后重启宿主；运行中的 DSH 不会自动加载新版本。Git 安装更新时重新执行 `add`。如 pnpm 复用了旧副本，可删除该 profile 中的 `node_modules/@yz-tech/dsh-omni-article-markdown` 后重装。

如果之前安装过旧包名 `dsh-omni-article-markdown`，请先移除旧包，避免同时加载两个提供相同工具的插件：

```bash
dsh plugin --profile web remove dsh-omni-article-markdown
```

卸载当前安装的包：

```bash
dsh plugin --profile web remove "@yz-tech/dsh-omni-article-markdown"
```

要求 Node.js `>=22.19.0`，DSH `0.3.0` 或 `0.4.0` 系列。**还需单独安装 mdcli**；插件不会安装或升级它：

```bash
pipx install omni-article-markdown
# 或
uv tool install omni-article-markdown
```

## 配置

打开 **Plugins → Omni article → Settings**。插件会探测 `PATH`、pipx/uv 工具目录及常见安装位置；也可以手动填写 `mdcli` 可执行文件路径。

| 设置 | 默认值 | 说明 |
|---|---:|---|
| `command` | 自动探测 | `mdcli` 可执行文件路径 |
| `timeoutMs` | `120000` | 单次转换超时 |
| `installTimeoutMs` | `600000` | 仅在补装 Chromium 时使用 |
| `noVerifySsl` | `false` | 跳过 SSL 证书校验；仅在确有需要时开启 |

保存立即生效，不需重启。配置也可在 profile 的 `cordis.patch.yml` 中修改；配置块使用替换语义，修改时保留需要的其他键。

缺少 Playwright/Chromium 时，插件会尝试使用 mdcli 自身的 Python 环境补装 Chromium 并重试；不会安装 mdcli。证书校验默认开启。

## 使用工具

| 参数 | 说明 |
|---|---|
| `url_or_path` | 必填：HTTP(S) URL、`file://` URL 或本地 `.html` / `.htm` / `.xhtml` 文件路径 |
| `truncate_tokens` | 可选正整数；按约定 token 数截断 Markdown，需 mdcli `>=0.2.4` |

相对文件路径按 DSH 会话工作目录解析。返回 Markdown；不保存文件，也不返回原始 HTML。插件对超时、SSL 和连接错误各重试一次。

## 故障排查

- **找不到 mdcli**：确认已通过 pipx/uv 安装；在设置页指定绝对路径。
- **不支持 `--truncate`**：升级 mdcli 至 `0.2.4` 或更高版本。
- **缺少 Chromium**：让插件完成自动安装；失败时按 mdcli 使用的 Python 环境执行 `python -m playwright install chromium`。
- **SSL 错误**：优先修复目标站证书链；仅对可信站点考虑开启 `noVerifySsl`。
- **提取失败**：确认 URL 可访问且内容并非不支持的站点；可在 [omni-article-markdown issues](https://github.com/caol64/omni-article-markdown/issues) 反馈。

## 许可证

MIT。`mdcli` 需单独安装。
