const crypto = require('crypto');
const express = require('express');
const { pool } = require('../database/db');
const authToken = require('./auth-token');
const { chargeGameStake } = require('./game-wallet');

const router = express.Router();
const GAME_KEY = 'slot-machine-casino';
const GAME_TYPE = GAME_KEY;
const DEFAULT_MIN_BET = 1;
const DEFAULT_MAX_BET = 5000;
const PAYOUT_TIERS = [
    { multiplier: 0.5, weight: 40, symbol: '🍒', count: 2 },
    { multiplier: 1, weight: 30, symbol: '🍊', count: 3 },
    { multiplier: 2, weight: 18, symbol: '🔔', count: 3 },
    { multiplier: 5, weight: 8, symbol: '👑', count: 4 },
    { multiplier: 10, weight: 3, symbol: '💎', count: 4 },
    { multiplier: 25, weight: 1, symbol: '7️⃣', count: 5 }
];
const TOTAL_TIER_WEIGHT = PAYOUT_TIERS.reduce((total, tier) => total + tier.weight, 0);
const CONDITIONAL_WIN_MULTIPLIER = PAYOUT_TIERS.reduce(
    (total, tier) => total + tier.multiplier * tier.weight / TOTAL_TIER_WEIGHT,
    0
);
const LOSING_SYMBOLS = ['🍋', '🍇', '🍊', '🍒', '🔔', '⭐', '🍉', '🍀'];
const REEL_COUNT = 5;
const ROW_COUNT = 3;
let tablesReady;

router.use(express.json({ limit: '16kb' }));

async function ensureGameControlVisibilityColumn(client) {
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
        CREATE INDEX IF NOT EXISTS idx_slot_machine_bets_user_date
            ON bets(user_id, game_type, created_at);
        CREATE TABLE IF NOT EXISTS slot_machine_spins (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            request_key TEXT NOT NULL,
            bet_id BIGINT NOT NULL,
            bet_amount REAL NOT NULL,
            payout REAL NOT NULL,
            multiplier REAL NOT NULL,
            target_rtp REAL NOT NULL,
            symbols_json TEXT NOT NULL,
            balance_after REAL NOT NULL,
            response_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, request_key)
        );
        CREATE INDEX IF NOT EXISTS idx_slot_machine_spins_user_date
            ON slot_machine_spins(user_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS slot_machine_ledger (
            id BIGSERIAL PRIMARY KEY,
            spin_id BIGINT NOT NULL,
            user_id BIGINT NOT NULL,
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            kind TEXT NOT NULL CHECK(kind IN ('stake', 'payout')),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);
    await ensureGameControlVisibilityColumn(pool);
}

tablesReady = initializeTables().then(() => true).catch(error => {
    console.error('Slot Machine Casino tables initialization failed:', error.message);
    return false;
});

router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (!ready) return res.status(503).json({ success: false, message: 'Slot Machine Casino is unavailable.' });
        next();
    });
});

function requireAppUser(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = Number(claims && claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 ||
            !claims || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to play Slot Machine.' });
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

function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function randomSymbol(excluded = []) {
    const choices = LOSING_SYMBOLS.filter(symbol => !excluded.includes(symbol));
    return choices[crypto.randomInt(choices.length)];
}

function createReelGrid(tier) {
    const grid = Array.from({ length: ROW_COUNT }, () =>
        Array.from({ length: REEL_COUNT }, () => randomSymbol()));
    if (!tier) {
        const center = grid[1];
        for (let column = 1; column < REEL_COUNT; column += 1) {
            if (center[column] === center[column - 1]) {
                center[column] = randomSymbol([center[column - 1]]);
            }
        }
        return grid.flat();
    }

    const center = grid[1];
    for (let column = 0; column < tier.count; column += 1) {
        center[column] = tier.symbol;
    }
    for (let column = tier.count; column < REEL_COUNT; column += 1) {
        center[column] = randomSymbol([tier.symbol]);
    }
    return grid.flat();
}

function chooseOutcome(rtp, betAmount) {
    const winProbability = (rtp / 100) / CONDITIONAL_WIN_MULTIPLIER;
    if (crypto.randomInt(1000000000) / 1000000000 >= winProbability) {
        return { multiplier: 0, payout: 0, symbols: createReelGrid(null), winningCount: 0 };
    }

    let ticket = crypto.randomInt(TOTAL_TIER_WEIGHT);
    const tier = PAYOUT_TIERS.find(candidate => {
        ticket -= candidate.weight;
        return ticket < 0;
    }) || PAYOUT_TIERS[0];
    return {
        multiplier: tier.multiplier,
        payout: roundMoney(betAmount * tier.multiplier),
        symbols: createReelGrid(tier),
        winningCount: tier.count
    };
}

function responseFromSpin(row) {
    try {
        return JSON.parse(row.response_json);
    } catch (error) {
        throw new Error('Stored spin result could not be read.');
    }
}

router.get('/config', requireAppUser, async (req, res) => {
    try {
        const settings = await readGameSettings(pool);
        res.json({ success: true, settings });
    } catch (error) {
        console.error('Could not load Slot Machine Casino settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load slot machine settings.' });
    }
});

router.get('/wallet', requireAppUser, async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT balance FROM users WHERE id = $1', [req.appUserId]);
        const user = rows[0];
        if (!user) return res.status(404).json({ success: false, message: 'Player account was not found.' });
        res.json({ success: true, balance: Number(user.balance) || 0 });
    } catch (error) {
        console.error('Could not load Slot Machine Casino wallet:', error.message);
        res.status(500).json({ success: false, message: 'Could not load your balance.' });
    }
});

router.get('/history', requireAppUser, async (req, res) => {
    try {
        const [historyResult, totalResult] = await Promise.all([
            pool.query(`SELECT bet_amount, payout, multiplier, symbols_json, created_at
                FROM slot_machine_spins WHERE user_id = $1
                ORDER BY id DESC LIMIT 20`, [req.appUserId]),
            pool.query('SELECT COUNT(*) AS total FROM slot_machine_spins WHERE user_id = $1', [req.appUserId])
        ]);
        const history = historyResult.rows;
        const total = totalResult.rows[0];
        res.json({
            success: true,
            totalSpins: Number(total && total.total) || 0,
            history: history.map(spin => ({
                bet_amount: Number(spin.bet_amount),
                payout: Number(spin.payout),
                multiplier: Number(spin.multiplier),
                symbols: JSON.parse(spin.symbols_json),
                created_at: spin.created_at
            }))
        });
    } catch (error) {
        console.error('Could not load Slot Machine Casino history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load your spin history.' });
    }
});

router.post('/spin', requireAppUser, async (req, res) => {
    const betAmount = roundMoney(Number(req.body && req.body.betAmount));
    const requestKey = String(req.body && req.body.requestKey || '');
    if (!Number.isFinite(betAmount) || betAmount <= 0 || betAmount > 1000000000) {
        return res.status(400).json({ success: false, message: 'Enter a valid stake amount.' });
    }
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestKey)) {
        return res.status(400).json({ success: false, message: 'A valid spin request key is required.' });
    }

    let client;
    let transactionStarted = false;
    try {
        const existingResult = await pool.query(
            'SELECT response_json FROM slot_machine_spins WHERE user_id = $1 AND request_key = $2',
            [req.appUserId, requestKey]
        );
        const existing = existingResult.rows[0];
        if (existing) return res.json(responseFromSpin(existing));

        const initialSettings = await readGameSettings(pool);
        if (!initialSettings.enabled) {
            return res.status(503).json({ success: false, message: 'Slot Machine is temporarily closed.' });
        }
        if (betAmount < initialSettings.minBet || betAmount > initialSettings.maxBet) {
            return res.status(400).json({
                success: false,
                message: `Stake must be between ${initialSettings.minBet.toFixed(2)} and ${initialSettings.maxBet.toFixed(2)} ETB.`
            });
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
            'SELECT response_json FROM slot_machine_spins WHERE user_id = $1 AND request_key = $2',
            [req.appUserId, requestKey]);
        const priorSpin = priorResult.rows[0];
        if (priorSpin) {
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json(responseFromSpin(priorSpin));
        }

        const settings = await readGameSettings(client);
        if (!settings.enabled) throw Object.assign(new Error('Slot Machine is temporarily closed.'), { status: 503 });
        if (betAmount < settings.minBet || betAmount > settings.maxBet) {
            throw Object.assign(new Error(
                `Stake must be between ${settings.minBet.toFixed(2)} and ${settings.maxBet.toFixed(2)} ETB.`
            ), { status: 400 });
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
            [req.appUserId, GAME_TYPE]);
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

        const outcome = chooseOutcome(settings.rtp, betAmount);
        const balanceAfterStake = wallet.balance;
        const balanceAfter = roundMoney(balanceAfterStake + outcome.payout);
        const balanceUpdate = await client.query(`UPDATE users
            SET balance = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2`, [balanceAfter, req.appUserId]);
        if (!balanceUpdate.rowCount) {
            throw Object.assign(new Error('Your balance changed. Refresh and try again.'), { status: 409 });
        }

        const betStatus = outcome.payout > betAmount
            ? 'won'
            : outcome.payout === betAmount ? 'settled' : 'lost';
        const betResult = await client.query(`INSERT INTO bets
            (user_id, username, game_type, game_name, stake_amount, win_amount, actual_win, status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id`,
        [req.appUserId, user.username || req.appUsername, GAME_TYPE, 'Slot Machine Casino',
            betAmount, outcome.payout, outcome.payout, betStatus]);

        const betId = betResult.rows[0].id;
        const spinResult = await client.query(`INSERT INTO slot_machine_spins
            (user_id, request_key, bet_id, bet_amount, payout, multiplier, target_rtp,
             symbols_json, balance_after, response_json)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '') RETURNING id`,
        [req.appUserId, requestKey, betId, betAmount, outcome.payout, outcome.multiplier,
            settings.rtp, JSON.stringify(outcome.symbols), balanceAfter]);
        const spinId = spinResult.rows[0].id;

        const response = {
            success: true,
            spinId,
            betId,
            betAmount,
            payout: outcome.payout,
            multiplier: outcome.multiplier,
            symbols: outcome.symbols,
            winningCount: outcome.winningCount,
            balance: balanceAfter,
            bonusBalance: wallet.bonusBalance,
            targetRtp: settings.rtp
        };
        await client.query('UPDATE slot_machine_spins SET response_json = $1 WHERE id = $2',
            [JSON.stringify(response), spinId]);
        await client.query(`INSERT INTO slot_machine_ledger
            (spin_id, user_id, amount, balance_after, kind)
            VALUES ($1, $2, $3, $4, 'stake')`,
        [spinId, req.appUserId, -betAmount, balanceAfterStake]);
        if (outcome.payout > 0) {
            await client.query(`INSERT INTO slot_machine_ledger
                (spin_id, user_id, amount, balance_after, kind)
                VALUES ($1, $2, $3, $4, 'payout')`,
            [spinId, req.appUserId, outcome.payout, balanceAfter]);
        }

        await client.query('COMMIT');
        transactionStarted = false;
        res.json(response);
    } catch (error) {
        if (transactionStarted && client) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) {
                console.error('Could not roll back Slot Machine Casino spin:', rollbackError.message);
            }
        }
        if (error.code === '23505' && /request_key/i.test(error.message)) {
            try {
                const priorResult = await client.query(
                    'SELECT response_json FROM slot_machine_spins WHERE user_id = $1 AND request_key = $2',
                    [req.appUserId, requestKey]);
                const prior = priorResult.rows[0];
                if (prior) return res.json(responseFromSpin(prior));
            } catch (lookupError) {
                console.error('Could not recover a repeated Slot Machine Casino spin:', lookupError.message);
            }
            return res.status(409).json({ success: false, message: 'This spin request could not be safely repeated.' });
        }
        if (error.status) {
            const body = { success: false, message: error.message, error: error.code || null };
            if (Number.isFinite(error.balance)) body.balance = error.balance;
            return res.status(error.status).json(body);
        }
        console.error('Slot Machine Casino spin failed:', error.message);
        res.status(500).json({ success: false, message: 'Could not settle this spin. No bet was accepted.' });
    } finally {
        if (client) client.release();
    }
});

module.exports = router;
