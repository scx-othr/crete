/**
 * A small JavaScript tokenizer for the evaluate console — the syntax coloring of the input overlay
 * and the echoed prompts. Pure string-to-HTML: no DOM, no dependencies, escaped output.
 *
 * It is a highlighter, not a parser: keywords, strings (single, double, template), numbers
 * (incl. hex/binary/octal/exponent/bigint), line and block comments, regex literals, and call
 * names get spans; everything else stays the default foreground. A misread `/` colors a span —
 * it never breaks the transcript.
 */

/** Words colored as keywords — value literals included, the way editors color them. */
const KEYWORDS = new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
    'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if',
    'import', 'in', 'instanceof', 'new', 'null', 'of', 'return', 'static', 'super', 'switch', 'this',
    'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield'
]);

/** After these words a `/` opens a regex; after identifiers and `)` `]` it is division. */
const REGEX_AFTER = new Set([
    'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else',
    'yield', 'await'
]);

export function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Tokenize JavaScript source into escaped HTML with `tk-*` spans on the colored tokens. */
export function highlightJs(source: string): string {
    let html = '';
    let i = 0;
    let prev = ''; // last significant token: a word or a single character
    const n = source.length;
    while (i < n) {
        const ch = source[i];
        if (/\s/.test(ch)) {
            let j = i;
            while (j < n && /\s/.test(source[j])) j++;
            html += escapeHtml(source.slice(i, j));
            i = j;
            continue;
        }
        if (ch === '/' && source[i + 1] === '/') {
            let j = source.indexOf('\n', i);
            if (j === -1) j = n;
            html += `<span class="tk-comment">${escapeHtml(source.slice(i, j))}</span>`;
            i = j;
            continue;
        }
        if (ch === '/' && source[i + 1] === '*') {
            const end = source.indexOf('*/', i + 2);
            const j = end === -1 ? n : end + 2;
            html += `<span class="tk-comment">${escapeHtml(source.slice(i, j))}</span>`;
            i = j;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            let j = i + 1;
            while (j < n) {
                if (source[j] === '\\') { j += 2; continue; }
                if (source[j] === ch || source[j] === '\n') break; // unterminated at a newline
                j++;
            }
            const end = source[j] === ch ? j + 1 : j;
            html += `<span class="tk-string">${escapeHtml(source.slice(i, end))}</span>`;
            prev = 'str';
            i = end;
            continue;
        }
        if (ch === '/' && (prev === '' || !/[\w$)\]]/.test(prev) || REGEX_AFTER.has(prev))) {
            // A regex literal: scan to the closing `/` (flags included); if the scan runs into a
            // newline the `/` was division after all — fall through to the punctuation case.
            let j = i + 1;
            let inClass = false;
            let closed = false;
            while (j < n) {
                const c = source[j];
                if (c === '\\') { j += 2; continue; }
                if (c === '\n') break;
                if (c === '[') inClass = true;
                else if (c === ']') inClass = false;
                else if (c === '/' && !inClass) { j++; closed = true; break; }
                j++;
            }
            if (closed) {
                let k = j;
                while (k < n && /[a-z]/.test(source[k])) k++;
                html += `<span class="tk-string">${escapeHtml(source.slice(i, k))}</span>`;
                prev = 'str';
                i = k;
                continue;
            }
        }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
            const m = /^(?:0[xXbBoO][0-9a-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)n?/.exec(source.slice(i));
            if (m !== null) {
                html += `<span class="tk-number">${escapeHtml(m[0])}</span>`;
                prev = 'num';
                i += m[0].length;
                continue;
            }
        }
        if (/[_a-zA-Z$]/.test(ch)) {
            let j = i;
            while (j < n && /[_a-zA-Z0-9$]/.test(source[j])) j++;
            const word = source.slice(i, j);
            if (KEYWORDS.has(word)) {
                html += `<span class="tk-keyword">${escapeHtml(word)}</span>`;
            } else if (source[j] === '(') {
                html += `<span class="tk-function">${escapeHtml(word)}</span>`;
            } else {
                html += escapeHtml(word);
            }
            prev = word;
            i = j;
            continue;
        }
        html += escapeHtml(ch);
        prev = ch;
        i++;
    }
    return html;
}