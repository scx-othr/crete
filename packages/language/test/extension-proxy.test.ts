import { describe, it, expect } from 'vitest';
import { artifactProxy, type CreteExtension, type CreteExtensionEnv } from '../src/index.js';
import type { Unit } from '../src/generated/ast.js';
import { build, diagnostics, makeServices, registerKernel } from './helper.js';

// Extensions injected through the adapter (see CreteExtension): a derivation declared for a
// concept applies to that concept and its subtypes, the deepest declaration wins, extensions
// override same-named metamodel queries — but never an element's own features or the built-ins.
const L1 = `import crete.core.*
package q {
    @rootable concept holder {
        @many child :ofType base
        @many child :ofType both
    }
    @named concept base {
        flag key
        query greet :ofType string {
            body = {{ return "query-base"; }}
        }
        query describe :ofType string {
            body = {{ return self.greet(); }}
        }
    }
    @named concept derived :extends base { }
    @named concept a { }
    @named concept b { }
    @named concept both :extends [a, b] { }
}`;

const L0 = `import q.* from "q.crete"
holder h {
    base plain
    @key base keyed
    derived d
    both m
}`;

async function load() {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [l1doc, l0doc] = await build(ctx, {
        'file:///q.crete': L1,
        'file:///model.crete': L0,
    });
    expect(diagnostics(l1doc)).toEqual([]);
    expect(diagnostics(l0doc)).toEqual([]);
    const root = (l0doc.parseResult.value as Unit).artifacts[0];
    const holder = artifactProxy(root) as any;
    return {
        plain: holder.children['base'][0],
        keyed: holder.children['base'][1],
        d: holder.children['derived'][0],
        m: holder.children['both'][0],
        root,
    };
}

const ext = (name: string, concept: string, body: string, file = 'fixture.hbs'): CreteExtension =>
    ({ name, concept, body, file });
const envOf = (...extensions: CreteExtension[]): CreteExtensionEnv => ({ extensions });

describe('injected extensions on the semantic adapter', () => {
    it('resolves an extension on its exact concept and on subtypes (inherited downward)', async () => {
        const { plain, d } = await load();
        const env = envOf(ext('hi', 'base', 'return "base-ext";'));
        expect((artifactProxy(plain.ast, env) as any).hi()).toBe('base-ext');
        // `derived` extends `base`: the extension declared on `base` rides down the chain.
        expect((artifactProxy(d.ast, env) as any).hi()).toBe('base-ext');
    });

    it('does not reach an extension declared for a narrower concept than the element has', async () => {
        const { plain, d } = await load();
        const env = envOf(ext('only', 'derived', 'return "d";'));
        expect((artifactProxy(plain.ast, env) as any).only).toBeUndefined();
        expect((artifactProxy(d.ast, env) as any).only()).toBe('d');
    });

    it('picks the deepest declaration: a subtype extension overrides a base one', async () => {
        const { plain, d } = await load();
        const env = envOf(
            ext('hi', 'base', 'return "base-ext";'),
            ext('hi', 'derived', 'return "derived-ext";'),
        );
        expect((artifactProxy(plain.ast, env) as any).hi()).toBe('base-ext');
        expect((artifactProxy(d.ast, env) as any).hi()).toBe('derived-ext');
    });

    it('overrides a same-named metamodel query, including inside an inherited query body', async () => {
        const { plain, d } = await load();
        const env = envOf(ext('greet', 'derived', 'return "ext-greet";'));
        // The metamodel query still answers on `base` ...
        expect((artifactProxy(plain.ast, env) as any).greet()).toBe('query-base');
        // ... while the extension wins on `derived` ...
        expect((artifactProxy(d.ast, env) as any).greet()).toBe('ext-greet');
        // ... and `describe` (an inherited query calling self.greet()) dispatches to it.
        expect((artifactProxy(d.ast, env) as any).describe()).toBe('ext-greet');
    });

    it('never shadows an element\'s own flag, but fills in when the flag is absent', async () => {
        const { plain, keyed } = await load();
        const env = envOf(ext('key', 'base', 'return "ext-key";'));
        expect((artifactProxy(keyed.ast, env) as any).key).toBe(true);
        expect((artifactProxy(plain.ast, env) as any).key()).toBe('ext-key');
    });

    it('never shadows a built-in', async () => {
        const { plain } = await load();
        const env = envOf(ext('name', 'base', 'return "ext-name";'));
        expect((artifactProxy(plain.ast, env) as any).name).toBe('plain');
    });

    it('throws on two applicable extensions at equal inheritance depth', async () => {
        const { m } = await load();
        const env = envOf(
            ext('x', 'a', 'return "left";', 'left.hbs'),
            ext('x', 'b', 'return "right";', 'right.hbs'),
        );
        expect(() => (artifactProxy(m.ast, env) as any).x)
            .toThrowError(/ambiguous extension "x".*"a" \(left\.hbs\) and "b" \(right\.hbs\)/);
    });

    it('resolves extension-to-extension calls through the same environment', async () => {
        const { plain } = await load();
        const env = envOf(
            ext('helper', 'base', 'return "help";'),
            ext('user', 'base', 'return self.helper() + "!";'),
        );
        expect((artifactProxy(plain.ast, env) as any).user()).toBe('help!');
    });

    it('is invisible without an environment, and isolated between environments', async () => {
        const { plain, root } = await load();
        const envA = envOf(ext('x', 'base', 'return "A";'));
        const envB = envOf(ext('x', 'base', 'return "B";'));
        // No env: the extension does not exist — and the proxy is not the env-carrying one.
        expect((artifactProxy(plain.ast) as any).x).toBeUndefined();
        const proxyA = artifactProxy(plain.ast, envA);
        const proxyB = artifactProxy(plain.ast, envB);
        expect((proxyA as any).x()).toBe('A');
        expect((proxyB as any).x()).toBe('B');
        // Identity: same artifact + same env is the same proxy; a different env is a different one.
        expect(artifactProxy(plain.ast, envA)).toBe(proxyA);
        expect(artifactProxy(plain.ast, envA)).not.toBe(proxyB);
        expect(artifactProxy(plain.ast)).not.toBe(proxyA);
        expect(artifactProxy(root, envA)).toBe(artifactProxy(root, envA));
    });

    it('enumerates applicable extensions as own keys (the Handlebars hash-copy requirement)', async () => {
        const { plain } = await load();
        const env = envOf(ext('hi', 'base', 'return "x";'), ext('nothere', 'derived', 'return "y";'));
        const keys = Object.keys(Object.getOwnPropertyDescriptors(artifactProxy(plain.ast, env) as object));
        expect(keys).toContain('hi');
        expect(keys).not.toContain('nothere');
    });
});