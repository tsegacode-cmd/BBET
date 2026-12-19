const crypto = require('crypto');
const express = require('express');
const db = require('../database/db').pool;
const authToken = require('./auth-token');
const corepayStore = require('./corepay-store');
const paymentLimits = require('./payment-limits');
const agentPaymentLimits = require('./agent-payment-limits');
const { sendInlineFile } = require('./inline-file');
const childStore = require('./agent-child-store');
const cashierRedKeno = require('./cashier-redkeno-api');
const cashierGameWallet = require('./cashier-game-wallet');
const ticketExpiry = require('./unclaimed-ticket-expiry');
const brandQr = require('./brand-qr');
const sportsbookTaxSettings = require('./sportsbook-tax-settings');
const referralAPI = require('./referral-api');
const { normalizeEthiopianPhone } = require('./ethiopian-phone');

const router = express.Router();
let ticketExpirySchemaReady;
async function ensureTicketExpirySchema() {
    if (!ticketExpirySchemaReady) ticketExpirySchemaReady = ticketExpiry.ensureSchema(db);
    return ticketExpirySchemaReady;
}
const COOKIE_NAME = 'agent_portal_session';
const ADMIN_COOKIE_NAME = 'admin_agent_portal_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MASTER_AGENT_ROLE = 'master_agent';
const AGENT_ROLE = 'agent';
const AGENT_PORTAL_ROLES = new Set([MASTER_AGENT_ROLE, 'own_shop']);
const AGENT_SESSION_ROLES = new Set([...AGENT_PORTAL_ROLES, AGENT_ROLE]);
const AGENT_WALLET_ROLES = new Set([...AGENT_PORTAL_ROLES, AGENT_ROLE]);
const MERCHANT_AGENT_ROLES = new Set([...AGENT_PORTAL_ROLES, AGENT_ROLE]);
let agentTransferSchemaReady;
const CASHIER_GAME_KEYS = new Set([
    'sportsbook', 'red-keno', 'spin-win-vr', 'bingo', 'virtual-football',
    'dog-racing', 'horse-racing', 'car-racing'
]);
const MAX_WALLET_RECEIPT_BYTES = 1_500_000;
const WALLET_RECEIPT_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp']);
const MAX_WITHDRAWAL_RECEIPT_BYTES = 1_500_000;
function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const ETHIOPIAN_BANK_NAMES = new Set([
    'Abay Bank',
    'Addis International Bank',
    'Ahadu Bank',
    'Amhara Bank',
    'Awash Bank',
    'BOA',
    'Bank of Abyssinia',
    'Berhan Bank',
    'Bunna Bank',
    'Commercial Bank of Ethiopia (CBE)',
    'Cooperative Bank of Oromia',
    'Dashen Bank',
    'Debub Global Bank',
    'Enat Bank',
    'Gadaa Bank',
    'Hibret Bank',
    'Hijra Bank',
    'Lion International Bank',
    'Nib International Bank',
    'Omo Bank',
    'Oromia International Bank',
    'Rammis Bank',
    'Shabelle Bank',
    'Sidama Bank',
    'Siket Bank',
    'Siinqee Bank',
    'SIINQEE',
    'Tsehay Bank',
    'Tsedey Bank',
    'United Bank',
    'Wegagen Bank',
    'Goh Betoch Bank',
    'ZamZam Bank',
    'Zemen Bank',
    'ZEMEN',
    'Zemen Bank'
]);
const ETHIOPIAN_WALLET_NAMES = new Set([
    'Amole (Dashen Bank)',
    'COOPAYEBIRR',
    'Coopay (Cooperative Bank of Oromia)',
    'HelloCash',
    'Kacha',
    'M-Birr',
    'M-PESA',
    'MPESA',
    'Yaya Wallet'
]);
const ETHIOPIAN_PAYMENT_ACCOUNT_NAMES = new Set([
    ...ETHIOPIAN_BANK_NAMES,
    ...ETHIOPIAN_WALLET_NAMES
]);
const ETHIOPIAN_WALLET_PAYOUT_NAMES = new Set([
    ...ETHIOPIAN_PAYMENT_ACCOUNT_NAMES,
    'Telebirr',
    'KAAFIEBIRR',
    'E-Birr',
    'CBE Birr',
    'BOA',
    'MPESA',
    'ZEMEN',
    'SIINQEE'
]);

function parseCorepayPaymentAccountInput(body) {
    const source = body && typeof body === 'object' ? body : {};
    const provider = typeof source.provider === 'string' ? source.provider : '';
    const bankName = typeof source.bankName === 'string' ? source.bankName.trim() : '';
    const customProvider = source.customProvider === true;
    const accountHolder = typeof source.accountHolder === 'string' ? source.accountHolder.trim() : '';
    const accountNumber = typeof source.accountNumber === 'string' ? source.accountNumber.trim() : '';
    if (!['telebirr', 'ebirr', 'cbe', 'bank'].includes(provider) ||
        (provider === 'bank'
            ? (!bankName || bankName.length > 80 ||
                (!customProvider && !ETHIOPIAN_PAYMENT_ACCOUNT_NAMES.has(bankName)))
            : Boolean(bankName) || customProvider) ||
        !accountHolder || accountHolder.length > 100 ||
        !accountNumber || accountNumber.length > 80) {
        return null;
    }
    return { provider, bankName, accountHolder, accountNumber };
}

router.use(express.json({ limit: '2mb' }));

async function ensureAgentTransferSchema() {
    if (!agentTransferSchemaReady) {
        agentTransferSchemaReady = db.query(`
            CREATE TABLE IF NOT EXISTS agent_wallet_transfers (
                id BIGSERIAL PRIMARY KEY,
                sender_id BIGINT NOT NULL REFERENCES users(id),
                recipient_id BIGINT NOT NULL REFERENCES users(id),
                amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
                sender_balance_after NUMERIC(12, 2) NOT NULL,
                recipient_balance_after NUMERIC(12, 2) NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_agent_wallet_transfers_sender
                ON agent_wallet_transfers(sender_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_agent_wallet_transfers_recipient
                ON agent_wallet_transfers(recipient_id, created_at DESC);
        `);
    }
    return agentTransferSchemaReady;
}

function agentPasswordMatches(storedPassword, suppliedPassword) {
    const stored = String(storedPassword || '');
    if (/^[a-f0-9]{64}$/i.test(stored)) {
        return crypto.timingSafeEqual(
            crypto.createHash('sha256').update(suppliedPassword).digest(),
            Buffer.from(stored, 'hex')
        );
    }

    const storedBytes = Buffer.from(stored);
    const suppliedBytes = Buffer.from(suppliedPassword);
    return storedBytes.length === suppliedBytes.length &&
        crypto.timingSafeEqual(storedBytes, suppliedBytes);
}

function parseWalletReceipt(value) {
    if (value == null || value === '') return { mime: null, data: null };
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_WALLET_RECEIPT_BYTES * 4 / 3) + 128) {
        throw new Error('Choose a JPG, PNG, GIF, WEBP, or BMP receipt smaller than 1.5 MB');
    }
    const match = value.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match || !WALLET_RECEIPT_MIME_TYPES.has(match[1].toLowerCase())) {
        throw new Error('Receipt must be a JPG, PNG, GIF, WEBP, or BMP image');
    }
    const data = Buffer.from(match[2], 'base64');
    const mime = match[1].toLowerCase();
    const isJpeg = mime === 'image/jpeg' && data.length >= 4 &&
        data[0] === 0xff && data[1] === 0xd8 && data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9;
    const isPng = mime === 'image/png' &&
        data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isGif = mime === 'image/gif' && data.length >= 6 &&
        ['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('ascii'));
    const isWebp = mime === 'image/webp' && data.length >= 12 &&
        data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP';
    const isBmp = mime === 'image/bmp' && data.length >= 2 && data[0] === 0x42 && data[1] === 0x4d;
    if (data.length > MAX_WALLET_RECEIPT_BYTES || (!isJpeg && !isPng && !isGif && !isWebp && !isBmp)) {
        throw new Error('The uploaded image does not match its supported JPG, PNG, GIF, WEBP, or BMP file type');
    }
    return { mime, data };
}

function parseWithdrawalPayoutReceipt(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_WITHDRAWAL_RECEIPT_BYTES * 4 / 3) + 128) {
        throw new Error('Choose a JPG, PNG, or PDF payout receipt smaller than 1.5 MB');
    }
    const match = value.match(/^data:(image\/(?:jpeg|png)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match) throw new Error('Payout receipt must be a JPG, PNG, or PDF file');
    const mime = match[1].toLowerCase();
    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > MAX_WITHDRAWAL_RECEIPT_BYTES) {
        throw new Error('Payout receipt must be smaller than 1.5 MB');
    }
    const valid = mime === 'image/jpeg'
        ? data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 &&
            data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9
        : mime === 'image/png'
            ? data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : data.subarray(0, 5).toString('ascii') === '%PDF-';
    if (!valid) throw new Error('Payout receipt content does not match its JPG, PNG, or PDF file type');
    return { mime, data };
}

function validateFinanceDateTime(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return null;
    const timestamp = Date.parse(`${value.replace(' ', 'T')}Z`);
    return Number.isFinite(timestamp) &&
        new Date(timestamp).toISOString().slice(0, 19).replace('T', ' ') === value
        ? value
        : null;
}

async function getAgentFromRequest(req) {
    if (Object.prototype.hasOwnProperty.call(req, 'agentPortalUser')) return req.agentPortalUser;
    const requestedPortal = req.headers['x-agent-portal'] === 'admin' ||
        (req.query && req.query.portal === 'admin') ||
        (req.body && req.body.portal === 'admin')
        ? 'admin'
        : 'primary';
    const preferredCookieName = requestedPortal === 'admin' ? ADMIN_COOKIE_NAME : COOKIE_NAME;
    const cookies = (req.headers.cookie || '').split(';').map(part => part.trim());
    let cookieName = preferredCookieName;
    let cookie = cookies.find(part => part.startsWith(`${cookieName}=`));
    if (!cookie && requestedPortal === 'admin') {
        cookieName = COOKIE_NAME;
        cookie = cookies.find(part => part.startsWith(`${cookieName}=`));
    }
    if (!cookie) return null;

    let token;
    try {
        token = decodeURIComponent(cookie.slice(cookieName.length + 1));
    } catch (error) {
        return null;
    }
    if (!token) return null;

    const claims = await new Promise(resolve => authToken.verify(token, (payload, error) =>
        resolve(error ? null : payload)));
    const userId = claims && Number(claims.uid);
    if (!claims || claims.scope !== 'agent-portal' ||
        !AGENT_SESSION_ROLES.has(claims.role) ||
        (requestedPortal === 'admin' && claims.role !== AGENT_ROLE) ||
        (requestedPortal === 'primary' && !AGENT_PORTAL_ROLES.has(claims.role)) ||
        !Number.isSafeInteger(userId) || userId < 1) return null;
    req.agentPortalCookieName = cookieName;

    await childStore.ensureSchema();
    await corepayStore.ready;
    const result = await db.query(`SELECT id, username, fullname, phone, balance, role, parent_agent_id,
            COALESCE(corepay_visible, TRUE) AS corepay_visible,
            merchant_id, COALESCE(merchant_access_enabled, FALSE) AS merchant_access_enabled,
            COALESCE(must_change_password, FALSE) AS must_change_password
        FROM users
        WHERE id = $1::bigint AND role = $2::text AND COALESCE(status, 'active') = 'active'`,
    [userId, claims.role]);
    const user = result.rows[0];
    if (!user) return null;
    const [accountOpenerVisible, unclaimedReportsVisible] = await Promise.all([
        childStore.getAccountOpenerEnabled(user.id),
        childStore.getUnclaimedReportsEnabled(user.id)
    ]);
    return {
        id: user.id,
        username: user.username,
        fullname: user.fullname,
        phone: user.phone || '',
        role: user.role,
        parentAgentId: user.parent_agent_id || null,
        balance: Number(user.balance) || 0,
        corepayVisible: user.corepay_visible === true,
        merchantId: user.merchant_id || '',
        merchantAccessEnabled: user.merchant_access_enabled === true,
        mustChangePassword: user.must_change_password === true,
        accountOpenerVisible,
        unclaimedReportsVisible
    };
}

router.use(async (req, res, next) => {
    if (['/login', '/session', '/logout', '/account/password'].includes(req.path)) return next();
    try {
        const agent = await getAgentFromRequest(req);
        req.agentPortalUser = agent;
        if (agent && agent.mustChangePassword) {
            return res.status(403).json({
                success: false,
                code: 'PASSWORD_CHANGE_REQUIRED',
                message: 'Change your temporary password before using the Agent portal.'
            });
        }
        return next();
    } catch (error) {
        console.error('Could not verify the Agent password-change requirement:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the Agent session.' });
    }
});

router.post('/account/password', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
        if (!currentPassword || newPassword.length < 8 || newPassword.length > 256) {
            return res.status(400).json({
                success: false,
                message: 'Enter your current password and a new password with at least 8 characters.'
            });
        }
        if (newPassword === currentPassword) {
            return res.status(400).json({ success: false, message: 'Choose a new password different from your current password.' });
        }
        const account = await db.query('SELECT password FROM users WHERE id = $1::bigint', [agent.id]);
        if (!account.rows[0] || !agentPasswordMatches(account.rows[0].password, currentPassword)) {
            return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
        }
        await db.query(`UPDATE users
            SET password = $1::text, must_change_password = FALSE, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2::bigint`,
        [crypto.createHash('sha256').update(newPassword).digest('hex'), agent.id]);
        res.json({ success: true, message: 'Password changed successfully.' });
    } catch (error) {
        console.error('Could not change Agent password:', error.message);
        res.status(500).json({ success: false, message: 'Could not change your password.' });
    }
});

router.post('/login', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const adminPortal = body.portal === 'admin';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
        return res.status(401).json({ success: false, message: 'Invalid username or password' });
    }

    let account;
    try {
        await childStore.ensureSchema();
        const result = await db.query(`SELECT id, username, password, fullname, role,
                COALESCE(must_change_password, FALSE) AS must_change_password
            FROM users
            WHERE LOWER(username) = LOWER($1::text) AND role = ANY($2::text[])
              AND COALESCE(status, 'active') = 'active'`,
        [username, adminPortal ? [AGENT_ROLE] : [MASTER_AGENT_ROLE, 'own_shop']]);
        account = result.rows[0];
    } catch (error) {
        console.error('Could not look up agent portal account:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the agent account' });
    }
    if (!account || !agentPasswordMatches(account.password, password)) {
        return res.status(401).json({ success: false, message: 'Invalid username or password' });
    }

    authToken.sign({
        uid: account.id,
        uname: account.username,
        role: account.role,
        scope: 'agent-portal'
    }, '24h', (token, error) => {
        if (error || !token) {
            console.error('Could not issue agent portal session:', error || 'Token not created');
            return res.status(500).json({ success: false, message: 'Could not start an agent session' });
        }

        res.cookie(adminPortal ? ADMIN_COOKIE_NAME : COOKIE_NAME, token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: SESSION_TTL_MS,
            path: '/api/agent-portal'
        });
        res.json({
            success: true,
            user: {
                username: account.username,
                fullname: account.fullname,
                role: account.role,
                mustChangePassword: account.must_change_password === true
            }
        });
    });
});

router.get('/session', (req, res) => {
    getAgentFromRequest(req).then(agent => {
        if (!agent) {
            res.status(401).json({ success: false, message: 'Sign in to continue' });
            return;
        }
        if (agent.role === AGENT_ROLE && req.query.portal !== 'admin') {
            res.status(403).json({
                success: false,
                message: 'Child Agent accounts must use the Admin Agent portal.'
            });
            return;
        }
        if (req.query.portal === 'admin' && agent.role !== AGENT_ROLE) {
            res.status(403).json({
                success: false,
                message: 'The Admin Agent portal is only for Agent accounts created by a Master Agent.'
            });
            return;
        }
        res.json({ success: true, user: agent });
    }).catch(error => {
        console.error('Could not load agent portal session:', error.message);
        res.status(500).json({ success: false, message: 'Could not verify the agent session' });
    });

    router.get('/brand-qr', async (req, res) => {
        try {
            const agent = await getAgentFromRequest(req);
            if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
            return brandQr.sendBrandQr(req, res);
        } catch (error) {
            console.error('Could not verify agent session for brand QR:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load the brand QR code.' });
        }
    });
});

router.get('/my-shop/cashiers', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }

        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const cashierId = req.query.cashierId ? Number(req.query.cashierId) : null;
        if ((req.query.from && !from) || (req.query.to && !to) ||
            (from && to && to <= from) ||
            (req.query.cashierId && (!Number.isSafeInteger(cashierId) || cashierId < 1))) {
            return res.status(400).json({ success: false, message: 'Invalid My Shop analysis filters' });
        }

        const conditions = ['owner_user_id = $1::bigint'];
        const params = [agent.id];
        if (cashierId) {
            params.push(cashierId);
            conditions.push(`id = $${params.length}::bigint`);
        }
        const where = `WHERE ${conditions.join(' AND ')}`;
        const summaryConditions = conditions.slice();
        const summaryParams = params.slice();
        if (from) {
            summaryParams.push(from);
            summaryConditions.push(`CAST(created_at AS TIMESTAMPTZ) >= $${summaryParams.length}::timestamptz`);
        }
        if (to) {
            summaryParams.push(to);
            summaryConditions.push(`CAST(created_at AS TIMESTAMPTZ) < $${summaryParams.length}::timestamptz`);
        }
        const summaryWhere = `WHERE ${summaryConditions.join(' AND ')}`;
        await cashierGameWallet.ensureSchema(db);
        const cashiersResult = await db.query(`        SELECT id, full_name, username, phone, shop_name, location,
            status, float_balance, package_balance, package_mode, red_keno_balance, customer_deposits_enabled,
            unclaimed_reports_enabled, corepay_enabled, created_at
            FROM agent_cashiers ${where}
            ORDER BY created_at DESC, id DESC`, params);
        const cashiers = cashiersResult.rows;
        const gameWalletsByCashier = new Map();
        const walletsResult = await db.query(`SELECT w.cashier_id, w.game_key, w.package_balance
            FROM cashier_game_wallets w
            JOIN agent_cashiers c ON c.id = w.cashier_id
            WHERE c.owner_user_id = $1::bigint ORDER BY w.game_key`, [agent.id]);
        walletsResult.rows.forEach(wallet => {
            if (!gameWalletsByCashier.has(wallet.cashier_id)) gameWalletsByCashier.set(wallet.cashier_id, []);
            gameWalletsByCashier.get(wallet.cashier_id).push({
                gameKey: wallet.game_key,
                packageBalance: Number(wallet.package_balance) || 0
            });
        });
        cashiers.forEach(cashier => {
            cashier.gameWallets = gameWalletsByCashier.get(cashier.id) || [];
        });
        const cashierOptionsResult = await db.query(`SELECT id, full_name, username, status
            FROM agent_cashiers WHERE owner_user_id = $1::bigint
            ORDER BY LOWER(full_name), id`, [agent.id]);
        const cashierOptions = cashierOptionsResult.rows;
        const summaryResult = await db.query(`SELECT COUNT(*) AS cashier_count,
                SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count,
                COALESCE(SUM(float_balance), 0) AS total_float,
                COALESCE(SUM(red_keno_balance), 0) AS total_red_keno_balance
            FROM agent_cashiers ${summaryWhere}`, summaryParams);
        const summary = summaryResult.rows[0];
        const taxConditions = ['c.owner_user_id = $1::bigint'];
        const taxParams = [agent.id];
        if (cashierId) {
            taxParams.push(cashierId);
            taxConditions.push(`c.id = $${taxParams.length}::bigint`);
        }
        if (from) {
            taxParams.push(from);
            taxConditions.push(`CAST(t.created_at AS TIMESTAMPTZ) >= $${taxParams.length}::timestamptz`);
        }
        if (to) {
            taxParams.push(to);
            taxConditions.push(`CAST(t.created_at AS TIMESTAMPTZ) < $${taxParams.length}::timestamptz`);
        }
        const taxResult = await db.query(`SELECT COALESCE(SUM(t.tax_amount), 0) AS tax_total,
                COALESCE(SUM(CASE WHEN t.tax_basis IN ('stake', 'dual') THEN t.stake ELSE 0 END), 0) AS stake_taxable_stake,
                COALESCE(SUM(t.stake_tax_amount), 0) AS stake_tax_total,
                COALESCE(SUM(CASE WHEN t.tax_basis IN ('gross_potential_win', 'dual') THEN t.gross_potential_win ELSE 0 END), 0) AS win_taxable_wins,
                COALESCE(SUM(t.win_tax_amount), 0) AS win_tax_total
            FROM cashier_sportsbook_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            WHERE ${taxConditions.join(' AND ')}`, taxParams);
        const sportsbookTax = taxResult.rows[0];

        res.json({
            success: true,
            cashiers,
            cashierOptions,
            summary: {
                cashierCount: Number(summary.cashier_count) || 0,
                activeCount: Number(summary.active_count) || 0,
                totalFloat: Number(summary.total_float) || 0,
                totalRedKenoBalance: Number(summary.total_red_keno_balance) || 0,
                sportsbookTax: Number(sportsbookTax.tax_total) || 0,
                sportsbookTaxableStake: Number(sportsbookTax.stake_taxable_stake) || 0,
                sportsbookStakeTax: Number(sportsbookTax.stake_tax_total) || 0,
                sportsbookTaxableWins: Number(sportsbookTax.win_taxable_wins) || 0,
                sportsbookWinTax: Number(sportsbookTax.win_tax_total) || 0,
                ...await sportsbookTaxSettings.getTaxRates(db),
                taxRatePercent: await sportsbookTaxSettings.getTaxRatePercent(db)
            }
        });
    } catch (error) {
        console.error('Could not load agent shop cashiers:', error.message);
        res.status(500).json({ success: false, message: 'Could not load shop cashiers' });
    }
});

router.get('/my-shop/cashiers/:id/game-risk', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const cashierId = Number(req.params.id);
        const gameKey = String(req.query.gameKey || '');
        if (!Number.isSafeInteger(cashierId) || cashierId < 1 || !CASHIER_GAME_KEYS.has(gameKey)) {
            return res.status(400).json({ success: false, message: 'Choose a valid cashier and game.' });
        }
        await cashierGameWallet.ensureSchema(db);
        const settingsResult = await db.query(`SELECT w.max_ticket_stake, w.max_daily_stake,
                w.agent_max_ticket_stake, w.agent_max_daily_stake
            FROM agent_cashiers c
            LEFT JOIN cashier_game_wallets w ON w.cashier_id = c.id AND w.game_key = $1::text
            WHERE c.id = $2::bigint AND c.owner_user_id = $3::bigint`, [gameKey, cashierId, agent.id]);
        const settings = settingsResult.rows[0];
        if (!settings) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            gameKey,
            limits: {
                rootMaxTicketStake: settings.max_ticket_stake == null ? null : Number(settings.max_ticket_stake),
                rootMaxDailyStake: settings.max_daily_stake == null ? null : Number(settings.max_daily_stake),
                agentMaxTicketStake: settings.agent_max_ticket_stake == null ? null : Number(settings.agent_max_ticket_stake),
                agentMaxDailyStake: settings.agent_max_daily_stake == null ? null : Number(settings.agent_max_daily_stake)
            }
        });
    } catch (error) {
        console.error('Could not load cashier game risk limits:', error.message);
        res.status(500).json({ success: false, message: 'Could not load cashier game risk limits.' });
    }
});

router.put('/my-shop/cashiers/:id/game-risk', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const cashierId = Number(req.params.id);
        const body = req.body || {};
        const gameKey = String(body.gameKey || '');
        const parseLimit = value => {
            if (value === null || value === undefined || value === '') return { value: null };
            const number = Number(value);
            if (!Number.isFinite(number) || number <= 0 || number > 1_000_000_000 ||
                Math.round(number * 100) !== number * 100) return { error: true };
            return { value: Math.round(number * 100) / 100 };
        };
        const maxTicketStake = parseLimit(body.maxTicketStake);
        const maxDailyStake = parseLimit(body.maxDailyStake);
        if (!Number.isSafeInteger(cashierId) || cashierId < 1 || !CASHIER_GAME_KEYS.has(gameKey) ||
            maxTicketStake.error || maxDailyStake.error) {
            return res.status(400).json({ success: false, message: 'Enter valid positive ETB limits with up to two decimals, or leave them blank to use Root caps.' });
        }
        await cashierGameWallet.ensureSchema(db);
        const client = await db.connect();
        let result;
        try {
            await client.query('BEGIN');
            const cashierResult = await client.query(`SELECT id FROM agent_cashiers
                WHERE id = $1::bigint AND owner_user_id = $2::bigint FOR UPDATE`, [cashierId, agent.id]);
            const cashier = cashierResult.rows[0];
            if (!cashier) {
                result = { error: 'Cashier account not found.', status: 404 };
            } else {
            const rootResult = await client.query(`SELECT max_ticket_stake, max_daily_stake
                FROM cashier_game_wallets WHERE cashier_id = $1::bigint AND game_key = $2::text`,
                [cashierId, gameKey]);
            const root = rootResult.rows[0] || {};
            if (root.max_ticket_stake != null && maxTicketStake.value != null &&
                maxTicketStake.value > Number(root.max_ticket_stake)) {
                result = { error: `Your max ticket stake cannot exceed Root's ${Number(root.max_ticket_stake).toFixed(2)} ETB cap.`, status: 409 };
            }
            if (!result && root.max_daily_stake != null && maxDailyStake.value != null &&
                maxDailyStake.value > Number(root.max_daily_stake)) {
                result = { error: `Your daily stake cap cannot exceed Root's ${Number(root.max_daily_stake).toFixed(2)} ETB cap.`, status: 409 };
            }
            if (!result) {
            await client.query(`INSERT INTO cashier_game_wallets
                (cashier_id, game_key, agent_max_ticket_stake, agent_max_daily_stake, updated_by, updated_at)
                VALUES ($1::bigint, $2::text, $3::double precision, $4::double precision, $5::text, CURRENT_TIMESTAMP)
                ON CONFLICT(cashier_id, game_key) DO UPDATE SET
                    agent_max_ticket_stake = excluded.agent_max_ticket_stake,
                    agent_max_daily_stake = excluded.agent_max_daily_stake,
                    updated_by = excluded.updated_by,
                    updated_at = CURRENT_TIMESTAMP`,
                [cashierId, gameKey, maxTicketStake.value, maxDailyStake.value, agent.fullname || agent.username]);
            result = { success: true };
            }
            }
            await client.query(result && result.error ? 'ROLLBACK' : 'COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier risk-limit rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({ success: true, message: 'Cashier risk limits saved. They can only tighten Root caps.' });
    } catch (error) {
        console.error('Could not save cashier game risk limits:', error.message);
        res.status(500).json({ success: false, message: 'Could not save cashier game risk limits.' });
    }
});

router.post('/my-shop/cashiers/:id/customer-deposits-permission', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const cashierId = Number(req.params.id);
        const enabled = req.body && req.body.enabled;
        if (!Number.isSafeInteger(cashierId) || cashierId < 1 || typeof enabled !== 'boolean') {
            return res.status(400).json({ success: false, message: 'Choose whether customer deposits are enabled.' });
        }
        const unclaimedReportsEnabled = req.body && req.body.unclaimedReportsEnabled;
        if (unclaimedReportsEnabled !== undefined && typeof unclaimedReportsEnabled !== 'boolean') {
            return res.status(400).json({ success: false, message: 'Choose whether unclaimed ticket reports are enabled.' });
        }
        const updated = unclaimedReportsEnabled === undefined
            ? await db.query(`UPDATE agent_cashiers SET customer_deposits_enabled = $1::integer,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = $2::bigint AND owner_user_id = $3::bigint`,
                [enabled ? 1 : 0, cashierId, agent.id])
            : await db.query(`UPDATE agent_cashiers
                SET customer_deposits_enabled = $1::integer, unclaimed_reports_enabled = $2::integer,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = $3::bigint AND owner_user_id = $4::bigint`,
                [enabled ? 1 : 0, unclaimedReportsEnabled ? 1 : 0, cashierId, agent.id]);
        if (!updated.rowCount) return res.status(404).json({ success: false, message: 'Your cashier account was not found' });
        res.json({
            success: true,
            enabled,
            unclaimedReportsEnabled,
            message: `Customer deposits ${enabled ? 'enabled' : 'disabled'} and unclaimed ticket reports ${
                unclaimedReportsEnabled === undefined
                    ? 'unchanged'
                    : unclaimedReportsEnabled ? 'enabled' : 'disabled'
            } for this cashier.`
        });
    } catch (error) {
        console.error('Could not update cashier permissions:', error.message);
        res.status(500).json({ success: false, message: 'Could not update cashier permissions' });
    }
});

router.post('/my-shop/package-mode', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const cashierId = body.cashierId == null || body.cashierId === '' ? null : validId(body.cashierId);
        const packageMode = body.packageMode === 'grand' ? 'shared' : body.packageMode === 'normal' ? 'per_game' : '';
        if (!packageMode || (body.cashierId != null && body.cashierId !== '' && !cashierId)) {
            return res.status(400).json({ success: false, message: 'Choose Normal or Grand package mode and a valid cashier.' });
        }
        await cashierGameWallet.ensureSchema(db);
        const client = await db.connect();
        let result;
        try {
            await client.query('BEGIN');
            const selection = cashierId
                ? await client.query(`SELECT id, full_name, package_mode, package_balance FROM agent_cashiers
                    WHERE id = $1::bigint AND owner_user_id = $2::bigint AND status = 'active' FOR UPDATE`,
                    [cashierId, agent.id])
                : await client.query(`SELECT id, full_name, package_mode, package_balance FROM agent_cashiers
                    WHERE owner_user_id = $1::bigint AND status = 'active' FOR UPDATE`, [agent.id]);
            const cashiers = selection.rows;
            if (!cashiers.length) {
                result = { error: 'No active cashier accounts were found.', status: 404 };
            } else {
                for (const cashier of cashiers) {
                    if (packageMode !== 'shared' && Number(cashier.package_balance) > 0 &&
                        cashier.package_mode === 'shared') {
                        result = { error: `Use or empty ${cashier.full_name}’s Grand package before switching to Normal mode.`, status: 409 };
                        break;
                    }
                }
                let movedPackageAmount = 0;
                const actorName = agent.fullname || agent.username;
                if (!result && packageMode === 'shared') {
                    for (const cashier of cashiers) {
                        if (cashier.package_mode === 'shared') continue;
                        const walletResult = await client.query(`SELECT game_key, package_balance
                            FROM cashier_game_wallets
                            WHERE cashier_id = $1::bigint AND package_balance > 0 FOR UPDATE`, [cashier.id]);
                        const wallets = walletResult.rows;
                        const movedAmount = Math.round(wallets.reduce((sum, wallet) =>
                            sum + (Number(wallet.package_balance) || 0), 0) * 100) / 100;
                        if (!movedAmount) continue;
                        movedPackageAmount += movedAmount;
                        for (const wallet of wallets) {
                            const amount = Math.round(Number(wallet.package_balance) * 100) / 100;
                            if (!amount) continue;
                            const cleared = await client.query(`UPDATE cashier_game_wallets
                                SET package_balance = 0, updated_at = CURRENT_TIMESTAMP
                                WHERE cashier_id = $1::bigint AND game_key = $2::text
                                  AND package_balance = $3::double precision`,
                                [cashier.id, wallet.game_key, amount]);
                            if (!cleared.rowCount) {
                                result = { error: `${cashier.full_name}’s ${wallet.game_key} package changed; refresh and try again.`, status: 409 };
                                break;
                            }
                            await client.query(`INSERT INTO cashier_game_wallet_ledger
                                (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
                                VALUES ($1::bigint, $2::text, 'refund', $3::double precision, 0, $4::text, $5::text)`,
                                [cashier.id, wallet.game_key, -amount, actorName,
                                    `Transferred to ${cashier.full_name}’s Grand package`]);
                        }
                        if (result) break;
                        const balanceResult = await client.query(`UPDATE agent_cashiers
                            SET package_balance = package_balance + $1::double precision,
                                updated_at = CURRENT_TIMESTAMP
                            WHERE id = $2::bigint AND owner_user_id = $3::bigint
                            RETURNING package_balance`, [movedAmount, cashier.id, agent.id]);
                        const balance = Number(balanceResult.rows[0] && balanceResult.rows[0].package_balance) || 0;
                        await client.query(`INSERT INTO cashier_game_wallet_ledger
                            (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
                            VALUES ($1::bigint, 'grand-package', 'allocation', $2::double precision,
                                    $3::double precision, $4::text, $5::text)`,
                            [cashier.id, movedAmount, balance, actorName,
                                'Transferred existing per-game package balances to Grand package']);
                    }
                }
                if (!result) {
                    await client.query(`UPDATE agent_cashiers SET package_mode = $1::text,
                        package_balance = CASE WHEN $1::text = 'per_game' THEN 0 ELSE package_balance END,
                        updated_at = CURRENT_TIMESTAMP WHERE owner_user_id = $2::bigint AND id = ANY($3::bigint[])`,
                        [packageMode, agent.id, cashiers.map(cashier => cashier.id)]);
                    result = { count: cashiers.length, movedPackageAmount };
                }
            }
            await client.query(result.error ? 'ROLLBACK' : 'COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier package-mode rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            count: result.count,
            packageMode: body.packageMode,
            message: `${body.packageMode === 'grand' ? 'Grand' : 'Normal'} package mode applied to ${result.count} cashier(s).${
                result.movedPackageAmount > 0
                    ? ` ${result.movedPackageAmount.toFixed(2)} ETB transferred from per-game balances.`
                    : ''
            }`
        });
    } catch (error) {
        console.error('Could not update agent cashier package mode:', error.message);
        res.status(500).json({ success: false, message: 'Could not update cashier package mode.' });
    }
});

router.post('/my-shop/wallet-mode', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const cashierId = body.cashierId == null || body.cashierId === '' ? null : validId(body.cashierId);
        const walletMode = body.walletMode;
        const gameKey = body.gameKey || 'all';
        if (!['package', 'cash'].includes(walletMode) || !['all', ...CASHIER_GAME_KEYS].includes(gameKey) ||
            (body.cashierId != null && body.cashierId !== '' && !cashierId)) {
            return res.status(400).json({ success: false, message: 'Choose a valid cashier, game, and wallet mode.' });
        }
        await cashierGameWallet.ensureSchema(db);
        const client = await db.connect();
        let result;
        try {
            await client.query('BEGIN');
            const cashiers = cashierId
                ? (await client.query(`SELECT id FROM agent_cashiers WHERE id = $1::bigint AND owner_user_id = $2::bigint AND status = 'active' FOR UPDATE`,
                    [cashierId, agent.id])).rows
                : (await client.query(`SELECT id FROM agent_cashiers WHERE owner_user_id = $1::bigint AND status = 'active' FOR UPDATE`,
                    [agent.id])).rows;
            if (!cashiers.length) {
                result = { error: 'No active cashier accounts were found.', status: 404 };
            } else {
            const save = `INSERT INTO cashier_wallet_modes
                (cashier_id, game_key, wallet_mode, updated_by, updated_at)
                VALUES ($1::bigint, $2::text, $3::text, $4::text, CURRENT_TIMESTAMP)
                ON CONFLICT(cashier_id, game_key) DO UPDATE SET
                    wallet_mode = excluded.wallet_mode, updated_by = excluded.updated_by,
                    updated_at = CURRENT_TIMESTAMP`;
            const actorName = agent.fullname || agent.username;
            for (const cashier of cashiers) {
                if (gameKey === 'all') {
                    await client.query(save, [cashier.id, 'all', walletMode, actorName]);
                    await client.query(`DELETE FROM cashier_wallet_modes
                        WHERE cashier_id = $1::bigint AND game_key != 'all'`, [cashier.id]);
                } else {
                    await client.query(`DELETE FROM cashier_wallet_modes
                        WHERE cashier_id = $1::bigint AND game_key = $2::text`, [cashier.id, gameKey]);
                    await client.query(save, [cashier.id, gameKey, walletMode, actorName]);
                }
            }
            result = { count: cashiers.length };
            }
            await client.query(result.error ? 'ROLLBACK' : 'COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier wallet-mode rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            count: result.count,
            walletMode,
            gameKey,
            message: `${walletMode === 'package' ? 'Package' : 'Cash'} mode applied to ${result.count} cashier(s)${
                gameKey === 'all' ? ' for all games' : ` for ${gameKey}`
            }.`
        });
    } catch (error) {
        console.error('Could not update cashier wallet mode:', error.message);
        res.status(500).json({ success: false, message: 'Could not update cashier wallet mode.' });
    }
});

router.get('/ticket-reports', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });

        const game = String(req.query.game || '').trim();
        const claimStatus = String(req.query.claimStatus || '').trim();
        const validGames = new Set([
            '', 'sportsbook', 'red-keno', 'spin-win-vr', 'bingo', 'virtual-football',
            'dog-racing', 'horse-racing', 'car-racing'
        ]);
        const search = String(req.query.search || '').trim().slice(0, 100);
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const cashierId = req.query.cashierId ? Number(req.query.cashierId) : null;
        const page = Number(req.query.page || 1);
        const pageSize = 10;
        if (!validGames.has(game) || !['', 'unclaimed'].includes(claimStatus) ||
            (req.query.from && !from) || (req.query.to && !to) ||
            (from && to && to <= from) ||
            (req.query.cashierId && (!Number.isSafeInteger(cashierId) || cashierId < 1)) ||
            !Number.isSafeInteger(page) || page < 1 || page > 1000000) {
            return res.status(400).json({ success: false, message: 'Choose valid ticket report filters' });
        }
        await ensureTicketExpirySchema();
        if (claimStatus === 'unclaimed' && !await childStore.getUnclaimedReportsEnabled(agent.id)) {
            return res.status(403).json({ success: false, message: 'Unclaimed ticket reports are disabled for this agent.' });
        }
        if (cashierId && !(await db.query(`SELECT id FROM agent_cashiers
            WHERE id = $1::bigint AND owner_user_id = $2::bigint`, [cashierId, agent.id])).rows.length) {
            return res.status(404).json({ success: false, message: 'Cashier account was not found' });
        }

        const reportRows = `
            SELECT 'sportsbook' AS game, t.ticket_code, t.id AS ticket_id, NULL::text AS round_id,
                   '' AS customer_name, c.full_name AS cashier_name, t.cashier_id, t.stake, t.payout,
                   t.status, NULLIF(t.created_at::text, '')::timestamptz AS created_at,
                   CASE WHEN t.status = 'won' THEN CASE WHEN t.payout > 0
                       THEN t.payout ELSE t.potential_win END ELSE 0 END AS win_amount,
                   CASE WHEN t.status = 'won' THEN 'unclaimed'
                        WHEN t.status = 'paid' THEN 'claimed' ELSE '' END AS claim_status,
                   NULL::integer AS card_id
            FROM cashier_sportsbook_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            WHERE c.owner_user_id = $1::bigint
            UNION ALL
            SELECT 'red-keno', COALESCE(p.paper_code, b.ticket_code), MIN(b.id), b.round::text,
                   '', c.full_name, b.cashier_id, SUM(b.stake), SUM(b.payout),
                   CASE WHEN SUM(b.payout) > 0 THEN 'won'
                        WHEN SUM(CASE WHEN b.status = 'open' THEN 1 ELSE 0 END) > 0 THEN 'open'
                        ELSE 'lost' END,
                   NULLIF(MIN(b.created_at)::text, '')::timestamptz,
                   SUM(CASE WHEN b.status = 'won' AND b.redeemed_at IS NULL THEN b.payout ELSE 0 END),
                   CASE WHEN SUM(CASE WHEN b.status = 'won' AND b.payout > 0
                       AND b.redeemed_at IS NULL THEN 1 ELSE 0 END) > 0 THEN 'unclaimed'
                        WHEN SUM(CASE WHEN b.status = 'won' AND b.payout > 0 THEN 1 ELSE 0 END) > 0
                            THEN 'claimed' ELSE '' END,
                   NULL::integer
            FROM cashier_red_keno_bets b
            JOIN agent_cashiers c ON c.id = b.cashier_id
            LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
            WHERE c.owner_user_id = $2::bigint
            GROUP BY b.cashier_id, c.full_name, COALESCE(p.paper_code, b.ticket_code), b.round
            UNION ALL
            SELECT 'spin-win-vr', t.ticket_code, t.id, t.round_id::text, t.customer_name,
                   c.full_name, t.cashier_id, t.stake, t.payout, t.status,
                   NULLIF(t.created_at::text, '')::timestamptz,
                   CASE WHEN t.status IN ('won', 'paid') THEN t.payout ELSE 0 END,
                   CASE WHEN t.status = 'won' THEN 'unclaimed'
                        WHEN t.status = 'paid' THEN 'claimed' ELSE '' END,
                   NULL::integer
            FROM cashier_spinwin_vr_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            WHERE c.owner_user_id = $3::bigint
            UNION ALL
            SELECT 'bingo', 'BINGO-' || b.id, b.id, b.round::text, b.player_name,
                   c.full_name, b.cashier_id, b.stake, b.payout,
                   CASE WHEN b.winner_rank IS NULL THEN 'open'
                        WHEN b.payout > 0 THEN 'won' ELSE 'lost' END,
                   NULLIF(b.created_at::text, '')::timestamptz,
                   CASE WHEN b.winner_rank IS NOT NULL THEN b.payout ELSE 0 END,
                   CASE WHEN b.winner_rank IS NOT NULL AND b.payout > 0 THEN 'claimed' ELSE '' END,
                   b.card_id::integer
            FROM cashier_bingo_bookings b
            JOIN agent_cashiers c ON c.id = b.cashier_id
            WHERE c.owner_user_id = $4::bigint
            UNION ALL
            SELECT 'virtual-football', t.ticket_code, t.id, t.round::text, '',
                   c.full_name, t.cashier_id, t.stake, t.payout, t.status,
                   NULLIF(t.created_at::text, '')::timestamptz,
                   CASE WHEN t.status IN ('won', 'paid') THEN t.payout ELSE 0 END,
                   CASE WHEN t.status = 'won' AND t.redeemed_at IS NULL THEN 'unclaimed'
                        WHEN t.status IN ('won', 'paid') THEN 'claimed' ELSE '' END,
                   NULL::integer
            FROM cashier_virtual_football_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            WHERE c.owner_user_id = $5::bigint
            UNION ALL
            SELECT CASE t.game WHEN 'dog' THEN 'dog-racing'
                               WHEN 'horse' THEN 'horse-racing' ELSE 'car-racing' END,
                   t.ticket_code, t.id, t.round::text, t.customer_name,
                   c.full_name, t.cashier_id, t.stake, t.payout, t.status,
                   NULLIF(t.created_at::text, '')::timestamptz,
                   CASE WHEN t.status IN ('won', 'paid') THEN t.payout ELSE 0 END,
                   CASE WHEN t.status = 'won' THEN 'unclaimed'
                        WHEN t.status = 'paid' THEN 'claimed' ELSE '' END,
                   NULL::integer
            FROM cashier_racing_tickets t
            JOIN agent_cashiers c ON c.id = t.cashier_id
            WHERE c.owner_user_id = $6::bigint
        `;
        const conditions = [];
        const params = Array(6).fill(agent.id);
        const addParam = (value, cast = 'text') => {
            params.push(value);
            return `$${params.length}::${cast}`;
        };
        if (game) {
            conditions.push(`game = ${addParam(game)}`);
        }
        if (cashierId) {
            conditions.push(`cashier_id = ${addParam(cashierId, 'bigint')}`);
        }
        if (search) {
            const searchParams = Array.from({ length: 4 }, () => addParam(`%${search}%`));
            conditions.push(`(ticket_code LIKE ${searchParams[0]} OR CAST(round_id AS TEXT) LIKE ${searchParams[1]}
                OR CAST(ticket_id AS TEXT) LIKE ${searchParams[2]} OR customer_name LIKE ${searchParams[3]})`);
        }
        if (claimStatus) {
            conditions.push(`claim_status = ${addParam(claimStatus)}`);
            conditions.push("CAST(CAST(created_at AS TIMESTAMPTZ) + INTERVAL '1 day' AS DATE) <= CURRENT_DATE");
        }
        if (from) {
            conditions.push(`CAST(created_at AS TIMESTAMPTZ) >= ${addParam(from, 'timestamptz')}`);
        }
        if (to) {
            conditions.push(`CAST(created_at AS TIMESTAMPTZ) < ${addParam(to, 'timestamptz')}`);
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const filteredRows = `SELECT * FROM (${reportRows}) AS report_rows ${where}`;
        const totalResult = await db.query(`SELECT COUNT(*) AS count FROM (${filteredRows})`, params);
        const total = Number((totalResult.rows[0] || {}).count) || 0;
        const totalsResult = await db.query(`SELECT COUNT(*) AS count, COALESCE(SUM(stake), 0) AS stake,
                COALESCE(SUM(payout), 0) AS payout, COALESCE(SUM(win_amount), 0) AS win_amount
            FROM (${filteredRows})`, params);
        const totals = totalsResult.rows[0] || {};
        const pageLimit = addParam(pageSize, 'integer');
        const pageOffset = addParam((page - 1) * pageSize, 'integer');
        const ticketResult = await db.query(`${filteredRows}
            ORDER BY created_at DESC, ticket_code DESC LIMIT ${pageLimit} OFFSET ${pageOffset}`, params);
        const tickets = await Promise.all(ticketResult.rows.map(async ticket => {
                const redemptionDeadline = await ticketExpiry.getDeadline(
                    db, ticket.game, Number(ticket.cashier_id), ticket.ticket_code, ticket.round_id
                );
                return {
                    game: ticket.game,
                    ticketCode: ticket.ticket_code,
                    ticketId: Number(ticket.ticket_id),
                    cardNumber: ticket.game === 'bingo' ? Number(ticket.card_id) : null,
                    round: ticket.round_id == null ? '' : Number(ticket.round_id),
                    customer: ticket.customer_name || '',
                    cashier: ticket.cashier_name || '',
                    stake: Number(ticket.stake) || 0,
                    payout: Number(ticket.payout) || 0,
                    winAmount: Number(ticket.win_amount) || 0,
                    claimStatus: ticket.claim_status,
                    status: ticket.status,
                    createdAt: ticket.created_at,
                    redemptionDeadline,
                    expired: ticketExpiry.isExpired(redemptionDeadline)
                };
            }));
        const cashierOptionsResult = await db.query(`SELECT id, full_name, username, package_mode
            FROM agent_cashiers
            WHERE owner_user_id = $1::bigint ORDER BY LOWER(full_name), id`, [agent.id]);
        const cashierOptions = cashierOptionsResult.rows;
        const cashierIds = cashierId ? [cashierId] : cashierOptions.map(cashier => cashier.id);
        const cashierIdParams = cashierIds.map(id => String(id));
        const cashierIdFilter = cashierIds.length
            ? `id IN (${cashierIds.map((_, index) => `$${index + 1}::bigint`).join(', ')})`
            : 'FALSE';
        const walletCashierIdFilter = cashierIds.length
            ? `w.cashier_id IN (${cashierIds.map((_, index) => `$${index + 1}::bigint`).join(', ')})`
            : 'FALSE';
        const sharedBalanceResult = await db.query(`SELECT COALESCE(SUM(package_balance), 0) AS balance
            FROM agent_cashiers WHERE ${cashierIdFilter} AND package_mode = 'shared'`, cashierIdParams);
        const sharedPackageBalance = Number((sharedBalanceResult.rows[0] || {}).balance) || 0;
        const gameParam = game ? `$${cashierIds.length + 1}::text` : null;
        const gameBalanceParams = game ? [...cashierIdParams, game] : cashierIdParams;
        const perGameResult = await db.query(`SELECT COALESCE(SUM(w.package_balance), 0) AS balance
            FROM cashier_game_wallets w
            JOIN agent_cashiers c ON c.id = w.cashier_id
            WHERE ${walletCashierIdFilter} AND c.package_mode = 'per_game'
              ${game ? `AND w.game_key = ${gameParam}` : ''}`, gameBalanceParams);
        const perGamePackageBalance = Number((perGameResult.rows[0] || {}).balance) || 0;
        const packageBalance = sharedPackageBalance + perGamePackageBalance;
        const selectedModes = cashierOptions
            .filter(cashier => !cashierId || Number(cashier.id) === cashierId)
            .map(cashier => cashier.package_mode || 'per_game');
        const packageMode = selectedModes.length && selectedModes.every(mode => mode === selectedModes[0])
            ? selectedModes[0]
            : selectedModes.length ? 'mixed' : 'per_game';
        const cashBalanceResult = game === 'red-keno'
            ? await db.query(`SELECT COALESCE(SUM(red_keno_balance), 0) AS balance
                FROM agent_cashiers WHERE ${cashierIdFilter}`, cashierIdParams)
            : await db.query(`SELECT COALESCE(SUM(float_balance${game ? '' : ' + red_keno_balance'}), 0) AS balance
                FROM agent_cashiers WHERE ${cashierIdFilter}`, cashierIdParams);
        const cashBalance = Number((cashBalanceResult.rows[0] || {}).balance) || 0;
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            tickets,
            cashierOptions,
            summary: {
                ticketCount: Number(totals.count) || 0,
                stake: Number(totals.stake) || 0,
                payout: Number(totals.payout) || 0,
                winAmount: Number(totals.win_amount) || 0,
                net: Math.round(((Number(totals.stake) || 0) - (Number(totals.payout) || 0)) * 100) / 100
            },
            currentBalances: {
                packageBalance,
                grandPackageBalance: sharedPackageBalance,
                packageMode,
                cashBalance
            },
            pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }
        });
    } catch (error) {
        console.error('Could not load agent cashier ticket reports:', error.message);
        if (res.headersSent) return;
        res.status(500).json({
            success: false,
            message: 'Could not load cashier ticket reports',
            tickets: [],
            cashierOptions: [],
            summary: { ticketCount: 0, stake: 0, payout: 0, winAmount: 0, net: 0 },
            currentBalances: {
                packageBalance: 0,
                grandPackageBalance: 0,
                packageMode: 'per_game',
                cashBalance: 0
            },
            pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 }
        });
    }
});

router.get('/my-shop/cashier-activity', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const cashierId = req.query.cashierId ? Number(req.query.cashierId) : null;
        const page = Number(req.query.page || 1);
        const pageSize = 10;
        if ((req.query.from && !from) || (req.query.to && !to) ||
            (from && to && to <= from) ||
            (req.query.cashierId && (!Number.isSafeInteger(cashierId) || cashierId < 1)) ||
            !Number.isSafeInteger(page) || page < 1 || page > 1000000) {
            return res.status(400).json({ success: false, message: 'Choose valid activity filters' });
        }
        if (cashierId && !(await db.query(`SELECT id FROM agent_cashiers
            WHERE id = $1::bigint AND owner_user_id = $2::bigint`, [cashierId, agent.id])).rows.length) {
            return res.status(404).json({ success: false, message: 'Cashier account was not found' });
        }
        await cashierGameWallet.ensureSchema(db);
        const cashierOptionsResult = await db.query(`SELECT c.id, c.full_name, c.username,
                c.customer_deposits_enabled, c.unclaimed_reports_enabled,
                c.package_mode, c.package_balance,
                COALESCE((SELECT wallet_mode FROM cashier_wallet_modes
                     WHERE cashier_id = c.id AND game_key = 'all'),
                    'package') AS wallet_mode
            FROM agent_cashiers c WHERE c.owner_user_id = $1::bigint ORDER BY LOWER(c.full_name), c.id`,
        [agent.id]);
        const cashierOptions = cashierOptionsResult.rows;
        await Promise.all(cashierOptions.map(async cashier => {
            const modes = await db.query(`SELECT game_key, wallet_mode
                FROM cashier_wallet_modes WHERE cashier_id = $1::bigint AND game_key != 'all'`, [cashier.id]);
            cashier.wallet_modes = Object.fromEntries(modes.rows.map(row => [row.game_key, row.wallet_mode]));
        }));
        const cashierIds = cashierOptions
            .filter(cashier => !cashierId || cashier.id === cashierId)
            .map(cashier => cashier.id);
        if (cashierIds.length === 0) {
            res.set('Cache-Control', 'no-store');
            return res.json({
                success: true,
                entries: [],
                cashierOptions,
                pagination: { page, pageSize, total: 0, totalPages: 1 }
            });
        }
        const idParam = '$1::bigint[]';
        const activityRows = `
            SELECT cashier_id, game_key AS game, entry_type, amount, balance_after,
                   actor_name, description, NULLIF(created_at::text, '') AS created_at
            FROM cashier_game_wallet_ledger WHERE cashier_id = ANY(${idParam})
            UNION ALL
            SELECT cashier_id, 'red-keno', entry_type, amount, balance_after,
                   actor_name, description, NULLIF(created_at::text, '') AS created_at
            FROM cashier_red_keno_ledger WHERE cashier_id = ANY(${idParam})
            UNION ALL
            SELECT l.cashier_id, 'sportsbook', l.entry_type, l.amount, l.balance_after,
                   l.actor_name, 'Sportsbook ticket ' || COALESCE(t.ticket_code, ''),
                   NULLIF(l.created_at::text, '') AS created_at
            FROM cashier_sportsbook_ledger l
            LEFT JOIN cashier_sportsbook_tickets t ON t.id = l.ticket_id
            WHERE l.cashier_id = ANY(${idParam})
            UNION ALL
            SELECT cashier_id, 'customer-deposit', 'customer_deposit', amount, NULL,
                   'Cashier', 'Online customer deposit · user ' || user_id,
                   NULLIF(created_at::text, '') AS created_at
            FROM cashier_customer_deposits WHERE cashier_id = ANY(${idParam})
            UNION ALL
            SELECT cashier_id, 'bingo', entry_type, amount, balance_after,
                   actor_name, description, NULLIF(created_at::text, '') AS created_at
            FROM cashier_bingo_ledger WHERE cashier_id = ANY(${idParam})
            UNION ALL
            SELECT l.cashier_id, 'spin-win-vr', l.entry_type, l.amount, l.balance_after,
                   l.actor_name, 'Spin Win ticket ' || COALESCE(t.ticket_code, ''),
                   NULLIF(l.created_at::text, '') AS created_at
            FROM cashier_spinwin_vr_ledger l
            LEFT JOIN cashier_spinwin_vr_tickets t ON t.id = l.ticket_id
            WHERE l.cashier_id = ANY(${idParam})
            UNION ALL
            SELECT cashier_id, 'virtual-football', entry_type, amount, balance_after,
                   actor_name, description, NULLIF(created_at::text, '') AS created_at
            FROM cashier_virtual_football_ledger WHERE cashier_id = ANY(${idParam})
            UNION ALL
            SELECT l.cashier_id,
                   CASE t.game WHEN 'dog' THEN 'dog-racing'
                       WHEN 'horse' THEN 'horse-racing' ELSE 'car-racing' END,
                   l.entry_type, l.amount, l.balance_after, l.actor_name,
                   'Racing ticket ' || COALESCE(t.ticket_code, ''),
                   NULLIF(l.created_at::text, '') AS created_at
            FROM cashier_racing_ledger l
            LEFT JOIN cashier_racing_tickets t ON t.id = l.ticket_id
            WHERE l.cashier_id = ANY(${idParam})
        `;
        const conditions = ['cashier_id IN (SELECT id FROM agent_cashiers WHERE owner_user_id = $2::bigint)'];
        const params = [cashierIds, agent.id];
        if (cashierId) {
            params.push(cashierId);
            conditions.push(`cashier_id = $${params.length}::bigint`);
        }
        if (from) {
            params.push(from);
            conditions.push(`CAST(created_at AS TIMESTAMPTZ) >= $${params.length}::timestamptz`);
        }
        if (to) {
            params.push(to);
            conditions.push(`CAST(created_at AS TIMESTAMPTZ) < $${params.length}::timestamptz`);
        }
        const filteredRows = `SELECT * FROM (${activityRows}) AS activity_rows WHERE ${conditions.join(' AND ')}`;
        const totalResult = await db.query(`SELECT COUNT(*) AS count FROM (${filteredRows})`, params);
        const total = Number(totalResult.rows[0].count) || 0;
        const limitParam = `$${params.length + 1}::integer`;
        const offsetParam = `$${params.length + 2}::integer`;
        const entriesResult = await db.query(`SELECT activity_rows.cashier_id, activity_rows.game,
                activity_rows.entry_type, activity_rows.amount, activity_rows.balance_after,
                activity_rows.actor_name, activity_rows.description,
                CAST(activity_rows.created_at AS TIMESTAMPTZ) AS created_at,
                c.full_name AS cashier_name
            FROM (${filteredRows}) AS activity_rows
            JOIN agent_cashiers c ON c.id = activity_rows.cashier_id
            ORDER BY CAST(activity_rows.created_at AS TIMESTAMPTZ) DESC
            LIMIT ${limitParam} OFFSET ${offsetParam}`,
        [...params, pageSize, (page - 1) * pageSize]);
        const entries = entriesResult.rows;
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            entries,
            cashierOptions,
            pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }
        });
    } catch (error) {
        console.error('Could not load agent cashier activity:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not load cashier activity' });
    }
});

router.post('/my-shop/cashiers/:id/password', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }

        const cashierId = Number(req.params.id);
        const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';
        if (!Number.isSafeInteger(cashierId) || cashierId < 1 || password.length < 6 || password.length > 256) {
            return res.status(400).json({ success: false, message: 'Enter a cashier ID and a password of 6–256 characters' });
        }
        const result = await db.query(`UPDATE agent_cashiers
            SET password_hash = $1::text, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2::bigint AND owner_user_id = $3::bigint`, [
            crypto.createHash('sha256').update(password).digest('hex'),
            cashierId,
            agent.id
        ]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Cashier account not found' });
        res.json({ success: true, message: 'Cashier password reset successfully' });
    } catch (error) {
        console.error('Could not reset agent cashier password:', error.message);
        res.status(500).json({ success: false, message: 'Could not reset cashier password' });
    }
});

router.post('/my-shop/cashiers/:id/game-fund', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }

        const cashierId = Number(req.params.id);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const gameKey = typeof body.gameKey === 'string' ? body.gameKey : '';
        const sharedPackage = gameKey === 'grand-package';
        const amount = cashierRedKeno.validAmount(body.amount, 1_000_000_000);
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (!Number.isSafeInteger(cashierId) || cashierId < 1 ||
            (!sharedPackage && !CASHIER_GAME_KEYS.has(gameKey)) || amount === null || reason.length > 250) {
            return res.status(400).json({
                success: false,
                message: 'Choose a valid cashier game and enter a positive amount (up to two decimals).'
            });
        }

        await childStore.ensureSchema();
        await cashierGameWallet.ensureSchema(db);
        const actorName = agent.fullname || agent.username;
        const client = await db.connect();
        let result;
        try {
            await client.query('BEGIN');
            const walletResult = await client.query(`SELECT id, username, balance FROM users
                WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop')
                  AND COALESCE(status, 'active') = 'active' FOR UPDATE`, [agent.id]);
            const wallet = walletResult.rows[0];
            const cashierResult = await client.query(`SELECT id, full_name, username, status, package_balance, package_mode
                FROM agent_cashiers WHERE id = $1::bigint AND owner_user_id = $2::bigint FOR UPDATE`,
                [cashierId, agent.id]);
            const cashier = cashierResult.rows[0];
            if (!wallet) result = { error: 'Agent account not found', status: 404 };
            else if (!cashier) result = { error: 'Your cashier account was not found', status: 404 };
            else if (cashier.status !== 'active') result = { error: 'Funds can only be allocated to an active cashier', status: 409 };
            if (!result && sharedPackage && cashier.package_mode !== 'shared') {
                const oldGameResult = await client.query(`SELECT COALESCE(SUM(package_balance), 0) AS balance
                    FROM cashier_game_wallets WHERE cashier_id = $1::bigint`, [cashierId]);
                const oldGameFunds = Number(oldGameResult.rows[0].balance) || 0;
                if (oldGameFunds > 0) result = { error: 'Use or empty this cashier’s per-game package balances before switching to the shared grand package.', status: 409 };
            } else if (!result && !sharedPackage && cashier.package_mode === 'shared' &&
                Number(cashier.package_balance) > 0) {
                result = { error: 'Use or empty this cashier’s shared grand package before switching to per-game packages.', status: 409 };
            }

            if (!result) {
            const balanceBefore = Math.round((Number(wallet.balance) || 0) * 100) / 100;
            if (balanceBefore < amount) {
                result = { error: `Insufficient agent package wallet balance. Available: ${balanceBefore.toFixed(2)} ETB.`, status: 409 };
            } else {
            const balanceAfter = Math.round((balanceBefore - amount) * 100) / 100;
            const debit = await client.query(`UPDATE users SET balance = $1::double precision, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2::bigint AND role IN ('master_agent', 'own_shop') AND balance >= $3::double precision`,
                [balanceAfter, agent.id, amount]);
            if (!debit.rowCount) {
                result = { error: 'Agent package wallet balance changed; refresh and try again.', status: 409 };
            } else {

            let cashierBalance;
            if (sharedPackage) {
                cashierBalance = Math.round((Number(cashier.package_balance) + amount) * 100) / 100;
                await client.query(`UPDATE agent_cashiers SET package_mode = 'shared', package_balance = $1::double precision,
                    updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`, [cashierBalance, cashierId]);
            } else {
                const currentWalletResult = await client.query(`SELECT package_balance FROM cashier_game_wallets
                    WHERE cashier_id = $1::bigint AND game_key = $2::text`, [cashierId, gameKey]);
                const currentWallet = currentWalletResult.rows[0];
                cashierBalance = Math.round(
                    ((Number(currentWallet && currentWallet.package_balance) || 0) + amount) * 100
                ) / 100;
                await client.query(`UPDATE agent_cashiers SET package_mode = 'per_game', updated_at = CURRENT_TIMESTAMP
                    WHERE id = $1::bigint`, [cashierId]);
                await client.query(`INSERT INTO cashier_game_wallets
                    (cashier_id, game_key, package_balance, updated_by, updated_at)
                    VALUES ($1::bigint, $2::text, $3::double precision, $4::text, CURRENT_TIMESTAMP)
                    ON CONFLICT(cashier_id, game_key) DO UPDATE SET
                        package_balance = cashier_game_wallets.package_balance + excluded.package_balance,
                        updated_by = excluded.updated_by,
                        updated_at = CURRENT_TIMESTAMP`, [cashierId, gameKey, amount, actorName]);
            }

            const ledgerGame = sharedPackage ? 'grand-package' : gameKey;
            const description = reason || `${ledgerGame} package funds for ${cashier.full_name}`;
            await client.query(`INSERT INTO cashier_game_wallet_ledger
                (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
                VALUES ($1::bigint, $2::text, 'allocation', $3::double precision, $4::double precision, $5::text, $6::text)`,
                [cashierId, ledgerGame, amount, cashierBalance, actorName, description]);
            await client.query(`INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference,
                 balance_before, balance_after, status, created_at)
                VALUES ($1::bigint, $2::text, 'agent_cashier_fund', $3::double precision,
                        'agent_portal', $4::text, $5::double precision, $6::double precision,
                        'completed', CURRENT_TIMESTAMP)`,
                [agent.id, wallet.username, amount, `${cashier.username || cashier.full_name} · ${gameKey}: ${description}`,
                    balanceBefore, balanceAfter]);

            result = { agentBalance: balanceAfter, cashierBalance };
            }
            }
            }
            await client.query(result && result.error ? 'ROLLBACK' : 'COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier game-fund rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }

        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            agentBalance: result.agentBalance,
            cashierBalance: result.cashierBalance,
            message: `${amount.toFixed(2)} ETB allocated to the cashier ${sharedPackage ? 'shared grand package' : `${gameKey} package`}. Agent wallet balance: ${result.agentBalance.toFixed(2)} ETB.`
        });
    } catch (error) {
        console.error('Could not fund cashier game package:', error.message);
        res.status(500).json({ success: false, message: 'Could not fund cashier game package' });
    }
});

router.put('/my-shop/cashiers/:id/corepay-access', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const cashierId = Number(req.params.id);
        const enabled = req.body && req.body.enabled;
        if (!Number.isSafeInteger(cashierId) || cashierId < 1 || typeof enabled !== 'boolean') {
            return res.status(400).json({ success: false, message: 'Choose a cashier and whether COREPAY access should be enabled.' });
        }
        const result = await db.query(`UPDATE agent_cashiers SET corepay_enabled = $1::integer, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2::bigint AND owner_user_id = $3::bigint AND status = 'active'`,
        [enabled ? 1 : 0, cashierId, agent.id]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Active cashier account not found' });
        res.json({ success: true, enabled, message: `COREPAY access ${enabled ? 'enabled' : 'disabled'} for this cashier.` });
    } catch (error) {
        console.error('Could not update cashier COREPAY access:', error.message);
        res.status(500).json({ success: false, message: 'Could not update cashier COREPAY access' });
    }
});

router.put('/my-shop/cashiers/corepay-access/bulk', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const cashierIds = Array.isArray(body.cashierIds) ? body.cashierIds : [];
        const allActive = body.allActive === true;
        if (typeof body.enabled !== 'boolean' || (allActive && cashierIds.length) ||
            (!allActive && (!cashierIds.length || cashierIds.length > 200 ||
                cashierIds.some(id => !Number.isSafeInteger(Number(id)) || Number(id) < 1) ||
                new Set(cashierIds.map(Number)).size !== cashierIds.length))) {
            return res.status(400).json({ success: false, message: 'Select active cashiers or choose all active cashiers.' });
        }
        await childStore.ensureSchema();
        const client = await db.connect();
        let result;
        try {
            await client.query('BEGIN');
            const selection = allActive
                ? await client.query(`SELECT id FROM agent_cashiers
                    WHERE owner_user_id = $1::bigint AND status = 'active' FOR UPDATE`, [agent.id])
                : await client.query(`SELECT id FROM agent_cashiers
                    WHERE owner_user_id = $1::bigint AND status = 'active'
                      AND id = ANY($2::bigint[]) FOR UPDATE`, [agent.id, cashierIds.map(Number)]);
            const cashiers = selection.rows;
            if (!cashiers.length || (!allActive && cashiers.length !== cashierIds.length)) {
                result = { error: 'Select active cashiers belonging to your account.', status: 409 };
                await client.query('ROLLBACK');
            } else {
                await client.query(`UPDATE agent_cashiers SET corepay_enabled = $1::integer,
                    updated_at = CURRENT_TIMESTAMP WHERE owner_user_id = $2::bigint
                    AND status = 'active' AND id = ANY($3::bigint[])`,
                [body.enabled ? 1 : 0, agent.id, cashiers.map(cashier => cashier.id)]);
                result = { count: cashiers.length };
                await client.query('COMMIT');
            }
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Bulk cashier COREPAY rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            count: result.count,
            message: `COREPAY access ${body.enabled ? 'enabled' : 'disabled'} for ${result.count} cashier(s).`
        });
    } catch (error) {
        console.error('Could not update bulk cashier COREPAY access:', error.message);
        res.status(500).json({ success: false, message: 'Could not update COREPAY access for cashiers' });
    }
});

router.post('/my-shop/cashiers/game-fund/bulk', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_PORTAL_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent account access required' });
        }

        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const gameKey = typeof body.gameKey === 'string' ? body.gameKey : '';
        const sharedPackage = gameKey === 'grand-package';
        const amount = cashierRedKeno.validAmount(body.amountPerCashier, 1_000_000_000);
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        const cashierIds = Array.isArray(body.cashierIds) ? body.cashierIds : [];
        const allActive = body.allActive === true;
        if ((!sharedPackage && !CASHIER_GAME_KEYS.has(gameKey)) || amount === null || reason.length > 250 ||
            (allActive && cashierIds.length) || (!allActive && (
                !cashierIds.length || cashierIds.length > 200 ||
                cashierIds.some(id => !Number.isSafeInteger(Number(id)) || Number(id) < 1) ||
                new Set(cashierIds.map(Number)).size !== cashierIds.length
            ))) {
            return res.status(400).json({
                success: false,
                message: 'Choose a game, active cashiers (or all active cashiers), and a positive amount per cashier.'
            });
        }

        await childStore.ensureSchema();
        await cashierGameWallet.ensureSchema(db);
        const client = await db.connect();
        let result;
        try {
            await client.query('BEGIN');
            const walletResult = await client.query(`SELECT id, username, balance FROM users
                WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop')
                  AND COALESCE(status, 'active') = 'active' FOR UPDATE`, [agent.id]);
            const wallet = walletResult.rows[0];
            if (!wallet) result = { error: 'Agent account not found', status: 404 };

            const cashierResult = result ? { rows: [] } : allActive
                ? await client.query(`SELECT id, full_name, username, package_balance, package_mode FROM agent_cashiers
                    WHERE owner_user_id = $1::bigint AND status = 'active' ORDER BY id FOR UPDATE`, [agent.id])
                : await client.query(`SELECT id, full_name, username, package_balance, package_mode FROM agent_cashiers
                    WHERE owner_user_id = $1::bigint AND status = 'active'
                      AND id = ANY($2::bigint[]) ORDER BY id FOR UPDATE`,
                    [agent.id, cashierIds.map(Number)]);
            const cashiers = cashierResult.rows;
            if (!result && (!cashiers.length || (!allActive && cashiers.length !== cashierIds.length))) {
                result = { error: 'Select active cashiers belonging to your account.', status: 409 };
            }
            if (!result) {
            for (const cashier of cashiers) {
                if (sharedPackage && cashier.package_mode !== 'shared') {
                    const gameBalance = await client.query(`SELECT COALESCE(SUM(package_balance), 0) AS balance
                        FROM cashier_game_wallets WHERE cashier_id = $1::bigint`, [cashier.id]);
                    if (Number(gameBalance.rows[0].balance) > 0) {
                        result = { error: `Use or empty ${cashier.full_name}’s per-game package balances before switching to the shared grand package.`, status: 409 };
                        break;
                    }
                }
                if (!sharedPackage && cashier.package_mode === 'shared' && Number(cashier.package_balance) > 0) {
                    result = { error: `Use or empty ${cashier.full_name}’s shared grand package before switching to per-game packages.`, status: 409 };
                    break;
                }
            }
            }
            if (!result) {
            const totalAmount = Math.round(amount * cashiers.length * 100) / 100;
            if (!Number.isFinite(totalAmount) || totalAmount > 100_000_000_000) {
                result = { error: 'The total package allocation exceeds the supported limit.', status: 400 };
            }

            const balanceBefore = Math.round((Number(wallet.balance) || 0) * 100) / 100;
            if (!result && balanceBefore < totalAmount) {
                result = {
                    error: `Insufficient agent package wallet balance. Required: ${totalAmount.toFixed(2)} ETB; available: ${balanceBefore.toFixed(2)} ETB.`,
                    status: 409
                };
            }
            if (!result) {
            const balanceAfter = Math.round((balanceBefore - totalAmount) * 100) / 100;
            const debit = await client.query(`UPDATE users SET balance = $1::double precision,
                updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint
                AND role IN ('master_agent', 'own_shop') AND balance >= $3::double precision`,
            [balanceAfter, agent.id, totalAmount]);
            if (!debit.rowCount) {
                result = { error: 'Agent package wallet balance changed; refresh and try again.', status: 409 };
            }

            const actorName = agent.fullname || agent.username;
            for (let index = 0; index < cashiers.length && !result; index += 1) {
                const cashier = cashiers[index];
                let cashierBalance;
                let ledgerGame;
                if (sharedPackage) {
                    cashierBalance = Math.round((Number(cashier.package_balance) + amount) * 100) / 100;
                    await client.query(`UPDATE agent_cashiers SET package_mode = 'shared',
                        package_balance = $1::double precision, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`,
                    [cashierBalance, cashier.id]);
                    ledgerGame = 'grand-package';
                } else {
                    const currentResult = await client.query(`SELECT package_balance FROM cashier_game_wallets
                        WHERE cashier_id = $1::bigint AND game_key = $2::text`, [cashier.id, gameKey]);
                    const current = currentResult.rows[0];
                    cashierBalance = Math.round(((Number(current && current.package_balance) || 0) + amount) * 100) / 100;
                    await client.query(`UPDATE agent_cashiers SET package_mode = 'per_game',
                        updated_at = CURRENT_TIMESTAMP WHERE id = $1::bigint`, [cashier.id]);
                    await client.query(`INSERT INTO cashier_game_wallets
                        (cashier_id, game_key, package_balance, updated_by, updated_at)
                        VALUES ($1::bigint, $2::text, $3::double precision, $4::text, CURRENT_TIMESTAMP)
                        ON CONFLICT(cashier_id, game_key) DO UPDATE SET
                            package_balance = cashier_game_wallets.package_balance + excluded.package_balance,
                            updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP`,
                    [cashier.id, gameKey, amount, actorName]);
                    ledgerGame = gameKey;
                }
                const detail = reason || `${ledgerGame} bulk package funds`;
                await client.query(`INSERT INTO cashier_game_wallet_ledger
                    (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
                    VALUES ($1::bigint, $2::text, 'allocation', $3::double precision,
                            $4::double precision, $5::text, $6::text)`,
                [cashier.id, ledgerGame, amount, cashierBalance, actorName, detail]);
                const agentBalanceBefore = Math.round((balanceBefore - amount * index) * 100) / 100;
                const agentBalanceAfter = Math.round((agentBalanceBefore - amount) * 100) / 100;
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    VALUES ($1::bigint, $2::text, 'agent_cashier_fund', $3::double precision,
                            'agent_portal', $4::text, $5::double precision, $6::double precision,
                            'completed', CURRENT_TIMESTAMP)`,
                [agent.id, wallet.username, amount,
                    `${cashier.username || cashier.full_name} · ${gameKey}: ${detail}`,
                    agentBalanceBefore, agentBalanceAfter]);
            }
            if (!result) result = { count: cashiers.length, totalAmount, agentBalance: balanceAfter };
            }
            }
            await client.query(result.error ? 'ROLLBACK' : 'COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Bulk cashier game-fund rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }

        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        res.json({
            success: true,
            cashierCount: result.count,
            totalAmount: result.totalAmount,
            agentBalance: result.agentBalance,
            message: `${result.totalAmount.toFixed(2)} ETB allocated to ${result.count} cashier(s) for ${gameKey}.`
        });
    } catch (error) {
        console.error('Could not bulk fund cashier game packages:', error.message);
        res.status(500).json({ success: false, message: 'Could not bulk fund cashier game packages' });
    }
});

router.get('/children', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!agent.accountOpenerVisible) {
            return res.status(403).json({ success: false, message: 'Account Opener is disabled for this agent account' });
        }
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        if ((req.query.from && !from) || (req.query.to && !to) || (from && to && to <= from)) {
            return res.status(400).json({ success: false, message: 'Choose a valid account creation date range' });
        }
        const pageValue = Number(req.query.page || 1);
        const pageSizeValue = Number(req.query.pageSize || 10);
        if (!Number.isSafeInteger(pageValue) || pageValue < 1 ||
            !Number.isSafeInteger(pageSizeValue) || pageSizeValue < 1) {
            return res.status(400).json({ success: false, message: 'Invalid child account pagination' });
        }
        const pageSize = Math.min(100, pageSizeValue);
        await childStore.ensureSchema();
        await referralAPI.tablesReady;
        const summaryResult = await db.query(`
            SELECT COUNT(DISTINCT u.id) AS child_count,
                   COALESCE(SUM(e.agent_profit), 0) AS earned_profit
            FROM users u
            LEFT JOIN agent_child_profit_ledger e ON e.child_user_id = u.id
                AND e.agent_id = $1::bigint
                AND ($2::timestamptz IS NULL OR e.created_at >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR e.created_at < $3::timestamptz)
            WHERE u.parent_agent_id = $1::bigint AND u.role = 'user'
                AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR u.created_at < $3::timestamptz)
        `, [agent.id, from, to]);
        const total = Number(summaryResult.rows[0].child_count) || 0;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const page = Math.min(pageValue, totalPages);
        const childrenResult = await db.query(`
            SELECT u.id, u.fullname, u.username, u.phone, u.balance, u.status, u.created_at,
                   rc.code AS referral_code,
                   COUNT(e.id) AS earning_count,
                   COALESCE(SUM(e.agent_profit), 0) AS earned_profit
            FROM users u
            LEFT JOIN referral_codes rc ON rc.user_id = u.id
            LEFT JOIN agent_child_profit_ledger e ON e.child_user_id = u.id
                AND e.agent_id = $1::bigint
                AND ($2::timestamptz IS NULL OR e.created_at >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR e.created_at < $3::timestamptz)
            WHERE u.parent_agent_id = $1::bigint AND u.role = 'user'
                AND ($2::timestamptz IS NULL OR u.created_at >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR u.created_at < $3::timestamptz)
            GROUP BY u.id, rc.code
            ORDER BY u.created_at DESC, u.id DESC
            LIMIT $4::integer OFFSET $5::integer
        `, [agent.id, from, to, pageSize, (page - 1) * pageSize]);
        const children = childrenResult.rows;
        await Promise.all(children.map(async child => {
            if (!child.referral_code) child.referral_code = await referralAPI.getOrCreateReferralCode(child.id);
        }));
        const ownerResult = agent.role === AGENT_ROLE
            ? await db.query('SELECT parent_agent_id FROM users WHERE id = $1::bigint', [agent.id])
            : null;
        const profitOwnerId = Number(ownerResult?.rows[0]?.parent_agent_id) || agent.id;
        const settings = await childStore.getEffectiveAgentProfitSettings(profitOwnerId);
        let childAgentShareSettings = null;
        if (agent.role === AGENT_ROLE) {
            const [globalShareSettings, ownShareSettings] = await Promise.all([
                childStore.getChildAgentProfitShareSettings(0),
                childStore.getChildAgentProfitShareSettings(agent.id)
            ]);
            childAgentShareSettings = globalShareSettings.apply_all === true
                ? globalShareSettings
                : ownShareSettings;
        }
        const childAgentShareEnabled = agent.role === AGENT_ROLE &&
            childAgentShareSettings?.play_enabled === true;
        const childAgentSharePercent = childAgentShareEnabled
            ? Number(childAgentShareSettings.play_share_percent) || 0
            : 0;
        const profitPercent = Number(settings.profit_percent) || 0;
        res.json({
            success: true,
            children,
            settings: {
                enabled: Number(settings.enabled) === 1,
                profitPercent,
                childAgentShareEnabled,
                childAgentSharePercent,
                effectiveProfitPercent: childAgentShareEnabled
                    ? Math.round(profitPercent * childAgentSharePercent) / 100
                    : profitPercent
            },
            summary: {
                childCount: total,
                earnedProfit: Number(summaryResult.rows[0].earned_profit) || 0
            },
            pagination: { page, pageSize, total, totalPages }
        });
    } catch (error) {
        console.error('Could not load child accounts:', error.message);
        res.status(500).json({ success: false, message: 'Could not load child accounts' });
    }
});

router.post('/children', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!agent.accountOpenerVisible) {
            return res.status(403).json({ success: false, message: 'Account Opener is disabled for this agent account' });
        }
        await childStore.ensureSchema();
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const fullname = typeof body.fullname === 'string' ? body.fullname.trim() : '';
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const phone = normalizeEthiopianPhone(typeof body.phone === 'string' ? body.phone : '') || '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!fullname || fullname.length > 100 ||
            !/^[a-z0-9._-]{3,50}$/i.test(username) ||
            !phone || password.length < 6 || password.length > 256) {
            return res.status(400).json({
                success: false,
                message: 'Enter a full name, a username (3–50 letters, numbers, dot, underscore, or hyphen), phone number, and password of at least 6 characters.'
            });
        }
        if ((await db.query('SELECT id FROM users WHERE LOWER(username) = LOWER($1::text)', [username])).rows.length) {
            return res.status(409).json({ success: false, message: 'Username already exists' });
        }
        if ((await db.query('SELECT id FROM users WHERE phone = $1::text', [phone])).rows.length) {
            return res.status(409).json({ success: false, message: 'Phone number already registered' });
        }
        await referralAPI.tablesReady;
        const client = await db.connect();
        let result;
        let referralCode;
        try {
            await client.query('BEGIN');
            result = await client.query(`INSERT INTO users
                (fullname, username, phone, password, balance, bonus_balance, role, status, parent_agent_id,
                 must_change_password, created_at)
                VALUES ($1::text, $2::text, $3::text, $4::text, 0, 0, 'user', 'active', $5::bigint,
                        TRUE, CURRENT_TIMESTAMP)
                RETURNING id, created_at`, [
                fullname, username, phone, crypto.createHash('sha256').update(password).digest('hex'), agent.id
            ]);
            referralCode = await referralAPI.getOrCreateReferralCode(result.rows[0].id, client);
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Child account creation rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        res.status(201).json({
            success: true,
            message: 'Player account created',
            user: {
                id: Number(result.rows[0].id),
                fullname,
                username,
                phone,
                referral_code: referralCode,
                balance: 0,
                status: 'active',
                created_at: result.rows[0].created_at
            }
        });
    } catch (error) {
        if (error && String(error.code || '').startsWith('23')) {
            return res.status(409).json({ success: false, message: 'Username or phone number is already registered' });
        }
        console.error('Could not create child player account:', error.message);
        res.status(500).json({ success: false, message: 'Could not create player account' });
    }
});

router.get('/children/agents', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== MASTER_AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Only Master Agents can manage agent accounts' });
        }
        await childStore.ensureSchema();
        await corepayStore.ready;
        const agents = await corepayStore.listChildAgentTeamSettings(agent.id);
        res.json({ success: true, agents });
    } catch (error) {
        console.error('Could not load child agent accounts:', error.message);
        res.status(500).json({ success: false, message: 'Could not load agent accounts' });
    }
});

router.post('/children/agents/balance-shifts', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== MASTER_AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Only Master Agents can balance child-agent shifts' });
        }
        const eligibleAgentCount = await corepayStore.balanceChildAgentShifts(agent.id);
        const groupCount = Math.ceil(eligibleAgentCount / 6);
        res.json({
            success: true,
            agentCount: eligibleAgentCount,
            message: eligibleAgentCount
                ? `Balanced ${eligibleAgentCount} eligible child agent(s) into ${groupCount} independent 24-hour shift group(s). Each group divides the full day evenly among up to six agents; groups may be online at the same time. Child agents must turn their shifts on again.`
                : 'No child agents with saved COREPAY bank or wallet accounts are eligible for shift balancing.'
        });
    } catch (error) {
        console.error('Could not balance child-agent shifts:', error.message);
        res.status(500).json({ success: false, message: 'Could not balance child-agent shifts' });
    }
});

router.put('/children/agents/:id/shift', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== MASTER_AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Only Master Agents can set child-agent shifts' });
        }
        const childAgentId = validId(req.params.id);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const teamName = typeof body.teamName === 'string' ? body.teamName.trim() : '';
        const shiftStart = typeof body.shiftStart === 'string' ? body.shiftStart.trim() : '';
        const durationMinutes = Number(body.durationMinutes);
        const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(shiftStart);
        const startMinute = match ? Number(match[1]) * 60 + Number(match[2]) : -1;
        if (!childAgentId || !teamName || teamName.length > 40 ||
            startMinute < 0 || !Number.isInteger(durationMinutes) ||
            durationMinutes < 60 || durationMinutes > 1440 ||
            startMinute + durationMinutes > 1440) {
            return res.status(400).json({
                success: false,
                message: 'Enter a unique team name, a valid Ethiopia-time start, and a shift duration from 1 to 24 hours in whole-minute increments that ends by midnight.'
            });
        }
        const settings = await corepayStore.updateChildAgentShiftSettings(agent.id, childAgentId, {
            teamName,
            shiftStart,
            durationMinutes
        });
        if (!settings) return res.status(404).json({ success: false, message: 'Child Agent account not found' });
        const shift = await corepayStore.getChildAgentShiftState(childAgentId);
        res.json({ success: true, shift, message: `${teamName} shift saved. The child agent must turn it on during the scheduled window.` });
    } catch (error) {
        if (error && error.code === 'CHILD_SHIFT_ACCOUNT_REQUIRED') {
            return res.status(409).json({ success: false, message: error.message });
        }
        if (error && error.code === '23505') {
            return res.status(409).json({ success: false, message: 'That team name is already assigned to another child agent.' });
        }
        console.error('Could not save child-agent shift settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save child-agent shift settings' });
    }
});

router.post('/children/agents', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== MASTER_AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Only Master Agents can create agent accounts' });
        }
        await childStore.ensureSchema();
        await corepayStore.ready;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const fullname = typeof body.fullname === 'string' ? body.fullname.trim() : '';
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const phone = normalizeEthiopianPhone(body.phone);
        const password = typeof body.password === 'string' ? body.password : '';
        if (!fullname || fullname.length > 100 ||
            !/^[a-z0-9._-]{3,50}$/i.test(username) ||
            !phone || password.length < 6 || password.length > 256) {
            return res.status(400).json({
                success: false,
                message: 'Enter a full name, a valid Ethiopian phone number, a username (3–50 letters, numbers, dot, underscore, or hyphen), and a temporary password of at least 6 characters.'
            });
        }
        const existing = await db.query('SELECT id FROM users WHERE LOWER(username) = LOWER($1::text) LIMIT 1', [username]);
        if (existing.rows.length) {
            return res.status(409).json({ success: false, message: 'Username is already registered' });
        }
        const result = await db.query(`INSERT INTO users
            (fullname, username, phone, password, balance, bonus_balance, role, status, parent_agent_id,
             must_change_password, created_at)
            VALUES ($1::text, $2::text, $3::text, $4::text, 0, 0, $5::text, 'active', $6::bigint,
                    TRUE, CURRENT_TIMESTAMP)
            RETURNING id, fullname, username, phone, balance, status, created_at`,
        [
            fullname, username, phone,
            crypto.createHash('sha256').update(password).digest('hex'),
            AGENT_ROLE, agent.id
        ]);
        const merchantId = await corepayStore.ensureMerchantIdForOwner(result.rows[0].id);
        res.status(201).json({
            success: true,
            message: 'Agent account created',
            agent: { ...result.rows[0], merchant_id: merchantId }
        });
    } catch (error) {
        if (error && error.code === '23505') {
            return res.status(409).json({ success: false, message: 'Username is already registered' });
        }
        console.error('Could not create child agent account:', error.message);
        res.status(500).json({ success: false, message: 'Could not create agent account' });
    }
});

router.get('/children/earnings', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        await childStore.ensureSchema();
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        if ((req.query.from && !from) || (req.query.to && !to) || (from && to && to <= from)) {
            return res.status(400).json({ success: false, message: 'Choose a valid earnings date range' });
        }
        const conditions = ['e.agent_id = $1::bigint'];
        const params = [agent.id];
        if (from) {
            params.push(from);
            conditions.push(`CAST(e.created_at AS TIMESTAMPTZ) >= $${params.length}::timestamptz`);
        }
        if (to) {
            params.push(to);
            conditions.push(`CAST(e.created_at AS TIMESTAMPTZ) < $${params.length}::timestamptz`);
        }
        const summaryResult = await db.query(`SELECT COUNT(*) AS bet_count,
                COALESCE(SUM(platform_profit), 0) AS platform_profit,
                COALESCE(SUM(agent_profit), 0) AS agent_profit
            FROM agent_child_profit_ledger e
            WHERE ${conditions.join(' AND ')}`, params);
        const summary = summaryResult.rows[0];
        res.json({
            success: true,
            summary: {
                betCount: Number(summary.bet_count) || 0,
                platformProfit: Number(summary.platform_profit) || 0,
                agentProfit: Number(summary.agent_profit) || 0
            }
        });
    } catch (error) {
        console.error('Could not load child-player earnings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load child-player earnings' });
    }
});

router.get('/wallet/transfers/recipients', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (![MASTER_AGENT_ROLE, AGENT_ROLE].includes(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet transfers are not available for this account' });
        }
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
        const result = await db.query(`SELECT u.id, u.fullname, u.username, u.phone, u.role, u.parent_agent_id
            FROM users u
            WHERE COALESCE(u.status, 'active') = 'active'
              AND (
                (u.parent_agent_id = $1::bigint AND u.role = $2::text)
                OR (u.role = 'own_shop' AND (u.parent_agent_id IS NULL OR u.parent_agent_id = $1::bigint)
                    AND (SELECT role FROM users WHERE id = $1::bigint) = $3::text)
                OR (u.id = (SELECT parent_agent_id FROM users WHERE id = $1::bigint)
                    AND u.role = $3::text)
              )
              AND ($4::text = '' OR LOWER(COALESCE(u.fullname, '')) LIKE '%' || LOWER($4::text) || '%'
                OR LOWER(u.username) LIKE '%' || LOWER($4::text) || '%'
                OR COALESCE(u.phone, '') LIKE '%' || $4::text || '%')
            ORDER BY u.fullname, u.username
            LIMIT 50`, [agent.id, AGENT_ROLE, MASTER_AGENT_ROLE, search]);
        res.json({ success: true, recipients: result.rows });
    } catch (error) {
        console.error('Could not search agent transfer recipients:', error.message);
        res.status(500).json({ success: false, message: 'Could not search transfer recipients' });
    }
});

router.post('/wallet/transfers', async (req, res) => {
    let client;
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (![MASTER_AGENT_ROLE, AGENT_ROLE].includes(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet transfers are not available for this account' });
        }
        const recipientId = validId(req.body && req.body.recipientId);
        const amount = Math.round(Number(req.body && req.body.amount) * 100) / 100;
        if (!recipientId || recipientId === Number(agent.id) || !Number.isFinite(amount) ||
            amount < 0.01 || amount > 99999999.99) {
            return res.status(400).json({ success: false, message: 'Choose a recipient and enter a valid transfer amount' });
        }

        await ensureAgentTransferSchema();
        client = await db.connect();
        await client.query('BEGIN');
        const accountIds = [Number(agent.id), recipientId].sort((a, b) => a - b);
        const accountsResult = await client.query(`SELECT id, role, parent_agent_id, status, COALESCE(balance, 0) AS balance
            FROM users WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`, [accountIds]);
        const accounts = new Map(accountsResult.rows.map(account => [Number(account.id), account]));
        const sender = accounts.get(Number(agent.id));
        const recipient = accounts.get(recipientId);
        if (!sender || (sender.status || 'active') !== 'active') {
            await client.query('ROLLBACK');
            return res.status(403).json({ success: false, message: 'Your agent account is no longer active' });
        }
        if (!recipient || (recipient.status || 'active') !== 'active') {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'Active transfer recipient not found' });
        }
        const isDirectChild = recipient.role === AGENT_ROLE && Number(recipient.parent_agent_id) === Number(sender.id);
        const isRelatedOwnShop = sender.role === MASTER_AGENT_ROLE && recipient.role === 'own_shop' &&
            (recipient.parent_agent_id == null || Number(recipient.parent_agent_id) === Number(sender.id));
        const isDirectParent = sender.role === AGENT_ROLE &&
            recipient.role === MASTER_AGENT_ROLE && Number(sender.parent_agent_id) === Number(recipient.id);
        const isOwnShopParent = sender.role === 'own_shop' && recipient.role === MASTER_AGENT_ROLE &&
            Number(sender.parent_agent_id) === Number(recipient.id);
        if (!isDirectChild && !isDirectParent && !isRelatedOwnShop && !isOwnShopParent) {
            await client.query('ROLLBACK');
            return res.status(403).json({ success: false, message: 'Transfers are only allowed between related agents and their assigned Own Shop' });
        }
        const senderBalance = Number(sender.balance) || 0;
        if (senderBalance < amount) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                success: false,
                message: `Insufficient balance. Available: ${senderBalance.toFixed(2)} ETB`
            });
        }

        const senderBalanceAfter = Math.round((senderBalance - amount) * 100) / 100;
        const recipientBalanceAfter = Math.round(((Number(recipient.balance) || 0) + amount) * 100) / 100;
        if (recipientBalanceAfter > 99999999.99) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                success: false,
                message: 'The recipient balance limit would be exceeded'
            });
        }
        await client.query('UPDATE users SET balance = $1::numeric WHERE id = $2::bigint',
            [senderBalanceAfter, sender.id]);
        await client.query('UPDATE users SET balance = $1::numeric WHERE id = $2::bigint',
            [recipientBalanceAfter, recipient.id]);
        const transfer = await client.query(`INSERT INTO agent_wallet_transfers
            (sender_id, recipient_id, amount, sender_balance_after, recipient_balance_after)
            VALUES ($1::bigint, $2::bigint, $3::numeric, $4::numeric, $5::numeric)
            RETURNING id, created_at`,
        [sender.id, recipient.id, amount, senderBalanceAfter, recipientBalanceAfter]);
        await client.query('COMMIT');
        res.status(201).json({
            success: true,
            message: `${amount.toFixed(2)} ETB transferred successfully`,
            transfer: {
                id: transfer.rows[0].id,
                amount,
                senderBalance: senderBalanceAfter,
                recipientBalance: recipientBalanceAfter,
                createdAt: transfer.rows[0].created_at
            }
        });
    } catch (error) {
        if (client) await client.query('ROLLBACK').catch(rollbackError =>
            console.error('Agent wallet transfer rollback failed:', rollbackError.message));
        console.error('Could not transfer agent wallet balance:', error.message);
        res.status(500).json({ success: false, message: 'Could not complete the wallet transfer' });
    } finally {
        if (client) client.release();
    }
});

router.get('/wallet/transfers', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (![MASTER_AGENT_ROLE, AGENT_ROLE].includes(agent.role)) {
            return res.status(403).json({ success: false, message: 'Transfer history is not available for this account' });
        }
        const pageValue = Number(req.query.page || 1);
        const pageSizeValue = Number(req.query.pageSize || 10);
        if (!Number.isSafeInteger(pageValue) || pageValue < 1 ||
            !Number.isSafeInteger(pageSizeValue) || pageSizeValue < 1) {
            return res.status(400).json({ success: false, message: 'Invalid transfer history pagination' });
        }
        const pageSize = Math.min(100, pageSizeValue);
        const page = Math.min(pageValue, 1000000);
        const direction = ['sent', 'received'].includes(String(req.query.direction || '').toLowerCase())
            ? String(req.query.direction).toLowerCase()
            : 'all';
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
        await ensureAgentTransferSchema();
        const conditions = ['(t.sender_id = $1::bigint OR t.recipient_id = $1::bigint)'];
        const params = [agent.id];
        if (direction === 'sent') conditions.push('t.sender_id = $1::bigint');
        if (direction === 'received') conditions.push('t.recipient_id = $1::bigint');
        if (search) {
            params.push(search);
            const searchIndex = params.length;
            conditions.push(`(LOWER(COALESCE(counterparty.fullname, '')) LIKE '%' || LOWER($${searchIndex}::text) || '%'
                OR LOWER(counterparty.username) LIKE '%' || LOWER($${searchIndex}::text) || '%'
                OR COALESCE(counterparty.phone, '') LIKE '%' || $${searchIndex}::text || '%')`);
        }
        const where = conditions.join(' AND ');
        const count = await db.query(`SELECT COUNT(*) AS total
            FROM agent_wallet_transfers t
            JOIN users counterparty ON counterparty.id =
                CASE WHEN t.sender_id = $1::bigint THEN t.recipient_id ELSE t.sender_id END
            WHERE ${where}`, params);
        const total = Number(count.rows[0].total) || 0;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const safePage = Math.min(page, totalPages);
        const dataParams = [...params, pageSize, (safePage - 1) * pageSize];
        const result = await db.query(`SELECT t.id, t.amount, t.created_at,
                CASE WHEN t.sender_id = $1::bigint THEN 'sent' ELSE 'received' END AS direction,
                CASE WHEN t.sender_id = $1::bigint THEN t.sender_balance_after ELSE t.recipient_balance_after END AS balance_after,
                counterparty.id AS counterparty_id, counterparty.fullname AS counterparty_fullname,
                counterparty.username AS counterparty_username, counterparty.phone AS counterparty_phone
            FROM agent_wallet_transfers t
            JOIN users counterparty ON counterparty.id =
                CASE WHEN t.sender_id = $1::bigint THEN t.recipient_id ELSE t.sender_id END
            WHERE ${where}
            ORDER BY t.created_at DESC, t.id DESC
            LIMIT $${dataParams.length - 1}::integer OFFSET $${dataParams.length}::integer`, dataParams);
        res.json({
            success: true,
            transfers: result.rows,
            pagination: { page: safePage, pageSize, total, totalPages }
        });
    } catch (error) {
        console.error('Could not load agent wallet transfer history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load transfer history' });
    }
});

router.get('/wallet/profit-summary', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        if ((req.query.from && !from) || (req.query.to && !to) || (from && to && to <= from)) {
            return res.status(400).json({ success: false, message: 'Choose a valid earnings date range' });
        }
        await childStore.ensureSchema();
        await corepayStore.settlePendingAgentWalletDepositProfits();
        await corepayStore.settlePendingMerchantProfits();
        await corepayStore.settlePendingCorepayProfits();
        const summary = await corepayStore.getAgentEarnedProfitSummary(agent.id);
        const withdrawalPolicy = await corepayStore.getAgentWithdrawalAvailability(agent.id);
        const periodProfits = await corepayStore.getAgentProfitPeriodSummary(agent.id, from, to);
        const customerWithdrawalProfit = Number(periodProfits.customer_withdraw_profit) || 0;
        const pendingCustomerWithdrawalProfit =
            Number(periodProfits.pending_customer_withdraw_profit) || 0;
        const customerDepositProfit = Number(periodProfits.customer_deposit_profit) || 0;
        const pendingCustomerDepositProfit = Number(periodProfits.pending_customer_deposit_profit) || 0;
        const walletDepositProfit = Number(periodProfits.wallet_deposit_profit) || 0;
        const childUserProfit = Number(periodProfits.child_user_profit) || 0;
        res.json({
            success: true,
            summary,
            withdrawalPolicy,
            periodSummary: {
                customerWithdrawalProfit,
                pendingCustomerWithdrawalProfit,
                customerDepositProfit,
                pendingCustomerDepositProfit,
                walletDepositProfit,
                childUserProfit,
                totalProfitEarned: Math.round(
                    (customerWithdrawalProfit + customerDepositProfit +
                        walletDepositProfit + childUserProfit) * 100
                ) / 100
            }
        });
    } catch (error) {
        console.error('Could not load agent earned-profit summary:', error.message);
        res.status(500).json({ success: false, message: 'Could not load earned-profit summary' });
    }
});

router.get('/wallet/payout-accounts', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        res.json({ success: true, accounts: await corepayStore.listAgentWalletPayoutAccounts(agent.id) });
    } catch (error) {
        console.error('Could not load agent payout accounts:', error.message);
        res.status(500).json({ success: false, message: 'Could not load payout accounts' });
    }
});

router.post('/wallet/payout-accounts', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const bankName = typeof body.bankName === 'string' ? body.bankName.trim() : '';
        const accountHolder = typeof body.accountHolder === 'string' ? body.accountHolder.trim() : '';
        const accountNumber = typeof body.accountNumber === 'string' ? body.accountNumber.trim() : '';
        if (!bankName || bankName.length > 80 || !ETHIOPIAN_WALLET_PAYOUT_NAMES.has(bankName) ||
            !accountHolder || accountHolder.length > 120 ||
            !accountNumber || accountNumber.length > 80) {
            return res.status(400).json({
                success: false,
                message: 'Choose an Ethiopian bank or wallet and enter the account holder name and account number within the allowed lengths'
            });
        }
        const result = await corepayStore.createAgentWalletPayoutAccount({
            agentId: agent.id,
            bankName,
            accountHolder,
            accountNumber
        });
        if (result.limitReached) {
            return res.status(409).json({
                success: false,
                message: 'Only one withdrawal bank or wallet account is allowed. Remove the saved account before adding another.'
            });
        }
        res.status(result.created ? 201 : 200).json({
            success: true,
            account: result.account,
            created: result.created,
            message: result.created ? 'Payout account saved' : 'This payout account is already saved'
        });
    } catch (error) {
        console.error('Could not save agent payout account:', error.message);
        res.status(500).json({ success: false, message: 'Could not save payout account' });
    }
});

router.put('/wallet/payout-accounts/:id', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: 'Invalid payout account ID' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const bankName = typeof body.bankName === 'string' ? body.bankName.trim() : '';
        const accountHolder = typeof body.accountHolder === 'string' ? body.accountHolder.trim() : '';
        const accountNumber = typeof body.accountNumber === 'string' ? body.accountNumber.trim() : '';
        if (!bankName || bankName.length > 80 || !ETHIOPIAN_WALLET_PAYOUT_NAMES.has(bankName) ||
            !accountHolder || accountHolder.length > 120 ||
            !accountNumber || accountNumber.length > 80) {
            return res.status(400).json({
                success: false,
                message: 'Choose an Ethiopian bank or wallet and enter the account holder name and account number within the allowed lengths'
            });
        }
        const account = await corepayStore.updateAgentWalletPayoutAccount(id, agent.id, {
            bankName,
            accountHolder,
            accountNumber
        });
        if (!account) return res.status(404).json({ success: false, message: 'Payout account not found' });
        res.json({ success: true, account, message: 'Withdrawal account updated' });
    } catch (error) {
        console.error('Could not update agent payout account:', error.message);
        res.status(500).json({ success: false, message: 'Could not update payout account' });
    }
});

router.delete('/wallet/payout-accounts/:id', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: 'Invalid payout account ID' });
        }
        if (!await corepayStore.deleteAgentWalletPayoutAccount(id, agent.id)) {
            return res.status(404).json({ success: false, message: 'Payout account not found' });
        }
        res.json({ success: true, message: 'Withdrawal account removed' });
    } catch (error) {
        console.error('Could not remove agent payout account:', error.message);
        res.status(500).json({ success: false, message: 'Could not remove payout account' });
    }
});

router.get('/profit-payout/recipients', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        await corepayStore.ready;
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const limitResult = await db.query(`SELECT corepay_deposit_min_amount, corepay_deposit_max_amount,
                corepay_withdraw_min_amount, corepay_withdraw_max_amount
            FROM users WHERE id = $1::bigint`, [agent.id]);
        const savedLimits = limitResult.rows[0];
        if (!savedLimits) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const normalized = agentPaymentLimits.normalizePaymentLimitOverrides({
            depositMinimum: savedLimits.corepay_deposit_min_amount,
            depositMaximum: savedLimits.corepay_deposit_max_amount,
            withdrawalMinimum: savedLimits.corepay_withdraw_min_amount,
            withdrawalMaximum: savedLimits.corepay_withdraw_max_amount
        }, globalLimits, 'COREPAY');
        if (normalized.error) throw new Error(`Invalid saved COREPAY limits: ${normalized.error}`);
        const requesterCorepayLimits = agentPaymentLimits.getEffectivePaymentLimits(globalLimits, normalized.limits);
        if (agent.role === AGENT_ROLE) {
            const parent = await db.query(`SELECT id, username, fullname, phone
                FROM users WHERE id = $1::bigint AND role = 'master_agent'
                  AND COALESCE(status, 'active') = 'active'`, [agent.parentAgentId]);
            if (!parent.rows[0]) {
                return res.status(404).json({ success: false, message: 'Your Master Agent reviewer is unavailable.' });
            }
            const availability = await corepayStore.getMasterAgentCorepayAvailability(parent.rows[0].id);
            return res.json({ success: true, requesterCorepayLimits, recipients: parent.rows.map(item => ({
                ...item,
                role: MASTER_AGENT_ROLE,
                is_online: Boolean(availability && availability.manual_enabled &&
                    availability.corepay_account_ready && availability.presence_online),
                paymentAccounts: [],
                cashierOptions: []
            })) });
        }
        if (agent.role !== MASTER_AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Master Agent or Child Agent access required' });
        }
        const recipients = await corepayStore.listOwnShopPayoutRecipients();
        await Promise.all(recipients.map(async recipient => {
            recipient.paymentAccounts = await corepayStore.listAgentCorepayPaymentAccounts(recipient.id);
            recipient.cashierOptions = [];
        }));
        res.json({ success: true, requesterCorepayLimits, recipients });
    } catch (error) {
        console.error('Could not load Own Shop payout recipients:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Own Shop accounts' });
    }
});

router.get('/profit-payout/requests', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!['master_agent', 'own_shop', AGENT_ROLE].includes(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent withdrawal access required' });
        }
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const pageValue = Number(req.query.page || 1);
        const pageSizeValue = Number(req.query.pageSize || 50);
        if ((req.query.from && !from) || (req.query.to && !to) ||
            (from && to && to <= from) ||
            !Number.isSafeInteger(pageValue) || pageValue < 1 ||
            !Number.isSafeInteger(pageSizeValue) || pageSizeValue < 1) {
            return res.status(400).json({ success: false, message: 'Invalid withdrawal history filters' });
        }
        const page = pageValue;
        const pageSize = Math.min(100, pageSizeValue);
        const payoutRole = agent.role === MASTER_AGENT_ROLE && req.query.scope === 'review'
            ? 'master_agent_review'
            : agent.role;
        const result = await corepayStore.listAgentProfitPayoutRequests(agent.id, payoutRole, {
            page, pageSize, from, to
        });
        res.json({
            success: true,
            ...result,
            pagination: {
                page: result.page,
                pageSize: result.pageSize,
                total: result.total,
                totalPages: result.totalPages
            }
        });
    } catch (error) {
        console.error('Could not load agent profit payout requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load profit payout requests' });
    }
});

router.post('/profit-payout/requests', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (![MASTER_AGENT_ROLE, AGENT_ROLE].includes(agent.role)) {
            return res.status(403).json({ success: false, message: 'Master Agent or Child Agent access required' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const ownShopId = agent.role === AGENT_ROLE
            ? Number(agent.parentAgentId)
            : Number(body.ownShopId);
        const amount = Number(body.amount);
        const method = ['telebirr', 'cbe', 'ebirr', 'bank'].includes(body.method) ? body.method : '';
        const bankName = typeof body.bankName === 'string' ? body.bankName.trim().slice(0, 80) : '';
        const accountHolder = typeof body.accountHolder === 'string'
            ? body.accountHolder.trim().slice(0, 120)
            : '';
        const accountNumber = typeof body.accountNumber === 'string'
            ? body.accountNumber.trim().slice(0, 80)
            : '';
        if (!Number.isSafeInteger(ownShopId) || ownShopId < 1 ||
            !method || !Number.isFinite(amount) || amount <= 0 ||
            Math.round(amount * 100) !== amount * 100 ||
            !bankName || !accountHolder || !accountNumber) {
            return res.status(400).json({
                success: false,
                message: 'Select a reviewer and enter the bank/wallet name, holder name, account number, and a valid amount.'
            });
        }
        await corepayStore.ready;
        const globalLimits = await paymentLimits.getWalletPaymentLimits();
        const limitResult = await db.query(`SELECT corepay_deposit_min_amount, corepay_deposit_max_amount,
                corepay_withdraw_min_amount, corepay_withdraw_max_amount
            FROM users WHERE id = $1::bigint AND COALESCE(status, 'active') = 'active'`, [agent.id]);
        const savedLimits = limitResult.rows[0];
        if (!savedLimits) return res.status(404).json({ success: false, message: 'Agent account not found' });
        const normalized = agentPaymentLimits.normalizePaymentLimitOverrides({
            depositMinimum: savedLimits.corepay_deposit_min_amount,
            depositMaximum: savedLimits.corepay_deposit_max_amount,
            withdrawalMinimum: savedLimits.corepay_withdraw_min_amount,
            withdrawalMaximum: savedLimits.corepay_withdraw_max_amount
        }, globalLimits, 'COREPAY');
        if (normalized.error) throw new Error(`Invalid saved COREPAY limits: ${normalized.error}`);
        const amountLimitError = agentPaymentLimits.amountLimitMessage(
            'withdraw',
            amount,
            agentPaymentLimits.getEffectivePaymentLimits(globalLimits, normalized.limits),
            'COREPAY account'
        );
        if (amountLimitError) {
            return res.status(400).json({ success: false, message: amountLimitError });
        }
        await childStore.ensureSchema();
        const request = await corepayStore.createAgentProfitPayoutRequest({
            agentId: agent.id,
            ownShopId,
            amount,
            method,
            bankName,
            accountHolder,
            accountNumber
        });
        res.status(201).json({
            success: true,
            requestId: request.id,
            message: agent.role === AGENT_ROLE
                ? 'COREPAY withdrawal request sent to your Master Agent for review; the amount is reserved from your available earned profit'
                : 'Wallet withdrawal request sent to the selected Own Shop for review; the amount is reserved from your available wallet balance'
        });
    } catch (error) {
        console.error('Could not submit Master Agent wallet withdrawal:', error.message);
        if (/available wallet balance|available earned profit|no longer available|Only Master Agents/.test(error.message)) {
            return res.status(400).json({ success: false, message: error.message });
        }
        if (/Root allows one withdrawal|withdrawal request is already pending/i.test(error.message)) {
            return res.status(409).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Could not submit wallet withdrawal request' });
    }
});

router.post('/profit-payout/requests/:id/review', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!['own_shop', MASTER_AGENT_ROLE].includes(agent.role)) {
            return res.status(403).json({ success: false, message: 'Assigned reviewer access required' });
        }
        const id = Number(req.params.id);
        const decision = req.body && req.body.decision;
        if (!Number.isSafeInteger(id) || id < 1 || !['accept', 'reject'].includes(decision)) {
            return res.status(400).json({ success: false, message: 'Choose a valid payout request and decision' });
        }
        const request = await corepayStore.reviewAgentProfitPayoutRequest(
            id, agent.id, decision, agent.fullname || agent.username
        );
        const amount = Number(request.amount) || 0;
        res.json({
            success: true,
            request,
            message: decision === 'accept'
                ? `Withdrawal approved: ${amount.toFixed(2)} ETB deducted from the requesting agent and credited to the reviewer wallet. Requester balance: ${Number(request.balance_after).toFixed(2)} ETB; reviewer available balance: ${Number(request.own_shop_balance_after).toFixed(2)} ETB.`
                : 'Withdrawal request rejected; the reserved amount is available in the requesting agent’s wallet again.'
        });
    } catch (error) {
        console.error('Could not review Master Agent wallet withdrawal:', error.message);
        if (/not found/.test(error.message)) return res.status(404).json({ success: false, message: error.message });
        if (/already been reviewed|no longer has sufficient|wallet balance is no longer|Root allows one withdrawal|withdrawal request is already pending/i.test(error.message)) {
            return res.status(409).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Could not review wallet withdrawal request' });
    }
});

router.get('/wallet/requests', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const type = req.query.type || '';
        const status = req.query.status || '';
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
        const paginated = req.query.page != null;
        const pageValue = Number(req.query.page || 1);
        const pageSizeValue = Number(req.query.pageSize || 10);
        const pageSize = Math.min(100, pageSizeValue);
        if ((req.query.from && !from) || (req.query.to && !to) ||
            (type && !['deposit', 'withdraw'].includes(type)) ||
            (status && !['pending', 'accepted', 'rejected'].includes(status)) ||
            (paginated && (!Number.isSafeInteger(pageValue) || pageValue < 1)) ||
            !Number.isSafeInteger(pageSizeValue) || pageSizeValue < 1 ||
            (from && to && to <= from)) {
            return res.status(400).json({ success: false, message: 'Invalid wallet analysis filters' });
        }
        const filters = { agentId: agent.id, from, to, type, status, search };
        const total = await corepayStore.countAgentWalletRequests(filters);
        const totalPages = Math.ceil(total / pageSize);
        const page = paginated ? Math.min(pageValue, Math.max(totalPages, 1)) : 1;
        const [requests, summary, profitSettings] = await Promise.all([
            corepayStore.listAgentWalletRequests(agent.id, paginated
                ? { ...filters, limit: pageSize, offset: (page - 1) * pageSize }
                : { ...filters, limit: 500 }),
            corepayStore.getAgentWalletRequestSummary(filters),
            corepayStore.getAgentProfitSettings(agent.id)
        ]);
        res.json({
            success: true,
            balance: agent.balance,
            requests,
            summary,
            ...(paginated ? { pagination: { page, pageSize, total, totalPages } } : {}),
            profitSettings
        });
    } catch (error) {
        console.error('Could not load agent wallet:', error.message);
        res.status(500).json({ success: false, message: 'Could not load agent wallet' });
    }
});

router.post('/wallet/requests', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const type = body.type === 'deposit' || body.type === 'withdraw' ? body.type : '';
        const profitWithdrawal = body.profitWithdrawal === true;
        const rawMethod = String(body.method || '').trim().toLowerCase();
        const method = rawMethod === 'telebirr'
            ? 'telebirr'
            : rawMethod === 'cbe'
                ? 'cbe'
                : ['ebirr', 'kaafiebirr', 'coopayebirr', 'mpesa', 'boa', 'zemen', 'siinqee', 'bank']
                    .includes(rawMethod) ? 'ebirr' : '';
        const amount = Number(body.amount);
        const transactionReference = body.transactionId || body.transaction_id ||
            body.transactionReference || body.sms || '';
        const transactionId = typeof transactionReference === 'string'
            ? transactionReference.trim().slice(0, 120) : '';
        const agentMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
        if (!type || !method || !Number.isFinite(amount) || amount < 10 || amount > 1_000_000 ||
            Math.round(amount * 100) !== amount * 100) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid type, payment method, and amount from 10 ETB to 1,000,000 ETB'
            });
        }
        if (type === 'withdraw' && agent.role === 'master_agent') {
            return res.status(400).json({
                success: false,
                message: 'Master Agent wallet withdrawals must be sent through the COREPAY Own Shop transfer route'
            });
        }
        if (type === 'withdraw' && agent.role === AGENT_ROLE) {
            return res.status(400).json({
                success: false,
                message: 'Child Agent withdrawals must be submitted through the COREPAY withdrawal card for Master Agent review.'
            });
        }
        if (type === 'deposit' && !transactionId) {
            return res.status(400).json({ success: false, message: 'Enter the payment transaction ID for your deposit' });
        }
        let payoutAccount = null;
        if (type === 'withdraw') {
            const payoutAccountId = Number(body.payoutAccountId);
            if (!Number.isSafeInteger(payoutAccountId) || payoutAccountId < 1) {
                return res.status(400).json({ success: false, message: 'Select a saved bank account for your withdrawal' });
            }
            payoutAccount = await corepayStore.getAgentWalletPayoutAccount(payoutAccountId, agent.id);
            if (!payoutAccount) {
                return res.status(400).json({ success: false, message: 'Selected payout account was not found' });
            }
        }
        if (type === 'withdraw' && amount > agent.balance) {
            return res.status(400).json({ success: false, message: 'Withdrawal amount is greater than your wallet balance' });
        }
        if (profitWithdrawal && type !== 'withdraw') {
            return res.status(400).json({ success: false, message: 'Profit withdrawals must use the withdrawal request type' });
        }
        if (profitWithdrawal && agent.role === 'master_agent') {
            return res.status(400).json({
                success: false,
                message: 'Master Agent earned-profit payouts must be sent through the COREPAY Own Shop transfer route'
            });
        }
        if (profitWithdrawal) {
            await childStore.ensureSchema();
            const profitSummary = await corepayStore.getAgentEarnedProfitSummary(agent.id);
            if (amount > profitSummary.availableProfit) {
                return res.status(400).json({
                    success: false,
                    message: `Withdrawal exceeds your available earned profit of ${profitSummary.availableProfit.toFixed(2)} ETB`
                });
            }
        }
        let receipt;
        try {
            receipt = parseWalletReceipt(body.receipt);
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }
        const profitPercent = type === 'deposit'
            ? (await corepayStore.getAgentProfitSettings(agent.id)).depositProfitPercent
            : 0;
        const profitAmount = type === 'deposit'
            ? Math.round((amount * profitPercent / 100) * 100) / 100
            : 0;
        const requestId = await corepayStore.createAgentWalletRequest({
            agentId: agent.id,
            type,
            amount,
            method,
            transactionId,
            recipientAccount: payoutAccount ? payoutAccount.account_number : '',
            bankName: payoutAccount ? payoutAccount.bank_name : '',
            accountHolder: payoutAccount ? payoutAccount.account_holder : '',
            receiptMime: receipt.mime,
            receiptData: receipt.data,
            agentMessage,
            profitPercent,
            profitAmount,
            profitWithdrawal
        });
        res.status(201).json({ success: true, requestId, message: 'Wallet request submitted for admin review' });
    } catch (error) {
        console.error('Could not submit agent wallet request:', error.message);
        if (/Root allows one withdrawal|withdrawal request is already pending/i.test(error.message)) {
            return res.status(409).json({ success: false, message: error.message });
        }
        if (/Withdrawal exceeds the available wallet balance|Withdrawal exceeds available earned profit/i.test(error.message)) {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Could not submit wallet request' });
    }
});

router.get('/wallet/requests/:id/receipt', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_WALLET_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent wallet access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Invalid request ID' });
        const receipt = await corepayStore.getAgentWalletReceipt(id);
        const requestResult = await corepayStore.db.query('SELECT agent_id FROM agent_wallet_requests WHERE id = $1::bigint', [id]);
        const request = requestResult.rows[0];
        if (!request || String(request.agent_id) !== String(agent.id)) return res.status(404).json({ success: false, message: 'Receipt not found' });
        if (!receipt || !receipt.receipt_data) return res.status(404).json({ success: false, message: 'No receipt was attached' });
        sendInlineFile(res, receipt.receipt_mime, receipt.receipt_data);
    } catch (error) {
        console.error('Could not load agent wallet receipt:', error.message);
        res.status(500).json({ success: false, message: 'Could not load wallet receipt' });
    }
});

router.get('/corepay/payment-accounts', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent payment-account access required' });
        }
        res.json({ success: true, accounts: await corepayStore.listAgentCorepayPaymentAccounts(agent.id) });
    } catch (error) {
        console.error('Could not load agent COREPAY payment accounts:', error.message);
        res.status(500).json({ success: false, message: 'Could not load COREPAY payment accounts' });
    }
});

router.post('/corepay/payment-accounts', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent payment-account access required' });
        }
        const accountInput = parseCorepayPaymentAccountInput(req.body);
        if (!accountInput) {
            return res.status(400).json({
                success: false,
                message: 'Choose a supported wallet or Ethiopian bank and enter the account holder name and account number'
            });
        }
        const result = await corepayStore.createAgentCorepayPaymentAccount({
            agentId: agent.id,
            ...accountInput
        });
        res.status(result.created ? 201 : 200).json({
            success: true,
            account: result.account,
            created: result.created,
            message: result.created ? 'COREPAY payment account saved' : 'This COREPAY payment account is already saved'
        });
    } catch (error) {
        const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
        if (status === 500) console.error('Could not save agent COREPAY payment account:', error.message);
        res.status(status).json({ success: false, message: error.message || 'Could not save COREPAY payment account' });
    }
});

router.put('/corepay/payment-accounts/:id', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent payment-account access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
            return res.status(400).json({ success: false, message: 'Invalid COREPAY payment account ID' });
        }
        const accountInput = parseCorepayPaymentAccountInput(req.body);
        if (!accountInput) {
            return res.status(400).json({
                success: false,
                message: 'Choose a supported wallet or Ethiopian bank and enter the account holder name and account number'
            });
        }
        const account = await corepayStore.updateAgentCorepayPaymentAccount(id, agent.id, accountInput);
        res.json({ success: true, account, message: 'COREPAY payment account updated' });
    } catch (error) {
        const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
        if (status === 500) console.error('Could not update agent COREPAY payment account:', error.message);
        res.status(status).json({ success: false, message: error.message || 'Could not update COREPAY payment account' });
    }
});

router.delete('/corepay/payment-accounts/:id', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Merchant Agent access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({ success: false, message: 'Invalid COREPAY payment account ID' });
        }
        if (!await corepayStore.deleteAgentCorepayPaymentAccount(id, agent.id)) {
            return res.status(404).json({ success: false, message: 'COREPAY payment account not found' });
        }
        res.json({ success: true, message: 'COREPAY payment account deleted' });
    } catch (error) {
        console.error('Could not delete agent COREPAY payment account:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete COREPAY payment account' });
    }
});

router.get('/corepay/shift', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Child Agent access required' });
        }
        await corepayStore.ready;
        const shift = await corepayStore.getChildAgentShiftState(agent.id);
        res.json({ success: true, shift });
    } catch (error) {
        console.error('Could not load child-agent shift:', error.message);
        res.status(500).json({ success: false, message: 'Could not load your Corepay shift' });
    }
});

router.post('/corepay/shift', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Child Agent access required' });
        }
        const enabled = req.body && req.body.enabled;
        if (typeof enabled !== 'boolean') {
            return res.status(400).json({ success: false, message: 'Choose whether your work shift is on or off.' });
        }
        const shift = await corepayStore.setChildAgentShiftEnabled(agent.id, enabled);
        res.json({
            success: true,
            shift,
            message: enabled ? 'Your work shift is on and visible on COREPAY.' : 'Your work shift is off and hidden from new COREPAY assignments.'
        });
    } catch (error) {
        if (error && [
            'CHILD_SHIFT_NOT_CONFIGURED',
            'CHILD_SHIFT_OUTSIDE_WINDOW',
            'CHILD_SHIFT_ACCOUNT_REQUIRED',
            'CHILD_SHIFT_NEEDS_BALANCE'
        ].includes(error.code)) {
            return res.status(409).json({ success: false, message: error.message });
        }
        console.error('Could not update child-agent shift:', error.message);
        res.status(500).json({ success: false, message: 'Could not update your work shift' });
    }
});

router.get('/corepay/presence', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (agent.role !== MASTER_AGENT_ROLE) {
            return res.status(403).json({ success: false, message: 'Master Agent access required' });
        }
        const availability = await corepayStore.getMasterAgentCorepayAvailability(agent.id);
        if (!availability) {
            return res.status(404).json({ success: false, message: 'Master Agent account not found' });
        }
        res.json({ success: true, availability });
    } catch (error) {
        console.error('Could not load Master Agent COREPAY availability:', error.message);
        res.status(500).json({ success: false, message: 'Could not load COREPAY availability' });
    }
});

router.post('/corepay/presence', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Merchant Agent access required' });
        }
        if (agent.role === MASTER_AGENT_ROLE) {
            const enabled = req.body && req.body.online;
            if (req.body && req.body.heartbeat === true) {
                if (enabled !== true) {
                    return res.status(400).json({ success: false, message: 'Availability heartbeats must be online.' });
                }
                const availability = await corepayStore.heartbeatMasterAgentCorepayAvailability(agent.id);
                if (!availability) {
                    return res.status(404).json({ success: false, message: 'Master Agent account not found' });
                }
                return res.json({ success: true, availability });
            }
            if (typeof enabled !== 'boolean') {
                return res.status(400).json({ success: false, message: 'Choose whether COREPAY availability is on or off.' });
            }
            const availability = await corepayStore.setMasterAgentCorepayAvailability(agent.id, enabled);
            if (!availability) {
                return res.status(404).json({ success: false, message: 'Master Agent account not found' });
            }
            return res.json({
                success: true,
                availability,
                message: enabled
                    ? 'COREPAY availability is on and visible to players.'
                    : 'COREPAY availability is off and hidden from new assignments.'
            });
        }
        if (agent.role === AGENT_ROLE && (!req.body || req.body.online !== false)) {
            const shift = await corepayStore.getChildAgentShiftState(agent.id);
            if (shift && !shift.corepay_account_ready) {
                return res.status(409).json({
                    success: false,
                    message: 'Add a COREPAY bank or wallet account in Tracking Live before turning your shift on.'
                });
            }
            if (shift && shift.shift_account_eligible !== true) {
                return res.status(409).json({
                    success: false,
                    message: 'Your Master Agent must balance shifts after your COREPAY account is saved.'
                });
            }
            if (!shift || !shift.shift_is_active) {
                return res.status(409).json({
                    success: false,
                    message: 'Turn COREPAY on only during your assigned shift.'
                });
            }
            if (!shift.corepay_account_ready) {
                return res.status(409).json({
                    success: false,
                    message: 'Add a COREPAY bank or wallet account in Tracking Live before turning your shift on.'
                });
            }
        }
        if (req.body && req.body.online === false) {
            await db.query('DELETE FROM corepay_agent_presence WHERE agent_id = $1::bigint', [agent.id]);
        } else {
            await db.query(`INSERT INTO corepay_agent_presence (agent_id, last_seen)
                VALUES ($1::bigint, CURRENT_TIMESTAMP)
                ON CONFLICT(agent_id) DO UPDATE SET last_seen = CURRENT_TIMESTAMP`, [agent.id]);
        }
        if (res.headersSent) return;
        return res.json({ success: true });
    } catch (error) {
        if (res.headersSent) return;
        if (error && error.code === 'MASTER_COREPAY_ACCOUNT_REQUIRED') {
            return res.status(409).json({ success: false, message: error.message });
        }
        console.error('Could not update COREPAY agent availability:', error.message);
        res.status(500).json({ success: false, message: 'Could not update agent availability' });
    }
});

router.get('/merchant/requests', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Merchant Agent access required' });
        }
        const status = String(req.query.status || 'all');
        const type = String(req.query.type || 'all');
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const pageValue = Number(req.query.page || 1);
        const pageSize = 10;
        if (        (req.query.from && !from) || (req.query.to && !to) || (from && to && to <= from) ||
        !['all', 'pending', 'accepted', 'rejected'].includes(status) ||
            !['all', 'deposit', 'withdraw'].includes(type) ||
            !Number.isSafeInteger(pageValue) || pageValue < 1) {
            return res.status(400).json({ success: false, message: 'Invalid merchant request filters' });
        }
        const result = await corepayStore.listMerchantRequests(agent.id, {
            page: pageValue,
            pageSize,
            status,
            type,
            from,
            to
        });
        res.json({
            success: true,
            merchantId: agent.merchantId,
            merchantAccessEnabled: agent.merchantAccessEnabled,
            requests: result.requests,
            pagination: {
                page: result.page,
                pageSize: result.pageSize,
                total: result.total,
                totalPages: result.totalPages
            }
        });
    } catch (error) {
        console.error('Could not load agent merchant requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load merchant requests' });
    }
});

router.post('/merchant/requests/:id/review', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!MERCHANT_AGENT_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Merchant Agent access required' });
        }
        const id = Number(req.params.id);
        const decision = req.body && req.body.decision;
        if (!Number.isSafeInteger(id) || id < 1 || !['accept', 'reject'].includes(decision)) {
            return res.status(400).json({ success: false, message: 'Choose a valid merchant request and decision' });
        }
        const request = await corepayStore.reviewMerchantRequest(id, agent.id, decision, agent.username);
        const profitMessage = decision === 'accept' && Number(request.profit_amount) > 0
            ? request.profit_settled
                ? `; ${Number(request.profit_amount).toFixed(2)} ETB agent profit credited from the shared platform fund pool`
                : `; agent profit settlement did not complete; contact Root to reconcile the request`
            : '';
        res.json({
            success: true,
            request,
            message: `Merchant ${request.type} request ${request.status}${profitMessage}`
        });
    } catch (error) {
        const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
        if (status === 500) console.error('Could not review agent merchant request:', error.message);
        res.status(status).json({ success: false, message: error.message || 'Could not review merchant request' });
    }
});

router.get('/corepay/requests', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_SESSION_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent portal access required' });
        }
        const from = req.query.from ? validateFinanceDateTime(req.query.from) : null;
        const to = req.query.to ? validateFinanceDateTime(req.query.to) : null;
        const type = req.query.type || '';
        const status = req.query.status || '';
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
        const pageValue = Number(req.query.page || 1);
        const pageSize = 10;
        if ((req.query.from && !from) || (req.query.to && !to) ||
            (type && !['deposit', 'withdraw'].includes(type)) ||
            (status && !['pending', 'accepted', 'rejected'].includes(status)) ||
            !Number.isSafeInteger(pageValue) || pageValue < 1 ||
            (from && to && to <= from)) {
            return res.status(400).json({ success: false, message: 'Invalid finance analysis filters' });
        }
        const filters = {
            agentId: agent.id,
            from,
            to,
            type,
            status,
            search,
            includeRefunded: true
        };
        const total = await corepayStore.countRequests(filters);
        const totalPages = Math.ceil(total / pageSize);
        const page = Math.min(pageValue, Math.max(totalPages, 1));
        const requests = await corepayStore.listRequests({
            ...filters,
            limit: pageSize,
            offset: (page - 1) * pageSize
        });
        const summary = await corepayStore.getAgentFinanceSummary(agent.id, filters);
        summary.totalCount = await corepayStore.countRequests({ ...filters, status: '' });
        res.json({
            success: true,
            requests,
            summary,
            profitSettings: await corepayStore.getAgentProfitSettings(agent.id),
            pagination: { page, pageSize, total, totalPages }
        });
    } catch (error) {
        console.error('Could not load agent COREPAY requests:', error.message);
        res.status(500).json({ success: false, message: 'Could not load COREPAY requests' });
    }
});

router.get('/corepay/requests/:id/messages', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_SESSION_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent portal access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Invalid COREPAY request ID' });
        const request = await corepayStore.getRequestParticipants(id);
        if (!request || Number(request.agent_id) !== Number(agent.id)) {
            return res.status(404).json({ success: false, message: 'Assigned COREPAY request not found' });
        }
        res.json({ success: true, messages: await corepayStore.listRequestMessages(id, 'agent', agent.id) });
    } catch (error) {
        console.error('Could not load agent COREPAY conversation:', error.message);
        res.status(500).json({ success: false, message: 'Could not load request messages' });
    }
});

router.post('/corepay/requests/:id/messages', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_SESSION_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent portal access required' });
        }
        const id = Number(req.params.id);
        const recipientRole = req.body && req.body.recipientRole;
        const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim().slice(0, 1000) : '';
        if (!Number.isSafeInteger(id) || id < 1 || !message || !['customer', 'root'].includes(recipientRole)) {
            return res.status(400).json({ success: false, message: 'Choose a customer or Root and enter a message' });
        }
        const request = await corepayStore.getRequestParticipants(id);
        if (!request || Number(request.agent_id) !== Number(agent.id)) {
            return res.status(404).json({ success: false, message: 'Assigned COREPAY request not found' });
        }
        const sent = await corepayStore.addRequestMessage({
            requestId: id,
            senderRole: 'agent',
            senderId: agent.id,
            senderName: agent.fullname || agent.username,
            recipientRole,
            recipientId: recipientRole === 'customer' ? Number(request.user_id) : null,
            message
        });
        res.status(201).json({ success: true, message: 'Message sent', sent });
    } catch (error) {
        console.error('Could not send agent COREPAY message:', error.message);
        res.status(500).json({ success: false, message: error.message || 'Could not send message' });
    }
});

router.get('/corepay/requests/:id/receipt', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_SESSION_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent portal access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Invalid request ID' });
        const receipt = await corepayStore.getReceipt(id);
        if (!receipt || String(receipt.agent_id) !== String(agent.id)) return res.status(404).json({ success: false, message: 'Receipt not found' });
        if (!receipt.receipt_data) return res.status(404).json({ success: false, message: 'No receipt was attached' });
        sendInlineFile(res, receipt.receipt_mime, receipt.receipt_data);
    } catch (error) {
        console.error('Could not load agent COREPAY receipt:', error.message);
        res.status(500).json({ success: false, message: 'Could not load receipt' });
    }
});

router.post('/corepay/requests/:id/review', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_SESSION_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent portal access required' });
        }
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Invalid request ID' });
        const decision = req.body && req.body.decision;
        if (decision !== 'accept') {
            return res.status(400).json({ success: false, message: 'Agents can only accept assigned COREPAY requests' });
        }
        const requestResult = await corepayStore.db.query(
            'SELECT type, cashier_id FROM corepay_requests WHERE id = $1::bigint AND agent_id = $2::bigint',
            [id, agent.id]
        );
        const request = requestResult.rows[0];
        if (!request) return res.status(404).json({ success: false, message: 'Assigned COREPAY request not found' });
        if (request.cashier_id != null) {
            return res.status(403).json({ success: false, message: 'This COREPAY request is assigned directly to its cashier for review.' });
        }
        let payout = null;
        if (request.type === 'withdraw') {
            try {
                payout = parseWithdrawalPayoutReceipt(req.body && req.body.payoutReceipt);
            } catch (error) {
                return res.status(400).json({ success: false, message: error.message });
            }
        }
        const transactionId = typeof (req.body && req.body.transactionId) === 'string'
            ? req.body.transactionId.trim().slice(0, 120)
            : '';
        if (payout) payout.transactionId = transactionId;
        const result = await corepayStore.reviewRequest(id, agent, decision, payout);
        const depositProfit = result.type === 'deposit' ? Number(result.profit_amount) || 0 : 0;
        const profitMessage = depositProfit > 0
            ? result.profit_settled
                ? ` ${depositProfit.toFixed(2)} ETB customer deposit profit credited to your agent wallet; any pool shortfall is recorded in the shared fund pool balance.`
                : ` ${depositProfit.toFixed(2)} ETB customer deposit profit needs settlement review.`
            : '';
        res.json({
            success: true,
            request: result,
            message: `COREPAY request ${result.status}.${profitMessage}`
        });
    } catch (error) {
        const status = Number(error.status) >= 400 && Number(error.status) < 600
            ? Number(error.status)
            : /not found|another agent/i.test(error.message) ? 404
                : /already|balance|choose|attach|receipt/i.test(error.message) ? 409 : 500;
        if (status === 500) console.error('Could not review agent COREPAY request:', error.message);
        res.status(status).json({ success: false, message: error.message || 'Could not review request' });
    }
});

router.post('/corepay/requests/:id/message', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (!agent) return res.status(401).json({ success: false, message: 'Sign in to continue' });
        if (!AGENT_SESSION_ROLES.has(agent.role)) {
            return res.status(403).json({ success: false, message: 'Agent portal access required' });
        }
        const id = Number(req.params.id);
        const message = typeof (req.body && req.body.message) === 'string' ? req.body.message.trim().slice(0, 1000) : '';
        if (!Number.isSafeInteger(id) || id < 1 || !message) {
            return res.status(400).json({ success: false, message: 'Enter a valid request ID and message' });
        }
        if (!await corepayStore.updateMessage(id, agent.id, message)) {
            return res.status(404).json({ success: false, message: 'Assigned COREPAY request not found' });
        }
        res.json({ success: true, message: 'Message saved' });
    } catch (error) {
        console.error('Could not save agent COREPAY message:', error.message);
        res.status(500).json({ success: false, message: 'Could not save message' });
    }
});

router.post('/logout', async (req, res) => {
    try {
        const agent = await getAgentFromRequest(req);
        if (agent) await db.query('DELETE FROM corepay_agent_presence WHERE agent_id = $1::bigint', [agent.id]);
    } catch (error) {
        console.error('Could not clear COREPAY agent availability:', error.message);
    }
    const cookieName = req.agentPortalCookieName ||
        (req.headers['x-agent-portal'] === 'admin' ||
            (req.query && req.query.portal === 'admin')
            ? ADMIN_COOKIE_NAME
            : COOKIE_NAME);
    res.clearCookie(cookieName, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/agent-portal'
    });
    res.json({ success: true });
});

module.exports = router;
