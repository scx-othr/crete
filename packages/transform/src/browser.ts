/**
 * The disk-free half of Crete2T.
 *
 * The package root also exports the file-facing conveniences — `loadTemplates`, `loadModel`,
 * the CLI — which read from disk and therefore cannot load in a browser. This entry exports
 * everything that never touches the file system: the pure `generate` pipeline, the specification
 * splitter (feed it a source string), and the diagnostics readers. It is what an embedder runs
 * when the model arrives by upload and the output leaves by download — see `example/featuremodel/app/`,
 * the browser feature configurator of the tool paper, which parses and validates uploaded models
 * through these exports.
 *
 * Note that `templates.js`'s disk loaders are still *linked* when bundling this module (the
 * ES module graph imports the file); they are never *called* from here. Browser bundles alias
 * `node:fs` away — see `example/featuremodel/app/build.mjs`.
 */
export { generate, type GenerateOptions } from './generate.js';
export { OutputSink } from './output.js';
export { registerCoreHelpers, type FileOptions } from './helpers.js';
export {
    parseTemplateSpec,
    parseSpec,
    TEMPLATE_SUFFIX,
    type ParsedSpec,
    type SpecMeta,
    type TemplateDeclaration
} from './templates.js';
export {
    assertValidated,
    documentDiagnostics,
    formatDiagnostics,
    hasErrors,
    ModelValidationError,
    type ModelDiagnostic
} from './diagnostics.js';
