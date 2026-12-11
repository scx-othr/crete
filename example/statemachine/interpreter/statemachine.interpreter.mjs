#!/usr/bin/env node
/**
 * A generic interpreter for the Crete state-machine language (`example/statemachine/statemachine.crete`).
 *
 * Nothing here knows the gumball machine or any other concrete model: the script takes the path
 * of a `.statemachine.crete` model, validates it, and then runs it interactively. Each step
 * prints the current state and the declared variables; the user enters a trigger event with
 * optional positional arguments (`turnCrank`, `refill 5`). The machine fires the first enabled
 * transition whose trigger matches and whose guard holds — exit actions, transition actions and
 * entry actions included — or reports why it did not and stays where it is.
 *
 * The model is data; the dynamics live here. `statemachine.crete` declares states, transitions,
 * triggers, guards and actions but says nothing about when a guard is evaluated or what an entry
 * action means for execution — this interpreter decides:
 *
 *   1. load the model (`loadCreteModel` validates it and links `crete.core` through the registry),
 *   2. read it through `artifactProxy` (read-only structure),
 *   3. keep the runtime state — current state and a mutable variable store — outside the model,
 *   4. run the model's own `{{ … }}` scripts with `runBody`, deciding what they may reach.
 *
 * Semantics this interpreter fills in (the language leaves each one open):
 *   - declared variables start at 0 unless seeded with `--name=value` on the command line;
 *   - a guard with no `condition` script holds;
 *   - the first matching transition (in declaration order) whose guard holds fires;
 *   - trigger parameters are bound to the entered arguments by declaration order, and are visible
 *     to guard, action, entry and exit scripts of that step;
 *   - an action with only a `spec` prints the spec and executes nothing.
 *
 * Usage:  node example/statemachine/interpreter/statemachine.interpreter.mjs <model.statemachine.crete> [--var=value …]
 * Commands at the prompt: an event name with optional arguments, `help`, or `quit`.
 */
import { artifactProxy, runBody, stripDocIndent } from 'crete-language';
import { loadCreteModel } from 'crete-transform';
import { createInterface } from 'node:readline/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);

const modelFile = argv.find(arg => !arg.startsWith('--'));
if (!modelFile || !modelFile.endsWith('.crete')) {
    console.error('usage: statemachine.interpreter.mjs <model.statemachine.crete> [--var=value …]');
    process.exit(1);
}
const seeds = Object.fromEntries(
    argv.filter(arg => /^--[\w]+=/.test(arg)).map(arg => {
        const [name, value] = arg.slice(2).split('=');
        return [name, Number(value)];
    }),
);

// `crete.core` reaches the model through the built-in registry — the kernel is not an example file.
const [machine] = await loadCreteModel(
    [resolve(process.cwd(), modelFile)],
    [{ package: 'crete.core', resource: resolve(repo, 'packages/language/builtins/crete.crete') }],
);

// ---- runtime ------------------------------------------------------------------------------

const model = artifactProxy(machine);
if (model.concept?.name !== 'stateMachine') {
    console.error(`${modelFile}: root concept is '${model.concept?.name}', expected 'stateMachine'`);
    process.exit(1);
}

/** Runtime variable store in front of the read-only model: declarations start at 0 (or their seed). */
const variables = new Map((model.children['variable'] ?? []).map(v => [v.name, seeds[v.name] ?? 0]));

/**
 * What the model's scripts see as `self`: the variables first, then the model's own navigation,
 * so a guard can read `self.balls` (runtime) and `self.name` (model) alike. Assignments like
 * `self.balls--` land in the variable store, never in the model.
 */
const self = new Proxy(Object.create(null), {
    get: (_t, prop) =>
        typeof prop === 'string' && variables.has(prop)
            ? variables.get(prop)
            : machine[prop],
    has: (_t, prop) => (typeof prop === 'string' && variables.has(prop)) || prop in machine,
    set: (_t, prop, value) => {
        if (typeof prop === 'string') variables.set(prop, value);
        return true;
    },
});

/** What a `{{ … }}` body may reach: a labelled logging channel and nothing else, plus a timeout. */
const capabilities = { console: { log: (...args) => console.log('  │', ...args) } };

let current = model.initial;
if (!current) {
    console.error(`${modelFile}: no initial state resolved`);
    process.exit(1);
}

/** Run one model-written script; the `{{ }}` delimiters come with the attribute value verbatim. */
function evaluate(source, extra = {}) {
    const js = String(source).trim().replace(/^\{\{/, '').replace(/\}\}$/, '').trim();
    return runBody(js, self, { ...capabilities, ...extra });
}

// ---- one step of the machine ----------------------------------------------------------------

function eventsOf(state) {
    return [...new Set(
        (model.children['transition'] ?? [])
            .filter(t => t.fromState?.name === state.name)
            .map(t => t.children['trigger'][0]?.name)
            .filter(Boolean),
    )];
}

/** Run every `{{ }}` body of the given owners (actions, entry/exit); spec-only owners are printed. */
function runAll(owners, extra = {}) {
    const spoken = [];
    for (const owner of owners ?? []) {
        const body = owner.body;
        if (typeof body === 'string') evaluate(body, extra);
        else if (owner.spec) {
            // The `"""` delimiters come with a doc value verbatim, as `{{ }}` does with a script;
            // stripDocIndent also removes the common indent of doc lines written indented.
            const text = stripDocIndent(String(owner.spec)).trim().replace(/^"""/, '').replace(/"""$/, '').trim();
            console.log(`  · ${text}`);
            spoken.push(text);
        }
    }
    return spoken.join(' ');
}

// ---- interactive loop -----------------------------------------------------------------------

function status() {
    console.log(`state: ${current.name}${current.final ? ' (final)' : ''}`);
    if (variables.size > 0) {
        console.log(`vars:  ${[...variables].map(([k, v]) => `${k} = ${v}`).join(', ')}`);
    }
}

/** Bind the trigger's declared parameters to the entered arguments, by declaration order. */
function bindArgs(transition, values) {
    const params = transition?.children['trigger'][0]?.children['parameter'] ?? [];
    const bound = {};
    params.forEach((p, i) => { if (values[i] !== undefined) bound[p.name] = values[i]; });
    return bound;
}

function parseLine(line) {
    const parts = line.trim().split(/\s+/);
    const name = parts[0];
    const values = parts.slice(1).map(t => (/^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t));
    return { name, values };
}

/** A step, ordered properly: exit → action → move → entry, with guards evaluated beforehand. */
function step(name, values) {
    const candidates = (model.children['transition'] ?? []).filter(
        t => t.fromState?.name === current.name && t.children['trigger'][0]?.name === name,
    );
    if (candidates.length === 0) {
        const events = eventsOf(current);
        return `no '${name}' transition from ${current.name}` +
            (events.length ? ` — available: ${events.join(', ')}` : ' (no outgoing transitions)');
    }
    const args = bindArgs(candidates[0], values);
    const transition = candidates.find(t => {
        const guard = t.children['guard'][0];
        return guard === undefined || Boolean(evaluate(guard.condition, bindArgs(t, values)));
    });
    if (!transition) return `'${name}' blocked — every guard evaluated false in ${current.name}`;

    runAll(current.children['exit'], args);
    runAll(transition.children['action'], args);
    current = transition.toState;
    runAll(current.children['entry'], args);
    return `⟶ ${current.name}`;
}

const rl = createInterface({ input: process.stdin });

/** Print the status and the prompt, then handle one command line. */
function prompt() {
    status();
    process.stdout.write('> ');
}

/** Handle one entered line; returns false when the session should end. */
function handle(line) {
    const trimmed = line.trim();
    if (trimmed === '') { prompt(); return true; }
    if (/^(quit|exit)$/.test(trimmed)) return false;
    if (trimmed === 'help') {
        console.log(`events from ${current.name}: ${eventsOf(current).join(', ') || '(none)'}`);
        prompt();
        return true;
    }
    const { name, values } = parseLine(trimmed);
    console.log(step(name, values));
    prompt();
    return true;
}

console.log(`${machine.name}: enter a trigger event (help for the current options, quit to end)`);
prompt();
for await (const line of rl) {
    if (!handle(line)) break;
}
console.log(`stopped in ${current.name}${current.final ? ' (final state)' : ''}`);
rl.close();
