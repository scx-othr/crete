import { describe, it, expect } from 'vitest';
import { validateWithKernel, type Diag } from './helper.js';

function errors(diags: Diag[]): string[] { return diags.filter(d => d.severity === 'error').map(d => d.message); }
function warnings(diags: Diag[]): string[] { return diags.filter(d => d.severity === 'warning').map(d => d.message); }
async function fires(text: string, needle: string): Promise<void> {
    const d = await validateWithKernel(text);
    expect(d.map(x => x.message)).toContainEqual(expect.stringContaining(needle));
}
async function silent(text: string): Promise<void> {
    const d = await validateWithKernel(text);
    expect(d.map(x => x.message)).toEqual([]);
}

describe('validation: instantiation (abstract / final / root)', () => {
    it('rejects instances of an abstract concept', async () => {
        await fires('package p { @abstract concept A :extends type\n A inst }', 'cannot be instantiated');
    });
    it('names the FINAL type (not the subclass) in the extends-a-final error', async () => {
        await fires('package p { @final concept Base :extends type\n concept Derived :extends Base { } }', 'Final concept Base cannot be extended');
    });
    it('rejects a non-@rootable concept at the unit root', async () => {
        await fires('concept NotRoot { }', 'is not allowed as root');
    });
    it('accepts a @rootable concept at the unit root', async () => {
        await silent('import crete.core.*\npackage p { }');
    });
});

describe('validation: flags (requires / excludes)', () => {
    it('reports a missing required flag', async () => {
        await fires(
            'package p { concept K { flag a :requires b\n flag b }\n @a K x }',
            'requires flag'
        );
    });
    it('reports mutually exclusive flags', async () => {
        await fires(
            'package p { concept K { flag x :excludes y\n flag y :excludes x }\n @x @y K inst }',
            'Mutually exclusive flags'
        );
    });
});

describe('validation: naming and uniqueness', () => {
    it('requires a name on an instance of a @named concept', async () => {
        await fires('package p { @named concept N :extends type\n N }', 'must have a name');
    });
    it('rejects a name on an instance of an @unnamed concept', async () => {
        await fires('package p { @unnamed concept U :extends type\n U named }', 'must not have a name');
    });
    it('rejects duplicate sibling names', async () => {
        await fires('package p { @named concept K :extends type\n K a\n K a }', 'Duplicate name');
    });
});

describe('validation: children (allowed / many / mandatory)', () => {
    it('rejects a child type the parent does not allow', async () => {
        await fires('package p { concept Item :extends type\n concept Box :extends type\n Box b { Item i } }', 'does not allow children of type');
    });
    it('accepts a declared child type', async () => {
        await silent('package p { concept Item :extends type\n concept Box :extends type { child :ofType Item }\n Box b { Item i } }');
    });
    it('rejects two children of a non-many child declaration', async () => {
        await fires(
            'package p { concept Item :extends type\n concept Box :extends type { child :ofType Item }\n Box b { Item i1\n Item i2 } }',
            'Multiple children of type'
        );
    });
    it('reports a missing mandatory child', async () => {
        await fires('package p { concept Item :extends type\n concept Box :extends type { @mandatory child :ofType Item }\n Box b { } }', 'No children of mandatory child type');
    });
});

describe('validation: clauses (allowed / many / unique / acyclic / mandatory)', () => {
    it('rejects an incompatible clause target', async () => {
        await fires('package p { concept T :extends type\n concept U :extends type\n concept R { clause c :ofType T }\n T t\n U u\n R r :c u }', 'Incompatible type for value');
    });
    it('rejects multiple targets on a non-many clause', async () => {
        await fires('package p { concept T :extends type\n concept R { clause c :ofType T }\n T t\n R r :c [t, t] }', 'Multiple targets for non-many clause');
    });
    it('rejects duplicate targets on a @unique clause', async () => {
        await fires('package p { concept T :extends type\n concept R { @many @unique clause c :ofType T }\n T t\n R r :c [t, t] }', 'No duplicate targets are allowed for unique clause');
    });
    it('detects a cycle on an @acyclic clause', async () => {
        await fires('package p { concept T :extends type { @acyclic clause next :ofType T }\n T a :next b\n T b :next a }', 'Cycle detected for acyclic clause');
    });
    it('reports a missing mandatory clause', async () => {
        await fires('package p { concept T :extends type\n concept H :extends type { @mandatory clause need :ofType T }\n T t\n H h }', 'No clauses of mandatory clause type');
    });
    it('accepts a satisfied mandatory clause', async () => {
        await silent('package p { concept T :extends type\n concept H :extends type { @mandatory clause need :ofType T }\n T t\n H h :need t }');
    });
});

describe('validation: attributes (allowed type / many / unique)', () => {
    it('rejects a value of the wrong literal type', async () => {
        await fires('package p { concept C { attribute level :ofType number }\n C c { level = "oops" } }', 'Incompatible type for value');
    });
    it('accepts a """ … """ value on a doc-typed attribute', async () => {
        await silent('package p { concept C :extends type { attribute spec :ofType doc\n doc = """# Heading\n\n**text**""" } }');
    });
    it('accepts doc on the kernel model elements (concept, query)', async () => {
        await silent('package p { concept C :extends type { doc = """concept doc"""\n query q :ofType type { doc = """query doc"""\n spec = """spec doc"""\n body = {{ return 1 }} } } }');
    });
    it('rejects a plain string where DOC is expected', async () => {
        await fires('package p { concept C :extends type { attribute spec :ofType doc }\n C c { spec = "oops" } }', 'Incompatible type for value');
    });
    it('rejects multiple values on a non-many attribute', async () => {
        await fires('package p { concept C { attribute n :ofType number }\n C c { n = [1, 2] } }', 'Multiple values for non-many attribute');
    });
    it('rejects duplicate values on a @unique attribute', async () => {
        await fires('package p { concept C { @many @unique attribute t :ofType string }\n C c { t = ["x", "x"] } }', 'No duplicate values are allowed for unique attribute');
    });
});

describe('validation: references (many / unique / acyclic / allowed)', () => {
    it('rejects multiple targets on a non-many reference', async () => {
        await fires('package p { concept T :extends type\n concept R { reference r :ofType T }\n T t\n R x { r = [t, t] } }', 'Multiple targets for non-many reference');
    });
    it('rejects duplicate targets on a @unique reference', async () => {
        await fires('package p { concept T :extends type\n concept R { @many @unique reference r :ofType T }\n T t\n R x { r = [t, t] } }', 'No duplicate targets are allowed for unique reference');
    });
    it('detects a cycle on an @acyclic reference', async () => {
        await fires('package p { concept T :extends type { @acyclic reference next :ofType T }\n T a { next = b }\n T b { next = a } }', 'Cycle detected for acyclic reference');
    });
    it('reports a missing mandatory reference', async () => {
        await fires('package p { concept T :extends type\n concept H { @mandatory reference r :ofType T }\n T t\n H h }', 'No targets of mandatory reference type');
    });
});

describe('validation: reflexive & opposite', () => {
    it('a @reflexive clause must have ofType of its own container', async () => {
        await fires('package p { concept N :extends type\n concept Rel { @reflexive clause link :ofType N } }', 'must refer to concept');
    });
    it('accepts a correctly reflexive clause', async () => {
        await silent('package p { concept Rel { @reflexive clause link :ofType Rel } }');
    });
    it('a @reflexive reference must have ofType of its own container', async () => {
        await fires('package p { concept N :extends type\n concept Rel { @reflexive reference link :ofType N } }', 'Reflexive reference');
    });
    it('reports an opposite clause that is not defined in the target concept', async () => {
        await fires(
            'package p { concept Node :extends type { clause back :ofType Holder }\n concept Holder { clause link :ofType Node :oppositeOf Node.back } }',
            'is not defined in'
        );
    });
});

describe('validation: custom constraints', () => {
    it('fires an error with the authored message when the body is falsy', async () => {
        await fires('package p { concept C :extends type { constraint { message = "uppercase please"\n body = {{ self.name[0] === self.name[0].toUpperCase() }} } }\n C lowerName }', 'uppercase please');
    });
    it('stays silent when the body holds', async () => {
        await silent('package p { concept C :extends type { constraint { message = "uppercase please"\n body = {{ self.name[0] === self.name[0].toUpperCase() }} } }\n C Upper }');
    });
    it('downgrades a @weak constraint to a warning', async () => {
        const d = await validateWithKernel('package p { concept C :extends type { @weak constraint { message = "weak msg"\n body = {{ false }} } }\n C x }');
        expect(warnings(d)).toContainEqual(expect.stringContaining('weak msg'));
        expect(errors(d).filter(m => m.includes('weak msg'))).toHaveLength(0);
    });
    it('reports a throwing body as an evaluation failure, not a crash', async () => {
        await fires('package p { concept C :extends type { constraint { message = "boom"\n body = {{ self.nope.deep }} } }\n C x }', 'failed to evaluate');
    });
    it('interrupts a looping body via the timeout instead of hanging', async () => {
        await fires('package p { concept C :extends type { constraint { message = "loop"\n body = {{ var i = 0; while (true) { i = i + 1; } }} } }\n C x }', 'timed out');
    });
});

describe('validation: malformed constraint declarations (item 4)', () => {
    it('errors when the body is missing', async () => {
        const d = await validateWithKernel('package p { concept C :extends type { constraint { message = "no body" } } }');
        expect(errors(d)).toContainEqual(expect.stringContaining('must declare a body'));
    });
    it('warns when the message is missing', async () => {
        const d = await validateWithKernel('package p { concept C :extends type { constraint { body = {{ true }} } } }');
        expect(warnings(d)).toContainEqual(expect.stringContaining('no message'));
    });
});

describe('validation: broken cross-references surface, not crash (item 7)', () => {
    it('reports unresolved references instead of a generic internal error', async () => {
        const d = await validateWithKernel(
            'package p { concept A :extends Ghost {\n @many @acyclic child :ofType AlsoMissing\n :refers ghost } }'
        );
        const msgs = d.map(x => x.message);
        expect(msgs.some(m => m.includes('Could not resolve reference'))).toBe(true);
        // No generic internal-error diagnostic should be present.
        expect(msgs.some(m => m.includes('An error occurred during validation'))).toBe(false);
    });
});

describe('validation: reserved feature names (shadowed by the semantic adapter)', () => {
    it('forbids a flag named after an adapter built-in', async () => {
        await fires('package p { concept K { flag children } }', 'reserved name');
    });
    it('forbids an attribute named "name"', async () => {
        await fires('package p { concept K { attribute name :ofType string } }', '"name" is a reserved name');
    });
    it('forbids a clause named "root"', async () => {
        await fires('package p { concept T :extends type\n concept K { clause root :ofType T } }', '"root" is a reserved name');
    });
    it('forbids a reference named "parent"', async () => {
        await fires('package p { concept T :extends type\n concept K { reference parent :ofType T } }', '"parent" is a reserved name');
    });
    it('allows an ordinary feature name', async () => {
        await silent('package p { concept K { attribute label :ofType string\n flag public } }');
    });
});

describe('semantic adapter: parent and root navigation', () => {
    it('resolves self.parent to the containing artifact', async () => {
        await silent('package p { @named concept C :extends type { constraint { message = "wrong parent"\n body = {{ self.parent.name === "p" }} } }\n C child }');
    });
    it('returns undefined for the parent of the root artifact', async () => {
        // Reached from a nested artifact: the root is the enclosing package, which has no parent.
        await silent('package p { @named concept C :extends type { constraint { message = "root has no parent"\n body = {{ self.root.parent === undefined }} } }\n C child }');
    });
    it('exposes self.root as the root artifact', async () => {
        // `.root` resolves to the root artifact — an introspection entry with nothing to shadow, since
        // the top-level permission flag is `@rootable`: `self.root.name` is the package name.
        await silent('package p { @named concept C :extends type { constraint { message = "self.root is the root artifact"\n body = {{ self.root.name === "p" }} } }\n C child }');
    });
    it('exposes de-indented doc values', async () => {
        // The doc literal is indented inside the model; through the adapter the lines after a
        // line break arrive flush, so Markdown consumers see a heading, not an indented code block.
        await silent('package p { @named concept C :extends type { attribute note :ofType doc\n constraint { message = "doc not de-indented"\n body = {{ !self.note.includes("\\n    ") }} } }\n C c { note = """\n    # Heading\n    body\n    """ } }');
    });
});

describe('semantic adapter: identity of cross-referenced objects', () => {
    // The adapter exposes the same artifact as the same proxy object (WeakMap cache), so scripts
    // can compare a reference target with children directly — no `.ref` detour to the raw node.
    const machine = `@named concept Machine :extends type {
        @many child :ofType state
        @mandatory reference initial :ofType state
        constraint { message = "initial must be one of the machine's states"
            body = {{ self.children["state"].indexOf(self.initial) > -1 }} } }
      @named concept state :extends type { }`;
    it('finds a reference target among the children without .ref', async () => {
        await silent(`package p { ${machine}
          Machine m { initial = s1
              state s1 } }`);
    });
    it('fires when the reference points outside the children', async () => {
        await fires(`package p { ${machine}
          state outside
          Machine m { initial = outside } }`, 'initial must be one of the machine');
    });
});
