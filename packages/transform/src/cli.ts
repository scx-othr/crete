import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { loadModel, declaredConceptNames, unknownExtensionTargets, type Builtin } from './model.js';
import { loadTemplates } from './templates.js';
import { generate } from './generate.js';
import { ModelValidationError, formatDiagnostics } from './diagnostics.js';

const USAGE = `crete2t — render a Crete model to files with a Handlebars template

Usage:
  crete2t <model.crete> --templates <path> [options]

Options:
  -t, --templates <path>  Template specification (required): either a single *.crete2t.hbs file that
                          declares its templates with {{#template name}}…{{/template}}, or a
                          directory of *.crete2t.hbs files (one template per file). The entry is the
                          template named "main"; every template is a partial ({{> generateEntity}}).
  -e, --entry <name>      Name of the entry template (default: main)
  -o, --out <dir>         Output directory (default: ./generated)
  -b, --builtin pkg=path  Register a built-in package for path-less imports (repeatable).
                          crete.core is taken from the bundled kernel (builtins/crete.crete);
                          if that is missing the CLI stops unless -b supplies crete.core.
      --overwrite         Allow a {{#file path}} to overwrite an earlier file with the same path
      --strict            Handlebars strict mode: throw on unknown properties
      --no-validate       Skip the "model must be validated" requirement (not recommended)
  -h, --help              Show this help
`;

/**
 * The kernel this CLI uses: the one that belongs to the `crete-language` it is linked against,
 * resolved through the dependency graph (`crete-language` exports its kernel as a subpath). No copied
 * snapshot — so the kernel can never drift from the parser that interprets it, in the workspace or in
 * an installed tree, and from any working directory. A caller that wants a different kernel says so
 * with `-b crete.core=<path>`.
 */
function bundledKernel(): string | undefined {
    try {
        return createRequire(import.meta.url).resolve('crete-language/builtins/crete.crete');
    } catch {
        return undefined;
    }
}

function parseBuiltins(specs: string[]): Builtin[] {
    return specs.map(spec => {
        const eq = spec.indexOf('=');
        if (eq < 0) return { package: spec, resource: resolve(spec) };
        return { package: spec.slice(0, eq), resource: resolve(spec.slice(eq + 1)) };
    });
}

/**
 * CLI entry. Returns a process exit code (0 on success). Never throws for expected failures —
 * diagnostics and errors are written to stderr.
 */
export async function run(argv: string[]): Promise<number> {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            templates: { type: 'string', short: 't' },
            entry: { type: 'string', short: 'e' },
            out: { type: 'string', short: 'o' },
            builtin: { type: 'string', multiple: true, short: 'b' },
            overwrite: { type: 'boolean' },
            strict: { type: 'boolean' },
            'no-validate': { type: 'boolean' },
            help: { type: 'boolean', short: 'h' }
        }
    });

    if (values.help) {
        process.stdout.write(USAGE);
        return 0;
    }
    if (positionals.length === 0) {
        process.stderr.write('error: a <model.crete> file is required\n\n' + USAGE);
        return 1;
    }

    const modelFile = positionals[0];
    if (!values.templates) {
        process.stderr.write('error: --templates <path> is required\n\n' + USAGE);
        return 1;
    }
    const outDir = resolve(values.out ?? 'generated');

    const builtins = parseBuiltins(values.builtin ?? []);
    if (!builtins.some(b => b.package === 'crete.core')) {
        const kernel = bundledKernel();
        if (!kernel) {
            process.stderr.write(
                'error: crete.core could not be resolved from the crete-language package\n' +
                '       run "npm install", or pass --builtin crete.core=<path>\n');
            return 1;
        }
        builtins.unshift({ package: 'crete.core', resource: kernel });
    }

    try {
        const { artifacts, allDocuments, diagnostics } = await loadModel([modelFile], builtins);
        const errors = diagnostics.filter(d => d.severity === 1);
        if (errors.length > 0) {
            process.stderr.write(`Model has validation errors:\n${formatDiagnostics(errors)}\n`);
            return 1;
        }
        const root = artifacts[0];
        if (!root) {
            process.stderr.write(`error: no artifact found in ${modelFile}\n`);
            return 1;
        }

        const { entry, partials, extensions } = loadTemplates(resolve(values.templates), values.entry ?? 'main');
        // An extension whose target concept the model does not declare would never fire — the
        // adapter matches on the concept chain — so a typo'd target fails the run here.
        const unknown = unknownExtensionTargets(extensions, declaredConceptNames(allDocuments));
        if (unknown.length > 0) {
            for (const message of unknown) {
                process.stderr.write(`error: ${message}\n`);
            }
            return 1;
        }
        const files = generate(root, {
            entry,
            partials,
            extensions,
            overwrite: values.overwrite ?? false,
            strict: values.strict ?? false,
            validate: !values['no-validate']
        });

        if (files.size === 0) {
            process.stderr.write('warning: no output files produced — does the template use {{#file}}?\n');
        }
        for (const [path, content] of files) {
            const target = resolve(outDir, path);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, content);
            process.stdout.write(`wrote ${target}\n`);
        }
        return 0;
    } catch (e) {
        if (e instanceof ModelValidationError) {
            process.stderr.write(`${e.message}\n`);
            return 1;
        }
        process.stderr.write(`error: ${(e as Error).message}\n`);
        return 1;
    }
}
