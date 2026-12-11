const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync: Database } = require('node:sqlite');
const express = require('express');
const jwt = require('jsonwebtoken');

test('closed cashback periods pay eligible settled losses once and acknowledge in-app notifications', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cashback-auto-payout-'));
    const databasePath = path.join(directory, 'cashback-test.db');
    const previousDbPath = process.env.DB_PATH;
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    const tokenSecret = 'cashback-auto-payout-test-secret';
    process.env.DB_PATH = databasePath;
    process.env.FUND_TOKEN_SECRET = tokenSecret;

    const localDateParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const localDateValues = Object.fromEntries(localDateParts.map(part => [part.type, part.value]));
    const localDate = `${localDateValues.year}-${localDateValues.month}-${localDateValues.day}`;
    const date = new Date(`${localDate}T00:00:00.000Z`);
    const day = date.getUTCDay();
    date.setUTCDate(date.getUTCDate() - ((day + 6) % 7) - 7);
    const periodStart = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 6);
    const periodEnd = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() - 3);
    const activityDate = date.toISOString().slice(0, 10);

    const db = new Database(databasePath);
    db.exec(`
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL,
            balance REAL NOT NULL DEFAULT 0,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE bets (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            stake_amount REAL,
            actual_win REAL,
            status TEXT,
            game_type TEXT,
            updated_at TEXT
        );
        CREATE TABLE transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            username TEXT,
            transaction_type TEXT,
            amount REAL,
            method TEXT,
            reference TEXT,
            balance_before REAL,
            balance_after REAL,
            status TEXT,
            created_at TEXT
        );
        CREATE TABLE cashback_campaigns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            period_type TEXT NOT NULL,
            period_frequency TEXT NOT NULL DEFAULT 'custom',
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            cashback_percent REAL NOT NULL,
            max_cashback REAL NOT NULL,
            min_deposit REAL NOT NULL DEFAULT 0,
            game_scope TEXT NOT NULL DEFAULT '["standard"]',
            status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO users (id, username, balance) VALUES
            (9, 'cashback-player', 5),
            (10, 'deposit-ineligible-player', 2);
        INSERT INTO bets (id, user_id, stake_amount, actual_win, status, game_type, updated_at)
            VALUES
                (1, 9, 100, 40, 'settled', 'standard', '${activityDate} 12:00:00'),
                (2, 10, 100, 40, 'settled', 'standard', '${activityDate} 12:00:00');
        INSERT INTO transactions (user_id, transaction_type, amount, status, created_at)
            VALUES (9, 'deposit', 20, 'completed', '${activityDate} 11:00:00');
    `);
    db.prepare(`INSERT INTO cashback_campaigns
        (title, period_type, period_frequency, start_date, end_date, cashback_percent,
         max_cashback, min_deposit, game_scope, status)
        VALUES (?, 'weekly', 'weekly', ?, ?, 20, 50, 10, '["standard"]', 'active')`
    ).run('Weekly cashback', periodStart, periodEnd);
    db.close();

    let server;
    t.after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        if (previousDbPath === undefined) delete process.env.DB_PATH;
        else process.env.DB_PATH = previousDbPath;
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
        fs.rmSync(databasePath, { force: true });
        fs.rmSync(directory, { recursive: true, force: true });
    });

    const cashbackAPI = require('../api-modules/cashback-bonus-api');
    const app = express();
    app.use('/api/cashback-bonuses', cashbackAPI);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });
    const address = server.address();
    const token = jwt.sign({ uid: 9, scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const headers = { Authorization: `Bearer ${token}` };
    const baseUrl = `http://127.0.0.1:${address.port}/api/cashback-bonuses`;

    const pageResponse = await fetch(baseUrl, { headers });
    assert.equal(pageResponse.status, 200);
    const page = await pageResponse.json();
    assert.equal(page.campaigns[0].periods[0].claimed, true);
    assert.equal(page.campaigns[0].periods[0].claimed_amount, 12);

    const verifyDb = new Database(databasePath, { readonly: true });
    assert.equal(verifyDb.prepare('SELECT balance FROM users WHERE id = 9').get().balance, 17);
    assert.equal(verifyDb.prepare('SELECT balance FROM users WHERE id = 10').get().balance, 2);
    assert.equal(verifyDb.prepare('SELECT COUNT(*) AS count FROM cashback_bonus_claims').get().count, 1);
    assert.equal(verifyDb.prepare('SELECT COUNT(*) AS count FROM transactions WHERE transaction_type = ?')
        .get('cashback_bonus').count, 1);
    assert.equal(verifyDb.prepare('SELECT COUNT(*) AS count FROM cashback_bonus_period_runs').get().count, 1);
    verifyDb.close();

    const repeatedPageResponse = await fetch(baseUrl, { headers });
    assert.equal(repeatedPageResponse.status, 200);
    const notificationResponse = await fetch(`${baseUrl}/notifications`, { headers });
    const notifications = await notificationResponse.json();
    assert.equal(notifications.notifications.length, 1);
    assert.equal(notifications.notifications[0].cashback_amount, 12);

    const acknowledgeResponse = await fetch(`${baseUrl}/notifications/acknowledge`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [notifications.notifications[0].id] })
    });
    assert.equal(acknowledgeResponse.status, 200);
    const remainingResponse = await fetch(`${baseUrl}/notifications`, { headers });
    assert.deepEqual((await remainingResponse.json()).notifications, []);

    const finalDb = new Database(databasePath, { readonly: true });
    assert.equal(finalDb.prepare('SELECT balance FROM users WHERE id = 9').get().balance, 17);
    assert.equal(finalDb.prepare('SELECT COUNT(*) AS count FROM transactions WHERE transaction_type = ?')
        .get('cashback_bonus').count, 1);
    finalDb.close();
});
