import { createCreteServices, type Artifact, type CreteExtension, type Unit } from 'crete-language';
import { NodeFileSystem } from 'langium/node';
import { URI, type LangiumDocument } from 'langium';
import { dirname, resolve } from 'node:path';
import { documentDiagnostics, formatDiagnostics, hasErrors, ModelValidationError, type ModelDiagnostic } from './diagnostics.js';

export interface Builtin {
    /** Qualified built-in package name, e.g. `crete.core`. */
    package: string;
    /** Absolute or working-directory-relative path to the built-in `.crete` file. */
    resource: string;
}

export interface ModelLoadResult {
    /** Root artifacts of the requested `files` (not of transitively imported files). */
    artifacts: Artifact[];
    /** All documents built — the requested files plus any files they import, transitively. */
    documents: LangiumDocument[];
    /** Everything the run resolves against: `documents` plus the registered built-in packages. */
    allDocuments: LangiumDocument[];
    /** Validation diagnostics across every built document, each tagged with its file URI. */
    diagnostics: ModelDiagnostic[];
}

/**
 * Parses and links one or more `.crete` files. Built-in packages (e.g. the kernel `crete.core`) are
 * registered first so that path-less imports resolve. Each requested file is built together with the
 * files it imports (transitively), so file imports such as `import crete.er.* from "er.crete"` link.
 * Validation runs; diagnostics are returned but not thrown — use `loadCreteModel` for the
 * throwing convenience wrapper, or check `result.diagnostics` yourself.
 */
export async function loadModel(files: string[], builtins: Builtin[] = []): Promise<ModelLoadResult> {
    const { shared, Crete } = createCreteServices({ ...NodeFileSystem });
    if (builtins.length > 0) {
        await Crete.crete.builtinRegistry.register(
            builtins.map(b => ({ package: b.package, resource: URI.file(resolve(b.resource)) })));
    }

    // Collect the requested files and, transitively, the files they import, so cross-file
    // references resolve within a single build.
    const targets = new Set<string>();
    const queue = files.map(f => resolve(f));
    while (queue.length > 0) {
        const file = queue.shift()!;
        if (targets.has(file)) continue;
        targets.add(file);
        const doc = await shared.workspace.LangiumDocumentFactory.fromUri(URI.file(file));
        for (const imp of (doc.parseResult.value as Unit).imports) {
            if (imp.file) {
                queue.push(resolve(dirname(file), imp.file));
            }
        }
    }

    const documents = await Promise.all(
        [...targets].map(f => shared.workspace.LangiumDocumentFactory.fromUri(URI.file(f))));
    await shared.workspace.DocumentBuilder.build(documents, { validation: true });

    const requested = new Set(files.map(f => resolve(f)));
    const artifacts = documents
        .filter(d => requested.has(d.uri.fsPath))
        .flatMap(d => (d.parseResult.value as Unit).artifacts);
    const diagnostics = documents.flatMap(documentDiagnostics);
    return {
        artifacts,
        documents,
        allDocuments: [...documents, ...Crete.crete.builtinRegistry.builtinDocuments],
        diagnostics,
    };
}

/**
 * Convenience wrapper over {@link loadModel} that returns the full result but throws a
 * {@link ModelValidationError} if any built document has validation errors. Use {@link loadModel}
 * directly when you need the diagnostics instead of an exception.
 */
export async function loadValidatedModel(files: string[], builtins: Builtin[] = []): Promise<ModelLoadResult> {
    const result = await loadModel(files, builtins);
    if (hasErrors(result.diagnostics)) {
        const errors = result.diagnostics.filter(d => d.severity === 1);
        throw new ModelValidationError(
            `${errors.length} validation error(s) in the model:\n` + formatDiagnostics(errors),
            result.diagnostics);
    }
    return result;
}

/**
 * Convenience wrapper over {@link loadValidatedModel} that returns just the root artifacts. Use
 * {@link loadValidatedModel} when you also need the documents (e.g. to check specification
 * extension targets), or {@link loadModel} when you want the diagnostics instead of an exception.
 */
export async function loadCreteModel(files: string[], builtins: Builtin[] = []): Promise<Artifact[]> {
    return (await loadValidatedModel(files, builtins)).artifacts;
}

/**
 * The names of every concept declared across `documents` — model, metamodels and kernel alike.
 * A concept declaration is an artifact whose own concept is the kernel's `concept`; packages are
 * plain containers, so the walk descends through them.
 */
export function declaredConceptNames(documents: LangiumDocument[]): string[] {
    const names = new Set<string>();
    const collect = (artifact: Artifact): void => {
        if (artifact.concept?.ref?.name === 'concept' && artifact.name) names.add(artifact.name);
        for (const child of artifact.children) collect(child);
    };
    for (const doc of documents) {
        const unit = doc.parseResult?.value;
        if (!unit || !Array.isArray((unit as Unit).artifacts)) continue;
        for (const artifact of (unit as Unit).artifacts) collect(artifact);
    }
    return [...names];
}

/**
 * Human-readable complaints for extensions whose target concept is declared nowhere in the loaded
 * model. A typo'd target would never fire — the adapter matches on the concept chain — so it is
 * worth failing the run on. Matching mirrors `suitability`: the target is accepted as written,
 * bare or qualified, against the declared names.
 */
export function unknownExtensionTargets(
    extensions: readonly CreteExtension[],
    conceptNames: readonly string[],
): string[] {
    const known = new Set(conceptNames);
    const unknown: string[] = [];
    for (const e of extensions) {
        if (known.has(e.concept)) continue;
        if (conceptNames.some(name => name.endsWith('.' + e.concept) || e.concept.endsWith('.' + name))) continue;
        unknown.push(
            `extension "${e.name}" targets concept "${e.concept}"`
            + `${e.file ? ` (${e.file})` : ''}, which the model does not declare`);
    }
    return unknown;
}
