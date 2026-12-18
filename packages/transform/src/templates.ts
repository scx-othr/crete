import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { CreteExtension } from 'crete-language';

/**
 * Loading Crete2T templates.
 *
 * A **template specification** is a Handlebars source that declares its templates by name, in the
 * order a reader wants to meet them — the analogue of an Acceleo `.mtl` module, where `[template …]`
 * blocks live side by side in one file:
 *
 * ```hbs
 * {{#template main}}…{{/template}}
 * {{#template generateEntity}}…{{/template}}
 * ```
 *
 * Every declaration becomes a partial (`{{> generateEntity}}`); the one named `main` (configurable)
 * is the entry. Declarations do not nest, and a declaration that is not balanced is an error rather
 * than a silently mis-parsed fragment.
 *
 * A **plain** `*.crete2t.hbs` file (no declarations) is a single partial named after the file — the
 * one-template-per-file style, still supported, and mixed freely with declarations: a directory may
 * hold a `er2sql.crete2t.hbs` spec plus extra partial files.
 *
 * Beside the templates a specification may carry two kinds of declaration:
 *
 * - `{{#extension name on Concept}} … {{/extension}}` — a transformation-local derivation, the
 *   Crete2T answer to an Acceleo `[query]` that lives in the `.mtl` module: the adapter exposes it
 *   as a callable on `Concept` and its subtypes for the run, overriding a same-named metamodel
 *   query. The body is raw JavaScript (no `{{ … }}` wrapper — inside a Handlebars file that
 *   wrapper is mustache territory) and is stripped before the templates are compiled.
 * - `{{#import path}}` — reuse another specification's extensions (a path relative to the
 *   importing file, with or without the `.crete2t.hbs` suffix). Imports contribute extensions
 *   only — never templates or `{{#model}}` declarations — and resolve transitively; a cycle is an
 *   error. A file that declares extensions but no template contributes extensions alone.
 */

/** The file suffix a Crete2T specification or partial uses. */
export const TEMPLATE_SUFFIX = '.crete2t.hbs';
/** The suffix Crete2T used before it was named — renamed, not supported. */
const LEGACY_SUFFIX = '.crete.hbs';

/** A named template declaration and its body, as read from a specification. */
export interface TemplateDeclaration {
    name: string;
    body: string;
}

/** What a specification says about itself, beside its templates. */
export interface SpecMeta {
    /** The specification file these declarations were read from. */
    file: string;
    /**
     * Concept names this specification consumes, from `{{#model X}}` declarations. A model is
     * *suitable* for the specification if any artifact in it is typed by one of these concepts
     * (see `suitability.ts`). An empty list means the specification does not say, and every model
     * is offered — specifications written before declarations existed keep working.
     */
    models: string[];
}

export interface Templates {
    /** The entry template source; its top-level context is the model artifact. */
    entry: string;
    /** Every declared (or file-named) template, reachable as `{{> name}}`. */
    partials: Record<string, string>;
    /** The concept names declared with `{{#model X}}` — what this specification transforms. */
    models: string[];
    /**
     * The `{{#extension}}` derivations of this specification plus those of every file it imports,
     * merged: one entry per (source file, name), so a file reached both through the directory and
     * through an import contributes once. The same name from two different files is an error —
     * identical bodies included — because silent divergence is exactly what extensions replace.
     */
    extensions: CreteExtension[];
}

/**
 * Split a specification into its `{{#template name}} … {{/template}}` declarations.
 *
 * Declarations do not nest and must be balanced — a missing or extra tag is an error, not a
 * silently ignored fragment. `{{!-- … --}}` comments are skipped, so a comment may talk about the
 * syntax without declaring anything. The text outside declarations is not template content (that is
 * where a specification's header comment goes).
 *
 * The line break after an opening tag and the line break plus indentation before a closing tag
 * belong to the declaration, not to the body: everything in between reaches Handlebars verbatim, so
 * the usual whitespace rules (standalone lines, `~`) apply *inside* a body.
 */
export function parseTemplateSpec(source: string, fileName = '<template>'): TemplateDeclaration[] {
    return parseSpec(source, fileName).declarations;
}

/** What a single specification file declares: templates, `{{#model}}` names, extensions, imports. */
export interface ParsedSpec {
    declarations: TemplateDeclaration[];
    models: string[];
    extensions: CreteExtension[];
    imports: string[];
}

/**
 * Split a specification into its template declarations, its `{{#model X}}` metadata, its
 * `{{#extension}}` derivations and its `{{#import}}` declarations.
 *
 * A `{{#model X}}` line is a *declaration*, not a block: it has no closing tag, it is removed from the
 * source before any body is cut, and it may appear anywhere outside a template body — conventionally
 * between the header comment and the first template. Repeating it declares several suitable concepts.
 * `{{#import path}}` is a declaration of the same shape.
 *
 * An `{{#extension name on Concept}} … {{/extension}}` block is balanced like a template
 * declaration but its body is raw JavaScript: it is cut verbatim up to the first `{{/extension}}`
 * and trimmed, and never reaches Handlebars. Declarations do not nest: an extension inside a
 * template body, a template inside an extension body (the latter is simply body text — only the
 * closing tag ends a body), or a second extension open inside a body are structural errors.
 * `{{!-- … --}}` comments are skipped everywhere, so a commented-out declaration declares nothing.
 */
export function parseSpec(source: string, fileName = '<template>'): ParsedSpec {
    const models: string[] = [];
    const imports: string[] = [];
    // Metadata first: it is stripped so a `{{#model}}`/`{{#import}}` line can sit between the header
    // comment and the templates without becoming content of either.
    const stripped = source.replace(
        /\{\{!--[\s\S]*?--\}\}|\{\{#model\s+([A-Za-z_][\w.]*)\s*\}\}[ \t]*\r?\n?|\{\{#import\s+([^\s}]+)\s*\}\}[ \t]*\r?\n?/g,
        (whole, model: string | undefined, imp: string | undefined) => {
            if (model) { models.push(model); return ''; }
            if (imp) { imports.push(imp); return ''; }
            return whole; // a comment: kept — the scan below skips it
        });
    // One linear scan: comment | extension open/close | template open/close.
    const token = /\{\{!--[\s\S]*?--\}\}|\{\{#extension\s+([A-Za-z_][\w-]*)\s+on\s+([A-Za-z_][\w.]*)\s*\}\}|\{\{\/extension\}\}|\{\{#template\s+([A-Za-z_][\w-]*)\s*\}\}|\{\{[\/]template\s*\}\}/g;
    const declarations: TemplateDeclaration[] = [];
    const extensions: CreteExtension[] = [];
    let name = '';
    let bodyStart = -1;
    let extName = '';
    let extConcept = '';
    let extBodyStart = -1;
    let match: RegExpExecArray | null;
    while ((match = token.exec(stripped)) !== null) {
        const text = match[0];
        if (text.startsWith('{{!--')) continue;
        if (match[1]) {
            // {{#extension name on Concept}}
            if (extBodyStart >= 0) {
                throw new Error(`${fileName}: extension "${match[1]}" cannot nest inside extension "${extName}" — a body runs to the first {{/extension}}`);
            }
            if (bodyStart >= 0) {
                throw new Error(`${fileName}: extension "${match[1]}" is declared inside template "${name}"`);
            }
            extName = match[1];
            extConcept = match[2];
            extBodyStart = match.index + text.length;
        } else if (text === '{{/extension}}') {
            if (extBodyStart < 0) {
                throw new Error(`${fileName}: {{/extension}} without a matching {{#extension name on Concept}}`);
            }
            extensions.push({ name: extName, concept: extConcept, body: stripped.slice(extBodyStart, match.index).trim() });
            extBodyStart = -1;
        } else if (extBodyStart >= 0) {
            // Inside an extension body every token but a nested open (errored above) is body text.
            continue;
        } else if (match[3]) {
            if (bodyStart >= 0) throw new Error(`${fileName}: template "${name}" is missing its {{/template}}`);
            name = match[3];
            bodyStart = match.index + text.length;
        } else {
            if (bodyStart < 0) {
                throw new Error(`${fileName}: {{/template}} without a matching {{#template name}}`);
            }
            declarations.push({ name, body: trimDeclarationEdges(stripped.slice(bodyStart, match.index)) });
            bodyStart = -1;
        }
    }
    if (bodyStart >= 0) throw new Error(`${fileName}: template "${name}" is missing its {{/template}}`);
    if (extBodyStart >= 0) throw new Error(`${fileName}: extension "${extName}" is missing its {{/extension}}`);
    const duplicated = declarations.filter((d, i) => declarations.findIndex(o => o.name === d.name) !== i);
    if (duplicated.length > 0) {
        throw new Error(`${fileName}: duplicate template declaration "${duplicated[0].name}"`);
    }
    const duplicatedExt = extensions.find((e, i) => extensions.findIndex(o => o.name === e.name) !== i);
    if (duplicatedExt) {
        throw new Error(`${fileName}: duplicate extension declaration "${duplicatedExt.name}"`);
    }
    return { declarations, models: [...new Set(models)], extensions, imports };
}

/** Drop the line break right after `{{#template x}}` and the (possibly indented) line break before `{{/template}}`. */
function trimDeclarationEdges(body: string): string {
    return body.replace(/^[ \t]*\r?\n/, '').replace(/\r?\n[ \t]*$/, '');
}

/**
 * Load templates from a specification **file** (`*.crete2t.hbs` holding `{{#template}}` declarations,
 * a file holding only `{{#extension}}` declarations, or a single plain template whose name is the
 * file's base name). The result's extensions are the file's own plus those of every `{{#import}}`.
 */
export function loadTemplateSpecFile(file: string, entryName = 'main'): Templates {
    assertNotLegacy(file);
    const source = readFileSync(file, 'utf8');
    const { declarations, models, extensions, imports } = parseSpec(source, file);
    const partials: Record<string, string> = {};
    if (declarations.length === 0 && extensions.length === 0) {
        // A plain single-template file: the file's base name is the template name.
        partials[templateName(file)] = source;
    } else {
        for (const d of declarations) partials[d.name] = d.body;
    }
    const own = extensions.map(e => ({ ...e, file }));
    const imported = importedExtensions(file, imports, new Set([file]), [file]);
    return { ...selectEntry(partials, entryName, file), models, extensions: mergeExtensions([...own, ...imported]) };
}

/**
 * Load templates from a directory of `*.crete2t.hbs` files. Files that declare templates contribute
 * every declaration; a file with only `{{#extension}}` declarations contributes extensions alone;
 * a file without declarations becomes one partial named after the file
 * (`generateEntity.crete2t.hbs` → `{{> generateEntity}}`).
 *
 * Every file's extensions — plus those of everything the files import — merge into one table:
 * a file reached both through the directory and through an import contributes once, while the same
 * name from two different files is an error.
 */
export function loadTemplatesFromDir(dir: string, entryName = 'main'): Templates {
    const partials: Record<string, string> = {};
    const models: string[] = [];
    const extensions: CreteExtension[] = [];
    const entries = readdirSync(dir);
    for (const file of entries.filter(f => f.endsWith(TEMPLATE_SUFFIX)).sort()) {
        const path = join(dir, file);
        const source = readFileSync(path, 'utf8');
        const spec = parseSpec(source, file);
        models.push(...spec.models);
        extensions.push(...spec.extensions.map(e => ({ ...e, file: path })));
        extensions.push(...importedExtensions(path, spec.imports, new Set([path]), [path]));
        if (spec.declarations.length === 0 && spec.extensions.length === 0) {
            partials[templateName(file)] = source;
        } else {
            for (const d of spec.declarations) partials[d.name] = d.body;
        }
    }
    if (Object.keys(partials).length === 0) {
        for (const legacy of entries.filter(f => f.endsWith(LEGACY_SUFFIX))) assertNotLegacy(join(dir, legacy));
    }
    return { ...selectEntry(partials, entryName, dir), models: [...new Set(models)], extensions: mergeExtensions(extensions) };
}

/** Load templates from a specification file *or* a directory of them. */
export function loadTemplates(path: string, entryName = 'main'): Templates {
    return statSync(path).isDirectory()
        ? loadTemplatesFromDir(path, entryName)
        : loadTemplateSpecFile(path, entryName);
}

/**
 * Read only what a specification says about itself — its `{{#model X}}` declarations — without
 * requiring an entry template. The editor uses this to offer a model the transformations that fit it
 * before any of them is compiled, so one broken specification cannot hide the others.
 */
export function readSpecMeta(file: string): SpecMeta {
    assertNotLegacy(file);
    let source = '';
    try {
        source = readFileSync(file, 'utf8');
    } catch {
        return { file, models: [] };
    }
    // Metadata only: a specification that fails to parse is reported as "says nothing" here, and the
    // failure surfaces when it is actually loaded.
    try {
        return { file, models: parseSpec(source, file).models };
    } catch {
        return { file, models: [] };
    }
}

/** The template name a plain template file contributes: its base name without the suffix. */
function templateName(file: string): string {
    return basename(file).slice(0, -TEMPLATE_SUFFIX.length);
}

/**
 * Resolve a `{{#import}}` name relative to the importing file: the name as written, then the same
 * with the `.crete2t.hbs` suffix — `{{#import common}}` finds `common.crete2t.hbs` beside the
 * importer, and a path with the suffix (or any other existing file) is used as written.
 */
function resolveImport(spec: string, fromFile: string): string {
    const candidates = spec.endsWith(TEMPLATE_SUFFIX) ? [spec] : [spec, `${spec}${TEMPLATE_SUFFIX}`];
    const tried = candidates.map(c => resolve(dirname(fromFile), c));
    for (const target of tried) {
        if (existsSync(target) && statSync(target).isFile()) return target;
    }
    throw new Error(`cannot resolve import "${spec}" from ${fromFile} (tried: ${tried.join(', ')})`);
}

/**
 * Follow the `{{#import}}` declarations of one specification, collecting the extensions of every
 * imported file, transitively. An import contributes extensions only — never templates or
 * `{{#model}}` declarations. A file collected once is not collected again (a diamond), and a cycle
 * is an error naming the path that closes it.
 */
function importedExtensions(file: string, imports: string[], collected: Set<string>, stack: string[]): CreteExtension[] {
    const out: CreteExtension[] = [];
    for (const imp of imports) {
        const target = resolveImport(imp, file);
        const cycleAt = stack.indexOf(target);
        if (cycleAt >= 0) {
            throw new Error(`import cycle: ${[...stack.slice(cycleAt), target].map(f => basename(f)).join(' → ')}`);
        }
        if (collected.has(target)) continue;
        collected.add(target);
        assertNotLegacy(target);
        const spec = parseSpec(readFileSync(target, 'utf8'), target);
        out.push(...spec.extensions.map(e => ({ ...e, file: target })));
        out.push(...importedExtensions(target, spec.imports, collected, [...stack, target]));
    }
    return out;
}

/**
 * Merge the extension table of one run into one entry per (source file, name): a file reached both
 * through a directory and through an import contributes once. The same name from two different
 * files is an error — identical bodies included — because two declarations of one name that drift
 * apart is exactly the failure transformation-local extensions replace.
 */
function mergeExtensions(extensions: readonly CreteExtension[]): CreteExtension[] {
    const merged = new Map<string, CreteExtension>();
    for (const e of extensions) {
        const key = `${e.file ?? '<unknown>'}\u0000${e.name}`;
        const existing = merged.get(key);
        if (existing && existing.body !== e.body) {
            throw new Error(`extension "${e.name}" is declared twice with different bodies (${existing.file}, ${e.file})`);
        }
        merged.set(key, e);
    }
    const result = [...merged.values()];
    const byName = new Map<string, CreteExtension[]>();
    for (const e of result) {
        const list = byName.get(e.name);
        if (list) list.push(e);
        else byName.set(e.name, [e]);
    }
    for (const [name, list] of byName) {
        if (list.length > 1) {
            throw new Error(
                `extension "${name}" is declared in more than one specification (${list.map(e => e.file).join(', ')})`
                + ` — import a single file or rename the extension`);
        }
    }
    return result;
}

/**
 * Fail with the rename explained rather than with "no entry template found": a file named
 * `*.crete.hbs` is a specification from before the Crete2T rename.
 */
function assertNotLegacy(file: string): void {
    if (!file.endsWith(LEGACY_SUFFIX)) return;
    throw new Error(
        `Crete2T specifications use the ${TEMPLATE_SUFFIX} suffix — ${basename(file)} still uses `
        + `${LEGACY_SUFFIX}: rename it to ${basename(file).slice(0, -LEGACY_SUFFIX.length)}${TEMPLATE_SUFFIX}`);
}

function selectEntry(partials: Record<string, string>, entryName: string, where: string): Omit<Templates, 'models' | 'extensions'> {
    const entry = partials[entryName];
    if (entry === undefined) {
        throw new Error(`No entry template "${entryName}" found in ${where} (declared: ${Object.keys(partials).join(', ') || 'none'})`);
    }
    return { entry, partials };
}
