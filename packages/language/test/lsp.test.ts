import { describe, it, expect } from 'vitest';
import type { Position, ReferenceParams, RenameParams, TextDocumentPositionParams } from 'vscode-languageserver';
import { makeServices, registerKernel, build } from './helper.js';

/** Line/character position of the first occurrence of `needle` in `text`. */
function pos(text: string, needle: string, from = 0): Position {
    const idx = text.indexOf(needle, from);
    expect(idx, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
    const before = text.slice(0, idx);
    const line = before.split('\n').length - 1;
    const character = idx - (before.lastIndexOf('\n') + 1);
    return { line, character };
}

function textDoc(uri: string): { uri: string } {
    return { uri };
}

describe('lsp: go to definition', () => {
    it('jumps from a usage to its declaration in the same file', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const source = 'import crete.core.*\npackage p {\n    @named concept C { }\n    C c\n}\n';
        const [doc] = await build(ctx, { 'file:///m.crete': source });
        const links = await ctx.crete.lsp.DefinitionProvider!.getDefinition(doc, {
            textDocument: textDoc(doc.uri.toString()),
            position: pos(source, 'C c')
        });
        expect(links).toHaveLength(1);
        expect(links![0].targetUri.toString()).toBe(doc.uri.toString());
        // Target range must cover the declared name `C` (line 2), not the usage (line 3).
        expect(links![0].targetRange.start.line).toBe(2);
    });

    it('jumps across file boundaries', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const a = 'import crete.core.*\npackage a {\n    @named concept Person { }\n}\n';
        const b = 'import crete.core.*\nimport a from "a.crete"\npackage b {\n    a.Person p\n}\n';
        const docs = await build(ctx, { 'file:///a.crete': a, 'file:///b.crete': b });
        const links = await ctx.crete.lsp.DefinitionProvider!.getDefinition(docs[1], {
            textDocument: textDoc(docs[1].uri.toString()),
            position: pos(b, 'a.Person p')
        });
        expect(links).toHaveLength(1);
        expect(links![0].targetUri.toString()).toContain('a.crete');
        expect(links![0].targetRange.start.line).toBe(2);
    });
});

describe('lsp: find references', () => {
    it('finds usages within one file', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const source = 'import crete.core.*\npackage p {\n    @named concept C { }\n    C c1\n    C c2\n}\n';
        const [doc] = await build(ctx, { 'file:///m.crete': source });
        const refs = await ctx.crete.lsp.ReferencesProvider!.findReferences(doc, {
            textDocument: textDoc(doc.uri.toString()),
            position: pos(source, 'C c1'),
            context: { includeDeclaration: false }
        } as ReferenceParams);
        expect(refs).toHaveLength(2);
        expect(refs.every(r => r.uri.toString() === doc.uri.toString())).toBe(true);
    });

    it('finds usages across files', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const a = 'import crete.core.*\npackage a {\n    @named concept Person { }\n}\n';
        const b = 'import crete.core.*\nimport a from "a.crete"\npackage b {\n    a.Person p1\n    a.Person p2\n}\n';
        const docs = await build(ctx, { 'file:///a.crete': a, 'file:///b.crete': b });
        const refs = await ctx.crete.lsp.ReferencesProvider!.findReferences(docs[0], {
            textDocument: textDoc(docs[0].uri.toString()),
            position: pos(a, 'Person {'),
            context: { includeDeclaration: false }
        } as ReferenceParams);
        expect(refs).toHaveLength(2);
        expect(refs.every(r => r.uri.toString().includes('b.crete'))).toBe(true);
    });
});

describe('lsp: rename', () => {
    it('renames a concept and all its usages', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const a = 'import crete.core.*\npackage a {\n    @named concept Person { }\n}\n';
        const b = 'import crete.core.*\nimport a from "a.crete"\npackage b {\n    a.Person p\n}\n';
        const docs = await build(ctx, { 'file:///a.crete': a, 'file:///b.crete': b });
        const edit = await ctx.crete.lsp.RenameProvider!.rename(docs[0], {
            textDocument: textDoc(docs[0].uri.toString()),
            position: pos(a, 'Person {'),
            newName: 'Human'
        } as RenameParams);
        expect(edit).toBeDefined();
        const changes = edit!.documentChanges ?? edit!.changes ?? {};
        // Apply the edits and check the resulting documents: the declaration is renamed everywhere,
        // and the qualified usage keeps its import prefix (`a.Person` -> `a.Human`).
        const apply = (uri: string, source: string): string => {
            const entry = Object.entries(changes).find(([u]) => u.includes(uri));
            expect(entry, `expected edits in ${uri}`).toBeDefined();
            let result = source;
            const edits = (entry![1] as { range: { start: { line: number; character: number }; end: { line: number; character: number } }; newText: string }[])
                .slice()
                .sort((a, b) => b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character);
            for (const e of edits) {
                const startOffset = offsetAt(result, e.range.start);
                const endOffset = offsetAt(result, e.range.end);
                result = result.slice(0, startOffset) + e.newText + result.slice(endOffset);
            }
            return result;
        };
        expect(apply('a.crete', a)).toContain('concept Human');
        expect(apply('b.crete', b)).toContain('a.Human p');
        expect(apply('b.crete', b)).not.toContain('Person');
    });

    it('prepareRename reports the name range of a declaration', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const source = 'import crete.core.*\npackage p {\n    @named concept C { }\n}\n';
        const [doc] = await build(ctx, { 'file:///m.crete': source });
        const range = await ctx.crete.lsp.RenameProvider!.prepareRename(doc, {
            textDocument: textDoc(doc.uri.toString()),
            position: pos(source, 'C {')
        } as TextDocumentPositionParams);
        expect(range).toBeDefined();
        const namePos = pos(source, 'C {');
        expect(range!.start.line).toBe(namePos.line);
        expect(range!.start.character).toBe(namePos.character);
        expect(range!.end.character - range!.start.character).toBe('C'.length);
    });
});

describe('lsp: document symbols (outline)', () => {
    it('lists concepts and their names', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const source = 'import crete.core.*\npackage p {\n    @named concept C { }\n    concept D : C { }\n}\n';
        const [doc] = await build(ctx, { 'file:///m.crete': source });
        const symbols = await ctx.crete.lsp.DocumentSymbolProvider!.getSymbols(doc, {
            textDocument: textDoc(doc.uri.toString())
        });
        const names = flatten(symbols).map(s => s.name);
        expect(names).toContain('concept C');
        expect(names).toContain('concept D');
        expect(names).toContain('package p');
    });
});

/** Offset of a line/character position in `text`. */
function offsetAt(text: string, position: { line: number; character: number }): number {
    const lines = text.split('\n');
    let offset = 0;
    for (let i = 0; i < position.line; i++) {
        offset += lines[i].length + 1;
    }
    return offset + position.character;
}

function flatten(symbols: { name: string; children?: unknown[] }[]): { name: string }[] {
    const out: { name: string }[] = [];
    for (const s of symbols) {
        out.push(s);
        if (Array.isArray(s.children)) {
            out.push(...flatten(s.children as { name: string; children?: unknown[] }[]));
        }
    }
    return out;
}