import { describe, it, expect } from 'vitest';
import type { DocumentSymbol } from 'vscode-languageserver';
import { makeServices, registerKernel, build } from './helper.js';

async function symbolsOf(source: string): Promise<DocumentSymbol[]> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const docs = await build(ctx, { 'file:///m.crete': source });
    const doc = docs.find(d => d.uri.toString() === 'file:///m.crete')!;
    return ctx.crete.lsp.DocumentSymbolProvider!.getSymbols(doc, {} as never);
}

describe('document symbols: outline', () => {
    it('labels entries with concept and name, nested like the artifacts', async () => {
        const symbols = await symbolsOf('import crete.core.*\npackage p {\n    @named concept Element\n    @named concept C :extends Element {\n        @named Inner y\n    }\n}\n');
        expect(symbols.map(s => s.name)).toEqual(['package p']);
        const p = symbols[0];
        expect(p.children?.map(s => s.name)).toEqual(['concept Element', 'concept C']);
        // The inner artifact's concept is the (undeclared) reference text `Inner`, not `concept`.
        expect(p.children?.[1].children?.map(s => s.name)).toEqual(['Inner y']);
    });

    it('selects the name token, inside the full declaration range', async () => {
        const symbols = await symbolsOf('import crete.core.*\npackage p {\n    @named concept Element\n}\n');
        const entry = symbols[0].children![0];
        expect(entry.name).toBe('concept Element');
        expect(entry.selectionRange.start.character).toBeGreaterThan(entry.range.start.character);
        expect(entry.selectionRange.end.character - entry.selectionRange.start.character).toBe('Element'.length);
    });

    it('returns nothing for an empty document', async () => {
        expect(await symbolsOf('\n')).toEqual([]);
    });
});