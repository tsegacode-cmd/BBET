const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const vm = require('node:vm');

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

test('Non-football matches create and edit sport-specific default markets', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    const start = js.indexOf('function somGetSportDefaultMarkets(');
    const end = js.indexOf('\nfunction somGeneratedOddsForSelection', start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const getMarkets = vm.runInNewContext(js.slice(start, end) + '\nsomGetSportDefaultMarkets;');

    for (const sport of ['basketball', 'tennis', 'ice-hockey', 'handball', 'volleyball', 'mma', 'boxing', 'baseball', 'cricket', 'rugby', 'american-football', 'motorsport']) {
        const markets = getMarkets(sport);
        assert.ok(markets.some(market => market.key === 'winner'), sport + ' needs a winner market');
        assert.ok(markets.every(market => market.picks.length > 0), sport + ' needs selectable default outcomes');
    }
    assert.match(js, /somCreateDefaultMatchOdds\(matchId, sport\)/);
    assert.match(js, /somCreateDefaultMatchOdds\(result\.id, event\.sport\)/);
    assert.match(js, /somCreateDefaultMatchOdds\(result\.id, fixture\.data\.sport\)/);
    assert.match(js, /const defaultSportMarkets = somGetSportDefaultMarkets\(sport\)/);
});

test('Match list separates leagues with the same code across sports', () => {
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(js, /const groupKey = sport \+ '::' \+ code/);
    assert.match(js, /data-league-group-key=/);
    assert.match(js, /data-sport=/);
});
