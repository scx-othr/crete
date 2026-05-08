import { AstNode, AstNodeDescription, AstUtils, DefaultScopeComputation, DefaultScopeProvider, EMPTY_SCOPE, LangiumDocument, ReferenceInfo, Scope } from "langium";
import { Artifact, CreteAstType, Flag, Unit } from "./generated/ast.js";
import { dirname, join } from "path";

export class CreteScopeComputation extends DefaultScopeComputation {
    override async collectExportedSymbols(document: LangiumDocument<AstNode>): Promise<AstNodeDescription[]> {
        const unit = document.parseResult.value as Unit;
        const astNodeDescriptions: AstNodeDescription[] = [];
        this.collectArtifacts(unit.artifacts, "", document, astNodeDescriptions);
        return astNodeDescriptions;
    }

    private collectArtifacts(artifacts: Artifact[], root: string, document: LangiumDocument<AstNode>, astNodeDescriptions : AstNodeDescription[]) {
        for (const a of artifacts) {
            // TODO only if a carries @namespace
            // TODO wildcard imports
            if (a.name) {
                astNodeDescriptions.push(this.descriptions.createDescription(a, root + a.name, document));
                if (a.children && a.children.length > 0) {
                    this.collectArtifacts(a.children, root + a.name + ".", document, astNodeDescriptions);
                }
            }
        }
    }
}

export class CreteScopeProvider extends DefaultScopeProvider {
    override getScope(context: ReferenceInfo): Scope {
        const type = context.container.$type as keyof CreteAstType;
        const property = context.property;
        if (type === 'Import' && property === 'artifact') {
            return this.getExportedArtifactsFromFile(context);                 
        } else if (type === 'Artifact' && property === 'concept') {
            return this.getArtifactsInScope(context);
        } else if (type === 'Flag' && property === 'flag') {
            return this.getChildrenInScope(context, 'flag');
        } else if (type === 'Clause' && property === 'clause') {
            return this.getChildrenInScope(context, 'clause');
        } else if (type === 'Clause' && property === 'targets') {
            return this.getArtifactsInScope(context);
        } else if (type === 'Attribute' && property === 'attribute') {
            return this.getChildrenInScope(context, 'attribute');
        } else if (type === 'Reference' && property === 'reference') {
            return this.getChildrenInScope(context, 'reference');
        } else if (type === 'Reference' && property === 'targets') {
            return this.getArtifactsInScope(context);
        } else return EMPTY_SCOPE;
    }

    private getExportedArtifactsFromFile(context: ReferenceInfo): Scope {
        const document = AstUtils.getDocument(context.container);
        const unit = document.parseResult.value as Unit;
        const currentUri = document.uri;
        const currentDir = dirname(currentUri.path);
        const uris = new Set<string>();
        for (const imp of unit.imports) {
            const filePath = join(currentDir, imp.file);
            const uri = currentUri.with({ path: filePath });
            uris.add(uri.toString());
        }
        const astNodeDescriptions = this.indexManager.allElements('Artifact', uris).toArray();
        return this.createScope(astNodeDescriptions);
    }

    private getArtifactsInScope(context: ReferenceInfo): Scope {      
        const astNodeDescriptions: AstNodeDescription[] = [];
        this.addParentArtifactScopes(context.container, astNodeDescriptions);
        return this.createScope(astNodeDescriptions);
    }

    private addParentArtifactScopes(current: AstNode, astNodeDescriptions: AstNodeDescription[]) {
        const currentArtifact = current as Artifact;
        if (currentArtifact.name) {
            astNodeDescriptions.push(this.descriptions.createDescription(current, currentArtifact.name));
            for (const c of currentArtifact.children) {
                if (c.name) {
                    astNodeDescriptions.push(this.descriptions.createDescription(c, c.name));
                }
            }
        }    
        if (current.$container) {
            const parentType = current.$container.$type as keyof CreteAstType;
            if (parentType === 'Artifact') {
                this.addParentArtifactScopes(current.$container as Artifact, astNodeDescriptions);
            } else if (parentType === 'Unit') {
                const unit = current.$container as Unit;
                for (const imp of unit.imports) {
                    const a = imp.artifact.ref;
                    if (a) {
                        this.addQualifiedScope(a, "", astNodeDescriptions);
                        if (imp.wildcard) {
                            for (const c of a.children) {
                                this.addQualifiedScope(c, "", astNodeDescriptions);
                            }
                        }
                    }
                }
            }
        }        
    }

    private addQualifiedScope(root: Artifact, prefix: string, astNodeDescriptions: AstNodeDescription[]) {
        if (root.name) {
            astNodeDescriptions.push(this.descriptions.createDescription(root, prefix + root.name));
            for (const child of root.children) {
                this.addQualifiedScope(child, prefix + root.name + ".", astNodeDescriptions);
            }
        }
    }

    private getChildrenInScope(context: ReferenceInfo, childMetaType: string): Scope {
        const astNodeDescriptions: AstNodeDescription[] = [];
        const parentArtifact = context.container.$container as Artifact;
        const parentConcept = parentArtifact.concept.ref as Artifact; // TODO parent concept is sometimes Import here???
        for (const child of getAllConceptChildren(parentConcept).filter(c => c.concept.ref && c.concept.ref.name === childMetaType)) {
            if (child.name) {
                astNodeDescriptions.push(this.descriptions.createDescription(child, child.name));
            }
        }
        return this.createScope(astNodeDescriptions);
    }   
}

export function getAllConceptChildren(concept: Artifact): Artifact[] {
    const result: Artifact[] = [];
    collectAllConceptChildren(concept, result, []);
    return result;
}

export function getAllConceptFlags(concept: Artifact): Flag[] {
    const result: Flag[] = [];
    collectAllConceptFlags(concept, result, []);
    return result;
}

export function isCompatibleConcept(expectedConcept: Artifact, actualArtifact: Artifact): boolean {
    const superConcepts: Artifact[] = [];
    collectSuperConcepts(actualArtifact.concept.ref as Artifact, superConcepts);
    return superConcepts.includes(expectedConcept);
}

export function getSuperConcepts(concept: Artifact): Artifact[] {
    const superConcepts: Artifact[] = [];
    collectSuperConcepts(concept, superConcepts);
    return superConcepts;
}

function collectAllConceptChildren(concept: Artifact, result: Artifact[], visitedConcepts: Artifact[]): void {
    visitedConcepts.push(concept);
    if (concept.children) {
        for (const c of concept.children) {
            result.push(c);
        }
    }
    const extendsClause = concept.clauses?.find(c => c.clause.ref?.name === 'extends')
    if (extendsClause) {
        const superConcepts = extendsClause.targets.map(t => t.ref);
        for (const superConcept of superConcepts) {
            if (superConcept && !visitedConcepts.includes(superConcept)) {
                collectAllConceptChildren(superConcept, result, visitedConcepts)
            }
        }
    }
}

function collectAllConceptFlags(concept: Artifact, result: Flag[], visitedConcepts: Artifact[]): void {
    visitedConcepts.push(concept);
    if (concept.flags) {
        for (const f of concept.flags) {
            result.push(f);
        }
    }
    const extendsClause = concept.clauses?.find(c => c.clause.ref?.name === 'extends')
    if (extendsClause) {
        const superConcepts = extendsClause.targets.map(t => t.ref);
        for (const superConcept of superConcepts) {
            if (superConcept && !visitedConcepts.includes(superConcept)) {
                collectAllConceptFlags(superConcept, result, visitedConcepts)
            }
        }
    }
}

function collectSuperConcepts(concept: Artifact, result: Artifact[]): void {
    result.push(concept);
    const extendsClause = concept.clauses?.find(c => c.clause.ref?.name === 'extends')
    if (extendsClause) {
        const superConcepts = extendsClause.targets.map(t => t.ref);
        for (const superConcept of superConcepts) {
            if (superConcept && !result.includes(superConcept)) {
                collectSuperConcepts(superConcept, result)
            }
        }
    }
}

