---
name: crete-metamodel-authoring
description: Write or edit a Crete metamodel — a language at ontological level 1, such as example/statemachine.crete or example/er.crete. Covers declaring concepts, flags, attributes, children, clauses, references, queries and constraints against the crete.core kernel. Use when creating a modeling language, extending an existing one, or fixing validation errors in a .crete file that declares concepts.
---

# Authoring a Crete metamodel

A metamodel is a model of the kernel: it contains *instances of `core.concept`*, written in the one
grammar every Crete file uses (`packages/language/src/crete.langium`). The kernel is
`packages/language/builtins/crete.crete` (81 lines — read it first; it is the entire vocabulary).
Format rationale and measured findings: `AGENTS.md` → *Semantic conventions to preserve* and *Findings*.

## Shape

```crete
import crete.core.*

core.package crete {                       // one @rootable artifact at the unit root
    package statemachine {                 // a namespace is nesting: one identifier per level
        @rootable @named concept stateMachine {
            @many child :ofType state
            @many child :ofType transition
            @mandatory reference initial :ofType state
        }

        @named concept state {
            flag final
            child :ofType entry
        }
    }
}
```

- Every file has exactly **one** top-level artifact and it must instantiate a `@rootable` concept
  (`error: Artifact of type X is not allowed as root` otherwise). Nest everything else inside it.
- An artifact name is **one identifier**, never dotted: `Expecting token of type 'EOF' but found \`.\``
  is what a `package a.b { … }` produces. Build a namespace by nesting packages.
- Nothing is `;`-terminated. `@` introduces a **flag**, `:` introduces a **clause**. A metamodel
  written with the old `@ofType` syntax parses but fails with
  `Could not resolve reference to Artifact named 'ofType'` — that message means *migrate to `:`*.

## Imports

| Need | Write |
|---|---|
| the kernel, no path (built-in registry) | `import crete.core.*` |
| another metamodel, by file | `import crete.classmodel from "classmodel.crete"` |
| every exported name of a file | `import crete.classmodel.types.* from "classmodel.types.crete"` |

Imports name **one** artifact each (no comma lists). Path-less imports resolve from the registry; if one
fails, the built-in was not registered — in a headless run you must pass it (see *Check it*).

## Choosing a kernel construct

| Construct | Syntax | Use for |
|---|---|---|
| `concept` | `@abstract concept typed` | a kind of thing in the language |
| `flag` | `flag final` inside a concept | a boolean that defaults to false — model writes `@final`, says nothing when it does not hold |
| `attribute` | `attribute spec :ofType string` | literal data: `string`, `number`, `boolean`, `script` |
| `child` | `@many child :ofType state` | containment: a tree edge that **defines scope**; unnamed instances allowed |
| `clause` | `@mandatory clause fromState :ofType state` | a *named relation your language authors*: model writes `:fromState S` |
| `reference` | `@mandatory reference initial :ofType state` | a language-given cross-reference resolved by qualified name: `initial = S` |
| `query` | see below | behavior that belongs to the model, callable from templates and constraints |
| `constraint` | see below | well-formedness the validator enforces |

Do not conflate the last three: `child` is containment, `reference` is language-given, `clause` is a
relation kind introduced *by this metamodel* and its semantics is yours to define. New relation
semantics belongs on `clause`.

Cardinality comes from `core.cardinality` flags: `@mandatory`, `@many`, `@unique :requires many`.
`conceptTypedProperty` adds `@reflexive` and `@acyclic`. Concept flags `root`, `named`, `unnamed`
resolve **transitively**; `abstract` and `final` are read from the declaration itself — a concrete
subclass of an abstract concept is legal, so put a new flag on the right side deliberately.
`flag unnamed :excludes named` and `flag unique :requires many` are how flag interactions are declared.

## Behavior

```crete
@named concept state {
    @many query outgoing :ofType transition {
        spec = "transitions leaving this state"
        body = {{ self.root.transition.filter(t => t.fromState.name === self.name) }}
    }

    constraint {
        message = "A final state must have no outgoing transitions."
        body = {{ !self.final || self.outgoing().length === 0 }}
    }
}
```

- A `query` has `:ofType` a type, optional `parameter` children, a `spec` string and a `body`
  of type `script`. Its body runs with `self` bound to the receiver; `self.root`, `self.parent`,
  child collections and other queries are all reachable.
- A `constraint` body states the **rule** and fires when it evaluates **falsy**. `message` is
  required (missing → warning); a body with no `{{ … }}` at all is an error. Bodies run in `node:vm`,
  500 ms each, no `require`/`process`/globals — keep them cheap and total.
- `@weak constraint` downgrades a *rule violation* to a warning; a body that throws or times out is an
  error regardless.

## Check it

Diagnostics without VS Code (`npm run build` first; run from the repository root):

```bash
node -e "
import('crete-transform').then(async ({ loadModel }) => {
  const { diagnostics } = await loadModel(['example/statemachine.crete'],
    [{ package: 'crete.core', resource: 'packages/language/builtins/crete.crete' }]);
  for (const d of diagnostics) console.log(\`\${['','error','warning','info','hint'][d.severity]}:\${d.line} \${d.message}\`);
});"
```

`line` is already 1-based; `loadModel` follows the file's `from`-imports transitively. In VS Code, press
F5 (**Run Extension**) and open the file — the same rules appear as diagnostics. `npm test` runs the
corpus regression (`test/corpus.test.ts`): a kernel or metamodel regression shows up there, so run it after
touching anything `example/` depends on.

## Traps

- `true` / `false` are reserved words: they cannot name an artifact, and `enabled = truex` is one
  identifier, not `true` + `x`.
- **Seven names are reserved by the object adapter** and cannot name a `flag`, `attribute`, `clause` or
  `reference`: `ast`, `name`, `concept`, `children`, `parent`, `root`, `toString`. The adapter resolves them
  before any feature, so a feature of that name would be unreachable through `self`; the validator reports
  `"X" is a reserved name`. `name` and `root` are included — read the identifier via `self.name` and the top
  artifact via `self.root`; do not declare a feature with those names. (This is about *declarations* on a
  `concept`; a model instance may still be named `name`, see model authoring.)
- A `{{ … }}` body cannot end in braces that serve both the object and the delimiter —
  `{{ return { a: { b: 1 }}}}` is broken input; write `{{ ({ a: { b: 1 } }) }}`.
- An attribute and a reference look identical (`x = v`). Right side an identifier ⇒ reference, a
  literal ⇒ attribute; a quoted string where a reference belongs reads as an unresolved reference.
- Names may repeat across ontological levels (`core.type` vs `classmodel.type`) and resolution is
  level-relative; qualify when in doubt.
