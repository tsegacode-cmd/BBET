const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const adminPortalHtml = fs.readFileSync(
    path.join(__dirname, '..', 'admin', 'portal.html'),
    'utf8'
);
const adminDashboardHtml = fs.readFileSync(
    path.join(__dirname, '..', 'admin', 'dashboard.html'),
    'utf8'
);
const adminPortalJs = fs.readFileSync(
    path.join(__dirname, '..', 'admin', 'portal.js'),
    'utf8'
);

test('Admin Agent Portal loads the categorized Child Agent COREPAY list', () => {
    assert.match(adminPortalHtml, /id="child-agent-account-category"/);
    assert.match(adminPortalHtml, /child-agent-team-manager\.js\?v=20261205-corepay-grouped-1/);
    assert.match(adminPortalHtml, /portal\.js\?v=20261205-child-grand-balance-corepay-4/);
    assert.match(adminDashboardHtml, /portal\.html\?v=20261205-child-grand-balance-corepay-4/);
});

test('Admin Agent Portal allows Child Agents to add multiple payment accounts', () => {
    assert.match(adminPortalJs, /corepay-account-category-note/);
    assert.match(adminPortalJs, /accountForm\.hidden = false/);
    assert.doesNotMatch(adminPortalJs, /childAccountLimitReached/);
});
