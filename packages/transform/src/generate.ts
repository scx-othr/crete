import Handlebars from 'handlebars';
import { artifactProxy, type Artifact } from 'crete-language';
import { OutputSink } from './output.js';
import { registerCoreHelpers } from './helpers.js';
import { assertValidated } from './diagnostics.js';

export interface GenerateOptions {
    /** The entry template source; its top context is the model artifact. */
    entry: string;
    /** Partial templates, keyed by the name they are invoked with (`{{> name}}`). */
    partials?: Record<string, string>;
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
    template(artifactProxy(model), { data: { sink } });
    return sink.files;
}
