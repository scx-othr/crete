import { AstUtils, isCompositeCstNode, isLeafCstNode, type AstNode, type CstNode, type LangiumDocument, type LeafCstNode } from 'langium';
import type { Artifact, Attribute, Clause, Reference } from './generated/ast.js';
import { isUnit } from './generated/ast.js';

/**
 * Diagram preview — the wire format between the language server and the webview renderer.
 *
 * The extractor runs in the language server, on the same resolved Langium document the semantic
 * adapter (`artifactProxy`) wraps: flags, concepts, clauses and cross-file references are already
 * linked when the diagram is requested, so the extractor reads the AST directly — it needs the
 * adapter's view of the model, not its dynamic-property interface (design decision D2).
 */

/** A box in the diagram: one artifact, or a stub standing in for a target outside the diagrammed file. */
export interface DiagramNode {
    /** Stable within the model: `<uri>#<offset>` for real artifacts, `stub#<uri>#<name>` for stubs. */
    id: string;
    /** Flag tokens of the declaration, e.g. `['@private']`; empty on stubs. Rendered in italics. */
    flags: string[];
    /** Concept name as written or resolved, e.g. `package`; absent on stubs. Rendered in bold. */
    concept?: string;
    /** Declaration name, e.g. `y`; stubs carry the target's name. */
    name?: string;
    /** Compartment rows, e.g. `att = 42` or `ref = other.thing`. */
    rows: string[];
    /** Nested artifacts — rendered as visual nesting (UML package style). */
    children: DiagramNode[];
    /** True for boxes standing in for cross-file or unresolved clause targets. */
    stub: boolean;
    /**
     * Document URI for navigation (D9): the declaration's file for real artifacts, the target's file
     * for resolved stubs; absent when the reference could not be resolved (nothing to open).
     */
    uri?: string;
    /** Text range of the artifact declaration; absent on stubs. */
    range?: DiagramRange;
}

/** A zero-based text range, as used by LSP positions. */
export interface DiagramRange {
    start: { line: number; character: number };
    end: { line: number; character: number };
}

/** An arrow from one box to another: one clause target. */
export interface DiagramEdge {
    source: string;
    target: string;
    /** Clause label, e.g. `:extends`. */
    label: string;
    /**
     * Label of an opposing clause between the same two boxes (metamodel `:oppositeOf` pairs the two
     * directions). The edge then draws arrowheads at both ends and shows both labels.
     */
    reverseLabel?: string;
}

export interface DiagramModel {
    /** Root boxes — top-level artifacts plus stub nodes. */
    nodes: DiagramNode[];
    edges: DiagramEdge[];
    /** True when the model exceeded {@link ARTIFACT_LIMIT} and deep nesting was collapsed. */
    collapsed: boolean;
}

/** Above this many artifacts the diagram collapses to root level only (design decision D8). */
export const ARTIFACT_LIMIT = 500;

/** Method of the custom LSP request the extension host uses to pull the diagram of one document. */
export const CRETE_DIAGRAM_METHOD = 'crete/diagram';

/** Attribute value tokens that collapse to a placeholder in compartment rows (design decision D5). */
const PLACEHOLDER_TOKENS = new Set(['SCRIPT', 'DOC', 'STRING']);

export class CreteDiagramService {

    /**
     * Build the diagram model of one document. Every artifact of the document gets a node; clause
     * targets outside the document (or unresolved) become stub boxes, appended as root-level nodes.
     */
    getDiagram(document: LangiumDocument): DiagramModel {
        const unit = document.parseResult?.value;
        if (!isUnit(unit)) {
            return { nodes: [], edges: [], collapsed: false };
        }
        const text = document.textDocument.getText();
        const docUri = document.uri.toString();

        const nodes: DiagramNode[] = [];
        const edges: DiagramEdge[] = [];
        const stubs = new Map<string, DiagramNode>();
        const collapsed = countArtifacts(unit.artifacts) > ARTIFACT_LIMIT;

        for (const artifact of unit.artifacts) {
            nodes.push(this.node(artifact, document, text, docUri, stubs, edges, collapsed));
        }
        nodes.push(...stubs.values());
        // Bidirectional clauses: opposing edges between the same two boxes merge into one
        // double-headed edge carrying both labels (metamodel `:oppositeOf` declares such pairs).
        const seen = new Map<string, DiagramEdge>();
        const merged: DiagramEdge[] = [];
        for (const edge of edges) {
            const reverse = seen.get(`${edge.target}->${edge.source}`);
            if (reverse !== undefined) {
                reverse.reverseLabel = edge.label;
                continue;
            }
            seen.set(`${edge.source}->${edge.target}`, edge);
            merged.push(edge);
        }
        // When collapsed, nested nodes were dropped — edges to them would dangle. (In the normal case
        // every endpoint was drawn, so the filter is a no-op.)
        const drawn = new Set<string>();
        const collectIds = (list: DiagramNode[]): void => {
            for (const node of list) {
                drawn.add(node.id);
                collectIds(node.children);
            }
        };
        collectIds(nodes);
        return { nodes, edges: merged.filter(e => drawn.has(e.source) && drawn.has(e.target)), collapsed };
    }

    /**
     * One artifact as a node: clauses become edges (one per target), attributes and references become
     * compartment rows, children recurse into nested nodes.
     */
    private node(
        artifact: Artifact,
        document: LangiumDocument,
        text: string,
        docUri: string,
        stubs: Map<string, DiagramNode>,
        edges: DiagramEdge[],
        collapsed: boolean
    ): DiagramNode {
        const { flags, concept } = this.headerParts(artifact);
        const node: DiagramNode = {
            id: `${docUri}#${artifact.$cstNode?.offset ?? 0}`,
            flags,
            concept,
            name: artifact.name,
            rows: [],
            children: [],
            stub: false,
            uri: docUri,
            range: this.range(artifact, document)
        };

        for (const clause of artifact.clauses) {
            this.clauseEdges(clause, node.id, docUri, stubs, edges);
        }
        for (const attribute of artifact.attributes) {
            node.rows.push(this.attributeRow(attribute, text));
        }
        for (const reference of artifact.references) {
            node.rows.push(this.slice(reference, text));
        }
        if (!collapsed) {
            for (const child of artifact.children) {
                node.children.push(this.node(child, document, text, docUri, stubs, edges, collapsed));
            }
        }
        return node;
    }

    /** Flag tokens and concept name; unresolved references fall back to their source text. */
    private headerParts(artifact: Artifact): { flags: string[]; concept: string | undefined } {
        const flags = artifact.flags.map(f => `@${f.flag.ref?.name ?? f.flag.$refText ?? '?'}`);
        const concept = artifact.concept.ref?.name ?? artifact.concept.$refText;
        return { flags, concept };
    }

    /** One edge per clause target; out-of-document or unresolved targets become stub boxes. */
    private clauseEdges(
        clause: Clause,
        sourceId: string,
        docUri: string,
        stubs: Map<string, DiagramNode>,
        edges: DiagramEdge[]
    ): void {
        const label = `:${clause.clause.ref?.name ?? clause.clause.$refText ?? '?'}`;
        for (const target of clause.targets) {
            const ref = target.ref;
            const refDoc = ref === undefined ? undefined : documentOf(ref);
            if (ref !== undefined && refDoc?.uri.toString() === docUri) {
                // Target lives in the diagrammed file — point at its real node.
                edges.push({ source: sourceId, target: `${docUri}#${ref.$cstNode?.offset ?? 0}`, label });
            } else {
                const stubId = this.stub(stubs, refDoc?.uri.toString() ?? '', ref?.name ?? target.$refText ?? '?');
                edges.push({ source: sourceId, target: stubId, label });
            }
        }
    }

    private stub(stubs: Map<string, DiagramNode>, uri: string, name: string): string {
        const id = `stub#${uri}#${name}`;
        if (!stubs.has(id)) {
            stubs.set(id, { id, flags: [], name, rows: [], children: [], stub: true, uri: uri === '' ? undefined : uri });
        }
        return id;
    }

    /**
     * Compartment row for an attribute, faithful to the declaration (`att = 42`). Script and DOC
     * values collapse to placeholders (`{{...}}`, `"""..."""`); multi-line strings keep their first
     * line and end with `...` (design decision D5).
     */
    private attributeRow(attribute: Attribute, text: string): string {
        const cst = attribute.$cstNode;
        if (cst === undefined) {
            return `${attribute.attribute.$refText ?? '?'} = ?`;
        }
        let row = text.substring(cst.offset, cst.end);
        const leaves: LeafCstNode[] = [];
        collectLeaves(cst, leaves);
        const values = leaves.filter(leaf => PLACEHOLDER_TOKENS.has(leaf.tokenType.name));
        // Rewrite value leaves right-to-left so earlier offsets stay valid.
        values.sort((a, b) => b.offset - a.offset);
        for (const leaf of values) {
            const replacement = leaf.tokenType.name === 'SCRIPT' ? '{{...}}'
                : leaf.tokenType.name === 'DOC' ? '"""..."""'
                    : truncateString(leaf.text);
            const start = leaf.offset - cst.offset;
            row = row.substring(0, start) + replacement + row.substring(start + leaf.text.length);
        }
        return row;
    }

    /** Verbatim source slice of a CST node. */
    private slice(node: Reference, text: string): string {
        const cst = node.$cstNode;
        return cst === undefined ? '?' : text.substring(cst.offset, cst.end);
    }

    private range(artifact: Artifact, document: LangiumDocument): DiagramRange | undefined {
        const cst = artifact.$cstNode;
        if (cst === undefined) {
            return undefined;
        }
        return {
            start: document.textDocument.positionAt(cst.offset),
            end: document.textDocument.positionAt(cst.end)
        };
    }
}

/** Total number of artifacts in the tree, nested children included. */
function countArtifacts(artifacts: Artifact[]): number {
    let count = 0;
    for (const artifact of artifacts) {
        count += 1 + countArtifacts(artifact.children);
    }
    return count;
}

/**
 * A multi-line string keeps its first line and ends with `...` (design decision D5). Single-line
 * strings pass through unchanged. Handles both literal newlines and `\n` escapes.
 */
function truncateString(value: string): string {
    const escaped = value.indexOf('\\n');
    const literal = value.indexOf('\n');
    const cut = escaped === -1 ? literal : literal === -1 ? escaped : Math.min(escaped, literal);
    if (cut === -1) {
        return value;
    }
    const quote = value.length > 1 ? value[value.length - 1] : '';
    return `${value.substring(0, cut)}...${quote}`;
}

/**
 * The document an AST node belongs to. `$document` is only carried by the parse root (the `Unit`),
 * so ask `AstUtils.findRootNode` for it — unlike `AstUtils.getDocument`, this stays quiet for nodes
 * outside any document instead of throwing.
 */
function documentOf(node: AstNode): LangiumDocument | undefined {
    return AstUtils.findRootNode(node).$document;
}

/** All leaf CST nodes below a node, depth-first. */
function collectLeaves(node: CstNode, out: LeafCstNode[]): void {
    if (isCompositeCstNode(node)) {
        for (const child of node.content) {
            collectLeaves(child, out);
        }
    } else if (isLeafCstNode(node)) {
        out.push(node);
    }
}