#!/usr/bin/env node
// Thin launcher: keeps the shebang and process-exit wiring out of the compiled module.
import('../out/cli.js')
    .then(m => m.run(process.argv.slice(2)))
    .then(code => { process.exitCode = code; })
    .catch(err => {
        process.stderr.write(`error: ${err?.stack ?? err}\n`);
        process.exitCode = 1;
    });
