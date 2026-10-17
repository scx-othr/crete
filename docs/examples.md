# Worked examples and output artifacts

Crete2T is best understood through the artifacts it produces. The corpus in [`../example`](../example)
renders two models — the ER *university* schema and the feature-model *television* — through four
specifications to three targets. The generated files under
[`../example/generated`](../example/generated) are **tracked in git**, so the outputs can be read without
running the toolchain; the byte-for-byte tests in `packages/transform/test/` are what keep them honest.

## The benchmark: ER → SQL

The classic Acceleo **ER → SQL** example is the acceptance test. It lives entirely in `example/`:

- `er.crete` — the entity–relationship language, with the Acceleo `[query]`s as Crete `query` operations
  (`isNested`, `sqlType`, `hasKey`, `keyAttributes`, `isTableRelationship`, `oppositeEntities`, … — nine in
  all, the ninth being `diagramType`, added for the Mermaid target) and with `key` / `many` as **flags**
  rather than boolean attributes;
- `university.er.crete` — the university instance (`@key attribute name`, `@many end { … }`);
- `sql/er2sql.crete2t.hbs` — one specification: thirteen declared templates, recursive partials with a
  threaded `prefix`, multi-file output.

`packages/transform/test/er-to-sql.test.ts` asserts the generated `university.sql` **byte-for-byte**. It
exercises, end to end: containment navigation, callable queries, recursive partials with arguments, nested
attributes, many-to-many relationship tables, and file fan-out.

## Three targets, four specifications

The corpus renders the same two models to three targets, and adding them changed neither the engine, the
CLI, nor the editor action. The **output artifact** column names the file each specification produces from
its model; every one is tracked under [`../example/generated`](../example/generated).

| Specification | Model | Output artifact | Target | What the projection costs |
|---|---|---|---|---|
| `sql/er2sql.crete2t.hbs` | `university.er.crete` | [`university.sql`](../example/generated/university.sql) | DDL | nothing lost; the language was written for it |
| `mermaid/er2mermaid.crete2t.hbs` | `university.er.crete` | [`university.mmd`](../example/generated/university.mmd) | Mermaid `erDiagram` | ignores `isTableRelationship` (a diagram has no use for relational decomposition) and appends a relationship's attributes to the edge label; cannot show optionality, because the ER language records only `many` |
| `mermaid/fm2treeview.crete2t.hbs` | `tv.featuremodel.crete` | [`Television.mmd`](../example/generated/Television.mmd) | Mermaid `treeView-beta` | the notation carries neither modality nor cross-tree clauses, so they become `## ` annotation text |
| `html/fm2html.crete2t.hbs` | `tv.featuremodel.crete` | [`Television.html`](../example/generated/Television.html) | a working configuration dialog | nothing lost; adds behaviour the language leaves open |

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

## Regenerating the artifacts

The files under `example/generated/` are committed so reviewers can read them; regenerate them from the
repository root (after `npm install && npm run langium:generate && npm run build`):

```bash
node packages/transform/bin/crete2t.mjs example/university.er.crete   -t example/sql/er2sql.crete2t.hbs          -o example/generated
node packages/transform/bin/crete2t.mjs example/university.er.crete   -t example/mermaid/er2mermaid.crete2t.hbs  -o example/generated
node packages/transform/bin/crete2t.mjs example/tv.featuremodel.crete -t example/mermaid/fm2treeview.crete2t.hbs -o example/generated
node packages/transform/bin/crete2t.mjs example/tv.featuremodel.crete -t example/html/fm2html.crete2t.hbs        -o example/generated
```

See [Crete2T](crete2t.md) for the engine, the adapter, and the `{{#file}}` multi-file model behind these.
