/**
 * Balanced scanning of `{{ … }}` script literals.
 *
 * The grammar declares `terminal SCRIPT: /{{[\s\S]*?}}/`. A lazy regex ends the token at the *first*
 * `}}`, which is wrong for the commonest thing metamodel authors write — a JavaScript object literal:
 *
 * ```
 * body = {{ return { a: { b: 1 } } }}     // regex reading: "{{ return { a: { b: 1 }", then junk
 * ```
 *
 * A regex cannot count braces, so `SCRIPT` gets a hand-written scanner instead. Chevrotain accepts a
 * function as a token pattern (signature `(text, offset, matchedTokens, groups)`, returning an
 * exec-result or `null`), and Langium's own `DefaultTokenBuilder` already wraps unsupported regexes
 * that way — see `regexPatternFunction` — so overriding `buildTerminalToken` is the supported seam.
 *
 * The scanner tracks brace depth from the opening `{{`, skipping string literals and comments, and
 * ends at the `}}` that closes depth 0. Two consequences worth knowing:
 *
 * - `{{ … { … } … }}` and a `}}` inside a string or comment are now handled correctly.
 * - A closing brace run that ends *both* the content and the script cannot be written:
 *   `{{ return { a: 1 }}}` needs `}} }}` (or `{{ ({ a: 1 }) }}`). If the scan reaches the end of the
 *   text without closing, no token is produced and the lexer reports the input as broken.
 */
import { DefaultTokenBuilder, type Grammar, type GrammarAST } from 'langium';

/**
 * Match a `{{ … }}` script literal at `offset`, honouring nesting, string literals and comments.
 * Returns `null` when there is no `{{` at `offset` or the literal is unterminated.
 */
export function scriptPattern(text: string, offset = 0): RegExpExecArray | null {
    if (!text.startsWith('{{', offset)) return null;
    let depth = 0;
    let i = offset + 2;
    while (i < text.length) {
        const c = text[i];
        if (c === '"' || c === "'" || c === '`') {
            i = skipString(text, i);
            continue;
        }
        if (c === '/' && text[i + 1] === '/') {
            i = skipLineComment(text, i);
            continue;
        }
        if (c === '/' && text[i + 1] === '*') {
            i = skipBlockComment(text, i);
            continue;
        }
        if (c === '{') {
            depth++;
        } else if (depth > 0) {
            if (c === '}') depth--;
        } else if (c === '}' && text[i + 1] === '}') {
            return execResult(text, offset, i + 2);
        }
        i++;
    }
    return null; // unterminated: let the lexer report the broken input
}

/** Advance past a string or template literal starting at `quote`. */
function skipString(text: string, quote: number): number {
    const q = text[quote];
    for (let i = quote + 1; i < text.length; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === q) return i + 1;
    }
    return text.length;
}

/** Advance past a `//` comment, stopping *before* the newline so `WS` still sees it. */
function skipLineComment(text: string, start: number): number {
    const end = text.indexOf('\n', start);
    return end === -1 ? text.length : end;
}

/** Advance past a `/* … *\/` comment (or to the end, if it is never closed). */
function skipBlockComment(text: string, start: number): number {
    const end = text.indexOf('*/', start + 2);
    return end === -1 ? text.length : end + 2;
}

/** The `LONGER_ALT` option as an array, whether Chevrotain stored it as one token or many. */
function asArray(longerAlt: unknown): any[] {
    return longerAlt === undefined ? [] : (Array.isArray(longerAlt) ? longerAlt : [longerAlt]);
}

/** Build the array-shaped result Chevrotain reads (`[0]` is the token image). */
function execResult(text: string, start: number, end: number): RegExpExecArray {
    const result = [text.slice(start, end)] as unknown as RegExpExecArray;
    result.index = start;
    result.input = text;
    return result;
}

/**
 * Strip the common minimum indentation from the lines of a `""" … """` Markdown literal, so
 * documentation can be indented inside the model file while its content reads as top-level
 * Markdown (a heading at column 0 is a heading, not an indented code block). The delimiters are
 * kept; only the lines *after* a line break are de-indented — the first line (the one starting
 * right after the opening `"""`) is never touched. Whitespace-only lines do not count towards the
 * minimum and are emitted bare. Idempotent: a value that is already flush is returned unchanged.
 *
 * The DOC token keeps the verbatim source (like `SCRIPT` keeps `{{ }}`) — Chevrotain advances the
 * lexer by the matched image length, so a token may not be shorter than its source range — and the
 * semantic adapter applies this stripper when a doc value is resolved.
 */
export function stripDocIndent(value: string): string {
    if (!value.startsWith('"""') || !value.endsWith('"""') || !value.includes('\n')) return value;
    const lines = value.slice(3, -3).split('\n');
    let min = Infinity;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() !== '') min = Math.min(min, lines[i].length - lines[i].trimStart().length);
    }
    if (min === Infinity || min === 0) return value;
    const body = [lines[0], ...lines.slice(1).map(line => (line.trim() === '' ? '' : line.slice(min)))].join('\n');
    return '"""' + body + '"""';
}

/**
 * Token builder that swaps the regex `SCRIPT` pattern for {@link scriptPattern}. Everything else is
 * Langium's default behaviour.
 */
export class CreteTokenBuilder extends DefaultTokenBuilder {

    /**
     * Langium emits keyword tokens before terminal tokens, and it connects a keyword to a terminal that
     * could match more text via `LONGER_ALT` — but it discovers that relationship by reading the
     * terminal's *regex source*, which a function pattern does not have. Without this patch, the `{`
     * keyword of the body wins and `{{ … }}` never reaches the scanner.
     *
     * The same patch serves `STRING` and `DOC`: Chevrotain's lexer is first-match-wins (see the
     * `longerAlt` branch of its scan loop), so the earlier `STRING` terminal would claim the leading
     * `"` of a `""" … """` literal as an empty string. Declaring `DOC` as a longer alternative of
     * `STRING` lets the lexer prefer the full Markdown literal whenever it matches.
     */
    override buildTokens(grammar: Grammar, options?: { caseInsensitive?: boolean }): ReturnType<DefaultTokenBuilder['buildTokens']> {
        const tokens = super.buildTokens(grammar, options);
        if (Array.isArray(tokens)) {
            const script = tokens.find(token => token.name === 'SCRIPT');
            const brace = tokens.find(token => token.name === '{');
            if (script && brace) {
                brace.LONGER_ALT = [...asArray(brace.LONGER_ALT), script];
            }
            const doc = tokens.find(token => token.name === 'DOC');
            const str = tokens.find(token => token.name === 'STRING');
            if (doc && str) {
                str.LONGER_ALT = [...asArray(str.LONGER_ALT), doc];
            }
        }
        return tokens;
    }

    protected override buildTerminalToken(terminal: GrammarAST.TerminalRule) {
        const token = super.buildTerminalToken(terminal);
        if (token.name === 'SCRIPT') {
            token.PATTERN = scriptPattern;
            token.LINE_BREAKS = true; // a function pattern hides line-break detection from Chevrotain
        }
        return token;
    }
}
