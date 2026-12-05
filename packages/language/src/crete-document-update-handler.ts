import { type DocumentBuilder, type LangiumDocument, type TextDocument, URI } from 'langium';
import { DefaultDocumentUpdateHandler, type LangiumSharedServices } from 'langium/lsp';
import type { TextDocumentChangeEvent } from 'vscode-languageserver';
import { dirname, join } from 'node:path';
import { isUnit } from './generated/ast.js';

/**
 * Decorates the default document update handler so that path-based imports
 * (`import x.y from "other.crete"`) are resolved even when the referenced file has never been
 * opened in the editor.
 *
 * `Import.file` is a plain string in the grammar, so Langium never loads referenced files on its
 * own, and the scope provider reads exported artifacts from the workspace index. Before the opened
 * document is linked, this handler therefore loads (and indexes) every file its imports point to —
 * recursively — so a user who opens only the model file sees no bogus "Could not resolve" errors.
 */
export class CreteDocumentUpdateHandler extends DefaultDocumentUpdateHandler {

    private readonly documentFactory: { fromString(text: string, uri: URI): LangiumDocument; fromUri(uri: URI): Promise<LangiumDocument> };
    private readonly builder: DocumentBuilder;

    constructor(services: LangiumSharedServices) {
        super(services);
        this.documentFactory = services.workspace.LangiumDocumentFactory;
        this.builder = services.workspace.DocumentBuilder;
    }

    override async didChangeContent(change: TextDocumentChangeEvent<TextDocument>): Promise<void> {
        await this.indexPathImports(URI.parse(change.document.uri), change.document.getText());
        await super.didChangeContent(change);
    }

    /** Load and build (without validation) all files referenced by path-based imports, transitively. */
    private async indexPathImports(uri: URI, text: string): Promise<void> {
        const visited = new Set<string>([uri.toString()]);
        const queue: LangiumDocument[] = [this.documentFactory.fromString(text, uri)];
        while (queue.length > 0) {
            const current = queue.pop() as LangiumDocument;
            const unit = current.parseResult?.value;
            if (!isUnit(unit)) continue;
            for (const imp of unit.imports) {
                if (!imp.file) continue; // path-less imports are handled by the built-in registry
                const target = current.uri.with({ path: join(dirname(current.uri.path), imp.file) });
                if (visited.has(target.toString())) continue;
                visited.add(target.toString());
                try {
                    const referenced = await this.documentFactory.fromUri(target);
                    await this.builder.build([referenced], { validation: false });
                    queue.push(referenced);
                } catch {
                    // A missing or unreadable file must not break the update; the linker reports it.
                }
            }
        }
    }
}