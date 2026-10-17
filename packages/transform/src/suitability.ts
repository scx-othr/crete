import { AstUtils } from 'langium';
import { isArtifact, type Artifact } from 'crete-language';
import { readSpecMeta, type SpecMeta } from './templates.js';

/**
 * Which specification fits which model.
 *
 * A specification declares the concepts it consumes (`{{#model featureModel}}`); a model is *suitable*
 * for it if any artifact inside the model — at any depth — is typed by one of those concepts. That is a
 * deliberately shallow question: neither side knows the other's name, the file layout carries no
 * meaning, and the only link the toolchain has to go on is the type the model's artifacts actually
 * carry. Declaring the concept rather than the file is also what makes the answer survive a rename of
 * either the model or the specification.
 *
 * A specification that declares nothing is suitable for every model, which keeps every specification
 * written before declarations existed reachable.
 */
export interface Suitability {
    suitable: boolean;
    /** The declared name that matched, for display ("`featureModel` in this model"). */
    matched?: string;
    /** Everything the specification declared, so a refusal can name what it wanted. */
    declared: string[];
}

/** The qualified and bare names of every concept typed onto artifacts of `model`, deduplicated. */
export function conceptNames(model: Artifact | Artifact[]): string[] {
    const roots = Array.isArray(model) ? model : [model];
    const names = new Set<string>();
    for (const root of roots) {
        for (const node of AstUtils.streamAst(root)) {
            if (!isArtifact(node)) continue;
            const concept = node.concept?.ref;
            if (!concept?.name) continue;
            names.add(concept.name);
            const qualified = qualifiedName(concept);
            if (qualified) names.add(qualified);
        }
    }
    return [...names];
}

/** Dot-separated name of a declaration inside its enclosing artifacts (`crete.featuremodel.featureModel`). */
function qualifiedName(artifact: Artifact): string | undefined {
    const parts: string[] = [];
    let current: Artifact | undefined = artifact;
    while (current?.name) {
        parts.unshift(current.name);
        current = current.$container as Artifact | undefined;
    }
    return parts.length > 1 ? parts.join('.') : undefined;
}

/** Does `meta` (a specification's `{{#model}}` declarations) fit `model`? */
export function suitability(meta: SpecMeta, model: Artifact | Artifact[]): Suitability {
    if (meta.models.length === 0) {
        return { suitable: true, declared: [] };
    }
    const names = new Set(conceptNames(model));
    for (const declared of meta.models) {
        for (const name of names) {
            if (name === declared || name.endsWith('.' + declared)) {
                return { suitable: true, matched: declared, declared: meta.models };
            }
        }
    }
    return { suitable: false, declared: meta.models };
}

/**
 * Filter specification files down to the ones that fit `model`, in the order given.
 *
 * Reads only metadata (`readSpecMeta`), so this is cheap enough to run on every workspace glob and does
 * not compile a single template.
 */
export function suitableSpecs(
    model: Artifact | Artifact[],
    specFiles: string[]
): { file: string; meta: SpecMeta; matched?: string }[] {
    const fits: { file: string; meta: SpecMeta; matched?: string }[] = [];
    for (const file of specFiles) {
        const meta = readSpecMeta(file);
        const verdict = suitability(meta, model);
        if (verdict.suitable) fits.push({ file, meta, matched: verdict.matched });
    }
    return fits;
}

/** Why a specification does not fit, phrased for a message the user can act on. */
export function unsuitableReason(meta: SpecMeta): string {
    return meta.models.length === 0
        ? 'declares no model'
        : `expects a model containing a ${meta.models.join(' or ')}`;
}
