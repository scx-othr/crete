grammar Crete

entry Unit:
    (imports+=Import)*
    (artifacts+=Artifact)*;

Import:
    'import' artifacts+=[Artifact:QName] 'from' file=STRING ';';

Artifact:
    (flags+=Flag)* concept=[Artifact:QName] (name=ID | '_')? (clauses+=Clause)* (('{'
        (attributes+=Attribute | references+=Reference | children+=Artifact)*
    '}') | ';');

Flag:
    '@' flag=[Artifact:QName];

Clause:
    '@' predicate=[Artifact:QName] targets+=[Artifact:QName] (',' targets+=[Artifact:QName])* ';';

Attribute:
    attribute=[Artifact:QName] ("=") values+=STRING|NUMBER|BOOL (',' values+=STRING|NUMBER|BOOL)* ';';

Reference:
    reference=[Artifact:QName] ("=") targets+=[Artifact:QName] (',' targets+=[Artifact:QName])* ';';

QName returns string:
    ID ('.' ID)* ('.' '*')?;

terminal BOOL returns boolean: "true"|"false";
terminal NUMBER returns number: /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;
hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
