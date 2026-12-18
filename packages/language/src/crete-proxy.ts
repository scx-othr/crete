import { Script, createContext } from 'node:vm';
import { type Artifact, isArtifact } from './generated/ast.js';
import { getAllConceptChildren } from './crete-scoping.js';
import { stripDocIndent } from './crete-script-token.js';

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
 *   6. queries  (→ a callable that runs the query body with `self` bound to this element)
 *
 * Feature names are matched on the **resolved** reference name (`ref?.name`), not on the textual
 * `$refText`, so a feature written with a namespace qualifier in source is still reachable.
 *
 * Identity: the same artifact is always exposed as the **same proxy object** (see `proxyCache`),
 * so consumer scripts can compare adapters with `===`, `indexOf`, `includes` or use them as
 * `Set`/`Map` keys — cross-references need no `.ref` detour to the raw AST node.
 */
/**
 * Built-in adapter property names. Each **shadows** any feature of the same name, because built-ins are
 * resolved before flags, attributes, clauses, references and queries (see the resolution order above).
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
 */
const proxyCache = new WeakMap<Artifact, unknown>();

export function artifactProxy(artifact: Artifact | undefined): unknown {
    if (artifact === undefined) return undefined;
    const cached = proxyCache.get(artifact);
    if (cached !== undefined) return cached;
    const proxy = buildProxy(artifact);
    proxyCache.set(artifact, proxy);
    return proxy;
}

function buildProxy(artifact: Artifact): unknown {
    const wrap = (a: Artifact | undefined) => artifactProxy(a);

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
            case 'children': return { found: true, value: childMap(artifact) };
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

        // 6. queries — operations declared on the element's concept, exposed as callables
        const query = declaredQuery(artifact, prop);
        if (query) return { found: true, value: makeQueryFn(artifact, query) };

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
            return [...new Set([...Reflect.ownKeys(artifact), ...virtualKeys(artifact)])];
        }
    });
}

/** The names this adapter resolves beyond the raw AST node's own properties. */
function virtualKeys(artifact: Artifact): string[] {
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
function childMap(artifact: Artifact): Record<string, unknown[]> {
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
        (map[name] ??= []).push(artifactProxy(child));
    }
    return map;
}

function declaredQuery(artifact: Artifact, name: string): Artifact | undefined {
    const concept = artifact.concept?.ref;
    if (!concept) return undefined;
    return getAllConceptChildren(concept).find(
        c => c.concept?.ref?.name === 'query' && c.name === name);
}

// ---- query callables -------------------------------------------------------------------------

type QueryFn = ((...args: unknown[]) => unknown) & { ast: Artifact };

function makeQueryFn(receiver: Artifact, query: Artifact): QueryFn {
    const body = query.attributes.find(a => a.attribute?.ref?.name === 'body')?.values[0];
    const params = query.children
        .filter(c => c.concept?.ref?.name === 'parameter')
        .map(p => p.name)
        .filter((n): n is string => typeof n === 'string');

    const js = typeof body === 'string' && body.trim().startsWith('{{') && body.trim().endsWith('}}')
        ? body.trim().slice(2, -2).trim()
        : undefined;

    const fn = ((...args: unknown[]): unknown => {
        if (js === undefined) return undefined;
        const self = artifactProxy(receiver);
        const scope: Record<string, unknown> = {};
        params.forEach((p, i) => scope[p] = wrapArgument(args[i]));
        return runBody(js, self, scope);
    }) as QueryFn;

    fn.ast = receiver; // identity escape hatch, mirroring the element adapter
    return fn;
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
