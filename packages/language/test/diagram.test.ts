import { describe, it, expect } from 'vitest';
import { makeServices, registerKernel, build } from './helper.js';
import type { DiagramModel, DiagramNode } from '../src/crete-diagram.js';

/** Diagram model of `file:///m.crete`, optionally alongside other workspace files. */
async function diagramOf(source: string, files: Record<string, string> = {}): Promise<DiagramModel> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const docs = await build(ctx, { 'file:///m.crete': source, ...files });
    const doc = docs.find(d => d.uri.toString() === 'file:///m.crete')!;
    return ctx.crete.crete.diagram.getDiagram(doc);
}

/** The box's display label: flags, concept, name — e.g. `@named Inner y`. */
function label(node: DiagramNode): string {
    return [...node.flags, node.concept, node.name]
        .filter((part): part is string => part !== undefined && part !== '')
        .join(' ');
}

function byHeader(model: DiagramModel, header: string): DiagramNode {
    const all = [...model.nodes, ...model.nodes.flatMap(n => n.children)];
    const node = all.find(n => label(n) === header);
    if (!node) {
        throw new Error(`No node with label ${JSON.stringify(header)} among ${all.map(label).join(', ')}`);
    }
    return node;
}

describe('diagram: artifact boxes', () => {
    it('labels a box with flags, concept and name', async () => {
        const model = await diagramOf('import crete.core.*\n@named @private C x\n');
        expect(byHeader(model, '@named @private C x')).toBeDefined();
    });

    it('falls back to source text for unresolved flags and concepts', async () => {
        const model = await diagramOf('@whatever Q z\n');
        expect(byHeader(model, '@whatever Q z')).toBeDefined();
    });

    it('renders children as nested nodes', async () => {
        const model = await diagramOf('import crete.core.*\n@named C x {\n    @named Inner y\n}\n');
        const outer = byHeader(model, '@named C x');
        expect(outer.children.map(label)).toEqual(['@named Inner y']);
    });

    it('returns an empty model for an empty document', async () => {
        const model = await diagramOf('\n');
        expect(model.nodes).toEqual([]);
        expect(model.edges).toEqual([]);
        expect(model.collapsed).toBe(false);
    });
});

describe('diagram: clause edges', () => {
    it('draws an arrow to a target in the same document', async () => {
        const model = await diagramOf('import crete.core.*\npackage p {\n    @named concept Element\n    @named concept C :extends Element\n}\n');
        const source = byHeader(model, '@named concept C');
        const target = byHeader(model, '@named concept Element');
        expect(model.edges).toEqual([{ source: source.id, target: target.id, label: ':extends' }]);
    });

    it('draws an arrow to a stub box for a cross-file target', async () => {
        const model = await diagramOf(
            'import crete.core.*\nimport b.B from "b.crete"\npackage p {\n    @named concept C :extends B\n}\n',
            { 'file:///b.crete': 'import crete.core.*\npackage b {\n    @named concept B\n}\n' }
        );
        const edge = model.edges[0];
        expect(edge.label).toBe(':extends');
        expect(edge.target).toBe('stub#file:///b.crete#B');
        const stub = model.nodes.find(n => n.id === edge.target);
        expect(stub?.stub).toBe(true);
        expect(stub && label(stub)).toBe('B');
        // Resolved stubs carry the target's file so a click can open it (D9).
        expect(stub?.uri).toBe('file:///b.crete');
    });

    it('draws an arrow to a stub box for an unresolved target', async () => {
        const model = await diagramOf('@named C x :extends Missing\n');
        const edge = model.edges[0];
        const stub = model.nodes.find(n => n.id === edge.target);
        expect(stub?.stub).toBe(true);
        expect(stub && label(stub)).toBe('Missing');
        // Unresolved: no file to open, so no URI (D9).
        expect(stub?.uri).toBeUndefined();
    });

    it('draws one arrow per target and reuses a stub for repeated targets', async () => {
        const model = await diagramOf('import crete.core.*\npackage p {\n    @named concept C :extends [A, B, A]\n}\n');
        expect(model.edges).toHaveLength(3);
        expect(model.nodes.filter(n => n.stub)).toHaveLength(2);
    });
});

describe('diagram: compartment rows', () => {
    it('keeps attribute and reference declarations verbatim', async () => {
        const model = await diagramOf('import crete.core.*\n@named C x {\n    att = 42\n    ref = other.thing\n}\n');
        expect(byHeader(model, '@named C x').rows).toEqual(['att = 42', 'ref = other.thing']);
    });

    it('collapses script and DOC values to placeholders', async () => {
        const model = await diagramOf('import crete.core.*\n@named C x {\n    sc = {{ 1 + 1 }}\n    doc = """\n    hi\n    there\n    """\n}\n');
        expect(byHeader(model, '@named C x').rows).toEqual(['sc = {{...}}', 'doc = """..."""']);
    });

    it('keeps only the first line of a multi-line string value', async () => {
        const model = await diagramOf('import crete.core.*\n@named C x {\n    s = "first\\nsecond"\n}\n');
        expect(byHeader(model, '@named C x').rows).toEqual(['s = "first..."']);
    });
});

describe('diagram: collapse guardrail', () => {
    it('collapses to root level above the artifact limit', async () => {
        const many = Array.from({ length: 501 }, (_, i) => `@named X x${i}`).join('\n');
        const model = await diagramOf(`${many}\n`);
        expect(model.collapsed).toBe(true);
        expect(model.nodes).toHaveLength(501);
        expect(model.nodes.every(n => n.children.length === 0)).toBe(true);
    });

    it('keeps nesting below the limit', async () => {
        const model = await diagramOf('import crete.core.*\n@named C x {\n    @named D y {\n        @named E z\n    }\n}\n');
        expect(model.collapsed).toBe(false);
        const c = byHeader(model, '@named C x');
        expect(label(c.children[0].children[0])).toBe('@named E z');
    });
});

describe('diagram: bidirectional clauses', () => {
    it('merges opposing clauses into one double-headed edge', async () => {
        const model = await diagramOf('import crete.core.*\npackage p {\n    @named concept A :inverse X\n    @named concept X :extends A\n}\n');
        expect(model.edges).toHaveLength(1);
        expect(model.edges[0].label).toBe(':inverse');
        expect(model.edges[0].reverseLabel).toBe(':extends');
    });

    it('keeps edges between different boxes unmerged', async () => {
        const model = await diagramOf('import crete.core.*\npackage p {\n    @named concept A\n    @named concept B\n    @named concept X :extends A\n    @named concept Y :extends B\n}\n');
        expect(model.edges).toHaveLength(2);
        expect(model.edges.every(e => e.reverseLabel === undefined)).toBe(true);
    });
});