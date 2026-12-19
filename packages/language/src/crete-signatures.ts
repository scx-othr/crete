import type { Artifact } from './generated/ast.js';
import { getSuperConcepts } from './crete-scoping.js';

/**
 * The signature of a query: ordered parameter types (with `@many` markers) and return type.
 * Foundation for signature-compatible overriding (§2 of proposed-signatures.md) and
 * overloading (§3).
 */
export interface QuerySignature {
    /** Ordered parameter types; `many` marks a `@many` (list-shaped) parameter. */
    params: Array<{ type: Artifact; many: boolean }>;
    /** The return type — the query's own `:ofType` target. */
    returns: Artifact;
}

/**
 * The signature of a query, or `undefined` when any `:ofType` target is unresolved (broken
 * reference, partial parse). Callers skip signature rules for unresolved signatures rather than
 * cascade diagnostics — the same tolerance `isCompatibleConcept` applies.
 */
export function querySignature(query: Artifact): QuerySignature | undefined {
    const params: Array<{ type: Artifact; many: boolean }> = [];
    for (const child of query.children) {
        if (child.concept?.ref?.name !== 'parameter') continue;
        const type = child.clauses.find(c => c.clause?.ref?.name === 'ofType')?.targets[0]?.ref;
        if (!type) return undefined;
        const many = child.flags.some(f => f.flag?.ref?.name === 'many');
        params.push({ type, many });
    }
    const returns = query.clauses.find(c => c.clause?.ref?.name === 'ofType')?.targets[0]?.ref;
    if (!returns) return undefined;
    return { params, returns };
}

/** Type-level subtyping: `sub` is `sup` or extends it (reflexive — `getSuperConcepts` is inclusive). */
export function isSubtypeOf(sub: Artifact, sup: Artifact): boolean {
    return getSuperConcepts(sub).includes(sup);
}

/** Java: the *parameter* signature — name-independent, return-type-independent. */
function paramsKey(sig: QuerySignature): string {
    return sig.params.map(p => `${p.type.name}${p.many ? '*' : ''}`).join(',');
}

/**
 * Java equality of *overload* signatures: same parameter types in order and count, same `@many`
 * markers. The return type is deliberately not part of it — two queries differing only in return
 * type are not overloads (Java rejects them; the validator reports the clash separately).
 */
export function parametersEqual(a: QuerySignature, b: QuerySignature): boolean {
    if (a.params.length !== b.params.length) return false;
    return a.params.every((p, i) => p.many === b.params[i].many && p.type === b.params[i].type);
}

/**
 * The full override rule (Java): parameters **invariant** — identical types, order and `@many`
 * markers — and the return type **covariant** — a subtype of the overridden query's return type.
 */
export function signatureCompatible(override: QuerySignature, overridden: QuerySignature): boolean {
    if (!parametersEqual(override, overridden)) return false;
    return isSubtypeOf(override.returns, overridden.returns);
}

/** Grouping key for overload sets: the parameter signature alone. */
export function overloadKey(sig: QuerySignature): string {
    return paramsKey(sig);
}