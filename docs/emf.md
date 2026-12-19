# Crete and the Eclipse Modeling Framework

Crete is not merely *like* EMF — it deliberately reuses EMF's conceptual vocabulary and re-implements its core idea (models, metamodels, and machine-checkable well-formedness) outside the Eclipse/Java stack, on Langium and TypeScript. This page maps the two systems onto each other, and states honestly where each is ahead.

---

## 1. Positioning

| | EMF / Ecore | Crete |
|---|---|---|
| Home | Eclipse, Java | npm, TypeScript |
| Language workbench | Xtext | Langium |
| Kernel metamodel | `Ecore.ecore`, fixed, hand-bootstrapped | `crete.crete`, written in itself |
| Textual syntax for metamodels | Xcore, EMFText (separate languages) | the same language used everywhere |
| Textual syntax for models | per-language grammar (Xtext) or generated/Sirius editor | free — the same syntax, at every ontological level |
| Constraint language | none built in; OCL via OCLinEcore / EMF Validation | JavaScript in `{{ … }}`, declared inline |
| Extension mechanism | `EAnnotation`, UML profiles | New metametamodel can extend `crete.crete` concepts |
| Well-formedness | `EcoreValidator` + hand-written or OCL constraints | generic interpreter of metamodel declarations |
| Runtime instances | `EObject`s in memory, reflective API | Semantic adapter |

The short formula: **Crete ≈ Ecore + Xcore + UML-style constraints + multi-level modeling, on Langium.**

---

## 2. Terminology crosswalk

| Crete | EMF / Ecore | Notes |
|---|---|---|
| `Unit` | `Resource` (file-scoped root) | also carries `Import`s, like a resource-set-local namespace |
| `Import` | `ResourceSet` lookup / Xtext `import` | file-based; no namespaces URIs, only paths |
| `package` | `EPackage` | Crete packages nest and are the only legal root |
| `type` | `EClassifier` | abstract parent of `concept` and `primitive` |
| `concept` | `EClass` | Crete adds `@final`, `@rootable`, `@named`/`@unnamed` |
| `primitive` | `EDataType` | `string`, `number`, `boolean`, `script`, `doc` |
| `attribute` | `EAttribute` | typed by a `primitive`; lexical type of the literal checked |
| `flag` | boolean `EAttribute` | specific semi-concrete syntax resebling natural-language "adjectives" |
| `child` | containment `EReference` (`containment=true`) | anonymous children allowed; defines nesting + scoping |
| `reference` | non-containment `EReference` | cross-reference resolved by qualified name |
| `clause` | non-containment `EReference` | specific semi-concrete syntax resembling natural-language "verbs" |
| `enum`, `literal` | `EEnum`, `EEnumLiteral` | domain-level, not kernel-level in Crete |
| `query`, `parameter` | `EOperation`, `EParameter` | Crete adds the method modifiers `@abstract`, `@final`, `@override` and Java-style signatures — invariant parameters, covariant return type, overloading with call-time dispatch — all checked at definition time; Ecore operations carry none of these |
| `spec` / `body` | the `body`/`spec` `EAnnotation`s, `EOperation.eBody` | Crete: natural language vs executable JS |
| `constraint` | constraint in an `EAnnotation`, checked by OCL | `@weak` ≈ warning severity |
| `:oppositeOf` | `EReference.eOpposite` | Crete enforces symmetry at every level |
| `@many` | `upperBound = -1` (or `> 1`) | |
| `@mandatory` | `lowerBound ≥ 1` | |
| `@unique` | `unique = true` | Crete's `@unique` additionally `:requires many` |
| `@ordered` (absent) | `ordered = true` | Crete has no ordering notion — sets only implicitly |
| `@rootable` | *(none)* | EMF permits any `EClass` as resource root |
| `@acyclic` | *(none; only inheritance cycles are rejected)* | |
| `:extends` clause | `EClassifier.eSuperTypes` / `EGenericType` | multiple inheritance supported |
| `:ofType` clause | `ETypedElement.eType` | primitives for attributes, concepts for references/clauses |
| *(none)* | `EGenericType`, `ETypeParameter` |  Crete has no generics |
| Semantic adapter (read-only) | runtime `EObject`, reflective `eGet`/`eSet`  | read-only AST access and proxy for constraints/transformations/interpreters |

---

## 3. Shared DNA

Four EMF ideas carry over essentially unchanged:

1. **Separation of concrete syntax, abstract syntax and abstract semantics.** Crete has `crete.langium` (CST), the generated `ast.ts` (a single generic AST), and the semantics in scoping/validation. Note the difference, though: EMF has *one AST per language* (generated Java classes per `.ecore`); Crete has *one AST for all languages* (`Artifact`), and specializes it by interpreting declarations.
2. **Structural vs. value features.** `child`/`reference`/`clause` vs `attribute` reproduces the containment / cross-reference / attribute triad, including the consequence that containment forms a tree and gives rise to scope.
3. **Bidirectionality as a declared property.** `:oppositeOf` is `eOpposite`, including the requirement that both ends agree.
4. **Self-description.** `Ecore.ecore` is written in Ecore; `crete.crete` is written in Crete. See §4.

---

## 4. Bootstrapping, twice

EMF's bootstrapping is famous: `Ecore.ecore` is its own metamodel, but it cannot be parsed by an Ecore parser, so the kernel is materialized by hand-written Java (`EcoreFactory`, `EcorePackage`), and the generator then produces the "official" code from the model.

Crete repeats the pattern with different materials:

| | EMF | Crete |
|---|---|---|
| Kernel *declared* as | `Ecore.ecore` | `crete.crete` |
| Kernel *given meaning* by | hand-written Java bootstrap + `EcoreValidator` | `crete.langium` + `crete-scoping.ts` + `crete-validator.ts` |
| Kernel *editable in itself*? | representable, not practically editable | built-in kernel concepts can be extended |
| Level above the kernel | *(none; Ecore is the top)* | `crete.crete` is itself validated as a model of itself |

This is why the kernel validator must be *generic*: it cannot be generated from the kernel, because the kernel is what generates the meaning. The same argument forces EMF's hand-written bootstrap.
