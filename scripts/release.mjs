#!/usr/bin/env node
/**
 * Release script.
 *
 * Usage: npm run release -- <bugfix|minor|major> [--no-publish]
 *
 * Bumps every sub-package to one consistent version — anchored on the extension's current
 * version, the released artifact — updates the workspace dependency pins, builds the
 * workspace, and packages the VSIX into release/. Then it publishes: commits the version
 * bumps and the VSIX, tags the release, pushes the commit and tag to the github remote,
 * and creates the GitHub release with the VSIX attached. Pass --no-publish to stop after
 * packaging; pushing to other remotes stays with the caller.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const KINDS = { bugfix: 'patch', minor: 'minor', major: 'major' };
const args = process.argv.slice(2);
const publish = !args.includes('--no-publish');
const kind = args.find((arg) => !arg.startsWith('--'));
if (!(kind in KINDS)) {
    console.error(`Usage: npm run release -- <${Object.keys(KINDS).join('|')}>`);
    process.exit(1);
}

const PACKAGES = ['packages/language', 'packages/extension', 'packages/transform'];
const WORKSPACE_DEPS = ['crete-language', 'crete-transform'];

const pkgFile = (dir) => join(root, dir, 'package.json');
const readText = (file) => readFileSync(file, 'utf8');

// The extension carries the released version; the other packages follow it.
const currentVersion = JSON.parse(readText(pkgFile('packages/extension'))).version;
const nextVersion = bump(currentVersion, KINDS[kind]);

// 1. Bump the sub-packages and every workspace dependency pin to the new version.
for (const dir of PACKAGES) {
    const file = pkgFile(dir);
    let text = readText(file);
    text = replaceOnce(text, /^(\s*)"version":\s*"[^"]*"/m, `$1"version": "${nextVersion}"`);
    for (const dep of WORKSPACE_DEPS) {
        text = text.replace(new RegExp(`("${dep}":\\s*")([^"]*)(")`), `$1${nextVersion}$3`);
    }
    writeFileSync(file, text);
    console.log(` bumped ${dir} -> ${nextVersion}`);
}

// 2. Build the whole workspace (language, transform, extension).
console.log(' building…');
execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });

// 3. Package the VSIX into release/.
const out = join(root, 'release', `vscode-crete-${nextVersion}.vsix`);
console.log(` packaging ${out}…`);
execFileSync('npx', ['--yes', '@vscode/vsce', 'package', '--out', out], {
    cwd: join(root, 'packages/extension'),
    stdio: 'inherit'
});

if (!publish) {
    console.log(`\nPackaged vscode-crete ${nextVersion} (${out}). Next: review and commit the version bumps and the VSIX.`);
    process.exit(0);
}

// 4. Publish: commit the bumps and the VSIX, tag, push to github, and release.
const token = githubToken();
const [owner, repo] = githubRepo();
const tag = `v${nextVersion}`;
const branch = git(['branch', '--show-current']);
const notes = releaseNotes(nextVersion);

git(['add', ...PACKAGES.map((dir) => join(dir, 'package.json')), out]);
git(['commit', '-m', `release: vscode-crete ${nextVersion}`], { stdio: 'inherit' });
git(['tag', '-a', tag, '-m', `Crete ${nextVersion} — VS Code extension release`]);
git(['push', 'github', branch, tag], { stdio: 'inherit' });

const release = await ghFetch(token, `https://api.github.com/repos/${owner}/${repo}/releases`, {
    method: 'POST',
    body: JSON.stringify({ tag_name: tag, name: `Crete ${nextVersion}`, body: notes, draft: false }),
});
await ghFetch(token, `https://uploads.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?name=${basename(out)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: readFileSync(out),
});
console.log(`\nReleased vscode-crete ${nextVersion}: ${release.html_url}`);

/** Run a git command in the repo root and return its stdout; inherit-stdio calls yield null. */
function git(args, opts = {}) {
    const out = execFileSync('git', args, { cwd: root, encoding: 'utf8', ...opts });
    return typeof out === 'string' ? out.trim() : '';
}

/** Notes for the release: the commit subjects since the previous tag, minus release noise. */
function releaseNotes(version) {
    let range = 'HEAD';
    try {
        range = `${git(['describe', '--tags', '--abbrev=0'])}..HEAD`;
    } catch {
        // No previous tag: this is the first release.
    }
    const subjects = git(['log', '--pretty=%s', range])
        .split('\n')
        .filter((line) => line && !/^(release:|TODO:)/.test(line))
        .map((line) => `- ${line}`);
    return subjects.length > 0 ? subjects.join('\n') : `Crete ${version} — VS Code extension release.`;
}

/** A GitHub token from the environment or from the stored git credentials. */
function githubToken() {
    if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
    const file = join(homedir(), '.git-credentials');
    if (existsSync(file)) {
        for (const line of readFileSync(file, 'utf8').split('\n')) {
            const m = /^https:\/\/[^:]*:([^@]+)@github\.com/.exec(line);
            if (m) return m[1];
        }
    }
    console.error('No GitHub token found: set GITHUB_TOKEN or store github.com credentials in ~/.git-credentials.');
    process.exit(1);
}

/** The owner/repo of the github remote. */
function githubRepo() {
    const url = git(['remote', 'get-url', 'github']);
    const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
    if (!m) {
        console.error(`Cannot parse owner/repo from github remote URL: ${url}`);
        process.exit(1);
    }
    return [m[1], m[2]];
}

/** Fetch against the GitHub API, exiting with the response body on failure. */
async function ghFetch(token, url, init) {
    const res = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...init.headers },
    });
    if (!res.ok) {
        console.error(`GitHub API ${res.status} for ${url}: ${await res.text()}`);
        process.exit(1);
    }
    return res.json();
}

/** Increment one semver part; `bugfix` maps to `patch`. */
function bump(version, part) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    if (!m) {
        console.error(`Unexpected version format: ${version}`);
        process.exit(1);
    }
    let [major, minor, patch] = m.slice(1).map(Number);
    if (part === 'major') { major += 1; minor = 0; patch = 0; }
    else if (part === 'minor') { minor += 1; patch = 0; }
    else { patch += 1; }
    return `${major}.${minor}.${patch}`;
}

/** Replace the first match, asserting that there was exactly one. */
function replaceOnce(text, pattern, replacement) {
    const matches = text.match(new RegExp(pattern, 'gm'));
    if (matches === null || matches.length !== 1) {
        console.error(`Expected exactly one match for ${pattern} (found ${matches?.length ?? 0}).`);
        process.exit(1);
    }
    return text.replace(new RegExp(pattern, 'm'), replacement);
}