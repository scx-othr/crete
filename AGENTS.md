# AGENTS.md

Guidance for automated agents and new contributors working in this repository.

## What this repo is

**Crete** — a self-hosting meta-modeling language built with [Langium](https://langium.org).
One grammar, one AST (`Artifact`), one generic validator; the modeling language is specialized
by *declaring* concepts in `runtime/*.crete`, not by writing per-language code.

See `README.md`, `docs/crete-core-metamodel.md` (kernel diagram) and `docs/emf.md` (EMF comparison).

## Build & test

```bash
npm install                                   # workspaces: packages/language, packages/extension
npm run langium:generate                      # REQUIRED first step; see gotcha #1
npm run build                                 # tsc -b tsconfig.build.json + workspace builds
npm run watch                                 # incremental, all workspaces
npm test                                      # vitest, packages/language only — currently fails, see Structure
```

`langium:generate` is a two-step pipeline: `langium generate` followed by
`packages/language/scripts/apply-textmate-extensions.mjs`. `langium:watch` runs
`packages/language/scripts/watch.mjs`, which spawns the generator and keeps re-applying the same
rules. Both are needed because the generator does not know about the embedded-JavaScript highlighting
rules — see *TextMate grammar* under Gotcha #3.

There are two workspaces, `language` and `extension`, and nothing else. The Langium template notes in
`packages/language/README.md` and `packages/extension/langium-quickstart.md` are unedited boilerplate:
they describe a richer layout and list test files (`packages/language/test/{linking,parsing,validating}.test.ts`)
that do not exist here. Trust this file and `README.md` over them.

### Gotchas

1. **`packages/language/src/generated/` is gitignored.** A fresh clone does not type-check or
   build until `npm run langium:generate` has run. Re-run it after *every* grammar edit
   (`npm run langium:watch` during development).
2. `packages/language` reports `"build": "echo 'No build step'"`. Real compilation happens in the
   root `tsc -b tsconfig.build.json`, which references `language/tsconfig.src.json`,
   `language/tsconfig.test.json` and `extension/tsconfig.json`. Do not "fix" the language build
   script — it is intentional.
3. **TextMate grammar.** `packages/extension` builds via `build:prepare`, which copies
   `packages/language/syntaxes/crete.tmLanguage.json` into the extension — so the language copy is
   the only one to look at, and neither copy is ever edited by hand. `langium generate` regenerates
   that file but drops the rule that highlights the JavaScript inside `{{ … }}`; the rule therefore
   lives in `packages/language/textmate-extensions.json` and is merged back by
   `scripts/apply-textmate-extensions.mjs` (run automatically by `langium:generate` and by
   `langium:watch`). Add or change embedding rules **in the fragment**, never in the generated file,
   and keep the rule's `name` in sync with `contributes.grammars[0].embeddedLanguages` in
   `packages/extension/package.json` (`meta.embedded.block.javascript`).
4. TypeScript is `strict` **plus** `noUnusedLocals`, `noImplicitReturns`, `noImplicitOverride`.
   Unused imports break the build.
5. `package.json` pins Node 20.19.2 / npm 10.8.2 via Volta; `engines` allow Node ≥ 20.10. Other
   Node versions work but diagnostics output may differ.

## Layout

| Path | Role |
|---|---|
| `packages/language/src/crete.langium` | The grammar. Any edit here means regenerate + re-check scoping/validation |
| `packages/language/src/crete-scoping.ts` | Export computation, import resolution, per-reference scopes, plus shared hierarchy helpers (`getSuperConcepts`, `getAllConceptChildren`, `isCompatibleConcept`) — import these rather than re-walking hierarchies |
| `packages/language/src/crete-validator.ts` | All well-formedness rules + the `constraint` interpreter + the `self` proxy (`artifactProxy`) |
| `packages/language/src/crete-module.ts` | DI module; `registerValidationChecks` wires check methods to AST types |
| `packages/language/src/crete-tokens.ts` | Semantic highlighting — update when adding AST features |
| `packages/language/src/index.ts` | Public API. `./crete-validator.js` export is deliberately commented out |
| `packages/language/textmate-extensions.json` | Hand-written grammar rules (embedded JavaScript) merged into the generated TextMate grammar |
| `packages/language/scripts/` | `apply-textmate-extensions.mjs` (one-shot merge), `watch.mjs` (generator + merge) |
| `runtime/` | `crete.crete` is the kernel; the rest are metamodels + example models. **The kernel is validated by everything below it — regressions there break all examples** |

## How to add a well-formedness rule

1. Add a method to `CreteValidator` in `crete-validator.ts` with signature
   `(node: X, accept: ValidationAcceptor)`.
2. Register it in the `ValidationChecks` map in `registerValidationChecks`.
3. Always pass `{ node, property, index }` to `accept` so the diagnostic range is precise —
   `{ node }` alone underlines the whole element.
4. If the rule needs hierarchy knowledge, reuse the helpers in `crete-scoping.ts`.
5. Add semantic highlighting in `crete-tokens.ts` if the rule concerns a new AST property.

## Semantic conventions to preserve

- **Containment vs. cross-reference.** `child` is a tree edge and defines scope; `reference` and
  `clause` are resolved by qualified name. Do not conflate them.
- **`reference` vs. `clause`.** `reference` is language-given; `clause` is a relation kind
  *authored by a metamodel*. New relation semantics generally belong on `clause`.
- **Direct vs. inherited flags.** `root`, `named`, `unnamed` are resolved transitively
  (`getAllConceptFlags`); `abstract` and `final` are read from the declaration's own flags. This
  split is deliberate (a concrete subclass of an abstract concept is legal) — decide explicitly
  which side a new flag belongs to.
- **Level discipline.** `crete.crete` defines the language of metamodels; `classmodel.crete`
  defines a domain language; `shop.classmodel.crete` is a model. Names may legitimately repeat
  across levels (`core.type` vs `classmodel.type`); resolution is level-relative.
- **The validator must stay generic.** It may not contain domain knowledge about classes, state
  machines or use cases; those live only in `runtime/`.

## Findings

Confirmed by reading the source or by executing against `runtime/`. Fix or document before building
on top.

### Bugs

- **Wrong element named in the `final` diagnostic.** `finalConcept` reports
  `"Final concept " + artifact?.name`, naming the *subclass* rather than the final type being
  extended (`c.targets[0].ref?.name`).

### Scoping

- **`$refText`-based filtering.** `getChildrenInScope` accepts `core.<kind>` and `crete.core.<kind>`
  as hard-coded textual prefixes instead of resolved references, so a kernel reached through a
  differently-named import path silently loses its features.

### Fragile by design

- **A stray `(` is a lexer problem, not a parser problem.** The grammar has no parenthesis tokens any
  more (see *Fixed*), so `concept c(child other)` does *not* fail to parse: the two characters are
  discarded as unknown characters and the remaining text still yields two artifacts, `concept c` and a
  top-level `child other`. Langium converts the lexer errors into diagnostics so the user does see
  errors, but they read `unexpected character: ->(<-` plus cascading complaints about roots and
  unnamed instances — nothing says "children belong in braces". `DocumentBuilder` reports them; a
  harness must count `parseResult.lexerErrors` as well as `parserErrors` or it will conclude the input
  was fine.
- **Constraint bodies are `new Function`.** Arbitrary code execution inside the language-server
  process, re-evaluated on every validation pass. An exception thrown by a body is caught by
  Langium and surfaced as a generic `An error occurred during validation: …` error, so authoring
  mistakes are visible; a *looping* body is not — validation is synchronous and cannot be
  preempted, so it hangs the server (verified: the process has to be killed). Acceptable for a
  teaching prototype; it is the first thing that would need to change for anything else.
- **Constraints are silently skipped** when `errorMessage` is absent or `body` is not a `{{ … }}`
  `SCRIPT` literal (`customConstraints` requires both). A metamodel author gets no feedback for a
  malformed constraint declaration. Note the sign convention when writing or testing constraints:
  the body must express the **rule** (`self.name[0] === self.name[0].toUpperCase()`), and the
  constraint fires when it evaluates *falsy*.

### Fixed

- **Unit-level siblings were invisible to each other.** `addArtifactScopes` contributed unqualified
  sibling names only while the container was an `Artifact`; at the `Unit` it added the imports and
  nothing else, so two top-level artifacts in one file could not reference one another (verified
  pre-fix: `Could not resolve reference to Artifact named 'a.Article'` between two sibling
  packages). `unit.artifacts` is now added before the imports, mirroring the artifact case —
  artifacts themselves unqualified, their descendants under a qualified prefix, and local names
  shadowing imported ones (`StreamScope` resolves the first match, so insertion order is precedence).
  Note that this does *not* make the nesting inside a top-level `package` optional: only `@root`
  concepts may appear at the unit root (`rootConcept`), which is why every file in `runtime/` starts
  with a package.
- **Parentheses were removed from the grammar entirely.** First the `child` alternative of the
  `( … )` group went, together with the `parenthesized` flag in the kernel and the three
  `parenthesized*` validation rules (~90 lines; they reconstructed a prefix of the parent's CST text
  with repeated `String.replace` calls and compared `lastIndexOf("{")` to `lastIndexOf("(")`, which
  misfired whenever a child's text occurred earlier in the parent or a comment contained a brace);
  then the group itself, so `Artifact` is now `flags* concept name? clauses* ('{' body '}')?`. The
  whole language has one declaration site: the brace body, with optional `;` separators. Everything in
  `runtime/` was rewritten accordingly — parameter lists (`operation findCustomer @ofType Customer {
  parameter email @ofType String; … }`, `trigger refill { parameter amount @ofType Integer; }`),
  multiplicities (`multiplicity { lower = 1; upper = 1 }`), and `@public class Article()` became
  `@public class Article`. Nothing in `runtime/` contains a parenthesis outside a `{{ … }}` body now.
- **`langium generate` destroyed the hand-edited TextMate grammar.** Now handled by the fragment +
  merge pipeline described under Gotcha #3.
- **`artifactProxy` / `self.root` hung the language server.** The loop tested
  `isArtifact(artifact.$container)` while assigning from it, so it never advanced; any body using
  `self.root` on a nested element spun forever (verified by running the pre-fix code: the build
  never returned and the process had to be killed). Now walks `current.$container`, and the result
  is wrapped in `artifactProxy` so flags, clauses and references of the root stay navigable —
  previously it returned a bare AST node even when it terminated.
- **Import scopes were pooled across the whole unit.** `getExportedArtifactsFromFile` indexed every
  import of the unit and handed the union to each `Import.artifact` reference, so
  `import Beta from "a.crete"` resolved when a neighbouring `import Beta from "b.crete"` happened to
  be present (verified: pre-fix 0 diagnostics, post-fix the unresolved-reference error). Each import
  now resolves against its own file only.

Each of these was checked by running all ten `runtime/` files (0 errors, plus the one expected
`@weak` warning in `abcd.modules.crete`) together with small fixtures, before and after the change.
Run such a harness before touching scoping or the grammar — there is still no test suite.

### Structure

- **Triplicated rule families.** `many`/`unique`/`allowedType`/`acyclic`/`reflexive`/`opposite`
  exist in near-identical copies for `clause`, `reference` and
  `attribute`. A parameterized helper over "concept-typed property" would remove ~150 lines;
  `ConceptTypedProperty` already exists in the kernel as the shared abstraction.
- **No tests.** `vitest` is configured (`include: ['**/*.test.ts']`) but `packages/language/test/`
  does not exist, so `npm test` currently fails with "No test files found". The Langium test
  utilities (`langium/test`, `parseHelper` + `validationHelper` over an in-memory `emptyFileSystem`)
  are the standard way to start; `runtime/*.crete` are ready-made fixtures. Linking, parsing and
  validation suites were anticipated by `packages/language/README.md` but never added.

### Backlog candidates

- `.ecore` exporter (`classmodel.crete` → Ecore), which would make Crete a textual front-end for
  EMF tooling. Mapping and expressibility limits are tabulated in `docs/emf.md` §8.
- Move `runtime/` validation into a regression suite: every kernel feature has a declaration in
  `modules.crete` / `abcd.modules.crete` that could serve as a fixture.
- Decide the fate of `@weak` diagnostics (currently warning severity): a body that throws yields a
  generic internal-error diagnostic instead of the authored message, so `weak` cannot soften it.

### Writing a verification harness

Until there is a test suite, ad-hoc scripts are the way to check behavior. The Langium 4 idiom that
works (note that `DocumentBuilder.build` takes **documents**, not URIs):

```js
import { createCreteServices } from './packages/language/out/index.js';
import { NodeFileSystem } from 'langium/node';

const { shared } = createCreteServices({ ...NodeFileSystem });
const docs = await Promise.all(uris.map(u => shared.workspace.LangiumDocumentFactory.fromUri(u)));
await shared.workspace.DocumentBuilder.build(docs, { validation: true });   // documents, not URIs
docs.forEach(d => console.log(d.uri.path(), d.diagnostics));
```

Run it from the repo root (so `langium` resolves) with `node script.mjs`, after `npm run build`.
Things that cost a cycle to find:

- In-memory documents (`fromString`) are not in the workspace index, so a fixture must carry the
  files it imports **in the same build set** — pass `runtime/crete.crete` along, under a URI inside
  `runtime/` so the relative import path resolves.
- An `Import` names exactly **one** artifact: `import crete.core.* from "crete.crete";` — comma lists
  are not part of the grammar.
- Top-level artifacts are not `;`-terminated, must be instances of a `@root` concept, and reach the
  kernel through `crete.core.*` (`crete.crete` is `core.package crete { package core { … } }`).
- `shared` has no `dispose()`; just let the process exit.

Delete scratch scripts afterwards — or, better, turn them into `packages/language/test/*.test.ts`.
