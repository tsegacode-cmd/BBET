const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Sports fixture modal has manual fallback actions', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(html, /somCloseWebSearch\(\); somAddMatch\(\);/);
    assert.match(html, /somOpenWebSearch\('fixtures'\)/);
    assert.match(js, /No free fixture feed for this league/);
    assert.match(js, /is_published:\s*0/);
});

test('Fixture source mapping explicitly allows supported leagues and excludes Ethiopian Premier League', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(source, /ESPN_FOOTBALL_LEAGUES/);
    assert.match(source, /ethiopian premier league|ethiopian\|ethiopia/);
    assert.match(source, /OpenLigaDB/);
    assert.match(source, /TheSportsDB/);
    assert.match(source, /SPORT_FIXTURE_PROVIDER_URL/);
});

test('Fixture popup supports select-all, all-provided leagues, Champions League, and already-imported matching', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(html, /somWebSearchSelectAll/);
    assert.match(js, /__ALL_PROVIDED__/);
    assert.match(js, /UEFA Champions League/);
    assert.match(js, /somIsFixtureAlreadyImported/);
});

test('Other-sport fixture search retains ESPN mappings and sport paths', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(source, /atp tour/);
    assert.match(source, /wta tour/);
    assert.match(source, /ice-hockey.*hockey/);
    assert.match(source, /basketball.*basketball/);
});
