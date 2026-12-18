import { describe, it, expect } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadTemplates, generate } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const kernelPath = resolve(here, '../../language/builtins/crete.crete');

/**
 * The feature-model → SysML v2 target of the tool paper's running example: a feature model
 * rendered as a SysML v2 package of part definitions (`example/featuremodel/sysml/fm2sysml.crete2t.hbs`).
 *
 * The mapping asserted byte for byte, for both corpus feature models:
 *  - the model's name becomes the package name;
 *  - every feature becomes a `part def` whose name is the `sysmlName` extension (PascalCase),
 *    used at the top level in pre-order, one blank line after each definition that has a body;
 *  - children become `part` usages inside the parent definition, carrying `[0..1]` exactly
 *    when the `optional` flag is set — the projection of modality onto SysML multiplicities;
 *  - cross-tree clauses survive only as the `sysmlClause` comment: the notation's part
 *    structure states how a product is built, not which selections are legal, so clause
 *    *enforcement* lives in the dynamic interpreter (`example/featuremodel/app/`), not in this target.
 */
async function render(modelFile: string): Promise<Map<string, string>> {
    const [, model] = await loadCreteModel(
        [resolve(example, 'featuremodel', 'featuremodel.crete'), resolve(example, 'featuremodel', modelFile)],
        [{ package: 'crete.core', resource: kernelPath }]);
    const { entry, partials, extensions } = loadTemplates(resolve(example, 'featuremodel', 'sysml', 'fm2sysml.crete2t.hbs'));
    return generate(model, { entry, partials, extensions });
}

const EXPECTED_COFFEE = `package CoffeeMachineModel {
    part def CoffeeMachine {
        part grinder : Grinder;
        part milkSystem : MilkSystem [0..1];
        part waterTank : WaterTank;
    }

    part def Grinder;
    part def MilkSystem;
    part def WaterTank;
}`;

const EXPECTED_TV = `package Television {
    part def TV {
        part power : Power;
        part standby : Standby [0..1];
        part screen : Screen;
    }

    part def Power; // requires standby
    part def Standby;
    part def Screen {
        part hd : Hd [0..1];
        part uhdp : Uhdp [0..1];
    }

    part def Hd;
    part def Uhdp; // excludes hd
}`;

describe('feature model → SysML v2', () => {
    it('emits exactly the expected CoffeeMachineModel.sysml', async () => {
        const files = await render('coffee.featuremodel.crete');
        expect([...files.keys()]).toEqual(['CoffeeMachineModel.sysml']);
        expect(files.get('CoffeeMachineModel.sysml')?.trim()).toBe(EXPECTED_COFFEE);
    });

    it('emits exactly the expected Television.sysml', async () => {
        const files = await render('tv.featuremodel.crete');
        expect([...files.keys()]).toEqual(['Television.sysml']);
        expect(files.get('Television.sysml')?.trim()).toBe(EXPECTED_TV);
    });

    it('carries modality onto part multiplicities and nothing else', async () => {
        const lines = EXPECTED_TV.split('\n')
            .filter(l => l.trimStart().startsWith('part ') && !l.trimStart().startsWith('part def '));
        const optional = lines.filter(l => l.includes('[0..1]'));
        expect(optional.map(l => l.trim())).toEqual([
            'part standby : Standby [0..1];',
            'part hd : Hd [0..1];',
            'part uhdp : Uhdp [0..1];'
        ]);
        // every other usage is mandatory and therefore says nothing about multiplicity
        expect(lines).toHaveLength(5);
    });

    it('keeps cross-tree clauses out of the notation and in comments', async () => {
        const tv = (await render('tv.featuremodel.crete')).get('Television.sysml')!;
        // clauses appear exactly twice, both as comments, and never as syntax
        const commented = tv.split('\n').filter(l => l.includes('//'));
        expect(commented).toEqual([
            '    part def Power; // requires standby',
            '    part def Uhdp; // excludes hd'
        ]);
        const coffee = (await render('coffee.featuremodel.crete')).get('CoffeeMachineModel.sysml')!;
        expect(coffee).not.toContain('//');
    });

    it('types parts through the sysmlName extension, preserving usage names', async () => {
        const tv = (await render('tv.featuremodel.crete')).get('Television.sysml')!;
        expect(tv).toContain('part uhdp : Uhdp'); // usage keeps the model's case, type is PascalCase
        expect(tv).toContain('part def TV {');    // already-capitalized names pass through
    });
});
