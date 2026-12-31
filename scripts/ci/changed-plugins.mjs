import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const plugins = readdirSync('.', { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('dsh-'))
    .map(entry => entry.name)
    .sort();

// Never silently drop a plugin from CI because its manifest broke.
for (const dir of plugins) {
    const manifest = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
    const scopedName = new RegExp(`^@[a-z0-9][a-z0-9._-]*/${dir}$`, 'u');
    if (!/^dsh-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(dir) ||
        (manifest.name !== dir && !scopedName.test(manifest.name ?? '')) || !manifest.dsh?.bundle) {
        throw new Error(`Invalid plugin directory or manifest: ${dir}`);
    }
}

function selectPlugins(event, base, head) {
    if (!['push', 'pull_request'].includes(event) ||
        ![base, head].every(sha => /^[0-9a-f]{40}$/u.test(sha) && !/^0+$/u.test(sha))) {
        return plugins;
    }

    let paths;
    try {
        // PRs compare against the fork point, not changes since merged into main.
        // Disable rename detection to see both sides of moves between plugins.
        const range = event === 'pull_request' ? ['--merge-base', base, head] : [base, head];
        paths = execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', ...range, '--'], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        }).split('\0');
    } catch {
        console.warn('Cannot compare commits; testing all plugins.');
        return plugins;
    }

    const changed = new Set();
    for (const path of paths) {
        if (path === 'scripts/dev.sh' || path.startsWith('.github/workflows/') ||
            path.startsWith('scripts/release/') || path.startsWith('scripts/ci/')) {
            return plugins;
        }
        const [dir] = path.split('/', 1);
        // A removed or renamed plugin can no longer be run at its old path.
        if (dir.startsWith('dsh-') && !plugins.includes(dir)) return plugins;
        changed.add(dir);
    }
    return plugins.filter(dir => changed.has(dir));
}

const selected = selectPlugins(process.env.GITHUB_EVENT_NAME, process.env.BASE_SHA, process.env.HEAD_SHA);
console.log(`plugins=${JSON.stringify(selected)}`);
