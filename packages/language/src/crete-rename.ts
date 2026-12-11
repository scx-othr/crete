import { CstUtils, type DocumentSegment, type LangiumDocument, type LangiumDocuments, type URI } from 'langium';
import { DefaultRenameProvider, type LangiumServices } from 'langium/lsp';
import { TextEdit, type CancellationToken, type RenameParams, type WorkspaceEdit } from 'vscode-languageserver';

/**
 * Rename provider for Crete.
 *
 * Identical to Langium's default except for one Crete-specific detail: references are qualified
 * names (`a.Person`), and the default provider replaces the *whole* reference text with the new
 * name — which would drop the import prefix and break the reference. Here, a qualified reference
 * keeps everything up to and including the last dot; only the final segment is replaced.
 */
export class CreteRenameProvider extends DefaultRenameProvider {
    protected readonly documents: LangiumDocuments;

    constructor(services: LangiumServices) {
        super(services);
        // `LangiumDocuments` rather than `TextDocuments`: the latter only tracks documents the
        // editor has opened, while rename edits can target any file of the workspace.
        this.documents = services.shared.workspace.LangiumDocuments;
    }

    override async rename(document: LangiumDocument, params: RenameParams, _cancelToken?: CancellationToken): Promise<WorkspaceEdit | undefined> {
        const rootNode = document.parseResult.value.$cstNode;
        if (!rootNode) {
            return undefined;
        }
        const offset = document.textDocument.offsetAt(params.position);
        const leafNode = CstUtils.findDeclarationNodeAtOffset(rootNode, offset, this.grammarConfig.nameRegexp);
        if (!leafNode) {
            return undefined;
        }
        const targetNodes = this.references.findDeclarations(leafNode);
        if (targetNodes.length === 0) {
            return undefined;
        }
        // We only need to find the references to a single target node
        // All other nodes should be found via `findReferences` if done correctly
        const targetNode = targetNodes[0];
        const options = { onlyLocal: false, includeDeclaration: true };
        const references = this.references.findReferences(targetNode, options);
        const changes: { [uri: string]: TextEdit[] } = {};
        for (const ref of references) {
            const uri = ref.sourceUri.toString();
            (changes[uri] ??= []).push(this.createEdit(ref.sourceUri, ref.segment, params.newName));
        }
        return { changes };
    }

    /**
     * Replaces the renamed segment of a (possibly qualified) reference. For `a.Person` with the new
     * name `Human`, the edit covers the `Person` part only, yielding `a.Human` — the import prefix
     * stays untouched. Unqualified references are replaced in full.
     */
    protected createEdit(sourceUri: URI, segment: DocumentSegment, newName: string): TextEdit {
        const textDocument = this.documents.getDocument(sourceUri)?.textDocument;
        if (textDocument) {
            const text = textDocument.getText().slice(segment.offset, segment.end);
            const dot = text.lastIndexOf('.');
            if (dot >= 0 && dot < text.length - 1) {
                // QName segments are contiguous (no whitespace), so the text offset maps onto the range.
                const start = textDocument.positionAt(segment.offset + dot + 1);
                return TextEdit.replace({ start, end: segment.range.end }, newName);
            }
        }
        return TextEdit.replace(segment.range, newName);
    }
}