const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');

test('Sport Own Match has market editor, live goals, and settings tabs', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    assert.match(html, /data-settlement-tab="market-editor"/);
    assert.match(html, /data-settlement-tab="goals"/);
    assert.match(html, /data-settlement-tab="settings"/);
    assert.match(html, /somMarketEditorManager/);
    assert.match(html, /somLiveGoalsManager/);
    assert.match(html, /somSportSettingsManager/);
});

test('Search and add-match sport lists include requested sports', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    for (const sport of ['handball', 'volleyball', 'mma', 'boxing', 'baseball', 'cricket', 'rugby', 'motorsport']) {
        assert.match(html, new RegExp('value="' + sport + '"'));
    }
});

test('Market editor and sport-specific market definitions are present', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(js, /function somAddCustomMarket/);
    assert.match(js, /mma:\s*\[\[/);
    assert.match(js, /basketball:\s*\[\[/);
});
