import { describe, it, expect } from 'vitest';
import type { CodeAction, CodeActionParams, Diagnostic } from 'vscode-languageserver';
import { makeServices, registerKernel, build, diagnostics } from './helper.js';

const unresolved = 'Could not resolve reference';

/** Run the code action provider over the document's own validation diagnostics. */
async function codeActions(source: string, files?: Record<string, string>): Promise<CodeAction[]> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const all = { 'file:///m.crete': source, ...(files ?? {}) };
    const docs = await build(ctx, all);
    const doc = docs[0];
    const actions = await ctx.crete.lsp.CodeActionProvider!.getCodeActions(doc, {
        textDocument: { uri: doc.uri.toString() },
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        context: { diagnostics: doc.diagnostics as Diagnostic[] }
    } as CodeActionParams);
    return (actions ?? []) as CodeAction[];
}

/** Apply the first edit of an action to `source` and return the resulting text. */
function applyFirstEdit(action: CodeAction, source: string): string {
    const edits = Object.values(action.edit?.changes ?? {}).flat();
    expect(edits).toHaveLength(1);
    return edits[0].newText + source;
}

describe('code actions: import quick fix', () => {
    it('suggests importing a nested artifact under its qualified name', async () => {
        const a = 'import crete.core.*\npackage p {\n    @named concept Person { }\n}\n';
        const src = 'import crete.core.*\npackage b {\n    Person user\n}\n';
        const actions = await codeActions(src, { 'file:///a.crete': a });
        expect(actions).toHaveLength(1);
        expect(actions[0].title).toContain("Import 'p.Person' from 'a.crete'");
        // After applying the fix, the reference resolves.
        const fixed = applyFirstEdit(actions[0], src);
        expect(fixed).toContain('import p.Person from "a.crete"');
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, { 'file:///m.crete': fixed, 'file:///a.crete': a });
        expect(diagnostics(docs[0]).filter(d => d.message.includes(unresolved))).toHaveLength(0);
    });

    it('suggests importing a top-level artifact under its plain name', async () => {
        const a = 'import crete.core.*\n@named concept Thing { }\n';
        const src = 'import crete.core.*\npackage b {\n    Thing t\n}\n';
        const actions = await codeActions(src, { 'file:///a.crete': a });
        expect(actions).toHaveLength(1);
        expect(actions[0].title).toContain("Import 'Thing' from 'a.crete'");
    });

    it('matches a fully qualified reference text', async () => {
        const a = 'import crete.core.*\npackage p {\n    @named concept Person { }\n}\n';
        const src = 'import crete.core.*\npackage b {\n    p.Person user\n}\n';
        const actions = await codeActions(src, { 'file:///a.crete': a });
        expect(actions).toHaveLength(1);
        expect(actions[0].title).toContain("Import 'p.Person' from 'a.crete'");
    });

    it('offers nothing when the declaring file is already imported', async () => {
        const a = 'import crete.core.*\npackage p {\n    @named concept Person { }\n}\n';
        const src = 'import crete.core.*\nimport p from "a.crete"\npackage b {\n    Person user\n}\n';
        const actions = await codeActions(src, { 'file:///a.crete': a });
        expect(actions).toHaveLength(0);
    });

    it('ignores diagnostics that are not unresolved references', async () => {
        // A parse error is not a linking error: no quick fix.
        const src = 'import crete.core.*\npackage b {\n    concept = =\n}\n';
        const actions = await codeActions(src);
        expect(actions.filter(a => a.title.includes('Import'))).toHaveLength(0);
    });
});