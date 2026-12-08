const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dashboard = fs.readFileSync(
    path.join(__dirname, '..', 'agent', 'dashboard', 'dashboard.js'),
    'utf8'
);
const corepay = fs.readFileSync(
    path.join(__dirname, '..', 'corepay', 'corepay.js'),
    'utf8'
);
const agentPortalApi = fs.readFileSync(
    path.join(__dirname, '..', 'api-modules', 'agent-portal-api.js'),
    'utf8'
);

test('Child Agents can open the withdrawals section from their dashboard', () => {
    assert.match(
        dashboard,
        /data-section="withdrawals"\]'\)\.hidden\s*=\s*!\[\s*'master_agent',\s*'own_shop',\s*'agent'/
    );
});

test('withdrawal availability disables both the dashboard card and COREPAY submission', () => {
    assert.match(dashboard, /link\.onclick\s*=\s*event\s*=>\s*\{\s*if\s*\(!canOpenWithdrawal\)\s*event\.preventDefault\(\)/);
    assert.match(corepay, /masterAgentWithdrawalAvailable\s*=\s*summaryResult\.withdrawalPolicy\.available/);
    assert.match(corepay, /if\s*\(!masterAgentWithdrawalAvailable\)\s*\{\s*status\.textContent/);
    assert.match(corepay, /submit\.disabled\s*=\s*state\.agents\.length\s*===\s*0\s*\|\|\s*masterAgentAvailableBalance\s*<\s*10\s*\|\|\s*!masterAgentWithdrawalAvailable/);
});

test('Child Agent withdrawal recipient status comes from Master Agent availability', () => {
    assert.match(agentPortalApi, /getMasterAgentCorepayAvailability\(parent\.rows\[0\]\.id\)/);
    assert.match(agentPortalApi, /availability\.manual_enabled[\s\S]*availability\.corepay_account_ready[\s\S]*availability\.presence_online/);
});
