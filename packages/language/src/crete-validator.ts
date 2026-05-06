import type { ValidationAcceptor, ValidationChecks } from 'langium';
import { type CreteAstType, type Artifact, isArtifact, Import, Attribute } from './generated/ast.js';
import type { CreteServices } from './crete-module.js';
import { getAllConceptChildren } from './crete-scoping.js';

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: CreteServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.CreteValidator;
    const checks: ValidationChecks<CreteAstType> = {
        Import: [ validator.wildcardImportHasChildren ],
        Artifact: [ validator.nonAbstractConcept, validator.allowedChildConcept ],
        Attribute: [ validator.primitiveAttributeType ]

    };
    registry.register(checks, validator);
}

/*
TODO:
-- M2 --
wildcard import must have children
attribute definition must refer to primitive
reference/clause/child definition must refer to concept

-- M1 --
attribute type must be compatible with primitive
reference type must be indicated concept type, or subclass thereof
named type must have a name
unnamed type must not have a name
mandatory clause/reference/attribute/child must have at least one value
clause/reference/attribute/child must be many to have more than one value
*/

/**
 * Implementation of custom validations.
 */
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

    allowedChildConcept(artifact: Artifact, accept: ValidationAcceptor): void {
        if (isArtifact(artifact.$container)) {
            const parentConcept = (artifact.$container as Artifact).concept.ref;
            const childConcept = artifact.concept.ref;
            if (parentConcept && childConcept) {
                for (const c of getAllConceptChildren(parentConcept)) {
                    if (c.concept.ref?.name === "child" && 
                            c.clauses.some(c => c.clause.ref?.name === "ofType" && c.targets.map(t => t.ref).includes(childConcept))) {
                        return;
                    }
                }
                accept('error', parentConcept?.name + " does not allow children of type " + childConcept?.name + ".", { node: artifact, property: 'children' });
            }
        }
    }

    primitiveAttributeType(attribute: Attribute, accept: ValidationAcceptor): void {
        
    }
}
