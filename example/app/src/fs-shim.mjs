/**
 * Browser stand-in for `node:fs`, aliased in by `../build.mjs`.
 *
 * The Crete2T engine's *core* — `generate`, the helpers, the spec splitter, the diagnostics — reads
 * no files; only the disk-facing loaders (`loadTemplates`, the CLI) do, and the workbench passes
 * the specification text it was built with straight to `generate`, so nothing here should ever run.
 * Every function throws, loudly, rather than pretending to read: a call that lands here is a wiring
 * mistake in the build, and an exception names it.
 */
function unavailable(name) {
    return () => {
        throw new Error(`crete workbench: ${name} is not available in the browser (nothing should read from disk)`);
    };
}

export const readFileSync = unavailable('readFileSync');
export const readdirSync = unavailable('readdirSync');
export const statSync = unavailable('statSync');
export const existsSync = unavailable('existsSync');

export default { readFileSync, readdirSync, statSync, existsSync };
