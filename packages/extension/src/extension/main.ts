import type { LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node';
import * as vscode from 'vscode';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';
import { registerCrete2TCommand } from './generate-command.js';
import { CreteDiagramManager } from './diagram.js';
import { CreteEvaluateManager } from './evaluate.js';
import { registerScriptCompletion } from './script-completion.js';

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
    // The Crete output channel: the evaluate console's transcript sink (console.log of evaluated
    // scripts lands here) — and the language client's log channel, so everything Crete shows in one place.
    const output = vscode.window.createOutputChannel('Crete', { log: true });
    context.subscriptions.push(output);
    client = await startLanguageClient(context, output);
    // Push the built-in registry once the server is up. (Existing documents are not force-revalidated;
    // the kernel ships with this extension so it is registered before files typically settle.)
    const builtins = collectBuiltins();
    if (builtins.length > 0) {
        client.sendNotification(CRETE_REGISTER_BUILTINS_METHOD, builtins);
    }
    // Diagram preview: text / text + diagram / diagram only, live-updating from the language server.
    new CreteDiagramManager(context.extensionUri, client).register(context);
    // Evaluate console: right-click → Evaluate runs a script against the artifact under the cursor.
    new CreteEvaluateManager(context.extensionUri, client, output).register(context);
    // Completion inside `{{ … }}` script bodies: the same engine as the console's, through the
    // server's `crete/completions` request (see script-completion.ts and crete-completion.ts).
    registerScriptCompletion(context, client);
}

// This function is called when the extension is deactivated.
export function deactivate(): Thenable<void> | undefined {
    if (client) {
        return client.stop();
    }
    return undefined;
}

async function startLanguageClient(context: vscode.ExtensionContext, output: vscode.LogOutputChannel): Promise<LanguageClient> {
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
        documentSelector: [{ scheme: '*', language: 'crete' }],
        // The same channel the evaluate console writes to: server logs and evaluation output share
        // one "Crete" pane instead of sprouting a second, similarly named one.
        outputChannel: output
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
