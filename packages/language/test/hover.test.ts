import { describe, it, expect } from 'vitest';
import type { TextDocumentPositionParams } from 'vscode-languageserver';
import { makeServices, registerKernel, build } from './helper.js';

/** Hover at a line/character position; returns the markdown text or undefined. */
async function hoverAt(source: string, line: number, character: number): Promise<string | undefined> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [doc] = await build(ctx, { 'file:///m.crete': source });
    const hover = await ctx.crete.lsp.HoverProvider!.getHoverContent(doc, {
        textDocument: { uri: doc.uri.toString() },
        position: { line, character }
    } as TextDocumentPositionParams);
    if (!hover) {
        return undefined;
    }
    const contents = hover.contents as { kind?: string; value?: string };
    return contents.value;
}

describe('hover: declaration signatures', () => {
    const src = 'import crete.core.*\npackage p {\n    @named concept Person :extends Element { }\n    Person user\n}\n';

    it('shows the declaration signature when hovering a usage', async () => {
        const text = await hoverAt(src, 3, 6); // the `Person` in `Person user`
        expect(text).toContain('@named concept Person :extends Element');
        // No body details: the signature must not contain braces.
        expect(text).not.toContain('{');
        expect(text).not.toContain('}');
    });

    it('shows the same signature when hovering the declaration itself', async () => {
        const text = await hoverAt(src, 2, 22); // the name `Person` in the declaration
        expect(text).toContain('@named concept Person :extends Element');
        expect(text).not.toContain('{');
    });

    it('shows a feature declaration with its type when hovering an attribute value', async () => {
        // `doc` is declared on the kernel's `modelElement` as `attribute doc :ofType core.doc`.
        const withAttr = 'import crete.core.*\npackage p {\n    @named concept C {\n        doc = "hi"\n    }\n}\n';
        const text = await hoverAt(withAttr, 3, 10); // the `doc` in `doc = "hi"`
        expect(text).toContain('attribute doc :ofType');
    });

    it('renders multi-target clauses in bracketed form', async () => {
        // The kernel declares `concept concept :extends [type, modelElement]`.
        const text = await hoverAt('import crete.core.*\npackage p {\n    concept\n}\n', 2, 6);
        expect(text).toContain(':extends [type, modelElement]');
    });

    it('returns nothing on whitespace', async () => {
        expect(await hoverAt(src, 0, 0)).toBeUndefined();
    });
});

describe('hover: DOC literal preview', () => {
    it('renders the markdown inside a DOC literal', async () => {
        const src = 'import crete.core.*\npackage p {\n    @named concept C {\n        doc = """\n        # Heading\n\n        Some **bold** text.\n        """\n    }\n}\n';
        const text = await hoverAt(src, 5, 12); // inside the literal, on `# Heading`
        expect(text).toContain('# Heading');
        expect(text).toContain('**bold**');
        // The delimiters themselves are not part of the preview.
        expect(text).not.toContain('"""');
    });
});