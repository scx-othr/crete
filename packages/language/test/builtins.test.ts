import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DefaultSharedModuleContext, LangiumSharedServices } from 'langium/lsp';
import { NodeFileSystem } from 'langium/node';
import { URI } from 'langium';
import { createCreteServices, type Unit } from '../src/index.js';
import { CRETE_REGISTER_BUILTINS_METHOD } from '../src/crete-builtin-registry.js';
import { diagnostics, has, KERNEL_URI } from './helper.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const unresolvedNeedle = 'Could not resolve reference';

/**
 * A stand-in for the VS Code extension host: it captures the handlers the server registers on its
 * connection so a test can push LSP notifications exactly as `packages/extension` does.
 */
function fakeConnection(): {
    connection: DefaultSharedModuleContext['connection'];
    notify: (method: string, params: unknown) => Promise<void>;
} {
    const notifications = new Map<string, (params: unknown) => unknown>();
    const connection = new Proxy({}, {
        get: (_target, prop) => {
            if (typeof prop !== 'string') return undefined;
            return (...args: unknown[]) => {
                if (prop === 'onNotification') notifications.set(args[0] as string, args[1] as (p: unknown) => unknown);
                return undefined;
            };
        }
    }) as unknown as DefaultSharedModuleContext['connection'];
    return {
        connection,
        notify: async (method, params) => { await notifications.get(method)?.(params); }
    };
}

describe('built-in registry over the LSP wire', () => {
    it('makes crete.core importable from a file URI, without the kernel in the workspace', async () => {
        const { connection, notify } = fakeConnection();
        const { shared, Crete } = createCreteServices({ connection, ...NodeFileSystem });

        await notify(CRETE_REGISTER_BUILTINS_METHOD, [{ package: 'crete.core', resource: KERNEL_URI.toString() }]);

        expect(Crete.crete.builtinRegistry.lookup('crete.core')?.toString()).toBe(KERNEL_URI.toString());
        const doc = await openModel(shared, 'file:///workspace/shop.crete',
            'import crete.core.*\npackage p { @named concept C }');
        expect(diagnostics(doc).filter(d => d.message.includes(unresolvedNeedle))).toEqual([]);
        expect((doc.parseResult.value as Unit).imports[0].artifact.ref?.name).toBe('core');
    });

    it('re-links documents that were linked before the notification arrived', async () => {
        // This is the real startup order: the workspace is indexed while the registry is still empty,
        // so the path-less import fails; the client pushes `crete.registerBuiltins` afterwards. Without
        // the re-link pass the user keeps seeing a red squiggle until they edit the file.
        const { connection, notify } = fakeConnection();
        const { shared } = createCreteServices({ connection, ...NodeFileSystem });

        const doc = await openModel(shared, 'file:///workspace/late.crete',
            'import crete.core.*\npackage p { @named concept C }');
        expect(has(diagnostics(doc), unresolvedNeedle)).toBe(true);

        await notify(CRETE_REGISTER_BUILTINS_METHOD, [{ package: 'crete.core', resource: KERNEL_URI.toString() }]);

        expect(diagnostics(doc).filter(d => d.message.includes(unresolvedNeedle))).toEqual([]);
        expect((doc.parseResult.value as Unit).imports[0].artifact.ref?.name).toBe('core');
    });

    it('re-links documents importing a re-linked document by path (L3 through L2)', async () => {
        // The startup scenario from the bug report: an L3 instance (university.er.crete) imports an L2
        // metamodel (er.crete), which imports the kernel path-less. The initial build runs while the
        // registry is still empty, so er.crete's core references fail — and university's flag/clause
        // scopes, computed from er.crete's *resolved* children, come up empty too. Relinking only the
        // path-less importers would leave university's markers stale until the user edits it.
        const { connection, notify } = fakeConnection();
        const { shared } = createCreteServices({ connection, ...NodeFileSystem });

        const er = await shared.workspace.LangiumDocuments.getOrCreateDocument(
            URI.file(resolve(repo, 'example/er/er.crete')));
        const university = await shared.workspace.LangiumDocuments.getOrCreateDocument(
            URI.file(resolve(repo, 'example/er/university.er.crete')));
        await shared.workspace.DocumentBuilder.build([er, university], { validation: true });
        expect(has(diagnostics(university), unresolvedNeedle)).toBe(true);

        await notify(CRETE_REGISTER_BUILTINS_METHOD, [{ package: 'crete.core', resource: KERNEL_URI.toString() }]);

        expect(diagnostics(university).filter(d => d.message.includes(unresolvedNeedle))).toEqual([]);
        expect(diagnostics(er).filter(d => d.message.includes(unresolvedNeedle))).toEqual([]);
    });

    it('ignores a notification without contributions instead of clearing nothing', async () => {
        const { connection, notify } = fakeConnection();
        const { shared, Crete } = createCreteServices({ connection, ...NodeFileSystem });
        await notify(CRETE_REGISTER_BUILTINS_METHOD, []);
        expect(Crete.crete.builtinRegistry.builtinDocuments).toEqual([]);
        const doc = await openModel(shared, 'file:///workspace/none.crete', 'import crete.core.*\npackage p { }');
        expect(has(diagnostics(doc), unresolvedNeedle)).toBe(true);
    });
});

describe('the crete extension contributes the kernel', () => {
    const manifest = JSON.parse(readFileSync(resolve(repo, 'packages/extension/package.json'), 'utf8')) as {
        contributes: { creteBuiltins?: { package: string; resource: string }[] };
        scripts: Record<string, string>;
    };

    it('declares crete.core under contributes.creteBuiltins', () => {
        const contributed = manifest.contributes.creteBuiltins ?? [];
        expect(contributed).toEqual([{ package: 'crete.core', resource: './builtins/crete.crete' }]);
    });

    it('copies the kernel into the contributed location at build time', () => {
        expect(manifest.scripts['build:prepare']).toContain(
            'shx cp -f ../language/builtins/crete.crete ./builtins/crete.crete');
    });

    it('ships a built copy identical to the kernel it was copied from', () => {
        const shipped = resolve(repo, 'packages/extension/builtins/crete.crete');
        if (!existsSync(shipped)) return; // `npm run build` has not run yet — nothing to compare
        expect(readFileSync(shipped, 'utf8')).toBe(readFileSync(resolve(repo, 'packages/language/builtins/crete.crete'), 'utf8'));
    });

    it('is not available as an example file — the built-in is the only way in', () => {
        expect(existsSync(resolve(repo, 'example/crete.crete'))).toBe(false);
    });
});

describe('the kernel has exactly one home', () => {
    it('is exported by crete-language, so consumers resolve it instead of copying it', () => {
        const manifest = JSON.parse(readFileSync(resolve(repo, 'packages/language/package.json'), 'utf8')) as {
            exports: Record<string, unknown>;
        };
        expect(manifest.exports['./builtins/crete.crete']).toBe('./builtins/crete.crete');
    });

    it('is copied by the extension alone — crete-transform must not grow a second copy', () => {
        // The extension copy is a packaging artifact (gitignored, made by build:prepare); the point
        // here is that crete-transform has none: it resolves the kernel from its dependency.
        expect(existsSync(resolve(repo, 'packages/transform/builtins'))).toBe(false);
    });
});

/**
 * Parse, link and validate one document the way an open editor file arrives: `fromString` alone does
 * not register it, and the re-link pass looks documents up in `LangiumDocuments` — which is exactly
 * what the LSP layer maintains for open files.
 */
async function openModel(shared: LangiumSharedServices, uri: string, text: string) {
    const doc = shared.workspace.LangiumDocumentFactory.fromString(text, URI.parse(uri));
    shared.workspace.LangiumDocuments.addDocument(doc);
    await shared.workspace.DocumentBuilder.build([doc], { validation: true });
    return doc;
}
