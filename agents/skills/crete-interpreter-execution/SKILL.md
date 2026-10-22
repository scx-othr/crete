---
name: crete-interpreter-execution
description: Run a Crete interpreter — a Node program that loads a .crete model and executes its dynamic behavior through the semantic adapter. Prerequisites and working directory, driving one from the shell or a test, reading what an element exposes, and the failure modes.
---

# Running a Crete interpreter

An interpreter is a plain `.mjs` program, **not** a registered command (`crete2t` is the workspace's only `bin`). Worked examples under `example/`.

```bash
npm install && npm run langium:generate && npm run build   # once per clone: out/ and generated/ are gitignored
node path/to/interpreter.mjs path/to/model.crete
printf 'eventA\nquit\n' | node path/to/interpreter.mjs …   # if it reads stdin
```

Node ≥ 22 (Volta pins 22.23.3). Run **from the repository root**: workspace packages resolve through its `node_modules`, and an interpreter typically derives the kernel path from its own file. Its arguments (seeds, budgets, flags) belong to it — read its usage comment; there is no workspace convention.

To drive one from code, load the model yourself and call its exported functions, or spawn it and read stdout:

```js
import { artifactProxy } from 'crete-language';
import { loadCreteModel, loadModel } from 'crete-transform';
const [model] = await loadCreteModel(['path/to/model.crete'],
    [{ package: 'crete.core', resource: 'packages/language/builtins/crete.crete' }]);
console.log(Object.keys(artifactProxy(element)));   // that element's whole adapter surface
```

`loadCreteModel` follows `from`-imports and throws `ModelValidationError`, one problem per line; `loadModel` returns `{ artifacts, documents, diagnostics }` with each diagnostic `{ uri, line, severity, message }`, `line` 1-based, `severity` 1 = error.

## Run diagnostics

| Symptom | Cause and fix |
|---|---|
| `Cannot find module 'crete-language'` | not built, or run outside the workspace — `npm run build`, from the root |
| `ENOENT` on a built-in resource | wrong kernel path: `packages/language/builtins/crete.crete`, absolutely |
| `Could not resolve reference to Artifact named 'X'` | the metamodel providing `X` is not imported or not in the build set |
| `N validation error(s) in the model:` | the model is broken — an interpreter is not a workaround |
| `TypeError: Cannot read properties of undefined` from a body | the body names what the runtime does not expose: check seeds and what `self` was bound to |
| `Script execution timed out after 500ms` | a looping body; the budget is per evaluation |
| an event does nothing | it matches no candidate — print the candidates from the model |
| blocked though a guard "should" hold | unseeded variable, or `self` is not the wrapper the body expects |

`Object.keys(artifactProxy(element))` lists the reserved `ast, name, concept, children, parent, root, toString` prefix plus that element's flags, attributes, clauses, references, child collections and queries. `node --trace-uncaught` locates a throw inside a model body. After a change, re-run the interpreter and `npm test`.

## Traps

- Interpreters take different arguments; don't assume a flag exists, and keep seeds identical between runs you compare.
- An interactive interpreter blocks on empty stdin — it looks like a hang, not a timeout.
- Loading inside the loop re-validates every iteration: correct, slow, and it hides state carry-over bugs.
- `undefined` from a property read is not an error — the name is not a feature of that element. Print the keys before "fixing" the model.
- An interpreter pointing at a *copy* of the kernel validates against the wrong language; resolve `crete-language`'s own.
