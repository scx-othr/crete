grammar Crete

// A Crete file is a list of imports followed by a list of artifacts. There are no statement
// terminators: `@` introduces a flag and `:` introduces a clause, and since the two sigils differ,
// a new artifact can always start where the previous one is complete.
entry Unit:
    (imports+=Import)*
    (artifacts+=Artifact)*;

// A path is given for file imports (`import crete.core.* from "crete.crete"`). Without a path, the
// name is resolved against the global built-in registry (`import crete.core`) contributed by the
// hosting VS Code extension via `contributes.creteBuiltins`.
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

// A relation authored by a metamodel: `:name target` for a single target, `:name [a, b]` for a list.
Clause:
    ':' clause=[Artifact:QName] ('[' targets+=[Artifact:QName] (',' targets+=[Artifact:QName])* ']'
                                 | targets+=[Artifact:QName]);

// A literal-valued property: `name = value` or `name = [v1, v2]`. The right-hand side is always a
// literal — STRING, NUMBER, BOOL, or a `{{ … }}` script — never a name.
Attribute:
    attribute=[Artifact:QName] '=' ('[' values+=(STRING|NUMBER|BOOL|SCRIPT) (',' values+=(STRING|NUMBER|BOOL|SCRIPT))* ']'
                                    | values+=(STRING|NUMBER|BOOL|SCRIPT));

// A language-given cross-reference: `name = target` or `name = [t1, t2]`. The right-hand side is
// always a qualified name, which is what separates this rule from Attribute.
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

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
