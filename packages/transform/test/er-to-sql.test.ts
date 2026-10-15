import { describe, it, expect } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadTemplatesFromDir, generate } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');

/**
 * The canonical Acceleo ER→SQL benchmark: an entity–relationship model rendered to a single
 * `university.sql`. This is the acceptance test for the whole M2T pipeline — it exercises, end to
 * end: containment navigation (`childrenOf`), callable queries on the adapter (`this.hasKey`,
 * `this.sqlType`, `this.oppositeEntities`, …), recursive partials with a threaded `prefix`
 * argument, nested attributes, many-to-many relationship tables, and multi-file output via `{{#file}}`.
 */
const EXPECTED_SQL = `CREATE TABLE University (name varchar(255) NOT NULL, PRIMARY KEY(name));
CREATE TABLE Course (name varchar(255), faculty varchar(255) NOT NULL, PRIMARY KEY(faculty), FOREIGN KEY(University_name) REFERENCES University(University_name));
CREATE TABLE Student (matNo int NOT NULL, name varchar(255), address_street varchar(255), address_zip int, address_city varchar(255), PRIMARY KEY(matNo));
CREATE TABLE Enrolment (since varchar(255), FOREIGN KEY(Student_matNo) REFERENCES Student(Student_matNo), FOREIGN KEY(University_name) REFERENCES University(University_name), PRIMARY KEY(Student_matNo, University_name));`;

describe('ER → SQL (Acceleo benchmark)', () => {
    it('emits exactly the expected university.sql', async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'er.crete'), resolve(example, 'university.er.crete')],
            [{ package: 'crete.core', resource: resolve(example, 'crete.crete') }]);

        expect(model.name).toBe('university');

        const { entry, partials } = loadTemplatesFromDir(resolve(example, 'sql'));
        const files = generate(model, { entry, partials });

        expect([...files.keys()]).toEqual(['university.sql']);
        expect(files.get('university.sql')?.trim()).toBe(EXPECTED_SQL);
    });

    it('renders every table on its own line', async () => {
        const [, model] = await loadCreteModel(
            [resolve(example, 'er.crete'), resolve(example, 'university.er.crete')],
            [{ package: 'crete.core', resource: resolve(example, 'crete.crete') }]);
        const { entry, partials } = loadTemplatesFromDir(resolve(example, 'sql'));
        const sql = generate(model, { entry, partials }).get('university.sql')!;
        const lines = sql.trim().split('\n');
        expect(lines).toHaveLength(4);
        expect(lines.every(line => line.startsWith('CREATE TABLE ') && line.endsWith(');'))).toBe(true);
    });
});
