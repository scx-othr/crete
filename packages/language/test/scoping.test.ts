import { describe, it, expect } from 'vitest';
import { AstUtils } from 'langium';
import type { Unit } from '../src/index.js';
import { makeServices, build, registerKernel, registerBuiltin, diagnostics, has, KERNEL_TEXT } from './helper.js';

const unresolvedNeedle = 'Could not resolve reference';

describe('scoping: file imports', () => {
    it('resolves a file import co-built with its source', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, {
            'file:///a.crete': 'import crete.core.*\npackage alpha { }',
            'file:///b.crete': 'import crete.core.*\nimport alpha from "a.crete"\npackage user { alpha sub { } }'
        });
        const b = docs[1];
        expect(diagnostics(b).filter(d => d.message.includes(unresolvedNeedle))).toHaveLength(0);
    });

    it('does NOT pool scopes across imports (import resolves only against its own file)', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, {
            'file:///a.crete': 'import crete.core.*\npackage Alpha { }',
            'file:///b.crete': 'import crete.core.*\npackage Beta { }',
            // `Beta` lives in b.crete, but this import names a.crete -> it must NOT resolve.
            'file:///c.crete': 'import crete.core.*\nimport Beta from "a.crete"\npackage user { }'
        });
        const c = docs[2];
        expect(has(diagnostics(c), unresolvedNeedle)).toBe(true);
        expect(has(diagnostics(c), 'Beta')).toBe(true);
    });
});

describe('scoping: built-in (path-less) imports', () => {
    it('resolves `import crete.core.*` from the built-in registry', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const [doc] = await build(ctx, {
            'file:///m.crete': 'import crete.core.*\npackage p { @named concept C }'
        });
        expect(diagnostics(doc).filter(d => d.message.includes(unresolvedNeedle))).toHaveLength(0);
    });

    it('leaves a path-less import unresolved when no built-in is registered', async () => {
        const ctx = makeServices(); // no kernel registered
        const [doc] = await build(ctx, {
            'file:///m.crete': 'import crete.core.*\npackage p { concept C }'
        });
        expect(has(diagnostics(doc), unresolvedNeedle)).toBe(true);
    });

    it('resolves a renamed kernel reached via a non-`core.` prefix (resolved-name child scope)', async () => {
        // The kernel re-rooted as `bk.core`; a flag declared with the `bk.core.flag` reference form
        // must resolve because the meta-child scope matches on the resolved concept name, not on a
        // hard-coded textual prefix.
        const ctx = makeServices();
        const bk = KERNEL_TEXT.replace('core.package crete', 'core.package bk');
        await registerBuiltin(ctx, 'bk', bk, 'file:///bk.crete');
        const [doc] = await build(ctx, {
            'file:///mm.crete':
                'import bk from "bk.crete"\n' +
                'bk.core.package mm {\n' +
                '    bk.core.concept V :extends bk.core.type {\n' +
                '        bk.core.flag public\n' +
                '    }\n' +
                '    bk.core.concept C :extends V\n' +
                '    @public C cInst\n' +
                '}'
        });
        expect(diagnostics(doc).filter(d => d.message.includes(unresolvedNeedle))).toHaveLength(0);
    });
});

describe('scoping: namespace nesting and shadowing', () => {
    it('resolves a deep qualified reference (a.b.Thing)', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const [doc] = await build(ctx, {
            'file:///n.crete':
                'import crete.core.*\n' +
                'package a {\n' +
                '    package b {\n' +
                '        @named concept Thing\n' +
                '    }\n' +
                '}\n' +
                'package user {\n' +
                '    a.b.Thing t\n' +
                '}'
        });
        expect(diagnostics(doc).filter(d => d.message.includes(unresolvedNeedle))).toHaveLength(0);
    });

    it('top-level siblings in one unit see each other', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const [doc] = await build(ctx, {
            'file:///s.crete':
                'import crete.core.*\n' +
                'package p1 { @named concept K }\n' +
                'package p2 { p1.K back }\n'
        });
        expect(diagnostics(doc).filter(d => d.message.includes(unresolvedNeedle))).toHaveLength(0);
    });

    it('a local declaration shadows an imported one of the same name', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, {
            'file:///foreign.crete': 'import crete.core.*\npackage Thing { @named concept ForeignOnly }',
            'file:///local.crete':
                'import crete.core.*\n' +
                'import Thing from "foreign.crete"\n' +
                'package Thing { } // local `Thing` shadows the imported one\n' +
                'package use { Thing t }'
        });
        const local = docs[1];
        expect(diagnostics(local).filter(d => d.message.includes(unresolvedNeedle))).toHaveLength(0);
        // The reference `Thing t` inside `use` must resolve to the LOCAL Thing (local.crete), not foreign.
        const unit = local.parseResult.value as Unit;
        const use = unit.artifacts.find(a => a.name === 'use')!;
        const t = use.children[0];
        const resolvedDoc = AstUtils.getDocument(t.concept.ref!).uri.toString();
        expect(resolvedDoc).toContain('local.crete');
    });
});
