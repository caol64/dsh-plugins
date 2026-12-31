import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { release, source } from './release.mjs';

test('each plugin has one matching release entry, default preview and versioned install URL', () => {
    const root = new URL('../../', import.meta.url);
    const workflows = new URL('.github/workflows/', root);
    const plugins = readdirSync(root, { withFileTypes: true })
        .filter(d => d.isDirectory() && d.name.startsWith('dsh-')).map(d => d.name);
    const entries = readdirSync(workflows).filter(f => /^release-.*\.yml$/u.test(f)).map(f => {
        const yaml = readFileSync(new URL(f, workflows), 'utf8');
        const plugin = /^\s+plugin: (dsh-[a-z0-9-]+)$/mu.exec(yaml)?.[1];
        assert.ok(plugin && yaml.includes(`tags: ['${plugin}-v*']`), f);
        assert.ok(yaml.includes('uses: ./.github/workflows/_release.yml'), f);
        assert.match(yaml, /dry_run:\s*\n(?: +[^\n]+\n)*? +default: true/mu, f);
        assert.ok(yaml.includes('id-token: write'), `${f} must grant OIDC permission to the reusable workflow`);
        const readme = readFileSync(new URL(`${plugin}/README.md`, root), 'utf8');
        const manifest = JSON.parse(readFileSync(new URL(`${plugin}/package.json`, root), 'utf8'));
        const file = manifest.name.startsWith('@')
            ? `${manifest.name.slice(1).replace('/', '-')}-<version>.tgz`
            : `${manifest.name}-<version>.tgz`;
        assert.ok(readme.includes(`/releases/download/${plugin}-v<version>/${file}`), f);
        if (plugin === 'dsh-omni-article-markdown') {
            assert.ok(yaml.includes('publish_npm: true'), 'the scoped Omni plugin publishes to npm');
            assert.ok(yaml.includes('id-token: write'), f);
            assert.ok(!yaml.includes('NPM_TOKEN'), 'npm publishing must use OIDC, not a long-lived token');
        }
        return plugin;
    });
    const shared = readFileSync(new URL('_release.yml', workflows), 'utf8');
    assert.ok(shared.includes('id-token: write'), 'the reusable npm job must request OIDC');
    assert.ok(shared.includes('pnpm publish'), 'npm publishing stays pnpm-only');
    assert.ok(!shared.includes('NPM_TOKEN') && !shared.includes('NODE_AUTH_TOKEN'), 'no npm credential secret is needed');
    assert.deepEqual(entries.sort(), plugins.sort());
});

function fixture(t, version = '0.2.0', packageName = 'dsh-one') {
    const parent = realpathSync(tmpdir());
    const root = mkdtempSync(join(parent, 'dsh-release-test-'));
    t.after(() => {
        assert.equal(realpathSync(root), root);
        assert.equal(dirname(root), parent);
        rmSync(root, { recursive: true });
    });
    const options = { cwd: root, encoding: 'utf8', env: { HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' } };
    const git = (...args) => execFileSync('git', args, options).trim();
    const env = {
        RUNNER_TEMP: root, PLUGIN: 'dsh-one', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
        GITHUB_STEP_SUMMARY: join(root, 'summary'), GITHUB_REPOSITORY: 'test/plugins',
    };
    const write = (path, text) => writeFileSync(join(root, path), text);
    function commit(subject) {
        git('add', 'dsh-one', 'dsh-two');
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', subject);
        env.GITHUB_SHA = git('rev-parse', 'HEAD');
        git('update-ref', 'refs/remotes/origin/main', env.GITHUB_SHA);
    }
    git('init', '-q', '-b', 'main');
    for (const name of ['dsh-one', 'dsh-two']) {
        mkdirSync(join(root, name));
        write(`${name}/package.json`, JSON.stringify({
            name: name === 'dsh-one' ? packageName : name,
            version, main: 'index.mjs', dsh: { bundle: { patch: './cordis.patch.yml' } },
        }));
        for (const file of ['pnpm-lock.yaml', 'index.mjs', 'cordis.patch.yml']) write(`${name}/${file}`, '');
    }
    commit('initial plugins');
    mkdirSync(join(root, 'dist'));
    cpSync(join(root, 'dsh-one'), join(root, 'package'), { recursive: true });
    const file = packageName.startsWith('@')
        ? `${packageName.slice(1).replace('/', '-')}-${version}.tgz`
        : `${packageName}-${version}.tgz`;
    const pack = () => execFileSync('tar', ['-czf', `dist/${file}`, 'package'], options);
    pack();
    const run = (mode, api) => release(mode, root, env, api);
    const summary = () => readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
    return { root, env, git, commit, run, summary, write, pack, file, tag: `dsh-one-v${version}` };
}

// No real credentials or GitHub writes. Fail any unexpected request, including a write during preview.
function remote({ items = [], ref = null, annotated, corrupt = false } = {}) {
    const writes = [];
    let draft;
    async function api(path, method = 'GET', body) {
        if (method !== 'GET') writes.push({ path, method, body });
        switch (`${method} ${path}`) {
            case 'GET releases?per_page=100&page=1': return items.slice(0, 100);
            case 'GET releases?per_page=100&page=2': return items.slice(100);
            case 'POST git/refs': ref = { type: 'commit', sha: body.sha }; return;
            case 'GET git/tags/annotated': return { object: { type: 'commit', sha: annotated } };
            case 'POST releases': draft = { ...body, id: 12 }; return draft;
            case 'GET releases/12': return draft;
            case 'PATCH releases/12': return { html_url: 'https://example.invalid/' };
            default:
                if (method === 'GET' && path.startsWith('git/ref/tags/')) return ref && { object: ref };
                if (method === 'POST' && path.startsWith('releases/12/assets?name=')) {
                    draft.assets = [{
                        name: path.split('=')[1], state: 'uploaded', size: body.length,
                        digest: corrupt ? 'mismatch' : `sha256:${createHash('sha256').update(body).digest('hex')}`,
                    }];
                    return;
                }
                assert.fail(`Unexpected ${method} ${path}`);
        }
    }
    return { api, writes };
}

test('preview isolates equal versions and uses only the previous reachable, published plugin tag', async t => {
    const { env, run, summary, git, write, commit } = fixture(t);
    git('tag', 'dsh-one-v0.1.0');
    write('dsh-one/index.mjs', 'one');
    commit('change one');
    git('tag', 'dsh-one-v0.1.1');
    git('tag', 'dsh-one-v0.1.2');
    write('dsh-two/index.mjs', 'two');
    commit('change two');
    const { api, writes } = remote({ items: [
        { tag_name: 'dsh-one-v0.1.0' }, { tag_name: 'dsh-one-v0.1.1', draft: true }, { tag_name: 'v0.1.0' },
    ] });
    await run('preview', api);
    assert.match(summary(), /dsh-one-v0\.1\.0.*\n\n- .*change one/u);
    assert.doesNotMatch(summary(), /initial plugins|change two|dsh-two/u);
    assert.ok(summary().includes('/dsh-one-v0.2.0/dsh-one-0.2.0.tgz'));
    env.PLUGIN = 'dsh-two';
    await run('preview', api);
    assert.ok(summary().includes('/dsh-two-v0.2.0/dsh-two-0.2.0.tgz'));
    assert.match(summary(), /首次独立发布/u);
    assert.deepEqual(writes, []);
});

test('wrong event, tag, directory, version, checkout or non-main commit fails before any remote call', t => {
    const { root, env, git, write, commit } = fixture(t);
    for (const overrides of [
        { PLUGIN: '../dsh-one' }, { GITHUB_REF: 'refs/heads/feature' }, { GITHUB_EVENT_NAME: 'pull_request' },
        { GITHUB_SHA: 'wrong' }, { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/dsh-one-v0.1.0' },
    ]) assert.throws(() => source(root, { ...env, ...overrides }));
    const initial = env.GITHUB_SHA;
    write('dsh-one/index.mjs', 'other');
    commit('unmerged change');
    git('update-ref', 'refs/remotes/origin/main', initial);
    assert.throws(() => source(root, env), /merge-base/u);
    for (const version of ['1.0', '01.0.0', '1.0.0+build', '1.0.0-rc.01', '1.0.0-rc..1']) {
        write('dsh-one/package.json', JSON.stringify({ name: 'dsh-one', version, dsh: { bundle: { patch: 'x' } } }));
        assert.throws(() => source(root, env), /Invalid plugin/u);
    }
});

test('verify is offline and rejects unexpected or mislabeled packages', async t => {
    const { run, write, pack } = fixture(t);
    await run('verify');
    write('package/package.json', JSON.stringify({ name: 'dsh-two', version: '0.2.0' }));
    pack();
    await assert.rejects(run('verify'), /Wrong package/u);
    write('dist/other.tgz', '');
    await assert.rejects(run('verify'), /Expected only/u);
});

test('manual release creates an exact tag, uploads one verified draft asset, then publishes', async t => {
    const { env, run, tag } = fixture(t, '1.0.0-rc.1');
    const { api, writes } = remote();
    await run('publish', api);
    assert.deepEqual(writes.map(w => w.path), [
        'git/refs', 'releases', 'releases/12/assets?name=dsh-one-1.0.0-rc.1.tgz', 'releases/12',
    ]);
    assert.deepEqual(writes[0].body, { ref: `refs/tags/${tag}`, sha: env.GITHUB_SHA });
    assert.equal(writes[1].body.draft, true);
    assert.equal(writes[1].body.prerelease, true);
    assert.deepEqual(writes[3].body, { draft: false });
});

test('tag push reuses annotated tag; deleted or conflicting refs never get recreated', async t => {
    const { env, run, tag } = fixture(t);
    env.GITHUB_EVENT_NAME = 'push';
    env.GITHUB_REF = `refs/tags/${tag}`;
    const ok = remote({ ref: { type: 'tag', sha: 'annotated' }, annotated: env.GITHUB_SHA });
    await run('publish', ok.api);
    assert.equal(ok.writes[0].path, 'releases');
    for (const ref of [null, { type: 'commit', sha: 'elsewhere' }]) {
        const { api, writes } = remote({ ref });
        await assert.rejects(run('publish', api), /no longer exists|different commit/u);
        assert.deepEqual(writes, []);
    }
});

test('prior drafts and public releases even on later pages, and lookup errors, stop publication', async t => {
    const { tag, run } = fixture(t);
    for (const draft of [true, false]) {
        const items = [...Array(100).fill({ tag_name: 'other' }), { tag_name: tag, draft }];
        const { api, writes } = remote({ items });
        await assert.rejects(run('publish', api), draft ? /existing draft/u : /already published/u);
        assert.deepEqual(writes, []);
    }
    await assert.rejects(run('publish', async () => { throw new Error('rate limit'); }), /rate limit/u);
});

test('existing same-commit tag is reusable; an incorrect asset digest leaves a draft', async t => {
    const { env, run } = fixture(t);
    const { api, writes } = remote({ ref: { type: 'commit', sha: env.GITHUB_SHA }, corrupt: true });
    await assert.rejects(run('publish', api), /Draft verification failed/u);
    assert.deepEqual(writes.map(w => w.path), ['releases', 'releases/12/assets?name=dsh-one-0.2.0.tgz']);
});

test('a scoped package keeps the directory-based tag while publishing its scoped name and tarball', async t => {
    const { env, run, summary, tag, file } = fixture(t, '0.5.0', '@yz-tech/dsh-one');
    env.PUBLISH_NPM = 'true';
    const { api, writes } = remote();
    await run('preview', api);
    assert.equal(tag, 'dsh-one-v0.5.0');
    assert.equal(file, 'yz-tech-dsh-one-0.5.0.tgz');
    assert.match(summary(), /dsh plugin --profile web add "@yz-tech\/dsh-one"/u);
    assert.ok(summary().includes(`/releases/download/dsh-one-v0.5.0/${file}`));
    await run('publish', api);
    assert.equal(writes.at(-2).path, `releases/12/assets?name=${file}`);
});
