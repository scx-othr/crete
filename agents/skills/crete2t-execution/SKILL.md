---
name: crete2t-execution
description: Run a Crete2T transformation — render a .crete model with a *.crete2t.hbs specification to generated files. The crete2t command line (flags, exit codes, kernel resolution), the VS Code Generate actions, the programmatic API, and reading failures.
---

# Running a Crete2T transformation

```bash
npm install && npm run langium:generate && npm run build   # once per clone: out/ and generated/ are gitignored
npx crete2t path/to/model.crete -t path/to/spec.crete2t.hbs -o /tmp/out
```

Node ≥ 22. `crete.core` is the kernel of the `crete-language` package the CLI is linked against, resolved through the dependency graph, so the command works from any directory and always with the matching kernel; `-b crete.core=<path>` replaces it. `npm install -g ./packages/transform` after a build puts `crete2t` on the `PATH`.

## Command line

```
crete2t <model.crete> --templates <spec-file|dir> [options]
```

| Flag | Meaning |
|---|---|
| `-t, --templates` | required: one `*.crete2t.hbs`, or a directory of them |
| `-e, --entry <name>` | entry template (default `main`) |
| `-o, --out <dir>` | output directory, created recursively (default `./generated`) |
| `-b, --builtin pkg=path` | register a built-in package for path-less imports, repeatable |
| `--overwrite` | let a later `{{#file path}}` replace an earlier one **with the same generated path** — nothing to do with files on disk |
| `--strict` | Handlebars strict mode: an unknown property throws instead of rendering empty |
| `--no-validate` | skip the "model must be validated" requirement; rarely right |

Exit `0` prints one `wrote <path>` per file; exit `1` gives the reason on stderr and writes **nothing**. The CLI does **not** enforce `{{#model Concept}}` — any specification runs against any model, and the templates decide what comes out.

## In VS Code

Two actions, one per side: **Generate from this Specification…** (pick a model) and **Generate from this Model…** (the picker lists specifications declaring a concept the model carries, each as *transforms `<concept>`*); if none matches, the refusal names what each waits for, with **Show all specifications** to run one anyway. Both ask for an output directory — default `out` next to the model, relative answers resolving against that folder — then report in a notification (**Open** opens the first file). Unlike the CLI it checks the disk and confirms over colliding files; full text goes to the **Crete2T** output channel.

## Programmatically

```js
import { loadCreteModel, loadTemplates, generate } from 'crete-transform';
const [model] = await loadCreteModel(['path/to/model.crete'], [{ package: 'crete.core', resource: kernel }]);
const { entry, partials } = loadTemplates('path/to/spec-or-dir');   // file or directory
const files = generate(model, { entry, partials });                 // Map<path, content>, nothing written
```

`generate` is pure — writing is your concern — and throws `ModelValidationError` unless the model is validated and error-free; `loadCreteModel` validates and throws first. Use `loadModel` for `{ artifacts, diagnostics }` as data.

## Run diagnostics

| Message | Cause |
|---|---|
| `Model has validation errors:` + list | the model is broken — fix it, don't pass `--no-validate` |
| `crete.core could not be resolved from the crete-language package` | not built, or no `crete-language` in scope — build, or `-b crete.core=<path>` |
| `Duplicate output file: <path>` | two `{{#file}}` blocks render one name (usually a loop bug); `--overwrite` lets the last win |
| `warning: no output files produced` | no `{{#file}}` on the entry path — check the entry name |
| `Missing helper: <name>` | a query called as `{{ q x }}` — write `{{ x.q }}` |
| `Could not resolve reference to Artifact named 'ofType'` | pre-`:` syntax in model or metamodel |
| `"name" is a reserved name` | the metamodel declares a feature named `ast`/`name`/`concept`/`children`/`parent`/`root`/`toString` |
| `Cannot find module 'crete-transform'` | `npm run build` first, and run where the workspace `node_modules` resolves |

After changing grammar, scoping or a validator rule, re-run the transformation **and** `npm test` (transformation tests end-to-end, `packages/language/test/corpus.test.ts` model-side).

## Traps

- Exit 0 with an unexpected *number* of files is a template bug: count `wrote` lines against what the specification should emit.
- `--overwrite` never removes a stale file the run does not produce — clear the output directory when a rename dropped one. And since `-o` is created recursively, a typo silently builds a new tree.
- A mismatched `{{#model}}` is allowed on the CLI: empty or nonsense output, not an error. Editor and CLI can disagree about suitability, so reproduce on the CLI when the editor offers nothing.
- Output under `example/` is tracked and asserted byte for byte: regenerate into the tracked `out/` and commit it with the specification change.
