import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./changed-plugins.mjs', import.meta.url));
const plugins = ['dsh-first', 'dsh-second', 'dsh-third'];

function fixture(t) {
    const parent = realpathSync(tmpdir());
    const cwd = mkdtempSync(join(parent, 'dsh-ci-test-'));
    t.after(() => {
        assert.equal(dirname(realpathSync(cwd)), parent);
        assert.match(basename(cwd), /^dsh-ci-test-[\w-]+$/u);
        rmSync(cwd, { recursive: true, force: true });
    });
    const env = { HOME: cwd, DSH_HOME: join(cwd, '.dsh'), PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' };
    const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
    function write(path, text = path) {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), text);
    }
    function snapshot() {
        git('add', '--all');
        git('-c', 'user.name=CI test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
        return git('rev-parse', 'HEAD');
    }
    function select(base, head, event = 'push') {
        const output = execFileSync(process.execPath, [script], {
            cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...env, BASE_SHA: base, HEAD_SHA: head, GITHUB_EVENT_NAME: event },
        });
        assert.match(output, /^plugins=\[.*\]\n$/u);
        return JSON.parse(output.slice('plugins='.length));
    }
    git('init', '-q', '-b', 'main');
    for (const name of plugins) {
        write(`${name}/package.json`, JSON.stringify({ name, dsh: { bundle: { patch: 'patch.yml' } } }));
    }
    write('dsh-first/entry');
    return { git, write, snapshot, select, initial: snapshot() };
}

test('push selects only changed plugins across all pushed commits; unrelated edits skip', t => {
    const { write, snapshot, select, initial } = fixture(t);
    write('README.md');
    const docs = snapshot();
    assert.deepEqual(select(initial, docs), []);
    write('dsh-first/test/with\nnewline');
    const one = snapshot();
    assert.deepEqual(select(docs, one), ['dsh-first']);
    write('dsh-third/index.mjs');
    assert.deepEqual(select(docs, snapshot()), ['dsh-first', 'dsh-third']);
});

test('PR compares head against merge base, ignoring later edits on main', t => {
    const { git, write, snapshot, select, initial } = fixture(t);
    write('dsh-second/main-only');
    const base = snapshot();
    git('switch', '-qc', 'pr', initial);
    write('dsh-third/pr-only');
    assert.deepEqual(select(base, snapshot(), 'pull_request'), ['dsh-third']);
});

test('a cross-plugin move selects both sides; deleted files still select their plugin', t => {
    const { git, snapshot, select, initial } = fixture(t);
    git('mv', 'dsh-first/entry', 'dsh-second/entry');
    const moved = snapshot();
    assert.deepEqual(select(initial, moved), ['dsh-first', 'dsh-second']);
    git('rm', 'dsh-second/entry');
    const deleted = snapshot();
    assert.deepEqual(select(moved, deleted), ['dsh-second']);
    git('rm', '-r', 'dsh-third');
    assert.deepEqual(select(deleted, snapshot()), ['dsh-first', 'dsh-second']);
});

test('every shared workflow or script selects all plugins', t => {
    const { write, snapshot, select, initial } = fixture(t);
    let previous = initial;
    for (const path of ['scripts/dev.sh', '.github/workflows/ci.yml', 'scripts/release/lib.mjs', 'scripts/ci/lib.mjs']) {
        write(path);
        const head = snapshot();
        assert.deepEqual(select(previous, head), plugins, path);
        previous = head;
    }
});

test('new branch, malformed ref and missing commits all fall back to the full matrix', t => {
    const { select, initial } = fixture(t);
    for (const base of ['0'.repeat(40), '--all', 'a'.repeat(40)]) {
        assert.deepEqual(select(base, initial), plugins);
    }
});

test('bad plugin manifests fail instead of silently excluding the plugin', t => {
    const { write, snapshot, select, initial } = fixture(t);
    write('dsh-second/package.json', '{}');
    const head = snapshot();
    assert.throws(() => select(initial, head), /Invalid plugin directory or manifest: dsh-second/u);
});

test('a scoped package name that matches its plugin directory is accepted', t => {
    const { write, snapshot, select, initial } = fixture(t);
    write('dsh-first/package.json', JSON.stringify({
        name: '@yz-tech/dsh-first',
        dsh: { bundle: { patch: 'patch.yml' } },
    }));
    assert.deepEqual(select(initial, snapshot()), ['dsh-first']);
});
