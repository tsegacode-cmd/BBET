// Fund API - PostgreSQL
// Handles cause listings, credential confirmation, and wallet transfers into
// the platform Fund pool.
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const crypto = require('crypto');
const getSiteBrandName = require('./site-brand-name');

const router = express.Router();
router.use(cors());
router.use(express.json());

// Split rules when a cause's auto-funding is ON.
// Keep in sync with fund/fund.js
const FUND_WIN_RATE = 0.5;    // Fallback when no per-cause rate is configured
const FUND_STAKE_RATE = 0.1;  // Fallback when no per-cause rate is configured

const MIN_DONATION = 10;

async function settleDeferredMerchantProfits() {
    try {
        const tableResult = await pool.query(`SELECT to_regclass('merchant_wallet_requests') AS table_name`);
        if (!tableResult.rows[0].table_name) return;
        const corepayStore = require('./corepay-store');
        const [walletResult, merchantResult, corepayResult] = await Promise.all([
            corepayStore.settlePendingAgentWalletDepositProfits(),
            corepayStore.settlePendingMerchantProfits(),
            corepayStore.settlePendingCorepayProfits()
        ]);
        if (walletResult.settledCount > 0) {
            console.info(`Recorded ${walletResult.settledCount} previously credited agent-wallet profit payment(s), totaling ${walletResult.settledAmount.toFixed(2)} ETB.`);
        }
        if (merchantResult.settledCount > 0) {
            console.info(`Settled ${merchantResult.settledCount} deferred Merchant ID profit payment(s), totaling ${merchantResult.settledAmount.toFixed(2)} ETB.`);
        }
        if (corepayResult.settledCount > 0) {
            console.info(`Settled ${corepayResult.settledCount} deferred COREPAY profit payment(s), totaling ${corepayResult.settledAmount.toFixed(2)} ETB.`);
        }
    } catch (error) {
        console.error('Could not settle deferred agent profit after fund pool credit:', error.message);
    }
}

// Causes seeded on first boot so the catalogue is never empty
const SEED_CAUSES = [];

// The router waits for this promise before serving requests, so no endpoint can
// observe a partially-created Fund schema.
let fundSchemaInitialization;
router.use(async (req, res, next) => {
    try {
        await fundSchemaInitialization;
        next();
    } catch (error) {
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Fund database unavailable' });
    }
});

async function initTables() {

    const DDL = `
        CREATE TABLE IF NOT EXISTS fund_causes (
            id BIGSERIAL PRIMARY KEY,
            category TEXT NOT NULL,
            icon TEXT,
            name TEXT NOT NULL,
            description TEXT,
            goal REAL NOT NULL DEFAULT 0,
            baseline_raised REAL NOT NULL DEFAULT 0,
            baseline_donors INTEGER NOT NULL DEFAULT 0,
            image TEXT,
            visible INTEGER DEFAULT 1,
            -- The person a donation reaches. Donors can track their current
            -- status and message them directly.
            contact_name TEXT,
            contact_phone TEXT,
            contact_status TEXT DEFAULT 'active',
            contact_note TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS fund_pool (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            balance REAL NOT NULL DEFAULT 0,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS fund_donations (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            user_name TEXT,
            cause_id BIGINT NOT NULL,
            cause_name TEXT,
            category TEXT,
            amount REAL NOT NULL,
            source TEXT NOT NULL DEFAULT 'manual',
            win_amount REAL,
            win_share REAL,
            stake_amount REAL,
            stake_share REAL,
            note TEXT,
            balance_after REAL,
            -- Declared here as well as in the migration below so new schemas
            -- are immediately usable while existing installations are upgraded.
            platform_fee REAL DEFAULT 0,
            causer_amount REAL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS fund_ledger (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT,
            amount REAL NOT NULL,
            pool_balance_after REAL,
            kind TEXT NOT NULL,
            ref_table TEXT,
            ref_id BIGINT,
            note TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS fund_user_settings (
            user_id BIGINT PRIMARY KEY,
            auto_cause_id BIGINT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        -- Chat between a donor and the contact person behind a cause. History
        -- is stored so a message survives a page reload; Socket.IO only pushes
        -- new ones live.
        CREATE TABLE IF NOT EXISTS fund_messages (
            id BIGSERIAL PRIMARY KEY,
            cause_id BIGINT NOT NULL,
            user_id BIGINT,
            sender_name TEXT,
            body TEXT NOT NULL,
            direction TEXT NOT NULL DEFAULT 'to_contact',
            read_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_fund_messages_cause ON fund_messages(cause_id, id);

        -- Person-to-person messages (not tied to a cause). Allows any two users
        -- to message each other directly. Stored so history persists across reloads.
        CREATE TABLE IF NOT EXISTS fund_user_messages (
            id BIGSERIAL PRIMARY KEY,
            from_user_id BIGINT NOT NULL,
            to_user_id BIGINT NOT NULL,
            sender_name TEXT,
            body TEXT NOT NULL,
            read_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_fund_user_messages_users ON fund_user_messages(from_user_id, to_user_id, id);
        CREATE INDEX IF NOT EXISTS idx_fund_user_messages_to ON fund_user_messages(to_user_id, read_at);

        -- Fund posts published by the admin dashboard and consumed by the
        -- client-side fund page. The "method" column controls whether the post
        -- accepts direct donations, gaming auto-funding, or both.
        -- RTP/fee fields: win_rate (0-1), stake_rate (0-1), platform_fee_percent (0-100), platform_fee_target (completed|onair|both)
        CREATE TABLE IF NOT EXISTS fund_posts (
            id BIGSERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            causer TEXT,
            goal REAL NOT NULL DEFAULT 0,
            raised REAL NOT NULL DEFAULT 0,
            donors INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'active',
            method TEXT NOT NULL DEFAULT 'both',
            description TEXT,
            icon TEXT,
            image TEXT,
            win_rate REAL NOT NULL DEFAULT 0.5,
            stake_rate REAL NOT NULL DEFAULT 0.1,
            platform_fee_percent REAL NOT NULL DEFAULT 2,
            platform_fee_target TEXT NOT NULL DEFAULT 'completed',
            source_request_id BIGINT,
            owner_user_id BIGINT,
            owner_username TEXT,
            owner_completed_at TEXT,
            unpublished INTEGER NOT NULL DEFAULT 0,
            unpublished_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_fund_posts_category ON fund_posts(category);
        CREATE INDEX IF NOT EXISTS idx_fund_posts_status ON fund_posts(status);

        -- A causer's claim on the money a finished post collected. Filed by the
        -- player once the post's goal is met, then reviewed by the root admin.
        CREATE TABLE IF NOT EXISTS fund_payout_requests (
            id BIGSERIAL PRIMARY KEY,
            post_id BIGINT NOT NULL,
            user_id BIGINT NOT NULL,
            username TEXT NOT NULL,
            userPhone TEXT DEFAULT '',
            requested_amount REAL NOT NULL,
            direct_amount REAL DEFAULT 0,
            gaming_amount REAL DEFAULT 0,
            platform_fee_total REAL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            admin_note TEXT DEFAULT '',
            approved_amount REAL DEFAULT 0,
            -- How many people the automatic notices reached, kept so the admin
            -- can see afterwards that the fan-out actually went out.
            notified INTEGER DEFAULT 0,
            messages_sent INTEGER DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_payout_post ON fund_payout_requests(post_id);
        CREATE INDEX IF NOT EXISTS idx_payout_status ON fund_payout_requests(status);
        -- Messages a player sends to the root admin about one of their posts.
        CREATE TABLE IF NOT EXISTS fund_admin_messages (
            id BIGSERIAL PRIMARY KEY,
            post_id BIGINT,
            user_id BIGINT NOT NULL,
            username TEXT NOT NULL,
            userPhone TEXT DEFAULT '',
            subject TEXT DEFAULT '',
            body TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'unread',
            admin_note TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_adminmsg_post ON fund_admin_messages(post_id);

        -- Notices for the player, shown in the fund page's Notifications tab.
        -- role is 'causer' for the owner of a post and 'funder' for somebody
        -- who donated to it. Written by the system, never by a player.
        CREATE TABLE IF NOT EXISTS fund_notifications (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            post_id BIGINT,
            cause_id BIGINT,
            cause_name TEXT DEFAULT '',
            role TEXT NOT NULL DEFAULT 'funder',
            message TEXT NOT NULL,
            read INTEGER NOT NULL DEFAULT 0,
            read_at TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_notif_user ON fund_notifications(user_id, read);

        -- Transactions table for recording all financial movements
        CREATE TABLE IF NOT EXISTS transactions (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            username TEXT,
            transaction_type TEXT NOT NULL,
            amount REAL NOT NULL,
            method TEXT,
            reference TEXT,
            balance_before REAL,
            balance_after REAL,
            request_id BIGINT,
            status TEXT DEFAULT 'completed',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        -- A player can auto-fund any number of causes at once, so the
        -- single auto_cause_id above is no longer the source of truth. This
        -- table holds the full set; the old column is kept for compatibility
        -- and mirrored as the most recently toggled cause.
        CREATE TABLE IF NOT EXISTS fund_user_auto_causes (
            user_id BIGINT NOT NULL,
            cause_id BIGINT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, cause_id)
        );

        -- Fund cause requests submitted by users for admin approval
        CREATE TABLE IF NOT EXISTS fund_requests (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            username TEXT NOT NULL,
            userPhone TEXT DEFAULT '',
            firstName TEXT NOT NULL,
            lastName TEXT NOT NULL,
            age INTEGER NOT NULL,
            sex TEXT NOT NULL,
            city TEXT NOT NULL,
            nationality TEXT NOT NULL,
            nationalId TEXT NOT NULL,
            category TEXT NOT NULL,
            reason TEXT NOT NULL,
            idPdfBase64 TEXT NOT NULL,
            photoPdfBase64 TEXT NOT NULL,
            optionalPdfsBase64 TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            adminNote TEXT DEFAULT '',
            approvedAmount REAL DEFAULT 0,
            goalAmount REAL DEFAULT 0,
            gamingAmount REAL DEFAULT 0,
            directAmount REAL DEFAULT 0,
            posted_to_active INTEGER DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            linked_post_id BIGINT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_fund_requests_user ON fund_requests(user_id);
        CREATE INDEX IF NOT EXISTS idx_fund_requests_status ON fund_requests(status);

        INSERT INTO fund_pool (id, balance) VALUES (1, 0) ON CONFLICT DO NOTHING;

        -- Holds the signing secret for chat/receipt tokens so a restart does
        -- not invalidate every token a browser is holding.
        CREATE TABLE IF NOT EXISTS fund_secrets (
            name TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        -- Small key/value store for the switches root controls, currently the
        -- master allow/deny for causer amount requests. A missing key means the
        -- default, which is requests allowed.
        CREATE TABLE IF NOT EXISTS fund_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        -- Requests are allowed unless root has explicitly turned them off, so
        -- upgrading an existing database keeps the button working.
        INSERT INTO fund_settings (key, value) VALUES ('requests_enabled', '1') ON CONFLICT DO NOTHING;
    `;

    try {
        await pool.query(DDL);
        await addMissingColumns();

        const oldSettings = await pool.query(
            `SELECT to_regclass('public.fund_user_settings') AS table_name`
        );
        if (oldSettings.rows[0].table_name) {
            await pool.query(
                `INSERT INTO fund_user_auto_causes (user_id, cause_id)
                 SELECT user_id, auto_cause_id FROM fund_user_settings
                 WHERE auto_cause_id IS NOT NULL ON CONFLICT DO NOTHING`
            );
        }

        await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_fund_causes_name ON fund_causes(name)');
    } catch (error) {
        console.error('⚠️ Fund API could not initialise tables:', error.message);
        throw error;
    }
}

// Add only missing columns; any PostgreSQL migration failure rejects startup.
const WANTED_DONATION_COLUMNS = [
    ['platform_fee', 'REAL DEFAULT 0'],
    ['causer_amount', 'REAL DEFAULT 0']
];

async function ensureColumns(table, wanted) {
    const result = await pool.query(
        `SELECT column_name AS name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [table]
    );
    const have = new Set(result.rows.map(column => column.name));
    const missing = wanted.filter(([name]) => !have.has(name));
    for (const [name, type] of missing) {
        await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${name} ${type}`);
    }
    if (missing.length) {
        console.log(`💰 Fund API: added ${missing.map(([name]) => name).join(', ')} to ${table}`);
    }
}

async function addMissingColumns() {
    const wantedCauses = [
        ['contact_name', 'TEXT'],
        ['contact_phone', 'TEXT'],
        ['contact_status', "TEXT DEFAULT 'active'"],
        ['contact_note', 'TEXT'],
        ['status', "TEXT DEFAULT 'active'"],
        ['user_id', 'INTEGER'],
        ['created_by_request', 'INTEGER'],
        ['request_user_id', 'INTEGER']
    ];

    await ensureColumns('fund_causes', wantedCauses);
    await ensureColumns('fund_donations', WANTED_DONATION_COLUMNS);
    await ensureColumns('fund_requests', WANTED_REQUEST_COLUMNS);
    await ensureColumns('fund_posts', WANTED_POST_COLUMNS);
    await ensureColumns('fund_payout_requests', WANTED_PAYOUT_COLUMNS);
}

// username and userPhone are the identifying pair the request is filed under.
// Both are detected from the signed-in account in the form, and re-checked
// against the users row here so a hand-crafted request cannot claim someone
// else's identity.
//
// goalAmount is the target the requester is asking for. It is only a request:
// the admin-approved figure stays in approvedAmount and is what actually funds.
//
// gamingAmount and directAmount are how the requester wants to receive that
// approved money: gamingAmount is the part routed to the cause as play-funded
// income, directAmount is the part paid straight into the wallet.
// posted_to_active and linked_post_id record that an approved request has
// already been turned into a fund post, so the same request cannot be posted
// twice. The admin dashboard hides the used ones from its dropdown.
const WANTED_REQUEST_COLUMNS = [
    ['goalAmount', 'REAL DEFAULT 0'],
    ['gamingAmount', 'REAL DEFAULT 0'],
    ['directAmount', 'REAL DEFAULT 0'],
    ['userPhone', "TEXT DEFAULT ''"],
    ['posted_to_active', 'INTEGER DEFAULT 0'],
    ['completed', 'INTEGER NOT NULL DEFAULT 0'],
    ['linked_post_id', 'INTEGER']
];

// The fan-out counts, added after the payout table already shipped. Without this
// a database created by the earlier version would keep the old shape.
const WANTED_PAYOUT_COLUMNS = [
    ['notified', 'INTEGER DEFAULT 0'],
    ['messages_sent', 'INTEGER DEFAULT 0']
];

// source_request_id links a post back to the approved request it came from, so
// the same request cannot be posted twice. owner_user_id / owner_username are
// the account the post belongs to (the primary key the admin picks on the
// create-post form).
const WANTED_POST_COLUMNS = [
    ['source_request_id', 'INTEGER'],
    ['owner_user_id', 'INTEGER'],
    ['owner_username', 'TEXT'],
    ['owner_completed_at', 'TEXT'],
    // Set when the admin approves the payout, so the card stops being shown
    // without the post itself being thrown away.
    ['unpublished', 'INTEGER NOT NULL DEFAULT 0'],
    ['unpublished_at', 'TEXT']
];

// Insert any cause that is not already present. Keyed on name, so a restart or
// a partially seeded database never produces duplicate causes.
// Verify legacy plain-text accounts and SHA-256 hashes set by admin tools.
function playerPasswordMatches(storedPassword, suppliedPassword) {
    const stored = String(storedPassword || '');
    const supplied = String(suppliedPassword || '');
    if (/^[a-f0-9]{64}$/i.test(stored)) {
        return crypto.timingSafeEqual(
            crypto.createHash('sha256').update(supplied).digest(),
            Buffer.from(stored, 'hex')
        );
    }
    const storedBytes = Buffer.from(stored);
    const suppliedBytes = Buffer.from(supplied);
    return storedBytes.length === suppliedBytes.length &&
        crypto.timingSafeEqual(storedBytes, suppliedBytes);
}

async function verifyCredentials(username, password) {
    if (!username || !password) {
        return { user: null, errorMessage: 'Username and password are required' };
    }

    const clean = String(username).trim();
    const result = await pool.query(
        'SELECT id, fullname, username, balance, password FROM users WHERE username = $1',
        [clean]
    );
    const user = result.rows[0];
    if (!user || !playerPasswordMatches(user.password, password)) {
        return { user: null, errorMessage: 'Invalid username or password' };
    }
    return { user, errorMessage: null };
}

// A signed token lets the page prove who it is without re-sending the
// password on every chat message or receipt download. The password is only
// ever exchanged once, at the moment of signing in.
const authToken = require('./auth-token');

const TOKEN_TTL = '2h';
const ROOT_FUND_ROLES = new Set(['superroot', 'admin', 'finisher']);
const DEFAULT_FUND_TELEGRAM_URL = 'https://t.me/selamgames_admin';

function isValidFundTelegramUrl(value) {
    if (typeof value !== 'string' || value.length > 512) return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' &&
            ['t.me', 'telegram.me'].includes(url.hostname.toLowerCase()) &&
            !url.username && !url.password &&
            url.pathname.split('/').filter(Boolean).length > 0;
    } catch (error) {
        return false;
    }
}

function requireFundUser(req, res, next) {
    const authorization = req.get('authorization') || req.get('x-auth-token') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();

    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !claims || !Number.isInteger(userId) || userId <= 0 ||
            !['app', 'fund'].includes(claims.scope)) {
            return res.status(401).json({ success: false, message: error || 'Sign in to continue' });
        }

        req.fundUserId = userId;
        next();
    });
}

function requireFundRootAdmin(req, res, next) {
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
        if (error || !claims || claims.scope !== 'root-admin' || !ROOT_FUND_ROLES.has(claims.role)) {
            return res.status(error ? 401 : 403).json({
                success: false,
                message: error || 'You do not have permission to approve Fund payouts'
            });
        }
        next();
    });
}

function issueToken(user, cb) {
    authToken.sign({ uid: user.id, uname: user.username, scope: 'fund' }, TOKEN_TTL, cb);
}

// Identify the caller. Three things are accepted, in order:
//   1. a fund token from /chat/token  (what the page normally holds)
//   2. the sign-in session token      (so a signed-in browser always works,
//                                       even with no password in storage)
//   3. username + password            (the original one-off exchange)
async function resolveUser(payload) {
    const token = payload && payload.token;
    const session = payload && payload.session;

    if (!token && !session) {
        return verifyCredentials(payload && payload.username, payload && payload.password);
    }

    const { claims, error: tokenError } = await new Promise(resolve => {
        authToken.verify(token || session, (claims, error) => resolve({ claims, error }));
    });
    const userId = claims && Number(claims.uid);
    if (tokenError || !Number.isInteger(userId) || userId <= 0 ||
        !['app', 'fund'].includes(claims.scope)) {
        return { user: null, errorMessage: tokenError || 'Your session expired, please sign in again' };
    }

    const result = await pool.query(
        'SELECT id, fullname, username, balance FROM users WHERE id = $1',
        [userId]
    );
    if (!result.rows[0]) return { user: null, errorMessage: 'Account not found' };
    return { user: result.rows[0], errorMessage: null };
}

const RECEIPT_ACCENT = '#B8860B';

function fundMoney(n) {
    return (Number(n) || 0).toFixed(2);
}

// One donation, laid out as a PDF receipt. Built from the stored row so the
// document is a record of what actually happened, not of what the page asked
// for. Direct and gaming donations both use this; only the detail block
// differs.
function buildFundReceiptPdf(d, cb) {
    let receiptBrand;
    try {
        receiptBrand = getSiteBrandName();
    } catch (error) {
        return cb(error);
    }

    let PDFDocument;
    try {
        PDFDocument = require('pdfkit');
    } catch (e) {
        return cb(new Error('pdfkit unavailable'));
    }

    let doc;
    try {
        doc = new PDFDocument({ size: 'A4', margin: 50 });
    } catch (e) {
        return cb(e);
    }

    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => cb(null, Buffer.concat(chunks)));
    doc.on('error', err => cb(err));

    const money = fundMoney(d.amount);
    const isAuto = d.source === 'auto';
    const goal = Number(d.cause_goal) || 0;
    const raised = Number(d.cause_raised) || 0;
    const completed = goal > 0 && raised >= goal;
    const when = d.created_at ? String(d.created_at).replace('T', ' ').slice(0, 19) : '';

    // --- header band ---
    doc.rect(0, 0, doc.page.width, 96).fill('#111827');
    doc.fillColor('#FFD700').font('Helvetica-Bold').fontSize(22)
        .text(receiptBrand, 50, 30);
    doc.fillColor('#9CA3AF').font('Helvetica').fontSize(9)
        .text('FUND DONATION RECEIPT', 50, 58);
    doc.fillColor('#9CA3AF').fontSize(9)
        .text('Receipt #' + d.id, 0, 58, { align: 'right', width: doc.page.width - 50 });

    doc.fillColor('#111827').y = 130;

    // --- title ---
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(20)
        .text(isAuto ? 'Donation by Playing' : 'Direct Donation', 50);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(10).fillColor('#6B7280')
        .text('Thank you. This document confirms a donation to the Fund and is the only format we issue.');
    doc.moveDown(1);

    // --- cause ---
    const left = 50;
    const right = doc.page.width - 50;
    const boxTop = doc.y;
    doc.roundedRect(left, boxTop, right - left, 74, 8)
        .fillAndStroke('#F9FAFB', '#E5E7EB');
    doc.fillColor(RECEIPT_ACCENT).font('Helvetica-Bold').fontSize(13)
        .text(d.cause_name || 'Fund', left + 16, boxTop + 14, { width: right - left - 32 });
    doc.fillColor('#6B7280').font('Helvetica').fontSize(9)
        .text('Category: ' + (d.category || 'general'), left + 16, boxTop + 34);
    if (goal > 0) {
        doc.text('Cause progress: ' + fundMoney(raised) + ' of ' + fundMoney(goal) + ' ETB',
            left + 16, boxTop + 48);
    }
    doc.y = boxTop + 90;

    // --- amount ---
    doc.fillColor('#6B7280').font('Helvetica').fontSize(9)
        .text('AMOUNT DONATED', left);
    doc.moveDown(0.2);
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(30)
        .text(money + ' ETB', left);

    if (completed) {
        doc.moveDown(0.2);
        doc.fillColor('#047857').font('Helvetica-Bold').fontSize(10)
            .text('\u2713  GOAL COMPLETED - this cause has been fully funded', left);
    }
    doc.moveDown(1.2);

    // --- detail rows ---
    const rows = [];
    rows.push(['Receipt number', '#' + d.id]);
    rows.push(['Date', when]);
    rows.push(['Donated by', d.user_name || '']);
    rows.push(['Cause', d.cause_name || '']);
    if (d.contact_name) rows.push(['Handled by', d.contact_name]);
    rows.push(['Source', isAuto ? 'Automatic - funded by playing' : 'Direct donation']);

    if (isAuto) {
        if (d.win_amount) rows.push(['Prize won', fundMoney(d.win_amount) + ' ETB']);
        if (d.win_share) rows.push(['Win contribution', fundMoney(d.win_share) + ' ETB']);
        if (d.stake_amount) rows.push(['Stake played', fundMoney(d.stake_amount) + ' ETB']);
        if (d.stake_share) rows.push(['Stake contribution', fundMoney(d.stake_share) + ' ETB']);
    }
    if (d.note) rows.push(['Note', d.note]);

    const colW = right - left;
    rows.forEach(function(r, i) {
        const y = doc.y;
        if (i % 2 === 0) doc.rect(left, y - 2, colW, 18).fill('#FAFAFA');
        doc.fillColor('#6B7280').font('Helvetica').fontSize(9.5)
            .text(String(r[0]), left + 8, y + 3, { width: colW * 0.42 });
        doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9.5)
            .text(String(r[1]), left + colW * 0.44, y + 3, { width: colW * 0.54 - 8 });
        doc.y = y + 19;
    });

    // --- footer ---
    doc.y = doc.page.height - 120;
    doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#E5E7EB').stroke();
    doc.moveDown(0.8);
    doc.fillColor('#9CA3AF').font('Helvetica').fontSize(8)
        .text(
            'Generated from the Fund ledger of ' + receiptBrand + '. Amounts shown are recorded in the platform database. ' +
            'Keep this file for your records.',
            left, doc.y, { width: colW }
        );

    doc.end();
}

// GET All Causes - totals are the seeded baseline plus the real ledger sum
router.get('/causes', async (req, res) => {
    // A cause is complete when real money reaches its goal, and real money is
    // exactly the direct donations plus the donations made while playing. The
    // seeded baseline_raised is demo data, so it is reported separately and
    // never counted toward the goal.
    //
    // The causer is resolved to a real account so the card can show the unique
    // key. A cause created straight from an approved request carries only
    // request_user_id, so that is the fallback, and owner_username is preferred
    // when it was recorded.
    const sql = `
        SELECT c.id, c.category, c.icon, c.name, c.description, c.goal, c.image, c.visible,
               c.contact_name, c.contact_phone, c.contact_status, c.contact_note,
               c.created_by_request AS source_request_id,
               c.user_id, c.request_user_id,
               COALESCE(owner.username, requser.username) AS owner_username,
               owner.fullname AS owner_fullname,
               COALESCE(SUM(d.amount), 0) AS raised,
               COALESCE(SUM(CASE WHEN d.source = 'manual' THEN d.amount ELSE 0 END), 0) AS raised_direct,
               COALESCE(SUM(CASE WHEN d.source = 'auto' THEN d.amount ELSE 0 END), 0) AS raised_gaming,
               c.baseline_raised AS seeded_raised,
               COUNT(d.id) AS donations,
               COUNT(DISTINCT d.user_id) AS donors
        FROM fund_causes c
        LEFT JOIN fund_donations d ON d.cause_id = c.id
        LEFT JOIN users owner ON owner.id = COALESCE(c.user_id, c.request_user_id)
        LEFT JOIN users requser ON requser.id = c.request_user_id
        WHERE c.visible = 1
        GROUP BY c.id
        ORDER BY c.id`;

    try {
        const { rows } = await pool.query(sql);

        const data = (rows || []).map(function(r) {
            const raised = Number(r.raised) || 0;
            const goal = Number(r.goal) || 0;
            const completed = goal > 0 && raised >= goal;
            return {
                ...r,
                // What the card shows. Falls back through the recorded username
                // to the display name, so a card is never blank when the cause
                // was created before the account was linked.
                owner_username: r.owner_username || r.owner_fullname || '',
                owner_fullname: r.owner_fullname || r.owner_username || '',
                remaining: Math.max(0, Math.round((goal - raised) * 100) / 100),
                percent: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
                completed: completed
            };
        });
        res.json({ success: true, data: data });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET Pool balance and overall totals
router.get('/balance', async (req, res) => {
    try {
        const poolResult = await pool.query('SELECT balance FROM fund_pool WHERE id = 1');
        const row = poolResult.rows[0];
        if (!row) return res.json({ success: false, message: 'Pool unavailable' });
        // Total from the ledger, which is the money record. Summing
        // fund_donations instead lets the two figures drift apart whenever an
        // entry is ever written to one table but not the other.
        const { rows } = await pool.query(
            `SELECT COUNT(*) AS entries, COALESCE(SUM(amount), 0) AS total
             FROM fund_ledger WHERE kind = 'donation'`
        );
        const dRow = rows[0];
        res.json({
            success: true,
            pool_balance: row.balance,
            total_donated: dRow.total,
            donation_count: dRow.entries
        });
    } catch (error) {
        if (!res.headersSent) res.json({ success: false, message: error.message });
    }
});

// POST Verify a player's username + password.
// Used on its own for a balance check and as the gate on every write.
router.post('/verify-credentials', async (req, res) => {
    const { username, password } = req.body || {};

    try {
        const { user, errorMessage: errMsg } = await verifyCredentials(username, password);
        if (!user) {
            return res.status(401).json({ success: false, message: errMsg || 'Invalid username or password' });
        }
        res.json({
            success: true,
            message: 'Verified',
            user: { id: user.id, fullname: user.fullname, username: user.username, balance: user.balance }
        });
    } catch (error) {
        res.status(401).json({ success: false, message: 'Database error' });
    }
});

// POST Donate - confirm, then move the amount from the player wallet to the pool
router.post('/donate', async (req, res) => {
    const { cause_id, amount, note, confirm } = req.body || {};

    if (!confirm) {
        return res.status(400).json({ success: false, message: 'Donation not confirmed' });
    }

    const value = Math.round(parseFloat(amount) * 100) / 100;
    if (!value || value < MIN_DONATION || isNaN(value)) {
        return res.status(400).json({ success: false, message: `Minimum donation is ${MIN_DONATION} ETB` });
    }

    const cid = parseInt(cause_id);
    if (!cid) {
        return res.status(400).json({ success: false, message: 'Invalid cause' });
    }

    let client;
    let transactionStarted = false;
    try {
        const { user, errorMessage } = await resolveUser(req.body || {});
        if (!user) throw Object.assign(new Error(errorMessage || 'Invalid username or password'), { responseStatus: 401 });

        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const userResult = await client.query(
            'SELECT id, fullname, username, balance FROM users WHERE id = $1 FOR UPDATE',
            [user.id]
        );
        const lockedUser = userResult.rows[0];
        if (!lockedUser) throw Object.assign(new Error('Wallet not found'), { responseStatus: 404 });

        const causeResult = await client.query(
            `SELECT id, name, category FROM fund_causes WHERE id = $1 AND visible = 1
             UNION ALL
             SELECT id, title AS name, category FROM fund_posts WHERE id = $1 AND status = 'active'
             LIMIT 1`,
            [cid]
        );
        const cause = causeResult.rows[0];
        if (!cause) throw Object.assign(new Error('Cause not found'), { responseStatus: 404 });
        const postResult = await client.query(
            'SELECT platform_fee_percent, platform_fee_target, goal, raised FROM fund_posts WHERE id = $1 AND status = $2 FOR UPDATE',
            [cid, 'active']
        );
        const post = postResult.rows[0];
        const platformFeePercent = post && post.platform_fee_percent ? post.platform_fee_percent / 100 : 0.02;
        const platformFeeTarget = post && post.platform_fee_target ? post.platform_fee_target : 'completed';
        const goal = post && post.goal ? Number(post.goal) : 0;
        const currentRaised = post && post.raised ? Number(post.raised) : 0;
        const isCompleted = goal > 0 && currentRaised >= goal;
        const applyFee = (platformFeeTarget === 'completed' && isCompleted) ||
            platformFeeTarget === 'onair' || platformFeeTarget === 'both';
        const platformFee = applyFee ? Math.round(value * platformFeePercent * 100) / 100 : 0;
        const causerAmount = value - platformFee;

        const balance = parseFloat(lockedUser.balance) || 0;
        if (balance < value) {
            throw Object.assign(new Error(`Insufficient balance. You have ${balance.toFixed(2)} ETB, need ${value.toFixed(2)} ETB.`), { responseStatus: 400 });
        }
        const newBalance = Math.round((balance - value) * 100) / 100;
        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
        const poolRow = poolResult.rows[0];
        if (!poolRow) throw Object.assign(new Error('Fund pool unavailable'), { responseStatus: 500 });
        const newPool = Math.round(((parseFloat(poolRow.balance) || 0) + value) * 100) / 100;
        const debitResult = await client.query(
            'UPDATE users SET balance = $1 WHERE id = $2 AND balance = $3',
            [newBalance, lockedUser.id, balance]
        );
        if (!debitResult.rowCount) throw Object.assign(new Error('Balance changed, please try again'), { responseStatus: 409 });
        await client.query('UPDATE fund_pool SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [newPool]);

        const donationResult = await client.query(
            `INSERT INTO fund_donations
                (user_id, user_name, cause_id, cause_name, category, amount,
                 source, note, balance_after, platform_fee, causer_amount)
             VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, $8, $9, $10)
             RETURNING id`,
            [lockedUser.id, lockedUser.fullname, cause.id, cause.name, cause.category,
                value, note || '', newBalance, platformFee, causerAmount]
        );
        const donationId = donationResult.rows[0].id;
        if (post) {
            const newRaised = Math.round((currentRaised + causerAmount) * 100) / 100;
            await client.query(
                'UPDATE fund_posts SET raised = $1, donors = donors + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [newRaised, cid]
            );
        } else {
            await client.query(
                `UPDATE fund_causes SET status = CASE
                    WHEN goal > 0 AND
                         COALESCE((SELECT SUM(amount) FROM fund_donations WHERE cause_id = $1), 0) >= goal
                    THEN 'completed' ELSE status END,
                 updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1`,
                [cid]
            );
        }
        await client.query(
            `INSERT INTO fund_ledger
                (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
             VALUES ($1, $2, $3, 'donation', 'fund_donations', $4, $5)`,
            [donationId, value, newPool, donationId,
                `Donation to ${cause.name} by ${lockedUser.fullname} (causer: ${causerAmount.toFixed(2)}, platform fee: ${platformFee.toFixed(2)})`]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        await settleDeferredMerchantProfits();
        res.json({
            success: true,
            message: `Thank you. ${value.toFixed(2)} ETB donated to ${cause.name}. Platform fee: ${platformFee.toFixed(2)} ETB, Causer receives: ${causerAmount.toFixed(2)} ETB.`,
            donation_id: donationId,
            new_balance: newBalance,
            pool_balance: newPool,
            causer_amount: causerAmount,
            platform_fee: platformFee
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Fund donation:', rollbackError.message);
            }
        }
        if (!res.headersSent) res.status(error.responseStatus || 500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

// POST Turn auto-funding on/off for one cause. Any number of causes can be on
// at once: passing a cause_id toggles just that cause and leaves the others
// alone. Omitting cause_id clears every cause for the player.
router.post('/auto-setting', async (req, res) => {
    const { username, password, cause_id, confirm, enabled, user_id } = req.body || {};

    if (!confirm) {
        return res.status(400).json({ success: false, message: 'Auto-funding change not confirmed' });
    }
    try {
        let user;
        if (user_id !== undefined && user_id !== null && user_id !== '') {
            const userId = Number.parseInt(user_id, 10);
            if (!Number.isInteger(userId) || userId <= 0) {
                return res.status(401).json({ success: false, message: 'Signed-in user not found' });
            }
            const result = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
            user = result.rows[0];
            if (!user) return res.status(401).json({ success: false, message: 'Signed-in user not found' });
        } else if (username && password) {
            const credentials = await verifyCredentials(username, password);
            user = credentials.user;
            if (!user) return res.status(401).json({ success: false, message: credentials.errorMessage || 'Invalid username or password' });
        } else {
            return res.status(401).json({ success: false, message: 'Signed-in user or valid credentials required' });
        }

        const uid = user.id;
        const cid = cause_id ? parseInt(cause_id) : null;

        if (!cid) {
            await pool.query('DELETE FROM fund_user_auto_causes WHERE user_id = $1', [uid]);
            await pool.query(
                `INSERT INTO fund_user_settings (user_id, auto_cause_id, updated_at)
                 VALUES ($1, NULL, CURRENT_TIMESTAMP)
                 ON CONFLICT(user_id) DO UPDATE SET auto_cause_id = NULL, updated_at = CURRENT_TIMESTAMP`,
                [uid]
            );
            return res.json({ success: true, auto_cause_id: null, auto_cause_ids: [], message: 'Auto-funding disabled' });
        }

        let cause;
        const causeResult = await pool.query(
            'SELECT id, name FROM fund_causes WHERE id = $1 AND visible = 1',
            [cid]
        );
        cause = causeResult.rows[0];
        if (!cause) {
            const postResult = await pool.query(
                "SELECT id, title AS name FROM fund_posts WHERE id = $1 AND status = 'active'",
                [cid]
            );
            cause = postResult.rows[0];
        }
        if (!cause) return res.status(404).json({ success: false, message: 'Cause not found' });

        const turningOff = enabled === false;
        if (turningOff) {
            await pool.query(
                'DELETE FROM fund_user_auto_causes WHERE user_id = $1 AND cause_id = $2',
                [uid, cid]
            );
        } else {
            await pool.query(
                'INSERT INTO fund_user_auto_causes (user_id, cause_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [uid, cid]
            );
        }
        const { rows } = await pool.query(
            'SELECT cause_id FROM fund_user_auto_causes WHERE user_id = $1 ORDER BY cause_id',
            [uid]
        );
        const ids = rows.map(row => row.cause_id);
        const latest = turningOff ? (ids.length ? ids[ids.length - 1] : null) : cid;
        await pool.query(
            `INSERT INTO fund_user_settings (user_id, auto_cause_id, updated_at)
             VALUES ($1, $2, CURRENT_TIMESTAMP)
             ON CONFLICT(user_id) DO UPDATE SET auto_cause_id = EXCLUDED.auto_cause_id,
                                               updated_at = CURRENT_TIMESTAMP`,
            [uid, latest]
        );
        res.json({
            success: true,
            auto_cause_id: latest,
            auto_cause_ids: ids,
            message: turningOff ? `Auto-funding off for ${cause.name}` : `Auto-funding on for ${cause.name}`
        });
    } catch (error) {
        console.error('Fund auto-setting failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not save setting' });
    }
});

// GET Which cause (if any) a player has auto-funding on
router.get('/auto-setting/:userId', async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;

    if (!uid) {
        return res.json({ success: true, auto_cause_id: null, auto_cause_ids: [] });
    }

    try {
        const { rows } = await pool.query(
            'SELECT cause_id FROM fund_user_auto_causes WHERE user_id = $1 ORDER BY cause_id',
            [uid]
        );
        const ids = rows.map(r => r.cause_id);
        res.json({
            success: true,
            // The newest toggle, kept for older clients
            auto_cause_id: ids.length ? ids[ids.length - 1] : null,
            auto_cause_ids: ids
        });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// Split an amount into n parts that sum back to exactly `amount`.
// Naive division loses or invents cents (100 / 3 = 33.34 x3 = 100.02), so the
// leftover cents are handed out one at a time to the earliest parts.
function splitEvenly(amount, n) {
    const count = Math.max(1, n | 0);
    const cents = Math.round((Number(amount) || 0) * 100);
    const base = Math.floor(cents / count);
    const remainder = cents - base * count;

    const parts = [];
    for (let i = 0; i < count; i++) {
        parts.push((base + (i < remainder ? 1 : 0)) / 100);
    }
    return parts;
}

function scaleMoneyParts(parts, target) {
    const sourceCents = parts.map(amount => Math.max(0, Math.round((Number(amount) || 0) * 100)));
    const sourceTotal = sourceCents.reduce((sum, cents) => sum + cents, 0);
    const targetCents = Math.min(sourceTotal, Math.max(0, Math.floor((Number(target) || 0) * 100 + 1e-8)));
    if (!sourceTotal || !targetCents) return sourceCents.map(() => 0);

    const exactParts = sourceCents.map(cents => cents * targetCents / sourceTotal);
    const scaled = exactParts.map(Math.floor);
    let remainder = targetCents - scaled.reduce((sum, cents) => sum + cents, 0);
    const order = exactParts.map((value, index) => ({ index, fraction: value - scaled[index] }))
        .sort((a, b) => b.fraction - a.fraction);

    for (let i = 0; remainder > 0; i++, remainder--) {
        scaled[order[i % order.length].index]++;
    }
    return scaled.map(cents => cents / 100);
}

// POST Route a game result across every cause the player has auto-funding on.
//
// Each post's configured win share is debited from the player's wallet.
  // The stake share comes from the stake already paid to play, not a second charge.
  //
  // With n causes enabled each share is split equally between them. A win of 200
  // across 5 causes gives 50% = 100, so 20 ETB to each.
  router.post('/route-win', requireFundUser, async (req, res) => {
    const { user_id, win_amount, stake_amount } = req.body || {};

    const uid = parseInt(user_id) || 0;
    const win = Math.max(0, parseFloat(win_amount) || 0);
    const stake = Math.max(0, parseFloat(stake_amount) || 0);

    if (!uid || uid !== req.fundUserId) {
        if (!uid) {
            return res.status(400).json({ success: false, message: 'user_id is required' });
        }
        return res.status(403).json({ success: false, message: 'You can only route auto-funding for your own account' });
    }

    try {
        const causesResult = await pool.query(
            `SELECT CASE WHEN fp.id IS NOT NULL THEN 'post' ELSE 'cause' END AS src,
                    COALESCE(c.id, fp.id) AS id,
                    COALESCE(c.name, fp.title) AS name,
                    COALESCE(c.category, fp.category) AS category,
                    COALESCE(c.goal, fp.goal) AS goal,
                    CASE WHEN fp.id IS NOT NULL THEN COALESCE(fp.raised, 0)
                         ELSE COALESCE(c.baseline_raised, 0)
                              + COALESCE((SELECT SUM(dd.amount) FROM fund_donations dd
                                          WHERE dd.cause_id = c.id), 0)
                    END AS raised,
                    COALESCE(c.user_id, fp.owner_user_id) AS cause_user_id,
                    COALESCE(u.username, fp.causer, fp.owner_username) AS cause_username
             FROM fund_user_auto_causes a
             LEFT JOIN fund_causes c ON c.id = a.cause_id AND c.visible = 1
             LEFT JOIN fund_posts fp ON fp.id = a.cause_id AND fp.status = 'active'
                                     AND COALESCE(fp.unpublished, 0) = 0
             LEFT JOIN users u ON u.id = c.user_id
             WHERE a.user_id = $1 AND (c.id IS NOT NULL OR fp.id IS NOT NULL)
                   AND (fp.id IS NULL OR COALESCE(fp.method, 'both') IN ('gaming', 'both'))
             ORDER BY COALESCE(c.id, fp.id)`,
            [uid]
        );
        const causes = causesResult.rows;
        if (!causes.length) {
            return res.json({ success: true, skipped: true, total_to_cause: 0, splits: [] });
        }

        const postIds = [...new Set(causes.filter(cause => cause.src === 'post').map(cause => cause.id))];
        let posts = [];
        if (postIds.length) {
            const placeholders = postIds.map((_, index) => `$${index + 1}`).join(',');
            const postResult = await pool.query(
                `SELECT id, win_rate, stake_rate, platform_fee_percent, platform_fee_target
                 FROM fund_posts WHERE id IN (${placeholders}) AND status = 'active'`,
                postIds
            );
            posts = postResult.rows;
        }
        const postSettingsMap = {};
        for (const post of posts) {
            postSettingsMap[String(post.id)] = {
                win_rate: Number.isFinite(Number(post.win_rate)) ? Number(post.win_rate) : FUND_WIN_RATE,
                stake_rate: Number.isFinite(Number(post.stake_rate)) ? Number(post.stake_rate) : FUND_STAKE_RATE,
                platform_fee_percent: Number.isFinite(Number(post.platform_fee_percent))
                    ? Number(post.platform_fee_percent) / 100 : 0.02,
                platform_fee_target: post.platform_fee_target || 'completed'
            };
        }

        const causeCalculations = causes.map((cause, index) => {
            const settings = postSettingsMap[String(cause.id)] || {};
            const winRate = Number.isFinite(settings.win_rate) ? settings.win_rate : FUND_WIN_RATE;
            const stakeRate = Number.isFinite(settings.stake_rate) ? settings.stake_rate : FUND_STAKE_RATE;
            const platformFeePercent = Number.isFinite(settings.platform_fee_percent)
                ? settings.platform_fee_percent : 0.02;
            const platformFeeTarget = settings.platform_fee_target || 'completed';
            const winShare = splitEvenly(Math.round(win * winRate * 100) / 100, causes.length)[index];
            const stakeShare = splitEvenly(Math.round(stake * stakeRate * 100) / 100, causes.length)[index];
            const totalShare = Math.round((winShare + stakeShare) * 100) / 100;
            const causeCompleted = Number(cause.goal) > 0 && Number(cause.raised) >= Number(cause.goal);
            const applyFee = (platformFeeTarget === 'completed' && causeCompleted) ||
                platformFeeTarget === 'onair' || platformFeeTarget === 'both';
            const platformFee = applyFee ? Math.round(totalShare * platformFeePercent * 100) / 100 : 0;
            return {
                cause, winRate, stakeRate, platformFeePercent, platformFeeTarget,
                winShare, stakeShare, totalShare, applyFee, platformFee,
                causerAmount: totalShare - platformFee
            };
        });
        const validCalculations = causeCalculations.filter(calc => calc.totalShare > 0);
        const plannedWinShare = validCalculations.reduce((sum, calc) => sum + calc.winShare, 0);
        if (!validCalculations.length) {
            return res.json({ success: true, skipped: true, total_to_cause: 0, splits: [] });
        }

        const client = await pool.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const userResult = await client.query(
                'SELECT fullname, balance FROM users WHERE id = $1 FOR UPDATE',
                [uid]
            );
            const user = userResult.rows[0];
            if (!user) throw Object.assign(new Error('Player not found'), { responseStatus: 404 });

            const balance = Number(user.balance) || 0;
            const walletDebitTarget = Math.min(plannedWinShare, Math.max(0, balance));
            const winShareParts = plannedWinShare > 0
                ? scaleMoneyParts(validCalculations.map(calc => calc.winShare), walletDebitTarget)
                : validCalculations.map(() => 0);
            const finalCalculations = validCalculations.map((calc, index) => {
                const winShare = winShareParts[index];
                const totalShare = Math.round((winShare + calc.stakeShare) * 100) / 100;
                const platformFee = calc.applyFee ? Math.round(totalShare * calc.platformFeePercent * 100) / 100 : 0;
                return { ...calc, winShare, totalShare, platformFee,
                    causerAmount: Math.round((totalShare - platformFee) * 100) / 100 };
            }).filter(calc => calc.totalShare > 0);
            const walletDebit = winShareParts.reduce((sum, amount) => sum + amount, 0);
            const newBalance = Math.round((balance - walletDebit) * 100) / 100;
            if (walletDebit > 0) {
                const debit = await client.query(
                    'UPDATE users SET balance = $1 WHERE id = $2 AND balance = $3',
                    [newBalance, uid, balance]
                );
                if (!debit.rowCount) throw Object.assign(new Error('Balance changed, please try again'), { responseStatus: 409 });
            }

            const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
            if (!poolResult.rows[0]) throw new Error('Fund pool unavailable');
            let poolBalance = Number(poolResult.rows[0].balance) || 0;
            for (const calc of finalCalculations) {
                const scaledAmount = calc.totalShare;
                const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
                const donationResult = await client.query(
                    `INSERT INTO fund_donations
                        (user_id, user_name, cause_id, cause_name, category, amount, source,
                         win_amount, win_share, stake_amount, stake_share, platform_fee, causer_amount, note, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, 'auto', $7, $8, $9, $10, $11, $12, $13, $14)
                     RETURNING id`,
                    [uid, user.fullname, calc.cause.id, calc.cause.name, calc.cause.category,
                        scaledAmount, win, calc.winShare, stake, calc.stakeShare, calc.platformFee, calc.causerAmount,
                        `Auto-funding: ${Math.round(calc.winRate * 100)}% win + ${Math.round(calc.stakeRate * 100)}% stake`, now]
                );
                const donationId = donationResult.rows[0].id;
                poolBalance = Math.round((poolBalance + scaledAmount) * 100) / 100;
                await client.query('UPDATE fund_pool SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = 1', [poolBalance]);
                await client.query(
                    `INSERT INTO fund_ledger
                        (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                     VALUES ($1, $2, $3, 'donation', 'fund_donations', $4, $5)`,
                    [donationId, scaledAmount, poolBalance, donationId,
                        `Auto-donation to ${calc.cause.name} by ${user.fullname}`]
                );
                if (calc.cause.src === 'post') {
                    await client.query(
                        'UPDATE fund_posts SET raised = COALESCE(raised, 0) + $1, donors = COALESCE(donors, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                        [calc.causerAmount, calc.cause.id]
                    );
                } else {
                    await client.query('UPDATE fund_causes SET status = $1 WHERE id = $2 AND goal > 0 AND $3 >= goal',
                        ['completed', calc.cause.id, Number(calc.cause.raised || 0) + scaledAmount]);
                }
            }

            const totalToCause = finalCalculations.reduce((sum, calc) => sum + calc.totalShare, 0);
            const totalPlatformFee = finalCalculations.reduce((sum, calc) => sum + calc.platformFee, 0);
            const totalToCauser = finalCalculations.reduce((sum, calc) => sum + calc.causerAmount, 0);
            const response = {
                success: true,
                win_amount: win,
                win_share: finalCalculations.reduce((sum, calc) => sum + calc.winShare, 0),
                stake_amount: stake,
                stake_share: finalCalculations.reduce((sum, calc) => sum + calc.stakeShare, 0),
                total_to_cause: totalToCause,
                total_platform_fee: totalPlatformFee,
                total_to_causer: totalToCauser,
                wallet_debited: walletDebit,
                new_balance: newBalance,
                kept_by_player: Math.round((win - walletDebit) * 100) / 100,
                cause_count: finalCalculations.length,
                splits: finalCalculations.map(calc => ({
                    cause_id: calc.cause.id,
                    cause_name: calc.cause.name,
                    source: calc.cause.src,
                    amount: calc.totalShare,
                    platform_fee: calc.platformFee,
                    causer_amount: calc.causerAmount
                }))
            };
            await client.query('COMMIT');
            transactionStarted = false;
            await settleDeferredMerchantProfits();
            res.json(response);
        } catch (error) {
            if (transactionStarted) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Fund auto-funding rollback failed:', rollbackError.message);
                }
            }
            if (!res.headersSent) res.status(error.responseStatus || 500).json({ success: false, message: error.message });
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('Fund auto-funding failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    }
});



// GET A player's own donation history.
// ?source=manual shows only direct donations, ?source=auto only the ones made
// by playing. Omitting it returns everything, as before.
router.get('/donations/:userId', requireFundUser, async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;
    const source = (req.query.source || '').toString().trim();

    if (!uid || uid !== req.fundUserId) {
        if (!uid) {
            return res.status(400).json({ success: false, message: 'A valid user is required' });
        }
        return res.status(403).json({ success: false, message: 'You can only view your own donation history' });
    }

    const filterSource = source === 'manual' || source === 'auto';
    const query = await pool.query(
        `SELECT d.id, d.cause_id, d.cause_name, d.category, d.amount, d.source, d.note,
                d.win_amount, d.win_share, d.stake_amount, d.stake_share, d.created_at,
                COALESCE(c.goal, p.goal, 0) AS cause_goal,
                COALESCE((SELECT SUM(dd.amount) FROM fund_donations dd
                          WHERE dd.cause_id = d.cause_id), 0) AS cause_raised
         FROM fund_donations d
         LEFT JOIN fund_causes c ON c.id = d.cause_id AND c.name = d.cause_name
         LEFT JOIN fund_posts p ON p.id = d.cause_id AND p.title = d.cause_name
         WHERE d.user_id = $1 ${filterSource ? 'AND d.source = $2' : ''}
         ORDER BY d.id DESC LIMIT 200`,
        filterSource ? [uid, source] : [uid]
    );
    const data = query.rows.map(r => ({
        ...r,
        cause_completed: Number(r.cause_goal) > 0 && Number(r.cause_raised) >= Number(r.cause_goal)
    }));
    res.json({ success: true, data });
});

// GET the causes whose goal has been reached, with how much this player gave
// to each one. Powers the Completed tab in My Donations.
router.get('/completed', requireFundUser, async (req, res) => {
    const uid = parseInt(req.query.userId) || 0;

    if (!uid || uid !== req.fundUserId) {
        if (!uid) {
            return res.status(400).json({ success: false, message: 'A valid user is required' });
        }
        return res.status(403).json({ success: false, message: 'You can only view your own donation totals' });
    }

    try {
        const { rows } = await pool.query(
        `SELECT c.id AS cause_id, c.name AS cause_name, c.category, c.icon, c.goal,
                COALESCE(t.total, 0) AS raised,
                COALESCE(t.direct, 0) AS raised_direct,
                COALESCE(t.gaming, 0) AS raised_gaming,
                COALESCE(m.mine, 0) AS my_total,
                COALESCE(m.cnt, 0) AS my_count
         FROM fund_causes c
         LEFT JOIN (SELECT cause_id,
                           SUM(amount) total,
                           SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END) direct,
                           SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END) gaming
                    FROM fund_donations GROUP BY cause_id) t
                ON t.cause_id = c.id
         LEFT JOIN (SELECT cause_id, SUM(amount) mine, COUNT(*) cnt FROM fund_donations
                     WHERE user_id = $1 GROUP BY cause_id) m
                ON m.cause_id = c.id
         WHERE c.visible = 1
         ORDER BY raised DESC, c.id ASC`,
        [uid]
        );

            // Completed means the goal was reached by real donations: the direct
            // ones plus the ones made while playing. The seeded baseline never
            // counts, otherwise a fresh catalogue would look already finished.
            const data = (rows || [])
                .filter(r => Number(r.goal) > 0 && Number(r.raised) >= Number(r.goal))
                .map(r => ({
                    cause_id: r.cause_id,
                    cause_name: r.cause_name,
                    category: r.category,
                    icon: r.icon,
                    goal: r.goal,
                    raised: r.raised,
                    raised_direct: r.raised_direct,
                    raised_gaming: r.raised_gaming,
                    my_total: r.my_total,
                    my_count: r.my_count
                }));

        res.json({ success: true, data: data });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// The fund posts a player owns whose amount the admin has approved. Approval
// moves them out of "Earn From Donor" and into Current Complete Cause, so this
// is the other half of that move.
router.get('/completed-posts', async (req, res) => {
    const username = req.query.username;

    if (!username) {
        return res.status(400).json({ success: false, message: 'username is required' });
    }

    try {
        const { rows } = await pool.query(
        `SELECT p.id, p.title, p.category, p.icon, p.image, p.goal,
                COALESCE(t.total, 0) AS raised,
                COALESCE(t.direct, 0) AS raised_direct,
                COALESCE(t.gaming, 0) AS raised_gaming,
                COALESCE(t.fee, 0) AS fee_total,
                COALESCE(t.net, 0) AS causer_net,
                COALESCE(t.donors, 0) AS donors,
                pr.approved_amount, pr.updated_at AS paid_at
         FROM fund_posts p
         JOIN fund_payout_requests pr
              ON pr.post_id = p.id AND pr.status = 'approved'
         LEFT JOIN (SELECT cause_id,
                           SUM(amount) total,
                           SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END) direct,
                           SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END) gaming,
                           SUM(platform_fee) fee,
                           SUM(CASE WHEN COALESCE(causer_amount, 0) > 0 THEN causer_amount ELSE amount END) net,
                           COUNT(DISTINCT user_id) donors
                    FROM fund_donations GROUP BY cause_id) t
              ON t.cause_id = p.id
         WHERE p.owner_username = $1 OR p.causer = $2
         ORDER BY pr.updated_at DESC`,
        [String(username), String(username)]
        );
            const data = (rows || []).map(r => ({
                post_id: r.id,
                cause_id: null,
                kind: 'post',
                cause_name: r.title,
                title: r.title,
                category: r.category,
                icon: r.icon,
                image: r.image,
                goal: r.goal,
                raised: r.raised,
                raised_direct: r.raised_direct,
                raised_gaming: r.raised_gaming,
                platform_fee_total: r.fee_total,
                causer_net: r.causer_net,
                donors: r.donors,
                my_total: r.approved_amount,
                approved_amount: r.approved_amount,
                paid_at: r.paid_at,
                my_count: r.donors
            }));

            res.json({ success: true, data: data });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET a PDF receipt for one donation. Receipts are only ever produced here, so
// the numbers on the document always come straight from the ledger and cannot
// be edited by the browser.
router.get('/receipt/:donationId', async (req, res) => {
    const did = parseInt(req.params.donationId) || 0;

    if (!did) {
        return res.status(400).json({ success: false, message: 'Receipt id is required' });
    }

    // The token travels in a query parameter so the browser can download the
    // file directly with a plain link and still be identified.
    const token = req.query.token || req.get('x-fund-token') || '';
    const session = req.query.session || req.get('x-fund-session') || '';
    try {
        const { user, errorMessage: errMsg } = await resolveUser({
            token, session, username: req.query.username, password: req.query.password
        });
        if (!user) {
            return res.status(401).json({ success: false, message: errMsg || 'Not signed in' });
        }

        const donationResult = await pool.query(
            `SELECT d.*, COALESCE(c.goal, p.goal, 0) AS cause_goal,
                    COALESCE(c.contact_name, p.causer, '') AS contact_name,
                    c.contact_phone,
                    COALESCE((SELECT SUM(dd.amount) FROM fund_donations dd
                              WHERE dd.cause_id = d.cause_id), 0) AS cause_raised
             FROM fund_donations d
             LEFT JOIN fund_causes c ON c.id = d.cause_id AND c.name = d.cause_name
             LEFT JOIN fund_posts p ON p.id = d.cause_id AND p.title = d.cause_name
             WHERE d.id = $1`,
            [did]
        );
        const d = donationResult.rows[0];
        if (!d) return res.status(404).json({ success: false, message: 'Receipt not found' });
                // A receipt is personal: nobody may download somebody else's.
                if (Number(d.user_id) !== Number(user.id)) {
                    return res.status(403).json({ success: false, message: 'This receipt belongs to another account' });
                }

                buildFundReceiptPdf(d, function(err, buf) {
                    if (err) {
                        return res.status(500).json({ success: false, message: 'Could not build the receipt' });
                    }
                    const name = 'fund-receipt-' + d.id + '.pdf';
                    res.setHeader('Content-Type', 'application/pdf');
                    const disposition = String(req.query.view || '') === '1' ? 'inline' : 'attachment';
                    res.setHeader('Content-Disposition', disposition + '; filename="' + name + '"');
                    res.setHeader('Content-Length', buf.length);
                    res.end(buf);
                });
    } catch (error) {
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    }
});

// ========================================
// FUND DASHBOARD STATS (admin)
// ========================================

// GET /dashboard/stats - Overall fund statistics with source breakdown
router.get('/dashboard/stats', async (req, res) => {
    // Get pool balance
    try {
        const poolResult = await pool.query('SELECT balance FROM fund_pool WHERE id = 1');
        const fundPool = poolResult.rows[0];
        if (!fundPool) return res.json({ success: false, message: 'Pool unavailable' });

        // Get donation totals by source
        const donationResult = await pool.query(
            `SELECT 
                COALESCE(SUM(amount), 0) AS total_donated,
                COALESCE(SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END), 0) AS donated_direct,
                COALESCE(SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END), 0) AS donated_gaming,
                COUNT(*) AS donation_count,
                COUNT(DISTINCT user_id) AS unique_donors
             FROM fund_donations`
        );
        const dRow = donationResult.rows[0];

                // Get pending requests total
        const pendingResult = await pool.query(
            `SELECT COALESCE(SUM(approvedAmount), 0) AS pending_total
             FROM fund_requests WHERE status = 'approved' AND completed = 0`
        );
        const pRow = pendingResult.rows[0];

        res.json({
            success: true,
            pool_balance: fundPool.balance,
            total_donated: dRow.total_donated || 0,
            donated_direct: dRow.donated_direct || 0,
            donated_gaming: dRow.donated_gaming || 0,
            donation_count: dRow.donation_count || 0,
            unique_donors: dRow.unique_donors || 0,
            pending_total: pRow.pending_total || 0
        });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET /dashboard/causer-balances - Aggregated balances per causer
// Optional ?status=active|completed and ?causer=<username> filters.
router.get('/dashboard/causer-balances', async (req, res) => {
    const statusFilter = req.query.status || null;
    const causerFilter = req.query.causer || null;

    // Get all fund posts with causer info, joined with fund_causes for approval status
    let sql = `
        SELECT 
            fp.id AS post_id,
            fp.causer,
            fp.title,
            fp.category,
            fp.goal,
            fp.raised,
            fp.donors,
            fp.status,
            fp.method,
            fp.created_at,
            u.id AS user_id,
            u.fullname,
            u.username,
            u.balance AS user_balance
        FROM fund_posts fp
        LEFT JOIN users u ON u.username = fp.causer
    `;
    const params = [];
    const clauses = [];
    if (statusFilter) {
        params.push(statusFilter);
        clauses.push(`fp.status = $${params.length}`);
    }
    if (causerFilter) {
        params.push(causerFilter);
        clauses.push(`fp.causer = $${params.length}`);
    }
    if (clauses.length) sql += ' WHERE ' + clauses.join(' AND ');
    sql += ' ORDER BY fp.raised DESC';

    try {
        const postResult = await pool.query(sql, params);
        const posts = postResult.rows;

        // Get donation totals per causer
        const causerNames = [...new Set(posts.map(p => p.causer).filter(Boolean))];
        
        if (!causerNames.length) {
            return res.json({ success: true, data: [] });
        }

        const donationSql = `
            SELECT 
                fp.causer,
                COALESCE(SUM(CASE WHEN d.source = 'manual' THEN d.amount ELSE 0 END), 0) AS donated_direct,
                COALESCE(SUM(CASE WHEN d.source = 'auto' THEN d.amount ELSE 0 END), 0) AS donated_gaming,
                COALESCE(SUM(d.amount), 0) AS donated_total,
                COUNT(d.id) AS donation_count,
                COUNT(DISTINCT d.user_id) AS unique_donors
            FROM fund_donations d
            JOIN fund_posts fp ON fp.id = d.cause_id
            WHERE fp.causer = ANY($1::text[])
            GROUP BY fp.causer
        `;

        const donationResult = await pool.query(donationSql, [causerNames]);
        const donations = donationResult.rows;

            const donationMap = new Map(donations.map(d => [d.causer, d]));

            const data = posts.map(post => {
                const d = donationMap.get(post.causer) || {
                    donated_direct: 0,
                    donated_gaming: 0,
                    donated_total: 0,
                    donation_count: 0,
                    unique_donors: 0
                };
                return {
                    causerId: post.user_id || 0,
                    name: post.title,
                    username: post.causer || 'Unknown',
                    fullname: post.fullname || post.causer || 'Unknown',
                    totalFunded: post.raised || 0,
                    goal: post.goal || 0,
                    donated: d.donated_total,
                    donatedDirect: d.donated_direct,
                    donatedGaming: d.donated_gaming,
                    donationCount: d.donation_count,
                    uniqueDonors: d.unique_donors,
                    completedBalance: post.user_balance || 0,
                    status: post.status,
                    postId: post.post_id
                };
            });

            res.json({ success: true, data });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET /dashboard/donor-history - All donations with period filter
router.get('/dashboard/donor-history', async (req, res) => {
    const { period = 'day', causer } = req.query;

    // Build date filter based on period
    let dateFilter = '';
    
    if (period === 'day') {
        dateFilter = "AND CAST(d.created_at AS DATE) = CURRENT_DATE";
    } else if (period === 'week') {
        dateFilter = "AND CAST(d.created_at AS DATE) >= CURRENT_DATE";
    } else if (period === 'month') {
        dateFilter = "AND CAST(d.created_at AS DATE) >= CURRENT_DATE";
    } else if (period === 'year') {
        dateFilter = "AND CAST(d.created_at AS DATE) >= CURRENT_DATE";
    }

    let causerFilter = '';
    const params = [];
    if (causer) {
        params.push(causer);
        causerFilter = `AND fp.causer = $${params.length}`;
    }

    const sql = `
        SELECT 
            d.id,
            d.user_id,
            d.user_name,
            d.cause_id,
            d.cause_name,
            d.category,
            d.amount,
            d.source,
            d.note,
            d.created_at,
            fp.causer
        FROM fund_donations d
        JOIN fund_posts fp ON fp.id = d.cause_id
        WHERE 1=1 ${dateFilter} ${causerFilter}
        ORDER BY d.created_at DESC
        LIMIT 500
    `;

    try {
        const { rows } = await pool.query(sql, params);
        const data = (rows || []).map(r => ({
            id: r.id,
            userId: r.user_id,
            userName: r.user_name,
            causeId: r.cause_id,
            causeName: r.cause_name,
            category: r.category,
            amount: Number(r.amount) || 0,
            source: r.source,
            note: r.note,
            createdAt: r.created_at,
            causer: r.causer
        }));

        // Calculate summary stats
        const total = data.reduce((sum, d) => sum + d.amount, 0);
        const direct = data.filter(d => d.source === 'manual').reduce((sum, d) => sum + d.amount, 0);
        const gaming = data.filter(d => d.source === 'auto').reduce((sum, d) => sum + d.amount, 0);
        const activeToday = [...new Set(data.filter(d => d.source === 'manual').map(d => d.userId))].length;
        const avgDonation = data.length ? Math.round(total / data.length) : 0;

        res.json({
            success: true,
            data,
            summary: {
                total,
                direct,
                gaming,
                count: data.length,
                activeToday,
                avgDonation
            }
        });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// ===== FUND POSTS CRUD (admin-managed) =====
// Posts are written by the dashboard and read by the client fund page.

// GET /posts - list fund posts, optionally filtered by category or status
router.get('/posts', async (req, res) => {
    const { category, status, owner_username, owner_user_id, includeUnpublished } = req.query || {};

    let sql = 'SELECT * FROM fund_posts';
    const params = [];
    const clauses = [];

    // A post whose payout the admin approved is unpublished automatically, so
    // it leaves the cause cards without its history being destroyed. The admin
    // can still ask for it explicitly.
    if (includeUnpublished !== '1' && includeUnpublished !== 'true') {
        clauses.push('(unpublished IS NULL OR unpublished = 0)');
    }

    if (category && category !== 'all') {
        params.push(category);
        clauses.push(`category = $${params.length}`);
    }
    if (status) {
        params.push(status);
        clauses.push(`status = $${params.length}`);
    }

    // Owner scoping. The profile popup's Cause Fund Cards list only wants the
    // signed-in player's own posts, keyed on the username the create-post form
    // records as the primary key. causer is matched too so posts created
    // before owner_username existed still show up for their author.
    if (owner_user_id) {
        params.push(parseInt(owner_user_id), String(owner_user_id));
        clauses.push(`(owner_user_id = $${params.length - 1} OR causer = $${params.length})`);
    } else if (owner_username) {
        params.push(String(owner_username), String(owner_username));
        clauses.push(`(owner_username = $${params.length - 1} OR causer = $${params.length})`);
    }

    if (clauses.length) sql += ' WHERE ' + clauses.join(' AND ');
    sql += ' ORDER BY id DESC';

    try {
        const postsResult = await pool.query(sql, params);
        const rows = postsResult.rows;

        // A post's own raised/donors columns are never maintained, so the real
        // totals come from the donation ledger. Donations to a post carry the
        // post's id in cause_id, which is how the fund page donates to posts.
        if (!rows.length) {
            return res.json({ success: true, posts: [] });
        }

        const ids = rows.map(r => r.id);
        const aggregatesResult = await pool.query(
            `SELECT cause_id,
                    COALESCE(SUM(amount), 0) AS raised,
                    COALESCE(SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END), 0) AS raised_direct,
                    COALESCE(SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END), 0) AS raised_gaming,
                    COALESCE(SUM(platform_fee), 0) AS fee_total,
                    COALESCE(SUM(CASE WHEN COALESCE(causer_amount, 0) > 0 THEN causer_amount ELSE amount END), 0) AS causer_net,
                    COUNT(*) AS donations,
                    COUNT(DISTINCT user_id) AS donors,
                    MAX(created_at) AS last_donation_at
             FROM fund_donations WHERE cause_id = ANY($1::bigint[]) GROUP BY cause_id`,
            [ids]
        );
        const agg = aggregatesResult.rows;

                const byCause = new Map((agg || []).map(a => [String(a.cause_id), a]));

                // The card needs to know whether a claim is already in flight or
                // already paid, both to show the right status and to stop the
                // Request Amount button being offered a second time.
                const claimsResult = await pool.query(
                    `SELECT id, post_id, status, requested_amount, approved_amount
                     FROM fund_payout_requests WHERE post_id = ANY($1::bigint[])
                     ORDER BY id ASC`,
                    [ids]
                );
                const claims = claimsResult.rows;

                        // Keep the newest claim per post, matching the popup.
                        const latestClaim = new Map();
                        (claims || []).forEach(cl => latestClaim.set(String(cl.post_id), cl));

                        const posts = rows.map(r => {
                            const a = byCause.get(String(r.id)) || {};
                            const raised = Number(a.raised) || 0;
                            const goal = Number(r.goal) || 0;
                            // "Goal met" gates the Request Amount button on the card.
                            const goalMet = goal > 0 && raised >= goal;
                            return {
                                ...r,
                                raised: raised,
                                raised_direct: Number(a.raised_direct) || 0,
                                raised_gaming: Number(a.raised_gaming) || 0,
                                platform_fee_total: Number(a.fee_total) || 0,
                                causer_net: Number(a.causer_net) || 0,
                                donations: Number(a.donations) || 0,
                                donors: Number(a.donors) || 0,
                                last_donation_at: a.last_donation_at || null,
                                percent: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
                                remaining: Math.max(0, Math.round((goal - raised) * 100) / 100),
                                goal_met: goalMet,
                                payout_request: latestClaim.get(String(r.id)) || null
                            };
                        });

                res.json({ success: true, posts });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message, posts: [] });
    }
});

// GET /donors?username=...&scope=all|direct|gaming&search=&min=&sort=
// Everyone who gave to the posts this player owns, so the Earn From Donor tab
// can break the donors down and offer a way to message each of them.
router.get('/donors', async (req, res) => {
    const { username, scope = 'all', search, min, sort } = req.query || {};

    if (!username) {
        return res.status(400).json({ success: false, message: 'username is required' });
    }

    const who = String(username);
    const where = ['(p.owner_username = $1 OR p.causer = $2)', 'd.user_id IS NOT NULL'];
    const params = [who, who];

    // The owner never appears in their own donor list, otherwise they would be
    // thanked for donating to their own cause.
    try {
        const ownerResult = await pool.query('SELECT id FROM users WHERE username = $1', [who]);
        const owner = ownerResult.rows[0];
        if (owner) {
            where.push('d.user_id <> $3');
            params.push(owner.id);
        }

        const sql =
            `SELECT d.user_id,
                    COALESCE(MAX(d.user_name), '') AS user_name,
                    u.fullname,
                    u.username AS account_username,
                    COUNT(*) AS donations,
                    COALESCE(SUM(d.amount), 0) AS total,
                    COALESCE(SUM(CASE WHEN d.source = 'manual' THEN d.amount ELSE 0 END), 0) AS direct_total,
                    COALESCE(SUM(CASE WHEN d.source = 'auto' THEN d.amount ELSE 0 END), 0) AS gaming_total,
                    MAX(d.created_at) AS last_donation_at,
                    MIN(d.created_at) AS first_donation_at,
                    COUNT(DISTINCT d.cause_id) AS posts_supported
             FROM fund_donations d
             JOIN fund_posts p ON p.id = d.cause_id
             LEFT JOIN users u ON u.id = d.user_id
             WHERE ${where.join(' AND ')}
             GROUP BY d.user_id`;

        const donationResult = await pool.query(sql, params);
        const rows = donationResult.rows;

            let list = (rows || []).map(r => ({
                user_id: r.user_id,
                name: r.fullname || r.user_name || r.account_username || ('User ' + r.user_id),
                username: r.account_username || r.user_name || '',
                donations: Number(r.donations) || 0,
                // The scoped total is what the selected list is about; the
                // breakdown stays intact so a donor can appear in more than one.
                total: Number(r.total) || 0,
                direct_total: Number(r.direct_total) || 0,
                gaming_total: Number(r.gaming_total) || 0,
                posts_supported: Number(r.posts_supported) || 0,
                first_donation_at: r.first_donation_at || null,
                last_donation_at: r.last_donation_at || null
            }));

            if (scope === 'direct') {
                list = list.filter(r => r.direct_total > 0)
                    .map(r => Object.assign({}, r, { total: r.direct_total }));
            } else if (scope === 'gaming') {
                list = list.filter(r => r.gaming_total > 0)
                    .map(r => Object.assign({}, r, { total: r.gaming_total }));
            }

            // Counted before search and filtering, so the sub-tab badges keep
            // showing how many donors exist in each scope.
            const scopeCounts = {
                all: (rows || []).length,
                direct: (rows || []).filter(r => Number(r.direct_total) > 0).length,
                gaming: (rows || []).filter(r => Number(r.gaming_total) > 0).length
            };

            const needle = String(search || '').trim().toLowerCase();
            if (needle) {
                list = list.filter(r =>
                    (r.name || '').toLowerCase().indexOf(needle) !== -1 ||
                    (r.username || '').toLowerCase().indexOf(needle) !== -1);
            }

            const floor = parseFloat(min);
            if (isFinite(floor) && floor > 0) list = list.filter(r => r.total >= floor);

            if (sort === 'last') {
                list.sort((a, b) => String(b.last_donation_at || '').localeCompare(String(a.last_donation_at || '')));
            } else if (sort === 'count') {
                list.sort((a, b) => b.donations - a.donations || b.total - a.total);
            } else {
                list.sort((a, b) => b.total - a.total);
            }

            const totals = list.reduce((acc, r) => {
                acc.total += r.total;
                acc.direct += r.direct_total;
                acc.gaming += r.gaming_total;
                acc.donations += r.donations;
                return acc;
            }, { total: 0, direct: 0, gaming: 0, donations: 0 });

            const money2 = n => Math.round(n * 100) / 100;
            res.json({
                success: true,
                scope: scope,
                donors: list,
                count: list.length,
                totals: {
                    total: money2(totals.total),
                    direct: money2(totals.direct),
                    gaming: money2(totals.gaming),
                    donations: totals.donations
                },
                counts: scopeCounts
            });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /earnings?username=...
// The "Earn From Donor" list: what the signed-in player has collected on the
// posts they own, split into the direct and gaming portions, after the
// platform fee the post was configured with.
router.get('/earnings', async (req, res) => {
    const { username } = req.query || {};

    if (!username) {
        return res.status(400).json({ success: false, message: 'username is required' });
    }

    try {
        const postResult = await pool.query(
        `SELECT * FROM fund_posts WHERE owner_username = $1 OR causer = $2 ORDER BY id DESC`,
        [String(username), String(username)],
        );
        const posts = postResult.rows;
            if (!posts.length) {
                return res.json({ success: true, earnings: [], totals: { raised: 0, direct: 0, gaming: 0, fees: 0, net: 0 } });
            }

            const ids = posts.map(p => p.id);
            const aggregateResult = await pool.query(
                `SELECT cause_id,
                        COALESCE(SUM(amount), 0) AS raised,
                        COALESCE(SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END), 0) AS raised_direct,
                        COALESCE(SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END), 0) AS raised_gaming,
                        COALESCE(SUM(platform_fee), 0) AS fee_total,
                        COALESCE(SUM(CASE WHEN COALESCE(causer_amount, 0) > 0 THEN causer_amount ELSE amount END), 0) AS causer_net,
                        COUNT(DISTINCT user_id) AS donors,
                        MAX(created_at) AS last_donation_at
                 FROM fund_donations WHERE cause_id = ANY($1::bigint[]) GROUP BY cause_id`,
                [ids]
            );
            const agg = aggregateResult.rows;

            const payoutResult = await pool.query(
                `SELECT post_id, status, requested_amount, approved_amount
                 FROM fund_payout_requests WHERE post_id = ANY($1::bigint[]) ORDER BY id DESC`,
                [ids]
            );
            const payouts = payoutResult.rows;

                        const aggBy = new Map((agg || []).map(a => [String(a.cause_id), a]));
                        const payBy = new Map();
                        (payouts || []).forEach(p => {
                            // Keep the most recent claim per post.
                            if (!payBy.has(String(p.post_id))) payBy.set(String(p.post_id), p);
                        });

                        // An approved claim has already been paid into the wallet,
                        // so that post has left Earn From Donor for good and is
                        // served by /completed instead. Rejected and pending
                        // claims stay put, because the causer can retry those.
                        const open = posts.filter(p => {
                            const pay = payBy.get(String(p.id));
                            return !(pay && pay.status === 'approved');
                        });

                        let tRaised = 0, tDirect = 0, tGaming = 0, tFees = 0, tNet = 0;
                        const earnings = open.map(p => {
                            const a = aggBy.get(String(p.id)) || {};
                            const raised = Number(a.raised) || 0;
                            const direct = Number(a.raised_direct) || 0;
                            const gaming = Number(a.raised_gaming) || 0;
                            const fees = Number(a.fee_total) || 0;
                            const net = Number(a.causer_net) || 0;
                            tRaised += raised; tDirect += direct; tGaming += gaming; tFees += fees; tNet += net;

                            const goal = Number(p.goal) || 0;
                            const payout = payBy.get(String(p.id)) || null;

                            return {
                                post_id: p.id,
                                title: p.title,
                                category: p.category,
                                image: p.image,
                                icon: p.icon,
                                status: p.status,
                                goal: goal,
                                raised: raised,
                                raised_direct: direct,
                                raised_gaming: gaming,
                                platform_fee_total: fees,
                                platform_fee_percent: Number(p.platform_fee_percent) || 0,
                                win_rate: Number(p.win_rate) || 0,
                                stake_rate: Number(p.stake_rate) || 0,
                                causer_net: net,
                                donors: Number(a.donors) || 0,
                                last_donation_at: a.last_donation_at || null,
                                percent: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
                                goal_met: goal > 0 && raised >= goal,
                                owner_completed_at: p.owner_completed_at || null,
                                payout_request: payout,
                                // Once approved the money has been paid out, so the
                                // post belongs in the Completed list, not Earn.
                                settled: !!(payout && payout.status === 'approved')
                            };
                        });

                        const r2 = n => Math.round(n * 100) / 100;
            res.json({
                            success: true,
                            earnings: earnings,
                            totals: { raised: r2(tRaised), direct: r2(tDirect), gaming: r2(tGaming), fees: r2(tFees), net: r2(tNet) }
                        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /payout-requests?status=pending|approved|rejected|all
// Root admin: the "Need Approve Amount" list.
router.get('/payout-requests', requireFundRootAdmin, async (req, res) => {
    const { status } = req.query || {};

    let sql = `SELECT r.*, p.title AS post_title, p.category AS post_category, p.image AS post_image, p.goal AS post_goal,
                      (SELECT COALESCE(SUM(CASE WHEN COALESCE(d.causer_amount, 0) > 0 THEN d.causer_amount ELSE d.amount END), 0)
                       FROM fund_donations d WHERE d.cause_id = r.post_id) AS post_net,
                      (SELECT COALESCE(SUM(d.amount), 0)
                       FROM fund_donations d WHERE d.cause_id = r.post_id) AS post_raised
               FROM fund_payout_requests r
               LEFT JOIN fund_posts p ON p.id = r.post_id`;
    const params = [];
    if (status && status !== 'all') {
        params.push(status);
        sql += ` WHERE r.status = $${params.length}`;
    }
    sql += " ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.updated_at DESC, r.id DESC";

    try {
        const { rows } = await pool.query(sql, params);
        res.json({ success: true, requests: rows || [], counts: {
            pending: (rows || []).filter(r => r.status === 'pending').length,
            approved: (rows || []).filter(r => r.status === 'approved').length
        } });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// What the system writes once an amount request is approved:
//   * the owner is told the money reached their wallet
//   * everybody who donated to that post gets a thank-you
// Both go out as a bell notification and as a message in the fund page's
// Messages tab, because the two tabs are read in different places.
async function insertNotification(row) {
    const result = await pool.query(
        `INSERT INTO fund_notifications (user_id, post_id, cause_id, cause_name, role, message, read, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 0, CURRENT_TIMESTAMP) RETURNING id`,
        [row.user_id, row.post_id, row.post_id, row.cause_name, row.role, row.message]
    );
    return result.rows[0].id;
}

async function insertSystemMessage(fromId, toId, senderName, body) {
    const result = await pool.query(
        `INSERT INTO fund_user_messages (from_user_id, to_user_id, sender_name, body, created_at)
         VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP) RETURNING id`,
        [fromId, toId, senderName, body]
    );
    return result.rows[0].id;
}

async function announcePayoutApproved(info) {
    const { postId, causerId, causerName, amount } = info;
    const money = n => (Number(n) || 0).toFixed(2);
    const counts = { notified: 0, messages: 0 };

    // The title is read here because the claim row does not carry it.
    let postTitle = 'Fund post #' + postId;
    try {
        const titleResult = await pool.query('SELECT title FROM fund_posts WHERE id = $1', [postId]);
        postTitle = titleResult.rows[0] && titleResult.rows[0].title || postTitle;
    } catch (error) {
        console.error('❌ [PAYOUT APPROVE] could not read post title:', error.message);
    }

    // Everybody who gave to this post, once each. The owner is left out:
    // they should not be thanked for donating to their own cause.
    let donors = [];
    try {
        const donorResult = await pool.query(
            `SELECT DISTINCT user_id FROM fund_donations
             WHERE cause_id = $1 AND user_id IS NOT NULL AND user_id <> $2`,
            [postId, causerId]
        );
        donors = donorResult.rows;
    } catch (error) {
        console.error('❌ [PAYOUT APPROVE] could not read donors:', error.message);
        return counts;
    }

    const ownerNotification = '✅ Your amount request was approved. ' + money(amount) +
        ' ETB has been paid into your Cashier wallet for "' + postTitle + '". The cause is now complete.';
    try {
        await insertNotification({
            user_id: causerId, post_id: postId, cause_name: postTitle,
            role: 'causer', message: ownerNotification
        });
        counts.notified++;
    } catch (error) {
        console.error('❌ [PAYOUT APPROVE] owner notification failed:', error.message);
    }
    try {
        await insertSystemMessage(causerId, causerId, 'Selam Games', ownerNotification);
        counts.messages++;
    } catch (error) {
        console.error('❌ [PAYOUT APPROVE] owner message failed:', error.message);
    }

    if (fundIO && causerId) {
        fundIO.to('fund:user:' + causerId).emit('fundNotification', {
            user_id: causerId, post_id: postId, cause_id: postId,
            cause_name: postTitle, role: 'causer', message: ownerNotification
        });
    }

    const thankYou = '🙏 Thank you for your support. Your donation to "' + postTitle +
        '" reached its goal and has been completed. Because of people like you, this cause is finished.';
    for (const donor of donors) {
        const donorId = donor.user_id;
        try {
            await insertNotification({
                user_id: donorId, post_id: postId, cause_name: postTitle,
                role: 'funder', message: thankYou
            });
            counts.notified++;
        } catch (error) {
            console.error('❌ [PAYOUT APPROVE] donor notification failed:', error.message);
        }
        try {
            await insertSystemMessage(causerId, donorId, postTitle, thankYou);
            counts.messages++;
        } catch (error) {
            console.error('❌ [PAYOUT APPROVE] donor message failed:', error.message);
        }
        if (fundIO) {
            fundIO.to('fund:user:' + donorId).emit('fundNotification', {
                user_id: donorId, post_id: postId, cause_id: postId,
                cause_name: postTitle, role: 'funder', message: thankYou
            });
        }
    }
    return counts;
}

// GET /notifications/:userId
// The fund page's Notifications tab. Read 1 asks for unread only.
router.get('/notifications/:userId', async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;
    if (!uid) {
        return res.status(400).json({ success: false, message: 'userId is required' });
    }

    const onlyUnread = String(req.query.unread || '') === '1';
    const sql = `SELECT id, user_id, post_id, cause_id, cause_name, role, message, read, read_at, created_at
                 FROM fund_notifications WHERE user_id = $1${onlyUnread ? ' AND read = 0' : ''}
                 ORDER BY id DESC LIMIT 200`;

    try {
        const { rows } = await pool.query(sql, [uid]);
        const data = (rows || []).map(r => ({
            id: r.id,
            user_id: r.user_id,
            post_id: r.post_id,
            cause_id: r.cause_id,
            cause_name: r.cause_name,
            role: r.role,
            message: r.message,
            read: !!r.read,
            read_at: r.read_at,
            created_at: r.created_at
        }));
        res.json({ success: true, data: data });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST /notifications/:id/read
router.post('/notifications/:id/read', async (req, res) => {
    const id = parseInt(req.params.id) || 0;
    if (!id) {
        return res.status(400).json({ success: false, message: 'Notification id is required' });
    }

    try {
        const result = await pool.query(
            'UPDATE fund_notifications SET read = 1, read_at = CURRENT_TIMESTAMP WHERE id = $1',
            [id]
        );
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Notification not found' });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /notifications-unread-count/:userId
router.get('/notifications-unread-count/:userId', async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;
    if (!uid) {
        return res.status(400).json({ success: false, message: 'userId is required' });
    }

    try {
        const result = await pool.query(
            'SELECT COUNT(*) AS c FROM fund_notifications WHERE user_id = $1 AND read = 0',
            [uid]
        );
        res.json({ success: true, count: (result.rows[0] && result.rows[0].c) || 0 });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST /payout-requests/:id/approve  (root admin)
// Transfers from the Fund pool to the owner's Cashier wallet, records both
// sides in the ledgers, then marks the claim and post complete.
router.post('/payout-requests/:id/approve', requireFundRootAdmin, async (req, res) => {
    const reqId = parseInt(req.params.id) || 0;
    const { approvedAmount, adminNote } = req.body || {};

    let client;
    let transactionOpen = false;
    let claim;
    let user;
    let payoutAmount;
    let newBalance;
    let newPoolBalance;
    try {
        if (!reqId) {
            const error = new Error('Invalid payout request');
            error.status = 400;
            throw error;
        }

        client = await pool.connect();
        await client.query('BEGIN');
        transactionOpen = true;
        const claimResult = await client.query(
            `SELECT r.*, p.title AS post_title, p.status AS post_status,
                    p.owner_completed_at
             FROM fund_payout_requests r
             LEFT JOIN fund_posts p ON p.id = r.post_id
             WHERE r.id = $1
             FOR UPDATE OF r`,
            [reqId]
        );
        claim = claimResult.rows[0];
        if (!claim) {
            const error = new Error('Request not found');
            error.status = 404;
            throw error;
        }
        if (claim.status !== 'pending') {
            const error = new Error('This request is no longer waiting for approval');
            error.status = 409;
            throw error;
        }
        if (!claim.post_title || !claim.owner_completed_at || claim.post_status !== 'pending_payout') {
            const error = new Error('The cause owner must complete this post before Root can approve its payout');
            error.status = 409;
            throw error;
        }

        const amount = approvedAmount === undefined || approvedAmount === null || approvedAmount === ''
            ? Number(claim.requested_amount) || 0
            : Number(approvedAmount);
        if (!Number.isFinite(amount) || amount <= 0) {
            const error = new Error('Approved amount must be greater than 0');
            error.status = 400;
            throw error;
        }
        payoutAmount = Math.round(amount * 100) / 100;
        if (payoutAmount > Number(claim.requested_amount)) {
            const error = new Error('Approved amount cannot be more than the requested amount');
            error.status = 400;
            throw error;
        }

        const userResult = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [claim.user_id]);
        user = userResult.rows[0];
        if (!user) {
            const error = new Error('User not found');
            error.status = 404;
            throw error;
        }
        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
        const fundPool = poolResult.rows[0];
        const poolBalance = Number(fundPool && fundPool.balance) || 0;
        if (!fundPool || poolBalance < payoutAmount) {
            const error = new Error('The Fund pool does not have enough available balance for this payout');
            error.status = 409;
            throw error;
        }

        const oldBalance = Number(user.balance) || 0;
        newBalance = Math.round((oldBalance + payoutAmount) * 100) / 100;
        newPoolBalance = Math.round((poolBalance - payoutAmount) * 100) / 100;
        await client.query(
            'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [newBalance, user.id]
        );
        const poolUpdate = await client.query(
            'UPDATE fund_pool SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = 1 AND balance = $2',
            [newPoolBalance, poolBalance]
        );
        if (!poolUpdate.rowCount) {
            const error = new Error('Fund pool balance changed; reload and try again');
            error.status = 409;
            throw error;
        }
        await client.query(
            `INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference, balance_before, balance_after, request_id, status, created_at)
             VALUES ($1, $2, 'deposit', $3, 'fund_payout_approved', $4, $5, $6, $7, 'completed', CURRENT_TIMESTAMP)`,
            [user.id, user.username || user.fullname, payoutAmount,
             String(adminNote || ('Payout for post #' + claim.post_id)).slice(0, 500),
             oldBalance, newBalance, reqId]
        );
        await client.query(
            `INSERT INTO fund_ledger
                (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
             VALUES ($1, $2, $3, 'payout', 'fund_payout_requests', $4, $5)`,
            [user.id, -payoutAmount, newPoolBalance, reqId,
             `Payout for Fund post #${claim.post_id}`]
        );
        const claimUpdate = await client.query(
            `UPDATE fund_payout_requests
             SET status = 'approved', approved_amount = $1, admin_note = $2, updated_at = CURRENT_TIMESTAMP
             WHERE id = $3 AND status = 'pending'`,
            [payoutAmount, String(adminNote || '').slice(0, 500), reqId]
        );
        if (!claimUpdate.rowCount) {
            const error = new Error('This request is no longer waiting for approval');
            error.status = 409;
            throw error;
        }
        await client.query(
            `UPDATE fund_posts
             SET status = 'completed', unpublished = 1,
                 unpublished_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1`,
            [claim.post_id]
        );
        await client.query(
            `UPDATE fund_requests
             SET completed = 1, linked_post_id = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = (SELECT source_request_id FROM fund_posts WHERE id = $2)`,
            [claim.post_id, claim.post_id]
        );
        await client.query('COMMIT');
        transactionOpen = false;
        client.release();
        client = null;

        // The transfer is committed; notification failures must not make Root
        // retry a payout that has already reached the owner's wallet.
        const fan = await announcePayoutApproved({
            postId: claim.post_id,
            postTitle: claim.post_title || ('Fund post #' + claim.post_id),
            causerId: user.id,
            causerName: user.username || user.fullname,
            amount: payoutAmount
        });
        try {
            await pool.query(
                'UPDATE fund_payout_requests SET notified = $1, messages_sent = $2 WHERE id = $3',
                [fan.notified, fan.messages, reqId]
            );
        } catch (notifyError) {
            console.error('❌ [PAYOUT APPROVE] notification totals error:', notifyError.message);
        }
        console.log(`✅ [PAYOUT APPROVE] Request #${reqId} approved: ${payoutAmount} ETB to ${user.username}, post #${claim.post_id} completed, ${fan.notified} notified`);
        res.json({
            success: true,
            approved_amount: payoutAmount,
            newBalance,
            pool_balance: newPoolBalance,
            post_id: claim.post_id,
            notified: fan.notified,
            messages_sent: fan.messages
        });
    } catch (error) {
        if (transactionOpen) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('❌ [PAYOUT APPROVE] rollback error:', rollbackError.message);
            }
        }
        if (!error.status) console.error('❌ [PAYOUT APPROVE] transfer failed:', error.message);
        if (!res.headersSent) {
            res.status(error.status || 500).json({
                success: false,
                message: error.status ? error.message : 'Could not complete the Fund payout'
            });
        }
    } finally {
        if (client) client.release();
    }
});

// POST /payout-requests/:id/reject  (root admin)
router.post('/payout-requests/:id/reject', requireFundRootAdmin, async (req, res) => {
    const reqId = parseInt(req.params.id) || 0;
    const { adminNote } = req.body || {};

    try {
        const result = await pool.query(
            `UPDATE fund_payout_requests
             SET status = 'rejected', admin_note = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2 AND status = 'pending'`,
            [String(adminNote || '').slice(0, 500), reqId]
        );
        if (!result.rowCount) return res.status(409).json({ success: false, message: 'This request is not waiting for a decision' });
        res.json({ success: true, message: 'Request rejected' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /admin-messages  (root admin inbox for the card messages)
router.get('/admin-messages', async (req, res) => {
    const { status } = req.query || {};
    let sql = `SELECT m.*, p.title AS post_title FROM fund_admin_messages m
               LEFT JOIN fund_posts p ON p.id = m.post_id`;
    const params = [];
    if (status && status !== 'all') {
        params.push(status);
        sql += ` WHERE m.status = $${params.length}`;
    }
    sql += ' ORDER BY m.id DESC';
    try {
        const { rows } = await pool.query(sql, params);
        res.json({ success: true, messages: rows || [] });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// How many rows the unread badge should show without loading every message.
router.get('/admin-messages-unread-count', async (req, res) => {
    try {
        const { rows } = await pool.query("SELECT COUNT(*) AS c FROM fund_admin_messages WHERE status = 'unread'");
        res.json({ success: true, count: Number(rows[0] && rows[0].c) || 0 });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// Root replies to a player straight from the unread list. The recipient comes
// from the stored message rather than the browser, so a tampered page cannot
// redirect an admin reply to somebody else's inbox.
router.post('/admin-messages/:id/reply', async (req, res) => {
    const msgId = parseInt(req.params.id) || 0;
    const { body, adminUsername } = req.body || {};
    const text = String(body || '').trim();

    if (!msgId) {
        return res.status(400).json({ success: false, message: 'Message id is required' });
    }
    if (!text) {
        return res.status(400).json({ success: false, message: 'Reply cannot be empty' });
    }
    if (text.length > 2000) {
        return res.status(400).json({ success: false, message: 'Reply is too long' });
    }

    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        const messageResult = await client.query('SELECT * FROM fund_admin_messages WHERE id = $1 FOR UPDATE', [msgId]);
        const msg = messageResult.rows[0];
        if (!msg) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Message not found' });
        }

        const toUid = parseInt(msg.user_id) || 0;
        if (!toUid) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'This message has no linked player account' });
        }

        // The admin must be a real account, because the reply is stored as an
        // ordinary message and that account is what the player will see.
        const adminResult = await client.query(
            'SELECT id, username, fullname FROM users WHERE username = $1',
            [String(adminUsername || '')]
        );
        const admin = adminResult.rows[0];
        if (!admin) {
            await client.query('ROLLBACK');
            return res.status(403).json({ success: false, message: 'Admin account not found' });
        }
        const playerResult = await client.query('SELECT id FROM users WHERE id = $1', [toUid]);
        if (!playerResult.rows[0]) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Player account not found' });
        }

        const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
        const insertResult = await client.query(
                    `INSERT INTO fund_user_messages (from_user_id, to_user_id, sender_name, body, created_at)
                     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [admin.id, toUid, admin.fullname || admin.username, text, now]
        );
        const newId = insertResult.rows[0].id;
        await client.query(
            `UPDATE fund_admin_messages SET status = 'replied', admin_note = $1, updated_at = $2 WHERE id = $3`,
            [text.slice(0, 500), now, msgId]
        );
        await client.query('COMMIT');
        res.json({ success: true, id: newId, to_user_id: toUid, sent: true });
    } catch (error) {
        if (client) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) {
                console.error('Fund admin-message rollback failed:', rollbackError.message);
            }
        }
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

// GET /settings/requests - the master switch root uses to allow or block every
// causer's amount request button. Missing means enabled, so a fresh or upgraded
// database behaves as before.
router.get('/settings/requests', async (req, res) => {
    try {
        const { rows } = await pool.query("SELECT value FROM fund_settings WHERE key = 'requests_enabled'");
        const row = rows[0];
        res.json({ success: true, requestsEnabled: !row || String(row.value) === '1' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST /settings/requests - root turns amount requests on or off for everyone.
router.post('/settings/requests', async (req, res) => {
    const { enabled } = req.body || {};

    if (typeof enabled !== 'boolean' && enabled !== 0 && enabled !== 1) {
        return res.status(400).json({ success: false, message: 'enabled must be true or false' });
    }

    try {
        await pool.query(
            `INSERT INTO fund_settings (key, value) VALUES ('requests_enabled', $1)
             ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
            [enabled ? '1' : '0']
        );
        res.json({ success: true, requestsEnabled: !!enabled });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get('/settings/telegram-contact', async (req, res) => {
    try {
        const result = await pool.query("SELECT value FROM fund_settings WHERE key = 'telegram_contact_url'");
        const row = result.rows[0];
        res.json({
            success: true,
            telegramUrl: row ? row.value : DEFAULT_FUND_TELEGRAM_URL
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not load the Fund Telegram link.' });
    }
});

router.post('/settings/telegram-contact', requireFundRootAdmin, async (req, res) => {
    const telegramUrl = typeof req.body.telegramUrl === 'string' ? req.body.telegramUrl.trim() : null;
    if (telegramUrl === null ||
        (telegramUrl !== '' && !isValidFundTelegramUrl(telegramUrl))) {
        return res.status(400).json({
            success: false,
            message: 'Enter an HTTPS Telegram link from t.me or telegram.me, or leave it blank to disable the button.'
        });
    }

    try {
        await pool.query(
            `INSERT INTO fund_settings (key, value) VALUES ('telegram_contact_url', $1)
             ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
            [telegramUrl]
        );
        res.json({ success: true, telegramUrl });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not save the Fund Telegram link.' });
    }
});

// GET /settings/maintenance - whether the whole public website is held on the
// maintenance page. Missing means OFF, so a fresh or upgraded database is live
// and an unreachable switch never takes the site down.
router.get('/settings/maintenance', async (req, res) => {
    try {
        const result = await pool.query("SELECT value FROM fund_settings WHERE key = 'maintenance_mode'");
        const row = result.rows[0];
        res.json({ success: true, maintenanceMode: !!(row && String(row.value) === '1') });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST /settings/maintenance - root takes the public site down or brings it
// back. The response echoes the stored value so the switch can repaint from
// what was actually saved rather than from what was clicked.
router.post('/settings/maintenance', async (req, res) => {
    const { enabled } = req.body || {};

    if (typeof enabled !== 'boolean' && enabled !== 0 && enabled !== 1) {
        return res.status(400).json({ success: false, message: 'enabled must be true or false' });
    }

    try {
        await pool.query(
            `INSERT INTO fund_settings (key, value) VALUES ('maintenance_mode', $1)
             ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
            [enabled ? '1' : '0']
        );
        // Read back the stored setting so the response reflects persisted state.
        const result = await pool.query("SELECT value FROM fund_settings WHERE key = 'maintenance_mode'");
        const row = result.rows[0];
        res.json({ success: true, maintenanceMode: !!(row && String(row.value) === '1') });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get('/my-causes', requireFundUser, async (req, res) => {
    try {
        const userResult = await pool.query('SELECT username FROM users WHERE id = $1', [req.fundUserId]);
        const user = userResult.rows[0];
        if (!user) return res.status(404).json({ success: false, message: 'Signed-in account was not found.' });
        const postsResult = await pool.query(
            `SELECT p.id, p.title AS name, p.category, p.goal, p.description, p.status,
                    p.created_at, p.image, p.owner_user_id, p.owner_username, p.source_request_id,
                    COALESCE(SUM(d.amount), 0) AS raised,
                    COUNT(DISTINCT d.user_id) AS donors,
                    'post' AS source
             FROM fund_posts p
             LEFT JOIN fund_donations d ON d.cause_id = p.id
             WHERE p.owner_user_id = $1 OR p.owner_username = $2 OR p.causer = $3 OR p.causer = $4
             GROUP BY p.id
             ORDER BY p.id DESC`,
            [req.fundUserId, user.username, user.username, String(req.fundUserId)]
        );
        const causeResult = await pool.query(
                    `SELECT c.id, c.name, c.category, c.goal, c.description, c.status, c.created_at,
                            c.image, c.visible,
                            COALESCE(SUM(d.amount), 0) AS raised,
                            COUNT(DISTINCT d.user_id) AS donors,
                            'cause' AS source
                     FROM fund_causes c
                     LEFT JOIN fund_donations d ON d.cause_id = c.id AND d.cause_name = c.name
                     WHERE c.user_id = $1 OR c.request_user_id = $2
                     GROUP BY c.id
                     ORDER BY c.id DESC`,
                    [req.fundUserId, req.fundUserId]
        );
        const posts = postsResult.rows;
        const causes = causeResult.rows;
                        const postKeys = new Set((posts || []).map(post =>
                            `${post.id}:${String(post.name || '').trim().toLowerCase()}`));
                        const uniqueCauses = (causes || []).filter(cause =>
                            !postKeys.has(`${cause.id}:${String(cause.name || '').trim().toLowerCase()}`));
                        const ownedCauses = [...(posts || []), ...uniqueCauses].sort((left, right) =>
                            Date.parse(right.created_at || '') - Date.parse(left.created_at || ''));
                        return res.json({ success: true, causes: ownedCauses });
    } catch (error) {
        console.error('Could not load the signed-in player causes:', error.message);
        res.status(500).json({ success: false, message: 'Could not load your causes.' });
    }
});

router.get('/my-cause-donations', requireFundUser, async (req, res) => {
    try {
        const { rows } = await pool.query(
        `SELECT d.id, d.cause_name, d.amount, d.source, d.note, d.win_amount, d.win_share,
                d.stake_amount, d.stake_share, d.created_at, d.user_name AS donor_name,
                u.username AS donor_username
         FROM fund_donations d
         LEFT JOIN users u ON u.id = d.user_id
         WHERE EXISTS (
             SELECT 1 FROM fund_posts p
             WHERE p.id = d.cause_id AND p.title = d.cause_name
               AND (p.owner_user_id = $1 OR p.owner_username = (
                   SELECT username FROM users WHERE id = $2
               ) OR p.causer = (SELECT username FROM users WHERE id = $3) OR p.causer = $4)
         ) OR EXISTS (
             SELECT 1 FROM fund_causes c
             WHERE c.id = d.cause_id AND c.name = d.cause_name
               AND (c.user_id = $5 OR c.request_user_id = $6)
         )
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT 500`,
        [req.fundUserId, req.fundUserId, req.fundUserId, String(req.fundUserId), req.fundUserId, req.fundUserId]
        );
        return res.json({ success: true, donations: rows || [] });
    } catch (error) {
        console.error('Could not load donations to the signed-in player causes:', error.message);
        res.status(500).json({ success: false, message: 'Could not load donations received by your causes.' });
    }
});

// GET /posts/:id - fetch a single fund post
router.get('/posts/:id', async (req, res) => {
    const id = parseInt(req.params.id) || 0;

    try {
        const postResult = await pool.query('SELECT * FROM fund_posts WHERE id = $1', [id]);
        const row = postResult.rows[0];
        if (!row) {
            return res.status(404).json({ success: false, message: 'Fund post not found' });
        }

        const aggregateResult = await pool.query(
            `SELECT COALESCE(SUM(amount), 0) AS raised,
                    COALESCE(SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END), 0) AS raised_direct,
                    COALESCE(SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END), 0) AS raised_gaming,
                    COALESCE(SUM(platform_fee), 0) AS fee_total,
                    COALESCE(SUM(CASE WHEN COALESCE(causer_amount, 0) > 0 THEN causer_amount ELSE amount END), 0) AS causer_net,
                    COUNT(*) AS donations,
                    COUNT(DISTINCT user_id) AS donors,
                    MAX(created_at) AS last_donation_at
             FROM fund_donations WHERE cause_id = $1`,
            [id]
        );
        const a = aggregateResult.rows[0];
        let payout = null;
        try {
            const payoutResult = await pool.query(
                'SELECT id, status, requested_amount, approved_amount FROM fund_payout_requests WHERE post_id = $1 ORDER BY id DESC LIMIT 1',
                [id]
            );
            payout = payoutResult.rows[0] || null;
        } catch (error) {
            // Payout state is supplemental; the post details remain available.
        }
                    const raised = Number(a && a.raised) || 0;
                    const goal = Number(row.goal) || 0;
                    res.json({
                        success: true,
                        post: {
                            ...row,
                            raised: raised,
                            raised_direct: Number(a && a.raised_direct) || 0,
                            raised_gaming: Number(a && a.raised_gaming) || 0,
                            platform_fee_total: Number(a && a.fee_total) || 0,
                            causer_net: Number(a && a.causer_net) || 0,
                            donations: Number(a && a.donations) || 0,
                            donors: Number(a && a.donors) || 0,
                            last_donation_at: (a && a.last_donation_at) || null,
                            percent: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0,
                            remaining: Math.max(0, Math.round((goal - raised) * 100) / 100),
                            goal_met: goal > 0 && raised >= goal,
                            payout_request: payout || null
                        }
                    });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// The owner closes a funded post before asking Root to release its balance.
router.post('/posts/:id/complete', requireFundUser, async (req, res) => {
    const postId = parseInt(req.params.id) || 0;
    const userId = req.fundUserId;

    if (!postId) {
        return res.status(400).json({ success: false, message: 'Invalid fund post' });
    }

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const userResult = await client.query('SELECT id, username FROM users WHERE id = $1 FOR UPDATE', [userId]);
        const user = userResult.rows[0];
        if (!user) throw Object.assign(new Error('Account not found'), { responseStatus: 404 });

        const postResult = await client.query(
            `SELECT p.*, COALESCE(owner.username, p.owner_username, p.causer) AS resolved_owner
             FROM fund_posts p
             LEFT JOIN users owner ON owner.id = p.owner_user_id
             WHERE p.id = $1
             FOR UPDATE OF p`,
            [postId]
        );
        const post = postResult.rows[0];
        if (!post) throw Object.assign(new Error('Fund post not found'), { responseStatus: 404 });
        if ((Number(post.owner_user_id) > 0 && Number(post.owner_user_id) !== Number(userId)) ||
            String(post.resolved_owner || '') !== String(user.username)) {
            throw Object.assign(new Error('This fund post belongs to another account'), { responseStatus: 403 });
        }
        if (Number(post.unpublished) === 1) {
            throw Object.assign(new Error('This fund post has already been settled'), { responseStatus: 409 });
        }
        if (post.owner_completed_at || post.status === 'pending_payout') {
            throw Object.assign(new Error('You have already marked this cause complete'), { responseStatus: 409 });
        }

        const totalsResult = await client.query(
            'SELECT COALESCE(SUM(amount), 0) AS raised FROM fund_donations WHERE cause_id = $1',
            [postId]
        );
        const goal = Number(post.goal) || 0;
        const raised = Number(totalsResult.rows[0] && totalsResult.rows[0].raised) || 0;
        if (!(goal > 0 && raised >= goal)) {
            throw Object.assign(new Error('The goal for this post has not been reached yet'), { responseStatus: 400 });
        }

        const updateResult = await client.query(
            `UPDATE fund_posts
             SET status = 'pending_payout',
                 owner_completed_at = COALESCE(owner_completed_at, CURRENT_TIMESTAMP),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND owner_completed_at IS NULL AND status <> 'pending_payout'
             RETURNING owner_completed_at`,
            [postId]
        );
        if (!updateResult.rowCount) {
            throw Object.assign(new Error('You have already marked this cause complete'), { responseStatus: 409 });
        }
        await client.query('COMMIT');
        transactionStarted = false;
        res.json({
            success: true,
            owner_completed_at: updateResult.rows[0].owner_completed_at || new Date().toISOString(),
            message: 'Cause marked complete. You can now send the payout request to Root.'
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Fund post completion:', rollbackError.message);
            }
        }
        if (!res.headersSent) res.status(error.responseStatus || 500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

// POST /posts/:id/request-amount
// Only the signed-in owner can ask Root to release a completed post's balance.
router.post('/posts/:id/request-amount', requireFundUser, async (req, res) => {
    const postId = parseInt(req.params.id) || 0;
    const requestedAmount = req.body && req.body.requestedAmount;

    if (!postId) {
        return res.status(400).json({ success: false, message: 'Invalid fund post' });
    }

    let client;
    try {
        const userResult = await pool.query(
            'SELECT id, username, phone FROM users WHERE id = $1',
            [req.fundUserId]
        );
        const user = userResult.rows[0];
        if (!user) {
            return res.status(404).json({ success: false, message: 'Account not found' });
        }

        const settingResult = await pool.query(
            "SELECT value FROM fund_settings WHERE key = 'requests_enabled'"
        );
        const setting = settingResult.rows[0];
        if (setting && String(setting.value) !== '1') {
            return res.status(403).json({
                success: false,
                message: 'Amount requests are turned off by the administrator right now'
            });
        }

        const accountResult = await pool.query(
            'SELECT id, username, phone FROM users WHERE id = $1',
            [user.id]
        );
        const account = accountResult.rows[0];
        if (!account) return res.status(404).json({ success: false, message: 'Account not found' });
        if (String(account.username) !== String(user.username) ||
            String(account.phone || '') !== String(user.phone || '')) {
            return res.status(403).json({ success: false, message: 'Username and phone do not match this account' });
        }

        client = await pool.connect();
        await client.query('BEGIN');
        const postResult = await client.query(
            'SELECT * FROM fund_posts WHERE id = $1 FOR UPDATE',
            [postId]
        );
        const post = postResult.rows[0];
        if (!post) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Fund post not found' });
        }
        if (String(post.owner_username || post.causer || '') !== String(user.username)) {
            await client.query('ROLLBACK');
            return res.status(403).json({ success: false, message: 'This fund post belongs to another account' });
        }
        if (!post.owner_completed_at || post.status !== 'pending_payout') {
            await client.query('ROLLBACK');
            return res.status(409).json({ success: false, message: 'Mark this cause complete before requesting its payout' });
        }

        const aggregateResult = await client.query(
            `SELECT COALESCE(SUM(amount), 0) AS raised,
                    COALESCE(SUM(CASE WHEN source = 'manual' THEN amount ELSE 0 END), 0) AS raised_direct,
                    COALESCE(SUM(CASE WHEN source = 'auto' THEN amount ELSE 0 END), 0) AS raised_gaming,
                    COALESCE(SUM(platform_fee), 0) AS fee_total,
                    COALESCE(SUM(CASE WHEN COALESCE(causer_amount, 0) > 0 THEN causer_amount ELSE amount END), 0) AS causer_net
             FROM fund_donations WHERE cause_id = $1`,
            [postId]
        );
        const agg = aggregateResult.rows[0];
        const goal = Number(post.goal) || 0;
        const raised = Number(agg && agg.raised) || 0;
        if (!(goal > 0 && raised >= goal)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'The goal for this post has not been reached yet' });
        }

        const liveResult = await client.query(
            "SELECT id, status FROM fund_payout_requests WHERE post_id = $1 AND status = 'pending'",
            [postId]
        );
        if (liveResult.rows[0]) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'A request for this post is already waiting for approval' });
        }

        const causerNet = Number(agg && agg.causer_net) || 0;
        const direct = Number(agg && agg.raised_direct) || 0;
        const gaming = Number(agg && agg.raised_gaming) || 0;
        const available = causerNet > 0 ? causerNet : raised;
        let requested = available;
        if (requestedAmount !== undefined && requestedAmount !== null && requestedAmount !== '') {
            const asked = parseFloat(requestedAmount);
            if (!Number.isFinite(asked) || asked <= 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ success: false, message: 'Requested amount must be greater than 0' });
            }
            if (asked > available) {
                await client.query('ROLLBACK');
                return res.status(400).json({ success: false, message: 'Requested amount cannot be more than the amount collected' });
            }
            requested = asked;
        }

        const inserted = await client.query(
            `INSERT INTO fund_payout_requests
                (post_id, user_id, username, userPhone, requested_amount, direct_amount,
                 gaming_amount, platform_fee_total, status, admin_note, approved_amount,
                 created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', '', 0,
                     CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id`,
            [postId, user.id, user.username, String(user.phone || ''),
                Math.round(requested * 100) / 100, Math.round(direct * 100) / 100,
                Math.round(gaming * 100) / 100,
                Math.round((Number(agg && agg.fee_total) || 0) * 100) / 100]
        );
        await client.query('COMMIT');
        const requestId = inserted.rows[0].id;
        console.log(`💰 [PAYOUT REQUEST] #${requestId} for post #${postId} by ${user.username} (${requested} ETB)`);
        res.json({
            success: true,
            requestId,
            requested_amount: Math.round(requested * 100) / 100,
            message: 'Amount request sent to the admin for approval'
        });
    } catch (error) {
        if (client) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) {
                console.error('Fund payout-request rollback failed:', rollbackError.message);
            }
        }
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

// POST /posts/:id/message-admin
// The "Send Message to Admin" action on a cause card.
router.post('/posts/:id/message-admin', async (req, res) => {
    const postId = parseInt(req.params.id) || 0;
    const { userId, username, userPhone, subject, body } = req.body || {};

    if (!userId || !username) {
        return res.status(400).json({ success: false, message: 'Sign in to send a message' });
    }
    const text = String(body || '').trim();
    if (!text) {
        return res.status(400).json({ success: false, message: 'Message cannot be empty' });
    }
    if (text.length > 2000) {
        return res.status(400).json({ success: false, message: 'Message must be 2000 characters or fewer' });
    }

    try {
        const postResult = await pool.query('SELECT id, title FROM fund_posts WHERE id = $1', [postId]);
        const post = postResult.rows[0];
        if (!post) {
            return res.status(404).json({ success: false, message: 'Fund post not found' });
        }

        // Same username + phone identity check as the payout request, so the
        // admin inbox cannot be filled under someone else's name.
        const accountResult = await pool.query(
            'SELECT id, username, phone FROM users WHERE id = $1',
            [userId]
        );
        const acct = accountResult.rows[0];
        if (!acct) return res.status(404).json({ success: false, message: 'Account not found' });
        if (String(acct.username) !== String(username) || String(acct.phone || '') !== String(userPhone || '')) {
            return res.status(403).json({ success: false, message: 'Username and phone do not match this account' });
        }

        const result = await pool.query(
                `INSERT INTO fund_admin_messages (post_id, user_id, username, userPhone, subject, body, status, admin_note, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, 'unread', '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`,
            [postId, userId, username, String(userPhone || ''), String(subject || '').trim() || ('About: ' + post.title), text]
        );
        const messageId = result.rows[0].id;
        console.log(`💬 [ADMIN MESSAGE] #${messageId} from ${username} about post #${postId}`);
        res.json({ success: true, messageId, message: 'Message sent to the admin' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST /posts - create a new fund post
router.post('/posts', async (req, res) => {
    const { title, category, causer, goal, description, method, icon, status, image, win_rate, stake_rate, platform_fee_percent, platform_fee_target, source_request_id, owner_user_id, owner_username } = req.body || {};
    const winRate = win_rate === undefined || win_rate === null || win_rate === '' ? FUND_WIN_RATE : Number(win_rate);
    const stakeRate = stake_rate === undefined || stake_rate === null || stake_rate === '' ? FUND_STAKE_RATE : Number(stake_rate);

    if (!title || !category || !goal || !description || !method || !status) {
        return res.status(400).json({ success: false, message: 'Required fields are missing' });
    }
    if (!Number.isFinite(winRate) || winRate < 0 || winRate > 1 ||
        !Number.isFinite(stakeRate) || stakeRate < 0 || stakeRate > 1) {
        return res.status(400).json({ success: false, message: 'Win and stake donation rates must be between 0 and 1' });
    }

    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        if (source_request_id) {
            const requestResult = await client.query(
                'SELECT posted_to_active, linked_post_id FROM fund_requests WHERE id = $1 FOR UPDATE',
                [source_request_id]
            );
            const used = requestResult.rows[0];
            if (!used) {
                await client.query('ROLLBACK');
                return res.status(400).json({ success: false, message: 'Approved request #' + source_request_id + ' was not found' });
            }
            if (used.posted_to_active) {
                await client.query('ROLLBACK');
                return res.status(400).json({ success: false, message: '✅ This approved request has already been posted' + (used.linked_post_id ? ' (post #' + used.linked_post_id + ')' : '') });
            }
        }

        const inserted = await client.query(
            `INSERT INTO fund_posts
                (title, category, causer, goal, raised, donors, status, method, description,
                 icon, image, win_rate, stake_rate, platform_fee_percent, platform_fee_target,
                 source_request_id, owner_user_id, owner_username, created_at, updated_at)
             VALUES ($1, $2, $3, $4, 0, 0, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
             RETURNING id`,
            [title.trim(), category, causer ? causer.trim() : null, parseFloat(goal),
                status, method, description.trim(), icon || null, image || null,
                winRate, stakeRate, parseFloat(platform_fee_percent) || 2,
                platform_fee_target || 'completed', source_request_id || null,
                owner_user_id || null, owner_username || null, now, now]
        );
        const postId = inserted.rows[0].id;
        if (source_request_id) {
            await client.query(
                `UPDATE fund_requests SET posted_to_active = 1, linked_post_id = $1,
                 updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                [postId, source_request_id]
            );
            console.log(`✅ [FUND POST] Request #${source_request_id} marked as posted to active (post #${postId})`);
        }
        await client.query('COMMIT');
        res.json({ success: true, post: { id: postId, title, category, causer, goal: parseFloat(goal), raised: 0, donors: 0, status, method, description, icon, image, win_rate: winRate, stake_rate: stakeRate, platform_fee_percent: parseFloat(platform_fee_percent) || 2, platform_fee_target: platform_fee_target || 'completed', source_request_id, owner_user_id: owner_user_id || null, owner_username: owner_username || null, created_at: now, updated_at: now } });
    } catch (error) {
        if (client) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) {
                console.error('Fund post creation rollback failed:', rollbackError.message);
            }
        }
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

// PUT /posts/:id - update an existing fund post
router.put('/posts/:id', async (req, res) => {
    const id = parseInt(req.params.id) || 0;
    const { title, category, causer, goal, description, method, icon, status, raised, donors, image, win_rate, stake_rate, platform_fee_percent, platform_fee_target } = req.body || {};
    if ((win_rate !== undefined && (!Number.isFinite(Number(win_rate)) || Number(win_rate) < 0 || Number(win_rate) > 1)) ||
        (stake_rate !== undefined && (!Number.isFinite(Number(stake_rate)) || Number(stake_rate) < 0 || Number(stake_rate) > 1))) {
        return res.status(400).json({ success: false, message: 'Win and stake donation rates must be between 0 and 1' });
    }

    try {
        const existing = await pool.query('SELECT id FROM fund_posts WHERE id = $1', [id]);
        if (!existing.rows[0]) return res.status(404).json({ success: false, message: 'Fund post not found' });

        const fields = [];
        const params = [];
        const setField = (name, value) => {
            params.push(value);
            fields.push(`${name} = $${params.length}`);
        };
        if (title !== undefined) setField('title', title.trim());
        if (category !== undefined) setField('category', category);
        if (causer !== undefined) setField('causer', causer ? causer.trim() : null);
        if (goal !== undefined) setField('goal', parseFloat(goal));
        if (description !== undefined) setField('description', description.trim());
        if (method !== undefined) setField('method', method);
        if (icon !== undefined) setField('icon', icon || null);
        if (status !== undefined) setField('status', status);
        if (raised !== undefined) setField('raised', parseFloat(raised));
        if (donors !== undefined) setField('donors', parseInt(donors));
        if (image !== undefined) setField('image', image || null);
        if (win_rate !== undefined) setField('win_rate', Number(win_rate));
        if (stake_rate !== undefined) setField('stake_rate', Number(stake_rate));
        if (platform_fee_percent !== undefined) setField('platform_fee_percent', parseFloat(platform_fee_percent));
        if (platform_fee_target !== undefined) setField('platform_fee_target', platform_fee_target);

        if (!fields.length) return res.json({ success: true });

        setField('updated_at', new Date().toISOString().replace('T', ' ').slice(0, 19));
        params.push(id);

        await pool.query(
            `UPDATE fund_posts SET ${fields.join(', ')} WHERE id = $${params.length}`,
            params
        );
        res.json({ success: true, message: 'Fund post updated' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// DELETE /posts/:id - delete a fund post
router.delete('/posts/:id', async (req, res) => {
    const id = parseInt(req.params.id) || 0;

    try {
        await pool.query('DELETE FROM fund_posts WHERE id = $1', [id]);
        res.json({ success: true, message: 'Fund post deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET /user - resolve username to user ID
router.get('/user', async (req, res) => {
    const username = req.query.username;
    if (!username) {
        return res.json({ success: false, message: 'username query parameter is required' });
    }
    try {
        const result = await pool.query('SELECT id, username, fullname, balance FROM users WHERE username = $1', [username]);
        const user = result.rows[0];
        if (!user) return res.json({ success: false, message: 'User not found' });
        res.json({ success: true, id: user.id, username: user.username, fullname: user.fullname, balance: user.balance });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// POST /causes/upsert - insert or update a fund cause (used by dashboard sync)
router.post('/causes/upsert', async (req, res) => {
    const { category, icon, name, description, goal, baseline_raised, baseline_donors, image, visible, user_id, contact_name, contact_phone, contact_status, contact_note, _dashboard_id } = req.body || {};

    if (!name) {
        return res.json({ success: false, message: 'name (cause title) is required' });
    }

    const visibility = visible !== undefined ? (visible ? 1 : 0) : 1;
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

    try {
        const causeValues = [
            category || 'healthy', icon || null, name, description || '', parseFloat(goal) || 0,
            parseFloat(baseline_raised) || 0, parseInt(baseline_donors) || 0, image || null,
            visibility, user_id || null, contact_name || '', contact_phone || '',
            contact_status || 'active', contact_note || '', now
        ];
        if (_dashboard_id) {
            const existing = await pool.query('SELECT id FROM fund_causes WHERE id = $1', [_dashboard_id]);
            if (existing.rows[0]) {
                await pool.query(
                    `UPDATE fund_causes SET category = $1, icon = $2, name = $3, description = $4,
                     goal = $5, baseline_raised = $6, baseline_donors = $7, image = $8, visible = $9,
                     user_id = $10, contact_name = $11, contact_phone = $12, contact_status = $13,
                     contact_note = $14, updated_at = $15 WHERE id = $16`,
                    [...causeValues, _dashboard_id]
                );
                return res.json({ success: true, message: 'Fund cause updated', id: _dashboard_id });
            }
            await pool.query(
                `INSERT INTO fund_causes
                    (id, category, icon, name, description, goal, baseline_raised, baseline_donors,
                     image, visible, user_id, contact_name, contact_phone, contact_status,
                     contact_note, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
                [_dashboard_id, ...causeValues, now]
            );
            return res.json({ success: true, message: 'Fund cause created', id: _dashboard_id });
        }

        await pool.query(
            `INSERT INTO fund_causes (category, icon, name, description, goal, baseline_raised, baseline_donors, image, visible, user_id, contact_name, contact_phone, contact_status, contact_note, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)
             ON CONFLICT(name) DO UPDATE SET
             category = EXCLUDED.category, icon = EXCLUDED.icon, description = EXCLUDED.description,
             goal = EXCLUDED.goal, baseline_raised = EXCLUDED.baseline_raised,
             baseline_donors = EXCLUDED.baseline_donors, image = EXCLUDED.image,
             visible = EXCLUDED.visible, user_id = EXCLUDED.user_id,
             updated_at = EXCLUDED.updated_at`,
            causeValues
        );
        res.json({ success: true, message: 'Fund cause upserted' });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET /causes/by-id/:id - fetch a single cause by id (for dashboard sync verification)
router.get('/causes/by-id/:id', async (req, res) => {
    const id = parseInt(req.params.id) || 0;
    try {
        const result = await pool.query('SELECT * FROM fund_causes WHERE id = $1', [id]);
        const cause = result.rows[0];
        if (!cause) return res.json({ success: false, message: 'Cause not found' });
        res.json({ success: true, cause });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// DELETE /causes/by-id/:id - delete a fund cause (used by dashboard sync on post deletion)
router.delete('/causes/by-id/:id', async (req, res) => {
    const id = parseInt(req.params.id) || 0;
    try {
        await pool.query('DELETE FROM fund_causes WHERE id = $1', [id]);
        res.json({ success: true, message: 'Cause deleted', deletedId: id });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// Reaching a legacy cause goal completes that cause. Posted fund cards stay
// active until their owner marks them complete and Root approves the payout.
// GET the contact people behind each cause, with their current status and a
// short funding history. Powers the person switcher tab.
router.get('/persons', async (req, res) => {
    const uid = parseInt(req.query.user_id) || 0;

    const sql = `
        SELECT c.id AS cause_id, c.name AS cause_name, c.category, c.icon,
               c.contact_name, c.contact_phone, c.contact_status, c.contact_note,
               c.goal,
               COALESCE(SUM(d.amount), 0) AS raised,
               COALESCE(SUM(CASE WHEN d.user_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS donors,
               COALESCE(SUM(CASE WHEN d.source = 'manual' THEN d.amount ELSE 0 END), 0) AS direct_total,
               COALESCE(SUM(CASE WHEN d.source = 'auto' THEN d.amount ELSE 0 END), 0) AS gaming_total,
               COALESCE(SUM(CASE WHEN d.user_id = $1 THEN d.amount ELSE 0 END), 0) AS my_total,
               (SELECT COUNT(*) FROM fund_messages m WHERE m.cause_id = c.id) AS message_count
        FROM fund_causes c
        LEFT JOIN fund_donations d ON d.cause_id = c.id
        WHERE c.visible = 1
        GROUP BY c.id
        ORDER BY c.id`;

    try {
        const { rows } = await pool.query(sql, [uid]);
        res.json({ success: true, data: rows });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET the stored chat history for one cause, oldest first.
router.get('/chat/:causeId', async (req, res) => {
    const cid = parseInt(req.params.causeId) || 0;
    const viewerId = parseInt(req.query.user_id) || parseInt(req.query.userId) || 0;

    if (!cid) {
        return res.json({ success: true, data: [] });
    }

    try {
        if (viewerId) {
        const lookupSql = `
            SELECT c.user_id AS cause_user_id
            FROM fund_causes c WHERE c.id = $1
            UNION ALL
            SELECT fp.user_id AS cause_user_id
            FROM fund_posts fp WHERE fp.id = $2
            LIMIT 1
        `;
        const lookupResult = await pool.query(lookupSql, [cid, cid]);
        const row = lookupResult.rows[0];
            const causerId = row ? row.cause_user_id : null;

            if (causerId === viewerId) {
                // Viewer is the causer: see all messages for this cause
                const messages = await pool.query(
                    `SELECT id, cause_id, user_id, sender_name, body, direction, read_at, created_at
                     FROM fund_messages WHERE cause_id = $1 ORDER BY id ASC LIMIT 300`,
                    [cid]
                );
                res.json({ success: true, data: messages.rows });
            } else {
                // Viewer is not the causer: see only their own messages + messages to them
                const messages = await pool.query(
                    `SELECT id, cause_id, user_id, sender_name, body, direction, read_at, created_at
                     FROM fund_messages WHERE cause_id = $1 AND user_id = $2 ORDER BY id ASC LIMIT 300`,
                    [cid, viewerId]
                );
                res.json({ success: true, data: messages.rows });
            }
        } else {
        // No viewerId: return all (backward compat for admin)
        const messages = await pool.query(
            `SELECT id, cause_id, user_id, sender_name, body, direction, read_at, created_at
             FROM fund_messages WHERE cause_id = $1 ORDER BY id ASC LIMIT 300`,
            [cid]
        );
        res.json({ success: true, data: messages.rows });
        }
    } catch (error) {
        if (viewerId) return res.json({ success: true, data: [] });
        res.json({ success: false, message: error.message });
    }
});

// POST /chat/token - hand back a short-lived Fund token.
// Accepts the sign-in session, so a signed-in browser never has to send its
// password, and still accepts username + password for older pages.
router.post('/chat/token', async (req, res) => {
    const { username, password, session } = req.body || {};

    const handBack = async user => {
        const { token, error } = await new Promise(resolve => {
            issueToken(user, (token, error) => resolve({ token, error }));
        });
        if (!token) return res.status(500).json({ success: false, message: error || 'Could not create a session token' });
            res.json({ success: true, token: token, expires_in: TOKEN_TTL });
    };

    try {
        let user;
        if (session) {
            const { claims, error } = await new Promise(resolve => {
                authToken.verify(session, (claims, error) => resolve({ claims, error }));
            });
            if (error || !claims || !claims.uid) {
                return res.status(401).json({ success: false, message: error || 'Your session expired, please sign in again' });
            }
            const result = await pool.query(
                'SELECT id, fullname, username, balance FROM users WHERE id = $1',
                [claims.uid]
            );
            user = result.rows[0];
            if (!user) return res.status(401).json({ success: false, message: 'Account not found' });
        } else {
            const credentials = await verifyCredentials(username, password);
            user = credentials.user;
            if (!user) return res.status(401).json({ success: false, message: credentials.errorMessage || 'Invalid username or password' });
        }
        await handBack(user);
    } catch (error) {
        res.status(500).json({ success: false, message: 'Database error' });
    }
});

// POST a message from a donor to a cause's contact person.
// Identified by a signed token, so the password is not re-sent per message.
router.post('/chat/:causeId', async (req, res) => {
    const { body } = req.body || {};
    const cid = parseInt(req.params.causeId) || 0;

    if (!cid) {
        return res.status(400).json({ success: false, message: 'Cause is required' });
    }

    const text = String(body || '').trim();
    if (!text) {
        return res.status(400).json({ success: false, message: 'Message cannot be empty' });
    }
    if (text.length > 2000) {
        return res.status(400).json({ success: false, message: 'Message is too long' });
    }

    try {
        const { user, errorMessage } = await resolveUser(req.body);
        if (!user) return res.status(401).json({ success: false, message: errorMessage || 'Invalid username or password' });
        let cause;
        try {
            const causeResult = await pool.query(
                'SELECT id, name, contact_name FROM fund_causes WHERE id = $1 AND visible = 1',
                [cid]
            );
            cause = causeResult.rows[0];
        } catch (error) {
            cause = null;
        }
        if (!cause) {
            const postResult = await pool.query(
                "SELECT id, title AS name, contact_name FROM fund_posts WHERE id = $1 AND status = 'active'",
                [cid]
            );
            cause = postResult.rows[0];
        }
        if (!cause) return res.status(404).json({ success: false, message: 'Cause not found' });

        const result = await pool.query(
            `INSERT INTO fund_messages (cause_id, user_id, sender_name, body, direction)
             VALUES ($1, $2, $3, $4, 'to_contact') RETURNING id, created_at`,
            [cid, user.id, user.fullname, text]
        );
        const stored = {
            id: result.rows[0].id,
            cause_id: cid,
            user_id: user.id,
            sender_name: user.fullname,
            body: text,
            direction: 'to_contact',
            created_at: result.rows[0].created_at || new Date().toISOString().replace('T', ' ').slice(0, 19)
        };
        if (fundIO) fundIO.to(fundRoom(cid)).emit('fundChatMessage', stored);
        res.json({ success: true, message: stored, contact_name: cause.contact_name });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not send message' });
    }
});

// ========================================
// PERSON-TO-PERSON MESSAGING API
// ========================================

// GET list of conversations for a user (other users they've messaged with)
router.get('/user-messages/conversations/:userId', async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;

    if (!uid) {
        return res.json({ success: true, data: [] });
    }

    // Get all distinct users this user has messaged with, with last message preview
    const sql = `
        SELECT 
            CASE 
                WHEN from_user_id = $1 THEN to_user_id 
                ELSE from_user_id 
            END AS other_user_id,
            MAX(id) AS last_message_id,
            MAX(created_at) AS last_message_time,
            SUM(CASE WHEN to_user_id = $2 AND read_at IS NULL THEN 1 ELSE 0 END) AS unread_count
        FROM fund_user_messages
        WHERE from_user_id = $3 OR to_user_id = $4
        GROUP BY other_user_id
        ORDER BY last_message_time DESC
    `;

    try {
        const { rows } = await pool.query(sql, [uid, uid, uid, uid]);

        // Fetch user details for each conversation partner
        const otherUserIds = rows.map(r => r.other_user_id).filter(Boolean);
        if (!otherUserIds.length) {
            return res.json({ success: true, data: [] });
        }

        const userResult = await pool.query(
            'SELECT id, fullname, username FROM users WHERE id = ANY($1::bigint[])',
            [otherUserIds]
        );
        const users = userResult.rows;

                const userMap = new Map(users.map(u => [u.id, u]));
                const data = rows.map(r => {
                    const other = userMap.get(r.other_user_id) || { id: r.other_user_id, fullname: 'Unknown', username: '' };
                    return {
                        user_id: other.id,
                        fullname: other.fullname,
                        username: other.username,
                        last_message_id: r.last_message_id,
                        last_message_time: r.last_message_time,
                        unread_count: r.unread_count || 0
                    };
                });
        res.json({ success: true, data });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET messages between two users
router.get('/user-messages/:userId/:otherUserId', async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;
    const otherUid = parseInt(req.params.otherUserId) || 0;
    const { limit = 100, before_id } = req.query;

    if (!uid || !otherUid) {
        return res.json({ success: false, message: 'Both user IDs are required' });
    }

    let sql = `
        SELECT id, from_user_id, to_user_id, sender_name, body, read_at, created_at
        FROM fund_user_messages
        WHERE (from_user_id = $1 AND to_user_id = $2) OR (from_user_id = $3 AND to_user_id = $4)
    `;
    const params = [uid, otherUid, otherUid, uid];

    if (before_id) {
        params.push(parseInt(before_id));
        sql += ` AND id < $${params.length}`;
    }

    params.push(Number.parseInt(limit, 10) || 100);
    sql += ` ORDER BY id DESC LIMIT $${params.length}`;

    try {
        const { rows } = await pool.query(sql, params);
        // Return in chronological order (oldest first)
        res.json({ success: true, data: (rows || []).reverse() });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// POST send a message to another user
router.post('/user-messages', async (req, res) => {
    const { from_user_id, to_user_id, body } = req.body || {};

    const fromUid = parseInt(from_user_id) || 0;
    const toUid = parseInt(to_user_id) || 0;
    const text = String(body || '').trim();

    if (!fromUid || !toUid) {
        return res.status(400).json({ success: false, message: 'Both from_user_id and to_user_id are required' });
    }
    if (!text) {
        return res.status(400).json({ success: false, message: 'Message cannot be empty' });
    }
    if (text.length > 2000) {
        return res.status(400).json({ success: false, message: 'Message is too long' });
    }
    if (fromUid === toUid) {
        return res.status(400).json({ success: false, message: 'Cannot message yourself' });
    }

    // Verify the sender exists
    try {
        const senderResult = await pool.query('SELECT id, fullname FROM users WHERE id = $1', [fromUid]);
        const user = senderResult.rows[0];
        if (!user) {
            return res.status(401).json({ success: false, message: 'Sender not found' });
        }

        // Verify recipient exists
        const recipientResult = await pool.query('SELECT id FROM users WHERE id = $1', [toUid]);
        if (!recipientResult.rows[0]) return res.status(404).json({ success: false, message: 'Recipient not found' });

        const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
        const insertResult = await pool.query(
            `INSERT INTO fund_user_messages (from_user_id, to_user_id, sender_name, body, created_at)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [fromUid, toUid, user.fullname, text, now]
        );
        const stored = {
            id: insertResult.rows[0].id,
            from_user_id: fromUid,
            to_user_id: toUid,
            sender_name: user.fullname,
            body: text,
            read_at: null,
            created_at: now
        };
        if (fundIO) {
            fundIO.to(`fund:user:${toUid}`).emit('fundUserMessage', stored);
            fundIO.to(`fund:user:${fromUid}`).emit('fundUserMessage', stored);
        }
        res.json({ success: true, message: stored });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not send message' });
    }
});

// POST mark messages as read
router.post('/user-messages/read', async (req, res) => {
    const { user_id, other_user_id } = req.body || {};

    const uid = parseInt(user_id) || 0;
    const otherUid = parseInt(other_user_id) || 0;

    if (!uid || !otherUid) {
        return res.status(400).json({ success: false, message: 'Both user IDs are required' });
    }

    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    try {
        const result = await pool.query(
            `UPDATE fund_user_messages SET read_at = $1
             WHERE to_user_id = $2 AND from_user_id = $3 AND read_at IS NULL`,
            [now, uid, otherUid]
        );
        res.json({ success: true, updated: result.rowCount });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET unread message count for a user
router.get('/user-messages/unread/:userId', async (req, res) => {
    const uid = parseInt(req.params.userId) || 0;

    if (!uid) {
        return res.json({ success: true, unread: 0 });
    }

    try {
        const result = await pool.query(
            'SELECT COUNT(*) AS unread FROM fund_user_messages WHERE to_user_id = $1 AND read_at IS NULL',
            [uid]
        );
        res.json({ success: true, unread: result.rows[0] ? result.rows[0].unread : 0 });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// Socket.IO is injected by server.js after the HTTP server exists. Used only
// to broadcast a message that has already been stored, so a live push and the
// stored history always agree.
let fundIO = null;
const fundRoom = (causeId) => 'fund:cause:' + causeId;

router.setSocketIO = function(io) {
    fundIO = io;
};

// ========================================
// FUND CAUSE REQUESTS API
// ========================================

// Create new fund cause request
router.post('/requests/create', async (req, res) => {
    const { 
        userId, username, 
        firstName, lastName, age, sex, city, nationality, nationalId,
        category, reason, goalAmount, gamingAmount, directAmount, userPhone,
        idPdfBase64, photoPdfBase64, optionalPdfsBase64
    } = req.body;

    // Validation
    if (!userId || !username || !firstName || !lastName || !age || !sex || !city || !nationality || !nationalId || !category || !reason || !idPdfBase64 || !photoPdfBase64) {
        return res.status(400).json({ success: false, message: 'All required fields must be provided' });
    }

    // The requester states a target; the admin still decides the real amount.
    const goal = parseFloat(goalAmount);
    if (!Number.isFinite(goal) || goal <= 0) {
        return res.status(400).json({ success: false, message: 'A goal amount greater than 0 is required' });
    }

    // How the requester wants to receive the approved money, split between
    // play-funded income and a straight wallet credit. Both are optional and
    // default to 0, which means "admin decides the split on approval".
    const gaming = gamingAmount === undefined || gamingAmount === null || gamingAmount === '' ? 0 : parseFloat(gamingAmount);
    const direct = directAmount === undefined || directAmount === null || directAmount === '' ? 0 : parseFloat(directAmount);

    if (!Number.isFinite(gaming) || gaming < 0 || !Number.isFinite(direct) || direct < 0) {
        return res.status(400).json({ success: false, message: 'Gaming and direct amounts must be numbers of 0 or more' });
    }
    if (gaming > goal || direct > goal) {
        return res.status(400).json({ success: false, message: 'Gaming and direct amounts must not be more than the goal amount' });
    }
    if (gaming + direct > goal) {
        return res.status(400).json({ success: false, message: 'Gaming plus direct amount cannot be more than the goal amount' });
    }

    const sql = `INSERT INTO fund_requests (user_id, username, userPhone, firstName, lastName, age, sex, city, nationality, nationalId, category, reason, idPdfBase64, photoPdfBase64, optionalPdfsBase64, status, adminNote, approvedAmount, goalAmount, gamingAmount, directAmount, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'pending', '', 0, $16, $17, $18, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`;

    // The form auto-detects the signed-in username and phone and sends them
    // back, but the client is not trusted: re-read them from the account so a
    // hand-crafted request cannot be filed under someone else's identity.
    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        const accountResult = await client.query(
            'SELECT username, phone FROM users WHERE id = $1 FOR UPDATE',
            [userId]
        );
        const account = accountResult.rows[0];
        if (!account) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Account not found. Please sign in again.' });
        }
        if (String(username).trim() !== String(account.username)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Username does not match the signed-in account' });
        }

        // Accounts registered without a phone are allowed through with a blank
        // one, but a phone that was typed in must match the account.
        const accountPhone = String(account.phone || '').trim();
        const sentPhone = String(userPhone || '').trim();
        if (sentPhone && sentPhone !== accountPhone) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Phone number does not match the signed-in account' });
        }

        const params = [userId, account.username, accountPhone, firstName, lastName, age, sex, city, nationality, nationalId, category, reason, idPdfBase64, photoPdfBase64, JSON.stringify(optionalPdfsBase64 || []), goal, Math.round(gaming * 100) / 100, Math.round(direct * 100) / 100];
        const inserted = await client.query(sql, params);
        const requestId = inserted.rows[0].id;
        await client.query('COMMIT');
        console.log(`✅ [FUND REQUEST CREATE] Cause request #${requestId} saved for user ${userId} (${account.username}) - Category: ${category}`);
        res.json({ success: true, requestId, message: 'Fund cause request submitted successfully. Admin will review.' });
    } catch (error) {
        if (client) {
            try { await client.query('ROLLBACK'); } catch (rollbackError) {
                console.error('Fund request creation rollback failed:', rollbackError.message);
            }
        }
        console.error('❌ [FUND REQUEST CREATE] Error:', error);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Server error: ' + error.message });
    } finally {
        if (client) client.release();
    }
});

// Get all fund cause requests (admin)
router.get('/requests', async (req, res) => {
    const { status } = req.query;

    let sql = `SELECT *,
               userphone AS "userPhone", firstname AS "firstName", lastname AS "lastName",
               nationalid AS "nationalId", idpdfbase64 AS "idPdfBase64",
               photopdfbase64 AS "photoPdfBase64", optionalpdfsbase64 AS "optionalPdfsBase64",
               adminnote AS "adminNote", approvedamount AS "approvedAmount",
               goalamount AS "goalAmount", gamingamount AS "gamingAmount",
               directamount AS "directAmount"
               FROM fund_requests`;
    const params = [];
    
    if (status && status !== 'all') {
        params.push(status);
        sql += ` WHERE status = $${params.length}`;
    }
    sql += ' ORDER BY created_at DESC';

    try {
        const requestResult = await pool.query(sql, params);
        let requests = requestResult.rows;

        // Enrich with user info
        if (requests.length > 0) {
            const userIds = [...new Set(requests.map(r => r.user_id))];
            const userResult = await pool.query(
                'SELECT id, fullname, phone FROM users WHERE id = ANY($1::bigint[])',
                [userIds]
            );
            const users = userResult.rows;

                const userMap = new Map(users.map(u => [u.id, u]));
                requests = requests.map(r => {
                    const user = userMap.get(r.user_id);
                    return { 
                        ...r, 
                        optionalPdfsBase64: r.optionalPdfsBase64 ? JSON.parse(r.optionalPdfsBase64) : [],
                        userFullname: user ? user.fullname : 'Unknown', 
                        userPhone: user ? user.phone : '' 
                    };
                });

                res.json({ success: true, requests });
        } else {
            res.json({ success: true, requests: [] });
        }
    } catch (error) {
        console.error('❌ [FUND REQUEST GET ALL] Error:', error);
        res.status(500).json({ success: false, message: 'Server error: ' + error.message, requests: [] });
    }
});

// Get user's fund cause requests
router.get('/requests/:userId', async (req, res) => {
    const { userId } = req.params;
    const { status } = req.query;

    let sql = `SELECT *,
               userphone AS "userPhone", firstname AS "firstName", lastname AS "lastName",
               nationalid AS "nationalId", idpdfbase64 AS "idPdfBase64",
               photopdfbase64 AS "photoPdfBase64", optionalpdfsbase64 AS "optionalPdfsBase64",
               adminnote AS "adminNote", approvedamount AS "approvedAmount",
               goalamount AS "goalAmount", gamingamount AS "gamingAmount",
               directamount AS "directAmount"
               FROM fund_requests WHERE user_id = $1`;
    const params = [userId];
    
    if (status && status !== 'all') {
        params.push(status);
        sql += ` AND status = $${params.length}`;
    }
    sql += ' ORDER BY created_at DESC';

    try {
        const { rows } = await pool.query(sql, params);
        const requests = rows.map(r => ({
            ...r,
            optionalPdfsBase64: r.optionalPdfsBase64 ? JSON.parse(r.optionalPdfsBase64) : []
        }));
        res.json({ success: true, requests });
    } catch (error) {
        console.error('❌ [FUND REQUEST GET USER] Error:', error);
        res.status(500).json({ success: false, message: 'Server error: ' + error.message, requests: [] });
    }
});

router.get('/my-requests', requireFundUser, async (req, res) => {
    try {
        const { rows } = await pool.query(
        `SELECT id, user_id, username, firstName, lastName, age, sex, city, nationality,
                nationalId, category, reason, status, adminNote, approvedAmount, goalAmount,
                gamingAmount, directAmount, completed, linked_post_id AS "causeId", created_at, updated_at
         FROM fund_requests
         WHERE user_id = $1
         ORDER BY created_at DESC`,
        [req.fundUserId]
        );
        return res.json({ success: true, requests: rows || [] });
    } catch (error) {
        console.error('Could not load cause requests for the signed-in player:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load your cause requests.' });
    }
});

// Approve fund cause request (admin) - creates a new cause and adds to wallet
router.post('/requests/:requestId/approve', async (req, res) => {
    const requestId = Number.parseInt(req.params.requestId, 10) || 0;
    const { approvedAmount, adminNote } = req.body || {};
    const amount = Number.parseFloat(approvedAmount) || 0;

    let client;
    let transactionOpen = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionOpen = true;

        const requestResult = await client.query(
            `SELECT *, firstname AS "firstName", lastname AS "lastName",
                    gamingamount AS "gamingAmount", directamount AS "directAmount"
             FROM fund_requests WHERE id = $1 FOR UPDATE`,
            [requestId]
        );
        const request = requestResult.rows[0];
        if (!request) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.json({ success: false, message: 'Request not found' });
        }
        if (request.status === 'approved') {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.json({ success: false, message: 'Request already approved' });
        }

        const userResult = await client.query(
            'SELECT * FROM users WHERE id = $1 FOR UPDATE',
            [request.user_id]
        );
        const user = userResult.rows[0];
        if (!user) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.json({ success: false, message: 'User not found' });
        }
        if (amount <= 0) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.json({ success: false, message: 'Approved amount must be greater than 0' });
        }

        await client.query(
            `UPDATE fund_requests SET status = 'approved', approvedAmount = $1,
             adminNote = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [amount, adminNote || '', requestId]
        );
        const causeName = request.firstName + ' ' + request.lastName + "'s Cause";
        const causeResult = await client.query(
            `INSERT INTO fund_causes
                (category, icon, name, description, goal, baseline_raised, baseline_donors,
                 visible, contact_name, contact_phone, contact_status, created_by_request,
                 request_user_id, created_at, updated_at)
             VALUES ($1, '💝', $2, $3, $4, 0, 0, 1, $5, '', 'active', $6, $7,
                     CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             RETURNING id`,
            [request.category, causeName, request.reason, amount,
                request.firstName + ' ' + request.lastName, requestId, request.user_id]
        );
        const newCauseId = causeResult.rows[0].id;

        const askedGaming = Math.max(0, Number.parseFloat(request.gamingAmount) || 0);
        const askedDirect = Math.max(0, Number.parseFloat(request.directAmount) || 0);
        const askedTotal = askedGaming + askedDirect;
        let gamingPortion = 0;
        let directPortion = amount;
        if (askedTotal > 0) {
            const scale = askedTotal > amount ? amount / askedTotal : 1;
            gamingPortion = Math.round(askedGaming * scale * 100) / 100;
            directPortion = Math.round(askedDirect * scale * 100) / 100;
        }

        const oldBalance = Number.parseFloat(user.balance) || 0;
        const newBalance = Math.round((oldBalance + directPortion) * 100) / 100;
        await client.query(
            'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [newBalance, user.id]
        );
        await client.query(
            `INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference,
                 balance_before, balance_after, request_id, status, created_at)
             VALUES ($1, $2, 'deposit', $3, 'fund_request_approved', $4, $5, $6, $7,
                     'completed', CURRENT_TIMESTAMP)`,
            [user.id, user.username || user.fullname, directPortion, adminNote || '',
                oldBalance, newBalance, requestId]
        );
        if (gamingPortion > 0) {
            await client.query(
                `INSERT INTO fund_donations
                    (user_id, user_name, cause_id, cause_name, category, amount, source,
                     note, balance_after, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, 'auto', $7, $8, CURRENT_TIMESTAMP)`,
                [user.id, user.username || user.fullname, newCauseId, causeName, request.category,
                    gamingPortion, 'Fund request #' + requestId + ' approved: gaming portion', newBalance]
            );
        }
        await client.query(
            'UPDATE fund_pool SET balance = balance + $1, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
            [amount]
        );

        await client.query('COMMIT');
        transactionOpen = false;
        await settleDeferredMerchantProfits();
        console.log(`✅ [FUND REQUEST APPROVE] Request #${requestId} approved for ${amount} ETB, cause #${newCauseId} created (gaming ${gamingPortion}, direct ${directPortion})`);
        res.json({
            success: true,
            message: 'Request approved successfully',
            causeId: newCauseId,
            newBalance,
            approvedAmount: amount,
            gamingAmount: gamingPortion,
            directAmount: directPortion
        });
    } catch (error) {
        if (transactionOpen && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('❌ [FUND REQUEST APPROVE] rollback error:', rollbackError.message);
            }
        }
        console.error('❌ [FUND REQUEST APPROVE] transaction failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Server error: ' + error.message });
    } finally {
        if (client) client.release();
    }
});

// Reject fund cause request (admin)
router.post('/requests/:requestId/reject', async (req, res) => {
    const { requestId } = req.params;
    const { adminNote } = req.body;

    try {
        const result = await pool.query(
            `UPDATE fund_requests SET status = 'rejected', adminNote = $1,
             updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [adminNote || '', requestId]
        );
        if (result.rowCount === 0) {
            return res.json({ success: false, message: 'Request not found' });
        }
        res.json({ success: true, message: 'Request rejected' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error: ' + error.message });
    }
});

// Mark fund request as completed (when linked cause achieves goal)
router.post('/requests/:requestId/complete', async (req, res) => {
    const { requestId } = req.params;
    const { linkedPostId } = req.body;

    try {
        const result = await pool.query(
            `UPDATE fund_requests SET completed = 1, linked_post_id = $1,
             updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [linkedPostId || null, requestId]
        );
        if (result.rowCount === 0) return res.json({ success: false, message: 'Request not found' });
        res.json({ success: true, message: 'Request marked as completed' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error: ' + error.message });
    }
});

// DELETE /requests/:id - delete a fund request
router.delete('/requests/:id', async (req, res) => {
    const requestId = parseInt(req.params.id) || 0;

    if (!requestId) {
        return res.json({ success: false, message: 'Request ID is required' });
    }

    try {
        const result = await pool.query('DELETE FROM fund_requests WHERE id = $1 RETURNING id', [requestId]);
        if (!result.rows[0]) return res.json({ success: false, message: 'Request not found' });
        console.log(`🗑️ [FUND REQUEST DELETE] Request #${requestId} deleted`);
        res.json({ success: true, message: 'Fund request deleted successfully' });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// Create tables on load. The router middleware above awaits this before
// dispatching any request; the catch handler prevents a process-level
// unhandled-rejection warning while preserving the rejected promise.
fundSchemaInitialization = initTables();
fundSchemaInitialization.catch(() => {});

module.exports = router;