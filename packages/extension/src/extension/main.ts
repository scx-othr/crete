import type { LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node';
import * as vscode from 'vscode';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';
import { registerCrete2TCommand } from './generate-command.js';
import { CreteDiagramManager } from './diagram.js';
import { CreteOutlineProvider } from './crete-outline.js';
import type { DiagramRange } from 'crete-language';

let client: LanguageClient;

/**
 * Wire format of the `crete/registerBuiltins` notification (kept local so the client bundle does not
 * pull in the whole language library; the server defines the matching constant in
 * `crete-builtin-registry.ts`).
 */
interface CreteBuiltinContribution {
    package: string;
    resource: string; // absolute file: URI string
}

const CRETE_REGISTER_BUILTINS_METHOD = 'crete/registerBuiltins';

/**
 * Collect every installed extension's `contributes.creteBuiltins` entries, resolving each `resource`
 * to an absolute `file:` URI against that extension's install folder. This is the EMF-style registry:
 * any extension can contribute Crete packages that become importable without a file path.
 */
function collectBuiltins(): CreteBuiltinContribution[] {
    const result: CreteBuiltinContribution[] = [];
    for (const ext of vscode.extensions.all) {
        const contributed: unknown = ext.packageJSON?.contributes?.creteBuiltins;
        if (!Array.isArray(contributed)) continue;
        for (const entry of contributed) {
            const pkg = (entry as CreteBuiltinContribution)?.package;
            const resource = (entry as CreteBuiltinContribution)?.resource;
            if (typeof pkg === 'string' && typeof resource === 'string') {
                result.push({ package: pkg, resource: pathToFileURL(path.join(ext.extensionPath, resource)).toString() });
            }
        }
    }
    return result;
}

// This function is called when the extension is activated.
export async function activate(context: vscode.ExtensionContext): Promise<void> {
    // Register the transformation action first: it needs no language server, and doing it before the
    // server starts means a right-click answers even while (or if) the server is having a bad day.
    registerCrete2TCommand(context);
    client = await startLanguageClient(context);
    // Push the built-in registry once the server is up. (Existing documents are not force-revalidated;
    // the kernel ships with this extension so it is registered before files typically settle.)
    const builtins = collectBuiltins();
    if (builtins.length > 0) {
        client.sendNotification(CRETE_REGISTER_BUILTINS_METHOD, builtins);
    }
    // Diagram preview: text / text + diagram / diagram only, live-updating from the language server.
    const manager = new CreteDiagramManager(context.extensionUri, client);
    manager.register(context);

    // Outline mirror for diagram mode: the built-in Outline pane follows the focused editor, which
    // a webview never is; this tree view reads the server's document symbols instead.
    const outline = new CreteOutlineProvider();
    manager.onCreteUri = uri => outline.setRoot(uri);
    const activeCrete = vscode.window.activeTextEditor?.document;
    if (activeCrete !== undefined && activeCrete.languageId === 'crete') {
        outline.setRoot(activeCrete.uri.toString());
    }
    let outlineDebounce: NodeJS.Timeout | undefined;
    context.subscriptions.push(
        vscode.window.createTreeView('creteOutline', { treeDataProvider: outline }),
        vscode.window.onDidChangeActiveTextEditor(editor => {
            const doc = editor?.document;
            if (doc !== undefined && doc.languageId === 'crete') {
                outline.setRoot(doc.uri.toString());
            }
        }),
        vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document.languageId !== 'crete') {
                return;
            }
            if (outlineDebounce !== undefined) {
                clearTimeout(outlineDebounce);
            }
            outlineDebounce = setTimeout(() => outline.reload(), 400);
        }),
        vscode.commands.registerCommand('crete.openAt', (uri: string, range?: DiagramRange) => {
            void manager.openAt(vscode.Uri.parse(uri), range);
        })
    );
}

// This function is called when the extension is deactivated.
export function deactivate(): Thenable<void> | undefined {
    if (client) {
        return client.stop();
    }
    return undefined;
}

async function startLanguageClient(context: vscode.ExtensionContext): Promise<LanguageClient> {
    const serverModule = context.asAbsolutePath(path.join('out', 'language', 'main.cjs'));
    // The debug options for the server
    // --inspect=6009: runs the server in Node's Inspector mode so VS Code can attach to the server for debugging.
    // By setting `process.env.DEBUG_BREAK` to a truthy value, the language server will wait until a debugger is attached.
    const debugOptions = { execArgv: ['--nolazy', `--inspect${process.env.DEBUG_BREAK ? '-brk' : ''}=${process.env.DEBUG_SOCKET || '6009'}`] };

    // If the extension is launched in debug mode then the debug server options are used
    // Otherwise the run options are used
    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: { module: serverModule, transport: TransportKind.ipc, options: debugOptions }
    };

    // Options to control the language client
    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ scheme: '*', language: 'crete' }]
    };

    // Create the language client and start the client.
    const client = new LanguageClient(
        'crete',
        'Crete',
        serverOptions,
        clientOptions
    );

    // Start the client. This will also launch the server
    await client.start();
    return client;
}
