import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AstUtils, URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { createCreteServices, isArtifact, type Unit } from '../src/index.js';
import { KERNEL_PATH } from './helper.js';

const here = dirname(fileURLToPath(import.meta.url));
const exampleDir = resolve(here, '../../../example');

/**
 * The corpus regression check: build every example file together with the kernel registered as the
 * `crete.core` built-in — exactly as the deployed extension does. The kernel is deliberately *not*
 * one of the example files: nothing in `example/` may reach it by path, so this suite is also the
 * regression net for the built-in mechanism itself.
 */
/** All `*.crete` files under `example/`, relative paths, grouped-language layout. */
function walkCrete(dir: string, prefix = ''): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) out.push(...walkCrete(resolve(dir, e.name), prefix + e.name + '/'));
        // `*-invalid.crete` files are deliberately broken copies tested in `invalid-corpus.test.ts`.
        else if (e.name.endsWith('.crete') && !e.name.includes('-invalid.')) out.push(prefix + e.name);
    }
    return out;
}

async function buildCorpus() {
    const { shared, Crete } = createCreteServices({ ...NodeFileSystem });
    const files = walkCrete(exampleDir).sort();
    const uris = files.map(f => URI.file(resolve(exampleDir, f)));
    await Crete.crete.builtinRegistry.register([{ package: 'crete.core', resource: URI.file(KERNEL_PATH) }]);
    const docs = await Promise.all(uris.map(u => shared.workspace.LangiumDocumentFactory.fromUri(u)));
    await shared.workspace.DocumentBuilder.build(docs, { validation: true });
    return { files, docs };
}

describe('example corpus (regression)', () => {
    it('has all example files, and no kernel among them', async () => {
        const { files } = await buildCorpus();
        expect(files).toHaveLength(17);
        expect(files.some(f => f.endsWith('/crete.crete') || f === 'crete.crete')).toBe(false);
        // `crete2.crete` is in the corpus on purpose: a *custom* kernel, validated here like every
        // other file — the built-in `crete.crete` is special only through the registry below.
        expect(files).toContain('crete2/crete2.crete');
    });

    it('parses every example file with no parser or lexer errors', async () => {
        const { docs } = await buildCorpus();
        for (const d of docs) {
            expect(d.parseResult.parserErrors, d.uri.toString()).toHaveLength(0);
            expect(d.parseResult.lexerErrors ?? [], d.uri.toString()).toHaveLength(0);
        }
    });

    it('resolves every cross-reference (no unresolved-reference errors)', async () => {
        const { docs } = await buildCorpus();
        const unresolved = docs
            .flatMap(d => d.diagnostics ?? [])
            .filter(d => d.severity === 1 && /Could not resolve reference/i.test(typeof d.message === 'string' ? d.message : d.message.value));
        expect(unresolved).toEqual([]);
    });

    it('reports no errors and no warnings', async () => {
        const { docs } = await buildCorpus();
        const all = docs.flatMap(d => d.diagnostics ?? []);
        const errors = all.filter(d => d.severity === 1);
        const warnings = all.filter(d => d.severity === 2);
        expect(errors).toEqual([]);
        expect(warnings).toHaveLength(0);
    });

    // 695 = the seventeen example files (incl. the feature-modelling files written for the tool paper:
    // `featuremodel`, `tv`, `coffee`; plus the self-hosting custom kernel `crete2.crete` and its
    // language `usecasemodel.crete2.crete`, which together with `plusplus.usecasemodel.crete2.crete`
    // carry the second-kernel demo; plus the statemachine constraint "The initial state must be a
    // state of this machine", whose `constraint` child carries one concept reference).
    // 662 accounts for the DOC extension of the custom kernel `crete2.crete`: its `modelElement`
    // concept, the `doc` attribute with its `:ofType core.doc`, the `primitive doc`, and the
    // `:extends modelElement` targets on package/flag/constraint plus the widened extends clauses
    // of concept/attribute/clause/reference/child/query; and for the five references the query
    // modifier flags add to `crete2.crete` (the `flag` concept reference on `abstract`, `final`,
    // `override`, plus the two `:excludes` targets).
    // 689 adds the figure example (`figure.crete` + `gallery.figure.crete`): 24 references in the
    // metamodel (concept references, `:ofType` targets on the queries and attributes, and the
    // `:extends shape` clauses) and 3 in the model (the `drawing` root and its two children).
    // 695 adds the overloaded `format` query on `shape`: two query declarations with their
    // `:ofType` targets, plus the `parameter` child and its `:ofType` target.
    // The built-in kernel contributes no references here because it is registered as a built-in
    // instead of being built as part of the set (see the kernel test below).
    // Transformation-exclusive derivations contribute nothing: the twelve queries that used to
    // live in `er.crete`, `featuremodel.crete` and `classmodel.crete` are `{{#extension}}` blocks
    // of the `.crete2t.hbs` specifications now — each cost two references (its own concept
    // reference and its `:ofType` target), which is the 24 this fingerprint lost when they moved.
    it('produces the expected resolved-reference fingerprint (695)', async () => {
        const { docs } = await buildCorpus();
        let refs = 0;
        for (const d of docs) {
            for (const node of AstUtils.streamAst(d.parseResult.value)) {
                if (isArtifact(node)) {
                    if (node.concept?.$refText) refs++;
                    for (const c of node.clauses ?? []) refs += c.targets?.length ?? 0;
                    for (const r of node.references ?? []) refs += r.targets?.length ?? 0;
                }
            }
        }
        expect(refs).toBe(695);
    });
});

describe('the kernel (packages/language/builtins/crete.crete)', () => {
    it('is self-hosting and validates on its own, without a built-in registry', async () => {
        // The kernel imports nothing: `core.package` and friends resolve against its own declarations.
        // As a built-in it is loaded with validation off (it is trusted kernel code), so this is where
        // its own well-formedness is guarded.
        const { shared } = createCreteServices({ ...NodeFileSystem });
        const uri = URI.file(KERNEL_PATH);
        const doc = await shared.workspace.LangiumDocuments.getOrCreateDocument(uri);
        await shared.workspace.DocumentBuilder.build([doc], { validation: true });
        expect(doc.parseResult.parserErrors).toHaveLength(0);
        expect((doc.diagnostics ?? []).filter(d => d.severity === 1)).toEqual([]);
        expect((doc.parseResult.value as unknown as Unit).artifacts[0].name).toBe('crete');
    });
});
