import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import type { LanguageClient } from 'vscode-languageclient/node';
import { flattenConsoleEntry, flattenInspect, type CompletionsResult, type ContextResult, type EvaluateParams, type EvaluateResult } from 'crete-language';

/**
 * Wire format of the `crete/evaluate` and `crete/context` requests (kept local so the client bundle does
 * not pull in the whole language library; the server defines the matching constants in crete-evaluate.ts).
 */
const CRETE_EVALUATE_METHOD = 'crete/evaluate';
const CRETE_CONTEXT_METHOD = 'crete/context';
const CRETE_COMPLETIONS_METHOD = 'crete/completions';

/** Message length cap for the transient result popup; the channel keeps everything. */
const MESSAGE_LIMIT = 160;

/**
 * The evaluate console: right-click → *Crete: Evaluate…* binds the artifact under the cursor as
 * `self` and opens a browser-console-style webview. Scripts run in the language server against the
 * semantic adapter; results and `console.*` output land in the console and in the Crete output
 * channel. The context (document + position) is captured when the command fires, so moving the
 * editor afterwards does not change what `self` refers to.
 */
export class CreteEvaluateManager implements vscode.Disposable {
    private panel: vscode.WebviewPanel | undefined;
    private context: { uri: string; position: vscode.Position } | undefined;
    /** The context path last announced to this panel — re-announcing the same one would spam the transcript. */
    private announcedPath: string | undefined;

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly client: LanguageClient,
        private readonly output: vscode.OutputChannel
    ) {}

    register(context: vscode.ExtensionContext): void {
        context.subscriptions.push(
            vscode.commands.registerCommand('crete.evaluate', () => this.evaluateAtCursor()),
            this
        );
    }

    dispose(): void {
        this.panel?.dispose();
    }

    /** Right-click → Evaluate: capture the artifact context and show (or re-focus) the console. */
    private evaluateAtCursor(): void {
        const editor = vscode.window.activeTextEditor;
        if (editor === undefined || editor.document.languageId !== 'crete') {
            void vscode.window.showInformationMessage('Open a Crete file to evaluate an expression.');
            return;
        }
        this.context = { uri: editor.document.uri.toString(), position: editor.selection.active };
        const label = this.pathLabel(this.context);
        const existing = this.panel !== undefined;
        const panel = this.showPanel();
        panel.title = `Evaluate — ${label}`;
        // A fresh webview has no listener yet (postMessage before the script loads is lost): its
        // `ready` handshake triggers the announcement. A reused panel keeps its script alive
        // (retainContextWhenHidden), so the new context can be posted straight away.
        if (existing) {
            void this.announceContext();
        }
    }

    private showPanel(): vscode.WebviewPanel {
        if (this.panel !== undefined) {
            this.panel.reveal(vscode.ViewColumn.Beside, true);
            return this.panel;
        }
        // A new panel starts with an empty transcript — the context line must be announced again,
        // even if the previous panel had announced the same path.
        this.announcedPath = undefined;
        const panel = vscode.window.createWebviewPanel('creteEvaluate', 'Crete Evaluate', vscode.ViewColumn.Beside, {
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'out')]
        });
        panel.webview.html = this.html(panel);
        panel.webview.onDidReceiveMessage(message => this.onMessage(message));
        panel.onDidDispose(() => {
            if (this.panel === panel) {
                this.panel = undefined;
            }
        });
        this.panel = panel;
        return panel;
    }

    /**
     * Announce the current context in the console: `changed context to <file>#<fqn>` — on open and
     * whenever a re-invocation bound a different artifact. The path is resolved through the language
     * server; if that fails (no artifact, server hiccup) the file:line:col label stands in.
     */
    private async announceContext(): Promise<void> {
        const ctx = this.context;
        if (ctx === undefined) return;
        const path = await this.resolvePath(ctx);
        if (path === this.announcedPath) return;
        this.announcedPath = path;
        this.output.appendLine(`[evaluate] context: ${path}`);
        await this.panel?.webview.postMessage({ type: 'context', path });
    }

    private async resolvePath(ctx: { uri: string; position: vscode.Position }): Promise<string> {
        const fallback = this.pathLabel(ctx);
        try {
            const result = await this.client.sendRequest<ContextResult>(CRETE_CONTEXT_METHOD, {
                textDocument: { uri: ctx.uri },
                position: { line: ctx.position.line, character: ctx.position.character }
            });
            if (result.fqn === undefined) return fallback;
            return `${vscode.workspace.asRelativePath(ctx.uri, false)}#${result.fqn}`;
        } catch {
            return fallback;
        }
    }

    // ---- evaluation ---------------------------------------------------------------------------------

    private async onMessage(message: unknown): Promise<void> {
        const msg = message as { type?: string; expression?: string; prefix?: string; id?: number } | undefined;
        if (msg?.type === 'ready') {
            // The webview script just loaded: hand it the context line for the (possibly fresh) transcript.
            await this.announceContext();
            return;
        }
        if (msg?.type === 'complete' && typeof msg.prefix === 'string') {
            // The console's input asks for completions of the dotted word being typed. The request
            // carries the id the webview tagged it with, so a late reply to a superseded keystroke
            // is ignored there instead of flashing stale suggestions.
            const id = typeof msg.id === 'number' ? msg.id : 0;
            await this.sendCompletions(id, msg.prefix);
            return;
        }
        if (msg?.type !== 'evaluate' || typeof msg.expression !== 'string') {
            return;
        }
        if (this.context === undefined) {
            void vscode.window.showErrorMessage('Crete evaluate: right-click in a Crete file first — no artifact is bound.');
            return;
        }
        const params: EvaluateParams = {
            textDocument: { uri: this.context.uri },
            position: { line: this.context.position.line, character: this.context.position.character },
            expression: msg.expression
        };
        this.output.appendLine(`[evaluate] ${this.pathLabel(this.context)}`);
        this.output.appendLine(msg.expression.split('\n').map(text => `> ${text}`).join('\n'));
        try {
            const result = await this.client.sendRequest<EvaluateResult>(CRETE_EVALUATE_METHOD, params);
            this.panel?.webview.postMessage({ type: 'result', result });
            for (const entry of result.logs) {
                this.output.appendLine(`  ${flattenConsoleEntry(entry)}`);
            }
            if (result.error !== undefined) {
                this.output.appendLine(`  Error: ${result.error}`);
                void vscode.window.showErrorMessage(`Crete: ${result.error}`);
            } else {
                const text = flattenInspect(result.result);
                this.output.appendLine(`  => ${text}`);
                void vscode.window.showInformationMessage(`Crete: ${truncate(text, MESSAGE_LIMIT)}`);
            }
        } catch (err) {
            const text = err instanceof Error ? err.message : String(err);
            this.output.appendLine(`  Error: ${text}`);
            this.panel?.webview.postMessage({ type: 'error', message: text });
            void vscode.window.showErrorMessage(`Crete evaluate failed: ${text}`);
        }
    }

    /**
     * Relay one completion request to the language server: the captured document + position give
     * the `self` context, the webview's dotted word gives the prefix. Without a captured context
     * (the command was never run against an artifact) — and on any server failure — the reply is
     * an empty list: completion must stay silent rather than surface errors while typing.
     */
    private async sendCompletions(id: number, prefix: string): Promise<void> {
        if (this.context === undefined) {
            await this.panel?.webview.postMessage({ type: 'completions', id, items: [] });
            return;
        }
        try {
            const result = await this.client.sendRequest<CompletionsResult>(CRETE_COMPLETIONS_METHOD, {
                textDocument: { uri: this.context.uri },
                position: { line: this.context.position.line, character: this.context.position.character },
                prefix
            });
            await this.panel?.webview.postMessage({ type: 'completions', id, items: result.items ?? [] });
        } catch {
            await this.panel?.webview.postMessage({ type: 'completions', id, items: [] });
        }
    }

    // ---- panel ----------------------------------------------------------------------------------------

    private html(panel: vscode.WebviewPanel): string {
        const nonce = randomBytes(16).toString('base64');
        const script = panel.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'out', 'webview', 'evaluate.js'));
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
    <style>
        html, body { height: 100%; margin: 0; }
        body {
            display: flex; flex-direction: column;
            background: var(--vscode-editor-background);
            color: var(--vscode-foreground);
            font-family: var(--vscode-font-family); font-size: 13px;
        }
        #top {
            display: flex; align-items: center; gap: 8px;
            padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border, #444);
        }
        #context { flex: 1; color: var(--vscode-descriptionForeground); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        #top button {
            background: var(--vscode-button-secondaryBackground, #3a3a3d);
            color: var(--vscode-button-secondaryForeground, #cccccc);
            border: 1px solid var(--vscode-panel-border, #444);
            border-radius: 4px; font: inherit; font-size: 11px; padding: 2px 8px; cursor: pointer;
        }
        #transcript { flex: 1; overflow-y: auto; padding: 6px 8px; font-family: var(--vscode-editor-font-family, monospace); }
        .entry { white-space: pre-wrap; word-break: break-word; padding: 1px 0; }
        .entry.context { color: var(--vscode-descriptionForeground); font-style: italic; }
        .prompt { color: var(--vscode-debugConsole-inputForeground, #569cd6); }
        .prompt-body { color: var(--vscode-foreground); }
        .marker { color: var(--vscode-descriptionForeground); }
        .error { color: var(--vscode-debugConsole-errorForeground, #f48771); }
        .console.warn { color: var(--vscode-list-warningForeground, #cca700); }
        .console.error { color: var(--vscode-debugConsole-errorForeground, #f48771); }
        .console.info, .console.debug { color: var(--vscode-descriptionForeground); }
        /* VS Code maps theme colors to CSS variables as --vscode-<path> with dots replaced by
           dashes (e.g. debugTokenExpression.string -> --vscode-debugTokenExpression-string).
           A dotted name like var(--vscode-debugTokenExpression.string) is a parse error, so the
           whole declaration — fallback included — is dropped. The debugTokenExpression family
           has no function/class slots; functions use 'value', artifacts use 'type'. */
        .v-string { color: var(--vscode-debugTokenExpression-string, #ce9178); }
        .v-number, .v-bigint { color: var(--vscode-debugTokenExpression-number, #b5cea8); }
        .v-boolean { color: var(--vscode-debugTokenExpression-boolean, #569cd6); }
        .v-nullish { color: var(--vscode-debugTokenExpression-name, #9cdcfe); }
        .v-function { color: var(--vscode-debugTokenExpression-value, #dcdcaa); font-style: italic; }
        .v-artifact { color: var(--vscode-debugTokenExpression-type, #4ec9b0); }
        /* Source tokens (input overlay and highlighted prompts). Keyword borrows the boolean token
           color — the debug theme exposes no keyword slot, and #569cd6 is the editor's keyword blue. */
        .tk-keyword { color: var(--vscode-debugTokenExpression-boolean, #569cd6); }
        .tk-string { color: var(--vscode-debugTokenExpression-string, #ce9178); }
        .tk-number { color: var(--vscode-debugTokenExpression-number, #b5cea8); }
        .tk-comment { color: var(--vscode-descriptionForeground); }
        .tk-function { color: var(--vscode-debugTokenExpression-value, #dcdcaa); }
        /* Only the arrow and the collapsed preview are clickable — a hover style on the whole
           .expandable box would underline every nested row too (they live inside it). */
        .expandable > .toggle, .expandable > .preview { cursor: pointer; }
        .expandable > .toggle:hover, .expandable > .preview:hover { text-decoration: underline; }
        .toggle { color: var(--vscode-textLink-foreground, #3794ff); font-size: 10px; margin-right: 4px; }
        .rows { margin-left: 16px; }
        .row { white-space: pre-wrap; word-break: break-word; }
        .row .key { color: var(--vscode-symbolIcon-propertyForeground, #c586c0); }
        .row.truncated { color: var(--vscode-descriptionForeground); }
        #bottom { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border-top: 1px solid var(--vscode-panel-border, #444); }
        /* Highlighted input: a transparent-text textarea layered over a <pre> backdrop that renders
           the tokenized source. Both share one box model and typography, so the caret lands exactly
           on the glyphs behind it. The hidden #mirror shares the very same box model — it measures
           the caret position for the suggest popup. */
        #editor { position: relative; background: var(--vscode-input-background); }
        #backdrop, #mirror, #input {
            margin: 0; padding: 4px 6px;
            border: 1px solid transparent;
            box-sizing: border-box;
            font-family: var(--vscode-editor-font-family, monospace); font-size: 13px; line-height: 1.45;
            white-space: pre-wrap; overflow-wrap: break-word;
        }
        #backdrop { position: absolute; inset: 0; overflow: hidden; pointer-events: none; color: var(--vscode-foreground); }
        #mirror { position: absolute; inset: 0; overflow: hidden; visibility: hidden; pointer-events: none; }
        /* Suggest popup: anchored below (or above) the caret, keyboard-driven like the browser console. */
        #suggest {
            position: absolute; z-index: 10;
            min-width: 200px; max-width: 420px; max-height: 196px; overflow-y: auto;
            background: var(--vscode-editorHoverWidget-background, var(--vscode-editor-background, #252526));
            border: 1px solid var(--vscode-editorHoverWidget-border, var(--vscode-panel-border, #454545));
            border-radius: 4px; padding: 2px 0;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.36);
            font-family: var(--vscode-editor-font-family, monospace); font-size: 12px;
        }
        .sug { display: flex; gap: 8px; align-items: baseline; padding: 2px 8px; cursor: pointer; white-space: nowrap; }
        .sug.selected { background: var(--vscode-list-activeSelectionBackground, #04395e); color: var(--vscode-list-activeSelectionForeground, #ffffff); }
        .sug-label { flex: none; }
        .sug-detail { color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; }
        .sug.selected .sug-detail { color: inherit; opacity: 0.75; }
        .sug-property { color: var(--vscode-symbolIcon-propertyForeground, #c586c0); }
        .sug-method { color: var(--vscode-debugTokenExpression-value, #dcdcaa); }
        .sug-variable { color: var(--vscode-debugTokenExpression-name, #9cdcfe); }
        .sug-keyword { color: var(--vscode-debugTokenExpression-boolean, #569cd6); }
        .sug-module { color: var(--vscode-debugTokenExpression-type, #4ec9b0); }
        #input {
            position: relative; width: 100%; min-height: 52px; resize: vertical;
            background: transparent; color: transparent; caret-color: var(--vscode-editor-foreground, #cccccc);
            border-color: var(--vscode-input-border, #3c3c3c);
        }
        #input:focus { outline: 1px solid var(--vscode-focusBorder, #007fd4); }
        #actions { display: flex; align-items: center; gap: 8px; }
        #run {
            background: var(--vscode-button-background, #0e639c); color: var(--vscode-button-foreground, #fff);
            border: none; border-radius: 4px; font: inherit; font-size: 12px; padding: 3px 12px; cursor: pointer;
        }
        #run:hover { background: var(--vscode-button-hoverBackground, #1177bb); }
        #hint { color: var(--vscode-descriptionForeground); font-size: 11px; }
    </style>
</head>
<body>
    <div id="top">
        <div id="context">self is bound to the artifact under the cursor when you invoke Crete: Evaluate…</div>
        <button id="clear" title="Clear the transcript">Clear</button>
    </div>
    <div id="transcript"></div>
    <div id="bottom">
        <div id="editor">
            <pre id="backdrop" aria-hidden="true"></pre>
            <div id="mirror" aria-hidden="true"></div>
            <textarea id="input" spellcheck="false" placeholder="Multiple statements are fine — the value of the last expression is the result. console.log prints here and to the Crete output."></textarea>
            <div id="suggest" role="listbox" aria-label="Completions" hidden></div>
        </div>
        <div id="actions">
            <button id="run">Evaluate</button>
            <span id="hint">Ctrl+Enter run — Tab accept — ↑/↓ history</span>
        </div>
    </div>
    <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }

    // ---- helpers --------------------------------------------------------------------------------------

    private pathLabel(ctx: { uri: string; position: vscode.Position }): string {
        const rel = vscode.workspace.asRelativePath(ctx.uri, false);
        const { line, character } = ctx.position;
        return `${rel}:${line + 1}:${character + 1}`;
    }
}

function truncate(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
