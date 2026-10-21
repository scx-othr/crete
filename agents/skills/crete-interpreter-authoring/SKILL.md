---
name: crete-interpreter-authoring
description: Write a model interpreter for Crete — a JavaScript program that reads a model through artifactProxy and supplies the dynamic behavior the language leaves open (simulation, execution, analysis, code-run semantics). Covers the proxy contract, running model-written {{ }} bodies with runBody, the mutable runtime-state pattern, and the semantic decisions an interpreter must make. Use when a metamodel has guards, actions, derived values or operational children that nothing executes yet.
---

# Writing a Crete interpreter

A metamodel gives structure; the validator checks it; **nothing in Crete executes it**. `guard`, `action`,
`entry`, `exit`, derived bodies and `query` results are declarations waiting for an interpreter to decide
what they mean and when they run. An interpreter is an ordinary Node program:

```js
import { artifactProxy, runBody } from 'crete-language';
import { loadCreteModel } from 'crete-transform';
```

**Read the reference implementation first:** `example/statemachine/interpreter/statemachine.interpreter.mjs` — a generic,
interactive interpreter for any model of `example/statemachine/statemachine.crete` (nothing about a concrete
machine is hardcoded), runnable against the corpus instance:

```bash
node example/statemachine/interpreter/statemachine.interpreter.mjs example/statemachine/gumball.statemachine.crete --balls=2
```

## Reading structure: the adapter

`artifactProxy(artifact)` exposes a node as a plain object. Resolution order — first match wins:

1. introspection: `ast` (the raw AST node — your escape hatch), `name`, `concept`, `children`, `parent`, `root`
2. flags → `true` when set, `undefined` when not
3. attributes → the literal value (array when the attribute's feature is `@many`); a `script` attribute
   arrives as its raw source **including** the `{{ }}` delimiters
4. clauses → target proxy, or list when the clause is `@many`
5. references → target proxy, or list
6. child collections by declared `:ofType` concept name → **always an array**, even for a child declared
   without `@many`, and subtypes included
7. `query` operations → callables taking the declared parameters (`self.outgoing()`, `self.sqlType()`)

> Step 1 is **reserved**: those seven names (`ast`, `name`, `concept`, `children`, `parent`, `root`,
> `toString`) always resolve to the built-in, never to a same-named feature. Metamodels are therefore
> forbidden from declaring a `flag`/`attribute`/`clause`/`reference` with one of them (validator rule
> `reservedFeatureName`). `parent` is the containment parent, `undefined` at the root; `root` is the top
> artifact.

Anything else is `undefined`, silently — so a typo in a feature name reads as "absent" rather than
erroring. When a name matters, assert it (`if (!('balls' in self)) throw …`).

## Running the model's own code: `runBody`

```js
runBody(js, self, scope)   // js: source WITHOUT the {{ }} delimiters
```

- Strip the delimiters yourself: `source.trim().replace(/^\{\{/, '').replace(/\}\}$/, '').trim()`.
- The body runs in an isolated `node:vm` context whose world is `self` plus whatever **you** put in
  `scope`. There is no `require`, no `process`, no `console`, no globals unless you hand them over — so
  every capability is an explicit decision. The reference interpreter passes a *labelled* `console`, so
  model-written output stays apart from the interpreter's trace.
- A body is a program: `compileBody` wraps it in an IIFE and adds `return (…)` only when the source has
  neither `;` nor `return`. So `{{ self.balls > 1 }}` yields a value, while a multi-statement body must
  use `return` to produce one.
- 500 ms per evaluation: `Error: Script execution timed out after 500ms`; a body that throws surfaces as
  its own `TypeError`/`ReferenceError`. Catch at the boundary and name the artifact that failed —
  `TypeError: Cannot read properties of undefined` from inside a model is meaningless to the modeler
  otherwise.
- Host objects in the context stay reachable: this is a guardrail, **not** a security boundary.

## The state pattern

Crete models are immutable data. When the language's dynamics need state — variables, current node, a
clock — keep it in the interpreter and present it *as if* it belonged to the model:

```js
const model = artifactProxy(machine);
const variables = new Map(model.variable.map(v => [v.name, seeds[v.name] ?? 0]));

const self = new Proxy(Object.create(null), {
    get: (_t, p) => (typeof p === 'string' && variables.has(p)) ? variables.get(p) : model[p],
    has: (_t, p) => (typeof p === 'string' && variables.has(p)) || p in model,
    set: (_t, p, value) => { if (typeof p === 'string') variables.set(p, value); return true; },
});
```

Now a model body can write `self.balls--` (the set trap catches it) and still read
`self.name`, `self.children`, `self.someQuery()`. Bind `self` — not the raw proxy — into `runBody`.

## Decisions you must make, and write down

These are not in the model; the interpreter answers them, and the answer belongs in a comment:

| Question | Reference interpreter's answer |
|---|---|
| Where does execution start? | the `initial` reference |
| How is an event dispatched? | transitions out of the current state whose `trigger[0].name` matches |
| Several transitions enabled? | first whose guard holds; if none holds, report *blocked* and stay |
| A guard with no body? | holds (an unguarded transition) |
| Order of effects? | current `exit` → transition `action` → arrive → new `entry` |
| Variable initialization? | the language has none: 0, seedable with `--balls=2` |
| `spec` vs `body`? | `body` executes; `spec` is prose — printed, never executed |
| Parameters (e.g. `refill`'s `amount`)? | the interpreter passes them into `scope` |

Two more you will meet: what happens when a *prose-only* step is the only one available, and what makes a
run terminate (final flag, no enabled transitions, an event queue emptied, a step budget).

## Skeleton

```js
const [machine] = await loadCreteModel([modelFile], [{ package: 'crete.core', resource: kernel }]);
const model = artifactProxy(machine);
const state = initRuntime(model);                    // interpreter-owned
for (const step of schedule(model, state)) {         // reads structure: children, clauses, references
    const enabled = candidates(model, state, step).filter(holds);      // guards via runBody
    if (!enabled.length) break;
    apply(enabled[0], state);                        // actions via runBody; mutate `state`, never the model
    report(state);
}
```

## Checking an interpreter

- Run it on the real file, and on a deliberately broken model to see the failure path.
- Its output is deterministic, so **keep the trace**: either a reference-output assertion in
  `packages/transform/test/`-style vitest, or a script in the test suite that imports your driver with the
  logging captured. A modeler's change to a guard should break that test loudly.
- Structure-reading is the part worth unit-testing (`transitionsOf`, `holds`); take the model as a fixture
  rather than mocking the proxy.
- Run `npm test` before committing: the corpus test builds every `example/` file, so if your interpreter
  added a metamodel feature, that is where the fallout appears.
