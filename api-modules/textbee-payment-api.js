'use strict';

const express = require('express');
const crypto = require('crypto');
const authToken = require('./auth-token');
const paymentLimits = require('./payment-limits');
const database = require('../database/db');
const pool = database.pool || database.db;
const { normalizeEthiopianPhone } = require('./ethiopian-phone');

if (!pool || typeof pool.query !== 'function') {
    throw new Error('Textbee payments require an initialized PostgreSQL pool.');
}

const router = express.Router();
const TEXTBEE_API_BASE = 'https://api.textbee.dev/api/v1';
const ROOT_ADMIN_ROLES = new Set(['superroot', 'admin']);
const WEBHOOK_TOLERANCE_SECONDS = 300;
const PAYMENT_MATCH_WINDOW_MS = 15 * 60 * 1000;
const PAYMENT_MATCH_PRE_REQUEST_MS = 2 * 60 * 1000;
const DEFAULT_FINANCE_SETTINGS = {
    depositFees: { flatEtb: 2, percent: 1.5 },
    otp: { length: 6, expirySeconds: 180, template: 'Your OTP is {otp}. Valid for {minutes} minutes.' },
    paymentCallback: '/api/payment/callback'
};

const textbeeSchemaReady = pool.query(`
    CREATE TABLE IF NOT EXISTS textbee_payment_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        api_key_iv TEXT NOT NULL DEFAULT '',
        api_key_auth_tag TEXT NOT NULL DEFAULT '',
        encrypted_webhook_secret TEXT NOT NULL DEFAULT '',
        webhook_secret_iv TEXT NOT NULL DEFAULT '',
        webhook_secret_auth_tag TEXT NOT NULL DEFAULT '',
        public_base_url TEXT NOT NULL DEFAULT '',
        trusted_senders_json TEXT NOT NULL DEFAULT '[]',
        auto_approve_enabled INTEGER NOT NULL DEFAULT 0,
        finance_settings_json TEXT NOT NULL DEFAULT '{}',
        webhook_id TEXT,
        registered_webhook_url TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS textbee_payment_requests (
        request_id BIGINT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        account_phone TEXT NOT NULL DEFAULT '',
        expected_reference TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS textbee_payment_events (
        id BIGSERIAL PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        sms_id TEXT NOT NULL UNIQUE,
        sender TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL DEFAULT '',
        amount_cents INTEGER,
        transaction_reference TEXT NOT NULL DEFAULT '',
        payer_phone TEXT NOT NULL DEFAULT '',
        is_payment_received INTEGER NOT NULL DEFAULT 0,
        received_at TEXT NOT NULL,
        match_status TEXT NOT NULL DEFAULT 'unmatched',
        matched_request_id BIGINT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_textbee_payment_events_reference
        ON textbee_payment_events(transaction_reference);
    CREATE TABLE IF NOT EXISTS textbee_payment_matches (
        request_id BIGINT PRIMARY KEY,
        sms_id TEXT NOT NULL UNIQUE,
        transaction_reference TEXT NOT NULL UNIQUE,
        payer_phone TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        matched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
`).then(() => pool.query(`
        ALTER TABLE textbee_payment_config
        ADD COLUMN IF NOT EXISTS registered_webhook_url TEXT NOT NULL DEFAULT ''
    `))
.then(() => pool.query(`
    ALTER TABLE textbee_payment_config
    ADD COLUMN IF NOT EXISTS finance_settings_json TEXT NOT NULL DEFAULT '{}'
`))
    .then(() => pool.query(`
        INSERT INTO textbee_payment_config (id) VALUES (1)
        ON CONFLICT (id) DO NOTHING
    `))
    .then(() => true)
    .catch(error => {
        console.error('[TEXTBEE] Could not initialize database schema:', error.message);
        return false;
    });

router.use(async (req, res, next) => {
    if (!await textbeeSchemaReady) {
        return res.status(503).json({ success: false, message: 'TextBee payments are unavailable.' });
    }
    return next();
});

async function configRow(db = pool) {
    await textbeeSchemaReady;
    const result = await db.query('SELECT * FROM textbee_payment_config WHERE id = 1');
    return result.rows[0];
}

function parseFinanceSettings(value) {
    try {
        const parsed = JSON.parse(value || '{}');
        return {
            depositFees: { ...DEFAULT_FINANCE_SETTINGS.depositFees, ...(parsed.depositFees || {}) },
            otp: { ...DEFAULT_FINANCE_SETTINGS.otp, ...(parsed.otp || {}) },
            paymentCallback: parsed.paymentCallback || DEFAULT_FINANCE_SETTINGS.paymentCallback
        };
    } catch (error) {
        console.error('Stored Finance API settings are invalid:', error.message);
        return JSON.parse(JSON.stringify(DEFAULT_FINANCE_SETTINGS));
    }
}

function normalizeFinanceSettings(input, current) {
    if (input === undefined) return { settings: current };
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'Finance settings must be an object.' };
    }
    if (input.depositFees !== undefined &&
        (!input.depositFees || typeof input.depositFees !== 'object' || Array.isArray(input.depositFees)) ||
        input.otp !== undefined && (!input.otp || typeof input.otp !== 'object' || Array.isArray(input.otp))) {
        return { error: 'Deposit fees and OTP settings must be objects.' };
    }
    const depositFees = input.depositFees || {};
    const otp = input.otp || {};
    const flatEtb = depositFees.flatEtb === undefined ? current.depositFees.flatEtb : Number(depositFees.flatEtb);
    const percent = depositFees.percent === undefined ? current.depositFees.percent : Number(depositFees.percent);
    const length = otp.length === undefined ? current.otp.length : Number(otp.length);
    const expirySeconds = otp.expirySeconds === undefined ? current.otp.expirySeconds : Number(otp.expirySeconds);
    const template = otp.template === undefined ? current.otp.template : otp.template;
    const paymentCallback = input.paymentCallback === undefined ? current.paymentCallback : input.paymentCallback;

    if (!Number.isFinite(flatEtb) || flatEtb < 0 || flatEtb > 10000 ||
        !Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { error: 'Enter valid deposit fees.' };
    }
    if (!Number.isInteger(length) || length < 4 || length > 8 ||
        !Number.isInteger(expirySeconds) || expirySeconds < 30 || expirySeconds > 600) {
        return { error: 'OTP length must be 4–8 digits and expiry must be 30–600 seconds.' };
    }
    if (typeof template !== 'string' || template.length > 500 || /[\u0000-\u001f]/.test(template)) {
        return { error: 'Enter a valid OTP message template.' };
    }
    if (typeof paymentCallback !== 'string' || paymentCallback.length > 256 ||
        !paymentCallback.startsWith('/') || paymentCallback.startsWith('//') ||
        /[\u0000-\u001f]/.test(paymentCallback)) {
        return { error: 'Payment callback must be a local path beginning with one slash.' };
    }
    return {
        settings: {
            depositFees: { flatEtb, percent },
            otp: { length, expirySeconds, template },
            paymentCallback
        }
    };
}

async function deriveEncryptionKey() {
    let secret = String(process.env.FUND_TOKEN_SECRET || '').trim();
    if (!secret) {
        const result = await pool.query("SELECT value FROM fund_secrets WHERE name = 'token_secret'");
        const row = result.rows[0];
        secret = row && row.value;
    }
    if (!secret) throw new Error('Server encryption secret is unavailable. Set FUND_TOKEN_SECRET before saving TextBee credentials.');
    return crypto.createHash('sha256')
        .update('textbee-payment-config:v1\0')
        .update(String(secret))
        .digest();
}

async function encryptSecret(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', await deriveEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return {
        encrypted: encrypted.toString('hex'),
        iv: iv.toString('hex'),
        authTag: cipher.getAuthTag().toString('hex')
    };
}

async function decryptSecret(encrypted, iv, authTag) {
    if (!encrypted) return '';
    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        await deriveEncryptionKey(),
        Buffer.from(iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));
    return Buffer.concat([
        decipher.update(Buffer.from(encrypted, 'hex')),
        decipher.final()
    ]).toString('utf8');
}

async function getApiKey() {
    const environmentKey = String(process.env.TEXTBEE_API_KEY || '').trim();
    if (environmentKey) return environmentKey;
    const row = await configRow();
    return decryptSecret(row.encrypted_api_key, row.api_key_iv, row.api_key_auth_tag);
}

async function getWebhookSecret() {
    const row = await configRow();
    return decryptSecret(row.encrypted_webhook_secret, row.webhook_secret_iv, row.webhook_secret_auth_tag);
}

async function getTrustedSenders(row) {
    if (!row) row = await configRow();
    try {
        const parsed = JSON.parse(row.trusted_senders_json || '[]');
        return Array.isArray(parsed)
            ? parsed.filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean)
            : [];
    } catch (error) {
        console.error('Stored TextBee trusted sender list is invalid:', error.message);
        return [];
    }
}

function getPublicWebhookUrl(row) {
    return row.public_base_url ? `${row.public_base_url}/api/textbee-payments/webhook` : '';
}

function parsePublicBaseUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    let parsed;
    try {
        parsed = new URL(raw);
    } catch (error) {
        throw new Error('Enter a valid public HTTPS base URL.');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error('Use a public HTTPS base URL without credentials, query parameters, or fragments.');
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '/api/textbee-payments/webhook') {
        throw new Error('Enter the site base URL or the TextBee webhook URL.');
    }
    if (['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(parsed.hostname)) {
        throw new Error('The TextBee callback must use a publicly reachable host.');
    }
    return parsed.origin;
}

function verifyToken(token) {
    return new Promise(resolve => authToken.verify(token, (claims, error) => {
        resolve(error ? null : claims);
    }));
}

async function requireRootAdmin(req, res, next) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) return res.status(401).json({ success: false, message: 'Admin sign-in required.' });

    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Invalid admin session.' });
    }
    const claims = await verifyToken(token);
    if (!claims || claims.scope !== 'root-admin' || !ROOT_ADMIN_ROLES.has(claims.role) || !claims.sid) {
        return res.status(403).json({ success: false, message: 'Only a superroot or admin can manage TextBee settings.' });
    }
    try {
        const result = await pool.query('SELECT logout_at FROM staff_sessions WHERE id = $1::text', [claims.sid]);
        const session = result.rows[0];
        if (!session || session.logout_at) {
            return res.status(401).json({ success: false, message: 'Admin session has expired.' });
        }
    } catch (error) {
        console.error('Could not verify the TextBee admin session:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the admin session.' });
    }
    req.textbeeAdmin = claims;
    next();
}

async function requireAppUser(req, res, next) {
    const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyToken(match && match[1]);
    if (!claims || claims.scope !== 'app' || !claims.uid) {
        return res.status(401).json({ success: false, message: 'Sign in again before checking a payment.' });
    }
    const userId = Number(claims.uid);
    if (!Number.isSafeInteger(userId) || userId < 1) {
        return res.status(401).json({ success: false, message: 'The signed-in account is invalid.' });
    }
    try {
        const result = await pool.query('SELECT id, username, phone, balance FROM users WHERE id = $1::bigint', [userId]);
        const user = result.rows[0];
        if (!user) return res.status(401).json({ success: false, message: 'The signed-in account no longer exists.' });
        req.textbeePlayer = user;
        next();
    } catch (error) {
        console.error('Could not verify the TextBee payment account:', error.message);
        res.status(500).json({ success: false, message: 'Could not verify the signed-in account.' });
    }
}

function normalizeReference(value) {
    return String(value || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
}

function parsePaymentMessage(message) {
    const text = String(message || '').slice(0, 4000);
    const amountMatches = Array.from(text.matchAll(
        /(?:ETB|BIRR|BR)\s*([0-9][0-9,]*(?:\.\d{1,2})?)|([0-9][0-9,]*(?:\.\d{1,2})?)\s*(?:ETB|BIRR|BR)\b/gi
    ));
    let amountCents = null;
    if (amountMatches.length === 1) {
        const rawAmount = (amountMatches[0][1] || amountMatches[0][2]).replace(/,/g, '');
        const amount = Number(rawAmount);
        if (Number.isFinite(amount) && amount > 0) amountCents = Math.round(amount * 100);
    }

    const referenceMatches = Array.from(text.matchAll(
        /\b(?:transaction|txn|reference|ref|trace)(?:\s*(?:id|no\.?|number|#))?\s*[:#-]?\s*([a-z0-9][a-z0-9/-]{4,})/gi
    ));
    const references = [...new Set(referenceMatches.map(match => normalizeReference(match[1])).filter(Boolean))];
    const transactionReference = references.length === 1 ? references[0] : '';

    const phoneMatches = text.match(/(?:\+?251[\s().-]?9(?:[\s().-]?\d){8}|0?9(?:[\s().-]?\d){8})/g) || [];
    const payerPhones = [...new Set(phoneMatches.map(normalizeEthiopianPhone).filter(Boolean))];
    const payerPhone = payerPhones.length === 1 ? payerPhones[0] : '';

    const hasCreditLanguage = /\b(received|credited|deposit(?:ed)?|incoming|transferred to)\b/i.test(text);
    const hasDebitOrReversalLanguage = /\b(debit(?:ed)?|withdraw(?:n|al)?|sent from|deduct(?:ed)?|revers(?:al|ed)|failed|declined|refunded)\b/i.test(text);
    return {
        amountCents,
        transactionReference,
        payerPhone,
        isPaymentReceived: Boolean(hasCreditLanguage && !hasDebitOrReversalLanguage)
    };
}

async function trustedSender(sender, config) {
    const normalized = String(sender || '').trim().toLowerCase();
    return normalized !== '' && (await getTrustedSenders(config)).some(value => value.toLowerCase() === normalized);
}

function parseTimestamp(value) {
    if (!value) return NaN;
    const normalized = String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`;
    return Date.parse(normalized);
}

function appendVerificationMessage(currentMessage, event) {
    const marker = `TextBee verified SMS: ${event.sms_id}`;
    if (String(currentMessage || '').includes(marker)) return String(currentMessage || '');
    return [
        String(currentMessage || '').trim(),
        marker,
        `Payment SMS sender: ${event.sender}`,
        `Verified transaction reference: ${event.transaction_reference}`,
        `Verified payer phone: ${event.payer_phone}`,
        `Verified SMS amount: ${(event.amount_cents / 100).toFixed(2)} ETB`,
        `Verified SMS text: ${event.message}`
    ].filter(Boolean).join('\n');
}

async function tryMatchEvent(eventId) {
    const config = await configRow();
    if (Number(config.auto_approve_enabled) !== 1) return false;
    const eventResult = await pool.query('SELECT * FROM textbee_payment_events WHERE id = $1::bigint', [eventId]);
    const event = eventResult.rows[0];
    if (!event || event.match_status !== 'unmatched' ||
        !await trustedSender(event.sender, config) ||
        !event.is_payment_received ||
        !event.payer_phone ||
        !event.transaction_reference ||
        !Number.isSafeInteger(event.amount_cents) ||
        event.amount_cents <= 0) {
        return false;
    }
    const matchResult = await pool.query('SELECT 1 FROM textbee_payment_matches WHERE transaction_reference = $1::text',
        [event.transaction_reference]);
    if (matchResult.rows.length) {
        await pool.query("UPDATE textbee_payment_events SET match_status = 'duplicate' WHERE id = $1::bigint", [event.id]);
        return false;
    }

    const requestsResult = await pool.query(`
        SELECT l.request_id, l.user_id, l.account_phone, l.expected_reference, l.created_at,
               r.amount, r.type, r.status, r.message, u.username, u.balance
          FROM textbee_payment_requests l
          JOIN requests r ON r.id = l.request_id
          JOIN users u ON u.id = l.user_id
         WHERE r.status = 'pending' AND lower(r.type) = 'deposit'
    `);
    const eventTime = parseTimestamp(event.received_at);
    const candidates = requestsResult.rows.filter(request => {
        const requestTime = parseTimestamp(request.created_at);
        const accountPhone = normalizeEthiopianPhone(request.account_phone);
        const amountCents = Math.round(Number(request.amount) * 100);
        if (!Number.isFinite(requestTime) || !Number.isFinite(eventTime) ||
            eventTime < requestTime - PAYMENT_MATCH_PRE_REQUEST_MS ||
            eventTime > requestTime + PAYMENT_MATCH_WINDOW_MS ||
            amountCents !== event.amount_cents ||
            !accountPhone || accountPhone !== event.payer_phone) {
            return false;
        }
        const expectedReference = normalizeReference(request.expected_reference);
        return !expectedReference || expectedReference === event.transaction_reference;
    });
    if (candidates.length !== 1) return false;

    const request = candidates[0];
    const amount = Math.round(Number(request.amount) * 100) / 100;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const currentEventResult = await client.query('SELECT * FROM textbee_payment_events WHERE id = $1::bigint FOR UPDATE',
            [event.id]);
        const currentEvent = currentEventResult.rows[0];
        const currentRequestResult = await client.query('SELECT status, user_id, amount, message FROM requests WHERE id = $1::bigint FOR UPDATE',
            [request.request_id]);
        const currentRequest = currentRequestResult.rows[0];
        if (!currentEvent || currentEvent.match_status !== 'unmatched' ||
            !currentRequest || currentRequest.status !== 'pending' ||
            Number(currentRequest.user_id) !== Number(request.user_id) ||
            Math.round(Number(currentRequest.amount) * 100) !== event.amount_cents) {
            await client.query('ROLLBACK');
            return false;
        }
        const duplicateResult = await client.query('SELECT 1 FROM textbee_payment_matches WHERE transaction_reference = $1::text',
            [event.transaction_reference]);
        if (duplicateResult.rows.length) {
            await client.query("UPDATE textbee_payment_events SET match_status = 'duplicate' WHERE id = $1::bigint",
                [event.id]);
            await client.query('COMMIT');
            return false;
        }

        const userResult = await client.query('SELECT id, username, balance FROM users WHERE id = $1::bigint FOR UPDATE',
            [request.user_id]);
        const user = userResult.rows[0];
        if (!user) {
            await client.query('ROLLBACK');
            return false;
        }
        const oldBalance = Number(user.balance) || 0;
        const newBalance = Math.round((oldBalance + amount) * 100) / 100;
        const requestUpdate = await client.query(`
            UPDATE requests
               SET status = 'approved', message = $1::text, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2::bigint AND status = 'pending'
        `, [appendVerificationMessage(currentRequest.message, event), request.request_id]);
        if (requestUpdate.rowCount !== 1) {
            await client.query('ROLLBACK');
            return false;
        }

        await client.query("UPDATE users SET balance = $1::double precision, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint",
            [newBalance, user.id]);
        await client.query(`
            INSERT INTO fund_operations
                (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
            VALUES ($1::bigint, 'charge', $2::double precision, $3::text,
                    'TextBee auto-approval', $4::double precision, $5::double precision, CURRENT_TIMESTAMP)
        `, [user.id, amount, `Deposit auto-approved via TextBee (request #${request.request_id})`, oldBalance, newBalance]);
        await client.query(`
            INSERT INTO textbee_payment_matches
                (request_id, sms_id, transaction_reference, payer_phone, amount_cents)
            VALUES ($1::bigint, $2::text, $3::text, $4::text, $5::integer)
        `, [request.request_id, event.sms_id, event.transaction_reference, event.payer_phone, event.amount_cents]);
        await client.query(`
            UPDATE textbee_payment_events
               SET match_status = 'matched', matched_request_id = $1::bigint, message = ''
             WHERE id = $2::bigint AND match_status = 'unmatched'
        `, [request.request_id, event.id]);
        await client.query('COMMIT');
        return true;
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('TextBee payment match rollback failed:', rollbackError.message));
        console.error(`Could not auto-approve TextBee payment for request #${request.request_id}:`, error.message);
        return false;
    } finally {
        client.release();
    }
}

async function storeIncomingSms({ idempotencyKey, smsId, sender, message, receivedAt }) {
    const senderName = String(sender || '').trim().slice(0, 120);
    if (!await trustedSender(senderName)) return { duplicate: false, ignored: true, matched: false };
    await pool.query(`
        DELETE FROM textbee_payment_events
         WHERE match_status = 'unmatched'
           AND CAST(created_at AS TIMESTAMPTZ) < (CURRENT_TIMESTAMP - INTERVAL '1 day')
    `);
    const parsed = parsePaymentMessage(message);
    if (!parsed.isPaymentReceived || !parsed.amountCents ||
        !parsed.transactionReference || !parsed.payerPhone) {
        return { duplicate: false, ignored: true, matched: false };
    }
    const receivedTimestamp = Date.parse(receivedAt || '');
    if (!Number.isFinite(receivedTimestamp)) return { duplicate: false, ignored: true, matched: false };
    const timestamp = new Date(receivedTimestamp).toISOString();
    const result = await pool.query(`
        INSERT INTO textbee_payment_events
            (idempotency_key, sms_id, sender, message, amount_cents, transaction_reference,
             payer_phone, is_payment_received, received_at)
        VALUES ($1::text, $2::text, $3::text, $4::text, $5::integer, $6::text,
                $7::text, $8::integer, $9::text)
        ON CONFLICT DO NOTHING RETURNING id
    `, [
        idempotencyKey.slice(0, 200),
        smsId.slice(0, 200),
        senderName,
        String(message || '').slice(0, 4000),
        parsed.amountCents,
        parsed.transactionReference,
        parsed.payerPhone,
        parsed.isPaymentReceived ? 1 : 0,
        timestamp
    ]);
    if (result.rowCount !== 1) return { duplicate: true, ignored: false, matched: false };
    const matched = await tryMatchEvent(Number(result.rows[0].id));
    return { duplicate: false, ignored: false, matched };
}

async function getRequestForPlayer(requestId, userId) {
    const result = await pool.query(`
        SELECT r.id, r.type, r.status, r.amount, r.message, r.created_at,
               l.expected_reference, l.account_phone
          FROM requests r
          JOIN textbee_payment_requests l ON l.request_id = r.id
         WHERE r.id = $1::bigint AND r.user_id = $2::bigint AND l.user_id = $2::bigint
    `, [requestId, userId]);
    return result.rows[0];
}

async function getRequestStatus(requestId, userId) {
    const request = await getRequestForPlayer(requestId, userId);
    if (!request) return null;
    const matchResult = await pool.query(`
        SELECT transaction_reference, payer_phone, amount_cents, matched_at
          FROM textbee_payment_matches WHERE request_id = $1::bigint
    `, [requestId]);
    const match = matchResult.rows[0];
    return {
        requestId: Number(request.id),
        status: request.status,
        amount: Number(request.amount),
        autoMatched: Boolean(match),
        verifiedReference: match && match.transaction_reference,
        verifiedAt: match && match.matched_at
    };
}

async function textbeeRequest(path, { method = 'GET', body } = {}) {
    const apiKey = await getApiKey();
    if (!apiKey) {
        const error = new Error('TextBee API key is not configured in Root Finance settings.');
        error.statusCode = 503;
        throw error;
    }
    const response = await fetch(`${TEXTBEE_API_BASE}${path}`, {
        method,
        headers: {
            'x-api-key': apiKey,
            Accept: 'application/json',
            ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(response.status === 401
            ? 'TextBee rejected the API key. Check the key in Root Finance settings.'
            : `TextBee returned HTTP ${response.status}${payload.message ? `: ${payload.message}` : ''}.`);
        error.statusCode = response.status === 401 ? 502 : 503;
        throw error;
    }
    return payload;
}

async function publicConfig() {
    const row = await configRow();
    return {
        apiKeyConfigured: Boolean(String(process.env.TEXTBEE_API_KEY || '').trim() || row.encrypted_api_key),
        apiKeySource: String(process.env.TEXTBEE_API_KEY || '').trim() ? 'environment' : row.encrypted_api_key ? 'dashboard' : 'missing',
        apiBaseUrl: TEXTBEE_API_BASE,
        publicBaseUrl: row.public_base_url || '',
        webhookUrl: getPublicWebhookUrl(row),
        trustedSenders: await getTrustedSenders(row),
        autoApproveEnabled: Number(row.auto_approve_enabled) === 1,
        financeSettings: parseFinanceSettings(row.finance_settings_json),
        webhookConfigured: Boolean(
            row.webhook_id &&
            row.encrypted_webhook_secret &&
            row.registered_webhook_url === getPublicWebhookUrl(row)
        ),
        webhookId: row.webhook_id || ''
    };
}

router.get('/admin/config', requireRootAdmin, async (req, res) => {
    try {
        res.json({ success: true, config: await publicConfig() });
    } catch (error) {
        console.error('Could not load TextBee settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load TextBee settings.' });
    }
});

router.put('/admin/config', requireRootAdmin, async (req, res) => {
    const body = req.body || {};
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (apiKey && (apiKey.length > 512 || /[\u0000-\u001f\u007f]/.test(apiKey))) {
        return res.status(400).json({ success: false, message: 'Enter a valid TextBee API key.' });
    }
    if (apiKey && String(process.env.TEXTBEE_API_KEY || '').trim()) {
        return res.status(409).json({ success: false, message: 'A server environment TextBee key takes priority over dashboard settings.' });
    }

    let publicBaseUrl;
    try {
        publicBaseUrl = parsePublicBaseUrl(body.publicBaseUrl);
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
    const senderValues = Array.isArray(body.trustedSenders)
        ? body.trustedSenders
        : String(body.trustedSenders || '').split(',');
    const trustedSenders = [...new Set(senderValues
        .filter(value => typeof value === 'string')
        .map(value => value.trim().slice(0, 120))
        .filter(Boolean))].slice(0, 20);
    if (body.financeSettings !== undefined) {
        const normalizedFinance = normalizeFinanceSettings(body.financeSettings, DEFAULT_FINANCE_SETTINGS);
        if (normalizedFinance.error) {
            return res.status(400).json({ success: false, message: normalizedFinance.error });
        }
    }
    if (body.autoApprove === true && !trustedSenders.length) {
        return res.status(400).json({ success: false, message: 'Add at least one exact trusted bank SMS sender before enabling auto-approval.' });
    }

    try {
        const current = await configRow();
        const normalizedFinance = normalizeFinanceSettings(
            body.financeSettings,
            parseFinanceSettings(current.finance_settings_json)
        );
        if (normalizedFinance.error) {
            return res.status(400).json({ success: false, message: normalizedFinance.error });
        }
        if (body.autoApprove === true && !apiKey && !await getApiKey()) {
            return res.status(400).json({ success: false, message: 'Configure a TextBee API key before enabling automatic approval.' });
        }
        const encryptedKey = apiKey ? await encryptSecret(apiKey) : null;
        await pool.query(`
            UPDATE textbee_payment_config
               SET encrypted_api_key = $1::text, api_key_iv = $2::text, api_key_auth_tag = $3::text,
                   public_base_url = $4::text, trusted_senders_json = $5::text, auto_approve_enabled = $6::integer,
                   finance_settings_json = $7::text,
                   updated_at = CURRENT_TIMESTAMP
             WHERE id = 1
        `, [
            encryptedKey ? encryptedKey.encrypted : current.encrypted_api_key,
            encryptedKey ? encryptedKey.iv : current.api_key_iv,
            encryptedKey ? encryptedKey.authTag : current.api_key_auth_tag,
            publicBaseUrl,
            JSON.stringify(trustedSenders),
            body.autoApprove === true ? 1 : 0,
            JSON.stringify(normalizedFinance.settings)
        ]);
        res.json({
            success: true,
            config: await publicConfig(),
            message: 'TextBee settings saved securely on the server.'
        });
    } catch (error) {
        console.error('Could not save TextBee settings:', error.message);
        res.status(500).json({ success: false, message: error.message || 'Could not save TextBee settings.' });
    }
});

router.post('/admin/test', requireRootAdmin, async (req, res) => {
    try {
        const result = await textbeeRequest('/gateway/stats');
        res.json({
            success: true,
            message: 'TextBee API connection succeeded.',
            stats: result.data || {}
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('Could not test TextBee API connection:', error.message);
        res.status(502).json({ success: false, message: 'Could not reach TextBee.' });
    }
});

router.post('/admin/webhook/setup', requireRootAdmin, async (req, res) => {
    let row;
    let signingSecret;
    try {
        row = await configRow();
        const callbackUrl = getPublicWebhookUrl(row);
        if (!callbackUrl) return res.status(400).json({ success: false, message: 'Set the publicly reachable HTTPS site URL first.' });
        signingSecret = await getWebhookSecret() || crypto.randomBytes(32).toString('hex');
        const listResponse = await textbeeRequest('/webhooks');
        const webhooks = Array.isArray(listResponse.data) ? listResponse.data : [];
        const existing = webhooks.find(item => item && item.deliveryUrl === callbackUrl);
        const body = {
            name: 'Manual deposit payment verification',
            deliveryUrl: callbackUrl,
            signingSecret,
            events: ['MESSAGE_RECEIVED']
        };
        if (existing) body.isActive = true;
        if (!existing && row.webhook_id && row.registered_webhook_url &&
            row.registered_webhook_url !== callbackUrl) {
            await textbeeRequest(`/webhooks/${encodeURIComponent(row.webhook_id)}`, {
                method: 'PATCH',
                body: { isActive: false }
            });
        }
        const result = existing && (existing._id || existing.id)
            ? await textbeeRequest(`/webhooks/${encodeURIComponent(existing._id || existing.id)}`, { method: 'PATCH', body })
            : await textbeeRequest('/webhooks', { method: 'POST', body });
        const data = result.data || result;
        const webhookId = data._id || data.id || (existing && (existing._id || existing.id));
        if (!webhookId) throw new Error('TextBee did not return a webhook subscription ID.');
        const encrypted = await encryptSecret(signingSecret);
        await pool.query(`
            UPDATE textbee_payment_config
               SET encrypted_webhook_secret = $1::text, webhook_secret_iv = $2::text,
                   webhook_secret_auth_tag = $3::text, webhook_id = $4::text,
                   registered_webhook_url = $5::text, updated_at = CURRENT_TIMESTAMP
             WHERE id = 1
        `, [encrypted.encrypted, encrypted.iv, encrypted.authTag, String(webhookId), callbackUrl]);
        res.json({
            success: true,
            config: await publicConfig(),
            message: 'TextBee inbound payment webhook is configured.'
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('Could not configure the TextBee payment webhook:', error.message);
        res.status(502).json({ success: false, message: error.message || 'Could not configure the TextBee webhook.' });
    }
});

router.post('/webhook', async (req, res) => {
    const rawBody = req.rawBody;
    const signature = String(req.headers['x-textbee-signature'] || '');
    let webhookSecret;
    try {
        webhookSecret = await getWebhookSecret();
    } catch (error) {
        console.error('Could not load TextBee webhook verification settings:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the TextBee webhook.' });
    }
    if (!rawBody || !webhookSecret) {
        return res.status(503).json({ success: false, message: 'TextBee webhook verification is not configured.' });
    }
    if (rawBody.length > 64 * 1024) {
        return res.status(413).json({ success: false, message: 'TextBee event is too large.' });
    }
    const parts = Object.fromEntries(signature.split(',').map(part => {
        const separator = part.indexOf('=');
        return separator < 0
            ? ['', '']
            : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
    }).filter(([key]) => key));
    const timestamp = Number(parts.t);
    if (!Number.isSafeInteger(timestamp) ||
        Math.abs(Date.now() / 1000 - timestamp) > WEBHOOK_TOLERANCE_SECONDS ||
        !/^[a-f0-9]{64}$/i.test(parts.v1 || '')) {
        return res.status(401).json({ success: false, message: 'Invalid or expired TextBee signature.' });
    }
    const expected = crypto.createHmac('sha256', webhookSecret)
        .update(`${timestamp}.`)
        .update(rawBody)
        .digest();
    const received = Buffer.from(parts.v1, 'hex');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
        return res.status(401).json({ success: false, message: 'Invalid TextBee signature.' });
    }

    let event;
    try {
        event = JSON.parse(rawBody.toString('utf8'));
    } catch (error) {
        return res.status(400).json({ success: false, message: 'Invalid TextBee event JSON.' });
    }
    if (event.webhookEvent !== 'MESSAGE_RECEIVED') return res.status(200).json({ success: true, ignored: true });
    let row;
    try {
        row = await configRow();
    } catch (error) {
        console.error('Could not load TextBee webhook subscription settings:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the TextBee webhook.' });
    }
    if (row.webhook_id && String(event.webhookSubscriptionId || '') !== String(row.webhook_id)) {
        return res.status(401).json({ success: false, message: 'Unexpected TextBee webhook subscription.' });
    }
    if (typeof event.idempotencyKey !== 'string' || typeof event.smsId !== 'string' ||
        !event.idempotencyKey.trim() || event.idempotencyKey.length > 200 ||
        !event.smsId.trim() || event.smsId.length > 200 ||
        typeof event.message !== 'string' || event.message.length > 4000 ||
        typeof event.sender !== 'string' || event.sender.length > 120) {
        return res.status(400).json({ success: false, message: 'TextBee payment event is missing required fields.' });
    }
    try {
        const result = await storeIncomingSms({
            idempotencyKey: event.idempotencyKey,
            smsId: event.smsId,
            sender: event.sender,
            message: event.message,
            receivedAt: event.receivedAt
        });
        res.status(200).json({ success: true, duplicate: result.duplicate, ignored: result.ignored });
    } catch (error) {
        console.error('Could not process a TextBee inbound SMS:', error.message);
        res.status(500).json({ success: false, message: 'Could not process the TextBee SMS.' });
    }
});

async function validateDeposit(body, { enforceLimits = true } = {}) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        throw new Error('Enter a valid deposit amount.');
    }
    if (enforceLimits) {
        const amountLimitError = await paymentLimits.walletAmountLimitMessage('deposit', amount);
        if (amountLimitError) throw new Error(amountLimitError);
    }
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const receiptText = typeof body.receiptText === 'string' ? body.receiptText.trim() : '';
    const receiptImage = typeof body.receiptImage === 'string' ? body.receiptImage : '';
    const proofSettingsResult = await pool.query(
        `SELECT key, value FROM deposit_settings
         WHERE key IN ('manual_deposit_transaction_visible','manual_deposit_transaction_required',
                       'manual_deposit_sms_visible','manual_deposit_sms_required',
                       'manual_deposit_receipt_visible','manual_deposit_receipt_required')`
    );
    const proofSettings = {};
    proofSettingsResult.rows.forEach(row => { proofSettings[row.key] = row.value; });
    const transactionVisible = proofSettings.manual_deposit_transaction_visible !== 'false';
    const transactionRequired = proofSettings.manual_deposit_transaction_required === 'true';
    const smsVisible = proofSettings.manual_deposit_sms_visible !== 'false';
    const smsRequired = proofSettings.manual_deposit_sms_required === 'true';
    const receiptVisible = proofSettings.manual_deposit_receipt_visible !== 'false';
    const receiptRequired = proofSettings.manual_deposit_receipt_required === 'true';
    if (transactionVisible && transactionRequired && !reference) {
        throw new Error('Enter the transaction ID or payment reference.');
    }
    if (smsVisible && smsRequired && !receiptText) {
        throw new Error('Enter the mobile receipt text or confirmation SMS.');
    }
    if (receiptVisible && receiptRequired && !receiptImage) {
        throw new Error('Upload a JPG or PNG receipt screenshot.');
    }
    const receiptReference = parsePaymentMessage(receiptText).transactionReference;
    if (reference.length > 120 || receiptText.length > 2000) throw new Error('Payment proof text is too long.');
    if (receiptImage) {
        const imageMatch = receiptImage.match(/^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/);
        if (!imageMatch || Buffer.byteLength(receiptImage, 'utf8') > 2.1 * 1024 * 1024 ||
            Buffer.from(imageMatch[1], 'base64').length > 1.5 * 1024 * 1024) {
            throw new Error('Choose a JPG or PNG receipt no larger than 1.5 MB.');
        }
    }
    return {
        amount: Math.round(amount * 100) / 100,
        provider: String(body.provider || 'Manual payment').trim().slice(0, 100),
        reference: reference || receiptReference,
        expectedReference: normalizeReference(reference || receiptReference),
        receiptText,
        receiptImage: receiptImage || null
    };
}

router.post('/requests', requireAppUser, async (req, res) => {
    let deposit;
    try {
        deposit = await validateDeposit(req.body || {});
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
    const user = req.textbeePlayer;
    const accountPhone = normalizeEthiopianPhone(String(user.phone || '')) || '';
    const message = [
        `Amount sent: ${deposit.amount} ETB`,
        accountPhone ? `Website account phone: ${accountPhone}` : '',
        deposit.reference ? `Transaction reference: ${deposit.reference}` : '',
        deposit.receiptText ? `Mobile receipt text: ${deposit.receiptText}` : ''
    ].filter(Boolean).join('\n');

    try {
        const client = await pool.connect();
        let requestId;
        try {
            await client.query('BEGIN');
            const result = await client.query(`
                INSERT INTO requests
                    (user_id, username, type, amount, description, message, receipt_image, status, created_at, updated_at)
                VALUES ($1::bigint, $2::text, 'Deposit', $3::double precision, $4::text, $5::text, $6::text,
                        'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                RETURNING id
            `, [user.id, user.username, deposit.amount, deposit.provider, message, deposit.receiptImage]);
            requestId = Number(result.rows[0].id);
            await client.query(`
                INSERT INTO textbee_payment_requests
                    (request_id, user_id, account_phone, expected_reference)
                VALUES ($1::bigint, $2::bigint, $3::text, $4::text)
            `, [requestId, user.id, accountPhone, deposit.expectedReference]);
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('TextBee deposit request rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        const unmatchedEvents = await pool.query(`
            SELECT id FROM textbee_payment_events
             WHERE match_status = 'unmatched' AND CAST(received_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '15 minutes')
             ORDER BY id ASC
        `);
        await Promise.all(unmatchedEvents.rows.map(event => tryMatchEvent(Number(event.id))));
        res.status(201).json({
            success: true,
            requestId,
            message: 'Deposit request submitted for verification.',
            verification: await getRequestStatus(requestId, user.id)
        });
    } catch (error) {
        console.error('Could not create a TextBee deposit request:', error.message);
        res.status(500).json({ success: false, message: 'Could not create the deposit request.' });
    }
});

router.patch('/requests/:id/proof', requireAppUser, async (req, res) => {
    const requestId = Number(req.params.id);
    if (!Number.isSafeInteger(requestId) || requestId < 1) {
        return res.status(400).json({ success: false, message: 'Invalid deposit request ID.' });
    }
    const request = await getRequestForPlayer(requestId, req.textbeePlayer.id);
    if (!request || request.status !== 'pending') {
        return res.status(404).json({ success: false, message: 'Pending deposit request not found.' });
    }
    let deposit;
    try {
        deposit = await validateDeposit({
            amount: request.amount,
            provider: 'Manual payment',
            reference: req.body && req.body.reference,
            receiptText: req.body && req.body.receiptText,
            receiptImage: req.body && req.body.receiptImage
        }, { enforceLimits: false });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
    const message = [
        `Amount sent: ${request.amount} ETB`,
        request.account_phone ? `Website account phone: ${request.account_phone}` : '',
        deposit.reference ? `Transaction reference: ${deposit.reference}` : '',
        deposit.receiptText ? `Mobile receipt text: ${deposit.receiptText}` : ''
    ].filter(Boolean).join('\n');
    try {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const update = await client.query(`
                UPDATE requests
                   SET message = $1::text, receipt_image = COALESCE($2::text, receipt_image),
                       updated_at = CURRENT_TIMESTAMP
                 WHERE id = $3::bigint AND user_id = $4::bigint AND status = 'pending'
            `, [message, deposit.receiptImage, requestId, req.textbeePlayer.id]);
            if (update.rowCount !== 1) {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'Deposit request is no longer pending.' });
            }
            await client.query(
                'UPDATE textbee_payment_requests SET expected_reference = $1::text WHERE request_id = $2::bigint',
                [deposit.expectedReference, requestId]
            );
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('TextBee receipt update rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
        const events = await pool.query(`
            SELECT id FROM textbee_payment_events
             WHERE match_status = 'unmatched' AND CAST(received_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '15 minutes')
             ORDER BY id ASC
        `);
        await Promise.all(events.rows.map(event => tryMatchEvent(Number(event.id))));
        res.json({ success: true, message: 'Receipt details updated.', verification: await getRequestStatus(requestId, req.textbeePlayer.id) });
    } catch (error) {
        console.error(`Could not update proof for TextBee deposit #${requestId}:`, error.message);
        res.status(500).json({ success: false, message: 'Could not update the deposit proof.' });
    }
});

router.get('/requests/:id/status', requireAppUser, async (req, res) => {
    const requestId = Number(req.params.id);
    if (!Number.isSafeInteger(requestId) || requestId < 1) {
        return res.status(400).json({ success: false, message: 'Invalid deposit request ID.' });
    }
    const verification = await getRequestStatus(requestId, req.textbeePlayer.id);
    if (!verification) return res.status(404).json({ success: false, message: 'Deposit request not found.' });
    res.json({ success: true, verification });
});

router.post('/requests/:id/check', requireAppUser, async (req, res) => {
    const requestId = Number(req.params.id);
    if (!Number.isSafeInteger(requestId) || requestId < 1) {
        return res.status(400).json({ success: false, message: 'Invalid deposit request ID.' });
    }
    const request = await getRequestForPlayer(requestId, req.textbeePlayer.id);
    if (!request) return res.status(404).json({ success: false, message: 'Deposit request not found.' });
    if (request.status !== 'pending') {
        return res.json({ success: true, verification: await getRequestStatus(requestId, req.textbeePlayer.id) });
    }
    try {
        const from = new Date(parseTimestamp(request.created_at) - PAYMENT_MATCH_WINDOW_MS).toISOString();
        let cursor = '';
        for (let page = 0; page < 2; page += 1) {
            const query = new URLSearchParams({
                direction: 'received',
                order: 'asc',
                limit: '100',
                from
            });
            if (cursor) query.set('cursor', cursor);
            const response = await textbeeRequest(`/gateway/messages?${query.toString()}`);
            const messages = Array.isArray(response.data) ? response.data : [];
            await Promise.all(messages.map(async message => {
                if (message && message.direction === 'received' && message._id && message.sender && message.message) {
                    await storeIncomingSms({
                        idempotencyKey: `poll:${message._id}`,
                        smsId: String(message._id),
                        sender: String(message.sender),
                        message: String(message.message),
                        receivedAt: message.receivedAt || message.createdAt
                    });
                }
            }));
            const meta = response.meta || {};
            if (!meta.hasMore || !meta.nextCursor) break;
            cursor = String(meta.nextCursor);
        }
        const unmatchedEvents = await pool.query(`
            SELECT id FROM textbee_payment_events
             WHERE match_status = 'unmatched' AND CAST(received_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '15 minutes')
             ORDER BY id ASC
        `);
        await Promise.all(unmatchedEvents.rows.map(event => tryMatchEvent(Number(event.id))));
        res.json({
            success: true,
            verification: await getRequestStatus(requestId, req.textbeePlayer.id),
            message: 'TextBee payment messages checked.'
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error(`Could not check TextBee messages for deposit #${requestId}:`, error.message);
        res.status(502).json({ success: false, message: 'Could not check TextBee messages. The request remains pending for Finance review.' });
    }
});

module.exports = router;
module.exports.parsePaymentMessage = parsePaymentMessage;
module.exports.normalizeReference = normalizeReference;
module.exports.storeIncomingSms = storeIncomingSms;
module.exports.normalizeFinanceSettings = normalizeFinanceSettings;
module.exports.DEFAULT_FINANCE_SETTINGS = DEFAULT_FINANCE_SETTINGS;
