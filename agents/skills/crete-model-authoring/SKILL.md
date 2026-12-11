---
name: crete-model-authoring
description: Write or edit a Crete model — an instance at ontological level 0 of some metamodel. Instantiating concepts, attributes and references, clauses, flags, children and {{ }} script bodies, and fixing validation errors in a .crete file that is an instance rather than a declaration.
---

# Authoring a Crete model

A model instantiates a **metamodel** and reaches the kernel only through it. Same grammar as a metamodel, different ontological level — same surface rules, so see `/skill:crete-metamodel-authoring`. Worked instances under `example/<language>/`.

```crete
import crete.mylang.* from "mylang.crete"
rootThing Example {              // one @rootable instance at the root
    start = First                // reference
    item First { @final }        // child · flag
    item Second :rel First       // clause
}
```

## The seven ways to put something in an instance

| Metamodel declares | Model writes | Notes |
|---|---|---|
| `attribute p :ofType string` | `p = "text"` | `@many` ⇒ `["a","b"]` |
| `attribute b :ofType script` | `b = {{ … }}` | see *Scripts* |
| `attribute d :ofType doc` | `d = """ … """` | multiline Markdown; delimiters come with the value, common indent of indented lines is stripped |
| `reference r :ofType item` | `r = First` | name or qualified name |
| `clause rel :ofType item` | `:rel First` | `@many` ⇒ `:rel [A, B]` |
| `flag f` | `@f item X` | absent means false |
| `child :ofType item` | `item X { … }` | containment; `@unnamed` needs no name |

Without `@many` every occurrence *appends*: `:rel A B` is one target **plus a stray top-level artifact `B`**. Brackets are not optional.

## Scripts

`{{ … }}` bodies declare behavior; the only body the validator runs is a `constraint` one. Guard, action and derived-property bodies wait for an interpreter or a template, which decide what `self` is and what a body may reach.

- `spec = "…"` is prose for a human or a generator; `body = {{ … }}` is executable, stored **with** its delimiters (whoever runs it strips them).
- The runner wraps a body in an IIFE and prepends `return` only when the source has neither `;` nor `return`: `{{ self.n > 1 }}` yields a value, a multi-statement body must `return`.
- A body sees `self` plus what the interpreter or template passes; nothing is imported into it.

## Names and levels

- One top-level artifact, instantiating a `@rootable` concept of the imported metamodel. `Artifact of type X is not allowed as root.` means it is not `@rootable` — or a declaration was written where an instance belongs.
- `Could not resolve reference to Artifact named 'Y'`: a missing or too-narrow import (a wildcard needs `.*`), or `Y` in a file not built with this one.
- Naming goes both ways — `Instance of named concept X must have a name.` / `Instance X of unnamed concept Y must not have a name.`
- Reserved adapter names bind **declarations**, not instances: an artifact may be called `name`, and `{{ this.name }}` still reads its identifier.
- Keep language and model in **separate files**: at the unit root siblings are visible unqualified, their descendants only qualified — a model sharing a file with its language cannot see the concepts nested in it.

## Run diagnostics

```bash
node -e "import('crete-transform').then(async ({loadModel}) => {
  const {diagnostics} = await loadModel(['path/to/model.crete'],
      [{package:'crete.core', resource:'packages/language/builtins/crete.crete'}]);
  for (const d of diagnostics) console.log(d.severity, d.line, d.message); });"
```

`loadModel` follows `from`-imports, so the metamodel builds with the model and its errors show too; `loadCreteModel` throws instead. `npm test` builds all of `example/` and pins how many references resolve — change that number deliberately, and say why.

## Traps

- A flag alone on a line binds to the artifact that *follows* it.
- Child collections are keyed by **concept name** (`self.children['item']`), always arrays, subtypes included.
- Unqualified names resolve to the nearest scope: features of enclosing concepts and top-level siblings shadow imports.
- A constraint violation is reported on the artifact carrying the constraint, not on the child the rule complains about.
