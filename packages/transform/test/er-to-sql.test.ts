import { describe, it, expect } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadTemplates, generate } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
// The kernel lives with the language that interprets it, not among the examples.
const kernelPath = resolve(here, '../../language/builtins/crete.crete');


/**
 * The university instance of the ER→SQL benchmark rendered to a single `university.sql` (the
 * reference output sits in `example/er/sql/reference/`). This is the acceptance test
 * for the whole Crete2T pipeline — it exercises, end to
 * end: containment navigation (`childrenOf`), callable derivations injected into the adapter as
 * `{{#extension}}` blocks (`this.hasKey`, `this.sqlType`, `this.oppositeEntities`, …), a
 * `{{#import}}` of the derivations the Mermaid target shares (`common.crete2t.hbs`), recursive
 * partials with a threaded `prefix` argument, nested attributes, many-to-many relationship tables,
 * multi-file output via `{{#file}}`, and a single-file template specification
 * (`example/er/sql/er2sql.crete2t.hbs`, one `{{#template}}` block per declaration) — so the
 * byte-for-byte assertion pins the whitespace rules of a specification too.
 */
const EXPECTED_SQL = `CREATE TABLE University (name varchar(255) NOT NULL, PRIMARY KEY(name));
CREATE TABLE Course (name varchar(255) NOT NULL, faculty varchar(255), PRIMARY KEY(name), FOREIGN KEY(University_name) REFERENCES University(University_name));
CREATE TABLE Student (matNo int NOT NULL, name varchar(255), address_street varchar(255), address_zip int, address_city varchar(255), PRIMARY KEY(matNo));
CREATE TABLE Enrolment (since varchar(255), FOREIGN KEY(Student_matNo) REFERENCES Student(Student_matNo), FOREIGN KEY(University_name) REFERENCES University(University_name), PRIMARY KEY(Student_matNo, University_name));`;

describe('ER → SQL (Acceleo benchmark)', () => {
    it('emits exactly the expected university.sql', async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')],
            [{ package: 'crete.core', resource: kernelPath }]);

        expect(model.name).toBe('university');

        const { entry, partials, extensions } = loadTemplates(resolve(example, 'er', 'sql', 'er2sql.crete2t.hbs'));
        const files = generate(model, { entry, partials, extensions });

        expect([...files.keys()]).toEqual(['university.sql']);
        expect(files.get('university.sql')?.trim()).toBe(EXPECTED_SQL);
    });

    it('renders every table on its own line', async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'er', 'er.crete'), resolve(example, 'er', 'university.er.crete')],
            [{ package: 'crete.core', resource: kernelPath }]);
        const { entry, partials, extensions } = loadTemplates(resolve(example, 'er', 'sql', 'er2sql.crete2t.hbs'));
        const sql = generate(model, { entry, partials, extensions }).get('university.sql')!;
        const lines = sql.trim().split('\n');
        expect(lines).toHaveLength(4);
        expect(lines.every(line => line.startsWith('CREATE TABLE ') && line.endsWith(');'))).toBe(true);
    });
});
