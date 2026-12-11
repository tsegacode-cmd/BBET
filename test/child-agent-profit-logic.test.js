const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Child Agent profit split supports direct Child Agent and parent Master Agent requests', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.match(source, /recipient\.role = 'agent' AND child_agent\.id = recipient\.id/);
    assert.match(source, /recipient\.role = 'master_agent' AND child_agent\.id = customer\.parent_agent_id/);
    assert.match(source, /agentAccount\.role === 'agent' && Boolean\(request\.child_agent_id\)/);
});

test('Child Agent profit settings inherit parent Master Agent COREPAY and withdrawal rates', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.match(source, /WHEN u\.role = 'agent' THEN master\.corepay_customer_deposit_profit_percent/);
    assert.match(source, /WHEN u\.role = 'agent' THEN master\.withdraw_profit_percent/);
    assert.match(source, /NULLIF\(own\.corepay_customer_deposit_profit_percent, 0\)/);
    assert.match(source, /childAgentDepositSharePercent/);
    assert.match(source, /childShareSettings\?\.deposit_enabled === true\s*\?\s*Number\(settings\.master_corepay_customer_deposit_profit_percent\)/);
    assert.match(source, /childShareSettings\?\.withdraw_enabled === true\s*\?\s*Number\(settings\.master_withdraw_profit_percent\)/);
    assert.match(source, /childShareSettings\?\.deposit_enabled === true\s*\?\s*Number\(settings\.master_merchant_deposit_profit_percent\)/);
    assert.match(source, /childShareSettings\?\.withdraw_enabled === true\s*\?\s*Number\(settings\.master_merchant_withdraw_profit_percent\)/);
});

test('Merchant ID requests use the same Master Agent base rate as COREPAY when sharing is enabled', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.match(source, /const profitSettings = await getAgentProfitSettings\(Number\(owner\.id\), client\)/);
    assert.match(source, /const profitPercent = type === 'deposit'\s*\?\s*profitSettings\.merchantDepositProfitPercent\s*:\s*profitSettings\.merchantWithdrawProfitPercent/);
});

test('Child Agent player account panel shows the Root share and effective player rate', () => {
    const portalApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-portal-api.js'),
        'utf8'
    );
    const dashboard = fs.readFileSync(
        path.join(__dirname, '..', 'agent', 'dashboard', 'dashboard.js'),
        'utf8'
    );
    assert.match(portalApi, /getChildAgentProfitShareSettings\(0\)/);
    assert.match(portalApi, /childAgentSharePercent/);
    assert.match(portalApi, /effectiveProfitPercent/);
    assert.match(dashboard, /Root-set Child Agent share/);
    assert.match(dashboard, /result\.settings\.effectiveProfitPercent/);
});

test('Admin Agent COREPAY summary shows the Child Agent share and effective rate', () => {
    const portal = fs.readFileSync(
        path.join(__dirname, '..', 'admin', 'portal.js'),
        'utf8'
    );
    assert.match(portal, /childAgentDepositShareEnabled: result\.profitSettings\?\.childAgentDepositShareEnabled === true/);
    assert.match(portal, /childAgentWithdrawShareEnabled: result\.profitSettings\?\.childAgentWithdrawShareEnabled === true/);
    assert.match(portal, /Current setting: Child Agent share \$\{childDepositShareRate\}% of Master Agent's \$\{depositBaseRate\}% profit/);
    assert.match(portal, /Current setting: Child Agent share \$\{childWithdrawalShareRate\}% of Master Agent's \$\{withdrawalBaseRate\}% profit/);
});

test('Admin Agent COREPAY and Merchant ID requests show only the credited profit share', () => {
    const portal = fs.readFileSync(
        path.join(__dirname, '..', 'admin', 'portal.js'),
        'utf8'
    );
    assert.match(portal, /function getAgentRequestProfitAmount\(request\)/);
    assert.match(portal, /request\.agent_profit_amount/);
    assert.match(portal, /function getRequestProfitRateDescription\(request, creditedProfitAmount\)/);
    assert.match(portal, /Expected customer deposit profit \(\$\{profitRateDescription\}\): \$\{formatMoney\(agentProfitAmount\)\}/);
    assert.match(portal, /Your profit credited: \$\{profitRateDescription\} \(\$\{formatMoney\(agentProfitAmount\)\}\)/);
});

test('Child Agent COREPAY withdrawals keep the assigned parent reviewer selectable while offline', () => {
    const portalApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-portal-api.js'),
        'utf8'
    );
    const portalDashboard = fs.readFileSync(
        path.join(__dirname, '..', 'admin', 'portal.js'),
        'utf8'
    );
    const corepay = fs.readFileSync(
        path.join(__dirname, '..', 'corepay', 'corepay.js'),
        'utf8'
    );
    assert.match(portalApi, /if \(agent\.role === AGENT_ROLE\)[\s\S]*?role: MASTER_AGENT_ROLE/);
    assert.match(portalApi, /is_online: Boolean\(availability/);
    assert.match(corepay, /availabilityFilter\.hidden = childAgentPayout/);
    assert.match(corepay, /corepayPayoutUserRole === 'agent' && agent\.role === 'master_agent'/);
    assert.match(corepay, /Your assigned Master Agent is offline\. You can still submit/);
    assert.match(portalDashboard, /agentPayout=1&portal=admin/);
    assert.match(corepay, /window\.top\.location\.pathname\.startsWith\('\/admin\/'\)/);
    assert.match(corepay, /agentPortalHeaders\(\{ Accept: 'application\/json' \}\)/);
});

test('Child Agent COREPAY back navigation returns to the Admin Agent withdrawal section', () => {
    const corepay = fs.readFileSync(
        path.join(__dirname, '..', 'corepay', 'corepay.js'),
        'utf8'
    );
    const index = fs.readFileSync(
        path.join(__dirname, '..', 'corepay', 'index.html'),
        'utf8'
    );
    assert.match(corepay, /corepayPayoutUserRole === 'agent'\s*\?\s*'\/admin\/portal\.html#withdrawals'/);
    assert.match(corepay, /document\.getElementById\('corepayBackLink'\)\.href = dashboardPath/);
    assert.match(corepay, /document\.getElementById\('masterAgentPayoutBackLink'\)\.href = dashboardPath/);
    assert.match(index, /corepay\.js\?v=20261205-agent-limits-1/);
});

test('Child Agent withdrawals are limited to earned profit, not transferred wallet funds', () => {
    const corepayStore = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    const portalApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-portal-api.js'),
        'utf8'
    );
    const corepay = fs.readFileSync(
        path.join(__dirname, '..', 'corepay', 'corepay.js'),
        'utf8'
    );
    const dashboard = fs.readFileSync(
        path.join(__dirname, '..', 'agent', 'dashboard', 'dashboard.js'),
        'utf8'
    );
    assert.match(corepayStore, /const availableWithdrawalAmount = account\.role === 'agent'\s*\?\s*walletSummary\.availableProfit\s*:\s*walletSummary\.availableWalletBalance/);
    assert.match(corepayStore, /const availableWithdrawalAmount = senderAgent\.role === 'agent'\s*\?\s*walletSummary\.availableProfit\s*:\s*walletSummary\.availableWalletBalance/);
    assert.match(portalApi, /available earned profit/);
    assert.match(corepay, /childAgentPayout\s*\?\s*summaryResult\.summary\.availableProfit/);
    assert.match(dashboard, /availableFundsLabel\.textContent = 'Available earned profit for COREPAY withdrawal'/);
});

test('COREPAY, Merchant ID, and gameplay use the configured Child Agent share of base profit', () => {
    const corepayStore = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    const childStore = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-child-store.js'),
        'utf8'
    );
    const managementApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-management-api.js'),
        'utf8'
    );
    assert.match(corepayStore, /getChildAgentPaymentProfitSplit\(userId, owner\.id, type, profitAmount, client\)/);
    assert.match(corepayStore, /const split = await getChildAgentPaymentProfitSplit/);
    assert.match(corepayStore, /shareColumn = type === 'deposit' \? 'deposit_share_percent' : 'withdraw_share_percent'/);
    assert.match(corepayStore, /splitProfitAmount\(profitAmount, setting\.share_percent\)/);
    assert.match(childStore, /v_master_profit := ROUND\(v_platform_profit \* v_master_percent::numeric \/ 100, 2\)/);
    assert.match(childStore, /v_child_profit := ROUND\(v_master_profit \* v_child_share_percent \/ 100, 2\)/);
    assert.match(childStore, /splitProfitAmount\(platformProfit \* percent \/ 100, childShare\.share_percent\)/);
    assert.match(managementApi, /playSharePercent: Number\(body\.playSharePercent\)/);
    assert.match(managementApi, /depositSharePercent: Number\(body\.depositSharePercent\)/);
    assert.match(managementApi, /withdrawSharePercent: Number\(body\.withdrawSharePercent\)/);
});

test('COREPAY and Merchant earnings attribute direct-child requests to the credited accounts', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.match(source, /function accountProfitExpression\(requestAlias, ownerAlias\)/);
    assert.match(source, /WHEN \$\{ownerAlias\}\.role = 'agent' AND \$\{ownerAlias\}\.id = \$1/);
    assert.match(source, /WHEN \$\{ownerAlias\}\.role = 'agent' AND \$\{ownerAlias\}\.parent_agent_id = \$1/);
    assert.match(source, /getAgentProfitPeriodSummary/);
    assert.match(source, /END AS agent_profit_amount/);
    assert.match(source, /const childAgentIsOwner = Boolean\(request\.child_agent_id\)/);
    assert.match(source, /ownerAgent\.role === 'agent' && request\.child_agent_id/);
});

test('Child Agent share percentages cast legacy floating profit columns to numeric before rounding', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.equal(
        (source.match(/ROUND\(COALESCE\(r\.child_agent_profit_amount, 0\)::numeric \* 100\s*\/\s*r\.profit_amount::numeric, 2\)/g) || []).length,
        2
    );
});

test('COREPAY request cards display the assigned account share, not always the Master share', () => {
    const dashboard = fs.readFileSync(
        path.join(__dirname, '..', 'agent', 'dashboard', 'dashboard.js'),
        'utf8'
    );
    assert.match(dashboard, /request\.agent_profit_amount/);
    assert.match(dashboard, /Root Child Agent share/);
    assert.match(dashboard, /effective rate/);
});

test('COREPAY summary includes request status counts and actual deposit counts', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.match(source, /AS accepted_count/);
    assert.match(source, /AS rejected_count/);
    assert.match(source, /acceptedCount: Number\(summary\.accepted_count\)/);
    assert.match(source, /rejectedCount: Number\(summary\.rejected_count\)/);
    assert.match(source, /AS total_count/);
});

test('Root and date-range reports include Child Agent and Master Agent shares', () => {
    const rootApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-api.js'),
        'utf8'
    );
    const portalApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-portal-api.js'),
        'utf8'
    );
    assert.match(rootApi, /owner\.parent_agent_id = \$1::bigint/);
    assert.match(portalApi, /getAgentProfitPeriodSummary\(agent\.id, from, to\)/);
});
