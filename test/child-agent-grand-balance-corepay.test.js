const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const agentHtml = read('agent/dashboard/index.html');
const agentJs = read('agent/dashboard/dashboard.js');
const adminHtml = read('admin/portal.html');
const adminJs = read('admin/portal.js');

test('Child Agent COREPAY withdrawal card is in Wallet/Grand Balance in both dashboards', () => {
    for (const html of [agentHtml, adminHtml]) {
        assert.match(html, /id="grand-balance-corepay-panel"/);
        assert.match(html, /id="wallet-corepay-payout-card"[^>]*aria-disabled="true"/);
        assert.match(html, /COREPAY withdrawal[\s\S]*Request a withdrawal through your Master Agent/);
    }
});

test('Grand Balance withdrawal amount and COREPAY card follow Child Agent wallet policy', () => {
    for (const script of [agentJs, adminJs]) {
        assert.match(script, /\['master_agent', 'agent'\]\.includes\(summary\.role\)\s*\?\s*Number\(summary\.availableWalletBalance\)/);
        assert.match(script, /const canOpenCorepay = currentAgentRole === 'agent' && canOpenWithdrawal/);
        assert.match(script, /corepayCard\.href = canOpenCorepay \? '\/corepay\/\?flow=withdraw&agentPayout=1' : '#'/);
        assert.match(script, /if \(!canOpenCorepay\) event\.preventDefault\(\)/);
    }
    assert.match(adminJs, /childPayoutPanel\.hidden = currentAgentRole !== 'agent'/);
});
