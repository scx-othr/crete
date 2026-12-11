import { AstNode, AstNodeDescription, AstUtils, DefaultScopeComputation, DefaultScopeProvider, EMPTY_SCOPE, LangiumDocument, ReferenceInfo, Scope } from "langium";
import { Artifact, CreteAstType, Flag, Import, isArtifact, isUnit, Unit } from "./generated/ast.js";
import { CreteBuiltinRegistry } from "./crete-builtin-registry.js";
import type { CreteServices } from "./crete-module.js";
import { dirname, join } from "path";

/**
 * Walk a tree of top-level artifacts and emit each named artifact under its dotted qualified name
 * (`crete`, `crete.core`, `crete.core.concept`, …). Shared by export computation and by the built-in
 * import scope so both agree on qualification.
 */
function collectQualified(artifacts: Artifact[], root: string, add: (artifact: Artifact, name: string) => void): void {
    for (const a of artifacts) {
        if (a.name) {
            add(a, root + a.name);
            if (a.children && a.children.length > 0) {
                collectQualified(a.children, root + a.name + '.', add);
            }
        }
    }
}

export class CreteScopeComputation extends DefaultScopeComputation {
    override async collectExportedSymbols(document: LangiumDocument<AstNode>): Promise<AstNodeDescription[]> {
        const unit = document.parseResult.value as Unit;
        const astNodeDescriptions: AstNodeDescription[] = [];
        this.collectArtifacts(unit.artifacts, "", document, astNodeDescriptions);
        return astNodeDescriptions;
    }

    private collectArtifacts(artifacts: Artifact[], root: string, document: LangiumDocument<AstNode>, astNodeDescriptions : AstNodeDescription[]) {
        collectQualified(artifacts, root, (a, name) => astNodeDescriptions.push(this.descriptions.createDescription(a, name, document)));
    }
}

export class CreteScopeProvider extends DefaultScopeProvider {

    constructor(services: CreteServices, protected readonly builtinRegistry: CreteBuiltinRegistry) {
        super(services);
    }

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

    /**
     * Scope of the artifact named by an import statement: only the artifacts exported by the file
     * referenced by *that* import, not by every import of the surrounding unit.
     */
    private getExportedArtifactsFromFile(context: ReferenceInfo): Scope {
        const imp = context.container as Import;
        if (!imp.file) {
            // Path-less import: resolve against the built-in registry, whose documents are loaded once.
            return this.getBuiltinScope();
        }
        const document = AstUtils.getDocument(imp);
        const currentUri = document.uri;
        const currentDir = dirname(currentUri.path);
        const uri = currentUri.with({ path: join(currentDir, imp.file) }).toString();
        const astNodeDescriptions = this.indexManager.allElements('Artifact', new Set<string>([uri])).toArray();
        return this.createScope(astNodeDescriptions);
    }

    /** Scope of a path-less `import crete.core`: everything exported by the registered built-in resources. */
    private getBuiltinScope(): Scope {
        const astNodeDescriptions: AstNodeDescription[] = [];
        for (const doc of this.builtinRegistry.builtinDocuments) {
            const unit = doc.parseResult.value as Unit;
            collectQualified(unit.artifacts, '', (a, name) => astNodeDescriptions.push(this.descriptions.createDescription(a, name, doc)));
        }
        return this.createScope(astNodeDescriptions);
    }

    private getArtifactsInScope(context: ReferenceInfo): Scope {      
        const astNodeDescriptions: AstNodeDescription[] = [];
        this.addArtifactScopes(context.container, astNodeDescriptions);
        return this.createScope(astNodeDescriptions);
    }

    private addArtifactScopes(current: AstNode, astNodeDescriptions: AstNodeDescription[]) {
        if (isArtifact(current)) {
            this.addQualifiedScope(current, "", astNodeDescriptions);
            for (const child of current.children) {
                this.addQualifiedScope(child, "", astNodeDescriptions);
            }
        }
        if (isArtifact(current.$container)) {
            this.addArtifactScopes(current.$container as Artifact, astNodeDescriptions);
        } else if (isUnit(current.$container)) {
            const unit = current.$container as Unit;
            // Top-level siblings of the same unit are visible unqualified, mirroring the artifact case.
            // Added before the imports so that local declarations shadow imported ones.
            for (const artifact of unit.artifacts) {
                this.addQualifiedScope(artifact, "", astNodeDescriptions);
            }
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

    /**
     * Completion fallback for flags whose artifact has no (resolved) concept yet: the flags declared
     * on every artifact visible from the current position, including inherited ones.
     */
    private getVisibleFlagsScope(context: ReferenceInfo): Scope {
        const byName = new Map<string, AstNodeDescription>();
        for (const artifact of this.collectVisibleArtifacts(context.container)) {
            for (const child of getAllConceptChildren(artifact)) {
                if (child.concept?.ref?.name === 'flag' && child.name && !byName.has(child.name)) {
                    byName.set(child.name, this.descriptions.createDescription(child, child.name));
                }
            }
        }
        return this.createScope([...byName.values()]);
    }

    /**
     * The artifact nodes visible from `current`, mirroring the visibility rules of
     * {@link addArtifactScopes}: the artifact subtree, every ancestor artifact, and — at unit level —
     * the unit's artifacts and wildcard-imported trees.
     */
    private collectVisibleArtifacts(current: AstNode): Artifact[] {
        const result = new Set<Artifact>();
        const addTree = (artifact: Artifact): void => {
            result.add(artifact);
            for (const child of artifact.children) {
                addTree(child);
            }
        };
        let node: AstNode | undefined = current;
        while (node !== undefined && !isUnit(node)) {
            if (isArtifact(node)) {
                addTree(node);
            }
            node = node.$container;
        }
        if (isUnit(node)) {
            for (const artifact of node.artifacts) {
                addTree(artifact);
            }
            for (const imp of node.imports) {
                const a = imp.artifact.ref;
                if (!a) {
                    continue;
                }
                addTree(a);
                if (imp.wildcard) {
                    for (const c of a.children) {
                        addTree(c);
                    }
                }
            }
        }
        return [...result];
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
        const parentConcept = parentArtifact?.concept?.ref as Artifact;
        if (!parentConcept) {
            // Flags precede the concept reference in the grammar (`@named concept C`), so while the
            // user types `@…` the concept is usually not known yet. Instead of offering nothing, fall
            // back to every flag visible in the surrounding scope — completion suggests, validation
            // still enforces which flags the eventual concept actually allows.
            if (childMetaType === 'flag') {
                return this.getVisibleFlagsScope(context);
            }
            return EMPTY_SCOPE;
        }
        // Match on the *resolved* meta-concept name, not a textual prefix of the reference:
        // a kernel reached through a differently-named import path keeps its features.
        for (const child of getAllConceptChildren(parentConcept).filter(c => c.concept?.ref?.name === childMetaType)) {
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

export function isCompatibleConcept(expectedConcept: Artifact | undefined, actualArtifact: Artifact | undefined): boolean {
    // Tolerate unresolved cross-references: a broken `:ofType` target or a partially-parsed artifact
    // must yield `false`, not a crash that collapses the whole validation pass into one error.
    if (!expectedConcept || !actualArtifact?.concept) return false;
    const superConcepts: Artifact[] = [];
    collectSuperConcepts(actualArtifact.concept?.ref as Artifact, superConcepts);
    return superConcepts.includes(expectedConcept);
}

export function getSuperConcepts(concept: Artifact): Artifact[] {
    const superConcepts: Artifact[] = [];
    collectSuperConcepts(concept, superConcepts);
    return superConcepts;
}

function collectAllConceptChildren(concept: Artifact, result: Artifact[], visitedConcepts: Artifact[]): void {
    if (!concept) return;
    visitedConcepts.push(concept);
    if (concept.children) {
        for (const c of concept.children) {
            if (c) result.push(c);
        }
    }
    const extendsClause = concept.clauses?.find(c => c.clause.$refText === 'extends')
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
    if (!concept) return;
    visitedConcepts.push(concept);
    if (concept.flags) {
        for (const f of concept.flags) {
            if (f) result.push(f);
        }
    }
    const extendsClause = concept.clauses?.find(c => c.clause.$refText === 'extends')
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
    if (!concept) return;
    result.push(concept);
    const extendsClause = concept.clauses?.find(c => c.clause.$refText === 'extends')
    if (extendsClause) {
        const superConcepts = extendsClause.targets.map(t => t.ref);
        for (const superConcept of superConcepts) {
            if (superConcept && !result.includes(superConcept)) {
                collectSuperConcepts(superConcept, result)
            }
        }
    }
}

