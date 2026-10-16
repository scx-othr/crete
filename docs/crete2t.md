# Crete2T — model-to-text, minimally

**Crete2T** is a small, pragmatic model-to-text (code-generation) facility. It is not a new
transformation language. It combines two things that already exist and are well understood:

- **Crete** — a self-hosting meta-modeling language. A model is an `Artifact` tree; its meaning is
  already reachable as JavaScript through the *same* object adapter that evaluates `constraint`
  bodies (`self`).
- **[Handlebars](https://handlebarsjs.com)** — a logic-light, widely known textual template engine.

The whole approach is: *expose a Crete model as a JavaScript object, and hand it to a Handlebars
template.* There is no OCL, no new template syntax, no proprietary module system. If you know Crete
and you know Handlebars, you already know Crete2T.

```
 .crete model ─┐
               ├─► artifactProxy(model) ──► Handlebars template ──► Map<path, content>
 .crete2t.hbs ───┘        (the adapter)          (+ partials/helpers)      (you write these to disk)
```

## Design stance

| Principle | What it means here |
|---|---|
| **Reuse, don't reinvent** | The template language is Handlebars; the model navigation reuses the validator's `self` adapter. No new language is learned. |
| **Pure function** | `generate(model, template)` returns `Map<path, content>`. It never touches disk, never reads env — trivially testable and embeddable. |
| **Logic stays in the model** | Computations belong in the metamodel as Crete `query` operations, not scattered through templates. Templates *select and format*; they do not *compute*. |
| **Domain-free engine** | The engine and its helpers know nothing about any particular language. `er.crete` → SQL is just a fixture. |
| **Explicit over magic** | One block helper (`{{#file}}`) stands in for the whole multi-file story; everything else is stock Handlebars. |

The counter-position is Acceleo/EMF, whose `[query]` / `[file]` / `[for]` machinery is more powerful
and much larger. Crete2T deliberately occupies the small end: enough to render real artifacts (the
canonical ER→SQL benchmark is reproduced byte-for-byte), small enough to hold in your head.

## The object adapter

Templates navigate the model exactly as a constraint's `self` does. `artifactProxy` resolves, in order:

1. Built-ins: `name`, `concept`, `children`, `parent`, `root`, plus `ast` (the raw node, an escape hatch).
2. **Flags** — `{{ entity.abstract }}` → `true` when the flag is set, absent (so falsy) when it is not.
3. **Attributes** — `{{ parameter.lower }}` → the literal value (a list when the feature is `@many`).
4. **Clauses** — `{{ node.extends }}` → the target (proxy / list).
5. **References** — `{{ end.entity }}` → the cross-referenced element.
6. **Child collections** — `{{ package.entity }}` → contained children whose type is `entity`.
7. **Queries** — `{{ entity.oppositeEntities }}` → a *callable* (see below).

Feature names are matched on the **resolved** reference name, so a feature written with a namespace
qualifier in source is still reachable by its simple name in the template.

### Queries are callable

A `query` declared on a concept (the Crete analogue of an Acceleo `[query]`) is exposed as a function.
In a template, call it as a path:

```hbs
{{#if (this.hasKey)}} … {{/if}}          {{! boolean query  }}
{{#each (this.oppositeEntities)}} … {{/each}}   {{! collection query }}
{{ this.sqlType }}                       {{! string query   }}
```

Each call runs the query's `{{ … }}` body (in `node:vm`, with a timeout) against the element as
`self`. This is what keeps templates declarative: the interesting rules live once, in the metamodel,
and are reused by both validation and generation.

> **Handlebars detail:** a query must be reached as a *dotted path* (`this.q`). A bare `{{ q x }}` is
> parsed as a registered-helper call and fails with "Missing helper", and `{{#if x.q}}` (without the
> subexpression parentheses) is always true because it tests the function object, not its result.

## Multi-file output

Handlebars produces one string per template. Multi-file generation — the point of most real model-to-text — comes
from a single block helper, the analogue of Acceleo's `[file(path)]`:

```hbs
{{#file (concat this.name ".sql")}}
  … this block becomes the file's content …
{{/file}}
```

The helper renders its body, sends `{ path, content }` to an `OutputSink`, and emits nothing inline.
`generate` returns the sink's `Map<path, content>`. Path collisions fail by default (`overwrite: true`
allows replacement), and ordering is deterministic (insertion order).

## Templates: one specification, declared templates

A specification is **one file** that declares its templates by name — the shape an Acceleo `.mtl`
module has, and the reason a transformation reads top-to-bottom:

```hbs
{{#template main}}
{{#file (concat this.name ".sql")}}
{{#each (childrenOf this "entity")}}{{> generateEntity}}{{newline}}{{/each}}
{{/file}}
{{/template}}

{{#template generateEntity}}
CREATE TABLE {{name}} (
    {{~> generateAttributeList this prefix=""~}}
    {{~> generatePrimaryKey this prefix=""~}}
);
{{/template}}
```

- Every `{{#template name}} … {{/template}}` becomes a **partial** (`{{> generateEntity}}`); the one
  named `main` is the **entry** (`--entry` / `entryName` picks another).
- Declarations do not nest and must balance; they are ignored inside `{{!-- … --}}` comments, so a
  specification can explain its own syntax. Text outside declarations is not output — that is where
  the file's header comment lives.
- One template per file still works: a `*.crete2t.hbs` with no declarations is a single partial named
  after the file, `loadTemplates` takes a file *or* a directory, and the two styles mix.
- Templates run with `{ noEscape: true }` (this is code, not HTML). Partials take a context and hash
  arguments — `{{> generateAttributeList this prefix="address_"}}` — which is how a value like a
  column-name prefix is threaded through recursive partials. Do not name such a parameter `parent`, `root`,
  `ast`, `name`, `concept`, `children` or `toString`: those are adapter introspection properties and the
  hash shadows them silently.

### What a specification transforms

```hbs
{{#model featureModel}}
```

One line, no closing tag, read off the source before the templates are split, repeatable for several
concepts. It states which models the specification is written for, and it is the only link between a model
and its transformations: a model fits when an artifact *anywhere inside it* is typed by a declared concept
(matched on the bare or the qualified concept name). `Templates.models` carries the declaration;
`readSpecMeta(file)` reads it without compiling anything, and `suitableSpecs(model, files)` filters a set of
specification files down to the ones that fit a loaded model — which is what the editor's *Generate from
this Model…* action shows. A specification that declares nothing is offered for every model. The CLI
applies no filter: typing the command is already the decision.

### Whitespace

Handlebars is whitespace-significant: a body is output, and file layout is only layout where
Handlebars says so. Four facts cover what a specification needs:

| written | effect |
|---|---|
| `{{#template name}}` … `{{/template}}` | the line break after the opening tag and the one before the closing tag belong to the declaration, not to the body |
| a block tag alone on its line (`{{#each}}`, `{{else}}`, `{{/if}}`) | that line is dropped |
| `{{~> fragment …~}}` | whitespace on the side the `~` is written is eaten, greedily — a continuation line contributes nothing but the fragment (a partial alone on a line otherwise loses only the break *after* it) |
| `{{newline}}` | a break that **is** output: a mustache is never trimmed, so this is how a template says "one line per item" |

The ER→SQL test compares generated SQL byte-for-byte, so a reformatting that moves whitespace fails
loudly rather than silently.

### Built-in, domain-free helpers

`concat` (string building), `childrenOf` (containment by type), `kindOf` (an element's concept name,
for `{{> (kindOf this)}}` dynamic dispatch), `eq`, `hasElements` (an empty array is truthy in
Handlebars, so a length test is needed), `newline` (an output line break) and `file` (above).

## The API (`crete-transform`)

```ts
import { loadCreteModel, loadTemplates, generate } from 'crete-transform';

const [model] = await loadCreteModel(['university.er.crete'], [
  { package: 'crete.core', resource: 'packages/language/builtins/crete.crete' }
]);

const { entry, partials } = loadTemplates('./sql/er2sql.crete2t.hbs');   // or loadTemplates('./sql')
const files = generate(model, { entry, partials });   // Map<path, content>
```

`generate` **requires a validated model**: it throws `ModelValidationError` unless the model has been
validated and is error-free. `loadCreteModel` runs validation for you and throws on errors; the
lower-level `loadModel` returns `ModelLoadResult` (artifacts *and* diagnostics) when you want to
inspect problems instead of catching an exception. A deliberate `validate: false` escape hatch exists.

## The CLI (`crete2t`)

```
crete2t <model.crete> --templates <spec|dir> [--entry main] [--out generated]
                        [-b crete.core=<path>] [--overwrite] [--strict] [--no-validate]
```

It takes `crete.core` from the **kernel of the `crete-language` package it is linked against** —
`crete-language` exports `./builtins/crete.crete` and the CLI resolves it through the dependency graph,
so there is exactly one `crete.crete` on disk and it can never disagree with the parser next to it.
If it cannot be resolved the CLI stops with an error that says to install or to pass
`-b crete.core=<path>` — one kernel, no silent fallback. It resolves the model's file imports
transitively, **refuses to generate from a model with validation errors** (exit code 1, nothing
written), and otherwise writes each generated file under `--out`.

```bash
node packages/transform/bin/crete2t.mjs example/university.er.crete -t example/sql -o build/sql
```

`npx crete2t …` works inside the repository; `npm install -g ./packages/transform` (from a clone, after a
build) puts `crete2t` on the `PATH` by linking the workspace package, which is also why the kernel resolves
through `crete-language` rather than through a bundled copy. Installing from the registry would first need
`crete-language` to be published — npm resolves workspace siblings by name and version and does not
implement the `workspace:` protocol, so the dependency is written as a plain version on purpose.

## From inside VS Code

The same pipeline has UI entry points on **both sides** of the transformation. On a `*.crete2t.hbs` file,
**Crete2T: Generate from this Specification…** asks which workspace model to transform; on a `*.crete` file,
**Crete2T: Generate from this Model…** reads the model (with the metamodels it imports, because the answer
needs resolved types) and offers only the specifications whose `{{#model}}` declaration one of its concepts
satisfies — or, when nothing fits, a refusal naming what each specification waits for, with an escape hatch
to the full list. Both ask for an output directory and report what landed where. Three decisions in
`generate-command.ts` are worth stating because they are not the obvious ones:

- **The engine runs in the extension host**, not as a `crete2t` child process. The host is Node, so
  `crete-transform` is just a library: no `PATH` assumptions, no argument re-parsing, and a failed
  validation is an object to format rather than an exit code to reconstruct.
- **`generate` is pure**, which turns a hazard into a dialog. The output paths come from the
  specification's `{{#file}}` blocks and are therefore known before a byte is written, so existing files
  can be listed and confirmed *first*; declining writes nothing. A tool that wrote as it went could only
  report damage after the fact.
- **The output directory is typed, not picked.** A folder dialog cannot create a directory, and the
  default — `out` next to the model, from either side — is meant not to exist yet. Relative answers resolve
  against that folder, so the answer stays short (`out`, `../build/sql`) whichever OS the dialog runs on.

The kernel it loads is the one this extension contributes, so the action and the language server cannot
disagree about `crete.core`. The command registers before the server starts: a right-click works even when
the server does not. The interaction itself has no automated test — the parts that could be tested without
VS Code are the ones `packages/transform/test/` already pins down.

## The benchmark

The classic Acceleo **ER → SQL** example is the acceptance test. It lives entirely in `example/`:

- `er.crete` — the entity–relationship language, with the Acceleo `[query]`s as Crete `query` operations
  (`isNested`, `sqlType`, `hasKey`, `keyAttributes`, `isTableRelationship`, `oppositeEntities`, … — nine in
  all, the ninth being `diagramType`, added for the Mermaid target)
  and with `key` / `many` as **flags** rather than boolean attributes;
- `university.er.crete` — the university instance (`@key attribute name`, `@many end { … }`);
- `sql/er2sql.crete2t.hbs` — one specification: thirteen declared templates, recursive partials with a
  threaded `prefix`, multi-file output.

`packages/transform/test/er-to-sql.test.ts` asserts the generated `university.sql` **byte-for-byte**.
It exercises, end to end: containment navigation, callable queries, recursive partials with arguments,
nested attributes, many-to-many relationship tables, and file fan-out.

## Three targets, four specifications

The corpus renders the same two models to three targets, and adding them changed neither the engine, the
CLI, nor the editor action:

| Specification | Target | What the projection costs |
|---|---|---|
| `sql/er2sql.crete2t.hbs` | DDL | nothing lost; the language was written for it |
| `mermaid/er2mermaid.crete2t.hbs` | Mermaid `erDiagram` | ignores `isTableRelationship` (a diagram has no use for relational decomposition) and appends a relationship's attributes to the edge label; cannot show optionality, because the ER language records only `many` |
| `mermaid/fm2treeview.crete2t.hbs` | Mermaid `treeView-beta` | the notation carries neither modality nor cross-tree clauses, so they become `## ` annotation text |
| `html/fm2html.crete2t.hbs` | a working configuration dialog | nothing lost; adds behaviour the language leaves open |

The last row is the one worth the space. `example/tv.featuremodel.crete` renders to a single
dependency-free HTML file in which fixed features are checked and locked, choosing a feature brings in what
it `requires`, and a choice that would break an `excludes` clause is refused with the clause that refused
it. The model's facts travel as `data-*` attributes on each generated `<li>`; the constraint propagation
(the transitive `requires` closure, the refusal, the disabled-with-tooltip unavailability) is written once
in the specification, because the language declares the clauses but prescribes no enforcement. Generation
and interpretation are the two ways to fill that gap: an interpreter keeps the behaviour in the repository,
a generated artifact ships it to whoever opens the file.

To keep the generated behaviour testable, its DOM-free half sits between `/*--logic-start--*/` and
`/*--logic-end--*/` in the template; `packages/transform/test/feature-config.test.ts` extracts those rules
**from the generated file** and runs them in `node:vm`, so the assertions test the source the browser
executes. The DOM wiring was checked in headless Chromium: copy the page, append a script that performs the
clicks and writes the results into `document.title`, then dump the DOM and read the title.

## Why this is enough

Handlebars is a *view* technology and Crete already provides the *model* and its *operations*. Joining
them yields a generator that is easy to read (the template looks like the output), easy to test (a pure
function over a model), and honest about where logic belongs (the metamodel). It will not replace a
full transformation suite for very large codebases — that is not the point. As the 96-test suite shows,
it turns a model into a project's worth of text with a few dozen lines of template.
