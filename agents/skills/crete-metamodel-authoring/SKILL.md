---
name: crete-metamodel-authoring
description: Write or edit a Crete metamodel — a language declaration at ontological level 1. Concepts, flags, attributes, children, clauses, references, queries and constraints against the crete.core kernel, and fixing validation errors in a .crete file that declares concepts.
---

# Authoring a Crete metamodel

A metamodel is a model of the kernel: instances of `core.concept`, in the grammar every `.crete` file shares. The kernel is `packages/language/builtins/crete.crete` — 89 lines, the whole vocabulary. Read it first.

## Shape

```crete
import crete.core.*
core.package crete {                    // exactly one @rootable artifact at the root
    package mylang {                    // namespaces nest, one identifier per level
        @rootable @named concept rootThing {
            @many child :ofType item
            @mandatory reference start :ofType item
        }
        @named concept item { flag final }
    }
}
```

Nothing is `;`-terminated; `@` is a flag, `:` a clause. Pre-`:` syntax (`@ofType`) parses and then reports `Could not resolve reference to Artifact named 'ofType'` — it means *migrate to `:`*.

## Imports

`import crete.core.*` (built-in registry, no path) · `import crete.other.M from "other.crete"` (one artifact) · `import crete.other.* from "other.crete"` (all names it exports). One artifact per import; a failing path-less import means the built-in is not registered in that run.

## Constructs

- **concept** — `:extends` is multiple and `@acyclic`; `@abstract`/`@final` are read off the declaration itself, so a concrete subclass of an abstract concept is legal; `@rootable`, `@named`/`@unnamed` are inherited transitively.
- **flag** — boolean defaulting to false; flags relate through `:requires` / `:excludes`.
- **attribute** — literal data: `string`, `number`, `boolean`, `script`, `doc` (multiline Markdown in `""" … """`).
- **modelElement** — abstract base of the nine element concepts (`package`, `concept`, `flag`, `attribute`, `clause`, `reference`, `child`, `query`, `constraint`); contributes their shared `doc` attribute.
- **child** — containment, the edge that **defines scope**; may be `@unnamed`.
- **clause** — cross-reference beside the declaration (`:rel Target`), for what the syntax carries; **reference** — cross-reference as an assignment (`start = Target`), for what the language names.

Cardinality is flags, not numbers: `@mandatory`, `@many`, `@unique` (kernel: `@unique :requires many`). `@reflexive`, `@acyclic` belong to clause and reference.

## Behavior

A **query** has `:ofType` a type, optional `parameter` children, `spec` (Markdown, `""" … """`; indented lines are de-indented when read) and `body` (script). It runs with `self` bound to the receiver — `self.parent`, `self.root`, `self.children['item']`, flags, clauses, other queries — and is callable from constraints, interpreters and templates. A derivation exactly one transformation target needs does **not** belong here: declare it as a `{{#extension}}` in that target's `.crete2t.hbs` specification (see the crete2t-authoring skill); an extension overrides a same-named query for the run without touching the language.

A **constraint** states the rule and fires when its body is **falsy**. `message` is required (missing → warning), a non-script body is an error, `@weak` downgrades a violation to a warning.

Both run in `node:vm`, 500 ms per evaluation, over `self` and nothing else — no `require`, `process`, globals. Throwing or timing out is an error whatever `@weak` says: keep bodies cheap and total.

## Run diagnostics

```bash
node -e "import('crete-transform').then(async ({loadModel}) => {
  const {diagnostics} = await loadModel(['path/to/lang.crete'],
      [{package:'crete.core', resource:'packages/language/builtins/crete.crete'}]);
  for (const d of diagnostics) console.log(d.severity, d.line, d.message); });"
```

Needs a built workspace (`npm install && npm run langium:generate && npm run build`). `line` is 1-based; `from`-imports build with the file. In VS Code, F5 (**Run Extension**). `npm test` rebuilds all of `example/` — run it after touching the kernel.

## Traps

- `true` / `false` are reserved words and lex greedily: `x = truex` is one identifier.
- `ast`, `name`, `concept`, `children`, `parent`, `root`, `toString` are reserved by the semantic adapter and may not name a feature — they resolve first, so the feature would be unreachable (`"x" is a reserved name`). Instance identifiers are exempt.
- Inside a concept, its own feature names shadow concepts of the same name: qualify, `core.reference entity :ofType crete.er.entity`.
- A script cannot end in braces shared with the delimiter: `{{ ({ a: 1 }) }}`, not `{{ return { a: 1 }}}`.
- A doc literal ends at the first `"""`: the Markdown between `""" … """` must not contain `"""`.
- `x = v` is an attribute when the right side is a literal, a reference when it is an identifier.
- One root artifact, and `@rootable` (`Artifact of type X is not allowed as root.`); names are single identifiers — `package a.b { }` gives `Expecting token of type 'EOF' but found '.'`.
