---
name: crete2t-authoring
description: Write or edit a Crete2T model-to-text specification — a *.crete2t.hbs file of Handlebars templates that renders a Crete model to files (code, SQL, docs). Covers the template specification format, the model context exposed by artifactProxy, the built-in helpers, {{#file}} multi-file output, query calls, and whitespace control. Use when creating a generator, adding an output format, or debugging template output.
---

# Authoring a Crete2T specification

One file, declared templates, read top to bottom — the Acceleo `.mtl` shape. Reference
implementations, all in `example/`: `er/sql/er2sql.crete2t.hbs` (13 templates, ER→SQL, byte-for-byte by
`er-to-sql.test.ts`), `mermaid/er2mermaid.crete2t.hbs` and `mermaid/fm2treeview.crete2t.hbs` (Mermaid
targets, `mermaid.test.ts`), and `sysml/fm2sysml.crete2t.hbs` (feature model → SysML v2 text,
`sysml.test.ts`). Rationale: `docs/crete2t.md`.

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
- **Declare what you transform**, once per concept, outside the templates: `{{#model featureModel}}`. It has
  no closing tag, is read before the templates are split, and is what the editor's *Generate from this
  Model…* action filters on — a model fits when any artifact in it carries that concept. No declaration means
  "offered for every model"; the CLI ignores declarations entirely.
- Declarations do **not** nest, must balance, and are ignored inside `{{!-- … --}}` comments. An
  unbalanced or duplicated declaration is a load-time error, not silent truncation.
- One template per file still works (a declaration-free file is a single partial named after the file);
  `loadTemplates(path)` takes a file *or* a directory, and the styles mix.
- Templates are **trusted code**: `Handlebars.compile` uses `new Function` and is not sandboxed, unlike
  constraint bodies.

## The context is the model

The entry template's context is `artifactProxy(model)`; navigation is the same as inside a constraint's
`self`:

> **The introspection names are reserved.** `ast`, `name`, `concept`, `children`, `parent`, `root`,
> `toString` resolve before any feature and cannot be shadowed, so a metamodel may not declare a
> `flag`/`attribute`/`clause`/`reference` with one of them. In a template you always get the built-in.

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
{{concat ind e.sqlType}} {{!✗ stringifies the callable's source into the output }}
```

The last form is the silent one: **a query passed as a helper argument is resolved to its function value, not
run**, so the generated file contains the adapter's source. Reach a query through a mustache path or a
subexpression, and pass only strings, flags and lists to helpers. Related: inside `{{#each}}` a partial's
`key=value` params are one context level up, so `{{indent}}` there is `undefined` — write `{{../indent}}`.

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

For a target whose lines *are* the structure (Mermaid's indentation-based `treeView-beta`, line-per-column
output), write one template line per output line and terminate each with `{{newline}}` instead of threading
`~` through nested tags — see `example/featuremodel/mermaid/fm2treeview.crete2t.hbs`, whose whole recursion is one line.

## Traps

- **A reference that shares its concept's name shadows it.** `end.entity` in scope means a clause target
  must be qualified: `core.reference entity :ofType crete.er.entity`.
- An Ecore-style enum maps to a **concept plus its instances** (`attributeType integer`), because a
  `:ofType X` clause wants an *instance* of `X`.
- `hasElements`, not truthiness: an empty array is truthy in Handlebars.
- Dynamic dispatch is `{{> (kindOf this)}}` — a subexpression naming the partial.
- **Do not name a partial parameter `parent`, `root`, `ast`, `name`, `concept`, `children` or
  `toString`.** Those are `artifactProxy` introspection properties, and a partial hash silently shadows
  them. Carry a tree node's place down as `parentName`, not `parent`.
- A partial's hash is visible in that partial's own body, **not** from inside a nested `{{#each}}` two
  levels up: re-pass it at every level (`{{> featureNode this parentName=../parentName}}`).
- `{{#if x}}}` is **one** `}}}` token, not `}}` + `}`. A branch whose text starts with a closing brace —
  Mermaid's left-side `}|` cardinality — must open with a space: `{{#if e.many}} }|{{else}} ||{{/if}}`
  (whitespace between Mermaid tokens is insignificant).

## Check it

```bash
npx crete2t example/er/university.er.crete -t example/er/sql -o /tmp/out && cat /tmp/out/*.sql

# other targets on the same models (no engine change was needed to add them)
npx crete2t example/er/university.er.crete -t example/er/mermaid/er2mermaid.crete2t.hbs -o /tmp/out
npx crete2t example/featuremodel/tv.featuremodel.crete -t example/featuremodel/mermaid/fm2treeview.crete2t.hbs -o /tmp/out
npx crete2t example/featuremodel/tv.featuremodel.crete -t example/featuremodel/sysml/fm2sysml.crete2t.hbs -o /tmp/out
cat /tmp/out/Television.sysml
```

## What a projection carries, and what it gives up

A specification renders a model into another notation; it decides which facts survive the trip.
`example/featuremodel/sysml/fm2sysml.crete2t.hbs` is the pattern to copy for a target whose notation cannot say
everything the model says:

- Project what the target notation has a home for — here the feature tree becomes `part def`s, and modality
  becomes SysML multiplicity (`optional` → `[0..1]`). Derived strings the notation wants go in the metamodel
  as queries (`sysmlName`, `sysmlClause`), never in helpers.
- Be explicit about what the notation cannot carry. A part structure says how a product is built, not which
  selections are legal, so the cross-tree clauses survive only as `//` comments — the *enforcement* of
  `requires` / `excludes` is not the transformation's job. Behaviour over a model is what an interpreter
  adds (see the interpreter skills); the browser feature configurator (`example/statemachine/app/`) is the running
  example of that split — an interpreter target alongside, and independent of, this one.
- A recursive target that indents its output threads a hash parameter down the partial calls and re-passes it
  at each level (`{{> partDecl this indent=(concat ../indent "    ")}}`) — an ancestor partial's hash is not
  visible under a nested `{{#each}}`. Do not call it `parent`: that is an adapter introspection property.
- A literal `}` right after a mustache reads as a triple-stache close; emit closing braces as
  `{{concat indent "}"}}`.

The model must validate or the run stops with exit 1 and nothing written. For anything you keep, add a
test in `packages/transform/test/` that compares the generated file byte-for-byte — that is how
reformatting a specification becomes a loud failure instead of a silent one.
