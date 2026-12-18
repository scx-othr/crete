/**
 * Browser stand-in for Node's `path` module, aliased in by `../build.mjs`.
 *
 * The Crete scoping service resolves a file import with `join(dirname(currentUri.path), import.file)`,
 * the template-spec splitter names partials after files with `basename`, and the specification
 * extension machinery resolves `{{#import}}` names with `resolve`; the code-action provider reports
 * declaring files with `relative`. All operate on the absolute POSIX-style `path` component of a
 * `file:` URI, so these five functions cover every call the browser-resident engine makes. They are
 * deliberately minimal: no Windows drive letters — the URIs they see are ones the app itself minted
 * under `/workbench/`.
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

/** Minimal POSIX resolution: the last absolute part wins, then `..` segments pop. */
export function resolve(...parts) {
    const given = parts.filter(p => p);
    const lastAbsolute = given.map(p => p.startsWith('/')).lastIndexOf(true);
    const joined = join(lastAbsolute >= 0 ? given[lastAbsolute] : '/', ...given.slice(lastAbsolute + 1));
    const segs = [];
    for (const seg of joined.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') segs.pop();
        else segs.push(seg);
    }
    return '/' + segs.join('/');
}

/** Minimal POSIX relative path: the common prefix is removed, one `..` per remaining level. */
export function relative(from, to) {
    const a = from.split('/').filter(Boolean);
    const b = to.split('/').filter(Boolean);
    let common = 0;
    while (common < a.length && common < b.length && a[common] === b[common]) common++;
    const out = [...Array(a.length - common).fill('..'), ...b.slice(common)];
    return out.length > 0 ? out.join('/') : '.';
}

export default { dirname, join, basename, resolve, relative };
