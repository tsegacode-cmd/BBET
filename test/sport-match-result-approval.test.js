const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');

test('Sport match bars open markets and actions stop propagation', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(js, /event\.target\.closest\('\.som-match-actions, \.som-match-action'\)/);
    assert.match(js, /somOpenMatchOddsModal\(String\(item\.dataset\.matchId\)\)/);
    assert.match(js, /item\.style\.cursor = 'pointer'/);
});

test('Manual result save submits approval requests and approved requests settle', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(js, /manual-result-request/);
    assert.match(js, /approved_request_id/);
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(server, /manual-result-requests\/:id\/review/);
    assert.match(server, /status = 'approved'/);
});

test('Sport settings report includes manual/result-set done matches', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(js,/match\.status === 'done'/);
    assert.match(js,/manual_result_set/);
    assert.match(js,/somManualResultRequests/);
});
