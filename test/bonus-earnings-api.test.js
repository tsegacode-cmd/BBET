const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync: Database } = require('node:sqlite');
const express = require('express');
const jwt = require('jsonwebtoken');

test('Bonus earnings returns only the signed-in user records with pagination', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bonus-earnings-'));
    const db = new Database(path.join(directory, 'bonus.sqlite'));
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    const tokenSecret = crypto.randomBytes(32).toString('hex');
    process.env.FUND_TOKEN_SECRET = tokenSecret;
    db.exec(`
        CREATE TABLE quiz_bonus_wallet_ledger (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            wallet_type TEXT NOT NULL DEFAULT 'balance',
            created_at TEXT NOT NULL
        );
        CREATE TABLE daily_gift_wallet_ledger (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            reward_type TEXT NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE cashback_bonus_wallet_ledger (
            claim_id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE referral_records (
            id INTEGER PRIMARY KEY,
            referrer_user_id INTEGER NOT NULL,
            referred_user_id INTEGER NOT NULL,
            referrer_reward REAL NOT NULL,
            referee_reward REAL NOT NULL,
            reward_wallet TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            rewarded_at TEXT
        );
    `);
    db.prepare(`INSERT INTO quiz_bonus_wallet_ledger
        (id, user_id, amount, wallet_before, wallet_after, wallet_type, created_at)
        VALUES (1, 7, 100, 0, 100, 'bonus_balance', '2026-01-01 10:00:00'),
               (2, 7, 5, 0, 5, 'balance', '2026-01-04 10:00:00'),
               (3, 8, 999, 0, 999, 'bonus_balance', '2026-01-06 10:00:00')`).run();
    db.prepare(`INSERT INTO daily_gift_wallet_ledger
        (id, user_id, reward_type, amount, wallet_before, wallet_after, created_at)
        VALUES (1, 7, 'bonus', 20, 0, 20, '2026-01-02 10:00:00'),
               (2, 8, 'bonus', 500, 0, 500, '2026-01-06 10:00:00')`).run();
    db.prepare(`INSERT INTO cashback_bonus_wallet_ledger
        (claim_id, user_id, amount, wallet_before, wallet_after, created_at)
        VALUES (1, 7, 10, 0, 10, '2026-01-05 10:00:00')`).run();
    db.prepare(`INSERT INTO referral_records
        (id, referrer_user_id, referred_user_id, referrer_reward, referee_reward,
         reward_wallet, status, created_at, rewarded_at)
        VALUES (1, 7, 9, 30, 15, 'bonus_balance', 'rewarded', '2026-01-03 10:00:00', NULL),
               (2, 7, 10, 50, 25, 'balance', 'disabled', '2026-01-06 10:00:00', NULL)`).run();

    let server;
    t.after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        db.close();
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
        fs.rmSync(directory, { recursive: true, force: true });
    });

    const bonusEarningsAPI = require('../api-modules/bonus-earnings-api').createRouter(db);
    const app = express();
    app.use('/api/bonus-earnings', bonusEarningsAPI);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/bonus-earnings`;
    const playerToken = jwt.sign({ uid: 7, scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const request = async (url, token = playerToken) => {
        const response = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
        return { status: response.status, body: await response.json() };
    };

    const firstPage = await request(`${baseUrl}?page=1&limit=2`);
    assert.equal(firstPage.status, 200);
    assert.equal(firstPage.body.pagination.total, 5);
    assert.equal(firstPage.body.pagination.totalPages, 3);
    assert.deepEqual(firstPage.body.transactions.map(item => item.source), ['Cashback Bonus', 'Quiz Bonus']);
    assert.equal(firstPage.body.transactions[1].wallet_type, 'balance');

    const secondPage = await request(`${baseUrl}?page=2&limit=2`);
    assert.equal(secondPage.body.pagination.page, 2);
    assert.deepEqual(secondPage.body.transactions.map(item => item.source), ['Referral reward', 'Daily Gift']);
    assert.equal(secondPage.body.transactions[0].wallet_type, 'bonus_balance');

    const lastPage = await request(`${baseUrl}?page=99&limit=2`);
    assert.equal(lastPage.body.pagination.page, 3);
    assert.equal(lastPage.body.transactions[0].source, 'Quiz Bonus');
    assert.equal(lastPage.body.transactions[0].wallet_type, 'bonus_balance');

    const unauthorized = await request(baseUrl, '');
    assert.equal(unauthorized.status, 401);
});
