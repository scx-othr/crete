import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { DiagramModel, DiagramRange } from 'crete-language';

/**
 * Wire format of the `crete/diagram` request (kept local so the client bundle does not pull in the
 * whole language library; the server defines the matching constant in crete-diagram.ts).
 */
const CRETE_DIAGRAM_METHOD = 'crete/diagram';

/** Debounce for live diagram updates while typing (ms). */
const REFRESH_DEBOUNCE_MS = 250;

type Mode = 'text' | 'beside' | 'current';

interface Entry {
    panel: vscode.WebviewPanel;
    mode: Mode;
    debounce?: ReturnType<typeof setTimeout>;
    messageListener?: vscode.Disposable;
}

/**
 * The Crete diagram preview: a Markdown-preview-style webview with three modes — text only,
 * text + diagram (beside), diagram only (replacing the editor column). The diagram model is pulled
 * from the language server (`crete/diagram`) and refreshed live, debounced, on every change.
 */
export class CreteDiagramManager implements vscode.Disposable {
    private readonly entries = new Map<string, Entry>();

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly client: LanguageClient
    ) {}

    register(context: vscode.ExtensionContext): void {
        context.subscriptions.push(
            vscode.commands.registerCommand('crete.diagram.text', () => this.showText()),
            vscode.commands.registerCommand('crete.diagram.textAndDiagram', () => this.show('beside')),
            vscode.commands.registerCommand('crete.diagram.diagramOnly', () => this.show('current')),
            vscode.commands.registerCommand('crete.diagram.reveal', () => this.revealInDiagram()),
            vscode.window.onDidChangeActiveTextEditor(editor => this.follow(editor)),
            // Text → diagram sync: keep the open diagram highlighted at the editor cursor.
            vscode.window.onDidChangeTextEditorSelection(event => this.followSelection(event)),
            vscode.workspace.onDidChangeTextDocument(event => {
                if (event.document.languageId === 'crete') {
                    this.schedule(event.document.uri.toString());
                }
            }),
            this
        );
        void vscode.commands.executeCommand('setContext', 'creteDiagramMode', 'text');
    }

    dispose(): void {
        for (const entry of this.entries.values()) {
            entry.panel.dispose();
        }
        this.entries.clear();
    }

    // ----------------------------------------------------------------- commands

    private showText(): void {
        const uri = this.activeCreteUri();
        if (uri !== undefined) {
            this.entries.get(uri)?.panel.dispose();
        }
        this.updateContext();
    }

    private show(mode: 'beside' | 'current'): void {
        const uri = this.activeCreteUri();
        if (uri === undefined) {
            void vscode.window.showInformationMessage('Open a Crete file to use the diagram preview.');
            return;
        }
        const existing = this.entries.get(uri);
        if (existing !== undefined) {
            if (existing.mode === mode) {
                existing.panel.reveal(mode === 'beside' ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active);
                return;
            }
            existing.panel.dispose();
        }
        this.create(uri, mode);
    }

    // ----------------------------------------------------------------- lifecycle

    /** Beside panels track the active Crete editor, like the Markdown preview. */
    private follow(editor: vscode.TextEditor | undefined): void {
        const doc = editor?.document;
        if (doc !== undefined && doc.languageId === 'crete') {
            const uri = doc.uri.toString();
            const existing = this.entries.get(uri);
            if (existing === undefined || existing.mode !== 'beside') {
                const besideUri = this.findBeside();
                if (besideUri !== undefined && besideUri !== uri) {
                    this.entries.get(besideUri)?.panel.dispose();
                    this.create(uri, 'beside');
                }
            }
        }
        this.updateContext();
    }

    private schedule(uri: string): void {
        const entry = this.entries.get(uri);
        if (entry === undefined) {
            return;
        }
        if (entry.debounce !== undefined) {
            clearTimeout(entry.debounce);
        }
        entry.debounce = setTimeout(() => {
            entry.debounce = undefined;
            void this.refresh(uri);
        }, REFRESH_DEBOUNCE_MS);
    }

    // Breadcrumbs: the extension-host debug console is the only place failures are visible when
    // the webview itself stays blank; the webview logs its own breadcrumbs in main.ts.
    private log(...args: unknown[]): void {
        console.log('[diagram]', ...args);
    }

    private async refresh(uri: string): Promise<void> {
        const entry = this.entries.get(uri);
        if (entry === undefined) {
            return;
        }
        try {
            const model = await this.client.sendRequest<DiagramModel>(CRETE_DIAGRAM_METHOD, { textDocument: { uri } });
            this.log('model pushed', uri, (model?.nodes ?? []).length, 'nodes');
            entry.panel.webview.postMessage({ type: 'model', model });
        } catch (err) {
            console.error('[diagram] pull failed', String(err));
            entry.panel.webview.postMessage({ type: 'error', message: `Crete diagram: ${String(err)}` });
        }
    }

    // ----------------------------------------------------------------- panels

    private findBeside(): string | undefined {
        for (const [uri, entry] of this.entries) {
            if (entry.mode === 'beside') {
                return uri;
            }
        }
        return undefined;
    }

    private create(uri: string, mode: 'beside' | 'current'): void {
        const column = mode === 'beside'
            ? vscode.ViewColumn.Beside
            : vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active;
        const name = vscode.workspace.asRelativePath(uri, false);
        const panel = vscode.window.createWebviewPanel('creteDiagram', `${name} — Crete diagram`, column, {
            // Webviews run scripts-disabled by default; without this the iframe sandbox has no
            // allow-scripts and the renderer never executes.
            enableScripts: true,
            retainContextWhenHidden: true,
            localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'out')]
        });
        panel.webview.html = this.html(panel);
        const entry: Entry = { panel, mode };
        this.entries.set(uri, entry);
        entry.messageListener = panel.webview.onDidReceiveMessage(message => this.onWebviewMessage(message, uri));
        panel.onDidDispose(() => {
            // Identity check: a newer panel may already exist for this document.
            if (this.entries.get(uri) === entry) {
                this.entries.delete(uri);
                entry.messageListener?.dispose();
                this.updateContext();
            }
        });
        this.updateContext();
        this.onCreteUri?.(uri);
        this.log('create', uri, mode);
        void this.refresh(uri);
    }

    private html(panel: vscode.WebviewPanel): string {
        const nonce = randomBytes(16).toString('base64');
        const script = panel.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'out', 'webview', 'main.js'));
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
    <style>
        html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
        body { background: var(--vscode-editor-background); }
        #diagram { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; }
        #diagram.panning { cursor: grabbing; }
        #viewport .node { cursor: pointer; }
        #empty, #collapsed {
            position: absolute; left: 0; right: 0;
            color: var(--vscode-descriptionForeground);
            font-family: var(--vscode-font-family); font-size: 13px; text-align: center;
        }
        #empty { top: 50%; transform: translateY(-50%); }
        #collapsed { top: 8px; }
        #export { position: absolute; top: 8px; right: 8px; display: flex; gap: 6px; z-index: 4; }
        #export button {
            background: var(--vscode-button-secondaryBackground, #3a3a3d);
            color: var(--vscode-button-secondaryForeground, #cccccc);
            border: 1px solid var(--vscode-panel-border, #444444);
            border-radius: 4px; font: inherit; font-size: 11px; padding: 2px 8px; cursor: pointer;
        }
        #export button:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
    </style>
</head>
<body>
    <svg id="diagram" xmlns="http://www.w3.org/2000/svg">
        <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
        </defs>
        <g id="viewport"></g>
    </svg>
    <div id="export">
        <button id="export-svg" title="Export the diagram as an SVG file">SVG</button>
        <button id="export-png" title="Export the diagram as a PNG image">PNG</button>
    </div>
    <div id="empty" hidden></div>
    <div id="collapsed" hidden>Diagram collapsed — the model exceeds 500 artifacts.</div>
    <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }

    // ----------------------------------------------------------------- selection sync

    /** Highlights the box containing the cursor in the diagram panel of the edited document. */
    private followSelection(event: vscode.TextEditorSelectionChangeEvent): void {
        const doc = event.textEditor.document;
        if (doc.languageId !== 'crete') {
            return;
        }
        const entry = this.entries.get(doc.uri.toString());
        if (entry !== undefined) {
            this.postMessageHighlight(entry, event.selections[0]?.active);
        }
    }

    /** Opens (or creates beside) the diagram of the active file and highlights the cursor position. */
    private revealInDiagram(): void {
        const uri = this.activeCreteUri();
        if (uri === undefined) {
            void vscode.window.showInformationMessage('Open a Crete file to use the diagram preview.');
            return;
        }
        const existing = this.entries.get(uri);
        if (existing !== undefined) {
            existing.panel.reveal();
        } else {
            this.create(uri, 'beside');
        }
        const entry = this.entries.get(uri);
        if (entry !== undefined) {
            this.postMessageHighlight(entry, vscode.window.activeTextEditor?.selection.active);
        }
    }

    private postMessageHighlight(entry: Entry, position: vscode.Position | undefined): void {
        entry.panel.webview.postMessage({
            type: 'highlight',
            position: position === undefined ? undefined : { line: position.line, character: position.character }
        });
    }

    // ----------------------------------------------------------------- navigation & export

    /** D9: a box click asks us to open the declaring artifact — and its file, if imported from elsewhere. */
    private onWebviewMessage(message: unknown, uri: string): void {
        const msg = message as {
            type?: string;
            uri?: string;
            range?: DiagramRange;
            svg?: string;
            png?: string;
        } | undefined;
        if (msg?.type === 'log') {
            // The webview routes its own breadcrumbs here so the host debug console shows the
            // whole chain even when the webview stays blank.
            console.log('[diagram] webview:', String((msg as { message?: string }).message));
        } else if (msg?.type === 'navigate' && typeof msg.uri === 'string') {
            this.log('navigate', msg.uri);
            void this.openAt(vscode.Uri.parse(msg.uri), msg.range);
        } else if (msg?.type === 'export-svg' && typeof msg.svg === 'string') {
            void this.saveFile(uri, 'svg', msg.svg);
        } else if (msg?.type === 'export-png' && typeof msg.png === 'string') {
            void this.saveFile(uri, 'png', msg.png);
        }
    }

    /** The export buttons: save dialog, then write — SVG as text, PNG decoded from its data URL. */
    private async saveFile(uri: string, format: 'svg' | 'png', payload: string): Promise<void> {
        const stem = `${vscode.workspace.asRelativePath(uri, false).replace(/[\\/:*?"<>|]+/g, '_')}-diagram.${format}`;
        const folder = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file('.');
        const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.joinPath(folder, stem),
            filters: { [format.toUpperCase()]: [format] }
        });
        if (target === undefined) {
            return;
        }
        try {
            const bytes = format === 'png'
                ? Buffer.from(payload.slice(payload.indexOf(',') + 1), 'base64')
                : Buffer.from(payload, 'utf8');
            await vscode.workspace.fs.writeFile(target, bytes);
        } catch (err) {
            void vscode.window.showErrorMessage(`Crete diagram export failed: ${String(err)}`);
        }
    }

    /** Notified when a diagram becomes current, so the outline view can follow it. */
    onCreteUri: ((uri: string) => void) | undefined = undefined;

    async openAt(uri: vscode.Uri, range?: DiagramRange): Promise<void> {
        try {
            const doc = await vscode.workspace.openTextDocument(uri);
            const selection = range === undefined ? undefined : new vscode.Range(
                new vscode.Position(range.start.line, range.start.character),
                new vscode.Position(range.end.line, range.end.character)
            );
            // Reveal in the group that already shows this document; without a viewColumn the
            // document would open in the active group — the diagram's — duplicating the editor.
            const host = vscode.window.visibleTextEditors.find(
                editor => editor.document.uri.toString() === doc.uri.toString()
            );
            await vscode.window.showTextDocument(doc, { viewColumn: host?.viewColumn, selection });
            this.log('opened', uri.toString());
        } catch (err) {
            // The file may not exist (yet) — a failed navigation stays quiet on screen, loud here.
            console.error('[diagram] openAt failed', String(err));
        }
    }

    // ----------------------------------------------------------------- helpers

    private activeCreteUri(): string | undefined {
        const doc = vscode.window.activeTextEditor?.document;
        return doc !== undefined && doc.languageId === 'crete' ? doc.uri.toString() : undefined;
    }

    private updateContext(): void {
        const uri = this.activeCreteUri();
        const mode: Mode = uri === undefined ? 'text' : this.entries.get(uri)?.mode ?? 'text';
        void vscode.commands.executeCommand('setContext', 'creteDiagramMode', mode);
    }
}