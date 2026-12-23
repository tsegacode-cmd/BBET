'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dashboardPath = path.join(__dirname, '..', 'root', 'portal', 'dashboard');
const html = fs.readFileSync(path.join(dashboardPath, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(dashboardPath, 'dashboard.js'), 'utf8');

test('Root header provides accessible dashboard settings and tabs search', () => {
    assert.match(html, /id="rootPortalSearchInput"[^>]+role="combobox"/);
    assert.match(html, /id="rootPortalSearchResults"[^>]+role="listbox"/);
    assert.match(js, /document\.querySelectorAll\('\.nav-item\[onclick\*="showSection\("\]'\)/);
    assert.match(js, /\.section label/);
    assert.match(js, /Ctrl|event\.key\.toLowerCase\(\) === 'k'/);
});

test('Selecting a search result opens its dashboard section and relevant setting tab', () => {
    assert.match(js, /window\.showSection\(entry\.sectionName\)/);
    assert.match(js, /entry\.tabTrigger\.click\(\)/);
    assert.match(js, /rootPortalSearchOpenEntry\(entry\)/);
});

