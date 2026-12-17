const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const authToken = require('./auth-token');
const router = express.Router();
router.use(cors());
router.use(express.json());

// Ensure tables exist
async function initTables() {
    const DDL = `
        CREATE TABLE IF NOT EXISTS promo_codes (
            id BIGSERIAL PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            title TEXT NOT NULL,
            description TEXT,
            icon TEXT,
            reward_type TEXT NOT NULL DEFAULT 'coins',
            reward_amount REAL NOT NULL DEFAULT 0,
            min_bet TEXT DEFAULT 'Any',
            status TEXT DEFAULT 'active',
            expires_at TEXT NOT NULL,
            claimed_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS promo_code_claims (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            promo_id BIGINT NOT NULL,
            code TEXT,
            claimed_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_promo_code ON promo_codes(code);
        CREATE INDEX IF NOT EXISTS idx_promo_code_status ON promo_codes(status);
        CREATE INDEX IF NOT EXISTS idx_promo_claims_user ON promo_code_claims(user_id);
        CREATE TABLE IF NOT EXISTS promo_code_wallet_ledger (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            promo_id BIGINT NOT NULL,
            reward_type TEXT NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `;

    try {
        await pool.query(DDL);
        await pool.query("UPDATE promo_codes SET reward_type = 'try_again', reward_amount = 0 WHERE reward_type IN ('tickets', 'spins')");
        await seedPromoCodes();
        console.log('Promo Code tables initialized');
    } catch (error) {
        console.error('Promo Code initialization failed:', error.message);
        throw error;
    }
}

async function seedPromoCodes() {
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const codes = [
        ['WELCOME100', 'Welcome Bonus', 'Get 100 bonus coins just for signing up!', '🎁', 'coins', 100, 'Any', 'active', nextWeek.toISOString(), null],
        ['BINGO2024', 'Bingo Bonus', 'Try again for a bonus on your next Bingo game.', '🎱', 'try_again', 0, '10 ETB', 'active', nextWeek.toISOString(), null],
        ['SPIN500', 'Spin Win Bonus', 'Try again on Spin & Win!', '🎰', 'try_again', 0, '20 ETB', 'active', tomorrow.toISOString(), null],
        ['LUCKY777', 'Lucky Jackpot', 'Lucky draw entry + 500 bonus coins.', '🍀', 'coins', 500, '50 ETB', 'active', nextWeek.toISOString(), null],
        ['FREEBINGO', 'Bingo Bonus', 'Try again for a bonus in your next game.', '🎁', 'try_again', 0, 'Any', 'active', tomorrow.toISOString(), null],
        ['WEEKENDER', 'Weekend Special', 'Special weekend rewards! Extra coins.', '🎪', 'coins', 300, 'Any', 'active', nextWeek.toISOString(), null]
    ];

    const sql = `
        INSERT INTO promo_codes (code, title, description, icon, reward_type, reward_amount, min_bet, status, expires_at, claimed_at, created_at)
        VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::double precision,
                $7::text, $8::text, $9::timestamptz, $10::timestamptz, CURRENT_TIMESTAMP)
        ON CONFLICT DO NOTHING
    `;
    for (const code of codes) await pool.query(sql, code);
}

const tablesReady = initTables();

router.use((req, res, next) => {
    tablesReady.then(next).catch(error => {
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Promo code service is unavailable' });
        }
    });
});

function requireAppUser(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to redeem promo codes' });
        }
        req.appUserId = userId;
        next();
    });
}

// GET /api/promo-codes - List all active codes
router.get('/', async (req, res) => {
    const today = new Date().toISOString();
    try {
        const result = await pool.query(`SELECT * FROM promo_codes
            WHERE status = 'active' AND expires_at > $1::timestamptz ORDER BY created_at DESC`, [today]);
        return res.json({ success: true, data: result.rows, count: result.rows.length });
    } catch (error) {
        console.error('Could not load promo codes:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load promo codes' });
    }
});

router.get('/claims', requireAppUser, async (req, res) => {
    try {
    const result = await pool.query(
        `SELECT claim.promo_id AS id, claim.promo_id, claim.code, claim.claimed_at,
                promo.title, promo.description, promo.icon, promo.reward_type,
                promo.reward_amount, promo.min_bet, promo.expires_at
         FROM promo_code_claims AS claim
         INNER JOIN promo_codes AS promo ON promo.id = claim.promo_id
         WHERE claim.user_id = $1::bigint
         ORDER BY claim.claimed_at DESC`,
        [req.appUserId]);
        return res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Could not load promo-code claims:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load promo-code history' });
    }
});

// GET /api/promo-codes/lookup?code=XXX - Lookup a specific code
router.get('/lookup', async (req, res) => {
    const { code } = req.query;
    
    if (!code) {
        return res.status(400).json({ success: false, message: 'Code parameter required' });
    }
    
    const today = new Date().toISOString();
    try {
        const result = await pool.query(`SELECT * FROM promo_codes
            WHERE code = $1::text AND status = 'active' AND expires_at > $2::timestamptz`,
        [String(code).toUpperCase(), today]);
        const row = result.rows[0];
        if (!row) return res.json({ success: false, message: 'Code not found or expired' });
        return res.json({ success: true, data: row });
    } catch (error) {
        console.error('Could not look up promo code:', error.message);
        return res.status(500).json({ success: false, message: 'Could not look up promo code' });
    }
});

// POST /api/promo-codes/claim - Claim a promo code
router.post('/claim', requireAppUser, async (req, res) => {
    const code = String(req.body && req.body.code || '').trim().toUpperCase();
    const userId = req.appUserId;

    if (!/^[A-Z0-9-]{3,32}$/.test(code)) {
        return res.status(400).json({ success: false, message: 'Enter a valid promo code' });
    }

    const failure = (status, message) => Object.assign(new Error(message), { status });
    const walletColumns = {
        balance: 'balance',
        bonus: 'bonus_balance',
        coins: 'coins',
        try_again: null
    };

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const promoResult = await client.query(
            `SELECT * FROM promo_codes
             WHERE code = $1 AND LOWER(TRIM(COALESCE(status, ''))) = 'active'
               AND expires_at > $2
             FOR UPDATE`,
            [code, new Date().toISOString()]
        );
        const promo = promoResult.rows[0];
        if (!promo) throw failure(404, 'Promo code was not found or has expired');

        const rewardType = String(promo.reward_type || '').toLowerCase();
        const walletColumn = walletColumns[rewardType];
        const amount = rewardType === 'try_again' ? 0 : Number(promo.reward_amount);
        if (!Object.prototype.hasOwnProperty.call(walletColumns, rewardType) || !Number.isFinite(amount) || amount < 0) {
            throw failure(400, 'This promo code has an invalid wallet configuration');
        }

        const userResult = await client.query(
            `SELECT id, ${walletColumn || 'balance'} AS wallet_balance FROM users WHERE id = $1 FOR UPDATE`,
            [userId]
        );
        const user = userResult.rows[0];
        if (!user) throw failure(404, 'Player account was not found');
        const existingResult = await client.query(
            'SELECT 1 FROM promo_code_claims WHERE promo_id = $1 AND user_id = $2',
            [promo.id, userId]
        );
        const existing = existingResult.rows[0];
        if (existing) throw failure(409, 'This promo code has already been redeemed');

        const claimedAt = new Date().toISOString();
        const walletBefore = Number(user.wallet_balance) || 0;
        const walletAfter = walletBefore + (walletColumn ? amount : 0);
        if (walletColumn) {
            await client.query(
                `UPDATE users
                 SET ${walletColumn} = COALESCE(${walletColumn}, 0) + $1,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2`,
                [amount, userId]
            );
        }
        await client.query(
            'INSERT INTO promo_code_claims (user_id, promo_id, code, claimed_at) VALUES ($1, $2, $3, $4)',
            [userId, promo.id, code, claimedAt]
        );
        await client.query(
            'UPDATE promo_codes SET claimed_at = $1 WHERE id = $2',
            [claimedAt, promo.id]
        );
        await client.query(
            `INSERT INTO promo_code_wallet_ledger
             (user_id, promo_id, reward_type, amount, wallet_before, wallet_after)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [userId, promo.id, promo.reward_type, amount, walletBefore, walletAfter]
        );
        const balancesResult = await client.query(
            'SELECT balance, bonus_balance, coins, tickets, spins FROM users WHERE id = $1',
            [userId]
        );
        const balances = balancesResult.rows[0];
        await client.query('COMMIT');
        transactionStarted = false;
        return res.json({
            success: true,
            message: rewardType === 'try_again' ? 'Promo code redeemed: try again next time' : 'Promo code redeemed and credited successfully',
            promo: { ...promo, status: 'claimed', claimed_at: claimedAt },
            credited: { type: promo.reward_type, amount },
            balances
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back promo-code claim:', rollbackError.message);
            }
        }
        if (!error.status) console.error('Promo-code claim failed:', error.message);
        return res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : 'Could not redeem the promo code'
        });
    } finally {
        if (client) client.release();
    }
});

module.exports = router;
