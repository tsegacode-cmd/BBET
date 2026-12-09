const crypto = require('crypto');
const express = require('express');
const { pool } = require('../database/db');
const authToken = require('./auth-token');

const router = express.Router();
const READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);
const WALLET_COLUMNS = {
    balance: 'balance',
    bonus: 'bonus_balance',
    coins: 'coins',
    try_again: null
};
const TRIGGER_LABELS = {
    play: 'Playing games',
    win: 'Winning games',
    deposit: 'Completed deposits',
    gift: 'Claiming gifts'
};

const DEFAULT_SETTINGS = {
    enabled: false,
    gameType: 'slots',
    triggers: {
        play: { enabled: true, threshold: 100, spins: 1 },
        win: { enabled: false, threshold: 100, spins: 1 },
        deposit: { enabled: false, threshold: 50, spins: 1 },
        gift: { enabled: false, threshold: 1, spins: 1 }
    },
    segments: [
        { label: '10 COINS', weight: 25, rewards: [{ type: 'coins', amount: 10 }] },
        { label: 'TRY AGAIN', weight: 18, rewards: [{ type: 'try_again', amount: 0 }] },
        { label: '2 BONUS', weight: 15, rewards: [{ type: 'bonus', amount: 2 }] },
        { label: 'TRY AGAIN', weight: 12, rewards: [{ type: 'try_again', amount: 0 }] },
        { label: '1 ETB', weight: 10, rewards: [{ type: 'balance', amount: 1 }] },
        { label: '25 COINS', weight: 9, rewards: [{ type: 'coins', amount: 25 }] },
        { label: 'TRY AGAIN', weight: 7, rewards: [{ type: 'try_again', amount: 0 }] },
        { label: '5 ETB', weight: 4, rewards: [{ type: 'balance', amount: 5 }] }
    ]
};

function run(db, sql, params = []) {
    return db.query(sql, params).then(result => ({
        changes: result.rowCount,
        rows: result.rows
    }));
}

function get(db, sql, params = []) {
    return db.query(sql, params).then(result => result.rows[0]);
}

async function initTables() {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS free_spin_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                settings_json TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS free_spin_balances (
                user_id BIGINT PRIMARY KEY,
                available INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS free_spin_progress (
                user_id BIGINT NOT NULL,
                trigger_key TEXT NOT NULL,
                last_total REAL NOT NULL DEFAULT 0,
                remainder REAL NOT NULL DEFAULT 0,
                config_signature TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, trigger_key)
            );
            CREATE TABLE IF NOT EXISTS free_spin_ledger (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                kind TEXT NOT NULL,
                trigger_key TEXT,
                request_key TEXT,
                segment_label TEXT,
                reward_type TEXT NOT NULL,
                amount REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_free_spin_ledger_user
                ON free_spin_ledger(user_id, created_at);
            CREATE TABLE IF NOT EXISTS free_spin_requests (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                request_key TEXT NOT NULL,
                result_json TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(user_id, request_key)
            );
        `);
        await pool.query(
            'INSERT INTO free_spin_settings (id, settings_json) VALUES (1, $1) ON CONFLICT DO NOTHING',
            [JSON.stringify(DEFAULT_SETTINGS)]
        );
}

const tablesReady = initTables();

router.use(express.json({ limit: '64kb' }));
router.use((req, res, next) => {
    tablesReady.then(next).catch(error => {
        console.error('Free Spin tables initialization failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Free Spin service is unavailable' });
    });
});

function requireRootAdmin(write = false) {
    return (req, res, next) => {
        const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
            .find(part => part.startsWith('root_admin_session='));
        if (!cookie) return res.status(401).json({ success: false, message: 'Admin sign-in required' });

        let token;
        try {
            token = decodeURIComponent(cookie.slice('root_admin_session='.length));
        } catch (error) {
            return res.status(401).json({ success: false, message: 'Invalid admin session' });
        }

        authToken.verify(token, (claims, error) => {
            const roles = write ? WRITE_ROLES : READ_ROLES;
            if (error || !claims || claims.scope !== 'root-admin' || !roles.has(claims.role)) {
                return res.status(error ? 401 : 403).json({
                    success: false,
                    message: error || (write ? 'You do not have permission to manage Free Spin' : 'Admin sign-in required')
                });
            }
            next();
        });
    };
}

function requireAppUser(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = Number(claims && claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 || !claims || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to use Free Spin' });
        }
        req.appUserId = userId;
        next();
    });
}

function normalizeSettings(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Free Spin settings are required' };
    if (typeof input.enabled !== 'boolean') return { error: 'Choose whether Free Spin is enabled' };
    if (!['wheel', 'slots'].includes(input.gameType)) return { error: 'Choose the wheel or slot-machine game style' };
    if (!input.triggers || typeof input.triggers !== 'object' || Array.isArray(input.triggers)) {
        return { error: 'Free Spin activity rules are required' };
    }

    const triggers = {};
    for (const key of Object.keys(TRIGGER_LABELS)) {
        const rule = input.triggers[key];
        if (!rule || typeof rule.enabled !== 'boolean') return { error: `Configure the ${TRIGGER_LABELS[key]} rule` };
        const threshold = Number(rule.threshold);
        const spins = Number(rule.spins);
        if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1000000000) {
            return { error: `${TRIGGER_LABELS[key]} threshold must be greater than zero` };
        }
        if (key === 'gift' && !Number.isInteger(threshold)) {
            return { error: 'Gift claim threshold must be a whole number' };
        }
        if (!Number.isInteger(spins) || spins < 1 || spins > 100) {
            return { error: `${TRIGGER_LABELS[key]} must award between 1 and 100 spins per threshold` };
        }
        triggers[key] = { enabled: rule.enabled, threshold, spins };
    }
    if (input.enabled && !Object.values(triggers).some(rule => rule.enabled)) {
        return { error: 'Enable at least one activity rule before activating Free Spin' };
    }

    if (!Array.isArray(input.segments) || input.segments.length < 2 || input.segments.length > 16) {
        return { error: 'Configure between 2 and 16 wheel segments' };
    }
    const segments = [];
    for (const [index, raw] of input.segments.entries()) {
        const label = String(raw && raw.label || '').trim().slice(0, 40);
        const weight = Number(raw && raw.weight);
        if (!label) return { error: `Segment ${index + 1} needs a label` };
        if (!Number.isInteger(weight) || weight < 1 || weight > 100000) {
            return { error: `Segment ${index + 1} weight must be a whole number from 1 to 100,000` };
        }
        if (!Array.isArray(raw.rewards) || raw.rewards.length < 1 || raw.rewards.length > 5) {
            return { error: `Segment ${index + 1} must have 1 to 5 rewards` };
        }
        const rewards = [];
        for (const reward of raw.rewards) {
            const type = String(reward && reward.type || '').trim().toLowerCase();
            const amount = Number(reward && reward.amount);
            if (!Object.prototype.hasOwnProperty.call(WALLET_COLUMNS, type)) {
                return { error: `Segment ${index + 1} has an invalid reward type` };
            }
            if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
                return { error: `Segment ${index + 1} reward amount must be from 0 to 1,000,000` };
            }
            rewards.push({ type, amount: type === 'try_again' ? 0 : Math.round(amount * 100) / 100 });
        }
        segments.push({ label, weight, rewards });
    }
    return { settings: { enabled: input.enabled, gameType: input.gameType, triggers, segments } };
}

async function loadSettings(db) {
    const row = await get(db, 'SELECT settings_json FROM free_spin_settings WHERE id = 1');
    if (!row) throw new Error('Free Spin settings are missing');
    try {
        const settings = JSON.parse(row.settings_json);
        let migrated = false;
        if (Array.isArray(settings.segments)) {
            settings.segments = settings.segments.map(segment => {
                if (!Array.isArray(segment.rewards)) return segment;
                let changed = false;
                const rewards = segment.rewards.map(reward => {
                    if (['balance', 'bonus', 'coins'].includes(String(reward.type || '').toLowerCase())) {
                        return reward;
                    }
                    if (String(reward.type || '').toLowerCase() === 'try_again' && Number(reward.amount) === 0) return reward;
                    changed = true;
                    return { type: 'try_again', amount: 0 };
                });
                if (changed) {
                    migrated = true;
                    const label = String(segment.label || '');
                    return {
                        ...segment,
                        label: /ticket|spin/i.test(label) ? 'TRY AGAIN' : label,
                        rewards
                    };
                }
                return segment;
            });
        }
        if (migrated) {
            await run(db, 'UPDATE free_spin_settings SET settings_json = $1, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                [JSON.stringify(settings)]);
        }
        return settings;
    } catch (error) {
        throw new Error('Free Spin settings could not be read');
    }
}

async function hasTable(db, tableName) {
    return Boolean(await get(
        db,
        "SELECT 1 AS found FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1",
        [tableName]
    ));
}

async function getActivityTotals(db, userId, trackingStartedAt) {
    const totals = { play: 0, win: 0, deposit: 0, gift: 0 };
    const activityStart = trackingStartedAt || '1970-01-01T00:00:00.000Z';
    if (await hasTable(db, 'bets')) {
        const bets = await get(db, `SELECT
            COALESCE(SUM(GREATEST(COALESCE(stake_amount, 0), 0)), 0) AS played,
            COALESCE(SUM(GREATEST(COALESCE(actual_win, 0), 0)), 0) AS won
            FROM bets WHERE user_id = $1 AND CAST(created_at AS TIMESTAMPTZ) >= CAST($2 AS TIMESTAMPTZ)`, [userId, activityStart]);
        totals.play = Number(bets && bets.played) || 0;
        totals.win = Number(bets && bets.won) || 0;
    }
    if (await hasTable(db, 'transactions')) {
        const deposit = await get(db, `SELECT COALESCE(SUM(amount), 0) AS total
            FROM transactions
            WHERE user_id = $1 AND status = 'completed'
              AND LOWER(TRIM(transaction_type)) = 'deposit' AND amount > 0
              AND CAST(created_at AS TIMESTAMPTZ) >= CAST($2 AS TIMESTAMPTZ)`, [userId, activityStart]);
        totals.deposit = Number(deposit && deposit.total) || 0;
    }
    const giftTables = ['free_gift_claims', 'daily_gift_claims', 'promo_code_claims', 'bingo_bonus_claims'];
    for (const tableName of giftTables) {
        if (!await hasTable(db, tableName)) continue;
        const count = await get(db, `SELECT COUNT(*) AS total FROM ${tableName}
            WHERE user_id = $1 AND CAST(claimed_at AS TIMESTAMPTZ) >= CAST($2 AS TIMESTAMPTZ)`, [userId, activityStart]);
        totals.gift += Number(count && count.total) || 0;
    }
    return totals;
}

async function syncPlayerProgress(db, userId, settings) {
    const totals = await getActivityTotals(db, userId, settings.trackingStartedAt);
    await run(db, `INSERT INTO free_spin_balances (user_id, available) VALUES ($1, 0) ON CONFLICT DO NOTHING`, [userId]);
    const remainders = {};
    for (const [key, rule] of Object.entries(settings.triggers)) {
        const signature = JSON.stringify([settings.enabled, settings.trackingStartedAt, rule.enabled, rule.threshold, rule.spins]);
        const total = Number(totals[key]) || 0;
        let saved = await get(db,
            'SELECT last_total, remainder, config_signature FROM free_spin_progress WHERE user_id = $1 AND trigger_key = $2',
            [userId, key]
        );
        const previousSignature = saved ? JSON.parse(saved.config_signature) : null;
        const trackingRestarted = Boolean(saved && previousSignature[1] !== settings.trackingStartedAt);
        if (!saved || saved.config_signature !== signature || !settings.enabled || !rule.enabled) {
            const baseline = settings.enabled && rule.enabled && (!saved || trackingRestarted) ? 0 : total;
            await run(db, `INSERT INTO free_spin_progress
                    (user_id, trigger_key, last_total, remainder, config_signature, updated_at)
                VALUES ($1, $2, $3, 0, $4, CURRENT_TIMESTAMP)
                ON CONFLICT(user_id, trigger_key) DO UPDATE SET
                    last_total = excluded.last_total,
                    remainder = 0,
                    config_signature = excluded.config_signature,
                    updated_at = CURRENT_TIMESTAMP`,
            [userId, key, baseline, signature]);
            if (!settings.enabled || !rule.enabled || (saved && !trackingRestarted)) {
                remainders[key] = 0;
                continue;
            }
            saved = { last_total: baseline, remainder: 0, config_signature: signature };
        }

        const difference = Math.max(0, total - Number(saved.last_total || 0));
        const combined = Number(saved.remainder || 0) + difference;
        const milestones = Math.floor((combined + 1e-8) / rule.threshold);
        const remainder = Math.max(0, combined - milestones * rule.threshold);
        if (milestones > 0) {
            const awarded = milestones * rule.spins;
            if (!Number.isSafeInteger(awarded)) throw new Error('Free Spin award exceeded its safe limit');
            await run(db, `UPDATE free_spin_balances
                SET available = available + $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`,
            [awarded, userId]);
            await run(db, `INSERT INTO free_spin_ledger
                (user_id, kind, trigger_key, reward_type, amount)
                VALUES ($1, 'earned', $2, 'free_spins', $3)`, [userId, key, awarded]);
        }
        await run(db, `UPDATE free_spin_progress
            SET last_total = $1, remainder = $2, updated_at = CURRENT_TIMESTAMP
            WHERE user_id = $3 AND trigger_key = $4`,
        [total, remainder, userId, key]);
        remainders[key] = remainder;
    }
    return {
        totals,
        remainders,
        balance: await get(db, 'SELECT available FROM free_spin_balances WHERE user_id = $1', [userId])
    };
}

async function getWallet(db, userId) {
    return get(db, `SELECT balance, bonus_balance, coins, tickets, spins FROM users WHERE id = $1`, [userId]);
}

router.get('/admin/settings', requireRootAdmin(), async (req, res) => {
    const db = pool;
    try {
        const settings = await loadSettings(db);
        res.json({ success: true, settings });
    } catch (error) {
        console.error('Could not load Free Spin settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Free Spin settings' });
    }
});

router.put('/admin/settings', requireRootAdmin(true), async (req, res) => {
    const normalized = normalizeSettings(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    const db = pool;
    try {
        const previous = await loadSettings(db);
        const settings = normalized.settings;
        settings.trackingStartedAt = settings.enabled
            ? (previous.enabled && previous.trackingStartedAt ? previous.trackingStartedAt : new Date().toISOString())
            : null;
        await run(db, `UPDATE free_spin_settings
            SET settings_json = $1, updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
        [JSON.stringify(settings)]);
        res.json({ success: true, settings });
    } catch (error) {
        console.error('Could not save Free Spin settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Free Spin settings' });
    }
});

router.get('/state', requireAppUser, async (req, res) => {
    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const user = await get(client, 'SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.appUserId]);
        if (!user) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'Player account was not found' });
        }
        const settings = await loadSettings(client);
        const progress = await syncPlayerProgress(client, req.appUserId, settings);
        await client.query('COMMIT');
        transactionStarted = false;
        const rules = Object.entries(settings.triggers).map(([key, rule]) => ({
            key,
            label: TRIGGER_LABELS[key],
            enabled: Boolean(rule.enabled && settings.enabled),
            threshold: rule.threshold,
            spins: rule.spins,
            progress: Math.max(0, Number(progress.remainders[key]) || 0),
            remaining: rule.enabled && settings.enabled
                ? Math.max(0, Number((rule.threshold - (Number(progress.remainders[key]) % rule.threshold)).toFixed(2)))
                : 0
        }));
        res.json({
            success: true,
            enabled: settings.enabled,
            gameType: settings.gameType,
            spinsAvailable: Number(progress.balance && progress.balance.available) || 0,
            segments: settings.segments,
            rules
        });
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back player Free Spin state:', rollbackError.message);
            }
        }
        console.error('Could not load player Free Spin state:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Free Spin status' });
    } finally {
        if (client) client.release();
    }
});

router.post('/spin', requireAppUser, async (req, res) => {
    const requestKey = String(req.body && req.body.requestKey || '');
    if (!/^[A-Za-z0-9-]{16,80}$/.test(requestKey)) {
        return res.status(400).json({ success: false, message: 'A valid spin request key is required' });
    }

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const user = await get(client, 'SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.appUserId]);
        if (!user) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'Player account was not found' });
        }
        const previous = await get(client,
            'SELECT result_json FROM free_spin_requests WHERE user_id = $1 AND request_key = $2',
            [req.appUserId, requestKey]
        );
        if (previous) {
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({ success: true, ...JSON.parse(previous.result_json), repeated: true });
        }

        const settings = await loadSettings(client);
        if (!settings.enabled) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.status(403).json({ success: false, message: 'Free Spin is not active right now' });
        }
        await syncPlayerProgress(client, req.appUserId, settings);
        const balance = await get(client,
            'SELECT available FROM free_spin_balances WHERE user_id = $1',
            [req.appUserId]
        );
        if (!balance || Number(balance.available) < 1) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.status(409).json({ success: false, message: 'Complete an active Free Spin requirement to earn a spin' });
        }

        const totalWeight = settings.segments.reduce((sum, segment) => sum + segment.weight, 0);
        const draw = crypto.randomInt(1, totalWeight + 1);
        let weightTotal = 0;
        const segmentIndex = settings.segments.findIndex(segment => {
            weightTotal += segment.weight;
            return draw <= weightTotal;
        });
        const segment = settings.segments[segmentIndex];
        const debit = await run(client, `UPDATE free_spin_balances
            SET available = available - 1, updated_at = CURRENT_TIMESTAMP
            WHERE user_id = $1 AND available > 0`, [req.appUserId]);
        if (debit.changes !== 1) throw new Error('The Free Spin balance changed before the spin settled');

        if (!await getWallet(client, req.appUserId)) throw new Error('Player account was not found');
        for (const reward of segment.rewards) {
            const column = WALLET_COLUMNS[reward.type];
            if (column) {
                await run(client, `UPDATE users
                    SET ${column} = COALESCE(${column}, 0) + $1, updated_at = CURRENT_TIMESTAMP
                    WHERE id = $2`, [reward.amount, req.appUserId]);
            }
            await run(client, `INSERT INTO free_spin_ledger
                (user_id, kind, request_key, segment_label, reward_type, amount)
                VALUES ($1, 'spin', $2, $3, $4, $5)`,
            [req.appUserId, requestKey, segment.label, reward.type, reward.amount]);
        }
        const walletAfter = await getWallet(client, req.appUserId);
        const spinsAfter = await get(client,
            'SELECT available FROM free_spin_balances WHERE user_id = $1',
            [req.appUserId]
        );
        const result = {
            segmentIndex,
            segment: { label: segment.label, rewards: segment.rewards },
            segments: settings.segments,
            gameType: settings.gameType,
            balances: walletAfter,
            spinsAvailable: Number(spinsAfter && spinsAfter.available) || 0
        };
        await run(client, `INSERT INTO free_spin_requests (user_id, request_key, result_json)
            VALUES ($1, $2, $3)`, [req.appUserId, requestKey, JSON.stringify(result)]);
        await client.query('COMMIT');
        transactionStarted = false;
        res.json({ success: true, ...result });
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Free Spin:', rollbackError.message);
            }
        }
        console.error('Could not settle player Free Spin:', error.message);
        res.status(500).json({ success: false, message: 'Could not settle the Free Spin result' });
    } finally {
        if (client) client.release();
    }
});

module.exports = router;
