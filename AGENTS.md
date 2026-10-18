# AGENTS.md

Guidance for automated agents and new contributors working in this repository.

## Working agreements

- **References are Felix' call.** Never add, remove, edit or "fix" bibliographic references
  — the companion paper's `latex/references.bib` and any `\cite{...}` / bibliography changes —
  without Felix' explicit confirmation. Propose the exact entry and the reason, then wait for
  approval. This holds even when a reference looks wrong, missing, or fabricated: surface it,
  do not change it unilaterally.

## What this repo is

**Crete** — a self-hosting meta-modeling language built with [Langium](https://langium.org).
One grammar, one AST (`Artifact`), one generic validator; the modeling language is specialized
by *declaring* concepts in `example/*.crete`, not by writing per-language code.

See `README.md`, `docs/crete-core-metamodel.md` (kernel diagram) and `docs/emf.md` (EMF terminology crosswalk).

## Build & test

```bash
npm install                                   # workspaces: packages/language, packages/extension
npm run langium:generate                      # REQUIRED first step; see gotcha #1
npm run build                                 # tsc -b tsconfig.build.json + workspace builds
npm run watch                                 # incremental, all workspaces
npm test                                      # vitest, packages/language — parsing, scoping, validation, multi-level, corpus
```

`langium:generate` is a two-step pipeline: `langium generate` followed by
`packages/language/scripts/apply-textmate-extensions.mjs`. `langium:watch` runs
`packages/language/scripts/watch.mjs`, which spawns the generator and keeps re-applying the same
rules. Both are needed because the generator does not know about the embedded-JavaScript highlighting
rules — see *TextMate grammar* under Gotcha #3.

There are two workspaces, `language` and `extension`, and nothing else. The Langium template notes in
`packages/language/README.md` and `packages/extension/langium-quickstart.md` are unedited boilerplate:
they describe a richer layout and list test files (`packages/language/test/{linking,parsing,validating}.test.ts`)
that are **not** the ones here — this repo's suite is `parsing/scoping/validation/multilevel/corpus.test.ts`
(see *Testing*). Trust this file and `README.md` over them.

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
   that file and knows nothing about the JavaScript inside `{{ … }}` or about the two prefixes; those
   rules live in `packages/language/textmate-extensions.json` and are merged back by
   `scripts/apply-textmate-extensions.mjs` (run automatically by `langium:generate` and by
   `langium:watch`). Add or change rules **in the fragment**, never in the generated file, and keep
   the embedded rule's `name` in sync with `contributes.grammars[0].embeddedLanguages` in
   `packages/extension/package.json` (`meta.embedded.block.javascript`). **Fragment order is applied
   order**: `#embedded-javascript` must stay ahead of `#clause` and `#flag`, or a `:` or `@` inside a
   script gets highlighted as a prefix. The merge re-inserts the whole fragment list after the comment
   rules on every run, so it is idempotent and repairs an out-of-order grammar by itself.
4. TypeScript is `strict` **plus** `noUnusedLocals`, `noImplicitReturns`, `noImplicitOverride`.
   Unused imports break the build.
5. `package.json` pins Node 22.23.3 / npm 10.9.9 via Volta; `engines` allow Node ≥ 22. Langium is
   4.4; because langium 4.4 depends on `vscode-languageserver` 10, the extension is on the LSP 10 line
   too (`vscode-languageclient`/`vscode-languageserver` `~10.1.2`, `engines.vscode ^1.91`). LSP 10's
   `exports` map lists `./node`, not `./node.js`, so the client/server entry points import from
   `'vscode-languageclient/node'` / `'vscode-languageserver/node'` **without** the `.js` suffix. Other
   Node versions work but diagnostics output may differ.

## Layout

| Path | Role |
|---|---|
| `packages/language/src/crete.langium` | The grammar. Any edit here means regenerate + re-check scoping/validation. `Import` is `'import' QName ['.*'] ['from' STRING]?` — the path is optional, so `import crete.core` is a path-less built-in import (see the built-in registry) |
| `packages/language/src/crete-scoping.ts` | Export computation, import resolution, per-reference scopes, plus shared hierarchy helpers (`getSuperConcepts`, `getAllConceptChildren`, `isCompatibleConcept`) — import these rather than re-walking hierarchies |
| `packages/language/src/crete-validator.ts` | All well-formedness rules + the `constraint` interpreter (bodies run in `node:vm`, see *Fixed*) + the `self` proxy (`artifactProxy`). The `clause`/`reference` rules share helpers over the kernel's `conceptTypedProperty` abstraction (`checkMany`/`checkUnique`/`checkAllowedType`/`checkAcyclic`/…) |
| `packages/language/src/crete-module.ts` | DI module; `registerValidationChecks` wires check methods to AST types |
| `packages/language/src/crete-tokens.ts` | Semantic highlighting — update when adding AST features (keys off AST node types, so surface-syntax changes do not touch it) |
| `packages/language/src/crete-script-token.ts` | The `{{ … }}` script scanner (brace depth, strings, comments) and the `TokenBuilder` that installs it — see *Fixed* for why a regex cannot do this and for the `LONGER_ALT` trap |
| `packages/language/src/crete-builtin-registry.ts` | `CreteBuiltinRegistry` — global registry of built-in packages contributed by the hosting VS Code extension (`contributes.creteBuiltins`), loaded once into `LangiumDocument`s and used as the scope of path-less imports |
| `packages/language/src/crete-proxy.ts` | `artifactProxy` — the object adapter shared by the validator's `self` and the Crete2T engine: resolves features by name, child collections via `children` (a map of child-concept name to child list), and **queries as callables**; runs `{{ … }}` bodies in `node:vm`. Reports virtual properties as own+enumerable (`has`/`getOwnPropertyDescriptor`/`ownKeys` traps) so Handlebars can read them |
| `packages/language/src/index.ts` | Public API: exports the module, `./crete-builtin-registry.js` and `./crete-proxy.js`. `./crete-validator.js` export is deliberately commented out |
| `packages/transform/` | Workspace `crete-transform`: the Crete2T model-to-text engine on Handlebars — `generate` (pure, `Map<path,content>`), `loadModel`/`loadCreteModel`, `loadTemplates` (spec file or directory), `readSpecMeta`/`suitableSpecs` (which specification fits which model, see *Specifications declare what they transform*), `OutputSink`, and a `crete2t` CLI (`bin/` + `src/cli.ts`). `generate` requires a validated model (`src/diagnostics.ts`). Depends on `crete-language`. See *Crete2T (model-to-text)* and [`docs/crete2t.md`](docs/crete2t.md) |
| `packages/language/builtins/crete.crete` | **The kernel** — git-tracked, the only source of truth for `crete.core`, exported as the subpath `crete-language/builtins/crete.crete` so consumers resolve it through the dependency graph. `packages/extension` copies it into its own gitignored `builtins/` (a VSIX can only carry files from inside the extension folder, and `contributes.*` paths are declarative); nothing else copies it. It deliberately does **not** live in `example/`: the kernel reaches a model through the built-in registry and nothing else |
| `packages/extension/` | The VS Code extension: client (`src/extension/main.ts` — starts the server, pushes built-in contributions, registers the **Crete2T action**) and server (`src/language/main.ts`). `src/extension/generate-command.ts` holds that action and depends on `crete-transform`, because the action runs the engine in process; `tsconfig.json` references `../transform/tsconfig.src.json` so `tsc -b` builds the engine before type-checking the action — which means the engine's `out/` must exist: `npm run build` at the root orders that correctly, but `tsc -b` trusts a stale `.tsbuildinfo` over missing outputs, so `npm run build -w packages/extension` alone fails after someone deletes `packages/transform/out` by hand (`npm run build:clean` in that workspace removes the tsbuildinfo too, which is why `clean` is the way to wipe it) |
| `packages/language/test/` | The vitest suite: `parsing`, `scoping`, `validation`, `multilevel`, `corpus`, `builtins` (+ `helper.ts`). **Extend these instead of writing scratch harnesses** — see *Testing* |
| `packages/language/textmate-extensions.json` | Hand-written TextMate rules (embedded JavaScript, `:relation`, `@flag`) merged into the generated grammar |
| `packages/language/scripts/` | `apply-textmate-extensions.mjs` (one-shot merge), `watch.mjs` (generator + merge) |
| `example/` | Sixteen metamodel and model files (nine declare types, seven instantiate them), reaching the kernel through the built-in registry — except `crete2.crete`, a self-hosting **custom kernel** (a renamed copy of the built-in, validated like any file) whose language `usecase.crete2.crete` sits beside the built-in-typed `usecasemodel.crete`, proving which kernel a language instantiates is a modeling decision. Four template specifications over three target notations — `sql/er2sql.crete2t.hbs` (ER→SQL), `mermaid/er2mermaid.crete2t.hbs` + `mermaid/fm2treeview.crete2t.hbs` (Mermaid) and `sysml/fm2sysml.crete2t.hbs` (feature model → SysML v2 text; all added for the tool paper: the same models, different projections) — plus `gumball.interpreter.mjs` (a runnable model interpreter) and `app/` (the browser-resident feature configurator: one self-contained, upload-only page interpreting *any* uploaded feature model, built by `node example/app/build.mjs`). **They are validated by the kernel — regressions in `packages/language/builtins/crete.crete` break every example** |
| `agents/skills/` | Six agent skills in Agent Skills format (`<name>/SKILL.md`): `crete-metamodel-authoring`, `crete-model-authoring`, `crete2t-authoring`, `crete2t-execution`, `crete-interpreter-authoring`, `crete-interpreter-execution`. Loaded through `.pi/settings.json` (`"skills": ["../agents/skills"]` — Pi's conventional directory is `.agents/skills`, so the setting is what makes this one visible). See *Agent skills* |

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
- **Two prefixes, no terminators.** `@` introduces a flag, `:` introduces a clause, and nothing is
  `;`-terminated. Keep them distinct: collapsing the prefixes reintroduces the flag/clause ambiguity and
  makes separators mandatory again (see *Why clauses use `:`* in Findings). `true` and `false` are
  reserved words and cannot be used as artifact names.
- **Reserved feature names.** The object adapter exposes seven introspection properties on every artifact
  — `ast`, `name`, `concept`, `children`, `parent`, `root`, `toString` — and resolves them *before* flags,
  attributes, clauses, references and queries. A feature carrying one of these names would be unreachable
  through `self` / `this`, so the `reservedFeatureName` check forbids declaring a `flag`/`attribute`/
  `clause`/`reference` with any of them (message: `"X" is a reserved name`). The list is the single source
  of truth `RESERVED_FEATURE_NAMES` in `crete-proxy.ts` — change it there, never here. The rule targets
  *metamodel feature declarations* only (the feature's container is a `concept`), so a model instance whose
  identifier happens to be reserved (an ER `attribute name` inside an `entity`) stays legal. The kernel
  needs no exemption: the top-level permission flag is `@rootable`, so `a.root` has no flag to shadow and
  one rule binds the built-in kernel, the custom `example/crete2.crete`, and every authored language.
- **Direct vs. inherited flags.** `rootable`, `named`, `unnamed` are resolved transitively
  (`getAllConceptFlags`); `abstract` and `final` are read from the declaration's own flags. This
  split is deliberate (a concrete subclass of an abstract concept is legal) — decide explicitly
  which side a new flag belongs to.
- **A boolean that defaults to false is a flag, not an attribute.** When a property of a concept can
  only ever be "set" or "not set" — `key`, `many`, `weak`, `root` — declare `flag x` on the concept
  instead of `attribute x :ofType core.boolean`. The model then writes `@key attribute name` where it
  holds and says nothing where it does not, so the common case is silent and no `false` literal is
  written or read; `artifactProxy` already reports a set flag as `true` and an unset one as absent
  (falsy), which is why `{{#if key}}` and `self.end.some(e => e.many)` read the same either way. Keep
  an `attribute` when the boolean is real data with a meaning of its own, or when "unset" must stay
  distinguishable from "false". A flag is declared per concept (the kernel's `cardinality.many` does
  not reach a concept outside that hierarchy — `er.end` declares its own).
- **Level discipline (ontological, not linguistic).** `crete` (the kernel) → `classmodel` (a
  language / metamodel) → `shop.classmodel` (an instance / model) form an *ontological* chain — an
  instantiation hierarchy of what exists. Linguistically there is only **one** level: every one of
  those files is a sentence of the same grammar `crete.langium` and yields the same `Artifact` AST.
  Names may legitimately repeat across ontological levels (`core.type` vs `classmodel.type`);
  resolution is level-relative.
- **The validator must stay generic.** It may not contain domain knowledge about classes, state
  machines or use cases; those live only in `example/`.
- **Syntax is the grammar's job.** If a construct should not exist, it should not parse. The validator
  is purely semantic today and should stay that way: every registered rule inspects resolved concepts,
  flags, cardinality or `{{ … }}` constraints (`nonAbstractConcept`, `allowedChildType`,
  `manyClause`, `customConstraints`, …) and none looks at punctuation. A check that inspects CST text
  to police separators would only ever paper over a gap in `crete.langium`, and it cannot even be
  stated correctly, because `hidden terminal WS` erases the line layout such a rule would depend on.
  When a separator question comes up, the answer belongs in the grammar — as it turned out to be: the
  `:`/`@` prefix split is what made terminators unnecessary.

## Built-in resources (path-less imports)

A built-in is a Crete package available in **every** project the VS Code extension is deployed to, and
importable **without a file path**: `import crete.core` (or `import crete.core.*`) rather than
`import crete.core from "crete.crete"`.

- **Grammar:** `Import` makes `from STRING` optional; without a path the name is resolved from the
  registry rather than a relative file.
- **Registry (`crete-builtin-registry.ts`):** `CreteBuiltinRegistry.register(entries)` loads each
  `resource` once via `LangiumDocumentFactory` (from disk, or from `content` when supplied — used by
  tests and embedded hosts) and builds it (validation off) so cross-references *inside* the built-in
  set link. The loaded documents are the scope of every path-less import (`getBuiltinScope` in
  `crete-scoping.ts`). `LangiumDocuments` is authoritative, so a built-in is loaded once, never
  reloaded, and never re-validated against user files.
- **Contribution point:** an extension declares `contributes.creteBuiltins:
  [{ "package": "crete.core", "resource": "./builtins/crete.crete" }]`. The **client** extension host
  (`packages/extension/src/extension/main.ts`) scans `vscode.extensions.all`, resolves each `resource`
  to an absolute `file:` URI, and pushes a `crete/registerBuiltins` notification. The server registers
  the matching handler inside `createCreteServices`, but only when a `connection` exists (tests and
  scripts register built-ins directly on `Crete.crete.builtinRegistry` instead).
- **Registration re-links what it invalidates.** The notification usually arrives *after* the initial
  workspace build, so documents that already failed to link against an empty registry would keep their
  red markers until the user touched the file. `relinkPathlessImports` (crete-module.ts) therefore
  unlinks every document with a path-less import, drops its diagnostics, sends it back to
  `ComputedScopes` and rebuilds it. `DocumentBuilder.build(…, { validation: true })` alone does **not**
  do this: for an already-validated document it resets to `IndexedReferences`, which is *past* linking,
  so the stale unresolved-reference diagnostic is re-validated rather than re-created.
- **The kernel is a built-in and nothing else:** `packages/language/builtins/crete.crete` is the tracked
  source. The extension contributes `crete.core` → a copy in its own `builtins/` (`build:prepare`,
  gitignored) because a packaged VSIX cannot reference a file outside the extension folder and the
  contribution point is JSON, not code; `crete2t` does **not** copy it but resolves
  `crete-language/builtins/crete.crete`, so the kernel it loads is always the one belonging to the
  parser it is linked against. Do not add another copy — expose the path instead.
  The kernel is **not** in `example/`, so no example can reach it by path — the corpus test building all
  sixteen example files with only the registry available is what proves the mechanism carries the whole
  corpus. (`crete2.crete` shows the other side of the same mechanism: any well-formed Crete file can be a
  kernel; the built-in one is privileged only by how it is loaded.)
- **Caveats:** the built-in's own diagnostics are suppressed (`validation: false`) — it is trusted
  kernel code — which is why `test/corpus.test.ts` validates `packages/language/builtins/crete.crete`
  standalone (it is self-hosting: it imports nothing); registration replaces the whole built-in set, so
  push all contributions at once.

---

## Crete2T (model-to-text)

`packages/transform` (`crete-transform`) renders a Crete model of any ontological level to text via
Handlebars. API:

- `loadCreteModel(files, builtins)` → root `Artifact`s (registers `crete.core`, builds the set together
  so file imports between them resolve).
- **A template specification is one file of named templates** — the Acceleo `.mtl` shape:
  `{{#template name}} … {{/template}}` declarations, each of which becomes a partial
  (`{{> generateEntity}}`), with the one named `main` as the entry. `loadTemplates(path)` reads a
  specification **file** or a **directory** of `*.crete2t.hbs` (`loadTemplateSpecFile` /
  `loadTemplatesFromDir` are the two halves); a file without declarations is one partial named after
  the file, so both styles mix. Specifications use the **`*.crete2t.hbs`** suffix (`crete2t` is the
  brand, the CLI is `bin/crete2t.mjs`); a directory that still holds `*.crete.hbs` files fails with a
  rename hint rather than with "no entry template found". `parseTemplateSpec` is the splitter: declarations do not nest, must
  balance, and are ignored inside `{{!-- … --}}`; the line break after an opening tag and the one
  before a closing tag belong to the declaration, not to the body. Tests: `test/templates.test.ts`.
- `generate(model, { entry, partials, helpers, strict, overwrite, validate })` → `Map<path, content>` —
  **pure**; writing to disk is a separate concern. `validate` defaults to **true**: `generate` throws
  `ModelValidationError` unless the model has been validated and is error-free (`src/diagnostics.ts`,
  `assertValidated`). `loadModel` returns `{ artifacts, documents, diagnostics }` and also resolves a
  file's **transitive `from`-imports** so a model builds with its metamodels; `loadCreteModel` is the
  throwing convenience wrapper.
- **CLI** (`crete2t`, `src/cli.ts` + `bin/crete2t.mjs`): `crete2t model.crete -t <spec|dir> -o out
  [-b crete.core=path] [--overwrite] [--strict] [--no-validate]`. `crete.core` comes from the kernel of
  the `crete-language` package the CLI is linked against — `createRequire(import.meta.url)
  .resolve('crete-language/builtins/crete.crete')`, no copied snapshot, no fallback, not relative to the
  working directory — and when it cannot be resolved the CLI stops with an error telling you to install
  or to pass `-b crete.core=<path>`. Prints validation errors and exits 1 without writing, otherwise
  writes each file.
  Tests: `test/cli.test.ts`, `test/validation.test.ts` (broken fixture under `test/fixtures/`).
- **Installing `crete2t` globally:** `bin/crete2t.mjs` must keep its exec bit (git mode `100755`) — npm
  sets it while installing, and committing that mode is what makes a fresh clone usable. From a clone
  (after `npm run build`), `npm install -g ./packages/transform` links the workspace package and creates
  the shim; dependencies then resolve through the repo, and kernel resolution through `crete-language`
  works from any working directory. If `node_modules/.bin/crete2t` is missing for `npx crete2t`, an
  `npm rebuild crete-transform` creates it (an install that only refreshes the lock does not). A
  **registry** install (`npm i -g crete-transform`) cannot work until `crete-language` is published: npm
  does not implement the `workspace:` protocol (still open as npm/cli#8845, and a newer npm does not
  change that), so the dependency stays the plain name+version match that workspaces resolve locally.
- **In the editor** (`packages/extension/src/extension/generate-command.ts`): two actions, one per side of
  the transformation. **Crete2T: Generate from this Specification…** on a `*.crete2t.hbs` file
  (`contributes.menus` gates on `resourceFilename =~ /\.crete2t\.hbs$/`) asks which workspace model to
  transform; **Crete2T: Generate from this Model…** on a `*.crete` file (`resourceExtname == .crete`) reads
  the model first and offers only the specifications that fit it (see *Specifications declare what they
  transform*). Both then ask for an output directory and a notification reports what landed where. Choices
  worth knowing before changing it:
  - The engine runs **in process**, not as a `crete2t` child process — no `PATH` or Node assumptions and
    a failed validation comes back as an object to format instead of an exit code to reconstruct. Cost: a
    second Langium instance and ~2 MB of Langium + Handlebars in the client bundle.
  - The output directory is an **input box, not a folder picker** — a dialog cannot create a directory, and
    the point of the default (`out` next to the model, from either side) is that it does not exist yet. A
    relative answer resolves against that folder.
  - The model is read **once**, before anything is picked, and the same artifacts go into `generate`: the
    model-side action needs the resolved types to answer "which specifications fit", and re-loading for the
    render would parse the whole metamodel chain twice.
  - `generate` is pure, so the target paths are known before anything is written: existing files are
    confirmed **modal-ly first**, and declining writes nothing. Do not move that check after the write loop.
  - `crete.core` comes from the kernel *this extension contributes* (`context.asAbsolutePath('builtins/…')`),
    so the action and the language server agree on the kernel by construction — the same file
    `builtins.test.ts` asserts identical to the language's.
  - The command registers **before** the language server starts, so a broken server does not take the
    action down.
  - The dialog choreography has **no automated test** (there is no `@vscode/test-electron` harness, and
    mocking `vscode` would test the mock); the engine path it drives is the one `packages/transform/test/`
    covers end to end. Verify interactively with F5 — see *Testing*.

**Specifications declare what they transform.** `{{#model <concept>}}` is a *declaration*, not a block: no
closing tag, read off the source by `parseSpec` **before** the templates are split (so it can sit between the
header comment and the first template), repeatable, and ignored inside `{{!-- … --}}`. It reaches
`Templates.models` and is what makes the model-side action possible: `suitability(meta, model)` (and
`suitableSpecs(model, files)`) call `conceptNames`, which walks the loaded model and collects the bare **and**
qualified names of every artifact's concept — a model fits when *any* artifact at any depth carries a declared
concept, matched as `name === declared || name.endsWith('.' + declared)`. Notes that matter: `readSpecMeta`
reads only metadata and returns `models: []` for a specification that fails to parse, so one broken file cannot
hide the others from the picker (the failure still surfaces when that specification is loaded); a specification
that declares **nothing** is offered for every model, which keeps pre-declaration specifications reachable; and
the **CLI applies no filter at all** — typing `crete2t model.crete -t spec.hbs` is already a decision. Tests:
`packages/transform/test/suitability.test.ts`, including the matrix that sorts the four corpus specifications
over the models they were written for (`shop.classmodel.crete` and `featuremodel.crete` fit none).

**Behaviour can sit on either side of generation.** A model-to-text specification projects structure;
it need not decide which configurations are legal. `sysml/fm2sysml.crete2t.hbs` is a pure text
projection — modality becomes SysML multiplicity (`[0..1]`), and cross-tree clauses survive only as `//`
comments via metamodel queries (`sysmlName`, `sysmlClause`) because a part structure says how a product
is built, not which selections are legal. That enforcement lives in the **feature configurator**
(`example/app/`, `node example/app/build.mjs` → one self-contained `fmconfigurator.html`): a minimal,
upload-only page that *interprets* any uploaded model — the real Crete services with the kernel embedded
and registered as a built-in, the dialog built through the object adapter, transitive `requires` closure
and `excludes` refusal naming the clause (`node:fs`/`node:vm`/`path` are aliased to small shims by the
build, `vm-shim.mjs` keeping the adapter's empty-world isolation but not the `node:vm` timeout). The
transformation and the configurator are independent targets of the same source: the tracked
`example/generated/*.sysml` reference files come from the standalone CLI (`sysml.test.ts`), not from the
page; the page's interaction is checked in a headless browser (upload Television, select `uhdp`, attempt
`hd` — refused; attempt to clear `standby` — `standby is required by power`). Two template facts the SysML
specification leans on: a literal `}` directly after a mustache makes the Handlebars lexer see a
triple-stache close (emit braces via `{{concat indent "}"}}`), and an *ancestor* partial's hash is **not**
visible under a nested `{{#each}}`, so each level re-passes it (`{{> partDecl this indent=(concat ../indent
"    ")}}`). Name such a threaded parameter something the adapter does not use: `parent`, `root`, `ast`,
`name`, `concept`, `children` and `toString` are introspection properties of `artifactProxy`, and a
partial hash called `parent` shadows the containing artifact **silently** (the merged hash wins over the
proxy), so a rule that reads the wrong thing looks only mildly wrong rather than broken.

The template context is `artifactProxy(model)`, so `{{ name }}`, `{{ concept }}`, `{{ children }}`,
feature access (`{{ x.attr }}`, `{{ x.ref }}`, `{{ x.clause }}`, flags as booleans), child collections
through the `children` map (`{{ x.children.childType }}`, or `{{#each (childrenOf x "childType")}}`),
and **queries as callables** (`{{ x.sqlType }}`, `{{#if (x.hasKey)}}`) all work. Navigating a child
collection by its bare type name (`{{ x.childType }}`) is **not** supported — go through `children`.
Domain logic belongs in the metamodel as `query` operations, not in helpers; the built-in helpers
(`concat`, `childrenOf`, `kindOf`, `eq`, `hasElements`, `newline`, `file`) are deliberately domain-free.

Handlebars facts this rests on (all verified; each cost a debugging cycle):

- **Multi-file output is not a Handlebars concept.** `compile(t)(ctx)` returns one string, so a
  `{{#file path}}…{{/file}}` block helper renders its body into an `OutputSink` and emits nothing
  inline; `generate` returns the sink's map. This is the Acceleo `[file(path)]` analogue.
- **Query calls must be a dotted path.** `{{ x.q }}` / `{{#if (x.q)}}` call the query with `x` as
  `self` (Handlebars invokes a function found at a path). `{{ q x }}` (bare name + arg) is parsed as a
  *helper* call and throws "Missing helper". A bare `{{#if x.q}}` is always true (the function object),
  so reach the boolean via a subexpression `{{#if (x.q)}}`.
- **The adapter needs `ownKeys`/`has`/`getOwnPropertyDescriptor` traps, not just `get`.** Handlebars
  merges a partial's `key=value` hash into its context with an own-property copy; virtual properties
  the raw AST node does not own (query callables, flags) are dropped from that copy unless enumerated.
- **`{{#each}}` has no `separator` option** — use `{{#unless @last}}, {{/unless}}` in the loop. Templates
  run with `{ noEscape: true }` (code generation, not HTML-escaping).
- **Whitespace: a body is output, its layout is not.** Handlebars drops the line a *block* tag sits on
  alone, but a *partial* alone on a line loses only the break after it; `~` eats whitespace greedily on
  the side it is written, and a mustache is never trimmed — hence the `newline` helper for "one output
  line per item". A specification therefore writes continuation lines as `{{~> fragment …~}}` and ends
  a block whose body ends in a value with `{{/each~}}`. Verified case by case in `test/templates.test.ts`
  and pinned byte-for-byte by the ER→SQL benchmark — do not "tidy" a template without re-running it.
- **Templates are trusted code** (like constraint bodies): `Handlebars.compile` uses `new Function`
  internally and is not `node:vm`-sandboxed.
- **A query must not be passed as a helper argument.** `{{concat indent this.diagramType}}` resolves the
  path to a *value*, and a query is a function, so it stringifies as the callable's source (`(…args) => {…}`)
  instead of running it. Reach a query as a mustache path (`{{this.diagramType}}`) or a subexpression
  (`{{#if (this.isNested)}}`); a helper may take strings, flags and clause lists. `{{concat indent name}}`
  silently produced `undefined` too — inside `{{#each}}` a partial's hash params are one level up, so write
  `{{../indent}}`. Both cases are pinned by `packages/transform/test/mermaid.test.ts`.
- **`}}` immediately followed by `}` is one token.** A branch whose text begins with a closing brace —
  Mermaid's left-side `}|` cardinality — must open with a space (`{{#if e.many}} }|{{else}} ||{{/if}`),
  otherwise the lexer reads `}}}` and the template fails to compile.

The Acceleo ER→SQL benchmark lives in `example/er.crete` (L1, the six Acceleo `[query]`s as `query`
operations plus `diagramType` for the diagram target, `key` and `many` as **flags**),
`example/university.er.crete` (L0 instance) and one specification,
`example/sql/er2sql.crete2t.hbs`, asserted byte-for-byte by `packages/transform/test/er-to-sql.test.ts`.
The same model and language also drive `example/mermaid/er2mermaid.crete2t.hbs` (`erDiagram`, which ignores
`isTableRelationship` because a diagram has no use for relational decomposition), and the
feature-modelling pair drives `example/mermaid/fm2treeview.crete2t.hbs` (Mermaid's `treeView-beta`, where
containment becomes indentation and the flags and authored clauses become `##` description text) — both
asserted byte-for-byte by `packages/transform/test/mermaid.test.ts`. Adding that target cost two
specification files and one metamodel query; the engine, the CLI and the editor action did not change.
Three modeling notes it pins down: an Ecore enum maps to a concept **plus its instances**
(`attributeType integer`), because a `:ofType X` clause wants an *instance* of `X`; a reference sharing
a concept's name (`end.entity`) shadows it in scope, so the clause target must be qualified
(`core.reference entity :ofType crete.er.entity`); and a boolean property that defaults to false is a
`flag`, not an `attribute` — the model then writes `@key attribute name` and `@many end { … }` and says
nothing where the flag does not hold (see *Semantic conventions*).

---

## Findings

Confirmed by reading the source or by executing against `example/`. Fix or document before building
on top.

### Why clauses use `:` and nothing is terminated

An `Artifact` is `flags* concept name? clauses* body?`. When flags and clauses shared the `@` prefix,
`@x y` after a complete artifact was grammatically both *a clause of that artifact* and *the flags of
the next one* — the language had exactly one ambiguity, and `;` existed to cover it. Giving clauses
their own prefix removed the ambiguity and made every terminator redundant. The evidence, all measured
against `example/` rather than inferred:

- **Layout carries no information.** `hidden terminal WS` erases line structure, so
  `child @ofType concept @weak constraint W` used to parse identically on one line or on three: one
  child with clauses `@ofType→[concept]` and `@weak→[constraint]`, plus a stray artifact `W`.
- **Terminators were load-bearing, and their loss is silent.** Removing the terminator from child
  artifacts alone (assignments still terminated) restructured the kernel: `@many child @ofType package;`
  and `@many child @ofType type;` collapsed into a single child with an invented clause
  `@many→[child]` — 587 lines of structural diff over the corpus, and validation reported **zero
  errors**, because every `Clause` check asks something about the clause's own declaration
  (`allowedClauseType`, `manyClause`, `uniqueClauseTargets`) and a clause that resolves is accepted
  wherever the parser put it. This class of change is visible only in the AST: dump and compare
  structure before and after, always.
- **A colon after the clause name would not have worked.** With `Clause: '@' clause [...] ':' targets …`
  the parser commits to the clause alternative on `@ identifier` and then reports
  `Expecting token of type ':'` instead of taking the flag reading. Lookahead is not the lever; the
  prefixes themselves must differ.
- **A distinct prefix does work.** With `:` for clauses and no semicolons anywhere, the corpus parses
  with 0 errors and produces an AST identical to the terminated `@` syntax for all ten files,
  `crete.crete` included (verified twice: once during the change, once after the terminal fixes in
  the next section — 853 lines of resolved references and diagnostics, byte-identical).
- **Unmigrated files are diagnosed, not parsed.** Old clause syntax `child @ofType concept` still
  parses under the `:` prefix — as a *flag* named `ofType` — so a `.crete` file from before the change
  fails with `Could not resolve reference to Artifact named 'ofType'`, not with a syntax error.

The grammar now carries this as the surface convention, and the parser rules state both value forms:
`x = v` / `x = [v1, v2]` for attributes, `r = t` / `r = [t1, t2]` for references and
`:rel t` / `:rel [t1, t2]` for clauses. In the unbracketed branch `targets+=` appends **exactly one**
element — Langium only repeats when a cardinality operator follows the assignment — which is verified
by `:extends A B` yielding one target plus a separate artifact `B`.

Still open at the lexical level:

- **`Attribute` and `Reference` have identical shape.** Both are `name '=' rhs`; the split is decided
  by the token type on the right, so an identifier always beats a literal. An artifact named `true` can
  never be referenced (it cannot even be declared — see *Fixed*), and a quoted string on the right of a
  genuine reference reads as "Could not resolve reference" instead of as a type error.
- **A `{{ … }}` body cannot end in a closing brace run that serves both the JavaScript and the
  delimiter.** `{{ return { a: { b: 1 }}}}` (two opens, three closes) is unbalanced by construction and
  is reported as broken input; write `{{ ({ a: { b: 1 } }) }}`. Template literals containing a
  backtick inside `${ … }` also fool the scanner.

### Fragile by design

- **A stray `(` is a lexer problem, not a parser problem.** The grammar has no parenthesis tokens any
  more (see *Fixed*), so `concept c(child other)` does *not* fail to parse: the two characters are
  discarded as unknown characters and the remaining text still yields two artifacts, `concept c` and a
  top-level `child other`. Langium converts the lexer errors into diagnostics so the user does see
  errors, but they read `unexpected character: ->(<-` plus cascading complaints about roots and
  unnamed instances — nothing says "children belong in braces". `DocumentBuilder` reports them; a
  harness must count `parseResult.lexerErrors` as well as `parserErrors` or it will conclude the input
  was fine.
- **Constraint sign convention.** A constraint body must express the **rule**
  (`self.name[0] === self.name[0].toUpperCase()`), and it fires when the body evaluates *falsy*.
  (Execution is now sandboxed and malformed declarations are diagnosed — see *Fixed*. A looping body
  is interrupted by the 500 ms `node:vm` timeout rather than hanging the server; note the timeout is
  per body evaluation, so keep constraint bodies cheap.)

### Fixed

- **Unit-level siblings were invisible to each other.** `addArtifactScopes` contributed unqualified
  sibling names only while the container was an `Artifact`; at the `Unit` it added the imports and
  nothing else, so two top-level artifacts in one file could not reference one another (verified
  pre-fix: `Could not resolve reference to Artifact named 'a.Article'` between two sibling
  packages). `unit.artifacts` is now added before the imports, mirroring the artifact case —
  artifacts themselves unqualified, their descendants under a qualified prefix, and local names
  shadowing imported ones (`StreamScope` resolves the first match, so insertion order is precedence).
  Note that this does *not* make the nesting inside a top-level `package` optional: only `@rootable`
  concepts may appear at the unit root (`rootConcept`), which is why every file in `example/` starts
  with a package.
- **Parentheses were removed from the grammar entirely.** First the `child` alternative of the
  `( … )` group went, together with the `parenthesized` flag in the kernel and the three
  `parenthesized*` validation rules (~90 lines; they reconstructed a prefix of the parent's CST text
  with repeated `String.replace` calls and compared `lastIndexOf("{")` to `lastIndexOf("(")`, which
  misfired whenever a child's text occurred earlier in the parent or a comment contained a brace);
  then the group itself, so `Artifact` is now `flags* concept name? clauses* ('{' body '}')?`. The
  whole language has one declaration site: the brace body, which needs no separators at all (see *Why
  clauses use `:`*). Everything in `example/` was rewritten accordingly — parameter lists
  (`operation findCustomer :ofType Customer { parameter email :ofType String … }`,
  `trigger refill { parameter amount :ofType Integer }`), multiplicities
  (`multiplicity { lower = 1 upper = 1 }`), and `@public class Article()` became `@public class Article`.
  Nothing in `example/` contains a parenthesis outside a `{{ … }}` body now.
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
- **Flags and clauses shared one prefix; semicolons papered over it.** Clauses now use `:`, flags keep
  `@`, and every terminator in the language (imports and body items) is gone. Migration of `example/`
  was done from CST offsets, never by regex, so `{{ … }}` bodies and string literals were left alone.
  Motivation, measurements and the failed colon-after-name variant: *Why clauses use `:`* above.
- **`BOOL` had no word boundary.** `enabled = truex` lexed as `BOOL(true)` + `ID(x)`, and the `x`
  became a child artifact of the enclosing concept. The terminal is now `/(true|false)(?!\w)/` (Chevrotain
  turns the lookahead into `\b(?!\w)/`, which is the same test), so `truex` is one `WordToken` — and
  `true` / `false` can no longer be referenced *or declared*, which closes the "artifact named `true`
  is unreachable" corner of the `Attribute`/`Reference` shape collision.
- **`SCRIPT` ended at the first `}}`.** The lazy `{{[\s\S]*?}}` pattern truncated `{{ return { a: 1 }}}`
  to `{{ return { a: 1 }` (parse error) and swallowed everything to EOF when a body *contained* `}}`
  in a string or comment — verified on the pre-fix lexer. A regex cannot count braces, so the token now
  carries a scanner: `scriptPattern()` in `crete-script-token.ts` walks the input, tracks brace depth
  and skips string, template and comment bodies, terminating only on `}}` at depth 0 (`crete-validator.ts`
  still strips the delimiters itself, so the token value stays the raw text). Unterminated bodies return
  `null` and are reported as broken input rather than swallowing the rest of the file. The scanner is
  installed by overriding `TokenBuilder.buildTerminalTokens` **and** adding the `LONGER_ALT` link
  manually: `buildTokenMap` gives keywords priority and records `LONGER_ALT` only for regex patterns, so
  without that extra step a bare `{` keyword would always steal `{{` — a seam the Langium docs do not
  mention. `packages/extension/syntaxes/` still highlights embedded JS with a plain `{{ … }}` TextMate
  pair: TextMate cannot count braces either, so nested-object bodies color imperfectly there. The
  language server's semantic tokens are unaffected.
- **Wrong element named in the `final` diagnostic (was a *Bug*).** `finalConcept` reported
  `artifact?.name` — the *subclass* — instead of the final type being extended. It now names the final
  super-type (`target.ref.name`) and points the diagnostic at the `extends` clause's `targets`.
- **`$refText`-based child-kind filtering (was a *Scoping* bug).** `getChildrenInScope` matched
  `c.concept.$refText` against hard-coded `flag`/`core.flag`/`crete.core.flag` prefixes, so a kernel
  reached through any other import path lost its feature scope. It now matches the **resolved**
  `c.concept.ref?.name`, consistent with how the validator keys off resolved concept names. Covered by
  the "renamed kernel via `bk.core.` prefix" scoping test.
- **Guarded the validator against unresolved cross-references (was a backlog item).** Every
  `…targets[0].ref` is now `…targets[0]?.ref`, `target.ref.concept.$refText` is optional-chained, and
  `isCompatibleConcept` returns `false` on a null concept instead of throwing. Deliberately broken
  references now surface as individual `Could not resolve reference` diagnostics instead of collapsing
  into one generic internal error.
- **Constraint bodies no longer run via `new Function`.** They run in an isolated `node:vm` context
  (`crete-validator.ts`): a wall-clock `timeout` (500 ms) interrupts a looping body instead of hanging
  the synchronous validation pass, the sandbox has no `require`/`process`/globals, and the compiled
  `vm.Script` is cached per source so bodies are not re-parsed every pass. The body is wrapped in an
  IIFE because `vm.Script` compiles a *program*, where a top-level `return` (the common `{{ expr }}`
  form) is illegal. This is a guardrail, **not** a hard security boundary (host objects that the `self`
  proxy returns are still reachable). A body that throws or times out is now reported as
  `Constraint "…" failed to evaluate: …` rather than Langium's generic internal error.
- **Malformed `constraint` declarations are diagnosed (were *silently skipped*).** A new generic
  `constraintDeclaration` check reports an **error** when a constraint has no `{{ … }}` script body and
  a **warning** when it has no `message`, instead of `customConstraints` skipping it in silence.
- **Built-in resources / path-less imports (new feature).** See *Built-in resources*: extensions
  contribute packages under `contributes.creteBuiltins`; the client pushes them to the server, which
  loads each resource once and serves it as the scope of a path-less `import crete.core`. The whole
  `example/` corpus was migrated to `import crete.core` (no path).
- **Kernel `operation` renamed to `query`.** The kernel meta-concept is now `query` (still typed by
  `type`, still holding `parameter` children). Kernel-only: `crete.classmodel.operation` and every
  model-level `operation` are a *different* concept and were left untouched.
- **Triplicated rule families collapsed; test suite added.** The `clause`/`reference` copies of
  `many`/`unique`/`allowedType`/`acyclic`/`reflexive`/`opposite` now share helpers over the kernel's
  `conceptTypedProperty` abstraction (message text preserved), and `packages/language/test/` holds a
  vitest suite that protects the refactor. See *Structure* and *Testing*.

Each of these was checked against all sixteen `example/` files (0 errors, plus the one expected `@weak`
warning in `abcd.modules.crete`; resolved-reference fingerprint 690) via the vitest suite in
`packages/language/test/` — `npm test`. Run the suite before touching scoping, the grammar or the
validator.

### Structure

Both structural debts that used to live here are **closed**:

- **Rule families.** The `clause`/`reference` copies of `many`/`unique`/`allowedType`/`acyclic`/
  `reflexive`/`opposite` are now shared helpers over the kernel's `conceptTypedProperty` abstraction
  (`checkMany`, `checkUnique`, `checkAllowedType`, `checkAcyclic`, `checkReflexiveTargets`,
  `checkOppositeTargets`, plus the declaration-level `checkReflexiveDeclaration` /
  `checkOppositeDefined`), keyed by a `Kind` label that reproduces every message verbatim.
  `Attribute` keeps its own `many`/`unique`/`allowedAttributeType`: it is literal-valued and typed by a
  `primitive`, not a concept, so it is a genuinely different shape, not a third copy.
- **Tests.** `packages/language/test/` holds the vitest suite. See *Testing* for the layout and the
  Langium 4.4 idioms it depends on.

### Backlog candidates

- **Decide the fate of `@weak` diagnostics.** A constraint body that throws or times out is reported
  as an `error` (`Constraint "…" failed to evaluate: …`) regardless of `@weak`, because there is no
  authored message to soften — `weak` only downgrades the *rule-violation* diagnostic. Decide whether a
  failing `@weak` body should be downgraded to a warning as well.

(There is deliberately **no** `.ecore` exporter / EMF-interop item: Crete is not planned to become a
front-end for EMF tooling.)

## Agent skills

`agents/skills/` holds the how-to layer: one skill per task, each a `SKILL.md` whose frontmatter
(`name`, `description`) is what Pi routes on and whose body is a working recipe. AGENTS.md stays the place
for *findings and conventions*; a skill points here for rationale instead of repeating it.

| Skill | Task |
|---|---|
| `crete-metamodel-authoring` | declaring concepts, flags, attributes, children, clauses, references, queries, constraints |
| `crete-model-authoring` | instantiating a language: attributes, references, clauses, flags, unnamed children, script bodies |
| `crete2t-authoring` | a `*.crete2t.hbs` specification: declared templates, helpers, `{{#file}}`, whitespace, query calls |
| `crete2t-execution` | running a transformation: CLI, VS Code action, API, exit codes, failure table |
| `crete-interpreter-authoring` | the adapter contract, `runBody`, the mutable-state pattern, the semantic decisions |
| `crete-interpreter-execution` | running an interpreter: prerequisites, arguments, output, diagnostics |

**Every command and snippet in them was executed against this repository**, including the ones that look
obvious — that discipline is what caught three wrong recipes the first time round (a dotted package name
`core.package tmp.lang`, a metamodel and its model in one file, a `query` returning a list without
`@many`). So when you change the CLI, the extension action, the proxy API or the example layout, re-run the
affected skill's commands and update the text in the same commit; a stale recipe is worse than no recipe,
because it reads like one. New recipe, new execution — paste the command, check the output, then write it
down.

## Testing

There is a vitest suite: `npm test` (root) runs `vitest run` in `packages/language`. **Extend these
files instead of writing scratch harnesses** — they are the regression net the repo now leans on (the
corpus test is what protects scoping/grammar changes). `test/helper.ts` encapsulates the Langium 4.4
plumbing; the gotchas it relies on are collected under *Ad-hoc harness* below.

| File | Covers |
|---|---|
| `test/parsing.test.ts` | every grammar rule; both value forms (`x=v` / `x=[…]`, `:rel t` / `:rel [a,b]`); unbracketed `targets+=` = exactly one element; BOOL word boundary; `{{ … }}` brace balancing (parser/lexer errors + AST node shape) |
| `test/scoping.test.ts` | file imports; per-import (not pooled) resolution; path-less built-in imports (registered, and gated when nothing is registered); deep qualified references (`a.b.Thing`); sibling visibility; local-shadows-import; the resolved-name child-kind fix via a renamed kernel |
| `test/validation.test.ts` | a firing fixture per rule (+ silent cases), the fixed `final` message, malformed-constraint error/warning, throwing and looping (`node:vm` timeout) constraint bodies, broken-references-surface-not-crash |
| `test/multilevel.test.ts` | a kernel → metamodel → model chain (statechart-flavoured): cross-level resolution, a constraint's `self` proxy evaluated at L0, cross-level clause type checks, L1 subtyping at L0 |
| `test/corpus.test.ts` | corpus regression: builds all sixteen `example/` files with the kernel available **only** as the `crete.core` built-in; asserts 0 parser/lexer errors, 0 unresolved references, 0 errors, exactly 1 `@weak` warning, the resolved-reference fingerprint (690), and that the kernel itself validates standalone (`crete2.crete` rides along as a validated file kernel) |
| `test/builtins.test.ts` | the built-in mechanism as deployed: a fake LSP connection receives `crete/registerBuiltins`, the kernel loads from a `file:` URI, a document linked before the notification is re-linked afterwards, and the extension manifest still contributes the kernel it copies |
| `packages/transform/test/` | the `crete-transform` suite — `er-to-sql.test.ts` is the Acceleo ER→SQL benchmark (the end-to-end Crete2T acceptance test), `mermaid.test.ts` the two Mermaid targets, `sysml.test.ts` the feature-model → SysML v2 target (both corpus models byte for byte, multiplicities as the projection of modality, clauses surviving only as comments), `suitability.test.ts` the `{{#model}}` declarations and which specification fits which model, `templates.test.ts` template specifications and their whitespace contract, `cli.test.ts` the CLI (including the bundled-kernel rule), `validation.test.ts` the validation gate |

When a change legitimately moves the corpus fingerprint, update the assertion deliberately, never
reflexively.

### Verifying the VS Code actions by hand

There is no UI harness, so this is the regression check for both commands (`crete2t.generate` and
`crete2t.generateFromModel`):

1. `npm run build` (the action bundles `crete-transform`), then <kbd>F5</kbd> **Run Extension**.
2. In the development window open `example/`, right-click `example/sql/er2sql.crete2t.hbs` →
   **Crete2T: Generate from this Specification…** (the entry appears on `*.crete2t.hbs` only, in the
   Explorer and in the editor's context menu; the command palette works too, taking the specification from
   the active editor).
3. Pick `university.er.crete`, accept the default output directory and confirm: a progress notification,
   then *wrote 1 file to example/out* with **Open** / **Show output**. Any directory named `out` is covered
   by the global ignore rule, so nothing pollutes the repository.
4. Run it again — it should list the generated file as a collision and write nothing until **Overwrite**.
4b. From the other side: right-click `example/tv.featuremodel.crete` → **Crete2T: Generate from this
   Model…** — after *reading* the model, the picker offers exactly `fm2treeview` and `fm2sysml`, each
   described as transforming `featureModel`; right-click `example/shop.classmodel.crete` and the action
   reports that no specification declares a concept the model has, naming what each one waits for, with
   **Show all specifications** as the escape hatch. Right-clicking `example/featuremodel.crete` (a
   metamodel, not an instance of itself) must show the same refusal.
5. Failure path: copy `example/university.er.crete` to `example/broken.er.crete`, add
   `attribute oops :ofType nowhere` inside one entity, and generate from it — the notification names the
   first problem, the **Crete2T** output channel lists them all, and nothing is written. Delete the copy.
   (Both pickers list *workspace* files only, which is why the broken copy has to live in the project.)

### Ad-hoc harness

For a one-off check against the real `example/` files, `NodeFileSystem` + `fromUri` still works. The
Langium 4.4 idiom (note that `DocumentBuilder.build` takes **documents**, not URIs):

```js
import { createCreteServices } from './packages/language/out/index.js';
import { NodeFileSystem } from 'langium/node';
import { URI } from 'langium';

const { shared, Crete } = createCreteServices({ ...NodeFileSystem });
// register the kernel as a built-in — it is not in example/, so this is the only way in
await Crete.crete.builtinRegistry.register([{ package: 'crete.core', resource: URI.file('packages/language/builtins/crete.crete') }]);
const uris = files.map(f => URI.file('example/' + f));
const docs = await Promise.all(uris.map(u => shared.workspace.LangiumDocumentFactory.fromUri(u)));  // URI object, not a string
await shared.workspace.DocumentBuilder.build(docs, { validation: true });   // documents, not URIs
docs.forEach(d => console.log(d.uri.toString(), d.diagnostics));   // URI.path is a property, not a method
```

Run it from the repo root (so `langium` resolves) with `node script.mjs`, after `npm run build`.
Things that cost a cycle to find:

- `LangiumDocumentFactory.fromString` does **not** register the document: it is absent from
  `LangiumDocuments.all` (which is what re-link passes and the workspace lookups iterate) even after a
  successful build — call `shared.workspace.LangiumDocuments.addDocument(doc)` to behave like an open
  editor file. In-memory fixtures are also not in the workspace index, so a fixture must carry the
  files it imports **in the same build set**, under URIs that make the relative import path resolve.
- An `Import` names exactly **one** artifact and is **not** `;`-terminated. It may carry a path
  (`import crete.core.* from "crete.crete"`) or none (`import crete.core`, a built-in — see *Built-in
  resources*). Comma lists are not part of the grammar.
- Top-level artifacts are not `;`-terminated, must be instances of a `@rootable` concept, and reach the
  kernel through `crete.core.*` (`crete.crete` is `core.package crete { package core { … } }`).
- `shared` has no `dispose()`; just let the process exit.
- **Langium 4's CST is flat per rule invocation.** For an AST node, `'children' in node.$cstNode` is
  `false`, and a cross-reference (`clause.targets[0]`) has no `$cstNode` at all. To locate a token
  inside a rule, compute it: `$cstNode.offset + 1 + node.clause.$refText.length` for the name behind an
  `@`/`:` prefix.
- **There is no token API.** `parseResult` carries `value`, `parserErrors`, `lexerErrors` and
  `lexerReport` (diagnostics only), and `shared` exposes no parser service — `streamAst` is not a
  top-level export either (use `AstUtils.streamAst`). Lexer questions can only be answered from the AST
  that comes out the other side.
- **A file can look fine and still not parse.** Error recovery builds a plausible AST, so when
  comparing structure across a grammar change, dump the AST *and* assert `parserErrors.length === 0`
  separately; strip the `diagnostics:` block from the dump or unrelated link noise buries the real diff.

Delete scratch scripts afterwards — or, better, turn them into `packages/language/test/*.test.ts`.
