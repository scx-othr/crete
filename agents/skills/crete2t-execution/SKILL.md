---
name: crete2t-execution
description: Run a Crete2T transformation — render a .crete model with a *.crete2t.hbs specification to generated files. Covers the crete2t command line (npx, global install, flags, exit codes), the VS Code Generate action, the programmatic API, and reading its failures. Use when asked to generate, regenerate, run, verify or debug the output of a transformation.
---

# Running a Crete2T transformation

Requires a built workspace — `npm install && npm run langium:generate && npm run build` once per clone
(`packages/*/out` and `packages/language/src/generated` are gitignored).

## Command line

```bash
npx crete2t example/er/university.er.crete -t example/er/sql/er2sql.crete2t.hbs -o example/er/sql/out

# the other targets in the corpus, on the same models
npx crete2t example/er/university.er.crete -t example/er/mermaid/er2mermaid.crete2t.hbs -o example/er/mermaid/out
npx crete2t example/featuremodel/tv.featuremodel.crete -t example/featuremodel/mermaid/fm2treeview.crete2t.hbs -o example/featuremodel/mermaid/out
npx crete2t example/featuremodel/tv.featuremodel.crete -t example/featuremodel/sysml/fm2sysml.crete2t.hbs -o example/featuremodel/sysml/out
npx crete2t example/featuremodel/coffee.featuremodel.crete -t example/featuremodel/sysml/fm2sysml.crete2t.hbs -o example/featuremodel/sysml/out
```

The SysML target renders a feature model to a `.sysml` file of `part def`s. Which specification fits which
model is declared by `{{#model <concept>}}` in the specification; the CLI does **not** enforce it, so you can
run any specification against any model and get whatever the templates make of it.

```
crete2t <model.crete> --templates <spec-file|dir> [--entry main] [--out generated]
                      [-b crete.core=<path>] [--overwrite] [--strict] [--no-validate]
```

| Flag | Meaning |
|---|---|
| `-t` | the specification file, or a directory of `*.crete2t.hbs` |
| `--entry` | template name to start from (default `main`) |
| `-o` | output directory; created recursively, defaults to `generated` |
| `-b name=path` | register an additional built-in package (`-b crete.core=<path>` replaces the kernel) |
| `--overwrite` | allow two `{{#file}}` blocks to produce the same path — it is *not* about existing files on disk |
| `--strict` | Handlebars strict mode: an unknown property throws instead of rendering empty |
| `--no-validate` | skip the validation gate; deliberate, and rarely right |

Exit `0` and one `wrote <path>` line per file, or exit `1` with the reason on stderr and **nothing
written**. A validated model is required: `generate` refuses a model with errors.

`crete.core` is resolved from the kernel of the `crete-language` package the CLI is linked against, so the
command works from any directory and always with the matching kernel; there is no fallback to `example/`.

**On the `PATH`:** `npm install -g ./packages/transform` from a clone (after building) links the workspace
package and creates the `crete2t` shim. A registry install needs `crete-language` published first.

## In VS Code

Two actions, one per side:

- **Crete2T: Generate from this Specification…** on a `*.crete2t.hbs` file (Explorer or editor) → pick the
  model from the workspace's `.crete` files.
- **Crete2T: Generate from this Model…** on a `*.crete` file (Explorer or editor) → the model is read with
  the metamodels it imports, and the picker lists the specifications that declare one of its concepts, each
  with *transforms `<concept>`*. `tv.featuremodel.crete` offers exactly `fm2treeview` and `fm2sysml`. If none
  declares a match you get a refusal naming what each specification waits for, plus **Show all
  specifications** to run one anyway.

Both then ask for the output directory (default `out` next to the model; a relative answer resolves against
that folder) and report in a notification — **Open** opens the first generated file.

Unlike the CLI it checks the disk first and lists the colliding files in a confirmation before writing.
Problems go to the **Crete2T** output channel (full text) and the notification (first line).

## Programmatically

```js
import { loadCreteModel, loadTemplates, generate } from 'crete-transform';

const [model] = await loadCreteModel(['example/er/university.er.crete'],
    [{ package: 'crete.core', resource: 'packages/language/builtins/crete.crete' }]);
const { entry, partials } = loadTemplates('example/er/sql');    // file or directory
const files = generate(model, { entry, partials });              // Map<path, content> — nothing written
```

`generate` is pure; writing is your concern (`mkdir -p` the parent, then write each entry). It throws
`ModelValidationError` unless the model is validated and error-free — `loadCreteModel` already validated
and throws first, with one line per problem. Use `loadModel` when you want the diagnostics as data:

```js
const { artifacts, diagnostics } = await loadModel(files, builtins);   // {uri, line, severity, message}
```

## When it fails

| Message | Cause |
|---|---|
| `Model has validation errors:` + list | the model is broken — fix the model, do not pass `--no-validate` |
| `error: crete.core could not be resolved from the crete-language package` | not installed/built, or run outside a tree with `crete-language`; pass `-b crete.core=<path>` |
| `Duplicate output file: <path>` | two `{{#file}}` blocks render the same name (usually a loop bug); `--overwrite` makes the last one win |
| `warning: no output files produced` | the specification has no `{{#file}}` in the entry path — check the entry template name |
| `Could not resolve reference to Artifact named 'ofType'` | pre-`:` syntax in the model or metamodel — clauses use `:ofType` |
| `"name" is a reserved name` (validation error, generation refused) | the metamodel declares a `flag`/`attribute`/`clause`/`reference` named `ast`/`name`/`concept`/`children`/`parent`/`root`/`toString` — the semantic adapter reserves these; rename the feature |
| `Cannot find module 'crete-transform'` / `'crete-language'` | `npm run build` first; run from a directory where the workspace's `node_modules` resolves |
| `Missing helper: <name>` | a query was called as `{{ q x }}` — write `{{ x.q }}` |

After changing a grammar, scoping or validator rule, re-run the affected transformation **and**
`npm test`: `packages/transform/test/er-to-sql.test.ts` is the end-to-end acceptance test and
`test/corpus.test.ts` is the model-side one.
