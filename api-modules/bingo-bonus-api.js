const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const authToken = require('./auth-token');
const router = express.Router();
router.use(cors());
router.use(express.json());

const DEFAULT_LAYOUT = {
    page_max_width: 1440,
    card_min_width: 165,
    card_min_height: 224,
    tv_width: 280,
    tv_height: 245
};
const SEEDED_BONUS_TITLES = [
    'Bingo Welcome Bonus',
    'Full House Jackpot',
    'Speed Bingo Rush',
    'Level Bingo Master',
    'Weekend Bingo Fever',
    'Multi-Game Combo'
];
const SEEDED_BONUS_TITLE_SQL = SEEDED_BONUS_TITLES.map(title => `'${title}'`).join(', ');
const rewardWalletColumns = {
    balance: 'balance',
    bonus: 'bonus_balance',
    coins: 'coins',
    try_again: null
};

// Ensure tables exist
async function initTables() {
    const DDL = `
        CREATE TABLE IF NOT EXISTS bingo_bonuses (
            id BIGSERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT,
            icon TEXT,
            game_type TEXT NOT NULL DEFAULT 'bingo',
            reward_type TEXT NOT NULL DEFAULT 'coins',
            reward_amount REAL NOT NULL DEFAULT 0,
            min_stake TEXT,
            status TEXT DEFAULT 'available',
            expires_at TEXT NOT NULL,
            claimed_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bingo_bonus_claims (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            bonus_id BIGINT NOT NULL,
            claimed_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bingo_bonus_wallet_ledger (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            bonus_id BIGINT NOT NULL,
            reward_type TEXT NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bingo_bonus_layout_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            page_max_width INTEGER NOT NULL DEFAULT 1440,
            card_min_width INTEGER NOT NULL DEFAULT 165,
            card_min_height INTEGER NOT NULL DEFAULT 224,
            tv_width INTEGER NOT NULL DEFAULT 280,
            tv_height INTEGER NOT NULL DEFAULT 245,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_bingo_bonus_status ON bingo_bonuses(status);
        CREATE INDEX IF NOT EXISTS idx_bingo_bonus_game ON bingo_bonuses(game_type);
        CREATE INDEX IF NOT EXISTS idx_bingo_bonus_claims_user ON bingo_bonus_claims(user_id);
        CREATE INDEX IF NOT EXISTS idx_bingo_bonus_claims_bonus_user ON bingo_bonus_claims(bonus_id, user_id);
    `;

    await pool.query(DDL);
    await pool.query("UPDATE bingo_bonuses SET reward_type = 'try_again', reward_amount = 0 WHERE reward_type IN ('tickets', 'spins')");
    await pool.query(`INSERT INTO bingo_bonus_layout_settings
         (id, page_max_width, card_min_width, card_min_height, tv_width, tv_height)
         VALUES (1, $1::integer, $2::integer, $3::integer, $4::integer, $5::integer) ON CONFLICT DO NOTHING`,
    Object.values(DEFAULT_LAYOUT));
    await seedBonuses();
    console.log('Bingo Bonus tables initialized');
}

async function seedBonuses() {
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const bonuses = [
        ['Bingo Welcome Bonus', 'Free coins for new bingo players. Join any bingo room!', '🎁', 'bingo', 'coins', 500, 'Any', 'available', nextWeek.toISOString(), null],
        ['Full House Jackpot', 'Extra prize pool for Full House wins today!', '🏆', 'bingo', 'bonus', 1000, '10 ETB', 'available', tomorrow.toISOString(), null],
        ['Speed Bingo Rush', 'Try again on Speed Bingo - limited time!', '⚡', 'speed-bingo', 'try_again', 0, '20 ETB', 'available', nextWeek.toISOString(), null],
        ['Level Bingo Master', 'Bonus for reaching level 10 in Level Bingo.', '⭐', 'level-bingo', 'balance', 750, '100 ETB', 'available', nextWeek.toISOString(), null],
        ['Weekend Bingo Fever', 'Special weekend rewards! Extra coins.', '🎪', 'all', 'coins', 300, 'Any', 'available', tomorrow.toISOString(), null],
        ['Multi-Game Combo', 'Try again across bingo variants for extra rewards.', '🔗', 'all', 'try_again', 0, '100 ETB', 'available', nextWeek.toISOString(), null]
    ];

    const countResult = await pool.query('SELECT COUNT(*) AS count FROM bingo_bonuses');
    if (Number(countResult.rows[0].count) > 0) return;
    for (const bonus of bonuses) {
        await pool.query(`
            INSERT INTO bingo_bonuses (title, description, icon, game_type, reward_type, reward_amount, min_stake, status, expires_at, claimed_at, created_at)
            VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::double precision,
                    $7::text, $8::text, $9::timestamptz, $10::timestamptz, CURRENT_TIMESTAMP)
        `, bonus);
    }
}

const tablesReady = initTables().then(() => true).catch(error => {
    console.error('Bingo Bonus tables initialization failed:', error.message);
    return false;
});

router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (!ready) return res.status(503).json({ success: false, message: 'Bingo Bonus service is unavailable' });
        next();
    });
});

function resolvePlayer(req, res, callback) {
    const authorization = req.get('authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    if (!token) return callback(0);
    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to continue' });
        }
        callback(userId);
    });
}

async function ensureLayoutSettings() {
    await pool.query(
        `CREATE TABLE IF NOT EXISTS bingo_bonus_layout_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            page_max_width INTEGER NOT NULL DEFAULT 1440,
            card_min_width INTEGER NOT NULL DEFAULT 165,
            card_min_height INTEGER NOT NULL DEFAULT 224,
            tv_width INTEGER NOT NULL DEFAULT 280,
            tv_height INTEGER NOT NULL DEFAULT 245,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`);
    await pool.query(
        `INSERT INTO bingo_bonus_layout_settings
                 (id, page_max_width, card_min_width, card_min_height, tv_width, tv_height)
                 VALUES (1, $1::integer, $2::integer, $3::integer, $4::integer, $5::integer) ON CONFLICT DO NOTHING`,
        Object.values(DEFAULT_LAYOUT)
    );
}

// GET /api/bingo-bonuses/layout - Public player-page layout settings.
router.get('/layout', async (req, res) => {
    try {
        await ensureLayoutSettings();
        const result = await pool.query('SELECT page_max_width, card_min_width, card_min_height, tv_width, tv_height FROM bingo_bonus_layout_settings WHERE id = 1');
        return res.json({ success: true, settings: result.rows[0] || DEFAULT_LAYOUT });
    } catch (error) {
        console.error('Could not initialize Bingo Bonus layout settings:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load Bingo Bonus settings' });
    }
});

// GET /api/bingo-bonuses - List active bonuses with this player's claim status.
router.get('/', (req, res) => {
    resolvePlayer(req, res, async userId => {
        const now = new Date().toISOString();
        try {
        const result = await pool.query(
            `SELECT bonus.*,
                CASE
                    WHEN EXISTS (
                        SELECT 1 FROM bingo_bonus_claims AS claim
                        WHERE claim.bonus_id = bonus.id AND claim.user_id = $1::bigint
                    ) THEN 'claimed'
                    WHEN bonus.expires_at::timestamptz <= $2::timestamptz THEN 'expired'
                    WHEN LOWER(TRIM(COALESCE(bonus.status, ''))) = 'claimed' THEN 'available'
                    ELSE bonus.status
                END AS display_status,
                (
                    SELECT MAX(claim.claimed_at) FROM bingo_bonus_claims AS claim
                    WHERE claim.bonus_id = bonus.id AND claim.user_id = $3::bigint
                ) AS user_claimed_at
             FROM bingo_bonuses AS bonus
             WHERE LOWER(TRIM(COALESCE(bonus.status, ''))) NOT IN ('inactive', 'deactivated', 'disabled')
               AND (
                   bonus.title NOT IN (${SEEDED_BONUS_TITLE_SQL})
                   OR bonus.id = (
                       SELECT MAX(latest.id) FROM bingo_bonuses AS latest
                       WHERE latest.title = bonus.title
                   )
               )
             ORDER BY bonus.created_at DESC, bonus.id DESC`,
            [userId, now, userId]);
        const data = result.rows.map(bonus => ({
            ...bonus,
            status: bonus.display_status,
            claimed_at: bonus.user_claimed_at || bonus.claimed_at
        }));
        return res.json({ success: true, data, count: data.length });
        } catch (error) {
            console.error('Could not load Bingo Bonus records:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load Bingo Bonuses' });
        }
    });
});

// POST /api/bingo-bonuses/claim - Authenticated, per-player reward claim.
router.post('/claim', (req, res) => {
    resolvePlayer(req, res, userId => {
        if (!userId) return res.status(401).json({ success: false, message: 'Sign in to claim a Bingo Bonus' });
        claimBingoBonus(req, res, userId);
    });
});

async function claimBingoBonus(req, res, userId) {
    const bonusId = Number(req.body && req.body.bonus_id);
    const failure = (status, message) => Object.assign(new Error(message), { status });

    if (!Number.isSafeInteger(bonusId) || bonusId <= 0) {
        return res.status(400).json({ success: false, message: 'bonus_id is required' });
    }

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const bonusResult = await client.query(
            `SELECT * FROM bingo_bonuses
             WHERE id = $1
               AND LOWER(TRIM(COALESCE(status, ''))) IN ('available', 'claimed')
               AND expires_at::timestamptz > $2::timestamptz`,
            [bonusId, new Date().toISOString()]
        );
        const bonus = bonusResult.rows[0];
        if (!bonus) throw failure(404, 'Bonus is not available or has expired');

        const rewardType = String(bonus.reward_type || '').trim().toLowerCase();
        const walletColumn = rewardWalletColumns[rewardType];
        const rewardAmount = rewardType === 'try_again' ? 0 : Number(bonus.reward_amount);
        if (!Object.prototype.hasOwnProperty.call(rewardWalletColumns, rewardType) ||
            !Number.isFinite(rewardAmount) || rewardAmount < 0) {
            throw failure(400, 'This bonus has an invalid reward configuration');
        }

        const userResult = await client.query(
            `SELECT id, ${walletColumn || 'balance'} AS wallet_balance FROM users WHERE id = $1 FOR UPDATE`,
            [userId]
        );
        const user = userResult.rows[0];
        if (!user) throw failure(404, 'Player account was not found');
        const existingResult = await client.query(
            'SELECT 1 FROM bingo_bonus_claims WHERE bonus_id = $1 AND user_id = $2',
            [bonusId, userId]
        );
        const existing = existingResult.rows[0];
        if (existing) throw failure(409, 'You have already claimed this bonus');

        const walletBefore = Number(user.wallet_balance) || 0;
        const walletAfter = walletBefore + (walletColumn ? rewardAmount : 0);
        const claimedAt = new Date().toISOString();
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
            'INSERT INTO bingo_bonus_claims (user_id, bonus_id, claimed_at) VALUES ($1, $2, $3)',
            [userId, bonusId, claimedAt]
        );
        await client.query(
            `INSERT INTO bingo_bonus_wallet_ledger
             (user_id, bonus_id, reward_type, amount, wallet_before, wallet_after)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [userId, bonusId, bonus.reward_type, rewardAmount, walletBefore, walletAfter]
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
            message: rewardType === 'try_again' ? 'Bingo Bonus claimed: try again next time' : 'Bingo Bonus claimed and credited successfully',
            bonus: { ...bonus, status: 'claimed', claimed_at: claimedAt },
            credited: { type: bonus.reward_type, amount: rewardAmount },
            balances
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Bingo Bonus claim:', rollbackError.message);
            }
        }
        if (!error.status) console.error('Bingo Bonus claim failed:', error.message);
        return res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : 'Could not claim Bingo Bonus'
        });
    } finally {
        if (client) client.release();
    }
}

module.exports = router;
