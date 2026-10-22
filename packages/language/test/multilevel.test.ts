import { describe, it, expect } from 'vitest';
import { makeServices, build, registerKernel, diagnostics } from './helper.js';

// A compact, statechart-flavoured three-level chain inspired by example/statemachine/statemachine.crete:
//   L2 = the `crete.core` kernel (built in)
//   L1 = a state-machine metamodel `sm`
//   L0 = a concrete machine written in `sm`
const L1 = `import crete.core.*
package sm {
    @rootable concept machine {
        @many child :ofType state
        @many child :ofType transition
        constraint {
            message = "At least one state must be final."
            body = {{ Object.values(self.children).flat().some(c => c.final) }}
        }
    }
    @named concept state :extends type {
        flag final
    }
    @named @final concept activeState :extends state
    @named @final concept transition :extends type {
        clause fromState :ofType state
        clause toState :ofType state
    }
}`;

const L0_valid = `import sm.* from "sm.crete"
machine gumball {
    @final state off
    activeState on
    transition t :fromState on :toState off
}`;

const L0_noFinal = `import sm.* from "sm.crete"
machine nogood {
    state off
    transition t :fromState off :toState off
}`;

const L0_wrongTargetType = `import sm.* from "sm.crete"
machine bad {
    @final state off
    transition t1 :fromState off :toState off
    transition t2 :fromState t1 :toState off
}`;

async function levels(l0: string) {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [sm, model] = await build(ctx, {
        'file:///sm.crete': L1,
        'file:///model.crete': l0
    });
    return { smDiags: diagnostics(sm), modelDiags: diagnostics(model) };
}

describe('multi-level modeling (kernel -> metamodel -> model)', () => {
    it('the metamodel (L1) validates against the kernel (L2)', async () => {
        const { smDiags } = await levels(L0_valid);
        expect(smDiags).toEqual([]);
    });

    it('resolves cross-file and cross-level references (L0 -> L1 -> L2)', async () => {
        const { modelDiags } = await levels(L0_valid);
        expect(modelDiags).toEqual([]);
    });

    it('evaluates an inherited constraint against the L0 instance (self proxy across levels)', async () => {
        const { modelDiags } = await levels(L0_noFinal);
        expect(modelDiags.map(d => d.message)).toContainEqual(expect.stringContaining('At least one state must be final.'));
    });

    it('enforces clause target types across levels', async () => {
        const { modelDiags } = await levels(L0_wrongTargetType);
        expect(modelDiags.map(d => d.message)).toContainEqual(expect.stringContaining('Incompatible type for value'));
    });

    it('honours an L1 subtype (`activeState` extends `state`) at L0', async () => {
        // `activeState` extends `state`, so `:from on` (an activeState) is a valid `state`.
        const { modelDiags } = await levels(L0_valid);
        expect(modelDiags.filter(d => d.message.includes('Incompatible'))).toHaveLength(0);
    });
});
