const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const authToken = require('./auth-token');
const router = express.Router();
router.use(cors());
router.use(express.json());

const rewardWalletColumns = {
    balance: 'balance',
    bonus: 'bonus_balance',
    coins: 'coins',
    try_again: null
};

// Ensure tables exist
function initTables() {
    pool.query(`
        CREATE TABLE IF NOT EXISTS free_gifts (
            id BIGSERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT,
            icon TEXT,
            image_url TEXT,
            reward_type TEXT NOT NULL DEFAULT 'balance',
            reward_amount REAL NOT NULL DEFAULT 0,
            status TEXT DEFAULT 'available',
            expires_at TEXT NOT NULL,
            claimed_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS free_gift_claims (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            gift_id BIGINT NOT NULL,
            claimed_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_free_gift_status ON free_gifts(status);
        CREATE INDEX IF NOT EXISTS idx_free_gift_claims_user ON free_gift_claims(user_id);
        CREATE TABLE IF NOT EXISTS free_gift_wallet_ledger (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            gift_id BIGINT NOT NULL,
            reward_type TEXT NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
    `)
        .then(() => pool.query('ALTER TABLE free_gifts ADD COLUMN IF NOT EXISTS image_url TEXT'))
        .then(async () => {
            const columnResult = await pool.query(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'users'`
            );
            const existingColumns = new Set((columnResult.rows || []).map(column => column.column_name));
            const columnsToAdd = [
                ['bonus_balance', 'REAL NOT NULL DEFAULT 0'],
                ['coins', 'REAL NOT NULL DEFAULT 0'],
                ['tickets', 'REAL NOT NULL DEFAULT 0'],
                ['spins', 'REAL NOT NULL DEFAULT 0']
            ].filter(([name]) => existingColumns.has('id') && !existingColumns.has(name));
            for (const [name, definition] of columnsToAdd) {
                await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
            }
            await pool.query(
                `UPDATE free_gifts
                 SET reward_type = 'try_again', reward_amount = 0
                 WHERE reward_type IN ('tickets', 'spins')`
            );
            console.log('✅ Free Gift tables initialized');
        })
        .catch(error => {
            console.error('⚠️ FreeGift PostgreSQL migration error:', error.message);
        });
}

async function seedFreeGifts() {
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const gifts = [
        ['Welcome Bonus', 'Claim your welcome gift!', '🎁', 'balance', 100, 'available', nextWeek.toISOString(), null],
        ['Daily Login Reward', 'Free coins just for logging in today!', '🎁', 'coins', 50, 'available', tomorrow.toISOString(), null],
        ['Weekend Special', 'Extra bonus for playing this weekend!', '🌟', 'bonus', 200, 'available', nextWeek.toISOString(), null],
        ['Birthday Gift', 'Special birthday surprise!', '🎂', 'balance', 500, 'available', nextWeek.toISOString(), null],
        ['Loyalty Reward', 'Thanks for being a loyal player!', '🏆', 'coins', 1000, 'available', nextWeek.toISOString(), null],
        ['New Game Bonus', 'Claim your lucky number round bonus!', '🎱', 'try_again', 0, 'available', tomorrow.toISOString(), null]
    ];

    await pool.query(`
        UPDATE free_gifts
        SET description = CASE description
            WHEN 'Claim your welcome gift for joining Kasa Games!' THEN 'Claim your welcome gift!'
            WHEN 'Special birthday surprise from Kasa Games!' THEN 'Special birthday surprise!'
            ELSE description
        END
        WHERE description IN (
            'Claim your welcome gift for joining Kasa Games!',
            'Special birthday surprise from Kasa Games!'
        )
    `);
    const countResult = await pool.query('SELECT COUNT(*) AS count FROM free_gifts');
    if (Number(countResult.rows[0].count) > 0) return;
    for (const gift of gifts) {
        await pool.query(`INSERT INTO free_gifts
            (title, description, icon, reward_type, reward_amount, status, expires_at, claimed_at, created_at)
            VALUES ($1::text, $2::text, $3::text, $4::text, $5::double precision,
                    $6::text, $7::timestamptz, $8::timestamptz, CURRENT_TIMESTAMP)`, gift);
    }
}

const tablesReady = initTables();

// GET /api/free-gifts - List all available gifts
router.get('/', async (req, res) => {
    const authorization = req.get('authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    const loadForUser = userId => loadFreeGiftList(res, userId);
    if (!token) {
        if (req.query.userId !== undefined) {
            return res.status(401).json({ success: false, message: 'Sign in to load your Free Gift claim status' });
        }
        return loadForUser(0);
    }
    authToken.verify(token, async (claims, tokenError) => {
        const userId = claims && Number(claims.uid);
        if (tokenError || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: tokenError || 'Sign in to load your Free Gift claim status' });
        }
        loadForUser(userId);
    });
});

async function loadFreeGiftList(res, userId) {
    const sql = `
        SELECT gift.*,
            gift.status AS setting_status,
            CASE
                WHEN EXISTS (
                    SELECT 1 FROM free_gift_claims AS claim
                    WHERE claim.gift_id = gift.id AND claim.user_id = $1::bigint
                ) THEN 'claimed'
                WHEN gift.expires_at::timestamptz <= $2::timestamptz THEN 'expired'
                WHEN gift.status = 'claimed' THEN 'available'
                ELSE gift.status
            END AS display_status,
            (
                SELECT MAX(claim.claimed_at) FROM free_gift_claims AS claim
                WHERE claim.gift_id = gift.id AND claim.user_id = $3::bigint
            ) AS user_claimed_at
        FROM free_gifts AS gift
        WHERE LOWER(TRIM(COALESCE(gift.status, ''))) NOT IN ('inactive', 'deactivated', 'disabled')
          AND (
              gift.title NOT IN ('Welcome Bonus', 'Daily Login Reward', 'Weekend Special', 'Birthday Gift', 'Loyalty Reward', 'New Game Bonus')
              OR gift.id = (
                  SELECT MAX(latest.id)
                  FROM free_gifts AS latest
                  WHERE latest.title = gift.title
              )
          )
        ORDER BY gift.created_at DESC, gift.id DESC
    `;
    try {
        await tablesReady;
        const result = await pool.query(sql, [userId, new Date().toISOString(), userId]);
        const visible = result.rows
            .map(gift => ({ ...gift, status: gift.display_status }));
        return res.json({ success: true, data: visible, count: visible.length });
    } catch (error) {
        console.error('Could not load free gifts:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load free gifts' });
    }
}

// POST /api/free-gifts/claim - Claim a gift into the reward's wallet.
router.post('/claim', (req, res) => {
    const authorization = req.get('authorization') || req.get('x-auth-token') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, tokenError) => {
        const userId = claims && Number(claims.uid);
        if (tokenError || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: tokenError || 'Sign in to claim a free gift' });
        }

        claimFreeGift(req, res, userId);
    });
});

async function claimFreeGift(req, res, userId) {
    const giftId = Number(req.body && req.body.gift_id);
    const failure = (status, message) => Object.assign(new Error(message), { status });

    if (!Number.isSafeInteger(giftId) || giftId <= 0) {
        return res.status(400).json({ success: false, message: 'gift_id is required' });
    }

    let client;
    let transactionStarted = false;
    try {
        await tablesReady;
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const giftResult = await client.query(
            `SELECT * FROM free_gifts
             WHERE id = $1
               AND LOWER(TRIM(status)) IN ('available', 'claimed')
               AND expires_at::timestamptz > $2::timestamptz
               AND (
                   title NOT IN ('Welcome Bonus', 'Daily Login Reward', 'Weekend Special', 'Birthday Gift', 'Loyalty Reward', 'New Game Bonus')
                   OR id = (SELECT MAX(latest.id) FROM free_gifts AS latest WHERE latest.title = free_gifts.title)
               )`,
            [giftId, new Date().toISOString()]
        );
        const gift = giftResult.rows[0];
        if (!gift) throw failure(404, 'Gift is not available or has expired');

        const rewardType = String(gift.reward_type || '').trim().toLowerCase();
        const walletColumn = rewardWalletColumns[rewardType];
        const rewardAmount = rewardType === 'try_again' ? 0 : Number(gift.reward_amount);
        if (!Object.prototype.hasOwnProperty.call(rewardWalletColumns, rewardType) ||
            !Number.isFinite(rewardAmount) || rewardAmount < 0) {
            throw failure(400, 'This gift has an invalid reward configuration');
        }

        const userResult = await client.query(
            `SELECT users.id, users.${walletColumn || 'balance'} AS wallet_balance
             FROM users
             WHERE users.id = $1
             FOR UPDATE`,
            [userId]
        );
        const user = userResult.rows[0];
        if (!user) throw failure(404, 'Player account was not found');

        const existingResult = await client.query(
            'SELECT 1 FROM free_gift_claims WHERE gift_id = $1 AND user_id = $2',
            [giftId, userId]
        );
        const existing = existingResult.rows[0];
        if (existing) throw failure(409, 'You have already claimed this gift');

        const walletBefore = Number(user.wallet_balance) || 0;
        const walletAfter = walletBefore + rewardAmount;
        if (walletColumn) {
            await client.query(
                `UPDATE users
                 SET ${walletColumn} = COALESCE(${walletColumn}, 0) + $1,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2`,
                [rewardAmount, userId]
            );
        }
        await client.query(
            'INSERT INTO free_gift_claims (user_id, gift_id, claimed_at) VALUES ($1, $2, $3)',
            [userId, giftId, new Date().toISOString()]
        );
        await client.query(
            `INSERT INTO free_gift_wallet_ledger
             (user_id, gift_id, reward_type, amount, wallet_before, wallet_after)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [userId, giftId, gift.reward_type, rewardAmount, walletBefore, walletAfter]
        );
        const balancesResult = await client.query(
            `SELECT balance, bonus_balance, coins, tickets, spins
             FROM users WHERE id = $1`,
            [userId]
        );
        const balances = balancesResult.rows[0];
        await client.query('COMMIT');
        transactionStarted = false;
        return res.json({
            success: true,
            message: rewardType === 'try_again' ? 'Gift claimed: try again next time' : 'Gift claimed and credited successfully',
            gift,
            credited: { type: gift.reward_type, amount: rewardAmount },
            balances
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back free gift claim:', rollbackError.message);
            }
        }
        if (!error.status) console.error('Free gift claim failed:', error.message);
        return res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : 'Could not claim gift'
        });
    } finally {
        if (client) client.release();
    }
}

module.exports = router;
