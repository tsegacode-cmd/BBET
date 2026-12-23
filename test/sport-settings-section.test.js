const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Sport Settings is in root sidebar immediately before Live Chat', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    const settingsNav = 'showSection(\'sport-settings\')';
    const liveChatNav = 'showSection(\'live-chat\')';
    assert.ok(html.indexOf(settingsNav) < html.indexOf(liveChatNav));
    assert.match(html, /id="sport-settings-section"/);
});

test('Sport Settings section contains market, live goals, and permissions panels', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    assert.match(html, /data-sport-settings-tab="market-editor"/);
    assert.match(html, /data-sport-settings-tab="permissions"/);
    assert.match(html, /somMarketEditorManager|somMarketEditorSport/);
    assert.doesNotMatch(html, /data-sport-settings-tab="live-goals"/);
    assert.doesNotMatch(html, /data-sport-settings-panel="live-goals"/);
});

test('Live Goals is in Sport Own Match content', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    assert.match(html, /data-settlement-tab="live-goals"/);
    assert.match(html, /id="somLiveGoalsManager"/);
    assert.match(html, /id="somLiveGoalMatch"/);
});

test('SOM tabs no longer contain moved Settings or editor tabs', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    assert.doesNotMatch(html, /data-settlement-tab="(market-editor|goals|settings)"/);
});
