import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Reads a directory of `*.crete.hbs` templates. The entry template is the one named
 * `entryName` (default `main`); every other file becomes a partial registered under its base name
 * (the file `generateEntity.crete.hbs` is reachable as `{{> generateEntity}}`).
 */
export function loadTemplatesFromDir(dir: string, entryName = 'main'): { entry: string; partials: Record<string, string> } {
    const files = readdirSync(dir).filter(f => f.endsWith('.crete.hbs'));
    const partials: Record<string, string> = {};
    let entry: string | undefined;
    for (const file of files) {
        const name = file.slice(0, -'.crete.hbs'.length);
        const source = readFileSync(join(dir, file), 'utf8');
        if (name === entryName) entry = source;
        else partials[name] = source;
    }
    if (entry === undefined) {
        throw new Error(`No entry template "${entryName}.crete.hbs" found in ${dir}`);
    }
    return { entry, partials };
}
