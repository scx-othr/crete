import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadModel, type Builtin } from './model.js';
import { loadTemplatesFromDir } from './templates.js';
import { generate } from './generate.js';
import { ModelValidationError, formatDiagnostics } from './diagnostics.js';

const USAGE = `crete-m2t — render a Crete model to files with a Handlebars template

Usage:
  crete-m2t <model.crete> --templates <dir> [options]

Options:
  -t, --templates <dir>   Template directory of *.crete.hbs files (required). The entry is
                          "main.crete.hbs"; other files become partials (generateEntity.crete.hbs
                          is invoked as {{> generateEntity}}).
  -e, --entry <name>      Entry template basename without suffix (default: main)
  -o, --out <dir>         Output directory (default: ./generated)
  -b, --builtin pkg=path  Register a built-in package for path-less imports (repeatable).
                          crete.core is auto-registered when the bundled kernel is found.
      --overwrite         Allow a {{#file path}} to overwrite an earlier file with the same path
      --strict            Handlebars strict mode: throw on unknown properties
      --no-validate       Skip the "model must be validated" requirement (not recommended)
  -h, --help              Show this help
`;

/** Locate the bundled kernel (`crete.core`), falling back to the repository's example copy. */
function resolveKernel(): string | undefined {
    const here = dirname(fileURLToPath(import.meta.url));
    const candidates = [
        join(here, '..', 'builtins', 'crete.crete'),   // bundled next to out/ at runtime
        resolve('example/crete.crete'),
        resolve('runtime/crete.crete'),
    ];
    return candidates.find(existsSync);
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
        process.stderr.write('error: --templates <dir> is required\n\n' + USAGE);
        return 1;
    }
    const outDir = resolve(values.out ?? 'generated');

    const builtins = parseBuiltins(values.builtin ?? []);
    if (!builtins.some(b => b.package === 'crete.core')) {
        const kernel = resolveKernel();
        if (kernel) builtins.unshift({ package: 'crete.core', resource: kernel });
    }

    try {
        const { artifacts, diagnostics } = await loadModel([modelFile], builtins);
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

        const { entry, partials } = loadTemplatesFromDir(resolve(values.templates), values.entry ?? 'main');
        const files = generate(root, {
            entry,
            partials,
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
