import { describe, it, expect } from 'vitest';
import type { LangiumDocument } from 'langium';
import { makeServices, registerKernel, build, diagnostics } from './helper.js';
import { evaluateExpression, flattenInspect, flattenConsoleEntry, resolveContext, type ContextResult, type EvaluateResult } from '../src/index.js';

/**
 * The evaluate console runs a script against the innermost artifact under the cursor. These tests
 * drive `evaluateExpression` and `resolveContext` directly (the functions the `crete/evaluate` and
 * `crete/context` requests call).
 *
 * The fixture mirrors the gumball example: concepts live in a metamodel file (concept declarations
 * are not allowed at the unit root), the model file imports them and declares the instance.
 */

const META = `import crete.core.*
package p {
    @rootable @named concept Machine :extends type {
        @many child :ofType state
        @mandatory reference initial :ofType state
    }
    @named concept state :extends type { }
}`;

const MACHINE = `import crete.core.*
import p.* from "meta.crete"

Machine m {
    initial = s1
    state s1
    state s2
}`;

/** Same machine, but `initial` points at a top-level state that is *not* a child of the machine. */
const META_OUTSIDE = `import crete.core.*
package p {
    @rootable @named concept Machine :extends type {
        @many child :ofType state
        @mandatory reference initial :ofType state
    }
    @rootable @named concept state :extends type { }
}`;

const MACHINE_OUTSIDE = `import crete.core.*
import p.* from "meta-outside.crete"

state outside

Machine m {
    initial = outside
    state s1
}`;

async function doc(model: string, meta = META, metaFile = 'meta.crete'): Promise<LangiumDocument> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const docs = await build(ctx, {
        [`file:///${metaFile}`]: meta,
        'file:///m.crete': model
    });
    // The model document is the one under test; the meta file only supplies the concepts.
    return docs.find(d => d.uri.toString() === 'file:///m.crete')!;
}

/** Evaluate `expression` with the artifact at text offset `offset` bound as `self`. */
function evalAt(d: LangiumDocument, offset: number, expression: string): EvaluateResult {
    const position = d.textDocument.positionAt(offset);
    return evaluateExpression(d, { textDocument: { uri: d.uri.toString() }, position, expression });
}

describe('evaluate: fixtures are valid', () => {
    it('the machine fixture validates cleanly', async () => {
        expect(diagnostics(await doc(MACHINE))).toEqual([]);
    });
    it('the outside fixture validates cleanly', async () => {
        expect(diagnostics(await doc(MACHINE_OUTSIDE, META_OUTSIDE, 'meta-outside.crete'))).toEqual([]);
    });
});

describe('evaluate: completion-value semantics (browser-console)', () => {
    it('returns the value of the last expression', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), '1 + 1');
        expect(r.error).toBeUndefined();
        expect(r.result).toEqual({ t: 'number', v: '2' });
    });
    it('evaluates multiple statements and returns the final expression', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'const a = 20; const b = 22; a + b');
        expect(r.result).toEqual({ t: 'number', v: '42' });
    });
    it('supports function declarations', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'function double(x) { return x * 2; } double(21)');
        expect(r.result).toEqual({ t: 'number', v: '42' });
    });
    it('yields undefined when the script ends in a statement, not an expression', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'const a = 1;');
        expect(r.result).toEqual({ t: 'undefined' });
    });
    it('reports a top-level return as guidance, not a raw crash', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'return 1');
        expect(r.error).toContain('Top-level return');
    });
    it('reports a timeout instead of hanging', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'while (true) { }');
        expect(r.error).toContain('timed out');
    });
    it('surfaces a thrown exception as an error but keeps logs', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'console.log("before"); self.nope.deep');
        expect(r.error).toBeDefined();
        expect(r.logs).toHaveLength(1);
        expect(flattenConsoleEntry(r.logs[0])).toBe('log: before');
    });
});

describe('evaluate: self binding and cross-references', () => {
    it('binds the artifact under the cursor as self', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'self.name');
        expect(r.result).toEqual({ t: 'string', v: 'm' });
        expect(r.context).toBe('Machine m');
    });
    it('binds the innermost artifact (a child state), not the machine', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('state s1'), 'self.name');
        expect(r.result).toEqual({ t: 'string', v: 's1' });
        expect(r.context).toBe('state s1');
    });
    it('finds a reference target among children without .ref (identity cache)', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'self.children["state"].indexOf(self.initial) > -1');
        expect(r.result).toEqual({ t: 'boolean', v: 'true' });
    });
    it('returns false when the reference points outside the children', async () => {
        const d = await doc(MACHINE_OUTSIDE, META_OUTSIDE, 'meta-outside.crete');
        const r = evalAt(d, MACHINE_OUTSIDE.indexOf('Machine m'), 'self.children["state"].indexOf(self.initial) > -1');
        expect(r.result).toEqual({ t: 'boolean', v: 'false' });
    });
});

describe('evaluate: console capture', () => {
    it('captures console.log arguments as serialized values', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'console.log("hi", 42, true)');
        expect(r.logs).toHaveLength(1);
        expect(r.logs[0].level).toBe('log');
        expect(r.logs[0].args).toEqual([
            { t: 'string', v: 'hi' }, { t: 'number', v: '42' }, { t: 'boolean', v: 'true' }
        ]);
    });
    it('captures warn and error levels', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'console.warn("w"); console.error("e")');
        expect(r.logs.map(l => l.level)).toEqual(['warn', 'error']);
    });
    it('serializes arrays and objects for the console tree', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'console.log([1, 2], { a: 3 })');
        const [arr, obj] = r.logs[0].args;
        expect(arr).toMatchObject({ t: 'array', v: 'Array(2)' });
        expect(arr?.e?.map(x => flattenInspect(x.v))).toEqual(['1', '2']);
        expect(obj).toMatchObject({ t: 'object' });
        expect(obj?.e?.[0]).toMatchObject({ k: 'a', v: { t: 'number', v: '3' } });
    });
    it('marks a value that contains itself as circular', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'const o = {}; o.self = o; o');
        expect(r.result?.t).toBe('object');
        expect(r.result?.e?.[0]).toMatchObject({ k: 'self', v: { t: 'object', v: '[Circular]' } });
    });
});

describe('evaluate: result serialization', () => {
    it('serializes an array result', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('Machine m'), 'self.children["state"].map(s => s.name)');
        expect(r.result).toMatchObject({ t: 'array', v: 'Array(2)' });
        expect(r.result?.e?.map(x => x.v.v)).toEqual(['s1', 's2']);
    });
    it('serializes an artifact result with its Crete view', async () => {
        const d = await doc(MACHINE);
        const r = evalAt(d, MACHINE.indexOf('state s1'), 'self');
        expect(r.result?.t).toBe('artifact');
        expect(r.result?.v).toBe('state s1');
        const keys = r.result?.e?.map(x => x.k);
        expect(keys).toContain('name');
        expect(keys).toContain('concept');
    });
    it('serializes a query callable as a function', async () => {
        const meta = `import crete.core.*
package p {
    @rootable @named concept C :extends type {
        query greet :ofType string { body = {{ "hi" }} }
    }
}`;
        const model = `import crete.core.*
import p.* from "meta.crete"

C x`;
        const d = await doc(model, meta);
        const r = evalAt(d, model.indexOf('C x'), 'self.greet');
        expect(r.result?.t).toBe('function');
    });
});

describe('evaluate: flattening for the output channel', () => {
    it('flattens primitives, arrays and objects', () => {
        expect(flattenInspect({ t: 'string', v: 'a' })).toBe('a');
        expect(flattenInspect({ t: 'number', v: '1' })).toBe('1');
        expect(flattenInspect({ t: 'undefined' })).toBe('undefined');
        expect(flattenInspect({ t: 'array', v: 'Array(2)', e: [{ k: '0', v: { t: 'number', v: '1' } }, { k: '1', v: { t: 'number', v: '2' } }] })).toBe('[1, 2]');
        expect(flattenInspect({ t: 'object', v: '[object]', e: [{ k: 'a', v: { t: 'string', v: 'x' } }] })).toBe('{a: x}');
    });
});

describe('evaluate: context resolution (the console context line)', () => {
    function ctxAt(d: LangiumDocument, offset: number): ContextResult {
        return resolveContext(d, { textDocument: { uri: d.uri.toString() }, position: d.textDocument.positionAt(offset) });
    }
    it('resolves a named artifact under its name chain', async () => {
        const d = await doc(MACHINE);
        expect(ctxAt(d, MACHINE.indexOf('Machine m')).fqn).toBe('m');
        expect(ctxAt(d, MACHINE.indexOf('state s1')).fqn).toBe('m.s1');
    });
    it('resolves a concept under the package artifact (the package is an artifact, not a namespace)', async () => {
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, { 'file:///meta.crete': META });
        const d = docs.find(x => x.uri.toString() === 'file:///meta.crete')!;
        expect(ctxAt(d, META.indexOf('concept Machine')).fqn).toBe('p.Machine');
    });
    it('names an unnamed artifact after its concept — the kernel reads crete.core.concept', async () => {
        // Mirrors the kernel's shape: `package crete { package core { concept concept } }` —
        // the last declaration is unnamed, so it stands under its concept name.
        const src = `import crete.core.*
package crete {
    package core {
        @final concept concept :extends type { }
    }
}`;
        const ctx = makeServices();
        await registerKernel(ctx);
        const docs = await build(ctx, { 'file:///k.crete': src });
        const d = docs.find(x => x.uri.toString() === 'file:///k.crete')!;
        expect(ctxAt(d, src.indexOf('concept concept')).fqn).toBe('crete.core.concept');
    });
    it('reports an error when the document holds no artifact', async () => {
        const d = await doc('import crete.core.*');
        expect(ctxAt(d, 0).error).toContain('No Crete artifact');
    });
});
