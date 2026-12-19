const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('MATCH MARKETS includes local Auto Give Odds draft control', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(html, /somMatchAutoOddsBtn[\s\S]*Auto Give Odds/);
    assert.match(js, /function somGenerateAutoOdds/);
    assert.match(js, /Local draft odds generated from club ratings/);
});

test('Auto odds generation uses neutral fallback and safe bounds', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(js, /1500/);
    assert.match(js, /function somClampOdds/);
    assert.match(js, /Math\.max\(min,\s*Math\.min\(max/);
    assert.match(js, /toFixed\(2\)/);
});
