---
name: crete-interpreter-authoring
description: Write a model interpreter for Crete — a JavaScript program that reads a model through the semantic adapter and supplies the dynamic behavior the language leaves open (simulation, execution, analysis). The adapter contract, running model-written {{ }} bodies with runBody, and owning runtime state.
---

# Writing a Crete interpreter

An interpreter is an ordinary Node program (`artifactProxy`, `runBody` from `crete-language`; `loadCreteModel` from `crete-transform`). Structure and behavior both come from the model, the latter as its `{{ }}` bodies. What the model does *not* say, the interpreter decides and its header comment records: where execution starts, what an event means and which candidate it selects, whether an unguarded candidate holds, the order of effects, how state is initialized and seeded, how declared parameters reach `scope`, what ends a run. `body` executes; `spec` is prose to print, never to run. Worked example: `example/statemachine/interpreter/`.

## Reading structure

`artifactProxy(artifact)` exposes a node as a plain object; resolution order, first match wins:

1. `ast` (raw node, the escape hatch), `name`, `concept`, `children` (map of child concept name → list), `parent`, `root`, `toString` — **reserved**, they beat any same-named feature, which is why a metamodel may not declare one
2. flags (`true` when set) · attributes (array when `@many`; a `script` arrives as raw source **including** `{{ }}`, a `doc` **including** `"""` but **de-indented**: the common minimum indent after line breaks is stripped)
3. clauses, then references → target proxy or list
4. child collections by declared `:ofType` concept name → **always an array**, subtypes included
5. queries → callables taking the declared parameters

Anything else is `undefined`, **silently**: a typo looks like an absent feature, so assert when a name matters (`if (!('budget' in self)) throw …`).

## Running model code

`runBody(js, self, scope)` — `js` **without** delimiters; strip them at your boundary (`String(src).trim().replace(/^\{\{/, '').replace(/\}\}$/, '').trim()`).

- A fresh `node:vm` context holds `self` plus whatever **you** put in `scope`: no `require`, `process`, `console` or globals unless handed over, so every capability is a decision. Host objects you pass stay reachable — a guardrail, not a security boundary.
- A body is a *program*: wrapped in an IIFE, `return (…)` added only when the source has neither `;` nor `return`.
- 500 ms per evaluation (`Script execution timed out after 500ms`). Catch at the boundary and name the artifact — a bare `TypeError: Cannot read properties of undefined` means nothing to the modeler.

## Owning runtime state

Models are immutable. When the language needs state — variables, a current node, a budget — keep it in the interpreter and present it as if the model owned it:

```js
const model = artifactProxy(machine);
const variables = new Map(model.variable.map(v => [v.name, seeds[v.name] ?? 0]));
const self = new Proxy(Object.create(null), {
    get: (_t, p) => (typeof p === 'string' && variables.has(p)) ? variables.get(p) : model[p],
    has: (_t, p) => (typeof p === 'string' && variables.has(p)) || p in model,
    set: (_t, p, v) => { if (typeof p === 'string') variables.set(p, v); return true; },
});
```

Bodies then write `self.count--` while still reading `self.name`, `self.children`, `self.someQuery()`. Bind **this** wrapper into `runBody`, never the bare proxy, and never write to the model.

## Run diagnostics

```bash
node path/to/interpreter.mjs path/to/model.crete    # a real model, and a broken one
node --trace-uncaught …                             # the line inside a body that threw
npm test
```

Load once and drive in a loop — validation runs at load. When dispatch finds nothing, print what the model offers instead of guessing: `Object.keys(artifactProxy(element))` *is* that element's surface. Output is deterministic, so keep a trace (reference-output assertion, or a driver with logging captured): a modeler's change to a rule should break it loudly. Unit-test the structure-reading against a real model rather than mocking the proxy.

## Traps

- The proxy has no write path into the AST: state recorded on it is lost.
- `self` is whatever you bind — a body expecting seeded variables got the wrong object if you passed the bare proxy.
- A flag is `true` or `undefined`, never `false`.
- Child collections are keyed by concept name and are arrays even for one child; an unmentioned name gives `undefined`, not `[]`.
- `self.q` is the function object; `self.q()` runs it.
- A throwing body aborts that evaluation only — decide whether the run continues. `console` is absent from the vm context unless you pass it.
