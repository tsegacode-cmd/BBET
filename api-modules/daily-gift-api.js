const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const authToken = require('./auth-token');
const router = express.Router();
router.use(cors());
router.use(express.json());

async function initTables() {
    const DDL = `
        CREATE TABLE IF NOT EXISTS daily_gifts (
            id BIGSERIAL PRIMARY KEY,
            day_number INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT,
            icon TEXT,
            reward_type TEXT NOT NULL DEFAULT 'balance',
            reward_amount REAL NOT NULL DEFAULT 0,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS daily_gift_claims (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            day_number INTEGER NOT NULL,
            reward_type TEXT,
            reward_amount REAL,
            claimed_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_daily_gift_day ON daily_gifts(day_number);
        CREATE INDEX IF NOT EXISTS idx_daily_claims_user ON daily_gift_claims(user_id);
        DROP INDEX IF EXISTS idx_daily_claims_user_day;
        CREATE TABLE IF NOT EXISTS daily_gift_wallet_ledger (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            day_number INTEGER NOT NULL,
            reward_type TEXT NOT NULL,
            amount REAL NOT NULL,
            wallet_before REAL NOT NULL,
            wallet_after REAL NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `;

    try {
        await pool.query(DDL);
        await pool.query("UPDATE daily_gifts SET reward_type = 'try_again', reward_amount = 0 WHERE reward_type IN ('tickets', 'spins')");
        await seedDailyGifts();
        console.log('Daily Gift tables initialized');
    } catch (error) {
        console.error('Daily Gift initialization failed:', error.message);
        throw error;
    }
}

async function seedDailyGifts() {
    const gifts = [
        [1, 'Monday Reward', 'Start your week strong with extra coins!', '🎁', 'coins', 100],
        [2, 'Tuesday Boost', 'Keep the streak going! Bonus to your balance.', '🎁', 'balance', 200],
        [3, 'Wednesday Surprise', 'Try again for a reward tomorrow!', '🎁', 'try_again', 0],
        [4, 'Thursday Thrills', 'Get bonus points for more rewards.', '⭐', 'bonus', 300],
        [5, 'Friday Freebie', 'Weekend is here - extra coins!', '🪙', 'coins', 400],
        [6, 'Saturday Special', 'Double rewards for weekend players!', '🎪', 'coins', 500],
        [7, 'Sunday Jackpot', 'Weekly SPECIAL BONUS! 2000 coins + bonus!', '🎉', 'bonus', 2000]
    ];

    const sql = `
        INSERT INTO daily_gifts (day_number, title, description, icon, reward_type, reward_amount, status)
        SELECT $1::integer, $2::text, $3::text, $4::text, $5::text, $6::double precision, 'active'
        WHERE NOT EXISTS (SELECT 1 FROM daily_gifts WHERE day_number = $7::integer)
    `;
    for (const gift of gifts) await pool.query(sql, [...gift, gift[0]]);
}

const tablesReady = initTables();

router.use((req, res, next) => {
    tablesReady.then(next).catch(error => {
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Daily gift service is unavailable' });
        }
    });
});

function requireAppUser(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to access daily gifts' });
        }
        req.appUserId = userId;
        next();
    });
}

router.use(requireAppUser);

// GET /api/daily-gifts - Get user's daily gift state + weekly rewards
router.get('/', async (req, res) => {
    const userId = req.appUserId;
    try {
    const rewardsResult = await pool.query(
        `SELECT gift.* FROM daily_gifts AS gift
         INNER JOIN (
             SELECT day_number, MAX(id) AS latest_id
             FROM daily_gifts
            GROUP BY day_number
        ) AS latest ON latest.latest_id = gift.id
        WHERE LOWER(TRIM(COALESCE(gift.status, ''))) = 'active'
         ORDER BY gift.day_number ASC`,
    );
    const claimsResult = await pool.query(
            `SELECT day_number, claimed_at, reward_type, reward_amount
             FROM daily_gift_claims
             WHERE user_id = $1::bigint
             ORDER BY claimed_at DESC`,
            [userId]);
        const rewards = rewardsResult.rows;
        const claims = claimsResult.rows;

                const claimedDays = claims.map(c => c.day_number);
                const today = new Date();
                const currentDay = today.getUTCDay() === 0 ? 7 : today.getUTCDay();
                const todayClaim = claims.find(c =>
                    new Date(c.claimed_at).toISOString().slice(0, 10) === today.toISOString().slice(0, 10)
                );
                const alreadyClaimedToday = !!todayClaim;

                res.json({
                    success: true,
                    data: {
                        user_id: parseInt(userId),
                        streak: claims.length,
                        claimed_days: claimedDays,
                        weekly_progress: currentDay,
                        already_claimed_today: alreadyClaimedToday,
                            last_claimed: todayClaim ? todayClaim.claimed_at : null,
                            rewards,
                            next_claim_at: todayClaim
                                ? new Date(new Date(todayClaim.claimed_at).getTime() + 24 * 60 * 60 * 1000).toISOString()
                                : null
                        }
                    });
    } catch (error) {
        console.error('Could not load daily gifts:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load daily gift rewards' });
    }
});

// POST /api/daily-gifts/claim - Claim today's daily gift
router.post('/claim', async (req, res) => {
        const userId = req.appUserId;
        const dayNumber = Number(req.body && req.body.day);
        const today = new Date();
        const currentDay = today.getUTCDay() === 0 ? 7 : today.getUTCDay();

        if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 7 || dayNumber !== currentDay) {
            return res.status(400).json({ success: false, message: 'Only today’s daily reward can be claimed' });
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
            const rewardResult = await client.query(
                `SELECT * FROM daily_gifts
                 WHERE id = (
                     SELECT MAX(id) FROM daily_gifts
                     WHERE day_number = $1
                 )`,
                [dayNumber]
            );
            const reward = rewardResult.rows[0];
            if (!reward) throw failure(404, 'No active reward is configured for today');

            const rewardType = String(reward.reward_type || '').toLowerCase();
            const walletColumn = walletColumns[rewardType];
            const amount = rewardType === 'try_again' ? 0 : Number(reward.reward_amount);
            if (!Object.prototype.hasOwnProperty.call(walletColumns, rewardType) || !Number.isFinite(amount) || amount < 0) {
                throw failure(400, 'Today’s reward has an invalid wallet configuration');
            }

            const userResult = await client.query(
                `SELECT id, ${walletColumn || 'balance'} AS wallet_balance FROM users WHERE id = $1 FOR UPDATE`,
                [userId]
            );
            const user = userResult.rows[0];
            if (!user) throw failure(404, 'Player account was not found');
            const existingResult = await client.query(
                `SELECT id FROM daily_gift_claims
                 WHERE user_id = $1 AND CAST(claimed_at AS DATE) = CURRENT_DATE`,
                [userId]
            );
            const existing = existingResult.rows[0];
            if (existing) throw failure(409, 'You have already claimed today’s gift');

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
                `INSERT INTO daily_gift_claims
                 (user_id, day_number, reward_type, reward_amount, claimed_at)
                 VALUES ($1, $2, $3, $4, $5)`,
                [userId, dayNumber, reward.reward_type, amount, claimedAt]
            );
            await client.query(
                `INSERT INTO daily_gift_wallet_ledger
                 (user_id, day_number, reward_type, amount, wallet_before, wallet_after)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [userId, dayNumber, reward.reward_type, amount, walletBefore, walletAfter]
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
                message: rewardType === 'try_again' ? 'Daily gift claimed: try again tomorrow' : 'Daily gift claimed and credited successfully',
                claimed_at: claimedAt,
                reward: {
                    day: dayNumber,
                    reward_type: reward.reward_type,
                    reward_amount: amount,
                    title: reward.title,
                    icon: reward.icon
                },
                credited: { type: reward.reward_type, amount },
                balances
            });
        } catch (error) {
            if (transactionStarted && client) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Could not roll back daily gift claim:', rollbackError.message);
                }
            }
            if (!error.status) console.error('Daily gift claim failed:', error.message);
            return res.status(error.status || 500).json({
                success: false,
                message: error.status ? error.message : 'Could not claim the daily gift'
            });
        } finally {
            if (client) client.release();
        }
});

module.exports = router;
