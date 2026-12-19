import { describe, it, expect } from 'vitest';
import { artifactProxy } from '../src/index.js';
import type { Unit } from '../src/generated/ast.js';
import { build, diagnostics, makeServices, registerKernel } from './helper.js';

/**
 * Mechanism tests for query signatures: Java's permissive override rule (a redeclaration with
 * the *same* parameters occupies the inherited slot and must not widen the return type; a
 * redeclaration with *different* parameters is a new overload), the overload exemption in
 * `uniqueNameInScope`, the diamond ambiguity rule, and the adapter's call-time overload
 * selection.
 *
 * The principle-level tests live in `oop-principles.test.ts`; the modifier rules
 * (`@abstract`/`@final`/`@override`) in `query-modifiers.test.ts`.
 */

const IMPORT = 'import crete.core.*\n';

async function load(L1: string, L0?: string) {
    const ctx = makeServices();
    await registerKernel(ctx);
    const files: Record<string, string> = { 'file:///lang.crete': L1 };
    if (L0 !== undefined) files['file:///model.crete'] = L0;
    const docs = await build(ctx, files);
    return { l1: diagnostics(docs[0]), l0: L0 !== undefined ? diagnostics(docs[1]) : undefined, l0doc: docs[1] };
}

async function runtime(L1: string, L0: string) {
    const { l0doc } = await load(L1, L0);
    const root = (l0doc.parseResult.value as Unit).artifacts[0];
    return artifactProxy(root) as any;
}

describe('signatures: overriding', () => {
    it('a compatible override (identical parameters) is accepted', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept base {
        query compute :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
    @named concept impl :extends base {
        @override query compute :ofType string {
            parameter n :ofType number
            body = {{ return "impl" + n; }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });

    it('a changed parameter type declares a new overload — legal', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept base {
        query compute :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
    @named concept impl :extends base {
        query compute :ofType string {
            parameter n :ofType string
            body = {{ return n; }}
        }
    }
}`);
        // Java's permissive rule: different parameters are not an override — the declaration is
        // a new overload that coexists with the inherited query.
        expect(l1).toEqual([]);
    });

    it('reordered parameters declare a new overload — legal', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept base {
        query compute :ofType string {
            parameter a :ofType string
            parameter b :ofType number
            body = {{ return a; }}
        }
    }
    @named concept impl :extends base {
        query compute :ofType string {
            parameter a :ofType number
            parameter b :ofType string
            body = {{ return String(a); }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });

    it('an arity change declares a new overload — legal', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept base {
        query compute :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
    @named concept impl :extends base {
        query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });

    it('a covariant return type is accepted', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept animal
    @named concept dog :extends animal
    @named concept base {
        query make :ofType animal {
            body = {{ return null; }}
        }
    }
    @named concept impl :extends base {
        @override query make :ofType dog {
            body = {{ return null; }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });

    it('a widened return type is rejected', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept animal
    @named concept dog :extends animal
    @named concept base {
        query make :ofType dog {
            body = {{ return null; }}
        }
    }
    @named concept impl :extends base {
        query make :ofType animal {
            body = {{ return null; }}
        }
    }
}`);
        expect(l1.some(d => d.severity === 'error' && /incompatible signature/i.test(d.message))).toBe(true);
    });

    it('an unresolved :ofType yields no signature diagnostic', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept base {
        query compute :ofType string {
            parameter n :ofType nosuchtype
            body = {{ return "x"; }}
        }
    }
    @named concept impl :extends base {
        query compute :ofType string {
            parameter n :ofType number
            body = {{ return "y"; }}
        }
    }
}`);
        expect(l1.some(d => /incompatible signature/i.test(d.message))).toBe(false);
    });
});

describe('signatures: overloads on one concept', () => {
    it('same name with different parameters is a legal overload', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept svc {
        query process :ofType string {
            body = {{ return "none"; }}
        }
        query process :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
        query process :ofType string {
            parameter s :ofType string
            parameter n :ofType number
            body = {{ return s + n; }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });

    it('same name with identical parameters is a duplicate', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept svc {
        query process :ofType string {
            parameter n :ofType number
            body = {{ return "a"; }}
        }
        query process :ofType string {
            parameter n :ofType number
            body = {{ return "b"; }}
        }
    }
}`);
        expect(l1.some(d => d.severity === 'error' && /Duplicate name/i.test(d.message))).toBe(true);
    });

    it('same parameters with different return types is a duplicate (the return type is not part of the overload signature)', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept svc {
        query process :ofType string {
            parameter n :ofType number
            body = {{ return "a"; }}
        }
        query process :ofType number {
            parameter n :ofType number
            body = {{ return n; }}
        }
    }
}`);
        expect(l1.some(d => d.severity === 'error' && /return type is not part of the overload signature/i.test(d.message))).toBe(true);
    });

    it('@many is part of the signature: (n) and (@many n) are different overloads', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept svc {
        query process :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
        query process :ofType string {
            @many parameter n :ofType number
            body = {{ return String(n.length); }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });
});

describe('signatures: finality binds per signature', () => {
    it('a final query forbids a same-signature redeclaration in a subclass', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept base {
        @final query compute :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
    @named concept impl :extends base {
        query compute :ofType string {
            parameter n :ofType number
            body = {{ return "x"; }}
        }
    }
}`);
        expect(l1.some(d => d.severity === 'error' && /cannot be overridden/i.test(d.message))).toBe(true);
    });

    it('a final query does not forbid a different-signature overload on the same concept', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept svc {
        @final query process :ofType string {
            body = {{ return "none"; }}
        }
        query process :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
}`);
        expect(l1).toEqual([]);
    });
});

describe('signatures: diamond ambiguity', () => {
    it('two branches with the same name and signature are an ambiguous override', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept a {
        query same :ofType string { body = {{ return "a"; }} }
    }
    @named concept b {
        query same :ofType string { body = {{ return "b"; }} }
    }
    @named concept mix :extends [a, b]
}`);
        expect(l1.some(d => d.severity === 'error' && /ambiguous override/i.test(d.message))).toBe(true);
    });

    it('a redeclaration resolves the ambiguity', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept a {
        query same :ofType string { body = {{ return "a"; }} }
    }
    @named concept b {
        query same :ofType string { body = {{ return "b"; }} }
    }
    @named concept mix :extends [a, b] {
        @override query same :ofType string { body = {{ return "mix"; }} }
    }
}`);
        expect(l1).toEqual([]);
    });

    it('two branches with different signatures form an overload set, not an ambiguity', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept a {
        query process :ofType string {
            body = {{ return "none"; }}
        }
    }
    @named concept b {
        query process :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
    @named concept mix :extends [a, b]
}`);
        expect(l1).toEqual([]);
    });

    it('a deeper declaration overrides — no ambiguity (chain, not diamond)', async () => {
        const { l1 } = await load(IMPORT + `package p {
    @named concept grand {
        query same :ofType string { body = {{ return "grand"; }} }
    }
    @named concept parent :extends grand {
        query same :ofType string { body = {{ return "parent"; }} }
    }
    @named concept child :extends parent
}`);
        expect(l1).toEqual([]);
    });
});

describe('signatures: call-time dispatch', () => {
    const L1 = IMPORT + `package p {
    @named concept shape
    @named concept circle :extends shape
    @named concept renderer {
        query draw :ofType string {
            parameter s :ofType shape
            body = {{ return "shape:" + s.name; }}
        }
        query draw :ofType string {
            parameter s :ofType circle
            body = {{ return "circle:" + s.name; }}
        }
        query draw :ofType string {
            parameter t :ofType string
            body = {{ return "str:" + t; }}
        }
    }
    @rootable concept holder {
        @many child :ofType renderer
        @many child :ofType shape
    }
}`;

    const L0 = `import p.* from "lang.crete"
holder h {
    renderer r
    shape plain
    circle round
}`;

    it('selects the overload by argument type; the most specific wins', async () => {
        const holder = await runtime(L1, L0);
        const r = holder.children['renderer'][0];
        expect(r.draw(holder.children['shape'][0])).toBe('shape:plain');
        expect(r.draw(holder.children['circle'][0])).toBe('circle:round'); // circle <: shape, most specific
        expect(r.draw('x')).toBe('str:x');
    });

    it('a call that matches no overload throws', async () => {
        const holder = await runtime(L1, L0);
        const r = holder.children['renderer'][0];
        expect(() => r.draw(42)).toThrow(/No overload of query "draw"/);
        expect(() => r.draw()).toThrow(/No overload of query "draw"/);
    });

    it('an ambiguous call throws, naming the contenders', async () => {
        const L1b = IMPORT + `package p {
    @named concept a
    @named concept b
    @named concept c :extends [a, b]
    @named concept amb {
        query f :ofType string { parameter x :ofType a body = {{ return "a"; }} }
        query f :ofType string { parameter x :ofType b body = {{ return "b"; }} }
    }
    @rootable concept holder {
        @many child :ofType amb
        @many child :ofType c
    }
}`;
        const holder = await runtime(L1b, `import p.* from "lang.crete"\nholder h { amb m c cc }`);
        expect(() => holder.children['amb'][0].f(holder.children['c'][0])).toThrow(/Ambiguous call of query "f"/);
    });

    it('an inherited overload set dispatches by argument', async () => {
        // `derived` inherits both overloads from `base`; the call's argument selects.
        const L1b = IMPORT + `package p {
    @named concept base {
        query process :ofType string {
            body = {{ return "none"; }}
        }
        query process :ofType string {
            parameter n :ofType number
            body = {{ return "num" + n; }}
        }
    }
    @named concept derived :extends base
    @rootable concept holder {
        @many child :ofType derived
    }
}`;
        const holder = await runtime(L1b, `import p.* from "lang.crete"\nholder h { derived d }`);
        const d = holder.children['derived'][0];
        expect(d.process()).toBe('none');
        expect(d.process(7)).toBe('num7');
    });

    it('a lone query is strict: wrong arity and wrong argument types throw', async () => {
        const L1b = IMPORT + `package p {
    @named concept svc {
        query compute :ofType string {
            parameter n :ofType number
            body = {{ return String(n); }}
        }
    }
    @rootable concept holder {
        @many child :ofType svc
    }
}`;
        const holder = await runtime(L1b, `import p.* from "lang.crete"\nholder h { svc s }`);
        const s = holder.children['svc'][0];
        expect(s.compute(3)).toBe('3');
        expect(() => s.compute()).toThrow(/expects 1 argument\(s\) but the call passes 0/);
        expect(() => s.compute("x")).toThrow(/does not fit parameter of type number/);
    });

    it('a @many parameter accepts an array of the element type', async () => {
        const L1b = IMPORT + `package p {
    @named concept svc {
        query total :ofType number {
            @many parameter n :ofType number
            body = {{ return n.reduce((a, b) => a + b, 0); }}
        }
    }
    @rootable concept holder {
        @many child :ofType svc
    }
}`;
        const holder = await runtime(L1b, `import p.* from "lang.crete"\nholder h { svc s }`);
        expect(holder.children['svc'][0].total([1, 2, 3])).toBe(6);
        expect(() => holder.children['svc'][0].total(5)).toThrow(/does not fit parameter/);
    });

    it('drops the trailing Handlebars options object — template calls see the declared parameters', async () => {
        // Handlebars compiles `{{#each (this.leaves)}}` to `leaves(options)` and
        // `{{#each (q this "x")}}` to `q(this, "x", options)`: the options object is the template
        // engine's plumbing, not a Crete argument, and must not trip the arity check.
        const L1c = IMPORT + `package p {
    @named concept svc {
        query leaves :ofType string {
            body = {{ return "leaves"; }}
        }
        query greet :ofType string {
            parameter name :ofType string
            body = {{ return "hi " + name; }}
        }
    }
    @rootable concept holder {
        @many child :ofType svc
    }
}`;
        const holder = await runtime(L1c, `import p.* from "lang.crete"\nholder h { svc s }`);
        const s = holder.children['svc'][0];
        const options = { name: 'this.leaves', hash: {}, data: {}, loc: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } } };
        expect(s.leaves(options)).toBe('leaves');
        expect(s.greet('bob', options)).toBe('hi bob');
        // Strictness survives: an extra argument that is not an options object is still an arity error.
        expect(() => s.leaves({})).toThrow(/expects 0 argument\(s\) but the call passes 1/);
    });
});