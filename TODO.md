# TODO

## Language server features (see conversation 2026-02)

### Phase 1 — navigation & rename ✅ done (uncommitted)
- Go to definition, find references, outline (document symbols): Langium defaults verified via `packages/language/test/lsp.test.ts`.
- Custom `CreteRenameProvider` (`packages/language/src/crete-rename.ts`): qualified references (`a.Person`) keep their import prefix on rename — the Langium default drops it.
- Test helper `build()` now indexes documents into `LangiumDocuments` (production-faithful).

### Phase 2 — done (uncommitted)
- Completion: works via Langium defaults (keywords, concept/attribute/clause/import references) — verified by `test/completion.test.ts`.
- Flag-completion fallback in `CreteScopeProvider`: while the concept reference is not typed yet (flags precede it in the grammar), suggest the union of all visible flags.
- Quick fix `CreteCodeActionProvider` (`src/crete-code-action.ts`): unresolved artifact reference declared in another workspace file → "Import 'p.Person' from 'a.crete'"; nested artifacts are imported under their qualified name (unqualified import refs do not resolve).
- Not done: "create missing concept" quick fix (semantics ambiguous — the reference may be an instance usage, not a declaration).

### Other tasks
4. ~~Clean all comments~~ — done, scoped by Felix to *grammar comments only*: stripped from `packages/language/src/crete.langium` (the lexer rationale lives on in `crete-script-token.ts`). Example reference grammars (`example/*/reference/*.langium`) left untouched.
5. ~~Define release script~~ — done: `npm run release -- <bugfix|minor|major>` (`scripts/release.mjs`) bumps all sub-packages to a consistent version, updates workspace dependency pins, builds, and packages the VSIX into `release/`. First run: vscode-crete 0.2.0.

### Phase 3 (revised 2026-02)
- ~~Hover~~ — done (uncommitted): `CreteHoverProvider` in `src/crete-hover.ts` — declaration signatures without `{}` bodies (e.g. `@rootable concept package :extends modelElement`), feature types on attribute hovers, Markdown preview for DOC literals. Tests in `test/hover.test.ts`.
- ~~Folding~~ — done: Langium defaults already fold package/concept bodies, DOC literals, and `{{ }}` scripts (closing braces stay visible); pinned by `test/folding.test.ts`.
- ~~Semantic tokens~~ — dropped on request.
- ~~Constraint diagnostics~~ — already implemented: `customConstraints` + `constraintDeclaration` in `crete-validator.ts`, tested in `test/validation.test.ts` ("validation: custom constraints").