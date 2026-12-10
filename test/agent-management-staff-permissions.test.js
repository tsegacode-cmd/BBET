const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const serverPath = path.join(__dirname, '..', 'server.js');
const source = fs.readFileSync(serverPath, 'utf8');
const agentApiSource = fs.readFileSync(
    path.join(__dirname, '..', 'api-modules', 'agent-management-api.js'),
    'utf8'
);
const sectionStart = source.indexOf('function getRootDashboardSectionForRequest(');
const subtabStart = source.indexOf('function getRootDashboardSubtabForRequest(', sectionStart);
const helperEnd = source.indexOf('\nfunction getRootAdminCredentials(', subtabStart);
assert.ok(sectionStart >= 0 && subtabStart > sectionStart && helperEnd > subtabStart);

const permissionHelpers = source.slice(sectionStart, helperEnd);
const context = {};
vm.runInNewContext(permissionHelpers, context);
const rootManagerStart = agentApiSource.indexOf('async function rootManager(');
const rootManagerEnd = agentApiSource.indexOf('\nfunction validId(', rootManagerStart);
assert.ok(rootManagerStart >= 0 && rootManagerEnd > rootManagerStart);
const authContext = {
    MANAGER_ROLES: new Set(['superroot', 'admin']),
    readCookie: () => '',
    verifyToken: async () => null
};
vm.runInNewContext(agentApiSource.slice(rootManagerStart, rootManagerEnd), authContext);

const tabs = {
    accounts: 'subtab:agent-management:agent-management-accounts-tab',
    analysis: 'subtab:agent-management:agent-management-analysis-tab',
    wallet: 'subtab:agent-management:agent-management-wallet-tab',
    shopWallet: 'subtab:agent-management:agent-management-shop-wallet-tab',
    children: 'subtab:agent-management:agent-management-children-tab',
    agentChildren: 'subtab:agent-management:agent-management-agent-children-tab',
    activity: 'subtab:agent-management:agent-management-activity-tab',
    reports: 'subtab:agent-management:agent-management-reports-tab',
    grandReport: 'subtab:agent-management:agent-management-grand-report-tab',
    unclaimed: 'subtab:agent-management:agent-management-unclaimed-tab'
};

test('Agent Management API requests are assigned to their dashboard section and tab', () => {
    assert.ok(source.includes(
        "app.use('/api/agent-management', requireAuth, agentManagementAPI.managementRouter);"
    ));
    assert.equal(
        context.getRootDashboardSectionForRequest('/api/agent-management/owners?search=all'),
        'agent-management'
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/owners?search=all', 'GET')),
        Object.values(tabs)
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/owners/12', 'PUT')),
        [tabs.accounts]
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/owners/12/merchant-limits', 'PATCH')),
        [tabs.accounts]
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/owners/12/game-wallet', 'GET')),
        [tabs.shopWallet]
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/children/24/profile', 'PUT')),
        [tabs.children]
    );
    for (const [path, method] of [
        ['/api/agent-management/agent-children?page=1', 'GET'],
        ['/api/agent-management/agent-children/24', 'GET'],
        ['/api/agent-management/agent-children/24/profile', 'PUT'],
        ['/api/agent-management/agent-children/24/status', 'PATCH'],
        ['/api/agent-management/agent-children/24', 'DELETE'],
        ['/api/agent-management/agent-children/24/profit-sharing', 'PUT']
    ]) {
        assert.deepEqual(
            Array.from(context.getRootDashboardSubtabForRequest(path, method)),
            [tabs.agentChildren]
        );
    }
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/reports/activity', 'GET')),
        [tabs.activity]
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/reports/tickets', 'GET')),
        [tabs.reports]
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/reports/unclaimed/deadline', 'PUT')),
        [tabs.unclaimed]
    );
    assert.deepEqual(
        Array.from(context.getRootDashboardSubtabForRequest('/api/agent-management/unclaimed/access/12', 'GET')),
        [tabs.accounts, tabs.unclaimed]
    );
});

test('Agent Management accepts authenticated staff sessions after dashboard permission checks', async () => {
    const request = {
        authUser: { username: 'staff-agent', role: 'marketer', staffUserId: 42 }
    };
    let nextCalls = 0;
    await authContext.rootManager(request, {}, () => { nextCalls += 1; });

    assert.equal(nextCalls, 1);
    assert.deepEqual(
        { ...request.rootAdmin },
        { username: 'staff-agent', role: 'marketer' }
    );
});
