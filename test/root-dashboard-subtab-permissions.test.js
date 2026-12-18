const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dashboardScript = fs.readFileSync(
    path.join(__dirname, '../root/portal/dashboard/dashboard.js'),
    'utf8'
);
const resolverStart = dashboardScript.indexOf('function getRootSectionSubtabs(');
const resolverEnd = dashboardScript.indexOf('\nfunction hasRootSubtabPermission(', resolverStart);
const resolverSource = dashboardScript.slice(resolverStart, resolverEnd);
const helperStart = resolverEnd + 1;
const helperEnd = dashboardScript.indexOf('\nfunction applyRootDashboardSubtabAccess(', helperStart);
const helperSource = dashboardScript.slice(helperStart, helperEnd);

function resolveFinanceTab(permissionFlag) {
    const tab = {
        dataset: { rootDashboardPermissionAllowed: String(permissionFlag) },
        classList: [],
        id: '',
        textContent: 'Overview',
        getAttribute(name) {
            if (name === 'role') return 'tab';
            if (name === 'onclick') return "showFinanceTab('overview')";
            return null;
        },
        cloneNode() {
            return { textContent: 'Overview', querySelectorAll: () => [] };
        }
    };
    const section = {
        querySelectorAll: () => [tab]
    };
    const context = {
        document: {
            getElementById(id) {
                return id === 'finance-section' ? section : null;
            }
        }
    };
    vm.runInNewContext(`${resolverSource}\n${helperSource}`, context);
    return context.getRootSectionSubtabs('finance')[0];
}

test('tab permission identity stays stable and recognizes previously saved keys', () => {
    const allowedTab = resolveFinanceTab(true);
    const deniedTab = resolveFinanceTab(false);

    assert.equal(allowedTab.key, deniedTab.key);
    assert.ok(allowedTab.legacyKeys.includes(
        'subtab:finance:rootdashboardpermissionallowed-true'
    ));
    const oldPermission = new Set([
        'subtab:finance:rootdashboardpermissionallowed-true'
    ]);
    const helperContext = {};
    vm.runInNewContext(helperSource, helperContext);
    assert.equal(helperContext.hasRootSubtabPermission(oldPermission, allowedTab), true);
});
