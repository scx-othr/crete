---
name: crete2t-authoring
description: Write or edit a Crete2T model-to-text specification — a *.crete2t.hbs file of Handlebars templates that renders a Crete model to files (code, SQL, docs). Covers the template specification format, the model context exposed by artifactProxy, the built-in helpers, {{#file}} multi-file output, query calls, and whitespace control. Use when creating a generator, adding an output format, or debugging template output.
---

# Authoring a Crete2T specification

One file, declared templates, read top to bottom — the Acceleo `.mtl` shape. Reference
implementations, all in `example/`: `sql/er2sql.crete2t.hbs` (13 templates, ER→SQL, byte-for-byte by
`er-to-sql.test.ts`), `mermaid/er2mermaid.crete2t.hbs` and `mermaid/fm2treeview.crete2t.hbs` (Mermaid
targets, `mermaid.test.ts`), and `html/fm2html.crete2t.hbs`, which generates a *working* configuration
dialog (`feature-config.test.ts`). Rationale: `docs/crete2t.md`.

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
`~` through nested tags — see `example/mermaid/fm2treeview.crete2t.hbs`, whose whole recursion is one line.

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
npx crete2t example/university.er.crete -t example/sql -o /tmp/out && cat /tmp/out/*.sql

# other targets on the same models (no engine change was needed to add them)
npx crete2t example/university.er.crete -t example/mermaid/er2mermaid.crete2t.hbs -o /tmp/out
npx crete2t example/tv.featuremodel.crete -t example/mermaid/fm2treeview.crete2t.hbs -o /tmp/out
npx crete2t example/tv.featuremodel.crete -t example/html/fm2html.crete2t.hbs -o /tmp/out
open /tmp/out/Television.html        # the HTML target is a page you click in
```

## Generating behaviour, not just text

`example/html/fm2html.crete2t.hbs` is the pattern to copy when the target should *do* something:

- Emit the model's facts as `data-*` attributes on the elements they belong to
  (`data-feature`, `data-parent`, `data-mandatory`, `data-requires`, `data-excludes`), so the markup carries
  the model instead of a re-drawn copy of it.
- Write the behaviour over those attributes, not over the model: the generated page enforces the clauses
  (transitive `requires` closure, refusal naming the clause that refused, unavailable features disabled with
  that clause as the tooltip).
- Keep the DOM-free half of that script between `/*--logic-start--*/` and `/*--logic-end--*/` markers, and
  extract it in a test (`feature-config.test.ts` does exactly that, running the rules from the *generated*
  file in `node:vm`) — that way the assertions test what the browser runs. Verify the DOM wiring separately
  in headless Chromium: copy the page, append a script that performs the clicks and writes the results into
  `document.title`, then `chrome-headless-shell --headless --dump-dom page.html | grep title`.
- HTML is whitespace-insensitive, so none of the `~` rules above apply; write ordinary nested markup.

The model must validate or the run stops with exit 1 and nothing written. For anything you keep, add a
test in `packages/transform/test/` that compares the generated file byte-for-byte — that is how
reformatting a specification becomes a loud failure instead of a silent one.
