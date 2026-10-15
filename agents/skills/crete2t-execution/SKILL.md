---
name: crete2t-execution
description: Run a Crete2T transformation — render a .crete model with a *.crete2t.hbs specification to generated files. Covers the crete2t command line (npx, global install, flags, exit codes), the VS Code Generate action, the programmatic API, and reading its failures. Use when asked to generate, regenerate, run, verify or debug the output of a transformation.
---

# Running a Crete2T transformation

Requires a built workspace — `npm install && npm run langium:generate && npm run build` once per clone
(`packages/*/out` and `packages/language/src/generated` are gitignored).

## Command line

```bash
npx crete2t example/university.er.crete -t example/sql -o example/sql/out
```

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

Right-click a `*.crete2t.hbs` specification in the Explorer, or in the editor with that file open →
**Crete2T: Generate from this Specification…** → pick the model → name the output directory (default
`<spec folder>/out`; relative resolves against the specification's folder) → a notification reports how
many files landed where, **Open** opens the first one.

Unlike the CLI it checks the disk first and lists the colliding files in a confirmation before writing.
Problems go to the **Crete2T** output channel (full text) and the notification (first line). Manual test
recipe: `AGENTS.md` → *Verifying the VS Code action by hand*.

## Programmatically

```js
import { loadCreteModel, loadTemplates, generate } from 'crete-transform';

const [model] = await loadCreteModel(['example/university.er.crete'],
    [{ package: 'crete.core', resource: 'packages/language/builtins/crete.crete' }]);
const { entry, partials } = loadTemplates('example/sql');       // file or directory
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
| `Cannot find module 'crete-transform'` / `'crete-language'` | `npm run build` first; run from a directory where the workspace's `node_modules` resolves |
| `Missing helper: <name>` | a query was called as `{{ q x }}` — write `{{ x.q }}` |

After changing a grammar, scoping or validator rule, re-run the affected transformation **and**
`npm test`: `packages/transform/test/er-to-sql.test.ts` is the end-to-end acceptance test and
`test/corpus.test.ts` is the model-side one.
