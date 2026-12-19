# Crete

> **VS Code extension:** prebuilt builds live in [`release/`](release/).

**Crete is a kernel-based metamodeling language with semi-concrete textual syntax.** It is a language for declaring the *languages of models*: you use Crete to define concepts, their properties, their relationships and their consistency rules, and then you write models in the resulting language — in the very same syntax. See the [metamodel diagram](docs/crete-kernel.md); readers coming from EMF will also find a [terminology crosswalk](docs/emf.md).

The syntax is *semi-concrete*: the language definition offers specific declaration types (notably *flags* and *clauses*) that make the language *almost as readable as individual concrete syntax, inspired by natural language* while offering the generality and flexibility of an abstract-syntax based modeling environment.

The semantics is defined by *scripts* executed in the modeling environment, so no code generation is required (in contrast to, e.g., EMF). The same semantic adapter is used for constraint validation, custom interpreters, and model-to-text transformations with **Crete2T**.

Crete is implemented with [Langium](https://langium.org), the TypeScript language workbench that descends from Eclipse Xtext.

---

## con·crete

The name is the thesis. Where most frameworks split the job — one notation for metamodels, a fresh grammar or editor for every model language — Crete refuses the split and lets one *concrete* syntax carry all of it. The etymology fits: Latin *creta*, "chalk" — probably borrowed from the island, whose white cliffs gave it its name — is the root of *Cretaceous*. A stratum of chalk, in which one finds the fossils of metamodels, is another fitting image for the project.

---

## The core idea

Crete has exactly **one** type of declaration and a *semi-concrete* syntax for it:

```
<@flag>* <concept> <name>? <:clause target>* { 
  <attribute | reference | child>*
}
```

This corresponds to the natural-language syntax pattern:
```
<adjective>* <noun> <name>? <:verb object>* { 
  <detailed statement>*
}
```

### Linguistic vs. ontological modeling levels

Two relations are in play — *sentence of* and *instance of* — and telling them apart is the whole idea.

- **Linguistically there is one language.** The built-in grammar `crete.langium` defines it, and every `.crete` file — kernel, metamodel or domain model — is just a *sentence of that one grammar*, parsed into the same syntax tree.
- **Ontologically there is a hierarchy.** `crete.crete` (the kernel) declares what a language *is*; a **language** — a metamodel such as `classmodel.crete` — is an instance of `crete` and declares language-specific modeling constructs and their semantics; an **instance** — a model such as `shop.classmodel.crete`, following the `instance.language.crete` naming pattern — is an instance of that language.

Most textual modeling frameworks let the *grammars* track the number of *modeling levels*, minting a fresh grammar or editor for each one. Crete instead holds the linguistic level **universal** — one grammar, one AST, one editor — while the ontological hierarchy stays open. The three levels below are *ontological* levels, all written at the single linguistic level.

### Ontological level 2 — the kernel (`crete.crete`)

`crete.crete` is written in Crete. It introduces `concept`, `flag`, `attribute`, `child`, `reference`, `clause`, `query`, `constraint`, … as instances of themselves.

```crete
@final concept concept :extends type {
    flag rootable
    flag named :excludes unnamed
    flag abstract :excludes final
    @many @acyclic clause extends :ofType concept
    @many child :ofType flag
    @many child :ofType property
    ...
}
```

### Ontological level 1 — a language (e.g., `classmodel.crete`)

The *same* syntax here declares a class modeling language with acyclic inheritance, bidirectional association ends and embedded constraints:

```crete
@final core.concept class :extends type {
    core.flag abstract
    @acyclic core.clause extends :ofType class
    @many @acyclic core.clause implements :ofType interface
    @many core.child :ofType property
    ...
}
```

### Ontological level 0 — an instance (e.g., `shop.classmodel.crete`)

A model *in* that language is a specific class model — one notation across all three levels:

```crete
@public class Customer {
    @public property name :ofType String
    @public property email :ofType String

    @public operation placeOrder :ofType Boolean {
        @in parameter order :ofType Order
        spec = "For every item, check stock, add to orders, decrement stock."
    }
}

@public association hasOrders {
    @public end customer :ofType Customer { multiplicity { lower = 1 upper = 1 } }
    @public @composite end orders :ofType Order { multiplicity { lower = 0 upper = -1 } }
}
```

---

## Executable Crete models

Crete offers two ways to give models semantics at runtime: transformation with a dedicated model-to-text language, and interpretation from a arbitrary (JavaScript) programs.

### Model-to-text

**Crete2T** specifications renders a model
of any ontological level to text with [Handlebars](https://handlebarsjs.com) templates, in the spirit of
Acceleo for EMF. The model is exposed through the semantic adapter, so a template navigates it directly,
and a specification may declare `{{#extension}}` derivations — target-exclusive queries injected into
the adapter for the run, called exactly like metamodel queries (see
[`docs/crete2t.md`](docs/crete2t.md)):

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

### Interpreters

An interpreter is an
ordinary JavaScript program that reads the live model through the semantic adapter
— the same adapter that evaluates `constraint` and `query` bodies and feeds Crete2T
templates

Two interpreters ship
with the repository, a state-machine runner and a browser-resident feature configurator; see
[`docs/examples.md`](docs/examples.md).

---

## Language features at a glance

| Concern | Mechanism |
|---|---|
| **Structure** | `concept` declarations; containment via `child`, cross-references via `reference`, user-defined relations via `clause` |
| **Typing** | `:ofType` selects the type of an attribute, child, reference or clause; subtyping via `:extends`, checked by `isCompatibleConcept` |
| **Cardinality** | `@mandatory`, `@many`, `@unique` (the latter `@requires many`) |
| **Identity** | `@named` / `@unnamed`, with duplicate names in a scope rejected |
| **Inheritance** | `@acyclic clause extends :ofType concept`, with inherited children, flags and properties resolved transitively |
| **Stereotypes** | user-declared `flag`s with `@requires` and `@excludes` relationships |
| **Boolean properties** | a property that is only ever *set* or *not set* is a `flag`, not a boolean attribute: `flag key` on the concept, `@key attribute name` in the model |
| **Bidirectionality** | `:oppositeOf` on clauses and references; `@reflexive` requires both directions |
| **Well-formedness** | built-in rules (see `crete-validator.ts`) plus user `constraint`s with `weak` severity |
| **Behavior** | `spec` (natural language) and `body` (`{{ … }}` JavaScript) on queries and constraints; the scanner tracks brace depth, so object literals, strings and comments are safe |
| **Query modifiers** | `@abstract`, `@final` and `@override` on queries — abstract contracts, non-overridable methods and Java-style override assertions, enforced at definition time (see [`docs/validation-rules.md`](docs/validation-rules.md)) |
| **Signatures & overloading** | Queries carry a signature (ordered parameter types + return type); a same-parameter redeclaration overrides (return may only narrow), a different-parameter one is a new overload — a subclass may override and overload at the same time; the call's arguments select the overload at call time |
| **Values** | `x = 1` for a single value or reference, `x = [1, 2]` / `:rel [a, b]` for a list; `true` and `false` are reserved words |
| **Surface syntax** | one body, `{ … }`, for attributes, references and children alike; no terminators anywhere, `@` for flags and `:` for clauses |
| **Modularity** | `import X from "file.crete"` for a file, or `import crete.core` with no path for a built-in package contributed by the hosting extension; `.*` makes an import a wildcard |

---

## Repository layout

| Path | Contents |
|---|---|
| `packages/language` | The Crete language: grammar, generated AST, scoping, validation, semantic highlighting — and `builtins/crete.crete`, the kernel |
| `packages/extension` | VS Code extension: language client, TextMate grammar, language configuration, and `crete.core` contributed as a built-in |
| `packages/transform` | The Crete2T engine: model-to-text on Handlebars: render a model of any level to files (see *Model-to-text*) |
| `example/` | Worked examples: metamodels and models, two interpreters, and five Crete2T specifications — see [`docs/examples.md`](docs/examples.md) |
| `agents/skills/` | Six agent skills (Agent Skills format, loaded via `.pi/settings.json`) — see *Agent skills* |
| `docs/` | Metamodel diagram, EMF crosswalk, and the Crete2T guide (`crete2t.md`) |

The Langium-generated sources (`packages/language/src/generated/`) and build output (`out/`) are excluded from version control.

---

## Getting started with Crete in VS Code

Prepare the environment in the terminal:

```bash
npm install
npm run langium:generate   # generate AST, grammar and module into src/generated
npm run build              # compile language + extension
npm run watch              # incremental compilation of all workspaces
```

Then, in VS Code, run the **Run Extension** configuration (<kbd>F5</kbd>) to open an extension development host with Crete support, and open any file from `example/`. The **Attach to Language Server** configuration (port 6009) lets you debug validation and scoping directly.

### Running a transformation

Every specification runs the same way — a model as input, a transformation specification compatible with the model's language, and an output directory.

```bash
npx crete2t example/er/university.er.crete -t example/er/sql -o example/er/sql/out
```

To put `crete2t` on your `PATH`,
install it from a clone (after `npm run build`):

```bash
npm install -g ./packages/transform     # or: cd packages/transform && npm link
crete2t example/er/university.er.crete -t example/er/sql -o out
```

### …or from inside VS Code

Start from either side of the transformation:

- Right-click a `*.crete2t.hbs` specification → **Crete2T: Generate from this Specification…**, then pick the input model.
- Right-click a `*.crete` model → **Crete2T: Generate from this Model…**: the model is read first, and the picker offers only the specifications that declare one of its concepts.

See [`docs/crete2t.md`](docs/crete2t.md) for the design rationale and the CLI.

### Evaluating expressions against the model

Right-click a Crete artifact → **Crete: Evaluate…** opens a browser-console-style panel beside the
editor. `self` is bound — through the semantic adapter — to the artifact under the cursor, so the
live model can be inspected and experimented with:

```js
self.children["state"].indexOf(self.initial) > -1
const names = self.children["state"].map(s => s.name); names.join(", ")
console.log(self.concept.name); self.name
```

Multiple statements and function definitions are fine; the value of the last expression is the
result. `console.log` output shows up in the panel and in the **Crete** output channel.

---

## Testing

Tests run on Vitest:

```bash
npm test
```

306 tests in two suites comprise:
- **Language (242 tests)** — parsing, scoping and validation of the kernel and of every example
  language and model, the semantic adapter (including `{{#extension}}` injection), query
  inheritance, the query modifiers, and query signatures with overloading. A corpus test loads
  all seventeen `example/` files as one workspace and asserts a 695 resolved-reference fingerprint
  and no errors or warnings.
- **Transformation (64 tests)** — every `*.crete2t.hbs` specification is run against its models
  and the output is compared byte-for-byte with the tracked files under each target's `out/` directory
  (the ER→SQL benchmark included), plus the extension/import machinery of the specification loader.

---

## Agent skills

The repository ships six [Agent Skills](https://agentskills.io) under `agents/skills/`, each a
`SKILL.md` with the working recipe for one task.

| Skill | Task |
|---|---|
| `crete-metamodel-authoring` | write or edit a language — a metamodel at ontological level 1 |
| `crete-model-authoring` | write or edit a model — an instance at ontological level 0 |
| `crete-interpreter-authoring` | write a model interpreter: JavaScript over the semantic adapter (`artifactProxy`) |
| `crete-interpreter-execution` | run an interpreter against a model |
| `crete2t-authoring` | write or edit a `*.crete2t.hbs` transformation specification |
| `crete2t-execution` | run a transformation — CLI, VS Code actions, or programmatically |

---

## Further reading

- [`docs/crete-kernel.md`](docs/crete-kernel.md) — diagram and reference for the kernel metamodel
- [`docs/crete2t.md`](docs/crete2t.md) — Crete2T: minimal, pragmatic model-to-text on Handlebars
- [`docs/validation-rules.md`](docs/validation-rules.md) — every built-in well-formedness check, by category
- [`docs/scoping.md`](docs/scoping.md) — linking and scoping: exports, imports, shadowing, feature scopes
- [`docs/examples.md`](docs/examples.md) — worked examples and the tracked output artifacts (each target's `out/`) in `example/`
- [`docs/emf.md`](docs/emf.md) — Crete vs. EMF/Ecore/Xcore, including a terminology crosswalk
- [`packages/language/README.md`](packages/language/README.md) — Langium package notes
- [Langium documentation](https://langium.org/docs/learn/workflow/write_grammar/)
- [Handlebars documentation](https://handlebarsjs.com/guide/)

---

## Contributors

Names and affiliations of contributors disclosed; a conference publication currently is under double-blind review. Instructions for how to contribute to this open-source project will follow.

---

## License

Released under the [MIT License](LICENSE).