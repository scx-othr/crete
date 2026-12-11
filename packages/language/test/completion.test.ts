import { describe, it, expect } from 'vitest';
import type { CompletionParams, Position } from 'vscode-languageserver';
import { makeServices, registerKernel, build } from './helper.js';

/**
 * Completion at an explicit caret position. The completion provider computes its context from the
 * CST around the caret, so fixtures must be syntactically sound *around* that position.
 */
async function complete(source: string, position: Position): Promise<string[]> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [doc] = await build(ctx, { 'file:///m.crete': source });
    const list = await ctx.crete.lsp.CompletionProvider!.getCompletion(doc, {
        textDocument: { uri: doc.uri.toString() },
        position
    } as CompletionParams);
    return (list?.items ?? []).map(i => (typeof i.label === 'string' ? i.label : (i.label as { label: string }).label));
}

/** Line/character of the first occurrence of `needle` plus its length — i.e. just past it. */
function after(text: string, needle: string): Position {
    const idx = text.indexOf(needle);
    expect(idx, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
    const at = idx + needle.length;
    const before = text.slice(0, at);
    return { line: before.split('\n').length - 1, character: at - (before.lastIndexOf('\n') + 1) };
}

describe('completion: keywords', () => {
    it('suggests `import` at the top of an empty file', async () => {
        expect(await complete('', { line: 0, character: 0 })).toContain('import');
    });
});

describe('completion: cross references', () => {
    it('completes a concept reference from the surrounding scope', async () => {
        const src = 'import crete.core.*\npackage p {\n    @named concept Person { }\n    Pers\n}\n';
        const items = await complete(src, after(src, 'Pers'));
        // The scope exposes both the qualified (`p.Person`) and the unqualified name.
        expect(items).toContain('Person');
        expect(items).toContain('p.Person');
    });

    it('completes an attribute reference from the meta-concept', async () => {
        // `concept` extends `modelElement` in the kernel, whose attributes include `doc`.
        const src = 'import crete.core.*\npackage p {\n    @named concept C {\n        do\n    }\n}\n';
        const items = await complete(src, after(src, 'do'));
        expect(items).toContain('doc');
    });

    it('completes a clause reference from the meta-concept', async () => {
        const src = 'import crete.core.*\npackage p {\n    concept C :ext\n}\n';
        const items = await complete(src, after(src, ':ext'));
        expect(items).toContain('extends');
    });

    it('completes a path-less import from the built-in registry', async () => {
        const src = 'import crete.core.*\nimport ';
        const items = await complete(src, { line: 1, character: src.length - '\nimport '.length });
        // The built-in scope exposes qualified names rooted at `crete`.
        expect(items.some(label => label.startsWith('crete'))).toBe(true);
    });

    it('completes a flag reference when the concept is already known', async () => {
        const src = 'import crete.core.*\npackage p {\n    @ro concept C\n}\n';
        const items = await complete(src, after(src, '@ro'));
        expect(items).toContain('rootable');
    });

    it('falls back to all visible flags while the concept is not typed yet', async () => {
        // Flags precede the concept reference in the grammar, so `@ro` usually appears before the
        // concept exists. The scope provider then offers the union of all visible flags.
        const src = 'import crete.core.*\npackage p {\n    @ro\n}\n';
        const items = await complete(src, after(src, '@ro'));
        expect(items).toContain('rootable');
    });
});