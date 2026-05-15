import type { ValidationAcceptor, ValidationChecks } from 'langium';
import { type CreteAstType, Artifact, Import, Attribute, Reference, Clause, isArtifact, Unit, isUnit } from './generated/ast.js';
import type { CreteServices } from './crete-module.js';
import { getAllConceptChildren, getAllConceptFlags, getSuperConcepts, isCompatibleConcept } from './crete-scoping.js';

export function registerValidationChecks(services: CreteServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.CreteValidator;
    const checks: ValidationChecks<CreteAstType> = {
        Import: [ validator.wildcardImportHasChildren ],
        Artifact: [ validator.nonAbstractConcept, validator.finalConcept, validator.rootConcept, validator.requiredFlag, validator.excludedFlag, 
            validator.allowedChildType, validator.named, validator.unnamed, validator.uniqueNameInScope, 
            validator.manyChild, validator.mandatoryChild, validator.mandatoryClause, validator.mandatoryAttribute, validator.mandatoryReference,
            validator.reflexiveClauseSameType, validator.oppositeClauseDefined, validator.reflexiveReferenceSameType, validator.oppositeReferenceDefined,
            validator.parenthesizedChildren,   
            validator.customConstraints ],
        Clause: [ validator.acyclicClause, validator.allowedClauseType, validator.manyClause,
            validator.uniqueClauseTargets, validator.reflexiveClauseTargets, validator.oppositeClauseTargets ],
        Attribute: [ validator.allowedAttributeType, validator.manyAttribute, validator.uniqueAttributeValues,validator.parenthesizedAttributes ],
        Reference: [ validator.acyclicReference, validator.allowedReferenceType, validator.manyReference, 
            validator.uniqueReferenceTargets, validator.reflexiveReferenceTargets, validator.oppositeReferenceTargets,
            validator.parenthesizedReferences ]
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

    finalConcept(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && getSuperConcepts(concept).some(c => c.name === "concept") &&
                artifact.clauses.some(c => c.targets && c.clause.ref?.name === "extends" && c.targets[0].ref?.flags.some(f => f.flag.ref?.name === "final"))) {
            accept('error', "Final concept " + artifact?.name + " cannot be extended.", { node: artifact });
        }
    }

    rootConcept(artifact: Artifact, accept: ValidationAcceptor): void {
        if (isUnit(artifact.$container)) {
            const concept = artifact.concept.ref;
            if (concept && !getAllConceptFlags(concept).some(c => c.flag.$refText === "root")) {
                accept('error', "Artifact of type " + concept.name + " is not allowed as root.", { node: artifact });
            }
        }
    }

    requiredFlag(artifact: Artifact, accept: ValidationAcceptor): void {
        for (const flag1 of artifact.flags) {
            const requires = flag1.flag.ref?.clauses.find(c => c.clause.ref?.name === "requires");
            if (requires) {
                const requiredFlagArtifacts = requires.targets.map(t => t.ref);
                for (const flag2 of artifact.flags) {
                    if (!requiredFlagArtifacts.includes(flag2.flag.ref)) {
                        accept('error', "Flag " + flag1.flag.ref?.name + " requires flag " + flag2.flag.ref?.name + ", which is not set.", { node: flag1 }); 
                    }
                }
            }
        }
    }

    excludedFlag(artifact: Artifact, accept: ValidationAcceptor): void {
        for (const flag1 of artifact.flags) {
            const excludes = flag1.flag.ref?.clauses.find(c => c.clause.ref?.name === "excludes");
            if (excludes) {
                const excludedFlagArtifacts = excludes.targets.map(t => t.ref);
                for (const flag2 of artifact.flags) {
                    if (excludedFlagArtifacts.includes(flag2.flag.ref)) {
                        accept('error', "Mutually exclusive flags " + flag1.flag.ref?.name + " and " + flag2.flag.ref?.name + ".", { node: flag1 }); 
                    }
                }
            }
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
        const concept = artifact.concept.ref;
        if (concept && !artifact.name && getAllConceptFlags(concept).some(f => f.flag.ref?.name === "named")) {
            accept('error', "Instance of named concept " + concept.name + " must have a name.", { node: artifact });            
        }
    }

    unnamed(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && artifact.name && getAllConceptFlags(concept).some(f => f.flag.ref?.name === "unnamed")) {
            accept('error', "Instance " + artifact.name + " of unnamed concept " + concept.name + " must not have a name.", { node: artifact, property: "name" });            
        }
    }

    uniqueNameInScope(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && artifact.name && getAllConceptFlags(concept).some(f => f.flag.ref?.name === "named")) {
            const childrenOfParent = isArtifact(artifact.$container) ? (artifact.$container as Artifact).children : (artifact.$container as Unit).artifacts;
            for (const c of childrenOfParent) {
                if (c !== artifact && c.name === artifact.name) {
                    accept('error', "Duplicate name " + artifact.name + " in parent scope", { node: artifact, property: "name" });            
                }
            }
        }
    }
    
    manyChild(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        const usedSingleChildConcepts: Artifact[] = [];
        if (concept) {
            const singleChildConcepts = getSuperConcepts(concept)
                .flatMap(sc => sc.children)
                .filter(c => c.flags && c.clauses && c.concept.ref?.name === "child" && !c.flags.some(f => f.flag.$refText === "many"))
                .map(c => c.clauses.find(x => x.clause.$refText === "ofType")?.targets[0].ref);
            for (const child of artifact.children) {
                const childConcept = child.concept.ref;
                if (childConcept) {
                    for (const superChildConcept of getSuperConcepts(childConcept)) {
                        if (superChildConcept && !singleChildConcepts.includes(superChildConcept)) {
                            continue;
                        }
                        if (usedSingleChildConcepts.includes(superChildConcept)) {
                            accept('error', "Multiple children of type " + childConcept.name + " for non-many child " + superChildConcept.name + ".", { node: child });            
                        } else {
                            usedSingleChildConcepts.push(superChildConcept);
                        }
                    }                    
                }
            }
        }
    }

    mandatoryChild(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept) {
            let mandatoryChildConcepts = getSuperConcepts(concept)
                .flatMap(sc => sc.children)
                .filter(c => c.flags && c.clauses && c.concept.ref?.name === "child" && c.flags.some(f => f.flag.$refText === "mandatory"))
                .map(c => c.clauses.find(x => x.clause.$refText === "ofType")?.targets[0].ref);
            for (const child of artifact.children) {
                const childConcept = child.concept.ref;
                if (childConcept) {
                    for (const superChildConcept of getSuperConcepts(childConcept)) {
                        mandatoryChildConcepts = mandatoryChildConcepts.filter(mcc => mcc !== superChildConcept);                                           
                    }                    
                }
            }
            for (const mcc of mandatoryChildConcepts) {
                if (mcc) {
                    accept('error', "No children of mandatory child type " + mcc.name + ".", { node: artifact });            
                }
            }
        }
    }

    mandatoryClause(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept) {
            let mandatoryClauseConcepts = getSuperConcepts(concept)
                .flatMap(sc => sc.children)
                .filter(c => c.flags && c.concept.ref?.name === "clause" && c.flags.some(f => f.flag.$refText === "mandatory"));
            for (const clause of artifact.clauses) {
                if (clause.clause.ref && mandatoryClauseConcepts.includes(clause.clause.ref) && clause.targets && clause.targets.length > 0) {
                    mandatoryClauseConcepts = mandatoryClauseConcepts.filter(mcc => mcc !== clause.clause.ref);                                    
                }                               
            }
            for (const mcc of mandatoryClauseConcepts) {
                if (mcc) {
                    accept('error', "No clauses of mandatory clause type " + mcc.name + ".", { node: artifact });            
                }
            }
        }
    }

    mandatoryAttribute(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept) {
            let mandatoryAttributeConcepts = getSuperConcepts(concept)
                .flatMap(sc => sc.children)
                .filter(c => c.flags && c.concept.ref?.name === "attribute" && c.flags.some(f => f.flag.$refText === "mandatory"));
            for (const attribute of artifact.attributes) {
                if (attribute.attribute.ref && mandatoryAttributeConcepts.includes(attribute.attribute.ref) && attribute.values && attribute.values.length > 0) {
                    mandatoryAttributeConcepts = mandatoryAttributeConcepts.filter(mcc => mcc !== attribute.attribute.ref);                                    
                }                               
            }
            for (const mcc of mandatoryAttributeConcepts) {
                if (mcc) {
                    accept('error', "No values for mandatory attribute type " + mcc.name + ".", { node: artifact });            
                }
            }
        }
    }

    mandatoryReference(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept) {
            let mandatoryReferenceConcepts = getSuperConcepts(concept)
                .flatMap(sc => sc.children)
                .filter(c => c.flags && c.concept.ref?.name === "reference" && c.flags.some(f => f.flag.$refText === "mandatory"));
            for (const reference of artifact.references) {
                if (reference.reference.ref && mandatoryReferenceConcepts.includes(reference.reference.ref) && reference.targets && reference.targets.length > 0) {
                    mandatoryReferenceConcepts = mandatoryReferenceConcepts.filter(mcc => mcc !== reference.reference.ref);                                    
                }                               
            }
            for (const mrc of mandatoryReferenceConcepts) {
                if (mrc) {
                    accept('error', "No targets of mandatory reference type " + mrc.name + ".", { node: artifact });            
                }
            }
        }
    }

    reflexiveClauseSameType(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        const parent = artifact.$container as Artifact;
        if (concept && getSuperConcepts(concept).some(c => c.name === "clause") && artifact.flags.some(f => f.flag.ref?.name === "reflexive")) {
            const reflexiveType = artifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
            if (reflexiveType != parent) {
                accept('error', "Reflexive clause " + artifact.name + " must refer to concept " + parent.name + " via ofType.", { node: artifact });      
            }
        }
    }

    oppositeClauseDefined(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && getSuperConcepts(concept).some(c => c.name === "clause")) {
            const parent = artifact.$container as Artifact;
            for (const clause of artifact.clauses.filter(c => c.clause.ref?.name === "oppositeOf")) {
                const oppClause = clause.targets[0].ref;
                const oppConcept = artifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
                if (oppClause && oppConcept) {
                    if (!(oppConcept.children.some(c => getSuperConcepts(concept).some(c => c.name === "clause") && 
                            c.clauses.some(x => x.clause.$refText === "ofType" && x.targets[0].ref === parent) &&
                            c.clauses.some(x => x.clause.$refText === "oppositeOf" && x.targets[0].ref === artifact)))) {
                        accept('error', "The opposite of clause " + artifact.name + " is not defined in " + oppConcept.name + ".", { node: artifact });      
                    }
                }
            }
        }
    }

    reflexiveReferenceSameType(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        const parent = artifact.$container as Artifact;
        if (concept && getSuperConcepts(concept).some(c => c.name === "reference") && artifact.flags.some(f => f.flag.ref?.name === "reflexive")) {
            const reflexiveType = artifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
            if (reflexiveType != parent) {
                accept('error', "Reflexive reference " + artifact.name + " must refer to  concept " + parent.name + " via ofType.", { node: artifact });      
            }
        }
    }

    oppositeReferenceDefined(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && getSuperConcepts(concept).some(c => c.name === "reference")) {
            const parent = artifact.$container as Artifact;
            for (const clause of artifact.clauses.filter(c => c.clause.ref?.name === "oppositeOf")) {
                const oppClause = clause.targets[0].ref;
                const oppConcept = artifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
                if (oppClause && oppConcept) {
                    if (!(oppConcept.children.some(c => getSuperConcepts(concept).some(c => c.name === "reference") && 
                            c.clauses.some(x => x.clause.$refText === "ofType" && x.targets[0].ref === parent) &&
                            c.clauses.some(x => x.clause.$refText === "oppositeOf" && x.targets[0].ref === artifact)))) {
                        accept('error', "The opposite of reference " + artifact.name + " is not defined in " + oppConcept.name + ".", { node: artifact });      
                    }
                }
            }
        }
    }

    parenthesizedChildren(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept && isArtifact(artifact.$container)) {
            const superConcepts = getSuperConcepts(concept);
            const parent = artifact.$container as Artifact;
            const parentConcept = parent.concept.ref;
            if (parentConcept) {
                const childType = getSuperConcepts(parentConcept).flatMap(c => c.children).find(c => c.concept.ref?.name === "child" && superConcepts.includes(c.clauses.find(x => x.clause.ref?.name === "ofType")?.targets[0].ref as Artifact));
                if (childType) {
                    const parentText = parent.$cstNode?.text;
                    const artifactText = artifact.$cstNode?.text;
                    if (parentText && artifactText) {       
                        const expectedlyParenthesized = childType.flags.some(f => f.flag.ref?.name === "parenthesized");
                        let prefix = parentText.substring(0, parentText.indexOf(artifactText));
                        for (let i = 0; i < parent.children.indexOf(artifact); i++) {
                            prefix = prefix.replace(parent.children[i].$cstNode?.text ?? "", "");
                        }
                        parent.attributes.forEach(r => prefix = prefix.replace(r.$cstNode?.text ?? "", ""));
                        parent.references.forEach(r => prefix = prefix.replace(r.$cstNode?.text ?? "", ""));
                        const actuallyParenthesized = prefix.lastIndexOf("{") < prefix.lastIndexOf("(");                        
                        if (expectedlyParenthesized && !actuallyParenthesized) {
                            accept('error', "Artifact of parenthesized child type " + concept.name + " must be declared within parentheses.", { node: artifact }); 
                        } else if (!expectedlyParenthesized && actuallyParenthesized) {
                            accept('error', "Artifact of non-parenthesized child type " + concept.name + " must be declared within curly braces.", { node: artifact }); 
                        }
                    }                    
                }                
            }
        }
    }

    customConstraints(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept) {
            for (const child of getAllConceptChildren(concept)) {
                if (child.concept.ref?.name === "constraint") {
                    const body = child.attributes.find(a => a.attribute.$refText === "body")?.values[0];
                    const errorMessage = child.attributes.find(a => a.attribute.$refText === "errorMessage")?.values[0];
                    const weak = child.flags.some(f => f.flag.$refText === "weak");
                    if (errorMessage && body && (body as string).trim().startsWith("{{") && (body as string).trim().endsWith("}}")) {
                        const script = (body as string).trim().substring(2, (body as string).length - 2).trim();
                        const self = artifactProxy(artifact);
                        const result = evaluateJs(script, {"self": self});
                        if (!result) {
                            accept(weak ? 'warning' : 'error', errorMessage as string, { node: artifact, property: 'name' }); 
                        }
                    }
                }
            }
        }
    }

    allowedClauseType(clause: Clause, accept: ValidationAcceptor): void {
        const clauseArtifact = clause.clause.ref;
        if (clauseArtifact) {
            const expectedType = clauseArtifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref;
            if (expectedType) {
                let index = 0;
                for (const target of clause.targets) {
                    if (target.ref && !isCompatibleConcept(expectedType, target.ref)) {
                        accept('error', "Incompatible type for value " + target.$refText + " of clause " + clauseArtifact.name + ": expected " + expectedType?.name + " but got " + target.ref.concept.$refText + ".", { node: clause, property: 'targets', index: index });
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
        const clauseConcept = clause.clause.ref;
        if (clauseConcept && !clauseConcept.flags.some(f => f.flag.ref?.name === "many") && clause.targets && clause.targets.length > 1) {
            accept('error', "Multiple targets for non-many clause " + clauseConcept.name + ".", { node: clause });            
        }
    }

    uniqueClauseTargets(clause: Clause, accept: ValidationAcceptor): void {
        if (clause.clause.ref && clause.clause.ref.flags.some(f => f.flag.$refText === "unique")) {
            const targets = clause.targets.map(t => t.ref).filter(t => t !== undefined);
            if ((new Set(targets)).size !== targets.length) {
                accept('error', "No duplicate targets are allowed for unique clause " + clause.clause.$refText + ".", { node: clause });          
            }
        }        
    }

    reflexiveClauseTargets(clause: Clause, accept: ValidationAcceptor): void {
        if (clause.clause.ref && clause.clause.ref.flags.some(f => f.flag.$refText === "reflexive")) {
            const clauseName = clause.clause.$refText;
            const parent = clause.$container;
            let index = 0;
            for (const target of clause.targets.map(t => t.ref).filter(t => t != undefined)) {
                if (!target.clauses.some(x => x.clause.$refText === clauseName && x.targets.map(t => t.ref).includes(parent))) {
                    accept('error', "Opposite of reflexive clause " + clauseName + " from " + target.name + " to " + parent.name + " is missing.", { node: clause, property: 'targets', index: index });  
                }
                index++;
            }
        }
    }

    oppositeClauseTargets(clause: Clause, accept: ValidationAcceptor): void {
        const oppositeClause = clause.clause.ref?.clauses.find(x => x.clause.$refText === "oppositeOf");
        if (oppositeClause) {
            const parent = clause.$container;
            const oppositeClauseName = oppositeClause.targets[0].ref?.name;
            if (oppositeClauseName) {
                let index = 0;
                for (const target of clause.targets.map(t => t.ref).filter(t => t != undefined)) {
                    if (!target.clauses.some(x => x.clause.$refText === oppositeClauseName && x.targets.map(t => t.ref).includes(parent))) {
                        accept('error', "Opposite clause " + oppositeClauseName + " from " + target.name + " to " + parent.name + " is missing.", { node: clause, property: 'targets', index: index });  
                    }
                    index++;
                }
            }            
        }
    }

    allowedAttributeType(attribute: Attribute, accept: ValidationAcceptor): void {
        const attributeArtifact = attribute.attribute.ref;
        if (attributeArtifact) {
            const expectedType = attributeArtifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0].ref?.name;
            let index = 0;
            for (const value of attribute.values) {
                const type = typeof value;
                if (type != expectedType && !(expectedType === "script" && typeof value === "string" && value.startsWith("{{") && value.endsWith("}}"))) {
                    accept('error', "Incompatible type for value " + value + " of attribute " + attributeArtifact.name + ": expected " + expectedType + " but got " + type + ".", { node: attribute, property: 'values', index: index });
                }
                index++;
            }
        }
    }

    manyAttribute(attribute: Attribute, accept: ValidationAcceptor): void {
        const attributeConcept = attribute.attribute.ref;
        if (attributeConcept && !attributeConcept.flags.some(f => f.flag.ref?.name === "many") && attribute.values && attribute.values.length > 1) {
            accept('error', "Multiple values for non-many attribute " + attributeConcept.name + ".", { node: attribute });            
        }
    }

    uniqueAttributeValues(attribute: Attribute, accept: ValidationAcceptor): void {
        if (attribute.attribute.ref && attribute.attribute.ref.flags.some(f => f.flag.$refText === "unique")) {
            const values = attribute.values.filter(t => t !== undefined);
            if ((new Set(values)).size !== values.length) {
                accept('error', "No duplicate values are allowed for unique attribute " + attribute.attribute.$refText + ".", { node: attribute });          
            }
        }  
    }

    parenthesizedAttributes(attribute: Attribute, accept: ValidationAcceptor): void {
        const parent = attribute.$container as Artifact;
        const attributeType = attribute.attribute.ref;        
        const parentText = parent.$cstNode?.text;
        const attributeText = attribute.$cstNode?.text;
        if (attributeType && parentText && attributeText) {       
            const expectedlyParenthesized = attributeType.flags.some(f => f.flag.ref?.name === "parenthesized");
            let prefix = parentText.substring(0, parentText.indexOf(attributeText));
            for (let i = 0; i < parent.attributes.indexOf(attribute); i++) {
                prefix = prefix.replace(parent.attributes[i].$cstNode?.text ?? "", "");
            }
            parent.children.forEach(c => prefix = prefix.replace(c.$cstNode?.text ?? "", ""));
            parent.references.forEach(r => prefix = prefix.replace(r.$cstNode?.text ?? "", ""));
            const actuallyParenthesized = prefix.lastIndexOf("{") < prefix.lastIndexOf("(");                        
            if (expectedlyParenthesized && !actuallyParenthesized) {
                accept('error', "Attribute of parenthesized type " + attributeType.name + " must be declared within parentheses.", { node: attribute }); 
            } else if (!expectedlyParenthesized && actuallyParenthesized) {
                accept('error', "Attribute of non-parenthesized type " + attributeType.name + " must be declared within curly braces.", { node: attribute }); 
            }
        }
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
                        accept('error', "Incompatible type for value " + target.$refText + " of reference " + referenceArtifact.name + ": expected " + expectedType?.name + " but got " + target.ref.concept.$refText + ".", { node: reference, property: 'targets', index: index });
                    }
                    index++;
                }
            }            
        }
    }
    
    manyReference(reference: Reference, accept: ValidationAcceptor): void {
        const referenceConcept = reference.reference.ref;
        if (referenceConcept && !referenceConcept.flags.some(f => f.flag.ref?.name === "many") && reference.targets && reference.targets.length > 1) {
            accept('error', "Multiple targets for non-many reference " + referenceConcept.name + ".", { node: reference });            
        }
    }

    uniqueReferenceTargets(reference: Reference, accept: ValidationAcceptor): void {
        if (reference.reference.ref && reference.reference.ref.flags.some(f => f.flag.$refText === "unique")) {
            const targets = reference.targets.map(t => t.ref).filter(t => t !== undefined);
            if ((new Set(targets)).size !== targets.length) {
                accept('error', "No duplicate targets are allowed for unique reference " + reference.reference.$refText + ".", { node: reference });          
            }
        }  
    }

    reflexiveReferenceTargets(reference: Reference, accept: ValidationAcceptor): void {
        if (reference.reference.ref && reference.reference.ref.flags.some(f => f.flag.$refText === "reflexive")) {
            const refName = reference.reference.$refText;
            const parent = reference.$container;
            let index = 0;
            for (const target of reference.targets.map(t => t.ref).filter(t => t != undefined)) {
                if (!target.references.some(x => x.reference.$refText === refName && x.targets.map(t => t.ref).includes(parent))) {
                    accept('error', "Opposite of reflexive reference " + refName + " from " + target.name + " to " + parent.name + " is missing.", { node: reference, property: 'targets', index: index });  
                }
                index++;
            }
        }
    }

    oppositeReferenceTargets(reference: Reference, accept: ValidationAcceptor): void {
        const oppositeRef = reference.reference.ref?.clauses.find(x => x.clause.$refText === "oppositeOf");
        if (oppositeRef) {
            const parent = reference.$container;
            const oppositeRefName = oppositeRef.targets[0].ref?.name;
            if (oppositeRefName) {
                let index = 0;
                for (const target of reference.targets.map(t => t.ref).filter(t => t != undefined)) {
                    if (!target.references.some(x => x.reference.$refText === oppositeRefName && x.targets.map(t => t.ref).includes(parent))) {
                        accept('error', "Opposite reference " + oppositeRefName + " from " + target.name + " to " + parent.name + " is missing.", { node: reference, property: 'targets', index: index });  
                    }
                    index++;
                }
            }            
        }
    }

    parenthesizedReferences(reference: Reference, accept: ValidationAcceptor): void {
        const parent = reference.$container as Artifact;
        const refType = reference.reference.ref;        
        const parentText = parent.$cstNode?.text;
        const refText = reference.$cstNode?.text;
        if (refType && parentText && refText) {       
            const expectedlyParenthesized = refType.flags.some(f => f.flag.ref?.name === "parenthesized");
            let prefix = parentText.substring(0, parentText.indexOf(refText));
            for (let i = 0; i < parent.references.indexOf(reference); i++) {
                prefix = prefix.replace(parent.references[i].$cstNode?.text ?? "", "");
            }
            parent.children.forEach(c => prefix = prefix.replace(c.$cstNode?.text ?? "", ""));
            parent.attributes.forEach(a => prefix = prefix.replace(a.$cstNode?.text ?? "", ""));
            const actuallyParenthesized = prefix.lastIndexOf("{") < prefix.lastIndexOf("(");                        
            if (expectedlyParenthesized && !actuallyParenthesized) {
                accept('error', "Reference of parenthesized type " + refType.name + " must be declared within parentheses.", { node: reference }); 
            } else if (!expectedlyParenthesized && actuallyParenthesized) {
                accept('error', "Reference of non-parenthesized type " + refType.name + " must be declared within curly braces.", { node: reference }); 
            }
        }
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

function evaluateJs(
    script: string,
    context: Record<string, unknown>
): unknown {
    const names = Object.keys(context);
    const values = Object.values(context);
    const fn = new Function(
        ...names,
        (script.includes(";") || script.includes("return")) ? script : `return (${script});`
    );
    return fn(...values);
}

function artifactProxy(artifact: Artifact | undefined) {
    if (artifact === undefined) return undefined;
    return new Proxy(artifact, {
        get(_, prop) {
            if (prop === "name") {
                return artifact.name;
            }
            if (prop === "concept") {
                return artifactProxy(artifact.concept.ref);
            }
            if (prop === "children") {
                return artifact.children.map(c => artifactProxy(c));
            }
            if (prop === "parent") {
                return isArtifact(artifact.$container) ? artifactProxy(artifact.$container) : undefined;
            }
            if (prop === "root") {
                let current = artifact;
                while (isArtifact(artifact.$container)) {
                    current = artifact.$container;
                }
                return current;
            }

            if (artifact.flags.some(f => f.flag.$refText === prop)) {
                return true;
            }

            const clause = artifact.clauses.find(c => c.clause.$refText === prop);
            if (clause) {
                const many = clause.clause.ref?.flags.some(f => f.flag.$refText === "many");
                return many ? clause.targets.map(t => artifactProxy(t.ref)).filter(t => t !== undefined) : artifactProxy(clause.targets[0].ref);
            }

            const attribute = artifact.attributes.find(a => a.attribute.$refText === prop);
            if (attribute) {
                const many = attribute.attribute.ref?.flags.some(f => f.flag.$refText === "many");
                return many ? attribute.values : attribute.values[0];
            }

            const reference = artifact.references.find(r => r.reference.$refText === prop);
            if (reference) {
                const many = reference.reference.ref?.flags.some(f => f.flag.$refText === "many");
                return many ? reference.targets.map(t => artifactProxy(t.ref)).filter(t => t !== undefined) : artifactProxy(reference.targets[0].ref);
            }

            return undefined;
        }
    });
}