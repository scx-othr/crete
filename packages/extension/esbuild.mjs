//@ts-check
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const minify = process.argv.includes('--minify');

const success = watch ? 'Watch build succeeded' : 'Build succeeded';

function getTime() {
    const date = new Date();
    return `[${`${padZeroes(date.getHours())}:${padZeroes(date.getMinutes())}:${padZeroes(date.getSeconds())}`}] `;
}

function padZeroes(i) {
    return i.toString().padStart(2, '0');
}

const plugins = [{
    name: 'watch-plugin',
    setup(build) {
        build.onEnd(result => {
            if (result.errors.length === 0) {
                console.log(getTime() + success);
            }
        });
    },
}];

const nodeCtx = await esbuild.context({
    // Entry points for the vscode extension and the language server
    entryPoints: ['src/extension/main.ts', 'src/language/main.ts'],
    outdir: 'out',
    bundle: true,
    target: "ES2017",
    // VSCode's extension host is still using cjs, so we need to transform the code
    format: 'cjs',
    // To prevent confusing node, we explicitly use the `.cjs` extension
    outExtension: {
        '.js': '.cjs'
    },
    loader: { '.ts': 'ts' },
    external: ['vscode'],
    platform: 'node',
    sourcemap: !minify,
    minify,
    plugins
});

const webviewCtx = await esbuild.context({
    // Entry points for the diagram preview and the evaluate console webviews — browser ESM, no vscode module.
    entryPoints: ['src/webview/main.ts', 'src/webview/evaluate.ts'],
    outdir: 'out/webview',
    bundle: true,
    target: 'ES2020',
    format: 'esm',
    platform: 'browser',
    loader: { '.ts': 'ts' },
    // The webview bundle is dominated by ELK and is opaque browser code: minify it always and skip
    // its sourcemap, which would double the VSIX. The extension host keeps unminified builds plus
    // sourcemaps so the shipped server and extension stay debuggable.
    sourcemap: false,
    minify: true,
    plugins
});

if (watch) {
    await Promise.all([nodeCtx.watch(), webviewCtx.watch()]);
} else {
    await Promise.all([nodeCtx.rebuild(), webviewCtx.rebuild()]);
    nodeCtx.dispose();
    webviewCtx.dispose();
}
