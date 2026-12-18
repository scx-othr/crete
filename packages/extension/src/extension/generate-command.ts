/**
 * The Crete2T actions: generate from either side of the transformation.
 *
 *  - **From a specification** (`*.crete2t.hbs`): pick a model of the ones the workspace holds.
 *  - **From a model** (`*.crete`): pick one of the specifications that *fit* it. A specification says
 *    what it transforms with a `{{#model <concept>}}` declaration, and a model fits when one of its
 *    artifacts carries that concept — so the list offered is derived from the model's own types, not
 *    from file names or a directory convention. A specification that declares nothing is offered for
 *    every model.
 *
 * Both then ask for an output directory, run the engine, and report in a notification.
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
import type { Artifact } from 'crete-language';
import {
    declaredConceptNames,
    generate,
    loadTemplates,
    loadValidatedModel,
    readSpecMeta,
    suitableSpecs,
    TEMPLATE_SUFFIX,
    unknownExtensionTargets,
    unsuitableReason,
    type ModelLoadResult,
} from 'crete-transform';

const SPEC_GLOB = `**/*${TEMPLATE_SUFFIX}`;
const MODEL_GLOB = '**/*.crete';

type Picked = QuickPickItem & { uri: Uri };

export function registerCrete2TCommand(context: ExtensionContext): void {
    const output = window.createOutputChannel('Crete2T', { log: true });
    context.subscriptions.push(
        output,
        commands.registerCommand('crete2t.generate', (target?: Uri) => fromSpecification(output, context, target)),
        commands.registerCommand('crete2t.generateFromModel', (target?: Uri) => fromModel(output, context, target)),
    );
}

/** Right-clicked (or open) specification → which model → where → run. */
async function fromSpecification(
    output: OutputChannel,
    context: ExtensionContext,
    target?: Uri,
): Promise<void> {
    try {
        const spec = await pickSpecification(target);
        if (!spec) return;
        const model = await pickModel('Transform which model with ' + basename(spec.fsPath) + '?');
        if (!model) return;
        const loaded = await read(model, kernelOf(context));
        await run(context, output, spec, loaded, dirname(model.fsPath));
    } catch (err) {
        report(output, err);
    }
}

/**
 * Right-clicked (or open) model → which specification fits it → where → run.
 *
 * The model is loaded once here, before anything is picked: its resolved types are what decides which
 * specifications are suitable, and the same loaded artifacts go on to `generate`, so the run does not
 * parse the model and its metamodels a second time.
 */
async function fromModel(
    output: OutputChannel,
    context: ExtensionContext,
    target?: Uri,
): Promise<void> {
    try {
        const model = await pickModelFor(target);
        if (!model) return;

        const loaded = await read(model, kernelOf(context));
        const candidates = await find(SPEC_GLOB);
        if (candidates.length === 0) {
            await window.showWarningMessage(
                `Crete2T: this workspace holds no ${TEMPLATE_SUFFIX} specification to transform ${basename(model.fsPath)} with.`,
            );
            return;
        }
        const fits = suitableSpecs(loaded.artifacts, candidates.map(c => c.uri.fsPath));
        const chosen = fits.length > 0
            ? await pickFittingSpecification(fits, model)
            : await offerAllSpecifications(candidates, model, loaded.artifacts);
        if (!chosen) return;

        await run(context, output, Uri.file(chosen), loaded, dirname(model.fsPath));
    } catch (err) {
        report(output, err);
    }
}

/** The specification list, annotated with why each entry fits. */
async function pickFittingSpecification(
    fits: { file: string; matched?: string }[],
    model: Uri,
): Promise<string | undefined> {
    const items: (QuickPickItem & { file: string })[] = fits.map(fit => ({
        file: fit.file,
        label: basename(fit.file),
        description: fit.matched ? `transforms ${fit.matched}` : 'accepts any model',
        detail: label(dirname(fit.file)),
    }));
    if (items.length === 1) return items[0]!.file;
    const picked = await window.showQuickPick(items, {
        title: `Crete2T: transform ${basename(model.fsPath)}`,
        placeHolder: `${fits.length} specification${fits.length === 1 ? '' : 's'} fit this model`,
    });
    return picked?.file;
}

/**
 * Nothing declared a match, so say so — and name what the specifications wanted, which is the one
 * thing a user can act on (either the model is the wrong kind, or the specification never said).
 */
async function offerAllSpecifications(
    candidates: Picked[],
    model: Uri,
    roots: Artifact[],
): Promise<string | undefined> {
    const wants = candidates
        .map(c => readSpecMeta(c.uri.fsPath))
        .filter(meta => meta.models.length > 0)
        .map(meta => `${basename(meta.file)} ${unsuitableReason(meta)}`);
    const choice = await window.showWarningMessage(
        `Crete2T: no specification declares a concept this model has. `
        + (wants.length > 0 ? `Waiting for: ${wants.join('; ')}.` : 'None of them declares one.'),
        'Show all specifications',
    );
    if (choice !== 'Show all specifications') return undefined;
    const picked = await window.showQuickPick(candidates, {
        title: `Crete2T: transform ${basename(model.fsPath)} anyway`,
        placeHolder: 'Run which specification?',
        matchOnDescription: true,
    });
    return picked?.uri.fsPath;
}

/** Load, render, ask about collisions, write. Shared by both entry points. */
async function run(
    context: ExtensionContext,
    output: OutputChannel,
    spec: Uri,
    loaded: ModelLoadResult,
    modelDir: string,
): Promise<void> {
    const outDir = await askOutputDirectory(modelDir);
    if (!outDir) return;

    const written = await window.withProgress(
        {
            location: ProgressLocation.Notification,
            title: `Crete2T: ${basename(spec.fsPath)} → ${label(outDir)}`,
        },
        () => transform(spec, loaded, outDir),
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
}

/**
 * `generate` is pure — it returns `path → content` and writes nothing — so the target paths are known
 * before a single byte changes on disk. That ordering is what lets the UI ask about collisions instead
 * of discovering them half-written.
 */
async function transform(
    spec: Uri,
    loaded: ModelLoadResult,
    outDir: string,
): Promise<string[] | undefined> {
    // One root per run, as in the CLI: `generate` renders from a single artifact, and a Crete model file
    // has exactly one top-level artifact anyway (only `@rootable` concepts may appear at the unit root).
    const [root] = loaded.artifacts;
    if (!root) throw new Error('nothing to generate from: the model contains no artifact');
    const templates = loadTemplates(spec.fsPath);
    // As in the CLI: an extension whose target concept the model does not declare would never
    // fire, so a typo'd target fails the run before anything is rendered.
    const unknown = unknownExtensionTargets(templates.extensions, declaredConceptNames(loaded.allDocuments));
    if (unknown.length > 0) throw new Error(unknown.join('\n'));

    const rendered = generate(root, {
        entry: templates.entry,
        partials: templates.partials,
        extensions: templates.extensions,
    });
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

/** The kernel this extension contributes — the same file the language server was given. */
function kernelOf(context: ExtensionContext): string {
    return context.asAbsolutePath(join('builtins', 'crete.crete'));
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

/** The right-clicked model, else the editor's model, else a pick — a `.crete` file, never the kernel. */
async function pickModelFor(target?: Uri): Promise<Uri | undefined> {
    if (isModel(target)) return target;
    const editor = window.activeTextEditor;
    if (isModel(editor?.document.uri)) return editor!.document.uri;
    return pickModel('Transform which model?');
}

/** Every `.crete` file in the workspace, the kernel itself excluded. */
async function pickModel(placeHolder: string): Promise<Uri | undefined> {
    const found = await find(MODEL_GLOB, p => !p.includes('/builtins/'));
    if (found.length === 0) {
        await window.showWarningMessage('Crete2T: no .crete model found in this workspace.');
        return undefined;
    }
    return (
        await window.showQuickPick(found, {
            placeHolder,
            matchOnDescription: true,
        })
    )?.uri;
}

/**
 * An input box rather than a folder picker: the output directory usually does not exist yet, and a
 * dialog cannot create it. A relative answer is resolved against the directory the default came from —
 * the model's folder, whichever side the action was started from.
 */
async function askOutputDirectory(anchor: string): Promise<string | undefined> {
    const answer = await window.showInputBox({
        title: 'Crete2T output directory',
        prompt: `Generated files go here (relative to ${label(anchor)})`,
        value: 'out',
        ignoreFocusOut: true,
    });
    if (!answer || answer.trim() === '') return undefined;
    return isAbsolute(answer) ? answer : resolve(anchor, answer);
}

/**
 * Load a model with the metamodels it imports, so both its types and its validation are available;
 * the loaded documents also carry the concept names the specification's extensions are checked
 * against.
 */
async function read(model: Uri, kernel: string): Promise<ModelLoadResult> {
    const loaded = await window.withProgress(
        { location: ProgressLocation.Notification, title: `Crete2T: reading ${basename(model.fsPath)}` },
        () => loadValidatedModel([model.fsPath], [{ package: 'crete.core', resource: kernel }]),
    );
    if (loaded.artifacts.length === 0) throw new Error(`${basename(model.fsPath)} contains no artifact to generate from`);
    return loaded;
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

function isModel(uri: Uri | undefined): uri is Uri {
    return uri?.scheme === 'file' && uri.path.endsWith('.crete');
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
