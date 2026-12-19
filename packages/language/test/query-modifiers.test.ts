import { describe, it, expect } from 'vitest';
import { build, diagnostics, makeServices, registerKernel } from './helper.js';

/**
 * Definition-time rules for the query modifiers `@abstract`, `@final` and `@override`
 * (kernel `query` concept), plus the Java-style rules Felix approved:
 *   - an abstract query may only be declared on an abstract concept;
 *   - a non-abstract concept must implement every abstract query it inherits;
 *   - `@override` optionally asserts a supertype defines the query;
 *   - a `@final` query cannot be overridden.
 *
 * Runtime behaviour (calling an abstract query throws) lives in `oop-principles.test.ts`.
 */

async function load(L1: string) {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [doc] = await build(ctx, { 'file:///lang.crete': L1 });
    return diagnostics(doc);
}

const IMPORT = 'import crete.core.*\n';

describe('query modifiers: body consistency', () => {
    it('@abstract query without a body (and a spec) is valid', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract: subclasses provide the body."""
        }
    }
}`);
        expect(diags).toEqual([]);
    });

    it('@abstract query with a body is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
}`);
        expect(diags.some(d => d.severity === 'error' && /abstract query .* must not have a body/i.test(d.message))).toBe(true);
    });

    it('non-abstract query without a body is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @named concept svc {
        query compute :ofType string {
            spec = """no body, not abstract"""
        }
    }
}`);
        expect(diags.some(d => d.severity === 'error' && /must have a body \(or be marked @abstract\)/i.test(d.message))).toBe(true);
    });
});

describe('query modifiers: abstract/final mutual exclusion', () => {
    it('@abstract @final on one query is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract @final query compute :ofType string {
            spec = """x"""
        }
    }
}`);
        expect(diags.some(d => d.severity === 'error' && /mutually.*exclusive/i.test(d.message))).toBe(true);
    });
});

describe('query modifiers: abstract queries require an abstract concept', () => {
    it('an abstract query on a concrete concept is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @named concept svc {
        @abstract query compute :ofType string {
            spec = """Contract."""
        }
    }
}`);
        expect(diags.some(d => d.severity === 'error' && /requires an abstract concept/i.test(d.message))).toBe(true);
    });

    it('an abstract concept may leave an abstract query unimplemented', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract."""
        }
    }
    @abstract @named concept mid :extends base
}`);
        expect(diags).toEqual([]);
    });
});

describe('query modifiers: non-abstract concepts implement inherited abstract queries', () => {
    it('a concrete concept that does not implement an inherited abstract query is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract."""
        }
    }
    @named concept impl :extends base
}`);
        expect(diags.some(d => d.severity === 'error' && /must implement inherited abstract query/i.test(d.message))).toBe(true);
    });

    it('a concrete concept that implements the inherited abstract query is valid', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract."""
        }
    }
    @named concept impl :extends base {
        @override query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
}`);
        expect(diags).toEqual([]);
    });
});

describe('query modifiers: @override', () => {
    it('@override without a supertype definition is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @named concept base {
        @override query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
}`);
        expect(diags.some(d => d.severity === 'error' && /marked @override, but no supertype defines it/i.test(d.message))).toBe(true);
    });

    it('@override with a direct supertype definition is valid', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept base {
        @abstract query compute :ofType string {
            spec = """Contract."""
        }
    }
    @named concept impl :extends base {
        @override query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
}`);
        expect(diags).toEqual([]);
    });

    it('@override where the definition is inherited through a grandparent is valid', async () => {
        const diags = await load(IMPORT + `package p {
    @abstract @named concept grandparent {
        @abstract query compute :ofType string {
            spec = """Contract."""
        }
    }
    @abstract @named concept parent :extends grandparent
    @named concept child :extends parent {
        @override query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
}`);
        expect(diags).toEqual([]);
    });

    it('@override on a query whose supertype definition is @final is rejected', async () => {
        const diags = await load(IMPORT + `package p {
    @named concept base {
        @final query compute :ofType string {
            body = {{ return "x"; }}
        }
    }
    @named concept derived :extends base {
        @override query compute :ofType string {
            body = {{ return "y"; }}
        }
    }
}`);
        expect(diags.some(d => d.severity === 'error' && /final query .* cannot be overridden/i.test(d.message))).toBe(true);
    });
});