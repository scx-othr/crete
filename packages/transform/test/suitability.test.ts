import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Artifact } from 'crete-language';
import {
    conceptNames,
    loadCreteModel,
    loadTemplates,
    parseSpec,
    readSpecMeta,
    suitableSpecs,
    suitability,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const kernelPath = resolve(here, '../../language/builtins/crete.crete');

const SPECS = [
    resolve(example, 'er', 'sql', 'er2sql.crete2t.hbs'),
    resolve(example, 'er', 'mermaid', 'er2mermaid.crete2t.hbs'),
    resolve(example, 'featuremodel', 'mermaid', 'fm2treeview.crete2t.hbs'),
    resolve(example, 'featuremodel', 'sysml', 'fm2sysml.crete2t.hbs'),
    resolve(example, 'classmodel', 'plantuml', 'class2puml.crete2t.hbs')
];

const load = (file: string) => loadCreteModel([resolve(example, file)],
    [{ package: 'crete.core', resource: kernelPath }]);

/**
 * Which specification is offered for which model — the mechanism behind the editor's
 * "Generate from this Model…" action.
 *
 * A specification says what it transforms with a `{{#model <concept>}}` declaration; a model fits when
 * an artifact inside it carries that concept, at any depth. The link is therefore the model's own types:
 * no naming convention, no directory layout, no registry, and a rename of either side cannot silently
 * pair the wrong things up — it just stops offering, which the UI reports by naming what each
 * specification was waiting for.
 */
describe('{{#model}} declarations', () => {
    it('are metadata, not template content', () => {
        const { declarations, models } = parseSpec(`{{#model featureModel}}
{{#template main}}hello{{/template}}`);
        expect(models).toEqual(['featureModel']);
        expect(declarations).toHaveLength(1);
        expect(declarations[0]!.body).toBe('hello');
    });

    it('repeat, and are read from a specification file', () => {
        expect(parseSpec('{{#model entity}}\n{{#model relationship}}\n{{#template main}}x{{/template}}').models)
            .toEqual(['entity', 'relationship']);
        expect(loadTemplates(resolve(example, 'featuremodel', 'sysml', 'fm2sysml.crete2t.hbs')).models).toEqual(['featureModel']);
        expect(loadTemplates(resolve(example, 'er', 'sql', 'er2sql.crete2t.hbs')).models).toEqual(['entity']);
        expect(loadTemplates(resolve(example, 'classmodel', 'plantuml', 'class2puml.crete2t.hbs')).models).toEqual(['class']);
    });

    it('are not read inside a comment, and do not have to come first', () => {
        expect(parseSpec(`{{!-- {{#model nope}} --}}
{{#template main}}x{{/template}}
{{#model later}}`).models).toEqual(['later']);
    });

    it('are readable without an entry template; a broken specification says nothing', () => {
        const dir = mkdtempSync(join(tmpdir(), 'crete2t-meta-'));
        writeFileSync(join(dir, 'no-entry.crete2t.hbs'), '{{#model thing}}\n{{#template helper}}x{{/template}}');
        writeFileSync(join(dir, 'broken.crete2t.hbs'), '{{#model thing}}\n{{#template main}}unclosed');
        expect(readSpecMeta(join(dir, 'no-entry.crete2t.hbs')).models).toEqual(['thing']);
        expect(readSpecMeta(join(dir, 'broken.crete2t.hbs')).models).toEqual([]);
        expect(() => loadTemplates(join(dir, 'no-entry.crete2t.hbs'))).toThrow(/No entry template/);
    });
});

describe('suitability', () => {
    let television: Artifact[];

    async function features(): Promise<Artifact[]> {
        television ??= await load('featuremodel/tv.featuremodel.crete');
        return television;
    }

    it('reads a bare and a qualified declared name as the same concept', async () => {
        const model = await features();
        expect(suitability({ file: 's', models: ['featureModel'] }, model).suitable).toBe(true);
        expect(suitability({ file: 's', models: ['featuremodel.featureModel'] }, model).suitable).toBe(true);
        expect(suitability({ file: 's', models: ['crete.featuremodel.featureModel'] }, model).suitable).toBe(true);
        expect(suitability({ file: 's', models: ['entity'] }, model).suitable).toBe(false);
    });

    it('offers an undeclaring specification to every model', async () => {
        expect(suitability({ file: 's', models: [] }, await features()))
            .toEqual({ suitable: true, declared: [] });
    });

    it('names the declared concept that matched, for the picker to show', async () => {
        expect(suitability({ file: 's', models: ['entity', 'featureModel'] }, await features()))
            .toEqual({ suitable: true, matched: 'featureModel', declared: ['entity', 'featureModel'] });
    });

    it('sees the concept of a nested artifact, not only of the root', async () => {
        // `feature` occurs only below the root feature of the model
        expect(conceptNames(await features())).toContain('feature');
        expect(suitability({ file: 's', models: ['feature'] }, await features()).matched).toBe('feature');
    });

    it('sorts the five corpus specifications over the models they were written for', async () => {
        const fits = async (file: string) => {
            const roots = await load(file);
            return suitableSpecs(roots, SPECS).map(fit => name(fit.file) + (fit.matched ? ':' + fit.matched : ''));
        };
        expect(await fits('featuremodel/tv.featuremodel.crete')).toEqual(
            ['fm2treeview.crete2t.hbs:featureModel', 'fm2sysml.crete2t.hbs:featureModel']);
        expect(await fits('er/university.er.crete')).toEqual(
            ['er2sql.crete2t.hbs:entity', 'er2mermaid.crete2t.hbs:entity']);
        // the class model fits only the PlantUML target; a metamodel is not an instance of itself
        expect(await fits('classmodel/shop.classmodel.crete')).toEqual(['class2puml.crete2t.hbs:class']);
        expect(await fits('featuremodel/featuremodel.crete')).toEqual([]);
    });
});

function name(path: string): string {
    return path.split('/').pop()!;
}
