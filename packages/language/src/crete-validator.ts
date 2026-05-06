import type { ValidationAcceptor, ValidationChecks } from 'langium';
import { type CreteAstType, Artifact, Import, Attribute, Reference, Clause } from './generated/ast.js';
import type { CreteServices } from './crete-module.js';
import { getAllConceptChildren, isCompatibleConcept } from './crete-scoping.js';

export function registerValidationChecks(services: CreteServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.CreteValidator;
    const checks: ValidationChecks<CreteAstType> = {
        Import: [ validator.wildcardImportHasChildren ],
        Artifact: [ validator.nonAbstractConcept, validator.allowedChildType, validator.named, validator.unnamed, validator.uniqueNameInScope, 
            validator.manyChild, validator.mandatoryChild, validator.mandatoryClause, validator.mandatoryAttribute, validator.mandatoryReference],
        Clause: [ validator.acyclicClause, validator.allowedClauseType, validator.manyClause ],
        Attribute: [ validator.allowedAttributeType, validator.manyAttribute ],
        Reference: [ validator.acyclicReference, validator.allowedReferenceType, validator.manyReference ]
    };
    registry.register(checks, validator);
}

export class CreteValidator {
    wildcardImportHasChildren(imp: Import, accept: ValidationAcceptor): void {
        if (imp.wildcard && imp.artifact.ref && imp.artifact.ref.children.length == 0) {
            accept('error', "Imported concept " + imp.artifact.$refText + " does not have children viable for a wildcard import.", { node: imp });
        }
    }

    nonAbstractConcept(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && concept.flags.some(f => f.flag.ref?.name === "abstract")) {
            accept('error', "Abstract concept " + concept?.name + " cannot be instantiated.", { node: artifact });
        }
    }

    allowedChildType(artifact: Artifact, accept: ValidationAcceptor): void {
        const parentConcept = artifact.concept.ref;
        if (parentConcept) {
            let index = -1;
            outer: for (const child of artifact.children) {
                index++;
                for (const childConcept of getAllConceptChildren(parentConcept)) {
                    if (childConcept.clauses.some(c => c.clause.$refText === "ofType" && isCompatibleConcept(c.targets[0].ref as Artifact, child))) {
                        continue outer;
                    }
                }
                accept('error', parentConcept?.name + " does not allow children of type " + child.concept.ref?.name + ".", { node: artifact, property: 'children', index: index });            
            }
        }
    }

    named(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    unnamed(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    uniqueNameInScope(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }
    
    manyChild(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    mandatoryChild(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    mandatoryClause(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    mandatoryAttribute(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    mandatoryReference(artifact: Artifact, accept: ValidationAcceptor): void {
        // TODO
    }

    allowedClauseType(clause: Clause, accept: ValidationAcceptor): void {
        const clauseArtifact = clause.clause.ref;
        if (clauseArtifact) {
            const expectedType = clauseArtifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
            if (expectedType) {
                let index = 0;
                for (const target of clause.targets) {
                    if (target.ref && !isCompatibleConcept(expectedType, target.ref)) {
                        accept('error', "incompatible type for value " + target.$refText + " of clause " + clauseArtifact.name + ": expected " + expectedType?.name + " but got " + target.ref.concept.$refText + ".", { node: clause, property: 'targets', index: index });
                    }
                    index++;
                }
            }            
        }
    }

    acyclicClause(clause: Clause, accept: ValidationAcceptor): void {
        const clauseConcept = clause.clause.ref;
        if (clauseConcept && clauseConcept.flags.some(f => f.flag.ref?.name === "acyclic")) {
            const reachableClauses: Clause[] = [];
            findReachableClauses(clause, clauseConcept, reachableClauses);
            if (reachableClauses.includes(clause)) {
                accept('error', "Cycle detected for acyclic clause " + clauseConcept.name + ".", { node: clause, property: 'targets' });
            }
        }
    }

    manyClause(clause: Clause, accept: ValidationAcceptor): void {
        // TODO
    }

    allowedAttributeType(attribute: Attribute, accept: ValidationAcceptor): void {
        const attributeArtifact = attribute.attribute.ref;
        if (attributeArtifact) {
            const expectedType = attributeArtifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref?.name;
            let index = 0;
            for (const value of attribute.values) {
                const type = typeof value;
                if (type != expectedType) {
                    accept('error', "incompatible type for value " + value + " of attribute " + attributeArtifact.name + ": expected " + expectedType + " but got " + type + ".", { node: attribute, property: 'values', index: index });
                }
                index++;
            }
        }
    }

    manyAttribute(attribute: Attribute, accept: ValidationAcceptor): void {
        // TODO
    }

    acyclicReference(reference: Reference, accept: ValidationAcceptor): void {
        const referenceConcept = reference.reference.ref;
        if (referenceConcept && referenceConcept.flags.some(f => f.flag.ref?.name === "acyclic")) {
            const reachableReferences: Reference[] = [];
            findReachableReferences(reference, referenceConcept, reachableReferences);
            if (reachableReferences.includes(reference)) {
                accept('error', "Cycle detected for acyclic reference " + referenceConcept.name + ".", { node: reference, property: 'targets' });
            }
        }
    }

    allowedReferenceType(reference: Reference, accept: ValidationAcceptor): void {
        const referenceArtifact = reference.reference.ref;
        if (referenceArtifact) {
            const expectedType = referenceArtifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
            if (expectedType) {
                let index = 0;
                for (const target of reference.targets) {
                    if (target.ref && !isCompatibleConcept(expectedType, target.ref)) {
                        accept('error', "incompatible type for value " + target.$refText + " of reference " + referenceArtifact.name + ": expected " + expectedType?.name + " but got " + target.ref.concept.$refText + ".", { node: reference, property: 'targets', index: index });
                    }
                    index++;
                }
            }            
        }
    }
    
    manyReference(reference: Reference, accept: ValidationAcceptor): void {
        // TODO
    } 
}

function findReachableClauses(clause: Clause, clauseConcept: Artifact, result: Clause[]): void {
    for (const target of clause.targets) {
        if (target.ref) {
            for (const c of target.ref.clauses) {
                if (c.clause.ref === clauseConcept) {
                    if (!result.includes(c)) {
                        result.push(c);
                        findReachableClauses(c, clauseConcept, result);
                    }
                }
            }
        }
    }
}

function findReachableReferences(reference: Reference, referenceConcept: Artifact, result: Reference[]): void {
    for (const target of reference.targets) {
        if (target.ref) {
            for (const r of target.ref.references) {
                if (r.reference.ref === referenceConcept) {
                    if (!result.includes(r)) {
                        result.push(r);
                        findReachableReferences(r, referenceConcept, result);
                    }
                }
            }
        }
    }
}
