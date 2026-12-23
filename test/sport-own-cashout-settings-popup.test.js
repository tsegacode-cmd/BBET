'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'root', 'portal', 'dashboard');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'dashboard.js'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

test('Cash Out Adjuster quick action sits beside Cashback and opens a complete settings dialog', () => {
    const cashbackButton = html.indexOf('onclick="somOpenCashbackAdjusterModal()"');
    const cashoutButton = html.indexOf('onclick="somOpenGlobalCashoutSettingsModal()"');
    assert.ok(cashbackButton >= 0);
    assert.ok(cashoutButton > cashbackButton);
    assert.match(html.slice(cashbackButton, cashoutButton), /Cashback Adjuster[\s\S]*<\/button>\s*<button/);
    assert.match(html, /id="somGlobalCashoutSettingsModal"[^>]+hidden/);
    assert.match(html, /id="somGlobalCashoutEnabled"/);
    assert.match(html, /id="somGlobalCashoutMargin"/);
    assert.match(html, /id="somGlobalCashoutNoGoalCap"/);
    assert.match(html, /id="somGlobalCashoutLockRules"/);
    assert.match(html, /id="somGlobalCashoutNoGoalProfitOverride"/);
});

test('Cash Out popup loads saved globals and persists them through the authorized settings API', () => {
    assert.match(js, /async function somOpenGlobalCashoutSettingsModal\(\)[\s\S]*?somLoadOddsRiskSettings\(\)/);
    assert.match(js, /async function somSaveGlobalCashoutSettings\(event\)[\s\S]*?\.\.\.somOddsRiskSettings/);
    assert.match(js, /somApiPut\('\/settings', settings\)/);
    assert.match(server, /app\.put\('\/api\/sport-own-manage\/settings'/);
    assert.match(server, /You are not authorized to modify global Cash Out settings/);
    assert.ok(server.includes(
        "sport_cashout_enabled: values.sport_cashout_enabled === undefined ? undefined : values.sport_cashout_enabled === '1'"
    ));
});
