# Crete M2T — model-to-text, minimally

**Crete M2T** is a small, pragmatic model-to-text (code-generation) facility. It is not a new
transformation language. It combines two things that already exist and are well understood:

- **Crete** — a self-hosting meta-modeling language. A model is an `Artifact` tree; its meaning is
  already reachable as JavaScript through the *same* object adapter that evaluates `constraint`
  bodies (`self`).
- **[Handlebars](https://handlebarsjs.com)** — a logic-light, widely known textual template engine.

The whole approach is: *expose a Crete model as a JavaScript object, and hand it to a Handlebars
template.* There is no OCL, no new template syntax, no proprietary module system. If you know Crete
and you know Handlebars, you already know Crete M2T.

```
 .crete model ─┐
               ├─► artifactProxy(model) ──► Handlebars template ──► Map<path, content>
 .crete.hbs ───┘        (the adapter)          (+ partials/helpers)      (you write these to disk)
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
and much larger. Crete M2T deliberately occupies the small end: enough to render real artifacts (the
canonical ER→SQL benchmark is reproduced byte-for-byte), small enough to hold in your head.

## The object adapter

Templates navigate the model exactly as a constraint's `self` does. `artifactProxy` resolves, in order:

1. Built-ins: `name`, `concept`, `children`, `parent`, `root`, plus `ast` (the raw node, an escape hatch).
2. **Flags** — `{{ entity.abstract }}` → `true` when the flag is set.
3. **Attributes** — `{{ attribute.key }}` → the literal value (a list when the feature is `@many`).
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

Handlebars produces one string per template. Multi-file generation — the point of most real M2T — comes
from a single block helper, the analogue of Acceleo's `[file(path)]`:

```hbs
{{#file (concat this.name ".sql")}}
  … this block becomes the file's content …
{{/file}}
```

The helper renders its body, sends `{ path, content }` to an `OutputSink`, and emits nothing inline.
`generate` returns the sink's `Map<path, content>`. Path collisions fail by default (`overwrite: true`
allows replacement), and ordering is deterministic (insertion order).

## Templates

- A template project is a directory of `*.crete.hbs` files. The **entry** is `main.crete.hbs`; every
  other file becomes a **partial** under its base name (`generateEntity.crete.hbs` → `{{> generateEntity}}`).
- Templates run with `{ noEscape: true }` (this is code, not HTML).
- Partials take a context and hash arguments — `{{> generateAttributeList this prefix="address_"}}` —
  which is how a value like a column-name prefix is threaded through recursive partials.

### Built-in, domain-free helpers

`concat` (string building), `childrenOf` (containment by type), `kindOf` (an element's concept name,
for `{{> (kindOf this)}}` dynamic dispatch), `eq`, `hasElements` (an empty array is truthy in
Handlebars, so a length test is needed), and `file` (above).

## The API (`crete-transform`)

```ts
import { loadCreteModel, loadTemplatesFromDir, generate } from 'crete-transform';

const [model] = await loadCreteModel(['university.er.crete'], [
  { package: 'crete.core', resource: 'crete.crete' }
]);

const { entry, partials } = loadTemplatesFromDir('./sql');
const files = generate(model, { entry, partials });   // Map<path, content>
```

`generate` **requires a validated model**: it throws `ModelValidationError` unless the model has been
validated and is error-free. `loadCreteModel` runs validation for you and throws on errors; the
lower-level `loadModel` returns `ModelLoadResult` (artifacts *and* diagnostics) when you want to
inspect problems instead of catching an exception. A deliberate `validate: false` escape hatch exists.

## The CLI (`crete-m2t`)

```
crete-m2t <model.crete> --templates <dir> [--entry main] [--out generated]
                        [-b crete.core=crete.crete] [--overwrite] [--strict] [--no-validate]
```

It registers `crete.core` automatically when the bundled kernel is found, resolves the model's file
imports transitively, **refuses to generate from a model with validation errors** (exit code 1,
nothing written), and otherwise writes each generated file under `--out`.

```bash
node packages/transform/bin/crete-m2t.mjs example/university.er.crete -t example/sql -o build/sql
```

## The benchmark

The classic Acceleo **ER → SQL** example is the acceptance test. It lives entirely in `example/`:

- `er.crete` — the entity–relationship language, with the six Acceleo `[query]`s as Crete `query`
  operations (`isNested`, `sqlType`, `hasKey`, `keyAttributes`, `isTableRelationship`, `oppositeEntities`, …);
- `university.er.crete` — the university instance;
- `sql/*.crete.hbs` — the template (recursive partials, a threaded `prefix`, multi-file output).

`packages/transform/test/er-to-sql.test.ts` asserts the generated `university.sql` **byte-for-byte**.
It exercises, end to end: containment navigation, callable queries, recursive partials with arguments,
nested attributes, many-to-many relationship tables, and file fan-out.

## Why this is enough

Handlebars is a *view* technology and Crete already provides the *model* and its *operations*. Joining
them yields a generator that is easy to read (the template looks like the output), easy to test (a pure
function over a model), and honest about where logic belongs (the metamodel). It will not replace a
full transformation suite for very large codebases — that is not the point. As the 84-test suite shows,
it turns a model into a project's worth of text with a few dozen lines of template.
