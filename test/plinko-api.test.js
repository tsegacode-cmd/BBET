const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const authToken = require('../api-modules/auth-token');
const { pool } = require('../database/db');

function sign(payload) {
    return new Promise((resolve, reject) => {
        authToken.sign(payload, '1h', (token, error) =>
            error ? reject(new Error(error)) : resolve(token));
    });
}

test('Plinko drop debits stake, credits payout, and replays idempotently', async t => {
    const schema = `test_plinko_${process.pid}_${Date.now()}`;
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    const setupClient = await originalConnect.call(pool);
    await setupClient.query(`CREATE SCHEMA "${schema}"`);
    await setupClient.query(`SET search_path TO "${schema}"`);
    await setupClient.query(`CREATE TABLE users (
        id BIGINT PRIMARY KEY, username TEXT NOT NULL, balance REAL NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`);
    await setupClient.query(`CREATE TABLE game_control (
        game_name TEXT PRIMARY KEY, enabled INTEGER DEFAULT 1, visible INTEGER DEFAULT 1,
        health_status TEXT DEFAULT 'healthy', bonus_budget REAL DEFAULT 0,
        timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
        max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0),
        max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0)
    )`);
    await setupClient.query(`CREATE TABLE game_rtp_settings (
        id BIGSERIAL PRIMARY KEY, game_name TEXT UNIQUE NOT NULL, rtp REAL NOT NULL DEFAULT 95,
        profit_margin REAL NOT NULL DEFAULT 5
    )`);
    await setupClient.query('INSERT INTO users (id, username, balance) VALUES ($1, $2, $3)', [9, 'player', 100]);
    await setupClient.query(
        "INSERT INTO game_control (game_name, enabled, visible, max_bet) VALUES ('plinko', 1, 1, 20)"
    );
    await setupClient.query(
        "INSERT INTO game_rtp_settings (game_name, rtp, profit_margin) VALUES ('plinko', 70, 30)"
    );
    pool.query = async (sql, params) => {
        const client = await originalConnect.call(pool);
        try {
            await client.query(`SET search_path TO "${schema}"`);
            return await client.query(sql, params);
        } finally {
            client.release();
        }
    };
    pool.connect = async () => {
        const client = await originalConnect.call(pool);
        await client.query(`SET search_path TO "${schema}"`);
        return client;
    };
    const originalSecret = process.env.FUND_TOKEN_SECRET;
    process.env.FUND_TOKEN_SECRET = 'plinko-test-secret';

    const router = require('../api-modules/plinko-api');
    const app = express();
    app.use('/api/plinko', router);
    const server = await new Promise((resolve, reject) => {
        const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
        listeningServer.once('error', reject);
    });
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        pool.query = originalQuery;
        pool.connect = originalConnect;
        await setupClient.query(`DROP SCHEMA "${schema}" CASCADE`);
        setupClient.release();
        if (originalSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = originalSecret;
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/plinko`;
    const token = await sign({ uid: 9, uname: 'player', scope: 'app' });
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const configResponse = await fetch(`${baseUrl}/config`, { headers });
    const config = await configResponse.json();
    assert.equal(config.success, true);
    assert.equal(config.settings.rtp, 70);
    assert.equal(config.settings.profitMargin, 30);
    assert.equal(config.multipliers.length, 13);
    assert.equal(config.multipliers.filter(value => value === 0.5).length, 2);

    const requestBody = { betAmount: 10, requestKey: 'plinko-test-drop-request-001' };
    const dropResponse = await fetch(`${baseUrl}/drop`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody)
    });
    const drop = await dropResponse.json();
    assert.equal(dropResponse.status, 200);
    assert.equal(drop.success, true);
    assert.equal(drop.targetRtp, 70);
    assert.equal(drop.path.length, 12);
    assert.equal(drop.binIndex, drop.path.filter(direction => direction === 'R').length);
    assert.equal(drop.payout, Math.round(requestBody.betAmount * drop.multiplier * 100) / 100);
    assert.equal(drop.balance, Math.round((100 - requestBody.betAmount + drop.payout) * 100) / 100);

    const retryResponse = await fetch(`${baseUrl}/drop`, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody)
    });
    assert.deepEqual(await retryResponse.json(), drop);

    const walletResult = await pool.query('SELECT balance FROM users WHERE id = $1', [9]);
    const countResult = await pool.query('SELECT COUNT(*) AS count FROM plinko_drops WHERE user_id = $1', [9]);
    const ledgerResult = await pool.query(`SELECT SUM(amount) AS net, SUM(CASE WHEN kind = 'stake' THEN amount ELSE 0 END) AS stake,
        SUM(CASE WHEN kind = 'payout' THEN amount ELSE 0 END) AS payout FROM plinko_ledger WHERE user_id = $1`, [9]);
    const wallet = walletResult.rows[0];
    const dropCount = countResult.rows[0];
    const ledger = ledgerResult.rows[0];
    assert.equal(Number(wallet.balance), drop.balance);
    assert.equal(Number(dropCount.count), 1);
    assert.equal(Number(ledger.stake), -requestBody.betAmount);
    assert.equal(Number(ledger.payout), drop.payout);
    assert.equal(Number(ledger.net), drop.payout - requestBody.betAmount);

    const historyResponse = await fetch(`${baseUrl}/history?page=1`, { headers });
    const history = await historyResponse.json();
    assert.equal(history.totalDrops, 1);
    assert.equal(history.history.length, 1);
    assert.equal(history.pagination.page, 1);
    assert.equal(history.pagination.totalPages, 1);
});
