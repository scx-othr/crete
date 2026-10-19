import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Artifact } from 'crete-language';
import { generate, loadCreteModel, loadTemplateSpecFile, loadTemplates, loadTemplatesFromDir, parseTemplateSpec } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const fixtures = resolve(here, 'fixtures');
const spec = resolve(fixtures, 'spec', 'spec.crete2t.hbs');
// The kernel lives with the language that interprets it, not among the examples.
const kernel = { package: 'crete.core', resource: resolve(here, '../../language/builtins/crete.crete') };

const SPEC_SOURCE = readFileSync(spec, 'utf8');

/** The university model, ready to render (validated, so `generate` accepts it). */
async function universityModel(): Promise<Artifact> {
    const [, model] = await loadCreteModel(
        [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')], [kernel]);
    return model;
}

describe('template specifications ({{#template name}})', () => {
    it('splits a specification into named declarations, in order', () => {
        const source = `header text
{{#template alpha}}
A
{{/template}}
{{#template beta}}B{{/template}}`;
        const declarations = parseTemplateSpec(source);
        expect(declarations.map(d => d.name)).toEqual(['alpha', 'beta']);
        // The declaration's own line breaks are not body content; everything else is verbatim.
        expect(declarations.map(d => d.body)).toEqual(['A', 'B']);
    });

    it('ignores {{!-- … --}} comments, so a comment may describe the syntax', () => {
        const declarations = parseTemplateSpec(SPEC_SOURCE);
        expect(declarations.map(d => d.name)).toEqual(['main', 'row']);
    });

    it('keeps the interior layout of a body, including a threaded hash argument', () => {
        const [main] = parseTemplateSpec(SPEC_SOURCE);
        expect(main.body).toContain('{{~> row this~}}');
        expect(main.body.startsWith('\n')).toBe(false);
        expect(main.body.endsWith('\n')).toBe(false);
    });

    it('rejects an unclosed declaration, a stray closing tag and a duplicate name', () => {
        expect(() => parseTemplateSpec('{{#template a}}x', 'a.hbs'))
            .toThrowError(/template "a" is missing its \{\{\/template\}\}/);
        expect(() => parseTemplateSpec('x{{/template}}', 'a.hbs'))
            .toThrowError(/\{\{\/template\}\} without a matching \{\{#template name\}\}/);
        expect(() => parseTemplateSpec('{{#template a}}x{{/template}}{{#template a}}y{{/template}}', 'a.hbs'))
            .toThrowError(/duplicate template declaration "a"/);
    });
});

describe('loading templates', () => {
    it('loads a single specification file: the entry declaration plus its partials', () => {
        const { entry, partials } = loadTemplates(spec);
        expect(entry).toContain('{{#file');
        expect(Object.keys(partials)).toEqual(['main', 'row']);
    });

    it('loads a directory of plain templates, one per file, entry by file name', () => {
        const dir = resolve(fixtures, 'templates');
        const { entry, partials } = loadTemplates(dir);
        expect(entry.trim()).toBe('MODEL {{name}}');
        expect(partials.item).toBe('[{{name}}]');
        expect(loadTemplatesFromDir(dir).entry.trim()).toBe('MODEL {{name}}');
    });

    it('explains the rename when a specification still uses the pre-Crete2T suffix', () => {
        const legacy = resolve(fixtures, 'legacy');
        expect(() => loadTemplates(legacy))
            .toThrowError(/Crete2T specifications use the \.crete2t\.hbs suffix — er2sql\.crete\.hbs/);
        expect(() => loadTemplateSpecFile(resolve(legacy, 'er2sql.crete.hbs')))
            .toThrowError(/rename .*er2sql\.crete2t\.hbs/);
    });

    it('lets a plain file be the entry, and names what was declared when the entry is missing', () => {
        expect(loadTemplateSpecFile(resolve(fixtures, 'templates', 'main.crete2t.hbs')).entry.trim()).toBe('MODEL {{name}}');
        expect(() => loadTemplates(spec, 'nope')).toThrowError(/declared: main, row/);
    });
});

describe('the whitespace contract of a specification', () => {
    it('renders one output line per item with {{newline}}', async () => {
        const { entry, partials } = loadTemplates(spec);
        const files = generate(await universityModel(), { entry, partials });
        expect([...files.keys()]).toEqual(['university.txt']);
        expect(files.get('university.txt')).toBe('model university:\n- University\n- Course\n- Student\n');
    });

    it('treats a declaration’s own line breaks as layout, not output', async () => {
        const rendered = await renderSpec(
            '{{#template main}}\n{{#file "o.txt"}}{{> name this}}{{/file}}\n{{/template}}\n' +
            '{{#template name}}\n{{name}}\n{{/template}}\n');
        expect(rendered).toBe('university');
    });

    it('eats the whitespace around a partial only where ~ says so', async () => {
        const withPartial = (tag: string) => [
            '{{#template main}}', '{{#file "o.txt"}}', 'head {{name}}', tag, '{{/file}}', '{{/template}}',
            '{{#template name}}', '{{name}}', '{{/template}}'
        ].join('\n');
        // Alone on its line a partial loses the break *after* it — the break before it is output …
        expect(await renderSpec(withPartial('{{> name this}}'))).toBe('head university\nuniversity');
        // … which is why a continuation line carries `~` on both sides.
        expect(await renderSpec(withPartial('    {{~> name this~}}'))).toBe('head universityuniversity');
    });
});

/** Render a specification source against the university model; return its single output file. */
async function renderSpec(source: string, file = 'o.txt'): Promise<string> {
    const partials = Object.fromEntries(parseTemplateSpec(source).map(d => [d.name, d.body]));
    return generate(await universityModel(), { entry: partials.main, partials }).get(file)!;
}
