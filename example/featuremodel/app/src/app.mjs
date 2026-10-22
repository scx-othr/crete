/**
 * The Crete feature configurator — one browser-resident interpreter for *every* feature model.
 *
 * This is the dynamic-interpretation half of the tool paper's running example. The SysML v2
 * export of the same model is a separate target: run the standalone transformation
 * (`npx crete2t <model> -t example/featuremodel/sysml/fm2sysml.crete2t.hbs`). What lives here is only the
 * configuration dialog:
 *
 *   1. the uploaded text is parsed by the real Crete services (Langium, in the browser, with
 *      the kernel registered from an embedded copy — the same built-in-registry mechanism the
 *      VS Code extension uses), together with the metamodel files it imports,
 *   2. validation runs — including the metamodel's own `constraint` bodies, through the same
 *      semantic adapter that serves the validator, the templates, and
 *      `example/statemachine/interpreter/statemachine.interpreter.mjs`
 *      (in the browser `node:vm` is replaced by a `Function`-based shim; see `vm-shim.mjs`),
 *   3. the configuration tree is built from the *model* through the adapter: the feature list,
 *      the modality of each feature, and its `requires` / `excludes` clauses are read, not baked in,
 *   4. selections are interpreted live: a choice brings in what it `requires` (transitively) and
 *      a choice that would break an `excludes` clause is refused with the clause that refuses it.
 *
 * Nothing is fetched and nothing is served: the file holds its kernel and its feature-model
 * metamodel as embedded text so that an uploaded model's `import ... from "featuremodel.crete"`
 * resolves offline. The only way a model enters the UI is the file upload.
 */
import { artifactProxy, createCreteServices } from 'crete-language';
import { EmptyFileSystem, URI } from 'langium';
import { documentDiagnostics } from 'crete-transform/browser';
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
        const doc = documentFactory.fromString(text, URI.parse('file:///configurator/' + name));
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
// model reading — through the semantic adapter, never by re-parsing the text
// ---------------------------------------------------------------------------

/** One feature as the configurator sees it: structure and clauses read through the adapter. */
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
// constraint interpretation — decided at run time, from the model, every load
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
// the page
// ---------------------------------------------------------------------------

const $ = id => document.getElementById(id);

let state = null; // { name, rootName, features, selected }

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
        status(result.refused ?? null, result.refused ? 'bad' : '');
    };
}

function showModel(name, files, mainName) {
    status(null);
    loadFiles(files, mainName).then(({ root, diagnostics, missing }) => {
        const errors = diagnostics.filter(d => d.severity === 1);
        const lines = diagnostics.map(d =>
            `${(d.uri ?? '').split('/').pop()}:${d.line} — ${d.severity === 1 ? 'error' : 'warning'}: ${d.message}`);
        for (const m of missing) {
            lines.push(`import "${m}" — not uploaded and not embedded in the configurator`);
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
            return;
        }
        const rootProxy = artifactProxy(root);
        const rootFeature = rootProxy.children['feature'][0];
        if (!rootFeature) {
            status(`${name}: no root feature found — is this a featureModel?`, 'bad');
            $('tree').replaceChildren();
            return;
        }
        const features = featureData(rootFeature);
        state = {
            name,
            rootName: rootFeature.name,
            features,
            selected: initialSelection(features)
        };
        $('model-name').textContent = `${name} — ${features.length} features`;
        renderTree();
        status(`${name} validated — interpreted, not generated`, 'ok');
    });
}

// wiring: the file upload is the only way a model enters the UI ---------------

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

// A handle for the console and for automated checks: the page's engine, open for experiments.
window.creteConfigurator = { services, loadFiles, artifactProxy, embeds };
