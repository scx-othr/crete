#!/usr/bin/env node
/**
 * Re-applies the hand-written TextMate rules that `langium generate` does not produce.
 *
 * Langium's TextMate generator knows nothing about embedded languages, so the rules that highlight
 * the JavaScript inside `{{ … }}` — the counterpart of `contributes.grammars[0].embeddedLanguages`
 * in packages/extension/package.json — would be wiped on every regeneration. They are kept in
 * `textmate-extensions.json` and merged back in here.
 *
 * The fragment owns its own repository rules and pattern includes; everything else in the grammar
 * belongs to the generator. Applying is idempotent and writes only on change.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const grammarPath = fileURLToPath(new URL('../syntaxes/crete.tmLanguage.json', import.meta.url));
export const extensionsPath = fileURLToPath(new URL('../textmate-extensions.json', import.meta.url));

const key = (entry) => JSON.stringify(entry);

/** Merge the fragment into the generated grammar. Returns 0 when nothing changed. */
export function apply() {
    const grammar = JSON.parse(readFileSync(grammarPath, 'utf-8'));
    const extensions = JSON.parse(readFileSync(extensionsPath, 'utf-8'));

    grammar.patterns ??= [];
    grammar.repository ??= {};
    Object.assign(grammar.repository, extensions.repository ?? {});

    // The fragment owns its patterns outright: drop any copy the generator left behind (it never
    // produces these) and re-insert the whole list in fragment order, just after the comment rules.
    // Order matters — `#embedded-javascript` has to precede the prefix rules so that `:` and `@` inside
    // a `{{ … }}` body stay JavaScript. Re-inserting (rather than appending what is missing) keeps the
    // result stable no matter how often or in which state it is applied.
    const fragment = extensions.patterns ?? [];
    const owned = new Set(fragment.map(key));
    const generated = grammar.patterns.filter(p => !owned.has(key(p)));
    const afterComments = generated.findIndex(p => String(p.include ?? '').includes('comments')) + 1;
    grammar.patterns = [...generated.slice(0, afterComments), ...fragment, ...generated.slice(afterComments)];

    const updated = JSON.stringify(grammar, null, 2) + '\n';
    if (updated === readFileSync(grammarPath, 'utf-8')) return 0;
    writeFileSync(grammarPath, updated);
    return fragment.length;
}

// One-shot entry point: run after `langium generate`.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const added = apply();
    console.log(added ? `[textmate] applied ${added} extension(s)` : '[textmate] already up to date');
}
