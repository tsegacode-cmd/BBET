const crypto = require('crypto');
const express = require('express');
const dbModule = require('../database/db');
const authToken = require('./auth-token');

const router = express.Router();
const { pool } = dbModule;
const READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);
const DEFAULT_SETTINGS = {
    enabled: true,
    referrer_reward: 50,
    referee_reward: 0,
    reward_wallet: 'bonus_balance'
};

router.use(express.json({ limit: '32kb' }));

const tablesReady = Promise.resolve().then(async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS referral_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            enabled INTEGER NOT NULL DEFAULT 1,
            referrer_reward REAL NOT NULL DEFAULT 50,
            referee_reward REAL NOT NULL DEFAULT 0,
            reward_wallet TEXT NOT NULL DEFAULT 'balance',
            updated_by TEXT,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS referral_codes (
            user_id BIGINT PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS referral_records (
            id BIGSERIAL PRIMARY KEY,
            referrer_user_id BIGINT NOT NULL,
            referred_user_id BIGINT NOT NULL UNIQUE,
            referral_code TEXT NOT NULL,
            referrer_reward REAL NOT NULL DEFAULT 0,
            referee_reward REAL NOT NULL DEFAULT 0,
            reward_wallet TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            rewarded_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_referral_records_referrer
            ON referral_records(referrer_user_id, created_at);
    `);
    await pool.query(`INSERT INTO referral_settings
        (id, enabled, referrer_reward, referee_reward, reward_wallet)
        VALUES (1, $1::integer, $2::double precision, $3::double precision, $4::text) ON CONFLICT DO NOTHING`, [
        DEFAULT_SETTINGS.enabled ? 1 : 0,
        DEFAULT_SETTINGS.referrer_reward,
        DEFAULT_SETTINGS.referee_reward,
        DEFAULT_SETTINGS.reward_wallet
    ]);
    await pool.query(`UPDATE referral_settings SET reward_wallet = 'bonus_balance'
        WHERE id = 1 AND reward_wallet = 'balance' AND COALESCE(updated_by, '') = ''`);
});

async function readSettings() {
    const result = await pool.query(`SELECT enabled, referrer_reward, referee_reward, reward_wallet, updated_at
        FROM referral_settings WHERE id = 1`);
    const row = result.rows[0];
    if (!row) throw new Error('Referral settings are not initialized');
    return {
        enabled: Boolean(row.enabled),
        referrer_reward: Number(row.referrer_reward),
        referee_reward: Number(row.referee_reward),
        reward_wallet: row.reward_wallet,
        updated_at: row.updated_at
    };
}

function getAppClaims(req, res) {
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            const userId = claims && Number(claims.uid);
            if (error || !claims || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
                res.status(401).json({ success: false, message: error || 'Sign in to access referrals' });
                return resolve(null);
            }
            resolve({ userId });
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
            const roles = write ? WRITE_ROLES : READ_ROLES;
            if (error || !claims || claims.scope !== 'root-admin' || !roles.has(claims.role)) {
                return res.status(error ? 401 : 403).json({
                    success: false,
                    message: error || (write ? 'You do not have permission to manage referrals' : 'Admin sign-in required')
                });
            }
            req.rootAdmin = { username: claims.uname, role: claims.role };
            next();
        });
    };
}

async function getOrCreateReferralCode(userId, queryable = pool) {
    await tablesReady;
    const existingResult = await queryable.query('SELECT code FROM referral_codes WHERE user_id = $1::bigint', [userId]);
    const existing = existingResult.rows[0];
    if (existing) return existing.code;

    for (let attempt = 0; attempt < 5; attempt++) {
        const code = crypto.randomBytes(5).toString('hex').toUpperCase();
        const inserted = await queryable.query(
            `INSERT INTO referral_codes (user_id, code)
             VALUES ($1::bigint, $2::text)
             ON CONFLICT DO NOTHING
             RETURNING code`,
            [userId, code]
        );
        if (inserted.rows[0]) return inserted.rows[0].code;
        const concurrentResult = await queryable.query(
            'SELECT code FROM referral_codes WHERE user_id = $1::bigint',
            [userId]
        );
        const concurrentCode = concurrentResult.rows[0];
        if (concurrentCode) return concurrentCode.code;
    }
    throw new Error('Could not generate a unique referral code');
}

function normalizeSettings(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'Referral settings are required' };
    }
    if (![true, false, 0, 1, '0', '1'].includes(input.enabled)) {
        return { error: 'Enable must be true or false' };
    }
    if (input.referrer_reward == null || String(input.referrer_reward).trim() === '' ||
        input.referee_reward == null || String(input.referee_reward).trim() === '') {
        return { error: 'Both reward amounts are required' };
    }
    const enabled = input.enabled === true || input.enabled === 1 || input.enabled === '1';
    const referrerReward = Number(input.referrer_reward);
    const refereeReward = Number(input.referee_reward);
    const rewardWallet = String(input.reward_wallet || '');
    if (!Number.isFinite(referrerReward) || referrerReward < 0 || referrerReward > 100000) {
        return { error: 'Referrer reward must be between 0 and 100000' };
    }
    if (!Number.isFinite(refereeReward) || refereeReward < 0 || refereeReward > 100000) {
        return { error: 'New user reward must be between 0 and 100000' };
    }
    if (!['balance', 'bonus_balance'].includes(rewardWallet)) {
        return { error: 'Choose a valid reward wallet' };
    }
    return {
        settings: {
            enabled,
            referrer_reward: Math.round(referrerReward * 100) / 100,
            referee_reward: Math.round(refereeReward * 100) / 100,
            reward_wallet: rewardWallet
        }
    };
}

router.use((req, res, next) => {
    tablesReady.then(next).catch(error => {
        console.error('Referral tables initialization failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Referral service is unavailable' });
    });
});

router.get('/me', async (req, res) => {
    try {
        const claims = await getAppClaims(req, res);
        if (!claims) return;
        const code = await getOrCreateReferralCode(claims.userId);
        const summaryResult = await pool.query(`SELECT COUNT(*) AS invited,
            COALESCE(SUM(CASE WHEN status = 'rewarded' THEN referrer_reward ELSE 0 END), 0) AS earned
            FROM referral_records WHERE referrer_user_id = $1::bigint`, [claims.userId]);
        const referralsResult = await pool.query(`SELECT u.username, r.referrer_reward, r.reward_wallet, r.status, r.created_at
            FROM referral_records r
            JOIN users u ON u.id = r.referred_user_id
            WHERE r.referrer_user_id = $1::bigint
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT 100`, [claims.userId]);
        res.json({ success: true, settings: await readSettings(), code,
            summary: summaryResult.rows[0], referrals: referralsResult.rows });
    } catch (error) {
        console.error('Could not load player referrals:', error.message);
        res.status(500).json({ success: false, message: 'Could not load your referral information' });
    }
});

router.get('/admin/settings', requireRootAdmin(), async (req, res) => {
    try {
        res.json({ success: true, settings: await readSettings() });
    } catch (error) {
        console.error('Could not load referral settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load referral settings' });
    }
});

router.put('/admin/settings', requireRootAdmin(true), async (req, res) => {
    const normalized = normalizeSettings(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    try {
        const settings = normalized.settings;
        await pool.query(`UPDATE referral_settings SET enabled = $1::integer, referrer_reward = $2::double precision,
            referee_reward = $3::double precision, reward_wallet = $4::text, updated_by = $5::text,
            updated_at = CURRENT_TIMESTAMP WHERE id = 1`, [
            settings.enabled ? 1 : 0,
            settings.referrer_reward,
            settings.referee_reward,
            settings.reward_wallet,
            req.rootAdmin.username || null
        ]);
        res.json({ success: true, settings: await readSettings() });
    } catch (error) {
        console.error('Could not save referral settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save referral settings' });
    }
});

router.get('/admin/summary', requireRootAdmin(), async (req, res) => {
    try {
        const summaryResult = await pool.query(`SELECT COUNT(*) AS total_referrals,
            COUNT(DISTINCT referrer_user_id) AS active_referrers,
            COALESCE(SUM(CASE WHEN status = 'rewarded' THEN referrer_reward + referee_reward ELSE 0 END), 0) AS total_rewards
            FROM referral_records`);
        const referralsResult = await pool.query(`SELECT r.id, r.referral_code, r.referrer_reward, r.referee_reward,
            r.reward_wallet, r.status, r.created_at, referrer.username AS referrer_username,
            referred.username AS referred_username
            FROM referral_records r
            JOIN users referrer ON referrer.id = r.referrer_user_id
            JOIN users referred ON referred.id = r.referred_user_id
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT 250`);
        res.json({ success: true, summary: summaryResult.rows[0], referrals: referralsResult.rows });
    } catch (error) {
        console.error('Could not load referral report:', error.message);
        res.status(500).json({ success: false, message: 'Could not load the referral report' });
    }
});

async function applySignupReferral(tx, referredUserId, rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return { applied: false };
    const invalidCode = () => Object.assign(new Error('Referral code is invalid'), { status: 400 });
    if (!/^[A-F0-9]{10}$/.test(code)) throw invalidCode();

    const referrer = await tx.get('SELECT user_id FROM referral_codes WHERE code = $1::text', [code]);
    if (!referrer) throw invalidCode();
    const referrerUserId = Number(referrer.user_id);
    if (!Number.isSafeInteger(referrerUserId) || referrerUserId < 1 ||
        referrerUserId === referredUserId) throw invalidCode();
    const settings = await tx.get(`SELECT enabled, referrer_reward, referee_reward, reward_wallet
        FROM referral_settings WHERE id = 1`);
    const enabled = Boolean(settings && settings.enabled);
    const parsedReferrerReward = enabled ? Number(settings.referrer_reward) : 0;
    const parsedRefereeReward = enabled ? Number(settings.referee_reward) : 0;
    const referrerReward = Number.isFinite(parsedReferrerReward) ? parsedReferrerReward : 0;
    const refereeReward = Number.isFinite(parsedRefereeReward) ? parsedRefereeReward : 0;
    const rewardWallet = settings ? settings.reward_wallet : 'balance';
    const status = enabled ? 'rewarded' : 'disabled';
    const rewardedAt = enabled ? new Date().toISOString() : null;

    if (enabled) {
        const walletColumn = rewardWallet === 'bonus_balance' ? 'bonus_balance' : 'balance';
        await tx.run(`UPDATE users SET ${walletColumn} = COALESCE(${walletColumn}, 0) + $1::double precision WHERE id = $2::bigint`,
            [referrerReward, referrerUserId]);
        await tx.run(`UPDATE users SET ${walletColumn} = COALESCE(${walletColumn}, 0) + $1::double precision WHERE id = $2::bigint`,
            [refereeReward, referredUserId]);
    }
    await tx.run(`INSERT INTO referral_records
        (referrer_user_id, referred_user_id, referral_code, referrer_reward, referee_reward,
         reward_wallet, status, rewarded_at)
        VALUES ($1::bigint, $2::bigint, $3::text, $4::double precision, $5::double precision,
                $6::text, $7::text, $8::timestamptz)`, [
        referrerUserId, referredUserId, code, referrerReward, refereeReward,
        rewardWallet, status, rewardedAt
    ]);
    return { applied: true, rewarded: enabled };
}

module.exports = router;
module.exports.tablesReady = tablesReady;
module.exports.getOrCreateReferralCode = getOrCreateReferralCode;
module.exports.applySignupReferral = applySignupReferral;
