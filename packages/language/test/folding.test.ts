import { describe, it, expect } from 'vitest';
import { makeServices, registerKernel, build } from './helper.js';

async function folds(source: string): Promise<[number, number][]> {
    const ctx = makeServices();
    await registerKernel(ctx);
    const [doc] = await build(ctx, { 'file:///m.crete': source });
    const ranges = await ctx.crete.lsp.FoldingRangeProvider!.getFoldingRanges(doc, {
        textDocument: { uri: doc.uri.toString() }
    });
    return (ranges ?? []).map(r => [r.startLine, r.endLine]);
}

const src = [
    'import crete.core.*',        // 0
    'package p {',                // 1
    '    @named concept C {',     // 2
    '        doc = """',          // 3
    '        line two',           // 4
    '        """',                // 5
    '        query q :ofType string {', // 6
    '            body = {{',      // 7
    '                self.name',  // 8
    '            }}',             // 9
    '        }',                  // 10
    '    }',                      // 11
    '}'                           // 12
].join('\n');

describe('folding', () => {
    it('folds package and concept bodies', async () => {
        const ranges = await folds(src);
        expect(ranges).toContainEqual([1, 11]); // package p
        expect(ranges).toContainEqual([2, 10]); // concept C
    });

    it('folds a multiline DOC literal', async () => {
        expect(await folds(src)).toContainEqual([3, 5]);
    });

    it('folds a multiline script, keeping the closing braces visible', async () => {
        const ranges = await folds(src);
        // The `body = {{ … }}` attribute folds up to the line before `}}`.
        expect(ranges).toContainEqual([7, 8]);
        // The query body folds up to the line before its closing `}`.
        expect(ranges).toContainEqual([6, 9]);
    });
});