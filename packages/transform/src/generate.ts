import Handlebars from 'handlebars';
import { artifactProxy, type Artifact, type CreteExtension } from 'crete-language';
import { OutputSink } from './output.js';
import { registerCoreHelpers } from './helpers.js';
import { assertValidated } from './diagnostics.js';

export interface GenerateOptions {
    /** The entry template source; its top context is the model artifact. */
    entry: string;
    /** Partial templates, keyed by the name they are invoked with (`{{> name}}`). */
    partials?: Record<string, string>;
    /**
     * Derivations injected into the semantic adapter for this run — the specification's
     * `{{#extension}}` declarations (`loadTemplates` returns them merged with its imports').
     * Each is exposed as a callable on its concept and subtypes, overriding a same-named
     * metamodel query; templates call them exactly as they call metamodel queries.
     */
    extensions?: CreteExtension[];
    /** Extra domain-specific helpers to register. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    helpers?: Record<string, any>;
    /** Throw on unknown properties (default `false`). */
    strict?: boolean;
    /** Allow a `{{#file path}}` to overwrite an earlier file with the same path. */
    overwrite?: boolean;
    /**
     * Require the model to have been validated and to carry no errors before generating
     * (default `true`). Set `false` only when you have deliberately validated elsewhere.
     */
    validate?: boolean;
}

/**
 * Run a model-to-text transformation.
 *
 * The model artifact is exposed to the template through the shared semantic adapter
 * (`artifactProxy`): `{{ name }}`, `{{ children }}` (a map of child-concept name to child list, so
 * `{{ children.entity }}` or `{{#each (childrenOf this "entity")}}`),
 * `{{#if (hasKey this)}}` (a Crete `query`), etc. A template fans out to many output files via the
 * `{{#file path}}…{{/file}}` block helper. Returns the generated `path → content` map; nothing is
 * written to disk.
 *
 * `options.extensions` injects transformation-local derivations into the adapter for this run —
 * `{{ e.sqlType }}` resolves an extension declared `on attribute` exactly as it would resolve a
 * metamodel query, and the extension wins over a same-named query.
 */
export function generate(model: Artifact, options: GenerateOptions): Map<string, string> {
    if (options.validate ?? true) {
        assertValidated(model);
    }
    const hb = Handlebars.create();
    registerCoreHelpers(hb);
    for (const [name, fn] of Object.entries(options.helpers ?? {})) {
        hb.registerHelper(name, fn);
    }
    for (const [name, source] of Object.entries(options.partials ?? {})) {
        hb.registerPartial(name, source);
    }
    const sink = new OutputSink(options.overwrite);
    const template = hb.compile(options.entry, { noEscape: true, strict: options.strict ?? false });
    // The adapter reports its virtual properties as own+enumerable (see `artifactProxy`), so
    // Handlebars' prototype-access guard resolves them without a security opt-out.
    const env = options.extensions && options.extensions.length > 0 ? { extensions: options.extensions } : undefined;
    template(artifactProxy(model, env), { data: { sink } });
    return sink.files;
}
