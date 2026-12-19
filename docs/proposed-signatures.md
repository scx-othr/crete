# Proposed Extensions: Query Signatures — Signature-Checked Overriding and Overloading

Concrete design for review. This is the second half of the query-modifier work
(`proposed-extensions.md`, implemented): the two principles that stayed red are exactly
the two this proposal addresses.

- **Gap 1 — signature-compatible overriding.** Overriding is name-based: a subclass may
  redeclare an inherited query with different parameters or a different return type, and
  the redefinition silently replaces the parent's query. Red test: *overriding with an
  incompatible signature is rejected* (`oop-principles.test.ts`).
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

**Refinements to the shipped checks** (they match by name only today):

| Check | Refinement under signatures |
|---|---|
| `overrideQueryDeclaredInSuper` | `@override` is valid when the query matches **at least one** inherited signature (Java: overrides *or implements*). Orphan `@override` still errors. |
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

     Strict, unlike today's silent `undefined` binding — but only for genuinely
     overloaded names, which no in-repo language has yet (§5).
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
| Overriding requires identical parameter types (invariant) | Same (`signatureCompatible`) |
| Covariant return types allowed since Java 5 | Same (`isCompatibleConcept` on the return type) |
| Overloads: same name, different parameter lists | Same (signature-differing siblings) |
| `@Override` valid if it overrides/implements a supertype method | `@override` valid against ≥1 inherited signature |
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
| Example corpus | Untouched: **no in-repo kernel query has parameters** (`featuremodel`'s `leaves` is parameterless; `classmodel`'s `parameter` is a domain concept of the class-model language, not a kernel query parameter). Fingerprint and diagnostics stay as they are. |
| `uniqueNameInScope` | Only same-named *query* siblings change behaviour — none exist in the corpus; the exemption is keyed on the kernel concept name. |
| Adapter | Single-candidate path byte-for-byte today's behaviour; multi-candidate path is new code. Extensions untouched. |
| Crete2T / interpreters / evaluate panel | Gain overloading for free (they all go through `artifactProxy`); single-query behaviour unchanged. |
| `crete2` custom kernel | Its `query` concept mirrors the kernel (adapted in the modifier work), so signature checks bind it identically. |
| External languages | Additive: new errors fire only on previously *silently wrong* patterns (incompatible overrides). A language that today overloads by accident (duplicate names were already errors, so it cannot) is unaffected. |

---

## 6. Test plan

**Flip the two reds** (`oop-principles.test.ts`):
1. *overriding with an incompatible signature is rejected* → `process(string)` overridden
   by `process(number)` errors; green.
2. *two queries with the same name but different parameters* → no L1 diagnostics;
   `s.process()` → `"processed no args"`, `s.process(42)` → `"processed with args"`; green.

**New, in a `query-signatures.test.ts`** (mechanism) plus principle tests:
3. Covariant return type accepted; invariant parameter rule: reordered parameters error.
4. Arity change between supertype and override errors.
5. Diamond: same signature from two branches → ambiguous-override error; different
   signatures → legal overload set.
6. Dispatch: most-specific overload wins; ambiguous call throws naming both; unmatched
   call throws the no-overload message.
7. Single-query leniency pinned: wrong arity on a non-overloaded query still binds
   `undefined` (today's behaviour, documented).
8. `@override` with overloads: valid against ≥1 inherited signature; orphan still errors.
9. `@final query process(string)` + `query process(number)` in a subclass: valid (final
   binds per signature); same-signature redeclaration: error.
10. Unresolved `:ofType` on either side: no signature diagnostic (tolerance).
11. Gates: kernel self-validation, corpus (errors/warnings/fingerprint), builtins sync,
    full suite — only genuinely deferred items may stay red (there should be none).

---

## 7. Open questions

1. **Parameter matching — invariant or contravariant?** Java is invariant; theory
   (BallCapola-style, Scala) allows contravariant parameters for sound overriding.
   *Recommendation:* invariant — consistent with the Java framing of the whole feature
   set, and simpler to explain in a modeling course.
2. **Return covariance** — allow (Java 5+, recommended) or require invariance?
3. **Arity strictness for non-overloaded queries** — keep today's lenient binding
   (recommended; pinned by test 7) or make every call strict? Strict-everywhere is a
   later tightening, not part of this proposal.
4. **`@many` parameters** — included in signatures as list-shaped parameters (exact
   arity, one array argument), as drafted. Alternative: defer `@many` parameters out of
   v1 entirely.
5. **Diamond same-signature conflict** — definition-time error (recommended) vs. keeping
   the positional winner. The error is strictly more honest; the positional winner is
   undocumented behaviour nothing in-repo relies on.

---

## 8. Implementation order (upon approval)

1. `querySignature` / `signaturesEqual` / `signatureCompatible` helpers + unit tests.
2. Validator: `overrideSignatureCompatible` + the three refinements (§2 table) +
   `uniqueNameInScope` exemption → flip red test 1.
3. Adapter: `declaredQueries` + signature-grouped dispatch (§3.2) → flip red test 2.
4. `query-signatures.test.ts` + principle-test flips; full suite.
5. Docs: `validation-rules.md` (new check + refinement notes), `crete-kernel.md`
   (signatures under *Query modifiers*), `emf.md` crosswalk (query row: Java method
   semantics now complete), README feature table, and — if Felix wants a worked example —
   extend `example/figure/` with an overloaded `format` query (e.g. `format()` vs
   `format(:ofType string)`).