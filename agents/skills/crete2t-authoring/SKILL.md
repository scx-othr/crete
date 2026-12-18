---
name: crete2t-authoring
description: Write or edit a Crete2T model-to-text specification — a *.crete2t.hbs file of Handlebars templates that renders a Crete model to files (code, SQL, markup, docs). The specification format, the model context the semantic adapter exposes, the built-in helpers, {{#file}} output, {{#extension}} derivations, calling queries, whitespace control.
---

# Authoring a Crete2T specification

One file of named templates, read top to bottom — the Acceleo `.mtl` shape. Worked specifications under `example/<language>/<target>/`, rationale in `docs/crete2t.md`.

```hbs
{{!-- Outside declarations, text is never output: header comments live here. --}}
{{#model rootThing}}
{{#template main}}
{{#file (concat this.name ".txt")}}
{{#each (childrenOf this "item")}}{{name}}{{#if note}} — {{note}}{{/if}}{{newline}}{{/each}}
{{/file}}
{{/template}}
```

## Format

- Suffix **`.crete2t.hbs`**. Each `{{#template name}} … {{/template}}` becomes a partial; `main` is the entry (`--entry` / `entryName`).
- `{{#model Concept}}` (outside the templates) declares what it transforms — a declaration, not a block: no closing tag, stripped before the split. A model is *suitable* when any artifact at any depth carries that concept, which is what *Generate from this Model…* filters on. None declared → offered for every model; the CLI ignores declarations.
- Declarations do not nest, must balance, and are ignored inside `{{!-- … --}}`. Declaration-free files still work — one partial named after the file — and `loadTemplates(path)` takes a file *or* a directory, styles mixed.
- Templates are **trusted code** — compiled with `new Function`, not sandboxed, unlike constraint bodies.

## The context is the model

The entry template's context is `artifactProxy(model)`: exactly what a constraint's `self` sees.

| Expression | Resolves to |
|---|---|
| `{{name}}` `{{children}}` `{{parent}}` `{{root}}` `{{ast}}` | introspection — these seven (`ast`, `name`, `concept`, `children`, `parent`, `root`, `toString`) resolve before any feature and cannot be shadowed |
| `{{flag}}` · `{{attribute}}` | `true` when set, else absent (`{{#if flag}}` is the test) · literal value, array when `@many` |
| `{{clause}}` · `{{reference}}` | target proxy, or list when `@many` |
| `{{conceptName}}` · `{{this.q}}` | child collection by declared `:ofType` name, always an array, subtypes in · a `query` or an injected `{{#extension}}`, callable |

Resolution order for a name: built-ins → the element's own features (flag, attribute, clause, reference) → extensions → metamodel queries. So an extension **overrides** a same-named query for the run, and a flag of the same name wins over both. The built-ins stay domain-free — `concat`, `childrenOf`, `kindOf`, `eq`, `hasElements`, `newline`, `file`.

## Calling queries

Handlebars invokes a function found **at a path** but reads a bare name plus argument as a helper call:

```hbs
{{e.sqlType}}            ✓  calls the query with e as self
{{#if (e.hasKey)}}       ✓  subexpression → the boolean
{{#if e.hasKey}}         ✗  always true — the function object
{{ hasKey e }}           ✗  Missing helper: hasKey
{{concat ind e.sqlType}} ✗  writes the callable's source into the output
```

The last is the silent one: **a query passed as a helper argument never runs**, its source landing in the output. Use a path or subexpression for queries; pass only strings, flags and lists to helpers.

## Declaring derivations: `{{#extension}}` and `{{#import}}`

A derivation one target needs belongs here, not in the metamodel — the Acceleo `[query]` shape:

```hbs
{{#extension sqlType on attribute}}
const t = self.type ? self.type.name : '';
return t === 'integer' ? 'int' : 'varchar(255)';
{{/extension}}
```

The body is raw JavaScript, no `{{ }}` wrapper, stripped before compilation. It is injected into the adapter for the run: `{{this.sqlType}}` resolves and calls like a query. Virtual semantics — declared on a concept, it applies to that concept **and all subtypes** (the `extends` walk); the deepest declaration wins, equal depth is an error. Anything a constraint, an interpreter, or more than one target consumes stays a metamodel `query`.

`{{#import common}}` (or a path) resolves beside the importing file, transitively, and contributes **extensions only** — never templates. Same extension name from two files in one run is an error; an extension whose target concept the model does not declare fails the run. See `example/er/common.crete2t.hbs` for a extensions-only file.

## Output and whitespace

`{{#file path}}…{{/file}}` renders its body into the sink, emitting nothing inline; `generate()` returns `Map<path, content>` and writes nothing. No `{{#file}}` on the entry path → empty result. Two blocks writing one path → `Duplicate output file: <path>` unless overwrite.

| Written | Effect |
|---|---|
| `{{#template n}}` … `{{/template}}` | the break after the open and before the close tag belongs to the declaration |
| a block tag alone on a line | that line disappears |
| `{{~> frag this prefix=""~}}` | `~` eats whitespace greedily on its side |
| `{{newline}}` | a break that **is** output — mustaches are never trimmed, so "one line per item" is `{{#each xs}}{{> row}}{{newline}}{{/each}}` |

`{{#each}}` has no `separator` — use `{{#unless @last}}, {{/unless}}`. Templates run with `{ noEscape: true }`. Where lines *are* the structure, write one template line per output line, each ending in `{{newline}}`, instead of threading `~` through nested tags.

## Run diagnostics

```bash
npx crete2t path/to/model.crete -t path/to/spec.crete2t.hbs -o /tmp/out && cat /tmp/out/*
```

Needs a built workspace (`npm install && npm run langium:generate && npm run build`). Read the generated file, not just the exit code: layout bugs are invisible otherwise, and `--strict` turns a misspelled feature name into an error. After a metamodel change, run the transformation **and** `npm test` — tracked outputs under `example/` are asserted byte for byte.

## Traps

- **Never name a partial parameter** `parent`, `root`, `ast`, `name`, `concept`, `children`, `toString` — a partial hash silently shadows the adapter property. Carry a node's place as `parentName`.
- A partial's hash is visible in its own body, not inside a nested `{{#each}}`: re-pass it at every level and read loop-relative values as `../x`.
- An empty array is truthy in Handlebars: test lists with `{{#if (hasElements …)}}`.
- `{{#if x}}}` is **one** `}}}` token: a branch whose text starts with a closing brace needs a leading space (`{{#if x}} }{{else}}{{/if}}`).
- Dynamic dispatch is `{{> (kindOf this)}}`: every concept it can produce needs a partial of that exact name.
- A feature named like its concept shadows it in scope, so clause targets may need qualifying; an Ecore-style enumeration maps to a **concept plus its instances**, since `:ofType X` wants an instance.
