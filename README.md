# Crete

**Crete is a kernel-based metamodeling language with semi-concrete textual syntax.** It is a DSL for declaring the *languages of models*: you use Crete to define concepts, their properties, their relationships and their consistency rules, and then you write models in the resulting language — in the very same syntax. The syntax is *semi-concrete*: the language definition offers specific declaration types (notably *flags* and *clauses*) that make the language *almost as readable as individual concrete syntax* while offering the generality and flexibility of an abstract-syntax based modeling environment.

Crete is implemented with [Langium](https://langium.org), the TypeScript language workbench that descends from Eclipse Xtext. Its distinguishing claim is a **single concrete syntax across every ontological level**: the kernel, a metamodel written in it, and a model written in *that* are spelled identically and edited with the same tooling. See the [metamodel diagram](docs/crete-kernel.md); readers coming from EMF will also find a [terminology crosswalk](docs/emf.md).

---

## con·crete

The name is the thesis. Where most frameworks split the job — one notation for metamodels, a fresh grammar or editor for every model language — Crete refuses the split and lets one *concrete* syntax carry all of it. The etymology fits: Latin *creta*, "chalk" — probably borrowed from the island, whose white cliffs gave it its name — is the root of *Cretaceous*. A stratum of chalk, in which one finds the fossils of metamodels, is a fitting image for the project.

---

## The core idea

Crete has exactly **one** declaration construct, `Artifact`, and **one** *semi-concrete* syntax for it:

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


### Linguistic vs. ontological

Two relations are in play — *sentence of* and *instance of* — and telling them apart is the whole idea.

- **Linguistically there is one language.** The grammar `crete.langium` defines it, and every `.crete` file — kernel, metamodel or domain model — is just a *sentence of that one grammar*, parsed into the same `Artifact` tree. The syntax and the tooling never change from file to file.
- **Ontologically there is a hierarchy.** `crete` (the kernel) declares what a language *is*; a **language** — a metamodel such as `classmodel.crete` — is an instance of `crete` and declares what a model *is*; an **instance** — a model such as `shop.classmodel.crete`, following the `instance.language` naming pattern — is an instance of that language.

Most frameworks let the number of *grammars* track the number of *modeling levels*, minting a fresh grammar or editor for each one. Crete instead holds the linguistic level **singular** — one grammar, one AST, one editor — while the ontological hierarchy stays open. The three levels below are *ontological* levels, all written at the single linguistic level.

### Ontological level 2 — the kernel (`packages/language/builtins/crete.crete`)

`crete.crete` is written in Crete. It introduces `concept`, `flag`, `attribute`, `child`, `reference`, `clause`, `query`, `constraint`, … as instances of themselves — exactly as Ecore is defined in Ecore.

```crete
@final concept concept :extends type {
    flag rootable
    flag named :excludes unnamed
    flag abstract :excludes final
    @many @acyclic clause extends :ofType concept
    @many child :ofType flag
    @many child :ofType property
    @many child :ofType query
    @many child :ofType constraint
}
```

### Ontological level 1 — a language (`example/classmodel/classmodel.crete`)

The *same* construct declares a UML-flavored class-modeling language, complete with acyclic inheritance, bidirectional association ends and embedded OCL-style invariants:

```crete
@final core.concept class :extends type {
    core.flag abstract
    @acyclic core.clause extends :ofType class
    @many @acyclic core.clause implements :ofType interface
    @many core.child :ofType property
    ...
}
```

### Ontological level 0 — an instance (`example/classmodel/shop.classmodel.crete`)

A model *in* that language is an ordinary-looking class diagram — one notation across all three levels:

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

## Repository layout

| Path | Contents |
|---|---|
| `packages/language` | The Crete language: grammar, generated AST, scoping, validation, semantic highlighting — and `builtins/crete.crete`, the kernel |
| `packages/extension` | VS Code extension: language client, TextMate grammar, language configuration, and `crete.core` contributed as a built-in |
| `packages/transform` | The Crete2T engine: model-to-text on Handlebars: render a model of any level to files (see *Model-to-text*) |
| `example/` | Worked examples: metamodels and models, two interpreters, and five Crete2T specifications — see [`docs/examples.md`](docs/examples.md) |
| `agents/skills/` | Six agent skills (Agent Skills format, loaded via `.pi/settings.json`) — see *Agent skills* |
| `docs/` | Metamodel diagram, EMF crosswalk, and the Crete2T guide (`crete2t.md`) |

The Langium-generated sources (`packages/language/src/generated/`) and build output (`out/`) are not checked in.

### Language internals

| File | Responsibility |
|---|---|
| `packages/language/src/crete.langium` | Concrete syntax: `Unit`, `Import`, `Artifact`, `Flag`, `Clause`, `Attribute`, `Reference`, plus the `BOOL`/`NUMBER`/`STRING`/`SCRIPT` terminals. `Import` supports both a file path (`from "file.crete"`) and a path-less built-in import (`import crete.core`) |
| `packages/language/src/crete-script-token.ts` | Brace-balancing scanner for `{{ … }}` scripts, installed as a Chevrotain token pattern (a regex cannot count braces) |
| `packages/language/src/crete-scoping.ts` | Exported-symbol computation (qualified names), import resolution, and per-reference scope rules; also the shared `getSuperConcepts` / `getAllConceptChildren` / `isCompatibleConcept` helpers |
| `packages/language/src/crete-validator.ts` | ~40 well-formedness rules plus the interpreter for user-declared `constraint` bodies (JS in `{{ … }}` against a `self` proxy, run in an isolated `node:vm` with a timeout) |
| `packages/language/src/crete-builtin-registry.ts` | Global registry of built-in packages contributed by the hosting extension, enabling path-less imports such as `import crete.core` |
| `packages/language/src/crete-tokens.ts` | Semantic highlighting (concepts, flags, clauses, properties, literals) |
| `packages/language/src/crete-module.ts` | Langium dependency-injection module: registers the services above |

Key point: the validator is **generic**. It contains no knowledge of classes, state machines or use cases; it interprets whatever `flag`, `clause`, `child`, `attribute` and `constraint` declarations a metamodel happens to make. This is what makes one implementation serve arbitrarily many modeling languages.

---

## Getting started

```bash
npm install
npm run langium:generate   # generate AST, grammar and module into src/generated
npm run build              # compile language + extension
npm run watch              # incremental compilation of all workspaces
```

Then, in VS Code, run the **Run Extension** configuration (<kbd>F5</kbd>) to open an extension development host with Crete support, and open any file from `example/`. The **Attach to Language Server** configuration (port 6009) lets you debug validation and scoping directly.

Tests run on Vitest:

```bash
npm test
```

---

## Testing

143 tests in three suites, built around one idea: *every claim the tooling makes about a model is
checked the way a user would experience it*.

- **Language (95 tests)** — parsing, scoping and validation of the kernel and of every example
  language and model. A corpus test loads all fifteen `example/` files as one workspace and asserts
  408 artifacts, 667 resolved references, and no errors or warnings; the
  reference count doubles as a regression fingerprint, so a scoping change cannot silently
  relocate a reference.
- **Transformation (48 tests)** — every `*.crete2t.hbs` specification is run against its models
  and the output is compared byte-for-byte with the tracked files under each target's `out/` directory
  (the ER→SQL benchmark included). Where a target is a document rather than code, assertions
  check structure attribute by attribute.
- **Configurator** — the browser app is driven headlessly in Chromium through the real sequence:
  upload a feature model, select a feature, attempt one that a cross-tree clause forbids, and see
  the clause itself quoted back. What the page enforces is thereby shown to be what the model
  declares.

---

## Model-to-text

Crete models are not only *checked* — they are *generated from*. `packages/transform` renders a model
of any ontological level to text with [Handlebars](https://handlebarsjs.com) templates, in the spirit of
Acceleo for EMF. The model is exposed through the very same semantic adapter that powers `constraint`
bodies, so a template navigates it directly:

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

- `{{ name }}`, `{{ concept }}`, `{{ children }}`, flags, attributes, references and clauses resolve
  exactly as they do inside a constraint's `self`.
- **`query` operations are callable** — `{{#each (this.oppositeEntities)}}…{{/each}}`,
  `{{#if (this.hasKey)}}…` — so model logic stays in the metamodel and out of the templates.
- **One specification, many templates** — a `*.crete2t.hbs` file declares its templates by name with
  `{{#template name}} … {{/template}}` and each becomes a partial, the way an Acceleo `.mtl` module
  reads; one template per file still works, and `loadTemplates()` takes a file or a directory.
- **Multi-file output** comes from a `{{#file path}}…{{/file}}` block helper; `generate()` returns a
  `Map<path, content>` and never touches disk.
- **A specification says what it transforms** — `{{#model featureModel}}` declares the concept, and a model
  fits when an artifact in it (at any depth) carries that concept. That is what the editor's
  *Generate from this Model…* action offers the right specifications from.

A `crete2t` command-line tool drives the pipeline, and generation **requires a validated model**
(it refuses a model with errors). Adding a target has never meant touching the engine, the CLI or
the editor action: a target is a specification, plus a `query` where the output wants a derived fact
the language does not yet expose. The five specifications that ship with the repository, and what each renders, are inventoried in
[`docs/examples.md`](docs/examples.md).

### Running a transformation

```bash
npx crete2t example/er/university.er.crete -t example/er/sql -o example/er/sql/out
```

Every specification runs the same way — a model in, a target file or directory, an output directory.

`crete.core` is resolved from the `crete-language` package the tool is linked against, so the command works
from any directory and always with the kernel that matches its parser. To put `crete2t` on your `PATH`,
install it from a clone (after `npm run build`):

```bash
npm install -g ./packages/transform     # or: cd packages/transform && npm link
crete2t example/er/university.er.crete -t example/er/sql -o out
```

### …or from inside VS Code

Start from either side of the transformation:

- Right-click a `*.crete2t.hbs` specification → **Crete2T: Generate from this Specification…**, then pick
  the input model.
- Right-click a `*.crete` model → **Crete2T: Generate from this Model…**: the model is read first, and the
  picker offers only the specifications that declare one of its concepts; a model no specification claims
  gets a refusal that names what each one was waiting for.

Accept or edit the output directory, and a notification reports how many files landed where; **Open** jumps
straight to the result. A model that does not validate stops the run, naming the first problem in the
notification and listing the rest in the **Crete2T** output channel. The engine runs inside the extension
host, so neither Node nor `crete2t` needs to be on your `PATH`.

See [`docs/crete2t.md`](docs/crete2t.md) for the design rationale and the CLI.

---

## Interpreters

Generation projects a model into another notation; *interpretation runs it*. An interpreter is an
ordinary JavaScript program that reads the live model through the **semantic adapter** (`artifactProxy`)
— the same adapter that evaluates `constraint` and `query` bodies against `self` and feeds Crete2T
templates — and supplies the dynamics the metamodel deliberately leaves open:

- `self.name`, `self.concept`, flags as booleans, attribute values, and clause / reference targets
  resolved by qualified name;
- `self.children`, `self.parent`, `self.root` over the containment tree;
- the metamodel's own `query` operations, so derived facts come from declarations, not from the
  interpreter.

The proxy is read-only and level-agnostic: the same navigation serves a kernel, a metamodel, or a
model instance, and interpretation never edits the model — it acts on it. Two interpreters ship
with the repository, a state-machine runner and a browser-resident feature configurator; see
[`docs/examples.md`](docs/examples.md).

---

## Agent skills

The repository ships six [Agent Skills](https://agentskills.io) under `agents/skills/`, each a
`SKILL.md` with the working recipe for one job. They are instructions a coding agent routes to and
follows; every command in them has been executed against this repository.

| Skill | Job |
|---|---|
| `crete-metamodel-authoring` | write or edit a language — a metamodel at ontological level 1 |
| `crete-model-authoring` | write or edit a model — an instance at ontological level 0 |
| `crete-interpreter-authoring` | write a model interpreter: JavaScript over the semantic adapter (`artifactProxy`) |
| `crete-interpreter-execution` | run an interpreter against a model |
| `crete2t-authoring` | write or edit a `*.crete2t.hbs` transformation specification |
| `crete2t-execution` | run a transformation — CLI, VS Code actions, or programmatically |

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
| **Values** | `x = 1` for a single value or reference, `x = [1, 2]` / `:rel [a, b]` for a list; `true` and `false` are reserved words |
| **Surface syntax** | one body, `{ … }`, for attributes, references and children alike; no terminators anywhere, `@` for flags and `:` for clauses |
| **Modularity** | `import X from "file.crete"` for a file, or `import crete.core` with no path for a built-in package contributed by the hosting extension; `.*` makes an import a wildcard |

---

## Further reading

- [`docs/crete-kernel.md`](docs/crete-kernel.md) — diagram and reference for the kernel metamodel
- [`docs/validation-rules.md`](docs/validation-rules.md) — every built-in well-formedness check, by category
- [`docs/scoping.md`](docs/scoping.md) — linking and scoping: exports, imports, shadowing, feature scopes
- [`docs/crete2t.md`](docs/crete2t.md) — Crete2T: minimal, pragmatic model-to-text on Handlebars
- [`docs/examples.md`](docs/examples.md) — worked examples and the tracked output artifacts (each target's `out/`) in `example/`
- [`docs/emf.md`](docs/emf.md) — Crete vs. EMF/Ecore/Xcore, including a terminology crosswalk
- [`packages/language/README.md`](packages/language/README.md) — Langium package notes
- [Langium documentation](https://langium.org/docs/learn/workflow/write_grammar/)
- [Handlebars documentation](https://handlebarsjs.com/guide/)

---

## License

Released under the [MIT License](LICENSE).
