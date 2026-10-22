/**
 * Build the Crete feature configurator into a single self-contained HTML file.
 *
 *   node example/featuremodel/app/build.mjs   # → example/featuremodel/app/fmconfigurator.html
 *
 * esbuild bundles `src/app.mjs` — the real `crete-language` services from `packages/` — for the
 * browser, with three small shims aliased in (`node:vm`, `path`, `node:fs`; see the files in
 * `src/`), and inlines the bundle into `src/index.tmpl.html`. The kernel and the feature-model
 * metamodel are embedded as a virtual `embeds` module so an uploaded model's imports resolve
 * offline; the built page fetches nothing and serves nothing. The UI takes one upload and offers
 * selection and validation — SysML v2 export is a separate, standalone `crete2t` target.
 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lang = join(here, '..', 'featuremodel.crete');   // the metamodel the configurator embeds
const kernel = resolve(here, '../../../packages/language/builtins/crete.crete');
const src = join(here, 'src');

const read = p => readFileSync(p, 'utf8');

const embeds = {
    'crete.crete': read(kernel),
    'featuremodel.crete': read(lang)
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
const out = join(here, 'fmconfigurator.html');
writeFileSync(out, html);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(0)} KiB)`);
