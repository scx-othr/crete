import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const interpreter = resolve(repo, 'example/statemachine/interpreter/statemachine.interpreter.mjs');

/**
 * The generic state-machine interpreter (`example/statemachine/interpreter/statemachine.interpreter.mjs`) driven
 * non-interactively: the gumball machine is just the data — the interpreter hard-codes nothing
 * about it, so these assertions are about the interpreter reading *the model's* declarations:
 * trigger matching, guard order and blocking, the staying-put rule on refusal, entry actions
 * on arrival, and spec-only actions printed rather than executed.
 */
function run(args: string[], stdin: string): Promise<string> {
    return new Promise((done, fail) => {
        const child = spawn(process.execPath, [interpreter, ...args], { cwd: repo });
        let out = '';
        child.stdout.on('data', d => { out += String(d); });
        child.stderr.on('data', d => { out += String(d); });
        child.on('close', code => (code === 0 || code === null ? done(out) : fail(new Error(`exit ${code}: ${out}`))));
        child.stdin.write(stdin);
        child.stdin.end();
    });
}

describe('statemachine.interpreter.mjs (generic, interactive)', () => {
    it('runs the gumball model through guards, refusals and entry actions', async () => {
        const out = await run(
            ['example/statemachine/gumball.statemachine.crete', '--balls=1'],
            [
                'insertQuarter',
                'turnCrank',
                'dispense',      // guard balls == 1 → SoldOut (first-holding-guard rule)
                'help',
                'eject',         // unknown from SoldOut → error, stay
                'quit',
            ].join('\n') + '\n',
        );
        expect(out).toContain('state: NoQuarter');
        expect(out).toContain('balls = 1');
        expect(out).toContain('⟶ HasQuarter');
        expect(out).toContain('⟶ Sold');
        expect(out).toContain('⟶ SoldOut');
        expect(out).toContain('Machine is sold out.');      // entry action of SoldOut ran
        expect(out).toContain('events from SoldOut: refill');
        expect(out).toContain("no 'eject' transition from SoldOut");
        expect(out).toContain('stopped in SoldOut');   // SoldOut is not @final — only TheEnd is
    }, 30000);

    it('blocks on failing guards and stays in the current state', async () => {
        const out = await run(
            ['example/statemachine/gumball.statemachine.crete'],           // balls starts at 0
            ['insertQuarter', 'turnCrank', 'dispense', 'quit'].join('\n') + '\n',
        );
        expect(out).toContain("blocked — every guard evaluated false in Sold");
        expect(out).toContain('stopped in Sold');             // no move after the refusal
        expect(out).not.toContain('⟶ SoldOut');
    }, 30000);

    it('refuses a model whose root is not a stateMachine', async () => {
        const child = await new Promise<number | null>(done => {
            const c = spawn(process.execPath, [interpreter, 'example/featuremodel/tv.featuremodel.crete'], { cwd: repo });
            c.stdout.resume(); c.stderr.resume();
            c.on('close', code => done(code));
        });
        expect(child).toBe(1);
    }, 30000);
});
