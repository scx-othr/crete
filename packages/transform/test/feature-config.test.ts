import { describe, it, expect } from 'vitest';
import { createContext, runInContext } from 'node:vm';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadTemplates, generate } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const kernelPath = resolve(here, '../../language/builtins/crete.crete');

/**
 * The HTML target of the running example: `example/html/fm2html.crete2t.hbs` renders the feature model
 * into a **working configuration dialog** — one self-contained HTML file, no dependencies, whose
 * checkboxes enforce the model's modality and its `requires` / `excludes` clauses.
 *
 * Two layers are asserted separately, because only one of them is testable headlessly:
 *  - the *projection*: which markup the model produces, and that the model's facts (tree, modality,
 *    cross-tree clauses) travel as `data-*` attributes rather than as copied structure;
 *  - the *constraint logic*, which the specification emits between `/*--logic-start--*\/` and
 *    `/*--logic-end--*\/` markers as DOM-free JavaScript precisely so that it can be extracted from the
 *    generated file and run here — the same source the browser executes.
 *
 * The browser side of the wiring was verified by hand against the generated file in headless Chromium:
 * selecting `uhdp` and then `hd` leaves the choice with `uhdp excludes hd` and the checkbox disabled;
 * clearing `standby` is refused with `standby is required by power`.
 */
async function renderHtml(): Promise<string> {
    const [, model] = await loadCreteModel(
        [resolve(example, 'featuremodel.crete'), resolve(example, 'tv.featuremodel.crete')],
        [{ package: 'crete.core', resource: kernelPath }]);
    const { entry, partials } = loadTemplates(resolve(example, 'html', 'fm2html.crete2t.hbs'));
    return generate(model, { entry, partials }).get('Television.html')!;
}

/** A feature as the generated markup carries it. */
interface Feature {
    name: string;
    parent: string | null;
    mandatory: boolean;
    requires: string[];
    excludes: string[];
}

interface ToggleResult {
    selected: string[];
    refused: boolean;
    reason?: string;
}

/** The generated constraint logic, as the page sees it. */
interface FeatureLogic {
    fmClosure(features: Feature[], selected: string[]): string[];
    fmConflicts(features: Feature[], selected: string[]): { feature: string; kind: string; other: string }[];
    fmToggle(features: Feature[], selected: string[], name: string, on: boolean): ToggleResult;
    fmUnavailable(features: Feature[], selected: string[], name: string): string | null;
    fmAncestors(features: Feature[], name: string): string[];
}

/** The pure half of the generated script, evaluated in a bare context. */
async function logic(): Promise<FeatureLogic> {
    const html = await renderHtml();
    const body = html.slice(html.indexOf('/*--logic-start--*/') + '/*--logic-start--*/'.length);
    const source = body.slice(0, body.indexOf('/*--logic-end--*/'));
    // the generated script is a program, so the completion value of the last expression is the API
    const context = createContext({});
    const api = runInContext(source + '\n;({ fmClosure, fmConflicts, fmToggle, fmUnavailable, fmAncestors })',
        context);
    return api as unknown as FeatureLogic;
}

/** The same feature list the generated markup carries, as a plain fixture for the logic tests. */
const FEATURES: Feature[] = [
    { name: 'TV', parent: null, mandatory: true, requires: [], excludes: [] },
    { name: 'power', parent: 'TV', mandatory: true, requires: ['standby'], excludes: [] },
    { name: 'standby', parent: 'TV', mandatory: false, requires: [], excludes: [] },
    { name: 'screen', parent: 'TV', mandatory: true, requires: [], excludes: [] },
    { name: 'hd', parent: 'screen', mandatory: false, requires: [], excludes: [] },
    { name: 'uhdp', parent: 'screen', mandatory: false, requires: [], excludes: ['hd'] }
];
const MANDATORY = FEATURES.filter(f => f.mandatory).map(f => f.name);

describe('feature model → HTML configuration dialog', () => {
    it('produces one self-contained file carrying the model as data attributes', async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'featuremodel.crete'), resolve(example, 'tv.featuremodel.crete')],
            [{ package: 'crete.core', resource: kernelPath }]);
        const { entry, partials } = loadTemplates(resolve(example, 'html', 'fm2html.crete2t.hbs'));
        const files = generate(model, { entry, partials });
        expect([...files.keys()]).toEqual(['Television.html']);

        const html = files.get('Television.html')!;
        expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
        expect(html).toContain('<title>Television — feature configuration</title>');
        expect(html).not.toMatch(/https?:\/\/|<script src=/);      // nothing is fetched: it runs from disk

        // the model's facts, as attributes
        expect(html).toContain('<li data-feature="TV" data-mandatory>');
        expect(html).toContain('data-feature="power" data-parent="TV" data-mandatory data-requires="standby"');
        expect(html).toContain('data-feature="uhdp" data-parent="screen" data-excludes="hd"');
        expect(html).toContain('data-feature="hd" data-parent="screen"');

        // nothing leaked from the adapter (a query passed to a helper would appear here)
        expect(html).not.toMatch(/undefined|\[object Object\]/);
    });

    it('selects the mandatory closure when the dialog opens', async () => {
        const { fmClosure } = await logic();
        expect(fmClosure(FEATURES, MANDATORY)).toEqual(['TV', 'power', 'screen', 'standby']);
    });

    it('refuses a choice that breaks an excludes clause', async () => {
        const { fmToggle } = await logic();
        const withUhdp = fmToggle(FEATURES, ['TV', 'power', 'screen', 'standby'], 'uhdp', true);
        expect(withUhdp.refused).toBe(false);
        expect(withUhdp.selected).toContain('uhdp');

        const hd = fmToggle(FEATURES, withUhdp.selected, 'hd', true);
        expect(hd.refused).toBe(true);
        expect(hd.reason).toBe('uhdp excludes hd');
        expect(hd.selected).toEqual(withUhdp.selected);      // unchanged: the dialog restores the box
    });

    it('refuses to drop a feature another chosen feature requires', async () => {
        const { fmToggle } = await logic();
        const base = ['TV', 'power', 'screen', 'standby'];
        const off = fmToggle(FEATURES, base, 'standby', false);
        expect(off.refused).toBe(true);
        expect(off.reason).toBe('standby is required by power');
    });

    it('keeps fixed features fixed', async () => {
        const { fmToggle, fmUnavailable } = await logic();
        const off = fmToggle(FEATURES, ['TV', 'power', 'screen', 'standby'], 'screen', false);
        expect(off.refused).toBe(true);
        expect(off.reason).toBe('screen is fixed');
        expect(fmUnavailable(FEATURES, ['TV'], 'hd')).toBe('choose screen first');
    });

    it('takes the choices below a composite away with it', async () => {
        const { fmToggle } = await logic();
        // a language whose composite is optional: dropping it must not leave a chosen leaf behind
        const features: Feature[] = [
            { name: 'root', parent: null, mandatory: true, requires: [], excludes: [] },
            { name: 'audio', parent: 'root', mandatory: false, requires: [], excludes: [] },
            { name: 'dolby', parent: 'audio', mandatory: false, requires: [], excludes: [] }
        ];
        const chosen = ['root', 'audio', 'dolby'];
        expect(fmToggle(features, chosen, 'audio', false).selected).toEqual(['root']);
    });

    it('reports what is wrong with a selection it is handed', async () => {
        const { fmConflicts } = await logic();
        expect(fmConflicts(FEATURES, ['TV', 'power', 'screen'])).toEqual(
            [{ feature: 'power', kind: 'requires', other: 'standby' }]);
        expect(fmConflicts(FEATURES, ['TV', 'hd', 'uhdp'])).toEqual([
            { feature: 'uhdp', kind: 'excludes', other: 'hd' }
        ]);
    });
});
