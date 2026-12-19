# The Crete kernel

`packages/language/builtins/crete.crete` is the whole of Crete's built-in semantics: sixteen concepts
and eleven flags, declared *in Crete itself*. Everything the tool understands about concepts,
properties, relationships and constraints is in that one file; this page maps it out.

Conventions: the DSL is all-lowercase (`concept`, not `Concept`); modifiers are **flags**, declared
with `flag` and applied with `@`; relations other than containment are **clauses** (`:name`).

---

## 1. Sentence of, instance of

Two relations are in play, and conflating them is the main source of confusion.

The **linguistic** relation is *sentence of*: every `.crete` file — kernel, metamodel or model — is
a sentence of the one grammar `crete.langium` and parses into the same abstract syntax (Section 2).
Linguistically there is one level, which is what lets one parser, one validator and one editor serve
every file.

The **ontological** relation is *instance of*: each file instantiates the level above it — a model is
an instance of its language, a language is an instance of the kernel — and the kernel instantiates
itself, which is why the stack has a top without anything above it.

```mermaid
flowchart TD
    GRAM["<b>Grammar</b><br/>crete.langium"]
    KERN["<b>Metametamodel</b><br/>crete.crete"]
    META["<b>Metamodel</b><br/>e.g. featuremodel.crete"]
    INST["<b>Model instance</b><br/>e.g. tv.featuremodel.crete"]

    KERN -.->|sentence of| GRAM
    META -.->|sentence of| GRAM
    INST -.->|sentence of| GRAM
    KERN -->|"instance of"| KERN
    META -->|instance of| KERN
    INST -->|instance of| META
```

The self-application is *ontological*: the kernel file is parsed by `crete.langium`
and checked by the same generic rules as any other file. The **ontological metamodel** of a file —
what a valid model at that level looks like — is not fixed by the tool; it is whatever the file above
happens to declare.

---

## 2. The linguistic metamodel

The abstract syntax is small enough to state as a class diagram, and it is the same for every file at
every level:

```mermaid
classDiagram
    class Unit
    class Artifact {
        name : String[0..1]
    }
    class Import {
        wildcard : Boolean[0..1]
        file : String[0..1]
    }
    class Flag
    class Clause {
        targets : Artifact[*]
    }
    class Attribute {
        values : Value[*]
    }
    class Reference {
        targets : Artifact[*]
    }

    Unit *-- Import : imports
    Unit *-- Artifact : artifacts
    Artifact *-- Artifact : children
    Artifact *-- Flag : flags
    Artifact *-- Clause : clauses
    Artifact *-- Attribute : attributes
    Artifact *-- Reference : references
```

A `Unit` owns its imports and its top-level artifacts; the `Artifact` is the single recursive node —
it owns its flags, clauses, attributes and references and nests child artifacts. Names resolve by
qualified name; the corresponding cross-references (`concept`, `artifact`, `flag`, `clause`,
`attribute`, `reference` and targets) are not drawn, and every one of them also points at an
`Artifact` — there is one node type at every level.

---

## 3. The kernel, in full

The kernel is an ordinary sentence of the same grammar, declaring sixteen concepts:

```crete
core.package crete {
    package core {
        @final @rootable concept package :extends modelElement {
            @many child :ofType package
            @many child :ofType type
        }

        @abstract concept type

        // The base of every model element: a documentation string in Markdown.
        // The qualified `core.doc` keeps the `:ofType` target on the primitive — an unqualified
        // `doc` here would resolve to the feature being declared, whose name shadows the concept.
        @abstract concept modelElement {
            attribute doc :ofType core.doc
        }

        @final @named concept primitive :extends type
        primitive string
        primitive number
        primitive boolean
        primitive script
        primitive doc

        @final concept concept :extends [type, modelElement] {
            flag rootable
            flag unnamed :excludes named
            flag named :excludes unnamed
            flag abstract :excludes final
            flag final :excludes abstract
            @many @acyclic clause extends :ofType concept
            @many child :ofType flag
            @many child :ofType property
            @many child :ofType query
            @many child :ofType constraint
        }

        @final @named concept flag :extends modelElement {
            @many clause requires :ofType flag
            @many @reflexive clause excludes :ofType flag
        }

        @abstract concept cardinality {
            flag mandatory
            flag many
            flag unique :requires many
        }

        @abstract concept property :extends cardinality

        @final concept attribute :extends [property, modelElement] {
            @mandatory clause ofType :ofType primitive
        }

        @abstract @named concept conceptTypedProperty :extends property {
            flag reflexive
            flag acyclic
            @mandatory clause ofType :ofType concept
        }

        @final concept clause :extends [conceptTypedProperty, modelElement] {
            clause oppositeOf :ofType clause
        }

        @final concept reference :extends [conceptTypedProperty, modelElement] {
            clause oppositeOf :ofType reference
        }

        @final @unnamed concept child :extends [property, modelElement] {
            @mandatory clause ofType :ofType concept
        }

        @final @named concept query :extends [cardinality, modelElement] {
            flag abstract :excludes final
            flag final :excludes abstract
            flag override
            @mandatory clause ofType :ofType type
            @many child :ofType parameter
            attribute spec :ofType doc
            attribute body :ofType script
        }

        @final @named concept parameter :extends cardinality {
            @mandatory clause ofType :ofType type
        }

        @final concept constraint :extends modelElement {
            flag weak
            attribute message :ofType string
            @mandatory attribute body :ofType script
        }
    }
}
```

---

## 4. Kernel concepts

| Concept | Flags | Meaning |
|---|---|---|
| `package` | `@final @rootable` | Namespace of nested packages and types; the only legal root of a file |
| `type` | `@abstract` | Abstract parent of everything nameable as a type |
| `modelElement` | `@abstract` | Base of the nine element concepts (`package`, `concept`, `flag`, `attribute`, `clause`, `reference`, `child`, `query`, `constraint`); contributes the `doc` attribute |
| `primitive` | `@final @named` | Scalar value type; built-ins `string`, `number`, `boolean`, `script`, `doc` |
| `concept` | `@final` | A declared type: named or unnamed, abstract or final, extending others acyclically |
| `flag` | `@final @named` | Boolean modifier with `:requires` / `:excludes` relationships |
| `cardinality` | `@abstract` | Carries `@mandatory`, `@many`, `@unique` |
| `property` | `@abstract` | Parent of all features; contributes nothing beyond cardinality |
| `attribute` | `@final` | Value-valued feature typed by a `primitive` |
| `child` | `@final @unnamed` | Containment edge typed by a `concept`; defines the tree and its scopes |
| `reference` | `@final` | Cross-reference typed by a `concept`, language-given |
| `clause` | `@final` | Cross-reference whose *kind* is authored by the metamodel — `:extends`, `:includes`, `:requires` are clauses, not built-ins |
| `conceptTypedProperty` | `@abstract @named` | Shared parent of `clause` and `reference`; adds `@reflexive`, `@acyclic` |
| `query` | `@final @named` | Behavior: `spec` in Markdown (`""" … """`), `body` in `{{ … }}` scripts; the modifier flags `@abstract`, `@final` and `@override` (below) |
| `parameter` | `@final @named` | Query parameter, typed by any `type` |
| `constraint` | `@final` | `message` plus a mandatory `body` script; `@weak` downgrades to a warning |

`property` is the abstract parent of every feature, which is what lets `@mandatory`, `@many` and
`@unique` apply uniformly to attributes, children, references and clauses. `query` and `parameter`
extend `cardinality` rather than `property`: they get bounds but none of the feature machinery, and
they are typed by `type`, so a query may return a primitive.

`modelElement` is the abstract base of the nine element concepts — `package`, `concept`, `flag`,
`attribute`, `clause`, `reference`, `child`, `query` and `constraint` all extend it — and contributes
their one shared feature: `doc`, a `""" … """` Markdown documentation string (the `doc` primitive).
A query's `spec` is typed by the same primitive. Doc literals may be indented inside the model file:
the semantic adapter strips the common minimum indent from the lines after a line break (`stripDocIndent`),
so the Markdown consumers see starts at column 0 — a heading stays a heading, not an indented code block.
The editor agrees: the crete TextMate grammar highlights the body of a `""" … """` literal with its own
indentation-tolerant Markdown rules — headings, lists, quotes, fenced code blocks, thematic breaks, escapes,
inline emphasis, links and URLs — rather than delegating to the stock Markdown grammar, so a heading is
highlighted as a heading at any indent instead of collapsing into an indented code block. One caveat:
a fenced code block must be closed — an unclosed fence leaves the rest of the file highlighted as code,
because TextMate does not end an outer region while a nested one is open.

The fourteen kernel flags: `rootable`, `named`, `unnamed`, `abstract`, `final` (on `concept`);
`mandatory`, `many`, `unique` (on `cardinality`); `reflexive`, `acyclic` (on
`conceptTypedProperty`); `abstract`, `final`, `override` (on `query`); `weak` (on `constraint`).
A language may author further flags of its own — flags are declarations, not keywords.

### Query modifiers

The `query` concept declares three modifier flags that give queries Java-like method semantics,
enforced at definition time (see [the validation rules](validation-rules.md), section *Query
modifiers*):

- `@abstract` — a contract with no body. Only `@abstract` concepts may declare abstract queries,
  and every non-abstract concept must implement each abstract query it inherits, with a body.
  Calling an abstract query without an implementation throws — the semantic adapter's backstop
  for unvalidated models; validation normally makes this unreachable.
- `@final` — a query that cannot be overridden: redeclaring a `@final` query of any supertype
  *with the same parameter signature* is rejected. Finality binds per signature, so a
  different-signature overload is still allowed. `@abstract` and `@final` are mutually exclusive.
- `@override` — the optional Java-style assertion that a supertype already defines the query with
  a compatible signature (directly or transitively); marking one without such a definition is
  rejected.

**Signatures and overloading.** A query's *signature* is its ordered parameter types (with
`@many` markers) and its return type. Java's permissive rule governs redeclaration: a
redeclaration with the *same* parameters occupies the inherited slot — it overrides, and the
return type may only narrow (covariant). A redeclaration with *different* parameters is a **new
overload** that coexists with the inherited queries — a subclass may override an inherited query
and overload it at the same time. Two same-named queries on one concept are overloads when their
parameter signatures differ; the adapter selects the overload at call time by the arguments of
the call (the most specific applicable one wins; an ambiguous or unmatched call throws, and every
call is arity/type-checked). Two branches of a diamond inheriting the same name with identical
signatures at equal depth are an **ambiguous override**, reported at definition time unless a
redeclaration resolves them. See [the validation rules](validation-rules.md), section *Query
signatures*.

`example/figure/figure.crete` is a worked example: an `@abstract` `shape` with an `@abstract`
`area` contract and a `@final` `label` that calls `area`, implemented by `circle` and `rectangle`
with `@override query area`; `shape` also carries two overloaded `format` queries selected by the
call's argument.

---

## 5. Constraints and `self`

A concept may hold `constraint` children. The `body` is JavaScript evaluated against a proxy of the
annotated artifact; falsy reports `message` as an error, or as a warning when the constraint is
`@weak`.

```crete
@final concept multiplicity {
    attribute lower :ofType number
    attribute upper :ofType number
    constraint {
        message = "Upper bound must be greater or equal lower bound."
        body = {{ self.upper >= self.lower || self.upper == -1 }}
    }
}
```

The proxy exposes a navigation surface — the same one used by query bodies and by Crete2T templates:

| Expression | Meaning |
|---|---|
| `self.name`, `self.concept` | name, and the concept it instantiates |
| `self.someFlag` | `true` when the flag is set |
| `self.someAttribute` | attribute value (or list when `@many`) |
| `self.someClause` / `self.someReference` | resolved target(s) |
| `self.children` | contained children |
| `self.parent`, `self.root` | containment ancestors |
