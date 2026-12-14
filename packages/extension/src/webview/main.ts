/**
 * Crete diagram preview — webview renderer.
 *
 * Receives the diagram model from the extension host (which pulls it from the language server),
 * lays it out with ELK (hierarchical compound layout: UML package nesting, routed edges) and draws
 * it as SVG. Boxes carry a centered header (`@flags concept name`) and compartment rows
 * (`att = 42`); children nest inside their parent; clause targets are arrows. Stubs are dashed.
 *
 * Runs inside the webview iframe — no `vscode` module, plain DOM only (design decisions D1/D10).
 */
import ELKDefault from 'elkjs/lib/elk.bundled.js';
import { type ElkEdgeSection, type ElkExtendedEdge, type ElkNode } from 'elkjs';
import type { DiagramModel, DiagramNode, DiagramRange } from 'crete-language';

/** Layout constants, in px — tuned for density (measured against the example models). */
const PAD_X = 8;
const HEADER_H = 22;
/** Height of the italic flags line; a header without flags is just {@link HEADER_H}. */
const FLAGS_H = 16;
const ROW_H = 16;
const PAD_BOTTOM = 4;
const MIN_W = 60;
/** Distance of an edge label from the end of the edge it belongs to. */
const EDGE_LABEL_GAP = 26;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const EMPTY_TEXT = 'No artifacts to display.';

const elk = new ELKDefault();

/** Layout algorithm experiment hook (`?algo=`); the VS Code webview uses the default `layered`. */
const ALGO = new URLSearchParams(location.search).get('algo') ?? 'layered';

function layoutOptions(algo: string): Record<string, string> {
    const common: Record<string, string> = {
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.padding': '[top=24,left=24,right=24,bottom=24]',
        'elk.spacing.nodeNode': '36',
        'elk.layered.spacing.nodeNodeBetweenLayers': '64'
    };
    const layered: Record<string, string> = { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', ...common };
    switch (algo) {
        // Straight (polyline) edges instead of orthogonal routing — shorter detours on dense graphs.
        case 'layered-straight':
            return { ...layered, 'elk.layered.edgeRouting': 'polyline' };
        // More crossing reduction, tighter spacing.
        case 'layered-thorough':
            return {
                ...layered,
                'elk.layered.thoroughness': '9',
                'elk.spacing.nodeNode': '24',
                'elk.layered.spacing.nodeNodeBetweenLayers': '40'
            };
        // Horizontal flow — often fits landscape screens better.
        case 'layered-right':
            return { ...layered, 'elk.direction': 'RIGHT' };
        // Engines without edge routing: the renderer falls back to straight arrows.
        case 'box':
            return { 'elk.algorithm': 'box', ...common };
        case 'force':
            return { 'elk.algorithm': 'force', ...common };
        case 'stress':
            return { 'elk.algorithm': 'stress', ...common };
        default:
            return layered;
    }
}

const svg = document.getElementById('diagram') as unknown as SVGSVGElement;
const viewport = document.getElementById('viewport') as unknown as SVGGElement;
const emptyNote = document.getElementById('empty') as HTMLDivElement;
const collapsedNote = document.getElementById('collapsed') as HTMLDivElement;

let font = 'monospace';
/** Bumped per incoming model; a layout result of an older generation is discarded. */
let generation = 0;
/** True once the user pans or zooms — the view then survives diagram updates. */
let userMoved = false;
const view = { x: 0, y: 0, k: 1 };

const measure = document.createElement('canvas').getContext('2d')!;

/**
 * Messaging channel to the extension host (D9 navigation). Absent outside a real webview — the
 * renderer then simply drops navigation messages, e.g. in a bare test page.
 */
const vscodeApi = (window as unknown as {
    acquireVsCodeApi?: () => { postMessage(message: unknown): void };
}).acquireVsCodeApi?.();

console.log('[diagram] webview script loaded');
vscodeApi?.postMessage({ type: 'log', message: 'script loaded' });

// --------------------------------------------------------------------------- export

const exportSvgButton = document.getElementById('export-svg') as HTMLButtonElement | null;
const exportPngButton = document.getElementById('export-png') as HTMLButtonElement | null;

/**
 * The current diagram as a standalone SVG: content fitted (viewBox from the bounding box, pan and
 * zoom reset), themed background and editor font baked in, so the file looks like the panel.
 */
function serializeSvg(): string | undefined {
    const bounds = viewport.getBBox();
    if (bounds.width <= 0 || bounds.height <= 0) {
        return undefined;
    }
    const pad = 16;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.querySelector('#viewport')?.removeAttribute('transform');
    clone.setAttribute('viewBox', `${bounds.x - pad} ${bounds.y - pad} ${bounds.width + pad * 2} ${bounds.height + pad * 2}`);
    clone.setAttribute('width', String(Math.ceil(bounds.width + pad * 2)));
    clone.setAttribute('height', String(Math.ceil(bounds.height + pad * 2)));
    clone.setAttribute('xmlns', SVG_NS);
    clone.setAttribute('font-family', font);
    const background = el('rect', {
        x: bounds.x - pad, y: bounds.y - pad,
        width: bounds.width + pad * 2, height: bounds.height + pad * 2,
        fill: css('--vscode-editor-background', '#ffffff')
    });
    clone.insertBefore(background, clone.firstChild);
    return new XMLSerializer().serializeToString(clone);
}

/** Rasterizes the serialized SVG to a PNG data URL (2x) for the save dialog. */
async function exportPng(): Promise<void> {
    const svgText = serializeSvg();
    if (svgText === undefined) {
        return;
    }
    const image = new Image();
    const loaded = new Promise<boolean>(resolve => {
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
    });
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
    if (!await loaded) {
        return;
    }
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth * scale;
    canvas.height = image.naturalHeight * scale;
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
        return;
    }
    ctx.scale(scale, scale);
    ctx.drawImage(image, 0, 0);
    vscodeApi?.postMessage({ type: 'export-png', png: canvas.toDataURL('image/png') });
}

exportSvgButton?.addEventListener('click', () => {
    const svg = serializeSvg();
    if (svg !== undefined) {
        vscodeApi?.postMessage({ type: 'export-svg', svg });
    }
});
exportPngButton?.addEventListener('click', () => {
    void exportPng();
});

// --------------------------------------------------------------------------- messages

window.addEventListener('message', (event: MessageEvent) => {
    const msg = event.data as {
        type?: string;
        model?: DiagramModel;
        message?: string;
        position?: { line: number; character: number };
    } | undefined;
    console.log('[diagram] message', msg?.type);
    if (msg?.type === 'model' && msg.model !== undefined) {
        void render(msg.model, ++generation);
    } else if (msg?.type === 'error') {
        note(msg.message ?? 'Diagram unavailable.');
    } else if (msg?.type === 'highlight' && msg.position !== undefined) {
        // Text → diagram sync: remember the cursor until the model of this document is on screen.
        pendingHighlight = msg.position;
        applyHighlight();
    }
});

// --------------------------------------------------------------------------- layout

interface Size { width: number; height: number }

/** Height of a node's header: the italic flags line only when flags are present. */
function headerHeight(node: DiagramNode): number {
    return (node.flags !== undefined && node.flags.length > 0 ? FLAGS_H : 0) + HEADER_H;
}

/** Content box of a node: header plus compartment rows. */
function contentSize(node: DiagramNode): Size {
    let width = headerWidth(node);
    measure.font = font;
    for (const row of node.rows) {
        width = Math.max(width, measure.measureText(row).width);
    }
    return {
        width: Math.max(MIN_W, Math.ceil(width) + PAD_X * 2),
        height: headerHeight(node) + node.rows.length * ROW_H + PAD_BOTTOM
    };
}

/** Width of the header: the italic flags line against the bold concept + plain name line. */
function headerWidth(node: DiagramNode): number {
    let main = 0;
    if (node.concept !== undefined) {
        main += measureFont(`bold ${font}`, node.concept) + 4;
    }
    if (node.name !== undefined) {
        main += measureFont(font, node.name);
    }
    const flags = node.flags !== undefined && node.flags.length > 0
        ? measureFont(`italic ${font}`, node.flags.join(' '))
        : 0;
    return Math.max(main, flags);
}

function measureFont(fontSpec: string, text: string): number {
    measure.font = fontSpec;
    return measure.measureText(text).width;
}

async function render(model: DiagramModel, gen: number): Promise<void> {
    readFont();
    viewport.replaceChildren();
    highlighted = undefined;
    nodeGroups.clear();
    drawnSizes.clear();
    modelById.clear();
    collapsedNote.hidden = !model.collapsed;
    if (model.nodes.length === 0) {
        emptyNote.textContent = EMPTY_TEXT;
        emptyNote.hidden = false;
        return;
    }
    emptyNote.hidden = true;

    const byId = modelById;
    const sizes = new Map<string, Size>();
    const parentOf = new Map<string, string>();
    const index = (node: DiagramNode): void => {
        byId.set(node.id, node);
        sizes.set(node.id, contentSize(node));
        for (const child of node.children) {
            parentOf.set(child.id, node.id);
            index(child);
        }
    };
    model.nodes.forEach(index);

    // Defensive: drop edges whose endpoints are not in the model (the server filters as well).
    const edges = model.edges.filter(e => byId.has(e.source) && byId.has(e.target));

    const graph: ElkNode = {
        id: 'root',
        layoutOptions: layoutOptions(ALGO),
        children: model.nodes.map(node => elkNode(node, sizes)),
        edges: [
            // No labels handed to ELK: they only reserve space along the edge, and the renderer draws
            // them at the edge ends itself — dropping them measurably densifies the layout.
            ...selfEdges(model.nodes),
            ...edges.map((edge, i): ElkExtendedEdge => ({
                id: `e${i}`,
                sources: [edge.source],
                targets: [edge.target]
            }))
        ]
    };

    let placed: ElkNode;
    try {
        placed = await elk.layout(graph);
    } catch (err) {
        note(`Layout failed: ${String(err)}`);
        vscodeApi?.postMessage({ type: 'log', message: `layout failed: ${String(err)}` });
        return;
    }
    if (gen !== generation) {
        return; // A newer model has arrived — discard this result.
    }
    draw(placed, edges, byId, sizes, parentOf);
    console.log('[diagram] rendered', model.nodes.length, 'nodes');
    vscodeApi?.postMessage({ type: 'log', message: `rendered ${model.nodes.length} nodes` });
    if (!userMoved) {
        fit();
    }
    applyHighlight();
}

/**
 * One ELK node. Compound nodes get an invisible *self* block — the parent's own header and rows —
 * plus layout-only edges forcing the real children below it; ELK then sizes the parent to enclose
 * everything (verified: declared parent sizes are otherwise ignored).
 */
function elkNode(node: DiagramNode, sizes: Map<string, Size>): ElkNode {
    const result: ElkNode = { id: node.id, ...sizes.get(node.id)! };
    if (node.children.length > 0) {
        result.children = [
            { id: `${node.id}#self`, ...sizes.get(node.id)! },
            ...node.children.map(child => elkNode(child, sizes))
        ];
    }
    return result;
}

/** Layout-only edges: self block above each real child of a compound node. Never drawn. */
function selfEdges(nodes: DiagramNode[]): ElkExtendedEdge[] {
    const result: ElkExtendedEdge[] = [];
    const visit = (node: DiagramNode): void => {
        node.children.forEach((child, i) => {
            result.push({ id: `${node.id}#se${i}`, sources: [`${node.id}#self`], targets: [child.id] });
            visit(child);
        });
    };
    nodes.forEach(visit);
    return result;
}

// --------------------------------------------------------------------------- drawing

const SVG_NS = 'http://www.w3.org/2000/svg';

type Attrs = Record<string, string | number | undefined>;

function el(tag: string, attrs: Attrs, ...children: (SVGElement | Text)[]): SVGElement {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
        if (value !== undefined) {
            node.setAttribute(key, String(value));
        }
    }
    node.append(...children);
    return node;
}

function svgText(content: string, attrs: Attrs): SVGElement {
    const node = el('text', attrs);
    node.textContent = content;
    return node;
}

interface Palette {
    pageBg: string;
    boxFill: string;
    boxBorder: string;
    headerColor: string;
    rowColor: string;
    stubColor: string;
    edgeColor: string;
}

function draw(
    placed: ElkNode,
    edges: DiagramModel['edges'],
    byId: Map<string, DiagramNode>,
    sizes: Map<string, Size>,
    parentOf: Map<string, string>
): void {
    const palette: Palette = {
        pageBg: css('--vscode-editor-background', '#ffffff'),
        boxFill: css('--vscode-textCodeBlock-background', '#f5f5f5'),
        boxBorder: css('--vscode-panel-border', '#cccccc'),
        headerColor: css('--vscode-foreground', '#333333'),
        rowColor: css('--vscode-descriptionForeground', '#666666'),
        stubColor: css('--vscode-disabledForeground', '#999999'),
        edgeColor: css('--vscode-descriptionForeground', '#666666')
    };
    svg.querySelector('#arrow path')?.setAttribute('fill', palette.edgeColor);

    // Absolute positions: ELK reports child coordinates relative to their parent.
    const positions = drawnPositions;
    positions.clear();
    const collect = (node: ElkNode, ax: number, ay: number): void => {
        positions.set(node.id, { x: ax, y: ay });
        for (const child of node.children ?? []) {
            collect(child, ax + (child.x ?? 0), ay + (child.y ?? 0));
        }
    };
    for (const child of placed.children ?? []) {
        collect(child, child.x ?? 0, child.y ?? 0);
    }
    const placedEdges = new Map<string, ElkExtendedEdge>();
    for (const edge of placed.edges ?? []) {
        placedEdges.set(edge.id, edge);
    }
    // Drawn sizes are needed while drawing edges (straight-arrow fallback) — collect before nodes.
    const collectSizes = (node: ElkNode): void => {
        const size = sizes.get(node.id);
        drawnSizes.set(node.id, { width: node.width ?? size?.width ?? MIN_W, height: node.height ?? size?.height ?? HEADER_H });
        for (const child of node.children ?? []) {
            collectSizes(child);
        }
    };
    for (const child of placed.children ?? []) {
        collectSizes(child);
    }

    const edgeLayer = el('g', {});
    edges.forEach((edge, i) => {
        const placedEdge = placedEdges.get(`e${i}`);
        if (placedEdge === undefined) {
            return;
        }
        // ELK reports an edge's sections in the coordinate system of its common-ancestor compound,
        // not in root coordinates — shift by that ancestor's absolute position.
        const origin = positions.get(commonAncestor(edge.source, edge.target, parentOf)) ?? { x: 0, y: 0 };
        let path = placedEdge.sections
            ?.map((section: ElkEdgeSection) => {
                const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
                return points.map((p, j) => `${j === 0 ? 'M' : 'L'}${p.x + origin.x},${p.y + origin.y}`).join(' ');
            })
            .join(' ') ?? '';
        // Engines without edge routing (force, stress, box) report no sections: fall back to a
        // straight arrow between the box borders.
        let start: { x: number; y: number } | undefined;
        let end: { x: number; y: number } | undefined;
        if (path === '') {
            const from = boxCenter(edge.source, positions, drawnSizes);
            const to = boxCenter(edge.target, positions, drawnSizes);
            if (from !== undefined && to !== undefined) {
                start = borderPoint(from, to, drawnSizes.get(edge.source));
                end = borderPoint(to, from, drawnSizes.get(edge.target));
                path = `M${start.x},${start.y} L${end.x},${end.y}`;
            }
        }
        if (path !== '') {
            edgeLayer.append(el('path', {
                d: path, fill: 'none', stroke: palette.edgeColor, 'stroke-width': 1.5, 'marker-end': 'url(#arrow)',
                // Bidirectional clauses get a head at both ends; `auto-start-reverse` (see the marker
                // definition in the host HTML) orients the same marker backwards at the path start.
                'marker-start': edge.reverseLabel === undefined ? undefined : 'url(#arrow)'
            }));
        }
        // Labels come from the model, UML-style at the edge ends: the primary label near the target
        // end, and on a bidirectional edge the reverse label near the source end — stacking them in
        // the middle would lose which end each direction starts and ends at.
        const lines = edge.reverseLabel === undefined ? [edge.label] : [edge.label, edge.reverseLabel];
        let target: { x: number; y: number } | undefined;
        let source: { x: number; y: number } | undefined;
        if (start !== undefined && end !== undefined) {
            const dir = normalize(end.x - start.x, end.y - start.y);
            target = { x: end.x - dir.x * EDGE_LABEL_GAP, y: end.y - dir.y * EDGE_LABEL_GAP };
            source = lines.length > 1
                ? { x: start.x + dir.x * EDGE_LABEL_GAP, y: start.y + dir.y * EDGE_LABEL_GAP }
                : undefined;
        } else {
            const sections = placedEdge.sections ?? [];
            const atTarget = anchorNearEnd(sections, false, EDGE_LABEL_GAP);
            target = atTarget === undefined ? undefined : { x: atTarget.x + origin.x, y: atTarget.y + origin.y };
            const atSource = lines.length > 1 ? anchorNearEnd(sections, true, EDGE_LABEL_GAP) : undefined;
            source = atSource === undefined ? undefined : { x: atSource.x + origin.x, y: atSource.y + origin.y };
        }
        const drawLabel = (line: string, anchor: { x: number; y: number }): void => {
            edgeLayer.append(svgText(line, {
                x: anchor.x,
                y: anchor.y,
                'text-anchor': 'middle',
                'dominant-baseline': 'central',
                fill: palette.rowColor,
                'font-size': 12,
                'font-style': 'italic',
                'paint-order': 'stroke',
                stroke: palette.pageBg,
                'stroke-width': 4,
                'stroke-linejoin': 'round'
            }));
        };
        if (target !== undefined) {
            drawLabel(lines[0], target);
        }
        if (source !== undefined) {
            drawLabel(lines[1], source);
        }
    });

    for (const node of placed.children ?? []) {
        drawNode(node, positions, byId, sizes, palette);
    }
    // Edges last: UML package diagrams draw connectors over the container fill, otherwise an edge
    // entering a compound node would be hidden beneath it.
    viewport.append(edgeLayer);
}

function boxCenter(id: string, positions: Map<string, { x: number; y: number }>, sizes: Map<string, Size>): { x: number; y: number } | undefined {
    const pos = positions.get(id);
    const size = sizes.get(id);
    if (pos === undefined || size === undefined) {
        return undefined;
    }
    return { x: pos.x + size.width / 2, y: pos.y + size.height / 2 };
}

/** The point on the box border of `size`, on the way from `from` towards `to`. */
function borderPoint(from: { x: number; y: number }, to: { x: number; y: number }, size: Size | undefined): { x: number; y: number } {
    if (size === undefined) {
        return from;
    }
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (dx === 0 && dy === 0) {
        return from;
    }
    const tx = dx !== 0 ? size.width / 2 / Math.abs(dx) : Infinity;
    const ty = dy !== 0 ? size.height / 2 / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty, 1);
    return { x: from.x + dx * t, y: from.y + dy * t };
}

function normalize(dx: number, dy: number): { x: number; y: number } {
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
}

/**
 * A point `distance` px back from one end of an edge path, in the path's own coordinate frame.
 * `fromStart` anchors at the source end, otherwise at the target end.
 */
function anchorNearEnd(
    sections: ElkEdgeSection[],
    fromStart: boolean,
    distance: number
): { x: number; y: number } | undefined {
    const points: { x: number; y: number }[] = [];
    for (const section of sections) {
        if (points.length === 0) {
            points.push(section.startPoint);
        }
        points.push(...(section.bendPoints ?? []), section.endPoint);
    }
    const end = fromStart ? points[0] : points[points.length - 1];
    const next = fromStart ? points[1] : points[points.length - 2];
    if (end === undefined || next === undefined) {
        return undefined; // No direction to walk back along.
    }
    const dx = next.x - end.x;
    const dy = next.y - end.y;
    const length = Math.hypot(dx, dy);
    if (length < 1) {
        return undefined;
    }
    const t = Math.min(1, distance / length);
    return { x: end.x + dx * t, y: end.y + dy * t };
}

/** The deepest node containing both endpoints (ELK's edge coordinate frame). */
function commonAncestor(a: string, b: string, parentOf: Map<string, string>): string {
    const chain = (id: string): string[] => {
        const out = [id];
        while (parentOf.has(out[0])) {
            out.unshift(parentOf.get(out[0])!);
        }
        return out;
    };
    const ca = chain(a);
    const cb = chain(b);
    // '' stands for the virtual root: endpoints in disjoint subtrees share no compound, and
    // ELK then reports their sections in root coordinates (no offset).
    let lca = '';
    for (let i = 0; i < Math.min(ca.length, cb.length); i += 1) {
        if (ca[i] !== cb[i]) {
            break;
        }
        lca = ca[i];
    }
    return lca;
}

function drawNode(
    placed: ElkNode,
    positions: Map<string, { x: number; y: number }>,
    byId: Map<string, DiagramNode>,
    sizes: Map<string, Size>,
    palette: Palette
): void {
    if (placed.id.endsWith('#self')) {
        return; // Layout-only: the parent's own content is drawn with the parent.
    }
    const modelNode = byId.get(placed.id);
    // ELK's output size is authoritative: leaves keep their declared size, compound nodes are
    // grown to enclose their self block and children. The content size is only a fallback.
    const content = sizes.get(placed.id);
    const size = {
        width: placed.width ?? content?.width ?? MIN_W,
        height: placed.height ?? content?.height ?? HEADER_H
    };
    const pos = positions.get(placed.id) ?? { x: placed.x ?? 0, y: placed.y ?? 0 };
    const stub = modelNode?.stub === true;
    const border = stub ? palette.stubColor : palette.boxBorder;
    drawnSizes.set(placed.id, size);

    const group = el('g', {});
    if (modelNode?.uri !== undefined) {
        // D9: boxes navigate to their declaration; unresolved stubs have no file to open.
        // The navigation target rides on the group; resolution happens at pointerup (see below).
        group.classList.add('node');
        (group as unknown as { nav?: { uri: string; range?: DiagramRange } }).nav = {
            uri: modelNode.uri,
            range: modelNode.range
        };
    }
    group.append(el('rect', {
        x: pos.x, y: pos.y, width: size.width, height: size.height, rx: 6,
        fill: palette.boxFill, stroke: border, 'stroke-width': stub ? 1 : 1.25,
        'stroke-dasharray': stub ? '5,4' : undefined
    }));
    nodeGroups.set(placed.id, group);
    if (modelNode !== undefined) {
        const head = headerHeight(modelNode);
        const flags = modelNode.flags ?? [];
        if (flags.length > 0) {
            group.append(svgText(flags.join(' '), {
                x: pos.x + size.width / 2, y: pos.y + FLAGS_H / 2,
                'text-anchor': 'middle', 'dominant-baseline': 'central',
                fill: stub ? palette.stubColor : palette.headerColor, 'font-size': 12, 'font-style': 'italic'
            }));
        }
        // Main header line: bold concept, plain name — tspans keep mixed weights in one centered line.
        const main = el('text', {
            x: pos.x + size.width / 2, y: pos.y + (flags.length > 0 ? FLAGS_H : 0) + HEADER_H / 2,
            'text-anchor': 'middle', 'dominant-baseline': 'central',
            fill: stub ? palette.stubColor : palette.headerColor, 'font-size': 12
        });
        if (modelNode.concept !== undefined) {
            main.append(el('tspan', { 'font-weight': 600 }, document.createTextNode(modelNode.concept)));
        }
        if (modelNode.name !== undefined) {
            main.append(el('tspan', {}, document.createTextNode(
                modelNode.concept !== undefined ? ` ${modelNode.name}` : modelNode.name
            )));
        }
        group.append(main);
        if (modelNode.rows.length > 0) {
            group.append(el('line', {
                x1: pos.x, y1: pos.y + head, x2: pos.x + size.width, y2: pos.y + head,
                stroke: border, 'stroke-width': 1
            }));
            modelNode.rows.forEach((row, i) => {
                group.append(svgText(row, {
                    x: pos.x + PAD_X, y: pos.y + head + (i + 0.5) * ROW_H + 2,
                    'text-anchor': 'start', 'dominant-baseline': 'central',
                    fill: palette.rowColor, 'font-size': 12
                }));
            });
        }
    }
    // Append before recursing: children must paint on top of their parent's box.
    viewport.append(group);
    for (const child of placed.children ?? []) {
        drawNode(child, positions, byId, sizes, palette);
    }
}

// --------------------------------------------------------------------------- view

function applyView(): void {
    viewport.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
}

/** Fit all content into the viewport (used until the user pans or zooms). */
function fit(): void {
    const bounds = viewport.getBBox();
    const vw = svg.clientWidth || 800;
    const vh = svg.clientHeight || 600;
    if (bounds.width <= 0 || bounds.height <= 0) {
        return;
    }
    const k = Math.min(vw / bounds.width, vh / bounds.height, 1.5) * 0.92;
    view.k = k;
    view.x = (vw - bounds.width * k) / 2 - bounds.x * k;
    view.y = (vh - bounds.height * k) / 2 - bounds.y * k;
    applyView();
}

svg.addEventListener('wheel', (event: WheelEvent) => {
    event.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k * factor));
    // Keep the world point under the cursor fixed.
    view.x = mx - ((mx - view.x) / view.k) * k;
    view.y = my - ((my - view.y) / view.k) * k;
    view.k = k;
    userMoved = true;
    applyView();
}, { passive: false });

const pointers = new Map<number, { x: number; y: number }>();
let pan: { x: number; y: number } | undefined;
let panStart: { x: number; y: number } | undefined;
/** Two-finger pinch state: scale factor and finger distance at the last move. */
let pinch: { dist: number; k: number } | undefined;
/** True while a pointer drag is in progress — suppresses the click that would end it. */
let dragged = false;
svg.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0) {
        return;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
        pan = { x: event.clientX, y: event.clientY };
        panStart = { x: event.clientX, y: event.clientY };
        dragged = false;
        svg.classList.add('panning');
    } else if (pointers.size === 2) {
        // A second finger starts a pinch: panning stops, zooming becomes relative to the gesture.
        // Capture both pointers so the gesture survives fingers leaving the svg. A plain click
        // stays uncaptured: capturing on pointerdown would retarget the derived click event to
        // the svg and the box groups would never see it.
        for (const id of pointers.keys()) {
            svg.setPointerCapture(id);
        }
        pan = undefined;
        svg.classList.remove('panning');
        const [first, second] = [...pointers.values()];
        pinch = { dist: Math.hypot(first.x - second.x, first.y - second.y), k: view.k };
    }
});
svg.addEventListener('pointermove', (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) {
        return;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2 && pinch !== undefined) {
        const [first, second] = [...pointers.values()];
        const dist = Math.hypot(first.x - second.x, first.y - second.y);
        if (pinch.dist > 0 && dist > 0) {
            const rect = svg.getBoundingClientRect();
            // Keep the world point under the finger midpoint fixed while scaling.
            const mx = (first.x + second.x) / 2 - rect.left;
            const my = (first.y + second.y) / 2 - rect.top;
            const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.k * (dist / pinch.dist)));
            view.x = mx - ((mx - view.x) / view.k) * k;
            view.y = my - ((my - view.y) / view.k) * k;
            view.k = k;
            pinch.dist = dist;
            pinch.k = k;
            dragged = true;
            userMoved = true;
            applyView();
        }
    } else if (pan !== undefined) {
        if (panStart !== undefined && Math.hypot(event.clientX - panStart.x, event.clientY - panStart.y) > 4) {
            if (!dragged) {
                // Capture only once a real drag starts, for the same reason as above.
                svg.setPointerCapture(event.pointerId);
            }
            dragged = true;
        }
        view.x += event.clientX - pan.x;
        view.y += event.clientY - pan.y;
        pan = { x: event.clientX, y: event.clientY };
        userMoved = true;
        applyView();
    }
});
const endPan = (event?: PointerEvent): void => {
    if (event !== undefined) {
        pointers.delete(event.pointerId);
    }
    if (pointers.size < 2) {
        pinch = undefined;
    }
    if (pointers.size === 1) {
        // One finger left after a pinch: continue panning from it, without a jump.
        const [only] = [...pointers.values()];
        pan = { x: only.x, y: only.y };
        panStart = { x: only.x, y: only.y };
    } else if (pointers.size === 0) {
        pan = undefined;
        panStart = undefined;
        svg.classList.remove('panning');
    }
};
svg.addEventListener('pointerup', endPan);
svg.addEventListener('pointercancel', endPan);

// Navigation: the derived click event can be retargeted away from the box by pointer-event
// quirks (capture), so a plain click is resolved from the hit at pointerup time instead.
svg.addEventListener('pointerup', (event: PointerEvent) => {
    if (dragged || event.button !== 0) {
        return;
    }
    const box = document.elementFromPoint(event.clientX, event.clientY)
        ?.closest('.node') as unknown as { nav?: { uri: string; range?: DiagramRange } } | undefined;
    if (box?.nav !== undefined) {
        vscodeApi?.postMessage({ type: 'navigate', uri: box.nav.uri, range: box.nav.range });
    }
});

window.addEventListener('resize', () => {
    if (!userMoved) {
        fit();
    }
});

// --------------------------------------------------------------------------- highlight (text → diagram)

/** Model nodes of the current frame, for range-based highlight lookup. */
const modelById = new Map<string, DiagramNode>();
/** Drawn groups per node id, for restyling the highlighted box. */
const nodeGroups = new Map<string, SVGElement>();
/** Absolute box positions and drawn sizes of the current frame, for scrolling highlights into view. */
const drawnPositions = new Map<string, { x: number; y: number }>();
const drawnSizes = new Map<string, Size>();
/** Cursor position to highlight; kept until a render can apply it. */
let pendingHighlight: { line: number; character: number } | undefined;
let highlighted: SVGElement | undefined;

/**
 * Highlight the innermost box whose declaration contains the cursor and scroll it into view when it
 * is off screen. The extension host sends the position on every selection change.
 */
function applyHighlight(): void {
    if (highlighted !== undefined || pendingHighlight === undefined) {
        return;
    }
    const at = pendingHighlight;
    let best: { id: string; span: number } | undefined;
    for (const [id, node] of modelById) {
        if (node.range === undefined || !containsRange(node.range, at)) {
            continue;
        }
        const span = (node.range.end.line - node.range.start.line + 1) * 100000
            + (node.range.end.character - node.range.start.character);
        if (best === undefined || span < best.span) {
            best = { id, span };
        }
    }
    if (best === undefined) {
        return;
    }
    const group = nodeGroups.get(best.id);
    if (group === undefined) {
        return;
    }
    highlighted = group;
    const rect = group.querySelector('rect');
    rect?.setAttribute('stroke', css('--vscode-focusBorder', '#007fd4'));
    rect?.setAttribute('stroke-width', '2');
    scrollIntoView(best.id);
}

function containsRange(range: DiagramRange, at: { line: number; character: number }): boolean {
    if (at.line < range.start.line || at.line > range.end.line) {
        return false;
    }
    if (at.line === range.start.line && at.character < range.start.character) {
        return false;
    }
    return !(at.line === range.end.line && at.character > range.end.character);
}

/** Centers the box in the viewport — but only when it is not fully visible already. */
function scrollIntoView(id: string): void {
    const pos = drawnPositions.get(id);
    const size = drawnSizes.get(id);
    if (pos === undefined || size === undefined) {
        return;
    }
    const vw = svg.clientWidth || 800;
    const vh = svg.clientHeight || 600;
    const sx = pos.x * view.k + view.x;
    const sy = pos.y * view.k + view.y;
    if (sx >= 0 && sy >= 0 && sx + size.width * view.k <= vw && sy + size.height * view.k <= vh) {
        return;
    }
    view.x = vw / 2 - (pos.x + size.width / 2) * view.k;
    view.y = vh / 2 - (pos.y + size.height / 2) * view.k;
    userMoved = true;
    applyView();
}

// --------------------------------------------------------------------------- helpers

function readFont(): void {
    const styles = getComputedStyle(document.documentElement);
    const family = styles.getPropertyValue('--vscode-editor-font-family').trim() || 'monospace';
    const size = Number.parseInt(styles.getPropertyValue('--vscode-editor-font-size'), 10) || 12;
    font = `${size}px ${family}`;
}

function css(name: string, fallback: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function note(message: string): void {
    emptyNote.textContent = message;
    emptyNote.hidden = false;
    collapsedNote.hidden = true;
}