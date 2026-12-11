import { describe, it, expect } from 'vitest';
import type { Artifact, Unit } from '../src/index.js';
import { isAttribute, isReference, isClause, isFlag } from '../src/index.js';
import { makeServices, build } from './helper.js';
import { stripDocIndent } from '../src/crete-script-token.js';

// Parse without validation and return the single top-level artifact of the (first) document.
async function parse(text: string) {
    const ctx = makeServices();
    const [doc] = await build(ctx, { 'file:///p.crete': text }, { validation: false });
    return doc;
}

function topArtifact(doc: Awaited<ReturnType<typeof parse>>): Artifact {
    const unit = doc.parseResult.value as Unit;
    return unit.artifacts[0];
}

describe('grammar: Unit and Import', () => {
    it('parses empty input as a Unit', async () => {
        const doc = await parse('');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect((doc.parseResult.value as Unit).artifacts).toHaveLength(0);
    });

    it('parses a path-less import (no `from`)', async () => {
        const doc = await parse('import crete.core');
        const unit = doc.parseResult.value as Unit;
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(unit.imports[0].file).toBeUndefined();
        expect(unit.imports[0].artifact.$refText).toBe('crete.core');
        expect(unit.imports[0].wildcard).toBe(false);
    });

    it('parses a path-less wildcard import', async () => {
        const doc = await parse('import crete.core.*');
        expect((doc.parseResult.value as Unit).imports[0].wildcard).toBe(true);
    });

    it('parses a file import with a path', async () => {
        const doc = await parse('import crete.core from "crete.crete"');
        const imp = (doc.parseResult.value as Unit).imports[0];
        expect(imp.file).toBe('crete.crete');
        expect(imp.wildcard).toBe(false);
    });
});

describe('grammar: Artifact', () => {
    it('parses flags, concept, name, clauses and body without terminators', async () => {
        const doc = await parse('package p { }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        const a = topArtifact(doc);
        expect(a.concept.$refText).toBe('package');
        expect(a.name).toBe('p');
    });

    it('parses an anonymous artifact (concept with no name)', async () => {
        const doc = await parse('child { }');
        expect(topArtifact(doc).name).toBeUndefined();
    });

    it('parses a body of attributes, references and nested children', async () => {
        const doc = await parse('concept C { a = 1 r = other nested { } }');
        const c = topArtifact(doc);
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(c.attributes).toHaveLength(1);
        expect(c.references).toHaveLength(1);
        expect(c.children).toHaveLength(1);
    });
});

describe('grammar: Flag and Clause', () => {
    it('parses `@flag` as a Flag', async () => {
        const doc = await parse('@final @rootable concept C { }');
        const flags = topArtifact(doc).flags;
        expect(flags).toHaveLength(2);
        expect(flags.every(isFlag)).toBe(true);
        expect(flags.map(f => f.flag.$refText)).toEqual(['final', 'rootable']);
    });

    it('parses a single-target clause `:rel t`', async () => {
        const doc = await parse('concept C :extends A');
        const cl = topArtifact(doc).clauses;
        expect(cl).toHaveLength(1);
        expect(isClause(cl[0])).toBe(true);
        // Unbracketed branch appends exactly one element.
        expect(cl[0].targets).toHaveLength(1);
        expect(cl[0].clause.$refText).toBe('extends');
    });

    it('parses a multi-target clause `:rel [a, b, c]`', async () => {
        const doc = await parse('concept C :extends [A, B, C]');
        expect(topArtifact(doc).clauses[0].targets).toHaveLength(3);
    });
});

describe('grammar: Attribute vs Reference (right-hand side decides)', () => {
    it('a literal right-hand side is an Attribute', async () => {
        const doc = await parse('concept C { n = 1 s = "hi" b = true }');
        const attrs = topArtifact(doc).attributes;
        expect(attrs.every(isAttribute)).toBe(true);
        expect(attrs).toHaveLength(3);
    });

    it('an identifier right-hand side is a Reference', async () => {
        const doc = await parse('concept C { r = target }');
        const refs = topArtifact(doc).references;
        expect(refs.every(isReference)).toBe(true);
        expect(refs[0].targets[0].$refText).toBe('target');
    });

    it('`x = [..]` is an attribute list of literals', async () => {
        const doc = await parse('concept C { n = [1, 2, 3] }');
        expect(topArtifact(doc).attributes[0].values).toHaveLength(3);
    });

    it('an unbracketed `r = t` Reference has exactly one target', async () => {
        const doc = await parse('concept C { r = t }');
        expect(topArtifact(doc).references[0].targets).toHaveLength(1);
    });
});

describe('terminal BOOL word boundary', () => {
    it('parses `true` as a boolean attribute value', async () => {
        const doc = await parse('concept C { b = true }');
        expect(doc.parseResult.lexerErrors ?? []).toHaveLength(0);
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(topArtifact(doc).attributes[0].values[0]).toBe(true);
    });

    it('`truex` is one identifier, not BOOL(true) + ID(x)', async () => {
        // With a word boundary `truex` lexes as a single WordToken, so `x = truex` is a Reference,
        // not an attribute `x = true` followed by a stray child artifact `x`.
        const doc = await parse('concept C { x = truex }');
        const c = topArtifact(doc);
        expect(c.attributes).toHaveLength(0);
        expect(c.references).toHaveLength(1);
        expect(c.references[0].targets[0].$refText).toBe('truex');
    });
});

describe('terminal SCRIPT (brace-balanced `{{ … }}`) is scanned by the token builder', () => {
    it('accepts a brace-balanced object-literal body', async () => {
        const doc = await parse('concept C { body = {{ return { a: { b: 1 } } }} }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(doc.parseResult.lexerErrors ?? []).toHaveLength(0);
        const value = topArtifact(doc).attributes[0].values[0] as string;
        expect(value.startsWith('{{')).toBe(true);
        expect(value.trim().endsWith('}}')).toBe(true);
    });

    it('does not end the token at the first `}}` inside the body', async () => {
        // A single opening object then `} }}`: the scanner must consume up to the `}}` at depth 0.
        const doc = await parse('concept C { body = {{ return { a: 1 } }} }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(topArtifact(doc).attributes).toHaveLength(1);
    });
});

describe('terminal DOC (multiline `""" … """` Markdown literals)', () => {
    it('lexes a multiline Markdown literal as one value', async () => {
        const doc = await parse('concept C { spec = """# Title\n\nSome **text** with a list:\n- one\n- two""" }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(doc.parseResult.lexerErrors ?? []).toHaveLength(0);
        const value = topArtifact(doc).attributes[0].values[0] as string;
        expect(value.startsWith('"""# Title')).toBe(true);
        expect(value.endsWith('- two"""')).toBe(true);
    });

    it('does not end the token at quotes or `{{ }}` inside the doc', async () => {
        // The leading `"""` must beat the STRING terminal (LONGER_ALT), and the lazy scan must
        // run to the closing `"""` even though the body carries quotes and script delimiters.
        const doc = await parse('concept C { spec = """He said "hi" and {{ 1 < 2 }}.""" }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        const values = topArtifact(doc).attributes[0].values;
        expect(values).toHaveLength(1);
        expect(values[0]).toBe('"""He said "hi" and {{ 1 < 2 }}."""');
    });

    it('leaves ordinary STRING values untouched', async () => {
        const doc = await parse('concept C { message = "plain" }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(doc.parseResult.lexerErrors ?? []).toHaveLength(0);
        expect(topArtifact(doc).attributes[0].values[0]).toBe('plain');
    });

    it('keeps the verbatim source in the AST, indented or not', async () => {
        // The token image may not be shorter than its source range (Chevrotain advances by image
        // length), so de-indenting happens downstream — in the semantic adapter (stripDocIndent).
        const doc = await parse('concept C { spec = """\n    # Title\n\n    body text\n    """ }');
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect(doc.parseResult.lexerErrors ?? []).toHaveLength(0);
        expect(topArtifact(doc).attributes[0].values[0]).toBe('"""\n    # Title\n\n    body text\n    """');
    });
});

describe('stripDocIndent (the semantic adapter de-indents doc values)', () => {
    it('strips the common minimum indent from the lines after a line break', () => {
        // Whitespace-only lines (the blank one and the closing indent) do not count towards the
        // minimum and come out bare.
        expect(stripDocIndent('"""\n    # Title\n\n    body text\n    """')).toBe('"""\n# Title\n\nbody text\n"""');
    });

    it('never touches the first line after the opening delimiters', () => {
        expect(stripDocIndent('"""# Title\n      indented body"""')).toBe('"""# Title\nindented body"""');
    });

    it('leaves single-line and flush values untouched, and is idempotent', () => {
        expect(stripDocIndent('"""one line"""')).toBe('"""one line"""');
        const stripped = stripDocIndent('"""\n  # H\n  b\n"""');
        expect(stripped).toBe('"""\n# H\nb\n"""');
        expect(stripDocIndent(stripped)).toBe(stripped);
    });

    it('passes non-doc strings through', () => {
        expect(stripDocIndent('"plain"')).toBe('"plain"');
        expect(stripDocIndent('{{ body }}')).toBe('{{ body }}');
    });
});
