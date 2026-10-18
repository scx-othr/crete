/**
 * Browser stand-in for Node's `path` module, aliased in by `../build.mjs`.
 *
 * The Crete scoping service resolves a file import with `join(dirname(currentUri.path), import.file)`,
 * and the template-spec splitter names partials after files with `basename`. Both operate on the
 * absolute POSIX-style `path` component of a `file:` URI, so these three functions cover every call
 * the browser-resident engine makes. They are deliberately minimal: no `..` folding, no Windows
 * drive letters — the URIs they see are ones the app itself minted under `/workbench/`.
 */
export function dirname(p) {
    const i = p.lastIndexOf('/');
    return i <= 0 ? '/' : p.slice(0, i);
}

export function join(...parts) {
    const flat = parts
        .filter(p => p && p !== '.')
        .join('/')
        .replace(/\/{2,}/g, '/')
        .replace(/\/+$/, '');
    return flat.startsWith('/') ? flat : '/' + flat;
}

export function basename(p, ext) {
    const name = p.slice(p.lastIndexOf('/') + 1);
    return ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}

export default { dirname, join, basename };
