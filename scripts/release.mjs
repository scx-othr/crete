#!/usr/bin/env node
/**
 * Release script.
 *
 * Usage: npm run release -- <bugfix|minor|major>
 *
 * Bumps every sub-package to one consistent version — anchored on the extension's current
 * version, the released artifact — updates the workspace dependency pins, builds the
 * workspace, and packages the VSIX into release/. Committing and pushing the result
 * (version bump + .vsix) is left to the caller, as before.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const KINDS = { bugfix: 'patch', minor: 'minor', major: 'major' };
const kind = process.argv[2];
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

console.log(`\nReleased vscode-crete ${nextVersion}. Next: review and commit the version bumps and ${out}.`);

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