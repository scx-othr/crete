# Linking and Scoping

Every cross-reference in Crete resolves **by name against a computed scope** — there are no URIs,
no proxy fragments, no lazy loading. This page states the rules exactly as
`packages/language/src/crete-scoping.ts` implements them.

Reference syntax recap (grammar `crete.langium`):

```
Import    : 'import' QName ['.*'] ['from' STRING]? ;
Artifact  : [flag …] conceptName [name] [:clause target …] { … } ;
```

There are four kinds of reference positions, each with its own scope rule:

| Reference | Position in the surface syntax | Resolved against |
|---|---|---|
| `Import.artifact` | the `QName` of an import | exports of **that import's own file** — or the built-in registry when path-less |
| `Artifact.concept` | the leading concept keyword of every artifact | the artifact scope (see §3) |
| `Flag.flag`, `Clause.clause`, `Attribute.attribute`, `Reference.reference` | the feature name at a usage site (`@key`, `:requires`, `x = …`, `myRef`) | children of the owning **concept** (see §4) |
| `Clause.targets`, `Reference.targets` | the artifacts after `:` or `= [...]` | the artifact scope (see §3) |

Anything else resolves locally in the AST and needs no scope.

---

## 1. Exports

A file exports every **named** artifact — recursively — under its **dotted qualified name**, built
from the chain of artifact names down from the file root (`collectQualified`):

```
core.package crete {          // exports:  crete
  package core {              // exports:  crete.core
    @final concept concept {  // exports:  crete.core.concept
      flag root               // exports:  crete.core.concept.root
      ...
```

Two consequences:

- **Unnamed artifacts are invisible across files.** An `@unnamed` artifact contributes no name
  segment, and because qualification is built through names, its named descendants are **not
  exported either**.
- The qualified name is a *path of names, not a type statement*. `crete.core` in
  `import crete.core` simply names the artifact `core` inside the artifact `crete`; it is the same
  mechanism that makes `PlusPlus.Counters.IncrementCounter` a name in a domain model. This is why
  every example wraps its content in `package crete { … }`: it puts the language under the shared
  `crete` umbrella (`crete.featuremodel`, `crete.er`, …) — a convention, not a grammar requirement.

## 2. Import resolution

- **With a path** — `import crete.featuremodel.* from "featuremodel.crete"`: the `QName` resolves
  **only against the exports of the file named by that same `from` clause**. Imports are isolated
  from one another: file `a.crete` cannot answer a name that belongs to the target of a different
  import of the same unit. The path is resolved **relative to the importing document's directory**;
  relative paths only, no URIs.
- **Path-less** — `import crete.core`: the name resolves against the **built-in registry**
  (`CreteBuiltinRegistry`): all exports of the documents contributed by the hosting extension (the
  kernel is the only one shipped). This is how every file reaches the kernel without a path — and
  why `example/` deliberately contains no copy of the kernel.
- **The wildcard `.*` changes what the importing file sees, not what the import name resolves to.**
  Importing `X` puts `X` (and its qualified subtree) into scope; `X.*` additionally promotes each
  child of `X` to top level, so both `core.concept` *and* bare `concept` are visible after
  `import crete.core.*`. A wildcard import of a childless artifact is an error
  (`wildcardImportHasChildren`).

## 3. The artifact scope (concept keywords and cross-reference targets)

For a reference inside artifact *A*, the scope is assembled by walking **outward from the
containing artifact** (`addArtifactScopes`); at every level, the following entries are added:

1. At artifact *A* itself: *A* and its complete qualified subtree, plus each **immediate child**
   of *A* promoted with its own subtree.
2. Walking to the enclosing artifact: same pattern — the ancestor qualified, its children
   promoted.
3. At the file root (`Unit`): every **top-level artifact** with its qualified subtree.
4. Then every **import**: the imported artifact qualified, plus — for `.*` imports — its children
   promoted.

Entries are added **local-first**, and name lookup takes the first match, so **local declarations
shadow imported ones**, and inner declarations shadow outer ones.

Practical consequences, all observed in practice:

- A metamodel and a model **in the same file**: the top-level artifacts see each other, but the
  *descendants* of a sibling are visible only under their qualified prefix — a metamodel holding
  its own instance in one file produces unresolved references.
- A feature/reference **whose name coincides with a target concept** shadows that concept at this
  level (the promoted-sibling rule), which can force clause targets to be qualified — see the ER
  replication notes.
- Names may **repeat across ontological levels** (`core.type` vs `classmodel.type`): they are
  distinct entries because their qualified names differ, and resolution is level-relative to the
  scopes above.

## 4. The feature scope (usage names of flags, clauses, attributes, references)

`@someFlag`, `:someClause`, `x = …` and named references at a usage site resolve against the
**owning concept's declared features**, not against artifacts (`getChildrenInScope`):

- the owner's `concept` reference is followed, and
- **all children of kind `flag` / `clause` / `attribute` / `reference`** of that concept become
  visible **unqualified** — including features **inherited via `:extends`** (transitive, visited-
  guarded: `getAllConceptFlags` / `getAllConceptChildren`).
- Membership is decided on the **resolved** meta-concept name, never on a textual prefix — a
  kernel reached through a differently-named import path still supplies its features.

This is the same closure the validator's cardinality and typing checks use, so scoping and
well-formedness cannot disagree about which features a concept has.

## 5. Type compatibility

`:ofType` acceptance (`isCompatibleConcept`) is **reflexive subtyping through `:extends`**:
`expected` accepts an artifact whose concept's transitive `:extends` closure (with `expected`
itself included) contains `expected`. An unresolved `:ofType` target or concept yields `false` —
tolerant by design, so one broken name cannot collapse a whole validation pass. The `:extends`
graph itself is checked `@acyclic` by the kernel declaration; the helpers are nevertheless
visited-guarded against cycles.

## 6. Sharing between levels and files

- Resolution is level-agnostic: the same rules apply whether the file is the kernel, a metamodel,
  or an instance — the difference between levels is only which files they import.
- A document is built together with the files it imports (transitively) by
  `loadModel`/`loadCreteModel` in `packages/transform`, so file imports link in one pass.
- No cross-file containment: a `child` edge is always intra-file (or intra-built-in-document);
  cross-file relations are exactly `reference`s and `clause` targets.

---

## See also

- [`validation-rules.md`](validation-rules.md) — the checks that guard what resolves
- [`crete-core-metamodel.md`](crete-core-metamodel.md) — the kernel concepts the scopes are built from
- [`emf.md`](emf.md) — crosswalk to EMF's resource/resource-set linking

## Maintenance notes

- Scope rules live in `CreteScopeProvider.getScope` (dispatch), `addArtifactScopes` (artifact
  scope), `getChildrenInScope` (feature scope), and `collectQualified` (exports). Behavior changes
  here move the corpus reference count in `corpus.test.ts` (resolved-reference fingerprint) — update it
  deliberately, never as collateral.
- Tests: `packages/language/test/scoping.test.ts` (per-rule), `multilevel.test.ts` (cross-level),
  `corpus.test.ts` (whole-corpus link integrity).
