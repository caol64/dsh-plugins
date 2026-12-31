import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// pnpm archive names and tag URLs use the same version (no +build suffix).
function validVersion(value) {
    if (typeof value !== 'string') return false;
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9a-zA-Z.-]+))?$/u.exec(value);
    return !!match && (!match[4] || match[4].split('.').every(part => part && !/^0\d+$/u.test(part)));
}

function validPackageName(value) {
    return typeof value === "string" &&
        /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u.test(value);
}

function packageFileName(name, version) {
    return `${name.startsWith("@") ? name.slice(1).replace("/", "-") : name}-${version}.tgz`;
}

function git(root, ...args) {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
}

export function source(root, env) {
    const { PLUGIN: dir, GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_SHA: sha } = env;
    if (!/^dsh-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(dir) || !lstatSync(join(root, dir)).isDirectory()) {
        throw new Error('Expected a top-level dsh-* plugin directory');
    }
    for (const file of ['package.json', 'pnpm-lock.yaml']) {
        if (!lstatSync(join(root, dir, file)).isFile()) throw new Error(`Invalid ${file}`);
    }
    const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
    const { name, version } = pkg;
    const scopedName = new RegExp(`^@[a-z0-9][a-z0-9._-]*/${dir}$`, "u");
    if (!validPackageName(name) || (name !== dir && !scopedName.test(name)) ||
        !pkg.dsh?.bundle?.patch || !validVersion(version)) {
        throw new Error(`Invalid plugin name, bundle or version: ${dir}`);
    }
    // Tags stay directory-based so scoped package names never put `/` in a
    // release URL; the npm package keeps its scoped `name` in the manifest.
    const tag = `${dir}-v${version}`;
    if (event === 'workflow_dispatch' ? ref !== 'refs/heads/main' : event !== 'push' || ref !== `refs/tags/${tag}`) {
        throw new Error(`Run on main or push exactly ${tag}`);
    }
    if (sha !== git(root, 'rev-parse', 'HEAD')) throw new Error('Checkout does not match the triggering commit');
    git(root, 'merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main');
    return { dir, name, version, tag, sha, event, file: packageFileName(name, version),
        npm: env.PUBLISH_NPM === 'true' };
}

export function verifyArchive(dist, plugin) {
    const files = readdirSync(dist);
    const path = join(dist, plugin.file);
    if (files.length !== 1 || files[0] !== plugin.file || !lstatSync(path).isFile()) {
        throw new Error(`Expected only ${plugin.file} in ${dist}`);
    }
    const tar = (...args) => execFileSync('tar', args, { encoding: 'utf8' });
    const pkg = JSON.parse(tar('-xOzf', path, 'package/package.json'));
    if (pkg.name !== plugin.name || pkg.version !== plugin.version) throw new Error('Wrong package or version');
    const entries = new Set(tar('-tzf', path).split('\n'));
    for (const entry of [pkg.main, pkg.dsh?.bundle?.patch, ...(pkg.dsh?.client ? [pkg.exports?.['./client']] : [])]) {
        if (!entry || !entries.has(`package/${entry.replace(/^\.\//u, '')}`)) {
            throw new Error(`Missing package entry: ${entry}`);
        }
    }
    return readFileSync(path);
}

export function notes(root, repo, plugin, releases) {
    const { dir, name, tag, sha, file, npm } = plugin;
    const prefix = `${dir}-v`;
    const reachable = new Set(git(root, 'tag', '--merged', sha, '--list', `${prefix}*`).split('\n'));
    const previous = releases.filter(r => !r.draft && r.tag_name !== tag && reachable.has(r.tag_name) &&
        validVersion(r.tag_name.slice(prefix.length)))
        .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0]?.tag_name;
    const range = previous ? `refs/tags/${previous}..${sha}` : sha;
    const log = git(root, 'log', '--format=%h %s', '-30', range, '--', dir);
    const changes = log ? log.split('\n').map(s => `- ${s.replace(/[<>`]/gu, '')}`).join('\n') : '无目录变更。';
    const url = `https://github.com/${repo}/releases/download/${tag}/${file}`;
    const npmSection = npm
        ? `### 从 npm 安装\n\n\`\`\`bash\ndsh plugin --profile web add "${name}"\n\`\`\`\n\n`
        : '';
    return `### ${previous ? `自 ${previous} 起的变更` : '首次独立发布'}（最近 30 条）\n\n${changes}\n\n` +
        npmSection +
        `### 从 GitHub Release 安装\n\n\`\`\`bash\ndsh plugin --profile web add "${url}"\n\`\`\`\n`;
}

// Only a missing tag is an expected 404. Auth, rate-limit and other errors stop publication.
function github(repo, token) {
    if (!token || !/^[\w.-]+\/[\w.-]+$/u.test(repo)) throw new Error('GitHub repository and token required');
    return async (path, method = 'GET', body) => {
        const upload = Buffer.isBuffer(body);
        const host = upload ? 'uploads.github.com' : 'api.github.com';
        const response = await fetch(`https://${host}/repos/${repo}/${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': upload ? 'application/gzip' : 'application/json',
            },
            body: upload ? body : JSON.stringify(body),
        });
        if (response.status === 404 && path.startsWith('git/ref/tags/')) return null;
        if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}; inspect the tag and drafts`);
        return response.json();
    };
}

async function checkTag(api, plugin) {
    const { tag, sha } = plugin;
    const ref = await api(`git/ref/tags/${tag}`);
    if (ref === null) return false;
    let object = ref.object;
    // Accept both lightweight and annotated tags; compare the peeled commit.
    while (object.type === 'tag') object = (await api(`git/tags/${object.sha}`)).object;
    if (object.type !== 'commit' || object.sha !== sha) throw new Error(`${tag} points to a different commit`);
    return true;
}

export async function release(mode, root, env, api) {
    if (!['preview', 'verify', 'publish'].includes(mode)) throw new Error('Expected preview, verify or publish');
    const plugin = source(root, env);
    const { name, version, sha, tag, file } = plugin;
    const archive = mode === 'preview' ? null : verifyArchive(join(env.RUNNER_TEMP, 'dist'), plugin);
    if (mode === 'verify') return;
    api ??= github(env.GITHUB_REPOSITORY, env.GH_TOKEN);
    const releases = [];
    for (let page = 1; ; page++) {
        const items = await api(`releases?per_page=100&page=${page}`);
        releases.push(...items);
        if (items.length < 100) break;
    }
    const body = notes(root, env.GITHUB_REPOSITORY, plugin, releases);
    const title = `${name} v${version}`;
    if (mode === 'preview') {
        appendFileSync(env.GITHUB_STEP_SUMMARY, `## ${title} · ${tag}\n\nCommit: ${sha}\n\n${body}`);
        return;
    }
    const existing = releases.find(r => r.tag_name === tag);
    if (existing) throw new Error(existing.draft ? `Inspect existing draft for ${tag}` : `${tag} already published`);
    if (!await checkTag(api, plugin)) {
        if (plugin.event !== 'workflow_dispatch') throw new Error(`Pushed tag ${tag} no longer exists`);
        await api('git/refs', 'POST', { ref: `refs/tags/${tag}`, sha });
    }
    const draft = await api('releases', 'POST', {
        tag_name: tag, target_commitish: sha, name: title, body, draft: true, prerelease: version.includes('-'),
    });
    const path = `releases/${draft.id}`;
    await api(`${path}/assets?name=${file}`, 'POST', archive);
    const current = await api(path);
    const [asset] = current.assets;
    const digest = `sha256:${createHash('sha256').update(archive).digest('hex')}`;
    if (!current.draft || current.tag_name !== tag || current.assets.length !== 1 || asset.name !== file ||
        asset.state !== 'uploaded' || asset.size !== archive.length || asset.digest !== digest) {
        throw new Error(`Draft verification failed; inspect ${tag} before retrying`);
    }
    if (!await checkTag(api, plugin)) throw new Error(`Missing tag ${tag}; inspect draft`);
    const published = await api(path, 'PATCH', { draft: false });
    appendFileSync(env.GITHUB_STEP_SUMMARY, `Published [${title}](${published.html_url})\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await release(process.argv[2], process.cwd(), process.env);
}
