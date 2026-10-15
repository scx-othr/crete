# The Crete kernel metamodel

`packages/language/builtins/crete.crete` is the whole of Crete's built-in semantics. Everything the tool understands about concepts, properties, relationships and constraints is declared there — *in Crete itself*. This page maps that file out.

Conventions used below: class names are capitalized as in UML, but the DSL spells them lowercase (`concept`, `not Concept`). Stereotypes are the Crete flags attached to each declaration.

---

## 1. The three levels at once

The same construct and the same tooling serve all three levels. Each file is an ordinary Crete model; each level is typed by the one above.

The hierarchy is **ontological**: `crete` declares what a language *is*, a *language* (a metamodel) declares what a model *is*, and a model is an *instance* of its language — the kernel → language → instance chain. **Linguistically**, by contrast, all three sit at a single level: every file is a sentence of the one grammar `crete.langium` and parses to the same `Artifact` tree. Keeping the two apart is what lets one concrete syntax carry an open-ended hierarchy.

```mermaid
flowchart TD
    subgraph L2["Ontological level 2 — kernel"]
        KERNEL["packages/language/builtins/crete.crete<br/><br/>defines concept, flag, property,<br/>clause, attribute, child, reference,<br/>query, parameter, constraint"]
    end
    subgraph L1["Ontological level 1 — languages"]
        CM["example/classmodel.crete<br/><br/>defines class, interface, enum,<br/>property, association, end"]
        SM["example/statemachine.crete<br/><br/>defines stateMachine, state,<br/>transition, trigger, guard"]
        UC["example/usecasemodel.crete<br/><br/>defines useCaseModel, actor,<br/>useCase, extensionPoint"]
    end
    subgraph L0["Ontological level 0 — instances"]
        SHOP["example/shop.classmodel.crete"]
        GUM["example/gumball.statemachine.crete"]
        PP["example/plusplus.usecasemodel.crete"]
    end

    KERNEL -.->|"types"| CM
    KERNEL -.->|"types"| SM
    KERNEL -.->|"types"| UC
    CM -.->|"types"| SHOP
    SM -.->|"types"| GUM
    UC -.->|"types"| PP
    KERNEL ==>|"self-application"| KERNEL
```

`crete.crete` typing itself is the bootstrapping step that makes Crete *self-hosting*: `concept` is declared as an instance of `concept`, exactly as `EClass` is an instance of `EClass` in `Ecore.ecore`. The bootstrap is only *ontologically* circular — operationally the kernel is interpreted by a host that does not itself use Crete: the Langium grammar `crete.langium` plus the generic rules in `crete-validator.ts`. This mirrors EMF, where `Ecore.ecore` is bootstrapped by hand-written Java rather than by an Ecore parser.

---

## 2. The classification hierarchy

```mermaid
classDiagram
    direction TB

    class Type {
        <<abstract>>
    }
    class Primitive {
        <<final, named>>
    }
    class Concept {
        <<final>>
    }
    class Cardinality {
        <<abstract>>
    }
    class Property {
        <<abstract>>
    }
    class Attribute {
        <<final>>
    }
    class ConceptTypedProperty {
        <<abstract, named>>
    }
    class Child {
        <<final, unnamed>>
    }
    class Clause {
        <<final>>
    }
    class Reference {
        <<final>>
    }
    class Query {
        <<final, named>>
    }
    class Parameter {
        <<final, named>>
    }
    class Flag {
        <<final, named>>
    }
    class Constraint {
        <<final>>
    }
    class Package {
        <<final, root>>
    }

    Type <|-- Primitive
    Type <|-- Concept

    Cardinality <|-- Property
    Cardinality <|-- Query
    Cardinality <|-- Parameter

    Property <|-- Attribute
    Property <|-- ConceptTypedProperty
    Property <|-- Child

    ConceptTypedProperty <|-- Clause
    ConceptTypedProperty <|-- Reference

    Package "1" --> "0..*" Package : child
    Package "1" --> "0..*" Type : child
    Concept "1" --> "0..*" Flag : child
    Concept "1" --> "0..*" Property : child
    Concept "1" --> "0..*" Query : child
    Concept "1" --> "0..*" Constraint : child
    Query "1" --> "0..*" Parameter : child
```

Two things to notice.

**`Property` is the abstract parent of every feature**, which is what lets the cardinality flags `@mandatory`, `@many`, `@unique` apply uniformly to attributes, children, references and clauses.

**`Query` and `Parameter` inherit from `Cardinality`, not from `Property`.** They get bounds but none of the feature machinery of the `Property` subtree, and they are typed by `Type` rather than by `Concept` — so a query may return a primitive, and a parameter may be a primitive or a concept. Parameters are ordinary `child` declarations, written in the braces: `query findCustomer :ofType Customer { parameter email :ofType String }`.

---

## 3. Relations and their well-formedness

The kernel distinguishes three kinds of relationship, each carrying its own well-formedness semantics.

```mermaid
classDiagram
    direction LR

    class Concept {
        <<final>>
    }
    class Primitive {
        <<final, named>>
    }
    class Flag {
        <<final, named>>
    }
    class Child {
        <<final, unnamed>>
    }
    class Attribute {
        <<final>>
    }
    class Reference {
        <<final>>
    }
    class Clause {
        <<final>>
    }

    Concept "0..*" --> "1" Primitive : ofType, mandatory
    Child "0..*" --> "1" Concept : ofType, mandatory
    Reference "0..*" --> "1" Concept : ofType, mandatory
    Clause "0..*" --> "1" Concept : ofType, mandatory

    Concept "0..*" --> "0..*" Concept : extends, acyclic
    Flag "0..*" --> "0..*" Flag : requires
    Flag "0..*" --> "0..*" Flag : excludes, reflexive
    Reference "0..*" --> "0..*" Reference : oppositeOf
    Clause "0..*" --> "0..*" Clause : oppositeOf

    Concept --> Flag : declares
    Concept --> Child : declares
    Concept --> Attribute : declares
    Concept --> Reference : declares
    Concept --> Clause : declares
```

| Relationship | Declared as | Containment? | Resolved by | Extra rules |
|---|---|---|---|---|
| `child` | `child :ofType C` | yes — a tree edge, participates in scoping | nesting position (`@unnamed` allowed) | type compatibility, `@mandatory`, `@many` |
| `reference` | `reference r :ofType C` | no — a cross-reference | qualified name | type compatibility, `@acyclic`, `@reflexive`, `:oppositeOf`, cardinality |
| `clause` | `clause c :ofType C` | no — but **declared by the metamodel author**, not built in | qualified name | same as `reference`, plus `@mandatory` presence checks |

The distinction between `reference` and `clause` is the architecturally interesting one. A `reference` is a fixed, language-given relation; a `clause` is a *user-invented relation kind* whose name, type, cardinality and constraints are supplied by the metamodel — `:extends`, `:implements`, `:includes`, `:fromState`, `:dependsOn` in the examples are all clauses. In EMF there is no counterpart: at the metamodel level every such relation simply *is* an `EReference`, so its name and intent are not themselves modeled entities.

---

## 4. Kernel reference

| Kernel concept | Stereotypes | Meaning | Ecore counterpart |
|---|---|---|---|
| `package` | `@final @root` | Namespace holding nested packages and types; the only legal root of a file | `EPackage` |
| `type` | `@abstract` | Abstract parent of everything that can name a type | `EClassifier` |
| `primitive` | `@final @named` | Scalar value type; built-ins `string`, `number`, `boolean`, `script` | `EDataType` |
| `concept` | `@final` | A declared type: may be abstract or final, named or unnamed, and may extend others | `EClass` |
| `flag` | `@final @named` | Boolean stereotype with `@requires` / `@excludes` relationships | `EAnnotation` / UML stereotype |
| `cardinality` | `@abstract` | Carries `@mandatory`, `@many`, `@unique` | `lowerBound` / `upperBound` / `unique` |
| `property` | `@abstract` | Parent of all features; contributes nothing beyond cardinality | `EStructuralFeature` |
| `attribute` | `@final` | Value-valued feature typed by a `primitive` | `EAttribute` |
| `child` | `@final @unnamed` | Containment edge typed by a `concept` | containment `EReference` |
| `reference` | `@final` | Cross-reference typed by a `concept` | non-containment `EReference` |
| `clause` | `@final` | Metamodel-defined relation typed by a `concept` | *(no counterpart)* |
| `conceptTypedProperty` | `@abstract @named` | Shared parent of `clause` and `reference`; adds `@reflexive`, `@acyclic` | *(no counterpart)* |
| `query` | `@final @named` | Behavior: `spec` (natural language) and `body` (`{{ … }}`) | `EOperation` |
| `parameter` | `@final @named` | Query parameter, typed by any `type` | `EParameter` |
| `constraint` | `@final` | `errorMessage` plus a mandatory `body` script; `@weak` downgrades it to a warning | constraint in `EAnnotation`, checked by OCL |

### Flags the kernel defines for `concept`

| Flag | Effect | Enforced by |
|---|---|---|
| `root` | may appear at the top level of a file | `rootConcept` |
| `named` | instance must carry a name, unique in its scope | `named`, `uniqueNameInScope` |
| `unnamed` | instance must not carry a name | `unnamed` |
| `abstract` | may not be instantiated | `nonAbstractConcept` |
| `final` | may not be extended | `finalConcept` |

### Flags shared by properties

`@mandatory`, `@many`, `@unique` (which `@requires many`); plus `@reflexive` and `@acyclic` on `clause` and `reference`.

---

## 5. Constraints and `self`

A metamodel may attach `constraint` children to any concept. Their `body` is JavaScript evaluated against a proxy of the annotated artifact; a falsy result reports `errorMessage`, as an error, or as a warning when the constraint is `@weak`.

```crete
@final core.concept multiplicity {
    core.attribute lower :ofType core.number
    core.constraint {
        errorMessage = "Upper bound must be greater or equal lower bound."
        body = {{ self.upper >= self.lower || self.upper == -1 }}
    }
}
```

The proxy exposes a deliberately small navigation surface, which doubles as the language's object protocol:

| Expression | Meaning |
|---|---|
| `self.name`, `self.concept` | name, and the concept it instantiates |
| `self.someFlag` | `true` when the flag is set |
| `self.someAttribute` | attribute value (or list when `@many`) |
| `self.someClause` / `self.someReference` | resolved target(s) |
| `self.children` | contained children |
| `self.parent`, `self.root` | containment ancestors |

---

## 6. Reading the kernel

Two levels of reading `crete.crete` are worth separating, and conflating them is the main source of confusion when learning Crete.

**As a declaration.** Every line introduces an artifact. `@final concept concept :extends type { … }` declares an artifact *named* `concept` that instantiates the concept-of-concepts.

**As a definition of a modeling language.** The children of that artifact — `flag`, `property`, `query`, `constraint` — are the *features* that any metamodel written one level up may use.

This is why the class-model example can declare `@abstract @named core.concept type`: here `core.concept` is the kernel concept being instantiated, while `type` is the *name* of the new domain-level class — a different `type` from the kernel's abstract `type`. Names are resolved relative to their level, exactly as an Ecore model can contain an `EClass` called `EClass`.
