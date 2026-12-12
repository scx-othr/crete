/**
 * Type shim for elkjs's browser bundle.
 *
 * elkjs ships no `exports` map, so under NodeNext resolution TypeScript cannot resolve the deep
 * path `elkjs/lib/elk.bundled.js` — while the runtime bundler (esbuild) resolves it fine. The
 * bundled file *is* the official browser entry (web-worker polyfill inlined, worker minified);
 * its default export is the constructor, mirroring elkjs's own typings.
 */
declare module 'elkjs/lib/elk.bundled.js' {
    import type { ELK as ELKInstance } from 'elkjs';
    const ELK: new () => ELKInstance;
    export default ELK;
}