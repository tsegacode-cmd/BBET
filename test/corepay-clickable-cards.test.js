const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('COREPAY bank cards are the clickable selection control', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'corepay', 'corepay.js'),
        'utf8'
    );

    assert.match(source, /card\.setAttribute\('role', 'button'\)/);
    assert.match(source, /card\.addEventListener\('click', activate\)/);
    assert.match(source, /card\.addEventListener\('keydown'/);
    assert.doesNotMatch(source, /createElement\('button'\)[\s\S]*payment-option-select/);
});
