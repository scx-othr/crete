/**
 * Browser stand-in for `node:vm`, aliased in by `../build.mjs`.
 *
 * The semantic adapter runs model-authored `{{ … }}` bodies through `node:vm` in Node: an isolated
 * context with no host globals and a 500 ms wall-clock budget per body. A browser has no `node:vm`,
 * so this shim keeps the first property — the body sees an empty world apart from `self` and the
 * query parameters — and gives up the second: a `Function`-compiled body cannot be interrupted, so
 * a looping constraint body would hang the tab instead of timing out. The workbench is a demo of
 * dynamic interpretation on the author's own model, not a hostile-input boundary; treat it with the
 * same trust you would give the console.
 */
export function createContext(obj = {}) {
    return obj;
}

export class Script {
    #fn;

    constructor(source) {
        // `Function` compiles non-strict code, so `with` is available and the context object's
        // properties act as the globals the program sees — which is what `runInContext` means.
        // The body is re-read through a *direct* `eval` because a `vm` program's result is its
        // completion value: a bare expression like `self.name === "p"` has no `return`, and a
        // plain function body would hand back `undefined` — falsy, and every constraint would
        // fire. `eval` propagates the completion value, exactly like `Script.runInContext`.
        this.#fn = new Function(`with (this) { return eval(${JSON.stringify(source)}); }`);
    }

    // eslint-disable-next-line no-unused-vars
    runInContext(context, options) {
        return this.#fn.call(context);
    }
}

export default { createContext, Script };
