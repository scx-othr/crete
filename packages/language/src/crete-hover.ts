import { CstUtils, type AstNode, type LangiumDocument, type MaybePromise } from 'langium';
import { MultilineCommentHoverProvider } from 'langium/lsp';
import type { CancellationToken, Hover, TextDocumentPositionParams } from 'vscode-languageserver';
import { isArtifact, type Artifact } from './generated/ast.js';
import { stripDocIndent } from './crete-script-token.js';

/**
 * Hover for Crete.
 *
 * Two Crete-specific behaviours on top of Langium's default (which only knows JSDoc):
 *  - Hovering a reference or a declaration shows the target's *declaration signature* —
 *    `@rootable concept package :extends modelElement` — never the `{ … }` body.
 *  - Hovering a `""" … """` Markdown literal previews its content.
 */
export class CreteHoverProvider extends MultilineCommentHoverProvider {
    override async getHoverContent(document: LangiumDocument, params: TextDocumentPositionParams, _cancelToken?: CancellationToken): Promise<Hover | undefined> {
        const docPreview = this.docLiteralPreview(document, params);
        if (docPreview) {
            return docPreview;
        }
        return super.getHoverContent(document, params);
    }

    override getAstNodeHoverContent(node: AstNode): MaybePromise<string | undefined> {
        if (isArtifact(node)) {
            return declarationSignature(node);
        }
        return super.getAstNodeHoverContent(node);
    }

    /** Markdown preview when the caret is inside (or on) a DOC literal. */
    private docLiteralPreview(document: LangiumDocument, params: TextDocumentPositionParams): Hover | undefined {
        const root = document.parseResult?.value?.$cstNode;
        if (!root) {
            return undefined;
        }
        const offset = document.textDocument.offsetAt(params.position);
        const leaf = CstUtils.findLeafNodeAtOffset(root, offset);
        if (leaf?.tokenType.name !== 'DOC') {
            return undefined;
        }
        // The token includes the delimiters; show the Markdown inside them.
        const inner = leaf.text.slice(3, -3);
        return { contents: { kind: 'markdown', value: stripDocIndent(inner) } };
    }
}

/**
 * The declaration signature of an artifact, as written in source but without the body:
 * flags, concept reference, name, and clauses with their targets. Multiple clause targets use
 * the bracketed grammar form (`:extends [type, modelElement]`), a single one the plain form.
 */
function declarationSignature(artifact: Artifact): string | undefined {
    if (!artifact.concept && !artifact.name) {
        return undefined;
    }
    const parts: string[] = [];
    for (const flag of artifact.flags) {
        parts.push(`@${flag.flag?.$refText ?? ''}`);
    }
    if (artifact.concept) {
        parts.push(artifact.concept.$refText);
    }
    if (artifact.name) {
        parts.push(artifact.name);
    }
    for (const clause of artifact.clauses) {
        const name = clause.clause?.$refText ?? '';
        const targets = clause.targets.map(t => t.$refText).filter(t => t !== '');
        parts.push(targets.length > 1 ? `:${name} [${targets.join(', ')}]` : `:${name} ${targets[0] ?? ''}`.trimEnd());
    }
    return `\`${parts.join(' ')}\``;
}