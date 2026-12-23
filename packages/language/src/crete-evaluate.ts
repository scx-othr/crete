import { AstUtils, type AstNode, type LangiumDocument } from 'langium';
import { artifactProxy, runEvaluation, type EvaluationConsole } from './crete-proxy.js';
import { getAllConceptChildren } from './crete-scoping.js';
import { stripDocIndent } from './crete-script-token.js';
import { isArtifact, isUnit, type Artifact } from './generated/ast.js';

/** Method of the custom LSP request the extension host uses to evaluate one script. */
export const CRETE_EVALUATE_METHOD = 'crete/evaluate';

/** Method of the custom LSP request the extension host uses to resolve the artifact under a position. */
export const CRETE_CONTEXT_METHOD = 'crete/context';

/**
 * A value serialized for the console view: a tagged node the webview renders as — and expands into —
 * a browser-console-style tree. Leaves carry their rendered text in `v`; expandable nodes (array,
 * object, artifact) carry their entries in `e`.
 */
export interface InspectNode {
    t: 'undefined' | 'null' | 'string' | 'number' | 'boolean' | 'bigint' | 'symbol'
        | 'function' | 'array' | 'object' | 'artifact';
    /** Rendered text: string contents, number text, artifact label, `ƒ name`, `Array(n)`, … */
    v?: string;
    /** Entries of an expandable node: array indices, object property names, artifact features. */
    e?: { k: string; v: InspectNode }[];
    /** True when `e` was cut short by a depth, size or cycle limit — the view shows a hint. */
    truncated?: boolean;
}

/** One captured `console.*` call; `args` are serialized like an expression result. */
export interface ConsoleEntry {
    level: 'log' | 'info' | 'warn' | 'error' | 'debug';
    args: InspectNode[];
}

/** Params of the `crete/evaluate` request: one document, one position, one script. */
export interface EvaluateParams {
    textDocument: { uri: string };
    position: { line: number; character: number };
    expression: string;
}

/** The reply of `crete/evaluate` — failures travel as `error`, logs are kept even then. */
export interface EvaluateResult {
    /** The script's completion value (its last expression), serialized. */
    result?: InspectNode;
    /** Everything the script printed via `console.*`, in call order. */
    logs: ConsoleEntry[];
    /** Evaluation failure (syntax error, thrown exception, timeout), if any. */
    error?: string;
    /** Label of the artifact bound as `self`, e.g. `state NoQuarter`. */
    context?: string;
}

/** Params of the `crete/context` request: one document, one position. */
export interface ContextParams {
    textDocument: { uri: string };
    position: { line: number; character: number };
}

/** The reply of `crete/context` — the artifact under the cursor, or the reason there is none. */
export interface ContextResult {
    /** The artifact's fully qualified name, e.g. `Machine.m`, `Machine.s1`. */
    fqn?: string;
    error?: string;
}

/**
 * Resolve the artifact under `params.position` to its fully qualified name — what the evaluate
 * console shows when it (re)binds `self`: `filename#p.Concept.name`.
 */
export function resolveContext(document: LangiumDocument, params: ContextParams): ContextResult {
    const found = artifactAtPosition(document, params.position);
    if (found === undefined) {
        return { error: 'No Crete artifact at the cursor.' };
    }
    return { fqn: artifactFqn(found) };
}

/**
 * The fully qualified name of an artifact: the chain of names from the unit root down to it — the
 * kernel reads `crete.core.concept` because `core.package crete` and `package core` are named while
 * the `concept concept` declaration below them is not and stands under its concept. Unnamed artifacts
 * with no concept in sight contribute no segment.
 */
export function artifactFqn(artifact: Artifact): string {
    const segments: string[] = [];
    let current: AstNode | undefined = artifact;
    while (current !== undefined && !isUnit(current)) {
        if (isArtifact(current)) {
            const segment = current.name ?? current.concept?.ref?.name ?? current.concept?.$refText;
            if (segment) segments.unshift(segment);
        }
        current = current.$container;
    }
    return segments.join('.');
}

/**
 * Evaluate one script against the innermost Crete artifact at `params.position`: the artifact is
 * bound as `self` through the semantic adapter, the script runs with a capturing `console`, and the
 * completion value — plus everything printed — is serialized for the console view.
 */
export function evaluateExpression(document: LangiumDocument, params: EvaluateParams): EvaluateResult {
    const logs: ConsoleEntry[] = [];
    const found = artifactAtPosition(document, params.position);
    if (found === undefined) {
        return { logs, error: 'No Crete artifact at the cursor.' };
    }
    const context = artifactLabel(found);
    try {
        const value = runEvaluation(params.expression, artifactProxy(found), captureConsole(logs));
        return { result: inspectValue(value, 0, new Set()), logs, context };
    } catch (e) {
        return { logs, error: evaluationErrorMessage(e), context };
    }
}

// ---- console capture -----------------------------------------------------------------------------

/** A `console` whose methods serialize their arguments into `logs` at call time. */
function captureConsole(logs: ConsoleEntry[]): EvaluationConsole {
    const record = (level: ConsoleEntry['level']) => (...args: unknown[]) => {
        logs.push({ level, args: args.map(a => inspectValue(a, 0, new Set())) });
    };
    return {
        log: record('log'), info: record('info'), warn: record('warn'),
        error: record('error'), debug: record('debug')
    };
}

/** A timeout is the vm's, a top-level `return` a compile error — both get guidance, not raw text. */
function evaluationErrorMessage(e: unknown): string {
    const message = e instanceof Error ? e.message : String(e);
    if (/timed out/i.test(message)) {
        return 'Evaluation timed out — an infinite loop?';
    }
    if (/illegal return statement/i.test(message)) {
        return 'Top-level return is not allowed — the value of the last expression is the result.';
    }
    return message;
}

// ---- the artifact under the cursor ----------------------------------------------------------------

/**
 * The artifact to bind as `self`: the innermost one whose declaration range contains the position;
 * failing that (the cursor sits between declarations), the nearest one.
 */
export function artifactAtPosition(document: LangiumDocument, position: { line: number; character: number }): Artifact | undefined {
    const offset = document.textDocument.offsetAt(position);
    let containing: { artifact: Artifact; span: number } | undefined;
    let nearest: { artifact: Artifact; distance: number } | undefined;
    for (const node of AstUtils.streamAst(document.parseResult.value)) {
        if (!isArtifact(node)) continue;
        const cst = node.$cstNode;
        if (cst === undefined) continue;
        const start = cst.offset;
        const end = start + cst.length;
        if (offset >= start && offset <= end) {
            if (containing === undefined || end - start < containing.span) {
                containing = { artifact: node, span: end - start };
            }
        } else {
            const distance = offset < start ? start - offset : offset - end;
            if (nearest === undefined || distance < nearest.distance) {
                nearest = { artifact: node, distance };
            }
        }
    }
    return containing?.artifact ?? nearest?.artifact;
}

/** The context line for an artifact: `state NoQuarter`, `concept state`, … */
export function artifactLabel(artifact: Artifact): string {
    const concept = artifact.concept?.ref?.name ?? artifact.concept?.$refText;
    const name = artifact.name;
    if (concept !== undefined && name) return `${concept} ${name}`;
    return concept ?? name ?? '(unnamed artifact)';
}

// ---- inspection: values serialized for the console view -------------------------------------------

/** Depth at which nested values stop expanding. */
const MAX_DEPTH = 5;
/** Entries beyond this in one collection are dropped and the node marked `truncated`. */
const MAX_ENTRIES = 100;

/**
 * Serialize `value` for the wire. Adapter proxies — and raw artifacts — become an `artifact` node
 * showing the Crete view of the element (name, concept, flags, features, children), not Langium's
 * AST internals. `ancestors` guards cycles: a value that contains itself renders as `[Circular]`.
 */
function inspectValue(value: unknown, depth: number, ancestors: Set<object>): InspectNode {
    if (value === undefined) return { t: 'undefined' };
    if (value === null) return { t: 'null' };
    switch (typeof value) {
        case 'string': return { t: 'string', v: value };
        case 'number': return { t: 'number', v: String(value) };
        case 'boolean': return { t: 'boolean', v: String(value) };
        case 'bigint': return { t: 'bigint', v: `${value}n` };
        case 'symbol': return { t: 'symbol', v: value.toString() };
        case 'function': return { t: 'function', v: value.name ? `ƒ ${value.name}` : 'ƒ anonymous' };
    }
    const artifact = asArtifact(value);
    if (artifact !== undefined) {
        if (ancestors.has(artifact)) return { t: 'artifact', v: '[Circular]' };
        if (depth >= MAX_DEPTH) return { t: 'artifact', v: artifactLabel(artifact), truncated: true };
        const next = new Set(ancestors).add(artifact);
        return { t: 'artifact', v: artifactLabel(artifact), e: artifactEntries(artifact, depth + 1, next) };
    }
    if (ancestors.has(value as object)) return { t: 'object', v: '[Circular]' };
    if (depth >= MAX_DEPTH) return { t: 'object', v: '…', truncated: true };
    const next = new Set(ancestors).add(value as object);
    if (Array.isArray(value)) {
        const entries: NonNullable<InspectNode['e']> = [];
        value.slice(0, MAX_ENTRIES).forEach((item, i) => entries.push({ k: String(i), v: inspectValue(item, depth + 1, next) }));
        return { t: 'array', v: `Array(${value.length})`, e: entries, truncated: value.length > MAX_ENTRIES };
    }
    const entries: NonNullable<InspectNode['e']> = [];
    let truncated = false;
    for (const key of Object.keys(value as object)) {
        if (entries.length >= MAX_ENTRIES) { truncated = true; break; }
        entries.push({ k: key, v: inspectValue((value as Record<string, unknown>)[key], depth + 1, next) });
    }
    return { t: 'object', v: '[object]', e: entries, truncated };
}

/** The raw artifact behind `value`: an adapter proxy (its `.ast` escape hatch) or the node itself. */
function asArtifact(value: unknown): Artifact | undefined {
    if (isArtifact(value)) return value;
    if (typeof value === 'object' && value !== null) {
        const ast = (value as { ast?: unknown }).ast;
        if (isArtifact(ast)) return ast;
    }
    return undefined;
}

/** The Crete view of one artifact: name, concept, set flags, attributes, clauses, references, children, queries. */
function artifactEntries(artifact: Artifact, depth: number, ancestors: Set<object>): NonNullable<InspectNode['e']> {
    const entries: NonNullable<InspectNode['e']> = [];
    if (artifact.name) entries.push({ k: 'name', v: { t: 'string', v: artifact.name } });
    const concept = artifact.concept?.ref;
    if (concept !== undefined) entries.push({ k: 'concept', v: inspectValue(concept, depth, ancestors) });
    for (const f of artifact.flags) {
        if (f.flag?.ref) entries.push({ k: `@${f.flag.ref.name}`, v: { t: 'boolean', v: 'true' } });
    }
    for (const a of artifact.attributes) {
        const name = a.attribute?.ref?.name;
        if (name === undefined) continue;
        const isMany = a.attribute?.ref?.flags.some(f => f.flag?.ref?.name === 'many');
        const values = a.values.map(v => (typeof v === 'string' ? { t: 'string' as const, v: stripDocIndent(v) } : inspectValue(v, depth, ancestors)));
        entries.push({ k: name, v: isMany ? { t: 'array', v: `Array(${values.length})`, e: values.map((v, i) => ({ k: String(i), v })) } : values[0] });
    }
    for (const c of artifact.clauses) {
        const name = c.clause?.ref?.name;
        if (name === undefined) continue;
        const targets = c.targets.map(t => inspectValue(t.ref, depth, ancestors));
        entries.push({ k: name, v: targets.length === 1 ? targets[0] : { t: 'array', v: `Array(${targets.length})`, e: targets.map((v, i) => ({ k: String(i), v })) } });
    }
    for (const r of artifact.references) {
        const name = r.reference?.ref?.name;
        if (name === undefined) continue;
        const targets = r.targets.map(t => inspectValue(t.ref, depth, ancestors));
        entries.push({ k: name, v: targets.length === 1 ? targets[0] : { t: 'array', v: `Array(${targets.length})`, e: targets.map((v, i) => ({ k: String(i), v })) } });
    }
    if (artifact.children.length > 0) {
        const byConcept = new Map<string, InspectNode[]>();
        for (const child of artifact.children) {
            const key = child.concept?.ref?.name ?? '(unnamed)';
            let list = byConcept.get(key);
            if (list === undefined) {
                list = [];
                byConcept.set(key, list);
            }
            list.push(inspectValue(child, depth, ancestors));
        }
        entries.push({
            k: 'children',
            v: {
                t: 'object', v: '[object]',
                e: [...byConcept].map(([key, items]) => ({
                    k: key,
                    v: { t: 'array', v: `Array(${items.length})`, e: items.map((v, i) => ({ k: String(i), v })) }
                }))
            }
        });
    }
    const conceptArtifact = artifact.concept?.ref;
    if (conceptArtifact !== undefined) {
        for (const feature of getAllConceptChildren(conceptArtifact)) {
            if (feature.concept?.ref?.name === 'query' && feature.name) {
                entries.push({ k: feature.name, v: { t: 'function', v: `ƒ ${feature.name}()` } });
            }
        }
    }
    return entries;
}

// ---- flattening for the output channel -------------------------------------------------------------

/** An InspectNode as plain text for the output channel: `[a, b]`, `{k: v}`, artifact labels, … */
export function flattenInspect(node: InspectNode | undefined): string {
    if (node === undefined) return 'undefined';
    switch (node.t) {
        case 'undefined': return 'undefined';
        case 'null': return 'null';
        case 'string': return node.v ?? '';
        case 'array': {
            const items = (node.e ?? []).map(entry => flattenInspect(entry.v)).join(', ');
            return `[${items}${node.truncated ? ', …' : ''}]`;
        }
        case 'object': {
            const items = (node.e ?? []).map(entry => `${entry.k}: ${flattenInspect(entry.v)}`).join(', ');
            return `{${items}${node.truncated ? ', …' : ''}}`;
        }
        case 'artifact': return node.v ?? '(unnamed artifact)';
        default: return node.v ?? '';
    }
}

/** One captured console call as a channel line: `log: a 1 [b, c]`. */
export function flattenConsoleEntry(entry: ConsoleEntry): string {
    return `${entry.level}: ${entry.args.map(flattenInspect).join(' ')}`;
}