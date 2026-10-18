/**
 * The Crete feature workbench — one browser-resident app for *every* feature model.
 *
 * This is the dynamic-interpretation half of the tool paper's running example. Where the old
 * flow generated one bespoke HTML file per model (an `fm2html` Crete2T specification compiled
 * the model's structure and constraint rules into the page), this single file *interprets*
 * whatever model it is given:
 *
 *   1. the uploaded text is parsed by the real Crete services (Langium, in the browser, with
 *      the kernel registered from an embedded copy — the same built-in-registry mechanism the
 *      VS Code extension uses), together with the metamodel files it imports,
 *   2. validation runs — including the metamodel's own `constraint` bodies, through the same
 *      object adapter that serves the validator, the templates, and `example/gumball.interpreter.mjs`
 *      (in the browser `node:vm` is replaced by a `Function`-based shim; see `vm-shim.mjs`),
 *   3. the configuration tree is built from the *model* through the adapter: the feature list,
 *      the modality of each feature, and its `requires` / `excludes` clauses are read, not baked in,
 *   4. selections are interpreted live: a choice brings in what it `requires` (transitively) and
 *      a choice that would break an `excludes` clause is refused with the clause that refuses it,
 *   5. the SysML v2 pane is produced by the *Crete2T engine itself*, running in the browser:
 *      the embedded `example/sysml/fm2sysml.crete2t.hbs` specification renders the validated
 *      model through `generate()` — a model-to-text transformation, not a custom generator.
 *
 * Nothing is fetched and nothing is served: the file holds its kernel, its metamodel, its
 * specification, and two sample models (Television, CoffeeMachineModel) as embedded text.
 */
import { artifactProxy, createCreteServices } from 'crete-language';
import { EmptyFileSystem, URI } from 'langium';
import { documentDiagnostics, generate, parseSpec } from 'crete-transform/browser';
import { embeds } from 'embeds';

// ---------------------------------------------------------------------------
// the Crete language, in the browser
// ---------------------------------------------------------------------------

const services = createCreteServices({ ...EmptyFileSystem });
const documentFactory = services.shared.workspace.LangiumDocumentFactory;
const documentBuilder = services.shared.workspace.DocumentBuilder;

// The kernel reaches the app the way it reaches the extension: through the built-in registry,
// imported without a path (`import crete.core`). It is embedded text, not a served file.
await services.Crete.crete.builtinRegistry.register([{
    package: 'crete.core',
    resource: URI.parse('file:///crete-core/crete.crete'),
    content: embeds['crete.crete']
}]);

/** `import … from "x.crete"` — the file imports the app resolves from its embedded metamodels. */
const IMPORT_RE = /import\s+[\w.]+(?:\s*\.\s*\*)?\s+from\s+"([^"]+)"/g;

/**
 * Parse, link, and validate `files` (name → text) as one Crete build. The main file is the
 * uploaded model; file imports resolve against the other uploads and, failing that, against
 * the embedded standard metamodels (`featuremodel.crete`). Returns the root artifact of the
 * main file, every flattened diagnostic, and any import the app cannot supply.
 */
async function loadFiles(files, mainName) {
    const docs = [];
    const byName = new Map();
    const missing = new Set();
    const add = (name, text) => {
        if (byName.has(name)) return;
        const doc = documentFactory.fromString(text, URI.parse('file:///workbench/' + name));
        byName.set(name, doc);
        docs.push(doc);
    };
    for (const [name, text] of Object.entries(files)) add(name, text);
    // transitively pull in embedded imports; anything else is named, not silently dropped
    for (let i = 0; i < docs.length; i++) {
        for (const m of docs[i].textDocument.getText().matchAll(IMPORT_RE)) {
            const file = m[1];
            if (byName.has(file)) continue;
            if (embeds[file]) add(file, embeds[file]);
            else missing.add(file);
        }
    }
    await documentBuilder.build(docs, { validation: true });
    const main = byName.get(mainName);
    const unit = main.parseResult.value;
    const root = unit.artifacts.find(a => a.concept?.ref?.name === 'featureModel') ?? unit.artifacts[0];
    const diagnostics = docs.flatMap(documentDiagnostics);
    return { root, diagnostics, missing: [...missing] };
}

// ---------------------------------------------------------------------------
// model reading — through the object adapter, never by re-parsing the text
// ---------------------------------------------------------------------------

/** One feature as the workbench sees it: structure and clauses read through the adapter. */
function featureData(rootProxy) {
    const list = [];
    const walk = (proxy, parent) => {
        list.push({
            name: proxy.name,
            parent,
            mandatory: proxy.mandatory === true,
            requires: (proxy.requires ?? []).map(r => r.name),
            excludes: (proxy.excludes ?? []).map(x => x.name)
        });
        for (const child of proxy.children['feature']) walk(child, proxy.name);
    };
    walk(rootProxy, null);
    return list;
}

// ---------------------------------------------------------------------------
// constraint interpretation — what `fm2html` used to bake in, decided at run time
// ---------------------------------------------------------------------------

/** The selection plus everything its `requires` need, transitively. */
function closure(features, selected, index) {
    const out = new Set([...selected].filter(n => index.has(n)));
    let frontier = [...out];
    while (frontier.length) {
        const next = [];
        for (const n of frontier) {
            for (const r of index.get(n).requires) {
                if (!out.has(r)) { out.add(r); next.push(r); }
            }
        }
        frontier = next;
    }
    return out;
}

/** The first `a excludes b` with both ends inside `selected`, if any. */
function conflict(index, selected) {
    for (const a of selected) {
        for (const b of index.get(a)?.excludes ?? []) {
            if (selected.has(b)) return `${a} excludes ${b}`;
        }
    }
    return null;
}

/** Why enabling `name` on `selected` is impossible, or `null` when it is possible. */
function refusal(features, selected, name) {
    const index = new Map(features.map(f => [f.name, f]));
    const next = closure(features, new Set([...selected, name]), index);
    return conflict(index, next);
}

/** The initial selection: every mandatory feature, plus whatever they require. */
function initialSelection(features) {
    const index = new Map(features.map(f => [f.name, f]));
    const mandatory = features.filter(f => f.mandatory).map(f => f.name);
    return closure(features, mandatory, index);
}

/** Applying a toggle: returns `{ selected, refused }` with the clause that refused, if any. */
function toggle(features, selected, name, on) {
    const index = new Map(features.map(f => [f.name, f]));
    if (index.get(name).mandatory) {
        return { selected, refused: `${name} is mandatory` };
    }
    if (!on) {
        const requirers = [...selected].filter(s => (index.get(s)?.requires ?? []).includes(name));
        if (requirers.length > 0) {
            return { selected, refused: `${name} is required by ${requirers.join(', ')}` };
        }
        const next = new Set(selected);
        next.delete(name);
        return { selected: next, refused: null };
    }
    const refused = refusal(features, selected, name);
    if (refused) return { selected, refused };
    return { selected: closure(features, new Set([...selected, name]), index), refused: null };
}

// ---------------------------------------------------------------------------
// SysML v2 output — the Crete2T engine, running in the browser
// ---------------------------------------------------------------------------

const spec = parseSpec(embeds['fm2sysml.crete2t.hbs'], 'fm2sysml.crete2t.hbs');
const entry = spec.declarations.find(d => d.name === 'main').body;
const partials = Object.fromEntries(
    spec.declarations.filter(d => d.name !== 'main').map(d => [d.name, d.body]));

function renderSysML(rootArtifact) {
    // the model was validated by `loadFiles`; `generate` re-checks that gate itself
    return generate(rootArtifact, { entry, partials });
}

// ---------------------------------------------------------------------------
// the page
// ---------------------------------------------------------------------------

const $ = id => document.getElementById(id);

let state = null; // { name, features, selected, sysml: Map }

function status(message, kind) {
    const el = $('status');
    el.textContent = message ?? '';
    el.className = kind ?? '';
    el.style.display = message ? 'block' : 'none';
}

function renderTree() {
    const index = new Map(state.features.map(f => [f.name, f]));
    const byParent = new Map();
    for (const f of state.features) {
        if (!byParent.has(f.parent)) byParent.set(f.parent, []);
        byParent.get(f.parent).push(f);
    }
    const build = (parent) => {
        const ul = document.createElement('ul');
        for (const f of byParent.get(parent) ?? []) {
            const li = document.createElement('li');
            const label = document.createElement('label');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = state.selected.has(f.name);
            box.disabled = f.mandatory;
            if (!f.mandatory && !state.selected.has(f.name)) {
                const why = refusal(state.features, state.selected, f.name);
                if (why) {
                    li.classList.add('unavailable');
                    label.title = why;
                }
            }
            const name = document.createElement('span');
            name.className = 'name';
            name.textContent = f.name;
            const mod = document.createElement('span');
            mod.className = 'mod';
            mod.textContent = f.mandatory ? '(fixed)' : (state.selected.has(f.name) ? '(selected)' : '(optional)');
            label.append(box, name, mod);
            li.append(label);
            const children = build(f.name);
            if (children.childElementCount > 0) li.append(children);
            ul.append(li);
        }
        return ul;
    };
    const tree = $('tree');
    tree.replaceChildren(build(index.get(state.rootName)?.parent ?? null));
    tree.onchange = (e) => {
        const li = e.target.closest('li');
        const name = li?.querySelector('.name')?.textContent;
        if (!name) return;
        const result = toggle(state.features, state.selected, name, e.target.checked);
        state.selected = result.selected;
        renderTree();
        renderSummary();
        status(result.refused ?? null, result.refused ? 'bad' : '');
    };
}

function renderSummary() {
    const selected = state.features.filter(f => state.selected.has(f.name));
    $('selected').replaceChildren(...selected.map(f => {
        const li = document.createElement('li');
        li.textContent = f.name;
        if (f.mandatory) {
            const mod = document.createElement('span');
            mod.className = 'mod';
            mod.textContent = 'fixed';
            li.append(mod);
        }
        return li;
    }));
}

function showModel(name, files, mainName) {
    status(null);
    loadFiles(files, mainName).then(({ root, diagnostics, missing }) => {
        const errors = diagnostics.filter(d => d.severity === 1);
        const lines = diagnostics.map(d =>
            `${(d.uri ?? '').split('/').pop()}:${d.line} — ${d.severity === 1 ? 'error' : 'warning'}: ${d.message}`);
        for (const m of missing) {
            lines.push(`import "${m}" — not uploaded and not embedded in the workbench`);
        }
        $('diagnostics').replaceChildren(...lines.map(l => {
            const p = document.createElement('p');
            p.textContent = l;
            return p;
        }));
        if (errors.length > 0 || missing.length > 0 || !root) {
            status(`${name}: ${errors.length} validation error(s)` + (missing.length ? `, ${missing.length} unresolved import(s)` : ''), 'bad');
            $('model-name').textContent = name;
            $('tree').replaceChildren();
            $('selected').replaceChildren();
            $('sysml').textContent = '';
            return;
        }
        const rootProxy = artifactProxy(root);
        const rootFeature = rootProxy.children['feature'][0];
        if (!rootFeature) {
            status(`${name}: no root feature found — is this a featureModel?`, 'bad');
            return;
        }
        const features = featureData(rootFeature);
        state = {
            name,
            rootName: rootFeature.name,
            features,
            selected: initialSelection(features),
            sysml: renderSysML(root)
        };
        $('model-name').textContent = `${name} — ${features.length} features`;
        renderTree();
        renderSummary();
        const [file, text] = [...state.sysml.entries()][0] ?? ['', ''];
        $('sysml-file').textContent = file;
        $('sysml').textContent = text;
        status(`${name} validated — interpreted, not generated`, 'ok');
    });
}

function openText(name, text) {
    showModel(name.replace(/\.crete$/, ''), { [name]: text }, name);
}

// wiring ----------------------------------------------------------------------

$('samples').replaceChildren(...Object.entries(embeds.samples).map(([label, { name, text }]) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => openText(name, text);
    return button;
}));

const fileInput = $('file');
const openFiles = async (list) => {
    const files = {};
    for (const file of list) files[file.name] = await file.text();
    const main = list.find(f => /\bfeatureModel\b/.test(files[f.name])) ?? list[0];
    showModel(main.name.replace(/\.crete$/, ''), files, main.name);
};
fileInput.onchange = () => openFiles([...fileInput.files]);

const drop = $('drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('hover'); };
drop.ondragleave = () => drop.classList.remove('hover');
drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove('hover');
    openFiles([...e.dataTransfer.files]);
};

$('download').onclick = () => {
    if (!state?.sysml) return;
    const [file, text] = [...state.sysml.entries()][0];
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = file;
    a.click();
    URL.revokeObjectURL(url);
};

$('copy').onclick = async () => {
    const text = $('sysml').textContent;
    if (text) await navigator.clipboard.writeText(text);
};

// A handle for the console and for automated checks: the page's engine, open for experiments.
window.creteWorkbench = { services, loadFiles, artifactProxy, embeds };
