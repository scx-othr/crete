import { describe, it, expect } from 'vitest';
import type { LangiumDocument } from 'langium';
import { makeServices, registerKernel, build } from './helper.js';
import { completeScript, parseDotted, dottedTokenAt, type CompletionsResult } from '../src/index.js';

/**
 * Script completion for the evaluate console and `{{ … }}` bodies. These tests drive
 * `completeScript` directly — the function the `crete/completions` request calls — with fixtures
 * mirroring the gumball example: concepts in a metamodel file, the model element in a second file.
 *
 * The fixture's shape:
 *  - `Machine` declares a `state` child, an `initial` reference, a `total` query, and a constraint
 *    whose body is a script — the constraint and query bodies are completion contexts;
 *  - `state` declares a `final` flag, a `label` attribute, a `note` script attribute and a `visits`
 *    query — the model element `s1` sets them, and a script in `note` is a third context.
 */

const META = `import crete.core.*
package p {
    @rootable @named concept Machine :extends type {
        @many child :ofType state
        @mandatory reference initial :ofType state
        query total :ofType number {
            parameter x :ofType number
        }
        query sum :ofType number {
            body = {{ self.total }}
        }
        constraint {
            message = "The initial state must be set."
            body = {{ self.initial !== undefined }}
        }
    }
    @named concept state :extends type {
        flag final
        attribute label :ofType string
        attribute note :ofType script
        query visits :ofType number {
        }
    }
}`;

const MODEL = `import crete.core.*
import p.* from "meta.crete"

Machine m {
    initial = s1
    state s1 {
        @final
        label = "start"
        note = {{ self.fin }}
    }
    state s2
}`;

/** The built pair: `[meta, model]` — positions must be computed against the document they address. */
async function docs(model = MODEL): Promise<[LangiumDocument, LangiumDocument]> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const built = await build(ctx, { 'file:///meta.crete': META, 'file:///m.crete': model });
    return [built[0], built[1]];
}

/** Line/character of the first occurrence of `needle`, just past it — the caret after the needle. */
function after(text: string, needle: string, occurrence = 0): { line: number; character: number } {
    let idx = -1;
    let from = 0;
    for (let i = 0; i <= occurrence; i++) {
        idx = text.indexOf(needle, from);
        expect(idx, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
        from = idx + 1;
    }
    const at = idx + needle.length;
    const before = text.slice(0, at);
    return { line: before.split('\n').length - 1, character: at - (before.lastIndexOf('\n') + 1) };
}

async function completeAt(document: LangiumDocument, position: { line: number; character: number }, prefix?: string): Promise<CompletionsResult> {
    return completeScript(document, {
        textDocument: { uri: document.uri.toString() },
        position,
        ...(prefix === undefined ? {} : { prefix })
    });
}

const labels = (result: CompletionsResult): string[] => result.items.map(item => item.label);

describe('completion: the dotted word', () => {
    it('splits a prefix into path and word', () => {
        expect(parseDotted('self.children.st')).toEqual({ word: 'st', path: ['self', 'children'] });
        expect(parseDotted('self.')).toEqual({ word: '', path: ['self'] });
        expect(parseDotted('name')).toEqual({ word: 'name', path: [] });
        expect(parseDotted('')).toEqual({ word: '', path: [] });
    });

    it('extracts the dotted token ending at an offset', () => {
        const text = 'x = self.initial !== undefined';
        const at = text.indexOf('initial') + 'initial'.length;
        expect(dottedTokenAt(text, at)).toBe('self.initial');
        expect(dottedTokenAt(text, text.indexOf('initial'))).toBe('self.');
        expect(dottedTokenAt('console.log(x)', 12)).toBe('');
    });
});

describe('completion: inside {{ … }} script bodies', () => {
    it('suggests the declaring concept\'s features in a constraint body', async () => {
        const [meta] = await docs();
        // The second `self.` sits in the constraint body (the first is the `sum` query's).
        const position = after(META, 'self.', 1);
        const result = await completeAt(meta, position);
        expect(result.context).toBe('constraint');
        expect(labels(result)).toContain('initial');
        expect(labels(result)).toContain('total');
        // `state` is a child concept, not a direct member — it belongs after `self.children.`
        expect(labels(result)).not.toContain('state');
    });

    it('suggests queries with their signature in a query body', async () => {
        const [meta] = await docs();
        // The first `self.` sits in the `sum` query body: self is a Machine element.
        const position = after(META, 'self.');
        const result = await completeAt(meta, position);
        expect(labels(result)).toContain('initial');
        const total = result.items.find(item => item.label === 'total');
        expect(total?.kind).toBe('method');
        expect(total?.detail).toBe('(number) → number');
    });

    it('suggests child-concept keys after `self.children.`', async () => {
        const source = META.replace('body = {{ self.initial !== undefined }}', 'body = {{ self.children. }}');
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, { 'file:///meta.crete': source, 'file:///m.crete': MODEL });
        const position = after(source, 'self.children.');
        const result = await completeAt(docs[0], position);
        expect(labels(result)).toEqual(['state']);
        expect(result.items[0].detail).toBe('children["state"]');
    });

    it('suggests the element\'s own features in a script on a model element', async () => {
        const [, model] = await docs();
        const position = after(MODEL, 'self.');
        const result = await completeAt(model, position);
        expect(result.context).toBe('state s1');
        expect(labels(result)).toContain('final');
        expect(labels(result)).toContain('label');
        expect(labels(result)).toContain('visits');
        expect(labels(result)).not.toContain('initial'); // an initial reference belongs to the machine, not the state
    });

    it('filters by the word being typed', async () => {
        const [meta] = await docs();
        const position = after(META, 'self.initial');
        const result = await completeAt(meta, { ...position, character: position.character - 6 });
        // The caret now sits after `self.i`: the prefix match first, then substring matches
        // (the built-ins `children` and `toString` contain an "i" too).
        expect(labels(result)).toEqual(['initial', 'children', 'toString']);
    });

    it('suggests nothing outside a script literal', async () => {
        const [, model] = await docs();
        const position = after(MODEL, 'initial = s1');
        const result = await completeAt(model, position);
        expect(result.items).toEqual([]);
    });
});

describe('completion: the evaluate console', () => {
    it('serves a prefix from the caller, against the artifact under the cursor', async () => {
        const [, model] = await docs();
        const position = after(MODEL, 'Machine m');
        const result = await completeAt(model, position, 'self.');
        expect(result.context).toBe('Machine m');
        expect(labels(result)).toContain('initial'); // the machine's own reference assignment
        expect(labels(result)).toContain('total');   // and its concept's query
        expect(labels(result)).toContain('children'); // built-in introspection
    });

    it('suggests `self` and the static pool for a bare word', async () => {
        const [, model] = await docs();
        const position = after(MODEL, 'Machine m');
        const result = await completeAt(model, position, 'con');
        expect(labels(result)).toContain('console');
        const selfResult = await completeAt(model, position, 's');
        expect(labels(selfResult)).toContain('self');
    });

    it('reports the artifact label as context', async () => {
        const [, model] = await docs();
        const result = await completeAt(model, after(MODEL, 'Machine m'), 'self.');
        expect(result.context).toBe('Machine m');
    });
});