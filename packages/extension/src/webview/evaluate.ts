/**
 * The evaluate console — webview renderer.
 *
 * A browser-console-style transcript (prompts, colored results, `console.*` output, expandable
 * values) plus a multi-line input with JS syntax highlighting. The extension host owns the language
 * server connection and the artifact context; this script only renders what it is told (same split
 * as the diagram webview).
 *
 * Runs inside the webview iframe — no `vscode` module, plain DOM only.
 */

import { highlightJs } from './highlight.js';

/** Mirrors `InspectNode` from crete-language (kept local: the webview bundle stays dependency-free). */
interface InspectNode {
    t: 'undefined' | 'null' | 'string' | 'number' | 'boolean' | 'bigint' | 'symbol'
        | 'function' | 'array' | 'object' | 'artifact';
    v?: string;
    e?: { k: string; v: InspectNode }[];
    truncated?: boolean;
}

interface ConsoleEntry {
    level: 'log' | 'info' | 'warn' | 'error' | 'debug';
    args: InspectNode[];
}

interface EvaluateResult {
    result?: InspectNode;
    logs: ConsoleEntry[];
    error?: string;
    context?: string;
}

const vscodeApi = (globalThis as {
    acquireVsCodeApi?: () => { postMessage(message: unknown): void };
}).acquireVsCodeApi?.();

const transcript = document.getElementById('transcript') as HTMLDivElement;
const contextLine = document.getElementById('context') as HTMLDivElement;
const input = document.getElementById('input') as HTMLTextAreaElement;
const backdrop = document.getElementById('backdrop') as HTMLPreElement;
const runButton = document.getElementById('run') as HTMLButtonElement;
const clearButton = document.getElementById('clear') as HTMLButtonElement;

// ---- input overlay: a transparent textarea over the highlighted backdrop ----------------------------

/** Re-render the backdrop and realign it with the textarea (its content and scroll both move). */
function syncOverlay(): void {
    backdrop.innerHTML = highlightJs(input.value);
    backdrop.scrollTop = input.scrollTop;
    backdrop.scrollLeft = input.scrollLeft;
}

input.addEventListener('input', syncOverlay);
input.addEventListener('scroll', () => {
    backdrop.scrollTop = input.scrollTop;
    backdrop.scrollLeft = input.scrollLeft;
});

// ---- history (browser-console style: Up/Down at the edges of the input) --------------------------

const history: string[] = [];
let historyAt = 0; // one past the last entry: the "live" position

function pushHistory(expression: string): void {
    if (history[history.length - 1] !== expression) {
        history.push(expression);
    }
    historyAt = history.length;
}

function recall(delta: number): boolean {
    if (history.length === 0) return false;
    historyAt = Math.min(history.length, Math.max(0, historyAt + delta));
    input.value = historyAt === history.length ? '' : history[historyAt];
    syncOverlay();
    // Put the caret at the end of the recalled text.
    requestAnimationFrame(() => { input.selectionStart = input.selectionEnd = input.value.length; });
    return true;
}

// ---- transcript -----------------------------------------------------------------------------------

function scrollDown(): void {
    transcript.scrollTop = transcript.scrollHeight;
}

function line(className: string, text: string): HTMLDivElement {
    const div = document.createElement('div');
    div.className = `entry ${className}`;
    div.textContent = text;
    transcript.appendChild(div);
    return div;
}

function appendPrompt(expression: string): void {
    const div = document.createElement('div');
    div.className = 'entry prompt';
    // The `>` keeps the prompt color; the expression itself is tokenized (`.prompt-body` resets the
    // inherited color so only the tokens carry color, operators and identifiers stay foreground).
    div.appendChild(document.createTextNode('> '));
    const body = document.createElement('span');
    body.className = 'prompt-body';
    body.innerHTML = highlightJs(expression);
    div.appendChild(body);
    transcript.appendChild(div);
    scrollDown();
}

function appendResult(result: EvaluateResult): void {
    for (const entry of result.logs ?? []) {
        appendConsole(entry);
    }
    if (result.error !== undefined) {
        line('error', `Error: ${result.error}`);
    } else {
        const row = document.createElement('div');
        row.className = 'entry';
        const marker = document.createElement('span');
        marker.className = 'marker';
        marker.textContent = '=> ';
        row.appendChild(marker);
        row.appendChild(renderValue(result.result, { quotes: true }));
        transcript.appendChild(row);
    }
    scrollDown();
}

function appendConsole(entry: ConsoleEntry): void {
    const row = document.createElement('div');
    row.className = `entry console ${entry.level}`;
    for (const [i, arg] of (entry.args ?? []).entries()) {
        if (i > 0) row.appendChild(document.createTextNode(' '));
        row.appendChild(renderValue(arg, { quotes: false }));
    }
    transcript.appendChild(row);
    scrollDown();
}

// ---- value rendering: collapsed previews, expandable on click --------------------------------------

interface RenderOptions {
    /** Prompt results quote strings (`'foo'`); console arguments do not (`foo`). */
    quotes: boolean;
}

function preview(node: InspectNode | undefined, opts: RenderOptions): string {
    if (node === undefined) return 'undefined';
    switch (node.t) {
        case 'undefined': return 'undefined';
        case 'null': return 'null';
        case 'string': return opts.quotes ? `'${node.v ?? ''}'` : (node.v ?? '');
        case 'number':
        case 'boolean':
        case 'bigint':
        case 'symbol': return node.v ?? '';
        case 'function': return node.v ?? 'ƒ';
        case 'array': {
            const items = (node.e ?? []).map(entry => preview(entry.v, opts)).join(', ');
            return `[${items}${node.truncated ? ', …' : ''}]`;
        }
        case 'object': {
            const items = (node.e ?? []).map(entry => `${entry.k}: ${preview(entry.v, opts)}`).join(', ');
            return `{${items}${node.truncated ? ', …' : ''}}`;
        }
        case 'artifact': return node.v ?? '(unnamed artifact)';
    }
}

function colorClass(node: InspectNode | undefined): string {
    switch (node?.t) {
        case 'string': return 'v-string';
        case 'number':
        case 'bigint': return 'v-number';
        case 'boolean': return 'v-boolean';
        case 'undefined':
        case 'null': return 'v-nullish';
        case 'function': return 'v-function';
        case 'artifact': return 'v-artifact';
        default: return '';
    }
}

/**
 * Render one value. Leaves become a colored span; arrays, objects and artifacts become a collapsed
 * preview that expands (building its rows lazily) on click — the browser-console interaction.
 */
function renderValue(node: InspectNode | undefined, opts: RenderOptions): HTMLElement {
    if (node === undefined) {
        const span = document.createElement('span');
        span.className = 'v-nullish';
        span.textContent = 'undefined';
        return span;
    }
    const expandable = node.t === 'array' || node.t === 'object' || node.t === 'artifact';
    if (!expandable) {
        const span = document.createElement('span');
        span.className = colorClass(node);
        span.textContent = preview(node, opts);
        return span;
    }
    const box = document.createElement('span');
    box.className = 'expandable';
    const toggle = document.createElement('span');
    toggle.className = 'toggle';
    toggle.textContent = '▶';
    const previewSpan = document.createElement('span');
    previewSpan.className = `preview ${colorClass(node)}`;
    previewSpan.textContent = preview(node, opts);
    const rows = document.createElement('div');
    rows.className = 'rows';
    rows.hidden = true;
    box.append(toggle, previewSpan, rows);
    let built = false;
    // The click belongs to *this* value alone: the listener sits on the arrow and the preview — not
    // on `box`, which also contains the child rows — and stops propagation, so clicking a nested
    // arrow no longer toggles the ancestors on the way up.
    const onClick = (event: MouseEvent): void => {
        event.stopPropagation();
        if (!built) {
            built = true;
            for (const entry of node.e ?? []) {
                const row = document.createElement('div');
                row.className = 'row';
                const key = document.createElement('span');
                key.className = 'key';
                key.textContent = node.t === 'array' ? entry.k : `${entry.k}: `;
                row.append(key, renderValue(entry.v, opts));
                rows.appendChild(row);
            }
            if (node.truncated) {
                const more = document.createElement('div');
                more.className = 'row truncated';
                more.textContent = '…';
                rows.appendChild(more);
            }
        }
        rows.hidden = !rows.hidden;
        toggle.textContent = rows.hidden ? '▶' : '▼';
    };
    toggle.addEventListener('click', onClick);
    previewSpan.addEventListener('click', onClick);
    return box;
}

// ---- wiring -----------------------------------------------------------------------------------------

function send(): void {
    const expression = input.value.trim();
    if (expression === '') return;
    pushHistory(expression);
    appendPrompt(expression);
    input.value = '';
    syncOverlay();
    vscodeApi?.postMessage({ type: 'evaluate', expression });
}

runButton.addEventListener('click', send);
clearButton.addEventListener('click', () => { transcript.textContent = ''; });

input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        send();
        return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    // Console-style recall, but only at the edges of a multi-line input — inside the text the
    // arrows keep moving the caret.
    const atEdge = event.key === 'ArrowUp'
        ? input.selectionStart === 0
        : input.selectionStart === input.value.length;
    if (!atEdge) return;
    if (recall(event.key === 'ArrowUp' ? -1 : 1)) {
        event.preventDefault();
    }
});

window.addEventListener('message', event => {
    const message = event.data as { type?: string; path?: string; result?: EvaluateResult; message?: string } | undefined;
    if (message?.type === 'context') {
        const path = message.path ?? '';
        contextLine.textContent = path;
        // A context marker in the transcript, browser-console style: it announces what `self` is
        // bound to now — on open and whenever a re-invocation pointed at another artifact.
        line('context', `changed context to ${path}`);
        scrollDown();
    } else if (message?.type === 'result' && message.result !== undefined) {
        appendResult(message.result);
    } else if (message?.type === 'error') {
        line('error', `Error: ${message.message ?? 'unknown error'}`);
        scrollDown();
    }
});

// Handshake: the extension host may have posted the context before this script existed — ask for it.
vscodeApi?.postMessage({ type: 'ready' });

input.focus();
