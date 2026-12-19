import { describe, it, expect } from 'vitest';
import { artifactProxy } from '../src/index.js';
import type { Unit } from '../src/generated/ast.js';
import { build, diagnostics, makeServices, registerKernel } from './helper.js';

/**
 * General procedural and OOP principles in Crete, under the reading
 * concept = class, query = side-effect-free method.
 *
 * Conventions:
 *   - A test that asserts the *ideal* behaviour of a principle and currently FAILS
 *     marks a gap: Crete does not (yet) support that principle.
 *   - A test that passes documents supported behaviour, or pins current semantics
 *     that a future implementation must not break silently.
 *
 * Findings encoded here (verified against the kernel and the semantic adapter):
 *   - Inheritance: supported — `:extends` (single and multiple), transitive member
 *     resolution, subtype compatibility via `isCompatibleConcept`.
 *   - Abstraction: classes — `@abstract` concepts cannot be instantiated.
 *     Queries — `@abstract query` is a contract (no body); it may only be declared
 *     on an `@abstract` concept, and every non-abstract concept must implement the
 *     abstract queries it inherits. Calling an unimplemented abstract query throws
 *     (the adapter's backstop for unvalidated models).
 *   - (Co)recursion: supported — query bodies are JavaScript; a query may recurse
 *     on itself, on its parameters, or mutually with another query.
 *   - Redefinition/overriding: Java's permissive rule — a redeclaration with the *same*
 *     parameters occupies the inherited slot and must not widen the return type; a
 *     redeclaration with *different* parameters is a new overload that coexists with the
 *     inherited queries (a subclass may override and overload at the same time). In a
 *     diamond, an identical signature inherited from two branches is an ambiguous
 *     override; a redeclaration resolves it. `@override` optionally asserts that a
 *     supertype defines the same parameter signature.
 *   - Finality: classes — `@final` concepts cannot be extended. Methods —
 *     `@final query` cannot be overridden (rejected at definition time); finality
 *     binds per signature, so a different-parameter overload is still allowed.
 *   - Overloading: supported — same-named queries on one concept are overloads when
 *     their parameter signatures differ; the call's arguments select the overload at
 *     call time (most specific wins; ambiguity and no-match throw).
 */

async function loadLanguage(L1: string, L0: string, options: { validation?: boolean } = {}) {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [l1doc, l0doc] = await build(ctx, {
        'file:///lang.crete': L1,
        'file:///model.crete': L0,
    }, options);
    return { l1Diags: diagnostics(l1doc), l0Diags: diagnostics(l0doc), l0doc };
}

// =================================================================================================
// Inheritance
// =================================================================================================

describe('inheritance', () => {
    const L1 = `import crete.core.*
package inh {
    @rootable concept holder {
        @many child :ofType base
        @many child :ofType a
    }
    @named concept base {
        query greet :ofType string {
            body = {{ return "base"; }}
        }
    }
    @named concept derived :extends base {
        query farewell :ofType string {
            body = {{ return "farewell"; }}
        }
    }
    @named concept grandchild :extends derived
    @named concept a {
        query fa :ofType string { body = {{ return "a"; }} }
    }
    @named concept b {
        query fb :ofType string { body = {{ return "b"; }} }
    }
    @named concept mix :extends [a, b]
}`;

    const L0 = `import inh.* from "lang.crete"
holder h {
    base b1
    derived d1
    grandchild g1
    mix m1
}`;

    it('a subclass inherits the queries of its superclass', async () => {
        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const b1 = holder.children['base'][0];
        const d1 = holder.children['derived'][0];

        expect(b1.greet()).toBe('base');
        expect(d1.greet()).toBe('base');      // inherited from base
        expect(d1.farewell()).toBe('farewell'); // declared on derived
    });

    it('inheritance is transitive', async () => {
        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const g1 = holder.children['grandchild'][0];

        expect(g1.greet()).toBe('base');      // two levels up
        expect(g1.farewell()).toBe('farewell'); // one level up
    });

    it('multiple inheritance: a concept inherits the queries of all its supertypes', async () => {
        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const m1 = holder.children['mix'][0];

        expect(m1.fa()).toBe('a');
        expect(m1.fb()).toBe('b');
    });

    it('an instance of a subtype satisfies a child declaration for its supertype', async () => {
        // `derived d1` sits under `child :ofType base` and `mix m1` under
        // `child :ofType a`; both are accepted by the subtype-aware
        // `allowedChildType` check via `isCompatibleConcept`.
        const { l1Diags, l0Diags } = await loadLanguage(L1, L0);
        expect(l1Diags).toEqual([]);
        expect(l0Diags).toEqual([]);
    });
});

// =================================================================================================
// Abstraction (classes + queries)
// =================================================================================================

describe('abstraction', () => {
    it('@abstract concept cannot be instantiated', async () => {
        const L1 = `import crete.core.*
package abs {
    @abstract @rootable concept base {
        query method :ofType string {
            body = {{ return "base"; }}
        }
    }
    @named concept concrete :extends base
}`;

        const L0 = `import abs.* from "lang.crete"
base shouldBeError`;

        const { l0Diags } = await loadLanguage(L1, L0);
        expect(l0Diags.some(d => d.message.includes('Abstract concept'))).toBe(true);
    });

    it('a bodyless query on an abstract concept is an abstract method: a subclass implements it', async () => {
        const L1 = `import crete.core.*
package abs {
    @rootable concept holder {
        @many child :ofType base
    }
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract: every concrete subclass provides a body."""
        }
    }
    @named concept impl :extends base {
        @override query compute :ofType string {
            body = {{ return "concrete"; }}
        }
    }
}`;

        const L0 = `import abs.* from "lang.crete"
holder h {
    impl i
}`;

        const { l1Diags, l0doc } = await loadLanguage(L1, L0);
        expect(l1Diags).toEqual([]); // abstract contract + @override implementation is valid
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const i = holder.children['impl'][0];
        expect(i.compute()).toBe('concrete');
    });

    it('calling a query that has no implementation is an error (runtime backstop)', async () => {
        // Definition-time rules keep this state out of validated models: an abstract
        // query lives on an abstract concept, and a concrete subclass must implement
        // every inherited abstract query. The adapter is the backstop for unvalidated
        // models — here `derived` never implemented the abstract query, so calling it
        // throws instead of silently returning undefined.
        const L1 = `import crete.core.*
package abs {
    @rootable concept holder {
        @many child :ofType derived
    }
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract: every concrete subclass provides a body."""
        }
    }
    @named concept derived :extends base
}`;

        const L0 = `import abs.* from "lang.crete"
holder h {
    derived d
}`;

        const { l0doc } = await loadLanguage(L1, L0, { validation: false });
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const d = holder.children['derived'][0];

        expect(() => d.compute()).toThrow(/abstract.*no implementation/i);
    });
});

// =================================================================================================
// (Co)recursion
// =================================================================================================

describe('recursion', () => {
    it('a query can recurse through the containment tree', async () => {
        const L1 = `import crete.core.*
package rec {
    @rootable concept folder {
        @many child :ofType folder
        query depth :ofType number {
            body = {{
                if (self.children['folder'].length === 0) return 1;
                return 1 + Math.max(...self.children['folder'].map(c => c.depth()));
            }}
        }
    }
}`;

        const L0 = `import rec.* from "lang.crete"
folder root {
    folder child1 {
        folder grandchild
    }
    folder child2
}`;

        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const proxy = artifactProxy(root) as any;
        expect(proxy.depth()).toBe(3); // root -> child1 -> grandchild
    });

    it('a query can recurse on its own parameters (direct recursion)', async () => {
        const L1 = `import crete.core.*
package rec {
    @rootable concept counter {
        query countdown :ofType number {
            parameter n :ofType number
            body = {{
                if (n <= 0) return 0;
                return n + self.countdown(n - 1);
            }}
        }
    }
}`;

        const L0 = `import rec.* from "lang.crete"
counter c`;

        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const proxy = artifactProxy(root) as any;
        expect(proxy.countdown(5)).toBe(15);
    });

    it('two queries can call each other (mutual recursion / co-recursion)', async () => {
        const L1 = `import crete.core.*
package rec {
    @rootable concept node {
        query isEven :ofType boolean {
            parameter n :ofType number
            body = {{
                if (n === 0) return true;
                return self.isOdd(n - 1);
            }}
        }
        query isOdd :ofType boolean {
            parameter n :ofType number
            body = {{
                if (n === 0) return false;
                return self.isEven(n - 1);
            }}
        }
    }
}`;

        const L0 = `import rec.* from "lang.crete"
node n`;

        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const proxy = artifactProxy(root) as any;

        expect(proxy.isEven(10)).toBe(true);
        expect(proxy.isOdd(7)).toBe(true);
    });
});

// =================================================================================================
// Redefinition / overriding
// =================================================================================================

describe('redefinition and overriding', () => {
    it('a subclass redeclares an inherited query; dispatch is virtual, also through inherited bodies', async () => {
        const L1 = `import crete.core.*
package ovr {
    @rootable concept holder {
        @many child :ofType base
    }
    @named concept base {
        query greet :ofType string {
            body = {{ return "base"; }}
        }
        query describe :ofType string {
            body = {{ return self.greet() + ":" + self.name; }}
        }
    }
    @named concept derived :extends base {
        query greet :ofType string {
            body = {{ return "derived"; }}
        }
    }
}`;

        const L0 = `import ovr.* from "lang.crete"
holder h {
    base b
    derived d
}`;

        const { l0doc } = await loadLanguage(L1, L0);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const b = holder.children['base'][0];
        const d = holder.children['derived'][0];

        expect(b.greet()).toBe('base');
        expect(d.greet()).toBe('derived');
        // The inherited body of `describe` dispatches to the override — not early binding.
        expect(d.describe()).toBe('derived:d');
    });

    it('a diamond inherits an ambiguous override; redeclaring the query resolves it', async () => {
        const L1 = `import crete.core.*
package ovr {
    @rootable concept holder {
        @many child :ofType mix
        @many child :ofType selfmix
    }
    @named concept a {
        query same :ofType string { body = {{ return "a"; }} }
    }
    @named concept b {
        query same :ofType string { body = {{ return "b"; }} }
    }
    @named concept mix :extends [a, b]
    @named concept selfmix :extends [a, b] {
        query same :ofType string { body = {{ return "self"; }} }
    }
}`;

        const L0 = `import ovr.* from "lang.crete"
holder h {
    mix m
    selfmix sm
}`;

        const { l1Diags, l0doc } = await loadLanguage(L1, L0);
        // Two branches declare `same` with identical signatures at equal depth: an ambiguous
        // override, reported once — on the concept that inherits it without redeclaring.
        expect(l1Diags.filter(d => d.severity === 'error' && /ambiguous override/i.test(d.message))).toHaveLength(1);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;

        // A concept's own declaration overrides — the redeclaration resolves the ambiguity.
        expect(holder.children['selfmix'][0].same()).toBe('self');
        // Backstop for unvalidated models: the ambiguous diamond throws at call time.
        expect(() => holder.children['mix'][0].same()).toThrow(/Ambiguous call/i);
    });

    it('overriding with an incompatible return type is rejected', async () => {
        const L1 = `import crete.core.*
package ovr {
    @rootable concept holder {
        @many child :ofType base
    }
    @named concept animal
    @named concept dog :extends animal
    @named concept base {
        query make :ofType dog {
            body = {{ return "base"; }}
        }
    }
    @named concept derived :extends base {
        // Incompatible override: the return type widened (parameters are identical, so this
        // occupies the inherited slot — the return type may only narrow).
        query make :ofType animal {
            body = {{ return "derived"; }}
        }
    }
}`;

        const L0 = `import ovr.* from "lang.crete"
holder h {
    derived d
}`;

        const { l1Diags } = await loadLanguage(L1, L0);
        // A redeclaration with the *same* parameters overrides, and an incompatible return type
        // is rejected at definition time.
        expect(
            l1Diags.some(d => d.severity === 'error' && /override|signature|incompatible/i.test(d.message))
        ).toBe(true);
    });

    it('a subclass may override an inherited query and overload it at the same time', async () => {
        const L1 = `import crete.core.*
package ovr {
    @rootable concept holder {
        @many child :ofType derived
        @many child :ofType a
        @many child :ofType b
    }
    @named concept a
    @named concept b
    @named concept base {
        query x :ofType string {
            parameter v :ofType a
            body = {{ return "base a"; }}
        }
    }
    @named concept derived :extends base {
        @override query x :ofType string {
            parameter v :ofType a
            body = {{ return "override a"; }}
        }
        query x :ofType string {
            parameter v :ofType b
            body = {{ return "overload b"; }}
        }
    }
}`;

        const L0 = `import ovr.* from "lang.crete"
holder h {
    derived d
    a av
    b bv
}`;

        const { l1Diags, l0doc } = await loadLanguage(L1, L0);
        // Java's permissive rule: `derived` overrides `x(a)` and declares the overload `x(b)`
        // at the same time — both coexist, and the call's argument selects between them.
        expect(l1Diags).toEqual([]);
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const d = holder.children['derived'][0];
        expect(d.x(holder.children['a'][0])).toBe('override a');
        expect(d.x(holder.children['b'][0])).toBe('overload b');
    });
});

// =================================================================================================
// Finality (non-overridable classes and methods)
// =================================================================================================

describe('finality', () => {
    it('@final concept cannot be extended', async () => {
        const L1 = `import crete.core.*
package fin {
    @final @named concept base {
        query method :ofType string {
            body = {{ return "base"; }}
        }
    }
    @named concept derived :extends base {
        // ERROR: cannot extend a final concept
    }
}`;

        const { l1Diags } = await loadLanguage(L1, `import fin.* from "lang.crete"`);
        expect(l1Diags.some(d => d.message.includes('Final concept'))).toBe(true);
    });

    it('a final query cannot be overridden', async () => {
        const L1 = `import crete.core.*
package fin {
    @rootable concept holder {
        @many child :ofType base
    }
    @named concept base {
        @final query method :ofType string {
            body = {{ return "base"; }}
        }
    }
    @named concept derived :extends base {
        // ERROR expected: overriding a final query
        query method :ofType string {
            body = {{ return "derived"; }}
        }
    }
}`;

        const L0 = `import fin.* from "lang.crete"
holder h {
    derived d
}`;

        const { l1Diags } = await loadLanguage(L1, L0);
        // `@final` now resolves on queries (the flag is declared on the kernel
        // `query` concept), and redeclaring a final query is rejected at definition time.
        expect(l1Diags.some(d => /could not resolve/i.test(d.message))).toBe(false);
        expect(
            l1Diags.some(d => d.severity === 'error' && /overrid/i.test(d.message))
        ).toBe(true);
    });
});

// =================================================================================================
// Overloading (queries with different parameters but the same name)
// =================================================================================================

describe('overloading', () => {
    it('two queries with the same name but different parameters are overloads', async () => {
        const L1 = `import crete.core.*
package ovl {
    @rootable concept holder {
        @many child :ofType service
    }
    @named concept service {
        // Overload 1: no parameters.
        query process :ofType string {
            body = {{ return "processed no args"; }}
        }
        // Overload 2: one parameter.
        query process :ofType string {
            parameter n :ofType number
            body = {{ return "processed with args"; }}
        }
    }
}`;

        const L0 = `import ovl.* from "lang.crete"
holder h {
    service s
}`;

        const { l1Diags, l0doc } = await loadLanguage(L1, L0);
        // Queries may share a name when their parameter lists differ, and dispatch
        // selects the overload by the arguments of the call.
        expect(l1Diags).toEqual([]);

        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const s = holder.children['service'][0];
        expect(s.process()).toBe('processed no args');
        expect(s.process(42)).toBe('processed with args');
    });
});