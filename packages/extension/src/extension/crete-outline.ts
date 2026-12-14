import * as vscode from 'vscode';
import type { DiagramRange } from 'crete-language';

/** One outline entry: mirrors a document symbol; clicking it opens the declaration. */
interface OutlineItem {
    label: string;
    uri: string;
    range?: DiagramRange;
    children: OutlineItem[];
}

/**
 * Explorer tree view mirroring the text outline while a diagram is open. The built-in Outline pane
 * follows the focused editor, and a focused webview has none — this view fills that gap by reading
 * the language server's document symbols for the diagrammed document.
 */
export class CreteOutlineProvider implements vscode.TreeDataProvider<OutlineItem> {
    private readonly change = new vscode.EventEmitter<OutlineItem | undefined>();
    readonly onDidChangeTreeData = this.change.event;

    private root: string | undefined;
    private items: OutlineItem[] = [];
    private generation = 0;

    /** Points the view at a document; identical URIs are ignored, so focus changes stay quiet. */
    setRoot(uri: string | undefined): void {
        if (uri === this.root) {
            return;
        }
        this.root = uri;
        void this.reload();
    }

    /** Re-reads the symbols of the root document, e.g. after an edit. */
    reload(): void {
        void this.reloadSymbols();
    }

    private async reloadSymbols(): Promise<void> {
        const root = this.root;
        if (root === undefined) {
            this.items = [];
            this.change.fire(undefined);
            return;
        }
        const gen = ++this.generation;
        let symbols: vscode.DocumentSymbol[] | undefined;
        try {
            symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
                'vscode.executeDocumentSymbolProvider', vscode.Uri.parse(root));
        } catch {
            symbols = undefined; // The document may be unsaved or unparsable — an empty outline is honest.
        }
        if (gen !== this.generation) {
            return; // A newer root or reload won; drop this result.
        }
        const uri = vscode.Uri.parse(root);
        this.items = (symbols ?? []).map(symbol => this.toItem(uri, symbol));
        this.change.fire(undefined);
    }

    private toItem(uri: vscode.Uri, symbol: vscode.DocumentSymbol): OutlineItem {
        const focus = symbol.selectionRange ?? symbol.range;
        return {
            label: symbol.name,
            uri: uri.toString(),
            range: {
                start: { line: focus.start.line, character: focus.start.character },
                end: { line: focus.end.line, character: focus.end.character }
            },
            children: (symbol.children ?? []).map(child => this.toItem(uri, child))
        };
    }

    getTreeItem(item: OutlineItem): vscode.TreeItem {
        const state = item.children.length > 0
            ? vscode.TreeItemCollapsibleState.Expanded
            : vscode.TreeItemCollapsibleState.None;
        const treeItem = new vscode.TreeItem(item.label, state);
        treeItem.command = { command: 'crete.openAt', arguments: [item.uri, item.range], title: 'Open Declaration' };
        return treeItem;
    }

    getChildren(item?: OutlineItem): OutlineItem[] {
        return item?.children ?? this.items;
    }
}