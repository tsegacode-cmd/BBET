const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const authToken = require('./auth-token');
const dbModule = require('../database/db');

const db = dbModule.db;
const dbTransaction = dbModule.dbTransaction;
const adminRouter = express.Router();
const publicRouter = express.Router();

const PRODUCTS = [
    { id: 'bingo', name: 'Bingo', category: 'games', route: '/bingo' },
    { id: 'speed-bingo', name: 'Speed Bingo', category: 'games', route: '/speed-bingo' },
    { id: 'spin-win', name: 'Spin & Win', category: 'games', route: '/spin-win' },
    { id: 'spin-win-vr', name: 'Spin Win VR', category: 'games', route: '/spin-win-vr' },
    { id: 'fast-keno', name: 'Fast Keno', category: 'games', route: '/fast-keno' },
    { id: 'red-keno', name: 'Red Keno', category: 'games', route: '/red-keno' },
    { id: 'boom-mines', name: 'Boom Mines', category: 'games', route: '/boom-mines' },
    { id: 'virtual-football', name: 'Virtual Football', category: 'games', route: '/virtual-football' },
    { id: 'virtual-casino', name: 'Virtual Casino', category: 'games', route: '/virtual-casino' },
    { id: 'plinko', name: 'Plinko', category: 'games', route: '/plinko' },
    { id: 'plinko-cup', name: 'Plinko Cup', category: 'games', route: '/plinko-cup' },
    { id: 'ptop-game', name: 'Ptop Game', category: 'games', route: '/ptop-game' },
    { id: 'minesweeper', name: 'Minesweeper', category: 'games', route: '/minesweeper' },
    { id: 'keshkesh', name: 'Kesh Kesh', category: 'games', route: '/keshkesh' },
    { id: 'sportbet', name: 'Sportsbook', category: 'sportsbook', route: '/sportbet' },
    { id: 'sport-prediction', name: 'Sport Prediction', category: 'sport-prediction', route: '/sport-prediction' },
    { id: 'lucky', name: 'Lucky', category: 'lucky', route: '/lucky' },
    { id: 'fund', name: 'Fund Management', category: 'fund', route: '/fund' }
];
const PRODUCT_IDS = new Set(PRODUCTS.map(product => product.id));
const PARTNER_RATE_LIMIT = 240;
const PROVIDER_MANAGER_ROLES = new Set(['superroot', 'admin']);
const partnerRequestCounts = new Map();
let schemaPromise;

class ProviderError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status || 400;
    }
}

function digest(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function createApiKey(environment) {
    const prefix = environment === 'sandbox' ? 'kgp_test_' : 'kgp_';
    return `${prefix}${crypto.randomBytes(32).toString('hex')}`;
}

function createIdempotencyReference(value) {
    const reference = String(value == null ? '' : value).trim();
    if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(reference)) {
        throw new ProviderError('reference must contain 1–120 letters, numbers, dots, underscores, colons, or dashes.');
    }
    return reference;
}

function normalizePlayerReference(value) {
    const reference = String(value == null ? '' : value).trim();
    if (!/^[a-zA-Z0-9._:@-]{1,120}$/.test(reference)) {
        throw new ProviderError('external_player_id must contain 1–120 valid characters.');
    }
    return reference;
}

function normalizeProducts(value) {
    if (!Array.isArray(value) || !value.length) {
        throw new ProviderError('Select at least one product.');
    }
    const products = Array.from(new Set(value.map(item => String(item || '').trim())));
    if (products.some(id => !PRODUCT_IDS.has(id))) {
        throw new ProviderError('One or more selected products are not supported.');
    }
    return products;
}

function normalizeMoney(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-8) {
        throw new ProviderError('amount must be greater than zero, no more than 1,000,000,000 ETB, and use at most two decimals.');
    }
    return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function tableExists(database, name) {
    if (!database || typeof database.prepare !== 'function') return false;
    try {
        const row = database.prepare(
            "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND lower(name) = lower(?)"
        ).get(name);
        return Boolean(row);
    } catch (error) {
        return false;
    }
}

function tableHasColumn(database, table, column) {
    if (!database || typeof database.prepare !== 'function') return false;
    try {
        const rows = database.prepare(`PRAGMA table_info("${String(table).replace(/"/g, '""')}")`).all();
        return rows.some(row => String(row.name).toLowerCase() === String(column).toLowerCase());
    } catch (error) {
        return false;
    }
}

function installHostedGgrTriggers(database) {
    if (!database || typeof database.prepare !== 'function' || typeof database.exec !== 'function') return;

    const excludedStatus = "LOWER(COALESCE(NEW.status, '')) IN ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')";
    database.exec(`
        CREATE TABLE IF NOT EXISTS provider_hosted_ggr (
            source_key TEXT PRIMARY KEY,
            partner_id BIGINT NOT NULL,
            user_id BIGINT NOT NULL,
            product_id TEXT NOT NULL,
            stake_amount REAL NOT NULL DEFAULT 0,
            payout_amount REAL NOT NULL DEFAULT 0,
            ggr_delta REAL NOT NULL DEFAULT 0,
            fee_percent REAL NOT NULL DEFAULT 0,
            fee_delta REAL NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(partner_id) REFERENCES provider_partners(id),
            FOREIGN KEY(user_id) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_provider_hosted_ggr_partner_date
            ON provider_hosted_ggr(partner_id, created_at);
    `);

    if (tableExists(database, 'bets')) {
        database.exec(`
            CREATE TRIGGER IF NOT EXISTS provider_hosted_bets_insert
            AFTER INSERT ON bets
            BEGIN
                INSERT INTO provider_hosted_ggr
                    (source_key, partner_id, user_id, product_id, stake_amount, payout_amount,
                     ggr_delta, fee_percent, fee_delta, created_at)
                SELECT 'bets:' || NEW.id, pp.partner_id, NEW.user_id,
                       COALESCE(NULLIF(NEW.game_name, ''), NEW.game_type, 'game'),
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE MAX(COALESCE(NEW.stake_amount, 0), 0) END,
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE MAX(COALESCE(NEW.actual_win, 0), 0) END,
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE MAX(COALESCE(NEW.stake_amount, 0), 0) - MAX(COALESCE(NEW.actual_win, 0), 0) END,
                       p.fee_percent,
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE ROUND((MAX(COALESCE(NEW.stake_amount, 0), 0) - MAX(COALESCE(NEW.actual_win, 0), 0))
                                * p.fee_percent / 100.0, 2) END,
                       COALESCE(NULLIF(NEW.created_at, ''), CURRENT_TIMESTAMP)
                FROM provider_players pp
                JOIN provider_partners p ON p.id = pp.partner_id
                WHERE pp.user_id = NEW.user_id
                ON CONFLICT(source_key) DO UPDATE SET
                    stake_amount = excluded.stake_amount,
                    payout_amount = excluded.payout_amount,
                    ggr_delta = excluded.ggr_delta,
                    fee_delta = ROUND(excluded.ggr_delta * provider_hosted_ggr.fee_percent / 100.0, 2),
                    updated_at = CURRENT_TIMESTAMP;
            END;
            CREATE TRIGGER IF NOT EXISTS provider_hosted_bets_update
            AFTER UPDATE OF stake_amount, actual_win, status ON bets
            BEGIN
                INSERT INTO provider_hosted_ggr
                    (source_key, partner_id, user_id, product_id, stake_amount, payout_amount,
                     ggr_delta, fee_percent, fee_delta, created_at)
                SELECT 'bets:' || NEW.id, pp.partner_id, NEW.user_id,
                       COALESCE(NULLIF(NEW.game_name, ''), NEW.game_type, 'game'),
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE MAX(COALESCE(NEW.stake_amount, 0), 0) END,
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE MAX(COALESCE(NEW.actual_win, 0), 0) END,
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE MAX(COALESCE(NEW.stake_amount, 0), 0) - MAX(COALESCE(NEW.actual_win, 0), 0) END,
                       p.fee_percent,
                       CASE WHEN ${excludedStatus}
                            THEN 0 ELSE ROUND((MAX(COALESCE(NEW.stake_amount, 0), 0) - MAX(COALESCE(NEW.actual_win, 0), 0))
                                * p.fee_percent / 100.0, 2) END,
                       COALESCE(NULLIF(NEW.created_at, ''), CURRENT_TIMESTAMP)
                FROM provider_players pp
                JOIN provider_partners p ON p.id = pp.partner_id
                WHERE pp.user_id = NEW.user_id
                ON CONFLICT(source_key) DO UPDATE SET
                    stake_amount = excluded.stake_amount,
                    payout_amount = excluded.payout_amount,
                    ggr_delta = excluded.ggr_delta,
                    fee_delta = ROUND(excluded.ggr_delta * provider_hosted_ggr.fee_percent / 100.0, 2),
                    updated_at = CURRENT_TIMESTAMP;
            END;
        `);
    }

    if (tableExists(database, 'sport_prediction_slips')) {
        const hasCashback = tableHasColumn(database, 'sport_prediction_slips', 'cashback');
        const payoutExpression = hasCashback
            ? "MAX(COALESCE(NEW.payout, 0) + COALESCE(NEW.cashback, 0), 0)"
            : 'MAX(COALESCE(NEW.payout, 0), 0)';
        const statusExpression = excludedStatus;
        ['INSERT', 'UPDATE OF stake, payout, cashback, status'].forEach((event, index) => {
            const trigger = index === 0 ? 'provider_hosted_sport_slips_insert' : 'provider_hosted_sport_slips_update';
            const triggerEvent = event.startsWith('UPDATE') ? 'AFTER UPDATE ON sport_prediction_slips' : `AFTER ${event} ON sport_prediction_slips`;
            database.exec(`
                CREATE TRIGGER IF NOT EXISTS ${trigger}
                ${triggerEvent}
                BEGIN
                    INSERT INTO provider_hosted_ggr
                        (source_key, partner_id, user_id, product_id, stake_amount, payout_amount,
                         ggr_delta, fee_percent, fee_delta, created_at)
                    SELECT 'sport-prediction:' || NEW.id, pp.partner_id, NEW.user_id, 'sport-prediction',
                           CASE WHEN ${statusExpression} THEN 0 ELSE MAX(COALESCE(NEW.stake, 0), 0) END,
                           CASE WHEN ${statusExpression} THEN 0 ELSE ${payoutExpression} END,
                           CASE WHEN ${statusExpression} THEN 0
                                ELSE MAX(COALESCE(NEW.stake, 0), 0) - ${payoutExpression} END,
                           p.fee_percent,
                           CASE WHEN ${statusExpression} THEN 0
                                ELSE ROUND((MAX(COALESCE(NEW.stake, 0), 0) - ${payoutExpression}) * p.fee_percent / 100.0, 2) END,
                           COALESCE(NULLIF(NEW.created_at, ''), CURRENT_TIMESTAMP)
                    FROM provider_players pp
                    JOIN provider_partners p ON p.id = pp.partner_id
                    WHERE pp.user_id = NEW.user_id
                    ON CONFLICT(source_key) DO UPDATE SET
                        stake_amount = excluded.stake_amount,
                        payout_amount = excluded.payout_amount,
                        ggr_delta = excluded.ggr_delta,
                        fee_delta = ROUND(excluded.ggr_delta * provider_hosted_ggr.fee_percent / 100.0, 2),
                        updated_at = CURRENT_TIMESTAMP;
                END;
            `);
        });
    }

    if (tableExists(database, 'virtual_football_bets')) {
        const slipKey = "COALESCE(NULLIF(NEW.slip_id, ''), CAST(NEW.id AS TEXT))";
        const relatedBets = `user_id = NEW.user_id
            AND COALESCE(NULLIF(slip_id, ''), CAST(id AS TEXT)) = ${slipKey}`;
        const settledSlip = `NOT EXISTS (
            SELECT 1 FROM virtual_football_bets
            WHERE ${relatedBets} AND LOWER(COALESCE(status, '')) NOT IN ('won', 'lost')
        )`;
        const winningSlip = `${settledSlip} AND NOT EXISTS (
            SELECT 1 FROM virtual_football_bets
            WHERE ${relatedBets} AND LOWER(COALESCE(status, '')) <> 'won'
        )`;
        const triggerEvents = [
            ['insert', 'AFTER INSERT'],
            ['update', 'AFTER UPDATE OF stake, odds, combined_odds, slip_id, hit, status']
        ];
        triggerEvents.forEach(([name, event]) => {
            database.exec(`
                CREATE TRIGGER IF NOT EXISTS provider_hosted_virtual_football_${name}
                ${event} ON virtual_football_bets
                BEGIN
                    INSERT INTO provider_hosted_ggr
                        (source_key, partner_id, user_id, product_id, stake_amount, payout_amount,
                         ggr_delta, fee_percent, fee_delta, created_at)
                    SELECT 'virtual-football:' || NEW.user_id || ':' || ${slipKey},
                           pp.partner_id, NEW.user_id, 'virtual-football',
                           CASE WHEN ${settledSlip}
                                THEN (SELECT MAX(MAX(COALESCE(stake, 0), 0)) FROM virtual_football_bets
                                      WHERE ${relatedBets}) ELSE 0 END,
                           CASE WHEN ${winningSlip}
                                THEN (SELECT MAX(MAX(COALESCE(stake, 0), 0)) *
                                             MAX(COALESCE(combined_odds, odds, 1))
                                      FROM virtual_football_bets WHERE ${relatedBets})
                                ELSE 0 END,
                           CASE WHEN ${settledSlip}
                                THEN (SELECT MAX(MAX(COALESCE(stake, 0), 0)) FROM virtual_football_bets
                                      WHERE ${relatedBets}) -
                                     CASE WHEN ${winningSlip}
                                          THEN (SELECT MAX(MAX(COALESCE(stake, 0), 0)) *
                                                       MAX(COALESCE(combined_odds, odds, 1))
                                                FROM virtual_football_bets WHERE ${relatedBets})
                                          ELSE 0 END
                                ELSE 0 END,
                           p.fee_percent,
                           CASE WHEN ${settledSlip}
                                THEN ROUND(((SELECT MAX(MAX(COALESCE(stake, 0), 0)) FROM virtual_football_bets
                                             WHERE ${relatedBets}) -
                                     CASE WHEN ${winningSlip}
                                          THEN (SELECT MAX(MAX(COALESCE(stake, 0), 0)) *
                                                       MAX(COALESCE(combined_odds, odds, 1))
                                                FROM virtual_football_bets WHERE ${relatedBets})
                                          ELSE 0 END) * p.fee_percent / 100.0, 2)
                                ELSE 0 END,
                           COALESCE(NULLIF(NEW.created_at, ''), CURRENT_TIMESTAMP)
                    FROM provider_players pp
                    JOIN provider_partners p ON p.id = pp.partner_id
                    WHERE pp.user_id = NEW.user_id
                    ON CONFLICT(source_key) DO UPDATE SET
                        stake_amount = excluded.stake_amount,
                        payout_amount = excluded.payout_amount,
                        ggr_delta = excluded.ggr_delta,
                        fee_delta = ROUND(excluded.ggr_delta * provider_hosted_ggr.fee_percent / 100.0, 2),
                        updated_at = CURRENT_TIMESTAMP;
                END;
            `);
        });
    }

    if (tableExists(database, 'lucky_wallet_ledger')) {
        database.exec(`
            CREATE TRIGGER IF NOT EXISTS provider_hosted_lucky_ledger_insert
            AFTER INSERT ON lucky_wallet_ledger
            WHEN LOWER(COALESCE(NEW.kind, '')) IN ('bet', 'win')
            BEGIN
                INSERT INTO provider_hosted_ggr
                    (source_key, partner_id, user_id, product_id, stake_amount, payout_amount,
                     ggr_delta, fee_percent, fee_delta, created_at)
                SELECT 'lucky-ledger:' || NEW.id, pp.partner_id, NEW.user_id, 'lucky',
                       CASE WHEN NEW.amount < 0 THEN -NEW.amount ELSE 0 END,
                       CASE WHEN NEW.amount > 0 THEN NEW.amount ELSE 0 END,
                       -NEW.amount, p.fee_percent,
                       ROUND(-NEW.amount * p.fee_percent / 100.0, 2),
                       COALESCE(NULLIF(NEW.created_at, ''), CURRENT_TIMESTAMP)
                FROM provider_players pp
                JOIN provider_partners p ON p.id = pp.partner_id
                WHERE pp.user_id = NEW.user_id;
            END;
        `);
    }
}

function parseProducts(value) {
    try {
        const products = JSON.parse(value);
        return Array.isArray(products) ? products.filter(id => PRODUCT_IDS.has(id)) : [];
    } catch (error) {
        console.error('Provider product permissions are invalid:', error.message);
        return [];
    }
}

function asyncRoute(handler) {
    return async (req, res, next) => {
        try {
            return await handler(req, res, next);
        } catch (error) {
            if (error instanceof ProviderError) {
                if (res.headersSent) return;
                return res.status(error.status).json({ success: false, message: error.message });
            }
            console.error('Provider API request failed:', error.message);
            if (!res.headersSent) res.status(500).json({ success: false, message: 'Provider API request failed.' });
        }
    };
}

function requireProviderManager(req, res, next) {
    if (!req.authUser || !PROVIDER_MANAGER_ROLES.has(String(req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Only Root administrators can manage provider accounts.' });
    }
    return next();
}

function ensureSchema() {
    if (!schemaPromise) {
        const initialize = async () => {
            await db.query(`
                CREATE TABLE IF NOT EXISTS provider_partners (
                    id BIGSERIAL PRIMARY KEY,
                    name TEXT NOT NULL,
                    key_hash TEXT NOT NULL UNIQUE,
                    key_prefix TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
                    deleted_at TEXT,
                    environment TEXT NOT NULL DEFAULT 'production' CHECK (environment IN ('production', 'sandbox')),
                    fee_percent REAL NOT NULL DEFAULT 0 CHECK (fee_percent >= 0 AND fee_percent <= 100),
                    products_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS provider_players (
                    id BIGSERIAL PRIMARY KEY,
                    partner_id BIGINT NOT NULL,
                    external_player_id TEXT NOT NULL,
                    user_id BIGINT NOT NULL UNIQUE,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(partner_id, external_player_id),
                    FOREIGN KEY(partner_id) REFERENCES provider_partners(id),
                    FOREIGN KEY(user_id) REFERENCES users(id)
                );
                CREATE INDEX IF NOT EXISTS idx_provider_players_partner ON provider_players(partner_id, created_at);
                CREATE TABLE IF NOT EXISTS provider_launches (
                    code_hash TEXT PRIMARY KEY,
                    partner_id BIGINT NOT NULL,
                    player_id BIGINT NOT NULL,
                    product_id TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    used_at TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY(partner_id) REFERENCES provider_partners(id),
                    FOREIGN KEY(player_id) REFERENCES provider_players(id)
                );
                CREATE TABLE IF NOT EXISTS provider_wallet_ledger (
                    id BIGSERIAL PRIMARY KEY,
                    partner_id BIGINT NOT NULL,
                    player_id BIGINT NOT NULL,
                    user_id BIGINT NOT NULL,
                    external_player_id TEXT NOT NULL,
                    reference TEXT NOT NULL,
                    operation TEXT NOT NULL CHECK (operation IN ('deposit', 'debit', 'credit', 'rollback', 'withdraw')),
                    amount REAL NOT NULL CHECK (amount > 0),
                    balance_before REAL NOT NULL,
                    balance_after REAL NOT NULL,
                    product_id TEXT,
                    round_reference TEXT,
                    original_reference TEXT,
                    stake_delta REAL NOT NULL DEFAULT 0,
                    payout_delta REAL NOT NULL DEFAULT 0,
                    ggr_delta REAL NOT NULL DEFAULT 0,
                    fee_percent REAL NOT NULL DEFAULT 0,
                    fee_delta REAL NOT NULL DEFAULT 0,
                    bonus_delta REAL NOT NULL DEFAULT 0,
                    cash_delta REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(partner_id, reference),
                    FOREIGN KEY(partner_id) REFERENCES provider_partners(id),
                    FOREIGN KEY(player_id) REFERENCES provider_players(id),
                    FOREIGN KEY(user_id) REFERENCES users(id)
                );
                CREATE TABLE IF NOT EXISTS provider_sandbox_players (
                    id BIGSERIAL PRIMARY KEY,
                    partner_id BIGINT NOT NULL,
                    external_player_id TEXT NOT NULL,
                    balance REAL NOT NULL DEFAULT 0 CHECK (balance >= 0),
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(partner_id, external_player_id),
                    FOREIGN KEY(partner_id) REFERENCES provider_partners(id)
                );
                CREATE TABLE IF NOT EXISTS provider_sandbox_wallet_ledger (
                    id BIGSERIAL PRIMARY KEY,
                    partner_id BIGINT NOT NULL,
                    player_id BIGINT NOT NULL,
                    user_id BIGINT,
                    external_player_id TEXT NOT NULL,
                    reference TEXT NOT NULL,
                    operation TEXT NOT NULL CHECK (operation IN ('deposit', 'debit', 'credit', 'rollback', 'withdraw')),
                    amount REAL NOT NULL CHECK (amount > 0),
                    balance_before REAL NOT NULL,
                    balance_after REAL NOT NULL,
                    product_id TEXT,
                    round_reference TEXT,
                    original_reference TEXT,
                    stake_delta REAL NOT NULL DEFAULT 0,
                    payout_delta REAL NOT NULL DEFAULT 0,
                    ggr_delta REAL NOT NULL DEFAULT 0,
                    fee_percent REAL NOT NULL DEFAULT 0,
                    fee_delta REAL NOT NULL DEFAULT 0,
                    bonus_delta REAL NOT NULL DEFAULT 0,
                    cash_delta REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(partner_id, reference),
                    FOREIGN KEY(partner_id) REFERENCES provider_partners(id),
                    FOREIGN KEY(player_id) REFERENCES provider_sandbox_players(id)
                );
                CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_wallet_rollback_original
                    ON provider_wallet_ledger(partner_id, original_reference)
                    WHERE operation = 'rollback';
                CREATE INDEX IF NOT EXISTS idx_provider_wallet_partner_date
                    ON provider_wallet_ledger(partner_id, created_at);
                CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_sandbox_rollback_original
                    ON provider_sandbox_wallet_ledger(partner_id, original_reference)
                    WHERE operation = 'rollback';
                CREATE INDEX IF NOT EXISTS idx_provider_sandbox_wallet_partner_date
                    ON provider_sandbox_wallet_ledger(partner_id, created_at);
                ALTER TABLE provider_wallet_ledger ADD COLUMN IF NOT EXISTS bonus_delta REAL NOT NULL DEFAULT 0;
                ALTER TABLE provider_wallet_ledger ADD COLUMN IF NOT EXISTS cash_delta REAL NOT NULL DEFAULT 0;
                ALTER TABLE provider_sandbox_wallet_ledger ADD COLUMN IF NOT EXISTS bonus_delta REAL NOT NULL DEFAULT 0;
                ALTER TABLE provider_sandbox_wallet_ledger ADD COLUMN IF NOT EXISTS cash_delta REAL NOT NULL DEFAULT 0;
                CREATE TABLE IF NOT EXISTS provider_hosted_ggr (
                    source_key TEXT PRIMARY KEY,
                    partner_id BIGINT NOT NULL,
                    user_id BIGINT NOT NULL,
                    product_id TEXT NOT NULL,
                    stake_amount REAL NOT NULL DEFAULT 0,
                    payout_amount REAL NOT NULL DEFAULT 0,
                    ggr_delta REAL NOT NULL DEFAULT 0,
                    fee_percent REAL NOT NULL DEFAULT 0,
                    fee_delta REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE INDEX IF NOT EXISTS idx_provider_hosted_ggr_partner_date
                    ON provider_hosted_ggr(partner_id, created_at);
            `);
            await db.query('ALTER TABLE provider_partners ADD COLUMN IF NOT EXISTS deleted_at TEXT');
            await db.query("ALTER TABLE provider_partners ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'production'");
        };
        schemaPromise = (async () => {
            try {
                await initialize();
            } catch (error) {
                schemaPromise = null;
                throw error;
            }
        })();
    }
    return schemaPromise;
}

async function reportFor(partnerId, from, to, environment) {
    const isSandbox = environment === 'sandbox';
    const ledgerTable = isSandbox ? 'provider_sandbox_wallet_ledger' : 'provider_wallet_ledger';
    const conditions = ['partner_id = $1'];
    const values = [partnerId];
    if (from) {
        values.push(`${from} 00:00:00+00`);
        conditions.push(`created_at::timestamptz >= $${values.length}::timestamptz`);
    }
    if (to) {
        values.push(new Date(Date.parse(`${to}T00:00:00Z`) + 24 * 60 * 60 * 1000)
            .toISOString());
        conditions.push(`created_at::timestamptz < $${values.length}::timestamptz`);
    }
    const ledgerResult = await db.query(`
        SELECT
            COALESCE(SUM(stake_delta), 0) AS stakes,
            COALESCE(SUM(payout_delta), 0) AS payouts,
            COALESCE(SUM(ggr_delta), 0) AS ggr,
            COALESCE(SUM(fee_delta), 0) AS fees,
            COALESCE(SUM(CASE WHEN operation = 'deposit' THEN amount ELSE 0 END), 0) AS deposits,
            COALESCE(SUM(CASE WHEN operation = 'withdraw' THEN amount ELSE 0 END), 0) AS withdrawals,
            COUNT(*) AS transactions
        FROM ${ledgerTable}
        WHERE ${conditions.join(' AND ')}
    `, values);
    const ledger = ledgerResult.rows[0] || {};
    const hostedDateConditions = ['pp.partner_id = $1::bigint'];
    const hostedDateValues = [partnerId];
    if (from) {
        hostedDateValues.push(`${from} 00:00:00+00`);
        hostedDateConditions.push(`game.created_at::timestamptz >= $${hostedDateValues.length}::timestamptz`);
    }
    if (to) {
        hostedDateValues.push(new Date(Date.parse(`${to}T00:00:00Z`) + 24 * 60 * 60 * 1000)
            .toISOString());
        hostedDateConditions.push(`game.created_at::timestamptz < $${hostedDateValues.length}::timestamptz`);
    }
    let hosted = { stakes: 0, payouts: 0, ggr: 0, fees: 0 };
    if (!isSandbox) {
        const hostedColumnsResult = await db.query(`
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = ANY($1::text[])
        `, [['bets', 'sport_prediction_slips', 'virtual_football_bets', 'lucky_wallet_ledger']]);
        const hostedColumns = new Map();
        for (const column of hostedColumnsResult.rows) {
            if (!hostedColumns.has(column.table_name)) hostedColumns.set(column.table_name, new Set());
            hostedColumns.get(column.table_name).add(column.column_name);
        }
        const queryHostedRows = async (tableName, sql, values) => {
            if (!hostedColumns.has(tableName)) return {};
            const result = await db.query(sql, values);
            return result.rows[0] || {};
        };
        const hasCashbackColumn = hostedColumns.get('sport_prediction_slips') &&
            hostedColumns.get('sport_prediction_slips').has('cashback');
        const hostedQueries = [];
        if (hostedColumns.has('bets')) {
            hostedQueries.push(queryHostedRows('bets', `
                SELECT
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE GREATEST(COALESCE(game.stake_amount, 0), 0) END), 0) AS stakes,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE GREATEST(COALESCE(game.actual_win, 0), 0) END), 0) AS payouts,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE GREATEST(COALESCE(game.stake_amount, 0), 0) -
                            GREATEST(COALESCE(game.actual_win, 0), 0) END), 0) AS ggr,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE ROUND(((GREATEST(COALESCE(game.stake_amount, 0), 0) -
                            GREATEST(COALESCE(game.actual_win, 0), 0)) * partner.fee_percent / 100.0)::numeric, 2) END), 0) AS fees
                FROM bets game
                JOIN provider_players pp ON pp.user_id = game.user_id
                JOIN provider_partners partner ON partner.id = pp.partner_id
                WHERE ${hostedDateConditions.join(' AND ')}
            `, hostedDateValues));
        }
        if (hostedColumns.has('sport_prediction_slips')) {
            hostedQueries.push(queryHostedRows('sport_prediction_slips', `
                SELECT
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE GREATEST(COALESCE(game.stake, 0), 0) END), 0) AS stakes,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE ${hasCashbackColumn ? 'GREATEST(COALESCE(game.payout, 0) + COALESCE(game.cashback, 0), 0)' : 'GREATEST(COALESCE(game.payout, 0), 0)'} END), 0) AS payouts,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE GREATEST(COALESCE(game.stake, 0), 0) -
                            ${hasCashbackColumn ? 'GREATEST(COALESCE(game.payout, 0) + COALESCE(game.cashback, 0), 0)' : 'GREATEST(COALESCE(game.payout, 0), 0)'} END), 0) AS ggr,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(game.status, '')) IN
                        ('open', 'pending', 'cancelled', 'canceled', 'void', 'refunded', 'refund', 'failed')
                        THEN 0 ELSE ROUND(((GREATEST(COALESCE(game.stake, 0), 0) -
                            ${hasCashbackColumn ? 'GREATEST(COALESCE(game.payout, 0) + COALESCE(game.cashback, 0), 0)' : 'GREATEST(COALESCE(game.payout, 0), 0)'}) * partner.fee_percent / 100.0)::numeric, 2) END), 0) AS fees
                FROM sport_prediction_slips game
                JOIN provider_players pp ON pp.user_id = game.user_id
                JOIN provider_partners partner ON partner.id = pp.partner_id
                WHERE ${hostedDateConditions.join(' AND ')}
            `, hostedDateValues));
        }
        if (hostedColumns.has('virtual_football_bets')) {
            hostedQueries.push(queryHostedRows('virtual_football_bets', `
                WITH game AS (
                    SELECT user_id,
                           COALESCE(NULLIF(slip_id, ''), id::text) AS slip_id,
                           CASE WHEN BOOL_AND(LOWER(COALESCE(status, '')) IN ('won', 'lost'))
                                THEN MAX(GREATEST(COALESCE(stake, 0), 0)) ELSE 0 END AS stakes,
                           CASE WHEN BOOL_AND(LOWER(COALESCE(status, '')) = 'won')
                                THEN MAX(GREATEST(COALESCE(stake, 0), 0)) *
                                     MAX(GREATEST(COALESCE(combined_odds, odds, 1), 0))
                                ELSE 0 END AS payouts,
                           MIN(created_at::timestamptz) AS created_at
                    FROM virtual_football_bets
                    GROUP BY user_id, COALESCE(NULLIF(slip_id, ''), id::text)
                )
                SELECT COALESCE(SUM(game.stakes), 0) AS stakes,
                       COALESCE(SUM(game.payouts), 0) AS payouts,
                       COALESCE(SUM(game.stakes - game.payouts), 0) AS ggr,
                       COALESCE(SUM(ROUND(((game.stakes - game.payouts) * partner.fee_percent / 100.0)::numeric, 2)), 0) AS fees
                FROM game
                JOIN provider_players pp ON pp.user_id = game.user_id
                JOIN provider_partners partner ON partner.id = pp.partner_id
                WHERE ${hostedDateConditions.join(' AND ')}
            `, hostedDateValues));
        }
        if (hostedColumns.has('lucky_wallet_ledger')) {
            hostedQueries.push(queryHostedRows('lucky_wallet_ledger', `
                SELECT COALESCE(SUM(CASE WHEN game.amount < 0 THEN -game.amount ELSE 0 END), 0) AS stakes,
                       COALESCE(SUM(CASE WHEN game.amount > 0 THEN game.amount ELSE 0 END), 0) AS payouts,
                       COALESCE(SUM(-game.amount), 0) AS ggr,
                       COALESCE(SUM(ROUND((-game.amount * partner.fee_percent / 100.0)::numeric, 2)), 0) AS fees
                FROM lucky_wallet_ledger game
                JOIN provider_players pp ON pp.user_id = game.user_id
                JOIN provider_partners partner ON partner.id = pp.partner_id
                WHERE ${hostedDateConditions.join(' AND ')}
                  AND LOWER(COALESCE(game.kind, '')) IN ('bet', 'win')
            `, hostedDateValues));
        }
        hosted = (await Promise.all(hostedQueries)).reduce((totals, row) => {
            totals.stakes += Number(row && row.stakes) || 0;
            totals.payouts += Number(row && row.payouts) || 0;
            totals.ggr += Number(row && row.ggr) || 0;
            totals.fees += Number(row && row.fees) || 0;
            return totals;
        }, { stakes: 0, payouts: 0, ggr: 0, fees: 0 });
    }
    const hostedStakes = Number(hosted.stakes) || 0;
    const hostedPayouts = Number(hosted.payouts) || 0;
    const hostedGgr = Number(hosted.ggr) || 0;
    const stakes = Number(ledger.stakes) + hostedStakes;
    const payouts = Number(ledger.payouts) + hostedPayouts;
    return {
        stakes: roundMoney(stakes),
        payouts: roundMoney(payouts),
        ggr: roundMoney(Number(ledger.ggr) + hostedGgr),
        providerFee: Math.max(0, roundMoney(Number(ledger.fees) + Number(hosted.fees))),
        deposits: roundMoney(ledger.deposits),
        withdrawals: roundMoney(ledger.withdrawals),
        transactions: Number(ledger.transactions) || 0
    };
}

function validateDate(value, label) {
    if (value == null || value === '') return '';
    const date = String(value);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== date) {
        throw new ProviderError(`${label} must use YYYY-MM-DD format.`);
    }
    return date;
}

async function publicPartnerAuth(req, res, next) {
    const authorization = req.get('authorization') || '';
    const key = authorization.replace(/^Bearer\s+/i, '').trim();
    if (!/^kgp_(?:test_)?[a-f0-9]{64}$/i.test(key)) {
        return res.status(401).json({ success: false, message: 'A valid provider API key is required.' });
    }
    const result = await db.query(`
        SELECT id, name, status, environment, fee_percent, products_json
        FROM provider_partners WHERE key_hash = $1::text
    `, [digest(key)]);
    const partner = result.rows[0];
    if (!partner) return res.status(401).json({ success: false, message: 'Invalid provider API key.' });
    if (partner.status !== 'active') {
        return res.status(403).json({ success: false, message: 'This provider account is disabled.' });
    }
    const now = Date.now();
    const record = partnerRequestCounts.get(partner.id);
    if (!record || now - record.startedAt >= 60000) {
        partnerRequestCounts.set(partner.id, { startedAt: now, count: 1 });
    } else {
        record.count += 1;
        if (record.count > PARTNER_RATE_LIMIT) {
            return res.status(429).json({ success: false, message: 'Provider API request limit exceeded.' });
        }
    }
    req.providerPartner = {
        id: Number(partner.id),
        name: partner.name,
        environment: partner.environment,
        feePercent: Number(partner.fee_percent) || 0,
        products: parseProducts(partner.products_json)
    };
    return next();
}

async function getOrCreatePlayer(partnerId, externalPlayerId, environment) {
    if (environment === 'sandbox') {
        const existingResult = await db.query(`
            SELECT id, external_player_id, balance FROM provider_sandbox_players
            WHERE partner_id = $1::bigint AND external_player_id = $2::text
        `, [partnerId, externalPlayerId]);
        const existing = existingResult.rows[0];
        if (existing) return existing;
        return dbTransaction(async tx => {
            const racedResult = await tx.query(`
                SELECT id, external_player_id, balance FROM provider_sandbox_players
                WHERE partner_id = $1::bigint AND external_player_id = $2::text
            `, [partnerId, externalPlayerId]);
            const raced = racedResult.rows[0];
            if (raced) return raced;
            const insert = await tx.query(`
                INSERT INTO provider_sandbox_players (partner_id, external_player_id)
                VALUES ($1::bigint, $2::text)
                RETURNING id, external_player_id, balance
            `, [partnerId, externalPlayerId]);
            const player = insert.rows[0];
            return {
                id: Number(player.id),
                external_player_id: externalPlayerId,
                balance: Number(player.balance) || 0
            };
        });
    }

    const existingResult = await db.query(`
        SELECT id, user_id, external_player_id FROM provider_players
        WHERE partner_id = $1::bigint AND external_player_id = $2::text
    `, [partnerId, externalPlayerId]);
    const existing = existingResult.rows[0];
    if (existing) return existing;

    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const username = `provider_${partnerId}_${crypto.randomBytes(12).toString('hex')}`;
    return dbTransaction(async tx => {
        const racedResult = await tx.query(`
            SELECT id, user_id, external_player_id FROM provider_players
            WHERE partner_id = $1::bigint AND external_player_id = $2::text
        `, [partnerId, externalPlayerId]);
        const raced = racedResult.rows[0];
        if (raced) return raced;
        const userResult = await tx.query(`
            INSERT INTO users (fullname, username, password, balance, created_at, updated_at)
            VALUES ($1::text, $2::text, $3::text, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id
        `, [`Provider player ${externalPlayerId}`, username, passwordHash]);
        const user = userResult.rows[0];
        const playerResult = await tx.query(`
            INSERT INTO provider_players (partner_id, external_player_id, user_id)
            VALUES ($1::bigint, $2::text, $3::bigint)
            RETURNING id, user_id, external_player_id
        `, [partnerId, externalPlayerId, Number(user.id)]);
        const player = playerResult.rows[0];
        return {
            id: Number(player.id),
            user_id: Number(user.id),
            external_player_id: externalPlayerId
        };
    });
}

async function getPlayer(partnerId, externalPlayerId, environment) {
    if (environment === 'sandbox') {
        const result = await db.query(`
            SELECT id, external_player_id, balance
            FROM provider_sandbox_players
            WHERE partner_id = $1::bigint AND external_player_id = $2::text
        `, [partnerId, externalPlayerId]);
        return result.rows[0] || null;
    }
    const result = await db.query(`
        SELECT pp.id, pp.user_id, pp.external_player_id
        FROM provider_players pp
        WHERE pp.partner_id = $1::bigint AND pp.external_player_id = $2::text
    `, [partnerId, externalPlayerId]);
    return result.rows[0] || null;
}

async function executeWalletTransaction(tx, details) {
    const {
        partnerId, player, externalPlayerId, reference, operation, amount,
        productId, roundReference, originalReference, feePercent, environment
    } = details;
    const sandbox = environment === 'sandbox';
    const ledgerTable = sandbox ? 'provider_sandbox_wallet_ledger' : 'provider_wallet_ledger';
    const duplicateResult = await tx.query(
        `SELECT * FROM ${ledgerTable} WHERE partner_id = $1::bigint AND reference = $2::text`,
        [partnerId, reference]
    );
    const duplicate = duplicateResult.rows[0];
    if (duplicate) {
        const sameRequest = duplicate.player_id === player.id &&
            duplicate.operation === operation &&
            Number(duplicate.amount) === amount &&
            (operation === 'rollback' || (duplicate.product_id || null) === productId) &&
            (duplicate.original_reference || null) === originalReference &&
            (duplicate.round_reference || null) === roundReference;
        if (!sameRequest) throw new ProviderError('reference was already used for a different transaction.', 409);
        const accountResult = sandbox
            ? await tx.query('SELECT balance FROM provider_sandbox_players WHERE id = $1::bigint AND partner_id = $2::bigint', [player.id, partnerId])
            : await tx.query('SELECT balance, bonus_balance FROM users WHERE id = $1::bigint', [player.user_id]);
        const account = accountResult.rows[0];
        return {
            duplicate: true,
            transaction: duplicate,
            balance: Number(account && account.balance) || 0,
            bonusBalance: sandbox ? 0 : roundMoney(Number(account && account.bonus_balance) || 0)
        };
    }

    const accountResult = sandbox
        ? await tx.query('SELECT balance FROM provider_sandbox_players WHERE id = $1::bigint AND partner_id = $2::bigint', [player.id, partnerId])
        : await tx.query('SELECT balance, bonus_balance FROM users WHERE id = $1::bigint', [player.user_id]);
    const account = accountResult.rows[0];
    if (!account) throw new ProviderError('Player wallet was not found.', 404);
    const balanceBefore = roundMoney(Number(account.balance) || 0);
    const bonusBalanceBefore = sandbox ? 0 : roundMoney(Number(account.bonus_balance) || 0);
    let balanceAfter;
    let bonusBalanceAfter = bonusBalanceBefore;
    let stakeDelta = 0;
    let payoutDelta = 0;
    let ggrDelta = 0;
    let feeDelta = 0;
    let bonusDelta = 0;
    let cashDelta = 0;
    let transactionAmount = amount;
    let transactionProduct = productId;
    const gamingProduct = productId !== 'fund';

    if (operation === 'rollback') {
        const originalResult = await tx.query(`
            SELECT * FROM ${ledgerTable}
            WHERE partner_id = $1::bigint AND player_id = $2::bigint AND reference = $3::text
              AND operation IN ('debit', 'credit')
        `, [partnerId, player.id, originalReference]);
        const original = originalResult.rows[0];
        if (!original) throw new ProviderError('The referenced game transaction could not be rolled back.', 404);
        if (Number(original.amount) !== amount) {
            throw new ProviderError('Rollback amount must match the original transaction amount.');
        }
        const priorRollbackResult = await tx.query(`
            SELECT id FROM ${ledgerTable}
            WHERE partner_id = $1::bigint AND original_reference = $2::text AND operation = 'rollback'
        `, [partnerId, originalReference]);
        const priorRollback = priorRollbackResult.rows[0];
        if (priorRollback) throw new ProviderError('The original transaction has already been rolled back.', 409);
        transactionAmount = Number(original.amount);
        transactionProduct = original.product_id || null;
        stakeDelta = -Number(original.stake_delta);
        payoutDelta = -Number(original.payout_delta);
        ggrDelta = -Number(original.ggr_delta);
        feeDelta = -Number(original.fee_delta);
        if (sandbox) {
            balanceAfter = roundMoney(balanceBefore - (Number(original.balance_after) - Number(original.balance_before)));
        } else {
            const originalCashDelta = Number.isFinite(Number(original.cash_delta))
                ? Number(original.cash_delta)
                : roundMoney(Number(original.balance_after) - Number(original.balance_before));
            const originalBonusDelta = Number.isFinite(Number(original.bonus_delta))
                ? Number(original.bonus_delta)
                : 0;
            bonusDelta = -roundMoney(originalBonusDelta);
            cashDelta = -roundMoney(originalCashDelta);
            balanceAfter = roundMoney(balanceBefore - originalCashDelta);
            bonusBalanceAfter = roundMoney(bonusBalanceBefore + originalBonusDelta);
        }
        if (balanceAfter < -1e-9 || bonusBalanceAfter < -1e-9) {
            throw new ProviderError('Insufficient player balance to reverse the original payout.', 409);
        }
    } else if (operation === 'deposit' || operation === 'credit') {
        balanceAfter = roundMoney(balanceBefore + amount);
        if (!sandbox) bonusBalanceAfter = bonusBalanceBefore;
        cashDelta = amount;
        if (operation === 'credit' && gamingProduct) {
            payoutDelta = amount;
            ggrDelta = -amount;
            feeDelta = roundMoney(ggrDelta * feePercent / 100);
        }
    } else {
        const totalBalance = roundMoney(balanceBefore + bonusBalanceBefore);
        if (totalBalance + 1e-9 < amount) throw new ProviderError('Insufficient player balance.', 409);
        const bonusSpent = sandbox ? 0 : roundMoney(Math.min(bonusBalanceBefore, amount));
        const cashSpent = roundMoney(amount - bonusSpent);
        balanceAfter = roundMoney(balanceBefore - cashSpent);
        bonusBalanceAfter = roundMoney(bonusBalanceBefore - bonusSpent);
        bonusDelta = bonusSpent;
        cashDelta = -cashSpent;
        if (operation === 'debit' && gamingProduct) {
            stakeDelta = amount;
            ggrDelta = amount;
            feeDelta = roundMoney(ggrDelta * feePercent / 100);
        }
    }

    const update = sandbox
        ? await tx.query(`
            UPDATE provider_sandbox_players SET balance = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2::bigint AND partner_id = $3::bigint AND CAST(balance AS DOUBLE PRECISION) = $4
        `, [balanceAfter, player.id, partnerId, balanceBefore])
        : await tx.query(`
            UPDATE users SET balance = $1, bonus_balance = $2, updated_at = CURRENT_TIMESTAMP
            WHERE id = $3::bigint AND CAST(balance AS DOUBLE PRECISION) = $4
              AND CAST(bonus_balance AS DOUBLE PRECISION) = $5
        `, [balanceAfter, bonusBalanceAfter, player.user_id, balanceBefore, bonusBalanceBefore]);
    if (update.rowCount !== 1) throw new ProviderError('Player wallet changed; retry with a new reference.', 409);
    const insertResult = await tx.query(`
        INSERT INTO ${ledgerTable}
            (partner_id, player_id, user_id, external_player_id, reference, operation, amount,
             balance_before, balance_after, product_id, round_reference, original_reference,
            stake_delta, payout_delta, ggr_delta, fee_percent, fee_delta, bonus_delta, cash_delta)
        VALUES ($1::bigint, $2::bigint, $3::bigint, $4::text, $5::text, $6::text, $7,
            $8, $9, $10::text, $11::text, $12::text, $13, $14, $15, $16, $17, $18, $19)
        RETURNING id
    `, [
        partnerId, player.id, sandbox ? null : player.user_id, externalPlayerId, reference, operation,
        transactionAmount, balanceBefore, balanceAfter, transactionProduct, roundReference, originalReference,
        stakeDelta, payoutDelta, ggrDelta, feePercent, feeDelta, bonusDelta, cashDelta
    ]);
    return {
        duplicate: false,
        transaction: { id: Number(insertResult.rows[0].id), reference, operation, amount: transactionAmount },
        balance: balanceAfter,
        bonusBalance: sandbox ? 0 : bonusBalanceAfter
    };
}

function createAppToken(player) {
    return new Promise((resolve, reject) => {
        authToken.sign({
            uid: Number(player.user_id),
            uname: String(player.username),
            sid: crypto.randomBytes(16).toString('hex'),
            scope: 'app',
            providerPartnerId: Number(player.partner_id),
            providerProductId: player.product_id
        }, '12h', (token, error) => {
            if (error || !token) return reject(new Error(error || 'Could not create hosted game session.'));
            return resolve(token);
        });
    });
}

function productsForRequest(req) {
    const requestPath = String(req.originalUrl || req.path || '').split('?')[0];
    const productRoutes = [
        [/^\/api\/fast-keno(?:\/|$)/, ['fast-keno']],
        [/^\/api\/red-keno(?:\/|$)/, ['red-keno']],
        [/^\/api\/boom-mines(?:\/|$)/, ['boom-mines']],
        [/^\/api\/spinwin-vr(?:\/|$)/, ['spin-win-vr']],
        [/^\/api\/virtual-football(?:\/|$)/, ['virtual-football']],
        [/^\/api\/sport-prediction(?:\/|$)/, ['sport-prediction', 'sportbet']],
        [/^\/api\/sportbet(?:\/|$)/, ['sportbet']],
        [/^\/api\/lucky(?:\/|$)/, ['lucky']],
        [/^\/api\/fund(?:\/|$)/, ['fund']],
        [/^\/api\/virtual-casino(?:\/|$)/, ['virtual-casino']]
    ];
    const matched = productRoutes.find(([pattern]) => pattern.test(requestPath));
    if (matched) return matched[1];
    if (/^\/api\/bets(?:\/|$)/.test(requestPath)) {
        return [
            'bingo', 'speed-bingo', 'spin-win', 'spin-win-vr', 'fast-keno', 'red-keno',
            'boom-mines', 'plinko', 'plinko-cup', 'ptop-game', 'minesweeper', 'keshkesh'
        ];
    }
    if (/^\/api\/game-state(?:\/|$)/.test(requestPath)) {
        const rawGame = String(req.query.game || req.body && req.body.game || '')
            .toLowerCase().replace(/[_\s]+/g, '-');
        const stateAliases = { fastkeno: 'fast-keno', redkeno: 'red-keno', 'spinwin-vr': 'spin-win-vr' };
        const stateGame = stateAliases[rawGame] || rawGame;
        return PRODUCT_IDS.has(stateGame) ? [stateGame] : [];
    }
    return null;
}

function hostedSessionGuard(req, res, next) {
    return asyncRoute(async (request, response, continueRequest) => {
        const authorization = request.get('authorization') || '';
        const token = authorization.replace(/^Bearer\s+/i, '').trim();
        if (!token || token.split('.').length !== 3) return continueRequest();
        const verification = await new Promise(resolve => {
            authToken.verify(token, (claims, error) => resolve({ claims, error }));
        });
        const claims = verification.claims;
        if (verification.error || !claims || !claims.providerPartnerId) return continueRequest();
        await ensureSchema();
        const partnerId = Number(claims.providerPartnerId);
        const partnerResult = await db.query(`
            SELECT status, environment, products_json FROM provider_partners WHERE id = $1::bigint
        `, [partnerId]);
        const partner = partnerResult.rows[0];
        if (!partner || partner.status !== 'active' || partner.environment !== 'production') {
            return response.status(403).json({ success: false, message: 'This hosted provider session is no longer active.' });
        }
        const launchedProduct = String(claims.providerProductId || '');
        const allowedProducts = parseProducts(partner.products_json);
        if (!PRODUCT_IDS.has(launchedProduct) || !allowedProducts.includes(launchedProduct)) {
            return response.status(403).json({ success: false, message: 'This product is no longer enabled for the provider account.' });
        }
        const routeProducts = productsForRequest(request);
        if (routeProducts && (!routeProducts.length || !routeProducts.includes(launchedProduct))) {
            return response.status(403).json({ success: false, message: 'This hosted session cannot access that product.' });
        }
        const userId = Number(claims.uid);
        if (!Number.isSafeInteger(userId) || userId <= 0) {
            return response.status(401).json({ success: false, message: 'This hosted player session is invalid.' });
        }
        for (const source of [request.body, request.query]) {
            if (!source || typeof source !== 'object') continue;
            for (const key of ['userId', 'user_id', 'uid']) {
                if (source[key] !== undefined && Number(source[key]) !== userId) {
                    return response.status(403).json({ success: false, message: 'A hosted session cannot access another player account.' });
                }
            }
        }
        request.providerUserId = userId;
        return continueRequest();
    })(req, res, next);
}

adminRouter.use(express.json({ limit: '32kb' }));
adminRouter.use(asyncRoute(async (req, res, next) => {
    await ensureSchema();
    return next();
}));

adminRouter.get('/catalog', (req, res) => {
    res.json({ success: true, products: PRODUCTS });
});

adminRouter.get('/partners', asyncRoute(async (req, res) => {
    const result = await db.query(`
        SELECT p.id, p.name, p.status, p.deleted_at, p.environment, p.fee_percent, p.products_json, p.key_prefix,
               p.created_at, p.updated_at,
               CASE WHEN p.environment = 'sandbox'
                    THEN (SELECT COUNT(*) FROM provider_sandbox_players spp WHERE spp.partner_id = p.id)
                    ELSE (SELECT COUNT(*) FROM provider_players pp WHERE pp.partner_id = p.id)
               END AS player_count
        FROM provider_partners p
        ORDER BY p.created_at DESC, p.id DESC
    `);
    const partners = await Promise.all((Array.isArray(result.rows) ? result.rows : []).map(async partner => ({
        id: Number(partner.id),
        name: partner.name,
        status: partner.deleted_at ? 'deleted' : partner.status,
        deletedAt: partner.deleted_at,
        environment: partner.environment,
        feePercent: Number(partner.fee_percent) || 0,
        products: parseProducts(partner.products_json),
        keyPrefix: partner.key_prefix,
        playerCount: Number(partner.player_count) || 0,
        createdAt: partner.created_at,
        updatedAt: partner.updated_at,
        report: await reportFor(partner.id, '', '', partner.environment)
    })));
    return res.json({ success: true, partners });
}));

adminRouter.post('/partners', requireProviderManager, asyncRoute(async (req, res) => {
    const name = String(req.body && req.body.name || '').trim();
    const feePercent = Number(req.body && req.body.feePercent);
    const products = normalizeProducts(req.body && req.body.products);
    if (name.length < 2 || name.length > 120) {
        throw new ProviderError('Partner name must be between 2 and 120 characters.');
    }
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
        throw new ProviderError('Provider fee must be between 0% and 100%.');
    }
    const apiKey = createApiKey('production');
    const result = await db.query(`
        INSERT INTO provider_partners (name, key_hash, key_prefix, fee_percent, products_json, environment)
        VALUES ($1, $2, $3, $4, $5, 'production')
        RETURNING id
    `, [name, digest(apiKey), apiKey.slice(0, 12), feePercent, JSON.stringify(products)]);
    return res.status(201).json({
        success: true,
        partner: { id: Number(result.rows[0].id), name, status: 'active', environment: 'production', feePercent, products },
        apiKey,
        message: 'Copy this API key now. It cannot be shown again.'
    });
}));

adminRouter.post('/partners/sandbox', requireProviderManager, asyncRoute(async (req, res) => {
    const name = String(req.body && req.body.name || 'Free buyer sandbox').trim();
    const products = normalizeProducts(req.body && req.body.products);
    if (name.length < 2 || name.length > 120) {
        throw new ProviderError('Sandbox name must be between 2 and 120 characters.');
    }
    const apiKey = createApiKey('sandbox');
    const result = await db.query(`
        INSERT INTO provider_partners
            (name, key_hash, key_prefix, fee_percent, products_json, environment)
        VALUES ($1, $2, $3, 0, $4, 'sandbox')
        RETURNING id
    `, [name, digest(apiKey), apiKey.slice(0, 12), JSON.stringify(products)]);
    return res.status(201).json({
        success: true,
        partner: {
            id: Number(result.rows[0].id),
            name,
            status: 'active',
            environment: 'sandbox',
            feePercent: 0,
            products
        },
        apiKey,
        message: 'Free sandbox key created. It cannot access production player wallets or hosted games.'
    });
}));

adminRouter.patch('/partners/:id', requireProviderManager, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ProviderError('Invalid partner ID.');
    const partnerResult = await db.query('SELECT * FROM provider_partners WHERE id = $1::bigint', [id]);
    const partner = partnerResult.rows[0];
    if (!partner) throw new ProviderError('Provider account not found.', 404);
    if (partner.deleted_at) throw new ProviderError('This provider account has been deleted.', 410);

    const body = req.body || {};
    const name = body.name === undefined ? partner.name : String(body.name).trim();
    if (partner.environment === 'sandbox' && body.feePercent !== undefined && Number(body.feePercent) !== 0) {
        throw new ProviderError('Sandbox buyer accounts must remain free.');
    }
    const feePercent = partner.environment === 'sandbox'
        ? 0
        : body.feePercent === undefined ? Number(partner.fee_percent) : Number(body.feePercent);
    const status = body.status === undefined ? partner.status : String(body.status);
    const products = body.products === undefined ? parseProducts(partner.products_json) : normalizeProducts(body.products);
    if (name.length < 2 || name.length > 120) throw new ProviderError('Partner name must be between 2 and 120 characters.');
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
        throw new ProviderError('Provider fee must be between 0% and 100%.');
    }
    if (!['active', 'disabled'].includes(status)) throw new ProviderError('Status must be active or disabled.');
    await db.query(`
        UPDATE provider_partners
        SET name = $1, fee_percent = $2, status = $3, products_json = $4, updated_at = CURRENT_TIMESTAMP
        WHERE id = $5::bigint
    `, [name, feePercent, status, JSON.stringify(products), id]);
    return res.json({ success: true });
}));

adminRouter.delete('/partners/:id', requireProviderManager, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ProviderError('Invalid partner ID.');
    const partnerResult = await db.query('SELECT id, deleted_at FROM provider_partners WHERE id = $1::bigint', [id]);
    const partner = partnerResult.rows[0];
    if (!partner) throw new ProviderError('Provider account not found.', 404);
    if (partner.deleted_at) return res.json({ success: true, deleted: true });

    await db.query(`
        UPDATE provider_partners
        SET status = 'disabled', deleted_at = CURRENT_TIMESTAMP,
            key_hash = $1, key_prefix = 'revoked', updated_at = CURRENT_TIMESTAMP
        WHERE id = $2::bigint AND deleted_at IS NULL
    `, [digest(createApiKey()), id]);
    return res.json({ success: true, deleted: true });
}));

adminRouter.post('/partners/:id/rotate-key', requireProviderManager, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new ProviderError('Invalid partner ID.');
    const partnerResult = await db.query(
        'SELECT environment FROM provider_partners WHERE id = $1::bigint AND deleted_at IS NULL',
        [id]
    );
    const partner = partnerResult.rows[0];
    if (!partner) throw new ProviderError('Provider account not found.', 404);
    const apiKey = createApiKey(partner.environment);
    const result = await db.query(`
        UPDATE provider_partners
        SET key_hash = $1, key_prefix = $2, updated_at = CURRENT_TIMESTAMP
        WHERE id = $3::bigint AND deleted_at IS NULL
    `, [digest(apiKey), apiKey.slice(0, 12), id]);
    if (!result.rowCount) throw new ProviderError('Provider account not found.', 404);
    return res.json({
        success: true,
        apiKey,
        message: 'The previous API key has been revoked. Copy this key now; it cannot be shown again.'
    });
}));

adminRouter.get('/transactions', asyncRoute(async (req, res) => {
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 50));
    const result = await db.query(`
        SELECT l.id, l.partner_id, p.name AS partner_name, p.environment,
               l.external_player_id, l.reference, l.operation, l.amount, l.balance_after,
               l.product_id, l.round_reference, l.original_reference,
               l.ggr_delta, l.fee_delta, l.created_at
        FROM (
            SELECT id, partner_id, external_player_id, reference, operation, amount, balance_after,
                   product_id, round_reference, original_reference, ggr_delta, fee_delta, created_at
            FROM provider_wallet_ledger
            UNION ALL
            SELECT id, partner_id, external_player_id, reference, operation, amount, balance_after,
                   product_id, round_reference, original_reference, ggr_delta, fee_delta, created_at
            FROM provider_sandbox_wallet_ledger
        ) l
        JOIN provider_partners p ON p.id = l.partner_id
        ORDER BY l.created_at DESC, l.id DESC LIMIT $1::integer
    `, [limit]);
    return res.json({ success: true, transactions: Array.isArray(result.rows) ? result.rows : [] });
}));

adminRouter.get('/reports', asyncRoute(async (req, res) => {
    const from = validateDate(req.query.from, 'from');
    const to = validateDate(req.query.to, 'to');
    const result = await db.query('SELECT id, name, environment, fee_percent FROM provider_partners ORDER BY name');
    const reports = await Promise.all((Array.isArray(result.rows) ? result.rows : []).map(async partner => ({
        partnerId: Number(partner.id),
        partnerName: partner.name,
        environment: partner.environment,
        feePercent: Number(partner.fee_percent) || 0,
        ...await reportFor(partner.id, from, to, partner.environment)
    })));
    const totals = reports.reduce((result, report) => {
        ['stakes', 'payouts', 'ggr', 'providerFee', 'deposits', 'withdrawals', 'transactions'].forEach(key => {
            result[key] += report[key];
        });
        return result;
    }, { stakes: 0, payouts: 0, ggr: 0, providerFee: 0, deposits: 0, withdrawals: 0, transactions: 0 });
    return res.json({ success: true, from: from || null, to: to || null, totals, partners: reports });
}));

publicRouter.use(express.json({ limit: '32kb' }));
publicRouter.use(asyncRoute(async (req, res, next) => {
    await ensureSchema();
    return next();
}));
publicRouter.use(asyncRoute(async (req, res, next) => {
    if (req.method === 'POST' && req.path === '/launches/exchange') return next();
    return publicPartnerAuth(req, res, next);
}));

publicRouter.get('/products', (req, res) => {
    const products = PRODUCTS.filter(product => req.providerPartner.products.includes(product.id));
    return res.json({
        success: true,
        environment: req.providerPartner.environment,
        launch_supported: req.providerPartner.environment === 'production',
        products
    });
});

publicRouter.post('/players', asyncRoute(async (req, res) => {
    const externalPlayerId = normalizePlayerReference(req.body && req.body.external_player_id);
    const environment = req.providerPartner.environment;
    const player = await getOrCreatePlayer(req.providerPartner.id, externalPlayerId, environment);
    let balance = Number(player.balance) || 0;
    if (environment !== 'sandbox') {
        const walletResult = await db.query('SELECT balance FROM users WHERE id = $1::bigint', [player.user_id]);
        const wallet = walletResult.rows[0];
        if (!wallet) {
            throw new ProviderError('Player wallet was not found.', 404);
        }
        balance = Number(wallet.balance) || 0;
    }
    return res.status(201).json({
        success: true,
        player: { external_player_id: externalPlayerId, balance, currency: 'ETB' }
    });
}));

publicRouter.get('/players/:externalPlayerId/wallet', asyncRoute(async (req, res) => {
    const externalPlayerId = normalizePlayerReference(req.params.externalPlayerId);
    const environment = req.providerPartner.environment;
    const player = await getPlayer(req.providerPartner.id, externalPlayerId, environment);
    if (!player) return res.status(404).json({ success: false, message: 'Player was not found.' });
    let balance = Number(player.balance) || 0;
    if (environment !== 'sandbox') {
        const walletResult = await db.query('SELECT balance FROM users WHERE id = $1::bigint', [player.user_id]);
        const wallet = walletResult.rows[0];
        if (!wallet || !Number.isFinite(Number(wallet.balance))) {
            return res.status(404).json({ success: false, message: 'Player wallet was not found.' });
        }
        balance = Number(wallet.balance);
    }
    return res.json({
        success: true,
        external_player_id: externalPlayerId,
        balance: Number(balance) || 0,
        currency: 'ETB'
    });
}));

publicRouter.post('/wallet/transactions', asyncRoute(async (req, res) => {
    const body = req.body || {};
    const externalPlayerId = normalizePlayerReference(body.external_player_id);
    const operation = String(body.operation || '').trim().toLowerCase();
    if (!['deposit', 'debit', 'credit', 'rollback', 'withdraw'].includes(operation)) {
        throw new ProviderError('operation must be deposit, debit, credit, rollback, or withdraw.');
    }
    const amount = normalizeMoney(body.amount);
    const reference = createIdempotencyReference(body.reference);
    const environment = req.providerPartner.environment;
    const player = await getPlayer(req.providerPartner.id, externalPlayerId, environment);
    if (!player) throw new ProviderError('Player was not found. Create the player before using the wallet.', 404);

    const productId = body.product_id == null ? null : String(body.product_id);
    if (['debit', 'credit'].includes(operation)) {
        if (!PRODUCT_IDS.has(productId)) throw new ProviderError('A supported product_id is required for game transactions.');
        if (!req.providerPartner.products.includes(productId)) {
            throw new ProviderError('This product is not enabled for the provider account.', 403);
        }
    }
    const roundReference = body.round_reference == null
        ? null
        : createIdempotencyReference(body.round_reference);
    const originalReference = body.original_reference == null
        ? null
        : createIdempotencyReference(body.original_reference);
    if (operation === 'rollback' && !originalReference) {
        throw new ProviderError('original_reference is required for a rollback.');
    }
    if (operation !== 'rollback' && originalReference) {
        throw new ProviderError('original_reference is only valid for a rollback.');
    }

    const partnerResult = await db.query(
        'SELECT fee_percent FROM provider_partners WHERE id = $1::bigint',
        [req.providerPartner.id]
    );
    const partner = partnerResult.rows[0];
    const feePercent = environment === 'sandbox' ? 0 : Number(partner && partner.fee_percent) || 0;
    const result = await dbTransaction(tx => executeWalletTransaction(tx, {
        partnerId: req.providerPartner.id,
        player,
        externalPlayerId,
        reference,
        operation,
        amount,
        productId,
        roundReference,
        originalReference,
        feePercent,
        environment
    }));

    return res.json({
        success: true,
        duplicate: result.duplicate,
        transaction: result.transaction,
        external_player_id: externalPlayerId,
        balance: result.balance,
        currency: 'ETB'
    });
}));

publicRouter.post('/launches', asyncRoute(async (req, res) => {
    if (req.providerPartner.environment === 'sandbox') {
        throw new ProviderError('Hosted game launches are production-only. Use sandbox wallet callbacks to test game transactions.', 403);
    }
    const externalPlayerId = normalizePlayerReference(req.body && req.body.external_player_id);
    const productId = String(req.body && req.body.product_id || '').trim();
    const product = PRODUCTS.find(item => item.id === productId);
    if (!product) throw new ProviderError('Choose a supported product_id.');
    if (!req.providerPartner.products.includes(productId)) {
        throw new ProviderError('This product is not enabled for the provider account.', 403);
    }
    const player = await getOrCreatePlayer(req.providerPartner.id, externalPlayerId, 'production');
    const code = crypto.randomBytes(32).toString('hex');
    await db.query(`
        INSERT INTO provider_launches (code_hash, partner_id, player_id, product_id, expires_at)
        VALUES ($1::text, $2::bigint, $3::bigint, $4::text, (CURRENT_TIMESTAMP + INTERVAL '2 minutes'))
    `, [digest(code), req.providerPartner.id, player.id, productId]);
    return res.status(201).json({
        success: true,
        launch_url: `/provider/launch?code=${encodeURIComponent(code)}`,
        expires_in_seconds: 120,
        product: { id: product.id, name: product.name }
    });
}));

publicRouter.post('/launches/exchange', asyncRoute(async (req, res) => {
    const code = String(req.body && req.body.code || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(code)) throw new ProviderError('A valid launch code is required.');
    const launchResult = await db.query(`
        SELECT l.code_hash, l.partner_id, l.player_id, l.product_id,
               pp.user_id, pp.external_player_id, u.username
        FROM provider_launches l
        JOIN provider_partners p ON p.id = l.partner_id
        JOIN provider_players pp ON pp.id = l.player_id
        JOIN users u ON u.id = pp.user_id
        WHERE l.code_hash = $1::text AND l.used_at IS NULL
          AND l.expires_at > CURRENT_TIMESTAMP AND p.status = 'active'
          AND p.environment = 'production'
    `, [digest(code)]);
    const launch = launchResult.rows[0];
    if (!launch) throw new ProviderError('Launch link is invalid, expired, or already used.', 401);
    const productsResult = await db.query(
        'SELECT products_json FROM provider_partners WHERE id = $1::bigint',
        [launch.partner_id]
    );
    const products = parseProducts(productsResult.rows[0] && productsResult.rows[0].products_json);
    if (!products.includes(launch.product_id)) {
        throw new ProviderError('This product is no longer enabled for the provider account.', 403);
    }
    const token = await createAppToken(launch);
    const claimed = await db.query(`
        UPDATE provider_launches SET used_at = CURRENT_TIMESTAMP
        WHERE code_hash = $1::text AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
    `, [launch.code_hash]);
    if (claimed.rowCount !== 1) throw new ProviderError('Launch link has already been used.', 409);
    const product = PRODUCTS.find(item => item.id === launch.product_id);
    return res.json({
        success: true,
        session: token,
        route: product.route,
        external_player_id: launch.external_player_id
    });
}));

publicRouter.get('/reports', asyncRoute(async (req, res) => {
    const from = validateDate(req.query.from, 'from');
    const to = validateDate(req.query.to, 'to');
    return res.json({
        success: true,
        partner: req.providerPartner.name,
        environment: req.providerPartner.environment,
        fee_percent: req.providerPartner.feePercent,
        report: await reportFor(req.providerPartner.id, from, to, req.providerPartner.environment)
    });
}));

publicRouter.get('/wallet/transactions', asyncRoute(async (req, res) => {
    const externalPlayerId = req.query.external_player_id == null
        ? ''
        : normalizePlayerReference(req.query.external_player_id);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 50));
    const result = await db.query(`
        SELECT external_player_id, reference, operation, amount, balance_before, balance_after,
               product_id, round_reference, original_reference, ggr_delta, created_at
        FROM ${req.providerPartner.environment === 'sandbox' ? 'provider_sandbox_wallet_ledger' : 'provider_wallet_ledger'}
        WHERE partner_id = $1::bigint AND ($2::text = '' OR external_player_id = $3::text)
        ORDER BY id DESC LIMIT $4::integer
    `, [req.providerPartner.id, externalPlayerId, externalPlayerId, limit]);
    return res.json({ success: true, transactions: Array.isArray(result.rows) ? result.rows : [] });
}));

module.exports = {
    adminRouter,
    publicRouter,
    products: PRODUCTS,
    installHostedGgrTriggers,
    executeWalletTransaction,
    normalizeMoney,
    hostedSessionGuard
};
