# Proposed Extensions: Query Signatures — Signature-Checked Overriding and Overloading

> **Status: implemented.** Felix resolved the open questions (§7): parameters **invariant**,
> return type **covariant**, **strict arity/type checking everywhere** (not just for overloads),
> `@many` parameters **in v1**, diamond same-signature conflicts a **definition-time error**, and
> the figure example **extended** with an overloaded `format` query.
>
> **Follow-up decision (implemented): Java's permissive override rule.** A redeclaration with
> *different* parameters is a **new overload**, not an error — a subclass may override `x(A)` and
> declare `x(B)` at the same time. Only a same-parameter redeclaration that *widens* the return
> type is rejected. (The draft's strict rule — "a subclass may not add an overload of an inherited
> query" — is superseded; see the note under §2 and the resolved questions in §7.)
>
> Where the implementation diverges from the draft below, the relevant section notes it. This is
> the second half of the query-modifier work (`proposed-extensions.md`, implemented): the two
> principles that stayed red are exactly the two this proposal addresses.

- **Gap 1 — signature-compatible overriding.** Overriding is name-based: a subclass may
  redeclare an inherited query with a different return type, and the redefinition silently
  replaces the parent's query. Red test: *overriding with an incompatible signature is
  rejected* (`oop-principles.test.ts`) — as implemented, the rejected case is a **widened
  return type** (a different parameter list is a legal overload; see the follow-up decision
  above).
- **Gap 2 — overloading.** Two queries of the same name with different parameter lists
  are impossible: `uniqueNameInScope` rejects the duplicate name, and the adapter
  dispatches on name alone. Red test: *two queries with the the same name but different
  parameters*.

Everything else — abstract contracts, finality, `@override`, the runtime throw — is
implemented and green.

---

## 1. Foundation: what a signature is

A query already carries everything a signature needs:

- **parameter types** — its `parameter` children, each with a mandatory `:ofType type`;
- **return type** — the query's own mandatory `:ofType type` clause.

One shared helper (new `crete-signatures.ts`, or appended to `crete-scoping.ts`):

```typescript
/** Ordered parameter types and the return type of a query, resolved. */
interface QuerySignature {
    params: Array<{ type: Artifact | undefined; many: boolean }>;
    returns: Artifact | undefined;
}

function querySignature(query: Artifact): QuerySignature;

/** Java equality: same arity, same parameter types in order (identity of resolved types),
    same `@many` markers. Parameter names and cardinality other than `@many` are ignored. */
function signaturesEqual(a: QuerySignature, b: QuerySignature): boolean;

/** Java subtyping rule: parameters invariant, return type covariant. */
function signatureCompatible(override: QuerySignature, overridden: QuerySignature): boolean {
    // params: equal count, per-position `isCompatibleConcept` both directions (invariant);
    // return: isCompatibleConcept(overridden.returns, override.returns) — the override's
    // return type must be a subtype of the overridden one.
}
```

Unresolved `:ofType` targets (broken references, partial parses) make a signature
**unresolved**; every check below skips unresolved signatures rather than reporting —
the same tolerance `isCompatibleConcept` applies, so a broken reference yields at most
one diagnostic instead of a cascade.

---

## 2. Gap 1 — signature-checked overriding (validator only)

New check `overrideSignatureCompatible`, registered on `Artifact`, keyed on the kernel
`query` concept like the five modifier checks:

- For query `Q` on concept `C`, collect the inherited same-named queries `S` — the same
  transitive `getAllConceptChildren(owner)` walk minus the artifact itself that
  `finalQueryNotOverridden` and `overrideQueryDeclaredInSuper` already use.
- For each `S` with a resolved signature: `signatureCompatible(Q, S)` must hold, else

  > *Query "q" overrides "base.q" with an incompatible signature: parameter types must
  > match in order and count; the return type may only narrow.*

- Fires on **every** redeclaration, with or without `@override` — Java checks all
  overrides, not only annotated ones (consistent with `finalQueryNotOverridden`).
- **Diamonds:** two branches declaring the same name with the *same* signature is a true
  conflict — today the winner is positional (BFS order of `getAllConceptChildren`).
  With signatures available, report it instead:

  > *Query "q" is inherited from "A" and "B" with identical signatures — ambiguous
  > override; rename one or narrow the inheritance.*

  Same name, *different* signatures, from two branches: legitimate overloading (Part 3) —
  not an error.

> **As implemented (permissive rule):** the `signatureCompatible(Q, S)` requirement applies
> only to those `S` whose parameters are *identical* to `Q`'s — those occupy the inherited
> slot, and only the return type can disagree (it may not widen). A redeclaration with
> different parameters is a new overload and draws no diagnostic. See the note under §6.

**Refinements to the shipped checks** (they match by name only today):

| Check | Refinement under signatures |
|---|---|
| `overrideQueryDeclaredInSuper` | `@override` is valid when a supertype declares the **same parameter signature** (Java: overrides *or implements*; the return type is checked separately). Orphan `@override` still errors. |
| `finalQueryNotOverridden` | `@final` binds **per signature**: a final `process(string)` does not forbid overloading `process(number)`; only a same-signature redeclaration errors. |
| `abstractQueryImplemented` | Implementation must match the abstract query's **signature**, not merely its name. |

---

## 3. Gap 2 — overloading (validator exemption + adapter dispatch)

### 3.1 Validator: exempt same-named queries from `uniqueNameInScope`

`uniqueNameInScope` currently rejects any two `@named` siblings with equal names. For
two sibling **queries** (kernel concept name `query`), compare signatures instead:

- different signatures → legal overloads;
- identical signatures → *Duplicate name "q" with an identical signature in parent scope*.

The check stays generic (keyed on the kernel concept name, like the modifier checks).
Nothing else blocks the name: query names are not cross-reference targets anywhere in
scoping — dispatch is by string at runtime.

### 3.2 Adapter: dispatch by arguments

`declaredQuery` returns one query (`.find()` — first match wins). Replace with
`declaredQueries(artifact, name): Artifact[]` collecting **all** same-named queries on
the receiver's concept chain, then:

1. **Group by signature, deepest declaration wins.** A query's depth is its owner
   concept's BFS distance in the receiver's chain (`conceptDepths` already computes
   exactly this for extensions). Per signature group, the most derived declaration is
   the one that runs — that *is* overriding; the remaining groups are the overloads.
   (Equal-depth duplicates of one signature are the diamond conflict of §2 — a
   definition-time error, so the runtime never sees them.)
2. **One candidate** (no overloads): behave **exactly as today** — positional binding,
   missing arguments become `undefined`. Pinned by a test; zero blast radius.
3. **Several candidates** (overloads): select by the call's arguments:
   - **applicability** — arity matches, and each argument's runtime type fits the
     parameter type: JS `number`/`string`/`boolean` map to the correspondingly named
     `primitive`; a proxy or raw artifact (unwrap via `.ast`) matches a concept-typed
     parameter when `isCompatibleConcept(paramType, argConcept)`; arrays only fit
     `@many` parameters.
   - **most specific wins** — pairwise-subtype parameter types (Java's most-specific
     rule); ties throw, naming both candidates — the same error style as
     `resolveExtension`'s *ambiguous extension*.
   - **no applicable overload** → throw:

     > *No overload of query "q" matches the call (arity or argument types).*

     > **As implemented (Felix's decision): strict everywhere.** The draft kept today's
     > lenient binding for non-overloaded queries; the decision was to arity/type-check
     > *every* query call — a lone query called with the wrong arity or argument types
     > now throws too (*Query "q" expects N argument(s) …* / *Argument i of query "q"
     > does not fit parameter of type T.*). No in-repo query has parameters, so nothing
     > existing breaks; the transform suite (64 tests) confirms it.
4. The selected query's body runs through `makeBodyFn` unchanged; parameters bind
   positionally as today.

The property `process` stays a **single callable** on the proxy regardless of overload
count, so `ownKeys`, Handlebars guards and `typeof` probes are unaffected.

### 3.3 Extensions keep shadowing the whole set

A Crete2T extension named `process` shadows *all* overloads of `process` for the run —
extensions carry no signature. Documented; no change to `resolveExtension`.

---

## 4. Java comparison

| Java | Crete proposal |
|---|---|
| Signature = name + ordered parameter **types** (names irrelevant) | Same — parameter names are documentation; dispatch is positional |
| A same-signature redeclaration overrides; the return type may only narrow | Same — identical parameters occupy the inherited slot; a widened return is rejected (`signatureCompatible`) |
| A different-signature redeclaration is a new overload, coexisting with inherited methods | Same (permissive rule) — a subclass may override `x(A)` and declare `x(B)` at the same time |
| Overloads: same name, different parameter lists | Same (signature-differing siblings, and across an inheritance boundary) |
| `@Override` valid if it overrides/implements a supertype method | `@override` valid when a supertype declares the same parameter signature |
| `final` method: no overriding | `@final` per signature: no same-signature redeclaration; overloading still allowed |
| Most-specific applicable overload wins; ambiguous → compile error | Most specific wins at call time; ambiguous → throw naming candidates |
| Erasure conflicts (generics) | N/A — Crete has no generics |
| Static dispatch of overloads | **Dynamic**: selection happens at call time on actual arguments (Crete's calls come from untyped JS bodies and templates) |

The last row is the honest divergence: Crete cannot select overloads statically at
declaration sites, because call sites are scripts. Runtime selection is the only option
— and it is *more* permissive than Java (a call site need not compile against one
overload), at the cost of errors surfacing at execution, not definition time.

---

## 5. Blast radius (verified against the repository)

| Concern | Impact |
|---|---|
| Kernel self-validation | Untouched — the kernel declares no query instances. |
| Example corpus | **No in-repo kernel query has parameters** (`featuremodel`'s `leaves` is parameterless; `classmodel`'s `parameter` is a domain concept of the class-model language, not a kernel query parameter), so no existing file changes behaviour. *As implemented:* the figure example was extended with two overloaded `format` queries on `shape` (Felix's decision) — fingerprint 689 → 695. |
| `uniqueNameInScope` | Only same-named *query* siblings change behaviour — none exist in the corpus; the exemption is keyed on the kernel concept name. |
| Adapter | *As implemented:* the single-candidate path is **not** byte-for-byte today's behaviour — per the strict-everywhere decision, lone queries now get arity/type-checked at call time (the draft's lenient-binding fallback was dropped). Multi-candidate dispatch is new code. Extensions untouched. |
| Crete2T / interpreters / evaluate panel | Gain overloading for free (they all go through `artifactProxy`); single-query behaviour unchanged. |
| `crete2` custom kernel | Its `query` concept mirrors the kernel (adapted in the modifier work), so signature checks bind it identically. |
| External languages | Additive: new errors fire only on previously *silently wrong* patterns (incompatible overrides). A language that today overloads by accident (duplicate names were already errors, so it cannot) is unaffected. |

---

## 6. Test plan

**Flip the two reds** (`oop-principles.test.ts`):
1. *overriding with an incompatible signature is rejected* → as implemented under the
   permissive rule, the rejected case is a **widened return type** on a same-parameter
   redeclaration; a different parameter list is a legal overload. Green.
2. *two queries with the same name but different parameters* → no L1 diagnostics;
   `s.process()` → `"processed no args"`, `s.process(42)` → `"processed with args"`; green.

**New, in a `query-signatures.test.ts`** (mechanism) plus principle tests:
3. Covariant return type accepted; a changed / reordered parameter list is a **new overload**
   (legal, per the permissive rule) rather than an error.
4. An arity change between supertype and subclass is a new overload (legal).
5. Diamond: same signature from two branches → ambiguous-override error; different
   signatures → legal overload set.
6. Dispatch: most-specific overload wins; ambiguous call throws naming both; unmatched
   call throws the no-overload message.
7. ~~Single-query leniency pinned~~ → **as implemented, the opposite**: a lone query with
   wrong arity or argument types throws (strict-everywhere decision).
8. `@override` with overloads: valid against a supertype declaring the same parameter
   signature; orphan still errors; same-concept siblings never satisfy the assertion.
9. `@final query process(string)` + a *sibling* `query process(number)`: valid (final binds
   per signature); a same-signature redeclaration in a subclass: error. A subclass **may**
   add an overload of an inherited query (permissive rule — see the note below).
10. Unresolved `:ofType` on either side: no signature diagnostic (tolerance).
11. Gates: kernel self-validation, corpus (errors/warnings/fingerprint), builtins sync,
    full suite — **all green; no test stays red.**

> **Note (§2 refinement, as implemented — Java's permissive rule).** The draft's §2 rule
> ("`signatureCompatible(Q, S)` must hold for every inherited same-named `S`") was initially
> implemented strictly, which forbade a subclass from adding an overload of an inherited query.
> Felix then chose **Java's permissive rule**: `overrideSignatureCompatible` now fires only when
> a redeclaration has *identical* parameters to an inherited query (it occupies that slot) and
> *widens* the return type. A redeclaration with different parameters is a new overload that
> coexists with the inherited queries — a subclass may override `x(A)` and declare `x(B)` at the
> same time. `overrideQueryDeclaredInSuper` correspondingly accepts any supertype query with the
> same parameter signature. Pinned by tests in `oop-principles.test.ts` and
> `query-signatures.test.ts`.

---

## 7. Open questions — resolved by Felix

1. **Parameter matching — invariant or contravariant?** → **Invariant** (Java's rule).
2. **Return covariance** → **Covariant** (Java 5+): the override's return type may narrow.
3. **Arity strictness for non-overloaded queries** → **Strict everywhere**: every query call
   is arity/type-checked and throws on mismatch (the draft's lenient-binding fallback was
   dropped).
4. **`@many` parameters** → **In v1**: list-shaped, exact arity, one array argument; the
   `@many` marker is part of the signature.
5. **Diamond same-signature conflict** → **Definition-time error** (`ambiguousInheritedQuery`);
   the positional winner is gone.
6. *(added during review)* **Figure example** → **Extended** with two overloaded `format`
   queries on `shape`; `label` calls `format(2)`, demonstrating overload dispatch from a
   final query body.
7. *(follow-up after first implementation)* **Strict vs. permissive override rule** →
   **Java's permissive rule**: a subclass may override an inherited query `x(A)` and declare
   `x(B)` at the same time; only a same-parameter redeclaration that widens the return type is
   rejected. (The first implementation was strict — "overloads live on one concept" — and was
   changed on Felix's instruction.)

---

## 8. Implementation order — done

1. `querySignature` / `parametersEqual` / `signatureCompatible` / `overloadKey` helpers
   (`crete-signatures.ts`) + mechanism tests. ✅
2. Validator: `overrideSignatureCompatible` + `ambiguousInheritedQuery` + the refinements
   (§2 table) + `uniqueNameInScope` exemption → red test 1 flipped. ✅
3. Adapter: `declaredQueries` + signature-grouped call-time dispatch (§3.2) → red test 2
   flipped. ✅
4. `query-signatures.test.ts` (23 tests) + principle-test flips; full suite green
   (language 241, transform 64). ✅
5. Docs: `validation-rules.md` (new checks + refinement notes), `crete-kernel.md`
   (signatures under *Query modifiers*), `emf.md` crosswalk (query row), README feature
   table + test counts, `examples.md`, and `example/figure/` extended with the overloaded
   `format` queries (fingerprint 689 → 695). ✅