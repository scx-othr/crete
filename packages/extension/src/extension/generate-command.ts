/**
 * The Crete2T action: right-click a `*.crete2t.hbs` specification (Explorer or editor), pick the input
 * model and the output directory, run the transformation, and report in a notification.
 *
 * The engine runs *in process* rather than as a `crete2t` child process: the extension host is Node, so
 * `crete-transform` is simply a library here — no PATH assumptions, no re-parsing of arguments, and a
 * failed model validation comes back as an object to format instead of an exit code to reconstruct.
 *
 * `crete.core` comes from the kernel this extension contributes (`builtins/crete.crete`), so the action
 * and the language server agree on the kernel by construction.
 */
import {
    commands,
    ExtensionContext,
    OutputChannel,
    ProgressLocation,
    QuickPickItem,
    Uri,
    window,
    workspace,
} from 'vscode';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { generate, loadCreteModel, loadTemplates, TEMPLATE_SUFFIX } from 'crete-transform';

const SPEC_GLOB = `**/*${TEMPLATE_SUFFIX}`;
const MODEL_GLOB = '**/*.crete';

type Picked = QuickPickItem & { uri: Uri };

export function registerCrete2TCommand(context: ExtensionContext): void {
    const output = window.createOutputChannel('Crete2T', { log: true });
    context.subscriptions.push(
        output,
        commands.registerCommand('crete2t.generate', (target?: Uri) => generateAction(output, context, target)),
    );
}

/** Runs the whole interaction; `undefined` from any step means the user stopped, which is not an error. */
async function generateAction(
    output: OutputChannel,
    context: ExtensionContext,
    target?: Uri,
): Promise<void> {
    try {
        const spec = await pickSpecification(target);
        if (!spec) return;
        const model = await pickModel();
        if (!model) return;
        const outDir = await askOutputDirectory(spec);
        if (!outDir) return;

        const written = await window.withProgress(
            {
                location: ProgressLocation.Notification,
                title: `Crete2T: ${basename(model.fsPath)} → ${label(outDir)}`,
            },
            () => transform(context, spec, model, outDir),
        );
        if (!written) return; // declined to overwrite

        const action = written.length
            ? await window.showInformationMessage(
                  `Crete2T: wrote ${written.length} file${written.length === 1 ? '' : 's'} to ${label(outDir)}`,
                  'Open',
                  'Show output',
              )
            : undefined;
        if (action === 'Open' && written[0]) await window.showTextDocument(Uri.file(written[0]));
        else if (action === 'Show output') output.show();
    } catch (err) {
        report(output, err);
    }
}

/**
 * `generate` is pure — it returns `path → content` and writes nothing — so the target paths are known
 * before a single byte changes on disk. That ordering is what lets the UI ask about collisions instead
 * of discovering them half-written.
 */
async function transform(
    context: ExtensionContext,
    spec: Uri,
    model: Uri,
    outDir: string,
): Promise<string[] | undefined> {
    const kernel = context.asAbsolutePath(join('builtins', 'crete.crete'));
    // One root per run, as in the CLI: `generate` renders from a single artifact, and a Crete model file
    // has exactly one top-level artifact anyway (only `@root` concepts may appear at the unit root).
    const [root] = await loadCreteModel([model.fsPath], [{ package: 'crete.core', resource: kernel }]);
    if (!root) throw new Error(`${basename(model.fsPath)} contains no artifact to generate from`);
    const templates = loadTemplates(spec.fsPath);

    const rendered = generate(root, { entry: templates.entry, partials: templates.partials });
    const targets = [...rendered.keys()].map(path => resolve(outDir, path));
    const clashes = targets.filter(p => existsSync(p));
    if (clashes.length > 0) {
        const choice = await window.showWarningMessage(
            `Crete2T: ${label(outDir)} already contains ${clashes.length} of the ${targets.length} file${targets.length === 1 ? '' : 's'} to write. Overwrite?`,
            { modal: true, detail: clashes.map(label).join('\n') },
            'Overwrite',
        );
        if (choice !== 'Overwrite') return undefined;
    }

    for (const [path, contents] of rendered) {
        const target = resolve(outDir, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, contents, 'utf8');
    }
    return targets;
}

/** The right-clicked file, else the editor's file, else a pick from the workspace's specifications. */
async function pickSpecification(target?: Uri): Promise<Uri | undefined> {
    if (isSpecification(target)) return target;
    const editor = window.activeTextEditor;
    if (isSpecification(editor?.document.uri)) return editor!.document.uri;

    const found = await find(SPEC_GLOB);
    if (found.length === 0) {
        await window.showWarningMessage(
            `Crete2T: no ${TEMPLATE_SUFFIX} specification found in this workspace.`,
        );
        return undefined;
    }
    if (found.length === 1) return found[0]!.uri;
    return (
        await window.showQuickPick(found, {
            placeHolder: 'Run which Crete2T specification?',
            matchOnDescription: true,
        })
    )?.uri;
}

/** The input model: every `.crete` file in the workspace, the kernel itself excluded. */
async function pickModel(): Promise<Uri | undefined> {
    const found = await find(MODEL_GLOB, p => !p.includes('/builtins/'));
    if (found.length === 0) {
        await window.showWarningMessage('Crete2T: no .crete model found in this workspace.');
        return undefined;
    }
    return (
        await window.showQuickPick(found, {
            placeHolder: 'Transform which model?',
            matchOnDescription: true,
        })
    )?.uri;
}

/**
 * An input box rather than a folder picker: the output directory usually does not exist yet, and a
 * dialog cannot create it. A relative answer is resolved against the specification's folder.
 */
async function askOutputDirectory(spec: Uri): Promise<string | undefined> {
    const specDir = dirname(spec.fsPath);
    const answer = await window.showInputBox({
        title: 'Crete2T output directory',
        prompt: `Generated files go here (relative to ${label(Uri.file(specDir).fsPath)})`,
        value: label(join(specDir, 'out')),
        ignoreFocusOut: true,
    });
    if (!answer || answer.trim() === '') return undefined;
    return isAbsolute(answer) ? answer : resolve(specDir, answer);
}

async function find(glob: string, keep?: (path: string) => boolean): Promise<Picked[]> {
    const uris = (await workspace.findFiles(glob, '**/node_modules/**')).filter(
        uri => uri.scheme === 'file' && (keep === undefined || keep(uri.path)),
    );
    return uris
        .sort((a, b) => label(a.fsPath).localeCompare(label(b.fsPath), undefined, { numeric: true }))
        .map(uri => ({
            uri,
            label: basename(uri.fsPath),
            description: label(dirname(uri.fsPath)),
        }));
}

function isSpecification(uri: Uri | undefined): uri is Uri {
    return uri?.scheme === 'file' && uri.path.endsWith(TEMPLATE_SUFFIX);
}

/** Workspace-relative when possible — a full `/home/…` path in a notification is noise. */
function label(path: string): string {
    const relative = workspace.asRelativePath(Uri.file(path), false);
    return relative === path ? path : relative;
}

/**
 * One line in the tray, the whole story in the Output channel: a validation failure lists one line per
 * problem, which is unreadable in a notification but exactly what the channel is for.
 */
function report(output: OutputChannel, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    output.appendLine(`Crete2T failed: ${message}`);
    const firstLine = message.split('\n', 1)[0] ?? message;
    void window
        .showErrorMessage(`Crete2T: ${firstLine}`, 'Show output')
        .then(action => action === 'Show output' && output.show());
}
