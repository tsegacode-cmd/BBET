const crypto = require('crypto');
const express = require('express');
const { pool } = require('../database/db');
const authToken = require('./auth-token');
const { chargeGameStake } = require('./game-wallet');

const router = express.Router();
const GAME_KEY = 'plinko';
const ROWS = 12;
const MULTIPLIERS = [110, 41, 10, 5, 1.5, 0.5, 1, 0.5, 1.5, 5, 10, 41, 110];
const DEFAULT_MIN_BET = 1;
const DEFAULT_MAX_BET = 5000;
let tablesReady;

router.use(express.json({ limit: '16kb' }));

function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

async function ensureGameControlVisibility(client) {
    const { rows } = await client.query(`SELECT column_name AS name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'game_control'`);
    if (!rows.some(column => column.name === 'visible')) {
        await client.query('ALTER TABLE game_control ADD COLUMN IF NOT EXISTS visible INTEGER NOT NULL DEFAULT 1');
    }
}

async function initializeTables() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS game_rtp_settings (
            id BIGSERIAL PRIMARY KEY,
            game_name TEXT UNIQUE NOT NULL,
            rtp REAL NOT NULL DEFAULT 95,
            profit_margin REAL NOT NULL DEFAULT 5,
            win_adjustment TEXT NOT NULL DEFAULT 'medium',
            minimum_rtp REAL,
            standard_rtp REAL,
            high_rtp REAL,
            active_rtp_level TEXT NOT NULL DEFAULT 'standard',
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS game_control (
            game_name TEXT PRIMARY KEY,
            enabled INTEGER DEFAULT 1,
            visible INTEGER DEFAULT 1,
            health_status TEXT DEFAULT 'healthy',
            bonus_budget REAL DEFAULT 0,
            timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
            max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0),
            max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0),
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS bets (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            username VARCHAR(100) DEFAULT '',
            game_type VARCHAR(50) NOT NULL,
            game_name VARCHAR(100) DEFAULT '',
            stake_amount DECIMAL(10,2) DEFAULT 0,
            win_amount DECIMAL(10,2) DEFAULT 0,
            actual_win DECIMAL(10,2) DEFAULT 0,
            status VARCHAR(20) DEFAULT 'pending',
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS plinko_drops (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            request_key TEXT NOT NULL,
            bet_id BIGINT NOT NULL,
            bet_amount REAL NOT NULL,
            payout REAL NOT NULL,
            multiplier REAL NOT NULL,
            target_rtp REAL NOT NULL,
            bin_index INTEGER NOT NULL,
            path_json TEXT NOT NULL,
            balance_after REAL NOT NULL,
            response_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, request_key)
        );
        CREATE INDEX IF NOT EXISTS idx_plinko_drops_user_date ON plinko_drops(user_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS plinko_ledger (
            id BIGSERIAL PRIMARY KEY,
            drop_id BIGINT NOT NULL,
            user_id BIGINT NOT NULL,
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            kind TEXT NOT NULL CHECK(kind IN ('stake', 'payout')),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);
    await ensureGameControlVisibility(pool);
}
tablesReady = initializeTables().then(() => true).catch(error => {
    console.error('Plinko tables initialization failed:', error.message);
    return false;
});

router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (!ready) return res.status(503).json({ success: false, message: 'Plinko is unavailable.' });
        next();
    });
});

function requireAppUser(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = Number(claims && claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 ||
            !claims || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to play Plinko.' });
        }
        req.appUserId = userId;
        req.appUsername = String(claims.uname || '').slice(0, 100);
        next();
    });
}

async function readGameSettings(client) {
    const [rtpResult, controlResult] = await Promise.all([
        client.query('SELECT rtp FROM game_rtp_settings WHERE game_name = $1', [GAME_KEY]),
        client.query('SELECT enabled, visible, max_bet FROM game_control WHERE game_name = $1', [GAME_KEY])
    ]);
    const rtpRow = rtpResult.rows[0];
    const controlRow = controlResult.rows[0];
    const configuredRtp = Number(rtpRow && rtpRow.rtp);
    const rtp = Number.isFinite(configuredRtp) && configuredRtp >= 0 && configuredRtp <= 100
        ? configuredRtp
        : 95;
    const configuredMaxBet = Number(controlRow && controlRow.max_bet);
    const maxBet = controlRow && controlRow.max_bet != null &&
        Number.isFinite(configuredMaxBet) && configuredMaxBet > 0
        ? Math.min(DEFAULT_MAX_BET, configuredMaxBet)
        : DEFAULT_MAX_BET;
    return {
        rtp,
        profitMargin: Math.round((100 - rtp) * 10) / 10,
        minBet: DEFAULT_MIN_BET,
        maxBet,
        enabled: !controlRow || controlRow.enabled !== 0,
        visible: !controlRow || controlRow.visible !== 0
    };
}

function createPath() {
    const path = [];
    let rights = 0;
    for (let row = 0; row < ROWS; row += 1) {
        const direction = crypto.randomInt(2) === 0 ? 'L' : 'R';
        path.push(direction);
        if (direction === 'R') rights += 1;
    }
    return { path, binIndex: rights };
}

function binomialProbability(n, k) {
    let coefficient = 1;
    for (let value = 1; value <= k; value += 1) {
        coefficient = coefficient * (n - k + value) / value;
    }
    return coefficient / Math.pow(2, n);
}

function calculateBaseExpectedMultiplier() {
    let expected = 0;
    for (let binIndex = 0; binIndex < MULTIPLIERS.length; binIndex += 1) {
        expected += binomialProbability(ROWS, binIndex) * MULTIPLIERS[binIndex];
    }
    return expected;
}

const BASE_EXPECTED_MULTIPLIER = calculateBaseExpectedMultiplier();

function responseFromDrop(row) {
    try { return JSON.parse(row.response_json); }
    catch (error) { throw new Error('Stored drop result could not be read.'); }
}

router.get('/config', requireAppUser, async (req, res) => {
    try {
        const settings = await readGameSettings(pool);
        res.json({ success: true, settings, multipliers: MULTIPLIERS });
    } catch (error) {
        console.error('Could not load Plinko settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Plinko settings.' });
    }
});

router.get('/wallet', requireAppUser, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT balance FROM users WHERE id = $1', [req.appUserId]);
        const user = rows[0];
        if (!user) return res.status(404).json({ success: false, message: 'Player account was not found.' });
        res.json({ success: true, balance: Number(user.balance) || 0 });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not load your balance.' });
    }
});

router.get('/history', requireAppUser, async (req, res) => {
    try {
        const pageSize = 10;
        const requestedPage = Number.parseInt(req.query.page, 10);
        const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
        const totalResult = await pool.query('SELECT COUNT(*) AS total FROM plinko_drops WHERE user_id = $1', [req.appUserId]);
        const total = totalResult.rows[0];
        const totalDrops = Number(total.total) || 0;
        const totalPages = Math.max(1, Math.ceil(totalDrops / pageSize));
        const safePage = Math.min(page, totalPages);
        const safeOffset = (safePage - 1) * pageSize;
        const historyResult = await pool.query(`SELECT bet_amount AS betAmount, payout, multiplier, bin_index AS binIndex,
                created_at AS createdAt FROM plinko_drops WHERE user_id = $1
                ORDER BY id DESC LIMIT $2 OFFSET $3`, [req.appUserId, pageSize, safeOffset]);
        const history = historyResult.rows;
        res.json({
            success: true,
            totalDrops,
            history,
            pagination: { page: safePage, pageSize, total: totalDrops, totalPages }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not load your drop history.' });
    }
});

router.post('/drop', requireAppUser, async (req, res) => {
    const betAmount = roundMoney(Number(req.body && req.body.betAmount));
    const requestKey = String(req.body && req.body.requestKey || '');
    if (!Number.isFinite(betAmount) || betAmount <= 0 || betAmount > 1000000000) {
        return res.status(400).json({ success: false, message: 'Enter a valid stake amount.' });
    }
    if (!/^[a-zA-Z0-9-]{16,100}$/.test(requestKey)) {
        return res.status(400).json({ success: false, message: 'A valid drop request key is required.' });
    }

    let client;
    let transactionStarted = false;
    try {
        const existingResult = await pool.query(
            'SELECT response_json FROM plinko_drops WHERE user_id = $1 AND request_key = $2',
            [req.appUserId, requestKey]
        );
        const existing = existingResult.rows[0];
        if (existing) return res.json(responseFromDrop(existing));

        const initialSettings = await readGameSettings(pool);
        if (!initialSettings.enabled) return res.status(503).json({ success: false, message: 'Plinko is temporarily closed.' });
        if (betAmount < initialSettings.minBet || betAmount > initialSettings.maxBet) {
            return res.status(400).json({ success: false, message: `Stake must be between ${initialSettings.minBet.toFixed(2)} and ${initialSettings.maxBet.toFixed(2)} ETB.` });
        }

        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const userResult = await client.query(
            'SELECT id, username, balance FROM users WHERE id = $1 FOR UPDATE',
            [req.appUserId]
        );
        const user = userResult.rows[0];
        if (!user) throw Object.assign(new Error('Player account was not found.'), { status: 404 });

        const priorResult = await client.query(
            'SELECT response_json FROM plinko_drops WHERE user_id = $1 AND request_key = $2',
            [req.appUserId, requestKey]);
        const prior = priorResult.rows[0];
        if (prior) {
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json(responseFromDrop(prior));
        }

        const settings = await readGameSettings(client);
        if (!settings.enabled) throw Object.assign(new Error('Plinko is temporarily closed.'), { status: 503 });
        if (betAmount < settings.minBet || betAmount > settings.maxBet) {
            throw Object.assign(new Error(`Stake must be between ${settings.minBet.toFixed(2)} and ${settings.maxBet.toFixed(2)} ETB.`), { status: 400 });
        }
        const limitsResult = await client.query(
            'SELECT max_bet, max_daily_loss FROM game_control WHERE game_name = $1',
            [GAME_KEY]
        );
        const limits = limitsResult.rows[0];
        let risk = null;
        if (limits && limits.max_bet != null && betAmount > Number(limits.max_bet)) {
            risk = { message: `Maximum ${GAME_KEY} stake is ${Number(limits.max_bet).toFixed(2)} ETB.`, code: 'GAME_RISK_LIMIT' };
        } else if (limits && limits.max_daily_loss != null) {
            const lossResult = await client.query(`SELECT COALESCE(SUM(
                CAST(stake_amount AS REAL) - COALESCE(CAST(actual_win AS REAL), 0)
            ), 0) AS net_loss
            FROM bets
            WHERE user_id = $1 AND game_type = $2 AND CAST(created_at AS DATE) = CURRENT_DATE`,
            [req.appUserId, GAME_KEY]);
            const currentLoss = Math.max(0, Number(lossResult.rows[0] && lossResult.rows[0].net_loss) || 0);
            const dailyLimit = Number(limits.max_daily_loss);
            if (currentLoss + betAmount > dailyLimit) {
                const remaining = Math.max(0, dailyLimit - currentLoss);
                risk = {
                    message: `Daily loss cap reached for ${GAME_KEY}. Remaining stake exposure: ${remaining.toFixed(2)} ETB.`,
                    code: 'GAME_RISK_LIMIT'
                };
            }
        }
        if (risk) throw Object.assign(new Error(risk.message), { status: 409, code: risk.code });

        const wallet = await chargeGameStake(client, req.appUserId, betAmount);

        const outcome = createPath();
        const baseMultiplier = MULTIPLIERS[outcome.binIndex];
        const rtpScale = settings.rtp / 100;
        const multiplier = roundMoney(Math.max(0.01,
            (baseMultiplier / BASE_EXPECTED_MULTIPLIER) * rtpScale));
        const payout = roundMoney(betAmount * multiplier);
        const balanceAfterStake = wallet.balance;
        const balanceAfter = roundMoney(balanceAfterStake + payout);

        const balanceUpdate = await client.query(`UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2`, [balanceAfter, req.appUserId]);
        if (!balanceUpdate.rowCount) throw Object.assign(new Error('Your balance changed. Refresh and try again.'), { status: 409 });

        const betStatus = payout > betAmount ? 'won' : payout === betAmount ? 'settled' : 'lost';
        const betResult = await client.query(`INSERT INTO bets
            (user_id, username, game_type, game_name, stake_amount, win_amount, actual_win, status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id`,
        [req.appUserId, user.username || req.appUsername, GAME_KEY, 'Plinko',
            betAmount, payout, payout, betStatus]);

        const betId = betResult.rows[0].id;
        const dropResult = await client.query(`INSERT INTO plinko_drops
            (user_id, request_key, bet_id, bet_amount, payout, multiplier, target_rtp,
             bin_index, path_json, balance_after, response_json)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '') RETURNING id`,
        [req.appUserId, requestKey, betId, betAmount, payout, multiplier, settings.rtp,
            outcome.binIndex, JSON.stringify(outcome.path), balanceAfter]);
        const dropId = dropResult.rows[0].id;

        const response = {
            success: true,
            dropId,
            betId,
            betAmount,
            payout,
            multiplier,
            binIndex: outcome.binIndex,
            path: outcome.path,
            balance: balanceAfter,
            bonusBalance: wallet.bonusBalance,
            targetRtp: settings.rtp
        };
        await client.query('UPDATE plinko_drops SET response_json = $1 WHERE id = $2',
            [JSON.stringify(response), dropId]);
        await client.query(`INSERT INTO plinko_ledger
            (drop_id, user_id, amount, balance_after, kind)
            VALUES ($1, $2, $3, $4, 'stake')`,
        [dropId, req.appUserId, -betAmount, balanceAfterStake]);
        if (payout > 0) {
            await client.query(`INSERT INTO plinko_ledger
                (drop_id, user_id, amount, balance_after, kind)
                VALUES ($1, $2, $3, $4, 'payout')`,
            [dropId, req.appUserId, payout, balanceAfter]);
        }
        await client.query('COMMIT');
        transactionStarted = false;
        res.json(response);
    } catch (error) {
        if (transactionStarted && client) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) {
                console.error('Could not roll back Plinko drop:', rollbackError.message);
            }
        }
        if (error.status) {
            const body = { success: false, message: error.message, error: error.code || null };
            if (Number.isFinite(error.balance)) body.balance = error.balance;
            return res.status(error.status).json(body);
        }
        console.error('Plinko drop failed:', error.message);
        res.status(500).json({ success: false, message: 'Could not settle this drop. No bet was accepted.' });
    } finally {
        if (client) client.release();
    }
});

module.exports = router;
