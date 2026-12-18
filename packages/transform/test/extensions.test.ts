import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Artifact } from 'crete-language';
import {
    generate,
    loadCreteModel,
    loadTemplateSpecFile,
    loadTemplates,
    parseSpec,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const fixtures = resolve(here, 'fixtures');
const kernel = { package: 'crete.core', resource: resolve(here, '../../language/builtins/crete.crete') };

/** The university model, ready to render (validated, so `generate` accepts it). */
async function universityModel(): Promise<Artifact> {
    const [, model] = await loadCreteModel(
        [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')], [kernel]);
    return model;
}

/** The coffee feature model, ready to render. */
async function coffeeModel(): Promise<Artifact> {
    const [, model] = await loadCreteModel(
        [resolve(example, 'featuremodel', 'featuremodel.crete'), resolve(example, 'featuremodel', 'coffee.featuremodel.crete')], [kernel]);
    return model;
}

/** A fresh temporary directory for loader fixtures that must not outlive the test. */
function tempDir(): string {
    return mkdtempSync(resolve(tmpdir(), 'crete2t-ext-'));
}

function write(dir: string, name: string, source: string): string {
    const path = resolve(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source, 'utf8');
    return path;
}

describe('{{#extension}} parsing', () => {
    it('extracts name, target concept and the raw-JS body, trimmed', () => {
        const source = [
            '{{!-- header --}}',
            '{{#model entity}}',
            '{{#extension sqlType on attribute}}',
            "const t = self.type ? self.type.name : '';",
            "return t === 'integer' ? 'int' : 'varchar(255)';",
            '{{/extension}}',
            '{{#template main}}',
            '{{this.sqlType}}',
            '{{/template}}',
        ].join('\n');
        const { models, extensions, declarations } = parseSpec(source, 't.hbs');
        expect(models).toEqual(['entity']);
        expect(extensions).toHaveLength(1);
        expect(extensions[0]).toMatchObject({ name: 'sqlType', concept: 'attribute' });
        expect(extensions[0]!.body).toBe(
            "const t = self.type ? self.type.name : '';\nreturn t === 'integer' ? 'int' : 'varchar(255)';");
        expect(declarations.map(d => d.name)).toEqual(['main']);
        // The body never reaches the templates: the declaration holds only its own content.
        expect(declarations[0]!.body).toBe('{{this.sqlType}}');
    });

    it('keeps Handlebars-significant text inside a body verbatim', () => {
        const source = '{{#extension x on y}}\nreturn "a}}b" + (1 < 2 ? "{{" : "");\n{{/extension}}';
        const { extensions } = parseSpec(source, 't.hbs');
        expect(extensions[0]!.body).toBe('return "a}}b" + (1 < 2 ? "{{" : "");');
    });

    it('ignores an extension inside a comment, so a comment may describe the syntax', () => {
        const source = '{{!-- {{#extension x on y}} body {{/extension}} --}}\n{{#template main}}m{{/template}}';
        const { extensions, declarations } = parseSpec(source, 't.hbs');
        expect(extensions).toEqual([]);
        expect(declarations.map(d => d.name)).toEqual(['main']);
    });

    it('rejects unbalanced, nested, misplaced and duplicate extensions', () => {
        expect(() => parseSpec('{{#extension x on y}} body', 't.hbs'))
            .toThrowError(/extension "x" is missing its \{\{\/extension\}\}/);
        expect(() => parseSpec('x{{/extension}}', 't.hbs'))
            .toThrowError(/\{\{\/extension\}\} without a matching \{\{#extension name on Concept\}\}/);
        expect(() => parseSpec('{{#extension x on y}} a {{#extension z on w}} b {{/extension}}', 't.hbs'))
            .toThrowError(/extension "z" cannot nest inside extension "x"/);
        expect(() => parseSpec('{{#template main}}{{#extension x on y}} b {{/extension}}{{/template}}', 't.hbs'))
            .toThrowError(/extension "x" is declared inside template "main"/);
        expect(() => parseSpec(
            '{{#extension x on y}} a {{/extension}}{{#extension x on z}} b {{/extension}}', 't.hbs'))
            .toThrowError(/duplicate extension declaration "x"/);
    });

    it('collects {{#import}} lines and keeps them out of the content', () => {
        const source = '{{#import common}}\n{{#model x}}\n{{#template main}}m{{/template}}';
        const { imports, models } = parseSpec(source, 't.hbs');
        expect(imports).toEqual(['common']);
        expect(models).toEqual(['x']);
    });
});

describe('loading specifications with extensions', () => {
    it('merges a directory: an extensions-only file contributes derivations, the entry stays the template', () => {
        const templates = loadTemplates(resolve(fixtures, 'extensions'));
        expect(Object.keys(templates.partials)).toEqual(['main']);
        expect(templates.extensions).toHaveLength(1);
        expect(templates.extensions[0]).toMatchObject({ name: 'greeting', concept: 'model' });
        expect(templates.extensions[0]!.file).toMatch(/exts\.crete2t\.hbs$/);
    });

    it('resolves an import beside the importer, with or without the suffix', () => {
        const dir = tempDir();
        try {
            write(dir, 'exts.crete2t.hbs', '{{#extension g on model}}\nreturn "g";\n{{/extension}}\n');
            const bare = write(dir, 'bare.crete2t.hbs',
                '{{#import exts}}\n{{#template main}}\n{{this.g}}\n{{/template}}\n');
            const suffixed = write(dir, 'suffixed.crete2t.hbs',
                '{{#import ./exts.crete2t.hbs}}\n{{#template main}}\n{{this.g}}\n{{/template}}\n');
            expect(loadTemplates(bare).extensions).toHaveLength(1);
            expect(loadTemplates(suffixed).extensions).toHaveLength(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('deduplicates a file reached through the directory and through an import', () => {
        // fixtures/extensions/main.crete2t.hbs imports exts, and the directory load reads exts too.
        const templates = loadTemplates(resolve(fixtures, 'extensions'));
        expect(templates.extensions.filter(e => e.name === 'greeting')).toHaveLength(1);
    });

    it('fails when two different files declare the same extension name', () => {
        const dir = tempDir();
        try {
            write(dir, 'main.crete2t.hbs', '{{#template main}}\nm\n{{/template}}\n');
            write(dir, 'a.crete2t.hbs', '{{#extension x on model}}\nreturn "a";\n{{/extension}}\n');
            write(dir, 'b.crete2t.hbs', '{{#extension x on model}}\nreturn "b";\n{{/extension}}\n');
            expect(() => loadTemplates(dir))
                .toThrowError(/extension "x" is declared in more than one specification/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('fails on an unresolvable import and on an import cycle', () => {
        const dir = tempDir();
        try {
            const missing = write(dir, 'missing.crete2t.hbs', '{{#import nope}}\n{{#template main}}\nm\n{{/template}}\n');
            expect(() => loadTemplates(missing))
                .toThrowError(/cannot resolve import "nope"/);
            write(dir, 'a.crete2t.hbs', '{{#import b}}\n{{#template main}}\nm\n{{/template}}\n');
            write(dir, 'b.crete2t.hbs', '{{#import a}}\n{{#template main}}\nm\n{{/template}}\n');
            expect(() => loadTemplates(resolve(dir, 'a.crete2t.hbs')))
                .toThrowError(/import cycle: a\.crete2t\.hbs → b\.crete2t\.hbs → a\.crete2t\.hbs/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('an extensions-only file has no entry of its own', () => {
        expect(() => loadTemplateSpecFile(resolve(fixtures, 'extensions', 'exts.crete2t.hbs')))
            .toThrowError(/No entry template "main"/);
    });
});

describe('rendering with injected extensions', () => {
    it('calls an extension exactly like a metamodel query', async () => {
        const templates = loadTemplates(resolve(fixtures, 'extensions'));
        const files = generate(await universityModel(), {
            entry: templates.entry,
            partials: templates.partials,
            extensions: templates.extensions,
        });
        expect(files.get('university.txt')).toBe('MODEL university: hello university\n');
    });

    it('an extension overrides a same-named metamodel query for the run', async () => {
        // `leaves` is a metamodel query in featuremodel.crete — the configurator interpreter
        // consumes it too, so it stays in the language. The extension below overrides it for
        // this run without touching the metamodel.
        const dir = tempDir();
        try {
            const spec = write(dir, 'override.crete2t.hbs', [
                '{{#model featureModel}}',
                '{{#extension leaves on feature}}',
                'return [self];',
                '{{/extension}}',
                '{{#template main}}',
                '{{#file (concat this.name ".txt")}}',
                '{{#each (childrenOf this "feature")}}{{name}}={{#each (this.leaves)}}{{name}},{{/each}}{{newline}}{{/each}}',
                '{{/file}}',
                '{{/template}}',
            ].join('\n'));
            const templates = loadTemplates(spec);
            const files = generate(await coffeeModel(), {
                entry: templates.entry,
                partials: templates.partials,
                extensions: templates.extensions,
            });
            const out = files.get('CoffeeMachineModel.txt')!;
            expect(out).toContain('CoffeeMachine=CoffeeMachine,');
            expect(out).not.toContain('grinder');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('without the extension the same template falls back to the metamodel query', async () => {
        const dir = tempDir();
        try {
            const spec = write(dir, 'plain.crete2t.hbs', [
                '{{#model featureModel}}',
                '{{#template main}}',
                '{{#file (concat this.name ".txt")}}',
                '{{#each (childrenOf this "feature")}}{{name}}={{#each (this.leaves)}}{{name}},{{/each}}{{newline}}{{/each}}',
                '{{/file}}',
                '{{/template}}',
            ].join('\n'));
            const templates = loadTemplates(spec);
            const files = generate(await coffeeModel(), { entry: templates.entry, partials: templates.partials });
            const out = files.get('CoffeeMachineModel.txt')!;
            // The metamodel query answers: CoffeeMachine's leaves are its child features.
            expect(out).toContain('CoffeeMachine=grinder,milkSystem,waterTank,');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});