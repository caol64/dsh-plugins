# @yz-tech/dsh-omni-article-markdown

English | [简体中文](README.md)

A DeepSeek Harness plugin that converts web articles or local HTML files to Markdown. It provides a single native tool, `md_article`, and calls the locally installed [墨探 (`mdcli`)](https://github.com/caol64/omni-article-markdown) without running a long-lived MCP process.

## Why agents need 墨探

When an agent fetches pages with a local tool like `curl`, it gets raw content mixed with HTML tags, ads, scripts, and style noise — hard to use directly. Built-in client fetchers such as `web_fetch`, on the other hand, usually depend on a cloud service and are billed per call or by data volume.

墨探 closes that gap: fetching, main-content extraction, and Markdown conversion all run locally on your machine, for free, and the clean Markdown goes straight to the agent. It also scales to bulk crawling without extra charges.

## Installation and uninstallation

Install from npm (recommended):

```bash
dsh plugin --profile web add "@yz-tech/dsh-omni-article-markdown"
```

Or install the GitHub subdirectory (the app name is also the profile name; use `web` for the Web GUI):

```bash
dsh plugin --profile web add "github:caol64/dsh-plugins#path:/dsh-omni-article-markdown"
```

Or install a specific version from [Releases](https://github.com/caol64/dsh-plugins/releases). Find a tag starting with `dsh-omni-article-markdown-v` and replace both `<version>` placeholders with the same version number (without a leading `v`):

```bash
dsh plugin --profile web add "https://github.com/caol64/dsh-plugins/releases/download/dsh-omni-article-markdown-v<version>/yz-tech-dsh-omni-article-markdown-<version>.tgz"
```

You can also install a local directory:

```bash
dsh plugin --profile web add "/path/to/dsh-omni-article-markdown"
```

Restart the host after installation; a running DSH does not reload new code automatically. For Git installs, run `add` again to update. If pnpm reuses a stale copy, remove `node_modules/@yz-tech/dsh-omni-article-markdown` from the profile and reinstall.

If the legacy package `dsh-omni-article-markdown` is installed, remove it first to avoid loading two plugins that provide the same tool:

```bash
dsh plugin --profile web remove dsh-omni-article-markdown
```

To uninstall the current package:

```bash
dsh plugin --profile web remove "@yz-tech/dsh-omni-article-markdown"
```

Requires Node.js `>=22.19.0` and DSH `0.3.0` or `0.4.0`. **Install mdcli separately**; the plugin does not install or upgrade it:

```bash
pipx install omni-article-markdown
# or
uv tool install omni-article-markdown
```

## Configuration

Open **Plugins → Omni article → Settings**. The plugin searches `PATH`, pipx/uv tool directories, and common installation locations; you can also enter the `mdcli` executable path manually.

| Setting | Default | Description |
|---|---:|---|
| `command` | Auto-detected | Path to the `mdcli` executable |
| `timeoutMs` | `120000` | Timeout for one conversion |
| `installTimeoutMs` | `600000` | Used only when installing Chromium |
| `noVerifySsl` | `false` | Skip SSL certificate verification; enable only when necessary |

Changes take effect immediately after saving; no restart is required. Configuration can also be edited in the profile's `cordis.patch.yml`; config blocks replace values instead of merging, so keep any other keys you still need.

If Playwright/Chromium is missing, the plugin tries to install Chromium using mdcli's own Python environment and retries; it never installs mdcli. Certificate verification is enabled by default.

## Using the tool

| Parameter | Description |
|---|---|
| `url_or_path` | Required: an HTTP(S) URL, a `file://` URL, or a local `.html` / `.htm` / `.xhtml` file path |
| `truncate_tokens` | Optional positive integer; truncates Markdown to the requested token budget and requires mdcli `>=0.2.4` |

Relative file paths are resolved against the DSH session working directory. The tool returns Markdown; it does not save files or return raw HTML. The plugin retries timeout, SSL, and connection errors once each.

## Troubleshooting

- **mdcli not found**: confirm it is installed through pipx/uv, or enter its absolute path on the Settings page.
- **`--truncate` is not supported**: upgrade mdcli to `0.2.4` or newer.
- **Chromium is missing**: let the plugin install it automatically; if that fails, run `python -m playwright install chromium` with the Python environment used by mdcli.
- **SSL errors**: fix the target site's certificate chain first; enable `noVerifySsl` only for sites you trust.
- **Extraction failed**: confirm the URL is reachable and the site is supported; report issues to [omni-article-markdown issues](https://github.com/caol64/omni-article-markdown/issues).

## License

MIT. `mdcli` is installed separately.
