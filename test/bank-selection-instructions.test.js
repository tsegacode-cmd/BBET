const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'bank-selection-instructions.js'),
    'utf8'
);

function loadInstructions() {
    const window = {
        document: {
            createElement(tagName) {
                return { tagName, textContent: '', className: '' };
            }
        }
    };
    vm.runInNewContext(script, { window });
    return window.BankSelectionInstructions;
}

test('bank instructions resolve supported bank aliases for deposits and withdrawals', () => {
    const instructions = loadInstructions();
    const banks = [
        ['Commercial Bank of Ethiopia (CBE)', 'cbe'],
        ['CBE Birr', 'cbebirr'],
        ['Bank of Abyssinia', 'boa'],
        ['Telebirr', 'telebirr'],
        ['MPESA', 'mpesa'],
        ['Dashen Bank', 'dashen'],
        ['Awash Bank', 'awash'],
        ['Siinqee Bank', 'siinqee'],
        ['e-birr', 'kaafiebirr'],
        ['COOPAYEBIRR', 'coopayebirr'],
        ['Zemen Bank', 'zemen']
    ];

    for (const [label, expectedBank] of banks) {
        for (const mode of ['deposit', 'withdraw']) {
            const result = instructions.resolve(label, mode);
            assert.equal(result.bank, expectedBank);
            assert.ok(result.text);
            assert.ok(result.example);
        }
    }

    assert.equal(instructions.resolve('Unknown Bank', 'deposit'), null);
    assert.equal(instructions.resolve('CBE', 'transfer'), null);
    assert.match(instructions.resolve('COOPAYEBIRR', 'deposit').warning, /SMS Ref alone is not enough/);
    assert.match(instructions.resolve('Zemen Bank', 'deposit').warning, /Manual check only/);
});

test('bank instruction rendering hides unknown banks and renders examples as code', () => {
    const instructions = loadInstructions();
    const target = {
        hidden: false,
        children: [],
        replaceChildren() { this.children = []; },
        append(...nodes) { this.children.push(...nodes); },
        appendChild(node) { this.children.push(node); }
    };

    instructions.render(target, 'Telebirr', 'deposit');
    assert.equal(target.hidden, false);
    assert.equal(target.children[1].tagName, 'code');
    assert.equal(target.children[1].textContent, 'CI98K7L6M5');

    instructions.render(target, 'Unknown Bank', 'deposit');
    assert.equal(target.hidden, true);
    assert.equal(target.children.length, 0);
});
