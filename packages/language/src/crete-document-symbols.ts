import type { LangiumDocument } from 'langium';
import { SymbolKind, type DocumentSymbol } from 'vscode-languageserver';
import type { CreteServices } from './crete-module.js';
import { isUnit, type Artifact } from './generated/ast.js';

/**
 * Outline (document symbols): one nested entry per artifact — the same granularity as the diagram's
 * boxes — labeled `concept name` (e.g. `package y`). The selection range sits on the name token, so
 * the outline follows the editor cursor there, as for every Langium language.
 */
export class CreteDocumentSymbolProvider {
    constructor(private readonly services: CreteServices) {}

    getSymbols(document: LangiumDocument): Promise<DocumentSymbol[]> {
        const unit = document.parseResult?.value;
        return Promise.resolve(isUnit(unit) ? unit.artifacts.map(artifact => this.symbol(artifact, document)) : []);
    }

    private symbol(artifact: Artifact, document: LangiumDocument): DocumentSymbol {
        const cst = artifact.$cstNode;
        if (cst === undefined) {
            return { name: this.label(artifact), kind: SymbolKind.Class, range: FALLBACK, selectionRange: FALLBACK };
        }
        return {
            name: this.label(artifact),
            kind: this.services.shared.lsp.NodeKindProvider.getSymbolKind(artifact),
            range: cst.range,
            selectionRange: this.nameRange(artifact) ?? cst.range,
            children: this.children(artifact, document)
        };
    }

    private children(artifact: Artifact, document: LangiumDocument): DocumentSymbol[] | undefined {
        if (artifact.children.length === 0) {
            return undefined;
        }
        return artifact.children.map(child => this.symbol(child, document));
    }

    /** `concept name`, e.g. `package y`. */
    private label(artifact: Artifact): string {
        const parts = [this.conceptText(artifact), artifact.name].filter((part): part is string => part !== undefined && part !== '');
        return parts.length > 0 ? parts.join(' ') : '?';
    }

    private conceptText(artifact: Artifact): string | undefined {
        return artifact.concept.ref?.name ?? artifact.concept.$refText;
    }

    private nameRange(artifact: Artifact): DiagramRange | undefined {
        return this.services.references.NameProvider.getNameNode(artifact)?.range;
    }
}

const FALLBACK: DiagramRange = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

/** Zero-based text range, structurally compatible with LSP `Range`. */
interface DiagramRange {
    start: { line: number; character: number };
    end: { line: number; character: number };
}