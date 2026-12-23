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

import { escapeHtml, highlightJs } from './highlight.js';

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

/** Mirrors `CompletionItem` from crete-language (kept local: the webview bundle stays dependency-free). */
interface CompletionItem {
    label: string;
    kind: 'property' | 'method' | 'variable' | 'keyword' | 'module';
    detail?: string;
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
const editorBox = document.getElementById('editor') as HTMLDivElement;
const suggest = document.getElementById('suggest') as HTMLDivElement;
const mirror = document.getElementById('mirror') as HTMLDivElement;

// ---- input overlay: a transparent textarea over the highlighted backdrop ----------------------------

/** Re-render the backdrop and realign it with the textarea (its content and scroll both move). */
function syncOverlay(): void {
    backdrop.innerHTML = highlightJs(input.value);
    backdrop.scrollTop = input.scrollTop;
    backdrop.scrollLeft = input.scrollLeft;
}

input.addEventListener('input', () => {
    syncOverlay();
    scheduleCompletion();
});
input.addEventListener('scroll', () => {
    backdrop.scrollTop = input.scrollTop;
    backdrop.scrollLeft = input.scrollLeft;
    // The caret scrolls with the text; the popup anchored to it follows.
    if (suggestOpen) placeSuggestions();
});
// Clicking anywhere else in the panel dismisses the popup; suggestion rows prevent the blur
// themselves (mousedown), so accepting never races this.
input.addEventListener('blur', () => hideSuggestions());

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

// ---- completion popup -------------------------------------------------------------------------------
//
// The extension host answers every request with the Crete completion engine (see crete-completion.ts
// in the language package), so `self.*` here means exactly what it means inside a `{{ … }}` body.
// The webview only detects the dotted word at the caret, renders the reply, and drives the keys.

let suggestItems: CompletionItem[] = [];
let suggestSelected = 0;
let suggestOpen = false;
/** Tags completion requests; a reply carrying an older id is a late answer to a superseded keystroke. */
let completionId = 0;
let completionTimer: ReturnType<typeof setTimeout> | undefined;

const COMPLETION_DEBOUNCE_MS = 80;

/** The dotted word ending at the caret (`self.children.st`), or '' when other text precedes it. */
function dottedTokenBeforeCaret(): string {
    const text = input.value.slice(0, input.selectionStart);
    let start = text.length;
    while (start > 0 && /[\w$.]/.test(text[start - 1])) start--;
    return text.slice(start);
}

function scheduleCompletion(): void {
    clearTimeout(completionTimer);
    if (dottedTokenBeforeCaret() === '') {
        hideSuggestions();
        return;
    }
    completionTimer = setTimeout(() => {
        const token = dottedTokenBeforeCaret();
        if (token === '') return;
        vscodeApi?.postMessage({ type: 'complete', id: ++completionId, prefix: token });
    }, COMPLETION_DEBOUNCE_MS);
}

function showSuggestions(items: CompletionItem[]): void {
    if (items.length === 0) {
        hideSuggestions();
        return;
    }
    suggestItems = items;
    suggestSelected = 0;
    renderSuggestions();
    suggest.hidden = false;
    suggestOpen = true;
    placeSuggestions();
    scrollSelectedIntoView();
}

function hideSuggestions(): void {
    // Bump the id so a reply still in flight is ignored instead of reopening the popup.
    completionId++;
    clearTimeout(completionTimer);
    suggestOpen = false;
    suggestItems = [];
    suggestSelected = 0;
    suggest.hidden = true;
    suggest.textContent = '';
}

function renderSuggestions(): void {
    suggest.textContent = '';
    suggestItems.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = `sug${index === suggestSelected ? ' selected' : ''}`;
        row.setAttribute('role', 'option');
        const label = document.createElement('span');
        label.className = `sug-label sug-${item.kind}`;
        label.textContent = item.label;
        row.appendChild(label);
        if (item.detail !== undefined) {
            const detail = document.createElement('span');
            detail.className = 'sug-detail';
            detail.textContent = item.detail;
            row.appendChild(detail);
        }
        // mousedown, not click: it fires before the textarea would lose the selection on blur.
        row.addEventListener('mousedown', event => {
            event.preventDefault();
            acceptSuggestion(index);
        });
        row.addEventListener('mouseenter', () => {
            if (suggestSelected === index) return;
            suggestSelected = index;
            updateSelection();
        });
        suggest.appendChild(row);
    });
}

function updateSelection(): void {
    Array.from(suggest.children).forEach((row, index) => {
        row.classList.toggle('selected', index === suggestSelected);
    });
}

function scrollSelectedIntoView(): void {
    (suggest.children[suggestSelected] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
}

function moveSelection(delta: number): void {
    if (suggestItems.length === 0) return;
    suggestSelected = (suggestSelected + delta + suggestItems.length) % suggestItems.length;
    updateSelection();
    scrollSelectedIntoView();
}

/**
 * Replace the word at the caret with the accepted item — the browser-console acceptance. Only the
 * segment after the last dot goes: accepting `concept` in `self.con` yields `self.concept`, and in
 * `self.children.` it yields `self.children.state` — the path the suggestion was computed for stays.
 */
function acceptSuggestion(index: number): void {
    const item = suggestItems[index];
    if (item === undefined) return;
    const text = input.value;
    const caret = input.selectionStart;
    let start = caret;
    while (start > 0 && /[\w$]/.test(text[start - 1])) start--;
    input.value = text.slice(0, start) + item.label + text.slice(caret);
    input.selectionStart = input.selectionEnd = start + item.label.length;
    hideSuggestions();
    syncOverlay();
    input.focus();
}

/**
 * Anchor the popup below the caret — above it when it would fall off the bottom of the webview
 * (the input sits at the panel's bottom, so that is the common case: the popup then floats over
 * the transcript, the browser-console way). The hidden mirror renders the text before the caret
 * with the input's exact box model, so the marker's offsets are the caret's position within
 * `#editor`, minus the textarea's scroll (which the popup, living outside the textarea, does not share).
 */
function placeSuggestions(): void {
    mirror.innerHTML = `${escapeHtml(input.value.slice(0, input.selectionStart))}<span class="caret-mark"></span>`;
    const mark = mirror.querySelector('.caret-mark') as HTMLElement | null;
    if (mark === null) return;
    const lineHeight = parseFloat(getComputedStyle(input).lineHeight) || 19;
    const height = suggest.offsetHeight;
    const width = suggest.offsetWidth;
    const editorTop = editorBox.getBoundingClientRect().top;
    let top = mark.offsetTop - input.scrollTop + lineHeight;
    if (editorTop + top + height > window.innerHeight - 4) {
        top = mark.offsetTop - input.scrollTop - height - 2;
    }
    // Never above the webview itself; the popup may float over the transcript above the editor.
    suggest.style.top = `${Math.max(top, -editorTop + 4)}px`;
    suggest.style.left = `${Math.max(4, Math.min(mark.offsetLeft, editorBox.clientWidth - width - 4))}px`;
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
    hideSuggestions();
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
    // While the popup is open it owns the navigation keys; only with it closed do the arrows
    // recall history (browser-console precedence).
    if (suggestOpen) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            moveSelection(event.key === 'ArrowDown' ? 1 : -1);
            return;
        }
        if (event.key === 'Tab' || event.key === 'Enter') {
            event.preventDefault();
            acceptSuggestion(suggestSelected);
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            hideSuggestions();
            return;
        }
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
    const message = event.data as {
        type?: string; path?: string; result?: EvaluateResult; message?: string;
        id?: number; items?: CompletionItem[];
    } | undefined;
    if (message?.type === 'context') {
        const path = message.path ?? '';
        contextLine.textContent = path;
        // A context marker in the transcript, browser-console style: it announces what `self` is
        // bound to now — on open and whenever a re-invocation pointed at another artifact.
        line('context', `changed context to ${path}`);
        // The new context means new `self` members: suggestions for the old one are stale.
        hideSuggestions();
        scrollDown();
    } else if (message?.type === 'completions') {
        // A reply to a superseded keystroke: the newer request owns the popup.
        if (message.id !== completionId) return;
        showSuggestions(message.items ?? []);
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
