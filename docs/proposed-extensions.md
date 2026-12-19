# Proposed Extensions: Query Modifiers — `@abstract`, `@final`, `@override`

> **Status: implemented.** This document records the design as reviewed and approved;
> where the final implementation diverged (five validator checks instead of three,
> the Java rules of open question 1 enforced, `crete2` adapted, worked example
> `example/figure/`), the relevant section notes the outcome. Scope per Felix's direction:

- **In scope:** `@abstract` and `@final` flags for queries; definition-time body rules
  (abstract ⇏ body, non-abstract ⇏ no body); a better alternative to the silent
  `undefined` from abstract query calls; an `@override` flag with Java semantics
  (optional; if present, a supertype must define the query).
- **Deferred:** overloading (same name, different parameters) and signature-compatible
  overriding. The corresponding tests in `oop-principles.test.ts` stay red.

---

## 1. Kernel change — three new flags on the `query` concept

**File:** `packages/language/builtins/crete.crete` (and the byte-identical copy
`packages/extension/builtins/crete.crete` — `builtins.test.ts` asserts they match).

```crete
        @final @named concept query :extends [cardinality, modelElement] {
            flag abstract :excludes final
            flag final :excludes abstract
            flag override
            @mandatory clause ofType :ofType type
            @many child :ofType parameter
            attribute spec :ofType doc
            attribute body :ofType script
        }
```

Why this works as-is:

- **Flag scoping.** A flag reference resolves against the flags declared on the
  artifact's concept chain (`getChildrenInScope`). A query artifact's concept is the
  kernel `query`, whose chain (`query → cardinality → modelElement`) will now carry
  the three flags — so `@abstract query …` resolves. The chains of `concept` and
  `query` never overlap, so the existing `abstract`/`final` flags on `concept` and the
  new ones on `query` cannot collide at a use site.
- **`:excludes`** is interpreted generically by the built-in `excludedFlag` check:
  `@abstract @final query …` reports *Mutually exclusive flags*. The declaration
  pattern (sibling flags referencing each other) is already proven by the `concept`
  concept (`flag unnamed :excludes named`, `flag abstract :excludes final`).
- **`override`** is a plain flag; no reserved-name conflict (`RESERVED_FEATURE_NAMES`
  is `ast, name, concept, children, parent, root, toString`).
- **Kernel self-validation** (`corpus.test.ts`: *the kernel … validates on its own*)
  must stay green; the additions follow existing well-formed patterns.
- **Corpus impact:** none. No example declares a query instance except
  `featuremodel.crete`'s `leaves`, which has a body; `crete2`'s models declare none.
  The 657-reference fingerprint is untouched (the kernel is not part of the corpus;
  no example file changes).

**Considered and rejected:** declaring the body rules as a `constraint` on the kernel
`query` concept instead of validator checks. It is doable (constraints on a concept
fire for every artifact of that concept), but it would double-report alongside the
validator checks, report a single static message for two distinct rules, and run
through the script sandbox for what is a trivial AST inspection. The concept-level
`@abstract`/`@final` are already enforced by built-in checks (`nonAbstractConcept`,
`finalConcept`); query modifiers should follow the same mechanism.

---

## 2. Validator changes — three new checks

> **As implemented: five checks.** The Java rules of open question 1 were approved, so
> `abstractQueryOwner` (abstract queries only inside abstract concepts) and
> `abstractQueryImplemented` (non-abstract concepts must implement every inherited
> abstract query) joined `finalQueryNotOverridden` and `overrideQueryDeclaredInSuper`;
> the body-consistency check shipped as `queryDeclaration`. All five are keyed on the
> kernel concept name `query` and registered next to `nonAbstractConcept`/`finalConcept`;
> `abstractQueryImplemented` runs on concept declarations, like `finalConcept`.

**File:** `packages/language/src/crete-validator.ts`

All three are keyed on the kernel concept name `query` via
`getSuperConcepts(concept).some(c => c.name === "query")` — the same pattern as
`constraintDeclaration` (keyed on `constraint`) and the reflexive/opposite checks.
Note this also picks up any custom kernel whose query concept is named `query`
(incl. `crete2`); its models currently declare no queries, so nothing breaks.

```typescript
// ---- Query modifiers (abstract / final / override) ------------------------------------------

private isQueryArtifact(artifact: Artifact): boolean {
    const concept = artifact.concept.ref;
    return !!concept && getSuperConcepts(concept).some(c => c.name === "query");
}

private hasQueryFlag(artifact: Artifact, name: string): boolean {
    return artifact.flags.some(f => f.flag.ref?.name === name);
}

private hasQueryBody(artifact: Artifact): boolean {
    return artifact.attributes.some(a => a.attribute.ref?.name === "body" && a.values.length > 0);
}

/** An abstract query must not have a body; a non-abstract query must have one. */
queryBodyConsistency(artifact: Artifact, accept: ValidationAcceptor): void {
    if (!this.isQueryArtifact(artifact)) return;
    const isAbstract = this.hasQueryFlag(artifact, "abstract");
    const hasBody = this.hasQueryBody(artifact);
    if (isAbstract && hasBody) {
        accept('error', `Abstract query "${artifact.name}" must not have a body.`,
            { node: artifact, property: 'name' });
    } else if (!isAbstract && !hasBody) {
        accept('error', `Query "${artifact.name}" is not abstract and must have a body ` +
            `(or be marked @abstract).`, { node: artifact, property: 'name' });
    }
}

/** A query that redeclares a `@final` query of any supertype is rejected. */
finalQueryNotOverridden(artifact: Artifact, accept: ValidationAcceptor): void {
    if (!this.isQueryArtifact(artifact) || !artifact.name) return;
    const parent = artifact.$container;
    if (!isArtifact(parent)) return;
    for (const inherited of getAllConceptChildren(parent)) {
        if (inherited === artifact) continue;
        if (inherited.concept?.ref?.name !== "query" || inherited.name !== artifact.name) continue;
        if (this.hasQueryFlag(inherited, "final")) {
            accept('error', `Final query "${artifact.name}" cannot be overridden.`,
                { node: artifact, property: 'name' });
        }
    }
}

/** `@override` requires a same-named query defined (or inherited) by a supertype. */
overrideQueryDeclaredInSuper(artifact: Artifact, accept: ValidationAcceptor): void {
    if (!this.isQueryArtifact(artifact) || !artifact.name) return;
    if (!this.hasQueryFlag(artifact, "override")) return;
    const parent = artifact.$container;
    if (!isArtifact(parent)) return;
    const declaredInSuper = getAllConceptChildren(parent).some(
        c => c !== artifact && c.concept?.ref?.name === "query" && c.name === artifact.name
    );
    if (!declaredInSuper) {
        accept('error', `Query "${artifact.name}" is marked @override, but no supertype defines it.`,
            { node: artifact, property: 'name' });
    }
}
```

Registration — appended to the `Artifact` list in `registerValidationChecks`, next to
`nonAbstractConcept` / `finalConcept`:

```typescript
Artifact: [ validator.nonAbstractConcept, validator.finalConcept,
            validator.queryBodyConsistency, validator.finalQueryNotOverridden,
            validator.overrideQueryDeclaredInSuper,
            validator.rootConcept, /* … unchanged … */ ],
```

Design notes:

- **`finalQueryNotOverridden` fires on every redeclaration**, with or without
  `@override` — `@final` means non-overridable, full stop.
- **`overrideQueryDeclaredInSuper` uses the transitive walk**
  (`getAllConceptChildren(parent)` minus the artifact itself), so a query overrides
  something defined by *any* ancestor — direct or inherited through an intermediate
  supertype — matching Java, where `@Override` is valid against an inherited method.
- **Name-based only.** Signature compatibility (parameters, return type) is deferred
  together with overloading; the red tests for it stay red.

---

## 3. Better alternative to the silent `undefined`: throw at call time

**File:** `packages/language/src/crete-proxy.ts` — `makeQueryFn`

An `@abstract` query is a contract; it must never execute. After computing `js`
(as today), intercept:

```typescript
    // An @abstract query is a contract, not an implementation: calling it is a
    // modelling error (the body belongs to a subclass), so the call throws instead
    // of silently returning undefined.
    if (query.flags.some(f => f.flag?.ref?.name === 'abstract')) {
        const fn = (() => {
            throw new Error(
                `Abstract query "${query.name}" has no implementation: ` +
                `override it in a subclass, or remove @abstract and provide a body.`);
        }) as BodyFn;
        fn.ast = receiver; // identity escape hatch, mirroring the element adapter
        return fn;
    }
```

Properties of this choice:

- **Throws at call time, not at resolution time.** `self.compute` still resolves to a
  callable (`typeof` works); only *calling* it fails. Consumers that merely enumerate
  queries (Handlebars `ownKeys`) are unaffected.
- **Works for every consumer** — constraints, Crete2T templates, interpreters, the
  evaluate panel — because they all go through `artifactProxy`.
- **Defense in depth:** even if validation was skipped (`--no-validate`) and an
  abstract query somehow carries a body, it still refuses to execute — abstract means
  "no implementation here".

Alternatives considered:

| Alternative | Verdict |
|---|---|
| Definition-time rules only (§2) | Necessary but not sufficient: they make bodyless *non-abstract* queries impossible, yet an `@abstract` query called on a concrete instance would still silently return `undefined`. |
| Don't expose abstract queries at all (resolution returns nothing) | Worse — the failure is silent again (`self.compute` → `undefined`, templates render nothing). |
| Return a marker object that throws on use | Magical: breaks `typeof`, identity comparison, and Handlebars truthiness. |
| Static analysis of call sites | Not feasible: dispatch is dynamic (the receiver is an L0 instance). |

One caveat to be aware of: a Crete2T template that *calls* an abstract query now fails
the run instead of rendering `undefined`. That is the intended strictness — a template
calling an unimplemented query is a bug — but templates that probe optionally should
check the concept first.

---

## 4. `@override` semantics vs. Java

| Java | Crete proposal |
|---|---|
| `@Override` is optional | `@override` flag is optional — existing code unaffected |
| Annotated method must override/implement a supertype method | Supertype must define (or inherit) a same-named query — **by name**; signature matching deferred |
| Annotating a method that overrides nothing → compile error | `overrideQueryDeclaredInSuper` error |
| `final` method cannot be overridden | `@final` query + `finalQueryNotOverridden` error |
| `abstract` method has no body; concrete method must | `queryBodyConsistency` errors, both directions |
| `abstract` + `final` → compile error | `:excludes` on the two flags |
| abstract methods normally only in abstract classes | **Enforced** (`abstractQueryOwner`), and concrete classes must implement every inherited abstract query (`abstractQueryImplemented`) — open question 1, resolved "yes" |

Combinations that become expressible:

```crete
@named concept base {
    @abstract query compute :ofType string {
        spec = """Contract: concrete subclasses provide a body."""
    }
    @final query version :ofType string {
        body = {{ return "1.0"; }}
    }
}
@named concept impl :extends base {
    @override query compute :ofType string {   // OK: base defines compute
        body = {{ return "impl"; }}
    }
    // query version …                          // ERROR: final query cannot be overridden
    @override query orphan :ofType string {     // ERROR: no supertype defines `orphan`
        body = {{ return "x"; }}
    }
}
```

> **As implemented:** `base` must be `@abstract` for `compute` to be abstract
> (`abstractQueryOwner`), and a concrete `impl` that does not implement every
> inherited abstract query is rejected (`abstractQueryImplemented`). See
> `example/figure/figure.crete` for the shape that validates.

---

## 5. Blast radius (verified against the repository)

| Concern | Impact |
|---|---|
| Kernel self-validation (`corpus.test.ts`: *validates on its own*) | New declarations follow proven patterns (sibling `:excludes` flags exist on `concept`); must stay green. |
| Example corpus (15 files, *no errors and no warnings*) | No breakage: the only example query (`featuremodel` `leaves`) has a body; `crete2` models declare none. |
| 657-reference fingerprint | Unchanged — kernel not counted, no example file changes. *(Superseded: the corpus now also carries `example/figure/` — fingerprint 689.)* |
| `packages/extension/builtins/crete.crete` | Must be synced byte-for-byte (`builtins.test.ts`). |
| `example/crete2/crete2.crete` | **Adapted** (decision, against this proposal's "left untouched" recommendation): its `query` concept got the same three flags, so the second-kernel demo fully reflects the kernel. Cost: five extra references in the corpus fingerprint. |
| Existing test fixtures | `validation.test.ts`, `query-inheritance`, `extension-proxy`, `evaluate` fixtures all have bodies — unaffected. |
| `oop-principles.test.ts` | `svc.compute` (bodyless, concrete) must gain `@abstract` to stay a valid definition; the final-query gap test turns **green**; the overloading and signature tests stay **red** (deferred). |
| External languages | Semantic breaking change: a spec-only kernel query that used to load now errors at definition time. Project is 0.4.x — worth a release note. |

---

## 6. Test plan

**Flip in `oop-principles.test.ts`:**
- *calling a query that has no implementation is an error* → add `@abstract` to
  `svc.compute` (so the definition is valid), keep the throw assertion → green.
- *a final query cannot be overridden* → `@final` now resolves; the override is
  rejected → green (assert the override error, and that nothing fails to resolve).
- *overriding with an incompatible signature* / *two queries with the same name* →
  stay red (deferred).

**New `query-modifiers.test.ts`** (mechanism tests):
1. `@abstract` query without body — no diagnostics.
2. `@abstract` query **with** body — *Abstract query … must not have a body*.
3. non-abstract query without body — *… must have a body (or be marked @abstract)*.
4. `@abstract @final` on one query — *Mutually exclusive flags*.
5. `@override` without a supertype definition — *no supertype defines it*.
6. `@override` with a direct supertype definition — clean.
7. `@override` where the definition is inherited through a grandparent — clean.
8. `@override` on a query whose supertype definition is `@final` — *cannot be overridden*.
9. abstract query called through the adapter — throws with the abstract message.
10. abstract query with a `spec` — clean (contract documentation is allowed).
11. existing virtual-dispatch behaviour unchanged (override still wins, inherited
    bodies dispatch to the override).

Full-suite gates: kernel self-validation, corpus (errors/warnings/fingerprint),
builtins sync test, and the whole language suite.

---

## 7. Open questions — resolved

1. **Should a concrete (non-`@abstract`) concept be forbidden from declaring
   `@abstract` queries?** → **Yes, enforced.** `abstractQueryOwner` rejects abstract
   queries outside abstract concepts, and `abstractQueryImplemented` requires every
   non-abstract concept to implement the abstract queries it inherits (Java rules).
2. **`spec` on abstract queries:** → **Allowed** (the spec documents the contract;
   only the body is forbidden). `classmodel`'s stricter "no spec or body" is a
   user-level policy on its own concept.
3. **Severity:** → **Errors, no migration.** There are no bodyless kernel queries in
   any in-repo language, so errors break nothing here; external languages take the
   breaking change as a release note.
4. **`crete2`:** → **Adapted**, not left untouched (see §5): its `query` concept got
   the same three flags, so the second-kernel demo fully reflects the kernel.

---

## 8. Implementation order — done

1. Kernel: three flags on `query` + sync `packages/extension/builtins/crete.crete`. ✅
2. Validator: five checks + registration (see §2 note). ✅
3. Adapter: abstract-call throw in `makeQueryFn`. ✅
4. Tests: the two gap tests flipped, `query-modifiers.test.ts` added, full suite run
   (only the two deferred reds remain). ✅
5. Docs: `crete-kernel.md` (query concept + *Query modifiers*), `validation-rules.md`
   (five checks), `emf.md` crosswalk (query/parameter row), README feature table,
   `examples.md` + the worked example `example/figure/`. ✅