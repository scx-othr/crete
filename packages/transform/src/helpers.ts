import type { OutputSink } from './output.js';

/**
 * Helpers shared by every Crete2T template. They are deliberately generic: none of them knows
 * anything about ER diagrams, SQL, or any particular domain language — they operate on the object
 * adapter that `crete-language` produces (see `artifactProxy`), whose proxies expose `name`,
 * `concept`, `children`, `ast`, plus flags / attributes / clauses / references and callable queries.
 *
 * Domain logic belongs in the metamodel as Crete `query` operations, not here.
 *
 * Handlebars ships no TypeScript types, so `hb` is intentionally loose (`any`); individual helper
 * arguments are typed as narrowly as the adapter allows.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface FileOptions {
    fn: (context?: unknown) => string;
    data: { sink: OutputSink };
}

export function registerCoreHelpers(hb: any): void {

    // ( … ) string concatenation — Handlebars appends the options object as the last argument.
    hb.registerHelper('concat', (...args: unknown[]): string => {
        args.pop();
        return args.map(String).join('');
    });

    // Containment navigation: the children whose concept is `name`, read from the adapter's
    // `children` map (concept name -> child proxies). Returns [] for an unknown name.
    hb.registerHelper('childrenOf', (element: any, name: string): unknown[] => {
        const map = element?.children ?? {};
        const list = map[name];
        return Array.isArray(list) ? list : [];
    });

    // The concept (type) name of an element — used for dynamic-partial dispatch via {{> (kindOf x)}}.
    hb.registerHelper('kindOf', (element: any): string => String(element?.concept?.name ?? ''));

    // Equality, for `{{#if (eq a b)}}`.
    hb.registerHelper('eq', (a: unknown, b: unknown): boolean => a === b);

    // An explicit newline. Handlebars trims whitespace-only lines around blocks and partials
    // ("standalone" lines), so a line break written as template text between two block tags
    // disappears; `{{newline}}` is a mustache, and mustaches are never trimmed. This is how a
    // template says "one output line per item": `{{#each xs}}{{> row}}{{newline}}{{/each}}`.
    hb.registerHelper('newline', (): string => '\n');

    // Truthiness for a list, for `{{#if (hasElements (childrenOf this "attribute"))}}`
    // (an empty array is truthy in Handlebars, so `{{#if (list)}}` cannot be used directly).
    hb.registerHelper('hasElements', (list: unknown): boolean => Array.isArray(list) && list.length > 0);

    // {{#file path}}…{{/file}} — render the block, send it to the output sink, emit nothing inline.
    // Must be a *regular* function: Handlebars binds `this` to the current context, and the block
    // is rendered with `options.fn(this)` to preserve it. An arrow function would lose `this`.
    hb.registerHelper('file', function (this: any, path: unknown, options: FileOptions): string {
        options.data.sink.add(String(path), options.fn(this));
        return '';
    });
}
