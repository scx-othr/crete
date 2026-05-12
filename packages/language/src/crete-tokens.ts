import { AstNode } from "langium";
import { AbstractSemanticTokenProvider, SemanticTokenAcceptor } from "langium/lsp";
import { isArtifact, isAttribute, isClause, isFlag, isReference } from "./generated/ast.js";
import { SemanticTokenTypes } from 'vscode-languageserver';

export class CreteSemanticTokenProvider extends AbstractSemanticTokenProvider {
    protected override highlightElement(node: AstNode, acceptor: SemanticTokenAcceptor): void {
        if (isArtifact(node)) {
            acceptor({ node, property: 'concept', type: SemanticTokenTypes.keyword });
            acceptor({ node, property: 'name', type: SemanticTokenTypes.type });
        }
        if (isFlag(node)) {
            acceptor({ node, property: 'flag', type: SemanticTokenTypes.decorator });
        }
        if (isClause(node)) {
            acceptor({ node, property: 'clause', type: SemanticTokenTypes.decorator });
            acceptor({ node, property: 'targets', type: SemanticTokenTypes.type });
        }
        if (isReference(node)) {
            acceptor({ node, property: 'reference', type: SemanticTokenTypes.property });
            acceptor({ node, property: 'targets', type: SemanticTokenTypes.type });
        }
        if (isAttribute(node)) {
            acceptor({ node, property: 'attribute', type: SemanticTokenTypes.property });
            if (node.values.length > 0) {
                const value = node.values[0];
                if (typeof value === "boolean") {
                    acceptor({ node, property: 'values', type: SemanticTokenTypes.keyword });
                } else if (typeof value === "number") {
                    acceptor({ node, property: 'values', type: SemanticTokenTypes.number });
                } else if (!value.trim().startsWith("<<") && !value.trim().endsWith(">>")) {
                    acceptor({ node, property: 'values', type: SemanticTokenTypes.string });
                }
            }
        }
    }
}