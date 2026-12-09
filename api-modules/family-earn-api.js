const express = require('express');
const crypto = require('crypto');
const dbModule = require('../database/db');
const authToken = require('./auth-token');
const referralAPI = require('./referral-api');
const { sharedGamePlatformProfit } = require('./shared-game-economics');

const router = express.Router();
const { pool } = dbModule;

const ROOT_WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);
const ROOT_READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const SHARED_GAME_RTP_KEYS = {
    bingo: 'bingo',
    'speed-bingo': 'speed-bingo',
    'spin-win': 'spin-win'
};

const GAME_CARDS = [
    { key: 'bingo', name: 'Bingo', icon: '🎱', route: '/bingo' },
    { key: 'speed-bingo', name: 'Speed Bingo', icon: '⚡', route: '/speed-bingo' },
    { key: 'spin-win', name: 'Spin & Win', icon: '🎰', route: '/spinwin' },
    { key: 'spin-win-vr', name: 'Spin Win VR', icon: '🎡', route: '/spin-win-vr' },
    { key: 'red-keno', name: 'Red Keno', icon: '🔴', route: '/red-keno' },
    { key: 'fast-keno', name: 'Fast Keno', icon: '⚡', route: '/fast-keno' },
    { key: 'plinko', name: 'Plinko', icon: '🎯', route: '/plinko' },
    { key: 'boom-mines', name: 'Boom Mines', icon: '💣', route: '/boom-mines' },
    { key: 'slot-machine-casino', name: 'Slot Machine Casino', icon: '🎰', route: '/slot-machine-casino' },
    { key: 'virtual-football', name: 'Virtual Football', icon: '⚽', route: '/virtual-football' },
    { key: 'lucky', name: 'Drink Lucky', icon: '🍀', route: '/lucky' },
    { key: 'sport-prediction', name: 'Sport Prediction', icon: '🏀', route: '/sport-prediction' }
];

const DEFAULT_SETTINGS = {
    enabled: true,
    required_games: 5,
    game_unlock_requirements: '5,5,5,5,5,5,5,5,5,5,5,5',
    minimum_stake: 10,
    earning_mode: 'percent',
    earning_percent: 10,
    earning_amount: 1,
    reward_wallet: 'bonus_balance',
    unlock_hours: '4,8,16,24',
    unlock_play_requirements: '5,10,15,20'
};

router.use(express.json({ limit: '32kb' }));

const tablesReady = Promise.resolve().then(async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS family_earn_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            enabled INTEGER NOT NULL DEFAULT 1,
            required_games INTEGER NOT NULL DEFAULT 5,
            game_unlock_requirements TEXT NOT NULL DEFAULT '5,5,5,5,5,5,5,5,5,5,5,5',
            minimum_stake REAL NOT NULL DEFAULT 10,
            earning_mode TEXT NOT NULL DEFAULT 'percent',
            earning_percent REAL NOT NULL DEFAULT 10,
            earning_amount REAL NOT NULL DEFAULT 1,
            reward_wallet TEXT NOT NULL DEFAULT 'bonus_balance',
            unlock_hours TEXT NOT NULL DEFAULT '4,8,16,24',
            unlock_play_requirements TEXT NOT NULL DEFAULT '5,10,15,20',
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS family_earn_unlocks (
            id BIGSERIAL PRIMARY KEY,
            parent_user_id BIGINT NOT NULL,
            game_key TEXT NOT NULL,
            unlocked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            window_started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            expires_at TEXT NOT NULL,
            UNIQUE(parent_user_id, game_key)
        );
        CREATE TABLE IF NOT EXISTS family_earn_ledger (
            id BIGSERIAL PRIMARY KEY,
            parent_user_id BIGINT NOT NULL,
            child_user_id BIGINT NOT NULL,
            bet_id BIGINT NOT NULL,
            stake REAL NOT NULL,
            platform_profit REAL NOT NULL,
            earn_amount REAL NOT NULL,
            reward_wallet TEXT NOT NULL,
            game_type TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(parent_user_id, bet_id)
        );
        CREATE TABLE IF NOT EXISTS family_earn_bet_platform_profit (
            bet_id BIGINT PRIMARY KEY,
            platform_profit REAL NOT NULL,
            rtp REAL NOT NULL,
            settlement_key TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_family_earn_unlock_parent
            ON family_earn_unlocks(parent_user_id, unlocked_at);
        CREATE INDEX IF NOT EXISTS idx_family_earn_ledger_parent
            ON family_earn_ledger(parent_user_id, created_at);
    `);
    await pool.query("ALTER TABLE family_earn_settings ADD COLUMN IF NOT EXISTS game_unlock_requirements TEXT NOT NULL DEFAULT '5,5,5,5,5,5,5,5,5,5,5,5'");
    await pool.query("ALTER TABLE family_earn_settings ADD COLUMN IF NOT EXISTS unlock_play_requirements TEXT NOT NULL DEFAULT '5,10,15,20'");
    await pool.query('ALTER TABLE family_earn_unlocks ADD COLUMN IF NOT EXISTS window_started_at TEXT');
    await pool.query('UPDATE family_earn_unlocks SET window_started_at = unlocked_at WHERE window_started_at IS NULL');
    await pool.query('ALTER TABLE family_earn_bet_platform_profit ADD COLUMN IF NOT EXISTS settlement_key TEXT');
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_family_earn_bet_platform_profit_settlement
        ON family_earn_bet_platform_profit(settlement_key) WHERE settlement_key IS NOT NULL`);
    await pool.query(`INSERT INTO family_earn_settings
        (id, enabled, required_games, minimum_stake, earning_mode, earning_percent,
         earning_amount, reward_wallet, unlock_hours, unlock_play_requirements)
        VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING`,
        [
            DEFAULT_SETTINGS.enabled ? 1 : 0,
            DEFAULT_SETTINGS.required_games,
            DEFAULT_SETTINGS.minimum_stake,
            DEFAULT_SETTINGS.earning_mode,
            DEFAULT_SETTINGS.earning_percent,
            DEFAULT_SETTINGS.earning_amount,
            DEFAULT_SETTINGS.reward_wallet,
            DEFAULT_SETTINGS.unlock_hours,
            DEFAULT_SETTINGS.unlock_play_requirements
        ]);
}).catch(error => {
    console.error('Family Earn table initialization failed:', error.message);
    throw error;
});

async function readSettings() {
    const result = await pool.query(`SELECT * FROM family_earn_settings WHERE id = 1`);
    const row = result.rows[0];
    const fallback = row || DEFAULT_SETTINGS;
    return {
        enabled: row ? Boolean(row.enabled) : DEFAULT_SETTINGS.enabled,
        required_games: Number(row ? row.required_games : DEFAULT_SETTINGS.required_games),
        game_unlock_requirements: String(row ? row.game_unlock_requirements : DEFAULT_SETTINGS.game_unlock_requirements),
        minimum_stake: Number(row ? row.minimum_stake : DEFAULT_SETTINGS.minimum_stake),
        earning_mode: row ? row.earning_mode : DEFAULT_SETTINGS.earning_mode,
        earning_percent: Number(row ? row.earning_percent : DEFAULT_SETTINGS.earning_percent),
        earning_amount: Number(row ? row.earning_amount : DEFAULT_SETTINGS.earning_amount),
        reward_wallet: row ? row.reward_wallet : DEFAULT_SETTINGS.reward_wallet,
        unlock_hours: String(row ? row.unlock_hours : DEFAULT_SETTINGS.unlock_hours),
        unlock_play_requirements: String(row ? row.unlock_play_requirements : DEFAULT_SETTINGS.unlock_play_requirements)
    };
}

function getAppClaims(req, res) {
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            const userId = claims && Number(claims.uid);
            if (error || !claims || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
                res.status(401).json({ success: false, message: error || 'Sign in to access Family Earn' });
                return resolve(null);
            }
            resolve({ userId, username: claims.uname || '' });
        });
    });
}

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
            const roles = write ? ROOT_WRITE_ROLES : ROOT_READ_ROLES;
            if (error || !claims || claims.scope !== 'root-admin' || !roles.has(claims.role)) {
                return res.status(error ? 401 : 403).json({ success: false, message: error || 'Admin sign-in required' });
            }
            req.rootAdmin = { username: claims.uname, role: claims.role };
            next();
        });
    };
}

async function getOrCreateFamilyCode(userId) {
    const existingResult = await pool.query('SELECT code FROM referral_codes WHERE user_id = $1', [userId]);
    const existing = existingResult.rows[0];
    if (existing) return existing.code;
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = crypto.randomBytes(5).toString('hex').toUpperCase();
        try {
            await pool.query('INSERT INTO referral_codes (user_id, code) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING', [userId, code]);
            return code;
        } catch (error) {
            const concurrentResult = await pool.query('SELECT code FROM referral_codes WHERE user_id = $1', [userId]);
            const concurrent = concurrentResult.rows[0];
            if (concurrent) return concurrent.code;
            if (attempt === 4) throw error;
        }
    }
    throw new Error('Could not generate a unique Family Earn invitation code');
}

function normalizeGameKey(value) {
    const game = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (game.includes('speed') && game.includes('bingo')) return 'speed-bingo';
    if (game.includes('spin') && game.includes('vr')) return 'spin-win-vr';
    if (game === 'bingo') return 'bingo';
    if (game.includes('spin') && game.includes('win')) return 'spin-win';
    if (game.includes('red') && game.includes('keno')) return 'red-keno';
    if (game.includes('fast') && game.includes('keno')) return 'fast-keno';
    if (game === 'plinko') return 'plinko';
    if (game.includes('boom') || game.includes('mine')) return 'boom-mines';
    if (game.includes('slot')) return 'slot-machine-casino';
    if (game.includes('virtual') && game.includes('football')) return 'virtual-football';
    if (game.includes('lucky')) return 'lucky';
    if (game.includes('sport') && game.includes('prediction')) return 'sport-prediction';
    return game;
}

function unlockHours(settings) {
    const values = String(settings.unlock_hours || '').split(',').map(value => Number(value.trim())).filter(Number.isFinite);
    return values.length ? values : [4, 8, 16, 24];
}

function unlockPlayRequirements(settings) {
    const values = String(settings.unlock_play_requirements || '')
        .split(',')
        .map(value => Number(value.trim()))
        .filter(value => Number.isInteger(value) && value > 0);
    return values.length ? values : [5, 10, 15, 20];
}

function gameUnlockRequirements(settings) {
    const values = String(settings.game_unlock_requirements || '')
        .split(',')
        .map(value => Number(value.trim()));
    const fallback = Math.max(1, Number(settings.required_games) || DEFAULT_SETTINGS.required_games);
    return GAME_CARDS.map((_, index) =>
        Number.isInteger(values[index]) && values[index] >= 1 && values[index] <= 1000
            ? values[index]
            : fallback
    );
}

async function platformProfitForBet(bet, gameKey, stake, payout, client) {
    const storedResult = await client.query(`
        SELECT platform_profit FROM family_earn_bet_platform_profit WHERE bet_id = $1::bigint
    `, [bet.id]);
    const storedProfit = storedResult.rows[0];
    if (storedProfit) return Number(storedProfit.platform_profit);

    const rtpKey = SHARED_GAME_RTP_KEYS[gameKey];
    if (!rtpKey) return Math.max(0, stake - payout);

    const rtpResult = await client.query('SELECT rtp FROM game_rtp_settings WHERE game_name = $1::text', [rtpKey]);
    const rtpRow = rtpResult.rows[0];
    const rtp = rtpRow ? Number(rtpRow.rtp) : 77;
    return sharedGamePlatformProfit(stake, rtp);
}

async function processFamilyEarn(parentUserId) {
    const settings = await readSettings();

    const childResult = await pool.query(`
        SELECT r.referred_user_id AS id, u.fullname, u.username, u.created_at,
               (SELECT s.current_game FROM game_activity_sessions s
                WHERE s.user_id = u.id AND s.ended_at IS NULL
                ORDER BY s.last_seen DESC LIMIT 1) AS current_game,
               (SELECT COALESCE(SUM(l.earn_amount), 0) FROM family_earn_ledger l
                WHERE l.parent_user_id = r.referrer_user_id AND l.child_user_id = u.id) AS family_earned
        FROM referral_records r
        JOIN users u ON u.id = r.referred_user_id
        WHERE r.referrer_user_id = $1
        ORDER BY r.created_at DESC
    `, [parentUserId]);
    const childRows = Array.isArray(childResult.rows) ? childResult.rows : [];
    const childIds = childRows.map(row => Number(row.id));

    const qualifyingTodayResult = childIds.length
        ? await pool.query(`
                SELECT COUNT(*) AS count
                FROM bets
                WHERE LOWER(TRIM(status)) IN ('settled', 'won', 'lost', 'cashed_out')
                  AND stake_amount >= $1::double precision
                  AND CAST(COALESCE(updated_at, created_at) AS DATE) = CURRENT_DATE
                  AND user_id = ANY($2::bigint[])
            `, [settings.minimum_stake, childIds])
        : { rows: [{ count: 0 }] };
    const qualifyingToday = qualifyingTodayResult.rows[0].count;
    const existingUnlockResult = await pool.query(`
        SELECT game_key FROM family_earn_unlocks WHERE parent_user_id = $1::bigint
    `, [parentUserId]);
    const existingUnlockRows = existingUnlockResult.rows;
    const unlockedTodayResult = await pool.query(`
        SELECT game_key FROM family_earn_unlocks
        WHERE parent_user_id = $1::bigint AND CAST(unlocked_at AS DATE) = CURRENT_DATE
    `, [parentUserId]);
    const unlockedTodayRows = unlockedTodayResult.rows;
    const unlockRequirements = gameUnlockRequirements(settings);
    const usedPlaysForTodayUnlocks = unlockedTodayRows.reduce((total, unlock) => {
        const gameIndex = GAME_CARDS.findIndex(card => card.key === unlock.game_key);
        return total + (gameIndex >= 0 ? unlockRequirements[gameIndex] : 0);
    }, 0);
    let remainingEligiblePlays = Math.max(0, Number(qualifyingToday) - usedPlaysForTodayUnlocks);
    let additionalUnlockCount = 0;
    for (let index = existingUnlockRows.length; index < GAME_CARDS.length; index += 1) {
        const requiredPlays = unlockRequirements[index];
        if (remainingEligiblePlays < requiredPlays) break;
        remainingEligiblePlays -= requiredPlays;
        additionalUnlockCount += 1;
    }
    const unlockedCount = Math.min(GAME_CARDS.length, existingUnlockRows.length + additionalUnlockCount);
    const hours = unlockHours(settings);
    const playRequirements = unlockPlayRequirements(settings);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (settings.enabled) {
            for (let index = 0; index < unlockedCount; index += 1) {
                const game = GAME_CARDS[index];
                const existingResult = await client.query(`
                    SELECT id FROM family_earn_unlocks
                    WHERE parent_user_id = $1::bigint AND game_key = $2::text
                `, [parentUserId, game.key]);
                const existing = existingResult.rows[0];
                if (!existing) {
                    const durationHours = hours[index] || hours[hours.length - 1] || 24;
                    await client.query(`
                        INSERT INTO family_earn_unlocks
                            (parent_user_id, game_key, unlocked_at, window_started_at, expires_at)
                        VALUES ($1::bigint, $2::text, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + $3::interval)
                    `, [parentUserId, game.key, `${durationHours} hours`]);
                }
            }

            if (childIds.length) {
                const settledBetsResult = await client.query(`
                    SELECT id, user_id, username, game_type, game_name, stake_amount, actual_win, created_at, updated_at
                    FROM bets
                    WHERE LOWER(TRIM(status)) IN ('settled', 'won', 'lost', 'cashed_out')
                      AND stake_amount >= $1::double precision
                      AND user_id = ANY($2::bigint[])
                    ORDER BY created_at ASC, id ASC
                `, [settings.minimum_stake, childIds]);

                for (const bet of settledBetsResult.rows) {
                    const recordedResult = await client.query(`
                        SELECT id FROM family_earn_ledger
                        WHERE parent_user_id = $1::bigint AND bet_id = $2::bigint
                    `, [parentUserId, bet.id]);
                    const alreadyRecorded = recordedResult.rows[0];
                    if (alreadyRecorded) continue;

                    const gameKey = normalizeGameKey(bet.game_type || bet.game_name);
                    const unlockResult = await client.query(`
                        SELECT expires_at, window_started_at FROM family_earn_unlocks
                        WHERE parent_user_id = $1::bigint AND game_key = $2::text
                          AND window_started_at < $3::timestamptz
                          AND expires_at > COALESCE($4::timestamptz, $5::timestamptz)
                    `, [parentUserId, gameKey, bet.created_at, bet.updated_at, bet.created_at]);
                    const unlock = unlockResult.rows[0];
                    if (!unlock) continue;

                    const stake = Number(bet.stake_amount) || 0;
                    const payout = Number(bet.actual_win) || 0;
                    const platformProfit = await platformProfitForBet(bet, gameKey, stake, payout, client);
                    if (platformProfit <= 0) continue;

                    const earnAmount = settings.earning_mode === 'fixed'
                        ? Math.min(settings.earning_amount, platformProfit)
                        : Math.round(platformProfit * settings.earning_percent / 100 * 100) / 100;
                    if (!Number.isFinite(earnAmount) || earnAmount <= 0) continue;

                    await client.query(`
                        INSERT INTO family_earn_ledger
                            (parent_user_id, child_user_id, bet_id, stake, platform_profit,
                             earn_amount, reward_wallet, game_type)
                        VALUES ($1::bigint, $2::bigint, $3::bigint, $4::double precision,
                                $5::double precision, $6::double precision, $7::text, $8::text)
                    `, [parentUserId, bet.user_id, bet.id, stake, platformProfit, earnAmount,
                        settings.reward_wallet, bet.game_type || bet.game_name || '']);

                    const walletColumn = settings.reward_wallet === 'balance' ? 'balance' : 'bonus_balance';
                    await client.query(`UPDATE users SET ${walletColumn} = COALESCE(${walletColumn}, 0) + $1::double precision WHERE id = $2::bigint`,
                        [earnAmount, parentUserId]);
                }
            }
        }

        if (childIds.length) {
            const expiredUnlocksResult = await client.query(`
                SELECT game_key, expires_at
                FROM family_earn_unlocks
                WHERE parent_user_id = $1::bigint AND expires_at <= CURRENT_TIMESTAMP
            `, [parentUserId]);

            for (const unlock of expiredUnlocksResult.rows) {
                const gameIndex = GAME_CARDS.findIndex(card => card.key === unlock.game_key);
                if (gameIndex < 0) continue;
                const requiredPlays = playRequirements[gameIndex] ||
                    playRequirements[playRequirements.length - 1] || 5;
                const completedBetsResult = await client.query(`
                    SELECT game_type, game_name
                    FROM bets
                    WHERE LOWER(TRIM(status)) IN ('settled', 'won', 'lost', 'cashed_out')
                      AND stake_amount >= $1::double precision
                      AND COALESCE(updated_at, created_at) >= $2::timestamptz
                      AND user_id = ANY($3::bigint[])
                `, [settings.minimum_stake, unlock.expires_at, childIds]);
                const qualifyingPlays = completedBetsResult.rows.filter(bet =>
                    normalizeGameKey(bet.game_type || bet.game_name) === unlock.game_key
                ).length;

                if (qualifyingPlays >= requiredPlays) {
                    const durationHours = hours[gameIndex] || hours[hours.length - 1] || 24;
                    await client.query(`
                        UPDATE family_earn_unlocks
                        SET window_started_at = CURRENT_TIMESTAMP,
                            expires_at = CURRENT_TIMESTAMP + $1::interval
                        WHERE parent_user_id = $2::bigint AND game_key = $3::text
                    `, [`${durationHours} hours`, parentUserId, unlock.game_key]);
                }
            }
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('Family Earn transaction rollback failed:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }

        const unlockResult = await pool.query(`
            SELECT game_key, unlocked_at, window_started_at, expires_at
            FROM family_earn_unlocks
            WHERE parent_user_id = $1::bigint
        `, [parentUserId]);
        const unlockRows = unlockResult.rows;
        const unlockedKeys = new Set(unlockRows.map(row => row.game_key));
        const cards = GAME_CARDS.map((card, index) => {
            const unlock = unlockRows.find(row => row.game_key === card.key);
            const expiresAt = unlock && Date.parse(`${String(unlock.expires_at).replace(' ', 'T')}Z`);
            const open = Boolean(settings.enabled && unlock && Number.isFinite(expiresAt) && expiresAt > Date.now());
            return {
                ...card,
                position: index + 1,
                unlocked: unlockedKeys.has(card.key),
                open,
                unlockedAt: unlock ? unlock.unlocked_at : null,
                expiresAt: unlock ? unlock.expires_at : null,
                requiredGames: unlockRequirements[index],
                requiredPlaysToRenew: playRequirements[index] ||
                    playRequirements[playRequirements.length - 1] || 5
            };
        });

        const earningsResult = await pool.query(`
            SELECT l.*, u.fullname, u.username
            FROM family_earn_ledger l
            JOIN users u ON u.id = l.child_user_id
            WHERE l.parent_user_id = $1::bigint
            ORDER BY l.created_at DESC, l.id DESC
            LIMIT 100
        `, [parentUserId]);
        const earnings = earningsResult.rows;
        const summaryResult = await pool.query(`
            SELECT COUNT(*) AS earning_count,
                   COALESCE(SUM(platform_profit), 0) AS platform_profit,
                   COALESCE(SUM(earn_amount), 0) AS family_earned
            FROM family_earn_ledger
            WHERE parent_user_id = $1::bigint
        `, [parentUserId]);
        const summary = summaryResult.rows[0];

    return {
        settings,
        children: childRows,
        unlockedCount,
        cards,
        earnings,
        summary: {
            earningCount: Number(summary.earning_count),
            platformProfit: Number(summary.platform_profit),
            familyEarned: Number(summary.family_earned),
            netProfit: Number(summary.platform_profit) - Number(summary.family_earned),
            qualifyingToday: Number(qualifyingToday)
        }
    };
}

async function processFamilyEarnForChildren(childUserIds) {
    await Promise.all([tablesReady, referralAPI.tablesReady]);
    const childIds = [...new Set((Array.isArray(childUserIds) ? childUserIds : [])
        .map(Number)
        .filter(userId => Number.isSafeInteger(userId) && userId > 0))];
    if (!childIds.length) return 0;

    const parentsResult = await pool.query(`
        SELECT DISTINCT referrer_user_id
        FROM referral_records
        WHERE referred_user_id = ANY($1::bigint[])
    `, [[childIds]]);
    const parentRows = parentsResult.rows;
    for (const row of parentRows) await processFamilyEarn(Number(row.referrer_user_id));
    return parentRows.length;
}

router.use((req, res, next) => {
    Promise.all([tablesReady, referralAPI.tablesReady]).then(() => next()).catch(error => {
        console.error('Family Earn initialization failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Family Earn is unavailable' });
    });
});

router.get('/me', async (req, res) => {
        try {
            const claims = await getAppClaims(req, res);
            if (!claims) return;
            const code = await getOrCreateFamilyCode(claims.userId);
            const result = await processFamilyEarn(claims.userId);
            const signedInResult = await pool.query('SELECT fullname, username FROM users WHERE id = $1::bigint', [claims.userId]);
            const signedInUser = signedInResult.rows[0];
            const familyResult = await pool.query(`
                SELECT parent.fullname, parent.username
                FROM referral_records r
                JOIN users parent ON parent.id = r.referrer_user_id
                WHERE r.referred_user_id = $1::bigint
                ORDER BY r.created_at ASC LIMIT 1
            `, [claims.userId]);
            const family = familyResult.rows[0];
            res.json({
                success: true,
                parent: family || signedInUser || { fullname: '', username: claims.username },
                familyRole: family ? 'child' : 'parent',
                code,
                shareUrl: `/auth.html?mode=signup&ref=${encodeURIComponent(code)}`,
                ...result
            });
        } catch (error) {
            console.error('Could not load Family Earn:', error.message);
            res.status(500).json({ success: false, message: 'Could not load Family Earn' });
        }
});

router.get('/history', async (req, res) => {
        try {
            const claims = await getAppClaims(req, res);
            if (!claims) return;
            const page = Math.max(1, Number(req.query.page) || 1);
            const limit = 20;
            const offset = (page - 1) * limit;
            const totalResult = await pool.query(`
                SELECT COUNT(*) AS count FROM family_earn_ledger WHERE parent_user_id = $1::bigint
            `, [claims.userId]);
            const total = totalResult.rows[0].count;
            const rowsResult = await pool.query(`
                SELECT l.*, u.fullname, u.username
                FROM family_earn_ledger l
                JOIN users u ON u.id = l.child_user_id
                WHERE l.parent_user_id = $1::bigint
                ORDER BY l.created_at DESC, l.id DESC
                LIMIT $2::integer OFFSET $3::integer
            `, [claims.userId, limit, offset]);
            res.json({
                success: true,
                history: rowsResult.rows,
                page,
                pages: Math.max(1, Math.ceil(Number(total) / limit))
            });
        } catch (error) {
            console.error('Could not load Family Earn history:', error.message);
            res.status(500).json({ success: false, message: 'Could not load earning history' });
        }
});

router.get('/admin/settings', requireRootAdmin(), async (req, res) => {
    res.json({ success: true, settings: await readSettings(), gameCards: GAME_CARDS });
});

router.put('/admin/settings', requireRootAdmin(true), async (req, res) => {
        const body = req.body || {};
        const requiredGames = Number(body.required_games);
        const gameUnlockRequirementsInput = String(body.game_unlock_requirements || '').split(',')
            .map(value => Number(value.trim()));
        const minimumStake = Number(body.minimum_stake);
        const earningMode = String(body.earning_mode || '');
        const earningPercent = Number(body.earning_percent);
        const earningAmount = Number(body.earning_amount);
        const rewardWallet = String(body.reward_wallet || '');
        const unlockHoursInput = String(body.unlock_hours || '').split(',')
            .map(value => Number(value.trim()));
        const unlockPlayRequirementsInput = String(body.unlock_play_requirements || '').split(',')
            .map(value => Number(value.trim()));

        if (!Number.isInteger(requiredGames) || requiredGames < 1 || requiredGames > 1000 ||
            gameUnlockRequirementsInput.length !== GAME_CARDS.length ||
            gameUnlockRequirementsInput.some(value => !Number.isInteger(value) || value < 1 || value > 1000) ||
            !Number.isFinite(minimumStake) || minimumStake < 0 ||
            !['percent', 'fixed'].includes(earningMode) ||
            !Number.isFinite(earningPercent) || earningPercent < 0 || earningPercent > 100 ||
            !Number.isFinite(earningAmount) || earningAmount < 0 ||
            !['balance', 'bonus_balance'].includes(rewardWallet) ||
            unlockHoursInput.length === 0 || unlockHoursInput.length > GAME_CARDS.length ||
            unlockHoursInput.some(value => !Number.isInteger(value) || value < 1 || value > 168) ||
            unlockPlayRequirementsInput.length !== unlockHoursInput.length ||
            unlockPlayRequirementsInput.some(value => !Number.isInteger(value) || value < 1 || value > 1000)) {
            return res.status(400).json({ success: false, message: 'Check all Family Earn settings values' });
        }

        try {
            await pool.query(`UPDATE family_earn_settings SET
                enabled = $1::integer, required_games = $2::integer, game_unlock_requirements = $3::text,
                minimum_stake = $4::double precision, earning_mode = $5::text,
                earning_percent = $6::double precision, earning_amount = $7::double precision,
                reward_wallet = $8::text, unlock_hours = $9::text,
                unlock_play_requirements = $10::text,
                updated_at = CURRENT_TIMESTAMP
                WHERE id = 1`, [
                body.enabled === true || body.enabled === 1 || body.enabled === '1' ? 1 : 0,
                requiredGames,
                gameUnlockRequirementsInput.join(','),
                Math.round(minimumStake * 100) / 100,
                earningMode,
                Math.round(earningPercent * 100) / 100,
                Math.round(earningAmount * 100) / 100,
                rewardWallet,
                unlockHoursInput.join(','),
                unlockPlayRequirementsInput.join(',')
            ]);
            res.json({ success: true, settings: await readSettings(), gameCards: GAME_CARDS });
        } catch (error) {
            console.error('Could not save Family Earn settings:', error.message);
            res.status(500).json({ success: false, message: 'Could not save Family Earn settings' });
        }
});

module.exports = router;
module.exports.tablesReady = tablesReady;
module.exports.GAME_CARDS = GAME_CARDS;
module.exports.processFamilyEarnForChildren = processFamilyEarnForChildren;
