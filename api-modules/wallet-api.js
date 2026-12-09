const express = require('express');
const { pool } = require('../database/db');
const authToken = require('./auth-token');

const router = express.Router();
const ROOT_FINANCE_ROLES = new Set(['superroot', 'admin', 'finisher']);
const walletColumns = ['balance', 'bonus_balance', 'coins', 'tickets', 'spins'];
let initializationPromise;

router.use(express.json());

function initialize() {
    if (!initializationPromise) {
        initializationPromise = (async () => {
            await pool.query(`CREATE TABLE IF NOT EXISTS wallet_exchange_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                coins_per_etb REAL NOT NULL DEFAULT 1000,
                fee_percent REAL NOT NULL DEFAULT 0,
                bonus_exchange_fee_percent REAL NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`);
            await pool.query(`INSERT INTO wallet_exchange_settings
                (id, coins_per_etb, fee_percent) VALUES (1, 1000, 0) ON CONFLICT DO NOTHING`);
            const settingColumnsResult = await pool.query(`SELECT column_name AS name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'wallet_exchange_settings'`);
            if (!settingColumnsResult.rows.some(column => column.name === 'bonus_exchange_fee_percent')) {
                await pool.query(`ALTER TABLE wallet_exchange_settings
                    ADD COLUMN IF NOT EXISTS bonus_exchange_fee_percent REAL NOT NULL DEFAULT 0`);
            }
            await pool.query(`CREATE TABLE IF NOT EXISTS wallet_exchange_ledger (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                request_key TEXT NOT NULL UNIQUE,
                direction TEXT NOT NULL,
                source_amount REAL NOT NULL,
                gross_etb REAL NOT NULL,
                fee_etb REAL NOT NULL,
                credited_amount REAL NOT NULL,
                coins_per_etb REAL NOT NULL,
                fee_percent REAL NOT NULL,
                source_before REAL NOT NULL,
                source_after REAL NOT NULL,
                destination_before REAL NOT NULL,
                destination_after REAL NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`);
            const columnsResult = await pool.query(`SELECT column_name AS name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users'`);
            const existing = new Set(columnsResult.rows.map(column => column.name));
            if (!existing.has('id')) throw new Error('Users table is not initialized');
            for (const column of walletColumns.slice(1)) {
                if (!existing.has(column)) {
                    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${column} REAL NOT NULL DEFAULT 0`);
                }
            }
        })().catch(error => {
            initializationPromise = null;
            throw error;
        });
    }
    return initializationPromise;
}

function getAppClaims(req, res) {
    const authorization = req.get('authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            const userId = claims && Number(claims.uid);
            if (error || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
                res.status(401).json({ success: false, message: error || 'Sign in to access your wallet' });
                return resolve(null);
            }
            resolve({ userId });
        });
    });
}

function getRootClaims(req, res) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) {
        res.status(401).json({ success: false, message: 'Admin sign-in required' });
        return Promise.resolve(null);
    }
    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        res.status(401).json({ success: false, message: 'Invalid admin session' });
        return Promise.resolve(null);
    }
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            if (error || !claims || claims.scope !== 'root-admin' || !ROOT_FINANCE_ROLES.has(claims.role)) {
                res.status(error ? 401 : 403).json({
                    success: false,
                    message: error || 'You do not have permission to manage wallet exchange settings'
                });
                return resolve(null);
            }
            resolve(claims);
        });
    });
}

function roundMoney(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function withDatabase(res, operation) {
    try {
        await initialize();
        return await operation(pool);
    } catch (error) {
        console.error('Wallet API request failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Wallet request failed' });
        return undefined;
    }
}

router.get('/', async (req, res) => {
    const claims = await getAppClaims(req, res);
    if (!claims) return;
    await withDatabase(res, async database => {
        const userResult = await database.query(
            `SELECT ${walletColumns.join(', ')} FROM users WHERE id = $1`,
            [claims.userId]
        );
        const user = userResult.rows[0];
        if (!user) return res.status(404).json({ success: false, message: 'Player account was not found' });
        const settingsResult = await database.query(`SELECT coins_per_etb, fee_percent, bonus_exchange_fee_percent
            FROM wallet_exchange_settings WHERE id = 1`);
        const settings = settingsResult.rows[0];
        res.json({ success: true, balances: user, exchange: settings });
    });
});

router.get('/settings', async (req, res) => {
    const claims = await getRootClaims(req, res);
    if (!claims) return;
    await withDatabase(res, async database => {
        const settingsResult = await database.query(`SELECT coins_per_etb, fee_percent,
            bonus_exchange_fee_percent, updated_at FROM wallet_exchange_settings WHERE id = 1`);
        const settings = settingsResult.rows[0];
        res.json({ success: true, settings });
    });
});

router.put('/settings', async (req, res) => {
    const claims = await getRootClaims(req, res);
    if (!claims) return;
    const coinsPerEtb = Number(req.body && req.body.coins_per_etb);
    const feePercent = Number(req.body && req.body.fee_percent);
    const bonusExchangeFeePercent = Number(req.body && req.body.bonus_exchange_fee_percent);
    if (!Number.isFinite(coinsPerEtb) || coinsPerEtb <= 0 || coinsPerEtb > 1000000000) {
        return res.status(400).json({ success: false, message: 'Coins per ETB must be greater than 0 and no more than 1,000,000,000' });
    }
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
        return res.status(400).json({ success: false, message: 'Exchange fee must be between 0% and 100%' });
    }
    if (!Number.isFinite(bonusExchangeFeePercent) || bonusExchangeFeePercent < 0 || bonusExchangeFeePercent > 100) {
        return res.status(400).json({ success: false, message: 'Bonus exchange fee must be between 0% and 100%' });
    }
    await withDatabase(res, async database => {
        await database.query(`UPDATE wallet_exchange_settings
            SET coins_per_etb = $1, fee_percent = $2, bonus_exchange_fee_percent = $3,
                updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
        [coinsPerEtb, feePercent, bonusExchangeFeePercent]);
        const settingsResult = await database.query(`SELECT coins_per_etb, fee_percent,
            bonus_exchange_fee_percent, updated_at FROM wallet_exchange_settings WHERE id = 1`);
        const settings = settingsResult.rows[0];
        res.json({ success: true, settings });
    });
});

router.post('/exchange', async (req, res) => {
    const claims = await getAppClaims(req, res);
    if (!claims) return;
    const direction = req.body && req.body.direction;
    const requestKey = String(req.body && req.body.request_key || '');
    const amount = roundMoney(Number(req.body && req.body.amount));
    const routes = {
        coins_to_balance: { source: 'coins', destination: 'balance', coinSource: true, coinDestination: false },
        balance_to_coins: { source: 'balance', destination: 'coins', coinSource: false, coinDestination: true },
        coins_to_bonus: { source: 'coins', destination: 'bonus_balance', coinSource: true, coinDestination: false }
    };
    const conversion = routes[direction];
    if (!conversion) return res.status(400).json({ success: false, message: 'Choose a valid exchange direction' });
    if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ success: false, message: 'Exchange amount must be greater than zero' });
    }
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestKey)) {
        return res.status(400).json({ success: false, message: 'A valid exchange request key is required' });
    }

    await withDatabase(res, async () => {
        const client = await pool.connect();
        let started = false;
        try {
            await client.query('BEGIN');
            started = true;
            const prior = await client.query(
                'SELECT id FROM wallet_exchange_ledger WHERE request_key = $1',
                [requestKey]
            );
            if (prior.rows[0]) {
                await client.query('ROLLBACK');
                started = false;
                return res.status(409).json({ success: false, message: 'This exchange request was already processed' });
            }

            const settingsResult = await client.query(`SELECT coins_per_etb, fee_percent, bonus_exchange_fee_percent
                FROM wallet_exchange_settings WHERE id = 1`);
            const settings = settingsResult.rows[0];
            const userResult = await client.query(
                `SELECT ${walletColumns.join(', ')} FROM users WHERE id = $1 FOR UPDATE`,
                [claims.userId]
            );
            const user = userResult.rows[0];
            if (!user) throw Object.assign(new Error('Player account was not found'), { status: 404 });
            const sourceBefore = Number(user[conversion.source]) || 0;
            const destinationBefore = Number(user[conversion.destination]) || 0;
            if (sourceBefore + 1e-9 < amount) throw Object.assign(new Error(`Insufficient ${conversion.source === 'balance' ? 'ETB' : conversion.source.replace('_', ' ')} balance`), { status: 400 });

            const grossEtb = roundMoney(conversion.coinSource ? amount / settings.coins_per_etb : amount);
            const feePercent = conversion.source === 'bonus_balance'
                ? Number(settings.bonus_exchange_fee_percent)
                : Number(settings.fee_percent);
            const feeEtb = roundMoney(grossEtb * feePercent / 100);
            const creditedEtb = roundMoney(Math.max(0, grossEtb - feeEtb));
            const credited = conversion.coinDestination
                ? roundMoney(creditedEtb * settings.coins_per_etb)
                : creditedEtb;
            if (credited <= 0) throw Object.assign(new Error('The amount is too small after applying the exchange rate and fee'), { status: 400 });

            const sourceAfter = roundMoney(sourceBefore - amount);
            const destinationAfter = roundMoney(destinationBefore + credited);
            await client.query(`UPDATE users SET ${conversion.source} = $1, ${conversion.destination} = $2,
                updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [sourceAfter, destinationAfter, claims.userId]);
            await client.query(`INSERT INTO wallet_exchange_ledger
                (user_id, request_key, direction, source_amount, gross_etb, fee_etb, credited_amount,
                 coins_per_etb, fee_percent, source_before, source_after, destination_before, destination_after)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [claims.userId, requestKey, direction, amount, grossEtb, feeEtb, credited,
                settings.coins_per_etb, feePercent, sourceBefore, sourceAfter, destinationBefore, destinationAfter]);
            const balancesResult = await client.query(
                `SELECT ${walletColumns.join(', ')} FROM users WHERE id = $1`,
                [claims.userId]
            );
            await client.query('COMMIT');
            started = false;
            return res.json({
                success: true,
                direction,
                exchanged: {
                    source_amount: amount,
                    credited_amount: credited,
                    gross_etb: grossEtb,
                    fee_etb: feeEtb,
                    fee_percent: feePercent
                },
                balances: balancesResult.rows[0],
                exchange: settings
            });
        } catch (error) {
            if (started) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Could not roll back wallet exchange:', rollbackError.message);
                }
            }
            if (error.code === '23505') {
                return res.status(409).json({ success: false, message: 'This exchange request was already processed' });
            }
            if (!error.status) console.error('Wallet exchange failed:', error.message);
            return res.status(error.status || 500).json({
                success: false,
                message: error.status ? error.message : 'Could not complete wallet exchange'
            });
        } finally {
            client.release();
        }
    });
});

module.exports = router;
