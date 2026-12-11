const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');

test('Root profit UI includes Master Agent and Own Shop global switches', () => {
    const html = fs.readFileSync(
        path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'),
        'utf8'
    );
    assert.match(html, /id="agentProfitApplyAllMasterOwn"/);
    assert.match(html, /id="agentMerchantProfitApplyAllMasterOwn"/);
    assert.match(html, /all Master Agent and Own Shop accounts/);
});

test('Profit APIs support bulk application only to Master Agent and Own Shop roles', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-api.js'),
        'utf8'
    );
    assert.match(source, /applyToMasterOwnShop/);
    assert.match(source, /role IN \('master_agent', 'own_shop'\)/);
});
