# dsh-github-app

为 DSH 提供 `github_app_exec`：按请求签发短时、可按仓库和权限收窄的 GitHub App Installation Token，并在注入令牌的环境中运行 `gh`、`git` 等命令。支持 GitHub.com 与 GitHub Enterprise Server。

## 安装、更新与卸载

在 Web profile 安装 GitHub 仓库子目录：

```bash
dsh plugin --profile web add "github:caol64/dsh-plugins#path:/dsh-github-app"
```

或安装本地目录：

```bash
dsh plugin --profile web add "/path/to/dsh-github-app"
```

也可从 [Releases](https://github.com/caol64/dsh-plugins/releases) 安装指定版本。找到 `dsh-github-app-v` 开头的标签，将下面两处 `<version>` 替换为同一版本号（不含 `v`）：

```bash
dsh plugin --profile web add "https://github.com/caol64/dsh-plugins/releases/download/dsh-github-app-v<version>/dsh-github-app-<version>.tgz"
```

安装或更新后重启 DSH；运行中的宿主不会自动加载新代码。更新 Git 安装重新执行 `add` 即可。若 pnpm 因版本未变复用了旧拷贝，删除对应 profile 中的 `node_modules/dsh-github-app` 后重装。

```bash
dsh plugin --profile web remove dsh-github-app
```

卸载不会自动删除 `<DSH_HOME>/storages/dsh-github-app/` 中的缓存；确认不再需要后可自行清理。

要求 Node.js `>=22.19.0`、DSH `0.3.0` 或 `0.4.0` 系列，以及 macOS/Linux（命令执行使用 POSIX `GIT_ASKPASS`）。

## 创建 GitHub App

1. 在 GitHub **Settings → Developer settings → GitHub Apps** 创建 App；不需要 Webhook。
2. 只授予所需仓库与权限（例如需要 push 时才给 Contents 写权限；Metadata 保持必需的只读）。
3. 记录 **App ID**，生成并安全保存 `.pem` 私钥；建议限制文件权限：

   ```bash
   chmod 600 /path/to/private-key.pem
   ```

4. 将 App 安装到目标账号/组织，并选择可访问的仓库。Installation ID 是安装设置 URL 末尾的数字。

## 配置

重启后打开 **Plugins → GitHub App → Settings**，填写：

| 字段 | 说明 |
|---|---|
| App ID / Installation ID | 上一步记录的数字 ID |
| Private key path | `.pem` 文件路径；支持 `~`。插件保存路径，不会把私钥内容上传到页面 |
| GitHub API Base URL | 默认 `https://api.github.com`；Enterprise 可填 `https://<host>/api/v3` |
| Git 用户名 / 邮箱 | 可选，彼此独立；仅影响插件启动的 Git 子进程，不修改本机 Git 配置 |

保存后设置即时生效，不需重启。页面展示缓存状态但不显示 token；“清除令牌缓存”不会删除配置或私钥。配置表单会检查私钥是否可读，并提示权限过宽等问题。

可选 Git 身份由你填写，插件不会推断。留空字段沿用本机 `git config` 的默认身份。SSH GitHub remote 会在本次命令中转为 HTTPS，不会更改仓库 remote 或 `~/.ssh/config`。

## 使用工具

模型可调用唯一工具 `github_app_exec`：

| 参数 | 用途 |
|---|---|
| `command` | 必填，命令及参数组成的字符串数组；默认不经过 shell |
| `cwd` | 可选工作目录；相对路径按 DSH 会话目录解析 |
| `repositories` | 可选仓库范围；省略时使用 App 安装可访问的仓库 |
| `permissions` | 可选权限收窄，如 `{"contents":"read"}`；省略时使用安装权限 |
| `force` | `true` 时忽略有效缓存并重新签发 token |

调用示例：

- `["gh", "pr", "list", "-R", "owner/repo"]`
- `["git", "push", "origin", "HEAD"]`（设置 `cwd` 为仓库目录）
- `["git", "tag", "-a", "v1.0", "-m", "release v1.0"]`

结果包含退出码、stdout、stderr 和是否截断。非零退出码作为结果返回；命令超时会终止整个进程组。Commit/tag 请提供 `-m <message>`，不会打开交互式编辑器。

**安全提示：**该工具会运行调用方指定的命令，并在子进程中提供短时令牌。不要给不可信代理不必要的仓库访问或写权限；同一操作系统用户下拥有任意 shell 权限的进程仍可能访问该用户可读的私钥文件。

## 可选高级设置

一般无需修改。以下键可在 profile 的 `cordis.patch.yml` 中调整：

```yaml
- id: github-app
  config:
    storeDir: /path/to/store
    refreshBufferSeconds: 300
    apiTimeoutMs: 20000
    execTimeoutMs: 120000
    maxOutputChars: 64000
```

配置块使用替换语义；修改时确认保留其他需要的设置。缓存目录默认是 `<DSH_HOME>/storages/dsh-github-app`。

## 常见问题

- **API 401/404/422**：检查 App ID、Installation ID、私钥路径、安装仓库和权限；确保 API Base URL 对应 GitHub Enterprise 实例。
- **`git push` 失败**：确认 App 已安装到目标仓库并有 Contents 写权限；检查 `cwd` 与 remote。
- **命令超时**：可提高 `execTimeoutMs`，但应保留合理上限。
- **Access token**：不会作为工具结果返回；令牌缓存位于插件专属目录，短时有效并自动清理。

## 许可证

MIT。
