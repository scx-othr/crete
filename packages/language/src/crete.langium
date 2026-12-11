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

terminal BOOL returns boolean: /(true|false)(?![\w])/;
terminal NUMBER returns number: /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;
terminal SCRIPT: /{{[\s\S]*?}}/;
terminal DOC: /"""[\s\S]*?"""/;

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
