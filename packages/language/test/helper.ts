import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LangiumDocument, URI as LangiumURI } from 'langium';
import { URI } from 'langium';
import { VirtualFileSystemProvider } from 'langium/test';
import type { LangiumSharedServices } from 'langium/lsp';
import { createCreteServices, type CreteServices } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));

/** The kernel source, used as the `crete.core` built-in in most fixtures. */
/** The kernel lives with the language that interprets it — it is not an example. */
export const KERNEL_PATH = resolve(here, '../builtins/crete.crete');
export const KERNEL_TEXT = readFileSync(KERNEL_PATH, 'utf8');
export const KERNEL_URI = URI.file(KERNEL_PATH);

export interface Ctx {
    shared: LangiumSharedServices;
    crete: CreteServices;
}

/** Fresh, isolated services with no LSP connection and an empty in-memory file system. */
export function makeServices(): Ctx {
    const { shared, Crete } = createCreteServices({ fileSystemProvider: () => new VirtualFileSystemProvider() });
    return { shared, crete: Crete };
}

/** Register the kernel as the `crete.core` built-in on the given context. */
export async function registerKernel(ctx: Ctx): Promise<void> {
    await registerBuiltin(ctx, 'crete.core', KERNEL_TEXT, KERNEL_URI.toString());
}

/** Register an arbitrary built-in package from in-memory source. */
export async function registerBuiltin(ctx: Ctx, pkg: string, content: string, uri = 'file:///builtin.crete'): Promise<void> {
    await ctx.crete.crete.builtinRegistry.register([{ package: pkg, resource: URI.parse(uri), content }]);
}

/**
 * Parse, link and validate one or more documents in a single build so that cross-file references
 * resolve against each other. Returns every document; diagnostics live on `document.diagnostics`.
 */
export async function build(
    ctx: Ctx,
    files: Record<string, string>,
    options: { validation?: boolean } = {}
): Promise<LangiumDocument[]> {
    const docs = Object.entries(files).map(([uri, text]) =>
        ctx.shared.workspace.LangiumDocumentFactory.fromString(text, toUri(uri))
    );
    // Index the documents like the language server does, so workspace-wide services
    // (`LangiumDocuments`, used e.g. by the rename provider) behave as in production.
    for (const doc of docs) {
        ctx.shared.workspace.LangiumDocuments.addDocument(doc);
    }
    await ctx.shared.workspace.DocumentBuilder.build(docs, { validation: options.validation ?? true });
    return docs;
}

export type Severity = 'error' | 'warning' | 'info' | 'hint';

export interface Diag {
    severity: Severity;
    message: string;
}

export function diagnostics(doc: LangiumDocument): Diag[] {
    return (doc.diagnostics ?? []).map(d => ({
        severity: d.severity === 1 ? 'error' : d.severity === 2 ? 'warning' : d.severity === 3 ? 'info' : 'hint',
        message: typeof d.message === 'string' ? d.message : d.message.value
    }));
}

export function messages(doc: LangiumDocument): string[] {
    return diagnostics(doc).map(d => d.message);
}

/**
 * Validate a single document against the `crete.core` built-in. Adds `import crete.core.*`
 * automatically unless the source already imports — this is the validation convenience, not an
 * import test.
 */
export async function validateWithKernel(text: string, uri = 'file:///fixture.crete'): Promise<Diag[]> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const source = text.trimStart().startsWith('import') ? text : `import crete.core.*\n${text}`;
    const [doc] = await build(ctx, { [uri]: source });
    return diagnostics(doc);
}

/** Convenience: true when any diagnostic message contains `needle`. */
export function has(diags: Diag[], needle: string): boolean {
    return diags.some(d => d.message.includes(needle));
}

function toUri(uri: string): LangiumURI {
    return uri.startsWith('file://') || uri.includes(':') ? URI.parse(uri) : URI.file(uri);
}
