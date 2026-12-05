# Crete

**Crete is a self-hosting meta-modeling language.** It is a DSL for declaring the *languages of models*: you use Crete to define concepts, their properties, their relationships and their consistency rules, and then write models in the resulting language — in the very same syntax.

This extension provides full language support for `.crete` files:

- **Syntax highlighting** for the Crete grammar
- **Semantic validation** — consistency rules, scoping and type checks reported as you type
- **Crete2T generation** — right-click a `.crete` file (or a `.crete2t.hbs` template) in the explorer or editor and choose *Crete2T → Generate from this Specification… / Generate from this Model…*

The distinguishing claim of Crete is a **single concrete syntax across every ontological level**: the kernel, a metamodel written in it, and a model written in *that* are spelled identically and edited with the same tooling.

- Repository: https://github.com/scx-othr/crete
- Documentation: see the repository's `docs/` folder (kernel, EMF crosswalk, validation rules, Crete2T)
- License: MIT