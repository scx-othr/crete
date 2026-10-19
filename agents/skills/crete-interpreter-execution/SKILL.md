---
name: crete-interpreter-execution
description: Run a Crete interpreter — a Node program that loads a .crete model and executes its dynamic behavior through artifactProxy and runBody. Covers prerequisites and working directory, running the reference interpreter example/statemachine/interpreter/statemachine.interpreter.mjs (interactive: model path argument, variable seeds, trigger events at the prompt), driving an interpreter from a test, reading its output, and the failure modes. Use when asked to run, reproduce, demonstrate or diagnose an interpreter, as opposed to writing a template transformation.
---

# Running a Crete interpreter

An interpreter is a plain `.mjs` program in this repository — it is **not** a registered command
(only `crete2t` is a `bin`), so it runs with `node`, and it is an *example*, so it lives in `example/`.

## Prerequisites

```bash
npm install && npm run langium:generate && npm run build    # once per clone
```

`packages/*/out` and `packages/language/src/generated` are gitignored, so a fresh clone cannot import
`crete-language` or `crete-transform` until those exist. Node ≥ 22 (Volta pins 22.23.3). Run **from the
repository root**: `crete-language` resolves from the workspace's `node_modules`, and the reference
interpreter derives the kernel path from its own file.

## The reference interpreter

```bash
node example/statemachine/interpreter/statemachine.interpreter.mjs <model.statemachine.crete> [--var=value …]
node example/statemachine/interpreter/statemachine.interpreter.mjs example/statemachine/gumball.statemachine.crete --balls=2
```

The interpreter is interactive: every step prints the current state and the declared variables, then
accepts a trigger event with optional positional arguments (`turnCrank`, `refill 5`), `help` (the
events available in the current state) or `quit`. A refused event — no matching transition, or every
matching guard false — prints the reason and leaves the machine where it is.

Arguments: the model path is required (the interpreter hardcodes no concrete machine);
`--name=value` seeds a variable the model declares, starting from 0 otherwise.

Reading the output:

```
GumballMachine in NoQuarter
  │ Turning crank...            ← written by the MODEL (an action body), labelled by the interpreter
  turnCrank ⟶ Sold   [balls=2]  ← written by the INTERPRETER: event, new state, runtime store
  · Print a message …           ← a prose `spec` step: reported, deliberately not executed
Stopped in SoldOut (final state)
```

The machine starts in `initial`, variables start at 0 unless seeded, and a `dispense` with no guard
satisfied prints `blocked — every guard evaluated false in Sold` and stays put. Exit code is 0 for a
finished run and non-zero when something throws — it is an ordinary Node process.

## Driving one from a test or another program

```js
import { artifactProxy, runBody } from 'crete-language';
import { loadCreteModel, loadModel } from 'crete-transform';

const kernel = 'packages/language/builtins/crete.crete';
const [model] = await loadCreteModel(['example/statemachine/gumball.statemachine.crete'],
    [{ package: 'crete.core', resource: kernel }]);   // loads, links crete.core, validates: throws on errors
```

`loadCreteModel` follows the model's `from`-imports transitively, so metamodels come along; it throws
`ModelValidationError` listing one problem per line. Use `loadModel` when you want
`{ artifacts, diagnostics }` as data instead (`severity` 1 = error, `line` is 1-based).

Load **once** and drive in a loop — validation runs at load time, so re-loading per event is the usual way
to make an interpreter feel slow.

## Diagnosing

| Symptom | Cause and fix |
|---|---|
| `Cannot find module 'crete-language'` | not built, or run outside the workspace tree — `npm run build`, run from the repo root |
| `failed to load built-in resource … ENOENT` | the kernel path is wrong; it is `packages/language/builtins/crete.crete`, and the reference derives it from its own location (`resolve(dirname(fileURLToPath(import.meta.url)), '..')`) |
| `Could not resolve reference to Artifact named 'X'` at load | the metamodel providing `X` is not imported, or not in the same build set |
| `Model validation failed:` + lines | the model is broken — fix it, an interpreter is not a workaround |
| `TypeError: Cannot read properties of undefined (reading '…')` from a body | the body named something the runtime does not expose; check the seeds and the `self` wrapper |
| `Error: Script execution timed out after 500ms` | a body loops; the timeout is per evaluation, so also a reason to keep bodies cheap |
| `no transition from X` | event name does not match any `trigger` out of the current state — print `model.transition.map(t => [t.fromState.name, t.trigger[0]?.name])` |
| blocked although a guard "should" hold | the body reads a variable that was never seeded, or `self` is not the wrapper the body expects |

To see what an element actually exposes:

```js
console.log(Object.keys(artifactProxy(element)));
// … AST's own properties …, ast,parent,root,toString,initial,variable,state,transition
```

`ownKeys` enumerates the virtual properties too, so this list *is* the adapter's surface for that element;
`element.ast` gives the raw AST node when you need to walk `$container` / `$cstNode` directly. The
`ast, name, concept, children, parent, root, toString` prefix is reserved: it appears for every element
regardless of the model's own features, and a metamodel may not declare a feature with one of those names.
For thrown bodies, `node --trace-uncaught example/statemachine/interpreter/statemachine.interpreter.mjs <model>` shows where inside the model's
JavaScript the error came from.

After changing an interpreter, re-run it on `example/` and then `npm test` — the corpus test is what tells
you whether a metamodel edit underneath it broke resolution somewhere else.
