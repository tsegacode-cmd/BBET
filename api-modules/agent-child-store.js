const { pool } = require('../database/db');
const { splitProfitAmount } = require('./agent-profit-share');

let schemaReady;

async function tableColumns(tableName) {
    const result = await pool.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
    );
    return new Set(result.rows.map(row => row.column_name));
}

async function addColumnIfMissing(tableName, columnName, definition) {
    const columns = await tableColumns(tableName);
    if (!columns.has(columnName)) {
        await pool.query(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${columnName} ${definition}`);
    }
}

async function ensureSchema() {
    if (schemaReady) return schemaReady;
    schemaReady = (async () => {
        const users = await tableColumns('users');
        if (!users.has('id')) return false;

        if (!users.has('parent_agent_id')) {
            await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS parent_agent_id BIGINT');
        }
        await addColumnIfMissing('users', 'must_change_password', 'BOOLEAN NOT NULL DEFAULT FALSE');

        await pool.query(`
            CREATE TABLE IF NOT EXISTS transactions (
                id SERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL REFERENCES users(id),
                username TEXT,
                transaction_type TEXT NOT NULL,
                amount REAL NOT NULL,
                method TEXT,
                reference TEXT,
                balance_before REAL,
                balance_after REAL,
                request_id BIGINT,
                status TEXT DEFAULT 'completed',
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS agent_child_profit_settings (
                agent_id BIGINT PRIMARY KEY,
                enabled BOOLEAN NOT NULL DEFAULT FALSE,
                profit_percent REAL NOT NULL DEFAULT 0 CHECK(profit_percent >= 0 AND profit_percent <= 100),
                apply_all BOOLEAN NOT NULL DEFAULT FALSE,
                account_opener_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                unclaimed_reports_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                updated_by TEXT NOT NULL DEFAULT '',
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS agent_child_profit_share_settings (
                child_agent_id BIGINT PRIMARY KEY,
                apply_all BOOLEAN NOT NULL DEFAULT FALSE,
                play_enabled BOOLEAN NOT NULL DEFAULT FALSE,
                play_share_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK(play_share_percent >= 0 AND play_share_percent <= 100),
                deposit_enabled BOOLEAN NOT NULL DEFAULT FALSE,
                deposit_share_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK(deposit_share_percent >= 0 AND deposit_share_percent <= 100),
                withdraw_enabled BOOLEAN NOT NULL DEFAULT FALSE,
                withdraw_share_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK(withdraw_share_percent >= 0 AND withdraw_share_percent <= 100),
                updated_by TEXT NOT NULL DEFAULT '',
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS agent_child_profit_ledger (
                id SERIAL PRIMARY KEY,
                bet_id TEXT NOT NULL,
                agent_id BIGINT NOT NULL,
                child_user_id BIGINT NOT NULL,
                game_type TEXT NOT NULL,
                stake_amount REAL NOT NULL,
                payout_amount REAL NOT NULL,
                platform_profit REAL NOT NULL,
                profit_percent REAL NOT NULL,
                agent_profit REAL NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS bets (
                id SERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL REFERENCES users(id),
                username VARCHAR(100) DEFAULT '',
                game_type VARCHAR(50) NOT NULL,
                game_name VARCHAR(100) DEFAULT '',
                stake_amount NUMERIC(10,2) DEFAULT 0,
                win_amount NUMERIC(10,2) DEFAULT 0,
                actual_win NUMERIC(10,2) DEFAULT 0,
                status VARCHAR(20) DEFAULT 'pending',
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS sport_prediction_slips (
                id TEXT PRIMARY KEY,
                user_id BIGINT NOT NULL REFERENCES users(id),
                username TEXT NOT NULL,
                stake REAL NOT NULL,
                total_odds REAL NOT NULL,
                potential_win REAL NOT NULL,
                payout REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'open',
                created_at TIMESTAMPTZ NOT NULL,
                settled_at TIMESTAMPTZ,
                cashback REAL NOT NULL DEFAULT 0,
                cashback_tier TEXT,
                cashback_lose_count INTEGER NOT NULL DEFAULT 0,
                cashout_paid REAL NOT NULL DEFAULT 0,
                remaining_fraction REAL NOT NULL DEFAULT 1
            );
        `);

        await addColumnIfMissing('bets', 'actual_win', 'NUMERIC(10,2) DEFAULT 0');
        await addColumnIfMissing('bets', 'updated_at', 'TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP');
        await addColumnIfMissing('transactions', 'username', 'TEXT');
        await addColumnIfMissing('transactions', 'method', 'TEXT');
        await addColumnIfMissing('transactions', 'reference', 'TEXT');
        await addColumnIfMissing('transactions', 'balance_before', 'REAL');
        await addColumnIfMissing('transactions', 'balance_after', 'REAL');
        await addColumnIfMissing('transactions', 'status', "TEXT DEFAULT 'completed'");
        await addColumnIfMissing('transactions', 'created_at', 'TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP');
        await addColumnIfMissing(
            'agent_child_profit_share_settings',
            'apply_all',
            'BOOLEAN NOT NULL DEFAULT FALSE'
        );

        await pool.query('CREATE INDEX IF NOT EXISTS idx_users_parent_agent ON users(parent_agent_id, created_at)');
        await pool.query('CREATE INDEX IF NOT EXISTS idx_agent_child_profit_agent_date ON agent_child_profit_ledger(agent_id, created_at)');
        await pool.query('CREATE INDEX IF NOT EXISTS idx_agent_child_profit_child_date ON agent_child_profit_ledger(child_user_id, created_at)');
        await pool.query(`
            CREATE OR REPLACE FUNCTION credit_agent_child_game_profit()
            RETURNS TRIGGER AS $$
            DECLARE
                v_agent_id BIGINT;
                v_agent_username TEXT;
                v_agent_role TEXT;
                v_master_agent_id BIGINT;
                v_master_agent_username TEXT;
                v_profit_percent REAL;
                v_enabled BOOLEAN;
                v_platform_profit NUMERIC;
                v_master_profit NUMERIC;
                v_child_profit NUMERIC;
                v_child_share_percent NUMERIC;
                v_child_share_enabled BOOLEAN;
                v_balance_before NUMERIC;
                v_balance_after NUMERIC;
                v_bet_key TEXT;
                v_master_percent REAL;
            BEGIN
                IF LOWER(COALESCE(NEW.status, '')) NOT IN ('settled', 'won', 'lost', 'cashed_out', 'cashed out')
                    OR LOWER(COALESCE(NEW.game_type, '')) IN ('sport-prediction', 'sport_prediction') THEN
                    RETURN NEW;
                END IF;

                v_platform_profit := GREATEST(
                    COALESCE(NEW.stake_amount, 0) - COALESCE(NEW.actual_win, 0),
                    0
                );
                IF v_platform_profit <= 0 THEN
                    RETURN NEW;
                END IF;

                SELECT child.parent_agent_id, owner.username, owner.role, owner.parent_agent_id,
                       master.username
                INTO v_agent_id, v_agent_username, v_agent_role, v_master_agent_id,
                     v_master_agent_username
                FROM users child
                JOIN users owner ON owner.id = child.parent_agent_id
                LEFT JOIN users master ON master.id = owner.parent_agent_id AND master.role = 'master_agent'
                WHERE child.id = NEW.user_id
                    AND child.role = 'user'
                    AND owner.role IN ('master_agent', 'own_shop', 'agent');
                IF NOT FOUND THEN
                    RETURN NEW;
                END IF;

                v_bet_key := 'game:' || COALESCE(NEW.game_type, 'unknown') || ':' || NEW.id::TEXT;
                IF EXISTS (SELECT 1 FROM agent_child_profit_ledger WHERE bet_id = v_bet_key) THEN
                    RETURN NEW;
                END IF;

                v_child_share_enabled := FALSE;
                v_child_share_percent := 0;
                IF v_agent_role = 'agent' AND v_master_agent_id IS NOT NULL AND v_master_agent_username IS NOT NULL THEN
                    SELECT share.play_enabled, share.play_share_percent
                    INTO v_child_share_enabled, v_child_share_percent
                    FROM agent_child_profit_share_settings share
                    WHERE share.child_agent_id = CASE
                        WHEN COALESCE((
                            SELECT apply_all FROM agent_child_profit_share_settings WHERE child_agent_id = 0
                        ), FALSE) THEN 0
                        ELSE v_agent_id
                    END;
                END IF;

                IF v_child_share_enabled IS TRUE THEN
                    SELECT setting.enabled, setting.profit_percent
                    INTO v_enabled, v_master_percent
                    FROM agent_child_profit_settings setting
                    WHERE setting.agent_id = CASE
                        WHEN COALESCE((SELECT apply_all FROM agent_child_profit_settings WHERE agent_id = 0), FALSE)
                            THEN 0
                        ELSE v_master_agent_id
                    END;
                    IF NOT FOUND OR v_enabled IS NOT TRUE OR COALESCE(v_master_percent, 0) <= 0 THEN
                        RETURN NEW;
                    END IF;
                    v_profit_percent := v_master_percent;
                    v_master_profit := ROUND(v_platform_profit * v_master_percent::numeric / 100, 2);
                    v_child_profit := ROUND(v_master_profit * v_child_share_percent / 100, 2);
                    v_master_profit := v_master_profit - v_child_profit;
                ELSE
                    SELECT setting.enabled, setting.profit_percent
                    INTO v_enabled, v_profit_percent
                    FROM agent_child_profit_settings setting
                    WHERE setting.agent_id = CASE
                        WHEN COALESCE((SELECT apply_all FROM agent_child_profit_settings WHERE agent_id = 0), FALSE)
                            THEN 0
                        ELSE v_agent_id
                    END;
                    IF NOT FOUND OR v_enabled IS NOT TRUE OR COALESCE(v_profit_percent, 0) <= 0 THEN
                        RETURN NEW;
                    END IF;
                    v_master_profit := ROUND(v_platform_profit * v_profit_percent::numeric / 100, 2);
                    v_child_profit := 0;
                END IF;

                IF v_master_profit > 0 THEN
                    INSERT INTO agent_child_profit_ledger
                        (bet_id, agent_id, child_user_id, game_type, stake_amount, payout_amount,
                         platform_profit, profit_percent, agent_profit, created_at)
                    VALUES
                        (v_bet_key, CASE WHEN v_child_share_enabled THEN v_master_agent_id ELSE v_agent_id END,
                         NEW.user_id, COALESCE(NEW.game_type, 'unknown'), NEW.stake_amount,
                         COALESCE(NEW.actual_win, 0), v_platform_profit,
                         CASE WHEN v_child_share_enabled
                             THEN v_master_percent * (100 - v_child_share_percent) / 100
                             ELSE v_profit_percent END,
                         v_master_profit, COALESCE(NEW.updated_at, CURRENT_TIMESTAMP));
                    UPDATE users
                    SET balance = COALESCE(balance, 0) + v_master_profit,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = CASE WHEN v_child_share_enabled THEN v_master_agent_id ELSE v_agent_id END
                        AND role IN ('master_agent', 'own_shop', 'agent')
                    RETURNING COALESCE(balance, 0) - v_master_profit, COALESCE(balance, 0)
                    INTO v_balance_before, v_balance_after;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'Could not credit Master Agent child-player game profit';
                    END IF;
                    INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                    VALUES
                        (CASE WHEN v_child_share_enabled THEN v_master_agent_id ELSE v_agent_id END,
                         CASE WHEN v_child_share_enabled THEN v_master_agent_username ELSE v_agent_username END,
                         'agent_child_profit', v_master_profit, 'platform_profit',
                         v_bet_key || ':master', v_balance_before, v_balance_after,
                         'completed', COALESCE(NEW.updated_at, CURRENT_TIMESTAMP));
                END IF;

                IF v_child_profit > 0 THEN
                    INSERT INTO agent_child_profit_ledger
                        (bet_id, agent_id, child_user_id, game_type, stake_amount, payout_amount,
                         platform_profit, profit_percent, agent_profit, created_at)
                    VALUES
                        (v_bet_key, v_agent_id, NEW.user_id, COALESCE(NEW.game_type, 'unknown'),
                         NEW.stake_amount, COALESCE(NEW.actual_win, 0), v_platform_profit,
                         v_master_percent * v_child_share_percent / 100, v_child_profit,
                         COALESCE(NEW.updated_at, CURRENT_TIMESTAMP));
                    UPDATE users
                    SET balance = COALESCE(balance, 0) + v_child_profit,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = v_agent_id AND role = 'agent'
                    RETURNING COALESCE(balance, 0) - v_child_profit, COALESCE(balance, 0)
                    INTO v_balance_before, v_balance_after;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'Could not credit Child Agent child-player game profit';
                    END IF;
                    INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                    VALUES
                        (v_agent_id, v_agent_username, 'agent_child_profit', v_child_profit,
                         'platform_profit', v_bet_key || ':child', v_balance_before, v_balance_after,
                         'completed', COALESCE(NEW.updated_at, CURRENT_TIMESTAMP));
                END IF;

                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_trigger
                    WHERE tgname = 'agent_child_game_profit_after_bet'
                      AND tgrelid = 'bets'::regclass
                      AND NOT tgisinternal
                ) THEN
                    EXECUTE 'CREATE TRIGGER agent_child_game_profit_after_bet
                        AFTER INSERT OR UPDATE OF status, stake_amount, actual_win ON bets
                        FOR EACH ROW EXECUTE FUNCTION credit_agent_child_game_profit()';
                END IF;
            END
            $$;
        `);

        await pool.query(`ALTER TABLE agent_child_profit_ledger
            DROP CONSTRAINT IF EXISTS agent_child_profit_ledger_bet_id_key`);
        await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_child_profit_bet_agent_unique
            ON agent_child_profit_ledger(bet_id, agent_id)`);
        await addColumnIfMissing('transactions', 'username', 'TEXT');
        await addColumnIfMissing('transactions', 'method', 'TEXT');
        await addColumnIfMissing('transactions', 'reference', 'TEXT');
        await addColumnIfMissing('transactions', 'balance_before', 'REAL');
        await addColumnIfMissing('transactions', 'balance_after', 'REAL');
        await addColumnIfMissing('transactions', 'request_id', 'INTEGER');
        await addColumnIfMissing('transactions', 'status', "TEXT DEFAULT 'completed'");
        await addColumnIfMissing('transactions', 'created_at', 'TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP');
        await addColumnIfMissing('agent_child_profit_settings', 'apply_all', 'BOOLEAN NOT NULL DEFAULT FALSE');
        await addColumnIfMissing('agent_child_profit_settings', 'account_opener_enabled', 'BOOLEAN NOT NULL DEFAULT TRUE');
        await addColumnIfMissing('agent_child_profit_settings', 'unclaimed_reports_enabled', 'BOOLEAN NOT NULL DEFAULT TRUE');

        await pool.query(
            `INSERT INTO agent_child_profit_settings
             (agent_id, enabled, profit_percent, apply_all, updated_by)
             VALUES (0, FALSE, 0, FALSE, '')
             ON CONFLICT (agent_id) DO NOTHING`
        );
        return true;
    })();

    return schemaReady;
}

function toPostgresSql(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${++index}`);
}

async function dbGet(sql, params = []) {
    const result = await pool.query(toPostgresSql(sql), params);
    return result.rows[0];
}

async function dbAll(sql, params = []) {
    const result = await pool.query(toPostgresSql(sql), params);
    return result.rows;
}

async function dbRun(sql, params = []) {
    const result = await pool.query(toPostgresSql(sql), params);
    return {
        changes: result.rowCount,
        id: result.rows[0]?.id,
        rowCount: result.rowCount,
        rows: result.rows
    };
}

const db = pool;
function normalizePreparedArgs(args) {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    if (args.length === 1 && Array.isArray(args[0])) args = args[0];
    return { params: args, callback };
}

async function creditSportProfit(tx, slip) {
    await ensureSchema();
    if (!slip || !['won', 'lost', 'cashed_out'].includes(String(slip.status || '').toLowerCase())) return 0;

    const betId = `sport:${String(slip.id)}`;
    const existing = await tx.get(
        'SELECT id FROM agent_child_profit_ledger WHERE bet_id = $1',
        [betId]
    );
    if (existing) return 0;

    const child = await tx.get(
        `SELECT child.id, child.parent_agent_id AS agent_id,
                owner.username AS agent_username, owner.role AS agent_role,
                owner.parent_agent_id AS master_agent_id,
                master.username AS master_agent_username
         FROM users child
         JOIN users owner ON owner.id = child.parent_agent_id
         LEFT JOIN users master ON master.id = owner.parent_agent_id AND master.role = 'master_agent'
         WHERE child.id = $1 AND child.role = 'user'
           AND owner.role IN ('master_agent', 'own_shop', 'agent')`,
        [slip.user_id]
    );
    if (!child) return 0;

    const childShare = child.agent_role === 'agent' && child.master_agent_id && child.master_agent_username
        ? await tx.get(
            `SELECT play_enabled AS enabled, play_share_percent AS share_percent
             FROM agent_child_profit_share_settings
             WHERE child_agent_id = CASE
                 WHEN COALESCE((
                     SELECT apply_all FROM agent_child_profit_share_settings WHERE child_agent_id = 0
                 ), FALSE) THEN 0
                 ELSE $1
             END`,
            [child.agent_id]
        )
        : null;
    const profitOwnerId = childShare?.enabled ? child.master_agent_id : child.agent_id;
    const settings = await tx.get(
        `SELECT enabled, profit_percent
         FROM agent_child_profit_settings
         WHERE agent_id = CASE
             WHEN COALESCE((SELECT apply_all FROM agent_child_profit_settings WHERE agent_id = 0), FALSE) = TRUE
             THEN 0 ELSE $1 END`,
        [profitOwnerId]
    );
    const percent = Number(settings?.profit_percent) || 0;
    if (!settings || settings.enabled !== true || percent <= 0) return 0;

    const stake = Math.max(Number(slip.stake) || 0, 0);
    const payout = Math.max(String(slip.status).toLowerCase() === 'lost'
        ? Number(slip.cashout_paid) || 0
        : Number(slip.payout) || 0, 0);
    const cashback = Math.max(Number(slip.cashback) || 0, 0);
    const platformProfit = Math.round(Math.max(stake - payout - cashback, 0) * 100) / 100;
    const split = childShare?.enabled
        ? splitProfitAmount(platformProfit * percent / 100, childShare.share_percent)
        : splitProfitAmount(platformProfit * percent / 100, 0);
    if (split.totalProfit <= 0) return 0;

    const recipients = childShare?.enabled
        ? [
            { id: Number(child.master_agent_id), username: child.master_agent_username, amount: split.masterProfit,
                percent: percent * (100 - Number(childShare.share_percent)) / 100 },
            { id: Number(child.agent_id), username: child.agent_username, amount: split.childProfit,
                percent: percent * Number(childShare.share_percent) / 100 }
        ]
        : [{ id: Number(child.agent_id), username: child.agent_username, amount: split.masterProfit, percent }];
    const recipientIds = recipients.filter(item => item.amount > 0).map(item => item.id);
    const accounts = await tx.all(
        `SELECT id, username, COALESCE(balance, 0) AS balance
         FROM users WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
        [recipientIds]
    );
    const accountMap = new Map(accounts.map(account => [Number(account.id), account]));
    if (accountMap.size !== recipientIds.length) throw new Error('Could not load child-player profit recipients');
    let totalCredited = 0;
    for (const recipient of recipients.filter(item => item.amount > 0)) {
        const account = accountMap.get(recipient.id);
        const before = Number(account.balance) || 0;
        const after = Math.round((before + recipient.amount) * 100) / 100;
        const ledgerInsert = await tx.run(
            `INSERT INTO agent_child_profit_ledger
             (bet_id, agent_id, child_user_id, game_type, stake_amount, payout_amount,
              platform_profit, profit_percent, agent_profit, created_at)
             VALUES ($1,$2,$3,'sport-prediction',$4,$5,$6,$7,$8,$9)
             ON CONFLICT (bet_id, agent_id) DO NOTHING`,
            [
                betId, recipient.id, child.id, stake, payout, platformProfit,
                recipient.percent, recipient.amount, slip.settled_at || new Date().toISOString()
            ]
        );
        if (!ledgerInsert.changes) {
            if (totalCredited === 0) return 0;
            throw new Error('Child-player profit was already partially recorded');
        }
        const update = await tx.run(
            `UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2 AND role IN ('master_agent', 'own_shop', 'agent')`,
            [after, recipient.id]
        );
        if (!update.changes) throw new Error('Could not credit child-player profit');
        await tx.run(
            `INSERT INTO transactions
             (user_id, username, transaction_type, amount, method, reference,
              balance_before, balance_after, status, created_at)
             VALUES ($1,$2,'agent_child_profit',$3,'platform_profit',$4,$5,$6,'completed',$7)`,
            [
                recipient.id, recipient.username || account.username, recipient.amount,
                `${betId}:${recipient.id}`, before, after, slip.settled_at || new Date().toISOString()
            ]
        );
        totalCredited = Math.round((totalCredited + recipient.amount) * 100) / 100;
    }
    return totalCredited;
}

async function getAgentProfitSettings(agentId) {
    await ensureSchema();
    return await dbGet(
        `SELECT enabled, profit_percent, updated_by, updated_at
         FROM agent_child_profit_settings WHERE agent_id = $1`,
        [agentId]
    ) || { enabled: false, profit_percent: 0, updated_by: '', updated_at: null };
}

async function getEffectiveAgentProfitSettings(agentId) {
    await ensureSchema();
    const globalSettings = await dbGet(
        `SELECT enabled, profit_percent, apply_all
         FROM agent_child_profit_settings WHERE agent_id = 0`
    );
    if (globalSettings?.apply_all) return globalSettings;
    return await getAgentProfitSettings(agentId);
}

async function getAccountOpenerEnabled(agentId) {
    await ensureSchema();
    const settings = await dbGet(
        'SELECT account_opener_enabled FROM agent_child_profit_settings WHERE agent_id = $1',
        [agentId]
    );
    return !settings || settings.account_opener_enabled === true;
}

async function getUnclaimedReportsEnabled(agentId) {
    await ensureSchema();
    const settings = await dbGet(
        'SELECT unclaimed_reports_enabled FROM agent_child_profit_settings WHERE agent_id = $1',
        [agentId]
    );
    return !settings || settings.unclaimed_reports_enabled === true;
}

async function getGlobalProfitSettings() {
    await ensureSchema();
    return await dbGet(
        `SELECT enabled, profit_percent, apply_all, updated_by, updated_at
         FROM agent_child_profit_settings WHERE agent_id = 0`
    ) || { enabled: false, profit_percent: 0, apply_all: false, updated_by: '', updated_at: null };
}

async function getChildAgentProfitShareSettings(agentId) {
    await ensureSchema();
    return await dbGet(
        `SELECT apply_all, play_enabled, play_share_percent, deposit_enabled, deposit_share_percent,
                withdraw_enabled, withdraw_share_percent, updated_by, updated_at
         FROM agent_child_profit_share_settings WHERE child_agent_id = ?`,
        [agentId]
    ) || {
        apply_all: false,
        play_enabled: false,
        play_share_percent: 0,
        deposit_enabled: false,
        deposit_share_percent: 0,
        withdraw_enabled: false,
        withdraw_share_percent: 0,
        updated_by: '',
        updated_at: null
    };
}

async function setChildAgentProfitShareSettings(agentId, settings, updatedBy, applyAll = false, executor = pool) {
    await ensureSchema();
    const result = await executor.query(toPostgresSql(
        `INSERT INTO agent_child_profit_share_settings
            (child_agent_id, apply_all, play_enabled, play_share_percent, deposit_enabled, deposit_share_percent,
             withdraw_enabled, withdraw_share_percent, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT (child_agent_id) DO UPDATE SET
            apply_all = EXCLUDED.apply_all,
            play_enabled = EXCLUDED.play_enabled,
            play_share_percent = EXCLUDED.play_share_percent,
            deposit_enabled = EXCLUDED.deposit_enabled,
            deposit_share_percent = EXCLUDED.deposit_share_percent,
            withdraw_enabled = EXCLUDED.withdraw_enabled,
            withdraw_share_percent = EXCLUDED.withdraw_share_percent,
            updated_by = EXCLUDED.updated_by,
            updated_at = CURRENT_TIMESTAMP
         RETURNING child_agent_id`),
    [
        agentId, applyAll, settings.playEnabled, settings.playSharePercent,
        settings.depositEnabled, settings.depositSharePercent,
        settings.withdrawEnabled, settings.withdrawSharePercent, updatedBy
    ]);
    return {
        changes: result.rowCount,
        id: result.rows[0]?.child_agent_id,
        rowCount: result.rowCount,
        rows: result.rows
    };
}

ensureSchema().catch(error => {
    console.error('[AGENT CHILD] PostgreSQL schema initialization failed:', error.message);
});

module.exports = {
    db,
    ensureSchema,
    dbGet,
    dbAll,
    dbRun,
    creditSportProfit,
    getAgentProfitSettings,
    getEffectiveAgentProfitSettings,
    getAccountOpenerEnabled,
    getUnclaimedReportsEnabled,
    getGlobalProfitSettings,
    getChildAgentProfitShareSettings,
    setChildAgentProfitShareSettings
};
