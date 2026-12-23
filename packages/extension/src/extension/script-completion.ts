import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { CompletionItem as CreteCompletionItem, CompletionsResult } from 'crete-language';

/**
 * Wire format of the `crete/completions` request (kept local so the client bundle does not pull in
 * the whole language library; the server defines the matching constant in crete-completion.ts).
 */
const CRETE_COMPLETIONS_METHOD = 'crete/completions';

const KINDS: Record<CreteCompletionItem['kind'], vscode.CompletionItemKind> = {
    property: vscode.CompletionItemKind.Property,
    method: vscode.CompletionItemKind.Method,
    variable: vscode.CompletionItemKind.Variable,
    keyword: vscode.CompletionItemKind.Keyword,
    module: vscode.CompletionItemKind.Module
};

/**
 * Completion inside `{{ … }}` script bodies of `.crete` files — the second consumer of the
 * evaluate console's completion engine. The server decides whether the position sits inside a
 * script literal (and what `self` means there); this provider only relays the question and maps
 * the reply onto VS Code's native suggest widget.
 */
export function registerScriptCompletion(context: vscode.ExtensionContext, client: LanguageClient): void {
    context.subscriptions.push(vscode.languages.registerCompletionItemProvider(
        { language: 'crete' },
        {
            async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.CompletionItem[]> {
                try {
                    const result = await client.sendRequest<CompletionsResult>(CRETE_COMPLETIONS_METHOD, {
                        textDocument: { uri: document.uri.toString() },
                        position: { line: position.line, character: position.character }
                    });
                    return (result.items ?? []).map(item => {
                        const completion = new vscode.CompletionItem(item.label, KINDS[item.kind] ?? vscode.CompletionItemKind.Property);
                        if (item.detail !== undefined) {
                            completion.detail = item.detail;
                        }
                        return completion;
                    });
                } catch {
                    // Completion must never surface failures while the user types.
                    return [];
                }
            }
        },
        '.'
    ));
}