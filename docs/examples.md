# Worked examples and output artifacts

Crete2T is best understood through the artifacts it produces. The corpus in [`../example`](../example) is grouped by language: `example/er/`,
`example/featuremodel/`, `example/classmodel/`, `example/statemachine/`, `example/usecasemodel/`,
`example/crete2/`. Each language directory holds its metamodels and models; transformations live in a
subdirectory per target (`example/er/sql/`, `example/classmodel/plantuml/`, …) with their generated
output tracked under `out/` beside the specification, and previously published reference results under
`reference/`. The corpus renders three kinds of model through five specifications to four target
notations (DDL, Mermaid, SysML v2, PlantUML); the tracked outputs can be read without running the
toolchain, and the byte-for-byte tests in `packages/transform/test/` keep them honest.

## The corpus

`example/` holds fifteen `.crete` files plus the interpreters and specifications, grouped by language
into the directories above. Each language comes with a model written against it; these are sample
files to read and edit, not a runtime library — the kernel that types them all lives in
`packages/language/builtins/crete.crete`, and every file here reaches it with a path-less
`import crete.core`.

| File | Ontological level | Role |
|---|---|---|
| `classmodel.crete` | 1 | Class-modeling language: packages, visibility, classes, interfaces, enums, properties, associations with ends and multiplicities, operations, constraints, and the `pumlModelName` query for the PlantUML target |
| `classmodel.types.crete` | 0 | Primitive type vocabulary for the class-model language (`Integer`, `Decimal`, `String`, `Boolean`) |
| `shop.classmodel.crete` | 0 | A shop domain model: interfaces, classes, enums, a `derived` property with a JS body, and five explicit associations |
| `statemachine.crete` | 1 | State-machine language: states, transitions with mandatory source/target clauses, triggers that may take parameter children, guards, entry/exit actions |
| `gumball.statemachine.crete` | 0 | The classic gumball machine, including guards and actions written as `{{ … }}` scripts |
| `usecasemodel.crete` | 1 | Use-case language with `includes` / `extends` / `specializes` relations and bidirectional actor↔use-case references |
| `plusplus.usecasemodel.crete` | 0 | A use-case model for a counter/hook application |
| `crete2.crete` | 2 | A **custom kernel**: a copy of the built-in with its root package renamed, living here as an ordinary, validated file — a kernel is privileged by how it is loaded, not by what it is |
| `usecasemodel.crete2.crete` | 1 | The use-case language once more, typed by `crete2.core` instead of the built-in — the same validator checking a language of a different kernel |
| `plusplus.usecasemodel.crete2.crete` | 0 | The counter/hook use-case model again, this time on the custom-kernel stack |
| `er.crete` | 1 | Entity–relationship language (the language of the Acceleo benchmark): entities, attributes, relationships and ends, `key` and `many` as flags, nine `query` operations |
| `university.er.crete` | 0 | The benchmark model: three entities, two relationships, a nested `address` attribute |
| `featuremodel.crete` | 1 | Feature-modelling language: recursive features, `mandatory`/`optional` flags, `requires`/`excludes` clauses, a one-root constraint, and queries — `leaves`, plus `sysmlName` and `sysmlClause` for the SysML v2 target |
| `tv.featuremodel.crete` | 0 | The television feature model — the paper's running example |
| `coffee.featuremodel.crete` | 0 | The coffee-machine feature model — second instance of the feature-modeling language |

### Invalid copies

Three deliberately broken copies live beside the valid files — `featuremodel/featuremodel-invalid.crete`
(metamodel level: reserved feature name, constraint without body, constraint without message, a child
of a disallowed type, an extension of a final concept), `featuremodel/tv-invalid.featuremodel.crete`
and `classmodel/shop-invalid.classmodel.crete` (instance level: constraint violation, requires-cycle,
unnamed instance, duplicate names, mutually exclusive flags). `invalid-corpus.test.ts` pins their exact
diagnostics; the valid-corpus regression and every count in the tool paper exclude `*-invalid.crete`.

### Interpreters

A template produces text; an interpreter produces *behaviour*. Two ship with the corpus, and both
reach the model through the same object adapter that powers `constraint` bodies, supplying the
dynamics the metamodel deliberately leaves open:

- `statemachine.interpreter.mjs` runs *any* state-machine model interactively: each step prints the
  current state and the declared variables, you enter a trigger event with optional arguments
  (`turnCrank`, `refill 5`), and the machine fires the first matching transition whose guard holds —
  or reports the refusal and stays put. Nothing about the gumball machine is hardcoded; the model
  file is the only input: `node example/statemachine/interpreter/statemachine.interpreter.mjs example/statemachine/gumball.statemachine.crete --balls=2`
- `featuremodel/app/fmconfigurator.html` is a browser-resident feature configurator; its interaction model and
  how it is checked are described under *Three targets, four specifications* below.

---

## The benchmark: ER → SQL

The classic Acceleo **ER → SQL** example is the acceptance test. It lives entirely in `example/`:

- `er/er.crete` — the entity–relationship language, with the Acceleo `[query]`s as Crete `query` operations
  (`isNested`, `sqlType`, `hasKey`, `keyAttributes`, `isTableRelationship`, `oppositeEntities`, … — nine in
  all, the ninth being `diagramType`, added for the Mermaid target) and with `key` / `many` as **flags**
  rather than boolean attributes;
- `er/university.er.crete` — the university instance (`@key attribute name`, `@many end { … }`);
- `er/sql/er2sql.crete2t.hbs` — one specification: thirteen declared templates, recursive partials with a
  threaded `prefix`, multi-file output.

`packages/transform/test/er-to-sql.test.ts` asserts the generated `university.sql` **byte-for-byte**. It
exercises, end to end: containment navigation, callable queries, recursive partials with arguments, nested
attributes, many-to-many relationship tables, and file fan-out.

For reference, the original Acceleo template is shared under `er/sql/reference/generateSql.mtl`.

## Four targets, five specifications

The corpus renders the same models to four target notations, and adding them changed neither the engine,
the CLI, nor the editor action. The **output artifact** column names the file each specification produces
from its model; every one is tracked under its target's `out/` directory.

| Specification | Model | Output artifact | Target | What the projection costs |
|---|---|---|---|---|
| `er/sql/er2sql.crete2t.hbs` | `er/university.er.crete` | [`university.sql`](../example/er/sql/out/university.sql) | DDL | nothing lost; the language was written for it |
| `er/mermaid/er2mermaid.crete2t.hbs` | `er/university.er.crete` | [`university.mmd`](../example/er/mermaid/out/university.mmd) | Mermaid `erDiagram` | ignores `isTableRelationship` (a diagram has no use for relational decomposition) and appends a relationship's attributes to the edge label; cannot show optionality, because the ER language records only `many` |
| `featuremodel/mermaid/fm2treeview.crete2t.hbs` | `featuremodel/tv.featuremodel.crete` | [`Television.mmd`](../example/featuremodel/mermaid/out/Television.mmd) | Mermaid `treeView-beta` | the notation carries neither modality nor cross-tree clauses, so they become `## ` annotation text |
| `featuremodel/sysml/fm2sysml.crete2t.hbs` | `featuremodel/tv.featuremodel.crete`, `featuremodel/coffee.featuremodel.crete` | [`Television.sysml`](../example/featuremodel/sysml/out/Television.sysml), [`CoffeeMachineModel.sysml`](../example/featuremodel/sysml/out/CoffeeMachineModel.sysml) | SysML v2 text | modality survives as multiplicity (`optional` → `[0..1]`); cross-tree clauses have no place in a part structure and survive only as `//` comments |
| `classmodel/plantuml/class2puml.crete2t.hbs` | `classmodel/shop.classmodel.crete` | [`shop.puml`](../example/classmodel/plantuml/out/shop.puml) | PlantUML class diagram | interfaces and enums are not drawn, so declared behavior and literal vocabularies drop out, and the enum-typed attribute with them; member visibility collapses to public, constructors print as `Class(...) : undefined` |

The expected PlantUML listing is the output of a previously published class-diagram tool for this
example (`example/classmodel/plantuml/reference/Shop.puml`; reference withheld while the companion
paper is in double-blind review); the transform suite compares `shop.puml` to it line by line modulo
whitespace, and asserts the tracked file itself byte for byte.

The last row is the one worth the space, because of what it *does not* carry. A part definition says how a
product is built, not which selections are legal; SysML v2 constraint expressions would be a second, larger
mapping, so the specification projects the clauses as comments (`sysmlClause`) and their enforcement is
the province of the **feature configurator** ([`../example/featuremodel/app`](../example/featuremodel/app)), which interprets
`requires` / `excludes` live while a user configures. Generation and interpretation are the two ways to
fill a gap the language leaves open — two independent targets of the same source, the first filling it by
*transformation*, the second by *interpretation*:

- one self-contained page, `example/featuremodel/app/fmconfigurator.html` (`node example/featuremodel/app/build.mjs` rebuilds it);
- the UI is minimal and upload-only: a `*.featuremodel.crete` file arrives through the file input, and the
  page offers validation and selection — no bundled models, no per-model file is ever generated;
- the page parses and validates with the real Crete services, kernel embedded and registered as the
  `crete.core` built-in, then builds the configuration tree through the object adapter and refuses
  selections with the clause that refuses them;
- where Node runs model bodies in an isolated `node:vm`, the browser runs them through a `Function`-based
  shim (`app/src/vm-shim.mjs`): the same empty world, no timeout.

The configurator's interaction rules were checked in a headless browser: upload `tv.featuremodel.crete`,
select `uhdp`, attempt `hd` (refused — `uhdp excludes hd`), attempt to clear `standby` (refused —
`standby is required by power`). The tracked `.sysml` output is asserted by the transform suite
(`packages/transform/test/sysml.test.ts`), against the standalone pipeline, not the page.

## Regenerating the artifacts

The outputs under each target's `out/` directory are committed so reviewers can read them; regenerate them from the
repository root (after `npm install && npm run langium:generate && npm run build`):

```bash
node packages/transform/bin/crete2t.mjs example/er/university.er.crete         -t example/er/sql/er2sql.crete2t.hbs                 -o example/er/sql/out
node packages/transform/bin/crete2t.mjs example/er/university.er.crete         -t example/er/mermaid/er2mermaid.crete2t.hbs         -o example/er/mermaid/out
node packages/transform/bin/crete2t.mjs example/featuremodel/tv.featuremodel.crete     -t example/featuremodel/mermaid/fm2treeview.crete2t.hbs -o example/featuremodel/mermaid/out
node packages/transform/bin/crete2t.mjs example/featuremodel/tv.featuremodel.crete     -t example/featuremodel/sysml/fm2sysml.crete2t.hbs     -o example/featuremodel/sysml/out
node packages/transform/bin/crete2t.mjs example/featuremodel/coffee.featuremodel.crete -t example/featuremodel/sysml/fm2sysml.crete2t.hbs     -o example/featuremodel/sysml/out
node packages/transform/bin/crete2t.mjs example/classmodel/shop.classmodel.crete       -t example/classmodel/plantuml/class2puml.crete2t.hbs  -o example/classmodel/plantuml/out
node example/featuremodel/app/build.mjs                                                                                                       # the configurator page
```

See [Crete2T](crete2t.md) for the engine, the adapter, and the `{{#file}}` multi-file model behind these.
