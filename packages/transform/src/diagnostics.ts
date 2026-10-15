import type { Artifact } from 'crete-language';
import type { LangiumDocument, URI } from 'langium';

// Langium does not export the `Diagnostic` type by name; derive it from the document.
type LspDiagnostic = NonNullable<LangiumDocument['diagnostics']>[number];

/** A flattened diagnostic carrying the URI of the document it came from. */
export interface ModelDiagnostic {
    uri?: string;
    line: number;
    severity: LspDiagnostic['severity'];
    message: string;
}

/** Message bodies are either plain strings or `{ value }` markdown in Langium 4. */
function text(message: LspDiagnostic['message']): string {
    return typeof message === 'string' ? message : message.value;
}

/** Flatten the validation diagnostics of a document into serializable entries. */
export function documentDiagnostics(doc: LangiumDocument): ModelDiagnostic[] {
    const uri = doc.uri.toString();
    return (doc.diagnostics ?? []).map(d => ({
        uri,
        line: d.range.start.line + 1,
        severity: d.severity,
        message: text(d.message)
    }));
}

export function hasErrors(diagnostics: ModelDiagnostic[]): boolean {
    // Langium `DiagnosticSeverity.Error` === 1; warnings (2) and hints do not block.
    return diagnostics.some(d => d.severity === 1);
}

/** The error thrown when a model that has not (or failed to) validate reaches the generator. */
export class ModelValidationError extends Error {
    constructor(message: string, readonly diagnostics: ModelDiagnostic[], readonly uri?: URI | string) {
        super(message);
        this.name = 'ModelValidationError';
    }
}

function formatDiagnostic(d: ModelDiagnostic): string {
    const where = d.uri ? `${d.uri}${d.line ? `:${d.line}` : ''}` : '<unknown>';
    return `  ${where}: ${d.message}`;
}

export function formatDiagnostics(diagnostics: ModelDiagnostic[]): string {
    return diagnostics.map(formatDiagnostic).join('\n');
}

/** The document an AST node belongs to (Langium records `$document` on the tree root). */
function documentOf(node: Artifact): LangiumDocument | undefined {
    let current = node as unknown as { $container?: unknown; $document?: LangiumDocument };
    while (current.$container) {
        current = current.$container as { $container?: unknown; $document?: LangiumDocument };
    }
    return current.$document;
}

/**
 * Require that `model` has been validated and carries no errors. Called by `generate` unless
 * validation is explicitly disabled. A model with no diagnostics at all has not been validated,
 * which is treated as a failure too — the requirement is a *validated* model, not merely a quiet one.
 */
export function assertValidated(model: Artifact): void {
    const doc = documentOf(model);
    if (!doc || doc.diagnostics === undefined) {
        throw new ModelValidationError(
            `Model "${model.name ?? '<unnamed>'}" has not been validated; ` +
            `load it with loadCreteModel(...) or call DocumentBuilder.build(..., { validation: true }) first.`,
            [], doc?.uri);
    }
    const diagnostics = documentDiagnostics(doc);
    if (hasErrors(diagnostics)) {
        const count = diagnostics.filter(d => d.severity === 1).length;
        throw new ModelValidationError(
            `Model "${model.name ?? '<unnamed>'}" has ${count} validation error(s):\n` + formatDiagnostics(diagnostics),
            diagnostics, doc.uri);
    }
}
