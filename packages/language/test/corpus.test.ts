import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AstUtils, URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { createCreteServices, isArtifact } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const exampleDir = resolve(here, '../../../example');

// The golden corpus check: build every example file together, with the kernel registered as the
// `crete.core` built-in (exactly as the deployed extension does). This is the regression net that
// catches the class of bug validation alone misses — it asserts the whole cross-reference graph links
// and that the one expected `@weak` warning is still the only diagnostic.
async function buildCorpus() {
    const { shared, Crete } = createCreteServices({ ...NodeFileSystem });
    const files = readdirSync(exampleDir).filter(f => f.endsWith('.crete')).sort();
    const uris = files.map(f => URI.file(resolve(exampleDir, f)));
    const kernelUri = uris.find(u => u.path.endsWith('crete.crete'))!;
    await Crete.crete.builtinRegistry.register([{ package: 'crete.core', resource: kernelUri }]);
    const docs = await Promise.all(uris.map(u => shared.workspace.LangiumDocumentFactory.fromUri(u)));
    await shared.workspace.DocumentBuilder.build(docs, { validation: true });
    return { files, docs };
}

describe('example corpus (golden regression)', () => {
    it('has all example files', async () => {
        const { files } = await buildCorpus();
        expect(files).toHaveLength(12);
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

    it('reports no errors and exactly the one expected @weak warning', async () => {
        const { docs } = await buildCorpus();
        const all = docs.flatMap(d => d.diagnostics ?? []);
        const errors = all.filter(d => d.severity === 1);
        const warnings = all.filter(d => d.severity === 2);
        expect(errors).toEqual([]);
        expect(warnings).toHaveLength(1);
    });

    // 619: the ER language models `key` and `many` as flags rather than boolean attributes, so the
    // two `:ofType core.boolean` clause targets that the attribute form needed are gone.
    it('produces the expected resolved-reference fingerprint (619)', async () => {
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
        expect(refs).toBe(619);
    });
});
