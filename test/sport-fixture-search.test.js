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

test('ESPN fixture and result adapter has no invalid toLower calls', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const adapterStart = source.indexOf('const ESPN_FOOTBALL_LEAGUES');
    const adapterEnd = source.indexOf("app.get('/api/sport-own-manage/web-search'", adapterStart);
    const syncStart = source.indexOf('async function fetchEspnFinishedResult');
    const syncEnd = source.indexOf('let sportFreeResultSyncInFlight', syncStart);
    const syncSource = syncStart >= 0 && syncEnd >= 0 ? source.slice(syncStart, syncEnd) : '';
    const adapterSource = source.slice(adapterStart, adapterEnd) + syncSource;
    assert.doesNotMatch(adapterSource, /\.toLower\(/);
    assert.match(adapterSource, /\.toLowerCase\(/);
});

test('Fixture search combines configured, Odds API, ESPN, and secondary sources', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(source, /addSourceEvents\('Configured provider'/);
    assert.match(source, /addSourceEvents\('The Odds API'/);
    assert.match(source, /addSourceEvents\('ESPN'/);
    assert.match(source, /dedupeKey/);
});

test('ESPN pre-match filter accepts scheduled current-date fixtures and match bars open markets', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const dashboard = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.doesNotMatch(source.slice(source.indexOf('async function fetchEspnFixtureEvents'), source.indexOf('async function fetchOpenLigaEvents')),
        /kickoff\)\.getTime\(\) > Date\.now/);
    assert.match(dashboard, /somOpenMatchOddsModal\(String\(item\.dataset\.matchId\)\)/);
    assert.match(dashboard, /aria-label', 'Open market editor'/);
});

test('English Premier aliases resolve and hanging SOM requests timeout', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const dashboard = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    assert.match(server, /english premier league/);
    assert.match(server, /code === 'epl'/);
    assert.match(dashboard, /15000/);
    assert.match(dashboard, /request timed out/);
});

test('ESPN is default search source and popup includes fixture/result modes', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'), 'utf8');
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(html, /data-web-search-mode="fixtures"/);
    assert.match(html, /Results \/ Auto Result/);
    assert.match(js, /source:\s*'espn'/);
    assert.match(js, /somEspnAvailableLeagueCatalog/);
    assert.match(server, /addSourceEvents\('ESPN'/);
});
