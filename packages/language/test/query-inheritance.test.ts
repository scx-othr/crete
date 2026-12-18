import { describe, it, expect } from 'vitest';
import { artifactProxy } from '../src/index.js';
import type { Unit } from '../src/generated/ast.js';
import { build, diagnostics, makeServices, registerKernel } from './helper.js';

// Query inheritance and override through the semantic adapter:
//   `derived` extends `base` and redeclares `greet`; `describe` (inherited from
//   `base`) calls `self.greet()`, so on a `derived` element it must reach the
//   override — virtual dispatch, not early binding.
const L1 = `import crete.core.*
package q {
    @rootable concept holder {
        @many child :ofType base
    }
    @named concept base {
        query greet :ofType string {
            body = {{ return "base"; }}
        }
        query describe :ofType string {
            body = {{ return self.greet() + ":" + self.name; }}
        }
    }
    @named concept derived :extends base {
        query greet :ofType string {
            body = {{ return "derived"; }}
        }
    }
}`;

const L0 = `import q.* from "q.crete"
holder h {
    base b
    derived d
}`;

async function load() {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [l1doc, l0doc] = await build(ctx, {
        'file:///q.crete': L1,
        'file:///model.crete': L0,
    });
    return { l1Diags: diagnostics(l1doc), l0Diags: diagnostics(l0doc), l0doc };
}

describe('query inheritance and override', () => {
    it('a subclass may redeclare an inherited query without diagnostics', async () => {
        const { l1Diags, l0Diags } = await load();
        expect(l1Diags).toEqual([]);
        expect(l0Diags).toEqual([]);
    });

    it('exposes an inherited query on the subclass instance', async () => {
        const { l0doc } = await load();
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const b = holder.children['base'][0];
        const d = holder.children['derived'][0];
        expect(b.greet()).toBe('base');
        expect(d.greet()).toBe('derived');
    });

    it('dispatches an inherited query body to the subclass override (virtual dispatch)', async () => {
        const { l0doc } = await load();
        const root = (l0doc.parseResult.value as Unit).artifacts[0];
        const holder = artifactProxy(root) as any;
        const d = holder.children['derived'][0];
        expect(d.describe()).toBe('derived:d');
    });
});