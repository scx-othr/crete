# Worked examples and output artifacts

Crete2T is best understood through the artifacts it produces. The corpus in [`../example`](../example)
renders two kinds of model — the ER *university* schema and the two feature models *television* and
*coffee-machine* — through four specifications to three target notations (DDL, Mermaid, SysML v2). The
generated files under [`../example/generated`](../example/generated) are **tracked in git**, so the outputs
can be read without running the toolchain; the byte-for-byte tests in `packages/transform/test/` are what
keep them honest.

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

The corpus renders the same models to three target notations, and adding them changed neither the engine,
the CLI, nor the editor action. The **output artifact** column names the file each specification produces
from its model; every one is tracked under [`../example/generated`](../example/generated).

| Specification | Model | Output artifact | Target | What the projection costs |
|---|---|---|---|---|
| `sql/er2sql.crete2t.hbs` | `university.er.crete` | [`university.sql`](../example/generated/university.sql) | DDL | nothing lost; the language was written for it |
| `mermaid/er2mermaid.crete2t.hbs` | `university.er.crete` | [`university.mmd`](../example/generated/university.mmd) | Mermaid `erDiagram` | ignores `isTableRelationship` (a diagram has no use for relational decomposition) and appends a relationship's attributes to the edge label; cannot show optionality, because the ER language records only `many` |
| `mermaid/fm2treeview.crete2t.hbs` | `tv.featuremodel.crete` | [`Television.mmd`](../example/generated/Television.mmd) | Mermaid `treeView-beta` | the notation carries neither modality nor cross-tree clauses, so they become `## ` annotation text |
| `sysml/fm2sysml.crete2t.hbs` | `tv.featuremodel.crete`, `coffee.featuremodel.crete` | [`Television.sysml`](../example/generated/Television.sysml), [`CoffeeMachineModel.sysml`](../example/generated/CoffeeMachineModel.sysml) | SysML v2 text | modality survives as multiplicity (`optional` → `[0..1]`); cross-tree clauses have no place in a part structure and survive only as `//` comments |

The last row is the one worth the space, because of what it *does not* carry. A part definition says how a
product is built, not which selections are legal; SysML v2 constraint expressions would be a second, larger
mapping, so the specification projects the clauses as comments (`sysmlClause`) and their enforcement is
the province of the **feature workbench** ([`../example/app`](../example/app)), which interprets
`requires` / `excludes` live while a user configures. Generation and interpretation are the two ways to
fill a gap the language leaves open — and the workbench is what filling it by *interpretation* looks like:

- one self-contained page, `example/app/fmworkbench.html` (`node example/app/build.mjs` rebuilds it);
- any feature model arrives by **upload** (or the embedded Television / CoffeeMachineModel samples) — no
  per-model file is ever generated;
- the page parses and validates with the real Crete services, kernel embedded and registered as the
  `crete.core` built-in, then builds the configuration tree through the object adapter and refuses
  selections with the clause that refuses them;
- its SysML v2 pane is the Crete2T engine itself running in the browser — the `crete-transform/browser`
  export, rendering `sysml/fm2sysml.crete2t.hbs` over the same adapter;
- where Node runs model bodies in an isolated `node:vm`, the browser runs them through a `Function`-based
  shim (`app/src/vm-shim.mjs`): the same empty world, no timeout.

The workbench's interaction rules were checked in a headless browser: load each sample, select `uhdp`,
attempt `hd` (refused — `uhdp excludes hd`), attempt to clear `standby` (refused — `standby is required by
power`), and compare the SysML pane against the tracked `.sysml` output.

## Regenerating the artifacts

The files under `example/generated/` are committed so reviewers can read them; regenerate them from the
repository root (after `npm install && npm run langium:generate && npm run build`):

```bash
node packages/transform/bin/crete2t.mjs example/university.er.crete     -t example/sql/er2sql.crete2t.hbs          -o example/generated
node packages/transform/bin/crete2t.mjs example/university.er.crete     -t example/mermaid/er2mermaid.crete2t.hbs  -o example/generated
node packages/transform/bin/crete2t.mjs example/tv.featuremodel.crete   -t example/mermaid/fm2treeview.crete2t.hbs -o example/generated
node packages/transform/bin/crete2t.mjs example/tv.featuremodel.crete   -t example/sysml/fm2sysml.crete2t.hbs      -o example/generated
node packages/transform/bin/crete2t.mjs example/coffee.featuremodel.crete -t example/sysml/fm2sysml.crete2t.hbs    -o example/generated
node example/app/build.mjs                                                                                              # the workbench page
```

See [Crete2T](crete2t.md) for the engine, the adapter, and the `{{#file}}` multi-file model behind these.
