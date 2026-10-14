# Crete and the Eclipse Modeling Framework

Crete is not merely *like* EMF — it deliberately reuses EMF's conceptual vocabulary and re-implements its core idea (models, metamodels, and machine-checkable well-formedness) outside the Eclipse/JAVA stack, on Langium and TypeScript. This page maps the two systems onto each other, and states honestly where each is ahead.

---

## 1. Positioning

| | EMF / Ecore | Crete |
|---|---|---|
| Home | Eclipse, Java | npm, TypeScript |
| Language workbench | Xtext (+ Xcore) | Langium |
| Kernel metamodel | `Ecore.ecore`, fixed, hand-bootstrapped | `runtime/crete.crete`, user-editable, written in itself |
| Textual syntax for metamodels | Xcore (separate language) | the same language used everywhere |
| Textual syntax for models | per-language grammar (Xtext) or generated/Sirius editor | free — the same syntax, at every level |
| Constraint language | none built in; OCL via OCLinEcore / EMF Validation | JavaScript in `{{ … }}`, declared inline |
| Extension mechanism | `EAnnotation`, UML profiles | `flag`, `clause` as first-class concepts |
| Well-formedness | `EcoreValidator` + hand-written or OCL constraints | generic interpreter of metamodel declarations |
| Realized instances | `EObject`s in memory, reflective API | none — Crete stops at the model |

The short formula: **Crete ≈ Ecore + Xcore + UML-style constraints + multi-level modeling, on Langium.**

---

## 2. Terminology crosswalk

| Crete | EMF / Ecore | Notes |
|---|---|---|
| `Unit` | `Resource` (file-scoped root) | also carries `Import`s, like a resource-set-local namespace |
| `Import` | `ResourceSet` lookup / Xtext `import` | file-based; no namespaces URIs, only paths |
| `package` | `EPackage` | Crete packages nest and are the only legal root |
| `type` | `EClassifier` | abstract parent of `concept` and `primitive` |
| `concept` | `EClass` | Crete adds `@final`, `@root`, `@named`/`@unnamed` |
| `primitive` | `EDataType` | `string`, `number`, `boolean`, `script` |
| `attribute` | `EAttribute` | typed by a `primitive`; lexical type of the literal checked |
| `child` | containment `EReference` (`containment=true`) | anonymous children allowed; defines nesting + scoping |
| `reference` | non-containment `EReference` | resolved by qualified name |
| `clause` | *(no counterpart)* | a metamodel-authored relation kind |
| `@oppositeOf` | `EReference.eOpposite` | Crete enforces symmetry at every level |
| `@many` | `upperBound = -1` (or `> 1`) | |
| `@mandatory` | `lowerBound ≥ 1` | |
| `@unique` | `unique = true` | Crete's `@unique` additionally `@requires many` |
| `@ordered` (absent) | `ordered = true` | Crete has no ordering notion — sets only implicitly |
| `enum`, `literal` | `EEnum`, `EEnumLiteral` | domain-level, not kernel-level in Crete |
| `operation`, `parameter` | `EOperation`, `EParameter` | |
| `spec` / `body` | the `body`/`spec` `EAnnotation`s, `EOperation.eBody` | Crete: natural language vs executable JS |
| `constraint` | constraint in an `EAnnotation`, checked by OCL | `@weak` ≈ warning severity |
| `extends` clause | `EClassifier.eSuperTypes` / `EGenericType` | multiple inheritance supported |
| `flag` | `EAnnotation`, UML stereotype | but typed, and relationally constrained |
| `@root` | *(none)* | EMF permits any `EClass` as resource root |
| `@acyclic` | *(none; only inheritance cycles are rejected)* | |
| `EGenericType`, `ETypeParameter` | *(none)* | Crete has no generics |
| `EObject`, reflective `eGet`/`eSet` | *(none)* | Crete has no runtime object layer, only an AST + proxy for constraints |

---

## 3. Shared DNA

Four EMF ideas carry over essentially unchanged:

1. **Separation of concrete syntax, abstract syntax and abstract semantics.** Crete has `crete.langium` (CST), the generated `ast.ts` (a single generic AST), and the semantics in scoping/validation. Note the difference, though: EMF has *one AST per language* (generated Java classes per `.ecore`); Crete has *one AST for all languages* (`Artifact`), and specializes it by interpreting declarations.
2. **Structural vs. value features.** `child`/`reference`/`clause` vs `attribute` reproduces the containment / cross-reference / attribute triad, including the consequence that containment forms a tree and gives rise to scope.
3. **Bidirectionality as a declared property.** `@oppositeOf` is `eOpposite`, including the requirement that both ends agree.
4. **Self-description.** `Ecore.ecore` is written in Ecore; `crete.crete` is written in Crete. See §4.

---

## 4. Bootstrapping, twice

EMF's bootstrapping is famous: `Ecore.ecore` is its own metamodel, but it cannot be parsed by an Ecore parser, so the kernel is materialized by hand-written Java (`EcoreFactory`, `EcorePackage`), and the generator then produces the "official" code from the model.

Crete repeats the pattern with different materials:

| | EMF | Crete |
|---|---|---|
| Kernel *declared* as | `Ecore.ecore` | `runtime/crete.crete` |
| Kernel *given meaning* by | hand-written Java bootstrap + `EcoreValidator` | `crete.langium` + `crete-scoping.ts` + `crete-validator.ts` |
| Kernel *editable in itself*? | representable, not practically editable | yes — the file is an ordinary model, and the editor validates it |
| Level above the kernel | *(none; Ecore is the top)* | `crete.crete` is itself validated as a model of itself |

This is why the kernel validator must be *generic*: it cannot be generated from the kernel, because the kernel is what generates the meaning. The same argument forces EMF's hand-written bootstrap.

---

## 5. Where Crete goes beyond EMF

### 5.1 One concrete syntax at every level

In EMF, textual metamodels come from Xcore, but each *model* language needs its own grammar or editor (Xtext grammar, Sirius, GMF, Treehouse). Crete's single `Artifact` syntax is level-agnostic, so a metamodel and a model of that metamodel look alike and are edited, scoped and validated by one implementation with zero per-language work.

### 5.2 Extension mechanisms promoted to language elements

EMF extensibility runs through `EAnnotation` (untyped key/value bags) or UML profiles (a separate specification machinery). Crete makes the two most useful extension kinds explicit:

```crete
@final @named concept flag {
    @many clause requires @ofType flag;
    @many @reflexive clause excludes @ofType flag;
}
```

`flag` is a typed entity with declared inter-flag constraints, so `@public`, `@composite`, `@derived`, `@shared` in a domain metamodel are checked rather than merely recorded.

### 5.3 A `clause` is a named relation type

In Ecore, "class A implements interface B" is just an `EReference` named `implements`; the fact that `implements` is *a kind of relationship with a domain, a range and acyclicity* is not modeled anywhere. Crete's `clause` makes it a first-class declaration:

```crete
@many @acyclic core.clause implements @ofType interface;
```

That single line yields a named relation, its type restriction, its cardinality and a cycle check — the role UML profiles and OCL invs play in EMF, at the cost of one line.

### 5.4 Well-formedness rules Ecore cannot express

| Rule | Ecore | Crete |
|---|---|---|
| a type may not be subclassed | ✗ (no `final` on `EClass`) | `@final` |
| a type may not be used as resource root | ✗ | `@root` (whitelist by flag) |
| instances must/must not be named | ✗ (name required for cross-refs, but not declared) | `@named` / `@unnamed` |
| names unique in scope | within an `EPackage` only | per containment scope |
| a reference must not form cycles | ✗ | `@acyclic` |
| a relation must hold both ways | only for `eOpposite` | `@reflexive`, `@oppositeOf` |
| stereotype A implies stereotype B | ✗ | `@requires` |
| stereotypes A and B are exclusive | ✗ | `@excludes` |
| mandatory presence of a feature *usage* | `lowerBound`, metamodel level only | `@mandatory`, checked at model level |

### 5.5 Constraints co-located with the constrained feature

OCLinEcore is the real comparison point here, and it is close: invariants, pre/post conditions and derived-feature bodies can be written textually next to the feature and evaluated without Java code. Crete's difference is one of emphasis: constraints are children of the concept (or of the property, at domain level), with a `errorMessage` and an executable `body`, and `@weak` selects warning vs error severity. The trade-off is in §6.5.

---

## 6. What EMF still has that Crete lacks

### 6.1 A runtime object layer
`EObject`, reflective `eGet`/`eSet`/`eInvoke`, adapter factories, notification and change tracking, command stack. Crete has only a CST/AST and a small read-only `self` proxy for constraint evaluation. Nothing can be *run* against a Crete model.

### 6.2 Persistence and distributed references
`Resource`/`ResourceSet`, XMI and JSON serialization, proxy resolution with lazy loading, `eCore`-based equality, ID features (`iD`, one `String` ID per class, driving XMI IDs). Crete has file-based `import` with path resolution only — no URIs, no fragments, no cross-file proxy semantics.

### 6.3 Generics
`EGenericType` and `ETypeParameter` (EMF 2.5+) have no counterpart. Crete's `@ofType` is a plain, non-parameterized type reference.

### 6.4 Feature kinds
`derived`, `transient`, `volatile`, `unsettable`, `derivedUnion`, `resolveProxies`, `changeable`, `ordered`, plus `EStringToStringMap` and wildcard types. Crete has cardinality and containment, nothing else.

### 6.5 A real constraint language
JavaScript in `{{ … }}` is dynamically typed, has no static analysis, can throw, and is evaluated by `new Function` inside the language-server process — i.e. arbitrary code execution with no sandbox. OCL is typed, side-effect-free, tool-checked and standardized (OMG), and OCLinEcore integrates it with an actual optimizer/evaluator. For a teaching prototype the JS choice buys immediacy; it would not survive contact with untrusted models.

### 6.6 Code generation and tooling
EMF generates factories, switches, item providers, editors, and edit/validation code; and the view layer (Sirius, Treehouse, GMF) is a mature ecosystem. Crete currently generates only a parser, a syntax highlighter and diagnostics.

### 6.7 Model management
Versioning and migration (`EMFConvert`), compare/merge, delta-aware incremental update of derived state, CDO/transactional repositories.

### 6.8 Transformation and query ecosystem
ATL, EOL/ETL (Epsilon), QVTo/QVTr, VIATRA/EMF-IncQuery, EMF Search. Crete offers none of this; the `runtime/` files are inputs to nothing yet.

### 6.9 Where Crete is nonetheless ahead, operationally
Langium gives incremental, incremental-parsing-based revalidation and a first-class LSP experience out of the box; EMF validation is batch-oriented and its editor integration is Eclipse-specific.

---

## 7. Positioning among EMF-era technologies

| Technology | What it contributes | Crete's relation |
|---|---|---|
| **Ecore** | reference metamodel, reflective runtime | conceptually re-implemented in `crete.crete` |
| **Xcore** | textual Ecore | same goal, but Crete's syntax is also the instance syntax |
| **OCLinEcore** | Ecore + OCL invariants and derivations, no Java | Crete `constraint`, with JS instead of OCL |
| **EMFText** | textual concrete syntax for arbitrary EMF metamodels | inverted: Crete derives syntax from a single fixed grammar |
| **Sirius / Treehouse** | view and language definitions, level-agnostic modelling | orthogonal — Crete has no view layer yet |
| **Fujaba role models** | named bidirectional relations with constraints | closest historical ancestor of `clause` + `@oppositeOf` |
| **MetaEdit+** | metamodeling tool with metamodel-level rules | Crete's ambition, in a language-workbench style |
| **CML / MDeCMLp (Atkinson & Kühne)** | multi-level modeling with levels *in the language* | direct conceptual kin: Crete's levels are declared, not implied |
| **Kermeta / Golo** | imperative behavior attached to metamodels | Crete `operation.body`, but interpreted only during validation |

---

## 8. Interop sketch: Crete as a textual front-end for EMF

Because `classmodel.crete` is essentially a re-creation of Ecore plus a slice of UML, a `.ecore` exporter is plausible and would be a natural next artefact (probably a `packages/cli` command).

| Crete construct | `.ecore` target |
|---|---|
| `package p { … }` | `EPackage` with nested packages |
| `concept C` | `EClass`, `abstract` from `@abstract` |
| `attribute a @ofType string` | `EAttribute` typed by `EString` |
| `child @ofType C` | containment `EReference` to `C` |
| `reference r @ofType C @oppositeOf s` | non-containment `EReference` with `eOpposite` |
| `clause` | non-containment `EReference` (intent lost as an `EAnnotation`) |
| `@many` / `@mandatory` / `@unique` | `upperBound` / `lowerBound` / `unique` |
| `operation` / `parameter` | `EOperation` / `EParameter` |
| `flag` | `EAnnotation` with `@interface`-style source URI |
| `constraint` | `EAnnotation` + generated OCL `inv` (or a hand-written `EValidator` override) |
| `@acyclic`, `@reflexive`, `@root`, `@named`, `@requires`, `@excludes` | **not expressible** — would survive only as annotations, with EMF validation silently weaker |

The last row is the whole argument in miniature: the features that EMF cannot represent are exactly the features that make Crete more than a prettier syntax for Ecore.

---

## 9. Two design tensions worth raising in a lecture

**Where does the level boundary lie?** Since one syntax serves all levels, the same name can legitimately exist at two levels: `crete.crete` declares an abstract `type`, and `classmodel.crete` declares a domain class also called `type` (`@abstract @named core.concept type;`). Both are correct; resolution is relative to the declaring level. This is precisely the phenomenon an Ecore model containing an `EClass` named `EClass` exhibits — Crete merely makes it unavoidable and therefore visible.

**Interpreted vs. generated semantics.** EMF's performance and static safety come from generating code per metamodel; Crete's generality and zero-per-language cost come from interpreting metamodel declarations in one validator at edit time. The trade-off is the classic one: interpret for authoring, generate for scale. A code generator emitting either TypeScript checks or `.ecore` from a Crete metamodel would recover most of EMF's advantages without giving up the single-syntax property.
