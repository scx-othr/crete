import type { ValidationAcceptor, ValidationChecks, Reference as CrossReference } from 'langium';
import { type CreteAstType, Artifact, Import, Attribute, Reference, Clause, isArtifact, Unit, isUnit } from './generated/ast.js';
import type { CreteServices } from './crete-module.js';
import { getAllConceptChildren, getAllConceptFlags, getSuperConcepts, isCompatibleConcept } from './crete-scoping.js';
import { evaluateConstraint, RESERVED_FEATURE_NAMES } from './crete-proxy.js';

export function registerValidationChecks(services: CreteServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.CreteValidator;
    const checks: ValidationChecks<CreteAstType> = {
        Import: [ validator.wildcardImportHasChildren ],
        Artifact: [ validator.nonAbstractConcept, validator.finalConcept, validator.queryDeclaration,
            validator.abstractQueryOwner, validator.abstractQueryImplemented,
            validator.finalQueryNotOverridden, validator.overrideQueryDeclaredInSuper,
            validator.rootConcept, validator.requiredFlag, validator.excludedFlag,
            validator.allowedChildType, validator.named, validator.unnamed, validator.uniqueNameInScope,
            validator.manyChild, validator.mandatoryChild, validator.mandatoryClause, validator.mandatoryAttribute, validator.mandatoryReference,
            validator.reflexiveClauseSameType, validator.oppositeClauseDefined, validator.reflexiveReferenceSameType, validator.oppositeReferenceDefined,
            validator.reservedFeatureName, validator.constraintDeclaration, validator.customConstraints ],
        Clause: [ validator.acyclicClause, validator.allowedClauseType, validator.manyClause,
            validator.uniqueClauseTargets, validator.reflexiveClauseTargets, validator.oppositeClauseTargets ],
        Attribute: [ validator.allowedAttributeType, validator.manyAttribute, validator.uniqueAttributeValues ],
        Reference: [ validator.acyclicReference, validator.allowedReferenceType, validator.manyReference,
            validator.uniqueReferenceTargets, validator.reflexiveReferenceTargets, validator.oppositeReferenceTargets ]
    };
    registry.register(checks, validator);
}

export class CreteValidator {

    // ---- Structure, flags and naming ----------------------------------------------------------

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
        if (concept && getSuperConcepts(concept).some(c => c.name === "concept")) {
            for (const clause of artifact.clauses) {
                if (clause.clause.ref?.name !== "extends") continue;
                for (const target of clause.targets) {
                    if (target.ref?.flags.some(f => f.flag.ref?.name === "final")) {
                        // Name the final concept being extended, not the offending subclass.
                        accept('error', `Final concept ${target.ref.name} cannot be extended.`, { node: clause, property: 'targets' });
                    }
                }
            }
        }
    }

    // ---- Query modifiers: abstract / final / override -----------------------------------------
    //
    // Keyed on the kernel `query` concept, like the other kernel-name checks. Three rules:
    //   1. `queryDeclaration`           — abstract ⇏ body, non-abstract ⇏ no body;
    //   2. `abstractQueryOwner`         — abstract queries only inside abstract concepts;
    //      `abstractQueryImplemented`   — non-abstract concepts implement every inherited
    //                                     abstract query (Java: no abstract methods in a
    //                                     concrete class);
    //   3. `finalQueryNotOverridden` / `overrideQueryDeclaredInSuper` — finality and the
    //      optional `@override` annotation.

    private isQueryArtifact(artifact: Artifact): boolean {
        const concept = artifact.concept.ref;
        return !!concept && getSuperConcepts(concept).some(c => c.name === "query");
    }

    private hasQueryFlag(artifact: Artifact, name: string): boolean {
        return artifact.flags.some(f => f.flag.ref?.name === name);
    }

    /** Abstract queries must not have a body; non-abstract queries must have one. */
    queryDeclaration(artifact: Artifact, accept: ValidationAcceptor): void {
        if (!this.isQueryArtifact(artifact)) return;
        const isAbstract = this.hasQueryFlag(artifact, "abstract");
        const hasBody = artifact.attributes.some(a => a.attribute.ref?.name === "body" && a.values.length > 0);
        if (isAbstract && hasBody) {
            accept('error', `Abstract query "${artifact.name}" must not have a body.`, { node: artifact, property: 'name' });
        } else if (!isAbstract && !hasBody) {
            accept('error', `Query "${artifact.name}" is not abstract and must have a body (or be marked @abstract).`, { node: artifact, property: 'name' });
        }
    }

    /** An abstract query may only be declared inside an abstract concept. */
    abstractQueryOwner(artifact: Artifact, accept: ValidationAcceptor): void {
        if (!this.isQueryArtifact(artifact) || !this.hasQueryFlag(artifact, "abstract")) return;
        const owner = artifact.$container;
        if (!isArtifact(owner)) return;
        if (!owner.flags.some(f => f.flag.ref?.name === "abstract")) {
            accept('error', `Abstract query "${artifact.name}" requires an abstract concept: only @abstract concepts may declare abstract queries.`, { node: artifact, property: 'name' });
        }
    }

    /** A non-abstract concept must redeclare every abstract query it inherits (with a body). */
    abstractQueryImplemented(artifact: Artifact, accept: ValidationAcceptor): void {
        // Runs on concept declarations — the same keying as `finalConcept`.
        const concept = artifact.concept.ref;
        if (!concept || !getSuperConcepts(concept).some(c => c.name === "concept")) return;
        if (artifact.flags.some(f => f.flag.ref?.name === "abstract")) return; // abstract concepts may leave queries abstract
        const ownQueryNames = new Set(
            artifact.children
                .filter(c => c.concept?.ref?.name === "query" && c.name)
                .map(c => c.name as string)
        );
        const reported = new Set<string>();
        for (const inherited of getAllConceptChildren(artifact)) {
            if (inherited.$container === artifact) continue; // own children, not inherited
            if (inherited.concept?.ref?.name !== "query" || !inherited.name) continue;
            if (!this.hasQueryFlag(inherited, "abstract")) continue;
            if (ownQueryNames.has(inherited.name) || reported.has(inherited.name)) continue;
            reported.add(inherited.name);
            accept('error', `Concept "${artifact.name}" is not abstract and must implement inherited abstract query "${inherited.name}" with a body.`, { node: artifact, property: 'name' });
        }
    }

    /** A query that redeclares a `@final` query of any supertype is rejected. */
    finalQueryNotOverridden(artifact: Artifact, accept: ValidationAcceptor): void {
        if (!this.isQueryArtifact(artifact) || !artifact.name) return;
        const owner = artifact.$container;
        if (!isArtifact(owner)) return;
        for (const inherited of getAllConceptChildren(owner)) {
            if (inherited === artifact) continue;
            if (inherited.concept?.ref?.name !== "query" || inherited.name !== artifact.name) continue;
            if (this.hasQueryFlag(inherited, "final")) {
                accept('error', `Final query "${artifact.name}" cannot be overridden.`, { node: artifact, property: 'name' });
            }
        }
    }

    /** `@override` requires a same-named query defined (or inherited) by a supertype. */
    overrideQueryDeclaredInSuper(artifact: Artifact, accept: ValidationAcceptor): void {
        if (!this.isQueryArtifact(artifact) || !artifact.name) return;
        if (!this.hasQueryFlag(artifact, "override")) return;
        const owner = artifact.$container;
        if (!isArtifact(owner)) return;
        const declaredInSuper = getAllConceptChildren(owner).some(
            c => c !== artifact && c.concept?.ref?.name === "query" && c.name === artifact.name
        );
        if (!declaredInSuper) {
            accept('error', `Query "${artifact.name}" is marked @override, but no supertype defines it.`, { node: artifact, property: 'name' });
        }
    }

    rootConcept(artifact: Artifact, accept: ValidationAcceptor): void {
        if (isUnit(artifact.$container)) {
            const concept = artifact.concept.ref;
            if (concept && !getAllConceptFlags(concept).some(c => c.flag.$refText === "rootable")) {
                accept('error', "Artifact of type " + concept.name + " is not allowed as root.", { node: artifact });
            }
        }
    }

    requiredFlag(artifact: Artifact, accept: ValidationAcceptor): void {
        for (const flag1 of artifact.flags) {
            const requires = flag1.flag.ref?.clauses.find(c => c.clause.ref?.name === "requires");
            if (requires) {
                const requiredFlagArtifacts = requires.targets.map(t => t.ref);
                for (const flag2 of requiredFlagArtifacts) {
                    if (!artifact.flags.some(f => f.flag.ref === flag2)) {
                        accept('error', "Flag " + flag1.flag.ref?.name + " requires flag " + flag2?.name + ", which is not set.", { node: flag1 });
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
                    if (childConcept.clauses.some(c => c.clause.$refText === "ofType" && isCompatibleConcept(c.targets[0]?.ref as Artifact, child))) {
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

    reservedFeatureName(artifact: Artifact, accept: ValidationAcceptor): void {
        // No exemption for the kernel: it declares the top-level-permission flag `@rootable`, not a
        // feature named `root`, so one and the same rule binds kernel, custom kernels such as
        // `example/crete2/crete2.crete`, and every authored language.
        // Only *metamodel feature declarations*: a flag/attribute/clause/reference that is a child of a
        // `concept`. Model instances are exempt --- an ER `attribute name` inside an `entity` is a domain
        // element whose identifier happens to be "name", not a custom feature that would be shadowed.
        const container = artifact.$container;
        if (!isArtifact(container) || container.concept?.ref?.name !== "concept") return;
        const concept = artifact.concept.ref;
        if (!concept || !["attribute", "flag", "clause", "reference"].includes(concept.name ?? "")) return;
        const featureName = artifact.name;
        if (featureName && RESERVED_FEATURE_NAMES.includes(featureName)) {
            accept('error',
                `"${featureName}" is a reserved name: every artifact already exposes "${featureName}" through the semantic adapter, which shadows a feature of the same name. Choose another name for this ${concept.name}.`,
                { node: artifact, property: 'name' });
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

    // ---- Cardinality on children --------------------------------------------------------------

    manyChild(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        const usedSingleChildConcepts: Artifact[] = [];
        if (concept) {
            const singleChildConcepts = getSuperConcepts(concept)
                .flatMap(sc => sc.children)
                .filter(c => c.flags && c.clauses && c.concept.ref?.name === "child" && !c.flags.some(f => f.flag.$refText === "many"))
                .map(c => c.clauses.find(x => x.clause.$refText === "ofType")?.targets[0]?.ref);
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
                .map(c => c.clauses.find(x => x.clause.$refText === "ofType")?.targets[0]?.ref);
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

    // ---- Reflexive / opposite on DECLARATIONS (parameterised over clause | reference) ----------

    reflexiveClauseSameType(artifact: Artifact, accept: ValidationAcceptor): void {
        this.checkReflexiveDeclaration(artifact, 'clause', accept);
    }

    reflexiveReferenceSameType(artifact: Artifact, accept: ValidationAcceptor): void {
        this.checkReflexiveDeclaration(artifact, 'reference', accept);
    }

    private checkReflexiveDeclaration(artifact: Artifact, kind: 'clause' | 'reference', accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        const parent = artifact.$container as Artifact;
        if (concept && getSuperConcepts(concept).some(c => c.name === kind) && artifact.flags.some(f => f.flag.ref?.name === "reflexive")) {
            const reflexiveType = artifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0]?.ref;
            if (reflexiveType != parent) {
                accept('error', "Reflexive " + kind + " " + artifact.name + " must refer to concept " + parent.name + " via ofType.", { node: artifact });
            }
        }
    }

    oppositeClauseDefined(artifact: Artifact, accept: ValidationAcceptor): void {
        this.checkOppositeDefined(artifact, 'clause', accept);
    }

    oppositeReferenceDefined(artifact: Artifact, accept: ValidationAcceptor): void {
        this.checkOppositeDefined(artifact, 'reference', accept);
    }

    private checkOppositeDefined(artifact: Artifact, kind: 'clause' | 'reference', accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (!concept || !getSuperConcepts(concept).some(c => c.name === kind)) {
            return;
        }
        const parent = artifact.$container as Artifact;
        for (const clause of artifact.clauses.filter(c => c.clause.ref?.name === "oppositeOf")) {
            const oppClause = clause.targets[0]?.ref;
            const oppConcept = artifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0]?.ref;
            if (oppClause && oppConcept) {
                const oppositeDefined = oppConcept.children.some(c =>
                    getSuperConcepts(concept).some(sc => sc.name === kind) &&
                    c.clauses.some(x => x.clause.$refText === "ofType" && x.targets[0]?.ref === parent) &&
                    c.clauses.some(x => x.clause.$refText === "oppositeOf" && x.targets[0]?.ref === artifact));
                if (!oppositeDefined) {
                    accept('error', "The opposite of " + kind + " " + artifact.name + " is not defined in " + oppConcept.name + ".", { node: artifact });
                }
            }
        }
    }

    // ---- Attributes (literal-valued properties) -----------------------------------------------

    constraintDeclaration(artifact: Artifact, accept: ValidationAcceptor): void {
        // Give metamodel authors feedback on malformed `constraint` declarations instead of silently
        // skipping them in `customConstraints`. Keyed off the (generic) kernel `constraint` concept.
        const concept = artifact.concept.ref;
        if (!concept || !getSuperConcepts(concept).some(c => c.name === "constraint")) {
            return;
        }
        const message = artifact.attributes.find(a => a.attribute.$refText === "message")?.values[0];
        const body = artifact.attributes.find(a => a.attribute.$refText === "body")?.values[0];
        const hasScriptBody = typeof body === "string" && body.trim().startsWith("{{") && body.trim().endsWith("}}");
        if (!hasScriptBody) {
            accept('error', "Constraint must declare a body as a {{ … }} script.", { node: artifact });
        }
        if (!message) {
            accept('warning', "Constraint declares no message; it cannot report itself when violated.", { node: artifact });
        }
    }

    customConstraints(artifact: Artifact, accept: ValidationAcceptor): void {
        const concept = artifact.concept.ref;
        if (concept) {
            for (const child of getAllConceptChildren(concept)) {
                if (child.concept.ref?.name === "constraint") {
                    const body = child.attributes.find(a => a.attribute.$refText === "body")?.values[0];
                    const message = child.attributes.find(a => a.attribute.$refText === "message")?.values[0];
                    const weak = child.flags.some(f => f.flag.$refText === "weak");
                    if (message && body && (body as string).trim().startsWith("{{") && (body as string).trim().endsWith("}}")) {
                        const script = (body as string).trim().substring(2, (body as string).length - 2).trim();
                        try {
                            const result = evaluateConstraint(script, artifact);
                            if (!result) {
                                accept(weak ? 'warning' : 'error', message as string, { node: artifact, property: 'name' });
                            }
                        } catch (e) {
                            // Surface authoring mistakes (and timeouts) as a real diagnostic instead of
                            // letting them collapse into Langium's generic internal-error message.
                            accept('error', `Constraint "${message}" failed to evaluate: ${(e as Error).message}`, { node: artifact, property: 'name' });
                        }
                    }
                }
            }
        }
    }

    allowedAttributeType(attribute: Attribute, accept: ValidationAcceptor): void {
        const attributeArtifact = attribute.attribute.ref;
        if (attributeArtifact) {
            const expectedType = attributeArtifact.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0]?.ref?.name;
            let index = 0;
            for (const value of attribute.values) {
                const type = typeof value;
                const isScript = typeof value === "string" && value.startsWith("{{") && value.endsWith("}}");
                const isDoc = typeof value === "string" && value.startsWith("\"\"\"") && value.endsWith("\"\"\"");
                if (type != expectedType
                    && !(expectedType === "script" && isScript)
                    && !(expectedType === "doc" && isDoc)) {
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

    // ---- Clause usages: delegate to the shared concept-typed-property rules --------------------

    allowedClauseType(clause: Clause, accept: ValidationAcceptor): void {
        checkAllowedType(toUsage(clause, 'clause'), accept);
    }

    acyclicClause(clause: Clause, accept: ValidationAcceptor): void {
        checkAcyclic(toUsage(clause, 'clause'), accept);
    }

    manyClause(clause: Clause, accept: ValidationAcceptor): void {
        checkMany(toUsage(clause, 'clause'), accept);
    }

    uniqueClauseTargets(clause: Clause, accept: ValidationAcceptor): void {
        checkUnique(toUsage(clause, 'clause'), accept);
    }

    reflexiveClauseTargets(clause: Clause, accept: ValidationAcceptor): void {
        checkReflexiveTargets(toUsage(clause, 'clause'), accept);
    }

    oppositeClauseTargets(clause: Clause, accept: ValidationAcceptor): void {
        checkOppositeTargets(toUsage(clause, 'clause'), accept);
    }

    // ---- Reference usages: same shared rules --------------------------------------------------

    allowedReferenceType(reference: Reference, accept: ValidationAcceptor): void {
        checkAllowedType(toUsage(reference, 'reference'), accept);
    }

    acyclicReference(reference: Reference, accept: ValidationAcceptor): void {
        checkAcyclic(toUsage(reference, 'reference'), accept);
    }

    manyReference(reference: Reference, accept: ValidationAcceptor): void {
        checkMany(toUsage(reference, 'reference'), accept);
    }

    uniqueReferenceTargets(reference: Reference, accept: ValidationAcceptor): void {
        checkUnique(toUsage(reference, 'reference'), accept);
    }

    reflexiveReferenceTargets(reference: Reference, accept: ValidationAcceptor): void {
        checkReflexiveTargets(toUsage(reference, 'reference'), accept);
    }

    oppositeReferenceTargets(reference: Reference, accept: ValidationAcceptor): void {
        checkOppositeTargets(toUsage(reference, 'reference'), accept);
    }
}

// =================================================================================================
// Shared rules for the two *concept-typed properties* (`clause` and `reference`).
//
// The kernel models both as `conceptTypedProperty` (shared abstraction: `ofType`, `@reflexive`,
// `@acyclic`, `oppositeOf`, cardinality). They differed only in the noun used in diagnostics and in
// which child list a symmetry check scans (`target.clauses` vs `target.references`). Both are folded
// into one set of helpers over a normalised {@link Usage}; the `Kind` label reproduces every message
// exactly ("… non-many clause …" / "… non-many reference …").
// =================================================================================================

type Kind = 'clause' | 'reference';

interface Usage {
    node: Clause | Reference;
    kind: Kind;
    /** The property concept (the `clause`/`reference` declaration), or undefined when unresolved. */
    propertyConcept: Artifact | undefined;
    /** The reference text used at the usage site (`:ofType`, `myRef`). */
    name: string;
    targets: CrossReference<Artifact>[];
}

function toUsage(node: Clause | Reference, kind: Kind): Usage {
    return node.$type === 'Clause'
        ? { node, kind, propertyConcept: (node as Clause).clause.ref, name: (node as Clause).clause.$refText, targets: (node as Clause).targets }
        : { node, kind, propertyConcept: (node as Reference).reference.ref, name: (node as Reference).reference.$refText, targets: (node as Reference).targets };
}

/** The same-kind usages declared on an artifact — `target.clauses` for clauses, `target.references` for references. */
function sameKindUsages(artifact: Artifact, kind: Kind): Usage[] {
    return kind === 'clause' ? artifact.clauses.map(c => toUsage(c, 'clause')) : artifact.references.map(r => toUsage(r, 'reference'));
}

/** A usage's property concept is exactly `concept`. */
function isUsageOf(usage: Usage, concept: Artifact): boolean {
    return usage.propertyConcept === concept;
}

/** Flag present on a concept, matched on either the resolved name or the reference text (both appear in the corpus). */
function conceptHasFlag(concept: Artifact, flagName: string): boolean {
    return concept.flags.some(f => f.flag.ref?.name === flagName || f.flag.$refText === flagName);
}

function ofTypeTarget(concept: Artifact): Artifact | undefined {
    return concept.clauses.find(c => c.clause.ref?.name === "ofType")?.targets[0]?.ref;
}

function checkAllowedType(usage: Usage, accept: ValidationAcceptor): void {
    const propertyConcept = usage.propertyConcept;
    if (!propertyConcept) return;
    const expectedType = ofTypeTarget(propertyConcept);
    if (expectedType) {
        let index = 0;
        for (const target of usage.targets) {
            if (target.ref && !isCompatibleConcept(expectedType, target.ref)) {
                accept('error', "Incompatible type for value " + target.$refText + " of " + usage.kind + " " + propertyConcept.name + ": expected " + expectedType?.name + " but got " + (target.ref.concept?.$refText ?? "<unknown>") + ".", { node: usage.node, property: 'targets', index: index });
            }
            index++;
        }
    }
}

function checkMany(usage: Usage, accept: ValidationAcceptor): void {
    const propertyConcept = usage.propertyConcept;
    if (propertyConcept && !conceptHasFlag(propertyConcept, 'many') && usage.targets && usage.targets.length > 1) {
        accept('error', "Multiple targets for non-many " + usage.kind + " " + propertyConcept.name + ".", { node: usage.node });
    }
}

function checkUnique(usage: Usage, accept: ValidationAcceptor): void {
    const propertyConcept = usage.propertyConcept;
    if (propertyConcept && conceptHasFlag(propertyConcept, 'unique')) {
        const targets = usage.targets.map(t => t.ref).filter(t => t !== undefined);
        if ((new Set(targets)).size !== targets.length) {
            accept('error', "No duplicate targets are allowed for unique " + usage.kind + " " + usage.name + ".", { node: usage.node });
        }
    }
}

function checkAcyclic(usage: Usage, accept: ValidationAcceptor): void {
    const propertyConcept = usage.propertyConcept;
    if (propertyConcept && conceptHasFlag(propertyConcept, 'acyclic')) {
        const reachable: Usage[] = [];
        findReachable(usage, propertyConcept, reachable);
        if (reachable.some(r => r.node === usage.node)) {
            accept('error', "Cycle detected for acyclic " + usage.kind + " " + propertyConcept.name + ".", { node: usage.node, property: 'targets' });
        }
    }
}

function findReachable(start: Usage, propertyConcept: Artifact, result: Usage[]): void {
    for (const target of start.targets) {
        if (target.ref) {
            for (const u of sameKindUsages(target.ref, start.kind)) {
                if (isUsageOf(u, propertyConcept) && !result.some(r => r.node === u.node)) {
                    result.push(u);
                    findReachable(u, propertyConcept, result);
                }
            }
        }
    }
}

function checkReflexiveTargets(usage: Usage, accept: ValidationAcceptor): void {
    const propertyConcept = usage.propertyConcept;
    if (propertyConcept && conceptHasFlag(propertyConcept, 'reflexive')) {
        const parent = usage.node.$container as Artifact;
        let index = 0;
        for (const target of usage.targets.map(t => t.ref).filter(t => t != undefined)) {
            if (!sameKindUsages(target, usage.kind).some(u => u.name === usage.name && u.targets.map(t => t.ref).includes(parent))) {
                accept('error', "Opposite of reflexive " + usage.kind + " " + usage.name + " from " + target.name + " to " + parent.name + " is missing.", { node: usage.node, property: 'targets', index: index });
            }
            index++;
        }
    }
}

function checkOppositeTargets(usage: Usage, accept: ValidationAcceptor): void {
    const oppositeClause = usage.propertyConcept?.clauses.find(x => x.clause.$refText === "oppositeOf");
    if (oppositeClause) {
        const parent = usage.node.$container as Artifact;
        const oppositeName = oppositeClause.targets[0]?.ref?.name;
        if (oppositeName) {
            let index = 0;
            for (const target of usage.targets.map(t => t.ref).filter(t => t != undefined)) {
                if (!sameKindUsages(target, usage.kind).some(u => u.name === oppositeName && u.targets.map(t => t.ref).includes(parent))) {
                    accept('error', "Opposite " + usage.kind + " " + oppositeName + " from " + target.name + " to " + parent.name + " is missing.", { node: usage.node, property: 'targets', index: index });
                }
                index++;
            }
        }
    }
}

