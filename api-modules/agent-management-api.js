const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { pool: db } = require('../database/db');
const paymentLimits = require('./payment-limits');
const merchantLimits = require('./merchant-limits');
const agentPaymentLimits = require('./agent-payment-limits');

async function query(sql, params = [], executor = db) {
    return executor.query(sql, params);
}

async function queryOne(sql, params = [], executor = db) {
    const result = await query(sql, params, executor);
    return result.rows[0];
}

async function queryAll(sql, params = [], executor = db) {
    const result = await query(sql, params, executor);
    return result.rows;
}

let databaseReady = Promise.resolve();
function queueDatabaseQuery(sql, params = []) {
    databaseReady = databaseReady.then(() => db.query(sql, params));
    return databaseReady;
}

async function withTransaction(work) {
    const client = await db.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const result = await work(client);
        await client.query('COMMIT');
        transactionStarted = false;
        return result;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Agent management transaction rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function tableColumns(tableName) {
    const result = await db.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
    );
    return result.rows.map(column => ({ name: column.column_name }));
}
const authToken = require('./auth-token');
const childStore = require('./agent-child-store');
const cashierRedKeno = require('./cashier-redkeno-api');
const cashierVirtualFootball = require('./cashier-virtual-football-api');
const cashierBingo = require('./cashier-bingo-api');
const cashierSpinWinVr = require('./cashier-spinwin-vr-api');
const cashierRacing = require('./cashier-racing-api');
const cashierGameWallet = require('./cashier-game-wallet');
const corepayStore = require('./corepay-store');
const { sendInlineFile } = require('./inline-file');
const sportsbookTaxSettings = require('./sportsbook-tax-settings');
const ticketExpiry = require('./unclaimed-ticket-expiry');
const brandQr = require('./brand-qr');
const { normalizeEthiopianPhone } = require('./ethiopian-phone');

const managementRouter = express.Router();
const cashierRouter = express.Router();
const CASHIER_COOKIE = 'cashier_portal_session';
const MAX_CASHIER_COREPAY_RECEIPT_BYTES = 1_500_000;
const MANAGER_ROLES = new Set(['superroot', 'admin']);
const OWNER_ROLES = new Set(['master_agent', 'own_shop']);
const CASHIER_GAME_KEYS = new Set([
    'sportsbook', 'red-keno', 'spin-win-vr', 'bingo', 'virtual-football',
    'dog-racing', 'horse-racing', 'car-racing'
]);
// PostgreSQL initialization is handled by the application modules asynchronously.

queueDatabaseQuery(`
    CREATE TABLE IF NOT EXISTS agent_cashiers (
        id BIGSERIAL PRIMARY KEY,
        owner_user_id BIGINT NOT NULL,
        full_name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        phone TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        float_balance REAL NOT NULL DEFAULT 0 CHECK(float_balance >= 0),
        package_balance REAL NOT NULL DEFAULT 0 CHECK(package_balance >= 0),
        package_mode TEXT NOT NULL DEFAULT 'per_game' CHECK(package_mode IN ('shared', 'per_game')),
        red_keno_balance REAL NOT NULL DEFAULT 0 CHECK(red_keno_balance >= 0),
        shop_name TEXT NOT NULL,
        location TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
        corepay_enabled INTEGER NOT NULL DEFAULT 0 CHECK(corepay_enabled IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_agent_cashiers_owner
        ON agent_cashiers(owner_user_id, created_at);
    CREATE TABLE IF NOT EXISTS agent_cashier_presence (
        cashier_id BIGINT PRIMARY KEY,
        last_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS agent_cashier_wallet_settings (
        owner_user_id BIGINT PRIMARY KEY,
        wallet_mode TEXT NOT NULL DEFAULT 'package' CHECK(wallet_mode IN ('package', 'cash')),
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS agent_cashier_game_wallet_modes (
        owner_user_id BIGINT NOT NULL,
        game_key TEXT NOT NULL,
        wallet_mode TEXT NOT NULL CHECK(wallet_mode IN ('package', 'cash')),
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (owner_user_id, game_key)
    );
    CREATE TABLE IF NOT EXISTS cashier_game_wallets (
        cashier_id BIGINT NOT NULL,
        game_key TEXT NOT NULL,
        package_balance REAL NOT NULL DEFAULT 0 CHECK(package_balance >= 0),
        target_rtp REAL NOT NULL DEFAULT 95 CHECK(target_rtp >= 1 AND target_rtp <= 100),
        max_ticket_stake REAL CHECK(max_ticket_stake IS NULL OR max_ticket_stake > 0),
        max_daily_stake REAL CHECK(max_daily_stake IS NULL OR max_daily_stake > 0),
        agent_max_ticket_stake REAL CHECK(agent_max_ticket_stake IS NULL OR agent_max_ticket_stake > 0),
        agent_max_daily_stake REAL CHECK(agent_max_daily_stake IS NULL OR agent_max_daily_stake > 0),
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (cashier_id, game_key)
    );
    CREATE TABLE IF NOT EXISTS cashier_game_wallet_ledger (
        id BIGSERIAL PRIMARY KEY,
        cashier_id BIGINT NOT NULL,
        game_key TEXT NOT NULL,
        entry_type TEXT NOT NULL CHECK(entry_type IN ('allocation', 'stake', 'payout', 'refund')),
        amount REAL NOT NULL,
        balance_after REAL NOT NULL,
        actor_name TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS root_game_package_pools (
        game_key TEXT PRIMARY KEY,
        balance REAL NOT NULL DEFAULT 0 CHECK(balance >= 0),
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS root_game_package_pool_ledger (
        id BIGSERIAL PRIMARY KEY,
        game_key TEXT NOT NULL,
        entry_type TEXT NOT NULL CHECK(entry_type IN ('top_up', 'allocation')),
        amount REAL NOT NULL,
        balance_after REAL NOT NULL,
        actor_name TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_cashier_game_wallet_ledger
        ON cashier_game_wallet_ledger(cashier_id, game_key, created_at DESC);
`);
async function ensureCashierColumns() {
    const cashierColumns = await tableColumns('agent_cashiers');
    const ensure = async (name, definition) => {
        if (!cashierColumns.some(column => column.name === name)) {
            await db.query(`ALTER TABLE agent_cashiers ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
        }
    };
    await ensure('float_balance', 'REAL NOT NULL DEFAULT 0 CHECK(float_balance >= 0)');
    await ensure('package_balance', 'REAL NOT NULL DEFAULT 0 CHECK(package_balance >= 0)');
    await ensure('package_mode', "TEXT NOT NULL DEFAULT 'per_game' CHECK(package_mode IN ('shared', 'per_game'))");
    await ensure('customer_deposits_enabled', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await ensure('unclaimed_reports_enabled', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await ensure('corepay_enabled', 'BOOLEAN NOT NULL DEFAULT FALSE');
}
queueDatabaseQuery(`
    CREATE TABLE IF NOT EXISTS cashier_sportsbook_prints (
        id BIGSERIAL PRIMARY KEY,
        cashier_id BIGINT NOT NULL,
        slip_id TEXT NOT NULL,
        ticket_id BIGINT,
        printed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cashier_sportsbook_tickets (
        id BIGSERIAL PRIMARY KEY,
        ticket_code TEXT NOT NULL UNIQUE,
        request_id TEXT NOT NULL UNIQUE,
        cashier_id BIGINT NOT NULL,
        stake REAL NOT NULL,
        total_odds REAL NOT NULL,
        potential_win REAL NOT NULL,
        gross_potential_win REAL NOT NULL DEFAULT 0,
        tax_amount REAL NOT NULL DEFAULT 0,
        tax_rate_percent REAL NOT NULL DEFAULT 15,
        tax_basis TEXT NOT NULL DEFAULT 'stake',
        stake_tax_amount REAL NOT NULL DEFAULT 0,
        stake_tax_rate_percent REAL NOT NULL DEFAULT 15,
        win_tax_amount REAL NOT NULL DEFAULT 0,
        win_tax_rate_percent REAL NOT NULL DEFAULT 15,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'won', 'lost', 'paid')),
        created_at TEXT NOT NULL,
        verified_at TEXT,
        paid_at TEXT,
        payout REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS cashier_sportsbook_paper_slips (
        paper_slip_id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        player_id BIGINT NOT NULL,
        player_name TEXT NOT NULL,
        stake REAL NOT NULL,
        total_odds REAL NOT NULL,
        potential_win REAL NOT NULL,
        selections_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'booked')),
        created_at TEXT NOT NULL,
        booked_ticket_id BIGINT,
        cashier_id BIGINT
    );
    CREATE TABLE IF NOT EXISTS cashier_sportsbook_selections (
        id BIGSERIAL PRIMARY KEY,
        ticket_id BIGINT NOT NULL,
        match_id TEXT NOT NULL,
        market_key TEXT NOT NULL,
        pick_key TEXT NOT NULL,
        pick_label TEXT NOT NULL,
        odds_value REAL NOT NULL,
        FOREIGN KEY (ticket_id) REFERENCES cashier_sportsbook_tickets(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS cashier_sportsbook_ledger (
        id BIGSERIAL PRIMARY KEY,
        cashier_id BIGINT NOT NULL,
        ticket_id BIGINT NOT NULL,
        entry_type TEXT NOT NULL CHECK(entry_type IN ('stake', 'payout')),
        amount REAL NOT NULL,
        balance_after REAL NOT NULL,
        actor_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cashier_customer_deposits (
        id BIGSERIAL PRIMARY KEY,
        cashier_id BIGINT NOT NULL,
        user_id BIGINT NOT NULL,
        amount REAL NOT NULL CHECK(amount > 0),
        created_at TEXT NOT NULL
    );
`);
async function ensureSportsbookColumns() {
    const printColumns = await tableColumns('cashier_sportsbook_prints');
    const ticketColumns = await tableColumns('cashier_sportsbook_tickets');
    if (!printColumns.some(column => column.name === 'ticket_id')) {
        await db.query('ALTER TABLE cashier_sportsbook_prints ADD COLUMN IF NOT EXISTS ticket_id BIGINT');
    }
    const ensure = async (name, definition) => {
        if (!ticketColumns.some(column => column.name === name)) {
            await db.query(`ALTER TABLE cashier_sportsbook_tickets ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
        }
    };
    await ensure('gross_potential_win', 'REAL NOT NULL DEFAULT 0');
    await ensure('tax_amount', 'REAL NOT NULL DEFAULT 0');
    await ensure('tax_rate_percent', 'REAL NOT NULL DEFAULT 15');
    await ensure('tax_basis', "TEXT NOT NULL DEFAULT 'gross_potential_win'");
    await ensure('stake_tax_amount', 'REAL NOT NULL DEFAULT 0');
    await ensure('stake_tax_rate_percent', 'REAL NOT NULL DEFAULT 15');
    await ensure('win_tax_amount', 'REAL NOT NULL DEFAULT 0');
    await ensure('win_tax_rate_percent', 'REAL NOT NULL DEFAULT 15');
}

databaseReady = databaseReady.then(() => ensureCashierColumns()).catch(error => {
    console.error('[AGENT MANAGEMENT] Could not initialize cashier columns:', error.message);
});
databaseReady = databaseReady.then(() => ensureSportsbookColumns()).catch(error => {
    console.error('[AGENT MANAGEMENT] Could not initialize sportsbook columns:', error.message);
});
queueDatabaseQuery(`
    CREATE INDEX IF NOT EXISTS idx_cashier_sportsbook_prints_date
        ON cashier_sportsbook_prints(cashier_id, printed_at);
    CREATE INDEX IF NOT EXISTS idx_cashier_sportsbook_prints_ticket
        ON cashier_sportsbook_prints(cashier_id, ticket_id, printed_at);
    CREATE INDEX IF NOT EXISTS idx_cashier_sportsbook_tickets_cashier_date
        ON cashier_sportsbook_tickets(cashier_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_cashier_sportsbook_tickets_code
        ON cashier_sportsbook_tickets(ticket_code);
    CREATE INDEX IF NOT EXISTS idx_cashier_sportsbook_selections_ticket
        ON cashier_sportsbook_selections(ticket_id, id);
    CREATE INDEX IF NOT EXISTS idx_cashier_sportsbook_ledger_cashier_date
        ON cashier_sportsbook_ledger(cashier_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_cashier_customer_deposits_cashier_date
        ON cashier_customer_deposits(cashier_id, created_at DESC);
`);
queueDatabaseQuery(`CREATE TABLE IF NOT EXISTS sportsbook_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value REAL NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);
queueDatabaseQuery(`INSERT INTO sportsbook_settings (setting_key, setting_value)
    VALUES ('cashier_stake_tax_percent', $1) ON CONFLICT DO NOTHING`,
    [sportsbookTaxSettings.DEFAULT_TAX_RATE_PERCENT]);
queueDatabaseQuery(`INSERT INTO sportsbook_settings (setting_key, setting_value)
    VALUES ('cashier_win_tax_percent', $1) ON CONFLICT DO NOTHING`,
    [sportsbookTaxSettings.DEFAULT_TAX_RATE_PERCENT]);
queueDatabaseQuery(`CREATE TABLE IF NOT EXISTS agent_unclaimed_ticket_deadlines (
    game TEXT NOT NULL,
    cashier_id BIGINT NOT NULL,
    ticket_code TEXT NOT NULL,
    round_id TEXT NOT NULL DEFAULT '',
    redemption_deadline TEXT,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (game, cashier_id, ticket_code, round_id)
)`);
const currentSportsbookTaxRates = {
    stakeTaxRatePercent: sportsbookTaxSettings.DEFAULT_TAX_RATE_PERCENT,
    winTaxRatePercent: sportsbookTaxSettings.DEFAULT_TAX_RATE_PERCENT
};
queueDatabaseQuery(`UPDATE cashier_sportsbook_tickets
    SET gross_potential_win = ROUND((stake * total_odds)::numeric, 2),
        stake_tax_amount = CASE WHEN tax_basis = 'stake' THEN tax_amount ELSE 0 END,
        stake_tax_rate_percent = CASE WHEN tax_basis = 'stake' THEN tax_rate_percent ELSE 0 END,
        win_tax_amount = CASE WHEN tax_basis = 'stake' THEN 0 ELSE tax_amount END,
        win_tax_rate_percent = CASE WHEN tax_basis = 'stake' THEN 0 ELSE tax_rate_percent END
    WHERE tax_basis != 'dual'`);
queueDatabaseQuery(`UPDATE cashier_sportsbook_tickets
    SET gross_potential_win = ROUND((stake * total_odds)::numeric, 2),
        stake_tax_amount = ROUND((stake * $1 / 100)::numeric, 2),
        stake_tax_rate_percent = $2,
        win_tax_amount = ROUND((ROUND((stake * total_odds)::numeric, 2) * $3 / 100)::numeric, 2),
        win_tax_rate_percent = $4,
        tax_amount = ROUND((stake * $5 / 100)::numeric, 2) +
            ROUND((ROUND((stake * total_odds)::numeric, 2) * $6 / 100)::numeric, 2),
        tax_rate_percent = $7,
        tax_basis = 'dual',
        potential_win = ROUND((ROUND((stake * total_odds)::numeric, 2) -
            ROUND((stake * $8 / 100)::numeric, 2) -
            ROUND((ROUND((stake * total_odds)::numeric, 2) * $9 / 100)::numeric, 2))::numeric, 2)
    WHERE gross_potential_win = 0 AND tax_amount = 0 AND stake > 0 AND total_odds > 1`, [
        currentSportsbookTaxRates.stakeTaxRatePercent,
        currentSportsbookTaxRates.stakeTaxRatePercent,
        currentSportsbookTaxRates.winTaxRatePercent,
        currentSportsbookTaxRates.winTaxRatePercent,
        currentSportsbookTaxRates.stakeTaxRatePercent,
        currentSportsbookTaxRates.winTaxRatePercent,
        currentSportsbookTaxRates.stakeTaxRatePercent,
        currentSportsbookTaxRates.stakeTaxRatePercent,
        currentSportsbookTaxRates.winTaxRatePercent
    ]);

function verifyToken(token) {
    return new Promise(resolve => authToken.verify(token, (claims, error) => {
        resolve(error ? null : claims);
    }));
}

async function getSportsbookTaxRates(executor = db) {
    const result = await executor.query(`SELECT setting_key, setting_value
        FROM sportsbook_settings
        WHERE setting_key IN ('cashier_stake_tax_percent', 'cashier_win_tax_percent')`);
    const settings = new Map(result.rows.map(row => [row.setting_key, Number(row.setting_value)]));
    const stakeTaxRatePercent = settings.get('cashier_stake_tax_percent');
    const winTaxRatePercent = settings.get('cashier_win_tax_percent');
    if (!sportsbookTaxSettings.validRate(stakeTaxRatePercent) ||
        !sportsbookTaxSettings.validRate(winTaxRatePercent)) {
        throw new Error('Sportsbook stake or possible-win tax setting is missing or invalid.');
    }
    return { stakeTaxRatePercent, winTaxRatePercent };
}

async function getSportsbookTaxRatePercent(executor = db) {
    return (await getSportsbookTaxRates(executor)).stakeTaxRatePercent;
}

function readCookie(req, name) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith(`${name}=`));
    if (!cookie) return '';
    try {
        return decodeURIComponent(cookie.slice(name.length + 1));
    } catch (error) {
        return '';
    }
}

function parseCashierCorepayPayoutReceipt(value) {
    if (typeof value !== 'string' ||
        value.length > Math.ceil(MAX_CASHIER_COREPAY_RECEIPT_BYTES * 4 / 3) + 128) {
        throw new Error('Choose a JPG, PNG, or PDF payout receipt smaller than 1.5 MB');
    }
    const match = value.match(/^data:(image\/(?:jpeg|png)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match) throw new Error('Payout receipt must be a JPG, PNG, or PDF file');
    const mime = match[1].toLowerCase();
    const data = Buffer.from(match[2], 'base64');
    const valid = mime === 'image/jpeg'
        ? data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 &&
            data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9
        : mime === 'image/png'
            ? data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : data.subarray(0, 5).toString('ascii') === '%PDF-';
    if (!data.length || data.length > MAX_CASHIER_COREPAY_RECEIPT_BYTES || !valid) {
        throw new Error('Payout receipt content does not match its JPG, PNG, or PDF file type');
    }
    return { mime, data, transactionId: '' };
}

async function rootManager(req, res, next) {
    if (req.authUser && req.authUser.staffUserId) {
        req.rootAdmin = {
            username: req.authUser.username,
            role: req.authUser.role
        };
        next();
        return;
    }
    const claims = await verifyToken(readCookie(req, 'root_admin_session'));
    if (!claims || claims.scope !== 'root-admin' || !MANAGER_ROLES.has(claims.role)) {
        res.status(403).json({ success: false, message: 'Root admin permission required' });
        return;
    }
    req.rootAdmin = claims;
    next();
}

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function hashPassword(password) {
    return crypto.createHash('sha256').update(password).digest('hex');
}

async function getOwner(ownerId) {
    return (await queryOne(`
        SELECT id, fullname, username, phone, role, status
        FROM users
        WHERE id = $1 AND role IN ('master_agent', 'own_shop', 'agent')
    `, [ownerId]));
}

function validateOwnerBody(body) {
    const fullName = typeof body.fullname === 'string' ? body.fullname.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const phone = normalizeEthiopianPhone(body.phone);
    const password = typeof body.password === 'string' ? body.password : '';
    const status = body.status;
    const corepayVisible = body.corepayVisible;
    if (!fullName || fullName.length > 100 || username.length < 3 || username.length > 50 || !phone) {
        return { error: 'Enter a full name, a username (3–50 characters), and a valid Ethiopian phone number.' };
    }
    if (!['active', 'suspended', 'banned'].includes(status)) {
        return { error: 'Choose active, suspended, or deleted status.' };
    }
    if (typeof corepayVisible !== 'boolean') {
        return { error: 'Choose whether this account is visible in COREPAY.' };
    }
    if (password && password.length < 6) {
        return { error: 'Password must be at least 6 characters.' };
    }
    return { fullName, username, phone, password, status, corepayVisible };
}

async function ownerCashierList(ownerId) {
    return (await queryAll(`
        SELECT id, owner_user_id, full_name, username, phone, shop_name, location,
               status, float_balance, red_keno_balance, created_at, updated_at,
               CASE WHEN p.cashier_id IS NOT NULL THEN 1 ELSE 0 END AS is_online,
               p.last_seen AS last_seen
        FROM agent_cashiers c
        LEFT JOIN agent_cashier_presence p
          ON p.cashier_id = c.id
         AND CASE WHEN p.last_seen ~ '^\\d{4}-\\d{2}-\\d{2}' THEN p.last_seen::timestamptz END
             >= (CURRENT_TIMESTAMP - INTERVAL '75 seconds')
         AND c.status = 'active'
        WHERE c.owner_user_id = $1
        ORDER BY c.created_at DESC, c.id DESC
    `, [ownerId]));
}

async function rootTicketReport(req, res, unclaimedOnly = false) {
    try {
        const page = Number(req.query.page || 1);
        const pageSize = Number(req.query.pageSize || 50);
        const ownerId = req.query.agentId ? validId(req.query.agentId) : null;
        const cashierId = req.query.cashierId ? validId(req.query.cashierId) : null;
        const game = String(req.query.game || '').trim();
        const claimStatus = unclaimedOnly ? 'unclaimed' : String(req.query.claimStatus || '').trim();
        const status = String(req.query.status || '').trim();
        const search = String(req.query.search || '').trim().slice(0, 100);
        const from = String(req.query.from || '').trim();
        const to = String(req.query.to || '').trim();
        if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 ||
            !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 ||
            (req.query.agentId && !ownerId) || (req.query.cashierId && !cashierId) ||
            (game && !ticketExpiry.VALID_GAMES.has(game)) ||
            !['', 'unclaimed', 'claimed'].includes(claimStatus) ||
            !['', 'open', 'won', 'lost', 'paid'].includes(status) ||
            (from && !ticketExpiry.validDate(from)) || (to && !ticketExpiry.validDate(to)) ||
            (from && to && to < from)) {
            return res.status(400).json({
                success: false,
                message: 'Choose valid ticket report filters.',
                tickets: [],
                cashierOptions: [],
                summary: { ticketCount: 0, stake: 0, payout: 0, winAmount: 0, net: 0 },
                pagination: { page, pageSize, total: 0, totalPages: 1 }
            });
        }

        const reportRows = `
            SELECT 'sportsbook' AS game, t.ticket_code, t.id AS ticket_id, NULL AS round_id,
                   '' AS customer_name, c.id AS cashier_id, c.full_name AS cashier_name,
                   c.username AS cashier_username, o.id AS agent_id, o.fullname AS agent_name,
                   t.stake, t.payout, t.status, NULLIF(t.created_at::text, '')::timestamptz AS created_at,
                   CASE WHEN t.status IN ('won', 'paid')
                       THEN CASE WHEN t.payout > 0 THEN t.payout ELSE t.potential_win END ELSE 0 END AS win_amount,
                   CASE WHEN t.status = 'won' THEN 'unclaimed'
                        WHEN t.status = 'paid' THEN 'claimed' ELSE '' END AS claim_status
            FROM cashier_sportsbook_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            JOIN users o ON o.id = c.owner_user_id
            UNION ALL
            SELECT 'red-keno', COALESCE(p.paper_code, b.ticket_code), MIN(b.id), b.round,
                   '', c.id, c.full_name, c.username, o.id, o.fullname, SUM(b.stake), SUM(b.payout),
                   CASE WHEN SUM(b.payout) > 0 THEN 'won'
                        WHEN SUM(CASE WHEN b.status = 'open' THEN 1 ELSE 0 END) > 0 THEN 'open'
                        ELSE 'lost' END,
                   MIN(b.created_at)::timestamptz,
                   SUM(CASE WHEN b.status = 'won' AND b.redeemed_at IS NULL THEN b.payout ELSE 0 END),
                   CASE WHEN SUM(CASE WHEN b.status = 'won' AND b.payout > 0
                       AND b.redeemed_at IS NULL THEN 1 ELSE 0 END) > 0 THEN 'unclaimed'
                        WHEN SUM(CASE WHEN b.status = 'won' AND b.payout > 0 THEN 1 ELSE 0 END) > 0
                            THEN 'claimed' ELSE '' END
            FROM cashier_red_keno_bets b
            JOIN agent_cashiers c ON c.id = b.cashier_id
            JOIN users o ON o.id = c.owner_user_id
            LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
            GROUP BY c.id, c.full_name, c.username, o.id, o.fullname,
                     COALESCE(p.paper_code, b.ticket_code), b.round
            UNION ALL
            SELECT 'spin-win-vr', t.ticket_code, t.id, t.round_id, t.customer_name,
                   c.id, c.full_name, c.username, o.id, o.fullname, t.stake, t.payout, t.status,
                   t.created_at::timestamptz,
                   CASE WHEN t.status IN ('won', 'paid') THEN t.payout ELSE 0 END,
                   CASE WHEN t.status = 'won' THEN 'unclaimed'
                        WHEN t.status = 'paid' THEN 'claimed' ELSE '' END
            FROM cashier_spinwin_vr_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            JOIN users o ON o.id = c.owner_user_id
            UNION ALL
            SELECT 'bingo', 'BINGO-' || b.id, b.id, b.round, b.player_name,
                   c.id, c.full_name, c.username, o.id, o.fullname, b.stake, b.payout,
                   CASE WHEN b.winner_rank IS NULL THEN 'open'
                        WHEN b.payout > 0 THEN 'won' ELSE 'lost' END,
                   b.created_at::timestamptz, CASE WHEN b.winner_rank IS NOT NULL THEN b.payout ELSE 0 END,
                   CASE WHEN b.winner_rank IS NOT NULL AND b.payout > 0 THEN 'claimed' ELSE '' END
            FROM cashier_bingo_bookings b
            JOIN agent_cashiers c ON c.id = b.cashier_id
            JOIN users o ON o.id = c.owner_user_id
            UNION ALL
            SELECT 'virtual-football', t.ticket_code, t.id, t.round, '',
                   c.id, c.full_name, c.username, o.id, o.fullname, t.stake, t.payout, t.status,
                   NULLIF(t.created_at::text, '')::timestamptz,
                   CASE WHEN t.status IN ('won', 'paid') THEN t.payout ELSE 0 END,
                   CASE WHEN t.status = 'won' AND t.redeemed_at IS NULL THEN 'unclaimed'
                        WHEN t.status IN ('won', 'paid') THEN 'claimed' ELSE '' END
            FROM cashier_virtual_football_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            JOIN users o ON o.id = c.owner_user_id
            UNION ALL
            SELECT CASE t.game WHEN 'dog' THEN 'dog-racing'
                               WHEN 'horse' THEN 'horse-racing' ELSE 'car-racing' END,
                   t.ticket_code, t.id, t.round, t.customer_name,
                   c.id, c.full_name, c.username, o.id, o.fullname, t.stake, t.payout, t.status,
                   NULLIF(t.created_at::text, '')::timestamptz,
                   CASE WHEN t.status IN ('won', 'paid') THEN t.payout ELSE 0 END,
                   CASE WHEN t.status = 'won' THEN 'unclaimed'
                        WHEN t.status = 'paid' THEN 'claimed' ELSE '' END
            FROM cashier_racing_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            JOIN users o ON o.id = c.owner_user_id
        `;
        const conditions = [];
        const params = [];
        if (game) { conditions.push(`game = $${params.length + 1}`); params.push(game); }
        if (ownerId) { conditions.push(`agent_id = $${params.length + 1}`); params.push(ownerId); }
        if (cashierId) { conditions.push(`cashier_id = $${params.length + 1}`); params.push(cashierId); }
        if (claimStatus) { conditions.push(`claim_status = $${params.length + 1}`); params.push(claimStatus); }
        if (unclaimedOnly) conditions.push("CAST(CAST(created_at AS TIMESTAMPTZ) + INTERVAL '1 day' AS DATE) <= CURRENT_DATE");
        if (status) { conditions.push(`status = $${params.length + 1}`); params.push(status); }
        if (search) {
            const firstSearchParam = params.length + 1;
            conditions.push(`(ticket_code LIKE $${firstSearchParam} OR CAST(ticket_id AS TEXT) LIKE $${firstSearchParam + 1}
                OR CAST(round_id AS TEXT) LIKE $${firstSearchParam + 2} OR customer_name LIKE $${firstSearchParam + 3}
                OR cashier_name LIKE $${firstSearchParam + 4} OR cashier_username LIKE $${firstSearchParam + 5}
                OR agent_name LIKE $${firstSearchParam + 6})`);
            params.push(...Array(7).fill(`%${search}%`));
        }
        if (from) { conditions.push(`CAST(created_at AS DATE) >= CAST($${params.length + 1} AS DATE)`); params.push(from); }
        if (to) { conditions.push(`CAST(created_at AS DATE) <= CAST($${params.length + 1} AS DATE)`); params.push(to); }
        const filteredRows = `SELECT * FROM (${reportRows}) AS report_rows ${
            conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
        }`;
        const summaryResult = await db.query(`SELECT COUNT(*) AS count,
                COALESCE(SUM(stake), 0) AS stake, COALESCE(SUM(payout), 0) AS payout,
                COALESCE(SUM(win_amount), 0) AS win_amount
            FROM (${filteredRows}) AS report_summary`, params);
        const summary = summaryResult.rows[0] || {};
        const rowsResult = await db.query(`${filteredRows}
            ORDER BY created_at DESC, ticket_code DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize]);
        const tickets = await Promise.all((Array.isArray(rowsResult.rows) ? rowsResult.rows : []).map(async ticket => {
            const redemptionDeadline = await ticketExpiry.getDeadline(
                db, ticket.game, Number(ticket.cashier_id), ticket.ticket_code, ticket.round_id
            );
            return {
                game: ticket.game,
                ticketCode: ticket.ticket_code,
                ticketId: Number(ticket.ticket_id),
                round: ticket.round_id == null ? '' : Number(ticket.round_id),
                customer: ticket.customer_name || '',
                cashierId: Number(ticket.cashier_id),
                cashier: ticket.cashier_name || '',
                cashierUsername: ticket.cashier_username || '',
                agentId: Number(ticket.agent_id),
                agent: ticket.agent_name || '',
                stake: Number(ticket.stake) || 0,
                payout: Number(ticket.payout) || 0,
                winAmount: Number(ticket.win_amount) || 0,
                claimStatus: ticket.claim_status || '',
                status: ticket.status || '',
                createdAt: ticket.created_at,
                redemptionDeadline,
                expired: ticketExpiry.isExpired(redemptionDeadline)
            };
        }));
        const total = Number(summary.count) || 0;
        const cashierOptionsResult = await db.query(`SELECT c.id, c.full_name, c.username, c.owner_user_id AS agentId,
                o.fullname AS agentName,
                CASE WHEN $1 = 'red-keno' THEN COALESCE(c.red_keno_balance, 0)
                     WHEN $2 <> '' THEN COALESCE(c.float_balance, 0)
                     ELSE COALESCE(c.float_balance, 0) + COALESCE(c.red_keno_balance, 0)
                END AS cashBalance,
                CASE WHEN c.package_mode = 'shared' THEN COALESCE(c.package_balance, 0)
                     ELSE COALESCE((SELECT SUM(w.package_balance) FROM cashier_game_wallets w
                         WHERE w.cashier_id = c.id AND ($3 = '' OR w.game_key = $4)), 0)
                END AS packageBalance,
                CASE WHEN c.package_mode = 'shared' THEN COALESCE(c.package_balance, 0) ELSE 0 END
                    AS grandPackageBalance,
                COALESCE(c.package_mode, 'per_game') AS packageMode
            FROM agent_cashiers c
            JOIN users o ON o.id = c.owner_user_id
            WHERE ($5 = 0 OR c.owner_user_id = $6)
            ORDER BY LOWER(o.fullname), LOWER(c.full_name), c.id`,
        [game, game, game, game, ownerId || 0, ownerId || 0]);
        const cashierOptions = Array.isArray(cashierOptionsResult.rows) ? cashierOptionsResult.rows : [];
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            tickets,
            cashierOptions,
            summary: {
                ticketCount: total,
                stake: Number(summary.stake) || 0,
                payout: Number(summary.payout) || 0,
                winAmount: Number(summary.win_amount) || 0,
                net: Math.round(((Number(summary.stake) || 0) - (Number(summary.payout) || 0)) * 100) / 100
            },
            pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }
        });
    } catch (error) {
        console.error('Could not load Root agent ticket report:', error);
        res.status(500).json({
            success: false,
            message: 'Could not load agent ticket report.',
            tickets: [],
            cashierOptions: [],
            summary: { ticketCount: 0, stake: 0, payout: 0, winAmount: 0, net: 0 },
            pagination: { page: 1, pageSize: 50, total: 0, totalPages: 1 }
        });
    }
}

async function rootCashierActivity(req, res) {
    try {
        const page = Number(req.query.page || 1);
        const pageSize = Number(req.query.pageSize || 50);
        const ownerId = req.query.agentId ? validId(req.query.agentId) : null;
        const cashierId = req.query.cashierId ? validId(req.query.cashierId) : null;
        const game = String(req.query.game || '').trim();
        const entryType = String(req.query.entryType || '').trim();
        const search = String(req.query.search || '').trim().slice(0, 100);
        const from = String(req.query.from || '').trim();
        const to = String(req.query.to || '').trim();
        if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 ||
            !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 ||
            (req.query.agentId && !ownerId) || (req.query.cashierId && !cashierId) ||
            (game && !ticketExpiry.VALID_GAMES.has(game) && game !== 'customer-deposit') ||
            (from && !ticketExpiry.validDate(from)) || (to && !ticketExpiry.validDate(to)) ||
            (from && to && to < from)) {
            return res.status(400).json({
                success: false,
                message: 'Choose valid agent activity filters.',
                activities: [],
                activityRows: [],
                cashierOptions: [],
                filterOptions: { agents: [], cashiers: [] }
            });
        }
        const activityRows = `
            SELECT cashier_id, game_key AS game, entry_type, amount, balance_after,
                   actor_name, description, created_at::timestamptz AS created_at
                FROM cashier_game_wallet_ledger
            UNION ALL SELECT cashier_id, 'red-keno', entry_type, amount, balance_after,
                   actor_name, description, created_at::timestamptz AS created_at
                FROM cashier_red_keno_ledger
            UNION ALL SELECT l.cashier_id, 'sportsbook', l.entry_type, l.amount, l.balance_after,
                   l.actor_name, 'Sportsbook ticket ' || COALESCE(t.ticket_code, ''),
                   l.created_at::timestamptz AS created_at
                FROM cashier_sportsbook_ledger l
                LEFT JOIN cashier_sportsbook_tickets t ON t.id = l.ticket_id
            UNION ALL SELECT cashier_id, 'customer-deposit', 'customer_deposit', amount, NULL,
                   'Cashier', 'Online customer deposit · user ' || user_id,
                   created_at::timestamptz AS created_at
                FROM cashier_customer_deposits
            UNION ALL SELECT cashier_id, 'bingo', entry_type, amount, balance_after,
                   actor_name, description, created_at::timestamptz AS created_at
                FROM cashier_bingo_ledger
            UNION ALL SELECT l.cashier_id, 'spin-win-vr', l.entry_type, l.amount, l.balance_after,
                   l.actor_name, 'Spin Win ticket ' || COALESCE(t.ticket_code, ''),
                   l.created_at::timestamptz AS created_at
                FROM cashier_spinwin_vr_ledger l
                LEFT JOIN cashier_spinwin_vr_tickets t ON t.id = l.ticket_id
            UNION ALL SELECT cashier_id, 'virtual-football', entry_type, amount, balance_after,
                   actor_name, description, created_at::timestamptz AS created_at
                FROM cashier_virtual_football_ledger
            UNION ALL SELECT l.cashier_id,
                   CASE t.game WHEN 'dog' THEN 'dog-racing'
                       WHEN 'horse' THEN 'horse-racing' ELSE 'car-racing' END,
                   l.entry_type, l.amount, l.balance_after, l.actor_name,
                   'Racing ticket ' || COALESCE(t.ticket_code, ''),
                   l.created_at::timestamptz AS created_at
                FROM cashier_racing_ledger l
                LEFT JOIN cashier_racing_tickets t ON t.id = l.ticket_id
        `;
        const conditions = [];
        const params = [];
        const addCondition = (sql, value) => {
            params.push(value);
            conditions.push(sql.replace('$n', () => `$${params.length}`));
        };
        if (ownerId) addCondition('c.owner_user_id = $n', ownerId);
        if (cashierId) addCondition('r.cashier_id = $n', cashierId);
        if (game) addCondition('r.game = $n', game);
        if (entryType) addCondition('r.entry_type = $n', entryType);
        if (search) {
            const searchPlaceholders = Array.from({ length: 6 }, () => {
                params.push(`%${search}%`);
                return `$${params.length}`;
            });
            conditions.push(`(c.full_name LIKE ${searchPlaceholders[0]} OR c.username LIKE ${searchPlaceholders[1]} OR o.fullname LIKE ${searchPlaceholders[2]} OR o.username LIKE ${searchPlaceholders[3]} OR r.description LIKE ${searchPlaceholders[4]} OR r.actor_name LIKE ${searchPlaceholders[5]})`);
        }
        if (from) addCondition('CAST(r.created_at AS DATE) >= CAST($n AS DATE)', from);
        if (to) addCondition('CAST(r.created_at AS DATE) <= CAST($n AS DATE)', to);
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const filtered = `SELECT r.*, c.full_name AS cashier_name, c.username AS cashier_username,
                c.owner_user_id AS agent_id, o.fullname AS agent_name, o.username AS agent_username
            FROM (${activityRows}) r
            JOIN agent_cashiers c ON c.id = r.cashier_id
            JOIN users o ON o.id = c.owner_user_id ${where}`;
        const [summaryResult, activitiesResult, cashierOptionsResult, agentOptionsResult] = await Promise.all([
            db.query(`SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount
                FROM (${filtered}) AS activity_summary`, params),
            db.query(`${filtered} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
                [...params, pageSize, (page - 1) * pageSize]),
            db.query(`SELECT c.id, c.full_name, c.username, c.owner_user_id AS "agentId"
            FROM agent_cashiers c JOIN users o ON o.id = c.owner_user_id
            WHERE ($1::bigint IS NULL OR c.owner_user_id = $1)
            ORDER BY LOWER(o.fullname), LOWER(c.full_name), c.id`, [ownerId]),
            db.query(`SELECT id, fullname, username, role
                FROM users WHERE role IN ('master_agent', 'own_shop')
                ORDER BY role, LOWER(fullname)`)
        ]);
        const summary = summaryResult.rows[0] || { count: 0, amount: 0 };
        const activities = Array.isArray(activitiesResult.rows) ? activitiesResult.rows : [];
        const cashierOptions = Array.isArray(cashierOptionsResult.rows) ? cashierOptionsResult.rows : [];
        const agentOptions = Array.isArray(agentOptionsResult.rows) ? agentOptionsResult.rows : [];
        const total = Number(summary.count) || 0;
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            ok: true,
            activities,
            activityRows: activities,
            cashierOptions,
            filterOptions: { agents: agentOptions, cashiers: cashierOptions },
            summary: { count: total, amount: Number(summary.amount) || 0 },
            pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }
        });
    } catch (error) {
        console.error('Could not load Root agent/cashier activity:', error);
        res.status(500).json({
            success: false,
            ok: false,
            message: 'Could not load agent activity.',
            activities: [],
            activityRows: [],
            cashierOptions: [],
            filterOptions: { agents: [], cashiers: [] }
        });
    }
}

managementRouter.use(async (req, res, next) => {
    try {
        await databaseReady;
        next();
    } catch (error) {
        console.error('Could not initialize agent management database:', error);
        res.status(500).json({ success: false, message: 'Agent management database is unavailable.' });
    }
});
managementRouter.use(rootManager);

managementRouter.get('/agent-children', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can manage Agent passwords.' });
    }
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const pageValue = Number(req.query.page || 1);
    const limitValue = Number(req.query.limit || 20);
    if (!Number.isSafeInteger(pageValue) || pageValue < 1 ||
        !Number.isSafeInteger(limitValue) || limitValue < 1) {
        return res.status(400).json({ success: false, message: 'Invalid child Agent search pagination.' });
    }
    const limit = Math.min(limitValue, 100);
    const pattern = `%${search}%`;
    const where = `WHERE child.role = 'agent' AND child.parent_agent_id IS NOT NULL
        AND ($1::text = '' OR child.id::text ILIKE $2::text OR
            child.fullname ILIKE $2::text OR child.username ILIKE $2::text OR child.phone ILIKE $2::text OR
            COALESCE(child.merchant_id, '') ILIKE $2::text OR
            COALESCE(parent.fullname, '') ILIKE $2::text OR
            COALESCE(parent.username, '') ILIKE $2::text OR
            COALESCE(parent.phone, '') ILIKE $2::text)`;
    try {
        await childStore.ensureSchema();
        await corepayStore.ready;
        const totalResult = await queryOne(`SELECT COUNT(*) AS total
            FROM users child
            LEFT JOIN users parent ON parent.id = child.parent_agent_id AND parent.role = 'master_agent'
            ${where}`, [search, pattern]);
        const total = Number(totalResult?.total) || 0;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.min(pageValue, totalPages);
        const agents = await queryAll(`SELECT child.id, child.fullname, child.username, child.phone,
                child.merchant_id, child.balance, child.must_change_password,
                child.status, child.created_at, parent.id AS master_agent_id,
                parent.fullname AS master_agent_fullname, parent.username AS master_agent_username,
                parent.phone AS master_agent_phone
            FROM users child
            LEFT JOIN users parent ON parent.id = child.parent_agent_id AND parent.role = 'master_agent'
            ${where}
            ORDER BY child.created_at DESC, child.id DESC
            LIMIT $3::integer OFFSET $4::integer`,
        [search, pattern, limit, (page - 1) * limit]);
        const agentsWithEarnings = await Promise.all(agents.map(async agent => {
            const earnings = await corepayStore.getAgentEarnedProfitSummary(agent.id);
            return {
                ...agent,
                earned_profit: earnings.totalProfitEarned,
                available_profit: earnings.availableProfit
            };
        }));
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, agents: agentsWithEarnings, pagination: { page, limit, total, totalPages } });
    } catch (error) {
        console.error('Could not search child Agent accounts:', error.message);
        res.status(500).json({ success: false, message: 'Could not search child Agent accounts.' });
    }
});

managementRouter.get('/agent-children/:id', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can view Child Agent accounts.' });
    }
    const agentId = validId(req.params.id);
    if (!agentId) return res.status(400).json({ success: false, message: 'Invalid Child Agent account.' });
    try {
        await childStore.ensureSchema();
        await corepayStore.ready;
        const agent = await queryOne(`SELECT child.id, child.fullname, child.username, child.phone,
                child.merchant_id, child.balance, child.status, child.created_at, child.updated_at,
                COALESCE(child.must_change_password, FALSE) AS must_change_password,
                parent.id AS master_agent_id, parent.fullname AS master_agent_fullname,
                parent.username AS master_agent_username, parent.phone AS master_agent_phone
            FROM users child
            LEFT JOIN users parent ON parent.id = child.parent_agent_id AND parent.role = 'master_agent'
            WHERE child.id = $1::bigint AND child.role = 'agent' AND child.parent_agent_id IS NOT NULL`,
        [agentId]);
        if (!agent) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        const earnings = await corepayStore.getAgentEarnedProfitSummary(agentId);
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, agent, earnings });
    } catch (error) {
        console.error('Could not load Child Agent details:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Child Agent details.' });
    }
});

managementRouter.put('/agent-children/:id/profile', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can edit Child Agent accounts.' });
    }
    const agentId = validId(req.params.id);
    const body = req.body || {};
    const fullname = typeof body.fullname === 'string' ? body.fullname.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const phone = normalizeEthiopianPhone(body.phone);
    if (!agentId || !fullname || fullname.length > 100 ||
        !/^[a-z0-9._-]{3,50}$/i.test(username) || !phone) {
        return res.status(400).json({ success: false, message: 'Enter a full name, a valid Ethiopian phone number, and a username (3–50 letters, numbers, dot, underscore, or hyphen).' });
    }
    try {
        const account = await queryOne(`SELECT id FROM users
            WHERE id = $1::bigint AND role = 'agent' AND parent_agent_id IS NOT NULL`, [agentId]);
        if (!account) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        const conflict = await queryOne(`SELECT id FROM users
            WHERE LOWER(username) = LOWER($1::text) AND id <> $2::bigint`, [username, agentId]);
        if (conflict) return res.status(409).json({ success: false, message: 'Username is already registered.' });
        await query(`UPDATE users
            SET fullname = $1::text, username = $2::text, phone = $3::text,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $4::bigint AND role = 'agent' AND parent_agent_id IS NOT NULL`,
        [fullname, username, phone, agentId]);
        res.json({ success: true, message: 'Child Agent account updated successfully.' });
    } catch (error) {
        console.error('Could not update Child Agent account:', error.message);
        res.status(500).json({ success: false, message: 'Could not update Child Agent account.' });
    }
});

managementRouter.patch('/agent-children/:id/status', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can change Child Agent status.' });
    }
    const agentId = validId(req.params.id);
    const status = (req.body || {}).status;
    if (!agentId || !['active', 'suspended'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Choose active or suspended status.' });
    }
    try {
        const result = await query(`UPDATE users SET status = $1::text, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2::bigint AND role = 'agent' AND parent_agent_id IS NOT NULL`,
        [status, agentId]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        res.json({
            success: true,
            message: status === 'suspended' ? 'Child Agent account suspended.' : 'Child Agent account activated.'
        });
    } catch (error) {
        console.error('Could not change Child Agent status:', error.message);
        res.status(500).json({ success: false, message: 'Could not change Child Agent status.' });
    }
});

managementRouter.delete('/agent-children/:id', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can delete Child Agent accounts.' });
    }
    const agentId = validId(req.params.id);
    if (!agentId) return res.status(400).json({ success: false, message: 'Invalid Child Agent account.' });
    try {
        const result = await query(`UPDATE users SET status = 'banned', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1::bigint AND role = 'agent' AND parent_agent_id IS NOT NULL`,
        [agentId]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        res.json({
            success: true,
            message: 'Child Agent account deleted (disabled); its users, balance, and financial history were preserved.'
        });
    } catch (error) {
        console.error('Could not delete Child Agent account:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete Child Agent account.' });
    }
});

function validSharePercent(value) {
    const percent = Number(value);
    return Number.isFinite(percent) && percent >= 0 && percent <= 100 &&
        Math.abs(percent * 100 - Math.round(percent * 100)) < 1e-8;
}

function childProfitShareSettingsResponse(settings, withdrawalAvailabilityPeriod) {
    return {
        applyAll: settings.apply_all === true,
        playEnabled: settings.play_enabled === true,
        playSharePercent: Number(settings.play_share_percent) || 0,
        depositEnabled: settings.deposit_enabled === true,
        depositSharePercent: Number(settings.deposit_share_percent) || 0,
        withdrawEnabled: settings.withdraw_enabled === true,
        withdrawSharePercent: Number(settings.withdraw_share_percent) || 0,
        withdrawalAvailabilityPeriod
    };
}

async function getManagedChildAgent(agentId) {
    return queryOne(`SELECT child.id, child.parent_agent_id AS master_agent_id
        FROM users child
        JOIN users master ON master.id = child.parent_agent_id AND master.role = 'master_agent'
        WHERE child.id = $1::bigint AND child.role = 'agent'`, [agentId]);
}

managementRouter.get('/agent-children/all/profit-sharing', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can manage Child Agent profit shares.' });
    }
    try {
        await childStore.ensureSchema();
        const [settings, withdrawalSettings] = await Promise.all([
            childStore.getChildAgentProfitShareSettings(0),
            corepayStore.getAgentProfitSettings(0)
        ]);
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            settings: childProfitShareSettingsResponse(
                settings,
                withdrawalSettings.withdrawalAvailabilityPeriod
            )
        });
    } catch (error) {
        console.error('Could not load global Child Agent profit shares:', error.message);
        res.status(500).json({ success: false, message: 'Could not load global Child Agent profit shares.' });
    }
});

managementRouter.get('/agent-children/:id/profit-sharing', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can manage Child Agent profit shares.' });
    }
    const agentId = validId(req.params.id);
    if (!agentId) return res.status(400).json({ success: false, message: 'Invalid Child Agent account.' });
    try {
        await childStore.ensureSchema();
        const childAgent = await getManagedChildAgent(agentId);
        if (!childAgent) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        const [settings, playRate, paymentRates] = await Promise.all([
            childStore.getChildAgentProfitShareSettings(agentId),
            childStore.getEffectiveAgentProfitSettings(childAgent.master_agent_id),
            corepayStore.getAgentProfitSettings(childAgent.master_agent_id)
        ]);
        const withdrawalSettings = await corepayStore.getAgentProfitSettings(agentId);
        const globalSettings = await childStore.getChildAgentProfitShareSettings(0);
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            agentId: Number(agentId),
            settings: childProfitShareSettingsResponse(
                settings,
                withdrawalSettings.withdrawalAvailabilityPeriod
            ),
            globalApplyAll: globalSettings.apply_all === true,
            masterRates: {
                play: Number(playRate.profit_percent) || 0,
                corepayDeposit: paymentRates.customerDepositProfitPercent,
                merchantDeposit: paymentRates.merchantDepositProfitPercent,
                corepayWithdraw: paymentRates.withdrawProfitPercent,
                merchantWithdraw: paymentRates.merchantWithdrawProfitPercent
            }
        });
    } catch (error) {
        console.error('Could not load Child Agent profit shares:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Child Agent profit shares.' });
    }
});

managementRouter.put('/agent-children/all/profit-sharing', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can manage Child Agent profit shares.' });
    }
    const body = req.body || {};
    if (typeof body.applyAll !== 'boolean' ||
        typeof body.playEnabled !== 'boolean' || !validSharePercent(body.playSharePercent) ||
        typeof body.depositEnabled !== 'boolean' || !validSharePercent(body.depositSharePercent) ||
        typeof body.withdrawEnabled !== 'boolean' || !validSharePercent(body.withdrawSharePercent) ||
        !['none', 'daily', 'weekly', 'monthly'].includes(body.withdrawalAvailabilityPeriod)) {
        return res.status(400).json({ success: false, message: 'Enter valid global settings, enable switches, and share percentages from 0 to 100 (up to two decimals).' });
    }
    try {
        await childStore.ensureSchema();
        const settings = {
            playEnabled: body.playEnabled,
            playSharePercent: Number(body.playSharePercent),
            depositEnabled: body.depositEnabled,
            depositSharePercent: Number(body.depositSharePercent),
            withdrawEnabled: body.withdrawEnabled,
            withdrawSharePercent: Number(body.withdrawSharePercent)
        };
        const updatedBy = String(req.rootAdmin.username || req.rootAdmin.id || 'root-admin');
        await withTransaction(async client => {
            await childStore.setChildAgentProfitShareSettings(
                0,
                settings,
                updatedBy,
                body.applyAll,
                client
            );
            await corepayStore.setAgentWithdrawalAvailabilityPeriod(
                0,
                body.withdrawalAvailabilityPeriod,
                updatedBy,
                client
            );
        });
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            settings: { ...settings, applyAll: body.applyAll,
                withdrawalAvailabilityPeriod: body.withdrawalAvailabilityPeriod },
            message: body.applyAll
                ? 'Global Child Agent profit settings are active for current and future Child Agents.'
                : 'Global Child Agent settings are saved but inactive; individual settings are in effect.'
        });
    } catch (error) {
        console.error('Could not save global Child Agent profit shares:', error.message);
        res.status(500).json({ success: false, message: 'Could not save global Child Agent profit shares.' });
    }
});

managementRouter.put('/agent-children/:id/profit-sharing', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can manage Child Agent profit shares.' });
    }
    const agentId = validId(req.params.id);
    const body = req.body || {};
    const values = [
        body.playEnabled, body.playSharePercent,
        body.depositEnabled, body.depositSharePercent,
        body.withdrawEnabled, body.withdrawSharePercent
    ];
    if (!agentId || typeof body.playEnabled !== 'boolean' || !validSharePercent(body.playSharePercent) ||
        typeof body.depositEnabled !== 'boolean' || !validSharePercent(body.depositSharePercent) ||
        typeof body.withdrawEnabled !== 'boolean' || !validSharePercent(body.withdrawSharePercent) ||
        !['none', 'daily', 'weekly', 'monthly'].includes(body.withdrawalAvailabilityPeriod)) {
        return res.status(400).json({ success: false, message: 'Enter valid enable switches and share percentages from 0 to 100 (up to two decimals).' });
    }
    try {
        await childStore.ensureSchema();
        const childAgent = await getManagedChildAgent(agentId);
        if (!childAgent) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        const settings = {
            playEnabled: values[0],
            playSharePercent: Number(values[1]),
            depositEnabled: values[2],
            depositSharePercent: Number(values[3]),
            withdrawEnabled: values[4],
            withdrawSharePercent: Number(values[5])
        };
        const updatedBy = String(req.rootAdmin.username || req.rootAdmin.id || 'root-admin');
        await withTransaction(async client => {
            await childStore.setChildAgentProfitShareSettings(
                agentId,
                settings,
                updatedBy,
                false,
                client
            );
            await corepayStore.setAgentWithdrawalAvailabilityPeriod(
                agentId,
                body.withdrawalAvailabilityPeriod,
                updatedBy,
                client
            );
        });
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            settings: { ...settings, withdrawalAvailabilityPeriod: body.withdrawalAvailabilityPeriod }
        });
    } catch (error) {
        console.error('Could not save Child Agent profit shares:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Child Agent profit shares.' });
    }
});

managementRouter.post('/agent-children/:id/password', async (req, res) => {
    if (!['superroot', 'admin'].includes(req.rootAdmin?.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot and Admin can reset Agent passwords.' });
    }
    const agentId = validId(req.params.id);
    const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
    if (!agentId || password.length < 8 || password.length > 256) {
        return res.status(400).json({ success: false, message: 'Enter a temporary password of at least 8 characters.' });
    }
    try {
        await childStore.ensureSchema();
        const result = await query(`UPDATE users
            SET password = $1::text, must_change_password = TRUE, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2::bigint AND role = 'agent' AND parent_agent_id IS NOT NULL
            RETURNING id, username`,
        [hashPassword(password), agentId]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Child Agent account not found.' });
        res.json({
            success: true,
            agent: result.rows[0],
            message: 'Temporary password set. The Agent must change it at next sign-in.'
        });
    } catch (error) {
        console.error('Could not reset child Agent password:', error.message);
        res.status(500).json({ success: false, message: 'Could not reset child Agent password.' });
    }
});

managementRouter.get('/reports/tickets', async (req, res) => rootTicketReport(req, res, false));
managementRouter.get('/reports/unclaimed', async (req, res) => rootTicketReport(req, res, true));
managementRouter.get('/reports/activity', rootCashierActivity);
managementRouter.get('/reports/brand-qr', brandQr.sendBrandQr);

managementRouter.put('/reports/unclaimed/deadline', async (req, res) => {
    const body = req.body || {};
    const cashierId = validId(body.cashierId);
    const game = typeof body.game === 'string' ? body.game : '';
    const ticketCode = typeof body.ticketCode === 'string' ? body.ticketCode.trim() : '';
    const roundId = body.roundId == null || body.roundId === '' ? null : body.roundId;
    const deadline = body.redemptionDeadline === '' ? null : body.redemptionDeadline;
    if (!cashierId || !ticketExpiry.VALID_GAMES.has(game) || !ticketCode ||
        (roundId !== null && !Number.isSafeInteger(Number(roundId))) ||
        (deadline !== null && !ticketExpiry.validDate(deadline))) {
        return res.status(400).json({ success: false, message: 'Choose a valid unclaimed ticket and redemption deadline.' });
    }
    try {
        const cashier = (await queryOne(`SELECT id FROM agent_cashiers WHERE id = $1`, [cashierId]));
        if (!cashier) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
        const round = roundId == null ? null : Number(roundId);
        let exists = null;
        if (game === 'sportsbook') {
            exists = (await queryOne(`SELECT id FROM cashier_sportsbook_tickets
                WHERE cashier_id = $1 AND ticket_code = $2 AND status = 'won'`, [cashierId, ticketCode]));
        } else if (game === 'red-keno') {
            exists = (await queryOne(`SELECT b.id FROM cashier_red_keno_bets b
                LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
                WHERE b.cashier_id = $1 AND COALESCE(p.paper_code, b.ticket_code) = $2
                  AND b.round = $3 AND b.status = 'won' AND b.redeemed_at IS NULL LIMIT 1`, [cashierId, ticketCode, round]));
        } else if (game === 'spin-win-vr') {
            exists = (await queryOne(`SELECT id FROM cashier_spinwin_vr_tickets
                WHERE cashier_id = $1 AND ticket_code = $2 AND status = 'won'`, [cashierId, ticketCode]));
        } else if (game === 'virtual-football') {
            exists = (await queryOne(`SELECT id FROM cashier_virtual_football_tickets
                WHERE cashier_id = $1 AND ticket_code = $2 AND status = 'won' AND redeemed_at IS NULL`, [cashierId, ticketCode]));
        } else if (game.endsWith('-racing')) {
            const racingGame = game === 'dog-racing' ? 'dog' : game === 'horse-racing' ? 'horse' : 'car';
            exists = (await queryOne(`SELECT id FROM cashier_racing_tickets
                WHERE cashier_id = $1 AND game = $2 AND ticket_code = $3 AND status = 'won'`, [cashierId, racingGame, ticketCode]));
        }
        if (!exists) return res.status(404).json({ success: false, message: 'Unclaimed ticket was not found.' });
        await ticketExpiry.saveDeadline(db, {
            game, cashierId, ticketCode, roundId: round,
            deadline, updatedBy: req.rootAdmin?.username || 'Root'
        });
        res.json({
            success: true,
            redemptionDeadline: deadline,
            message: deadline ? `Ticket redemption deadline set to ${deadline}.` : 'Ticket redemption deadline cleared.'
        });
    } catch (error) {
        console.error('Could not save Root unclaimed-ticket deadline:', error.message);
        res.status(500).json({ success: false, message: 'Could not save ticket redemption deadline.' });
    }
});

managementRouter.get('/sportsbook/tax-settings', async (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        const taxRates = await getSportsbookTaxRates(db);
        res.json({ success: true, ...taxRates, taxRatePercent: taxRates.stakeTaxRatePercent });
    } catch (error) {
        console.error('Could not load sportsbook tax settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load sportsbook tax settings.' });
    }
});

managementRouter.put('/sportsbook/tax-settings', async (req, res) => {
    const body = req.body || {};
    const stakeTaxRatePercent = Number(body.stakeTaxRatePercent ?? body.taxRatePercent);
    let taxRates;
    try {
        taxRates = await getSportsbookTaxRates(db);
    } catch (error) {
        console.error('Could not load sportsbook tax settings before update:', error);
        return res.status(500).json({ success: false, message: 'Could not load sportsbook tax settings.' });
    }
    const winTaxRatePercent = Number(body.winTaxRatePercent ?? taxRates.winTaxRatePercent);
    if (!sportsbookTaxSettings.validRate(stakeTaxRatePercent) ||
        !sportsbookTaxSettings.validRate(winTaxRatePercent)) {
        return res.status(400).json({ success: false, message: 'Stake and possible-win tax rates must each be between 0 and 100 percent.' });
    }
    try {
        await withTransaction(async (client) => {
            (await query(`UPDATE sportsbook_settings SET setting_value = $1, updated_at = CURRENT_TIMESTAMP
                WHERE setting_key = 'cashier_stake_tax_percent'`, [stakeTaxRatePercent], client));
            (await query(`UPDATE sportsbook_settings SET setting_value = $1, updated_at = CURRENT_TIMESTAMP
                WHERE setting_key = 'cashier_win_tax_percent'`, [winTaxRatePercent], client));
        });
        res.json({ success: true, stakeTaxRatePercent, winTaxRatePercent, taxRatePercent: stakeTaxRatePercent });
    } catch (error) {
        console.error('Could not save sportsbook tax settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save sportsbook tax settings.' });
    }
});

function validDateTime(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return false;
    const timestamp = Date.parse(`${value.replace(' ', 'T')}Z`);
    return Number.isFinite(timestamp) &&
        new Date(timestamp).toISOString().slice(0, 19).replace('T', ' ') === value;
}

managementRouter.get('/children', async (req, res) => {
    const agentId = req.query.agentId ? validId(req.query.agentId) : null;
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const pageValue = Number(req.query.page || 1);
    const limitValue = Number(req.query.limit || 20);
    const limit = Number.isSafeInteger(limitValue) && limitValue > 0 ? Math.min(limitValue, 100) : 20;
    if ((req.query.agentId && !agentId) || (from && !validDateTime(from)) || (to && !validDateTime(to)) ||
        (from && to && to < from) || !Number.isSafeInteger(pageValue) || pageValue < 1) {
        return res.status(400).json({
            success: false,
            message: 'Invalid child-user analysis filters',
            users: [],
            agents: [],
            summary: { childCount: 0, betCount: 0, platformProfit: 0, agentProfit: 0 },
            pagination: { page: 1, limit, total: 0, totalPages: 1 }
        });
    }

    try {
        await childStore.ensureSchema();
        if (agentId && !await getOwner(agentId)) {
            return res.status(404).json({
                success: false,
                message: 'Agent account not found',
                users: [],
                agents: [],
                summary: { childCount: 0, betCount: 0, platformProfit: 0, agentProfit: 0 },
                pagination: { page: 1, limit, total: 0, totalPages: 1 }
            });
        }
        const conditions = ["child.role = 'user'", 'child.parent_agent_id IS NOT NULL'];
        const params = [];
        if (agentId) {
            conditions.push(`child.parent_agent_id = $${params.length + 1}`);
            params.push(agentId);
        }
        if (search) {
            const pattern = `%${search}%`;
            const first = params.length + 1;
            conditions.push(`(LOWER(child.fullname) LIKE LOWER($${first}) OR LOWER(child.username) LIKE LOWER($${first + 1})
                OR child.phone LIKE $${first + 2} OR LOWER(owner.fullname) LIKE LOWER($${first + 3})
                OR LOWER(owner.username) LIKE LOWER($${first + 4}))`);
            params.push(pattern, pattern, pattern, pattern, pattern);
        }
        const earningConditions = [];
        const earningParams = [];
        if (agentId) {
            earningConditions.push(`agent_id = $${earningParams.length + 1}::bigint`);
            earningParams.push(agentId);
        }
        if (from) {
            earningConditions.push(`created_at >= $${earningParams.length + 1}`);
            earningParams.push(from);
        }
        if (to) {
            earningConditions.push(`created_at < $${earningParams.length + 1}`);
            earningParams.push(to);
        }
        const where = `WHERE ${conditions.join(' AND ')}`.replace(/\$(\d+)/g,
            (_, index) => `$${Number(index) + earningParams.length}`);
        const earningWhere = earningConditions.length ? `WHERE ${earningConditions.join(' AND ')}` : '';
        const earningsJoin = `LEFT JOIN (
            SELECT child_user_id, COUNT(*) AS earning_count,
                   SUM(platform_profit) AS platform_profit, SUM(agent_profit) AS earned_profit
            FROM (
                SELECT child_user_id, bet_id, MAX(platform_profit) AS platform_profit,
                       SUM(agent_profit) AS agent_profit
                FROM agent_child_profit_ledger ${earningWhere}
                GROUP BY child_user_id, bet_id
            ) bets
            GROUP BY child_user_id
        ) earnings ON earnings.child_user_id = child.id`;
        const totalsResult = await db.query(`SELECT COUNT(*) AS child_count,
                COALESCE(SUM(earnings.earning_count), 0) AS bet_count,
                COALESCE(SUM(earnings.platform_profit), 0) AS platform_profit,
                COALESCE(SUM(earnings.earned_profit), 0) AS agent_profit
            FROM users child
            JOIN users owner ON owner.id = child.parent_agent_id
            ${earningsJoin}
            ${where}`, [...earningParams, ...params]);
        const totals = totalsResult.rows[0] || {};
        const total = Number(totals.child_count) || 0;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.min(pageValue, totalPages);
        const usersResult = await db.query(`SELECT child.id, child.fullname, child.username, child.phone,
                child.balance, child.status, child.created_at, owner.id AS agent_id,
                owner.fullname AS agent_fullname, owner.username AS agent_username,
                COALESCE(earnings.earning_count, 0) AS earning_count,
                COALESCE(earnings.platform_profit, 0) AS platform_profit,
                COALESCE(earnings.earned_profit, 0) AS earned_profit
            FROM users child
            JOIN users owner ON owner.id = child.parent_agent_id
            ${earningsJoin}
            ${where}
            ORDER BY child.created_at DESC, child.id DESC
            LIMIT $${earningParams.length + params.length + 1}
            OFFSET $${earningParams.length + params.length + 2}`,
        [...earningParams, ...params, limit, (page - 1) * limit]);
        const agentsResult = await db.query(`SELECT id, fullname, username, phone
            FROM users WHERE role IN ('master_agent', 'own_shop')
            ORDER BY LOWER(fullname), LOWER(username)`);
        res.json({
            success: true,
            users: Array.isArray(usersResult.rows) ? usersResult.rows : [],
            agents: Array.isArray(agentsResult.rows) ? agentsResult.rows : [],
            summary: {
                childCount: total,
                betCount: Number(totals.bet_count) || 0,
                platformProfit: Number(totals.platform_profit) || 0,
                agentProfit: Number(totals.agent_profit) || 0
            },
            pagination: { page, limit, total, totalPages }
        });
    } catch (error) {
        console.error('Could not load child-user analysis:', error);
        res.status(500).json({
            success: false,
            message: 'Could not load child-user analysis',
            users: [],
            agents: [],
            summary: { childCount: 0, betCount: 0, platformProfit: 0, agentProfit: 0 },
            pagination: { page: 1, limit, total: 0, totalPages: 1 }
        });
    }
});

managementRouter.get('/children/profit-settings/:agentId(\\d+)', async (req, res) => {
    const agentId = validId(req.params.agentId);
    if (!agentId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    try {
        await childStore.ensureSchema();
        if (!await getOwner(agentId)) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const settings = await childStore.getAgentProfitSettings(agentId);
        res.json({
            success: true,
            settings: { enabled: Number(settings.enabled) === 1, profitPercent: Number(settings.profit_percent) || 0 }
        });
    } catch (error) {
        console.error('Could not load child-user profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load child-user profit settings' });
    }
});

managementRouter.put('/children/profit-settings/:agentId(\\d+)', async (req, res) => {
    const agentId = validId(req.params.agentId);
    const body = req.body || {};
    const profitPercent = Number(body.profitPercent);
    if (!agentId || typeof body.enabled !== 'boolean' || !Number.isFinite(profitPercent) ||
        profitPercent < 0 || profitPercent > 100) {
        return res.status(400).json({ success: false, message: 'Choose an enabled state and a profit percentage from 0% to 100%' });
    }
    try {
        await childStore.ensureSchema();
        if (!await getOwner(agentId)) return res.status(404).json({ success: false, message: 'Agent account not found' });
        (await query(`INSERT INTO agent_child_profit_settings
            (agent_id, enabled, profit_percent, updated_by, updated_at)
            VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
            ON CONFLICT(agent_id) DO UPDATE SET enabled = excluded.enabled,
                profit_percent = excluded.profit_percent, updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP`, [agentId, body.enabled ? 1 : 0, profitPercent, req.rootAdmin?.username || 'Root']));
        res.json({
            success: true,
            settings: { enabled: body.enabled, profitPercent },
            message: 'Child-user profit settings saved'
        });
    } catch (error) {
        console.error('Could not save child-user profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save child-user profit settings' });
    }
});

managementRouter.get('/children/profit-settings/global', async (req, res) => {
    try {
        await childStore.ensureSchema();
        const settings = await childStore.getGlobalProfitSettings();
        res.json({
            success: true,
            settings: {
                enabled: Number(settings.enabled) === 1,
                profitPercent: Number(settings.profit_percent) || 0,
                applyAll: Number(settings.apply_all) === 1
            }
        });
    } catch (error) {
        console.error('Could not load global child-user profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load global child-user profit settings' });
    }
});

managementRouter.put('/children/profit-settings/global', async (req, res) => {
    const body = req.body || {};
    const agentId = body.agentId === undefined ? null : validId(body.agentId);
    const profitPercent = Number(body.profitPercent);
    if (typeof body.applyAll !== 'boolean' || typeof body.enabled !== 'boolean' ||
        !Number.isFinite(profitPercent) || profitPercent < 0 || profitPercent > 100 ||
        (!body.applyAll && (!agentId || !await getOwner(agentId)))) {
        return res.status(400).json({ success: false, message: 'Choose whether the setting applies to all agents, an enabled state, and a percentage from 0% to 100%' });
    }
    try {
        await childStore.ensureSchema();
        await withTransaction(async (client) => {
            if (!body.applyAll) {
                (await query(`INSERT INTO agent_child_profit_settings
                    (agent_id, enabled, profit_percent, updated_by, updated_at)
                    VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
                    ON CONFLICT(agent_id) DO UPDATE SET enabled = excluded.enabled,
                        profit_percent = excluded.profit_percent, updated_by = excluded.updated_by,
                        updated_at = CURRENT_TIMESTAMP`, [agentId, body.enabled ? 1 : 0, profitPercent, req.rootAdmin?.username || 'Root'], client));
            }
            (await query(`INSERT INTO agent_child_profit_settings
                (agent_id, enabled, profit_percent, apply_all, updated_by, updated_at)
                VALUES (0, $1, $2, $3, $4, CURRENT_TIMESTAMP)
                ON CONFLICT(agent_id) DO UPDATE SET enabled = excluded.enabled,
                    profit_percent = excluded.profit_percent, apply_all = excluded.apply_all,
                    updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`, [body.enabled ? 1 : 0, profitPercent, body.applyAll ? 1 : 0, req.rootAdmin?.username || 'Root'], client));
        });
        res.json({
            success: true,
            settings: { enabled: body.enabled, profitPercent, applyAll: body.applyAll },
            message: body.applyAll
                ? `Child-user profit sharing is set for all agent accounts at ${profitPercent}%`
                : 'Global setting disabled; individual child-user profit sharing saved for this agent'
        });
    } catch (error) {
        console.error('Could not save global child-user profit settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save global child-user profit settings' });
    }
});

managementRouter.get('/children/account-opener/:agentId(\\d+)', async (req, res) => {
    const agentId = validId(req.params.agentId);
    if (!agentId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    try {
        await childStore.ensureSchema();
        if (!await getOwner(agentId)) return res.status(404).json({ success: false, message: 'Agent account not found' });
        res.json({
            success: true,
            enabled: await childStore.getAccountOpenerEnabled(agentId)
        });
    } catch (error) {
        console.error('Could not load agent Account Opener setting:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Account Opener setting' });
    }
});

managementRouter.put('/children/account-opener/:agentId(\\d+)', async (req, res) => {
    const agentId = validId(req.params.agentId);
    const body = req.body || {};
    if (!agentId || typeof body.enabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose an agent and Account Opener enabled state' });
    }
    try {
        await childStore.ensureSchema();
        if (!await getOwner(agentId)) return res.status(404).json({ success: false, message: 'Agent account not found' });
        (await query(`INSERT INTO agent_child_profit_settings
            (agent_id, account_opener_enabled, updated_by, updated_at)
            VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
            ON CONFLICT(agent_id) DO UPDATE SET account_opener_enabled = excluded.account_opener_enabled,
                updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`, [agentId, body.enabled ? 1 : 0, req.rootAdmin?.username || 'Root']));
        res.json({
            success: true,
            enabled: body.enabled,
            message: `Account Opener ${body.enabled ? 'enabled' : 'disabled'} for this agent`
        });
    } catch (error) {
        console.error('Could not save agent Account Opener setting:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Account Opener setting' });
    }
});

managementRouter.get('/unclaimed/access/:agentId(\\d+)', async (req, res) => {
    const agentId = validId(req.params.agentId);
    if (!agentId) return res.status(400).json({ success: false, message: 'Choose a valid agent account.' });
    try {
        await childStore.ensureSchema();
        if (!await getOwner(agentId)) return res.status(404).json({ success: false, message: 'Agent account not found.' });
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, enabled: await childStore.getUnclaimedReportsEnabled(agentId) });
    } catch (error) {
        console.error('Could not load agent unclaimed-report access:', error.message);
        res.status(500).json({ success: false, message: 'Could not load unclaimed-report access.' });
    }
});

managementRouter.put('/unclaimed/access/:agentId(\\d+)', async (req, res) => {
    const agentId = validId(req.params.agentId);
    const enabled = req.body && req.body.enabled;
    if (!agentId || typeof enabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose an agent and unclaimed-report access state.' });
    }
    try {
        await childStore.ensureSchema();
        if (!await getOwner(agentId)) return res.status(404).json({ success: false, message: 'Agent account not found.' });
        (await query(`INSERT INTO agent_child_profit_settings
            (agent_id, unclaimed_reports_enabled, updated_by, updated_at)
            VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
            ON CONFLICT(agent_id) DO UPDATE SET
                unclaimed_reports_enabled = excluded.unclaimed_reports_enabled,
                updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`, [agentId, enabled ? 1 : 0, req.rootAdmin?.username || 'Root']));
        res.json({
            success: true,
            enabled,
            message: `Unclaimed ticket reports ${enabled ? 'enabled' : 'disabled'} for this agent.`
        });
    } catch (error) {
        console.error('Could not save agent unclaimed-report access:', error.message);
        res.status(500).json({ success: false, message: 'Could not save unclaimed-report access.' });
    }
});

managementRouter.post('/children/:id/password', async (req, res) => {
    const userId = validId(req.params.id);
    const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
    if (!userId || password.length < 6 || password.length > 256) {
        return res.status(400).json({ success: false, message: 'Enter a password of at least 6 characters' });
    }
    try {
        await childStore.ensureSchema();
        const result = (await query(`UPDATE users SET password = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2 AND role = 'user' AND parent_agent_id IS NOT NULL`, [hashPassword(password), userId]));
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Child user account not found' });
        res.json({ success: true, message: 'Child user password reset successfully' });
    } catch (error) {
        console.error('Could not reset child-user password:', error.message);
        res.status(500).json({ success: false, message: 'Could not reset child-user password' });
    }
});

managementRouter.put('/children/:id/profile', async (req, res) => {
    const userId = validId(req.params.id);
    const body = req.body || {};
    const fullname = typeof body.fullname === 'string' ? body.fullname.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const phone = normalizeEthiopianPhone(body.phone);
    if (!userId || !fullname || fullname.length > 100 || username.length < 3 ||
        username.length > 50 || !phone) {
        return res.status(400).json({ success: false, message: 'Enter a full name, a username (3–50 characters), and a valid Ethiopian phone number.' });
    }
    try {
        await childStore.ensureSchema();
        const account = (await queryOne(`SELECT id FROM users
            WHERE id = $1 AND role = 'user' AND parent_agent_id IS NOT NULL`, [userId]));
        if (!account) return res.status(404).json({ success: false, message: 'Child user account not found' });
        const conflict = (await queryOne('SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id != $2', [username, userId]));
        if (conflict) return res.status(409).json({ success: false, message: 'Username already exists' });
        (await query(`UPDATE users SET fullname = $1, username = $2, phone = $3, updated_at = CURRENT_TIMESTAMP
            WHERE id = $4 AND role = 'user' AND parent_agent_id IS NOT NULL`, [fullname, username, phone, userId]));
        res.json({ success: true, message: 'Child user account updated successfully' });
    } catch (error) {
        console.error('Could not update child-user account:', error.message);
        res.status(500).json({ success: false, message: 'Could not update child-user account' });
    }
});

managementRouter.post('/children/:id/status', async (req, res) => {
    const userId = validId(req.params.id);
    const status = (req.body || {}).status;
    if (!userId || !['active', 'suspended', 'banned'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Choose active, suspended, or deleted status.' });
    }
    try {
        await childStore.ensureSchema();
        const result = (await query(`UPDATE users SET status = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2 AND role = 'user' AND parent_agent_id IS NOT NULL`, [status, userId]));
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Child user account not found' });
        res.json({
            success: true,
            message: status === 'banned' ? 'Child user account deleted (disabled).' :
                status === 'suspended' ? 'Child user account suspended.' : 'Child user account activated.'
        });
    } catch (error) {
        console.error('Could not change child-user account status:', error.message);
        res.status(500).json({ success: false, message: 'Could not change child-user account status' });
    }
});

managementRouter.post('/children/:id/balance', async (req, res) => {
    const userId = validId(req.params.id);
    const body = req.body || {};
    const action = body.action;
    const amount = Number(body.amount);
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!userId || !['credit', 'debit'].includes(action) || !Number.isFinite(amount) ||
        amount <= 0 || amount > 1000000000 ||
        Math.abs(Math.round(amount * 100) - amount * 100) > 0.000001 ||
        !reason || reason.length > 250) {
        return res.status(400).json({ success: false, message: 'Enter a valid amount (up to two decimals) and a reason.' });
    }
    try {
        await childStore.ensureSchema();
        const result = await withTransaction(async (client) => {
            const user = (await queryOne(`SELECT id, username, balance, status FROM users
                WHERE id = $1 AND role = 'user' AND parent_agent_id IS NOT NULL`, [userId], client));
            if (!user) return { error: 'Child user account not found', status: 404 };
            if (user.status === 'banned') return { error: 'Deleted accounts cannot have balance adjustments', status: 400 };
            const balanceBefore = Math.round((Number(user.balance) || 0) * 100) / 100;
            const delta = Math.round(amount * 100) / 100;
            if (action === 'debit' && balanceBefore < delta) {
                return { error: 'The child user does not have enough balance for this deduction', status: 400 };
            }
            const balanceAfter = Math.round((balanceBefore + (action === 'credit' ? delta : -delta)) * 100) / 100;
            (await query(`UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2 AND role = 'user' AND parent_agent_id IS NOT NULL`, [balanceAfter, userId], client));
            (await query(`INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference,
                 balance_before, balance_after, status, created_at)
                VALUES ($1, $2, $3, $4, 'root_admin', $5, $6, $7, 'completed', CURRENT_TIMESTAMP)`, [userId, user.username, action === 'credit' ? 'admin_balance_credit' : 'admin_balance_debit', delta, reason, balanceBefore, balanceAfter], client));
            return { balance: balanceAfter };
        });
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            balance: result.balance,
            message: `Child user balance ${action === 'credit' ? 'filled' : 'deducted'} successfully`
        });
    } catch (error) {
        console.error('Could not adjust child-user balance:', error.message);
        res.status(500).json({ success: false, message: 'Could not adjust child-user balance' });
    }
});

managementRouter.get('/owners', async (req, res) => {
    try {
        await corepayStore.ready;
        const result = await db.query(`
            SELECT u.id, u.fullname, u.username, u.phone, u.role, u.status,
                   u.merchant_id, COALESCE(u.merchant_access_enabled, FALSE) AS merchant_access_enabled,
                   COALESCE(u.merchant_deposit_enabled, TRUE) AS merchant_deposit_enabled,
                   COALESCE(u.merchant_withdraw_enabled, TRUE) AS merchant_withdraw_enabled,
                   u.merchant_deposit_min_amount, u.merchant_deposit_max_amount,
                   u.merchant_withdraw_min_amount, u.merchant_withdraw_max_amount,
                   u.corepay_deposit_min_amount, u.corepay_deposit_max_amount,
                   u.corepay_withdraw_min_amount, u.corepay_withdraw_max_amount,
                   COALESCE(u.corepay_visible, TRUE) AS corepay_visible,
                   COALESCE((SELECT s.unclaimed_reports_enabled
                       FROM agent_child_profit_settings s WHERE s.agent_id = u.id), TRUE)
                       AS unclaimed_reports_enabled,
                   CASE
                       WHEN p.agent_id IS NOT NULL
                        AND (
                            u.role <> 'agent'
                            OR EXISTS (
                                SELECT 1
                                FROM agent_corepay_shift_settings s
                                WHERE s.agent_id = u.id
                                  AND s.shift_account_eligible IS TRUE
                                  AND s.shift_enabled_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')::date
                                  AND EXTRACT(HOUR FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')::time)::integer * 60
                                      + EXTRACT(MINUTE FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')::time)::integer
                                      >= EXTRACT(HOUR FROM s.shift_start)::integer * 60
                                          + EXTRACT(MINUTE FROM s.shift_start)::integer
                                  AND EXTRACT(HOUR FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')::time)::integer * 60
                                      + EXTRACT(MINUTE FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')::time)::integer
                                      < EXTRACT(HOUR FROM s.shift_start)::integer * 60
                                          + EXTRACT(MINUTE FROM s.shift_start)::integer
                                          + s.shift_duration_minutes
                                  AND EXISTS (
                                      SELECT 1
                                      FROM agent_corepay_payment_accounts a
                                      WHERE a.agent_id = u.id
                                  )
                            )
                        )
                       THEN 1 ELSE 0
                   END AS is_online,
                   p.last_seen AS last_seen,
                   COUNT(c.id) AS cashier_count
            FROM users u
            LEFT JOIN corepay_agent_presence p
              ON p.agent_id = u.id AND p.last_seen >= (CURRENT_TIMESTAMP - INTERVAL '75 seconds')
             AND COALESCE(u.status, 'active') = 'active'
            LEFT JOIN agent_cashiers c ON c.owner_user_id = u.id
            WHERE u.role IN ('master_agent', 'own_shop', 'agent')
            GROUP BY u.id, p.agent_id, p.last_seen
            ORDER BY u.role, LOWER(u.fullname)
        `);
        const owners = Array.isArray(result.rows) ? result.rows : [];
        res.json({ success: true, ok: true, owners, agents: owners });
    } catch (error) {
        console.error('Could not load agent management accounts:', error);
        res.status(500).json({
            success: false,
            ok: false,
            message: 'Could not load agent accounts',
            owners: [],
            agents: []
        });
    }
});

managementRouter.put('/owners/:id', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    const values = validateOwnerBody(req.body || {});
    if (values.error) return res.status(400).json({ success: false, message: values.error });
    try {
        if (!await getOwner(ownerId)) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const usernameConflict = (await queryOne('SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id != $2', [values.username, ownerId]));
        if (usernameConflict) {
            return res.status(409).json({ success: false, message: 'Username already exists' });
        }
        (await query(`
            UPDATE users
            SET fullname = $1, username = $2, phone = $3, status = $4,
                corepay_visible = $5,
                password = CASE WHEN $6 = '' THEN password ELSE $7 END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $8
        `, [values.fullName, values.username, values.phone, values.status, Boolean(values.corepayVisible), values.password, hashPassword(values.password), ownerId]));
        res.json({ success: true, message: 'Agent account updated' });
    } catch (error) {
        console.error('Could not update agent account:', error.message);
        res.status(500).json({ success: false, message: 'Could not update agent account' });
    }
});

managementRouter.patch('/owners/:id/corepay-visibility', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    if (typeof (req.body || {}).corepayVisible !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose whether this account is visible in COREPAY.' });
    }
    try {
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const visible = req.body.corepayVisible;
        (await query('UPDATE users SET corepay_visible = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [visible, ownerId]));
        const saved = (await queryOne('SELECT COALESCE(corepay_visible, TRUE) AS corepay_visible FROM users WHERE id = $1', [ownerId]));
        res.json({
            success: true,
            corepayVisible: saved.corepay_visible === true,
            message: `COREPAY visibility turned ${saved.corepay_visible ? 'on' : 'off'}`
        });
    } catch (error) {
        console.error('Could not update COREPAY visibility:', error.message);
        res.status(500).json({ success: false, message: 'Could not update COREPAY visibility' });
    }
});

managementRouter.patch('/owners/:id/merchant-access', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    if (typeof (req.body || {}).merchantAccessEnabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose whether merchant requests are enabled for this account.' });
    }
    try {
        await corepayStore.ready;
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const enabled = req.body.merchantAccessEnabled;
        await query(`UPDATE users SET merchant_access_enabled = $1::boolean,
            updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`, [enabled, ownerId]);
        res.json({
            success: true,
            merchantAccessEnabled: enabled,
            message: `Merchant ID button ${enabled ? 'shown' : 'hidden'} for this account`
        });
    } catch (error) {
        console.error('Could not update agent merchant access:', error.message);
        res.status(500).json({ success: false, message: 'Could not update merchant access' });
    }
});

managementRouter.patch('/owners/:id/merchant-options', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    const body = req.body || {};
    if (typeof body.depositEnabled !== 'boolean' || typeof body.withdrawEnabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose whether Merchant ID deposits and withdrawals are enabled.' });
    }
    try {
        await corepayStore.ready;
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const result = await query(`UPDATE users
            SET merchant_deposit_enabled = $1::boolean,
                merchant_withdraw_enabled = $2::boolean,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $3::bigint
            RETURNING merchant_deposit_enabled, merchant_withdraw_enabled`,
        [body.depositEnabled, body.withdrawEnabled, ownerId]);
        const saved = result.rows[0];
        res.json({
            success: true,
            depositEnabled: saved.merchant_deposit_enabled === true,
            withdrawEnabled: saved.merchant_withdraw_enabled === true,
            message: 'Merchant deposit and withdrawal options updated.'
        });
    } catch (error) {
        console.error('Could not update merchant request options:', error.message);
        res.status(500).json({ success: false, message: 'Could not update Merchant ID request options' });
    }
});

managementRouter.patch('/owners/:id/merchant-limits', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    try {
        await corepayStore.ready;
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const normalized = merchantLimits.normalizeMerchantLimits(req.body || {}, globalLimits);
        if (normalized.error) {
            return res.status(400).json({ success: false, message: normalized.error });
        }
        const { depositMinimum, depositMaximum, withdrawalMinimum, withdrawalMaximum } = normalized.limits;
        await query(`UPDATE users
            SET merchant_deposit_min_amount = $1::numeric,
                merchant_deposit_max_amount = $2::numeric,
                merchant_withdraw_min_amount = $3::numeric,
                merchant_withdraw_max_amount = $4::numeric,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $5::bigint`,
        [depositMinimum, depositMaximum, withdrawalMinimum, withdrawalMaximum, ownerId]);
        res.json({
            success: true,
            limits: normalized.limits,
            message: 'Merchant ID amount limits saved. Blank values use the global wallet limits.'
        });
    } catch (error) {
        console.error('Could not update merchant amount limits:', error.message);
        res.status(500).json({ success: false, message: 'Could not update Merchant ID amount limits.' });
    }
});

managementRouter.patch('/owners/:id/corepay-limits', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    try {
        await corepayStore.ready;
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const normalized = agentPaymentLimits.normalizePaymentLimitOverrides(
            req.body || {}, globalLimits, 'COREPAY'
        );
        if (normalized.error) {
            return res.status(400).json({ success: false, message: normalized.error });
        }
        const { depositMinimum, depositMaximum, withdrawalMinimum, withdrawalMaximum } = normalized.limits;
        await query(`UPDATE users
            SET corepay_deposit_min_amount = $1::numeric,
                corepay_deposit_max_amount = $2::numeric,
                corepay_withdraw_min_amount = $3::numeric,
                corepay_withdraw_max_amount = $4::numeric,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $5::bigint`,
        [depositMinimum, depositMaximum, withdrawalMinimum, withdrawalMaximum, ownerId]);
        res.json({
            success: true,
            limits: normalized.limits,
            message: 'COREPAY amount limits saved. Blank values use the global wallet limits.'
        });
    } catch (error) {
        console.error('Could not update COREPAY amount limits:', error.message);
        res.status(500).json({ success: false, message: 'Could not update COREPAY amount limits.' });
    }
});

managementRouter.delete('/owners/:id', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    try {
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found' });
        (await query("UPDATE users SET status = 'banned', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [ownerId]));
        res.json({ success: true, message: 'Agent account disabled; its cashier and financial history were preserved.' });
    } catch (error) {
        console.error('Could not disable agent account:', error.message);
        res.status(500).json({ success: false, message: 'Could not disable agent account' });
    }
});

managementRouter.get('/owners/:id/cashiers', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID', cashiers: [] });
    try {
        const ownerResult = await db.query(
            `SELECT id FROM users WHERE id = $1 AND role IN ('master_agent', 'own_shop')`,
            [ownerId]
        );
        if (!ownerResult.rows.length) {
            return res.status(404).json({ success: false, message: 'Agent account not found', cashiers: [] });
        }
        const cashierResult = await db.query(`
            SELECT c.id, c.owner_user_id, c.full_name, c.username, c.phone, c.shop_name, c.location,
                   c.status, c.float_balance, c.red_keno_balance, c.created_at, c.updated_at,
                   CASE WHEN p.cashier_id IS NOT NULL THEN 1 ELSE 0 END AS is_online,
                   p.last_seen AS last_seen
            FROM agent_cashiers c
            LEFT JOIN agent_cashier_presence p
              ON p.cashier_id = c.id
             AND CASE WHEN p.last_seen ~ '^\\d{4}-\\d{2}-\\d{2}' THEN p.last_seen::timestamptz END
                 >= (CURRENT_TIMESTAMP - INTERVAL '75 seconds')
             AND c.status = 'active'
            WHERE c.owner_user_id = $1
            ORDER BY c.created_at DESC, c.id DESC
        `, [ownerId]);
        res.json({
            success: true,
            ok: true,
            cashiers: Array.isArray(cashierResult.rows) ? cashierResult.rows : []
        });
    } catch (error) {
        console.error('Could not load cashier accounts:', error);
        res.status(500).json({ success: false, message: 'Could not load cashier accounts', cashiers: [] });
    }
});

managementRouter.get('/owners/:id/game-wallet', async (req, res) => {
    const ownerId = validId(req.params.id);
    const gameKey = req.query.gameKey;
    if (!ownerId) return res.status(400).json({
        success: false, message: 'Invalid agent account ID', cashiers: [], gamePackagePools: []
    });
    if (gameKey && gameKey !== 'all' && !CASHIER_GAME_KEYS.has(gameKey)) {
        return res.status(400).json({
            success: false, message: 'Choose a valid game.', cashiers: [], gamePackagePools: []
        });
    }
    try {
        if (!await getOwner(ownerId)) return res.status(404).json({
            success: false, message: 'Agent account not found', cashiers: [], gamePackagePools: []
        });
        const walletSettings = (await queryOne(`SELECT wallet_mode FROM agent_cashier_wallet_settings
            WHERE owner_user_id = $1`, [ownerId]));
        const walletModeOverrides = (await queryAll(`SELECT game_key, wallet_mode
            FROM agent_cashier_game_wallet_modes WHERE owner_user_id = $1`, [ownerId]));
        const walletModes = Object.fromEntries(walletModeOverrides.map(row => [row.game_key, row.wallet_mode]));
        const defaultWalletMode = walletSettings ? walletSettings.wallet_mode : 'package';
        const cashiers = await Promise.all((await ownerCashierList(ownerId)).map(async cashier => ({
            ...cashier,
            gameWallets: (await queryAll(`SELECT game_key, package_balance, target_rtp, max_ticket_stake,
                    max_daily_stake, agent_max_ticket_stake, agent_max_daily_stake, updated_at
                FROM cashier_game_wallets WHERE cashier_id = $1 ORDER BY game_key`, [cashier.id]))
        })));
        const gamePackagePools = (await queryAll(`SELECT game_key, balance FROM root_game_package_pools
            ORDER BY game_key`, []));
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            walletMode: gameKey && gameKey !== 'all' ? walletModes[gameKey] || defaultWalletMode : defaultWalletMode,
            defaultWalletMode,
            walletModes,
            gamePackagePools,
            cashiers
        });
    } catch (error) {
        console.error('Could not load cashier game wallets:', error.message);
        res.status(500).json({
            success: false,
            message: 'Could not load cashier game wallets.',
            cashiers: [],
            gamePackagePools: []
        });
    }
});

managementRouter.put('/owners/:id/wallet-mode', async (req, res) => {
    const ownerId = validId(req.params.id);
    const walletMode = req.body && req.body.walletMode;
    const gameKey = req.body && req.body.gameKey || 'all';
    if (!ownerId || !['package', 'cash'].includes(walletMode) ||
        (gameKey !== 'all' && !CASHIER_GAME_KEYS.has(gameKey))) {
        return res.status(400).json({ success: false, message: 'Choose a valid agent wallet mode.' });
    }
    try {
        if (!await getOwner(ownerId)) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const actorName = req.rootAdmin && req.rootAdmin.username || 'Root';
        if (gameKey === 'all') {
            await withTransaction(async (client) => {
                (await query(`INSERT INTO agent_cashier_wallet_settings
                    (owner_user_id, wallet_mode, updated_by, updated_at)
                    VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
                    ON CONFLICT(owner_user_id) DO UPDATE SET wallet_mode = excluded.wallet_mode,
                        updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`, [ownerId, walletMode, actorName], client));
                (await query(`DELETE FROM agent_cashier_game_wallet_modes WHERE owner_user_id = $1`, [ownerId], client));
            });
        } else {
            (await query(`INSERT INTO agent_cashier_game_wallet_modes
                (owner_user_id, game_key, wallet_mode, updated_by, updated_at)
                VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
                ON CONFLICT(owner_user_id, game_key) DO UPDATE SET wallet_mode = excluded.wallet_mode,
                    updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`, [ownerId, gameKey, walletMode, actorName]));
        }
        res.json({
            success: true,
            walletMode,
            gameKey,
            message: gameKey === 'all'
                ? `Agent default wallet mode set to ${walletMode}; game overrides were cleared.`
                : `${gameKey} wallet mode set to ${walletMode}.`
        });
    } catch (error) {
        console.error('Could not update agent wallet mode:', error.message);
        res.status(500).json({ success: false, message: 'Could not update agent wallet mode.' });
    }
});

managementRouter.put('/wallet-mode', async (req, res) => {
    const body = req.body || {};
    const ownerId = body.ownerId === 'all' ? 'all' : validId(body.ownerId);
    const walletMode = body.walletMode;
    const gameKey = body.gameKey || 'all';
    if (!ownerId || !['package', 'cash'].includes(walletMode) ||
        (gameKey !== 'all' && !CASHIER_GAME_KEYS.has(gameKey))) {
        return res.status(400).json({ success: false, message: 'Select an agent scope, game, and valid wallet mode.' });
    }
    try {
        const owners = ownerId === 'all'
            ? (await queryAll(`SELECT id FROM users WHERE role IN ('master_agent', 'own_shop')`, []))
            : (await queryAll(`SELECT id FROM users WHERE id = $1 AND role IN ('master_agent', 'own_shop')`, [ownerId]));
        if (!owners.length) return res.status(404).json({ success: false, message: 'No matching agent accounts found.' });
        const actorName = req.rootAdmin && req.rootAdmin.username || 'Root';
        await withTransaction(async (client) => {
            const save = `INSERT INTO agent_cashier_wallet_settings
                (owner_user_id, wallet_mode, updated_by, updated_at)
                VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
                ON CONFLICT(owner_user_id) DO UPDATE SET wallet_mode = excluded.wallet_mode,
                    updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`;
            const saveGameMode = `INSERT INTO agent_cashier_game_wallet_modes
                (owner_user_id, game_key, wallet_mode, updated_by, updated_at)
                VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
                ON CONFLICT(owner_user_id, game_key) DO UPDATE SET wallet_mode = excluded.wallet_mode,
                    updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`;
            const clearGameModes = `DELETE FROM agent_cashier_game_wallet_modes WHERE owner_user_id = $1`;
            for (const owner of owners) {
                if (gameKey === 'all') {
                    (await query(save, [owner.id, walletMode, actorName], client));
                    (await query(clearGameModes, [owner.id], client));
                } else {
                    (await query(saveGameMode, [owner.id, gameKey, walletMode, actorName], client));
                }
            }
        });
        res.json({
            success: true,
            walletMode,
            gameKey,
            updatedAccounts: owners.length,
            message: gameKey === 'all'
                ? `Default wallet mode set to ${walletMode} for ${owners.length} agent account(s); all game overrides were cleared.`
                : `${gameKey} wallet mode set to ${walletMode} for ${owners.length} agent account(s).`
        });
    } catch (error) {
        console.error('Could not update agent wallet modes:', error.message);
        res.status(500).json({ success: false, message: 'Could not update agent wallet modes.' });
    }
});

managementRouter.get('/wallet-mode', async (req, res) => {
    const gameKey = req.query.gameKey || 'all';
    if (gameKey !== 'all' && !CASHIER_GAME_KEYS.has(gameKey)) {
        return res.status(400).json({ success: false, message: 'Choose a valid game.' });
    }
    try {
        const modes = (await queryAll(`SELECT DISTINCT CASE
                WHEN $1 = 'all' THEN COALESCE(settings.wallet_mode, 'package')
                ELSE COALESCE(game_modes.wallet_mode, settings.wallet_mode, 'package')
            END AS wallet_mode
            FROM users owner
            LEFT JOIN agent_cashier_wallet_settings settings ON settings.owner_user_id = owner.id
            LEFT JOIN agent_cashier_game_wallet_modes game_modes
                ON game_modes.owner_user_id = owner.id AND game_modes.game_key = $2
            WHERE owner.role IN ('master_agent', 'own_shop')`, [gameKey, gameKey]))
            .map(row => row.wallet_mode);
        res.json({
            success: true,
            gameKey,
            walletMode: modes.length === 1 ? modes[0] : '',
            accountCount: Number((await queryOne(`SELECT COUNT(*) AS count FROM users
                WHERE role IN ('master_agent', 'own_shop')`, [])).count) || 0
        });
    } catch (error) {
        console.error('Could not load agent wallet modes:', error.message);
        res.status(500).json({ success: false, message: 'Could not load agent wallet modes.' });
    }
});

managementRouter.get('/game-package-pools', async (req, res) => {
    try {
        const pools = await Promise.all(Array.from(CASHIER_GAME_KEYS, async gameKey => {
            const pool = (await queryOne(`SELECT balance FROM root_game_package_pools WHERE game_key = $1`, [gameKey]));
            return { game_key: gameKey, balance: Number(pool && pool.balance) || 0 };
        }));
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, pools });
    } catch (error) {
        console.error('Could not load root game package pools:', error.message);
        res.status(500).json({ success: false, message: 'Could not load root game package pools.', pools: [] });
    }
});

managementRouter.put('/game-package-pools/:gameKey', async (req, res) => {
    const gameKey = req.params.gameKey;
    const amount = Number(req.body && req.body.amount);
    const reason = typeof (req.body || {}).reason === 'string' ? req.body.reason.trim() : '';
    if ((gameKey !== 'all' && !CASHIER_GAME_KEYS.has(gameKey)) || !Number.isFinite(amount) || amount <= 0 ||
        amount > 1000000000 || Math.round(amount * 100) !== amount * 100 || reason.length > 250) {
        return res.status(400).json({ success: false, message: 'Enter a valid game and pool top-up amount with up to two decimals.' });
    }
    try {
        const actorName = req.rootAdmin && req.rootAdmin.username || 'Root';
        const games = gameKey === 'all' ? Array.from(CASHIER_GAME_KEYS) : [gameKey];
        const balances = await withTransaction(async (client) => {
            const result = [];
            for (const key of games) {
                const current = (await queryOne(`SELECT balance FROM root_game_package_pools WHERE game_key = $1`, [key], client));
                const nextBalance = Math.round(((Number(current && current.balance) || 0) + amount) * 100) / 100;
                (await query(`INSERT INTO root_game_package_pools
                    (game_key, balance, updated_by, updated_at)
                    VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
                    ON CONFLICT(game_key) DO UPDATE SET balance = excluded.balance,
                        updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`, [key, nextBalance, actorName], client));
                (await query(`INSERT INTO root_game_package_pool_ledger
                    (game_key, entry_type, amount, balance_after, actor_name, description)
                    VALUES ($1, 'top_up', $2, $3, $4, $5)`, [key, amount, nextBalance, actorName, reason || `${key} root package pool top-up`], client));
                result.push({ gameKey: key, balance: nextBalance });
            }
            return result;
        });
        const message = gameKey === 'all'
            ? `Added ${amount.toFixed(2)} ETB to each of ${balances.length} game package pools.`
            : `${gameKey} package pool topped up to ${balances[0].balance.toFixed(2)} ETB.`;
        res.json({ success: true, gameKey, pools: balances, message });
    } catch (error) {
        console.error('Could not top up root game package pool:', error.message);
        res.status(500).json({ success: false, message: 'Could not top up root game package pool.' });
    }
});

managementRouter.put('/owners/:id/game-wallet-settings', async (req, res) => {
    const ownerId = validId(req.params.id);
    const body = req.body || {};
    const cashierId = body.cashierId === 'all' ? 'all' : validId(body.cashierId);
    const gameKey = typeof body.gameKey === 'string' ? body.gameKey : '';
    const targetRtp = Number(body.targetRtp);
    const packageAmount = Number(body.packageAmount);
    const maxTicketStake = body.maxTicketStake == null || body.maxTicketStake === ''
        ? null
        : Number(body.maxTicketStake);
    const maxDailyStake = body.maxDailyStake == null || body.maxDailyStake === ''
        ? null
        : Number(body.maxDailyStake);
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!ownerId || !cashierId || (gameKey !== 'all' && !CASHIER_GAME_KEYS.has(gameKey)) ||
        !Number.isFinite(targetRtp) || targetRtp < 1 || targetRtp > 100 ||
        !Number.isFinite(packageAmount) || packageAmount < 0 || packageAmount > 1000000000 ||
        Math.round(packageAmount * 100) !== packageAmount * 100 ||
        (maxTicketStake !== null && (!Number.isFinite(maxTicketStake) || maxTicketStake <= 0 ||
            maxTicketStake > 1000000000 || Math.round(maxTicketStake * 100) !== maxTicketStake * 100)) ||
        (maxDailyStake !== null && (!Number.isFinite(maxDailyStake) || maxDailyStake <= 0 ||
            maxDailyStake > 1000000000 || Math.round(maxDailyStake * 100) !== maxDailyStake * 100)) ||
        reason.length > 250) {
        return res.status(400).json({ success: false, message: 'Choose an agent, cashier scope, game scope, valid RTP, package allocation, and valid optional stake limits.' });
    }
    try {
        const owner = await getOwner(ownerId);
        if (!owner) return res.status(404).json({ success: false, message: 'Agent account not found.' });
        const cashiers = cashierId === 'all'
            ? (await queryAll(`SELECT id, full_name, status, package_balance, package_mode FROM agent_cashiers WHERE owner_user_id = $1 ORDER BY id`, [ownerId]))
            : (await queryAll(`SELECT id, full_name, status, package_balance, package_mode FROM agent_cashiers
                WHERE owner_user_id = $1 AND id = $2`, [ownerId, cashierId]));
        if (!cashiers.length) return res.status(404).json({ success: false, message: 'No matching cashier accounts found for this agent.' });
        const games = gameKey === 'all' ? Array.from(CASHIER_GAME_KEYS) : [gameKey];
        if (packageAmount > 0 && cashiers.some(cashier => cashier.status !== 'active')) {
            return res.status(409).json({ success: false, message: 'Package funds can only be allocated when all selected cashiers are active.' });
        }
        if (packageAmount > 0 && cashiers.some(cashier =>
            cashier.package_mode === 'shared' && Number(cashier.package_balance) > 0)) {
            return res.status(409).json({ success: false, message: 'Use or empty the shared grand package before Root allocates per-game package funds.' });
        }
        const actorName = req.rootAdmin && req.rootAdmin.username || 'Root';
        const result = await withTransaction(async (client) => {
            if (packageAmount > 0) {
                const currentPackage = (await queryAll(`SELECT package_mode, package_balance
                    FROM agent_cashiers WHERE id IN (${cashiers.map((_, index) => `$${index + 1}`).join(', ')})`,
                [...cashiers.map(cashier => cashier.id)], client));
                if (currentPackage.some(cashier =>
                    cashier.package_mode === 'shared' && Number(cashier.package_balance) > 0)) {
                    return { error: 'Use or empty the shared grand package before Root allocates per-game package funds.', status: 409 };
                }
                for (const key of games) {
                    const pool = (await queryOne(`SELECT balance FROM root_game_package_pools WHERE game_key = $1`, [key], client));
                    const required = Math.round(packageAmount * cashiers.length * 100) / 100;
                    if (!pool || Number(pool.balance) < required) {
                        return { error: `Insufficient ${key} root package pool. Add at least ${required.toFixed(2)} ETB before allocating to these cashiers.`, status: 409 };
                    }
                }
            }
            const saveWallet = `INSERT INTO cashier_game_wallets
                (cashier_id, game_key, package_balance, target_rtp, max_ticket_stake, max_daily_stake, updated_by, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)
                ON CONFLICT(cashier_id, game_key) DO UPDATE SET
                    package_balance = cashier_game_wallets.package_balance + excluded.package_balance,
                    target_rtp = excluded.target_rtp,
                    max_ticket_stake = excluded.max_ticket_stake,
                    max_daily_stake = excluded.max_daily_stake,
                    agent_max_ticket_stake = CASE
                        WHEN excluded.max_ticket_stake IS NOT NULL
                          AND cashier_game_wallets.agent_max_ticket_stake > excluded.max_ticket_stake
                        THEN excluded.max_ticket_stake ELSE cashier_game_wallets.agent_max_ticket_stake END,
                    agent_max_daily_stake = CASE
                        WHEN excluded.max_daily_stake IS NOT NULL
                          AND cashier_game_wallets.agent_max_daily_stake > excluded.max_daily_stake
                        THEN excluded.max_daily_stake ELSE cashier_game_wallets.agent_max_daily_stake END,
                    updated_by = excluded.updated_by,
                    updated_at = CURRENT_TIMESTAMP`;
            const allocatePool = `UPDATE root_game_package_pools
                SET balance = balance - $1, updated_by = $2, updated_at = CURRENT_TIMESTAMP
                WHERE game_key = $3 AND balance >= $4`;
            const readPoolBalance = `SELECT balance FROM root_game_package_pools WHERE game_key = $1`;
            const poolLedger = `INSERT INTO root_game_package_pool_ledger
                (game_key, entry_type, amount, balance_after, actor_name, description)
                VALUES ($1, 'allocation', $2, $3, $4, $5)`;
            const cashierLedger = `INSERT INTO cashier_game_wallet_ledger
                (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
                VALUES ($1, $2, 'allocation', $3, $4, $5, $6)`;
            for (const cashier of cashiers) {
                if (packageAmount > 0) {
                    (await query(`UPDATE agent_cashiers SET package_mode = 'per_game', updated_at = CURRENT_TIMESTAMP
                        WHERE id = $1`, [cashier.id], client));
                }
                for (const key of games) {
                    const existing = (await queryOne(`SELECT package_balance FROM cashier_game_wallets
                        WHERE cashier_id = $1 AND game_key = $2`, [cashier.id, key], client));
                    const balance = Math.round(((Number(existing && existing.package_balance) || 0) + packageAmount) * 100) / 100;
                    (await query(saveWallet, [cashier.id, key, packageAmount, targetRtp, maxTicketStake, maxDailyStake, actorName], client));
                    if (packageAmount > 0) {
                        if (!(await query(allocatePool, [packageAmount, actorName, key, packageAmount], client)).rowCount) {
                            throw new Error(`Root ${key} package pool changed while allocating funds.`);
                        }
                        const poolBalance = Number((await queryOne(readPoolBalance, [key], client)).balance);
                        const description = reason || `${key} package allocation to ${cashier.full_name}`;
                        (await query(poolLedger, [key, packageAmount, poolBalance, actorName, description], client));
                        (await query(cashierLedger, [cashier.id, key, packageAmount, balance, actorName, description], client));
                    }
                }
            }
            return { cashierCount: cashiers.length, gameCount: games.length };
        });
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            ownerId,
            cashierCount: result.cashierCount,
            games: games,
            targetRtp,
            maxTicketStake,
            maxDailyStake,
            message: `Game settings applied to ${result.cashierCount} cashier(s) across ${result.gameCount} game(s). Package allocation is per cashier and game.`
        });
    } catch (error) {
        console.error('Could not update agent cashier game settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not update agent cashier game settings.' });
    }
});

managementRouter.put('/cashiers/:id/game-wallet', async (req, res) => {
    const cashierId = validId(req.params.id);
    const body = req.body || {};
    const gameKey = typeof body.gameKey === 'string' ? body.gameKey : '';
    const targetRtp = Number(body.targetRtp);
    const packageAmount = Number(body.packageAmount);
    const maxTicketStake = body.maxTicketStake == null || body.maxTicketStake === ''
        ? null
        : Number(body.maxTicketStake);
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!cashierId || !CASHIER_GAME_KEYS.has(gameKey) ||
        !Number.isFinite(targetRtp) || targetRtp < 1 || targetRtp > 100 ||
        !Number.isFinite(packageAmount) || packageAmount < 0 || packageAmount > 1000000000 ||
        Math.round(packageAmount * 100) !== packageAmount * 100 ||
        (maxTicketStake !== null && (!Number.isFinite(maxTicketStake) || maxTicketStake <= 0 ||
            maxTicketStake > 1000000000 || Math.round(maxTicketStake * 100) !== maxTicketStake * 100)) ||
        reason.length > 250) {
        return res.status(400).json({ success: false, message: 'Enter a valid game, RTP from 1% to 100%, package amount, and optional ticket stake limit.' });
    }
    try {
        const cashier = (await queryOne(`SELECT c.id, c.owner_user_id, c.status, c.full_name,
                c.package_mode, c.package_balance
            FROM agent_cashiers c
            JOIN users owner ON owner.id = c.owner_user_id
            WHERE c.id = $1 AND owner.role IN ('master_agent', 'own_shop')`, [cashierId]));
        if (!cashier) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
        if (packageAmount > 0 && cashier.status !== 'active') {
            return res.status(409).json({ success: false, message: 'Funds can only be allocated to an active cashier.' });
        }
        if (packageAmount > 0 && cashier.package_mode === 'shared' && Number(cashier.package_balance) > 0) {
            return res.status(409).json({ success: false, message: 'Use or empty the shared grand package before Root allocates per-game package funds.' });
        }
        const actorName = req.rootAdmin && req.rootAdmin.username || 'Root';
        const saved = await withTransaction(async (client) => {
            if (packageAmount > 0) {
                const currentPackage = (await queryOne(`SELECT package_mode, package_balance
                    FROM agent_cashiers WHERE id = $1`, [cashierId], client));
                if (currentPackage && currentPackage.package_mode === 'shared' &&
                    Number(currentPackage.package_balance) > 0) {
                    return {
                        error: 'Use or empty the shared grand package before Root allocates per-game package funds.',
                        status: 409
                    };
                }
            }
            let poolBalance = Number((await queryOne(`SELECT balance FROM root_game_package_pools
                WHERE game_key = $1`, [gameKey], client))?.balance) || 0;
            if (packageAmount > 0) {
                const poolUpdate = (await query(`UPDATE root_game_package_pools
                    SET balance = balance - $1, updated_by = $2, updated_at = CURRENT_TIMESTAMP
                    WHERE game_key = $3 AND balance >= $4`, [packageAmount, actorName, gameKey, packageAmount], client));
                if (!poolUpdate.rowCount) {
                    return {
                        error: `Insufficient ${gameKey} root package pool. Add funds to the pool before allocating.`,
                        status: 409
                    };
                }
                poolBalance = Math.round((poolBalance - packageAmount) * 100) / 100;
                (await query(`INSERT INTO root_game_package_pool_ledger
                    (game_key, entry_type, amount, balance_after, actor_name, description)
                    VALUES ($1, 'allocation', $2, $3, $4, $5)`, [gameKey, packageAmount, poolBalance, actorName, reason || `${gameKey} package allocation to ${cashier.full_name}`], client));
            }
            const current = (await queryOne(`SELECT package_balance FROM cashier_game_wallets
                WHERE cashier_id = $1 AND game_key = $2`, [cashierId, gameKey], client));
            const balance = Math.round(((Number(current && current.package_balance) || 0) + packageAmount) * 100) / 100;
            if (packageAmount > 0) {
                (await query(`UPDATE agent_cashiers SET package_mode = 'per_game', updated_at = CURRENT_TIMESTAMP
                    WHERE id = $1`, [cashierId], client));
            }
            (await query(`INSERT INTO cashier_game_wallets
                (cashier_id, game_key, package_balance, target_rtp, max_ticket_stake, updated_by, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)
                ON CONFLICT(cashier_id, game_key) DO UPDATE SET
                    package_balance = excluded.package_balance,
                    target_rtp = excluded.target_rtp,
                    max_ticket_stake = excluded.max_ticket_stake,
                    updated_by = excluded.updated_by,
                    updated_at = CURRENT_TIMESTAMP`, [cashierId, gameKey, balance, targetRtp, maxTicketStake, actorName], client));
            if (packageAmount > 0) {
                (await query(`INSERT INTO cashier_game_wallet_ledger
                    (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
                    VALUES ($1, $2, 'allocation', $3, $4, $5, $6)`, [cashierId, gameKey, packageAmount, balance, actorName, reason || `${gameKey} package allocation to ${cashier.full_name}`], client));
            }
            return { balance, poolBalance };
        });
        if (saved.error) return res.status(saved.status).json({ success: false, message: saved.error });
        res.json({
            success: true,
            cashierId,
            gameKey,
            packageBalance: saved.balance,
            poolBalance: saved.poolBalance,
            targetRtp,
            maxTicketStake,
            message: packageAmount > 0
                ? `Settings saved and ${packageAmount.toFixed(2)} ETB allocated.`
                : 'Game settings saved.'
        });
    } catch (error) {
        console.error('Could not update cashier game wallet:', error.message);
        res.status(500).json({ success: false, message: 'Could not update cashier game wallet.' });
    }
});

managementRouter.post('/cashiers/:id/redkeno-fund', async (req, res) => {
    const cashierId = validId(req.params.id);
    const amount = cashierRedKeno.validAmount(req.body && req.body.amount, cashierRedKeno.MAX_ALLOCATION);
    const reason = typeof (req.body || {}).reason === 'string' ? req.body.reason.trim() : '';
    if (!cashierId || amount === null || !reason || reason.length > 250) {
        return res.status(400).json({ success: false, message: 'Enter a valid amount (up to two decimals) and allocation reason.' });
    }
    try {
        const allocation = await cashierRedKeno.allocateFunds(db, {
            cashierId,
            amount,
            actorRole: 'root',
            actorId: req.rootAdmin && req.rootAdmin.id,
            actorName: req.rootAdmin && req.rootAdmin.username || 'Root',
            reason
        });
        if (allocation.error) {
            return res.status(allocation.status).json({ success: false, message: allocation.error });
        }
        res.json({
            success: true,
            balance: allocation.balance,
            message: `Red Keno funds allocated. New balance: ${allocation.balance.toFixed(2)} ETB.`
        });
    } catch (error) {
        console.error('Could not allocate cashier Red Keno funds:', error.message);
        res.status(500).json({ success: false, message: 'Could not allocate cashier Red Keno funds.' });
    }
});

managementRouter.post('/owners/:id/cashiers', async (req, res) => {
    const ownerId = validId(req.params.id);
    if (!ownerId) return res.status(400).json({ success: false, message: 'Invalid agent account ID' });
    const body = req.body || {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const usernameSegment = typeof body.usernameSegment === 'string' ? body.usernameSegment.trim() : '';
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone = rawPhone ? normalizeEthiopianPhone(rawPhone) : '';
    const shopName = typeof body.shopName === 'string' ? body.shopName.trim() : '';
    const location = typeof body.location === 'string' ? body.location.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!fullName || fullName.length > 100 || !/^[a-z0-9]{1,24}$/i.test(usernameSegment) ||
        !shopName || shopName.length > 120 ||
        !location || location.length > 160 || !password || password.length < 6 ||
        (rawPhone && !phone)) {
        return res.status(400).json({ success: false, message: 'Enter the cashier full name, a username segment (1–24 letters or numbers), shop name, location, and a password of at least 6 characters.' });
    }
    try {
        const owner = await getOwner(ownerId);
        if (!owner || owner.status !== 'active') {
            return res.status(409).json({ success: false, message: 'Choose an active Master Agent or Own Shop account.' });
        }
        const existing = await ownerCashierList(ownerId);
        const suffixes = existing.map(cashier => {
            const match = cashier.username.match(/(?:_cashier|CASHIER)(\d+)$/i);
            return match ? Number(match[1]) : 0;
        });
        let nextNumber = Math.max(0, ...suffixes) + 1;
        let username;
        do {
            const prefix = owner.role === 'own_shop' ? 'OWNSHOP_' : 'AGENT_';
            username = `${prefix}${usernameSegment.toUpperCase()}CASHIER${String(nextNumber).padStart(2, '0')}`;
            nextNumber += 1;
        } while ((await queryOne('SELECT 1 FROM agent_cashiers WHERE username = $1', [username])));

        const result = (await query(`
            INSERT INTO agent_cashiers
                (owner_user_id, full_name, username, phone, password_hash, shop_name, location)
            VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
        `, [ownerId, fullName, username, phone, hashPassword(password), shopName, location]));
        res.status(201).json({
            success: true,
            message: 'Cashier account created',
            cashier: {
                id: Number(result.rows[0].id), owner_user_id: ownerId,
                full_name: fullName, username, phone, shop_name: shopName,
                location, status: 'active'
            }
        });
    } catch (error) {
        console.error('Could not create cashier account:', error.message);
        res.status(500).json({ success: false, message: 'Could not create cashier account' });
    }
});

managementRouter.put('/cashiers/:id', async (req, res) => {
    const cashierId = validId(req.params.id);
    if (!cashierId) return res.status(400).json({ success: false, message: 'Invalid cashier account ID' });
    const body = req.body || {};
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const usernameSegment = typeof body.usernameSegment === 'string' ? body.usernameSegment.trim() : '';
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone = rawPhone ? normalizeEthiopianPhone(rawPhone) : '';
    const shopName = typeof body.shopName === 'string' ? body.shopName.trim() : '';
    const location = typeof body.location === 'string' ? body.location.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const status = body.status;
    if (!fullName || fullName.length > 100 || !/^[a-z0-9]{1,24}$/i.test(usernameSegment) ||
        !shopName || shopName.length > 120 ||
        !location || location.length > 160 || (rawPhone && !phone) ||
        !['active', 'suspended'].includes(status) || (password && password.length < 6)) {
        return res.status(400).json({ success: false, message: 'Enter a valid cashier username segment, cashier details, and status.' });
    }
    try {
        const cashier = (await queryOne(`
            SELECT c.id, c.owner_user_id, c.username, o.role AS owner_role
            FROM agent_cashiers c
            JOIN users o ON o.id = c.owner_user_id
            WHERE c.id = $1 AND o.role IN ('master_agent', 'own_shop')
        `, [cashierId]));
        if (!cashier) return res.status(404).json({ success: false, message: 'Cashier account not found' });
        const sequenceMatch = cashier.username.match(/(?:CASHIER|_cashier)(\d+)$/i);
        const sequence = sequenceMatch ? sequenceMatch[1] : '01';
        const ownerPrefix = cashier.owner_role === 'own_shop' ? 'OWNSHOP_' : 'AGENT_';
        const username = `${ownerPrefix}${usernameSegment.toUpperCase()}CASHIER${sequence}`;
        const usernameConflict = (await queryOne('SELECT id FROM agent_cashiers WHERE LOWER(username) = LOWER($1) AND id != $2', [username, cashierId]));
        if (usernameConflict) {
            return res.status(409).json({ success: false, message: 'That cashier username is already in use. Choose a different username segment.' });
        }
        const result = (await query(`
            UPDATE agent_cashiers
            SET full_name = $1, username = $2, phone = $3, shop_name = $4, location = $5, status = $6,
                password_hash = CASE WHEN $7 = '' THEN password_hash ELSE $8 END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $9
        `, [fullName, username, phone, shopName, location, status, password, hashPassword(password), cashierId]));
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Cashier account not found' });
        res.json({ success: true, message: 'Cashier account updated', username });
    } catch (error) {
        console.error('Could not update cashier account:', error.message);
        res.status(500).json({ success: false, message: 'Could not update cashier account' });
    }
});

managementRouter.delete('/cashiers/:id', async (req, res) => {
    const cashierId = validId(req.params.id);
    if (!cashierId) return res.status(400).json({ success: false, message: 'Invalid cashier account ID' });
    try {
        const result = (await query('DELETE FROM agent_cashiers WHERE id = $1', [cashierId]));
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Cashier account not found' });
        (await query('DELETE FROM agent_cashier_presence WHERE cashier_id = $1', [cashierId]));
        res.json({ success: true, message: 'Cashier account deleted' });
    } catch (error) {
        console.error('Could not delete cashier account:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete cashier account' });
    }
});

async function getCashierFromRequest(req) {
    const claims = await verifyToken(readCookie(req, CASHIER_COOKIE));
    const cashierId = Number(claims && claims.cid);
    if (!claims || claims.scope !== 'cashier-portal' || !Number.isSafeInteger(cashierId) || cashierId < 1) return null;
    const cashierResult = await db.query(`
        SELECT c.id, c.owner_user_id, c.full_name, c.username, c.phone, c.shop_name, c.location,
               c.float_balance, c.package_balance, c.package_mode, c.red_keno_balance, c.customer_deposits_enabled,
               c.unclaimed_reports_enabled, c.corepay_enabled,
               COALESCE(to_jsonb(o)->>'fullname', to_jsonb(o)->>'full_name') AS owner_full_name,
               o.username AS owner_username
        FROM agent_cashiers c
        JOIN users o ON o.id = c.owner_user_id
        WHERE c.id = $1 AND c.status = 'active' AND o.status = 'active'
          AND o.role IN ('master_agent', 'own_shop')
    `, [cashierId]);
    const cashier = cashierResult.rows[0] || null;
    if (cashier) {
        await db.query(`INSERT INTO agent_cashier_presence (cashier_id, last_seen)
            VALUES ($1, CURRENT_TIMESTAMP)
            ON CONFLICT(cashier_id) DO UPDATE SET last_seen = CURRENT_TIMESTAMP`,
        [cashier.id]);
    }
    return cashier;
}

cashierRouter.use(async (req, res, next) => {
    try {
        await databaseReady;
        next();
    } catch (error) {
        console.error('Could not initialize cashier database:', error);
        res.status(500).json({ success: false, message: 'Cashier database is unavailable.' });
    }
});

cashierRouter.post('/login', async (req, res) => {
    const username = typeof (req.body && req.body.username) === 'string' ? req.body.username.trim() : '';
    const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
    if (!username || !password) return res.status(400).json({ success: false, message: 'Enter username and password.' });
    try {
        const cashierResult = await db.query(`
            SELECT c.id AS cashier_id, c.owner_user_id, c.username,
                   COALESCE(c.password_hash, '')::text AS password_hash
            FROM agent_cashiers c
            JOIN users o ON o.id = c.owner_user_id
            WHERE LOWER(c.username) = LOWER($1) AND c.status = 'active'
              AND o.status = 'active' AND o.role IN ('master_agent', 'own_shop')
        `, [String(username || '')]);
        const cashier = cashierResult.rows[0];
        const passwordHash = hashPassword(typeof password === 'string' ? password : '');
        const storedHash = Buffer.from(typeof (cashier && cashier.password_hash) === 'string'
            ? cashier.password_hash
            : '', 'utf8');
        const suppliedHash = Buffer.from(typeof passwordHash === 'string' ? passwordHash : '', 'utf8');
        if (!cashier || !cashier.password_hash ||
            storedHash.length !== suppliedHash.length || !crypto.timingSafeEqual(storedHash, suppliedHash)) {
            return res.status(401).json({ success: false, message: 'Invalid cashier username or password.' });
        }
        const token = await new Promise((resolve, reject) => {
            authToken.sign({
                cid: cashier.cashier_id,
                oid: cashier.owner_user_id,
                uname: cashier.username,
                scope: 'cashier-portal'
            }, '12h', (signedToken, error) => {
                if (error || !signedToken) return reject(error || new Error('Token not created'));
                resolve(signedToken);
            });
        });
        await db.query(`INSERT INTO agent_cashier_presence (cashier_id, last_seen)
            VALUES ($1, CURRENT_TIMESTAMP)
            ON CONFLICT(cashier_id) DO UPDATE SET last_seen = CURRENT_TIMESTAMP`,
        [cashier.cashier_id]);
        res.cookie(CASHIER_COOKIE, token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: 12 * 60 * 60 * 1000,
            path: '/'
        });
        res.json({ success: true, message: 'Signed in successfully.' });
    } catch (error) {
        console.error('Cashier sign-in failed:', error.message);
        res.status(500).json({ success: false, message: 'Could not sign in to cashier portal.' });
    }
});

cashierRouter.get('/session', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        res.json({
            success: true,
            cashier,
            ...await getSportsbookTaxRates(db),
            sportsbookTaxRatePercent: await getSportsbookTaxRatePercent(db)
        });
    } catch (error) {
        console.error('Could not verify cashier session:', error.message);
        res.status(500).json({ success: false, message: 'Could not verify cashier session.' });
    }
});

cashierRouter.get('/corepay/requests', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.', requests: [] });
        if (Number(cashier.corepay_enabled) !== 1) return res.status(403).json({
            success: false, message: 'COREPAY access is disabled for this cashier.', requests: []
        });
        const requests = await queryAll(`SELECT r.id, r.type, r.amount, r.method,
                r.status, r.agent_message, r.transaction_id, r.created_at, r.updated_at,
                r.bank_name, r.account_holder, r.account_number,
                CASE WHEN r.receipt_data IS NULL THEN 0 ELSE 1 END AS has_receipt,
                r.receipt_mime, u.username AS customer_username, u.fullname AS customer_full_name,
                u.phone AS customer_phone
            FROM corepay_requests r
            JOIN users u ON u.id = r.user_id
            WHERE r.cashier_id = $1
            ORDER BY r.created_at DESC, r.id DESC
            LIMIT 100`, [cashier.id]);
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, requests });
    } catch (error) {
        console.error('Could not load cashier COREPAY requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load COREPAY requests.', requests: [] });
    }
});

cashierRouter.get('/corepay/requests/:id/receipt', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        if (Number(cashier.corepay_enabled) !== 1) return res.status(403).json({ success: false, message: 'COREPAY access is disabled for this cashier.' });
        const id = validId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: 'Invalid COREPAY request ID.' });
        const request = await queryOne(`SELECT receipt_mime, receipt_data FROM corepay_requests
            WHERE id = $1 AND cashier_id = $2 AND receipt_data IS NOT NULL`, [id, cashier.id]);
        if (!request) return res.status(404).json({ success: false, message: 'COREPAY receipt not found.' });
        sendInlineFile(res, request.receipt_mime, request.receipt_data);
    } catch (error) {
        console.error('Could not load cashier COREPAY receipt:', error.message);
        res.status(500).json({ success: false, message: 'Could not load COREPAY receipt.' });
    }
});

cashierRouter.post('/corepay/requests/:id/review', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        if (Number(cashier.corepay_enabled) !== 1) return res.status(403).json({ success: false, message: 'COREPAY access is disabled for this cashier.' });
        const id = validId(req.params.id);
        const decision = req.body && req.body.decision;
        if (!id || !['accept', 'reject', 'pending'].includes(decision)) {
            return res.status(400).json({ success: false, message: 'Choose a valid COREPAY request and decision.' });
        }
        const request = await queryOne(`SELECT type FROM corepay_requests
            WHERE id = $1 AND cashier_id = $2`, [id, cashier.id]);
        if (!request) return res.status(404).json({ success: false, message: 'COREPAY request is not assigned to this cashier.' });
        let payout = null;
        if (decision === 'accept' && request.type === 'withdraw') {
            try {
                payout = parseCashierCorepayPayoutReceipt(req.body.payoutReceipt);
                payout.transactionId = typeof req.body.transactionId === 'string'
                    ? req.body.transactionId.trim().slice(0, 120)
                    : '';
            } catch (error) {
                return res.status(400).json({ success: false, message: error.message });
            }
        }
        const result = await corepayStore.reviewRequest(id, {
            id: cashier.owner_user_id,
            username: cashier.username,
            fullname: cashier.full_name
        }, decision, payout);
        const depositStatus = result.status === 'accepted' ? 'approved' : result.status;
        if (!res.headersSent) {
            return res.json({
                success: true,
                status: result.status,
                deposit_status: depositStatus,
                request: result,
                message: `COREPAY request ${result.status}.`
            });
        }
        return;
    } catch (error) {
        const status = /not found|another agent/i.test(error.message) ? 404
            : /already|balance|choose|attach|receipt/i.test(error.message) ? 409
                : 500;
        if (status === 500) console.error('Could not review cashier COREPAY request:', error.message);
        if (!res.headersSent) {
            return res.status(status).json({
                success: false,
                ...(error.request ? {
                    status: error.request.status,
                    deposit_status: error.request.status === 'accepted'
                        ? 'approved' : error.request.status,
                    request: error.request
                } : {}),
                message: error.message || 'Could not review COREPAY request.'
            });
        }
        return;
    }
});

cashierRouter.post('/presence', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        if (!res.headersSent) {
            return res.json({ success: true });
        }
        return;
    } catch (error) {
        console.error('Could not update cashier presence:', error.message);
        if (!res.headersSent) {
            return res.status(500).json({ success: false, message: 'Could not update cashier presence.' });
        }
        return;
    }
});

cashierRouter.get('/reports/brand-qr', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        return brandQr.sendBrandQr(req, res);
    } catch (error) {
        console.error('Could not verify cashier session for brand QR:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load the brand QR code.' });
    }
});

cashierRouter.get('/ticket-qr/:ticketCode', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        const ticketCode = String(req.params.ticketCode || '').trim();
        if (!/^[A-Z0-9-]{1,64}$/i.test(ticketCode)) {
            return res.status(400).json({ success: false, message: 'Enter a valid ticket number.' });
        }
        const svg = await QRCode.toString(ticketCode, {
            type: 'svg',
            errorCorrectionLevel: 'M',
            margin: 1,
            width: 160
        });
        res.set({
            'Cache-Control': 'no-store',
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'X-Content-Type-Options': 'nosniff'
        }).send(svg);
    } catch (error) {
        console.error('Could not create cashier ticket QR:', error.message);
        res.status(500).json({ success: false, message: 'Could not create the ticket QR code.' });
    }
});

cashierRouter.get('/staff', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.', staff: [] });
        const staff = (await queryAll(`SELECT full_name AS fullName, location
            FROM agent_cashiers
            WHERE owner_user_id = $1 AND status = 'active'
            ORDER BY LOWER(full_name), id`, [cashier.owner_user_id]));
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, staff });
    } catch (error) {
        console.error('Could not load cashier staff:', error.message);
        res.status(500).json({ success: false, message: 'Could not load cashier staff.', staff: [] });
    }
});

cashierRouter.get('/game-wallets', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.', wallets: [] });
        const walletMode = (await queryOne(`SELECT wallet_mode FROM agent_cashier_wallet_settings
            WHERE owner_user_id = $1`, [cashier.owner_user_id]));
        const gameWalletModes = (await queryAll(`SELECT game_key, wallet_mode
            FROM agent_cashier_game_wallet_modes WHERE owner_user_id = $1`, [cashier.owner_user_id]));
        const walletModeByGame = Object.fromEntries(gameWalletModes.map(row => [row.game_key, row.wallet_mode]));
        const defaultWalletMode = walletMode ? walletMode.wallet_mode : 'package';
        const wallets = (await queryAll(`SELECT game_key, package_balance, target_rtp, max_ticket_stake, updated_at
            FROM cashier_game_wallets WHERE cashier_id = $1 ORDER BY game_key`, [cashier.id]));
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            walletMode: defaultWalletMode,
            walletModes: walletModeByGame,
            packageMode: cashier.package_mode || 'per_game',
            grandPackageBalance: Number(cashier.package_balance) || 0,
            collectedBalance: Number(cashier.float_balance) || 0,
            redKenoCollectedBalance: Number(cashier.red_keno_balance) || 0,
            wallets: wallets.map(wallet => ({
                gameKey: wallet.game_key,
                walletMode: walletModeByGame[wallet.game_key] || defaultWalletMode,
                packageBalance: cashier.package_mode === 'shared'
                    ? Number(cashier.package_balance) || 0
                    : Number(wallet.package_balance) || 0,
                targetRtp: Number(wallet.target_rtp),
                maxTicketStake: wallet.max_ticket_stake == null ? null : Number(wallet.max_ticket_stake),
                updatedAt: wallet.updated_at
            }))
        });
    } catch (error) {
        console.error('Could not load cashier game wallets:', error.message);
        res.status(500).json({ success: false, message: 'Could not load cashier game wallets.', wallets: [] });
    }
});

cashierRouter.get('/reports', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({
            success: false, message: 'Sign in to continue.', tickets: [], winningTickets: [], unclaimedTickets: []
        });

        const game = String(req.query.game || '').trim();
        const validGames = new Set([
            '', 'sportsbook', 'red-keno', 'spin-win-vr', 'bingo', 'virtual-football',
            'dog-racing', 'horse-racing', 'car-racing'
        ]);
        const search = String(req.query.search || '').trim().slice(0, 100);
        const from = String(req.query.from || '').trim();
        const to = String(req.query.to || '').trim();
        const timezoneOffset = req.query.timezoneOffset == null ? 0 : Number(req.query.timezoneOffset);
        const page = Number(req.query.page || 1);
        const pageSize = Number(req.query.pageSize || 50);
        const winningPage = Number(req.query.winningPage || 1);
        const unclaimedPage = Number(req.query.unclaimedPage || 1);
        const winningPageSize = 50;
        const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
            Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
            new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
        if (!validGames.has(game) ||
            (from && !validDate(from)) || (to && !validDate(to)) ||
            (from && to && to < from) ||
            !Number.isInteger(timezoneOffset) || Math.abs(timezoneOffset) > 840 ||
            !Number.isSafeInteger(page) || page < 1 || page > 1000000 ||
            !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 ||
            !Number.isSafeInteger(winningPage) || winningPage < 1 || winningPage > 1000000 ||
            !Number.isSafeInteger(unclaimedPage) || unclaimedPage < 1 || unclaimedPage > 1000000) {
            return res.status(400).json({
                success: false, message: 'Choose valid report filters.',
                tickets: [], winningTickets: [], unclaimedTickets: []
            });
        }
        const unclaimedReportsEnabled = Number(cashier.unclaimed_reports_enabled) === 1;

        const reportRows = `
            SELECT 'sportsbook' AS game, ticket_code, id AS ticket_id, NULL::text AS round_id, '' AS customer_name,
                   stake, payout, status, NULLIF(created_at::text, '')::timestamptz AS created_at,
                   CASE WHEN status IN ('won', 'paid')
                       THEN CASE WHEN payout > 0 THEN payout ELSE potential_win END ELSE 0 END AS win_amount,
                   CASE WHEN status = 'won' THEN 'unclaimed'
                        WHEN status = 'paid' THEN 'claimed' ELSE '' END AS claim_status
            FROM cashier_sportsbook_tickets WHERE cashier_id = $1::bigint
            UNION ALL
            SELECT 'red-keno', COALESCE(p.paper_code, b.ticket_code), MIN(b.id), b.round::text, '',
                   SUM(b.stake), SUM(b.payout),
                   CASE WHEN SUM(b.payout) > 0 THEN 'won'
                        WHEN SUM(CASE WHEN b.status = 'open' THEN 1 ELSE 0 END) > 0 THEN 'open'
                        ELSE 'lost' END,
                   NULLIF(MIN(b.created_at)::text, '')::timestamptz,
                   SUM(CASE WHEN b.status = 'won' AND b.redeemed_at IS NULL
                       THEN b.payout ELSE 0 END),
                   CASE WHEN SUM(CASE WHEN b.status = 'won' AND b.payout > 0
                       AND b.redeemed_at IS NULL THEN 1 ELSE 0 END) > 0 THEN 'unclaimed'
                        WHEN SUM(CASE WHEN b.status = 'won' AND b.payout > 0 THEN 1 ELSE 0 END) > 0
                            THEN 'claimed' ELSE '' END
            FROM cashier_red_keno_bets b
            LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
            WHERE b.cashier_id = $2::bigint
            GROUP BY COALESCE(p.paper_code, b.ticket_code), b.round
            UNION ALL
            SELECT 'spin-win-vr', ticket_code, id, round_id::text, customer_name,
                   stake, payout, status, NULLIF(created_at::text, '')::timestamptz,
                   CASE WHEN status IN ('won', 'paid') THEN payout ELSE 0 END,
                   CASE WHEN status = 'won' THEN 'unclaimed'
                        WHEN status = 'paid' THEN 'claimed' ELSE '' END
            FROM cashier_spinwin_vr_tickets WHERE cashier_id = $3::bigint
            UNION ALL
            SELECT 'bingo', 'BINGO-' || id, id, round::text, player_name, stake, payout,
                   CASE WHEN winner_rank IS NULL THEN 'open'
                        WHEN payout > 0 THEN 'won' ELSE 'lost' END,
                   NULLIF(created_at::text, '')::timestamptz,
                   CASE WHEN winner_rank IS NOT NULL THEN payout ELSE 0 END,
                   CASE WHEN winner_rank IS NOT NULL AND payout > 0 THEN 'claimed' ELSE '' END
            FROM cashier_bingo_bookings WHERE cashier_id = $4::bigint
            UNION ALL
            SELECT 'virtual-football', ticket_code, id, round::text, '', stake, payout, status,
                   NULLIF(created_at::text, '')::timestamptz,
                   CASE WHEN status IN ('won', 'paid') THEN payout ELSE 0 END,
                   CASE WHEN status = 'won' THEN 'unclaimed'
                        WHEN status = 'paid' THEN 'claimed' ELSE '' END
            FROM cashier_virtual_football_tickets WHERE cashier_id = $5::bigint
            UNION ALL
            SELECT CASE game WHEN 'dog' THEN 'dog-racing'
                             WHEN 'horse' THEN 'horse-racing'
                             ELSE 'car-racing' END,
                   ticket_code, id, round::text, customer_name, stake, payout, status,
                   NULLIF(created_at::text, '')::timestamptz,
                   CASE WHEN status IN ('won', 'paid') THEN payout ELSE 0 END,
                   CASE WHEN status = 'won' THEN 'unclaimed'
                        WHEN status = 'paid' THEN 'claimed' ELSE '' END
            FROM cashier_racing_tickets WHERE cashier_id = $6::bigint
        `;
        const conditions = [];
        const params = Array(6).fill(cashier.id);
        if (game) {
            conditions.push(`game = $${params.length + 1}`);
            params.push(game);
        }
        if (search) {
            const first = params.length + 1;
            conditions.push(`(ticket_code LIKE $${first} OR CAST(round_id AS TEXT) LIKE $${first + 1}
                OR CAST(ticket_id AS TEXT) LIKE $${first + 2})`);
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }
        if (from) {
            const [year, month, day] = from.split('-').map(Number);
            const fromBoundary = new Date(Date.UTC(year, month - 1, day) +
                timezoneOffset * 60 * 1000).toISOString();
            conditions.push(`CAST(created_at AS TIMESTAMPTZ) >= CAST($${params.length + 1} AS TIMESTAMPTZ)`);
            params.push(fromBoundary);
        }
        if (to) {
            const [year, month, day] = to.split('-').map(Number);
            const toBoundary = new Date(Date.UTC(year, month - 1, day + 1) +
                timezoneOffset * 60 * 1000).toISOString();
            conditions.push(`CAST(created_at AS TIMESTAMPTZ) < CAST($${params.length + 1} AS TIMESTAMPTZ)`);
            params.push(toBoundary);
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const fromSql = `SELECT * FROM (${reportRows}) AS report_rows ${where}`;
        const totalRow = await queryOne(`SELECT COUNT(*) AS count FROM (${fromSql})`, params);
        const total = Number((totalRow || {}).count) || 0;
        const getTicketDetails = async ticket => {
            if (ticket.game === 'sportsbook') {
                return (await queryAll(`SELECT s.match_id AS match, s.market_key AS market,
                        s.pick_label AS selection, s.odds_value AS odds,
                        m.home_team_name AS home, m.away_team_name AS away,
                        m.league_code AS league
                    FROM cashier_sportsbook_selections s
                    LEFT JOIN sport_matches m ON m.id = s.match_id
                    WHERE s.ticket_id = $1 ORDER BY s.id`, [ticket.ticket_id]));
            }
            if (ticket.game === 'red-keno') {
                return (await queryAll(`SELECT b.slip_number, b.picks_json, b.potential_win
                    FROM cashier_red_keno_bets b
                    LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
                    WHERE b.cashier_id = $1 AND (p.paper_code = $2 OR b.ticket_code = $3)
                    ORDER BY b.slip_number, b.id`, [cashier.id, ticket.ticket_code, ticket.ticket_code]))
                    .map(slip => ({
                        slip: Number(slip.slip_number),
                        picks: JSON.parse(slip.picks_json),
                        possibleWin: Number(slip.potential_win) || 0
                    }));
            }
            if (ticket.game === 'spin-win-vr') {
                const spin = (await queryOne(`SELECT queue_json, winning_number
                    FROM cashier_spinwin_vr_tickets WHERE cashier_id = $1 AND id = $2`, [cashier.id, ticket.ticket_id]));
                return spin ? { bets: JSON.parse(spin.queue_json), winningNumber: spin.winning_number } : {};
            }
            if (ticket.game === 'bingo') {
                const booking = (await queryOne(`SELECT b.card_id, c.numbers_json
                    FROM cashier_bingo_bookings b
                    LEFT JOIN cashier_bingo_cards c ON c.card_id = b.card_id
                    WHERE b.cashier_id = $1 AND b.id = $2`, [cashier.id, ticket.ticket_id]));
                return booking ? {
                    cardId: Number(booking.card_id),
                    numbers: booking.numbers_json ? JSON.parse(booking.numbers_json) : []
                } : {};
            }
            if (ticket.game === 'virtual-football') {
                return (await queryAll(`SELECT match_id AS match, league_code AS league,
                        market_key AS market, pick_label AS selection, odds
                    FROM cashier_virtual_football_selections
                    WHERE ticket_id = $1 ORDER BY id`, [ticket.ticket_id]));
            }
            const race = (await queryOne(`SELECT runner_name AS selection, odds
                FROM cashier_racing_tickets WHERE cashier_id = $1 AND id = $2`, [cashier.id, ticket.ticket_id]));
            return race || {};
        };
        const tickets = await Promise.all((await queryAll(`${fromSql}
            ORDER BY created_at DESC, ticket_code DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize]))
            .map(async ticket => {
                const hideUnclaimedDetails = !unclaimedReportsEnabled && ticket.claim_status === 'unclaimed';
                const redemptionDeadline = await ticketExpiry.getDeadline(
                    db, ticket.game, cashier.id, ticket.ticket_code, ticket.round_id
                );
                return {
                    game: ticket.game,
                    ticketCode: ticket.ticket_code,
                    ticketId: Number(ticket.ticket_id),
                    round: ticket.round_id == null ? '' : Number(ticket.round_id),
                    customer: ticket.customer_name || '',
                    stake: Number(ticket.stake) || 0,
                    payout: hideUnclaimedDetails ? 0 : Number(ticket.payout) || 0,
                    winAmount: hideUnclaimedDetails ? 0 : Number(ticket.win_amount) || 0,
                    claimStatus: hideUnclaimedDetails ? '' : ticket.claim_status || '',
                    status: hideUnclaimedDetails ? '—' : ticket.status,
                    createdAt: ticket.created_at,
                    redemptionDeadline,
                    expired: ticketExpiry.isExpired(redemptionDeadline),
                    details: hideUnclaimedDetails ? {} : await getTicketDetails(ticket)
                };
            }));
        const totals = (await queryOne(`SELECT COUNT(*) AS count,
                COALESCE(SUM(stake), 0) AS stake, COALESCE(SUM(payout), 0) AS payout
            FROM (${fromSql})`, params)) || {};
        const winningCondition = unclaimedReportsEnabled
            ? "win_amount > 0 AND (claim_status != 'unclaimed' OR CAST(CAST(created_at AS TIMESTAMPTZ) + INTERVAL '1 day' AS DATE) <= CURRENT_DATE)"
            : "win_amount > 0 AND claim_status != 'unclaimed'";
        const winningTotalRow = await queryOne(`SELECT COUNT(*) AS count
            FROM (${fromSql}) WHERE ${winningCondition}`, params);
        const winningTotal = Number((winningTotalRow || {}).count) || 0;
        const winningTickets = await Promise.all((await queryAll(`SELECT game, ticket_code, ticket_id, round_id, customer_name,
                stake, win_amount, claim_status, status, created_at
            FROM (${fromSql}) WHERE ${winningCondition}
            ORDER BY created_at DESC, ticket_code DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
            [...params, winningPageSize, (winningPage - 1) * winningPageSize]))
            .map(async ticket => {
                const redemptionDeadline = await ticketExpiry.getDeadline(
                    db, ticket.game, cashier.id, ticket.ticket_code, ticket.round_id
                );
                return {
                    game: ticket.game,
                    ticketCode: ticket.ticket_code,
                    ticketId: Number(ticket.ticket_id),
                    round: ticket.round_id == null ? '' : Number(ticket.round_id),
                    customer: ticket.customer_name || '',
                    stake: Number(ticket.stake) || 0,
                    winAmount: Number(ticket.win_amount) || 0,
                    claimStatus: ticket.claim_status || '',
                    status: ticket.status,
                    createdAt: ticket.created_at,
                    redemptionDeadline,
                    expired: ticketExpiry.isExpired(redemptionDeadline),
                    details: await getTicketDetails(ticket)
                };
            }));
        const unclaimedTotalRow = unclaimedReportsEnabled
            ? await queryOne(`SELECT COUNT(*) AS count
                FROM (${fromSql}) WHERE claim_status = 'unclaimed'
                  AND CAST(CAST(created_at AS TIMESTAMPTZ) + INTERVAL '1 day' AS DATE) <= CURRENT_DATE`, params)
            : null;
        const unclaimedTotal = Number((unclaimedTotalRow || {}).count) || 0;
        const unclaimedTickets = unclaimedReportsEnabled
            ? await Promise.all((await queryAll(`SELECT game, ticket_code, ticket_id, round_id, customer_name,
                    stake, win_amount, claim_status, status, created_at
                FROM (${fromSql}) WHERE claim_status = 'unclaimed'
                  AND CAST(CAST(created_at AS TIMESTAMPTZ) + INTERVAL '1 day' AS DATE) <= CURRENT_DATE
                ORDER BY created_at DESC, ticket_code DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
                [...params, winningPageSize, (unclaimedPage - 1) * winningPageSize]))
                .map(async ticket => {
                    const redemptionDeadline = await ticketExpiry.getDeadline(
                        db, ticket.game, cashier.id, ticket.ticket_code, ticket.round_id
                    );
                    return {
                        game: ticket.game,
                        ticketCode: ticket.ticket_code,
                        ticketId: Number(ticket.ticket_id),
                        round: ticket.round_id == null ? '' : Number(ticket.round_id),
                        customer: ticket.customer_name || '',
                        stake: Number(ticket.stake) || 0,
                        winAmount: Number(ticket.win_amount) || 0,
                        claimStatus: ticket.claim_status || '',
                        status: ticket.status,
                        createdAt: ticket.created_at,
                        redemptionDeadline,
                        expired: ticketExpiry.isExpired(redemptionDeadline),
                        details: await getTicketDetails(ticket)
                    };
                })
            )
            : [];
        const sharedPackageBalance = Number(cashier.package_balance) || 0;
        const perGameBalanceRow = await queryOne(`SELECT COALESCE(SUM(package_balance), 0) AS balance
            FROM cashier_game_wallets WHERE cashier_id = $1::bigint AND ($2::text = '' OR game_key = $3::text)`,
        [cashier.id, game, game]);
        const perGamePackageBalance = Number((perGameBalanceRow || {}).balance) || 0;
        const packageBalance = cashier.package_mode === 'shared'
            ? sharedPackageBalance
            : perGamePackageBalance;
        const cashCollectedBalance = game === 'red-keno'
            ? Number(cashier.red_keno_balance) || 0
            : game
                ? Number(cashier.float_balance) || 0
                : (Number(cashier.float_balance) || 0) + (Number(cashier.red_keno_balance) || 0);
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            cashierName: cashier.full_name || cashier.username || 'Cashier',
            unclaimedReportsEnabled,
            tickets,
            winningTickets,
            unclaimedTickets,
            unclaimedPagination: {
                page: unclaimedPage,
                pageSize: winningPageSize,
                total: unclaimedTotal,
                totalPages: Math.max(1, Math.ceil(unclaimedTotal / winningPageSize))
            },
            winningPagination: {
                page: winningPage,
                pageSize: winningPageSize,
                total: winningTotal,
                totalPages: Math.max(1, Math.ceil(winningTotal / winningPageSize))
            },
            currentBalances: {
                packageBalance: Math.round(packageBalance * 100) / 100,
                grandPackageBalance: Math.round(sharedPackageBalance * 100) / 100,
                packageMode: cashier.package_mode || 'per_game',
                cashCollectedBalance: Math.round(cashCollectedBalance * 100) / 100
            },
            pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
            summary: {
                ticketCount: Number(totals.count) || 0,
                stake: Number(totals.stake) || 0,
                payout: Number(totals.payout) || 0,
                net: Math.round(((Number(totals.stake) || 0) - (Number(totals.payout) || 0)) * 100) / 100
            }
        });
    } catch (error) {
        console.error('Could not load cashier ticket reports:', error.message);
        if (res.headersSent) return;
        res.status(500).json({
            success: false,
            message: 'Could not load cashier ticket reports.',
            tickets: [],
            winningTickets: [],
            unclaimedTickets: []
        });
    }
});

async function findCashierCustomer(identifier, executor = db) {
    const value = String(identifier || '').trim();
    if (!value || value.length > 100) return null;
    const phone = value.replace(/[^\d]/g, '');
    const matches = await queryAll(`SELECT id, username, fullname, phone, balance, status
        FROM users
        WHERE role = 'user' AND status = 'active'
          AND (LOWER(username) = LOWER($1) OR
               REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') = $2)
        LIMIT 2`, [value, phone], executor);
    return matches.length === 1 ? matches[0] : null;
}

cashierRouter.get('/customers/lookup', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        if (!cashier.customer_deposits_enabled) {
            return res.status(403).json({ success: false, message: 'Customer deposits are disabled for this cashier. Contact your agent.' });
        }
        const identifier = typeof req.query.identifier === 'string' ? req.query.identifier.trim() : '';
        if (!identifier || identifier.length > 100) {
            return res.status(400).json({ success: false, message: 'Enter a player username or phone number.' });
        }
        await childStore.ensureSchema();
        const customer = await findCashierCustomer(identifier, client);
        if (!customer) {
            return res.status(404).json({
                success: false,
                message: 'No active main-site customer matches that username or phone. Check the username or phone number and try again.'
            });
        }
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            customer: {
                username: customer.username,
                fullName: customer.fullname || customer.username,
                phone: customer.phone || '',
                balance: Number(customer.balance) || 0
            },
            cashierBalance: Number(cashier.float_balance) || 0
        });
    } catch (error) {
        console.error('Could not look up cashier deposit customer:', error.message);
        res.status(500).json({ success: false, message: 'Could not look up the customer.' });
    }
});

cashierRouter.post('/customers/deposit', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        if (!cashier.customer_deposits_enabled) {
            return res.status(403).json({ success: false, message: 'Customer deposits are disabled for this cashier. Contact your agent.' });
        }
        const body = req.body || {};
        const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
        const amount = Number(body.amount);
        if (!identifier || identifier.length > 100 || !Number.isFinite(amount) ||
            amount <= 0 || amount > 1000000 ||
            Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) {
            return res.status(400).json({ success: false, message: 'Enter a valid customer and deposit amount (up to two decimals).' });
        }
        await childStore.ensureSchema();
        const result = await withTransaction(async (client) => {
            const customer = await findCashierCustomer(identifier);
            if (!customer) return { error: 'No active main-site customer matches that username or phone.', status: 404 };
            const cashierState = (await queryOne(`SELECT float_balance, status FROM agent_cashiers
                WHERE id = $1 AND owner_user_id = $2`, [cashier.id, cashier.owner_user_id], client));
            if (!cashierState || cashierState.status !== 'active') {
                return { error: 'Cashier account is not active.', status: 403 };
            }
            const amountCents = Math.round(amount * 100);
            const balanceBefore = Math.round((Number(customer.balance) || 0) * 100) / 100;
            const balanceAfter = Math.round((balanceBefore + amountCents / 100) * 100) / 100;
            const drawerBefore = Math.round((Number(cashierState.float_balance) || 0) * 100) / 100;
            if (drawerBefore < amountCents / 100) {
                return { error: 'Cash drawer does not have enough balance for this deposit.', status: 409 };
            }
            const drawerAfter = Math.round((drawerBefore - amountCents / 100) * 100) / 100;
            const debit = (await query(`UPDATE agent_cashiers SET float_balance = $1, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2 AND owner_user_id = $3 AND float_balance >= $4 AND status = 'active'`, [drawerAfter, cashier.id, cashier.owner_user_id, amountCents / 100], client));
            if (!debit.rowCount) return { error: 'Cash drawer balance changed. Refresh and try again.', status: 409 };
            const credit = (await query(`UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2 AND role = 'user' AND status = 'active'`, [balanceAfter, customer.id], client));
            if (!credit.rowCount) throw new Error('Could not credit the online customer account.');
            (await query(`INSERT INTO transactions
                (user_id, transaction_type, amount, balance_before, balance_after, status, created_at)
                VALUES ($1, 'cashier_deposit', $2, $3, $4, 'completed', CURRENT_TIMESTAMP)`, [customer.id, amountCents / 100, balanceBefore, balanceAfter], client));
            (await query(`INSERT INTO cashier_customer_deposits
                (cashier_id, user_id, amount, created_at) VALUES ($1, $2, $3, $4)`, [cashier.id, customer.id, amountCents / 100, new Date().toISOString()], client));
            return {
                customer: {
                    username: customer.username,
                    fullName: customer.fullname || customer.username,
                    balance: balanceAfter
                },
                amount: amountCents / 100,
                cashierBalance: drawerAfter
            };
        });
        if (result.error) {
            return res.status(result.status).json({ success: false, message: result.error });
        }
        if (!res.headersSent) {
            return res.json({ success: true, ...result, message: 'Customer balance deposited successfully.' });
        }
        return;
    } catch (error) {
        console.error('Could not deposit to cashier customer:', error.message);
        if (!res.headersSent) {
            return res.status(500).json({ success: false, message: 'Could not complete the customer deposit.' });
        }
        return;
    }
});

cashierRouter.post('/logout', async (req, res) => {
    try {
        const claims = await verifyToken(readCookie(req, CASHIER_COOKIE));
        const cashierId = Number(claims && claims.cid);
        if (claims && claims.scope === 'cashier-portal' && Number.isSafeInteger(cashierId) && cashierId > 0) {
            (await query('DELETE FROM agent_cashier_presence WHERE cashier_id = $1', [cashierId]));
        }
    } catch (error) {
        console.error('Could not clear cashier presence on sign-out:', error.message);
        if (!res.headersSent) {
            return res.status(500).json({ success: false, message: 'Could not complete cashier sign-out.' });
        }
        return;
    }
    if (res.headersSent) return;
    res.clearCookie(CASHIER_COOKIE, { path: '/' });
    return res.json({ success: true });
});

cashierRouter.get('/sportsbook/tickets', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.', tickets: [] });
        const from = typeof req.query.from === 'string' ? req.query.from : '';
        const to = typeof req.query.to === 'string' ? req.query.to : '';
        const timezoneOffset = req.query.timezoneOffset == null ? 0 : Number(req.query.timezoneOffset);
        const requestedPage = req.query.page == null ? 1 : Number(req.query.page);
        const pageSize = 10;
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
        const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
            Number(value.slice(0, 4)) >= 1000 && Number(value.slice(0, 4)) <= 9998 &&
            Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
            new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
        if ((from && !validDate(from)) || (to && !validDate(to)) ||
            (from && to && to < from) || !Number.isInteger(timezoneOffset) || Math.abs(timezoneOffset) > 840 ||
            !Number.isSafeInteger(requestedPage) || requestedPage < 1) {
            return res.status(400).json({ success: false, message: 'Choose a valid date range.', tickets: [] });
        }

        const utcBoundary = (date, addDay) => {
            if (!date) return null;
            const [year, month, day] = date.split('-').map(Number);
            const timestamp = Date.UTC(year, month - 1, day + (addDay ? 1 : 0)) +
                timezoneOffset * 60 * 1000;
            return new Date(timestamp).toISOString();
        };
        const fromBoundary = utcBoundary(from, false) || '0000-01-01T00:00:00.000Z';
        const toBoundary = utcBoundary(to, true) || '9999-12-31T23:59:59.999Z';
        const clientToday = new Date(Date.now() - timezoneOffset * 60 * 1000).toISOString().slice(0, 10);
        const todayFrom = utcBoundary(clientToday, false);
        const todayTo = utcBoundary(clientToday, true);
        const conditions = ['t.cashier_id = $1'];
        const params = [cashier.id];
        if (from) {
            conditions.push(`CASE WHEN t.created_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN t.created_at::timestamptz END >= $${params.length + 1}::timestamptz`);
            params.push(fromBoundary);
        }
        if (to) {
            conditions.push(`CASE WHEN t.created_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN t.created_at::timestamptz END < $${params.length + 1}::timestamptz`);
            params.push(toBoundary);
        }
        const where = `WHERE ${conditions.join(' AND ')}`;
        const printFrom = fromBoundary;
        const printTo = toBoundary;

        const summary = (await queryOne(`SELECT COUNT(*) AS ticket_count,
                COALESCE(SUM(t.stake), 0) AS cash_collected,
                COALESCE(SUM(CASE WHEN t.tax_basis IN ('stake', 'dual') THEN t.stake ELSE 0 END), 0) AS stake_taxable_stake,
                COALESCE(SUM(t.stake_tax_amount), 0) AS stake_tax_total,
                COALESCE(SUM(CASE WHEN t.tax_basis IN ('gross_potential_win', 'dual') THEN t.gross_potential_win ELSE 0 END), 0) AS win_taxable_wins,
                COALESCE(SUM(t.win_tax_amount), 0) AS win_tax_total,
                COALESCE(SUM(t.gross_potential_win), 0) AS gross_potential_wins,
                COALESCE(SUM(t.tax_amount), 0) AS tax_total,
                COALESCE(SUM(t.potential_win), 0) AS after_tax_potential_wins
            FROM cashier_sportsbook_tickets t ${where}`, [...params]));
        const todayCashCollected = (await queryOne(`SELECT COALESCE(SUM(stake), 0) AS total
            FROM cashier_sportsbook_tickets
            WHERE cashier_id = $1
              AND CASE WHEN created_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN created_at::timestamptz END >= $2::timestamptz
              AND CASE WHEN created_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN created_at::timestamptz END < $3::timestamptz`,
        [cashier.id, todayFrom, todayTo]));
        const totalPages = Math.max(1, Math.ceil(Number(summary.ticket_count || 0) / pageSize));
        const page = Math.min(requestedPage, totalPages);
        const offset = (page - 1) * pageSize;
        const customerDeposits = (await queryOne(`SELECT COUNT(*) AS deposit_count,
                COALESCE(SUM(amount), 0) AS deposit_total
            FROM cashier_customer_deposits
            WHERE cashier_id = $1
              AND CASE WHEN created_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN created_at::timestamptz END >= $2::timestamptz
              AND CASE WHEN created_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN created_at::timestamptz END < $3::timestamptz`,
        [cashier.id, printFrom, printTo]));
        const paidOut = (await queryOne(`SELECT COALESCE(SUM(payout), 0) AS paid_out
            FROM cashier_sportsbook_tickets
            WHERE cashier_id = $1
              AND CASE WHEN paid_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN paid_at::timestamptz END >= $2::timestamptz
              AND CASE WHEN paid_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN paid_at::timestamptz END < $3::timestamptz`,
        [cashier.id, printFrom, printTo]));
        const printed = (await queryOne(`SELECT COUNT(*) AS print_count
            FROM cashier_sportsbook_prints
            WHERE cashier_id = $1 AND ticket_id IS NOT NULL
              AND CASE WHEN printed_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN printed_at::timestamptz END >= $2::timestamptz
              AND CASE WHEN printed_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN printed_at::timestamptz END < $3::timestamptz`,
        [cashier.id, printFrom, printTo]));
        const printCountCashierParam = params.length + 1;
        const printFromParam = params.length + 2;
        const printToParam = params.length + 3;
        const limitParam = params.length + 4;
        const offsetParam = params.length + 5;
        const tickets = (await queryAll(`SELECT t.id, t.ticket_code, t.cashier_id, t.stake, t.total_odds,
                t.potential_win, t.gross_potential_win, t.tax_amount, t.tax_rate_percent, t.tax_basis,
                t.stake_tax_amount, t.stake_tax_rate_percent, t.win_tax_amount, t.win_tax_rate_percent,
                t.payout, t.status, t.created_at, t.paid_at,
                (SELECT ps.paper_slip_id FROM cashier_sportsbook_paper_slips ps
                 WHERE ps.booked_ticket_id = t.id) AS paper_slip_id,
                (SELECT COUNT(*) FROM cashier_sportsbook_prints cp
                 WHERE cp.cashier_id = $${printCountCashierParam} AND cp.ticket_id = t.id
                   AND CASE WHEN cp.printed_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN cp.printed_at::timestamptz END >= $${printFromParam}::timestamptz
                   AND CASE WHEN cp.printed_at ~ '^\\d{4}-\\d{2}-\\d{2}' THEN cp.printed_at::timestamptz END < $${printToParam}::timestamptz) AS print_count
            FROM cashier_sportsbook_tickets t ${where}
            ORDER BY t.created_at DESC LIMIT $${limitParam} OFFSET $${offsetParam}`,
        [...params, cashier.id, printFrom, printTo, pageSize, offset]));
        const ticketIds = tickets.map(ticket => ticket.id);
        const selections = ticketIds.length ? (await queryAll(`SELECT s.ticket_id, s.match_id,
                s.market_key, s.pick_key, s.pick_label, s.odds_value,
                m.home_team_name, m.away_team_name, m.league_code, m.kickoff,
                m.status AS match_status, m.phase AS match_phase, m.home_score, m.away_score,
                r.pick_key AS result_pick_key
            FROM cashier_sportsbook_selections s
            JOIN sport_matches m ON m.id = s.match_id
            LEFT JOIN sport_match_market_results r
              ON r.match_id = s.match_id AND r.market_key = s.market_key
            WHERE s.ticket_id IN (${ticketIds.map((_, index) => `$${index + 1}`).join(',')})
            ORDER BY s.id`, [...ticketIds])) : [];
        const selectionsByTicket = new Map();
        selections.forEach(selection => {
            if (!selectionsByTicket.has(selection.ticket_id)) selectionsByTicket.set(selection.ticket_id, []);
            selectionsByTicket.get(selection.ticket_id).push(selection);
        });
        for (const ticket of tickets) {
            if (ticket.status !== 'paid') {
                const result = await evaluateSportsbookSelections(ticket.id);
                if (ticket.status !== result.status) {
                    (await query(`UPDATE cashier_sportsbook_tickets SET status = $1
                        WHERE id = $2 AND status != 'paid'`, [result.status, ticket.id]));
                    ticket.status = result.status;
                }
            }
        }

        const drawer = (await queryOne('SELECT float_balance FROM agent_cashiers WHERE id = $1', [cashier.id]));
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            summary: {
                ticketCount: Number(summary.ticket_count) || 0,
                cashCollected: Number(summary.cash_collected) || 0,
                stakeTaxableStake: Number(summary.stake_taxable_stake) || 0,
                stakeTaxAmount: Number(summary.stake_tax_total) || 0,
                winTaxableWins: Number(summary.win_taxable_wins) || 0,
                winTaxAmount: Number(summary.win_tax_total) || 0,
                grossPotentialWins: Number(summary.gross_potential_wins) || 0,
                afterTaxPotentialWins: Number(summary.after_tax_potential_wins) || 0,
                customerDepositCount: Number(customerDeposits.deposit_count) || 0,
                customerDepositTotal: Number(customerDeposits.deposit_total) || 0,
                sportsbookTax: Number(summary.tax_total) || 0,
                effectiveTaxRatePercent: Number(summary.stake_taxable_stake) > 0
                    ? (Number(summary.stake_tax_total) / Number(summary.stake_taxable_stake)) * 100
                    : 0,
                effectiveWinTaxRatePercent: Number(summary.win_taxable_wins) > 0
                    ? (Number(summary.win_tax_total) / Number(summary.win_taxable_wins)) * 100
                    : 0,
                sportsbookTaxRatePercent: await getSportsbookTaxRatePercent(db),
                printedTicketCount: Number(printed.print_count) || 0,
                paidOut: Number(paidOut.paid_out) || 0,
                cashDrawerBalance: Number(drawer.float_balance) || 0,
                sportsbookCashBalance: await getSportsbookCashBalance(cashier.id),
                todayCashCollected: Number(todayCashCollected.total) || 0,
                ...await getSportsbookTaxRates(db)
            },
            tickets: tickets.map(ticket => ({
                ...ticket,
                selections: selectionsByTicket.get(ticket.id) || []
            })),
            pagination: { page, pageSize, total: Number(summary.ticket_count) || 0, totalPages }
        });
    } catch (error) {
        console.error('Could not load cashier sportsbook tickets:', error.message);
        res.status(500).json({ success: false, message: 'Could not load sportsbook tickets.', tickets: [] });
    }
});

cashierRouter.get('/sportsbook/matches', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.', matches: [] });
        const matches = (await queryAll(`SELECT id, sport, league_code, league_name, home_team_name,
                away_team_name, kickoff, status, phase, home_score, away_score
            FROM sport_matches
            WHERE is_published = TRUE AND status IN ('scheduled', 'published')
              AND CAST(kickoff AS TIMESTAMPTZ) > CURRENT_TIMESTAMP
            ORDER BY kickoff ASC LIMIT 200`, []));
        if (!matches.length) return res.json({ success: true, matches: [] });
        const odds = (await queryAll(`SELECT match_id, market_key, pick_key, pick_label, odds_value
            FROM sport_odds
            WHERE is_active = TRUE AND match_id IN (${matches.map((_, index) => `$${index + 1}`).join(',')})
            ORDER BY market_key, pick_key`, [...matches.map(match => match.id)]));
        const oddsByMatch = new Map();
        odds.forEach(odd => {
            const key = String(odd.match_id);
            if (!oddsByMatch.has(key)) oddsByMatch.set(key, []);
            oddsByMatch.get(key).push(odd);
        });
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, matches: matches.map(match => ({
            ...match,
            odds: oddsByMatch.get(String(match.id)) || []
        })) });
    } catch (error) {
        console.error('Could not load cashier sportsbook matches:', error.message);
        res.status(500).json({ success: false, message: 'Could not load sportsbook matches.', matches: [] });
    }
});

cashierRouter.get('/sportsbook/paper-slips/:paperSlipId', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        const paperSlipId = String(req.params.paperSlipId || '');
        if (!/^(?:SHOPBETID[0-9]{8}|[0-9]{19})$/.test(paperSlipId)) {
            return res.status(400).json({ success: false, message: 'Enter a valid SHOPBETID or legacy Bet ID.' });
        }
        const paperSlip = (await queryOne(`SELECT * FROM cashier_sportsbook_paper_slips
            WHERE paper_slip_id = $1`, [paperSlipId]));
        if (!paperSlip) return res.status(404).json({ success: false, message: 'Paper Bet ID was not found.' });
        if (paperSlip.status === 'booked') {
            const ticket = (await queryOne(`SELECT ticket_code FROM cashier_sportsbook_tickets
                WHERE id = $1 AND cashier_id = $2`, [paperSlip.booked_ticket_id, cashier.id]));
            if (!ticket) {
                return res.status(409).json({ success: false, message: 'This Bet ID has already been booked.' });
            }
            return res.json({
                success: true,
                paperSlip: {
                    paper_slip_id: paperSlip.paper_slip_id,
                    status: 'booked',
                    ticket_code: ticket.ticket_code
                },
                ticket: (await getSportsbookTicket(ticket.ticket_code, cashier)).ticket,
                cashBalance: await getSportsbookCashBalance(cashier.id)
            });
        }
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            paperSlip: {
                paper_slip_id: paperSlip.paper_slip_id,
                player_name: paperSlip.player_name,
                stake: Number(paperSlip.stake),
                total_odds: Number(paperSlip.total_odds),
                potential_win: Number(paperSlip.potential_win),
                status: paperSlip.status,
                created_at: paperSlip.created_at,
                selections: JSON.parse(paperSlip.selections_json)
            }
        });
    } catch (error) {
        console.error('Could not load cashier paper Bet ID:', error.message);
        res.status(500).json({ success: false, message: 'Could not load the paper Bet ID.' });
    }
});

cashierRouter.post('/sportsbook/tickets', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        const body = req.body || {};
        const paperSlipId = String(body.paperSlipId || '');
        const isPaperSlip = paperSlipId !== '';
        if (isPaperSlip && !/^(?:SHOPBETID[0-9]{8}|[0-9]{19})$/.test(paperSlipId)) {
            return res.status(400).json({ success: false, message: 'Enter a valid SHOPBETID or legacy Bet ID.' });
        }
        const sourcePaperSlip = isPaperSlip
            ? (await queryOne('SELECT * FROM cashier_sportsbook_paper_slips WHERE paper_slip_id = $1', [paperSlipId]))
            : null;
        if (isPaperSlip && !sourcePaperSlip) {
            return res.status(404).json({ success: false, message: 'Paper Bet ID was not found.' });
        }
        const stake = isPaperSlip ? Number(body.stake ?? sourcePaperSlip.stake) : Number(body.stake);
        const selections = isPaperSlip
            ? JSON.parse(sourcePaperSlip.selections_json).map(selection => ({
                ...selection,
                expected_odds: Number(selection.odds_value)
            }))
            : body.selections;
        const requestId = isPaperSlip
            ? `PAPER_${paperSlipId}`
            : typeof body.requestId === 'string' ? body.requestId : '';
        if (!Number.isFinite(stake) || stake <= 0 || stake > 1000000 ||
            Math.abs(stake * 100 - Math.round(stake * 100)) > 0.0001 ||
            !Array.isArray(selections) || selections.length < 1 || selections.length > 20 ||
            !/^[A-Za-z0-9_-]{12,100}$/.test(requestId)) {
            return res.status(400).json({ success: false, message: 'Enter a valid stake, request ID, and 1–20 selections.' });
        }
        const seenMarkets = new Set();
        for (const selection of selections) {
            if (!selection || !selection.match_id || !selection.market_key || !selection.pick_key) {
                return res.status(400).json({ success: false, message: 'Every selection must include a match, market, and pick.' });
            }
            const key = `${selection.match_id}:${selection.market_key}`;
            if (seenMarkets.has(key)) {
                return res.status(400).json({ success: false, message: 'Choose only one outcome per market in a ticket.' });
            }
            seenMarkets.add(key);
        }

        const result = await withTransaction(async (client) => {
            if (isPaperSlip) {
                const currentPaperSlip = (await queryOne(`SELECT status, booked_ticket_id, cashier_id
                    FROM cashier_sportsbook_paper_slips WHERE paper_slip_id = $1`, [paperSlipId], client));
                if (!currentPaperSlip) return { error: 'Paper Bet ID was not found.', status: 404 };
                if (currentPaperSlip.status === 'booked') {
                    if (Number(currentPaperSlip.cashier_id) !== Number(cashier.id)) {
                        return { error: 'This Bet ID has already been booked.', status: 409 };
                    }
                    const ticket = (await queryOne(`SELECT ticket_code FROM cashier_sportsbook_tickets
                        WHERE id = $1 AND cashier_id = $2`, [currentPaperSlip.booked_ticket_id, cashier.id], client));
                    if (!ticket) return { error: 'The booked ticket for this Bet ID could not be found.', status: 409 };
                    const currentBalance = (await queryOne('SELECT float_balance FROM agent_cashiers WHERE id = $1', [cashier.id], client));
                    return {
                        ticket: (await getSportsbookTicket(ticket.ticket_code, cashier, client)).ticket,
                        alreadyBooked: true,
                        balance: Number(currentBalance && currentBalance.float_balance) || 0,
                        cashBalance: await getSportsbookCashBalance(cashier.id, client)
                    };
                }
            }
            const repeated = (await queryOne(`SELECT id, ticket_code, stake, total_odds, potential_win,
                    status, created_at FROM cashier_sportsbook_tickets
                WHERE cashier_id = $1 AND request_id = $2`, [cashier.id, requestId], client));
            if (repeated) {
                const requestedKeys = selections.map(selection =>
                    `${selection.match_id}:${selection.market_key}:${selection.pick_key}`).sort();
                const storedKeys = (await queryAll(`SELECT match_id, market_key, pick_key
                    FROM cashier_sportsbook_selections WHERE ticket_id = $1 ORDER BY id`, [repeated.id], client))
                    .map(selection => `${selection.match_id}:${selection.market_key}:${selection.pick_key}`).sort();
                if (Number(repeated.stake) !== stake || requestedKeys.length !== storedKeys.length ||
                    requestedKeys.some((key, index) => key !== storedKeys[index])) {
                    return { error: 'Booking request ID was already used for a different ticket.', status: 409 };
                }
                const currentBalance = (await queryOne('SELECT float_balance FROM agent_cashiers WHERE id = $1', [cashier.id], client));
                return {
                    ticket: (await getSportsbookTicket(repeated.ticket_code, cashier, client)).ticket,
                    alreadyBooked: true,
                    balance: Number(currentBalance && currentBalance.float_balance) || 0,
                    cashBalance: await getSportsbookCashBalance(cashier.id, client)
                };
            }

            const validSelections = [];
            let totalOdds = 1;
            for (const requested of selections) {
                const current = (await queryOne(`SELECT m.id AS match_id, m.home_team_name, m.away_team_name,
                        m.league_code, m.kickoff, m.status AS match_status, m.phase AS match_phase,
                        m.home_score, m.away_score, o.market_key, o.pick_key, o.pick_label, o.odds_value
                    FROM sport_matches m
                    JOIN sport_odds o ON o.match_id = m.id
                    WHERE m.id = $1 AND m.is_published = TRUE AND m.status IN ('scheduled', 'published')
                      AND CAST(m.kickoff AS TIMESTAMPTZ) > CURRENT_TIMESTAMP
                      AND o.market_key = $2 AND o.pick_key = $3 AND o.is_active = TRUE`, [String(requested.match_id), String(requested.market_key), String(requested.pick_key)], client));
                if (!current) {
                    const error = new Error('A selected match or price is no longer available. Refresh and review the ticket.');
                    error.statusCode = 409;
                    throw error;
                }
                const expectedOdds = Number(requested.expected_odds);
                if (requested.expected_odds == null || !Number.isFinite(expectedOdds) ||
                    expectedOdds <= 1 || Math.abs(expectedOdds - Number(current.odds_value)) >= 0.005) {
                    const error = new Error('Odds changed. Review the current prices before booking.');
                    error.statusCode = 409;
                    throw error;
                }
                totalOdds *= Number(current.odds_value);
                validSelections.push(current);
            }
            const grossPotentialWin = Math.round(stake * totalOdds * 100) / 100;
            const { stakeTaxRatePercent, winTaxRatePercent } = await getSportsbookTaxRates(client);
            const stakeTaxAmount = Math.round(stake * stakeTaxRatePercent / 100 * 100) / 100;
            const winTaxAmount = Math.round(grossPotentialWin * winTaxRatePercent / 100 * 100) / 100;
            const taxAmount = Math.round((stakeTaxAmount + winTaxAmount) * 100) / 100;
            const potentialWin = Math.round((grossPotentialWin - taxAmount) * 100) / 100;
            if (!Number.isFinite(totalOdds) || totalOdds <= 1 ||
                !Number.isFinite(grossPotentialWin) || grossPotentialWin > 1000000000 ||
                !Number.isFinite(taxAmount) || !Number.isFinite(potentialWin) || potentialWin < 0) {
                return { error: 'The ticket payout is outside the permitted limit.', status: 400 };
            }
            const activeCashier = (await queryOne(`SELECT float_balance, status FROM agent_cashiers WHERE id = $1`, [cashier.id], client));
            if (!activeCashier || activeCashier.status !== 'active') {
                return { error: 'Cashier account is not active.', status: 403 };
            }
            const packageCharge = await cashierGameWallet.deductPackageStake(client, {
                cashierId: cashier.id,
                gameKey: 'sportsbook',
                amount: stake,
                actorName: cashier.username,
                description: `Sportsbook ticket stake · ${requestId}`
            });
            if (packageCharge.error) return packageCharge;
            const ticketCode = generateSportsbookTicketCode();
            const createdAt = new Date().toISOString();
            const balanceAfter = Math.round((Number(activeCashier.float_balance || 0) + stake) * 100) / 100;
            (await query(`UPDATE agent_cashiers SET float_balance = $1, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2`, [balanceAfter, cashier.id], client));
            const insert = (await query(`INSERT INTO cashier_sportsbook_tickets
                (ticket_code, request_id, cashier_id, stake, total_odds, potential_win,
                 gross_potential_win, tax_amount, tax_rate_percent, tax_basis,
                 stake_tax_amount, stake_tax_rate_percent, win_tax_amount, win_tax_rate_percent,
                 status, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'dual', $10, $11, $12, $13, 'open', $14)
                RETURNING id`, [ticketCode, requestId, cashier.id, stake, totalOdds, potentialWin, grossPotentialWin, taxAmount, stakeTaxRatePercent, stakeTaxAmount, stakeTaxRatePercent, winTaxAmount, winTaxRatePercent, createdAt], client));
            const ticketId = Number(insert.rows[0].id);
            for (const selection of validSelections) {
                (await query(`INSERT INTO cashier_sportsbook_selections
                    (ticket_id, match_id, market_key, pick_key, pick_label, odds_value)
                    VALUES ($1, $2, $3, $4, $5, $6)`, [ticketId, selection.match_id, selection.market_key, selection.pick_key, selection.pick_label, Number(selection.odds_value)], client));
            }
            (await query(`INSERT INTO cashier_sportsbook_ledger
                (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name, created_at)
                VALUES ($1, $2, 'stake', $3, $4, $5, $6)`, [cashier.id, ticketId, stake, balanceAfter, cashier.username || '', createdAt], client));
            if (isPaperSlip) {
                const booked = (await query(`UPDATE cashier_sportsbook_paper_slips
                    SET status = 'booked', booked_ticket_id = $1, cashier_id = $2
                    WHERE paper_slip_id = $3 AND status = 'pending'`, [ticketId, cashier.id, paperSlipId], client));
                if (!booked.rowCount) {
                    const error = new Error('This Bet ID has already been booked.');
                    error.statusCode = 409;
                    throw error;
                }
            }
            return {
                ticket: {
                    id: ticketId, ticket_code: ticketCode, stake, total_odds: totalOdds,
                    potential_win: potentialWin, gross_potential_win: grossPotentialWin,
                    tax_amount: taxAmount, tax_rate_percent: stakeTaxRatePercent, tax_basis: 'dual',
                    stake_tax_amount: stakeTaxAmount, stake_tax_rate_percent: stakeTaxRatePercent,
                    win_tax_amount: winTaxAmount, win_tax_rate_percent: winTaxRatePercent,
                    status: 'open', created_at: createdAt,
                    ...(isPaperSlip ? { paper_slip_id: paperSlipId } : {}),
                    selections: validSelections.map(selection => ({
                        match_id: selection.match_id,
                        home_team_name: selection.home_team_name,
                        away_team_name: selection.away_team_name,
                        league_code: selection.league_code,
                        match_status: selection.match_status,
                        match_phase: selection.match_phase,
                        home_score: selection.home_score,
                        away_score: selection.away_score,
                        market_key: selection.market_key,
                        pick_key: selection.pick_key,
                        pick_label: selection.pick_label,
                        odds_value: Number(selection.odds_value),
                        kickoff: selection.kickoff
                    }))
                },
                alreadyBooked: false,
                balance: balanceAfter,
                cashBalance: await getSportsbookCashBalance(cashier.id, client)
            };
        });
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.status(result.alreadyBooked ? 200 : 201).json({
            success: true, ...result,
            ticket: { ...result.ticket, selections: result.ticket.selections || [] }
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('Could not book cashier sportsbook ticket:', error.message);
        res.status(500).json({ success: false, message: 'Could not book sportsbook ticket.' });
    }
});

cashierRouter.get('/sportsbook/tickets/:ticketCode', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        const checked = await getSportsbookTicket(req.params.ticketCode, cashier);
        if (!checked.ticket) return res.status(404).json({ success: false, message: 'Shop ticket was not found.' });
        const result = await updateSportsbookTicketResult(checked.ticket);
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, ticket: result, cashBalance: await getSportsbookCashBalance(cashier.id) });
    } catch (error) {
        console.error('Could not verify cashier sportsbook ticket:', error.message);
        res.status(500).json({ success: false, message: 'Could not verify sportsbook ticket.' });
    }
});

cashierRouter.post('/sportsbook/tickets/:ticketCode/print', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        const checked = await getSportsbookTicket(req.params.ticketCode, cashier);
        if (!checked.ticket) return res.status(404).json({ success: false, message: 'Shop ticket was not found.' });
        const printedAt = new Date().toISOString();
        (await query(`INSERT INTO cashier_sportsbook_prints (cashier_id, slip_id, ticket_id, printed_at)
            VALUES ($1, $2, $3, $4)`, [cashier.id, checked.ticket.ticket_code, checked.ticket.id, printedAt]));
        const count = (await queryOne(`SELECT COUNT(*) AS print_count FROM cashier_sportsbook_prints
            WHERE cashier_id = $1 AND ticket_id = $2`, [cashier.id, checked.ticket.id]));
        res.json({ success: true, printedAt, printCount: Number(count.print_count) || 0 });
    } catch (error) {
        console.error('Could not record cashier sportsbook ticket print:', error.message);
        res.status(500).json({ success: false, message: 'Could not record ticket print.' });
    }
});

cashierRouter.post('/sportsbook/tickets/:ticketCode/payout', async (req, res) => {
    try {
        const cashier = await getCashierFromRequest(req);
        if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
        const result = await withTransaction(async (client) => {
            const checked = await getSportsbookTicket(req.params.ticketCode, cashier, client);
            if (!checked.ticket) return { error: 'Shop ticket was not found.', status: 404 };
            const ticket = checked.ticket;
            if (ticket.status === 'paid') {
                return {
                    alreadyPaid: true,
                    ticket: await updateSportsbookTicketResult(ticket, client),
                    balance: Number(cashier.float_balance) || 0,
                    sportsbookCashBalance: await getSportsbookCashBalance(cashier.id, client)
                };
            }
            const settled = await evaluateSportsbookSelections(ticket.id, client);
            if (settled.status !== 'won') {
                (await query(`UPDATE cashier_sportsbook_tickets SET status = $1
                    WHERE id = $2 AND status != 'paid'`, [settled.status, ticket.id], client));
                return {
                    error: settled.status === 'lost'
                        ? 'This ticket lost. No payout is due.'
                        : 'This ticket is still pending match-market results.',
                    status: 409,
                    ticket: (await getSportsbookTicket(ticket.ticket_code, cashier, client)).ticket
                };
            }
            (await query(`UPDATE cashier_sportsbook_tickets SET status = 'won'
                WHERE id = $1 AND status != 'paid'`, [ticket.id], client));
            const redemptionDeadline = await ticketExpiry.getDeadline(
                client, 'sportsbook', cashier.id, ticket.ticket_code, null
            );
            if (ticketExpiry.isExpired(redemptionDeadline)) {
                return {
                    error: `This ticket expired on ${redemptionDeadline} and can no longer be paid.`,
                    status: 410
                };
            }
            const currentCashier = (await queryOne(`SELECT float_balance, status FROM agent_cashiers WHERE id = $1`, [cashier.id], client));
            const amount = Math.round(Number(ticket.potential_win) * 100) / 100;
            const balance = Math.round(Number(currentCashier && currentCashier.float_balance || 0) * 100) / 100;
            const sportsbookCashBalance = await getSportsbookCashBalance(cashier.id, client);
            if (!currentCashier || currentCashier.status !== 'active') {
                return { error: 'Cashier account is not active.', status: 403 };
            }
            if (sportsbookCashBalance < amount) {
                return {
                    error: 'Insufficient collected Sportsbook cash to pay this prize.',
                    status: 409,
                    ticket: { ...ticket, status: 'won' },
                    sportsbookCashBalance
                };
            }
            if (balance < amount) {
                return {
                    error: 'Insufficient cash-drawer balance to pay this prize.',
                    status: 409,
                    ticket: { ...ticket, status: 'won' },
                    balance,
                    sportsbookCashBalance
                };
            }
            const paidAt = new Date().toISOString();
            const balanceAfter = Math.round((balance - amount) * 100) / 100;
            const debit = (await query(`UPDATE agent_cashiers SET float_balance = $1, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2 AND float_balance >= $3`, [balanceAfter, cashier.id, amount], client));
            if (!debit.rowCount) return { error: 'Cash-drawer balance changed. Refresh and try again.', status: 409 };
            const paid = (await query(`UPDATE cashier_sportsbook_tickets SET status = 'paid',
                payout = $1, paid_at = $2 WHERE id = $3 AND status = 'won'`, [amount, paidAt, ticket.id], client));
            if (!paid.rowCount) throw new Error('Ticket claim status changed during payout.');
            (await query(`INSERT INTO cashier_sportsbook_ledger
                (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name, created_at)
                VALUES ($1, $2, 'payout', $3, $4, $5, $6)`, [cashier.id, ticket.id, -amount, balanceAfter, cashier.username || '', paidAt], client));
            return {
                alreadyPaid: false,
                payout: amount,
                balance: balanceAfter,
                sportsbookCashBalance: await getSportsbookCashBalance(cashier.id, client),
                ticket: await getSportsbookTicket(ticket.ticket_code, cashier, client).ticket
            };
        });
        if (result.error) {
            const status = result.status || 409;
            return res.status(status).json({
                success: false,
                message: result.error,
                ticket: result.ticket,
                balance: result.balance,
                sportsbookCashBalance: result.sportsbookCashBalance
            });
        }
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Could not pay cashier sportsbook ticket:', error.message);
        res.status(500).json({ success: false, message: 'Could not pay sportsbook ticket.' });
    }
});

function generateSportsbookTicketCode() {
    let code = String(crypto.randomInt(1, 10));
    for (let index = 1; index < 19; index++) code += String(crypto.randomInt(0, 10));
    return code;
}

async function getSportsbookCashBalance(cashierId, executor = db) {
    const result = await queryOne(`SELECT COALESCE(SUM(amount), 0) AS balance
        FROM cashier_sportsbook_ledger WHERE cashier_id = $1`, [cashierId], executor);
    return Math.round((Number(result.balance) || 0) * 100) / 100;
}

async function getSportsbookTicket(ticketCode, cashier, executor = db) {
    const code = String(ticketCode || '').trim().replace(/^\*|\*$/g, '');
    if (!/^[0-9]{19}$/.test(code)) return { ticket: null };
    const ticket = await queryOne(`SELECT t.*
        FROM cashier_sportsbook_tickets t
        WHERE t.ticket_code = $1 AND t.cashier_id = $2`, [code, cashier.id], executor);
    if (!ticket) return { ticket: null };
    ticket.selections = await queryAll(`SELECT s.match_id, s.market_key, s.pick_key, s.pick_label, s.odds_value,
            m.home_team_name, m.away_team_name, m.league_code, m.kickoff,
            m.status AS match_status, m.phase AS match_phase, m.home_score, m.away_score,
            r.pick_key AS result_pick_key
        FROM cashier_sportsbook_selections s
        JOIN sport_matches m ON m.id = s.match_id
        LEFT JOIN sport_match_market_results r
          ON r.match_id = s.match_id AND r.market_key = s.market_key
        WHERE s.ticket_id = $1 ORDER BY s.id`, [ticket.id], executor);
    const paperSlip = await queryOne(`SELECT paper_slip_id FROM cashier_sportsbook_paper_slips
        WHERE booked_ticket_id = $1`, [ticket.id], executor);
    if (paperSlip) ticket.paper_slip_id = paperSlip.paper_slip_id;
    return { ticket };
}

async function evaluateSportsbookSelections(ticketId, executor = db) {
    const selections = await queryAll(`SELECT s.pick_key, r.pick_key AS result_pick_key
        FROM cashier_sportsbook_selections s
        LEFT JOIN sport_match_market_results r
          ON r.match_id = s.match_id AND r.market_key = s.market_key
        WHERE s.ticket_id = $1`, [ticketId], executor);
    if (!selections.length) return { status: 'open' };
    if (selections.some(selection =>
        selection.result_pick_key != null && String(selection.result_pick_key) !== String(selection.pick_key))) {
        return { status: 'lost' };
    }
    return selections.every(selection => selection.result_pick_key != null)
        ? { status: 'won' }
        : { status: 'open' };
}

async function updateSportsbookTicketResult(ticket, executor = db) {
    if (ticket.status !== 'paid') {
        const result = await evaluateSportsbookSelections(ticket.id, executor);
        if (ticket.status !== result.status) {
            (await query(`UPDATE cashier_sportsbook_tickets SET status = $1
                WHERE id = $2 AND status != 'paid'`, [result.status, ticket.id], executor));
            ticket.status = result.status;
        }
    }
    await query(`UPDATE cashier_sportsbook_tickets SET verified_at = $1 WHERE id = $2`, [new Date().toISOString(), ticket.id], executor);
    ticket.selections = await queryAll(`SELECT s.match_id, s.market_key, s.pick_key, s.pick_label, s.odds_value,
            m.home_team_name, m.away_team_name, m.league_code, m.kickoff,
            m.status AS match_status, m.phase AS match_phase, m.home_score, m.away_score,
            r.pick_key AS result_pick_key
        FROM cashier_sportsbook_selections s
        JOIN sport_matches m ON m.id = s.match_id
        LEFT JOIN sport_match_market_results r
          ON r.match_id = s.match_id AND r.market_key = s.market_key
        WHERE s.ticket_id = $1 ORDER BY s.id`, [ticket.id], executor);
    return ticket;
}

cashierRouter.use('/redkeno', cashierRedKeno.createCashierRedKenoRouter({
    db,
    getCashierFromRequest
}));
cashierRouter.use('/virtual-football', cashierVirtualFootball.createCashierVirtualFootballRouter({
    db,
    getCashierFromRequest
}));
cashierRouter.use('/bingo', cashierBingo.createCashierBingoRouter({
    db,
    getCashierFromRequest
}));
cashierRouter.use('/spinwin-vr', cashierSpinWinVr.createCashierSpinWinVrRouter({
    db,
    getCashierFromRequest
}));
cashierRouter.use('/racing', cashierRacing.createCashierRacingRouter({
    db,
    getCashierFromRequest
}));

cashierRouter.get('/tickets/check/:ticketCode', async (req, res) => {
    const code = String(req.params.ticketCode || '').trim().toUpperCase();
    const validCode = /^[0-9]{19}$/.test(code) ||
        /^SW-[A-F0-9]{12}$/.test(code) ||
        /^BINGO-[1-9][0-9]*$/.test(code) ||
        /^(DOG|HORSE|CAR)-[A-F0-9]{12}$/.test(code);
    if (!validCode) {
        return res.status(400).json({ success: false, message: 'Enter a valid ticket number.' });
    }

    try {
        let ticket = null;
        if (/^[0-9]{19}$/.test(code)) {
            const sportsbookTicket = (await queryOne(`SELECT id, ticket_code, stake, total_odds,
                    potential_win, payout, status, created_at
                FROM cashier_sportsbook_tickets WHERE ticket_code = $1`, [code]));
            if (sportsbookTicket) {
                const result = sportsbookTicket.status === 'paid'
                    ? { status: 'paid' }
                    : await evaluateSportsbookSelections(sportsbookTicket.id);
                const selections = (await queryAll(`SELECT s.market_key, s.pick_label, s.odds_value,
                        m.home_team_name, m.away_team_name, m.status AS match_status,
                        m.home_score, m.away_score, r.pick_key AS result_pick_key
                    FROM cashier_sportsbook_selections s
                    JOIN sport_matches m ON m.id = s.match_id
                    LEFT JOIN sport_match_market_results r
                      ON r.match_id = s.match_id AND r.market_key = s.market_key
                    WHERE s.ticket_id = $1 ORDER BY s.id`, [sportsbookTicket.id]));
                ticket = {
                    gameName: 'Sportsbook',
                    ticketCode: sportsbookTicket.ticket_code,
                    status: result.status,
                    stake: Number(sportsbookTicket.stake),
                    odds: Number(sportsbookTicket.total_odds),
                    payout: Number(sportsbookTicket.payout),
                    potentialWin: Number(sportsbookTicket.potential_win),
                    issuedAt: sportsbookTicket.created_at,
                    selections
                };
            }
        }

        if (!ticket && /^[0-9]{19}$/.test(code)) {
            const vfTicket = (await queryOne(`SELECT id, ticket_code, round, stake, total_odds,
                    payout, status, created_at
                FROM cashier_virtual_football_tickets WHERE ticket_code = $1`, [code]));
            if (vfTicket) {
                ticket = {
                    gameName: 'Virtual Football',
                    ticketCode: vfTicket.ticket_code,
                    round: Number(vfTicket.round),
                    stake: Number(vfTicket.stake),
                    odds: Number(vfTicket.total_odds),
                    payout: Number(vfTicket.payout),
                    status: vfTicket.status,
                    issuedAt: vfTicket.created_at,
                    selections: (await queryAll(`SELECT league_code AS leagueCode, market_key AS marketKey,
                            pick_label AS label, odds, result
                        FROM cashier_virtual_football_selections
                        WHERE ticket_id = $1 ORDER BY id`, [vfTicket.id]))
                };
            }
        }

        if (!ticket && /^SW-[A-F0-9]{12}$/.test(code)) {
            const spinTicket = (await queryOne(`SELECT ticket_code, round_id, stake, payout,
                    status, winning_number, created_at
                FROM cashier_spinwin_vr_tickets WHERE ticket_code = $1`, [code]));
            if (spinTicket) {
                ticket = {
                    gameName: 'Spin Win',
                    ticketCode: spinTicket.ticket_code,
                    round: spinTicket.round_id == null ? null : Number(spinTicket.round_id),
                    stake: Number(spinTicket.stake),
                    payout: Number(spinTicket.payout),
                    possibleWin: Number(spinTicket.payout),
                    status: spinTicket.status,
                    winningNumber: spinTicket.winning_number,
                    issuedAt: spinTicket.created_at
                };
            }
        }

        const racingMatch = code.match(/^(DOG|HORSE|CAR)-([A-F0-9]{12})$/);
        if (!ticket && racingMatch) {
            const game = racingMatch[1].toLowerCase();
            const racingTicket = (await queryOne(`SELECT game, round, ticket_code, runner_name, odds,
                    stake, payout, status, created_at
                FROM cashier_racing_tickets WHERE game = $1 AND ticket_code = $2`, [game, code]));
            if (racingTicket) {
                ticket = {
                    gameName: `${game[0].toUpperCase()}${game.slice(1)} Racing`,
                    ticketCode: racingTicket.ticket_code,
                    round: Number(racingTicket.round),
                    selection: racingTicket.runner_name,
                    odds: Number(racingTicket.odds),
                    stake: Number(racingTicket.stake),
                    payout: Number(racingTicket.payout),
                    possibleWin: Number((Number(racingTicket.stake) * Number(racingTicket.odds)).toFixed(2)),
                    status: racingTicket.status,
                    issuedAt: racingTicket.created_at
                };
            }
        }

        const bingoMatch = code.match(/^BINGO-([1-9][0-9]*)$/);
        if (!ticket && bingoMatch) {
            const cashier = await getCashierFromRequest(req);
            if (!cashier) return res.status(401).json({ success: false, message: 'Sign in as the issuing cashier to check this Bingo ticket.' });
            const booking = (await queryOne(`SELECT id, round, card_id, stake, winner_rank, payout, created_at
                FROM cashier_bingo_bookings WHERE id = $1 AND cashier_id = $2`, [Number(bingoMatch[1]), cashier.id]));
            if (booking) {
                ticket = {
                    gameName: 'Bingo',
                    ticketCode: code,
                    round: Number(booking.round),
                    card: Number(booking.card_id),
                    stake: Number(booking.stake),
                    payout: Number(booking.payout),
                    status: booking.winner_rank == null ? 'open' : Number(booking.payout) > 0 ? 'won' : 'lost',
                    issuedAt: booking.created_at
                };
            }
        }

        if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, ticket });
    } catch (error) {
        console.error('Could not check public cashier ticket:', error.message);
        return res.status(500).json({ success: false, message: 'Could not check this ticket.' });
    }
});

module.exports = { cashierRouter, getCashierFromRequest, managementRouter };
