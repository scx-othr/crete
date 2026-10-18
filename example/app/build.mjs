/**
 * Build the Crete feature workbench into a single self-contained HTML file.
 *
 *   node example/app/build.mjs          # → example/app/fmworkbench.html
 *
 * esbuild bundles `src/app.mjs` — the real `crete-language` services and the Crete2T engine from
 * `packages/` — for the browser, with three small shims aliased in (`node:vm`, `path`, `node:fs`;
 * see the files in `src/`), and inlines the bundle into `src/index.tmpl.html`. The kernel, the
 * feature-model metamodel, the SysML specification, and the two sample models are embedded as a
 * virtual `embeds` module, so the built page fetches nothing and serves nothing: open the file,
 * drop a model in, it interprets.
 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '..');
const src = join(here, 'src');

const read = p => readFileSync(p, 'utf8');

const embeds = {
    'crete.crete': read(resolve(example, '../packages/language/builtins/crete.crete')),
    'featuremodel.crete': read(join(example, 'featuremodel.crete')),
    'fm2sysml.crete2t.hbs': read(join(example, 'sysml', 'fm2sysml.crete2t.hbs')),
    samples: {
        'Television': { name: 'tv.featuremodel.crete', text: read(join(example, 'tv.featuremodel.crete')) },
        'CoffeeMachineModel': { name: 'coffee.featuremodel.crete', text: read(join(example, 'coffee.featuremodel.crete')) }
    }
};

const embedsPlugin = {
    name: 'embeds',
    setup(b) {
        b.onResolve({ filter: /^embeds$/ }, () => ({ path: 'embeds', namespace: 'embeds' }));
        b.onLoad({ filter: /.*/, namespace: 'embeds' }, () => ({
            contents: `export const embeds = ${JSON.stringify(embeds)};`,
            loader: 'js'
        }));
    }
};

const result = await build({
    entryPoints: [join(src, 'app.mjs')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    minify: false,
    sourcemap: false,
    legalComments: 'none',
    alias: {
        'node:vm': join(src, 'vm-shim.mjs'),
        'vm': join(src, 'vm-shim.mjs'),
        'node:path': join(src, 'path-shim.mjs'),
        'path': join(src, 'path-shim.mjs'),
        'node:fs': join(src, 'fs-shim.mjs'),
        'fs': join(src, 'fs-shim.mjs')
    },
    plugins: [embedsPlugin],
    write: false
});

const html = read(join(src, 'index.tmpl.html'))
    .replace('/*__BUNDLE__*/', () => result.outputFiles[0].text);
const out = join(here, 'fmworkbench.html');
writeFileSync(out, html);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(0)} KiB)`);
