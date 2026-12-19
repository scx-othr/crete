import { describe, it, expect } from 'vitest';
import { highlightJs, escapeHtml } from '../src/webview/highlight.js';

/**
 * The evaluate console colors its input overlay and echoed prompts with `highlightJs` — a
 * tokenizer, not a parser. These tests pin the token classes and the one invariant that matters:
 * stripping the spans (and unescaping) must give the source back, character for character.
 */

function unescape(text: string): string {
    return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function stripTags(html: string): string {
    return html.replace(/<span class="tk-[a-z]+">/g, '').replace(/<\/span>/g, '');
}

describe('highlightJs: tokens', () => {
    it('colors keywords, value literals included', () => {
        expect(highlightJs('const x = 1')).toBe('<span class="tk-keyword">const</span> x = <span class="tk-number">1</span>');
        expect(highlightJs('true null undefined')).toBe(
            '<span class="tk-keyword">true</span> <span class="tk-keyword">null</span> <span class="tk-keyword">undefined</span>');
        expect(highlightJs('self.name')).toBe('self.name'); // identifiers stay plain
    });
    it('colors strings — single, double, template, with escapes', () => {
        expect(highlightJs(`"a" 'b' \`c\``)).toBe(
            '<span class="tk-string">"a"</span> <span class="tk-string">\'b\'</span> <span class="tk-string">`c`</span>');
        expect(highlightJs(`'a\\'b'`)).toBe(`<span class="tk-string">'a\\'b'</span>`);
        expect(highlightJs('"unterminated')).toBe('<span class="tk-string">"unterminated</span>');
    });
    it('colors numbers — decimal, leading dot, hex, exponent, bigint', () => {
        expect(highlightJs('1 .5 0xFF 1e-3 10n')).toBe(
            '<span class="tk-number">1</span> <span class="tk-number">.5</span> ' +
            '<span class="tk-number">0xFF</span> <span class="tk-number">1e-3</span> <span class="tk-number">10n</span>');
    });
    it('colors comments — line and block, terminated or not', () => {
        expect(highlightJs('a // c\nb')).toBe('a <span class="tk-comment">// c</span>\nb');
        expect(highlightJs('/* x */ y')).toBe('<span class="tk-comment">/* x */</span> y');
        expect(highlightJs('/* unterminated')).toBe('<span class="tk-comment">/* unterminated</span>');
    });
    it('colors a regex literal, and leaves division alone', () => {
        expect(highlightJs('x = /ab+c/gi')).toBe('x = <span class="tk-string">/ab+c/gi</span>');
        expect(highlightJs('return /re/.test(s)')).toBe(
            '<span class="tk-keyword">return</span> <span class="tk-string">/re/</span>.<span class="tk-function">test</span>(s)');
        expect(highlightJs('a / b')).toBe('a / b');
        expect(highlightJs('(a + b) / 2')).toBe('(a + b) / <span class="tk-number">2</span>');
    });
    it('colors call names, but not keywords before a paren', () => {
        expect(highlightJs('list.map(f)')).toBe('list.<span class="tk-function">map</span>(f)');
        expect(highlightJs('if (x) { }')).toBe('<span class="tk-keyword">if</span> (x) { }');
    });
    it('escapes HTML metacharacters', () => {
        expect(highlightJs('a < b && c > d')).toBe('a &lt; b &amp;&amp; c &gt; d');
        expect(escapeHtml('<&>')).toBe('&lt;&amp;&gt;');
    });
});

describe('highlightJs: the round-trip invariant', () => {
    const corpus = [
        'self.children["state"].map(s => s.name).join(", ")',
        "const names = self.children.state.filter(c => c.name !== 'x'); names.join(', ')",
        'console.log(`tpl ${1 + 2} done`); // a comment',
        '/* block */ while (true) { console.log("hi"); }',
        'const re = /ab+c/gi; const half = total / 2; return re.test("abcc");',
        '0xFF + 1e3 + .5 + 10n',
        'if (a < b && c > d) { self.initial = a; } else { /* nothing */ }',
        'function double(x) { return x * 2; } double(21)'
    ];
    it('span-stripping and unescaping give the source back', () => {
        for (const source of corpus) {
            expect(unescape(stripTags(highlightJs(source)))).toBe(source);
        }
    });
});