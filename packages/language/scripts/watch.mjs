#!/usr/bin/env node
/**
 * `langium generate --watch`, plus re-application of the hand-written TextMate rules.
 *
 * The generator rewrites syntaxes/crete.tmLanguage.json on every grammar change and knows nothing
 * about the embedded-JavaScript rules (see apply-textmate-extensions.mjs). Watching the output file
 * instead of running the generator directly keeps those rules alive during development.
 */
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, grammarPath } from './apply-textmate-extensions.mjs';

const grammarFile = fileURLToPath(grammarPath);

apply();  // the checked-in grammar may already be stale

// Some writers replace the file rather than editing it in place, so watch the directory.
let pending;
watch(dirname(grammarFile), (_event, filename) => {
    if (filename && !filename.endsWith(grammarFile.split('/').pop())) return;
    clearTimeout(pending);
    pending = setTimeout(() => {
        const added = apply();
        if (added) console.log(`[textmate] re-applied ${added} extension(s)`);
    }, 100);
});

const generator = spawn('npx', ['langium', 'generate', '--watch'], {
    stdio: 'inherit',
    shell: process.platform === 'win32'
});

generator.on('exit', code => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => generator.kill(signal));
}
