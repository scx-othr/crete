/**
 * A global registry of *built-in* Crete resources — packages that are available in every project the
 * hosting VS Code extension is deployed to, and that can be imported **without a file path**:
 *
 * ```crete
 * import crete.core            // resolved from the built-in registry, not from a "./crete.crete" file
 * import crete.core.*          // wildcard works too
 * ```
 *
 * The mechanism is deliberately EMF-flavored: contributions are `{ package, resource }` pairs declared
 * by an extension under `contributes.creteBuiltins`, collected by the client extension host and pushed
 * to the language server over a custom LSP notification (`crete/registerBuiltins`). Each `resource` is
 * resolved to an absolute `file:` URI by the client.
 *
 * Registered resources are parsed once into `LangiumDocument`s so that (a) their own cross-references
 * resolve against each other and (b) the `Import.artifact` reference of a path-less import can be
 * resolved against them by name. Langium's global index is *not* used here — these files live outside
 * the workspace, and `LangiumDocuments` is authoritative, so documents loaded into it are never
 * reloaded or re-validated.
 */
import { DocumentBuilder, LangiumDocument, LangiumDocumentFactory, URI } from 'langium';

export interface CreteBuiltinEntry {
    /** Fully-qualified package name, e.g. `crete.core`. */
    package: string;
    /** Absolute resource URI (a `file:` URI computed by the client extension host). */
    resource: URI;
    /**
     * Optional in-memory source. When present the resource is read from here instead of from the file
     * system — used by embedded hosts and by tests, so a built-in does not have to live on disk.
     */
    content?: string;
}

/**
 * Wire format for the `crete/registerBuiltins` notification, as contributed under
 * `contributes.creteBuiltins` (one `{ package, resource }` per built-in package). `resource` is a URI
 * string on the wire; the language server parses it into a {@link URI}.
 */
export interface CreteBuiltinContribution {
    package: string;
    resource: string;
}

/** LSP method name used to push built-in contributions from the client extension host to the server. */
export const CRETE_REGISTER_BUILTINS_METHOD = 'crete/registerBuiltins';

export class CreteBuiltinRegistry {

    /** package name -> resource URI, kept for introspection and future qualified lookups. */
    private readonly byPackage = new Map<string, URI>();
    /** the distinct built-in documents currently registered; empty until the first registration. */
    private documents: LangiumDocument[] = [];

    constructor(
        protected readonly documentFactory: LangiumDocumentFactory,
        protected readonly documentBuilder: DocumentBuilder
    ) {}

    /** Replace the whole set of built-ins, (re)loading each resource. Idempotent per URI. */
    async register(entries: CreteBuiltinEntry[]): Promise<void> {
        this.byPackage.clear();
        const docs: LangiumDocument[] = [];
        for (const entry of entries) {
            if (!entry.package || !entry.resource) continue;
            this.byPackage.set(entry.package, entry.resource);
            try {
                const doc = entry.content !== undefined
                    ? this.documentFactory.fromString(entry.content, entry.resource)
                    : await this.documentFactory.fromUri(entry.resource);
                docs.push(doc);
            } catch (e) {
                // A built-in whose file is missing or unreadable must not break the whole registry.
                console.error(`Crete: failed to load built-in resource '${entry.resource.toString()}'`, e);
            }
        }
        this.documents = docs;
        if (docs.length > 0) {
            // Cross-references *within* the built-in set must resolve; user-facing diagnostics for the
            // built-in itself are suppressed (validation: false) — it is trusted kernel code.
            await this.documentBuilder.build(docs, { validation: false });
        }
    }

    /** All registered built-in documents, to be used as the scope of a path-less import. */
    get builtinDocuments(): LangiumDocument[] {
        return this.documents;
    }

    lookup(packageName: string): URI | undefined {
        return this.byPackage.get(packageName);
    }
}
