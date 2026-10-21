import { describe, it, expect } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { createCreteServices } from '../src/index.js';
import { KERNEL_PATH } from './helper.js';

const here = dirname(fileURLToPath(import.meta.url));
const exampleDir = resolve(here, '../../../example');

/**
 * Three deliberately invalid copies live in the example folders — one metamodel and two instances —
 * so that the validator's diagnostics themselves are pinned by tests. They are excluded from the
 * valid-corpus regression (`corpus.test.ts` skips `*-invalid.crete`), from Table 1 of the paper,
 * and from every count. Each file documents its own problems in leading comments.
 */
async function diagnose(files: string[]) {
    const { shared, Crete } = createCreteServices({ ...NodeFileSystem });
    await Crete.crete.builtinRegistry.register([{ package: 'crete.core', resource: URI.file(KERNEL_PATH) }]);
    const docs = await Promise.all(
        files.map(f => shared.workspace.LangiumDocumentFactory.fromUri(URI.file(resolve(exampleDir, f)))));
    await shared.workspace.DocumentBuilder.build(docs, { validation: true });
    const messages: string[] = [];
    let errors = 0;
    let warnings = 0;
    for (const d of docs) {
        for (const x of d.diagnostics ?? []) {
            const text = typeof x.message === 'string' ? x.message : (x.message as { value: string }).value;
            if (x.severity === 1) { errors++; } else if (x.severity === 2) { warnings++; }
            messages.push(text);
        }
    }
    return { errors, warnings, messages };
}

describe('invalid example copies (validator regression)', () => {
    it('featuremodel-invalid.crete reports the five metamodel problems it declares', async () => {
        const { errors, warnings, messages } = await diagnose(['featuremodel/featuremodel-invalid.crete']);
        expect(errors).toBe(5);
        expect(warnings).toBe(1);
        expect(messages.some(m => m.includes('"ast" is a reserved name'))).toBe(true);
        expect(messages.some(m => m.includes('Constraint must declare a body'))).toBe(true);
        expect(messages.some(m => m.includes('Constraint declares no message'))).toBe(true);
        expect(messages.some(m => m.includes('Final concept seed cannot be extended'))).toBe(true);
        expect(messages.some(m => m.includes('does not allow children of type flag'))).toBe(true);
    });

    it('tv-invalid.featuremodel.crete reports the instance problems it declares', async () => {
        const { errors, warnings, messages } = await diagnose([
            'featuremodel/featuremodel.crete',
            'featuremodel/tv-invalid.featuremodel.crete',
        ]);
        expect(errors).toBe(6); // constraint violation, the cycle twice, the unnamed feature, the duplicate twice
        expect(warnings).toBe(0);
        expect(messages.some(m => m.includes('Root must be mandatory'))).toBe(true);
        expect(messages.filter(m => m.includes('Cycle detected for acyclic clause requires'))).toHaveLength(2);
        expect(messages.some(m => m.includes('Instance of named concept feature must have a name'))).toBe(true);
        expect(messages.filter(m => m.includes('Duplicate name sound'))).toHaveLength(2);
    });

    it('shop-invalid.classmodel.crete reports the instance problems it declares', async () => {
        const { errors, warnings, messages } = await diagnose([
            'classmodel/classmodel.crete',
            'classmodel/classmodel.types.crete',
            'classmodel/shop-invalid.classmodel.crete',
        ]);
        expect(errors).toBe(8); // abstract, disallowed child, duplicate twice, both exclusions reported per pair
        expect(warnings).toBe(0);
        expect(messages.some(m => m.includes('Abstract concept type cannot be instantiated'))).toBe(true);
        expect(messages.some(m => m.includes('does not allow children of type literal'))).toBe(true);
        expect(messages.filter(m => m.includes('Duplicate name Widget'))).toHaveLength(2);
        expect(messages.some(m => m.includes('Mutually exclusive flags public and private'))).toBe(true);
        expect(messages.some(m => m.includes('Mutually exclusive flags shared and composite'))).toBe(true);
    });
});
