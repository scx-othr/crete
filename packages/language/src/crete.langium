grammar Crete

entry Unit:
    (imports+=Import)*
    (artifacts+=Artifact)*;

Import:
    'import' importedNamespace=QName 'from' unitPath=STRING ';';

Artifact:
    (flags+=Flag)* concept=QName (name=ID)? (references+=Reference)* ('{'
        (values+=Value | contents+=Artifact)*
    '}' | ';');

Flag:
    '@' flagId=ID;

Reference:
    '@' referenceId=ID targetName=QName;

Value:
    attribute=ID ":" (values=Values | literal=Literal) ';';

Values:
    '[' ( literals+=Literal (',' literals+=Literal)* )? ']';

Literal:
    value=STRING|NUMBER|BOOL;

QName returns string:
    ID ('.' (ID | '*'))*;

terminal BOOL returns boolean: "true"|"false";
terminal NUMBER returns number: /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal STRING: /"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/;
hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
