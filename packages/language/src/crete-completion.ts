import { isCompositeCstNode, isLeafCstNode, type CstNode, type LangiumDocument } from 'langium';
import { isArtifact, type Artifact } from './generated/ast.js';
import { getAllConceptChildren, getSuperConcepts } from './crete-scoping.js';
import { querySignature } from './crete-signatures.js';
import { artifactAtPosition, artifactLabel } from './crete-evaluate.js';

/**
 * JavaScript completion for Crete script contexts — the engine behind two consumers:
 *
 *  - the **evaluate console** (the webview sends the captured document + position plus the dotted
 *    word being typed; `self` is the artifact bound by the console), and
 *  - **`{{ … }}` script bodies** inside `.crete` files (a VS Code completion provider sends the
 *    live position; the server extracts the word and only serves positions inside a script).
 *
 * Both go through the same `crete/completions` request and the same {@link completeScript}, so a
 * suggestion means the same thing wherever a script runs. The item shape is plain JSON — no LSP
 * types on the wire — because the webview bundle stays dependency-free.
 *
 * What `self` offers depends on where the script sits (mirroring the adapter's resolution order,
 * see crete-proxy.ts):
 *
 *  - inside a **query or constraint declaration**, `self` is an element of the declaring concept:
 *    the concept's feature declarations (flags, attributes, clauses, references), its queries and
 *    its child-concept keys are suggested;
 *  - inside a **concept declaration**, the same — the concept's own declarations describe its
 *    elements;
 *  - on a **model element** (a script in one of its attribute values), `self` is that element:
 *    its own flags/attributes/clauses/references, plus the queries and child keys of its concept.
 */

/** Method of the custom LSP request that serves script completions. */
export const CRETE_COMPLETIONS_METHOD = 'crete/completions';

/** Item kind — a plain string on the wire; consumers map it onto their own enums. */
export type CompletionItemKind = 'property' | 'method' | 'variable' | 'keyword' | 'module';

/** One completion suggestion: label, kind, and an optional one-line description. */
export interface CompletionItem {
    label: string;
    kind: CompletionItemKind;
    /** Type, flag marker, or signature shown next to the label (e.g. `state`, `(Integer) → boolean`). */
    detail?: string;
}

/** Params of the `crete/completions` request. */
export interface CompletionsParams {
    textDocument: { uri: string };
    position: { line: number; character: number };
    /**
     * The dotted word being completed (e.g. `self.children.st`), for callers whose text lives
     * outside the document — the evaluate console. Omit for a position inside the document: the
     * word is then extracted from the document text, and completions are served only inside a
     * `{{ … }}` script (elsewhere the Crete language's own completion is in charge).
     */
    prefix?: string;
}

/** The reply of `crete/completions`. */
export interface CompletionsResult {
    items: CompletionItem[];
    /** Label of the artifact bound as `self` in this context, e.g. `state NoQuarter`. */
    context?: string;
}

/** Cap on the number of suggestions, so one keystroke cannot flood the wire or the popup. */
const MAX_ITEMS = 60;

/**
 * Complete one script context. `params.prefix` selects the console path (word comes from the
 * caller, `self` is always bound); without it the word is read from the document at `position`
 * and the request is only served inside a `{{ … }}` script literal.
 */
export function completeScript(document: LangiumDocument, params: CompletionsParams): CompletionsResult {
    const fromDocument = params.prefix === undefined;
    const offset = document.textDocument.offsetAt(params.position);
    if (fromDocument && !isInsideScript(document, offset)) {
        return { items: [] };
    }
    const prefix = params.prefix ?? dottedTokenAt(document.textDocument.getText(), offset);
    const { word, path } = parseDotted(prefix);
    const artifact = artifactAtPosition(document, params.position);
    const context = artifact !== undefined ? artifactLabel(artifact) : undefined;

    let pool: CompletionItem[] = [];
    if (artifact !== undefined) {
        if (path.length === 0) {
            // A bare word: `self` itself, then the static JavaScript pool.
            pool = [{ label: 'self', kind: 'variable', detail: `the artifact under the cursor: ${context}` }, ...STATIC_ITEMS];
        } else if (path[0] === 'self') {
            if (path.length === 1) {
                // `self.` — the element's direct members.
                pool = selfMembers(artifact);
            } else if (path.length === 2 && path[1] === 'children') {
                // `self.children.` — the child-concept keys of the map.
                pool = selfChildKeys(artifact);
            }
            // Deeper paths (`self.children.state.…`) would need the element type of a collection:
            // out of scope — no suggestions rather than wrong ones.
        }
    }
    if (pool.length === 0) {
        pool = STATIC_ITEMS;
    }
    return { items: filterItems(pool, word), context };
}

// ---- the dotted word ------------------------------------------------------------------------------

/** Split a dotted prefix into the path before the last dot and the word being typed. */
export function parseDotted(prefix: string): { word: string; path: string[] } {
    const segments = prefix.split('.');
    return { word: segments.pop() ?? '', path: segments };
}

/** The dotted token ending at `offset`: the run of word characters and dots before the caret. */
export function dottedTokenAt(text: string, offset: number): string {
    let start = Math.max(0, offset);
    while (start > 0 && /[\w$.]/.test(text[start - 1])) start--;
    return text.slice(start, offset);
}

/**
 * True when `offset` sits inside a `{{ … }}` script literal. The CST is the source of truth:
 * descending to the leaf at the offset yields a `SCRIPT` token exactly when the lexer closed a
 * balanced literal around it (see crete-script-token.ts), so `{{` inside a string or comment
 * elsewhere in the file cannot confuse the check.
 */
function isInsideScript(document: LangiumDocument, offset: number): boolean {
    const cst = document.parseResult.value.$cstNode;
    if (cst === undefined) return false;
    let node: CstNode = cst;
    for (;;) {
        if (isLeafCstNode(node)) return node.tokenType.name === 'SCRIPT';
        if (!isCompositeCstNode(node)) return false;
        const next = node.content.find(child => offset >= child.offset && offset < child.offset + child.length);
        if (next === undefined) return false;
        node = next;
    }
}

// ---- the static JavaScript pool ---------------------------------------------------------------------

/** Keywords, as the console's tokenizer colors them. */
const KEYWORDS = [
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
    'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if',
    'import', 'in', 'instanceof', 'new', 'null', 'of', 'return', 'static', 'super', 'switch',
    'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield'
];

/** Well-known JavaScript globals and literals worth suggesting in a script context. */
const GLOBALS: CompletionItem[] = [
    { label: 'console', kind: 'module', detail: 'log · info · warn · error · debug' },
    { label: 'JSON', kind: 'module', detail: 'stringify · parse' },
    { label: 'Math', kind: 'module', detail: 'floor · ceil · round · random · max · min' },
    { label: 'Object', kind: 'module', detail: 'keys · values · entries · assign' },
    { label: 'Array', kind: 'module', detail: 'isArray · from · of' },
    { label: 'String', kind: 'module' },
    { label: 'Number', kind: 'module' },
    { label: 'Boolean', kind: 'module' },
    { label: 'Symbol', kind: 'module' },
    { label: 'BigInt', kind: 'module' },
    { label: 'Promise', kind: 'module', detail: 'all · allSettled · resolve · reject' },
    { label: 'Map', kind: 'module' },
    { label: 'Set', kind: 'module' },
    { label: 'WeakMap', kind: 'module' },
    { label: 'WeakSet', kind: 'module' },
    { label: 'Date', kind: 'module' },
    { label: 'RegExp', kind: 'module' },
    { label: 'Error', kind: 'module' },
    { label: 'TypeError', kind: 'module' },
    { label: 'RangeError', kind: 'module' },
    { label: 'Intl', kind: 'module' },
    { label: 'Reflect', kind: 'module' },
    { label: 'Proxy', kind: 'module' },
    { label: 'globalThis', kind: 'variable' },
    { label: 'NaN', kind: 'variable' },
    { label: 'Infinity', kind: 'variable' }
];

/** The static pool: globals first, then keywords — both sorted alphabetically. */
const STATIC_ITEMS: CompletionItem[] = [
    ...GLOBALS.map(item => ({ ...item })),
    ...KEYWORDS.map(label => ({ label, kind: 'keyword' as const }))
].sort((a, b) => a.label.localeCompare(b.label));

// ---- the members of `self` ---------------------------------------------------------------------------

/** Built-in introspection properties every element adapter resolves (see crete-proxy.ts). */
const BUILTINS: CompletionItem[] = [
    { label: 'name', kind: 'property', detail: 'string' },
    { label: 'concept', kind: 'property', detail: 'artifact' },
    { label: 'children', kind: 'property', detail: 'Record<concept, artifact[]>' },
    { label: 'parent', kind: 'property', detail: 'artifact | undefined' },
    { label: 'root', kind: 'property', detail: 'artifact' },
    { label: 'ast', kind: 'property', detail: 'the raw AST node' },
    { label: 'toString', kind: 'method', detail: '() → string' }
];

/**
 * The direct members of `self`: built-ins, then — for a script on a model element — the element's
 * own flags/attributes/clauses/references, then the features declared on the concept that shapes
 * `self` (its queries become methods). Declaration-mode contexts (query/constraint bodies, concept
 * declarations) skip the element's own features: a query's `body` is the query's metadata, not a
 * member of `self`.
 */
function selfMembers(artifact: Artifact): CompletionItem[] {
    const items: CompletionItem[] = [...BUILTINS];
    const { concept, includeOwn } = selfContext(artifact);
    if (concept === undefined) return items;
    if (includeOwn) {
        for (const f of artifact.flags) {
            const name = f.flag?.ref?.name;
            if (name) items.push({ label: name, kind: 'property', detail: 'flag' });
        }
        for (const entry of artifact.attributes) {
            const name = entry.attribute?.ref?.name;
            if (name) items.push({ label: name, kind: 'property', detail: featureDetail(entry.attribute?.ref, 'attribute') });
        }
        for (const entry of artifact.clauses) {
            const name = entry.clause?.ref?.name;
            if (name) items.push({ label: name, kind: 'property', detail: featureDetail(entry.clause?.ref, 'clause') });
        }
        for (const entry of artifact.references) {
            const name = entry.reference?.ref?.name;
            if (name) items.push({ label: name, kind: 'property', detail: featureDetail(entry.reference?.ref, 'reference') });
        }
    }
    const featureConcepts = new Set(['flag', 'attribute', 'clause', 'reference']);
    for (const feature of getAllConceptChildren(concept)) {
        const name = feature.name;
        if (name === undefined || name === '') continue;
        const kind = feature.concept?.ref?.name;
        if (kind === 'query') {
            items.push({ label: name, kind: 'method', detail: queryDetail(feature) });
        } else if (featureConcepts.has(kind ?? '')) {
            items.push({ label: name, kind: 'property', detail: featureDetail(feature, kind ?? '') });
        }
    }
    // The element's own features and its concept's declarations can name the same feature (an
    // assignment `body = …` on an element whose concept declares `body`): keep the first.
    const seen = new Set<string>();
    return items.filter(item => (seen.has(item.label) ? false : (seen.add(item.label), true)));
}

/** The child-concept keys of `self.children`, from the concept's `child` declarations. */
function selfChildKeys(artifact: Artifact): CompletionItem[] {
    const { concept } = selfContext(artifact);
    if (concept === undefined) return [];
    const keys = new Map<string, string>();
    for (const feature of getAllConceptChildren(concept)) {
        if (feature.concept?.ref?.name !== 'child') continue;
        const type = ofTypeTarget(feature);
        if (type !== undefined) keys.set(type, `children["${type}"]`);
    }
    return [...keys].map(([label, detail]) => ({ label, kind: 'property' as const, detail }));
}

/**
 * The concept that shapes `self`, and whether the artifact's own features are members of it:
 *  - a query or constraint declaration binds `self` to elements of the concept that declares it —
 *    the declaration's own features are metadata, not members;
 *  - a concept declaration describes its own elements — its declarations are the members;
 *  - any other artifact is a model element: `self` is that element, so its own features are
 *    members, and its concept contributes the queries and child keys.
 */
function selfContext(artifact: Artifact): { concept: Artifact | undefined; includeOwn: boolean } {
    const ref = artifact.concept?.ref;
    if (ref === undefined) return { concept: undefined, includeOwn: false };
    if ((ref.name === 'query' || ref.name === 'constraint') && isArtifact(artifact.$container)) {
        return { concept: artifact.$container as Artifact, includeOwn: false };
    }
    if (getSuperConcepts(ref).some(c => c.name === 'concept')) {
        return { concept: artifact, includeOwn: false }; // the artifact *is* a concept declaration
    }
    return { concept: ref, includeOwn: true };
}

/** The `:ofType` target name of a feature declaration, when the reference resolves. */
function ofTypeTarget(feature: Artifact): string | undefined {
    return feature.clauses.find(c => c.clause?.ref?.name === 'ofType')?.targets[0]?.ref?.name;
}

/** Detail for a feature declaration: its type, `[]` when `@many`; the kind stands in when unresolved. */
function featureDetail(feature: Artifact | undefined, featureKind: string): string {
    const type = feature === undefined ? undefined : ofTypeTarget(feature);
    if (type === undefined) return featureKind;
    const many = feature!.flags.some(f => f.flag?.ref?.name === 'many');
    return many ? `${type}[]` : type;
}

/** Detail for a query: its parameter and return types, from the resolved signature. */
function queryDetail(query: Artifact): string | undefined {
    const sig = querySignature(query);
    if (sig === undefined) return undefined;
    const params = sig.params.map(p => p.type.name + (p.many ? '[]' : '')).join(', ');
    return `(${params}) → ${sig.returns.name}`;
}

// ---- filtering ---------------------------------------------------------------------------------------

/**
 * Keep the items matching `word` — case-insensitive prefix matches first, then substring matches —
 * preserving the pool's order (model members before the static pool) and capping the count.
 */
function filterItems(pool: CompletionItem[], word: string): CompletionItem[] {
    if (word === '') return pool.slice(0, MAX_ITEMS);
    const lower = word.toLowerCase();
    const prefixMatches = pool.filter(item => item.label.toLowerCase().startsWith(lower));
    const rest = pool.filter(item => !item.label.toLowerCase().startsWith(lower) && item.label.toLowerCase().includes(lower));
    return [...prefixMatches, ...rest].slice(0, MAX_ITEMS);
}