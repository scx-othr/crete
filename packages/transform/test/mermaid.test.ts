import { describe, it, expect } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadTemplates, generate } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const kernelPath = resolve(here, '../../language/builtins/crete.crete');

/**
 * The diagram target of the corpus: two Mermaid specifications that consume models already in
 * `example/`, with no change to the engine, the CLI, or the editor action.
 *
 * `example/featuremodel/mermaid/fm2treeview.crete2t.hbs` renders the running example of the tool paper
 * (`featuremodel.crete` / `tv.featuremodel.crete`) as a Mermaid `treeView-beta` diagram — the tree is
 * indentation, and the modal flags plus the authored `requires`/`excludes` clauses become `##`
 * description text, because the notation has nowhere else to put them.
 *
 * `example/er/mermaid/er2mermaid.crete2t.hbs` renders the Acceleo benchmark model as an `erDiagram`, and
 * deliberately *ignores* `isTableRelationship`: a diagram has no use for relational decomposition, so
 * the many-to-many relationship stays an edge where the SQL target turns it into a table.
 *
 * Two Handlebars facts these specifications depend on, both pinned here:
 *  - a derivation — a metamodel query or an injected `{{#extension}}` — must never be passed as a
 *    helper argument (`{{concat indent this.diagramType}}`): Handlebars resolves a path to a value
 *    and a derivation is a function, so it stringifies as the callable instead of running;
 *    derivations are reached as a mustache path (`{{this.diagramType}}`) or a subexpression.
 *  - `{{#if …}}}` would lex as a single `}}}` token, so the branch emitting Mermaid's left-side `}|`
 *    cardinality starts with a space (whitespace between Mermaid tokens is insignificant).
 */
const EXPECTED_TREEVIEW = `treeView-beta
Television
    TV ## mandatory
        power ## mandatory; requires standby
        standby ## optional
        screen ## mandatory
            hd ## optional
            uhdp ## optional; excludes hd`;

const EXPECTED_ERDIAGRAM = `erDiagram
    University {
        string name PK
    }
    Course {
        string name PK
        string faculty
    }
    Student {
        int matNo PK
        string name
        string address_street
        int address_zip
        string address_city
    }
    University ||--o{ Course : "Offering"
    Student }|--o{ University : "Enrolment (since)"`;

describe('feature model → Mermaid TreeView', () => {
    const render = async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'featuremodel', 'featuremodel.crete'), resolve(example, 'featuremodel', 'tv.featuremodel.crete')],
            [{ package: 'crete.core', resource: kernelPath }]);
        const { entry, partials, extensions } = loadTemplates(resolve(example, 'featuremodel', 'mermaid', 'fm2treeview.crete2t.hbs'));
        return generate(model, { entry, partials, extensions });
    };

    it('emits exactly the expected Television.mmd', async () => {
        const files = await render();
        expect([...files.keys()]).toEqual(['Television.mmd']);
        expect(files.get('Television.mmd')?.trim()).toBe(EXPECTED_TREEVIEW);
    });

    it('carries containment in the indentation and the rest in the annotation', async () => {
        const lines = (await render()).get('Television.mmd')!.trim().split('\n');
        const depth = (l: string) => (l.match(/^ */)?.[0].length ?? 0) / 4;
        expect(lines[0]).toBe('treeView-beta');
        expect(depth(lines[1])).toBe(0);          // the model artifact is the tree's root
        expect(depth(lines[2])).toBe(1);          // its single root feature
        expect(depth(lines[3])).toBe(2);          // power, under TV
        expect(depth(lines[5])).toBe(2);          // screen, under TV
        expect(depth(lines[6])).toBe(3);          // hd, under screen
        // modality and the authored clauses survive as description text
        expect(lines).toHaveLength(8);
        expect(lines[3]).toContain('requires standby');
        expect(lines[7]).toContain('excludes hd');
    });
});

describe('ER → Mermaid erDiagram', () => {
    const render = async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')],
            [{ package: 'crete.core', resource: kernelPath }]);
        const { entry, partials, extensions } = loadTemplates(resolve(example, 'er', 'mermaid', 'er2mermaid.crete2t.hbs'));
        return generate(model, { entry, partials, extensions });
    };

    it('emits exactly the expected university.mmd', async () => {
        const files = await render();
        expect([...files.keys()]).toEqual(['university.mmd']);
        expect(files.get('university.mmd')?.trim()).toBe(EXPECTED_ERDIAGRAM);
    });

    it('flattens nested attributes and keeps a many-to-many relationship an edge', async () => {
        const mmd = (await render()).get('university.mmd')!;
        expect(mmd).toContain('string address_street');   // the same recursive prefix as the SQL target
        expect(mmd).not.toContain('Enrolment {');          // no junction table in a diagram…
        expect(mmd).toContain(': "Enrolment (since)"');    // …but the relationship attribute stays visible
        expect(mmd).toContain('Student }|--o{ University'); // both ends many
        expect(mmd).toContain('University ||--o{ Course');   // one end many
    });
});
