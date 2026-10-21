import { describe, it, expect } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadModel, generate, ModelValidationError } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const fixture = resolve(here, 'fixtures/broken.er.crete');
// The kernel lives with the language that interprets it, not among the examples.
const kernel = { package: 'crete.core', resource: resolve(here, '../../language/builtins/crete.crete') };


describe('Crete2T validation gate', () => {
    it('loadCreteModel accepts a valid model', async () => {
        const artifacts = await loadCreteModel(
            [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')], [kernel]);
        expect(artifacts.map(a => a.name)).toContain('university');
    });

    it('loadCreteModel rejects a model with validation errors', async () => {
        await expect(loadCreteModel([fixture], [kernel]))
            .rejects.toBeInstanceOf(ModelValidationError);
    });

    it('generate refuses a model that fails validation', async () => {
        const { artifacts, diagnostics } = await loadModel([fixture], [kernel]);
        expect(diagnostics.some(d => d.severity === 1)).toBe(true);
        expect(() => generate(artifacts[0], { entry: '{{name}}' }))
            .toThrowError(ModelValidationError);
    });

    it('generate accepts the validation gate being opted out of', async () => {
        const { artifacts } = await loadModel([fixture], [kernel]);
        // Same broken model, gate disabled: no ModelValidationError is raised.
        expect(() => generate(artifacts[0], { entry: '{{name}}', validate: false })).not.toThrow();
    });

    it('generate requires a validated model (a raw, unvalidated artifact is rejected)', async () => {
        const { artifacts } = await loadModel(
            [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')], [kernel]);
        // Detach the model from its document's validation results by asking for validation on an
        // artifact whose document has none: simulate via a fresh artifact with no document tree.
        const orphan = { name: 'orphan', $type: 'Artifact' } as never;
        expect(() => generate(orphan, { entry: '{{name}}' })).toThrowError(ModelValidationError);
        expect(artifacts.length).toBeGreaterThan(0);
    });
});
