import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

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

export interface Templates {
    /** The entry template source; its top-level context is the model artifact. */
    entry: string;
    /** Every declared (or file-named) template, reachable as `{{> name}}`. */
    partials: Record<string, string>;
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
    // One linear scan: comment | opening declaration | closing declaration.
    const token = /\{\{!--[\s\S]*?--\}\}|\{\{#template\s+([A-Za-z_][\w-]*)\s*\}\}|\{\{[\/]template\s*\}\}/g;
    const declarations: TemplateDeclaration[] = [];
    let name = '';
    let bodyStart = -1;
    let match: RegExpExecArray | null;
    while ((match = token.exec(source)) !== null) {
        if (match[0].startsWith('{{!--')) continue;
        if (match[1]) {
            if (bodyStart >= 0) throw new Error(`${fileName}: template "${name}" is missing its {{/template}}`);
            name = match[1];
            bodyStart = match.index + match[0].length;
        } else if (bodyStart < 0) {
            throw new Error(`${fileName}: {{/template}} without a matching {{#template name}}`);
        } else {
            declarations.push({ name, body: trimDeclarationEdges(source.slice(bodyStart, match.index)) });
            bodyStart = -1;
        }
    }
    if (bodyStart >= 0) throw new Error(`${fileName}: template "${name}" is missing its {{/template}}`);
    const duplicated = declarations.filter((d, i) => declarations.findIndex(o => o.name === d.name) !== i);
    if (duplicated.length > 0) {
        throw new Error(`${fileName}: duplicate template declaration "${duplicated[0].name}"`);
    }
    return declarations;
}

/** Drop the line break right after `{{#template x}}` and the (possibly indented) line break before `{{/template}}`. */
function trimDeclarationEdges(body: string): string {
    return body.replace(/^[ \t]*\r?\n/, '').replace(/\r?\n[ \t]*$/, '');
}

/**
 * Load templates from a specification **file** (`*.crete2t.hbs` holding `{{#template}}` declarations,
 * or a single plain template whose name is the file's base name).
 */
export function loadTemplateSpecFile(file: string, entryName = 'main'): Templates {
    assertNotLegacy(file);
    const source = readFileSync(file, 'utf8');
    const declarations = parseTemplateSpec(source, file);
    const partials: Record<string, string> = {};
    if (declarations.length === 0) {
        // A plain single-template file: the file's base name is the template name.
        partials[templateName(file)] = source;
    } else {
        for (const d of declarations) partials[d.name] = d.body;
    }
    return selectEntry(partials, entryName, file);
}

/**
 * Load templates from a directory of `*.crete2t.hbs` files. Files that declare templates contribute
 * every declaration; a file without declarations becomes one partial named after the file
 * (`generateEntity.crete2t.hbs` → `{{> generateEntity}}`).
 */
export function loadTemplatesFromDir(dir: string, entryName = 'main'): Templates {
    const partials: Record<string, string> = {};
    const entries = readdirSync(dir);
    for (const file of entries.filter(f => f.endsWith(TEMPLATE_SUFFIX))) {
        const source = readFileSync(join(dir, file), 'utf8');
        const declarations = parseTemplateSpec(source, file);
        if (declarations.length === 0) {
            partials[templateName(file)] = source;
        } else {
            for (const d of declarations) partials[d.name] = d.body;
        }
    }
    if (Object.keys(partials).length === 0) {
        for (const legacy of entries.filter(f => f.endsWith(LEGACY_SUFFIX))) assertNotLegacy(join(dir, legacy));
    }
    return selectEntry(partials, entryName, dir);
}

/** Load templates from a specification file *or* a directory of them. */
export function loadTemplates(path: string, entryName = 'main'): Templates {
    return statSync(path).isDirectory()
        ? loadTemplatesFromDir(path, entryName)
        : loadTemplateSpecFile(path, entryName);
}

/** The template name a plain template file contributes: its base name without the suffix. */
function templateName(file: string): string {
    return basename(file).slice(0, -TEMPLATE_SUFFIX.length);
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

function selectEntry(partials: Record<string, string>, entryName: string, where: string): Templates {
    const entry = partials[entryName];
    if (entry === undefined) {
        throw new Error(`No entry template "${entryName}" found in ${where} (declared: ${Object.keys(partials).join(', ') || 'none'})`);
    }
    return { entry, partials };
}
