import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCreteModel, loadTemplates, generate } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const example = resolve(here, '../../../example');
const kernelPath = resolve(here, '../../language/builtins/crete.crete');

/**
 * The class-model → PlantUML target (`example/classmodel/plantuml/class2puml.crete2t.hbs`): the shop
 * instance of the class-modeling corpus rendered as a PlantUML class diagram.
 *
 * The expected listing is a reference artifact for this example
 * (`example/classmodel/plantuml/reference/Shop.puml`); the comparison ignores whitespace (per-line
 * trailing blanks and blank lines),
 * while the generated file itself is asserted byte for byte against the tracked
 * `example/classmodel/plantuml/out/shop.puml`, which is written with clean whitespace throughout.
 *
 * What the mapping states:
 *  - only `class`es become blocks (interfaces and enums are not drawn);
 *  - public members only; primitive-typed attributes, then the constructor (named after the
 *    class, returning `undefined`), then operations, then derived properties as getters;
 *  - associations are drawn once, left to right in end declaration order, multiplicities as
 *    quoted upper bounds, connectors from the target end's flags (`*--`, `o--`, `--`).
 */
async function render(): Promise<Map<string, string>> {
    const [, , model] = await loadCreteModel(
        [
            resolve(example, 'classmodel', 'classmodel.crete'),
            resolve(example, 'classmodel', 'classmodel.types.crete'),
            resolve(example, 'classmodel', 'shop.classmodel.crete'),
        ],
        [{ package: 'crete.core', resource: kernelPath }]);
    const { entry, partials, extensions } = loadTemplates(resolve(example, 'classmodel', 'plantuml', 'class2puml.crete2t.hbs'));
    return generate(model, { entry, partials, extensions });
}

/** Normalize for the equivalence check: per-line trailing whitespace stripped, blank lines dropped. */
function normalize(text: string): string[] {
    return text.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.length > 0);
}

const EXPECTED_REFERENCE_TOOL = `@startuml
class Shop {                
+ registerCustomer(customer : Customer) : Boolean
+ findCustomer(email : String) : Customer
+ findArticle(ean : String) : Article
}
class Customer {                
+ name : String 
+ email : String 
+ Customer(name : String, email : String) : undefined
+ placeOrder(order : Order) : Boolean
}
class Order {                
+ orderID : String 
+ Order() : undefined
+ addItem(item : OrderItem) : Boolean
+ totalPrice() : Decimal
}
class Article {                
+ ean : String 
+ name : String 
+ currentPrice : Decimal 
+ itemsInStock : Integer 
+ Article(ean : String, name : String, price : Decimal) : undefined
}
class OrderItem {                
+ quantity : Integer 
}

Shop "1" o-- "-1" Customer : hasCustomers >
Customer "1" *-- "-1" Order : hasOrders >
Order "1" *-- "-1" OrderItem : hasItems >
OrderItem "-1" -- "1" Article : refersToArticle >
Shop "1" -- "-1" Article : offersArticles >

@enduml`;

describe('classmodel → PlantUML (class2puml)', () => {
    it('renders the shop model as a single shop.puml', async () => {
        const out = await render();
        expect([...out.keys()]).toEqual(['shop.puml']);
    });

    it('matches the reference tool output modulo whitespace', async () => {
        const out = await render();
        expect(normalize(out.get('shop.puml')!)).toEqual(normalize(EXPECTED_REFERENCE_TOOL));
    });

    it('matches the tracked example/classmodel/plantuml/out/shop.puml byte for byte', async () => {
        const out = await render();
        const tracked = readFileSync(resolve(example, 'classmodel', 'plantuml', 'out', 'shop.puml'), 'utf8');
        expect(out.get('shop.puml')).toBe(tracked);
    });

    it('emits clean whitespace: no trailing blanks, no tabs', async () => {
        const out = await render();
        const content = out.get('shop.puml')!;
        expect(content).not.toMatch(/[ \t]+$/m);
        expect(content).not.toContain('\t');
    });
});
