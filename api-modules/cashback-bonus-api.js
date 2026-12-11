const express = require('express');
const { pool } = require('../database/db');
const authToken = require('./auth-token');

const router = express.Router();
const READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);

function run(db, sql, params = []) {
    return db.query(sql, params).then(result => ({
        changes: result.rowCount,
        lastID: result.rows[0] && result.rows[0].id,
        rows: result.rows
    }));
}

function get(db, sql, params = []) {
    return db.query(sql, params).then(result => result.rows[0]);
}

function all(db, sql, params = []) {
    return db.query(sql, params).then(result => result.rows);
}

async function initTables() {
        const db = pool;
        await db.query(`
            CREATE TABLE IF NOT EXISTS cashback_campaigns (
                id BIGSERIAL PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                period_type TEXT NOT NULL CHECK (period_type IN ('date_range', 'weekly')),
                period_frequency TEXT NOT NULL DEFAULT 'custom',
                start_date TEXT NOT NULL,
                end_date TEXT NOT NULL,
                cashback_percent REAL NOT NULL,
                max_cashback REAL NOT NULL,
                min_deposit REAL NOT NULL DEFAULT 0,
                reward_mode TEXT NOT NULL DEFAULT 'loss_cashback',
                bonus_amount REAL NOT NULL DEFAULT 0,
                game_scope TEXT NOT NULL DEFAULT '["standard"]',
                status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_cashback_campaign_status_dates
                ON cashback_campaigns(status, start_date, end_date);
            CREATE TABLE IF NOT EXISTS cashback_bonus_claims (
                id BIGSERIAL PRIMARY KEY,
                campaign_id BIGINT NOT NULL,
                user_id BIGINT NOT NULL,
                period_start TEXT NOT NULL,
                period_end TEXT NOT NULL,
                eligible_loss REAL NOT NULL,
                cashback_amount REAL NOT NULL,
                claimed_at TEXT NOT NULL,
                notified_at TEXT,
                UNIQUE(campaign_id, user_id, period_start, period_end)
            );
            CREATE INDEX IF NOT EXISTS idx_cashback_claims_user
                ON cashback_bonus_claims(user_id, claimed_at);
            CREATE TABLE IF NOT EXISTS cashback_bonus_period_runs (
                campaign_id BIGINT NOT NULL,
                period_start TEXT NOT NULL,
                period_end TEXT NOT NULL,
                settled_at TEXT NOT NULL,
                PRIMARY KEY(campaign_id, period_start, period_end)
            );
            CREATE TABLE IF NOT EXISTS cashback_bonus_wallet_ledger (
                id BIGSERIAL PRIMARY KEY,
                claim_id BIGINT NOT NULL UNIQUE,
                user_id BIGINT NOT NULL,
                amount REAL NOT NULL,
                wallet_before REAL NOT NULL,
                wallet_after REAL NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS first_deposit_bonus_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
                reward_type TEXT NOT NULL DEFAULT 'fixed' CHECK (reward_type IN ('fixed', 'percentage')),
                reward_amount REAL NOT NULL DEFAULT 0,
                reward_percent REAL NOT NULL DEFAULT 0,
                max_bonus REAL NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO first_deposit_bonus_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
            CREATE TABLE IF NOT EXISTS first_deposit_bonus_claims (
                user_id BIGINT PRIMARY KEY,
                deposit_transaction_id BIGINT NOT NULL UNIQUE,
                bonus_amount REAL NOT NULL,
                created_at TEXT NOT NULL
            );
        `);
        const columnsResult = await db.query(`SELECT column_name AS name
                    FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'cashback_campaigns'`);
        const existing = new Set(columnsResult.rows.map(column => column.name));
        const additions = [
            ['period_frequency', "TEXT NOT NULL DEFAULT 'custom'"],
            ['min_deposit', 'REAL NOT NULL DEFAULT 0'],
            ['reward_mode', "TEXT NOT NULL DEFAULT 'loss_cashback'"],
            ['bonus_amount', 'REAL NOT NULL DEFAULT 0'],
            ['game_scope', `TEXT NOT NULL DEFAULT '["standard"]'`]
        ];
        for (const [name, definition] of additions) {
            if (!existing.has(name)) await db.query(`ALTER TABLE cashback_campaigns ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
        }
        const claimColumns = await db.query(`SELECT column_name AS name
                    FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'cashback_bonus_claims'`);
        if (!claimColumns.rows.some(column => column.name === 'notified_at')) {
            await db.query('ALTER TABLE cashback_bonus_claims ADD COLUMN IF NOT EXISTS notified_at TEXT');
            await db.query('UPDATE cashback_bonus_claims SET notified_at = claimed_at WHERE notified_at IS NULL');
        }
        await db.query(`UPDATE cashback_campaigns
                    SET period_frequency = CASE WHEN period_type = 'weekly' THEN 'weekly' ELSE 'custom' END
                    WHERE period_frequency = 'custom' AND period_type = 'weekly'`);
        await db.query(`
                    CREATE OR REPLACE FUNCTION apply_first_deposit_bonus()
                    RETURNS TRIGGER LANGUAGE plpgsql AS $function$
                    DECLARE
                        bonus_amount REAL;
                        old_status TEXT;
                        bonus_before REAL;
                        bonus_after REAL;
                    BEGIN
                        IF LOWER(TRIM(COALESCE(NEW.transaction_type, ''))) <> 'deposit'
                           OR LOWER(TRIM(COALESCE(NEW.status, ''))) <> 'completed' THEN
                            RETURN NEW;
                        END IF;
                        IF TG_OP = 'UPDATE' THEN
                            old_status := LOWER(TRIM(COALESCE(OLD.status, '')));
                            IF old_status = 'completed' THEN
                                RETURN NEW;
                            END IF;
                        END IF;
                        IF EXISTS (
                            SELECT 1 FROM transactions t
                            WHERE t.user_id = NEW.user_id AND t.id <> NEW.id
                              AND LOWER(TRIM(COALESCE(t.transaction_type, ''))) = 'deposit'
                              AND LOWER(TRIM(COALESCE(t.status, ''))) = 'completed'
                        ) THEN
                            RETURN NEW;
                        END IF;
                        SELECT CASE WHEN s.reward_type = 'fixed' THEN s.reward_amount
                                    ELSE LEAST(NEW.amount * s.reward_percent / 100, s.max_bonus) END
                        INTO bonus_amount
                        FROM first_deposit_bonus_settings s
                        WHERE s.id = 1 AND s.enabled = 1;
                        IF bonus_amount IS NULL OR bonus_amount <= 0 THEN
                            RETURN NEW;
                        END IF;
                        INSERT INTO first_deposit_bonus_claims
                            (user_id, deposit_transaction_id, bonus_amount, created_at)
                        VALUES (NEW.user_id, NEW.id, bonus_amount, CURRENT_TIMESTAMP)
                        ON CONFLICT DO NOTHING;
                        IF NOT FOUND THEN
                            RETURN NEW;
                        END IF;
                        UPDATE users
                        SET bonus_balance = ROUND(COALESCE(bonus_balance, 0) + bonus_amount, 2),
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = NEW.user_id
                        RETURNING bonus_balance - bonus_amount, bonus_balance
                        INTO bonus_before, bonus_after;
                        IF NOT FOUND THEN
                            RETURN NEW;
                        END IF;
                        INSERT INTO transactions
                            (user_id, username, transaction_type, amount, method, reference,
                             balance_before, balance_after, status, created_at)
                        SELECT NEW.user_id, COALESCE(u.username, ''),
                               'first_deposit_bonus', bonus_amount, 'wallet',
                               'first-deposit-bonus:' || NEW.id,
                               bonus_before,
                               bonus_after,
                               'completed', CURRENT_TIMESTAMP
                        FROM users u WHERE u.id = NEW.user_id;
                        RETURN NEW;
                    END;
                    $function$;
                    DROP TRIGGER IF EXISTS trg_first_deposit_bonus_apply ON transactions;
                    CREATE TRIGGER trg_first_deposit_bonus_apply
                    AFTER INSERT OR UPDATE ON transactions
                    FOR EACH ROW EXECUTE FUNCTION apply_first_deposit_bonus();
                `);
}

const tablesReady = initTables();

router.use(express.json());
router.use((req, res, next) => {
    tablesReady.then(next).catch(error => {
        console.error('Cashback Bonus tables initialization failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Cashback Bonus service is unavailable' });
    });
});

function requireAppUser(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = Number(claims && claims.uid);
        if (error || !Number.isSafeInteger(userId) || userId <= 0 || !claims || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to access Cashback Bonus' });
        }
        req.appUserId = userId;
        next();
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
                    message: error || (write ? 'You do not have permission to manage Cashback Bonus' : 'Admin sign-in required')
                });
            }
            next();
        });
    };
}

function dateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateCampaign(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'A campaign is required' };
    const title = String(input.title || '').trim().slice(0, 120);
    const description = String(input.description || '').trim().slice(0, 1000);
    const periodFrequency = String(input.period_frequency || input.period_type || '');
    const startDate = String(input.start_date || '');
    const endDate = String(input.end_date || '');
    const cashbackPercent = Number(input.cashback_percent);
    const maxCashback = Number(input.max_cashback);
    const minDeposit = Number(input.min_deposit || 0);
    const rewardMode = String(input.reward_mode || 'loss_cashback');
    const bonusAmount = Number(input.bonus_amount || 0);
    const gameScope = Array.isArray(input.game_scope) ? input.game_scope : ['standard'];
    const status = String(input.status || 'active');

    if (!title) return { error: 'Campaign title is required' };
    if (!['daily', 'weekly', 'custom', 'date_range'].includes(periodFrequency)) return { error: 'Choose a valid campaign schedule' };
    if (!dateOnly(startDate) || !dateOnly(endDate) || startDate > endDate) {
        return { error: 'Choose a valid date range with the start date on or before the end date' };
    }
    if (!Number.isFinite(cashbackPercent) || cashbackPercent <= 0 || cashbackPercent > 100) {
        return { error: 'Cashback percentage must be greater than 0 and no more than 100' };
    }
    if (!Number.isFinite(maxCashback) || maxCashback <= 0 || maxCashback > 100000000) {
        return { error: 'Maximum cashback must be greater than 0 ETB' };
    }
    if (!Number.isFinite(minDeposit) || minDeposit < 0 || minDeposit > 100000000) {
        return { error: 'Minimum deposit must be zero or greater' };
    }
    if (!['loss_cashback', 'fixed_deposit_bonus', 'percent_deposit_bonus'].includes(rewardMode)) {
        return { error: 'Choose a valid Cashback Bonus reward type' };
    }
    if (rewardMode === 'fixed_deposit_bonus' &&
        (!Number.isFinite(bonusAmount) || bonusAmount <= 0 || bonusAmount > 100000000)) {
        return { error: 'Enter a fixed bonus amount greater than 0 ETB' };
    }
    const allowedScopes = new Set(['standard', 'virtual_football', 'sport_prediction']);
    if (!gameScope.length || gameScope.some(scope => !allowedScopes.has(scope)) || new Set(gameScope).size !== gameScope.length) {
        return { error: 'Choose at least one valid game category' };
    }
    if (!['active', 'inactive'].includes(status)) return { error: 'Choose a valid campaign status' };
    return {
        value: {
            title, description,
            period_type: periodFrequency === 'weekly' ? 'weekly' : 'date_range',
            period_frequency: periodFrequency === 'date_range' ? 'custom' : periodFrequency,
            start_date: startDate, end_date: endDate,
            cashback_percent: cashbackPercent, max_cashback: maxCashback, min_deposit: minDeposit,
            reward_mode: rewardMode, bonus_amount: rewardMode === 'fixed_deposit_bonus' ? bonusAmount : 0,
            game_scope: gameScope, status
        }
    };
}

function parseGameScope(value) {
    try {
        const scopes = Array.isArray(value) ? value : JSON.parse(value || '["standard"]');
        return Array.isArray(scopes)
            ? scopes.filter(scope => ['standard', 'virtual_football', 'sport_prediction'].includes(scope))
            : ['standard'];
    } catch (error) {
        return ['standard'];
    }
}

function getEastAfricaTime(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return {
        date: `${values.year}-${values.month}-${values.day}`,
        hour: Number(values.hour),
        minute: Number(values.minute)
    };
}

function isPeriodClosed(endDate, today, now) {
    if (endDate < today) return true;
    const localTime = getEastAfricaTime(now);
    return endDate === today && localTime.hour >= 23;
}

function serializeCampaign(campaign) {
    return {
        ...campaign,
        period_frequency: campaign.period_frequency || (campaign.period_type === 'weekly' ? 'weekly' : 'custom'),
        min_deposit: Number(campaign.min_deposit) || 0,
        reward_mode: campaign.reward_mode || 'loss_cashback',
        bonus_amount: Number(campaign.bonus_amount) || 0,
        game_scope: parseGameScope(campaign.game_scope)
    };
}

function buildPeriods(campaign, today) {
    const periods = [];
    const frequency = campaign.period_frequency || (campaign.period_type === 'weekly' ? 'weekly' : 'custom');
    if (frequency === 'custom') {
        periods.push({ start: campaign.start_date, end: campaign.end_date });
        return periods;
    }

    const cursor = new Date(`${campaign.start_date}T00:00:00.000Z`);
    const last = new Date(`${campaign.end_date}T00:00:00.000Z`);
    while (cursor <= last) {
        const day = cursor.getUTCDay();
        const periodStart = new Date(cursor);
        const periodEnd = new Date(cursor);
        if (frequency === 'daily') {
            periodEnd.setTime(periodStart.getTime());
        } else {
            periodEnd.setUTCDate(periodEnd.getUTCDate() + 6);
            periodEnd.setUTCDate(periodEnd.getUTCDate() - (day === 0 ? 6 : day - 1));
        }
        if (periodEnd > last) periodEnd.setTime(last.getTime());
        const start = periodStart.toISOString().slice(0, 10);
        const end = periodEnd.toISOString().slice(0, 10);
        periods.push({ start, end });
        cursor.setUTCDate(periodEnd.getUTCDate() + 1);
        if (periods.length > 3660) throw new Error('Campaign schedule exceeds the supported number of periods');
    }
    return periods.map(period => ({ ...period, closed: period.end < today }));
}

async function getCashbackMetrics(db, userId, period, gameScope) {
    const scope = parseGameScope(gameScope);
    const calculations = [];
    if (scope.includes('standard')) {
        calculations.push(get(db, `SELECT COALESCE(SUM(COALESCE(stake_amount, 0)) - SUM(COALESCE(actual_win, 0)), 0) AS loss
            FROM bets
            WHERE user_id = $1
              AND LOWER(TRIM(COALESCE(status, ''))) IN ('settled', 'won', 'lost')
              AND LOWER(TRIM(COALESCE(game_type, ''))) NOT IN (
                  'sports', 'sport-prediction', 'sport_prediction', 'virtual', 'virtual football', 'virtual-football', 'virtual_football'
              )
              AND CAST(updated_at AS DATE) >= $2 AND CAST(updated_at AS DATE) <= $3`,
        [userId, period.start, period.end]));
    }
    if (scope.includes('virtual_football')) {
        calculations.push(get(db, `SELECT COALESCE(SUM(net_loss), 0) AS loss FROM (
                SELECT
                    MAX(COALESCE(stake, 0)) -
                        CASE WHEN MIN(CASE WHEN LOWER(TRIM(status)) = 'won' THEN 1 ELSE 0 END) = 1
                            THEN MAX(COALESCE(stake, 0)) * MAX(COALESCE(combined_odds, odds, 1))
                            ELSE 0 END AS net_loss
                FROM virtual_football_bets
                WHERE user_id = $1
                GROUP BY COALESCE(slip_id, CAST(id AS TEXT))
                HAVING SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) NOT IN ('won', 'lost') THEN 1 ELSE 0 END) = 0
                    AND CAST(MAX(updated_at) AS DATE) >= $2 AND CAST(MAX(updated_at) AS DATE) <= $3
            )`,
        [userId, period.start, period.end]));
    }
    if (scope.includes('sport_prediction')) {
        calculations.push(get(db, `SELECT COALESCE(SUM(COALESCE(stake, 0)) -
                    SUM(COALESCE(payout, 0)) - SUM(COALESCE(cashback, 0)), 0) AS loss
            FROM sport_prediction_slips
            WHERE user_id = $1 AND LOWER(TRIM(COALESCE(status, ''))) IN ('won', 'lost')
              AND CAST(COALESCE(settled_at, created_at) AS DATE) >= $2
              AND CAST(COALESCE(settled_at, created_at) AS DATE) <= $3`,
        [userId, period.start, period.end]));
    }
    calculations.push(get(db, `SELECT COALESCE(SUM(amount), 0) AS deposits
        FROM transactions
        WHERE user_id = $1 AND LOWER(TRIM(COALESCE(transaction_type, ''))) = 'deposit'
          AND LOWER(TRIM(COALESCE(status, ''))) = 'completed'
          AND CAST(created_at AS DATE) >= $2 AND CAST(created_at AS DATE) <= $3`,
    [userId, period.start, period.end]));

    const rows = await Promise.all(calculations);
    const depositRow = rows.pop();
    return {
        eligibleLoss: Math.max(0, rows.reduce((total, row) => total + (Number(row && row.loss) || 0), 0)),
        depositAmount: Number(depositRow && depositRow.deposits) || 0
    };
}

async function getCashbackMetricsForClient(client, userId, period, gameScope) {
    const scope = parseGameScope(gameScope);
    const calculations = [];
    if (scope.includes('standard')) {
        calculations.push(client.query(`SELECT COALESCE(SUM(COALESCE(stake_amount, 0)) - SUM(COALESCE(actual_win, 0)), 0) AS loss
            FROM bets
            WHERE user_id = $1
              AND LOWER(TRIM(COALESCE(status, ''))) IN ('settled', 'won', 'lost')
              AND LOWER(TRIM(COALESCE(game_type, ''))) NOT IN (
                  'sports', 'sport-prediction', 'sport_prediction', 'virtual', 'virtual football', 'virtual-football', 'virtual_football'
              )
              AND CAST(updated_at AS DATE) >= $2 AND CAST(updated_at AS DATE) <= $3`,
        [userId, period.start, period.end]));
    }
    if (scope.includes('virtual_football')) {
        calculations.push(client.query(`SELECT COALESCE(SUM(net_loss), 0) AS loss FROM (
                SELECT
                    MAX(COALESCE(stake, 0)) -
                        CASE WHEN MIN(CASE WHEN LOWER(TRIM(status)) = 'won' THEN 1 ELSE 0 END) = 1
                            THEN MAX(COALESCE(stake, 0)) * MAX(COALESCE(combined_odds, odds, 1))
                            ELSE 0 END AS net_loss
                FROM virtual_football_bets
                WHERE user_id = $1
                GROUP BY COALESCE(slip_id, CAST(id AS TEXT))
                HAVING SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) NOT IN ('won', 'lost') THEN 1 ELSE 0 END) = 0
                    AND CAST(MAX(updated_at) AS DATE) >= $2 AND CAST(MAX(updated_at) AS DATE) <= $3
            )`,
        [userId, period.start, period.end]));
    }
    if (scope.includes('sport_prediction')) {
        calculations.push(client.query(`SELECT COALESCE(SUM(COALESCE(stake, 0)) -
                    SUM(COALESCE(payout, 0)) - SUM(COALESCE(cashback, 0)), 0) AS loss
            FROM sport_prediction_slips
            WHERE user_id = $1 AND LOWER(TRIM(COALESCE(status, ''))) IN ('won', 'lost')
              AND CAST(COALESCE(settled_at, created_at) AS DATE) >= $2
              AND CAST(COALESCE(settled_at, created_at) AS DATE) <= $3`,
        [userId, period.start, period.end]));
    }
    calculations.push(client.query(`SELECT COALESCE(SUM(amount), 0) AS deposits
        FROM transactions
        WHERE user_id = $1 AND LOWER(TRIM(COALESCE(transaction_type, ''))) = 'deposit'
          AND LOWER(TRIM(COALESCE(status, ''))) = 'completed'
          AND CAST(created_at AS DATE) >= $2 AND CAST(created_at AS DATE) <= $3`,
    [userId, period.start, period.end]));

    const results = await Promise.all(calculations);
    const rows = results.map(result => result.rows[0]);
    const depositRow = rows.pop();
    return {
        eligibleLoss: Math.max(0, rows.reduce((total, row) => total + (Number(row && row.loss) || 0), 0)),
        depositAmount: Number(depositRow && depositRow.deposits) || 0
    };
}

async function payCashbackPeriod(db, campaign, period, userId, paidAt) {
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const existingResult = await client.query(`SELECT id FROM cashback_bonus_claims
            WHERE campaign_id = $1 AND user_id = $2 AND period_start = $3 AND period_end = $4`,
        [campaign.id, userId, period.start, period.end]);
        if (existingResult.rows[0]) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }

        const metrics = await getCashbackMetricsForClient(client, userId, period, campaign.game_scope);
        const depositQualified = Number(campaign.min_deposit) <= 0 ||
            metrics.depositAmount >= Number(campaign.min_deposit);
        const rewardMode = campaign.reward_mode || 'loss_cashback';
        const amount = depositQualified
            ? rewardMode === 'fixed_deposit_bonus'
                ? Math.round(Number(campaign.bonus_amount) * 100) / 100
                : rewardMode === 'percent_deposit_bonus'
                    ? Math.round(Math.min(metrics.depositAmount * Number(campaign.cashback_percent) / 100,
                        Number(campaign.max_cashback)) * 100) / 100
                    : Math.round(Math.min(metrics.eligibleLoss * Number(campaign.cashback_percent) / 100,
                        Number(campaign.max_cashback)) * 100) / 100
            : 0;
        if (amount <= 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }

        const userResult = await client.query(
            'SELECT id, username, balance FROM users WHERE id = $1 FOR UPDATE',
            [userId]
        );
        const user = userResult.rows[0];
        if (!user) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }
        const walletBefore = Number(user.balance) || 0;
        const walletAfter = walletBefore + amount;
        await client.query('UPDATE users SET balance = COALESCE(balance, 0) + $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [amount, userId]);
        const claimResult = await client.query(`INSERT INTO cashback_bonus_claims
            (campaign_id, user_id, period_start, period_end, eligible_loss, cashback_amount, claimed_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [campaign.id, userId, period.start, period.end, metrics.eligibleLoss, amount, paidAt]);
        await client.query(`INSERT INTO cashback_bonus_wallet_ledger
            (claim_id, user_id, amount, wallet_before, wallet_after, created_at)
            VALUES ($1, $2, $3, $4, $5, $6)`,
        [claimResult.rows[0].id, userId, amount, walletBefore, walletAfter, paidAt]);
        await client.query(`INSERT INTO transactions
            (user_id, username, transaction_type, amount, method, reference, balance_before, balance_after, status, created_at)
            VALUES ($1, $2, 'cashback_bonus', $3, 'wallet', $4, $5, $6, 'completed', $7)`,
        [userId, user.username || '', amount, `cashback:${campaign.id}:${period.start}`, walletBefore, walletAfter, paidAt]);
        await client.query('COMMIT');
        transactionStarted = false;
        return true;
    } catch (error) {
        if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError => {
            console.error('Could not roll back automatic Cashback Bonus payout:', rollbackError.message);
        });
        if (error && (error.code === '23505' || error.code === 'SQLITE_CONSTRAINT')) return false;
        throw error;
    } finally {
        client.release();
    }
}

let lastAutomaticPayoutKey = '';
let automaticPayoutPromise = null;

async function runAutomaticCashbackPayouts(now = new Date()) {
    if (automaticPayoutPromise) return automaticPayoutPromise;
    const localTime = getEastAfricaTime(now);
    const payoutKey = localTime.hour >= 23 ? localTime.date : `catchup:${localTime.date}`;
    if (payoutKey === lastAutomaticPayoutKey) return;

    automaticPayoutPromise = (async () => {
        const db = pool;
        try {
            const campaigns = await all(db, `SELECT * FROM cashback_campaigns
                WHERE status = 'active' AND start_date <= $1
                ORDER BY id ASC`, [localTime.date]);
            const users = await all(db, 'SELECT id FROM users ORDER BY id ASC');
            const paidAt = now.toISOString();
            for (const campaign of campaigns) {
                const periods = buildPeriods(campaign, localTime.date);
                for (const period of periods) {
                    if (period.end > localTime.date ||
                        (period.end === localTime.date && localTime.hour < 23)) continue;
                    const settled = await get(db, `SELECT 1 FROM cashback_bonus_period_runs
                        WHERE campaign_id = $1 AND period_start = $2 AND period_end = $3`,
                    [campaign.id, period.start, period.end]);
                    if (settled) continue;
                    for (const user of users) {
                        await payCashbackPeriod(db, campaign, period, Number(user.id), paidAt);
                    }
                    await run(db, `INSERT INTO cashback_bonus_period_runs
                        (campaign_id, period_start, period_end, settled_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
                    [campaign.id, period.start, period.end, paidAt]);
                }
            }
            lastAutomaticPayoutKey = payoutKey;
        } finally {
        }
    })();

    try {
        await automaticPayoutPromise;
    } finally {
        automaticPayoutPromise = null;
    }
}

tablesReady.then(() => {
    runAutomaticCashbackPayouts().catch(error => {
        console.error('Automatic Cashback Bonus payout failed:', error.message);
    });
    const timer = setInterval(() => {
        runAutomaticCashbackPayouts().catch(error => {
            console.error('Automatic Cashback Bonus payout failed:', error.message);
        });
    }, 60 * 1000);
    if (typeof timer.unref === 'function') timer.unref();
}).catch(error => {
    console.error('Could not start automatic Cashback Bonus payout:', error.message);
});

router.get('/admin/campaigns', requireRootAdmin(), async (req, res) => {
    const db = pool;
    try {
        const campaigns = await all(db, 'SELECT * FROM cashback_campaigns ORDER BY created_at DESC, id DESC');
        res.json({ success: true, items: campaigns.map(serializeCampaign) });
    } catch (error) {
        console.error('Could not load Cashback Bonus campaigns:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Cashback Bonus campaigns' });
    } finally {
    }
});

router.get('/admin/first-deposit-bonus', requireRootAdmin(), async (req, res) => {
    const db = pool;
    try {
        const settings = await get(db, 'SELECT enabled, reward_type, reward_amount, reward_percent, max_bonus FROM first_deposit_bonus_settings WHERE id = 1');
        res.json({
            success: true,
            settings: {
                enabled: Number(settings && settings.enabled) === 1,
                reward_type: settings && settings.reward_type || 'fixed',
                reward_amount: Number(settings && settings.reward_amount) || 0,
                reward_percent: Number(settings && settings.reward_percent) || 0,
                max_bonus: Number(settings && settings.max_bonus) || 0
            }
        });
    } catch (error) {
        console.error('Could not load first-deposit bonus settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load first-deposit bonus settings' });
    } finally {
    }
});

router.put('/admin/first-deposit-bonus', requireRootAdmin(true), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rewardType = String(body.reward_type || '');
    const rewardAmount = Number(body.reward_amount);
    const rewardPercent = Number(body.reward_percent);
    const maxBonus = Number(body.max_bonus);
    if (typeof body.enabled !== 'boolean' || !['fixed', 'percentage'].includes(rewardType) ||
        !Number.isFinite(rewardAmount) || rewardAmount < 0 || rewardAmount > 100000000 ||
        !Number.isFinite(rewardPercent) || rewardPercent < 0 || rewardPercent > 100 ||
        !Number.isFinite(maxBonus) || maxBonus < 0 || maxBonus > 100000000) {
        return res.status(400).json({ success: false, message: 'Enter a valid first-deposit bonus type and amount or percentage.' });
    }
    if (body.enabled && (rewardType === 'fixed' ? rewardAmount <= 0 : rewardPercent <= 0 || maxBonus <= 0)) {
        return res.status(400).json({ success: false, message: 'The enabled bonus needs a positive reward and percentage bonuses need a positive maximum.' });
    }
    const db = pool;
    try {
        await run(db, `UPDATE first_deposit_bonus_settings
            SET enabled = $1, reward_type = $2, reward_amount = $3, reward_percent = $4,
                max_bonus = $5, updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
        [body.enabled ? 1 : 0, rewardType, rewardAmount, rewardPercent, maxBonus]);
        res.json({ success: true, message: 'First-deposit bonus settings saved.' });
    } catch (error) {
        console.error('Could not save first-deposit bonus settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save first-deposit bonus settings' });
    } finally {
    }
});

router.post('/admin/campaigns', requireRootAdmin(true), async (req, res) => {
    const validation = validateCampaign(req.body);
    if (validation.error) return res.status(400).json({ success: false, message: validation.error });
    const db = pool;
    try {
        const campaign = validation.value;
        const result = await run(db, `INSERT INTO cashback_campaigns
            (title, description, period_type, period_frequency, start_date, end_date, cashback_percent,
             max_cashback, min_deposit, reward_mode, bonus_amount, game_scope, status)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`, [
            campaign.title, campaign.description, campaign.period_type, campaign.period_frequency,
            campaign.start_date, campaign.end_date, campaign.cashback_percent, campaign.max_cashback,
            campaign.min_deposit, campaign.reward_mode, campaign.bonus_amount,
            JSON.stringify(campaign.game_scope), campaign.status
        ]);
        res.status(201).json({ success: true, id: result.lastID });
    } catch (error) {
        console.error('Could not create Cashback Bonus campaign:', error.message);
        res.status(500).json({ success: false, message: 'Could not create Cashback Bonus campaign' });
    } finally {
    }
});

router.put('/admin/campaigns/:id', requireRootAdmin(true), async (req, res) => {
    const id = Number(req.params.id);
    const validation = validateCampaign(req.body);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid campaign ID' });
    if (validation.error) return res.status(400).json({ success: false, message: validation.error });
    const db = pool;
    try {
        const campaign = validation.value;
        const result = await run(db, `UPDATE cashback_campaigns SET
            title = $1, description = $2, period_type = $3, period_frequency = $4, start_date = $5, end_date = $6,
            cashback_percent = $7, max_cashback = $8, min_deposit = $9, reward_mode = $10, bonus_amount = $11, game_scope = $12,
            status = $13, updated_at = CURRENT_TIMESTAMP
            WHERE id = $14`, [
            campaign.title, campaign.description, campaign.period_type, campaign.period_frequency,
            campaign.start_date, campaign.end_date, campaign.cashback_percent, campaign.max_cashback,
            campaign.min_deposit, campaign.reward_mode, campaign.bonus_amount,
            JSON.stringify(campaign.game_scope), campaign.status, id
        ]);
        if (!result.changes) return res.status(404).json({ success: false, message: 'Campaign not found' });
        res.json({ success: true });
    } catch (error) {
        console.error('Could not update Cashback Bonus campaign:', error.message);
        res.status(500).json({ success: false, message: 'Could not update Cashback Bonus campaign' });
    } finally {
    }
});

router.delete('/admin/campaigns/:id', requireRootAdmin(true), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid campaign ID' });
    const db = pool;
    try {
        const result = await run(db, `UPDATE cashback_campaigns
            SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
        if (!result.changes) return res.status(404).json({ success: false, message: 'Campaign not found' });
        res.json({ success: true });
    } catch (error) {
        console.error('Could not deactivate Cashback Bonus campaign:', error.message);
        res.status(500).json({ success: false, message: 'Could not deactivate Cashback Bonus campaign' });
    } finally {
    }
});

router.get('/notifications', requireAppUser, async (req, res) => {
    const db = pool;
    try {
        await runAutomaticCashbackPayouts();
        const notifications = await all(db, `SELECT claim.id, campaign.title, claim.period_start,
                claim.period_end, claim.cashback_amount, claim.claimed_at
            FROM cashback_bonus_claims AS claim
            INNER JOIN cashback_campaigns AS campaign ON campaign.id = claim.campaign_id
            WHERE claim.user_id = $1 AND claim.notified_at IS NULL
            ORDER BY claim.claimed_at ASC, claim.id ASC`,
        [req.appUserId]);
        const user = notifications.length
            ? await get(db, 'SELECT balance FROM users WHERE id = $1', [req.appUserId])
            : null;
        res.json({ success: true, notifications, balance: user ? Number(user.balance) || 0 : null });
    } catch (error) {
        console.error('Could not load Cashback Bonus notifications:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Cashback Bonus notifications' });
    } finally {
    }
});

router.post('/notifications/acknowledge', requireAppUser, async (req, res) => {
    const ids = req.body && req.body.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 ||
        ids.some(id => !Number.isSafeInteger(Number(id)) || Number(id) <= 0)) {
        return res.status(400).json({ success: false, message: 'Choose valid Cashback Bonus notifications' });
    }
    const db = pool;
    try {
        const placeholders = ids.map((_, index) => `$${index + 3}`).join(', ');
        const result = await run(db, `UPDATE cashback_bonus_claims SET notified_at = $1
            WHERE user_id = $2 AND notified_at IS NULL AND id IN (${placeholders})`,
        [new Date().toISOString(), req.appUserId, ...ids.map(Number)]);
        res.json({ success: true, acknowledged: result.changes });
    } catch (error) {
        console.error('Could not acknowledge Cashback Bonus notifications:', error.message);
        res.status(500).json({ success: false, message: 'Could not acknowledge Cashback Bonus notifications' });
    } finally {
    }
});

router.get('/', requireAppUser, async (req, res) => {
    const db = pool;
    const now = new Date();
    const today = getEastAfricaTime(now).date;
    try {
        await runAutomaticCashbackPayouts(now);
        const campaigns = await all(db, `SELECT * FROM cashback_campaigns
            WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
        const data = [];
        for (const campaign of campaigns) {
            const periods = buildPeriods(campaign, today);
            const periodData = [];
            for (const period of periods) {
                const metrics = await getCashbackMetrics(db, req.appUserId, period, campaign.game_scope);
                const claim = await get(db, `SELECT cashback_amount, claimed_at FROM cashback_bonus_claims
                    WHERE campaign_id = $1 AND user_id = $2 AND period_start = $3 AND period_end = $4`,
                [campaign.id, req.appUserId, period.start, period.end]);
                const depositQualified = Number(campaign.min_deposit) <= 0 ||
                    metrics.depositAmount >= Number(campaign.min_deposit);
                const eligibleLoss = metrics.eligibleLoss;
                const rewardMode = campaign.reward_mode || 'loss_cashback';
                const rewardAmount = !depositQualified
                    ? 0
                    : rewardMode === 'fixed_deposit_bonus'
                        ? Number(campaign.bonus_amount) || 0
                        : rewardMode === 'percent_deposit_bonus'
                            ? Math.min(metrics.depositAmount * Number(campaign.cashback_percent) / 100,
                                Number(campaign.max_cashback))
                            : Math.min(eligibleLoss * Number(campaign.cashback_percent) / 100,
                                Number(campaign.max_cashback));
                periodData.push({
                    start_date: period.start,
                    end_date: period.end,
                    upcoming: period.start > today,
                    closed: isPeriodClosed(period.end, today, now),
                    eligible_loss: eligibleLoss,
                    deposit_amount: metrics.depositAmount,
                    deposit_qualified: depositQualified,
                    cashback_amount: Math.round(rewardAmount * 100) / 100,
                    claimed: !!claim,
                    claimed_amount: claim ? Number(claim.cashback_amount) : null,
                    claimed_at: claim ? claim.claimed_at : null
                });
            }
            data.push({
                id: campaign.id,
                title: campaign.title,
                description: campaign.description,
                period_type: campaign.period_type,
                period_frequency: campaign.period_frequency || (campaign.period_type === 'weekly' ? 'weekly' : 'custom'),
                start_date: campaign.start_date,
                end_date: campaign.end_date,
                cashback_percent: Number(campaign.cashback_percent),
                max_cashback: Number(campaign.max_cashback),
                min_deposit: Number(campaign.min_deposit) || 0,
                reward_mode: campaign.reward_mode || 'loss_cashback',
                bonus_amount: Number(campaign.bonus_amount) || 0,
                game_scope: parseGameScope(campaign.game_scope),
                periods: periodData
            });
        }
        res.json({ success: true, campaigns: data });
    } catch (error) {
        console.error('Could not load Cashback Bonus:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Cashback Bonus' });
    } finally {
    }
});

router.post('/claim', requireAppUser, (req, res) => {
    res.status(410).json({ success: false, message: 'Cashback is credited automatically after each period closes' });
});

module.exports = router;
