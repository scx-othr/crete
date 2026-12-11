grammar Crete

entry Unit:
    (imports+=Import)*
    (artifacts+=Artifact)*;

Import:
    'import' artifact=[Artifact:QName] wildcard?=('.*')? ('from' file=STRING)?;

Artifact:
    (flags+=Flag)* concept=[Artifact:QName] (name=ID)?
    (clauses+=Clause)* 
    ('{'
        (attributes+=Attribute | references+=Reference | children+=Artifact)*
    '}')?;

Flag:
    '@' flag=[Artifact:QName];

Clause:
    ':' clause=[Artifact:QName] ('[' targets+=[Artifact:QName] (',' targets+=[Artifact:QName])* ']'
                                 | targets+=[Artifact:QName]);

Attribute:
    attribute=[Artifact:QName] '=' ('[' values+=(STRING|NUMBER|BOOL|SCRIPT|DOC) (',' values+=(STRING|NUMBER|BOOL|SCRIPT|DOC))* ']'
                                    | values+=(STRING|NUMBER|BOOL|SCRIPT|DOC));

Reference:
    reference=[Artifact:QName] '=' ('[' targets+=[Artifact:QName] (',' targets+=[Artifact:QName])* ']'
                                    | targets+=[Artifact:QName]);

QName returns string:
    ID ('.' ID)*;

// The word boundary makes `true` and `false` reserved words: they can never be artifact names, and
// they no longer swallow the tail of an identifier (`truex` is one ID, not `true` followed by `x`).
terminal BOOL returns boolean: /(true|false)(?![\w])/;
terminal NUMBER returns number: /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;
// Balanced `{{ … }}` scanning is installed by CreteTokenBuilder; see src/crete-script-token.ts.
terminal SCRIPT: /{{[\s\S]*?}}/;
// Multiline Markdown literal. The lazy match ends at the first `"""`. STRING would claim the
// leading `"` first (Chevrotain is first-match-wins), so CreteTokenBuilder registers DOC as a
// LONGER_ALT of STRING; then `""" … """` lexes as one DOC token, never as `""` plus junk.
// The value stays verbatim (like SCRIPT's `{{ }}`); docs may be indented inside the model — the
// semantic adapter strips the common minimum indent via stripDocIndent (crete-script-token.ts).
terminal DOC: /"""[\s\S]*?"""/;

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
