# Well-Formedness Rules — the Built-in Checks

The validator (`packages/language/src/crete-validator.ts`) is **generic**: it contains no knowledge
of any domain language. It registers **44 check methods** — 43 language-independent structural
rules plus the interpreter that evaluates the *user-declared* constraints of each metamodel — and
wires them to AST types in `registerValidationChecks`:

| AST type | Checks registered |
|---|---|
| `Import` | 1 |
| `Artifact` | 28 (incl. the constraint interpreter) |
| `Clause` | 6 |
| `Attribute` | 3 |
| `Reference` | 6 |

All diagnostics are **errors** except two cases: a `constraint` declaration without a `message`
(warning), and a violation of a user constraint marked `@weak` (warning). A metamodel can extend
the catalogue without writing code: it declares flags, clause kinds and `constraint`s, and these
generic rules interpret them.

---

## 1. Imports

| Check | Reported when | Message |
|---|---|---|
| `wildcardImportHasChildren` | `import X.*` names an artifact that has no children to import | *Imported concept X does not have children viable for a wildcard import.* |

## 2. Concept instantiation

| Check | Reported when | Message |
|---|---|---|
| `nonAbstractConcept` | An artifact instantiates an `@abstract` concept | *Abstract concept C cannot be instantiated.* |
| `finalConcept` | An `:extends` clause targets a `@final` concept (reported on the clause target) | *Final concept C cannot be extended.* |
| `rootConcept` | A top-level artifact's concept lacks the `@rootable` flag | *Artifact of type C is not allowed as root.* |

## 3. Flags

Flags are *stereotypes with declared relationships* — the checks interpret the `:requires` /
`:excludes` clauses on the flag declarations of the metamodel.

| Check | Reported when | Message |
|---|---|---|
| `requiredFlag` | A set flag `:requires` another flag that is not set | *Flag A requires flag B, which is not set.* |
| `excludedFlag` | Two set flags exclude each other | *Mutually exclusive flags A and B.* |

> Note: `excludedFlag` inspects each set flag's `:excludes` list, so a symmetric pair — the usual
> declaration — reports **twice**, once naming each flag first.

## 4. Identity, naming, and scope

| Check | Reported when | Message |
|---|---|---|
| `named` | An instance of a `@named` concept has no name | *Instance of named concept C must have a name.* |
| `unnamed` | An instance of an `@unnamed` concept has a name | *Instance x of unnamed concept C must not have a name.* |
| `uniqueNameInScope` | Two sibling artifacts share a name | *Duplicate name x in parent scope* |
| `reservedFeatureName` | A metamodel declares a feature (`attribute`/`flag`/`clause`/`reference` on a concept) whose name is reserved by the semantic adapter (`ast`, `name`, `concept`, `children`, `parent`, `root`, `toString`) | *"x" is a reserved name: every artifact already exposes "x" through the semantic adapter…* |

Exemption for `reservedFeatureName`: plain model instances (an ER `attribute name` inside an entity is a
domain element, not a feature declaration). The kernel needs no exemption — the top-level permission flag
is `@rootable`, so `a.root` has no flag to shadow, and one rule binds the built-in kernel, the custom
`example/crete2/crete2.crete`, and every authored language alike.

## 5. Containment (`child`)

The parent concept's `child :ofType` declarations define which children are allowed; checks are
inheritance- and subtype-aware (`getAllConceptChildren`, `isCompatibleConcept`).

| Check | Reported when | Message |
|---|---|---|
| `allowedChildType` | A child's concept matches no `child :ofType` of the parent | *C does not allow children of type D.* |
| `manyChild` | More than one child of a concept covered by a non-`@many` child declaration | *Multiple children of type D for non-many child c.* |
| `mandatoryChild` | An `@mandatory` child declaration has no instance among the children | *No children of mandatory child type c.* |

## 6. Attributes

| Check | Reported when | Message |
|---|---|---|
| `allowedAttributeType` | A value's JavaScript type differs from the attribute's `:ofType` (`script` accepts `{{ … }}` strings, `doc` accepts `""" … """` strings) | *Incompatible type for value v of attribute a: expected T but got U.* |
| `manyAttribute` | More than one value on a non-`@many` attribute | *Multiple values for non-many attribute a.* |
| `uniqueAttributeValues` | Duplicate values on a `@unique` attribute | *No duplicate values are allowed for unique attribute a.* |
| `mandatoryAttribute` | An `@mandatory` attribute carries no value | *No values for mandatory attribute type a.* |

## 7. Clauses and references

`clause` and `reference` share the kernel abstraction `conceptTypedProperty` (`:ofType`,
`@many`, `@unique`, `@mandatory`, `@reflexive`, `@acyclic`, `:oppositeOf`), so the same rules are
registered for both — one method per kind, diagnostics differing only in the noun.

**Presence**

| Check | Reported when | Message |
|---|---|---|
| `mandatoryClause` / `mandatoryReference` | An `@mandatory` property has no usage with at least one target | *No clauses of mandatory clause type c.* / *No targets of mandatory reference type r.* |

**Type and cardinality (per usage)**

| Check | Reported when | Message |
|---|---|---|
| `allowedClauseType` / `allowedReferenceType` | A target's concept is incompatible with `:ofType` | *Incompatible type for value t of clause/reference c: expected T but got U.* |
| `manyClause` / `manyReference` | More than one target on a non-`@many` property | *Multiple targets for non-many clause/reference c.* |
| `uniqueClauseTargets` / `uniqueReferenceTargets` | Duplicate targets on a `@unique` property | *No duplicate targets are allowed for unique clause/reference c.* |
| `acyclicClause` / `acyclicReference` | Following `@acyclic` properties of the same kind from a usage reaches the usage itself | *Cycle detected for acyclic clause/reference c.* |

**Bidirectionality** — declarations and uses are both checked:

| Check | Reported when | Message |
|---|---|---|
| `reflexiveClauseSameType` / `reflexiveReferenceSameType` | A `@reflexive` declaration's `:ofType` is not the owning concept | *Reflexive clause/reference c must refer to concept P via ofType.* |
| `reflexiveClauseTargets` / `reflexiveReferenceTargets` | A use of a `@reflexive` property lacks the mirrored link back from the target | *Opposite of reflexive clause/reference c from T to P is missing.* |
| `oppositeClauseDefined` / `oppositeReferenceDefined` | A declaration's `:oppositeOf` partner is not declared on the `:ofType` concept pointing back | *The opposite of clause/reference c is not defined in T.* |
| `oppositeClauseTargets` / `oppositeReferenceTargets` | A use lacks the corresponding usage of the declared opposite at the target | *Opposite clause/reference o from T to P is missing.* |

## 8. Behavior (queries and constraints)

**Query modifiers (`@abstract`, `@final`, `@override`)** — the kernel `query` concept declares
three modifier flags, and five checks give them Java-like semantics at definition time. Like the
other kernel-name checks they are keyed on the kernel concept names, so they bind the built-in
kernel, the custom `example/crete2/crete2.crete`, and every authored language alike.

| Check | Reported when | Message |
|---|---|---|
| `queryDeclaration` | An `@abstract` query has a `body` | *Abstract query "q" must not have a body.* |
| `queryDeclaration` | A non-`@abstract` query has no `body` | *Query "q" is not abstract and must have a body (or be marked @abstract).* |
| `abstractQueryOwner` | An `@abstract` query is declared on a non-`@abstract` concept | *Abstract query "q" requires an abstract concept: only @abstract concepts may declare abstract queries.* |
| `abstractQueryImplemented` | A non-`@abstract` concept does not redeclare an inherited `@abstract` query, by name **and parameter signature** (keyed on concept declarations, like `finalConcept`) | *Concept "C" is not abstract and must implement inherited abstract query "q" with a body.* |
| `finalQueryNotOverridden` | A query redeclares a `@final` query of any supertype **with the same parameter signature** (finality binds per signature; with or without `@override`) | *Final query "q" cannot be overridden.* |
| `overrideQueryDeclaredInSuper` | A query is marked `@override` but no *supertype* defines the same parameter signature — directly or transitively (same-concept siblings are overloads and never satisfy the assertion) | *Query "q" is marked @override, but no supertype defines it.* |

`@abstract` and `@final` are declared mutually exclusive on the kernel `query` concept, so the
generic `excludedFlag` check rejects `@abstract @final` on one query. At runtime, calling an
abstract query without an implementation throws — the semantic adapter's backstop for unvalidated
models; validation normally makes this unreachable.

**Query signatures** — a query's *signature* is its ordered parameter types (with `@many`
markers) and its return type. Two checks give overriding and overloading Java-like semantics
(`packages/language/src/crete-signatures.ts`):

| Check | Reported when | Message |
|---|---|---|
| `overrideSignatureCompatible` | A query redeclares an inherited same-named query with **identical parameters** (which occupies the inherited slot) but a **widened return type** (may only narrow); a redeclaration with *different* parameters is a new overload and is legal; same-concept siblings are overloads and exempt; fires with or without `@override` | *Query "q" overrides "base.q" with an incompatible signature: the return type may only narrow.* |
| `ambiguousInheritedQuery` | Two branches of a diamond inherit the same query name with identical parameter signatures at equal depth, and the concept does not redeclare it (keyed on concept declarations) | *Query "q" is inherited from "A" and "B" with identical signatures — ambiguous override; rename one or redeclare it here.* |

`uniqueNameInScope` correspondingly exempts **overloads**: two same-named queries on one concept
are legal when their parameter signatures differ. An identical parameter signature is still a
duplicate — even when the return types differ, because the return type is not part of the overload
signature (*Query "q" is declared twice with identical parameters but different return types …*).

At runtime the adapter selects the declaration a call runs: per parameter signature the most
derived declaration wins (overriding); the remaining signatures form the overload set, and the
call's arguments select among them — the most specific applicable overload wins, an ambiguous or
unmatched call throws, and every call is arity/type-checked strictly.

**Constraints**

| Check | Reported when | Severity |
|---|---|---|
| `constraintDeclaration` | A `constraint` has no `body` as a `{{ … }}` script | error |
| `constraintDeclaration` | A `constraint` declares no `message` | warning |
| `customConstraints` | A user constraint's body evaluates to a falsy value | error, or warning when the constraint is `@weak` |
| `customConstraints` | A user constraint's body throws or exceeds the 500 ms budget in the `node:vm` sandbox | error (*Constraint "m" failed to evaluate: …*) |

`customConstraints` is not a fixed rule but the **interpreter** of whatever constraints the
metamodel declares; bodies run against the `self` proxy (`artifactProxy`) with no host globals.
See [the kernel reference](crete-kernel.md), section *Constraints and `self`*.
