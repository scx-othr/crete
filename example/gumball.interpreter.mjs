#!/usr/bin/env node
/**
 * A reference Crete interpreter: the Gumball machine from `example/gumball.statemachine.crete`.
 *
 * The model is data; the *dynamics* live here. Nothing in `statemachine.crete` says what a guard
 * means or when an `entry` action runs — an interpreter decides, and this file is one way to decide:
 *
 *   1. load the model (`loadCreteModel`, which also validates it and links `crete.core`),
 *   2. read it through `artifactProxy` (structure: states, transitions, triggers, guards, actions),
 *   3. keep the runtime state (variables, current state) *outside* the model — the proxy is read-only,
 *   4. run the model's own `{{ … }}` bodies with `runBody`, deciding what they may reach.
 *
 * Usage:  node example/gumball.interpreter.mjs [model.crete] [event…]
 * (from the repository root, after `npm run build` — it imports `crete-language` and
 * `crete-transform` from the workspace's `node_modules`)
 */
import { artifactProxy, runBody } from 'crete-language';
import { loadCreteModel } from 'crete-transform';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const modelFile = argv.find(arg => arg.endsWith('.crete'));
const events = argv.filter(arg => !arg.endsWith('.crete') && !arg.startsWith('--'));
// `--balls=2` seeds a declared variable: see the note on initialization below.
const seeds = Object.fromEntries(
    argv.filter(arg => /^--[\w]+=/.test(arg)).map(arg => {
        const [name, value] = arg.slice(2).split('=');
        return [name, Number(value)];
    }),
);

// `crete.core` reaches the model through the built-in registry — the kernel is not an example file.
const [machine] = await loadCreteModel(
    [modelFile ?? join(repo, 'example/gumball.statemachine.crete')],
    [{ package: 'crete.core', resource: join(repo, 'packages/language/builtins/crete.crete') }],
);

// ---- runtime ------------------------------------------------------------------------------

const model = artifactProxy(machine);

/**
 * The machine as its own scripts see it: a mutable variable store in front of the read-only model.
 * Crete variables have no initial-value feature in `statemachine.crete`, so a declaration starts at
 * zero — an interpreter always fills in the semantics the language left open.
 */
const variables = new Map(model.children['variable'].map(v => [v.name, seeds[v.name] ?? 0]));
const self = new Proxy(Object.create(null), {
    get: (_t, prop) =>
        typeof prop === 'string' && variables.has(prop)
            ? variables.get(prop)
            : machine[prop],
    has: (_t, prop) => (typeof prop === 'string' && variables.has(prop)) || prop in machine,
    set: (_t, prop, value) => {
        if (typeof prop === 'string') variables.set(prop, value); // `self.balls--` lands here
        return true;
    },
});

/**
 * What a `{{ … }}` body may reach. `runBody` gives the body an empty world apart from `self`, so every
 * capability is a decision: a *labelled* logging channel here (model-written output stays visually apart
 * from the interpreter's own trace), trigger parameters like `amount` because the interpreter passes
 * them. No `require`, no `process`, no globals — and a 500 ms timeout per body.
 */
const capabilities = { console: { log: (...args) => console.log('  │', ...args) } };

let current = model.initial;

/**
 * Evaluate a model-written script. `source` is the raw attribute value including its `{{ }}`
 * delimiters, which the proxy hands back verbatim — stripping them is the interpreter's job.
 */
function evaluate(source, extra = {}) {
    const js = source.trim().replace(/^\{\{/, '').replace(/\}\}$/, '').trim();
    return runBody(js, self, { ...capabilities, ...extra });
}

// ---- the abstract syntax of the language, read through the adapter -------------------------

const transitionsOf = state => model.children['transition'].filter(t => t.fromState.name === state.name);

function fire(event, args = {}) {
    const enabled = transitionsOf(current).filter(t => t.children['trigger'][0]?.name === event);
    if (enabled.length === 0) {
        console.log(`  ${event}: no transition from ${current.name}`);
        return false;
    }
    const transition = enabled.find(t => holds(t));
    if (!transition) {
        console.log(`  ${event}: blocked — every guard evaluated false in ${current.name}`);
        return false;
    }

    run(current.children['exit'], args);                         // leave
    run(transition.children['action'], args);                    // do
    current = transition.toState;
    run(current.children['entry'], args);                        // arrive
    console.log(`  ${event} ⟶ ${current.name}   [${[...variables].map(([k, v]) => `${k}=${v}`).join(', ')}]`);
    return true;

    // A guard with no body is an unguarded transition: it holds.
    function holds(t) {
        const guard = t.children['guard'][0];
        return guard === undefined || Boolean(evaluate(guard.condition));
    }
    // Child collections are always arrays — even a child declared without `@many` — hence the loop.
    function run(owners, extra) {
        for (const owner of owners ?? []) {
            const body = owner.body;
            if (typeof body === 'string') evaluate(body, extra);
            else if (owner.spec) console.log(`  · ${owner.spec}`); // prose-only: nothing to execute
        }
    }
}

// ---- the dynamic behaviour ----------------------------------------------------------------

console.log(`GumballMachine in ${current.name}`);
for (const variable of variables) console.log(`  ${variable[0]} = ${variable[1]}`);

// A worked trace when nothing was given: both `dispense` guards fire, then the sold-out refill.
const script = events.length > 0
    ? events.map(event => [event, {}])
    : [
          ['insertQuarter', {}], ['turnCrank', {}], ['dispense', {}],   // guard: balls > 1
          ['insertQuarter', {}], ['turnCrank', {}], ['dispense', {}],   // guard: balls == 1
          ['refill', { amount: 5 }],                                    // prose action: spec, no body
      ];

for (const [event, args] of script) fire(event, args);
console.log(`Stopped in ${current.name}${current.final ? ' (final state)' : ''}`);
