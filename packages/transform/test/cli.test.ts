import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const model = resolve(example, 'er', 'university.er.crete');
const templates = resolve(example, 'er', 'sql');
const kernel = `crete.core=${resolve(here, '../../language/builtins/crete.crete')}`;

const EXPECTED = [
    'CREATE TABLE University (name varchar(255) NOT NULL, PRIMARY KEY(name));',
    'CREATE TABLE Course (name varchar(255) NOT NULL, faculty varchar(255), PRIMARY KEY(name), FOREIGN KEY(University_name) REFERENCES University(University_name));',
    'CREATE TABLE Student (matNo int NOT NULL, name varchar(255), address_street varchar(255), address_zip int, address_city varchar(255), PRIMARY KEY(matNo));',
    'CREATE TABLE Enrolment (since varchar(255), FOREIGN KEY(Student_matNo) REFERENCES Student(Student_matNo), FOREIGN KEY(University_name) REFERENCES University(University_name), PRIMARY KEY(Student_matNo, University_name));'
].join('\n');

const tmps: string[] = [];
function tmp(): string {
    const dir = mkdtempSync(join(tmpdir(), 'crete2t-'));
    tmps.push(dir);
    return dir;
}
afterEach(() => {
    while (tmps.length) rmSync(tmps.pop()!, { recursive: true, force: true });
});

describe('crete2t CLI', () => {
    it('generates university.sql from the ER benchmark', async () => {
        const out = tmp();
        const code = await run([model, '--templates', templates, '--out', out, '--builtin', kernel]);
        expect(code).toBe(0);
        const file = join(out, 'university.sql');
        expect(existsSync(file)).toBe(true);
        expect(readFileSync(file, 'utf8').trim()).toBe(EXPECTED);
    });

    it('accepts a single specification file as --templates', async () => {
        const out = tmp();
        const code = await run([model, '--templates', join(templates, 'er2sql.crete2t.hbs'), '--out', out, '--builtin', kernel]);
        expect(code).toBe(0);
        expect(readFileSync(join(out, 'university.sql'), 'utf8').trim()).toBe(EXPECTED);
    });

    it('reports an error and exits non-zero when --templates is missing', async () => {
        expect(await run([model, '--builtin', kernel])).toBe(1);
    });

    it('registers crete.core from the bundled kernel when --builtin is not given', async () => {
        // Without --builtin, crete.core resolves through the dependency graph to the kernel that
        // belongs to crete-language — no copied snapshot, no fallback, and not relative to the CWD.
        const out = tmp();
        expect(await run([model, '--templates', templates, '--out', out])).toBe(0);
        expect(readFileSync(join(out, 'university.sql'), 'utf8').trim()).toBe(EXPECTED);
    });

    it('reports help and exits zero for --help', async () => {
        expect(await run(['--help'])).toBe(0);
    });

    it('injects {{#extension}} derivations into the run', async () => {
        const out = tmp();
        const specDir = tmp();
        writeFileSync(join(specDir, 'greet.crete2t.hbs'), [
            '{{#model model}}',
            '{{#extension greeting on model}}',
            'return "hello " + self.name;',
            '{{/extension}}',
            '{{#template main}}',
            '{{#file (concat this.name ".txt")}}',
            'MODEL: {{this.greeting}}',
            '{{/file}}',
            '{{/template}}',
        ].join('\n'), 'utf8');
        const code = await run([model, '--templates', join(specDir, 'greet.crete2t.hbs'), '--out', out, '--builtin', kernel]);
        expect(code).toBe(0);
        expect(readFileSync(join(out, 'university.txt'), 'utf8')).toContain('MODEL: hello university');
    });

    it('fails on an extension whose target concept the model does not declare', async () => {
        const out = tmp();
        const specDir = tmp();
        writeFileSync(join(specDir, 'bad.crete2t.hbs'), [
            '{{#model model}}',
            '{{#extension greeting on attribut}}',
            'return "x";',
            '{{/extension}}',
            '{{#template main}}',
            '{{#file (concat this.name ".txt")}}x{{/file}}',
            '{{/template}}',
        ].join('\n'), 'utf8');
        expect(await run([model, '--templates', join(specDir, 'bad.crete2t.hbs'), '--out', out, '--builtin', kernel])).toBe(1);
        expect(existsSync(join(out, 'university.txt'))).toBe(false);
    });
});
