import { Script, createContext } from 'node:vm';
import { type Artifact, isArtifact } from './generated/ast.js';
import { getAllConceptChildren } from './crete-scoping.js';
import { stripDocIndent } from './crete-script-token.js';
import { querySignature, overloadKey, isSubtypeOf, type QuerySignature } from './crete-signatures.js';

/**
 * The semantic adapter that exposes a Crete {@link Artifact} as an ordinary JavaScript object.
 *
 * It backs two consumers:
 *   - the validator's `constraint` bodies (`self`), and
 *   - the Crete2T transformation engine (the template context), where `{{ element.name }}`
 *     and `{{ element.query arg }}` navigate the model.
 *
 * Property resolution order (first match wins):
 *   1. built-in introspection: `ast`, `name`, `concept`, `children` (a map of child concept name to child proxies), `parent`, `root`, `toString`
 *   2. flags   (→ `true` when set)
 *   3. attributes (→ literal value, or array when the feature is `@many`)
 *   4. clauses  (→ target proxy / list)
 *   5. references (→ target proxy / list)
 *   6. extensions (→ a callable, when an environment was passed to `artifactProxy`; see {@link CreteExtensionEnv})
 *   7. queries  (→ a callable that runs the query body with `self` bound to this element)
 *
 * Feature names are matched on the **resolved** reference name (`ref?.name`), not on the textual
 * `$refText`, so a feature written with a namespace qualifier in source is still reachable.
 *
 * Identity: the same artifact is always exposed as the **same proxy object** for a given
 * environment (see `proxyCache`), so consumer scripts can compare adapters with `===`, `indexOf`,
 * `includes` or use them as `Set`/`Map` keys — cross-references need no `.ref` detour to the raw
 * AST node. An environment (the injected {@link CreteExtension}s of one Crete2T run) is part of
 * the identity: the same artifact under two environments is two proxies, and a plain
 * environment-less lookup never sees an extension.
 */

/**
 * A transformation-local derivation injected into the adapter for one run — the Crete2T analogue
 * of an Acceleo `[query]` that lives in the `.mtl` module rather than the metamodel. An extension
 * named `name`, declared for concept `concept`, is exposed as a callable on every element whose
 * concept is `concept` **or one of its subtypes** — the same transitive `extends` walk metamodel
 * queries use — and the deepest applicable declaration wins, so a subclass overrides. Extensions
 * resolve after an element's own features and **before** metamodel queries: they override a
 * same-named query for the run, they never shadow a built-in or a feature.
 */
export interface CreteExtension {
    /** Property name the adapter exposes. */
    name: string;
    /** Concept name the extension is declared for, matched against the resolved name of the element's concept chain. */
    concept: string;
    /** Raw JavaScript body, run with `self` bound to the element — the same execution as a query body. */
    body: string;
    /** Where the extension was declared (a specification file), for diagnostics. */
    file?: string;
}

/**
 * The extensions injected for one run. A stable object per run: its identity keys the proxy cache,
 * so two runs with structurally equal but distinct extensions keep their own proxies.
 */
export interface CreteExtensionEnv {
    readonly extensions: readonly CreteExtension[];
}

/**
 * Built-in adapter property names. Each **shadows** any feature of the same name, because built-ins are
 * resolved before flags, attributes, clauses, references, extensions and queries (see the resolution order above).
 * A domain metamodel must therefore not declare a `flag`/`attribute`/`clause`/`reference` carrying one of
 * these names --- it would be unreachable through the adapter --- and `crete-validator.ts` enforces this.
 * Keep this list in sync with the `switch` and `virtualKeys` below (notably `a.name` shadows any
 * attribute named `name`; the top-level permission flag is `@rootable` precisely so that `a.root`
 * has no flag to shadow).
 */
export const RESERVED_FEATURE_NAMES: readonly string[] =
    ['ast', 'name', 'concept', 'children', 'parent', 'root', 'toString'];

/**
 * Identity cache: the same {@link Artifact} must always be exposed as the *same* proxy object, so
 * that `===`, `indexOf`, `includes` and `Set`/`Map` membership work across the adapter. Without it
 * every property access mints a fresh wrapper and two proxies over one artifact compare unequal —
 * which is exactly what forced scripts to detour through `.ref` (the raw node) to compare elements.
 * A `WeakMap` keyed by the artifact lets the cache co-evolve with the AST: entries vanish with it.
 * The inner map keys the injected {@link CreteExtensionEnv}: extensions are part of a proxy's
 * identity, so the same artifact under two environments — or without one — keeps separate proxies.
 */
const proxyCache = new WeakMap<Artifact, Map<CreteExtensionEnv | undefined, unknown>>();

export function artifactProxy(artifact: Artifact | undefined, env?: CreteExtensionEnv): unknown {
    if (artifact === undefined) return undefined;
    let byEnv = proxyCache.get(artifact);
    if (byEnv === undefined) {
        byEnv = new Map();
        proxyCache.set(artifact, byEnv);
    }
    const cached = byEnv.get(env);
    if (cached !== undefined) return cached;
    const proxy = buildProxy(artifact, env);
    byEnv.set(env, proxy);
    return proxy;
}

function buildProxy(artifact: Artifact, env?: CreteExtensionEnv): unknown {
    const wrap = (a: Artifact | undefined) => artifactProxy(a, env);

    // Resolve a property once, so `get`, `has` and `getOwnPropertyDescriptor` stay consistent.
    // Reporting virtual properties as *own + enumerable* is required for Handlebars, whose
    // 4.7.7+ prototype-access guard would otherwise deny anything the raw AST node does not own
    // (query callables, flags, `parent` / `root` / `ast`, child collections).
    const resolve = (prop: string): { found: boolean; value: unknown } => {
        // 1. built-in introspection
        switch (prop) {
            case 'ast': return { found: true, value: artifact };
            case 'name': return { found: true, value: artifact.name };
            case 'concept': return { found: true, value: wrap(artifact.concept?.ref) };
            case 'children': return { found: true, value: childMap(artifact, env) };
            case 'parent': return { found: true, value: isArtifact(artifact.$container) ? wrap(artifact.$container) : undefined };
            case 'root': return { found: true, value: wrap(rootOf(artifact)) };
            case 'toString': return { found: true, value: () => artifact.name ?? '' };
        }

        // 2. flags
        if (artifact.flags.some(f => f.flag?.ref?.name === prop)) return { found: true, value: true };

        // 3. attributes (literal-valued)
        const attribute = artifact.attributes.find(a => a.attribute?.ref?.name === prop);
        if (attribute) {
            // DOC literals are de-indented by the token scanner; stripping here as well keeps the
            // adapter's output clean for any value that entered the AST without going through it.
            const values = attribute.values.map(docValue);
            return { found: true, value: isMany(attribute.attribute?.ref) ? values : values[0] };
        }

        // 4. clauses (user-authored relations)
        const clause = artifact.clauses.find(c => c.clause?.ref?.name === prop);
        if (clause) {
            return { found: true, value: isMany(clause.clause?.ref)
                ? clause.targets.map(t => wrap(t.ref)).filter(t => t !== undefined)
                : wrap(clause.targets[0]?.ref) };
        }

        // 5. references (language-given cross-references)
        const reference = artifact.references.find(r => r.reference?.ref?.name === prop);
        if (reference) {
            return { found: true, value: isMany(reference.reference?.ref)
                ? reference.targets.map(t => wrap(t.ref)).filter(t => t !== undefined)
                : wrap(reference.targets[0]?.ref) };
        }

        // 6. extensions — derivations injected for this run, overriding same-named metamodel queries
        const extension = resolveExtension(artifact, prop, env);
        if (extension) return { found: true, value: makeExtensionFn(artifact, extension, env) };

        // 7. queries — operations declared on the element's concept, exposed as callables
        const candidates = declaredQueries(artifact, prop);
        if (candidates.length > 0) return { found: true, value: makeQueryFn(artifact, candidates, env) };

        return { found: false, value: undefined };
    };

    return new Proxy(artifact, {
        get(_target, prop): unknown {
            return typeof prop === 'string' ? resolve(prop).value : undefined;
        },
        has(_target, prop): boolean {
            return (typeof prop === 'string' && resolve(prop).found) || Reflect.has(artifact, prop);
        },
        getOwnPropertyDescriptor(_target, prop): PropertyDescriptor | undefined {
            if (typeof prop === 'string') {
                const r = resolve(prop);
                if (r.found) return { value: r.value, enumerable: true, configurable: true, writable: true };
            }
            return Reflect.getOwnPropertyDescriptor(artifact, prop);
        },
        // Enumerate the virtual properties too. Handlebars merges a partial's hash arguments into its
        // context with an own-property copy; without this trap the query callables and flags (which
        // the raw AST node does not own) are silently dropped from that copy.
        ownKeys(_target): (string | symbol)[] {
            return [...new Set([...Reflect.ownKeys(artifact), ...virtualKeys(artifact, env)])];
        }
    });
}

/** The names this adapter resolves beyond the raw AST node's own properties. */
function virtualKeys(artifact: Artifact, env?: CreteExtensionEnv): string[] {
    const keys = new Set(['ast', 'name', 'concept', 'children', 'parent', 'root', 'toString']);
    for (const f of artifact.flags) if (f.flag?.ref?.name) keys.add(f.flag.ref.name);
    for (const a of artifact.attributes) if (a.attribute?.ref?.name) keys.add(a.attribute.ref.name);
    for (const c of artifact.clauses) if (c.clause?.ref?.name) keys.add(c.clause.ref.name);
    for (const r of artifact.references) if (r.reference?.ref?.name) keys.add(r.reference.ref.name);
    const concept = artifact.concept?.ref;
    if (concept) {
        for (const feature of getAllConceptChildren(concept)) {
            if (feature.concept?.ref?.name === 'query' && feature.name) keys.add(feature.name);
        }
        // Extensions are enumerable too, so Handlebars keeps them when it copies a partial's
        // hash arguments into the context; ambiguity is a resolution-time concern, not an
        // enumeration one, so every applicable name is listed here.
        if (env) {
            const depths = conceptDepths(concept);
            for (const e of env.extensions) {
                if (depths.has(e.concept)) keys.add(e.name);
            }
        }
    }
    return [...keys];
}

// ---- helpers ---------------------------------------------------------------------------------

function rootOf(artifact: Artifact): Artifact {
    let current = artifact;
    let parent = current.$container;
    while (isArtifact(parent)) {
        current = parent;
        parent = current.$container;
    }
    return current;
}

function isMany(propertyConcept: Artifact | undefined): boolean {
    return propertyConcept?.flags.some(f => f.flag?.ref?.name === 'many') ?? false;
}

/** De-indent a `""" … """` Markdown literal; any other value passes through unchanged. */
function docValue(value: unknown): unknown {
    return typeof value === 'string' ? stripDocIndent(value) : value;
}

/**
 * The child collections of `artifact` as a plain object mapping a child concept name to the list of
 * child proxies. Every `:ofType` name the concept declares is present as a key even when no child is
 * currently set, so `self.children['feature']` is always an array (never `undefined`). Children are
 * grouped under the exact name of their own concept; to reach *all* children regardless of type, use
 * `Object.values(self.children).flat()`.
 */
function childMap(artifact: Artifact, env?: CreteExtensionEnv): Record<string, unknown[]> {
    // Null prototype: child concept names like `constructor` or `toString` must not collide
    // with Object.prototype members.
    const map: Record<string, unknown[]> = Object.create(null);
    const concept = artifact.concept?.ref;
    if (concept) {
        for (const feature of getAllConceptChildren(concept)) {
            if (feature.concept?.ref?.name === 'child') {
                const type = feature.clauses.find(c => c.clause?.ref?.name === 'ofType')?.targets[0]?.ref?.name;
                if (type && !(type in map)) map[type] = [];
            }
        }
    }
    for (const child of artifact.children) {
        const name = child.concept?.ref?.name;
        if (!name) continue;
        (map[name] ??= []).push(artifactProxy(child, env));
    }
    return map;
}

// ---- query resolution: overloads ------------------------------------------------------------------
//
// A property resolves to *all* same-named query declarations on the receiver's concept chain —
// its own and every supertype's. Declarations are then grouped by parameter signature: within a
// group the most derived declaration wins (that is overriding); the remaining groups are the
// overloads, and the call's arguments select among them at call time (Crete's call sites are
// untyped JavaScript bodies and templates, so the selection cannot be static, as in Java).

/** One same-named query declaration reachable from the receiver, with its inheritance depth. */
interface QueryCandidate {
    query: Artifact;
    /** BFS distance of the declaring concept from the receiver's concept (0 = the concept itself). */
    depth: number;
    /** The declaration's signature, when all its `:ofType` targets resolve. */
    sig: QuerySignature | undefined;
}

function declaredQueries(artifact: Artifact, name: string): QueryCandidate[] {
    const concept = artifact.concept?.ref;
    if (!concept) return [];
    const depths = conceptDepths(concept);
    const out: QueryCandidate[] = [];
    for (const c of getAllConceptChildren(concept)) {
        if (c.concept?.ref?.name !== 'query' || c.name !== name) continue;
        const owner = isArtifact(c.$container) ? c.$container.name : undefined;
        const depth = owner !== undefined ? depths.get(owner) : undefined;
        if (depth === undefined) continue;
        out.push({ query: c, depth, sig: querySignature(c) });
    }
    return out;
}

/**
 * The declarations a call of `name` on the receiver may run, grouped by parameter signature:
 * per group the most derived declaration wins — the smallest inheritance depth (overriding);
 * equal-depth duplicates of one signature are a diamond conflict the validator rejects at
 * definition time — at runtime (unvalidated models) the first wins, mirroring the old positional
 * behaviour. Candidates with an unresolved signature cannot take part in argument-based
 * selection; when any exists the call falls back to the old positional winner and runs leniently
 * — the broken `:ofType` is the validator's diagnosis.
 */
function resolveOverloads(candidates: QueryCandidate[]): QueryCandidate[] {
    const groups = new Map<string, QueryCandidate[]>();
    let hasUnresolved = false;
    for (const c of candidates) {
        if (!c.sig) { hasUnresolved = true; continue; }
        const key = overloadKey(c.sig);
        const list = groups.get(key);
        if (list) list.push(c); else groups.set(key, [c]);
    }
    if (hasUnresolved) return [candidates[0]];
    const winners: QueryCandidate[] = [];
    for (const list of groups.values()) {
        // The receiver's own concept is depth 0, supertypes 1, 2, … — the *smallest* depth is
        // the most derived declaration, i.e. the one that overrides.
        const minDepth = Math.min(...list.map(c => c.depth));
        winners.push(...list.filter(c => c.depth === minDepth));
    }
    return winners;
}

/** Does one call argument fit one (possibly `@many`) parameter? */
function argumentFits(value: unknown, param: { type: Artifact; many: boolean }): boolean {
    if (param.many) {
        if (!Array.isArray(value)) return false;
        return value.every(el => elementFits(el, param.type));
    }
    return elementFits(value, param.type);
}

function elementFits(value: unknown, type: Artifact): boolean {
    switch (typeof value) {
        case 'number': return type.name === 'number';
        case 'string': return type.name === 'string';
        case 'boolean': return type.name === 'boolean';
        default: break;
    }
    // Artifacts arrive as proxies or raw nodes; the proxy's `.ast` escape hatch unwraps it.
    const raw = isArtifact(value) ? value : (value as { ast?: unknown } | undefined)?.ast;
    if (!isArtifact(raw)) return false;
    const concept = raw.concept?.ref;
    return !!concept && isSubtypeOf(concept, type);
}

/** Java's most-specific rule: every parameter type of `a` is a subtype of the corresponding one of `b`. */
function isMoreSpecific(a: QuerySignature, b: QuerySignature): boolean {
    return a.params.every((p, i) => isSubtypeOf(p.type, b.params[i].type));
}

// ---- extension resolution -----------------------------------------------------------------------

/**
 * The concept names reachable from `concept` through `extends`, mapped to their BFS distance:
 * 0 for the concept itself, 1 for its direct supertypes, and so on — the distance is the
 * extension specificity, the same transitive walk {@link getAllConceptChildren} performs for
 * queries. Shortest paths win, so a concept reached through two inheritance routes takes its
 * nearest one.
 */
function conceptDepths(concept: Artifact): Map<string, number> {
    const depths = new Map<string, number>();
    const queue: Array<[Artifact, number]> = [[concept, 0]];
    while (queue.length > 0) {
        const [current, distance] = queue.shift()!;
        if (current.name && !depths.has(current.name)) depths.set(current.name, distance);
        const extendsClause = current.clauses?.find(c => c.clause.$refText === 'extends');
        for (const target of extendsClause?.targets ?? []) {
            const ref = target.ref;
            if (ref && ref.name && !depths.has(ref.name)) queue.push([ref, distance + 1]);
        }
    }
    return depths;
}

/**
 * The extension that resolves `prop` on `artifact`: the applicable declaration whose concept is
 * deepest in the element's inheritance chain, so a subtype overrides. Two applicable extensions
 * at equal depth — a multiple-inheritance concept reached by two branches that both declare the
 * name — are ambiguous: an error naming both declarations, not a silent first-wins.
 */
function resolveExtension(artifact: Artifact, prop: string, env?: CreteExtensionEnv): CreteExtension | undefined {
    if (!env) return undefined;
    const candidates = env.extensions.filter(e => e.name === prop);
    if (candidates.length === 0) return undefined;
    const concept = artifact.concept?.ref;
    if (!concept) return undefined;
    const depths = conceptDepths(concept);
    const applicable = candidates
        .map(e => ({ e, depth: depths.get(e.concept) }))
        .filter((x): x is { e: CreteExtension; depth: number } => x.depth !== undefined);
    if (applicable.length === 0) return undefined;
    const depth = Math.min(...applicable.map(x => x.depth));
    const winners = applicable.filter(x => x.depth === depth);
    if (winners.length > 1) {
        const where = winners.map(x => `"${x.e.concept}" (${x.e.file ?? 'an unnamed source'})`).join(' and ');
        throw new Error(
            `ambiguous extension "${prop}": declared for ${where}, both at inheritance depth ${depth} ` +
            `of ${concept.name ?? '?'} — rename one or narrow a target concept`);
    }
    return winners[0]!.e;
}

// ---- callables (metamodel queries and injected extensions) --------------------------------------

type BodyFn = ((...args: unknown[]) => unknown) & { ast: Artifact };

/**
 * A callable that runs `js` with `self` bound to a proxy over `receiver` — the proxy carries
 * `env`, so a body that calls further derivations (`self.greet()`, `self.sqlType`) resolves them
 * through the same environment: extensions stay visible inside query bodies and across
 * extension-to-extension calls.
 */
function makeBodyFn(receiver: Artifact, js: string | undefined, env: CreteExtensionEnv | undefined, params: readonly string[] = []): BodyFn {
    const fn = ((...args: unknown[]): unknown => {
        if (js === undefined) return undefined;
        const self = artifactProxy(receiver, env);
        const scope: Record<string, unknown> = {};
        params.forEach((p, i) => scope[p] = wrapArgument(args[i]));
        return runBody(js, self, scope);
    }) as BodyFn;

    fn.ast = receiver; // identity escape hatch, mirroring the element adapter
    return fn;
}

function makeQueryFn(receiver: Artifact, candidates: QueryCandidate[], env?: CreteExtensionEnv): BodyFn {
    // Overload selection happens at *call* time: Crete's call sites are untyped JavaScript bodies
    // and templates, so the choice among same-named declarations cannot be static (Java selects
    // at compile time). A lone declaration goes through the same strict argument check.
    const fn = ((...rawArgs: unknown[]): unknown => {
        const args = stripTemplateOptions(rawArgs);
        const set = resolveOverloads(candidates);
        const query = selectDeclaration(set, args, candidates[0].query.name);
        // An @abstract query is a contract, not an implementation: calling it is a modelling
        // error (the body belongs to a subclass), so the call throws instead of silently
        // returning undefined. Validation normally makes this unreachable — abstract queries
        // live on abstract concepts and concrete subclasses must implement them — so this is
        // the backstop for unvalidated models (`--no-validate`, live editing).
        if (query.flags.some(f => f.flag?.ref?.name === 'abstract')) {
            throw new Error(
                `Abstract query "${query.name}" has no implementation: ` +
                `override it in a subclass, or remove @abstract and provide a body.`);
        }
        const sig = querySignature(query);
        if (sig) checkArguments(query.name ?? '?', sig, args); // strict arity and argument types
        return runQueryBody(receiver, query, args, env);
    }) as BodyFn;

    fn.ast = receiver; // identity escape hatch, mirroring the element adapter
    return fn;
}

/**
 * Handlebars calls every subexpression value with its options object as the trailing argument —
 * `{{#each (this.leaves)}}` arrives as `leaves(options)`, `{{#each (q this "x")}}` as
 * `q(this, "x", options)`. That object is the template engine's plumbing, not a Crete argument:
 * it is dropped before overload selection and the arity check, so a template call and a plain
 * JavaScript call present the same parameters. Duck-typed on the options' `hash`/`data` fields —
 * a genuine argument shaped like that would only ever reach a call that fails the arity check
 * anyway, which stripping turns into the intended one.
 */
function stripTemplateOptions(args: unknown[]): unknown[] {
    const last = args[args.length - 1];
    if (args.length > 0 && typeof last === 'object' && last !== null
        && typeof (last as { hash?: unknown }).hash === 'object'
        && typeof (last as { data?: unknown }).data === 'object') {
        return args.slice(0, -1);
    }
    return args;
}

/**
 * The declaration a call runs: with one candidate, its member; with several overloads, the most
 * specific applicable one (Java's rule) — no applicable overload, or no most specific one, throws
 * and names the candidates.
 */
function selectDeclaration(set: QueryCandidate[], args: unknown[], name: string | undefined): Artifact {
    if (set.length === 1) return set[0].query;
    const applicable = set.filter(c => c.sig!.params.length === args.length
        && c.sig!.params.every((p, i) => argumentFits(args[i], p)));
    if (applicable.length === 0) {
        throw new Error(`No overload of query "${name}" matches the call (arity or argument types).`);
    }
    // Maximal elements of the "is more specific than" order; a unique one wins, a tie is ambiguous.
    // An empty maximal set means the applicable declarations are mutually "more specific" —
    // equivalent signatures, i.e. the diamond conflict the validator rejects at definition time.
    const maximal = applicable.filter(c => !applicable.some(o => o !== c && isMoreSpecific(o.sig!, c.sig!)));
    if (maximal.length !== 1) {
        const contenders = maximal.length > 0 ? maximal : applicable;
        const where = contenders.map(c => `(${c.sig!.params.map(p => p.type.name + (p.many ? '[]' : '')).join(', ')})`).join(' vs ');
        throw new Error(`Ambiguous call of query "${name}": overloads ${where} both apply — none is more specific.`);
    }
    return maximal[0].query;
}

/** Strict arity and argument-type check — every query call is checked, overloaded or not. */
function checkArguments(name: string, sig: QuerySignature, args: unknown[]): void {
    if (args.length !== sig.params.length) {
        throw new Error(`Query "${name}" expects ${sig.params.length} argument(s) but the call passes ${args.length}.`);
    }
    sig.params.forEach((p, i) => {
        if (!argumentFits(args[i], p)) {
            throw new Error(`Argument ${i + 1} of query "${name}" does not fit parameter of type ${p.type.name}${p.many ? '[]' : ''}.`);
        }
    });
}

/** Runs one selected declaration: extracts body and parameter names, binds the arguments positionally. */
function runQueryBody(receiver: Artifact, query: Artifact, args: unknown[], env: CreteExtensionEnv | undefined): unknown {
    const body = query.attributes.find(a => a.attribute?.ref?.name === 'body')?.values[0];
    const params = query.children
        .filter(c => c.concept?.ref?.name === 'parameter')
        .map(p => p.name)
        .filter((n): n is string => typeof n === 'string');
    const js = typeof body === 'string' && body.trim().startsWith('{{') && body.trim().endsWith('}}')
        ? body.trim().slice(2, -2).trim()
        : undefined;
    return makeBodyFn(receiver, js, env, params)(...args);
}

function makeExtensionFn(receiver: Artifact, extension: CreteExtension, env?: CreteExtensionEnv): BodyFn {
    return makeBodyFn(receiver, extension.body, env);
}

/** Wrap a JS argument that may be a raw AST node (or list of them) back into adapters. */
function wrapArgument(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(wrapArgument);
    if (isArtifact(value)) return artifactProxy(value);
    return value;
}

// ---- script execution (shared by constraints and queries) ------------------------------------

const CONSTRAINT_TIMEOUT_MS = 500;
const scriptCache = new Map<string, Script>();

function compileBody(js: string): Script {
    let compiled = scriptCache.get(js);
    if (compiled === undefined) {
        // `vm.Script` compiles a *program*, so a top-level `return` is illegal; wrap in an IIFE.
        const inner = (js.includes(';') || js.includes('return')) ? js : `return (${js});`;
        compiled = new Script(`(function () { ${inner} })();`);
        if (scriptCache.size > 1000) scriptCache.clear();
        scriptCache.set(js, compiled);
    }
    return compiled;
}

/** Run a `{{ … }}` body in an isolated context with `self` and any extra (parameter) bindings. */
export function runBody(js: string, self: unknown, scope: Record<string, unknown> = {}): unknown {
    const context = createContext({ self, ...scope });
    return compileBody(js).runInContext(context, { timeout: CONSTRAINT_TIMEOUT_MS });
}

/** Evaluate a constraint body (delimiters already stripped) against an artifact. */
export function evaluateConstraint(script: string, artifact: Artifact): unknown {
    return runBody(script, artifactProxy(artifact));
}

/** The `console` an evaluated script sees; every call becomes one captured entry (see crete-evaluate.ts). */
export interface EvaluationConsole {
    log(...args: unknown[]): void;
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
    debug(...args: unknown[]): void;
}

/**
 * Run an arbitrary script with `self` bound and `console` captured — the evaluate console.
 *
 * Unlike a constraint body the script is *not* wrapped in an IIFE: `vm` returns a program's
 * completion value, so the last expression is the result (browser-console semantics) while earlier
 * statements may declare variables or functions. A top-level `return` is therefore a SyntaxError —
 * callers translate it into guidance.
 */
export function runEvaluation(js: string, self: unknown, console: EvaluationConsole): unknown {
    const context = createContext({ self, console });
    return new Script(js).runInContext(context, { timeout: CONSTRAINT_TIMEOUT_MS });
}
