# Crete

**Crete is a self-hosting meta-modeling language.** It is a DSL for declaring the *languages of models*: you use Crete to define concepts, their properties, their relationships and their consistency rules, and then you write models in the resulting language — in the very same syntax.

Crete is implemented with [Langium](https://langium.org), the TypeScript language workbench that descends from Eclipse Xtext. If you know the Eclipse Modeling Framework, the shortest description is:

> **Crete ≈ Ecore + Xcore + UML-style constraints + multi-level modeling, rebuilt on Langium instead of EMF/Xtext.**

See [`docs/emf.md`](docs/emf.md) for the detailed comparison and [`docs/crete-core-metamodel.md`](docs/crete-core-metamodel.md) for the metamodel diagram.

---

## Nomen est omen

### con·**crete**

The name is the thesis. What makes Crete unusual is that it insists on **one concrete syntax for every level of modeling**: the kernel, the metamodel written in it, and the model written in *that* are all spelled identically and edited with the same tooling. Where EMF splits the job — Xcore for textual metamodels, a fresh grammar or editor for every model language — Crete refuses the split, and lets the *concrete* syntax carry what other frameworks hide in generated code. The etymology invites one more layer: Latin *creta*, "chalk" — probably borrowed from the island itself, whose white cliffs gave it its name — is the root of *Cretaceous*. A stratum of chalk, in which one finds the fossils of metamodels, is a fitting image for what this project is.

### Metamodeling as a philosophical discipline

Crete treats meta-modeling as a branch of the oldest strand of Western philosophy, and borrows its vocabulary accordingly.

| Ancient concept | Modeling concept |
|---|---|
| Plato's *eidos* / *idea* — the form in which particulars participate | `concept`; a model element *instantiates* a concept |
| Plato's collection and division (*synagōgē* / *diairesis*, *Sophist*) | classification and the `extends` hierarchy |
| Aristotle's *hypokeimenon* (ὑποκείμενον), "that which underlies" | the metamodel as the underlying substrate of a model |
| Porphyry's tree of genus and species | inheritance, with inherited children, flags and properties |
| *synolon* — form united with matter | an artifact: concept plus its attributes, children and clauses |
| *archē* (ἀρχή), the first principle from which everything follows | `crete.crete`, the kernel that types all other languages |

Two Cretan details are too good to pass up. **The Cave of Mount Ida** belongs to the island's mythology and to Plato's allegory of the cave: a model, on that reading, is a shadow cast on the wall by a concept, and the task of a good notation is to turn the reader around toward the metamodel. And Crete is the home of **Epimenides the Cretan**, author of "all Cretans are liars" — the classic self-referential sentence. `runtime/crete.crete` is the modeling equivalent: *concept is a concept*. EMF resolves that paradox by refusing to look at it (the kernel is bootstrapped by hand-written Java); Crete simply lives with it, because its kernel is declared in itself but *interpreted* by a host — grammar and validator — that needs no further foundation. The self-hosting loop is ontological, never operational.

---

## The core idea

Crete has exactly **one** declaration construct, `Artifact`, and **one** concrete syntax for it:

```
[@flag …] concept [name] [:clause target …] { attributes, references, children }
```

There is exactly one place to put anything: the curly-brace body. Assignments (`lower = 1`),
references (`initial = NoQuarter`) and children (`@many child :ofType parameter`) are all written
there, and **nothing is terminated**. Two sigils make that work: `@` introduces a flag, `:` introduces
a clause. Because the two differ, a new declaration can always start where the previous one is
complete — with a single sigil (Crete used `@` for both), `@weak constraint W` after an artifact would
be grammatically both *a clause of that artifact* and *the flags of the next one*.

That single construct is used at *every* level of modeling. The language defines itself (`runtime/crete.crete`), the class-modeling language is defined in it (`runtime/classmodel.crete`), and an actual class model is written in *that* (`runtime/shop.classmodel.crete`). Nothing about the syntax changes as you move between levels.

### Level 2 — the kernel (`runtime/crete.crete`)

`crete.crete` is written in Crete. It introduces `concept`, `flag`, `attribute`, `child`, `reference`, `clause`, `operation`, `constraint`, … as instances of themselves — exactly as Ecore is defined in Ecore.

```crete
@final concept concept :extends type {
    flag root
    flag named :excludes unnamed
    flag abstract :excludes final
    @many @acyclic clause extends :ofType concept
    @many child :ofType flag
    @many child :ofType property
    @many child :ofType operation
    @many child :ofType constraint
}
```

### Level 1 — a domain metamodel (`runtime/classmodel.crete`)

Here the *same* construct declares a UML-flavored class-modeling language, complete with acyclic inheritance, bidirectional association ends and embedded OCL-style invariants:

```crete
@final core.concept class :extends type {
    core.flag abstract
    @acyclic core.clause extends :ofType class
    @many @acyclic core.clause implements :ofType interface
    @many core.child :ofType property
    ...
}
```

### Level 0 — a model (`runtime/shop.classmodel.crete`)

And here is a model *in* that language — an ordinary-looking class diagram, including three nested levels of abstraction sharing one notation:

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
| `packages/language` | The Crete language: grammar, generated AST, scoping, validation, semantic highlighting |
| `packages/extension` | VS Code extension: language client, TextMate grammar, language configuration |
| `runtime/` | The Crete "standard library" — the kernel plus example metamodels and models |
| `docs/` | Metamodel diagram and the EMF comparison |

The Langium-generated sources (`packages/language/src/generated/`) and build output (`out/`) are not checked in.

### Language internals

| File | Responsibility |
|---|---|
| `packages/language/src/crete.langium` | Concrete syntax: `Unit`, `Import`, `Artifact`, `Flag`, `Clause`, `Attribute`, `Reference`, plus the `BOOL`/`NUMBER`/`STRING`/`SCRIPT` terminals |
| `packages/language/src/crete-script-token.ts` | Brace-balancing scanner for `{{ … }}` scripts, installed as a Chevrotain token pattern (a regex cannot count braces) |
| `packages/language/src/crete-scoping.ts` | Exported-symbol computation (qualified names), import resolution, and per-reference scope rules; also the shared `getSuperConcepts` / `getAllConceptChildren` / `isCompatibleConcept` helpers |
| `packages/language/src/crete-validator.ts` | ~40 well-formedness rules plus the interpreter for user-declared `constraint` bodies (JS in `{{ … }}` against an `self` proxy) |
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

Then, in VS Code, run the **Run Extension** configuration (<kbd>F5</kbd>) to open an extension development host with Crete support, and open any file from `runtime/`. The **Attach to Language Server** configuration (port 6009) lets you debug validation and scoping directly.

Tests run on Vitest:

```bash
npm test
```

---

## The runtime library

`runtime/` holds the kernel and three worked examples. Each example comes as a metamodel and a model written against it.

| File | Level | Role |
|---|---|---|
| `crete.crete` | 2 | **The kernel.** Defines `package`, `concept`, `flag`, `property` (`attribute` / `child` / `reference` / `clause`), `operation`, `parameter`, `constraint`, `primitive` |
| `classmodel.crete` | 1 | Class-modeling language: packages, visibility, classes, interfaces, enums, properties, associations with ends and multiplicities, operations, constraints |
| `classmodel.types.crete` | 0 | Primitive type vocabulary for the class-model language (`Integer`, `Decimal`, `String`, `Boolean`) |
| `shop.classmodel.crete` | 0 | A shop domain model: interfaces, classes, enums, a `derived` property with a JS body, and five explicit associations |
| `statemachine.crete` | 1 | State-machine language: states, transitions with mandatory source/target clauses, triggers that may take parameter children, guards, entry/exit actions |
| `gumball.statemachine.crete` | 0 | The classic gumball machine, including guards and actions written as `{{ … }}` scripts |
| `usecasemodel.crete` | 1 | Use-case language with `includes` / `extends` / `specializes` relations and bidirectional actor↔use-case references |
| `plusplus.usecasemodel.crete` | 0 | A use-case model for a counter/hook application |
| `modules.crete` | 1 | A small stress-test metamodel exercising every kernel feature at once (`requires`/`excludes`, opposite clauses, mandatory children, `@many` numbers) |
| `abcd.modules.crete` | 0 | Model for `modules.crete`, including numeric-literal coverage and nested anonymous children |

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
| **Bidirectionality** | `:oppositeOf` on clauses and references; `@reflexive` requires both directions |
| **Well-formedness** | built-in rules (see `crete-validator.ts`) plus user `constraint`s with `weak` severity |
| **Behavior** | `spec` (natural language) and `body` (`{{ … }}` JavaScript) on operations and constraints; the scanner tracks brace depth, so object literals, strings and comments are safe |
| **Values** | `x = 1` for a single value or reference, `x = [1, 2]` / `:rel [a, b]` for a list; `true` and `false` are reserved words |
| **Surface syntax** | one body, `{ … }`, for attributes, references and children alike; no terminators anywhere, `@` for flags and `:` for clauses |
| **Modularity** | `import X from "file.crete"`, optionally `import X.* …` for wildcard imports |

---

## Relationship to EMF

Crete deliberately reuses the conceptual vocabulary of the Eclipse Modeling Framework, so the two map onto each other almost one-to-one: `concept`↔`EClass`, `package`↔`EPackage`, `attribute`↔`EAttribute`, `primitive`↔`EDataType`, `child`↔containment `EReference`, `enum`/`literal`↔`EEnum`/`EEnumLiteral`, `operation`/`parameter`↔`EOperation`/`EParameter`, `oppositeOf`↔`eOpposite`, and `constraint`↔a constraint held in an `EAnnotation`.

Where Crete departs from EMF:

- **One concrete syntax at every level** — EMF gives you textual metamodels via Xcore, but instance syntax must be produced per language (generated editor, Sirius, …).
- **Extension mechanisms are language elements** — `flag` and `clause` replace `EAnnotation` and UML profiles.
- **Richer declarative well-formedness** — `@acyclic`, `@reflexive`, `@root`, `@final`, `@named`, `@requires`/`@excludes`, none of which Ecore can express.
- **Constraints live next to the feature they constrain**, with an executable body, rather than in a side-car OCL document.

Conversely, EMF still offers a great deal that Crete does not: a reflective API, XMI/JSON persistence with proxy resolution and change notification, generics, code generation, a full view/tooling layer (Sirius, Treehouse) and a transformation ecosystem (ATL, VIATRA, QVTo). These gaps — and a possible `.ecore` exporter that would turn Crete into a textual front-end for EMF tooling — are discussed in [`docs/emf.md`](docs/emf.md).

---

## Further reading

- [`docs/crete-core-metamodel.md`](docs/crete-core-metamodel.md) — diagram and reference for the kernel metamodel
- [`docs/emf.md`](docs/emf.md) — Crete vs. EMF/Ecore/Xcore, including a terminology crosswalk
- [`packages/language/README.md`](packages/language/README.md) — Langium package notes
- [Langium documentation](https://langium.org/docs/learn/workflow/write_grammar/)
