---
name: crete2t-authoring
description: Write or edit a Crete2T model-to-text specification — a *.crete2t.hbs file of Handlebars templates that renders a Crete model to files (code, SQL, docs). Covers the template specification format, the model context exposed by artifactProxy, the built-in helpers, {{#file}} multi-file output, query calls, and whitespace control. Use when creating a generator, adding an output format, or debugging template output.
---

# Authoring a Crete2T specification

One file, declared templates, read top to bottom — the Acceleo `.mtl` shape. Reference implementation:
`example/sql/er2sql.crete2t.hbs` (13 templates, ER→SQL, asserted byte-for-byte by
`packages/transform/test/er-to-sql.test.ts`). Rationale: `docs/crete2t.md`.

```hbs
{{!-- Header text outside declarations is never output — explain the transformation here. --}}
{{#template main}}
{{#file (concat this.name ".sql")}}
{{#each (childrenOf this "entity")}}{{> generateEntity}}{{newline}}{{/each}}
{{/file}}
{{/template}}

{{#template generateEntity}}
CREATE TABLE {{name}} (
    {{~> generateAttributeList this prefix=""~}}
);
{{/template}}
```

## The format

- Suffix **`.crete2t.hbs`**. Each `{{#template name}} … {{/template}}` becomes a partial; the template
  named `main` is the entry (`entryName` / `--entry` picks another).
- Declarations do **not** nest, must balance, and are ignored inside `{{!-- … --}}` comments. An
  unbalanced or duplicated declaration is a load-time error, not silent truncation.
- One template per file still works (a declaration-free file is a single partial named after the file);
  `loadTemplates(path)` takes a file *or* a directory, and the styles mix.
- Templates are **trusted code**: `Handlebars.compile` uses `new Function` and is not sandboxed, unlike
  constraint bodies.

## The context is the model

The entry template's context is `artifactProxy(model)`; navigation is the same as inside a constraint's
`self`:

| Expression | Resolves to |
|---|---|
| `{{name}}`, `{{concept}}`, `{{children}}`, `{{parent}}`, `{{root}}` | introspection (`{{ast}}` escapes to the raw AST node) |
| `{{key}}` | `true` when the flag is set, `undefined` otherwise — so `{{#if key}}` is the test |
| `{{spec}}` | an attribute's value (array when `@many`) |
| `{{fromState}}`, `{{initial}}` | clause / reference target proxy (or list) |
| `{{entity}}`, `{{attribute}}` | child collection by declared `:ofType` concept name — **always an array**, subtypes included |
| `{{sqlType}}`, `(this.hasKey)` | a `query` from the metamodel, callable |

Put domain logic in the metamodel as `query` operations, not in helpers. The built-in helpers are
deliberately domain-free: `concat`, `childrenOf`, `kindOf`, `eq`, `hasElements`, `newline`, `file`.

## Queries: the one rule that costs time

Handlebars invokes a function **found at a path**, and parses a bare name plus argument as a *helper*
call:

```hbs
{{e.sqlType}}            {{!✓ calls the query with e as self }}
{{#if (e.hasKey)}}       {{!✓ subexpression → the boolean }}
{{#if e.hasKey}}         {{!✗ always true — the function object }}
{{ hasKey e }}           {{!✗ Missing helper: hasKey }}
```

## Multi-file output

`{{#file path}}…{{/file}}` renders its body into the output sink and emits nothing inline; `generate()`
returns `Map<path, content>` and writes nothing (multi-file output is not a Handlebars concept — it is our
`[file(path)]` analogue). Emitting no `{{#file}}` at all produces an empty result, which the CLI reports as
`warning: no output files produced`. Two blocks writing the same path fail with
`Duplicate output file: <path>` unless `overwrite` is set.

## Whitespace

Handlebars is whitespace-significant. Four facts cover a specification:

| written | effect |
|---|---|
| `{{#template n}}` … `{{/template}}` | the break after the open tag and before the close tag belong to the declaration |
| a block tag alone on a line | that line disappears |
| `{{~> frag this prefix=""~}}` | eats whitespace greedily on the side the `~` is — how a continuation line contributes only the fragment |
| `{{newline}}` | a break that **is** output: a mustache is never trimmed, so "one line per item" is `{{#each …}}{{> item}}{{newline}}{{/each}}` |

`{{#each}}` has **no** `separator` option: `{{#unless @last}}, {{/unless}}` inside the loop.
Templates run with `{ noEscape: true }` — no HTML escaping.

## Traps

- **A reference that shares its concept's name shadows it.** `end.entity` in scope means a clause target
  must be qualified: `core.reference entity :ofType crete.er.entity`.
- An Ecore-style enum maps to a **concept plus its instances** (`attributeType integer`), because a
  `:ofType X` clause wants an *instance* of `X`.
- `hasElements`, not truthiness: an empty array is truthy in Handlebars.
- Dynamic dispatch is `{{> (kindOf this)}}` — a subexpression naming the partial.

## Check it

```bash
npx crete2t example/university.er.crete -t example/sql -o /tmp/out && cat /tmp/out/*.sql
```

The model must validate or the run stops with exit 1 and nothing written. For anything you keep, add a
test in `packages/transform/test/` that compares the generated file byte-for-byte — that is how
reformatting a specification becomes a loud failure instead of a silent one.
