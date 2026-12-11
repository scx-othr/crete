import { dirname, relative } from 'node:path';
import type { LangiumDocument } from 'langium';
import type { LangiumServices } from 'langium/lsp';
import { type CodeAction, type CodeActionParams } from 'vscode-languageserver';
import { isUnit, type Artifact } from './generated/ast.js';

/**
 * The diagnostic code Langium's document validator attaches to unresolved cross-references
 * (`DocumentValidator.LinkingError`, not exported by the `langium` package root).
 */
const LINKING_ERROR_CODE = 'linking-error';

/** A workspace artifact that could resolve an unresolved reference, with the name it is known by
 * inside its own file (the form an `import` statement must use). */
interface Candidate {
    /** Path of the declaring file relative to the document under edit. */
    file: string;
    /** Qualified name of the artifact inside its file (`p.Person`), as an import reference needs it. */
    qualifiedName: string;
    /** True when the whole reference text matched; false when only the last segment did. */
    exact: boolean;
}

/**
 * Quick fixes for Crete.
 *
 * So far one action: an unresolved artifact reference that is declared in another file of the
 * workspace gets an "import it" quick fix, inserting the matching `import` statement at the top of
 * the document. The declaring artifact may be nested (`package p { concept Person }`), in which case
 * the import must use the qualified name (`import p.Person from "a.crete"`) — an unqualified import
 * reference would not resolve.
 */
export class CreteCodeActionProvider {
    constructor(protected readonly services: LangiumServices) {}

    getCodeActions(document: LangiumDocument, params: CodeActionParams): CodeAction[] | undefined {
        const actions: CodeAction[] = [];
        const seen = new Set<string>();
        for (const diagnostic of params.context.diagnostics ?? []) {
            const data = diagnostic.data as { code?: unknown; refText?: unknown; containerType?: unknown } | undefined;
            if (data?.code !== LINKING_ERROR_CODE || typeof data.refText !== 'string') {
                continue;
            }
            // An unresolved *import* is not fixed by another import statement.
            if (data.containerType === 'Import') {
                continue;
            }
            for (const candidate of this.findCandidates(document, data.refText)) {
                const key = `${candidate.file}#${candidate.qualifiedName}`;
                if (seen.has(key)) {
                    continue;
                }
                seen.add(key);
                actions.push(this.importAction(document, diagnostic, candidate));
                if (actions.length >= 5) {
                    return actions;
                }
            }
        }
        return actions.length > 0 ? actions : undefined;
    }

    /**
     * Every artifact in the workspace that could resolve `refText`, best matches first: a fully
     * qualified match (`a.Person` for the reference `a.Person`) before a bare-name match. Files the
     * document already import from are skipped — there the reference is unresolved for another
     * reason, and another import would not help.
     */
    private findCandidates(document: LangiumDocument, refText: string): Candidate[] {
        const unit = document.parseResult.value;
        if (!isUnit(unit)) {
            return [];
        }
        const currentDir = dirname(document.uri.path);
        const importedFiles = new Set(
            unit.imports.map(i => i.file).filter((f): f is string => typeof f === 'string')
        );
        const exact: Candidate[] = [];
        const partial: Candidate[] = [];
        for (const other of this.services.shared.workspace.LangiumDocuments.all.toArray()) {
            if (other.uri.toString() === document.uri.toString()) {
                continue;
            }
            const otherUnit = other.parseResult?.value;
            if (!isUnit(otherUnit)) {
                continue;
            }
            const file = relativePath(currentDir, other.uri);
            if (importedFiles.has(file)) {
                continue;
            }
            for (const { artifact, qualifiedName } of collectQualified(otherUnit.artifacts, '')) {
                if (qualifiedName === refText) {
                    exact.push({ file, qualifiedName, exact: true });
                } else if (!refText.includes('.') && artifact.name === refText) {
                    partial.push({ file, qualifiedName, exact: false });
                }
            }
        }
        return [...exact, ...partial];
    }

    private importAction(document: LangiumDocument, diagnostic: CodeActionParams['context']['diagnostics'][number], candidate: Candidate): CodeAction {
        const statement = `import ${candidate.qualifiedName} from "${candidate.file}"\n`;
        return {
            title: `Import '${candidate.qualifiedName}' from '${candidate.file}'`,
            kind: 'quickfix',
            diagnostics: [diagnostic],
            edit: {
                changes: {
                    [document.uri.toString()]: [{
                        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
                        newText: statement
                    }]
                }
            }
        };
    }
}

/** `to` as a path relative to `dir`, always with forward slashes (import paths are URLs). */
function relativePath(dir: string, to: { path: string }): string {
    const rel = relative(dir, to.path);
    return rel.split('\\').join('/');
}

/** Depth-first list of named artifacts with their qualified name under `root`. */
function collectQualified(artifacts: Artifact[], root: string): { artifact: Artifact; qualifiedName: string }[] {
    const result: { artifact: Artifact; qualifiedName: string }[] = [];
    for (const a of artifacts) {
        if (!a.name) {
            continue;
        }
        const qualifiedName = root + a.name;
        result.push({ artifact: a, qualifiedName });
        if (a.children.length > 0) {
            result.push(...collectQualified(a.children, qualifiedName + '.'));
        }
    }
    return result;
}

