# 单独发布一个插件

每次只选一个插件。**网页默认预演，推送插件 Tag 直接正式发布。** 普通 `main` 推送和 PR 只跑 CI；旧式 `v*` 标签不会触发新发布。

| Actions 入口 | 插件目录与包名 | Tag 示例（仅示意，不代表已发布） |
|---|---|---|
| [Release · GitHub App](.github/workflows/release-github-app.yml) | `dsh-github-app` | `dsh-github-app-v0.2.0` |
| [Release · Zhihu Global Search](.github/workflows/release-zhihu.yml) | `dsh-zhihu-global-search` | `dsh-zhihu-global-search-v0.2.0` |
| [Release · Omni Article Markdown](.github/workflows/release-omni.yml) | `@yz-tech/dsh-omni-article-markdown`（目录 `dsh-omni-article-markdown`） | `dsh-omni-article-markdown-v0.5.0` |

## 准备版本

1. 仅调整目标插件 `package.json` 的 `version`。使用未发布过的 SemVer，不带 `v`；`0.3.0-rc.1` 等预发布版本会标为 GitHub Prerelease。为避免打包文件名与下载地址不一致，不支持 `+` 构建元数据。
2. 在插件目录执行 `pnpm install --frozen-lockfile`、`pnpm test` 和 `pnpm run check`。确认 README、开发记录与锁文件完整，把变更合入 `main`，等 CI 通过。
3. 确认仓库允许 GitHub Actions 使用内置 `GITHUB_TOKEN` 写入 Tag 和 Release。`release-omni.yml` 还会通过 npm Trusted Publishing（GitHub Actions OIDC）发布 npm 包；不需要配置 `NPM_TOKEN` 或写入 `.npmrc`。在 npmjs.com 的包设置中配置 Trusted Publisher：组织/用户 `caol64`、仓库 `dsh-plugins`、workflow 文件名 `release-omni.yml`，并允许 `npm publish`。工作流调用 `_release.yml` 时，npm 校验使用调用方 workflow 文件名，因此这里应填写 `release-omni.yml`。
4. 新包在 npm 上都不存在时无法预先配置 Trusted Publisher，也无法直接由 OIDC 创建；首次需要由维护者在 npm 完成一次存在性引导发布（手动登录/其他临时方式），随后配置 Trusted Publisher，后续版本再由工作流使用 OIDC 发布。工作流本身不保存任何 npm 凭据。

## 从网页预演和发布

1. 在 GitHub **Actions** 选择上表对应入口，点 **Run workflow**，选择 `main`，保留 `dry_run` 勾选。工作流针对触发时的提交执行，只测试、打包选中的插件。
2. 查看运行摘要和 Artifacts，核对提交、Tag、更新说明和实际打包文件名。Omni 的 scoped 包名为 `@yz-tech/dsh-omni-article-markdown`，pnpm 产物名为 `yz-tech-dsh-omni-article-markdown-<版本>.tgz`。预演不创建 Tag、草稿或公开 Release，也不发布 npm；摘要中的新版本链接此时可能尚不可下载。
3. 正式发布时重新选择同一入口和 `main`，**取消勾选 `dry_run`** 后运行。每次运行独立构建；如果 `main` 已前进，请先对新提交重新预演，或用下方方式指定已核对的提交。

## 用 Tag 精确指定提交

这是网页正式发布的替代方式，**不要对同一版本同时使用两种方式**。在仓库根目录执行，先确认 `HEAD` 是已合入 `main` 的目标提交。以下以 GitHub App 为例，从该提交而非本地未提交的文件读取版本：

```bash
git fetch origin main &&
  git merge-base --is-ancestor HEAD origin/main &&
  tag=$(git show HEAD:dsh-github-app/package.json | node -p '
    const { version } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    `dsh-github-app-v${version}`') &&
  git tag "$tag" HEAD && git push origin "refs/tags/$tag"
```

只推送一个 Tag，不使用 `--tags`。Tag 必须与该提交的 `<目录名>-v<版本>` 完全相同；即使包名带 `@scope/`，Tag 也不包含该 scope，以免把 `/` 放进 Release URL。工作流会拒绝不属于 `main` 历史的提交；旧提交还必须已经含有对应发布入口。

## 发布结果与失败处理

正式任务使用本次构建验证过的包，创建或复用指向同一提交的 Tag，先上传到草稿，核对后才公开。同插件发布串行，不同插件可并行。发布说明只统计该插件目录自上一个可达的同插件已发布标签以来的提交；首次发布列出近期相关提交。

在 [Releases](https://github.com/caol64/dsh-plugins/releases) 按完整 Tag 查找，核对唯一的插件 `.tgz` 和安装命令。GitHub 自动附加的源码归档是整个仓库，不是插件安装包。下载路径为 `releases/download/<目录名>-v<版本>/<实际打包文件名>`；未加 scope 的包，实际文件名为 `<包名>-<版本>.tgz`，scoped 包的文件名以 `pnpm pack` 的规则去掉 `@` 并把 `/` 换成 `-`。`Latest` 属于整个仓库，不能用 `releases/latest` 定位某个插件。历史 `v0.1.0` 等标签和附件不迁移、不覆盖。

| 状态 | 维护者操作 |
|---|---|
| 构建失败或远端查询异常 | 核对失败日志、权限与远端状态。临时故障恢复后，在原运行上选择 **Re-run all jobs**，保持提交不变。 |
| 已有同提交 Tag，但没有 Release 或草稿 | 可重跑原正式任务，无需再次推送 Tag。 |
| 残留同名草稿 | 人工核对来源、目标提交和附件；确认无误后手动完成发布，或仅在确认草稿可丢弃后移除草稿、保留 Tag，再重跑原任务。 |
| 已有公开版本，或同名 Tag 指向其他提交 | 不覆盖附件、不移动标签。需发修订时升级插件版本，合入 `main` 后重新预演。 |
| npm 发布失败（例如 Trusted Publisher 未配置、workflow 文件名不匹配、`id-token` 权限不足或版本已存在） | 核对 npm Trusted Publisher 的仓库、workflow 文件名和允许动作，确认包已存在；修复后重跑失败的 `npm` job。GitHub Release job 与 npm job 相互独立，不要覆盖已发布的 npm 版本。 |

## 接入新插件或调整流水线

- 插件放在仓库一级目录，目录名使用 `dsh-` 前缀和以连字符分隔的小写字母或数字；包名可以等于目录名，也可以使用 `@scope/<目录名>`。按 [AGENTS.md](AGENTS.md) 登记并提交 `dsh.bundle` 清单、独立 `pnpm-lock.yaml`、测试与自测入口。
- 参照现有发布入口新建 `.github/workflows/release-<简称>.yml`，更新显示名、Tag 过滤器及传给 [_release.yml](.github/workflows/_release.yml) 的固定插件目录。需要 npm 发布时传入 `publish_npm: true`，并在调用方 workflow 及 `_release.yml` 的 npm job 中授予 `id-token: write`；同时在 npmjs.com 为该包配置对应的 Trusted Publisher。同步上表、插件安装地址与开发记录。不要复制构建、发布实现。
- [CI](.github/workflows/ci.yml) 根据变更路径选取插件；共享自测、工作流和共享发布逻辑改动应覆盖全部插件。改动后在仓库根目录执行 `node --test scripts/ci/*.test.mjs scripts/release/*.test.mjs`。合并后先预演，检查只构建对应插件且未创建远端 Tag 或 Release。
