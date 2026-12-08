const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const authToken = require('../api-modules/auth-token');
const { pool } = require('../database/db');

function sign(payload) {
    return new Promise((resolve, reject) => {
        authToken.sign(payload, '1h', (token, error) => error ? reject(new Error(error)) : resolve(token));
    });
}

test('slot casino spins settle once against the wallet and create analyzable bet rows', async t => {
    const schema = `test_slot_machine_${process.pid}_${Date.now()}`;
    const originalQuery = pool.query;
    const originalConnect = pool.connect;
    const setupClient = await originalConnect.call(pool);
    await setupClient.query(`CREATE SCHEMA "${schema}"`);
    await setupClient.query(`SET search_path TO "${schema}"`);
    await setupClient.query(`CREATE TABLE users (
        id BIGINT PRIMARY KEY, username TEXT NOT NULL, balance REAL NOT NULL DEFAULT 0,
        bonus_balance REAL NOT NULL DEFAULT 0, coins REAL NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`);
    await setupClient.query(`CREATE TABLE game_control (
        game_name TEXT PRIMARY KEY, enabled INTEGER DEFAULT 1, visible INTEGER DEFAULT 1,
        health_status TEXT DEFAULT 'healthy', bonus_budget REAL DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
        max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0),
        max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0)
    )`);
    await setupClient.query(`CREATE TABLE game_rtp_settings (
        id BIGSERIAL PRIMARY KEY, game_name TEXT UNIQUE NOT NULL, rtp REAL NOT NULL DEFAULT 95,
        profit_margin REAL NOT NULL DEFAULT 5
    )`);
    await setupClient.query('INSERT INTO users (id, username, balance) VALUES ($1, $2, $3)', [7, 'player', 100]);
    await setupClient.query('INSERT INTO users (id, username, balance, bonus_balance) VALUES ($1, $2, 0, 50)', [8, 'bonus-player']);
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
    process.env.FUND_TOKEN_SECRET = 'slot-machine-casino-test-secret';

    const router = require('../api-modules/slot-machine-casino-api');
    const casinoCatalogRouter = require('../api-modules/virtual-casino-catalog-api');
    const app = express();
    app.use('/api/slot-machine-casino', router);
    app.use('/api/virtual-casino', casinoCatalogRouter);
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
        delete process.env.FUND_TOKEN_SECRET;
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/slot-machine-casino`;
    const token = await sign({ uid: 7, uname: 'player', scope: 'app' });
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const unauthenticated = await fetch(`${baseUrl}/config`);
    assert.equal(unauthenticated.status, 401);

    const config = await fetch(`${baseUrl}/config`, { headers });
    const configBody = await config.json();
    assert.equal(configBody.success, true);
    assert.equal(configBody.settings.rtp, 95);
    assert.equal(configBody.settings.profitMargin, 5);

    await pool.query(`INSERT INTO game_rtp_settings (game_name, rtp, profit_margin)
        VALUES ('slot-machine-casino', 80, 20)`);
    await pool.query(`INSERT INTO game_control (game_name, enabled, max_bet)
        VALUES ('slot-machine-casino', 1, 20)`);
    const updatedConfig = await fetch(`${baseUrl}/config`, { headers });
    const updatedConfigBody = await updatedConfig.json();
    assert.equal(updatedConfigBody.settings.rtp, 80);
    assert.equal(updatedConfigBody.settings.profitMargin, 20);

    const tooLarge = await fetch(`${baseUrl}/spin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ betAmount: 21, requestKey: 'slot-request-key-max-bet-001' })
    });
    assert.equal(tooLarge.status, 400);

    const requestBody = { betAmount: 10, requestKey: 'slot-request-key-unique-001' };
    const first = await fetch(`${baseUrl}/spin`, { method: 'POST', headers, body: JSON.stringify(requestBody) });
    const firstBody = await first.json();
    assert.equal(first.status, 200);
    assert.equal(firstBody.success, true);
    assert.equal(firstBody.targetRtp, 80);
    assert.equal(firstBody.symbols.length, 15);
    assert.equal(firstBody.symbols.length % 5, 0);
    assert.equal(firstBody.payout, requestBody.betAmount * firstBody.multiplier);
    if (firstBody.multiplier === 0) {
        assert.equal(firstBody.winningCount, 0);
        assert.ok(firstBody.symbols.slice(5, 10)
            .every((symbol, index, line) => index === 0 || symbol !== line[index - 1]));
    } else {
        assert.ok(firstBody.winningCount >= 2 && firstBody.winningCount <= 5);
        assert.equal(firstBody.symbols[5], firstBody.symbols[6]);
        assert.ok(firstBody.symbols.slice(5, 5 + firstBody.winningCount)
            .every(symbol => symbol === firstBody.symbols[5]));
        if (firstBody.winningCount < 5) {
            assert.notEqual(firstBody.symbols[5 + firstBody.winningCount], firstBody.symbols[5]);
        }
    }
    assert.ok(firstBody.balance >= 90 && firstBody.balance <= 340);

    const retry = await fetch(`${baseUrl}/spin`, { method: 'POST', headers, body: JSON.stringify(requestBody) });
    assert.deepEqual(await retry.json(), firstBody);

    const wallet = (await pool.query('SELECT balance FROM users WHERE id = $1', [7])).rows[0];
    const spins = (await pool.query('SELECT COUNT(*) AS count FROM slot_machine_spins WHERE user_id = $1', [7])).rows[0];
    const bets = (await pool.query(`SELECT COUNT(*) AS count, SUM(stake_amount) AS stakes,
        SUM(actual_win) AS payouts, MAX(status) AS status
        FROM bets WHERE game_type = 'slot-machine-casino'`)).rows[0];
    assert.equal(Number(wallet.balance), firstBody.balance);
    assert.equal(Number(spins.count), 1);
    assert.equal(Number(bets.count), 1);
    assert.equal(Number(bets.stakes), 10);
    assert.equal(Number(bets.payouts), firstBody.payout);
    assert.equal(bets.status, firstBody.payout > 10 ? 'won' : firstBody.payout === 10 ? 'settled' : 'lost');

    const bonusToken = await sign({ uid: 8, uname: 'bonus-player', scope: 'app' });
    const bonusHeaders = { Authorization: `Bearer ${bonusToken}`, 'Content-Type': 'application/json' };
    const bonusSpin = await fetch(`${baseUrl}/spin`, {
        method: 'POST',
        headers: bonusHeaders,
        body: JSON.stringify({ betAmount: 10, requestKey: 'slot-request-key-bonus-player-1' })
    });
    const bonusSpinBody = await bonusSpin.json();
    assert.equal(bonusSpin.status, 200);
    assert.equal(bonusSpinBody.balance, bonusSpinBody.payout);
    assert.equal(bonusSpinBody.bonusBalance, 40);
    const bonusWallet = (await pool.query(
        'SELECT balance, bonus_balance FROM users WHERE id = $1', [8]
    )).rows[0];
    assert.equal(Number(bonusWallet.balance), bonusSpinBody.payout);
    assert.equal(Number(bonusWallet.bonus_balance), 40);

    const historyResponse = await fetch(`${baseUrl}/history`, { headers });
    const historyBody = await historyResponse.json();
    assert.equal(historyBody.totalSpins, 1);
    assert.equal(historyBody.history[0].payout, firstBody.payout);

    await pool.query(`UPDATE game_control SET max_daily_loss = 1
        WHERE game_name = 'slot-machine-casino'`);
    const cappedSpin = await fetch(`${baseUrl}/spin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ betAmount: 10, requestKey: 'slot-request-key-loss-cap-01' })
    });
    assert.equal(cappedSpin.status, 409);

    await pool.query(`UPDATE game_control SET enabled = 0
        WHERE game_name = 'slot-machine-casino'`);
    const disabledSpin = await fetch(`${baseUrl}/spin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ betAmount: 10, requestKey: 'slot-request-key-disabled-01' })
    });
    assert.equal(disabledSpin.status, 503);

    await pool.query(`UPDATE game_control SET visible = 0
        WHERE game_name = 'slot-machine-casino'`);
    const catalogResponse = await fetch('http://127.0.0.1:' + server.address().port + '/api/virtual-casino/games');
    const catalogBody = await catalogResponse.json();
    assert.equal(catalogBody.success, true);
    assert.equal(catalogBody.data.some(game => game.id === 'slot-machine-casino'), false);

    await pool.query(`UPDATE game_control SET enabled = 1, max_daily_loss = NULL
        WHERE game_name = 'slot-machine-casino'`);
    await pool.query('UPDATE users SET balance = 5 WHERE id = $1', [7]);
    const insufficient = await fetch(`${baseUrl}/spin`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ betAmount: 10, requestKey: 'slot-request-key-insufficient-01' })
    });
    const insufficientBody = await insufficient.json();
    assert.equal(insufficient.status, 400);
    assert.equal(insufficientBody.error, 'INSUFFICIENT_BALANCE');
    assert.equal(insufficientBody.balance, 5);
});
