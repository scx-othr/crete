---
name: crete-model-authoring
description: Write or edit a Crete model — an instance at ontological level 0 of a metamodel, such as example/statemachine/gumball.statemachine.crete or example/classmodel/shop.classmodel.crete. Covers instantiating concepts, setting attributes and references, writing clauses, flags, children and {{ }} script bodies, and fixing validation errors. Use when adding or changing a .crete file that is an instance of a language rather than a declaration of one.
---

# Authoring a Crete model

A model instantiates a **metamodel**, and reaches the kernel only through it. The grammar is the same one
used by metamodels — only the ontological level differs — so the surface rules (prefixes, no terminators,
`{{ }}` scripts) are identical; see `/skill:crete-metamodel-authoring` for the shared vocabulary.

Worked examples to copy from: `example/statemachine/gumball.statemachine.crete`, `example/classmodel/shop.classmodel.crete`,
`example/er/university.er.crete`, `example/featuremodel/tv.featuremodel.crete`.

## Shape

```crete
import crete.statemachine.* from "statemachine.crete"
import crete.classmodel.types.* from "classmodel.types.crete"

stateMachine GumballMachine {          // one @rootable instance at the unit root
    initial = NoQuarter               // reference: assigned by name
    variable balls :ofType Integer    // typed child

    state NoQuarter {
        entry { body = {{ console.log("Please insert coin..."); }} }
    }
    @final state TheEnd               // flag, set on the instance

    transition :fromState NoQuarter :toState HasQuarter {
        trigger insertQuarter
        action { spec = "Print a message indicating that the money was accepted." }
    }
}
```

## The four ways to put something in an instance

| Metamodel declares | Model writes | Notes |
|---|---|---|
| `attribute spec :ofType string` | `spec = "text"` | literal; `@many` ⇒ `spec = ["a", "b"]` |
| `attribute body :ofType script` | `body = {{ … }}` | one JavaScript body; see traps |
| `reference initial :ofType state` | `initial = NoQuarter` | resolved by qualified name; qualify if ambiguous |
| `clause fromState :ofType state` | `:fromState NoQuarter` | `@many` ⇒ `:rel A B` or `:rel [A, B]` |
| `flag final` | `@final state TheEnd` | nothing to write when it does not hold |
| `child :ofType state` | `state S { … }` | containment; `@unnamed` concepts need no name |

An attribute or reference with no `@many` takes exactly one value: `x = v` appends a single element, so
`:extends A B` is one target **plus** a stray top-level artifact `B` — brackets are not optional for
multiples.

## Scripts in a model

`{{ … }}` bodies are *declarations of behavior*, not code the validator runs — with one exception: a
`constraint` body executes (it states the rule and fires when falsy). Everything else (`guard`, `action`,
`entry`, `exit`, derived property bodies) waits for an interpreter or a template, which decides what `self`
is and what the body may reach. That is why `example/statemachine/gumball.statemachine.crete` can write
`self.balls--` even though a Crete model has no mutable state of its own.

- Two flavours, and the difference is semantic: `spec = "…"` is **prose** for a human or a generator;
  `body = {{ … }}` is **executable** by an interpreter. Give an action one or the other, and say which.
- A body cannot end in a brace run shared with the delimiter: `{{ ({ a: { b: 1 } }) }}`, not
  `{{ return { a: { b: 1 }}}}`.
- A body is a program: `{{ expr }}` is fine, a top-level `return` is not (the engine wraps bodies in an
  IIFE — write `{{ return x }}` only where the language says so, e.g. query bodies).

## Levels and names

- The file is an *instance* of its metamodel and a *sentence of the same grammar*. Names may legitimately
  repeat across levels (`crete.core.type` and `crete.classmodel.type` coexist); qualify when you refer
  across a namespace boundary.
- A model file has exactly one top-level artifact, and it must instantiate a `@rootable` concept of the
  imported metamodel — `error: Artifact of type X is not allowed as root` means the concept is not
  `@rootable` or you wrote a declaration where an instance belongs.
- `Could not resolve reference to Artifact named 'Y'` almost always means a missing or over-narrow import,
  or that `Y` is declared after being referenced in a file that was not built together with this one.
- **Reserved names apply to metamodel *declarations*, not to instance identifiers.** A model artifact may be
  named anything, including a name the adapter reserves: an ER model's `entity E { attribute name }` is
  legal and `{{ this.name }}` reads its identifier. The `reservedFeatureName` rule fires only when a
  `concept` *declares* a `flag`/`attribute`/`clause`/`reference` named `ast`/`name`/`concept`/`children`/
  `parent`/`root`/`toString`.
- Keep a metamodel and its models in **separate files**. At the unit root, siblings are visible
  unqualified but their *descendants* only under a qualified prefix — so an instance in the same file as
  `core.package tmp { package lang { concept state … } }` cannot see `state`, and reports
  `Could not resolve reference to Artifact named 'state'`. Import the file and refer to the name.

## Check it

```bash
node -e "
import('crete-transform').then(async ({ loadModel }) => {
  const { diagnostics } = await loadModel(['example/statemachine/gumball.statemachine.crete'],
    [{ package: 'crete.core', resource: 'packages/language/builtins/crete.crete' }]);
  for (const d of diagnostics) console.log(\`\${['','error','warning','info','hint'][d.severity]}:\${d.line} \${d.message}\`);
});"
```

`loadModel` follows the `from`-imports transitively, so the metamodel builds with the model;
`loadCreteModel` is the same thing but throws on errors. `npm test` includes the whole `example/` corpus
with a resolved-reference fingerprint — if your edit legitimately changes what resolves, update the
fingerprint deliberately and say why in the commit message.
