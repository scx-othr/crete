/**
 * Accumulates generated files. A template emits files through the `{{#file path}}…{{/file}}`
 * block helper, which writes here instead of into the surrounding template buffer. The engine
 * returns the resulting `Map<path, content>`; writing to disk is a separate concern.
 */
export class OutputSink {
    readonly files = new Map<string, string>();

    constructor(private readonly overwrite = false) {}

    add(path: string, content: string): void {
        if (!this.overwrite && this.files.has(path)) {
            throw new Error(`Duplicate output file: ${path}`);
        }
        this.files.set(path, content);
    }
}
