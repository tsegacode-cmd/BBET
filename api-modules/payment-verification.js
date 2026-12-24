'use strict';

const crypto = require('crypto');
const express = require('express');
const database = require('../database/db');
const pool = database.pool || database.db;

const optionalDecoderCache = new Map();
const unavailableDecoders = new Set();

function loadOptionalDecoder(name) {
    if (optionalDecoderCache.has(name)) return optionalDecoderCache.get(name);
    try {
        const decoder = require(name);
        optionalDecoderCache.set(name, decoder);
        return decoder;
    } catch (error) {
        if (error.code !== 'MODULE_NOT_FOUND' ||
            !String(error.message).includes(`'${name}'`)) {
            throw error;
        }
        optionalDecoderCache.set(name, null);
        if (!unavailableDecoders.has(name)) {
            unavailableDecoders.add(name);
            console.warn(`[PAYMENT VERIFY] Optional decoder "${name}" is unavailable; receipt QR extraction is disabled.`);
        }
        return null;
    }
}

if (!pool || typeof pool.query !== 'function') {
    throw new Error('Payment verification requires an initialized PostgreSQL pool.');
}

const router = express.Router();
const ROOT_ADMIN_ROLES = new Set(['superroot', 'admin']);
const VERIFY_ET_FINAL_REQUEST_STATUSES = new Set([
    'matched', 'not_found', 'failed', 'failure', 'expired', 'cancelled',
    'rejected', 'unsupported', 'amount_missing', 'amount_mismatch',
    'reference_mismatch', 'currency_mismatch', 'receiver_missing',
    'receiver_mismatch', 'receiver_account_mismatch', 'request_closed',
    'user_mismatch', 'duplicate',
    'manual_review'
]);
const VERIFY_ET_ACTIVE_REQUEST_STATUSES = [
    'pending', 'verifying', 'submitted', 'unknown', 'not_verified'
];
const VERIFY_ET_FALLBACK_AMBIGUITY_WINDOW_MS = 10_000;
const VERIFY_ET_API_RECHECK_DELAY_SECONDS = [15, 45, 120];
const VERIFY_ET_KAAFIEBIRR_SUBMITTED_RECHECK_DELAY_SECONDS = [10, 20, 30];
const VERIFY_ET_API_RECHECKABLE_FAILURE_STATUSES = new Set([
    'not_found', 'not found', 'not-found', 'notfound', 'failed', 'failure'
]);
const VERIFY_ET_API_RECHECKABLE_MAPPING_STATUSES = new Set([
    ...VERIFY_ET_ACTIVE_REQUEST_STATUSES,
    ...VERIFY_ET_API_RECHECKABLE_FAILURE_STATUSES
]);
const VERIFY_ET_LOCKED_MAPPING_STATUSES = new Set([
    'matched', 'approved', 'rejected', 'duplicate', 'request_closed',
    'locked', 'processing', 'unsupported', 'amount_mismatch', 'reference_mismatch',
    'receiver_mismatch', 'receiver_account_mismatch', 'receiver_missing',
    'currency_mismatch',
    'user_mismatch', 'expired', 'cancelled'
]);

const schemaReady = pool.query(`
    CREATE TABLE IF NOT EXISTS payment_verification_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        encrypted_api_key TEXT NOT NULL DEFAULT '',
        api_key_iv TEXT NOT NULL DEFAULT '',
        api_key_auth_tag TEXT NOT NULL DEFAULT '',
        encrypted_hmac_secret TEXT NOT NULL DEFAULT '',
        hmac_secret_iv TEXT NOT NULL DEFAULT '',
        hmac_secret_auth_tag TEXT NOT NULL DEFAULT '',
        encrypted_verify_et_api_key TEXT NOT NULL DEFAULT '',
        verify_et_api_key_iv TEXT NOT NULL DEFAULT '',
        verify_et_api_key_auth_tag TEXT NOT NULL DEFAULT '',
        encrypted_verify_et_webhook_secret TEXT NOT NULL DEFAULT '',
        verify_et_webhook_secret_iv TEXT NOT NULL DEFAULT '',
        verify_et_webhook_secret_auth_tag TEXT NOT NULL DEFAULT '',
        public_base_url TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payment_verification_events (
        id BIGSERIAL PRIMARY KEY,
        transaction_id TEXT NOT NULL UNIQUE,
        amount_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'ETB',
        provider TEXT NOT NULL DEFAULT '',
        payer_phone TEXT NOT NULL DEFAULT '',
        raw_message TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'received',
        request_type TEXT NOT NULL DEFAULT '',
        request_id BIGINT,
        duplicate_of_event_id BIGINT,
        matched_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_verification_events_transaction
        ON payment_verification_events(transaction_id);
    CREATE TABLE IF NOT EXISTS payment_verification_audit (
        id BIGSERIAL PRIMARY KEY,
        outcome TEXT NOT NULL,
        transaction_id TEXT NOT NULL DEFAULT '',
        amount_cents INTEGER,
        provider TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO payment_verification_config (id) VALUES (1)
    ON CONFLICT (id) DO NOTHING
`).catch(async error => {
    if (!/created_at/.test(error.message)) {
        console.error('[PAYMENT VERIFY] Could not initialize database schema:', error.message);
    }
    await pool.query(`
        CREATE TABLE IF NOT EXISTS payment_verification_events (
            id BIGSERIAL PRIMARY KEY,
            transaction_id TEXT NOT NULL UNIQUE,
            amount_cents INTEGER NOT NULL,
            currency TEXT NOT NULL DEFAULT 'ETB',
            provider TEXT NOT NULL DEFAULT '',
            payer_phone TEXT NOT NULL DEFAULT '',
            raw_message TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'received',
            request_type TEXT NOT NULL DEFAULT '',
            request_id BIGINT,
            duplicate_of_event_id BIGINT,
            matched_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    `).catch(schemaError =>
        console.error('[PAYMENT VERIFY] Could not repair database schema:', schemaError.message));
    return false;
}).then(async ready => {
    if (ready !== false) {
        await Promise.all([
            pool.query('ALTER TABLE requests ADD COLUMN IF NOT EXISTS transaction_id TEXT NOT NULL DEFAULT \'\''),
            pool.query("ALTER TABLE requests ADD COLUMN IF NOT EXISTS payment_provider TEXT NOT NULL DEFAULT ''"),
            pool.query("CREATE INDEX IF NOT EXISTS idx_requests_deposit_transaction ON requests(lower(type), status, transaction_id)"),
            pool.query('ALTER TABLE payment_verification_config ADD COLUMN IF NOT EXISTS encrypted_verify_et_api_key TEXT NOT NULL DEFAULT \'\''),
            pool.query('ALTER TABLE payment_verification_config ADD COLUMN IF NOT EXISTS verify_et_api_key_iv TEXT NOT NULL DEFAULT \'\''),
            pool.query('ALTER TABLE payment_verification_config ADD COLUMN IF NOT EXISTS verify_et_api_key_auth_tag TEXT NOT NULL DEFAULT \'\''),
            pool.query('ALTER TABLE payment_verification_config ADD COLUMN IF NOT EXISTS encrypted_verify_et_webhook_secret TEXT NOT NULL DEFAULT \'\''),
            pool.query('ALTER TABLE payment_verification_config ADD COLUMN IF NOT EXISTS verify_et_webhook_secret_iv TEXT NOT NULL DEFAULT \'\''),
            pool.query('ALTER TABLE payment_verification_config ADD COLUMN IF NOT EXISTS verify_et_webhook_secret_auth_tag TEXT NOT NULL DEFAULT \'\''),
            pool.query(`
                CREATE TABLE IF NOT EXISTS payment_verification_verify_et_requests (
                    id BIGSERIAL PRIMARY KEY,
                    verify_request_id TEXT NOT NULL UNIQUE,
                    idempotency_key TEXT NOT NULL DEFAULT '',
                    receipt_url TEXT NOT NULL DEFAULT '',
                    sender_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
                    transaction_id TEXT NOT NULL,
                    bank TEXT NOT NULL DEFAULT '',
                    amount_cents INTEGER NOT NULL,
                    source_type TEXT NOT NULL,
                    source_request_id BIGINT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    verified BOOLEAN NOT NULL DEFAULT FALSE,
                    raw_result JSONB,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            `),
            pool.query(`
                CREATE TABLE IF NOT EXISTS payment_verification_verify_et_jobs (
                    id BIGSERIAL PRIMARY KEY,
                    source_type TEXT NOT NULL,
                    source_request_id BIGINT NOT NULL,
                    payload JSONB NOT NULL,
                    status TEXT NOT NULL DEFAULT 'queued',
                    attempt_count INTEGER NOT NULL DEFAULT 0,
                    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    lease_until TIMESTAMPTZ,
                    last_error TEXT NOT NULL DEFAULT '',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE (source_type, source_request_id)
                )
            `),
            pool.query("ALTER TABLE requests ADD COLUMN IF NOT EXISTS verify_request_id TEXT NOT NULL DEFAULT ''"),
            pool.query("ALTER TABLE requests ADD COLUMN IF NOT EXISTS verify_idempotency_key TEXT NOT NULL DEFAULT ''"),
            pool.query("ALTER TABLE corepay_requests ADD COLUMN IF NOT EXISTS verify_request_id TEXT NOT NULL DEFAULT ''"),
            pool.query("ALTER TABLE corepay_requests ADD COLUMN IF NOT EXISTS verify_idempotency_key TEXT NOT NULL DEFAULT ''"),
            pool.query("ALTER TABLE agent_wallet_requests ADD COLUMN IF NOT EXISTS verify_request_id TEXT NOT NULL DEFAULT ''")
        ]).catch(error =>
            console.error('[PAYMENT VERIFY] Could not add verification fields:', error.message));
        await pool.query(`
            ALTER TABLE payment_verification_verify_et_requests
                ADD COLUMN IF NOT EXISTS idempotency_key TEXT NOT NULL DEFAULT '',
                ADD COLUMN IF NOT EXISTS receipt_url TEXT NOT NULL DEFAULT '',
                ADD COLUMN IF NOT EXISTS sender_metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        `);
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_verify_et_request_idempotency
            ON payment_verification_verify_et_requests (lower(idempotency_key))
            WHERE idempotency_key <> ''
        `);
    }
    return ready;
});

async function deriveEncryptionKey() {
    let secret = String(process.env.PAYMENT_VERIFICATION_TOKEN_SECRET ||
        process.env.FUND_TOKEN_SECRET || '').trim();
    if (!secret) {
        const result = await pool.query("SELECT value FROM fund_secrets WHERE name = 'token_secret'");
        secret = result.rows[0]?.value || '';
    }
    if (!secret) throw new Error('Set PAYMENT_VERIFICATION_TOKEN_SECRET or FUND_TOKEN_SECRET before saving verification secrets.');
    return crypto.createHash('sha256')
        .update('payment-verification-config:v1\0')
        .update(secret)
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

async function configRow() {
    await schemaReady;
    const result = await pool.query('SELECT * FROM payment_verification_config WHERE id = 1');
    return result.rows[0] || { enabled: false };
}

async function isVerificationEnabled(executor = pool) {
    await schemaReady;
    const config = await executor.query(
        "SELECT value FROM deposit_settings WHERE key = 'payment_verification_enabled'"
    );
    if (config.rows[0] && String(config.rows[0].value).toLowerCase() === 'true') return true;
    const result = await executor.query(
        'SELECT enabled FROM payment_verification_config WHERE id = 1'
    );
    return result.rows[0]?.enabled === true;
}

async function isVerifiedPayment(requestType, requestId, transactionId = '', amount = 0) {
    await schemaReady;
    if (!requestId) return false;
    const params = [requestType, Number(requestId)];
    let sql = `
        SELECT id, amount_cents, transaction_id
        FROM payment_verification_events
        WHERE status = 'matched' AND request_type = $1::text AND request_id = $2::bigint
    `;
    if (transactionId) {
        params.push(String(transactionId).trim());
        sql += ` AND transaction_id = $3::text`;
    }
    sql += ' LIMIT 1';
    const result = await pool.query(sql, params);
    if (!result.rows[0]) return false;
    if (amount > 0) {
        return Math.round(Number(amount) * 100) === Number(result.rows[0].amount_cents);
    }
    return true;
}

async function requireVerifiedDeposit(requestType, requestId, transactionId, amount) {
    if (!await isVerificationEnabled()) return { ok: true };
    if (requestType === 'manual') {
        const textbeeMatch = await pool.query(
            'SELECT 1 FROM textbee_payment_matches WHERE request_id = $1::bigint',
            [Number(requestId)]
        );
        if (textbeeMatch.rows.length) return { ok: true };
    }
    if (await isVerifiedPayment(requestType, requestId, transactionId, amount)) return { ok: true };
    return {
        ok: false,
        message: 'Payment verification is required. Wait for a verified transaction reference or send it from the listener before approving this deposit.'
    };
}

function safeEqual(left, right) {
    const a = Buffer.from(String(left || ''));
    const b = Buffer.from(String(right || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function verifyRootAdmin(req, res, next) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) return res.status(401).json({ success: false, message: 'Admin sign-in required.' });
    const authToken = require('./auth-token');
    let claims;
    try {
        const token = decodeURIComponent(cookie.slice('root_admin_session='.length));
        claims = await new Promise(resolve => authToken.verify(token, (decoded, error) =>
            resolve(error ? null : decoded)));
    } catch (error) {
        claims = null;
    }
    if (!claims || claims.scope !== 'root-admin' || !ROOT_ADMIN_ROLES.has(claims.role) || !claims.sid) {
        return res.status(403).json({ success: false, message: 'Only Superroot or Admin can manage payment verification.' });
    }
    try {
        const session = await pool.query(
            'SELECT logout_at FROM staff_sessions WHERE id = $1::text',
            [claims.sid]
        );
        if (!session.rows[0] || session.rows[0].logout_at) {
            return res.status(401).json({ success: false, message: 'Admin session has expired.' });
        }
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Could not verify the admin session.' });
    }
    next();
}

async function publicConfig() {
    const row = await configRow();
    const [apiKey, hmacSecret, verifyEtApiKey, verifyEtWebhookSecret] = await Promise.all([
        process.env.PAYMENT_VERIFICATION_API_KEY?.trim()
            ? process.env.PAYMENT_VERIFICATION_API_KEY.trim()
            : decryptSecret(row.encrypted_api_key, row.api_key_iv, row.api_key_auth_tag),
        process.env.PAYMENT_VERIFICATION_HMAC_SECRET?.trim()
            ? process.env.PAYMENT_VERIFICATION_HMAC_SECRET.trim()
            : decryptSecret(row.encrypted_hmac_secret, row.hmac_secret_iv, row.hmac_secret_auth_tag),
        process.env.VERIFY_ET_API_KEY?.trim()
            ? process.env.VERIFY_ET_API_KEY.trim()
            : decryptSecret(row.encrypted_verify_et_api_key, row.verify_et_api_key_iv, row.verify_et_api_key_auth_tag),
        process.env.VERIFY_ET_WEBHOOK_SECRET?.trim()
            ? process.env.VERIFY_ET_WEBHOOK_SECRET.trim()
            : decryptSecret(row.encrypted_verify_et_webhook_secret, row.verify_et_webhook_secret_iv, row.verify_et_webhook_secret_auth_tag)
    ]);
    return {
        enabled: row.enabled === true,
        apiKeyConfigured: Boolean(apiKey),
        hmacSecretConfigured: Boolean(hmacSecret),
        verifyEtApiKeyConfigured: Boolean(verifyEtApiKey),
        verifyEtWebhookSecretConfigured: Boolean(verifyEtWebhookSecret),
        apiKeySource: process.env.PAYMENT_VERIFICATION_API_KEY?.trim()
            ? 'environment' : row.encrypted_api_key ? 'dashboard' : 'missing',
        hmacSecretSource: process.env.PAYMENT_VERIFICATION_HMAC_SECRET?.trim()
            ? 'environment' : row.encrypted_hmac_secret ? 'dashboard' : 'missing',
        verifyEtApiKeySource: process.env.VERIFY_ET_API_KEY?.trim()
            ? 'environment' : row.encrypted_verify_et_api_key ? 'dashboard' : 'missing',
        verifyEtWebhookSecretSource: process.env.VERIFY_ET_WEBHOOK_SECRET?.trim()
            ? 'environment' : row.encrypted_verify_et_webhook_secret ? 'dashboard' : 'missing'
    };
}

router.get('/admin/config', verifyRootAdmin, async (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, config: await publicConfig() });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Could not load payment verification settings.' });
    }
});

router.put('/admin/config', verifyRootAdmin, async (req, res) => {
    const body = req.body || {};
    if (typeof body.enabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose whether payment verification is enabled.' });
    }
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const hmacSecret = typeof body.hmacSecret === 'string' ? body.hmacSecret.trim() : '';
    const verifyEtApiKey = typeof body.verifyEtApiKey === 'string'
        ? body.verifyEtApiKey.trim() : '';
    const verifyEtWebhookSecret = typeof body.verifyEtWebhookSecret === 'string'
        ? body.verifyEtWebhookSecret.trim() : '';
    if ([apiKey, hmacSecret, verifyEtApiKey, verifyEtWebhookSecret].some(value => value.length > 512)) {
        return res.status(400).json({ success: false, message: 'Listener and Verify.ET secrets must be 512 characters or fewer.' });
    }
    try {
        const current = await configRow();
        const retainedApiKey = await decryptSecret(
            current.encrypted_api_key, current.api_key_iv, current.api_key_auth_tag
        );
        const retainedHmac = await decryptSecret(
            current.encrypted_hmac_secret, current.hmac_secret_iv, current.hmac_secret_auth_tag
        );
        const retainedVerifyEtApiKey = await decryptSecret(
            current.encrypted_verify_et_api_key,
            current.verify_et_api_key_iv,
            current.verify_et_api_key_auth_tag
        );
        const retainedVerifyEtWebhookSecret = await decryptSecret(
            current.encrypted_verify_et_webhook_secret,
            current.verify_et_webhook_secret_iv,
            current.verify_et_webhook_secret_auth_tag
        );
        const finalApiKey = apiKey || retainedApiKey ||
            String(process.env.PAYMENT_VERIFICATION_API_KEY || '').trim();
        const finalHmac = hmacSecret || retainedHmac ||
            String(process.env.PAYMENT_VERIFICATION_HMAC_SECRET || '').trim();
        const finalVerifyEtApiKey = verifyEtApiKey || retainedVerifyEtApiKey ||
            String(process.env.VERIFY_ET_API_KEY || '').trim();
        const finalVerifyEtWebhookSecret = verifyEtWebhookSecret ||
            retainedVerifyEtWebhookSecret ||
            String(process.env.VERIFY_ET_WEBHOOK_SECRET || '').trim();
        if (body.enabled && (!finalVerifyEtApiKey || !finalVerifyEtWebhookSecret)) {
            return res.status(400).json({
                success: false,
                message: 'Enter and save both the Verify.ET API key and Verify.ET webhook secret before enabling verification.'
            });
        }
        const encryptedApiKey = apiKey ? await encryptSecret(apiKey) : null;
        const encryptedHmac = hmacSecret ? await encryptSecret(hmacSecret) : null;
        const encryptedVerifyEtApiKey = verifyEtApiKey ? await encryptSecret(verifyEtApiKey) : null;
        const encryptedVerifyEtWebhookSecret = verifyEtWebhookSecret
            ? await encryptSecret(verifyEtWebhookSecret) : null;
        await pool.query(`
            UPDATE payment_verification_config
               SET enabled = $1::boolean,
                   encrypted_api_key = $2::text, api_key_iv = $3::text, api_key_auth_tag = $4::text,
                   encrypted_hmac_secret = $5::text, hmac_secret_iv = $6::text, hmac_secret_auth_tag = $7::text,
                   encrypted_verify_et_api_key = $8::text,
                   verify_et_api_key_iv = $9::text,
                   verify_et_api_key_auth_tag = $10::text,
                   encrypted_verify_et_webhook_secret = $11::text,
                   verify_et_webhook_secret_iv = $12::text,
                   verify_et_webhook_secret_auth_tag = $13::text,
                   updated_at = CURRENT_TIMESTAMP
             WHERE id = 1
        `, [
            body.enabled,
            encryptedApiKey ? encryptedApiKey.encrypted : current.encrypted_api_key,
            encryptedApiKey ? encryptedApiKey.iv : current.api_key_iv,
            encryptedApiKey ? encryptedApiKey.authTag : current.api_key_auth_tag,
            encryptedHmac ? encryptedHmac.encrypted : current.encrypted_hmac_secret,
            encryptedHmac ? encryptedHmac.iv : current.hmac_secret_iv,
            encryptedHmac ? encryptedHmac.authTag : current.hmac_secret_auth_tag,
            encryptedVerifyEtApiKey
                ? encryptedVerifyEtApiKey.encrypted : current.encrypted_verify_et_api_key,
            encryptedVerifyEtApiKey
                ? encryptedVerifyEtApiKey.iv : current.verify_et_api_key_iv,
            encryptedVerifyEtApiKey
                ? encryptedVerifyEtApiKey.authTag : current.verify_et_api_key_auth_tag,
            encryptedVerifyEtWebhookSecret
                ? encryptedVerifyEtWebhookSecret.encrypted : current.encrypted_verify_et_webhook_secret,
            encryptedVerifyEtWebhookSecret
                ? encryptedVerifyEtWebhookSecret.iv : current.verify_et_webhook_secret_iv,
            encryptedVerifyEtWebhookSecret
                ? encryptedVerifyEtWebhookSecret.authTag : current.verify_et_webhook_secret_auth_tag
        ]);
        await pool.query(`
            INSERT INTO deposit_settings (key, value, updated_at)
            VALUES ('payment_verification_enabled', $1::text, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
        `, [body.enabled ? 'true' : 'false']);
        res.json({
            success: true,
            config: await publicConfig(),
            message: body.enabled
                ? 'Payment verification enabled. Deposit approvals now require matching verified evidence.'
                : 'Payment verification saved but disabled; current manual approval behavior is unchanged.'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message || 'Could not save payment verification settings.' });
    }
});

async function authenticateListener(req) {
    const row = await configRow();
    if (row.enabled !== true) throw Object.assign(new Error('Payment verification is disabled.'), { status: 403 });
    const envApiKey = String(process.env.PAYMENT_VERIFICATION_API_KEY || '').trim();
    const envHmac = String(process.env.PAYMENT_VERIFICATION_HMAC_SECRET || '').trim();
    const apiKey = envApiKey || await decryptSecret(row.encrypted_api_key, row.api_key_iv, row.api_key_auth_tag);
    const hmacSecret = envHmac || await decryptSecret(
        row.encrypted_hmac_secret, row.hmac_secret_iv, row.hmac_secret_auth_tag
    );
    if (!apiKey || !hmacSecret) {
        throw Object.assign(new Error('Payment verification credentials are incomplete.'), { status: 503 });
    }
    if (!safeEqual(req.headers['x-api-key'], apiKey)) {
        throw Object.assign(new Error('Invalid API key.'), { status: 401 });
    }
    const timestamp = String(req.headers['x-payment-timestamp'] || '');
    const signature = String(req.headers['x-payment-signature'] || '').trim().toLowerCase();
    if (!/^\d{10,13}$/.test(timestamp)) {
        throw Object.assign(new Error('Invalid or expired payment timestamp.'), { status: 401 });
    }
    const timestampValue = Number(timestamp);
    const timestampMs = timestamp.length === 10 ? timestampValue * 1000 : timestampValue;
    if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > 300000) {
        throw Object.assign(new Error('Invalid or expired payment timestamp.'), { status: 401 });
    }
    const normalizedTimestamp = timestamp.length === 13 ? timestamp : String(timestampValue);
    const body = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const expected = crypto.createHmac('sha256', hmacSecret)
        .update(normalizedTimestamp)
        .update('.')
        .update(body)
        .digest('hex');
    if (!safeEqual(signature, expected)) {
        throw Object.assign(new Error('Invalid HMAC signature.'), { status: 401 });
    }
}

function normalizeReference(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizePhoneOrAccount(value) {
    return String(value || '').replace(/[^\d]/g, '').slice(0, 40);
}

function normalizeVerifyEtPhone(value) {
    const text = String(value || '').trim();
    if (!/^[+()\d\s.-]+$/.test(text)) return '';
    let digits = normalizePhoneOrAccount(text);
    if (digits.startsWith('00251')) digits = digits.slice(2);
    if (/^2519\d{8}$/.test(digits)) digits = `0${digits.slice(3)}`;
    else if (/^9\d{8}$/.test(digits)) digits = `0${digits}`;
    return /^09\d{8}$/.test(digits) ? digits : '';
}

function extractVerifyEtPhone(...values) {
    const texts = [];
    for (const value of values) {
        if (value == null) continue;
        const direct = normalizeVerifyEtPhone(value);
        if (direct) return direct;
        texts.push(String(value));
    }
    for (const text of texts) {
        const labeled = text.match(
            /(?:from|sender|payer|paid\s+by|debited\s+from|customer\s+phone|phone\s+number)\s*[:#-]?\s*(\+?251[\s().-]*9(?:[\s().-]*\d){8}|0(?:[\s().-]*\d){9}|\b9(?:[\s().-]*\d){8})(?![\s().-]*\d)/i
        );
        if (labeled) {
            const phone = normalizeVerifyEtPhone(labeled[1]);
            if (phone) return phone;
        }
    }
    return '';
}

function normalizeVerifyEtContact(value) {
    return normalizeVerifyEtPhone(value) || normalizePhoneOrAccount(value);
}

function extractVerifyEtReceiverAccount(event, eventData, rawTexts = []) {
    const fields = [
        event.receiver_account, event.receiverAccount, event.receiving_account,
        event.receivingAccount, event.recipient_account, event.recipientAccount,
        event.recipient_phone, event.recipientPhone, event.receiver_phone,
        event.receiverPhone, event.beneficiary_account, event.beneficiaryAccount,
        event.destination_account, event.destinationAccount, event.to_account,
        event.toAccount, event.to, event.to_phone, event.toPhone,
        event.merchant_account, event.merchantAccount, event.payee_account,
        event.payeeAccount, event.settlementAccount,
        eventData.receiver_account, eventData.receiverAccount,
        eventData.receiving_account, eventData.receivingAccount,
        eventData.recipient_account, eventData.recipientAccount,
        eventData.recipient_phone, eventData.recipientPhone,
        eventData.receiver_phone, eventData.receiverPhone,
        eventData.beneficiary_account, eventData.beneficiaryAccount,
        eventData.destination_account, eventData.destinationAccount,
        eventData.to_account, eventData.toAccount, eventData.to, eventData.to_phone,
        eventData.toPhone, eventData.merchant_account, eventData.merchantAccount,
        eventData.payee_account, eventData.payeeAccount, eventData.settlementAccount
    ];
    for (const value of fields) {
        const rawAccount = String(value || '').trim();
        if (/^\d[\d\s().*Xx•·-]*\d{4}$/.test(rawAccount) &&
            /[*Xx•·]/.test(rawAccount)) {
            return rawAccount;
        }
        const account = normalizeVerifyEtContact(value);
        if (account) return account;
    }
    const nestedValues = [];
    const visited = new Set();
    const contextKeyPattern = /receiver|payee|recipient|beneficiary|destination|settlement|merchant|creditedto|paidto|sentto|toaccount|to_phone|tophone/i;
    function visit(value, path) {
        if (!value || typeof value !== 'object' || visited.has(value)) return;
        visited.add(value);
        if (Array.isArray(value)) {
            value.forEach((item, index) => visit(item, `${path}.${index}`));
            return;
        }
        for (const [key, child] of Object.entries(value)) {
            const normalizedKey = String(key || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
            const childPath = path ? `${path}.${normalizedKey}` : normalizedKey;
            if (/^(?:receiver|payee|recipient|beneficiary|destination|settlement|merchant|creditedto|paidto|sentto)(?:_?[a-z0-9]*)?$/.test(normalizedKey) ||
                contextKeyPattern.test(normalizedKey) ||
                /(?:receiver|payee|recipient|beneficiary|destination|settlement|merchant|creditedto|paidto|sentto)/.test(childPath)) {
                nestedValues.push(child);
            }
            visit(child, childPath);
        }
    }
    visit(event, '');
    visit(eventData, '');
    for (const value of nestedValues) {
        if (value && typeof value === 'object') {
            for (const nestedKey of [
                'account', 'accountNumber', 'account_number', 'number', 'phone',
                'phoneNumber', 'phone_number', 'wallet', 'destination'
            ]) {
                if (value[nestedKey] != null) nestedValues.push(value[nestedKey]);
            }
        }
        const rawAccount = String(value || '').trim();
        if (/^\d[\d\s().*Xx•·-]*\d{4}$/.test(rawAccount) &&
            /[*Xx•·]/.test(rawAccount)) {
            return rawAccount;
        }
        const account = normalizeVerifyEtContact(value);
        if (account) return account;
    }
    const receiverPattern =
        /\b(?:to|receiver|recipient|beneficiary|credited\s+to|paid\s+to|sent\s+to)\s*(?:(?:account|phone|wallet|number)\s*)?[:#-]?\s*(\+?[\d][\d\s().*Xx•·-]{6,24})/i;
    for (const rawText of rawTexts) {
        const match = String(rawText || '').match(receiverPattern);
        if (!match) continue;
        const rawAccount = match[1].trim();
        if (/^\d[\d\s().*Xx•·-]*\d{4}$/.test(rawAccount) &&
            /[*Xx•·]/.test(rawAccount)) {
            return rawAccount;
        }
        const account = normalizeVerifyEtContact(match[1]);
        if (account.length >= 8 && account.length <= 16) return account;
    }
    return '';
}

function verifyEtProviderMatchesConfigured(webhookProvider, configuredProvider) {
    const requestedText = String(webhookProvider || '').toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    if (!requestedText) return true;
    const configuredText = String(configuredProvider || '').toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    const requestedBank = verifyEtBankFromProvider(webhookProvider);
    const configuredBank = verifyEtBankFromProvider(configuredProvider);
    if (requestedBank === 'kaafiebirr') {
        return configuredText.includes('kaafi') || configuredText.includes('ebirr') ||
            configuredBank === 'kaafiebirr' || configuredBank === 'coopayebirr';
    }
    if (['cbe', 'cbebirr'].includes(requestedBank) &&
        ['cbe', 'cbebirr'].includes(configuredBank)) return true;
    if (requestedBank && configuredBank) return requestedBank === configuredBank;
    return requestedText === configuredText;
}

function verifyEtCorepayProviderMatches(requestedProvider, configuredProvider) {
    const configuredText = String(configuredProvider || '').toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    if (verifyEtBankFromProvider(requestedProvider) === 'cbe' &&
        configuredText.includes('commercialbankofethiopia')) {
        return true;
    }
    return verifyEtProviderMatchesConfigured(requestedProvider, configuredProvider);
}

function verifyEtFallbackCandidateMatchesProvider(
    candidate,
    requestedProvider,
    allowUnlabeledProvider
) {
    const row = candidate.row;
    const storedProviders = candidate.table === 'corepay'
        ? [row.method, row.bank_name]
        : [row.payment_provider, row.message, row.description];
    const recognizedProviders = storedProviders.filter(value =>
        verifyEtBankFromProvider(value) ||
        String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '') ===
            String(requestedProvider || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    );
    return recognizedProviders.some(value =>
        verifyEtProviderMatchesConfigured(requestedProvider, value)
    ) || (allowUnlabeledProvider && recognizedProviders.length === 0);
}

function normalizeVerifyEtReceiverProvider(provider) {
    const text = String(provider || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (text === 'ebirr') return 'kaafiebirr';
    const bank = verifyEtBankFromProvider(provider);
    if (bank === 'cbe' || bank === 'cbebirr') return 'cbe';
    return bank || text;
}

function getVerifyEtReceiverProviderAliases(provider) {
    const normalized = normalizeVerifyEtReceiverProvider(provider);
    const aliases = {
        kaafiebirr: ['kaafiebirr', 'kaafi', 'ebirr'],
        coopayebirr: ['coopayebirr', 'coopaye', 'coopay'],
        cbe: ['cbe', 'cbebirr', 'cbebank', 'commercialbankofethiopia'],
        telebirr: ['telebirr'],
        boa: ['boa', 'abyssinia', 'bankofabyssinia'],
        awash: ['awash', 'awashbank'],
        dashen: ['dashen', 'dashenbank'],
        siinqee: ['siinqee', 'siinqeebank'],
        mpesa: ['mpesa', 'mpesaethiopia'],
        zemen: ['zemen', 'zemenbank']
    };
    return Array.from(new Set([
        normalized,
        ...(aliases[normalized] || [])
    ].filter(Boolean)));
}

function getVerifyEtReceiverSettingKeys(provider) {
    const aliases = getVerifyEtReceiverProviderAliases(provider);
    return Array.from(new Set(aliases.flatMap(alias => [
        `${alias}_phone`,
        `${alias}_number`,
        `${alias}_account`,
        `${alias}_account_number`,
        `deposit_receiver_${alias}`,
        `receiver_${alias}`,
        `verify_et_receiver_${alias}`,
        `manual_payment_receiver_${alias}`
    ])));
}

function verifyEtReceiverProviderMatches(provider, configuredProvider) {
    const requested = normalizeVerifyEtReceiverProvider(provider);
    const configuredText = String(configuredProvider || '').toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    if (requested === 'cbe' && configuredText.includes('commercialbankofethiopia')) {
        return true;
    }
    return Boolean(requested) &&
        requested === normalizeVerifyEtReceiverProvider(configuredProvider);
}

function getVerifyEtEnvironmentReceiverAccounts(provider) {
    const aliases = getVerifyEtReceiverProviderAliases(provider);
    if (!aliases.length) return [];
    const environmentValues = aliases.flatMap(alias => {
        const suffix = alias.toUpperCase().replace(/[^A-Z0-9]/g, '_');
        return [
            process.env[`VERIFY_ET_RECEIVER_${suffix}`],
            process.env[`DEPOSIT_RECEIVER_${suffix}`],
            process.env[`MANUAL_PAYMENT_RECEIVER_${suffix}`]
        ].filter(value => typeof value === 'string' && value.trim());
    });
    const accounts = [];
    for (const rawValue of environmentValues) {
        const value = rawValue.trim();
        const environmentAccounts = value.startsWith('[')
            ? JSON.parse(value)
            : value.split(/[,\r\n;]+/).map(account => account.trim()).filter(Boolean);
        if (!Array.isArray(environmentAccounts)) {
            throw new Error(`Invalid environment receiver list for ${bank}.`);
        }
        environmentAccounts.forEach(account => {
            const receiver = typeof account === 'string'
                ? account
                : account && typeof account === 'object'
                    ? account.account_number || account.accountNumber ||
                        account.receiver_account || account.receiverAccount ||
                        account.account || account.phone
                    : '';
            const accountProvider = account && typeof account === 'object'
                ? account.provider || account.bank_name || account.bankName ||
                    account.name || provider
                : provider;
            if (receiver && verifyEtReceiverProviderMatches(provider, accountProvider)) {
                accounts.push(normalizeVerifyEtContact(receiver));
            }
        });
    }
    return Array.from(new Set(accounts.filter(Boolean)));
}

function getVerifyEtReceiverEnvironmentVariableNames(provider) {
    return getVerifyEtReceiverProviderAliases(provider).flatMap(alias => {
        const suffix = alias.toUpperCase().replace(/[^A-Z0-9]/g, '_');
        return [
            `VERIFY_ET_RECEIVER_${suffix}`,
            `DEPOSIT_RECEIVER_${suffix}`,
            `MANUAL_PAYMENT_RECEIVER_${suffix}`
        ];
    });
}

function maskVerifyEtReceiver(value) {
    const account = normalizeVerifyEtContact(value);
    return account ? `***${account.slice(-4)}` : 'missing';
}

async function getVerifyEtManualReceiverAccounts(provider) {
    const settingKeys = Array.from(new Set([
        'cbe_phone', 'ebirr_phone', 'telebirr_phone',
        'bank_number', 'bank_name', 'bank_accounts',
        'awash_number', 'abyssinia_number', 'dashen_number',
        'manual_payment_providers',
        ...getVerifyEtReceiverSettingKeys(provider)
    ]));
    const result = await pool.query(
        `SELECT key, value
         FROM deposit_settings
         WHERE key = ANY($1::text[])`,
        [settingKeys]
    );
    const settings = {};
    result.rows.forEach(setting => {
        settings[setting.key] = setting.value;
    });
    const accounts = [];
    const addAccount = (account, accountProvider) => {
        if (account && verifyEtReceiverProviderMatches(provider, accountProvider)) {
            accounts.push(normalizeVerifyEtContact(account));
        }
    };
    addAccount(settings.cbe_phone, 'cbe');
    addAccount(settings.ebirr_phone, 'kaafiebirr');
    addAccount(settings.telebirr_phone, 'telebirr');
    addAccount(settings.awash_number, 'awash');
    addAccount(settings.abyssinia_number, 'boa');
    addAccount(settings.dashen_number, 'dashen');
    addAccount(settings.bank_number, settings.bank_name);
    for (const alias of getVerifyEtReceiverProviderAliases(provider)) {
        for (const suffix of ['phone', 'number', 'account', 'account_number']) {
            addAccount(settings[`${alias}_${suffix}`], alias);
        }
        for (const key of [
            `deposit_receiver_${alias}`,
            `receiver_${alias}`,
            `verify_et_receiver_${alias}`,
            `manual_payment_receiver_${alias}`
        ]) {
            addAccount(settings[key], alias);
        }
    }

    const parseList = (raw, label) => {
        if (!raw) return [];
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (error) {
            if (label === 'bank') {
                return String(raw).split(/\r?\n/).map(line => {
                    const [bank_name, account_number] = line.split('|')
                        .map(value => value.trim());
                    return { bank_name, account_number };
                });
            }
            throw new Error(`Invalid stored ${label} payment settings.`);
        }
    };
    parseList(settings.bank_accounts, 'bank')
        .filter(account => account && typeof account === 'object')
        .forEach(account => addAccount(
            account.account_number || account.accountNumber || account.phone ||
                account.receiver_account || account.receiverAccount,
            account.provider || account.bank_name || account.bankName || account.name
        ));
    parseList(settings.manual_payment_providers, 'manual provider')
        .filter(account => account && typeof account === 'object')
        .forEach(account => {
            const label = account.provider || account.bank || account.bank_name ||
                account.bankName || account.name || account.id;
            addAccount(account.phone || account.phoneNumber, label);
            addAccount(account.accountNumber || account.account_number, label);
        });
    accounts.push(...getVerifyEtEnvironmentReceiverAccounts(provider));
    return Array.from(new Set(accounts.filter(Boolean)));
}

async function hasConfiguredCorepayReceiver(
    mapping,
    pendingRequest,
    expectedReceiver,
    globalReceivers = []
) {
    const requestProvider = `${mapping.bank || ''} ${pendingRequest.method || ''} ${pendingRequest.bank_name || ''}`;
    const configuredResult = await pool.query(
        `SELECT account_number, provider, bank_name
         FROM agent_corepay_payment_accounts
         WHERE agent_id = $1::bigint`,
        [pendingRequest.agent_id]
    );
    const isConfiguredAccount = account =>
        normalizeVerifyEtContact(
            account.account_number || account.accountNumber ||
            account.recipient_account || account.receiver_account ||
            account.receiverAccount || account.phone
        ) === expectedReceiver &&
        verifyEtReceiverProviderMatches(
            requestProvider,
            `${account.provider || account.bank || ''} ${account.bank_name ||
                account.bankName || account.name || ''}`
        );

    const reservationResult = await pool.query(
        `SELECT payment_accounts_snapshot
         FROM corepay_assignment_reservations
         WHERE consumed_request_id = $1::bigint AND agent_id = $2::bigint
         ORDER BY consumed_at DESC
         LIMIT 1`,
        [pendingRequest.id, pendingRequest.agent_id]
    );
    const snapshot = reservationResult.rows[0]?.payment_accounts_snapshot;
    const paymentAccounts = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
    const accountMatch = configuredResult.rows.some(isConfiguredAccount);
    const snapshotMatch = Array.isArray(paymentAccounts) &&
        paymentAccounts.some(isConfiguredAccount);
    const globalMatch = globalReceivers.includes(expectedReceiver);
    console.info(
        `[PAYMENT VERIFY] COREPAY receiver sources request_id=${pendingRequest.id} row.account_number=${maskVerifyEtReceiver(pendingRequest.account_number)} row.recipient_account=${maskVerifyEtReceiver(pendingRequest.recipient_account)} row.agent_id=${pendingRequest.agent_id || 'missing'} agent_corepay_payment_accounts(account_number,provider,bank_name)_rows=${configuredResult.rows.length} match=${accountMatch} corepay_assignment_reservations.payment_accounts_snapshot=${reservationResult.rows.length ? 'present' : 'missing'} match=${snapshotMatch} deposit_settings_match=${globalMatch} deposit_settings_keys=${getVerifyEtReceiverSettingKeys(mapping.bank).join(',')} env_checked=${getVerifyEtReceiverEnvironmentVariableNames(mapping.bank).join(',') || 'none'}`
    );
    return accountMatch || snapshotMatch || globalMatch;
}

async function getConfiguredCorepayDepositReceivers(provider) {
    const settingKeys = Array.from(new Set([
        'cbe_phone', 'ebirr_phone', 'telebirr_phone',
        'bank_number', 'bank_name', 'bank_accounts',
        'awash_number', 'abyssinia_number', 'dashen_number',
        ...getVerifyEtReceiverSettingKeys(provider)
    ]));
    const result = await pool.query(
        `SELECT key, value
         FROM deposit_settings
         WHERE key = ANY($1::text[])`,
        [settingKeys]
    );
    const settings = Object.fromEntries(
        result.rows.map(setting => [setting.key, setting.value])
    );
    const accounts = [];
    const addAccount = (account, accountProvider) => {
        const normalized = normalizeVerifyEtContact(account);
        if (normalized && verifyEtReceiverProviderMatches(provider, accountProvider)) {
            accounts.push(normalized);
        }
    };

    addAccount(settings.cbe_phone, 'cbe');
    addAccount(settings.ebirr_phone, 'kaafiebirr');
    addAccount(settings.telebirr_phone, 'telebirr');
    addAccount(settings.awash_number, 'awash');
    addAccount(settings.abyssinia_number, 'boa');
    addAccount(settings.dashen_number, 'dashen');
    addAccount(settings.bank_number, settings.bank_name);
    for (const alias of getVerifyEtReceiverProviderAliases(provider)) {
        for (const suffix of ['phone', 'number', 'account', 'account_number']) {
            addAccount(settings[`${alias}_${suffix}`], alias);
        }
        for (const key of [
            `deposit_receiver_${alias}`,
            `receiver_${alias}`,
            `verify_et_receiver_${alias}`,
            `manual_payment_receiver_${alias}`
        ]) {
            addAccount(settings[key], alias);
        }
    }

    if (settings.bank_accounts) {
        let bankAccounts;
        try {
            bankAccounts = JSON.parse(settings.bank_accounts);
        } catch {
            bankAccounts = String(settings.bank_accounts).split(/\r?\n/).map(line => {
                const [bank_name, account_number] = line.split('|')
                    .map(value => value.trim());
                return { bank_name, account_number };
            });
        }
        if (Array.isArray(bankAccounts)) {
            bankAccounts.forEach(account => {
                if (account && typeof account === 'object') {
                    addAccount(
                        account.account_number || account.accountNumber ||
                            account.receiver_account || account.receiverAccount ||
                            account.account || account.phone,
                        account.provider || account.bank_name || account.bankName ||
                            account.bank || account.name
                    );
                }
            });
        }
    }

    const environmentNames = getVerifyEtReceiverEnvironmentVariableNames(provider);
    const presentEnvironmentNames = environmentNames.filter(name =>
        String(process.env[name] || '').trim()
    );
    const resolved = Array.from(new Set([
        ...accounts,
        ...getVerifyEtEnvironmentReceiverAccounts(provider)
    ]));
    console.info(
        `[PAYMENT VERIFY] COREPAY receiver config checked provider=${normalizeVerifyEtReceiverProvider(provider) || 'unknown'} deposit_settings_keys=${settingKeys.join(',')} env_checked=${environmentNames.join(',') || 'none'} env_present=${presentEnvironmentNames.join(',') || 'none'} configured_receiver_count=${resolved.length}`
    );
    return resolved;
}

async function getVerifyEtStoredPayerPhones(candidates) {
    const references = Array.from(new Set(candidates.map(candidate => {
        const row = candidate.row;
        const rawReference = cleanVerifyEtTransactionNumber(row.transaction_id) ||
            cleanVerifyEtTransactionNumber(row.message) ||
            cleanVerifyEtTransactionNumber(row.description);
        return normalizeReference(rawReference);
    }).filter(Boolean)));
    if (!references.length) return new Map();
    const result = await pool.query(
        `SELECT transaction_id, payer_phone, raw_message
         FROM payment_verification_events
         WHERE regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = ANY($1::text[])
         ORDER BY created_at DESC`,
        [references]
    );
    const phones = new Map();
    result.rows.forEach(row => {
        const reference = normalizeReference(row.transaction_id);
        if (phones.has(reference)) return;
        const phone = extractVerifyEtPhone(row.payer_phone, row.raw_message);
        if (phone) phones.set(reference, phone);
    });
    return phones;
}

async function getVerifyEtPreviouslyApprovedReceipts(receiptValues) {
    const references = Array.from(new Set(receiptValues.map(value =>
        normalizeReference(cleanVerifyEtTransactionNumber(value))
    ).filter(Boolean)));
    if (!references.length) return new Set();
    const patterns = references.map(reference =>
        `(^|[^A-Z0-9])${reference.split('').join('[^A-Z0-9]*')}([^A-Z0-9]|$)`
    );
    const result = await pool.query(
        `SELECT transaction_id, ''::text AS message, ''::text AS description
         FROM payment_verification_events
         WHERE lower(status) = 'matched'
           AND (regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = ANY($1::text[])
                OR transaction_id ~* ANY($2::text[]))
         UNION ALL
         SELECT transaction_id, COALESCE(message, '') AS message,
                COALESCE(description, '') AS description
         FROM requests
         WHERE lower(type) = 'deposit' AND lower(status) IN ('approved', 'accepted')
           AND (regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = ANY($1::text[])
                OR transaction_id ~* ANY($2::text[])
                OR message ~* ANY($2::text[])
                OR description ~* ANY($2::text[]))
         UNION ALL
         SELECT transaction_id, ''::text AS message, ''::text AS description
         FROM corepay_requests
         WHERE lower(type) = 'deposit' AND lower(status) IN ('approved', 'accepted')
           AND (regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = ANY($1::text[])
                OR transaction_id ~* ANY($2::text[]))`,
        [references, patterns]
    );
    const approved = new Set();
    result.rows.forEach(row => {
        const receipt = cleanVerifyEtTransactionNumber(row.transaction_id) ||
            cleanVerifyEtTransactionNumber(row.message) ||
            cleanVerifyEtTransactionNumber(row.description);
        const normalizedReceipt = normalizeReference(receipt);
        if (normalizedReceipt && references.includes(normalizedReceipt)) {
            approved.add(normalizedReceipt);
        }
    });
    return approved;
}

async function rejectVerifyEtPreviouslyApprovedCandidates(candidates, amountCents, provider) {
    const duplicateCandidates = candidates.filter(candidate =>
        ['manual', 'corepay'].includes(candidate.table)
    );
    const approvedReceipts = await getVerifyEtPreviouslyApprovedReceipts(
        duplicateCandidates.map(candidate => {
            const row = candidate.row;
            return row.transaction_id || row.message || row.description;
        })
    );
    const rejectedIds = new Set();
    for (const candidate of duplicateCandidates) {
        const row = candidate.row;
        const storedReference = cleanVerifyEtTransactionNumber(row.transaction_id) ||
            cleanVerifyEtTransactionNumber(row.message) ||
            cleanVerifyEtTransactionNumber(row.description);
        if (!approvedReceipts.has(normalizeReference(storedReference))) continue;
        const rejected = await rejectVerifyEtPendingDuplicate({
            transaction_id: storedReference,
            amount_cents: amountCents,
            bank: provider,
            source_type: candidate.table,
            source_request_id: Number(row.id)
        }, 'duplicate_receipt_repeated');
        if (rejected) rejectedIds.add(`${candidate.table}:${row.id}`);
    }
    return {
        candidates: candidates.filter(candidate =>
            !rejectedIds.has(`${candidate.table}:${candidate.row.id}`)
        ),
        rejected: rejectedIds.size > 0
    };
}

async function findPendingRequest({
    requestId,
    transactionId,
    amountCents,
    payerPhone,
    receiverAccount,
    unlimited = false,
    sourceTypes = ['manual', 'corepay', 'agent_wallet']
}) {
    const candidates = [];
    const amount = amountCents / 100;
    const resultLimit = unlimited ? '' : ' LIMIT 20';
    if (requestId && sourceTypes.includes('manual')) {
        const manual = await pool.query(
            `SELECT id, user_id, amount, status, type, COALESCE(transaction_id, '') AS transaction_id
             FROM requests WHERE id = $1::bigint AND lower(type) = 'deposit'
               AND lower(status) IN ('pending', 'manual_review')`,
            [requestId]
        );
        if (manual.rows[0]) candidates.push({ table: 'manual', row: manual.rows[0] });
    }
    if (requestId && sourceTypes.includes('corepay')) {
        const corepay = await pool.query(
            `SELECT id, user_id, agent_id, amount, status, transaction_id,
                    COALESCE(recipient_account, '') AS recipient_account,
                    COALESCE(account_number, '') AS account_number
             FROM corepay_requests WHERE id = $1::bigint AND lower(type) = 'deposit' AND lower(status) = 'pending'`,
            [requestId]
        );
        if (corepay.rows[0]) candidates.push({ table: 'corepay', row: corepay.rows[0] });
    }
    if (requestId && sourceTypes.includes('agent_wallet')) {
        const wallet = await pool.query(
            `SELECT id, agent_id, amount, status, transaction_id,
                    COALESCE(recipient_account, '') AS recipient_account
             FROM agent_wallet_requests WHERE id = $1::bigint AND lower(type) = 'deposit' AND lower(status) = 'pending'`,
            [requestId]
        );
        if (wallet.rows[0]) candidates.push({ table: 'agent_wallet', row: wallet.rows[0] });
    }
    if (!candidates.length) {
        const normalizedTx = normalizeReference(transactionId);
        if (normalizedTx) {
            const normalizedPattern = normalizedTx.split('').join('[^A-Z0-9]*');
            const transactionPattern = `(^|[^A-Z0-9])${normalizedPattern}([^A-Z0-9]|$)`;
            if (sourceTypes.includes('manual')) {
                const manual = await pool.query(
                    `SELECT r.id, r.user_id, u.phone, r.amount, r.status, r.type,
                            COALESCE(r.payment_provider, '') AS payment_provider,
                            COALESCE(r.transaction_id, '') AS transaction_id,
                            COALESCE(r.message, '') AS message,
                            COALESCE(r.description, '') AS description,
                            COALESCE(verify_meta.sender_metadata, '{}'::jsonb) AS sender_metadata,
                            r.created_at
                     FROM requests r
                     LEFT JOIN users u ON u.id = r.user_id
                     LEFT JOIN textbee_payment_requests t ON t.request_id = r.id
                     LEFT JOIN LATERAL (
                         SELECT v.sender_metadata
                         FROM payment_verification_verify_et_requests v
                         WHERE v.source_type = 'manual' AND v.source_request_id = r.id
                         ORDER BY v.updated_at DESC, v.id DESC
                         LIMIT 1
                     ) verify_meta ON TRUE
                     WHERE lower(r.type) = 'deposit'
                       AND lower(r.status) IN ('pending', 'manual_review')
                       AND (COALESCE(r.transaction_id, '') <> ''
                            AND (regexp_replace(upper(COALESCE(r.transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                                 OR r.transaction_id ~* $2::text)
                            OR r.message ~* $2::text
                            OR r.description ~* $2::text
                            OR COALESCE(t.expected_reference, '') <> ''
                            AND (regexp_replace(upper(t.expected_reference), '[^A-Z0-9]', '', 'g') = $1::text
                                 OR t.expected_reference ~* $2::text))
                     ${resultLimit}`,
                    [normalizedTx, transactionPattern]
                );
                manual.rows.forEach(row => candidates.push({ table: 'manual', row }));
            }
            if (sourceTypes.includes('corepay')) {
                try {
                    const corepay = await pool.query(
                            `SELECT r.id, r.user_id, r.agent_id, u.phone, r.amount, r.status, r.transaction_id,
                                    COALESCE(recipient_account, '') AS recipient_account,
                                    COALESCE(account_number, '') AS account_number,
                                    r.method, COALESCE(r.bank_name, '') AS bank_name,
                                    COALESCE(r.payment_message, '') AS payment_message,
                                    COALESCE(verify_meta.sender_metadata, '{}'::jsonb) AS sender_metadata,
                                    r.created_at
                     FROM corepay_requests r
                     LEFT JOIN users u ON u.id = r.user_id
                     LEFT JOIN LATERAL (
                         SELECT v.sender_metadata
                         FROM payment_verification_verify_et_requests v
                         WHERE v.source_type = 'corepay' AND v.source_request_id = r.id
                         ORDER BY v.updated_at DESC, v.id DESC
                         LIMIT 1
                     ) verify_meta ON TRUE
                     WHERE lower(r.type) = 'deposit' AND lower(r.status) = 'pending'
                       AND (regexp_replace(upper(COALESCE(r.transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                            OR r.transaction_id ~* $2::text)
                     ${resultLimit}`,
                        [normalizedTx, transactionPattern]
                    );
                    corepay.rows.forEach(row => candidates.push({ table: 'corepay', row }));
                } catch (error) {
                    console.error('[PAYMENT VERIFY] COREPAY lookup failed:', error.message);
                }
            }
            if (sourceTypes.includes('agent_wallet')) {
                try {
                    const wallet = await pool.query(
                        `SELECT id, agent_id, amount, status, transaction_id,
                                COALESCE(recipient_account, '') AS recipient_account
                         FROM agent_wallet_requests
                         WHERE lower(type) = 'deposit' AND lower(status) = 'pending'
                            AND (regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                                 OR transaction_id ~* $2::text)
                         ${resultLimit}`,
                        [normalizedTx, transactionPattern]
                    );
                    wallet.rows.forEach(row => candidates.push({ table: 'agent_wallet', row }));
                } catch (error) {
                    console.error('[PAYMENT VERIFY] Agent wallet lookup failed:', error.message);
                }
            }
        }
    }
    const account = normalizeVerifyEtContact(receiverAccount || payerPhone);
    const accountMatches = account
        ? candidates.filter(candidate => {
            const row = candidate.row;
            if (candidate.table === 'manual') return true;
            const requestAccount = normalizeVerifyEtContact(
                row.recipient_account || row.account_number || ''
            );
            return !requestAccount || requestAccount === account;
        })
        : candidates;
    const exact = accountMatches.filter(candidate =>
        Math.round(Number(candidate.row.amount) * 100) === amountCents
    );
    return {
        candidates: exact,
        referenceCandidates: candidates,
        accountCandidates: accountMatches,
        amount
    };
}

async function logAudit(outcome, body, details = '', req = null) {
    await pool.query(`
        INSERT INTO payment_verification_audit
            (outcome, transaction_id, amount_cents, provider, details, ip_address)
        VALUES ($1::text, $2::text, $3::integer, $4::text, $5::text, $6::text)
    `, [
        outcome,
        String(body?.transaction_id || body?.transactionId || '').trim().slice(0, 120),
        Number.isFinite(Number(body?.amount_cents))
            ? Number(body.amount_cents)
            : Number.isFinite(Number(body?.amount) * 100)
                ? Math.round(Number(body.amount) * 100)
                : null,
        String(body?.provider || '').trim().slice(0, 80),
        String(details || '').slice(0, 2000),
        String(req?.ip || req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 120)
    ]).catch(error =>
        console.error('[PAYMENT VERIFY] Could not write verification audit:', error.message));
    if (/Verify\.ET/i.test(String(details || ''))) {
        console.info(
            `[PAYMENT VERIFY] Verify.ET outcome=${outcome} transaction_id=${String(body?.transaction_id || body?.transactionId || '').trim() || 'unknown'} reason=${String(details).replace(/\s+/g, ' ').slice(0, 1000)}`
        );
    }
}

router.post('/verify', async (req, res) => {
    try {
        await authenticateListener(req);
    } catch (error) {
        await logAudit('invalid_auth', req.body || {}, error.message, req);
        return res.status(error.status || 401).json({
            success: false,
            outcome: 'invalid_auth',
            message: error.message
        });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const payloadData = body.data && typeof body.data === 'object'
        ? (Array.isArray(body.data) ? body.data[0] : body.data)
        : {};
    const transactionId = String(
        body.transaction_id || body.transactionId || body.reference || body.tx_ref || body.trx_id ||
        body.reference_no || payloadData.transaction_id || payloadData.reference ||
        payloadData.tx_ref || payloadData.trx_id || ''
    ).trim();
    const rawAmount = body.amount_cents != null
        ? Number(body.amount_cents) / 100
        : payloadData.amount_cents != null
            ? Number(payloadData.amount_cents) / 100
            : Number(body.amount ?? payloadData.amount);
    const amountCents = Number.isFinite(rawAmount)
        ? Math.round(rawAmount * 100)
        : 0;
    const currency = String(body.currency || 'ETB').trim().toUpperCase().slice(0, 3);
    const provider = String(body.provider || body.bank || payloadData.provider || payloadData.bank || '').trim().slice(0, 80);
    const payerPhone = String(body.payer_phone || body.sender_phone || body.phone ||
        payloadData.payer_phone || payloadData.sender_phone || payloadData.phone || '').trim().slice(0, 40);
    const receiverAccount = String(body.receiver_account || body.recipient_phone ||
        body.account_number || payloadData.receiver_account || payloadData.recipient_phone ||
        payloadData.account_number || '').trim().slice(0, 40);
    const rawMessage = String(body.raw_message || body.message || '');
    const requestId = Number(body.request_id || body.requestId || 0);
    if (!transactionId || !amountCents || amountCents <= 0 || currency !== 'ETB') {
        await logAudit('invalid_payload', body, 'Missing transaction ID, valid positive amount, or ETB currency.', req);
        return res.status(400).json({
            success: false,
            outcome: 'invalid_payload',
            message: 'Provide transaction_id, positive ETB amount, and currency.'
        });
    }
    await schemaReady;
    try {
        const inserted = await pool.query(`
            INSERT INTO payment_verification_events
                (transaction_id, amount_cents, currency, provider, payer_phone, raw_message, status)
            VALUES ($1::text, $2::integer, $3::text, $4::text, $5::text, $6::text, 'received')
            ON CONFLICT (transaction_id) DO NOTHING
            RETURNING id
        `, [transactionId, amountCents, currency, provider, payerPhone, rawMessage]);
        if (inserted.rowCount !== 1) {
            await logAudit('duplicate', body, 'Transaction ID was already received.', req);
            return res.status(200).json({
                success: true,
                outcome: 'duplicate',
                transaction_id: transactionId,
                message: 'This transaction was already received and was not processed twice.'
            });
        }
        const eventId = Number(inserted.rows[0].id);
        const { candidates } = await findPendingRequest({
            requestId: Number.isSafeInteger(requestId) && requestId > 0 ? requestId : null,
            transactionId,
            amountCents,
            payerPhone,
            receiverAccount
        });
        if (!candidates.length) {
            await pool.query(
                `UPDATE payment_verification_events
                 SET status = 'manual_review'
                 WHERE id = $1::bigint`,
                [eventId]
            );
            await logAudit('manual_review', body, 'No unique pending amount/reference match was found.', req);
            return res.status(202).json({
                success: true,
                outcome: 'manual_review',
                transaction_id: transactionId,
                message: 'Payment evidence received, but no unique pending request matched. Manual review is required.'
            });
        }
        if (candidates.length !== 1) {
            await pool.query(
                `UPDATE payment_verification_events
                 SET status = 'ambiguous'
                 WHERE id = $1::bigint`,
                [eventId]
            );
            await logAudit('ambiguous', body, 'More than one pending request matched.', req);
            return res.status(202).json({
                success: true,
                outcome: 'ambiguous',
                transaction_id: transactionId,
                message: 'Multiple pending requests match. Manual review is required.'
            });
        }
        const candidate = candidates[0];
        const row = candidate.row;
        if (candidate.table === 'manual') {
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                const requestResult = await client.query(
                    'SELECT * FROM requests WHERE id = $1::bigint AND status = $2::text FOR UPDATE',
                    [row.id, 'pending']
                );
                const request = requestResult.rows[0];
                if (!request || String(request.type).toLowerCase() !== 'deposit') {
                    await client.query('ROLLBACK');
                    throw Object.assign(new Error('Manual deposit request is no longer pending.'), { status: 409 });
                }
                const userResult = await client.query(
                    'SELECT id, username, balance FROM users WHERE id = $1::bigint FOR UPDATE',
                    [request.user_id]
                );
                const user = userResult.rows[0];
                if (!user) throw Object.assign(new Error('Manual deposit account no longer exists.'), { status: 404 });
                const oldBalance = Number(user.balance) || 0;
                const amount = amountCents / 100;
                const newBalance = Math.round((oldBalance + amount) * 100) / 100;
                await client.query(
                    `UPDATE requests SET status = 'approved',
                        message = CASE WHEN COALESCE(message, '') LIKE '%' || $1::text || '%' THEN message
                            ELSE trim(COALESCE(message, '') || E'\nVerified payment transaction: ' || $1::text ||
                                E'\nVerified payment provider: ' || $2::text || E'\nVerified amount: ' ||
                                $3::text || ' ETB') END,
                        updated_at = CURRENT_TIMESTAMP
                     WHERE id = $4::bigint AND status = 'pending'`,
                    [transactionId, provider, amount.toFixed(2), request.id]
                );
                await client.query(
                    'UPDATE users SET balance = $1::double precision, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                    [newBalance, user.id]
                );
                await client.query(`
                    INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                    VALUES ($1::bigint, $2::text, 'deposit', $3::double precision, $4::text, $5::text,
                            $6::double precision, $7::double precision, 'completed', CURRENT_TIMESTAMP)
                `, [user.id, user.username || '', amount, provider || 'external_verification',
                    `payment-verification:${transactionId}`, oldBalance, newBalance]);
                await client.query(`
                    INSERT INTO fund_operations
                        (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                    VALUES ($1::bigint, 'charge', $2::double precision, $3::text,
                            'Payment verification listener', $4::double precision, $5::double precision, CURRENT_TIMESTAMP)
                `, [user.id, amount,
                    `Deposit verified by listener (request #${request.id}, transaction ${transactionId})`,
                    oldBalance, newBalance]);
                await client.query('COMMIT');
            } catch (error) {
                await client.query('ROLLBACK').catch(() => {});
                throw error;
            } finally {
                client.release();
            }
        } else if (candidate.table === 'corepay') {
            const corepayStore = require('./corepay-store');
            await corepayStore.reviewRequest(row.id, {
                id: row.agent_id,
                username: 'payment-verification',
                fullname: 'Payment verification listener'
            }, 'accept');
        } else if (candidate.table === 'agent_wallet') {
            const corepayStore = require('./corepay-store');
            await corepayStore.reviewAgentWalletRequest(row.id, {
                username: 'payment-verification',
                fullname: 'Payment verification listener'
            }, 'accept', `Verified by listener transaction ${transactionId}`);
        }
        await pool.query(
            `UPDATE payment_verification_events
             SET status = 'matched', request_type = $1::text, request_id = $2::bigint,
                 matched_at = CURRENT_TIMESTAMP
             WHERE id = $3::bigint`,
            [candidate.table, Number(row.id), eventId]
        );
        await logAudit('matched', body, `Matched and processed ${candidate.table} request #${row.id}.`, req);
        return res.json({
            success: true,
            outcome: 'matched',
            transaction_id: transactionId,
            request_type: candidate.table,
            request_id: Number(row.id),
            message: 'Payment verified and the matching deposit request was processed.'
        });
    } catch (error) {
        const status = error.status || 500;
        await logAudit(status === 409 ? 'manual_review' : 'error', body, error.message, req);
        console.error('[PAYMENT VERIFY] Could not process listener payment:', error.message);
        return res.status(status).json({
            success: false,
            outcome: status === 409 ? 'manual_review' : 'error',
            message: error.message || 'Could not process payment verification.'
        });
    }
});

function extractVerifyEtReference(value) {
    const text = String(value || '').trim();
    if (!text) return { raw: '', reference: '', receiptUrl: '', phone: '', accountNumber: '', accountSuffix: '' };
    const urlMatch = text.match(/(?:https?:\/\/)?(?:mbreciept\.cbe\.com\.et|apps\.cbe\.com\.et|receipt\.ebirr\.com\/coopay\/)[^\s,<>"']+/i);
    const coopayMatch = text.match(/receipt\.ebirr\.com\/coopay\/([A-Z0-9_-]+)/i);
    const phoneMatch = text.match(/(?:phone|sender|from|mobile)?\s*:?\s*(?:\+251|251|09)\d{8,12}/i);
    const accountMatch = text.match(/(?:account|sender\s*account|account\s*number|from\s*account)[^0-9]*(\d{5,16})/i);
    const normalize = candidate => String(candidate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const phone = phoneMatch ? phoneMatch[0].replace(/.*?((?:\+251|251|09)\d{8,12}).*/i, '$1') : '';
    const account = accountMatch ? normalize(accountMatch[1]) : '';
    const receiptUrl = urlMatch
        ? urlMatch[0].replace(/^(?!https?:\/\/)/i, 'https://')
        : coopayMatch ? `https://receipt.ebirr.com/coopay/${coopayMatch[1]}` : '';

    let reference = '';
    if (receiptUrl) reference = receiptUrl;
    else {
        const labeled = text.match(
            /(?:id|reference|txref|trx|transaction(?:[ _-]*number)?)[^A-Z0-9]*([A-Z0-9][A-Z0-9-]{4,}[A-Z0-9])/i
        );
        if (labeled) reference = normalize(labeled[1]);
    }
    if (!reference) {
        const afterArrow = text.match(/(?:->|→|:)[^A-Z0-9]*([A-Z0-9][A-Z0-9-]{4,}[A-Z0-9])/i);
        if (afterArrow) reference = normalize(afterArrow[1]);
    }
    if (!reference && /^[A-Z0-9-]{6,}$/i.test(text)) reference = normalize(text);
    if (!reference) {
        const tokens = text.match(/[A-Z0-9][A-Z0-9-]{4,}[A-Z0-9]/gi) || [];
        reference = tokens.map(normalize).filter(candidate =>
            candidate.length >= 6 && /\d/.test(candidate)
        ).pop() || '';
    }
    return {
        raw: text,
        reference,
        receiptUrl,
        phone: phone.replace(/[^\d+]/g, ''),
        accountNumber: account.length >= 8 && account.length <= 16 ? account : '',
        accountSuffix: account.length === 5 ? account : account.length >= 8 ? account.slice(-5) : ''
    };
}

function cleanVerifyEtTransactionNumber(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const extracted = extractVerifyEtReference(text);
    const normalize = candidate => String(candidate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const explicitKaafiebirrReference = text.match(
        /(?:id|reference|txref|trx|transaction(?:[ _-]*number)?|receipt|token)[^A-Z0-9]*(\d{6,18}|[A-Z]{1,3}\d[A-Z0-9-]{4,})/i
    );
    if (explicitKaafiebirrReference) {
        const reference = normalize(explicitKaafiebirrReference[1]);
        if (reference.length >= 6) return reference;
    }
    const token = '([A-Z0-9][A-Z0-9-]{4,}[A-Z0-9])';
    const labeled = text.match(
        new RegExp(`(?:id|reference|txref|trx|transaction(?:[ _-]*number)?)[^A-Z0-9]*${token}`, 'i')
    );
    if (labeled) return normalize(labeled[1]);
    const afterArrow = text.match(new RegExp(`(?:->|→|:)[^A-Z0-9]*${token}`, 'i'));
    if (afterArrow) {
        const reference = normalize(afterArrow[1]);
        if (reference.length >= 6 && /\d/.test(reference)) return reference;
    }
    if (/^[A-Z0-9-]{6,}$/i.test(text)) return normalize(text);
    const tokens = text.match(/[A-Z0-9][A-Z0-9-]{4,}[A-Z0-9]/gi) || [];
    const reference = tokens.map(normalize).filter(candidate =>
        candidate.length >= 6 && /\d/.test(candidate)
    ).pop();
    return reference || '';
}

function verifyEtBankFromProvider(provider) {
    const value = String(provider || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (value.includes('zemen')) return 'zemen';
    if (value.includes('telebirr')) return 'telebirr';
    if (value.includes('kaafi')) return 'kaafiebirr';
    if (value.includes('cbebirr')) return 'cbebirr';
    if (value.includes('cbe')) return 'cbe';
    if (value.includes('ebirr')) return 'coopayebirr';
    if (value.includes('awash')) return 'awash';
    if (value.includes('dashen')) return 'dashen';
    if (value.includes('siinqee')) return 'siinqee';
    if (value.includes('mpesa')) return 'mpesa';
    if (value.includes('abyssinia') || value.includes('boa')) return 'boa';
    if (['telebirr', 'telebirrprovider'].includes(value)) return 'telebirr';
    if (['cbe', 'cbebirr', 'cbebank'].includes(value)) return value === 'cbebirr' ? 'cbebirr' : 'cbe';
    if (value === 'ebirr') return 'coopayebirr';
    if (['awash', 'awashbank'].includes(value)) return 'awash';
    if (['dashen', 'dashenbank'].includes(value)) return 'dashen';
    if (['siinqee', 'siinqeebank'].includes(value)) return 'siinqee';
    if (['kaafi', 'kaafiebirr'].includes(value)) return 'kaafiebirr';
    if (['mpesa', 'mpesaethiopia'].includes(value)) return 'mpesa';
    if (['boa', 'abyssinia'].includes(value)) return 'boa';
    return '';
}

function verifyEtBankForInput(input, providerHint) {
    const bankHints = [
        input.bankCode, input.bank, input.bankName,
        input.provider, input.method
    ].filter(value => typeof value === 'string' && value.trim());
    for (const hint of bankHints) {
        const normalized = hint.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normalized === 'commercialbankofethiopia') return 'cbe';
        if (input.sourceType === 'corepay' && normalized === 'ebirr') {
            return 'kaafiebirr';
        }
        const bank = verifyEtBankFromProvider(hint);
        if (bank) return bank;
    }
    return verifyEtBankFromProvider(providerHint);
}

function extractVerifyEtBankReference(value, bank) {
    const text = String(value || '');
    const patterns = {
        cbe: [/\b(FT\d{6,})\b/i, /(?:reference|transaction(?:\s*(?:id|number|no))?|id)\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        cbebirr: [/(?:receipt|transaction)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        telebirr: [/(?:transaction|receipt|reference)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        mpesa: [/(?:receipt|transaction|reference)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        boa: [/(?:reference|transaction|receipt)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        awash: [/(?:reference|transaction|receipt|token)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        dashen: [/(?:reference|transaction|receipt)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        siinqee: [/(?:reference|transaction|receipt|token)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        kaafiebirr: [/(?:reference|transaction|receipt|token)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i],
        coopayebirr: [/(?:reference|transaction|receipt|token)(?:\s*(?:id|number|no))?\s*[:#-]?\s*([A-Z0-9-]{6,50})/i]
    };
    for (const pattern of patterns[bank] || []) {
        const match = text.match(pattern);
        const reference = cleanVerifyEtTransactionNumber(match?.[1] || '');
        if (reference) return reference;
    }
    return '';
}

function extractVerifyEtSenderHints(input) {
    const text = [
        input.sms_text, input.smsText, input.sms, input.raw, input.rawMessage,
        input.message, input.description
    ].filter(value => typeof value === 'string').join('\n');
    const extracted = extractVerifyEtReference(text);
    const nameMatch = text.match(
        /(?:sender|payer|customer|account holder)(?:\s+name)?\s*[:#=-]\s*([^\r\n,;]{2,80})/i
    );
    const explicitName = input.senderName || input.sender_name ||
        input.payerName || input.payer_name || '';
    const extractedName = String(nameMatch?.[1] || '')
        .split(/\b(?:account|phone|mobile|reference|transaction)\b/i)[0];
    const senderName = String(explicitName || extractedName)
        .trim().replace(/\s+/g, ' ').slice(0, 80);
    const senderPhone = extractVerifyEtPhone(
        input.senderPhone, input.sender_phone, input.payerPhone, input.phone,
        input.phoneNumber, text, extracted.phone
    );
    const senderAccount = normalizePhoneOrAccount(
        input.senderAccount || input.sender_account || input.payerAccount ||
        extracted.accountNumber || extracted.accountSuffix || ''
    );
    return {
        ...(senderPhone ? { phone: senderPhone } : {}),
        ...(senderAccount ? { account: senderAccount } : {}),
        ...(senderName ? { name: senderName } : {})
    };
}

function resolveVerifyEtFallbackCandidates(candidates, webhookHints = {}) {
    const normalizeHints = hints => ({
        phone: normalizeVerifyEtPhone(hints.phone || ''),
        account: normalizeVerifyEtContact(hints.account || ''),
        name: String(hints.name || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    });
    const senderHintsForCandidate = candidate => {
        const row = candidate.row;
        const stored = row.sender_metadata &&
            typeof row.sender_metadata === 'object'
            ? row.sender_metadata
            : {};
        return normalizeHints(extractVerifyEtSenderHints({
            senderPhone: stored.phone,
            senderAccount: stored.account,
            senderName: stored.name,
            sms_text: [
                row.message, row.description, row.payment_message
            ].filter(Boolean).join('\n')
        }));
    };
    const normalizedWebhookHints = normalizeHints(webhookHints);
    const hasWebhookHints = Object.values(normalizedWebhookHints).some(Boolean);
    let matchedCandidates = candidates;
    if (hasWebhookHints) {
        const candidatesWithHints = candidates.map(candidate => {
            const candidateHints = senderHintsForCandidate(candidate);
            let score = 0;
            let hasConflict = false;
            for (const key of ['phone', 'account', 'name']) {
                if (!normalizedWebhookHints[key] || !candidateHints[key]) continue;
                if (normalizedWebhookHints[key] === candidateHints[key]) score += 1;
                else hasConflict = true;
            }
            return { candidate, score, hasConflict };
        });
        const strongestMatches = candidatesWithHints.filter(item => item.score > 0);
        const strongestScore = strongestMatches.length
            ? Math.max(...strongestMatches.map(item => item.score))
            : 0;
        matchedCandidates = strongestMatches.length
            ? strongestMatches
                .filter(item => item.score === strongestScore)
                .map(item => item.candidate)
            : candidatesWithHints
                .filter(item => !item.hasConflict)
                .map(item => item.candidate);
    }

    matchedCandidates.sort((left, right) => {
        const leftTime = Date.parse(left.row.created_at) || 0;
        const rightTime = Date.parse(right.row.created_at) || 0;
        return rightTime - leftTime || Number(right.row.id) - Number(left.row.id);
    });
    const newest = matchedCandidates[0];
    const nextNewest = matchedCandidates[1];
    const ambiguous = Boolean(
        newest && nextNewest &&
        Math.abs(
            (Date.parse(newest.row.created_at) || 0) -
            (Date.parse(nextNewest.row.created_at) || 0)
        ) <= VERIFY_ET_FALLBACK_AMBIGUITY_WINDOW_MS &&
        JSON.stringify(senderHintsForCandidate(newest)) ===
            JSON.stringify(senderHintsForCandidate(nextNewest))
    );
    return {
        candidates: matchedCandidates,
        selected: ambiguous ? null : newest || null,
        ambiguous
    };
}

function extractVerifyEtReceiptUrl(value) {
    const match = String(value || '').match(/https?:\/\/[^\s,<>"']+/i);
    return match ? match[0].replace(/[),.;!?]+$/, '') : '';
}

function getCbeReceiptUrl(...values) {
    for (const value of values) {
        const text = String(value || '').trim();
        if (!text) continue;
        const receiptUrl = extractVerifyEtReference(text).receiptUrl ||
            extractVerifyEtReceiptUrl(text);
        if (receiptUrl && isCbeReceiptUrl(receiptUrl)) return receiptUrl;
    }
    return '';
}

function getVerifyEtReceiptAliases(...values) {
    const aliases = new Set();
    for (const value of values) {
        const text = String(value || '').trim();
        if (!text) continue;
        const normalized = normalizeReference(text).toLowerCase();
        if (normalized) aliases.add(normalized);
        const receiptUrl = getCbeReceiptUrl(text) ||
            (isVerifyEtReceiptUrl(text) ? text : '');
        if (!receiptUrl) continue;
        const normalizedUrl = normalizeReference(receiptUrl).toLowerCase();
        if (normalizedUrl) aliases.add(normalizedUrl);
        const path = receiptUrl.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
        const finalPathSegment = path.split('/').filter(Boolean).pop();
        const normalizedToken = normalizeReference(finalPathSegment).toLowerCase();
        if (normalizedToken) aliases.add(normalizedToken);
    }
    return aliases;
}

function verifyEtReceiptAliasesMatch(leftValues, rightValues) {
    const leftAliases = getVerifyEtReceiptAliases(...leftValues);
    const rightAliases = getVerifyEtReceiptAliases(...rightValues);
    return Array.from(leftAliases).some(alias => rightAliases.has(alias));
}

function removeCbeReceiptUrl(value, receiptUrl) {
    return String(value || '')
        .replace(receiptUrl, '')
        .replace(/(?:https?:\/\/)?(?:mbreciept|apps)\.cbe\.com\.et\/[^\s,<>"']+/i, '')
        .trim();
}

function extractVerifyEtDepositInput(input, bank, qrText = '') {
    const supportsCbeReceiptUrl = ['corepay', 'manual'].includes(
        String(input.sourceType || '').toLowerCase()
    );
    const directValues = [
        input.transaction_id, input.transactionId, input.referenceNumber,
        input.reference_number, input.reference, input.transactionReference
    ];
    if (supportsCbeReceiptUrl && bank === 'cbe') {
        const smsValues = [
            input.sms_text, input.smsText, input.sms, input.raw, input.rawMessage,
            input.message, input.description, input.receipt
        ];
        const cbeEvidence = [
            ...directValues,
            ...smsValues,
            input.receipt_url,
            input.receiptUrl,
            qrText
        ].filter(value => typeof value === 'string' && value.trim());
        const hasFtReference = cbeEvidence.some(value =>
            /\bFT\d{6,}\b/i.test(value)
        );
        const cbeReceiptUrl = getCbeReceiptUrl(...cbeEvidence);
        if (cbeReceiptUrl && !hasFtReference) {
            const source = [input.receipt_url, input.receiptUrl]
                .some(value => typeof value === 'string' && value.trim())
                ? 'receipt_url'
                : smsValues.some(value =>
                    typeof value === 'string' && getCbeReceiptUrl(value)
                ) ? 'sms' : 'direct_reference';
            return {
                transactionId: cbeReceiptUrl,
                reference: cbeReceiptUrl,
                receiptUrl: cbeReceiptUrl,
                source
            };
        }
    }
    for (const value of directValues) {
        if (typeof value !== 'string' || !value.trim()) continue;
        const initialExtracted = extractVerifyEtReference(value);
        const receiptUrl = initialExtracted.receiptUrl || extractVerifyEtReceiptUrl(value);
        const referenceText = supportsCbeReceiptUrl && receiptUrl
            ? removeCbeReceiptUrl(value, receiptUrl) : value;
        const extracted = extractVerifyEtReference(referenceText);
        const bankReference = extractVerifyEtBankReference(referenceText, bank);
        const cleanedValue = isVerifyEtReceiptUrl(referenceText)
            ? '' : cleanVerifyEtTransactionNumber(referenceText);
        const reference = extracted.reference && extracted.reference !== extracted.receiptUrl
            ? extracted.reference
            : bankReference || cleanedValue || (supportsCbeReceiptUrl ? receiptUrl : '');
        if (reference) {
            return {
                transactionId: reference,
                reference,
                receiptUrl,
                source: 'direct_reference'
            };
        }
    }

    const smsValues = [
        input.sms_text, input.smsText, input.sms, input.raw, input.rawMessage,
        input.message, input.description, input.receipt
    ];
    for (const value of smsValues) {
        if (typeof value !== 'string' || !value.trim()) continue;
        const initialExtracted = extractVerifyEtReference(value);
        const receiptUrl = initialExtracted.receiptUrl || extractVerifyEtReceiptUrl(value);
        const referenceText = supportsCbeReceiptUrl && receiptUrl
            ? removeCbeReceiptUrl(value, receiptUrl) : value;
        const extracted = extractVerifyEtReference(referenceText);
        const bankReference = extractVerifyEtBankReference(referenceText, bank);
        const cleanReference = isVerifyEtReceiptUrl(referenceText)
            ? '' : cleanVerifyEtTransactionNumber(referenceText);
        const reference = extracted.reference && extracted.reference !== extracted.receiptUrl
            ? extracted.reference
            : bankReference || cleanReference;
        if (reference || receiptUrl) {
            return {
                transactionId: reference || receiptUrl,
                reference,
                receiptUrl,
                source: 'sms'
            };
        }
    }

    const explicitReceiptUrl = String(
        input.receipt_url || input.receiptUrl || input.imageUrl || ''
    ).trim();
    const qrExtracted = qrText ? extractVerifyEtReference(qrText) : null;
    const qrReceiptUrl = qrExtracted?.receiptUrl || extractVerifyEtReceiptUrl(qrText);
    const receiptUrl = explicitReceiptUrl || qrReceiptUrl || '';
    const reference = qrExtracted?.reference || '';
    if (reference || receiptUrl) {
        return {
            transactionId: reference || receiptUrl,
            reference,
            receiptUrl,
            source: qrText && (reference || qrExtracted?.receiptUrl)
                ? 'receipt_qr' : 'receipt_url'
        };
    }
    return { transactionId: '', reference: '', receiptUrl: '', source: 'missing' };
}

function decodeVerifyEtReceiptQr(input) {
    const value = input.receiptData || input.receipt_data || input.receiptBuffer;
    if (!value) return '';
    const buffer = Buffer.isBuffer(value)
        ? value
        : Buffer.from(String(value).replace(/^data:image\/[^;]+;base64,/i, ''), 'base64');
    if (!buffer.length || buffer.length > 1_500_000) {
        throw new Error('COREPAY receipt image is empty or exceeds the supported size.');
    }
    const mime = String(input.receiptMime || input.receipt_mime || '').toLowerCase();
    let decoded;
    if (mime === 'image/png' ||
        buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        const pngjs = loadOptionalDecoder('pngjs');
        if (!pngjs || !pngjs.PNG || !pngjs.PNG.sync || typeof pngjs.PNG.sync.read !== 'function') {
            return '';
        }
        const width = buffer.readUInt32BE(16);
        const height = buffer.readUInt32BE(20);
        if (!width || !height || width * height > 8_000_000) {
            throw new Error('COREPAY receipt image dimensions exceed the QR scan limit.');
        }
        decoded = pngjs.PNG.sync.read(buffer);
    } else if (mime === 'image/jpeg' || mime === 'image/jpg' ||
        buffer[0] === 0xff && buffer[1] === 0xd8) {
        const jpeg = loadOptionalDecoder('jpeg-js');
        if (!jpeg || typeof jpeg.decode !== 'function') return '';
        decoded = jpeg.decode(buffer, {
            useTArray: true,
            formatAsRGBA: true,
            maxResolutionInMP: 8,
            maxMemoryUsageInMB: 48
        });
    } else {
        throw new Error('COREPAY receipt image format is not supported for QR extraction.');
    }
    if (!decoded.width || !decoded.height || decoded.width * decoded.height > 8_000_000) {
        throw new Error('COREPAY receipt image dimensions exceed the QR scan limit.');
    }
    const pixels = new Uint8ClampedArray(
        decoded.data.buffer,
        decoded.data.byteOffset,
        decoded.data.byteLength
    );
    const jsQR = loadOptionalDecoder('jsqr');
    if (typeof jsQR !== 'function') return '';
    const qr = jsQR(
        pixels,
        decoded.width,
        decoded.height,
        { inversionAttempts: 'attemptBoth' }
    );
    return qr?.data || '';
}

async function extractVerifyEtReceiptImageText(input) {
    const qrText = decodeVerifyEtReceiptQr(input);
    if (qrText) return qrText;
    const tesseract = loadOptionalDecoder('tesseract.js');
    if (!tesseract || typeof tesseract.recognize !== 'function') return '';
    const value = input.receiptData || input.receipt_data || input.receiptBuffer;
    const buffer = Buffer.isBuffer(value)
        ? value
        : Buffer.from(String(value || '').replace(/^data:image\/[^;]+;base64,/i, ''), 'base64');
    if (!buffer.length) return '';
    const result = await tesseract.recognize(buffer, 'eng');
    return String(result?.data?.text || '').trim();
}

async function loadCorepayVerifyEtInput(input) {
    if (String(input.sourceType || '') !== 'corepay') return input;
    const sourceRequestId = Number(input.sourceRequestId);
    if (!Number.isSafeInteger(sourceRequestId) || sourceRequestId < 1) return input;
    const result = await pool.query(
        `SELECT transaction_id, payment_message, method, bank_name, account_number, recipient_account,
                receipt_mime, receipt_data
         FROM corepay_requests
         WHERE id = $1::bigint AND lower(type) = 'deposit' AND lower(status) = 'pending'`,
        [sourceRequestId]
    );
    const request = result.rows[0];
    if (!request) return null;
    return {
        ...input,
        transactionId: input.transactionId || input.transaction_id || request.transaction_id,
        method: input.method || request.method,
        provider: input.provider || request.method,
        bankName: input.bankName || request.bank_name,
        accountNumber: input.accountNumber || request.account_number,
        settlementAccount: input.settlementAccount || request.recipient_account ||
            request.account_number,
        sms: input.sms || input.sms_text || request.payment_message,
        rawMessage: input.rawMessage || input.raw || request.payment_message,
        receiptMime: input.receiptMime || request.receipt_mime,
        receiptData: input.receiptData || request.receipt_data
    };
}

async function loadManualVerifyEtInput(input) {
    if (String(input.sourceType || '') !== 'manual') return input;
    const sourceRequestId = Number(input.sourceRequestId);
    if (!Number.isSafeInteger(sourceRequestId) || sourceRequestId < 1) return input;
    const result = await pool.query(
        `SELECT transaction_id, payment_provider, message, description, receipt_image
         FROM requests
         WHERE id = $1::bigint AND lower(type) = 'deposit'
           AND lower(status) IN ('pending', 'manual_review')`,
        [sourceRequestId]
    );
    const request = result.rows[0];
    if (!request) return null;
    const image = String(request.receipt_image || '');
    const mimeMatch = image.match(/^data:(image\/(?:jpeg|png));base64,/i);
    return {
        ...input,
        transactionId: input.transactionId || input.transaction_id || request.transaction_id,
        provider: input.provider || input.method || input.bank || request.payment_provider,
        sms: input.sms || input.sms_text || request.message,
        rawMessage: input.rawMessage || input.raw || request.message,
        description: input.description || request.description,
        receiptMime: input.receiptMime || mimeMatch?.[1] || '',
        receiptData: input.receiptData || (mimeMatch ? image : '')
    };
}

async function loadVerifyEtDepositSourceInput(input) {
    if (String(input.sourceType || '') === 'corepay') {
        return loadCorepayVerifyEtInput(input);
    }
    if (String(input.sourceType || '') === 'manual') {
        return loadManualVerifyEtInput(input);
    }
    return input;
}

function normalizeVerifyEtPayload(payload) {
    const event = payload && typeof payload === 'object' ? payload : {};
    const dataCandidates = [
        event.data,
        event.transaction,
        event.payment,
        event.result,
        event.verification
    ];
    const data = dataCandidates.find(value =>
        value && typeof value === 'object' && !Array.isArray(value)
    ) || (Array.isArray(event.data) ? event.data[0] : {});
    const nestedTransactionCandidates = [];
    const nestedVisit = (value, depth = 0) => {
        if (!value || typeof value !== 'object' || depth > 8 ||
            nestedTransactionCandidates.length >= 100) return;
        if (Array.isArray(value)) {
            value.forEach(item => nestedVisit(item, depth + 1));
            return;
        }
        for (const [key, child] of Object.entries(value)) {
            if (/^(transactionnumber|transactionid|referencenumber|reference|receiptnumber|receipt|txref|trxid|sms|message)$/i.test(
                key.replace(/[^a-z0-9]/gi, '')
            ) && typeof child !== 'object') {
                nestedTransactionCandidates.push(child);
            }
            if (typeof child === 'object') nestedVisit(child, depth + 1);
        }
    };
    nestedVisit(event);
    const rawTransactionId =
        event.transactionNumber || event.transaction_number || event.transaction_id ||
        event.referenceNumber || event.reference_number || event.reference ||
        event.receiptNumber || event.receipt_number || event.receipt ||
        event.Ref || event.ref || event.Id || event.tx_ref || event.trx_id ||
        event.sms || event.message ||
        data.transactionNumber || data.transaction_number || data.transaction_id ||
        data.referenceNumber || data.reference_number || data.reference ||
        data.receiptNumber || data.receipt_number || data.receipt ||
        data.Ref || data.ref || data.Id || data.tx_ref || data.trx_id ||
        data.sms || data.message ||
        nestedTransactionCandidates.find(value => cleanVerifyEtTransactionNumber(value)) || '';
    const transactionId = cleanVerifyEtTransactionNumber(rawTransactionId);
    const rawAmountCents = event.amount_cents != null ? Number(event.amount_cents)
        : data.amount_cents != null ? Number(data.amount_cents)
            : Number(event.amount ?? data.amount) * 100;
    const amountCents = Number.isFinite(rawAmountCents) &&
        Math.abs(rawAmountCents - Math.round(rawAmountCents)) < 1e-8
        ? Math.round(rawAmountCents) : 0;
    const status = String(
        event.status || data.status || event.verificationStatus || event.verification_status ||
        data.verificationStatus || data.verification_status ||
        event.verification?.status || data.verification?.status || ''
    ).trim().toLowerCase();
    const eventType = String(
        event.type || event.event || event.eventType || data.type || data.event ||
        data.eventType || ''
    ).trim().toLowerCase();
    const failureStatus = ['not_found', 'not found', 'not-found', 'notfound', 'failed',
        'failure', 'invalid', 'expired', 'cancelled', 'rejected', 'unsupported',
        'amount_missing', 'amount_mismatch', 'reference_mismatch', 'currency_mismatch',
        'receiver_missing', 'receiver_mismatch', 'receiver_account_mismatch',
        'candidate_account_mismatch'];
    const isFailure = failureStatus.includes(status) ||
        ['not_found', 'failed', 'verification.failed', 'verification.not_found'].includes(eventType);
    const successEventTypes = [
        'verification.completed', 'verification.succeeded', 'completed', 'succeeded'
    ];
    const successEvent = !eventType || successEventTypes.includes(eventType);
    const successStatus = [
        'verified', 'completed', 'succeeded', 'success', 'successful', 'paid', 'confirmed'
    ].includes(status);
    const activeStatus = ['pending', 'verifying', 'submitted', 'queued', 'running', 'processing', 'unknown', 'not_verified']
        .includes(status);
    const verified = !isFailure && successEvent &&
        (event.verified === true || data.verified === true ||
            event.verification?.verified === true || successStatus ||
            (!activeStatus && successEventTypes.includes(eventType)));
    const provider = String(event.provider || event.bank || data.provider || data.bank || '').trim();
    const currency = String(event.currency || data.currency || 'ETB').trim().toUpperCase();
    const receiverAccount = extractVerifyEtReceiverAccount(event, data) ||
        String(event.settlementAccount || data.settlementAccount || '').trim();
    return {
        rawTransactionId: String(rawTransactionId || ''),
        transactionId,
        amountCents,
        provider,
        currency,
        receiverAccount,
        status,
        eventType,
        isFailure,
        verified
    };
}

function extractVerifyEtRequestId(payload) {
    if (!payload || typeof payload !== 'object') return '';
    const candidates = [
        payload.requestId,
        payload.request_id,
        payload.verification?.requestId,
        payload.verification?.request_id,
        payload.data?.requestId,
        payload.data?.request_id,
        Array.isArray(payload.data) ? payload.data[0]?.requestId : '',
        Array.isArray(payload.data) ? payload.data[0]?.request_id : ''
    ];
    return String(candidates.find(value => String(value || '').trim()) || '').trim();
}

function mergeVerifyEtStatusPayload(payload) {
    if (!payload || typeof payload !== 'object') return payload || {};
    const verification = payload.verification && typeof payload.verification === 'object'
        ? payload.verification : {};
    const data = payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? payload.data : (Array.isArray(payload.data) ? payload.data[0] : {});
    return {
        ...payload,
        ...data,
        ...verification,
        requestId: extractVerifyEtRequestId(payload),
        statusUrl: String(payload.statusUrl || payload.links?.statusUrl || '').trim()
    };
}

function getVerifyEtResponseStatusFields(payload) {
    const statusKeys = new Set([
        'outcome', 'result', 'status', 'verificationstatus', 'verification_status',
        'processingstatus', 'processing_status'
    ]);
    const sensitiveKey = /api[_-]?key|secret|token|authorization|password/i;
    const fields = [];
    const visit = (value, path = '', depth = 0) => {
        if (!value || typeof value !== 'object' || depth > 3 || fields.length >= 30) return;
        if (Array.isArray(value)) {
            value.slice(0, 3).forEach((item, index) =>
                visit(item, `${path}[${index}]`, depth + 1));
            return;
        }
        Object.entries(value).slice(0, 100).forEach(([key, fieldValue]) => {
            const fieldPath = path ? `${path}.${key}` : key;
            if (statusKeys.has(key.toLowerCase()) &&
                ['string', 'number'].includes(typeof fieldValue)) {
                fields.push({
                    field: fieldPath,
                    value: String(fieldValue).trim().slice(0, 100)
                });
            }
            if (!sensitiveKey.test(key) && fieldValue &&
                typeof fieldValue === 'object') {
                visit(fieldValue, fieldPath, depth + 1);
            }
        });
    };
    visit(payload);
    return fields.slice(0, 30);
}

function hasVerifyEtSubmittedStatus(payload) {
    return getVerifyEtResponseStatusFields(payload).some(field =>
        field.value.toLowerCase() === 'submitted'
    );
}

function getVerifyEtResponseKeyPaths(payload) {
    const paths = [];
    const sensitiveKey = /api[_-]?key|secret|token|authorization|password/i;
    const visit = (value, path = '', depth = 0) => {
        if (!value || typeof value !== 'object' || depth > 3 || paths.length >= 100) return;
        if (Array.isArray(value)) {
            value.slice(0, 3).forEach((item, index) =>
                visit(item, `${path}[${index}]`, depth + 1));
            return;
        }
        Object.keys(value).sort().slice(0, 100).forEach(key => {
            if (paths.length >= 100) return;
            const safeKey = sensitiveKey.test(key) ? '[redacted-key]' : key;
            const fieldPath = path ? `${path}.${safeKey}` : safeKey;
            paths.push(fieldPath);
            if (!sensitiveKey.test(key)) {
                visit(value[key], fieldPath, depth + 1);
            }
        });
    };
    visit(payload);
    return paths.slice(0, 100);
}

function redactVerifyEtPayload(payload) {
    const secretKey = /api[_-]?key|x[-_]api[_-]?key|secret|authorization|password|cookie|signature|whsec/i;
    const identityKey = /receiver|payee|recipient|beneficiary|destination|settlement|merchant|account|phone|phone_number|mobile|wallet|to_/i;
    const referenceKey = /transaction|reference|receipt|sms|message|trx|tx[_-]?ref/i;
    const visited = new WeakSet();
    const maskIdentity = value => {
        const text = String(value ?? '').trim();
        if (!text) return '[redacted]';
        if (/[*Xx•·]/.test(text)) return text;
        const digits = text.replace(/[^\d]/g, '');
        if (digits.length >= 8) return `***${digits.slice(-4)}`;
        return '[redacted]';
    };
    const maskReference = value => {
        const text = String(value ?? '').trim();
        if (!text) return '[redacted]';
        return text.length <= 4 ? '[redacted]' : `***${text.slice(-4)}`;
    };
    const visit = value => {
        if (value == null || typeof value !== 'object') return value;
        if (visited.has(value)) return '[circular]';
        visited.add(value);
        if (Array.isArray(value)) return value.map(item => visit(item));
        const redacted = {};
        for (const [key, child] of Object.entries(value)) {
            if (secretKey.test(key) || /(?:^|_)token(?:_|$)/i.test(key)) {
                redacted[key] = '[redacted]';
            } else if (identityKey.test(key)) {
                redacted[key] = typeof child === 'object'
                    ? visit(child)
                    : maskIdentity(child);
            } else if (referenceKey.test(key)) {
                redacted[key] = typeof child === 'object'
                    ? visit(child)
                    : maskReference(child);
            } else {
                redacted[key] = visit(child);
            }
        }
        return redacted;
    };
    return visit(payload);
}

function logVerifyEtFullSuccessResponse(requestUrl, payload, httpStatus, requestId) {
    const statusFields = getVerifyEtResponseStatusFields(payload);
    const verificationStatus = statusFields.find(field =>
        /verification_status/i.test(field.field)
    )?.value || payload?.verification_status || payload?.verification?.status || '';
    if (httpStatus !== 200 ||
        String(verificationStatus).trim().toLowerCase() !== 'success') return;
    console.info(
        `[PAYMENT VERIFY] Verify.ET POST ${requestUrl} redacted_response ` +
        `http_status=${httpStatus} request_id=${requestId || 'missing'} ` +
        `verification_status=success payload=${JSON.stringify(redactVerifyEtPayload(payload))}`
    );
}

function logKaafiebirrSubmittedWithoutReceiver(payload, httpStatus, requestId) {
    console.warn(
        `[PAYMENT VERIFY] Verify.ET kaafiebirr submitted_without_receiver ` +
        `http_status=${httpStatus} request_id=${requestId || 'missing'} ` +
        `response_keys=${JSON.stringify(getVerifyEtResponseKeyPaths(payload))} ` +
        `status_fields=${JSON.stringify(getVerifyEtResponseStatusFields(payload))} ` +
        'api_key_values=[redacted]'
    );
}

function logUnknownVerifyEtResponse(payload) {
    const status = String(payload?.status ||
        payload?.verificationStatus || payload?.verification_status ||
        payload?.verification?.status || payload?.verification?.processingStatus ||
        payload?.processingStatus || 'unknown').trim().toLowerCase();
    if (status !== 'unknown') return;
    const topLevelKeys = payload && typeof payload === 'object'
        ? Object.keys(payload).sort().slice(0, 100)
        : [];
    console.info(
        `[PAYMENT VERIFY] Verify.ET unknown_response top_keys=${JSON.stringify(topLevelKeys)} ` +
        `status=${JSON.stringify(payload?.status ?? null)} ` +
        `processingStatus=${JSON.stringify(payload?.processingStatus ?? payload?.verification?.processingStatus ?? null)} ` +
        `verification_status=${JSON.stringify(payload?.verificationStatus ?? payload?.verification_status ?? payload?.verification?.status ?? null)}`
    );
}

async function getVerifyEtCredentials() {
    const row = await configRow();
    const apiKey = String(process.env.VERIFY_ET_API_KEY || '').trim()
        || await decryptSecret(row.encrypted_verify_et_api_key,
            row.verify_et_api_key_iv, row.verify_et_api_key_auth_tag);
    const webhookSecret = String(process.env.VERIFY_ET_WEBHOOK_SECRET || '').trim()
        || await decryptSecret(row.encrypted_verify_et_webhook_secret,
            row.verify_et_webhook_secret_iv, row.verify_et_webhook_secret_auth_tag);
    return { apiKey, webhookSecret };
}

async function isVerifyEtReceiptAlreadyApproved(transactionId, executor = pool) {
    await schemaReady;
    const normalizedReceipt = normalizeReference(transactionId);
    if (!normalizedReceipt) return false;
    const receiptPattern = `(^|[^A-Z0-9])${normalizedReceipt
        .split('').join('[^A-Z0-9]*')}([^A-Z0-9]|$)`;
    const result = await executor.query(`
        SELECT EXISTS (
            SELECT 1
            FROM payment_verification_events
            WHERE lower(status) IN ('matched', 'manual_approved')
              AND (
                  regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                  OR transaction_id ~* $2::text
                  OR COALESCE(raw_message, '') ~* $2::text
              )
            UNION ALL
            SELECT 1
            FROM requests
            WHERE lower(type) = 'deposit'
              AND lower(status) IN ('approved', 'accepted')
              AND (
                  regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                  OR COALESCE(transaction_id, '') ~* $2::text
                  OR COALESCE(message, '') ~* $2::text
                  OR COALESCE(description, '') ~* $2::text
              )
            UNION ALL
            SELECT 1
            FROM corepay_requests
            WHERE lower(type) = 'deposit'
              AND lower(status) IN ('approved', 'accepted')
              AND (
                  regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                  OR transaction_id ~* $2::text
              )
            UNION ALL
            SELECT 1
            FROM agent_wallet_requests
            WHERE lower(type) = 'deposit'
              AND lower(status) IN ('approved', 'accepted')
              AND (
                  regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                  OR COALESCE(transaction_id, '') ~* $2::text
              )
        ) AS already_approved
    `, [normalizedReceipt, receiptPattern]);
    return result.rows[0]?.already_approved === true;
}

async function lockVerifyEtReceipt(executor, transactionId) {
    const normalizedReceipt = normalizeReference(
        cleanVerifyEtTransactionNumber(transactionId)
    );
    if (!normalizedReceipt) return false;
    await executor.query(
        'SELECT pg_advisory_xact_lock(hashtext($1::text))',
        [`verify-et-receipt:${normalizedReceipt}`]
    );
    return true;
}

async function rejectDuplicateReceiptBeforeManualApproval(
    executor,
    sourceType,
    requestId,
    transactionId,
    reviewedBy = 'Payment review'
) {
    const sourceTables = {
        manual: 'requests',
        corepay: 'corepay_requests',
        agent_wallet: 'agent_wallet_requests'
    };
    const requestTable = sourceTables[sourceType];
    const normalizedReceipt = normalizeReference(
        cleanVerifyEtTransactionNumber(transactionId)
    );
    if (!requestTable || !normalizedReceipt) return false;

    await lockVerifyEtReceipt(executor, normalizedReceipt);
    if (!await isVerifyEtReceiptAlreadyApproved(transactionId, executor)) return false;

    if (sourceType === 'manual') {
        await executor.query(
            `UPDATE requests
             SET status = 'rejected',
                 message = trim(COALESCE(message, '') ||
                     E'\\nVerify.ET rejected: duplicate_receipt_repeated'),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1::bigint AND lower(status) IN ('pending', 'manual_review')`,
            [requestId]
        );
    } else if (sourceType === 'corepay') {
        await executor.query(
            `UPDATE corepay_requests
             SET status = 'rejected',
                 agent_message = trim(COALESCE(agent_message, '') ||
                     E'\\nVerify.ET rejected: duplicate_receipt_repeated'),
                 reviewed_by = $2::text,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1::bigint AND lower(status) = 'pending'`,
            [requestId, reviewedBy]
        );
    } else {
        await executor.query(
            `UPDATE agent_wallet_requests
             SET status = 'rejected',
                 review_message = trim(COALESCE(review_message, '') ||
                     E'\\nVerify.ET rejected: duplicate_receipt_repeated'),
                 reviewed_by = $2::text,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $1::bigint AND lower(status) = 'pending'`,
            [requestId, reviewedBy]
        );
    }
    return true;
}

async function recordManualDepositApproval(executor, sourceType, request, reviewedBy) {
    const rawReference = [
        request?.transaction_id, request?.message, request?.description
    ].filter(Boolean);
    const transactionId = rawReference
        .map(cleanVerifyEtTransactionNumber)
        .find(Boolean) || '';
    if (!transactionId) return true;
    await lockVerifyEtReceipt(executor, transactionId);
    if (await isVerifyEtReceiptAlreadyApproved(transactionId, executor)) return false;
    const senderMetadata = extractVerifyEtSenderHints({
        senderPhone: request?.sender_phone,
        senderAccount: request?.sender_account,
        senderName: request?.sender_name,
        sms: request?.message,
        description: request?.description
    });
    const inserted = await executor.query(`
        INSERT INTO payment_verification_events
            (transaction_id, amount_cents, currency, provider, payer_phone,
             raw_message, status, request_type, request_id, matched_at)
        VALUES ($1,$2,'ETB',$3,$4,$5,'manual_approved',$6,$7,CURRENT_TIMESTAMP)
        ON CONFLICT (transaction_id) DO UPDATE SET
            provider = EXCLUDED.provider,
            payer_phone = EXCLUDED.payer_phone,
            raw_message = EXCLUDED.raw_message,
            status = 'manual_approved',
            request_type = EXCLUDED.request_type,
            request_id = EXCLUDED.request_id,
            matched_at = CURRENT_TIMESTAMP
        WHERE payment_verification_events.status NOT IN ('matched', 'manual_approved')
          AND payment_verification_events.amount_cents = EXCLUDED.amount_cents
          AND payment_verification_events.currency = 'ETB'
          AND (payment_verification_events.request_id IS NULL OR
               (payment_verification_events.request_type = EXCLUDED.request_type AND
                payment_verification_events.request_id = EXCLUDED.request_id))
        RETURNING id
    `, [
        transactionId,
        Math.round(Number(request.amount) * 100),
        String(request.method || request.bank_name || ''),
        String(senderMetadata.phone || ''),
        JSON.stringify({
            reviewedBy: String(reviewedBy || ''),
            senderMetadata,
            reference: rawReference[0] || ''
        }).slice(0, 4000),
        sourceType,
        Number(request.id)
    ]);
    return inserted.rowCount === 1;
}

async function rejectVerifyEtPendingDuplicate(mapping, reason) {
    const requestTables = {
        manual: 'requests',
        corepay: 'corepay_requests'
    };
    const requestTable = requestTables[mapping?.source_type];
    if (!requestTable) return false;

    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const requestResult = await client.query(
            `SELECT id, amount, status, type, transaction_id,
                    ${mapping.source_type === 'manual'
                        ? "COALESCE(message, '') AS message, COALESCE(description, '') AS description"
                        : "''::text AS message, ''::text AS description"}
             FROM ${requestTable}
             WHERE id = $1::bigint
             FOR UPDATE`,
            [mapping.source_request_id]
        );
        const request = requestResult.rows[0];
        const eligibleStatuses = mapping.source_type === 'manual'
            ? ['pending', 'manual_review']
            : ['pending'];
        if (!request || !eligibleStatuses.includes(String(request.status).toLowerCase()) ||
            String(request.type).toLowerCase() !== 'deposit') {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }
        const requestReceipt = cleanVerifyEtTransactionNumber(request.transaction_id) ||
            cleanVerifyEtTransactionNumber(request.message) ||
            cleanVerifyEtTransactionNumber(request.description);
        const requestCbeReceipt = mapping.source_type === 'manual'
            ? getCbeReceiptUrl(request.transaction_id, request.message, request.description)
            : getCbeReceiptUrl(request.transaction_id);
        const receiptAliasMatches = mapping.bank === 'cbe' &&
            mapping.receipt_url_identity && requestCbeReceipt &&
            normalizeReference(requestCbeReceipt) ===
                normalizeReference(mapping.receipt_url_identity);
        if (!requestReceipt ||
            normalizeReference(requestReceipt) !== normalizeReference(mapping.transaction_id) &&
                !receiptAliasMatches ||
            Math.round(Number(request.amount) * 100) !== Number(mapping.amount_cents)) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }
        const updateResult = mapping.source_type === 'manual'
            ? await client.query(
                `UPDATE requests
                 SET status = 'rejected',
                     message = trim(COALESCE(message, '') ||
                         E'\\nVerify.ET rejected: ' || $2::text),
                     updated_at = CURRENT_TIMESTAMP
                     WHERE id = $1::bigint AND lower(status) IN ('pending', 'manual_review')
                 RETURNING id`,
                [mapping.source_request_id, reason]
            )
            : await client.query(
                `UPDATE corepay_requests
                 SET status = 'rejected',
                     agent_message = trim(COALESCE(agent_message, '') ||
                         E'\\nVerify.ET rejected: ' || $2::text),
                     reviewed_by = 'Verify.ET',
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint AND lower(status) IN ('pending', 'manual_review')
                 RETURNING id`,
                [mapping.source_request_id, reason]
            );
        if (updateResult.rowCount !== 1) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }
        await client.query('COMMIT');
        transactionStarted = false;
        await logAudit('duplicate', {
            transaction_id: mapping.transaction_id,
            amount: Number(request.amount),
            provider: mapping.bank
        }, `Verify.ET ${reason} rejected ${mapping.source_type} request #${mapping.source_request_id}; no wallet credit applied.`);
        console.warn(
            `[PAYMENT VERIFY] Verify.ET ${reason} request rejected source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${mapping.transaction_id}`
        );
        return true;
    } catch (error) {
        if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

async function verifyEtReceiverMatches(
    mapping,
    pendingRequest,
    rawReceiverAccount,
    _verificationPayload = {}
) {
    const receiverText = String(rawReceiverAccount || '').trim();
    if (!receiverText) return null;
    if (/[*Xx•·]/.test(receiverText)) return null;
    const receiverAccount = normalizeVerifyEtContact(receiverText);
    if (!receiverAccount) return null;

    if (mapping.source_type === 'corepay') {
        const selectedReceiver = normalizeVerifyEtContact(
            pendingRequest.recipient_account
        );
        if (selectedReceiver) {
            return selectedReceiver === receiverAccount;
        }

        const configuredReceivers = await getConfiguredCorepayDepositReceivers(
            mapping.bank
        );
        const environmentReceivers = getVerifyEtEnvironmentReceiverAccounts(
            mapping.bank
        );
        const depositSettingsMatch = configuredReceivers.includes(receiverAccount);
        const envReceiverMatch = environmentReceivers.includes(receiverAccount);
        const agentAccountMatch = Boolean(pendingRequest.agent_id) &&
            await hasConfiguredCorepayReceiver(
                mapping, pendingRequest, receiverAccount, []
            );
        const environmentNames = getVerifyEtReceiverEnvironmentVariableNames(mapping.bank);
        const receiverSettingKeys = Array.from(new Set([
            'cbe_phone', 'ebirr_phone', 'telebirr_phone',
            'bank_number', 'bank_name', 'bank_accounts',
            'awash_number', 'abyssinia_number', 'dashen_number',
            ...getVerifyEtReceiverSettingKeys(mapping.bank)
        ]));
        console.info(
            `[PAYMENT VERIFY] COREPAY receiver check request_id=${pendingRequest.id} row.agent_id=${pendingRequest.agent_id || 'missing'} agent_account_match=${agentAccountMatch} deposit_settings_match=${depositSettingsMatch} env_receiver_match=${envReceiverMatch} deposit_settings_keys=${receiverSettingKeys.join(',')} env_checked=${environmentNames.join(',') || 'none'} verified_receiver=${maskVerifyEtReceiver(receiverAccount)} configured_receiver_count=${configuredReceivers.length + environmentReceivers.length}`
        );
        if (pendingRequest.agent_id) return agentAccountMatch;
        if (depositSettingsMatch || envReceiverMatch) return true;
        if (configuredReceivers.length || environmentReceivers.length) return false;
        return null;
    }

    const expectedReceivers = mapping.source_type === 'manual' || mapping.source_type === 'merchant'
        ? await getVerifyEtManualReceiverAccounts(mapping.bank)
        : [normalizeVerifyEtContact(pendingRequest.recipient_account)].filter(Boolean);
    if (!expectedReceivers.length) return null;
    return expectedReceivers.some(account =>
        normalizeVerifyEtContact(account) === receiverAccount
    );
}

function isVerifyEtReceiptUrl(value) {
    return /^https?:\/\/\S+$/i.test(String(value || '').trim());
}

function isCbeReceiptUrl(value) {
    return /^https?:\/\/(?:mbreciept|apps)\.cbe\.com\.et(?:\/|$)/i.test(
        String(value || '').trim()
    );
}

async function setVerifyEtRequestState(mapping, status, result, verified = false) {
    if (!mapping.id) return;
    const corepayGuard = mapping.source_type === 'corepay'
        ? `AND lower(status) = ANY($5::text[])`
        : '';
    const params = [mapping.id, status, verified, JSON.stringify(result)];
    if (mapping.source_type === 'corepay') {
        params.push([...VERIFY_ET_ACTIVE_REQUEST_STATUSES, 'processing']);
    }
    await pool.query(
        `UPDATE payment_verification_verify_et_requests
         SET status = $2::text, verified = $3::boolean, raw_result = $4::jsonb,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::bigint ${corepayGuard}`,
        params
    );
}

function getExplicitVerifyEtDepositFailure(normalized) {
    const status = String(normalized?.status || '').trim().toLowerCase();
    const activeStatuses = new Set([
        'pending', 'verifying', 'submitted', 'unknown', 'not_verified',
        'queued', 'running', 'processing'
    ]);
    if (activeStatuses.has(status)) return null;

    const reasons = {
        not_found: 'Verify.ET could not find this transaction; the deposit was rejected.',
        'not found': 'Verify.ET could not find this transaction; the deposit was rejected.',
        'not-found': 'Verify.ET could not find this transaction; the deposit was rejected.',
        notfound: 'Verify.ET could not find this transaction; the deposit was rejected.',
        failed: 'Verify.ET verification failed; the deposit was rejected.',
        failure: 'Verify.ET verification failed; the deposit was rejected.',
        invalid: 'Verify.ET returned an invalid verification result; the deposit was rejected.',
        rejected: 'Verify.ET explicitly rejected this transaction; the deposit was rejected.',
        duplicate: 'Verify.ET reported that this transaction is a duplicate; the deposit was rejected.',
        amount_mismatch: 'The Verify.ET payment amount did not match; the deposit was rejected.',
        receiver_mismatch: 'The Verify.ET payment was sent to a different receiver; the deposit was rejected.',
        receiver_account_mismatch: 'The Verify.ET payment was sent to a different receiver account; the deposit was rejected.',
        candidate_account_mismatch: 'The Verify.ET receiver candidate does not match the configured deposit receiver; the deposit was rejected.',
        receiver_missing: 'Verify.ET found no matching receiver account; the deposit was rejected.'
    };
    if (reasons[status]) return reasons[status];
    if (normalized?.verified === false) {
        return 'Verify.ET explicitly reported no verified payment match; the deposit was rejected.';
    }
    return null;
}

async function rejectVerifyEtDepositByPolicy(mapping, reason) {
    const requestTable = {
        manual: 'requests',
        corepay: 'corepay_requests'
    }[mapping?.source_type];
    if (!requestTable) return false;

    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const requestResult = await client.query(
            `SELECT id, type, status
             FROM ${requestTable}
             WHERE id = $1::bigint
             FOR UPDATE`,
            [mapping.source_request_id]
        );
        const request = requestResult.rows[0];
        const allowedStatuses = mapping.source_type === 'manual'
            ? ['pending', 'manual_review'] : ['pending'];
        if (!request || String(request.type).toLowerCase() !== 'deposit' ||
            !allowedStatuses.includes(String(request.status).toLowerCase())) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return false;
        }
        const update = mapping.source_type === 'manual'
            ? await client.query(
                `UPDATE requests
                 SET status = 'rejected',
                     message = trim(COALESCE(message, '') ||
                         E'\\nVerify.ET rejected: ' || $2::text),
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint
                   AND status IN ('pending', 'manual_review')
                 RETURNING id`,
                [mapping.source_request_id, reason]
            )
            : await client.query(
                `UPDATE corepay_requests
                 SET status = 'rejected',
                     agent_message = trim(COALESCE(agent_message, '') ||
                         E'\\nVerify.ET rejected: ' || $2::text),
                     reviewed_by = 'Verify.ET',
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint
                   AND status IN ('pending', 'manual_review')
                 RETURNING id`,
                [mapping.source_request_id, reason]
            );
        await client.query('COMMIT');
        transactionStarted = false;
        return update.rowCount === 1;
    } catch (error) {
        if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

async function processVerifyEtCompleted(mapping, result) {
    if (!mapping) {
        return { processed: false, reason: 'missing_mapping' };
    }
    const normalized = normalizeVerifyEtPayload(result);
    const storedStatus = String(mapping.status || '').trim().toLowerCase();
    const verifiedWebhookRetry = result?.isVerifyEtWebhook === true &&
        normalized.verified && !normalized.isFailure && normalized.currency === 'ETB' &&
        normalized.amountCents === Number(mapping.amount_cents);
    const verifiedApiRecheck = result?.isVerifyEtApiRecheck === true &&
        normalized.verified && !normalized.isFailure && normalized.currency === 'ETB' &&
        normalized.amountCents === Number(mapping.amount_cents) &&
        VERIFY_ET_API_RECHECKABLE_MAPPING_STATUSES.has(storedStatus);
    const lockedWebhookStatuses = new Set([
        'matched', 'approved', 'duplicate', 'request_closed', 'rejected', 'locked'
    ]);
    if (mapping.source_type === 'corepay' &&
        VERIFY_ET_FINAL_REQUEST_STATUSES.has(storedStatus) &&
        (!(verifiedWebhookRetry || verifiedApiRecheck) ||
            lockedWebhookStatuses.has(storedStatus))) {
        return {
            processed: false,
            reason: storedStatus === 'matched' ? 'already_processed' : storedStatus,
            terminal: true
        };
    }
    const processingAgeMs = Date.now() - (Date.parse(mapping.updated_at || '') || Date.now());
    if (mapping.source_type === 'corepay' && storedStatus === 'processing' &&
        processingAgeMs < 2 * 60 * 1000) {
        return { processed: false, reason: 'already_processing', retryable: true };
    }
    const confirmedStatus = ['success', 'successful', 'completed', 'succeeded', 'verified', 'paid', 'confirmed'];
    const receiptUrlIdentity = mapping.receipt_url_identity ||
        (isVerifyEtReceiptUrl(mapping.transaction_id) ? mapping.transaction_id : '');
    const cbeReceiptToFtMatch = ['corepay', 'manual'].includes(mapping.source_type) &&
        mapping.bank === 'cbe' &&
        verifyEtBankFromProvider(normalized.provider) === 'cbe' &&
        isCbeReceiptUrl(receiptUrlIdentity) &&
        /^FT[A-Z0-9]{6,}$/i.test(normalized.transactionId);
    const requiresCbeCanonicalId = ['corepay', 'manual'].includes(mapping.source_type) &&
        mapping.bank === 'cbe' &&
        isCbeReceiptUrl(receiptUrlIdentity);
    const transactionId = normalized.transactionId ||
        (confirmedStatus.includes(normalized.status) && !requiresCbeCanonicalId
            ? String(mapping.transaction_id || '').trim() : '');
    if (receiptUrlIdentity && normalized.transactionId) {
        mapping = {
            ...mapping,
            transaction_id: normalized.transactionId,
            receipt_url_identity: receiptUrlIdentity
        };
    } else if (receiptUrlIdentity) {
        mapping = { ...mapping, receipt_url_identity: receiptUrlIdentity };
    }
    if (!transactionId) {
        const status = String(normalized.status || normalized.eventType || '').trim().toLowerCase();
        const terminalStatus = [
            'not_found', 'failed', 'failure', 'expired', 'cancelled',
            'rejected', 'unsupported',
            ...(['manual', 'corepay'].includes(mapping.source_type)
                ? ['invalid', 'duplicate'] : [])
        ];
        const explicitFailureReason = getExplicitVerifyEtDepositFailure({
            status,
            verified: normalized?.verified
        });
        const policyRejected = ['manual', 'corepay'].includes(mapping.source_type) &&
            Boolean(explicitFailureReason);
        const rejectionApplied = policyRejected
            ? await rejectVerifyEtDepositByPolicy(mapping, explicitFailureReason) : false;
        const cbeReferenceInvalid = requiresCbeCanonicalId &&
            confirmedStatus.includes(status);
        const storedStatus = policyRejected
            ? rejectionApplied
                ? status === 'duplicate' ? 'duplicate' : 'rejected'
                : 'request_closed'
            : cbeReferenceInvalid ? 'reference_mismatch'
            : ['unknown', 'submitted', 'pending', 'queued', 'running', 'processing'].includes(status)
                ? 'verifying'
                : terminalStatus.includes(status) ? status : 'pending';
        await setVerifyEtRequestState(mapping, storedStatus, result);
        return {
            processed: false,
            reason: policyRejected ? rejectionApplied ? storedStatus : 'request_closed'
                : cbeReferenceInvalid ? 'reference_mismatch' : 'missing_transaction_reference',
            retryable: !policyRejected && !cbeReferenceInvalid && !terminalStatus.includes(status),
            terminal: policyRejected || cbeReferenceInvalid || terminalStatus.includes(status),
            ...(rejectionApplied ? { deposit_status: 'rejected' } : {})
        };
    }
    const verified = normalized.verified;
    const amount = normalized.amountCents / 100;
    const receiptUrlReferenceAllowed = Boolean(mapping.receipt_url_identity) &&
        (!['corepay', 'manual'].includes(mapping.source_type) || mapping.bank !== 'cbe' ||
            cbeReceiptToFtMatch);
    if (!receiptUrlReferenceAllowed &&
        normalizeReference(transactionId) !== normalizeReference(mapping.transaction_id) &&
        mapping.match_method !== 'amount_reference_fallback') {
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'reference_mismatch', result);
        }
        await logAudit('manual_review', {
            transaction_id: transactionId,
            amount,
            provider: normalized.provider || mapping.bank
        }, `Verify.ET transaction reference mismatch: expected ${mapping.transaction_id}.`);
        return { processed: false, reason: 'reference_mismatch' };
    }
    const explicitFailureReason = getExplicitVerifyEtDepositFailure(normalized);
    const explicitPolicyRejection = ['manual', 'corepay'].includes(mapping.source_type) &&
        Boolean(explicitFailureReason);
    if (normalized.isFailure || !verified || explicitPolicyRejection) {
        const retryable = ['not found', 'not-found', 'notfound', 'pending',
            'processing', 'queued', ''].includes(normalized.status);
        const terminal = ['not_found', 'failed', 'failure', 'expired', 'cancelled', 'rejected',
            'unsupported'].includes(normalized.status) || explicitPolicyRejection;
        const policyRejected = ['manual', 'corepay'].includes(mapping.source_type) &&
            Boolean(explicitFailureReason);
        const rejectionApplied = policyRejected
            ? await rejectVerifyEtDepositByPolicy(mapping, explicitFailureReason) : false;
        const resultStatus = policyRejected
            ? rejectionApplied
                ? normalized.status === 'duplicate' ? 'duplicate' : 'rejected'
                : 'request_closed'
            : retryable ? 'pending' : terminal ? normalized.status : 'not_verified';
        await setVerifyEtRequestState(
            mapping,
            resultStatus,
            result
        );
        await logAudit(rejectionApplied ? 'rejected' : 'manual_review', {
            transaction_id: mapping.transaction_id,
            amount: mapping.amount_cents / 100,
            provider: mapping.bank
        }, rejectionApplied
            ? explicitFailureReason
            : `Verify.ET verification ${normalized.status || normalized.eventType || 'not verified'}; deposit kept pending.`);
        return {
            processed: false,
            reason: policyRejected
                ? rejectionApplied ? resultStatus : 'request_closed'
                : normalized.isFailure ? normalized.status || 'failed' : 'not_verified',
            retryable: policyRejected ? false : retryable,
            terminal: policyRejected || terminal,
            ...(rejectionApplied ? { deposit_status: 'rejected' } : {})
        };
    }
    if (normalized.currency !== 'ETB') {
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'currency_mismatch', result);
        }
        await logAudit('manual_review', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, `Verify.ET returned currency ${normalized.currency}; deposit kept pending.`);
        return { processed: false, reason: 'currency_mismatch' };
    }
    if (!Number.isSafeInteger(normalized.amountCents) || normalized.amountCents <= 0) {
        await setVerifyEtRequestState(mapping, 'amount_missing', result);
        await logAudit('manual_review', {
            transaction_id: mapping.transaction_id,
            provider: mapping.bank
        }, 'Verify.ET verification response has no valid ETB amount; deposit kept pending.');
        return { processed: false, reason: 'amount_missing' };
    }
    if (normalized.amountCents !== Number(mapping.amount_cents)) {
        const rejectionReason = 'The Verify.ET payment amount did not match; the deposit was rejected.';
        const rejectionApplied = ['manual', 'corepay'].includes(mapping.source_type)
            ? await rejectVerifyEtDepositByPolicy(mapping, rejectionReason) : false;
        await setVerifyEtRequestState(
            mapping,
            rejectionApplied ? 'rejected' : 'amount_mismatch',
            result
        );
        await logAudit(rejectionApplied ? 'rejected' : 'manual_review', {
            transaction_id: mapping.transaction_id,
            amount: mapping.amount_cents / 100,
            provider: mapping.bank
        }, rejectionApplied
            ? rejectionReason
            : `Verify.ET amount mismatch: returned ${amount.toFixed(2)} ETB.`);
        return {
            processed: false,
            reason: rejectionApplied ? 'rejected' : 'amount_mismatch',
            terminal: true,
            ...(rejectionApplied ? { deposit_status: 'rejected' } : {})
        };
    }
    if (mapping.status === 'matched') {
        await rejectVerifyEtPendingDuplicate(
            mapping,
            'duplicate_request_repeated'
        );
        await logAudit('duplicate', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, 'Verify.ET duplicate completion ignored; no additional credit applied.');
        return { processed: false, reason: 'already_processed' };
    }
    if (['manual', 'corepay'].includes(mapping.source_type) &&
        result.isVerifyEtWebhook !== true) {
        const pending = await findPendingRequest({
            transactionId: mapping.transaction_id,
            amountCents: mapping.amount_cents,
            sourceTypes: ['manual', 'corepay']
        });
        const eventUserId = String(result.webhookUserId || '').trim();
        const repeatedCandidates = pending.candidates.filter(candidate => {
            const row = candidate.row;
            const storedReference = cleanVerifyEtTransactionNumber(row.transaction_id) ||
                cleanVerifyEtTransactionNumber(row.message) ||
                cleanVerifyEtTransactionNumber(row.description);
            return ['manual', 'corepay'].includes(candidate.table) &&
                (!eventUserId || String(
                    candidate.table === 'corepay' ? row.user_id || row.agent_id : row.user_id
                ) === eventUserId) &&
                storedReference &&
                normalizeReference(storedReference) === normalizeReference(mapping.transaction_id);
        });
        if (repeatedCandidates.length > 1) {
            const newestRepeated = repeatedCandidates.slice().sort((left, right) => {
                const leftCreated = Date.parse(left.row.created_at || '') || 0;
                const rightCreated = Date.parse(right.row.created_at || '') || 0;
                return rightCreated - leftCreated || Number(right.row.id) - Number(left.row.id);
            })[0];
            await rejectVerifyEtPendingDuplicate({
                transaction_id: mapping.transaction_id,
                amount_cents: mapping.amount_cents,
                bank: mapping.bank,
                source_type: newestRepeated.table,
                source_request_id: Number(newestRepeated.row.id)
            }, 'duplicate_receipt_repeated');
            if (mapping.source_type === 'corepay') {
                await setVerifyEtRequestState(mapping, 'duplicate', result);
            }
            await logAudit('manual_review', {
                transaction_id: mapping.transaction_id,
                amount: mapping.amount_cents / 100,
                provider: mapping.bank
            }, `Verify.ET receipt ${mapping.transaction_id} appears in multiple pending deposits; newest repeated request #${newestRepeated.row.id} was rejected and no deposit was auto-approved.`);
            return { processed: false, reason: 'duplicate_receipt_repeated' };
        }
    }
    const requestTables = {
        manual: 'requests',
        corepay: 'corepay_requests',
        agent_wallet: 'agent_wallet_requests',
        merchant: 'merchant_wallet_requests'
    };
    const requestTable = requestTables[mapping.source_type];
    if (!requestTable) {
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'manual_review', result);
        }
        await logAudit('manual_review', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, `Verify.ET unsupported deposit request type ${mapping.source_type}; deposit kept pending.`);
        return { processed: false, reason: 'unsupported_request_type' };
    }
    const pendingColumns = mapping.source_type === 'manual'
        ? 'id, user_id, amount, status, type, transaction_id, message, description'
        : mapping.source_type === 'agent_wallet'
            ? 'id, agent_id, amount, status, type, transaction_id, recipient_account'
            : mapping.source_type === 'merchant'
                ? 'id, agent_id, amount, status, type'
                : 'id, user_id, agent_id, amount, status, type, method, bank_name, transaction_id, recipient_account, account_number, payment_message, (receipt_data IS NOT NULL) AS has_receipt';
    const pendingRequestResult = await pool.query(
        `SELECT ${pendingColumns} FROM ${requestTable} WHERE id = $1::bigint`,
        [mapping.source_request_id]
    );
    const pendingRequest = pendingRequestResult.rows[0];
    const requestStatus = String(pendingRequest?.status || '').toLowerCase();
    const requestCanAutoApprove = ['manual', 'corepay'].includes(mapping.source_type)
        ? ['pending', 'manual_review'].includes(requestStatus)
        : requestStatus === 'pending';
    if (!pendingRequest || !requestCanAutoApprove ||
        String(pendingRequest.type).toLowerCase() !== 'deposit') {
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'request_closed', result);
        }
        await logAudit('duplicate', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, `Verify.ET deposit request #${mapping.source_request_id} is no longer pending; no credit applied.`);
        return { processed: false, reason: 'request_already_reviewed' };
    }
    const requestOwnerId = mapping.source_type === 'agent_wallet'
        ? pendingRequest.agent_id
        : pendingRequest.user_id;
    const webhookUserId = String(result.webhookUserId || '').trim();
    if (webhookUserId && webhookUserId !== String(requestOwnerId)) {
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'user_mismatch', result);
        }
        await logAudit('manual_review', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, `Verify.ET webhook user ${webhookUserId} does not match pending ${mapping.source_type} request #${mapping.source_request_id} owner ${requestOwnerId}; deposit kept pending.`);
        return { processed: false, reason: 'user_mismatch' };
    }
    const requestTransactionId = cleanVerifyEtTransactionNumber(pendingRequest.transaction_id) ||
        (mapping.source_type === 'manual'
            ? cleanVerifyEtTransactionNumber(pendingRequest.message) ||
                cleanVerifyEtTransactionNumber(pendingRequest.description)
            : '');
    const requestCbeReceiptUrl = mapping.source_type === 'manual'
        ? getCbeReceiptUrl(
            pendingRequest.transaction_id, pendingRequest.message, pendingRequest.description
        )
        : getCbeReceiptUrl(pendingRequest.transaction_id);
    const cbeRequestAliasMatches = cbeReceiptToFtMatch && requestCbeReceiptUrl &&
        normalizeReference(requestCbeReceiptUrl) ===
            normalizeReference(mapping.receipt_url_identity);
    if (mapping.source_type === 'corepay' && !requestTransactionId &&
        pendingRequest.has_receipt === true) {
        mapping = { ...mapping, receipt_image_identity: true };
    }
    const requestReferenceMatches = requestTransactionId &&
        normalizeReference(requestTransactionId) === normalizeReference(mapping.transaction_id);
    if (!['recent_pending_fallback', 'amount_reference_fallback'].includes(mapping.match_method) &&
        !requestReferenceMatches &&
        !cbeRequestAliasMatches &&
        !(mapping.source_type === 'corepay' &&
            (mapping.receipt_url_identity || mapping.receipt_image_identity))) {
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'reference_mismatch', result);
        }
        await logAudit('manual_review', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, `Verify.ET pending request #${mapping.source_request_id} transaction reference missing or mismatched; deposit kept pending.`);
        return { processed: false, reason: 'request_reference_mismatch' };
    }
    if (Math.round(Number(pendingRequest.amount) * 100) !== Number(mapping.amount_cents)) {
        const rejectionReason = 'The verified payment amount does not match the requested deposit; the deposit was rejected.';
        const rejectionApplied = ['manual', 'corepay'].includes(mapping.source_type)
            ? await rejectVerifyEtDepositByPolicy(mapping, rejectionReason) : false;
        await setVerifyEtRequestState(
            mapping,
            rejectionApplied ? 'rejected' : 'amount_mismatch',
            result
        );
        await logAudit(rejectionApplied ? 'rejected' : 'manual_review', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, rejectionApplied
            ? rejectionReason
            : `Verify.ET pending request #${mapping.source_request_id} amount mismatch: request is ${Number(pendingRequest.amount).toFixed(2)} ETB, verified transaction is ${amount.toFixed(2)} ETB.`);
        return {
            processed: false,
            reason: rejectionApplied ? 'rejected' : 'request_amount_mismatch',
            terminal: true,
            ...(rejectionApplied ? { deposit_status: 'rejected' } : {})
        };
    }
    const receiverMatches = await verifyEtReceiverMatches(
        mapping,
        pendingRequest,
        normalized.receiverAccount,
        result
    );
    if (receiverMatches !== true) {
        const receiverStatus = receiverMatches === null
            ? 'receiver_missing' : 'receiver_account_mismatch';
        const rejectionReason = receiverMatches === null
            ? 'Verify.ET could not confirm the receiving account; the deposit was rejected.'
            : 'The Verify.ET receiver account does not match the configured deposit receiver; the deposit was rejected.';
        const rejectionApplied = ['manual', 'corepay'].includes(mapping.source_type)
            ? await rejectVerifyEtDepositByPolicy(mapping, rejectionReason) : false;
        await setVerifyEtRequestState(
            mapping,
            rejectionApplied ? 'rejected' : receiverStatus,
            result
        );
        await logAudit(rejectionApplied ? 'rejected' : 'manual_review', {
            transaction_id: mapping.transaction_id,
            amount,
            provider: mapping.bank
        }, rejectionApplied
            ? rejectionReason
            : `Verify.ET receiver account ${receiverMatches === null ? 'was missing or could not be verified' : 'did not match a configured deposit receiver'}.`);
        return {
            processed: false,
            reason: rejectionApplied ? 'rejected' : receiverStatus,
            retryable: false,
            terminal: true,
            ...(rejectionApplied ? { deposit_status: 'rejected' } : {})
        };
    }
    if (await isVerifyEtReceiptAlreadyApproved(mapping.transaction_id) ||
        (mapping.receipt_url_identity &&
            await isVerifyEtReceiptAlreadyApproved(mapping.receipt_url_identity)) ||
        (mapping.webhook_transaction_id &&
            await isVerifyEtReceiptAlreadyApproved(mapping.webhook_transaction_id))) {
        await rejectVerifyEtPendingDuplicate(mapping, 'duplicate_receipt_repeated');
        if (mapping.source_type === 'corepay') {
            await setVerifyEtRequestState(mapping, 'duplicate', result);
        }
        return { processed: false, reason: 'duplicate' };
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const normalizedReceipt = normalizeReference(mapping.transaction_id);
        await client.query(
            'SELECT pg_advisory_xact_lock(hashtext($1::text))',
            [`verify-et-receipt:${normalizedReceipt}`]
        );
        if (mapping.receipt_url_identity) {
            await lockVerifyEtReceipt(client, mapping.receipt_url_identity);
        }
        if (await isVerifyEtReceiptAlreadyApproved(mapping.transaction_id, client)) {
            await client.query('ROLLBACK');
            await rejectVerifyEtPendingDuplicate(mapping, 'duplicate_receipt_repeated');
            return { processed: false, reason: 'duplicate', terminal: true };
        }
        if (mapping.receipt_url_identity &&
            await isVerifyEtReceiptAlreadyApproved(mapping.receipt_url_identity, client)) {
            await client.query('ROLLBACK');
            await rejectVerifyEtPendingDuplicate(mapping, 'duplicate_receipt_repeated');
            return { processed: false, reason: 'duplicate', terminal: true };
        }
        if (mapping.source_type === 'manual') {
            const eventInsert = await client.query(`
                INSERT INTO payment_verification_events
                    (transaction_id, amount_cents, currency, provider, payer_phone,
                     raw_message, status, request_type, request_id, matched_at)
                VALUES ($1,$2,'ETB',$3,$4,$5,'matched',$6,$7,CURRENT_TIMESTAMP)
                ON CONFLICT (transaction_id) DO UPDATE SET
                    provider = EXCLUDED.provider,
                    payer_phone = EXCLUDED.payer_phone,
                    raw_message = EXCLUDED.raw_message,
                    status = 'matched',
                    request_type = EXCLUDED.request_type,
                    request_id = EXCLUDED.request_id,
                    matched_at = CURRENT_TIMESTAMP
                WHERE payment_verification_events.status <> 'matched'
                  AND payment_verification_events.amount_cents = EXCLUDED.amount_cents
                  AND payment_verification_events.currency = 'ETB'
                  AND (payment_verification_events.request_id IS NULL OR
                       (payment_verification_events.request_type = EXCLUDED.request_type AND
                        payment_verification_events.request_id = EXCLUDED.request_id))
                RETURNING id
            `, [mapping.transaction_id, mapping.amount_cents, mapping.bank,
                String(mapping.sender_metadata?.phone || ''),
                JSON.stringify({
                    result,
                    senderMetadata: mapping.sender_metadata || {},
                    receiptUrl: mapping.receipt_url_identity || ''
                }).slice(0, 4000), mapping.source_type, mapping.source_request_id]);
            if (eventInsert.rowCount !== 1) {
                const conflictingEvent = await client.query(
                    `SELECT status, amount_cents, request_type, request_id
                     FROM payment_verification_events
                     WHERE transaction_id = $1::text
                     FOR UPDATE`,
                    [mapping.transaction_id]
                );
                const priorEvent = conflictingEvent.rows[0];
                await client.query('ROLLBACK');
                const amountMismatch = priorEvent &&
                    Number(priorEvent.amount_cents) !== Number(mapping.amount_cents);
                await logAudit(amountMismatch ? 'manual_review' : 'duplicate', {
                    transaction_id: mapping.transaction_id,
                    amount: mapping.amount_cents / 100,
                    provider: mapping.bank
                }, amountMismatch
                    ? `Verify.ET existing transaction evidence has amount ${Number(priorEvent.amount_cents) / 100} ETB, not ${Number(mapping.amount_cents) / 100} ETB; deposit kept pending.`
                    : priorEvent?.status === 'matched'
                        ? 'Verify.ET duplicate completion ignored inside manual transaction; no additional credit applied.'
                        : 'Verify.ET transaction is already associated with another deposit; this request kept pending.');
                return {
                    processed: false,
                    reason: amountMismatch ? 'amount_mismatch'
                        : priorEvent?.status === 'matched' ? 'duplicate' : 'transaction_already_associated'
                };
            }
            const requestResult = await client.query(
                `SELECT id, user_id, amount, status, type, COALESCE(transaction_id, '') AS transaction_id,
                        COALESCE(message, '') AS message, COALESCE(description, '') AS description
                 FROM requests WHERE id = $1::bigint FOR UPDATE`,
                [mapping.source_request_id]
            );
            const request = requestResult.rows[0];
            if (!request || !['pending', 'manual_review'].includes(
                String(request.status).toLowerCase()
            ) ||
                String(request.type).toLowerCase() !== 'deposit') {
                await client.query('ROLLBACK');
                await logAudit('duplicate', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, `Verify.ET manual deposit request #${mapping.source_request_id} is no longer pending; no credit applied.`);
                return { processed: false, reason: 'request_already_reviewed' };
            }
            const lockedTransactionId =
                cleanVerifyEtTransactionNumber(request.transaction_id) ||
                cleanVerifyEtTransactionNumber(request.message) ||
                cleanVerifyEtTransactionNumber(request.description);
            const lockedCbeReceiptUrl = getCbeReceiptUrl(
                request.transaction_id, request.message, request.description
            );
            const lockedCbeAliasMatches = cbeReceiptToFtMatch && lockedCbeReceiptUrl &&
                normalizeReference(lockedCbeReceiptUrl) ===
                    normalizeReference(mapping.receipt_url_identity);
            const lockedReferenceMatches = lockedTransactionId &&
                normalizeReference(lockedTransactionId) === normalizeReference(mapping.transaction_id);
            const requestReferenceMissingAllowed =
                mapping.match_method === 'verify_request_id' &&
                !lockedTransactionId && !lockedCbeReceiptUrl;
            if (!['recent_pending_fallback', 'amount_reference_fallback'].includes(mapping.match_method) &&
                !lockedReferenceMatches && !lockedCbeAliasMatches &&
                !requestReferenceMissingAllowed) {
                await client.query('ROLLBACK');
                await logAudit('manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, `Verify.ET manual deposit request #${mapping.source_request_id} reference changed to ${lockedTransactionId || 'empty'}; expected ${mapping.transaction_id}; deposit kept pending.`);
                return { processed: false, reason: 'request_reference_mismatch' };
            }
            if (Math.round(Number(request.amount) * 100) !== Number(mapping.amount_cents)) {
                await client.query('ROLLBACK');
                await logAudit('manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, `Verify.ET manual deposit request #${mapping.source_request_id} amount changed to ${Number(request.amount).toFixed(2)} ETB; verified amount is ${amount.toFixed(2)} ETB; deposit kept pending.`);
                return { processed: false, reason: 'request_amount_mismatch' };
            }
            const userResult = await client.query(
                'SELECT id, username, balance FROM users WHERE id = $1::bigint FOR UPDATE',
                [request.user_id]
            );
            const user = userResult.rows[0];
            if (!user) throw Object.assign(new Error('Deposit account no longer exists.'), { status: 404 });
            const oldBalance = Number(user.balance) || 0;
            const amountEtb = Number(mapping.amount_cents) / 100;
            const newBalance = Math.round((oldBalance + amountEtb) * 100) / 100;
            const approvedUpdate = await client.query(
                `UPDATE requests
                 SET status = 'approved',
                     message = CASE WHEN COALESCE(message, '') LIKE '%Verify.ET%' THEN message
                         ELSE trim(COALESCE(message, '') ||
                             E'\nVerified by Verify.ET\nTransaction: ' || $1::text ||
                             E'\nProvider: ' || $2::text ||
                             E'\nAmount: ' || $3::text || ' ETB') END,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $4::bigint
                   AND status IN ('pending', 'manual_review')`,
                [mapping.transaction_id, mapping.bank, amountEtb.toFixed(2), request.id]
            );
            if (approvedUpdate.rowCount !== 1) {
                await client.query('ROLLBACK');
                return {
                    processed: false,
                    reason: 'request_already_reviewed'
                };
            }
            await client.query(
                'UPDATE users SET balance = $1::double precision, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                [newBalance, user.id]
            );
            await client.query(`
                INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                VALUES ($1,$2,'deposit',$3,$4,$5,$6,$7,'completed',CURRENT_TIMESTAMP)
            `, [user.id, user.username || '', amountEtb, `verify-et:${mapping.bank}`,
                `verify-et:${mapping.transaction_id}`, oldBalance, newBalance]);
            await client.query(`
                INSERT INTO fund_operations
                    (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                VALUES ($1,'charge',$2,$3,'Verify.ET',$4,$5,CURRENT_TIMESTAMP)
            `, [user.id, amountEtb,
                `Deposit verified by Verify.ET (request #${request.id}, transaction ${mapping.transaction_id})`,
                oldBalance, newBalance]);
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }

    if (mapping.source_type === 'corepay') {
        if (mapping.id) {
            const verifiedRetryStatuses = verifiedWebhookRetry || verifiedApiRecheck
                ? Array.from(VERIFY_ET_FINAL_REQUEST_STATUSES).filter(status =>
                    !['matched', 'duplicate', 'request_closed', 'rejected'].includes(status)
                )
                : [];
            const claim = await pool.query(
                `UPDATE payment_verification_verify_et_requests
                 SET status = 'processing', updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint
                   AND (
                       lower(status) = ANY($2::text[])
                       OR lower(status) = ANY($3::text[])
                       OR (lower(status) = 'processing' AND
                           updated_at < CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                   )
                 RETURNING id`,
                [mapping.id, VERIFY_ET_ACTIVE_REQUEST_STATUSES, verifiedRetryStatuses]
            );
            if (claim.rowCount !== 1) {
                const current = await pool.query(
                    `SELECT status FROM payment_verification_verify_et_requests
                     WHERE id = $1::bigint`,
                    [mapping.id]
                );
                const currentStatus = String(current.rows[0]?.status || '').toLowerCase();
                const terminal = VERIFY_ET_FINAL_REQUEST_STATUSES.has(currentStatus);
                return {
                    processed: false,
                    reason: terminal ? currentStatus : 'already_processing',
                    terminal,
                    retryable: !terminal
                };
            }
            mapping = { ...mapping, status: 'processing' };
        }
        const corepayStore = require('./corepay-store');
        const corepayRequest = await pool.query(
            `SELECT r.agent_id, u.username, u.fullname
             FROM corepay_requests r
             LEFT JOIN users u ON u.id = r.agent_id
             WHERE r.id = $1::bigint`,
            [mapping.source_request_id]
        );
        const assigned = corepayRequest.rows[0];
        try {
            const reviewedRequest = await corepayStore.reviewRequest(
                mapping.source_request_id,
                assigned ? {
                    id: assigned.agent_id,
                    username: assigned.username,
                    fullname: assigned.fullname
                } : null,
                'accept',
                null,
                {
                    transactionId: mapping.transaction_id,
                    amountCents: Number(mapping.amount_cents),
                    provider: mapping.bank,
                    rawResult: result,
                    receiptUrl: mapping.receipt_url_identity || '',
                    senderMetadata: mapping.sender_metadata || {},
                    receiptImageVerified: mapping.receipt_image_identity === true
                }
            );
            if (String(reviewedRequest?.status || '').toLowerCase() !== 'accepted') {
                const rejected = String(reviewedRequest?.status || '').toLowerCase() === 'rejected';
                if (rejected) await setVerifyEtRequestState(mapping, 'duplicate', result);
                return {
                    processed: false,
                    reason: rejected ? 'duplicate' : 'request_not_approved',
                    terminal: rejected,
                    retryable: !rejected,
                    request: reviewedRequest || undefined
                };
            }
        } catch (error) {
            if (error.code === 'PAYMENT_VERIFICATION_DUPLICATE') {
                await setVerifyEtRequestState(mapping, 'duplicate', result);
                await logAudit('duplicate', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, 'Verify.ET transaction was already applied to another request; this deposit kept pending.');
                return { processed: false, reason: 'duplicate' };
            }
            if (error.code === 'PAYMENT_VERIFICATION_REFERENCE_MISMATCH') {
                await setVerifyEtRequestState(mapping, 'reference_mismatch', result);
                await logAudit('manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, 'Verify.ET pending COREPAY deposit reference changed; deposit kept pending.');
                return { processed: false, reason: 'request_reference_mismatch' };
            }
            if (error.code === 'PAYMENT_VERIFICATION_AMOUNT_MISMATCH') {
                await setVerifyEtRequestState(mapping, 'amount_mismatch', result);
                await logAudit('manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, `Verify.ET COREPAY deposit amount mismatch: ${error.message} Deposit kept pending.`);
                return { processed: false, reason: 'request_amount_mismatch' };
            }
            throw error;
        }
    } else if (mapping.source_type === 'agent_wallet') {
        const corepayStore = require('./corepay-store');
        try {
            await corepayStore.reviewAgentWalletRequest(
                mapping.source_request_id,
                { username: 'verify-et', fullname: 'Verify.ET' },
                'accept',
                `Verified by Verify.ET transaction ${mapping.transaction_id}`,
                { transactionId: mapping.transaction_id, amountCents: Number(mapping.amount_cents), provider: mapping.bank, rawResult: result }
            );
        } catch (error) {
            if (error.code === 'PAYMENT_VERIFICATION_DUPLICATE') {
                await logAudit('duplicate', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, 'Verify.ET transaction was already applied to another request; this deposit kept pending.');
                return { processed: false, reason: 'duplicate' };
            }
            if (error.code === 'PAYMENT_VERIFICATION_REFERENCE_MISMATCH') {
                await logAudit('manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, 'Verify.ET pending agent wallet deposit reference changed; deposit kept pending.');
                return { processed: false, reason: 'request_reference_mismatch' };
            }
            if (error.code === 'PAYMENT_VERIFICATION_AMOUNT_MISMATCH') {
                await logAudit('manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount,
                    provider: mapping.bank
                }, 'Verify.ET pending agent wallet deposit amount changed; deposit kept pending.');
                return { processed: false, reason: 'request_amount_mismatch' };
            }
            throw error;
        }
    } else if (mapping.source_type === 'merchant') {
        const corepayStore = require('./corepay-store');
        await corepayStore.reviewMerchantRequest(
            mapping.source_request_id,
            Number((await pool.query(
                'SELECT agent_id FROM merchant_wallet_requests WHERE id = $1::bigint',
                [mapping.source_request_id]
            )).rows[0]?.agent_id),
            'accept',
            'Verify.ET'
        );
    }

    if (['manual', 'corepay'].includes(mapping.source_type)) {
        console.info(
            `[PAYMENT VERIFY] AUTO-APPROVED source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${mapping.transaction_id} amount_etb=${(Number(mapping.amount_cents) / 100).toFixed(2)}`
        );
    }

    const corepayCompletionGuard = mapping.source_type === 'corepay'
        ? `AND lower(status) = 'processing'`
        : '';
    const completedMapping = await pool.query(`
        UPDATE payment_verification_verify_et_requests
        SET status = 'matched', verified = TRUE, raw_result = $1::jsonb,
            transaction_id = $3::text,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $2::bigint ${corepayCompletionGuard}
    `, [JSON.stringify(result), mapping.id, mapping.transaction_id]);
    if (mapping.source_type === 'corepay' && mapping.id &&
        completedMapping.rowCount !== 1) {
        console.error(
            `[PAYMENT VERIFY] COREPAY request #${mapping.source_request_id} was credited, but Verify.ET mapping #${mapping.id} could not be locked as matched.`
        );
    }
    await pool.query(`
        INSERT INTO payment_verification_events
            (transaction_id, amount_cents, currency, provider, raw_message, status,
             request_type, request_id, matched_at)
        VALUES ($1,$2,'ETB',$3,$4,'matched',$5,$6,CURRENT_TIMESTAMP)
        ON CONFLICT (transaction_id) DO UPDATE SET
            status = 'matched', request_type = EXCLUDED.request_type,
            request_id = EXCLUDED.request_id, matched_at = CURRENT_TIMESTAMP
    `, [mapping.transaction_id, mapping.amount_cents, mapping.bank,
        JSON.stringify(result).slice(0, 4000), mapping.source_type,
        mapping.source_request_id]);
    await logAudit('matched', {
        transaction_id: mapping.transaction_id,
        amount: mapping.amount_cents / 100,
        provider: mapping.bank
    }, `Verify.ET matched ${mapping.source_type} request #${mapping.source_request_id}.`);
    return { processed: true };
}

function getCoopayReceiptEvidence(input, extracted, smsText, transactionId) {
    const explicitReceiptUrl = String(
        input.receipt_url || input.receiptUrl || extracted.receiptUrl ||
        extractVerifyEtReceiptUrl(smsText) || ''
    ).trim();
    if (explicitReceiptUrl && isVerifyEtReceiptUrl(explicitReceiptUrl)) {
        return { receiptUrl: explicitReceiptUrl, verifiable: true };
    }

    const token = String(input.receiptToken || input.receipt_token || '').trim() ||
        String(smsText).match(/receipt\.ebirr\.com\/coopay\/([A-Z0-9_-]+)/i)?.[1] ||
        '';
    if (token) {
        return {
            receiptUrl: `https://receipt.ebirr.com/coopay/${encodeURIComponent(token)}`,
            verifiable: true
        };
    }

    const text = String(smsText || '').trim();
    const hasReference = Boolean(extracted.reference || cleanVerifyEtTransactionNumber(transactionId));
    const hasPaymentDetails = /\b(?:ETB|birr)\s*[\d,.]+|\b(?:credited|debited|received|sent|paid|transfer completed)\b/i
        .test(text);
    const hasReferenceLabel = /\b(?:ref(?:erence)?|transaction|receipt|id)\s*[:#-]/i.test(text);
    const verifiable = text.length >= 30 && hasReference && hasPaymentDetails &&
        hasReferenceLabel;
    return { receiptUrl: verifiable ? text : '', verifiable };
}

function buildVerifyEtPayload(input, transactionId, bank) {
    const isVerifyDeposit = ['corepay', 'manual'].includes(
        String(input.sourceType || '').toLowerCase()
    );
    const rawInput = String(isVerifyDeposit
        ? input.sms_text || input.sms || input.rawMessage || input.raw ||
            input.message || input.description || input.receipt || input.transactionId ||
            input.transaction_id || input.reference || ''
        : input.sms || input.rawMessage || input.message || input.description ||
            input.receipt || input.transactionId || input.transaction_id || input.reference || '').trim();
    const extracted = extractVerifyEtReference(rawInput);
    const reference = String(input.reference || input.transactionReference ||
        input.referenceNumber || extracted.reference || transactionId || '').trim();
    const smsText = String(isVerifyDeposit
        ? input.sms_text || input.sms || input.rawMessage || input.raw || input.message ||
            input.description || input.receipt || ''
        : input.sms || input.rawMessage || input.message || input.description ||
            input.receipt || '').trim();
    const account = normalizePhoneOrAccount(
        input.senderAccount || input.sender_account || input.payerAccount ||
        extracted.accountNumber ||
        (input.sourceType === 'corepay' ? '' :
            input.accountNumber || input.account_number || input.settlementAccount ||
            input.receiverAccount || input.recipientAccount || '')
    );
    const phone = normalizePhoneOrAccount(
        input.phone || input.phoneNumber || input.senderPhone ||
        (input.sourceType === 'corepay' ? input.sender_phone : '') ||
        input.payerPhone || input.mobile || extracted.phone || ''
    );
    const receiptUrl = String(
        input.receipt_url || input.receiptUrl || extracted.receiptUrl || ''
    ).trim();
    const body = { bank };

    if (bank === 'cbe') {
        const cbeReference = /(?:mbreciept\.cbe\.com\.et|https?:\/\/)/i.test(reference)
            ? reference
            : transactionId;
        body.referenceNumber = cbeReference;
        body.reference = cbeReference;
        const olderFt = /^(?:FT|FT\d)/i.test(transactionId) ||
            /\b(?:FT\d{6,}|FT[ :-])/i.test(smsText);
        if (olderFt && account) {
            if (/^\d{13}$/.test(account)) body.accountNumber = account;
            else if (account.length >= 8) body.accountSuffix = account.slice(-8);
        }
    } else if (bank === 'boa') {
        body.referenceNumber = transactionId;
        body.reference = reference || transactionId;
        if (account) {
            if (/^\d{8,16}$/.test(account)) body.accountNumber = account;
            else if (account.length >= 5) body.accountSuffix = account.slice(-5);
        }
    } else if (bank === 'telebirr' || bank === 'mpesa') {
        body.transactionNumber = transactionId;
        body.reference = reference || transactionId;
    } else if (bank === 'cbebirr') {
        body.receiptNumber = transactionId;
        body.reference = reference || transactionId;
        if (phone) {
            body.phone = phone;
            body.phoneNumber = phone;
        }
    } else if (['dashen', 'awash', 'siinqee', 'kaafiebirr'].includes(bank)) {
        body.referenceNumber = transactionId;
        body.reference = reference || transactionId;
        body.bank = bank;
        if (isVerifyDeposit && receiptUrl &&
            ['awash', 'siinqee', 'kaafiebirr'].includes(bank)) {
            body.receiptUrl = receiptUrl;
        }
        if (phone) body.phone = phone;
    } else if (bank === 'coopayebirr') {
        const transactionReference = cleanVerifyEtTransactionNumber(transactionId) || transactionId;
        body.referenceNumber = transactionReference;
        body.reference = transactionReference;
        const evidence = getCoopayReceiptEvidence(input, extracted, smsText, transactionId);
        if (evidence.receiptUrl) body.receiptUrl = evidence.receiptUrl;
        if (phone) body.phone = phone;
    }
    return body;
}

async function submitVerifyEtVerification(input) {
    await schemaReady;
    const isCorepay = String(input.sourceType || '') === 'corepay';
    const isManual = String(input.sourceType || '') === 'manual';
    const isVerifyDeposit = isCorepay || isManual;
    if (!isVerifyDeposit && !await isVerificationEnabled()) {
        return { success: true, skipped: true, message: 'Payment verification is disabled.' };
    }
    if (isVerifyDeposit) {
        input = await loadVerifyEtDepositSourceInput(input);
        if (!input) {
            return {
                success: true,
                skipped: true,
                terminal: true,
                reason: 'source_not_pending',
                message: 'Deposit is no longer awaiting verification.'
            };
        }
    }
    const providerHint = [
        input.bankName, input.bankCode, input.provider, input.method, input.bank,
        input.transactionId, input.transaction_id, input.reference, input.sms_text,
        input.sms, input.raw, input.rawMessage, input.message, input.description
    ].filter(Boolean).join(' ');
    let bank = isVerifyDeposit
        ? verifyEtBankForInput(input, providerHint)
        : verifyEtBankFromProvider(providerHint);
    if (/zemen/i.test(providerHint)) bank = 'zemen';
    let qrText = '';
    let extracted;
    let transactionId = '';
    if (isVerifyDeposit) {
        extracted = extractVerifyEtDepositInput(input, bank);
    } else {
        const rawTransactionCandidates = [
            input.transactionId, input.transaction_id, input.reference, input.transactionReference,
            input.receipt, input.sms, input.rawMessage, input.message, input.description
        ].filter(value => typeof value === 'string' && value.trim());
        const rawTransactionId = rawTransactionCandidates.find(value =>
            cleanVerifyEtTransactionNumber(value)
        ) || rawTransactionCandidates[0] || '';
        const extractedReference = extractVerifyEtReference(rawTransactionId);
        extracted = {
            transactionId: cleanVerifyEtTransactionNumber(rawTransactionId),
            reference: extractedReference.reference,
            receiptUrl: extractedReference.receiptUrl,
            source: 'existing_extraction'
        };
        transactionId = extracted.transactionId;
    }
    if (isVerifyDeposit && !extracted.transactionId && input.receiptData) {
        try {
            qrText = await extractVerifyEtReceiptImageText(input);
        } catch (error) {
            console.warn(
                `[PAYMENT VERIFY] COREPAY receipt QR extraction failed request_id=${Number(input.sourceRequestId) || 'unknown'}: ${error.message}`
            );
        }
        extracted = extractVerifyEtDepositInput(input, bank, qrText);
    }
    if (isVerifyDeposit && !extracted.transactionId) {
        await logAudit('manual_review', {
            transaction_id: '',
            amount: Math.round(Number(input.amount) * 100) / 100,
            provider: bank || input.bankName || input.provider
        }, 'missing_reference_or_receipt');
        return {
            success: false,
            skipped: true,
            terminal: true,
            reason: 'missing_reference_or_receipt',
            message: 'No transaction reference or receipt link could be extracted; request remains pending for manual review.'
        };
    }
    if (isVerifyDeposit) {
        input = {
            ...input,
            reference: input.reference || extracted.reference,
            receiptUrl: input.receiptUrl || extracted.receiptUrl
        };
    }
    if (!await isVerificationEnabled()) {
        return { success: true, skipped: true, message: 'Payment verification is disabled.' };
    }
    if (bank === 'zemen') {
        console.warn(
            `[PAYMENT VERIFY] Verify.ET direct verification unsupported=Zemen; PENDING for manual review; request_type=${String(input.sourceType || 'unknown')} request_id=${Number(input.sourceRequestId) || 'unknown'}`
        );
        await logAudit('manual_review', {
            transaction_id: extracted.transactionId,
            amount: Math.round(Number(input.amount) * 100) / 100,
            provider: 'zemen'
        }, 'Verify.ET Zemen direct verification is unsupported; deposit kept PENDING for manual review.');
        return { success: false, unsupported: true, message: 'Zemen is unsupported by Verify.ET direct verification; the deposit remains PENDING.' };
    }
    const { apiKey } = await getVerifyEtCredentials();
    if (!apiKey) {
        console.warn('[PAYMENT VERIFY] Verify.ET submission skipped: API key is not configured.');
        return { success: false, skipped: true, message: 'Verify.ET API key is not configured.' };
    }
    const rawTransactionId = String(
        input.transactionId || input.transaction_id || input.reference ||
        input.sms_text || input.sms || input.rawMessage || input.raw || ''
    );
    console.info(
        `[PAYMENT VERIFY] Verify.ET extraction source=${extracted.source} raw=${JSON.stringify(rawTransactionId.slice(0, 2000))} extracted_reference=${JSON.stringify(extracted.reference || '')} receipt_url=${JSON.stringify(extracted.receiptUrl || '')} qr_found=${Boolean(qrText)}`
    );
    if (isVerifyDeposit) transactionId = extracted.transactionId;
    const amountCents = Math.round(Number(input.amount) * 100);
    const senderMetadata = {
        ...(input.senderMetadata && typeof input.senderMetadata === 'object'
            ? input.senderMetadata : {}),
        ...extractVerifyEtSenderHints(input)
    };
    if ((!transactionId && !isVerifyDeposit) ||
        !Number.isFinite(amountCents) || amountCents <= 0 || !bank) {
        console.warn(
            `[PAYMENT VERIFY] Verify.ET submission skipped: ${!bank ? 'unsupported provider/bank' : 'invalid deposit amount'}; request_type=${String(input.sourceType || 'unknown')} request_id=${Number(input.sourceRequestId) || 'unknown'}.`
        );
        return {
            success: false,
            skipped: true,
            terminal: !bank,
            reason: !bank ? 'unsupported_bank' : !transactionId ? 'missing_reference' : 'invalid_amount',
            message: !bank
                ? 'Verify.ET does not support this bank; request remains pending for manual review.'
                : !transactionId ? 'Verify.ET needs a transaction reference.' :
                    'Verify.ET needs a valid positive deposit amount.'
        };
    }
    if (bank === 'coopayebirr') {
        const smsText = String(
            input.sms_text || input.sms || input.rawMessage || input.raw ||
            input.message || input.description || input.receipt || ''
        ).trim();
        const coopayEvidence = getCoopayReceiptEvidence(
            input, extracted, smsText, transactionId
        );
        if (!coopayEvidence.verifiable) {
            await logAudit('manual_review', {
                transaction_id: transactionId,
                amount: amountCents / 100,
                provider: bank
            }, 'COOPAYEBIRR verification requires a receipt URL, receipt token, or full payment SMS.');
            console.warn(
                `[PAYMENT VERIFY] COOPAYEBIRR request_id=${Number(input.sourceRequestId) || 'unknown'} lacks receipt evidence; deposit remains pending for manual review.`
            );
            return {
                success: false,
                skipped: true,
                terminal: true,
                reason: 'missing_coopay_receipt_evidence',
                message: 'COOPAYEBIRR requires a receipt URL, receipt token, or full payment SMS.'
            };
        }
        input = { ...input, receiptUrl: coopayEvidence.receiptUrl };
    }
    const body = buildVerifyEtPayload(input, transactionId, bank);
    const waitMs = bank === 'telebirr' ? 8000 : 5000;
    const idempotencyKey =
        `payment-${String(input.sourceType).slice(0, 30)}-${Number(input.sourceRequestId)}-${transactionId}`
            .slice(0, 255);
    const depositTables = {
        manual: 'requests',
        corepay: 'corepay_requests'
    };
    const depositTable = depositTables[String(input.sourceType)];
    if (depositTable) {
        await pool.query(
            `UPDATE ${depositTable}
             SET verify_idempotency_key = $2::text, updated_at = CURRENT_TIMESTAMP
             WHERE id = $1::bigint
               AND lower(status) IN ('pending', 'manual_review')`,
            [Number(input.sourceRequestId), idempotencyKey]
        );
    }
    const requestUrl = `https://verify.et/api/verify?waitMs=${waitMs}`;
    const requestBody = JSON.stringify(body);
    console.info(
        `[PAYMENT VERIFY] Verify.ET POST ${requestUrl} request status=sent bank=${bank} transaction_id=${transactionId} amount_cents=${amountCents} request_fields=${Object.keys(body).join(',')} x-api-key=[redacted] Idempotency-Key=${idempotencyKey}`
    );
    let response;
    try {
        response = await fetch(
            requestUrl,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey,
                    'Idempotency-Key': idempotencyKey
                },
                body: requestBody,
                signal: AbortSignal.timeout(45000)
            }
        );
    } catch (error) {
        console.error(
            `[PAYMENT VERIFY] Verify.ET POST ${requestUrl} response status=connection_error error=${error.message}`
        );
        await logAudit('error', {
            transaction_id: transactionId,
            amount: amountCents / 100,
            provider: bank
        }, `Verify.ET submission connection failed: ${error.message}`);
        return { success: false, message: 'Verify.ET is temporarily unavailable.' };
    }
    const rawResult = await response.json().catch(() => ({}));
    const result = mergeVerifyEtStatusPayload(rawResult);
    logUnknownVerifyEtResponse(result);
    if (bank === 'kaafiebirr') {
        logVerifyEtFullSuccessResponse(
            requestUrl,
            rawResult,
            response.status,
            extractVerifyEtRequestId(result)
        );
    }
    console.info(
        `[PAYMENT VERIFY] Verify.ET POST ${requestUrl} response status=${response.status} request_id=${String(result.requestId || 'none')} verification_status=${String(result.status || 'unknown')}`
    );
    const submittedOutcome = bank === 'kaafiebirr' &&
        hasVerifyEtSubmittedStatus(rawResult);
    const awaitingVerificationResult = submittedOutcome &&
        !normalizeVerifyEtPayload(result).receiverAccount;
    if (awaitingVerificationResult) {
        logKaafiebirrSubmittedWithoutReceiver(
            rawResult,
            response.status,
            extractVerifyEtRequestId(rawResult)
        );
    }
    if (response.status === 429) {
        await logAudit('manual_review', {
            transaction_id: transactionId,
            amount: amountCents / 100,
            provider: bank
        }, 'Verify.ET submission returned 429 rate limit; deposit kept pending.');
        return { success: false, queued: true, message: 'Verify.ET is rate-limited. The deposit remains pending for verification.' };
    }
    if (response.status === 402) {
        await logAudit('manual_review', {
            transaction_id: transactionId,
            amount: amountCents / 100,
            provider: bank
        }, 'Verify.ET submission returned 402 payment required; deposit kept pending.');
        return { success: false, queued: true, message: 'Verify.ET verification quota is unavailable. The deposit remains pending.' };
    }
    if (!response.ok && response.status !== 202) {
        await logAudit('error', {
            transaction_id: transactionId,
            amount: amountCents / 100,
            provider: bank
        }, `Verify.ET submission failed: ${result.message || response.status}`);
        return { success: false, message: result.message || `Verify.ET returned HTTP ${response.status}` };
    }
    const verifyRequestId = extractVerifyEtRequestId(result);
    if (!verifyRequestId) {
        if (awaitingVerificationResult) {
            const message = 'Verify.ET submitted this kaafiebirr payment without a receiver account or status request ID. The deposit remains pending while awaiting verification results.';
            await logAudit('awaiting_verification_result', {
                transaction_id: transactionId,
                amount: amountCents / 100,
                provider: bank
            }, message);
            return {
                success: false,
                skipped: true,
                terminal: true,
                reason: 'awaiting_verification_result',
                bank,
                status: 'submitted',
                message
            };
        }
        if (response.status === 202) {
            await logAudit('manual_review', {
                transaction_id: transactionId,
                amount: amountCents / 100,
                provider: bank
            }, 'Verify.ET returned 202 without a requestId; webhook or direct matching remains available.');
            return {
                success: true,
                queued: true,
                message: 'Payment queued by Verify.ET for verification; the deposit remains pending.'
            };
        }
        await logAudit('manual_review', {
            transaction_id: transactionId,
            amount: amountCents / 100,
            provider: bank
        }, `Verify.ET returned HTTP ${response.status} without a verification request ID; deposit kept pending.`);
        return { success: false, message: 'Verify.ET did not return a verification request ID.' };
    }
    const initialStatus = submittedOutcome ? 'submitted' : String(
        result.status || result.verification?.status ||
        result.processingStatus || result.verification?.processingStatus || ''
    ).trim().toLowerCase();
    const keepVerifying = submittedOutcome ||
        ['unknown', 'submitted', 'pending', 'queued', 'running', 'processing']
            .includes(initialStatus);
    const receiptUrl = [
        input.receipt_url, input.receiptUrl, extracted.receiptUrl, body.receiptUrl
    ].map(value => String(value || '').trim()).find(isVerifyEtReceiptUrl) || '';
    const receiptToken = String(
        input.receiptToken || input.receipt_token || ''
    ).trim() || (receiptUrl
        ? receiptUrl.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0]
            .split('/').filter(Boolean).pop() || ''
        : '');
    const receiptAlias = receiptUrl || receiptToken;
    await pool.query(`
        INSERT INTO payment_verification_verify_et_requests
            (verify_request_id, idempotency_key, receipt_url, sender_metadata,
             transaction_id, bank, amount_cents, source_type, source_request_id, status)
        VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (verify_request_id) DO UPDATE SET
            idempotency_key = EXCLUDED.idempotency_key,
            receipt_url = EXCLUDED.receipt_url,
            sender_metadata = CASE
                WHEN EXCLUDED.sender_metadata = '{}'::jsonb
                THEN payment_verification_verify_et_requests.sender_metadata
                ELSE EXCLUDED.sender_metadata
            END,
            transaction_id = EXCLUDED.transaction_id,
            bank = EXCLUDED.bank,
            amount_cents = EXCLUDED.amount_cents,
            source_type = EXCLUDED.source_type,
            source_request_id = EXCLUDED.source_request_id,
            status = CASE WHEN payment_verification_verify_et_requests.status = 'matched'
                THEN 'matched' ELSE EXCLUDED.status END,
            updated_at = CURRENT_TIMESTAMP
    `, [verifyRequestId, idempotencyKey, receiptAlias, JSON.stringify(senderMetadata),
        transactionId, bank, amountCents, String(input.sourceType), Number(input.sourceRequestId),
        keepVerifying ? 'verifying' : 'pending']);
    const sourceTables = {
        manual: 'requests',
        corepay: 'corepay_requests',
        agent_wallet: 'agent_wallet_requests'
    };
    const sourceTable = sourceTables[String(input.sourceType)];
    if (sourceTable) {
        if (depositTable) {
            await pool.query(
                `UPDATE ${sourceTable}
                 SET verify_request_id = $2::text,
                     verify_idempotency_key = $3::text,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint
                   AND lower(status) IN ('pending', 'manual_review')`,
                [Number(input.sourceRequestId), verifyRequestId, idempotencyKey]
            );
        } else {
            await pool.query(
                `UPDATE ${sourceTable}
                 SET verify_request_id = $2::text, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint AND lower(status) = 'pending'`,
                [Number(input.sourceRequestId), verifyRequestId]
            );
        }
    }
    await logAudit('submitted', {
        transaction_id: transactionId,
        amount: amountCents / 100,
        provider: bank
    }, `Verify.ET request ${verifyRequestId} submitted.`);
    if (awaitingVerificationResult) {
        await logAudit('awaiting_verification_result', {
            transaction_id: transactionId,
            amount: amountCents / 100,
            provider: bank
        }, `Verify.ET kaafiebirr request ${verifyRequestId} is submitted without receiver-account evidence; bounded status checks are scheduled and the deposit remains pending.`);
    }
    if (response.status === 200) {
        const mappingResult = await pool.query(
            `SELECT * FROM payment_verification_verify_et_requests
             WHERE verify_request_id = $1::text`,
            [verifyRequestId]
        );
        if (keepVerifying) {
            await logAudit('submitted', {
                transaction_id: transactionId,
                amount: amountCents / 100,
                provider: bank
            }, `Verify.ET request ${verifyRequestId} is ${initialStatus || 'verifying'}; retained for background status polling.`);
            return {
                success: true,
                queued: true,
                requestId: verifyRequestId,
                verifying: true,
                ...(awaitingVerificationResult ? {
                    awaitingVerificationResult: true,
                    bank
                } : {}),
                message: awaitingVerificationResult
                    ? 'Kaafiebirr verification is awaiting a receiver account result; the deposit remains pending.'
                    : 'Payment submitted to Verify.ET and retained for status polling.'
            };
        }
        return {
            success: true,
            requestId: verifyRequestId,
            ...(await processVerifyEtCompleted(mappingResult.rows[0], result))
        };
    }
    return {
        success: true,
        queued: true,
        requestId: verifyRequestId,
        status: initialStatus,
        ...(awaitingVerificationResult ? {
            awaitingVerificationResult: true,
            bank
        } : {}),
        message: awaitingVerificationResult
            ? 'Kaafiebirr verification is awaiting a receiver account result; the deposit remains pending.'
            : 'Payment sent to Verify.ET for verification.'
    };
}

const VERIFY_ET_JOB_TYPES = new Set(['manual', 'corepay', 'agent_wallet', 'merchant']);
const VERIFY_ET_POLL_INTERVAL_MS = 10000;
const VERIFY_ET_JOB_BATCH_SIZE = 5;
let verifyEtWorkerRunning = false;
let verifyEtLastSeedAt = 0;

async function queueVerifyEtVerification(input) {
    await schemaReady;
    const sourceType = String(input.sourceType || '');
    const sourceRequestId = Number(input.sourceRequestId);
    if (!VERIFY_ET_JOB_TYPES.has(sourceType) ||
        !Number.isSafeInteger(sourceRequestId) || sourceRequestId <= 0) {
        throw new Error('Verify.ET job requires a supported deposit source and request ID.');
    }
    const providerHint = [
        input.bankName, input.bankCode, input.provider, input.method, input.bank,
        input.transactionId, input.transaction_id, input.reference, input.sms_text,
        input.sms, input.raw, input.rawMessage, input.message, input.description
    ].filter(Boolean).join(' ');
    const bank = verifyEtBankForInput(input, providerHint);
    const payload = {
        ...input,
        senderMetadata: {
            ...(input.senderMetadata && typeof input.senderMetadata === 'object'
                ? input.senderMetadata : {}),
            ...extractVerifyEtSenderHints(input)
        }
    };
    await pool.query(`
        INSERT INTO payment_verification_verify_et_jobs
            (source_type, source_request_id, payload, status)
        VALUES ($1::text, $2::bigint, $3::jsonb, 'queued')
        ON CONFLICT (source_type, source_request_id) DO NOTHING
    `, [sourceType, sourceRequestId, JSON.stringify(payload)]);
    setImmediate(() => {
        runVerifyEtWorker().catch(error =>
            console.error('[PAYMENT VERIFY] Verify.ET worker failed:', error.message));
    });
}

async function seedRecentVerifyEtJobs() {
    const now = Date.now();
    if (now - verifyEtLastSeedAt < 5 * 60 * 1000) return;
    await pool.query(`
        WITH pending_deposits AS (
            SELECT 'manual'::text AS source_type, r.id AS source_request_id,
                   jsonb_build_object(
                       'sourceType', 'manual', 'sourceRequestId', r.id,
                       'transactionId', COALESCE(NULLIF(r.transaction_id, ''),
                           NULLIF(r.message, ''), r.description),
                       'provider', COALESCE(NULLIF(r.payment_provider, ''),
                           concat_ws(' ', r.message, r.description)),
                       'sms', r.message, 'rawMessage', r.message,
                       'description', r.description, 'amount', r.amount
                   ) AS payload
            FROM requests r
            WHERE lower(r.type) = 'deposit' AND lower(r.status) = 'pending'
              AND r.created_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
              AND r.created_at <= CURRENT_TIMESTAMP - INTERVAL '30 seconds'
              AND (COALESCE(r.transaction_id, '') <> '' OR COALESCE(r.message, '') <> '' OR
                   COALESCE(r.description, '') <> '' OR r.receipt_image IS NOT NULL)
            UNION ALL
            SELECT 'corepay', r.id,
                   jsonb_build_object(
                       'sourceType', 'corepay', 'sourceRequestId', r.id,
                       'transactionId', r.transaction_id, 'provider', r.method,
                       'method', r.method, 'bankName', COALESCE(r.bank_name, ''),
                       'settlementAccount', COALESCE(NULLIF(r.recipient_account, ''), r.account_number),
                       'accountNumber', r.account_number,
                       'sms', COALESCE(r.payment_message, ''),
                       'rawMessage', COALESCE(r.payment_message, ''),
                       'amount', r.amount
                   )
            FROM corepay_requests r
            WHERE lower(r.type) = 'deposit' AND lower(r.status) = 'pending'
              AND r.created_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
              AND r.created_at <= CURRENT_TIMESTAMP - INTERVAL '30 seconds'
              AND (COALESCE(r.transaction_id, '') <> '' OR r.receipt_data IS NOT NULL)
            UNION ALL
            SELECT 'agent_wallet', r.id,
                   jsonb_build_object(
                       'sourceType', 'agent_wallet', 'sourceRequestId', r.id,
                       'transactionId', r.transaction_id, 'provider', r.method,
                       'settlementAccount', r.recipient_account, 'amount', r.amount
                   )
            FROM agent_wallet_requests r
            WHERE lower(r.type) = 'deposit' AND lower(r.status) = 'pending'
              AND r.created_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'
              AND r.created_at <= CURRENT_TIMESTAMP - INTERVAL '30 seconds'
              AND COALESCE(r.transaction_id, '') <> ''
        )
        INSERT INTO payment_verification_verify_et_jobs
            (source_type, source_request_id, payload, status)
        SELECT source_type, source_request_id, payload, 'queued'
        FROM pending_deposits
        ON CONFLICT (source_type, source_request_id) DO NOTHING
    `);
    verifyEtLastSeedAt = now;
}

async function isVerifyEtSourcePending(sourceType, sourceRequestId) {
    const sourceTables = {
        manual: 'requests',
        corepay: 'corepay_requests',
        agent_wallet: 'agent_wallet_requests',
        merchant: 'merchant_wallet_requests'
    };
    const table = sourceTables[sourceType];
    if (!table) return false;
    const eligibleStatuses = ['manual', 'corepay'].includes(sourceType)
        ? ['pending', 'manual_review']
        : ['pending'];
    const result = await pool.query(
        `SELECT 1 FROM ${table}
         WHERE id = $1::bigint AND lower(type) = 'deposit'
           AND lower(status) = ANY($2::text[])`,
        [sourceRequestId, eligibleStatuses]
    );
    return result.rows.length > 0;
}

async function pollVerifyEtRequest(
    sourceType,
    sourceRequestId,
    { apiRecheck = false, attempt = 0 } = {}
) {
    await schemaReady;
    const mappingResult = await pool.query(
        `SELECT *
         FROM payment_verification_verify_et_requests
         WHERE source_type = $1::text
           AND source_request_id = $2::bigint
           AND (
               $3::boolean OR
               lower(status) IN ('pending', 'verifying', 'submitted', 'unknown', 'not_verified') OR
               ($4::boolean AND lower(status) = ANY($5::text[]))
           )
         ORDER BY updated_at DESC, id DESC
         LIMIT 1`,
        [
            sourceType,
            sourceRequestId,
            sourceType === 'corepay' && !apiRecheck,
            apiRecheck,
            Array.from(VERIFY_ET_API_RECHECKABLE_FAILURE_STATUSES)
        ]
    );
    const mapping = mappingResult.rows[0];
    if (!mapping) return null;
    const mappingStatus = String(mapping.status || '').trim().toLowerCase();
    if (apiRecheck &&
        !VERIFY_ET_API_RECHECKABLE_MAPPING_STATUSES.has(mappingStatus)) {
        return {
            success: false,
            skipped: true,
            terminal: true,
            reason: mappingStatus || 'verification_locked',
            message: `Verify.ET request is locked in state ${mappingStatus || 'unknown'}.`
        };
    }
    if (!apiRecheck && sourceType === 'corepay' &&
        VERIFY_ET_FINAL_REQUEST_STATUSES.has(mappingStatus)) {
        return {
            success: false,
            skipped: true,
            terminal: true,
            reason: mappingStatus,
            message: `Verify.ET request is locked in terminal state ${mappingStatus}.`
        };
    }
    const processingAgeMs = Date.now() -
        (Date.parse(mapping.updated_at || '') || Date.now());
    if (sourceType === 'corepay' && mappingStatus === 'processing' &&
        processingAgeMs < 2 * 60 * 1000) {
        return {
            success: true,
            queued: true,
            retryable: true,
            message: 'Verify.ET completion is already being processed.'
        };
    }
    if (sourceType === 'corepay' &&
        !VERIFY_ET_ACTIVE_REQUEST_STATUSES.includes(mappingStatus) &&
        !(mappingStatus === 'processing' && processingAgeMs >= 2 * 60 * 1000) &&
        !(apiRecheck &&
            VERIFY_ET_API_RECHECKABLE_FAILURE_STATUSES.has(mappingStatus))) {
        return {
            success: false,
            skipped: true,
            terminal: true,
            reason: 'verification_locked',
            message: `Verify.ET request is locked in state ${mappingStatus || 'unknown'}.`
        };
    }

    const { apiKey } = await getVerifyEtCredentials();
    if (!apiKey) return { success: false, skipped: true, message: 'Verify.ET API key is not configured.' };

    if (apiRecheck) {
        console.info(
            `[PAYMENT VERIFY] Verify.ET API re-check attempt=${attempt}/3 source_type=${sourceType} request_id=${sourceRequestId} verify_request_id=${mapping.verify_request_id || 'missing'} idempotency_key=${mapping.idempotency_key ? 'present' : 'missing'}`
        );
    }
    const statusUrl = `https://verify.et/api/verify/${encodeURIComponent(mapping.verify_request_id)}`;
    let response;
    try {
        response = await fetch(statusUrl, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'x-api-key': apiKey,
                ...(mapping.idempotency_key
                    ? { 'Idempotency-Key': mapping.idempotency_key }
                    : {})
            },
            signal: AbortSignal.timeout(45000)
        });
    } catch (error) {
        console.error(
            `[PAYMENT VERIFY] Verify.ET GET status request_id=${mapping.verify_request_id} response status=connection_error error=${error.message}`
        );
        return { success: false, queued: true, message: 'Verify.ET status polling is temporarily unavailable.' };
    }
    const rawResult = await response.json().catch(() => ({}));
    const result = mergeVerifyEtStatusPayload(rawResult);
    logUnknownVerifyEtResponse(result);
    const submittedOutcome = mapping.bank === 'kaafiebirr' &&
        hasVerifyEtSubmittedStatus(rawResult);
    const awaitingVerificationResult = submittedOutcome &&
        !normalizeVerifyEtPayload(result).receiverAccount;
    if (awaitingVerificationResult) {
        logKaafiebirrSubmittedWithoutReceiver(
            rawResult,
            response.status,
            mapping.verify_request_id
        );
    }
    const status = submittedOutcome ? 'submitted' : String(
        result.status || result.verificationStatus || result.verification_status ||
        result.processingStatus || result.verification?.processingStatus ||
        result.verification?.status || 'unknown'
    ).trim().toLowerCase();
    console.info(
        `[PAYMENT VERIFY] Verify.ET GET status request_id=${mapping.verify_request_id} http_status=${response.status} verification_status=${status}`
    );
    if (!response.ok) {
        if (response.status === 404) {
            return { success: false, queued: true, retryable: true, message: 'Verify.ET request is not available yet.' };
        }
        return { success: false, queued: true, retryable: true, message: `Verify.ET status returned HTTP ${response.status}.` };
    }
    const retryStatuses = new Set([
        'unknown', 'submitted', 'pending', 'queued', 'running', 'processing', 'not_verified'
    ]);
    if (retryStatuses.has(status)) {
        const pollStatusGuard = sourceType === 'corepay'
            ? `AND lower(status) = ANY($3::text[])`
            : '';
        const pollStatusParams = [JSON.stringify(result), mapping.id];
        if (sourceType === 'corepay') {
            pollStatusParams.push(VERIFY_ET_ACTIVE_REQUEST_STATUSES);
        }
        await pool.query(
            `UPDATE payment_verification_verify_et_requests
             SET status = 'verifying', verified = FALSE, raw_result = $1::jsonb,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $2::bigint ${pollStatusGuard}`,
            pollStatusParams
        );
        return {
            success: true,
            queued: true,
            verifying: true,
            requestId: mapping.verify_request_id,
            retryable: true,
            ...(awaitingVerificationResult ? {
                awaitingVerificationResult: true,
                bank: mapping.bank
            } : {}),
            message: awaitingVerificationResult
                ? 'Kaafiebirr verification is awaiting a receiver account result; the deposit remains pending.'
                : `Verify.ET verification is ${status}; waiting for completion.`
        };
    }
    const completionResult = apiRecheck
        ? { ...result, isVerifyEtApiRecheck: true }
        : result;
    return {
        success: true,
        requestId: mapping.verify_request_id,
        ...(await processVerifyEtCompleted(mapping, completionResult))
    };
}

function getVerifyEtApiRecheckOutcomeStatus(result) {
    return String(result?.reason || result?.status || '').trim().toLowerCase();
}

async function scheduleVerifyEtApiRecheck(job, result, isRecheck, currentAttempt) {
    const outcomeStatus = getVerifyEtApiRecheckOutcomeStatus(result);
    const failureOutcome = VERIFY_ET_API_RECHECKABLE_FAILURE_STATUSES.has(outcomeStatus);
    const storedPayload = typeof job.payload === 'string'
        ? JSON.parse(job.payload)
        : job.payload || {};
    const awaitingKaafiebirrResult = String(
        result?.bank || storedPayload.verifyEtBank || ''
    ).toLowerCase() === 'kaafiebirr' && (
        result?.awaitingVerificationResult === true ||
        storedPayload.verifyEtAwaitingResult === true &&
            result?.queued === true && result?.terminal !== true &&
            result?.processed !== true
    );
    const shouldRetry = (isRecheck
        ? failureOutcome || result?.retryable === true || result?.queued === true
        : failureOutcome) || awaitingKaafiebirrResult;
    if (!shouldRetry || !['manual', 'corepay'].includes(job.source_type)) return null;

    if (!await isVerifyEtSourcePending(job.source_type, job.source_request_id)) {
        await pool.query(`
            UPDATE payment_verification_verify_et_jobs
            SET status = 'completed', lease_until = NULL,
                last_error = '', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1::bigint
        `, [job.id]);
        return { stopped: true };
    }

    const mappingResult = await pool.query(
        `SELECT id, verify_request_id, idempotency_key, transaction_id,
                receipt_url, amount_cents, status, bank
         FROM payment_verification_verify_et_requests
         WHERE source_type = $1::text AND source_request_id = $2::bigint
         ORDER BY updated_at DESC, id DESC
         LIMIT 1`,
        [job.source_type, job.source_request_id]
    );
    const mapping = mappingResult.rows[0];
    if (!mapping) return isRecheck ? { stopped: true } : null;

    const mappingStatus = String(mapping.status || '').trim().toLowerCase();
    if (VERIFY_ET_LOCKED_MAPPING_STATUSES.has(mappingStatus)) {
        console.info(
            `[PAYMENT VERIFY] Verify.ET API re-check stopped source_type=${job.source_type} request_id=${job.source_request_id} mapping_status=${mappingStatus}.`
        );
        return { stopped: true };
    }
    const hasValidReference = Boolean(
        cleanVerifyEtTransactionNumber(mapping.transaction_id) ||
        isVerifyEtReceiptUrl(mapping.transaction_id) ||
        String(mapping.receipt_url || '').trim()
    );
    if (!VERIFY_ET_API_RECHECKABLE_MAPPING_STATUSES.has(mappingStatus) ||
        !String(mapping.verify_request_id || '').trim() ||
        !hasValidReference) {
        return isRecheck ? { stopped: true } : null;
    }

    const nextAttempt = isRecheck ? currentAttempt + 1 : 1;
    const retryDelays = mapping.bank === 'kaafiebirr' && awaitingKaafiebirrResult
        ? VERIFY_ET_KAAFIEBIRR_SUBMITTED_RECHECK_DELAY_SECONDS
        : VERIFY_ET_API_RECHECK_DELAY_SECONDS;
    if (nextAttempt > retryDelays.length) {
        if (mapping.bank === 'kaafiebirr' && awaitingKaafiebirrResult) {
            await pool.query(
                `UPDATE payment_verification_verify_et_requests
                 SET status = 'manual_review', verified = FALSE,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint
                   AND lower(status) = ANY($2::text[])`,
                [mapping.id, VERIFY_ET_ACTIVE_REQUEST_STATUSES]
            );
            await logAudit('awaiting_verification_result', {
                transaction_id: mapping.transaction_id,
                amount: Number(mapping.amount_cents) / 100,
                provider: mapping.bank
            }, 'Verify.ET kaafiebirr remained submitted without a receiver account after 3 bounded request-ID checks; the deposit remains pending for manual review.');
        }
        return { exhausted: true };
    }
    const delaySeconds = retryDelays[nextAttempt - 1];
    const payload = { ...storedPayload };
    payload.verifyEtApiRecheck = true;
    payload.verifyEtApiRecheckAttempt = nextAttempt;
    if (mapping.bank === 'kaafiebirr' && awaitingKaafiebirrResult) {
        payload.verifyEtAwaitingResult = true;
        payload.verifyEtBank = 'kaafiebirr';
    }
    await pool.query(`
        UPDATE payment_verification_verify_et_jobs
        SET status = 'queued',
            payload = $2::jsonb,
            next_attempt_at = CURRENT_TIMESTAMP + ($3::integer * INTERVAL '1 second'),
            lease_until = NULL,
            last_error = $4::text,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1::bigint
    `, [
        job.id,
        JSON.stringify(payload),
        delaySeconds,
        String(result?.message || outcomeStatus || 'Verify.ET result not final').slice(0, 1000)
    ]);
    console.info(
        `[PAYMENT VERIFY] Verify.ET API re-check scheduled source_type=${job.source_type} request_id=${job.source_request_id} attempt=${nextAttempt}/${retryDelays.length} delay_seconds=${delaySeconds} verify_request_id=${mapping.verify_request_id} idempotency_key=${mapping.idempotency_key ? 'present' : 'missing'}`
    );
    return { scheduled: true };
}

async function runVerifyEtJob(job) {
    const payload = typeof job.payload === 'string'
        ? JSON.parse(job.payload)
        : job.payload || {};
    const apiRecheck = payload.verifyEtApiRecheck === true;
    const recheckAttempt = Math.trunc(Number(payload.verifyEtApiRecheckAttempt) || 0);
    if (!await isVerifyEtSourcePending(job.source_type, job.source_request_id)) {
        await pool.query(`
            UPDATE payment_verification_verify_et_jobs
            SET status = 'completed', lease_until = NULL, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1::bigint
        `, [job.id]);
        return;
    }
    if (apiRecheck) {
        console.info(
            `[PAYMENT VERIFY] Verify.ET API re-check attempt=${recheckAttempt}/3 source_type=${job.source_type} request_id=${job.source_request_id}.`
        );
    }
    let result;
    try {
        if (apiRecheck) {
            const polled = await pollVerifyEtRequest(
                job.source_type,
                job.source_request_id,
                { apiRecheck: true, attempt: recheckAttempt }
            );
            result = polled || {
                success: false,
                skipped: true,
                terminal: true,
                reason: 'verification_locked'
            };
        } else {
            const polled = await pollVerifyEtRequest(
                job.source_type,
                job.source_request_id
            );
            result = polled || await submitVerifyEtVerification(payload);
        }
    } catch (error) {
        console.error(
            `[PAYMENT VERIFY] Verify.ET job failed source_type=${job.source_type} request_id=${job.source_request_id}: ${error.message}`
        );
        result = { success: false, message: error.message };
    }
    if (payload.verifyEtAwaitingResult === true &&
        result?.queued === true && result?.terminal !== true &&
        result?.processed !== true) {
        result = {
            ...result,
            awaitingVerificationResult: true,
            bank: 'kaafiebirr'
        };
    }
    const retrySchedule = await scheduleVerifyEtApiRecheck(
        job,
        result,
        apiRecheck,
        recheckAttempt
    );
    if (retrySchedule?.scheduled) return;
    if (retrySchedule?.stopped) {
        await pool.query(`
            UPDATE payment_verification_verify_et_jobs
            SET status = 'completed', lease_until = NULL,
                last_error = '', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1::bigint
        `, [job.id]);
        return;
    }
    if (retrySchedule?.exhausted) {
        const note = result?.awaitingVerificationResult === true
            ? `awaiting_verification_result: ${result.message || 'Verify.ET result is still pending.'}`
            : 'Verify.ET bounded API re-check attempts exhausted.';
        await pool.query(`
            UPDATE payment_verification_verify_et_jobs
            SET status = 'needs_review', lease_until = NULL,
                last_error = $2::text, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1::bigint
        `, [job.id, note.slice(0, 1000)]);
        console.warn(
            `[PAYMENT VERIFY] Verify.ET API re-check exhausted source_type=${job.source_type} request_id=${job.source_request_id} attempt=${recheckAttempt}/3; deposit remains pending for review.`
        );
        return;
    }
    const retryableSkip = result?.skipped === true &&
        /disabled|API key is not configured/i.test(String(result.message || ''));
    if (apiRecheck && retryableSkip) {
        const note = payload.verifyEtAwaitingResult === true
            ? `awaiting_verification_result: ${result.message || 'Verify.ET status is unavailable.'}`
            : String(result.message || 'Verify.ET re-check is unavailable.');
        await pool.query(`
            UPDATE payment_verification_verify_et_jobs
            SET status = 'needs_review', lease_until = NULL,
                last_error = $2::text, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1::bigint
        `, [job.id, note.slice(0, 1000)]);
        return;
    }
    const terminal = result?.terminal === true ||
        result?.unsupported === true ||
        result?.processed === false && result?.retryable !== true ||
        result?.skipped === true && !retryableSkip;
    const completed = result?.processed === true ||
        result?.success === true && !result?.queued && !result?.skipped &&
            result?.processed !== false && result?.retryable !== true;
    const status = completed ? 'completed' : terminal ? 'needs_review' : 'queued';
    const lastError = result?.reason === 'awaiting_verification_result'
        ? `awaiting_verification_result: ${result.message || 'Verify.ET result is pending.'}`
        : status === 'queued'
            ? String(result?.message || result?.reason || '')
            : '';
    await pool.query(`
        UPDATE payment_verification_verify_et_jobs
        SET status = $2::text,
            next_attempt_at = CURRENT_TIMESTAMP + INTERVAL '10 seconds',
            lease_until = NULL,
            last_error = $3::text,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1::bigint
    `, [job.id, status, lastError.slice(0, 1000)]);
}

async function runVerifyEtWorker() {
    if (verifyEtWorkerRunning) return;
    verifyEtWorkerRunning = true;
    try {
        await seedRecentVerifyEtJobs();
        const claimed = await pool.query(`
            WITH due AS (
                SELECT id
                FROM payment_verification_verify_et_jobs
                WHERE (status = 'queued' AND next_attempt_at <= CURRENT_TIMESTAMP)
                   OR (status = 'processing' AND lease_until <= CURRENT_TIMESTAMP)
                ORDER BY next_attempt_at, id
                FOR UPDATE SKIP LOCKED
                LIMIT $1::integer
            )
            UPDATE payment_verification_verify_et_jobs jobs
            SET status = 'processing',
                attempt_count = jobs.attempt_count + 1,
                lease_until = CURRENT_TIMESTAMP + INTERVAL '2 minutes',
                updated_at = CURRENT_TIMESTAMP
            FROM due
            WHERE jobs.id = due.id
            RETURNING jobs.id, jobs.source_type, jobs.source_request_id, jobs.payload
        `, [VERIFY_ET_JOB_BATCH_SIZE]);
        await Promise.all(claimed.rows.map(job =>
            runVerifyEtJob(job).catch(async error => {
                console.error(
                    `[PAYMENT VERIFY] Could not process Verify.ET job #${job.id}: ${error.message}`
                );
                await pool.query(`
                    UPDATE payment_verification_verify_et_jobs
                    SET status = 'queued',
                        next_attempt_at = CURRENT_TIMESTAMP + INTERVAL '10 seconds',
                        lease_until = NULL,
                        last_error = $2::text,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = $1::bigint
                `, [job.id, String(error.message || error).slice(0, 1000)]);
            })
        ));
    } finally {
        verifyEtWorkerRunning = false;
    }
}

schemaReady.then(() => {
    const timer = setInterval(() => {
        runVerifyEtWorker().catch(error =>
            console.error('[PAYMENT VERIFY] Verify.ET poll failed:', error.message));
    }, VERIFY_ET_POLL_INTERVAL_MS);
    timer.unref();
    runVerifyEtWorker().catch(error =>
        console.error('[PAYMENT VERIFY] Verify.ET startup poll failed:', error.message));
}).catch(error =>
    console.error('[PAYMENT VERIFY] Could not start Verify.ET worker:', error.message));

async function getVerifyEtDepositRequestState(sourceType, requestId) {
    if (sourceType === 'manual') {
        const result = await pool.query(
            `SELECT r.id, r.user_id, r.username, r.type, r.amount, r.description,
                    r.message, r.transaction_id, r.status, r.created_at, r.updated_at,
                    u.username AS customer_username, u.balance AS customer_balance
             FROM requests r
             LEFT JOIN users u ON u.id = r.user_id
             WHERE r.id = $1::bigint`,
            [requestId]
        );
        return result.rows[0] || null;
    }
    if (sourceType === 'corepay') {
        const result = await pool.query(
            `SELECT r.id, r.type, r.amount, r.method, r.status, r.user_id,
                    r.agent_id, r.cashier_id, r.transaction_id, r.recipient_account,
                    r.account_number, r.account_holder, r.bank_name, r.agent_message,
                    r.reviewed_by, r.created_at, r.updated_at,
                    r.profit_percent, r.profit_amount, r.profit_snapshot, r.profit_settled,
                    u.username AS customer_username, u.balance AS customer_balance
             FROM corepay_requests r
             LEFT JOIN users u ON u.id = r.user_id
             WHERE r.id = $1::bigint`,
            [requestId]
        );
        return result.rows[0] || null;
    }
    return null;
}

async function findVerifyEtSourceCorrelation(field, value, normalized) {
    if (!['verify_request_id', 'verify_idempotency_key'].includes(field) ||
        !String(value || '').trim()) {
        return { mapping: null, ambiguous: false };
    }
    const [manualResult, corepayResult] = await Promise.all([
        pool.query(
            `SELECT id, user_id, amount, status, type, verify_request_id,
                    verify_idempotency_key, payment_provider,
                    COALESCE(transaction_id, '') AS transaction_id,
                    COALESCE(message, '') AS message,
                    COALESCE(description, '') AS description
             FROM requests
             WHERE lower(type) = 'deposit'
               AND lower(status) IN ('pending', 'manual_review')
               AND lower(COALESCE(${field}, '')) = lower($1::text)`,
            [value]
        ),
        pool.query(
            `SELECT id, user_id, agent_id, amount, status, type, verify_request_id,
                    verify_idempotency_key, COALESCE(transaction_id, '') AS transaction_id,
                    COALESCE(payment_message, '') AS payment_message,
                    COALESCE(method, '') AS method, COALESCE(bank_name, '') AS bank_name,
                    COALESCE(account_number, '') AS account_number,
                    COALESCE(recipient_account, '') AS recipient_account
             FROM corepay_requests
             WHERE lower(type) = 'deposit'
               AND lower(status) IN ('pending', 'manual_review')
               AND lower(COALESCE(${field}, '')) = lower($1::text)`,
            [value]
        )
    ]);
    const candidates = [
        ...manualResult.rows.map(row => ({ table: 'manual', row })),
        ...corepayResult.rows.map(row => ({ table: 'corepay', row }))
    ];
    if (candidates.length !== 1) {
        return { mapping: null, ambiguous: candidates.length > 1 };
    }

    const candidate = candidates[0];
    const row = candidate.row;
    const rawReferences = [
        row.transaction_id, row.message, row.description, row.payment_message
    ].filter(Boolean);
    const receiptUrl = getCbeReceiptUrl(...rawReferences) ||
        rawReferences.map(extractVerifyEtReceiptUrl).find(Boolean) || '';
    const sourceProvider = candidate.table === 'corepay'
        ? `${row.method || ''} ${row.bank_name || ''}`
        : `${row.payment_provider || ''} ${row.message || ''} ${row.description || ''}`;
    const transactionId = receiptUrl ||
        rawReferences.map(cleanVerifyEtTransactionNumber).find(Boolean) ||
        normalized.transactionId || '';
    return {
        mapping: {
            id: 0,
            verify_request_id: row.verify_request_id || '',
            idempotency_key: row.verify_idempotency_key || '',
            receipt_url: receiptUrl,
            receipt_url_identity: isCbeReceiptUrl(receiptUrl) ? receiptUrl : '',
            sender_metadata: extractVerifyEtSenderHints({
                sms_text: row.message || row.payment_message || '',
                description: row.description || ''
            }),
            transaction_id: transactionId,
            bank: verifyEtBankFromProvider(sourceProvider) || normalized.provider,
            amount_cents: Math.round(Number(row.amount) * 100),
            source_type: candidate.table,
            source_request_id: Number(row.id),
            status: row.status,
            match_method: field === 'verify_request_id'
                ? 'verify_request_id' : 'idempotency_key'
        },
        ambiguous: false
    };
}

router.post('/verify-et/lookup', async (req, res) => {
    try {
        const body = req.body || {};
        const transactionId = cleanVerifyEtTransactionNumber(
            body.transaction_id || body.transactionId || body.reference ||
            body.transactionReference || body.tx_ref || body.trx_id || body.receipt ||
            body.sms || body.message || ''
        );
        const provider = String(body.provider || body.bank || '').trim();
        const bank = verifyEtBankFromProvider(provider);
        const settlementAccount = String(
            body.receiver_account || body.recipient_phone || body.account_number || ''
        ).trim();
        const { apiKey } = await getVerifyEtCredentials();
        if (!apiKey) return res.status(503).json({ success: false, message: 'Verify.ET API key is not configured.' });
        if (!transactionId || !bank) {
            return res.status(400).json({ success: false, message: 'Provide a transaction reference and payment provider/bank.' });
        }
        const lookupBank = bank;
        const requestUrl = 'https://verify.et/api/verify';
        const requestBody = JSON.stringify({
            bank: lookupBank,
            [lookupBank === 'telebirr' ? 'transactionNumber' : 'reference']: transactionId,
            ...(settlementAccount ? { settlementAccount } : {})
        });
        const idempotencyKey = `lookup-${crypto.createHash('sha256')
            .update(normalizeReference(transactionId)).digest('hex')}`;
        console.info(
            `[PAYMENT VERIFY] Verify.ET POST ${requestUrl} request status=sent bank=${lookupBank} transaction_id=${transactionId} request_fields=${Object.keys(JSON.parse(requestBody)).join(',')} x-api-key=[redacted] Idempotency-Key=${idempotencyKey}`
        );
        const response = await fetch(requestUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'Idempotency-Key': idempotencyKey
            },
            body: requestBody,
            signal: AbortSignal.timeout(45000)
        });
        const result = await response.json().catch(() => ({}));
        console.info(
            `[PAYMENT VERIFY] Verify.ET POST ${requestUrl} response status=${response.status} request_id=${String(result.requestId || 'none')} verification_status=${String(result.status || 'unknown')}`
        );
        if (!response.ok && response.status !== 202) {
            await logAudit('error', {
                transaction_id: transactionId,
                provider: lookupBank
            }, `Verify.ET direct lookup returned HTTP ${response.status}: ${String(result.message || 'provider error').slice(0, 300)}`);
            return res.status(502).json({
                success: false,
                message: result.message || `Verify.ET returned HTTP ${response.status}.`
            });
        }
        const normalized = normalizeVerifyEtPayload({
            ...result,
            ...(result.data && typeof result.data === 'object' && !Array.isArray(result.data)
                ? result.data : {})
        });
        const verifiedAmountCents = normalized.amountCents;
        if (!normalized.verified || !verifiedAmountCents) {
            const pending = await findPendingRequest({
                transactionId: normalized.transactionId || transactionId,
                amountCents: verifiedAmountCents,
                receiverAccount: normalized.receiverAccount || settlementAccount,
                sourceTypes: ['manual', 'corepay']
            });
            const candidate = pending.candidates.length === 1
                ? pending.candidates[0] : null;
            let processed = null;
            if (candidate && Number.isSafeInteger(verifiedAmountCents) &&
                verifiedAmountCents > 0) {
                processed = await processVerifyEtCompleted({
                    id: 0,
                    verify_request_id: `lookup-${normalizeReference(transactionId)}`,
                    transaction_id: normalized.transactionId || transactionId,
                    bank: lookupBank,
                    amount_cents: verifiedAmountCents,
                    source_type: candidate.table,
                    source_request_id: Number(candidate.row.id),
                    status: 'pending'
                }, {
                    ...result,
                    verified: normalized.verified,
                    data: [result.data || result]
                });
            }
            const request = candidate
                ? await getVerifyEtDepositRequestState(candidate.table, candidate.row.id)
                : null;
            await logAudit('manual_review', {
                transaction_id: transactionId,
                amount: verifiedAmountCents / 100,
                provider: lookupBank
            }, 'Verify.ET direct lookup did not return verified payment evidence.');
            return res.status(202).json({
                success: true,
                outcome: request?.status === 'rejected'
                    ? 'rejected' : processed?.reason || 'manual_review',
                transaction_id: transactionId,
                status: request?.status || 'pending',
                deposit_status: request?.status === 'accepted'
                    ? 'approved' : request?.status || 'pending',
                ...(request ? {
                    request_type: candidate.table,
                    request_id: Number(candidate.row.id),
                    request
                } : {}),
                message: 'Verify.ET lookup was not verified. Manual review is required.'
            });
        }
        const pending = await findPendingRequest({
            transactionId: normalized.transactionId || transactionId,
            amountCents: verifiedAmountCents,
            receiverAccount: normalized.receiverAccount || settlementAccount
        });
        const exactReferenceCandidates = pending.referenceCandidates.filter(candidate =>
            Math.round(Number(candidate.row.amount) * 100) === verifiedAmountCents
        );
        const lookupCandidates = pending.candidates.length
            ? pending.candidates : exactReferenceCandidates;
        if (lookupCandidates.length !== 1) {
            await logAudit(lookupCandidates.length ? 'ambiguous' : 'manual_review', {
                transaction_id: normalized.transactionId || transactionId,
                amount: verifiedAmountCents / 100,
                provider: lookupBank
            }, 'Verify.ET direct lookup had no unique pending deposit match.');
            return res.status(202).json({
                success: true,
                outcome: lookupCandidates.length ? 'ambiguous' : 'manual_review',
                transaction_id: normalized.transactionId || transactionId,
                message: 'Verified payment evidence needs manual review because no unique deposit match was found.'
            });
        }
        const candidate = lookupCandidates[0];
        const mapping = {
            id: 0,
            verify_request_id: `lookup-${normalizeReference(normalized.transactionId || transactionId)}`,
            transaction_id: normalized.transactionId || transactionId,
            bank: lookupBank,
            amount_cents: verifiedAmountCents,
            source_type: candidate.table,
            source_request_id: Number(candidate.row.id),
            status: 'pending'
        };
        const processed = await processVerifyEtCompleted(mapping, {
            ...result,
            verified: true,
            data: [result.data || result]
        });
        const request = processed.request ||
            await getVerifyEtDepositRequestState(candidate.table, candidate.row.id);
        const outcomeMessages = {
            receiver_account_mismatch:
                'This receipt was sent to a different account and cannot be accepted.',
            receiver_missing:
                'We could not confirm the receiving account. The deposit was rejected.',
            request_amount_mismatch:
                'The verified amount does not match the requested deposit. The deposit was rejected.'
        };
        return res.json({
            success: true,
            outcome: processed.processed ? 'matched' : processed.reason,
            status: request?.status || (processed.processed ? 'approved' : 'pending'),
            deposit_status: request?.status === 'accepted'
                ? 'approved' : request?.status ||
                    (processed.processed ? 'approved' : 'pending'),
            transaction_id: normalized.transactionId || transactionId,
            request_type: candidate.table,
            request_id: Number(candidate.row.id),
            ...(request ? { request } : {}),
            message: processed.processed
                ? 'Verify.ET lookup found and verified the pending deposit request.'
                : outcomeMessages[processed.reason] ||
                    'Verify.ET found a pending request, but the deposit needs manual review.'
        });
    } catch (error) {
        await logAudit('error', req.body || {}, `Verify.ET direct lookup failed: ${error.message}`, req);
        return res.status(502).json({ success: false, message: error.message || 'Verify.ET lookup failed.' });
    }
});

router.post('/verify-et/webhook', async (req, res) => {
    const timestamp = String(
        req.headers['x-webhook-timestamp'] || req.headers['x-verify-et-timestamp'] ||
        req.headers['verify-et-timestamp'] || ''
    );
    const signatureHeader = String(
        req.headers['x-webhook-signature'] || req.headers['x-verify-et-signature'] ||
        req.headers['verify-et-signature'] || req.headers['x-signature'] || ''
    );
    const testEvent = String(req.headers['x-webhook-test'] || '').toLowerCase() === 'true';
    const { webhookSecret } = await getVerifyEtCredentials();
    if (!webhookSecret) {
        await logAudit('invalid_auth', {}, 'Verify.ET webhook secret is not configured.', req);
        return res.status(401).json({ success: false, message: 'Verify.ET webhook secret is not configured.' });
    }
    const sentAt = Date.parse(timestamp);
    if (!Number.isFinite(sentAt) || Math.abs(Date.now() - sentAt) > 300000) {
        await logAudit('invalid_auth', {}, 'Verify.ET webhook timestamp is stale.', req);
        return res.status(401).json({ success: false, message: 'Invalid or stale Verify.ET webhook timestamp.' });
    }
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const expected = crypto.createHmac('sha256', webhookSecret)
        .update(`${timestamp}.${rawBody.toString('utf8')}`)
        .digest('hex');
    const valid = signatureHeader.split(',').some(part => {
        const actual = part.trim().replace(/^sha256=/, '');
        return safeEqual(actual, expected);
    });
    if (!valid) {
        await logAudit('invalid_auth', req.body || {}, 'Verify.ET webhook signature mismatch.', req);
        return res.status(401).json({ success: false, message: 'Invalid Verify.ET webhook signature.' });
    }
    const event = req.body && typeof req.body === 'object' ? req.body : {};
    const eventData = (Array.isArray(event.data) ? event.data[0] : event.data) || {};
    const rawWebhookUserId = event.user_id || event.userId ||
        event.deposit_user_id || event.depositUserId ||
        event.customer_user_id || event.customerUserId || event.user?.id ||
        event.metadata?.user_id || event.metadata?.userId ||
        eventData.user_id || eventData.userId || eventData.deposit_user_id ||
        eventData.depositUserId || eventData.customer_user_id ||
        eventData.customerUserId || eventData.user?.id ||
        eventData.metadata?.user_id || eventData.metadata?.userId;
    const webhookUserId = rawWebhookUserId == null
        ? ''
        : String(rawWebhookUserId).trim();
    const rawPaymentTexts = [
        event.sms, event.message, event.rawMessage, event.raw_message,
        event.receipt, event.receiptNumber, event.receipt_number,
        event.receiptUrl, event.receipt_url, event.receiptToken, event.receipt_token,
        event.referenceNumber, event.reference_number, event.Ref, event.ref, event.Id,
        event.idempotencyKey, event.idempotency_key,
        event.description, event.transaction_id,
        event.transactionNumber, event.reference, event.raw_transaction_id,
        event.rawTransactionId,
        eventData.sms, eventData.message, eventData.rawMessage,
        eventData.raw_message, eventData.receipt, eventData.receiptNumber,
        eventData.receipt_number, eventData.receiptUrl, eventData.receipt_url,
        eventData.receiptToken, eventData.receipt_token, eventData.referenceNumber,
        eventData.reference_number, eventData.Ref, eventData.ref, eventData.Id,
        eventData.idempotencyKey, eventData.idempotency_key,
        eventData.description,
        eventData.transaction_id, eventData.transactionNumber,
        eventData.reference, eventData.raw_transaction_id,
        eventData.rawTransactionId
    ].filter(value => typeof value === 'string');
    let payerPhone = extractVerifyEtPhone(
        event.payer_phone, event.payerPhone, event.sender_phone,
        event.senderPhone, event.customer_phone, event.customerPhone,
        event.from_phone, event.fromPhone, event.phone, event.phoneNumber,
        event.user?.phone, eventData.payer_phone, eventData.payerPhone,
        eventData.sender_phone, eventData.senderPhone,
        eventData.customer_phone, eventData.customerPhone,
        eventData.from_phone, eventData.fromPhone, eventData.phone,
        eventData.phoneNumber, eventData.user?.phone,
        ...rawPaymentTexts
    );
    const normalized = normalizeVerifyEtPayload({
        ...event,
        ...(event.data && typeof event.data === 'object' ? event.data : {}),
        transactionNumber: event.transactionNumber || event.transaction_number ||
            event.transaction_id || event.raw_transaction_id || event.rawTransactionId ||
            event.referenceNumber || event.reference_number || event.reference ||
            event.receiptNumber || event.receipt_number || event.receipt ||
            event.Ref || event.ref || event.Id || event.tx_ref || event.trx_id ||
            event.data?.transactionNumber || event.data?.transaction_number ||
            event.data?.transaction_id || event.data?.raw_transaction_id ||
            event.data?.rawTransactionId || event.data?.referenceNumber ||
            event.data?.reference_number || event.data?.reference ||
            event.data?.receiptNumber || event.data?.receipt_number ||
            event.data?.receipt || event.data?.Ref || event.data?.ref ||
            event.data?.Id ||
            event.data?.tx_ref || event.data?.trx_id || ''
    });
    const receiverAccount = extractVerifyEtReceiverAccount(
            event,
            eventData,
            rawPaymentTexts
    ) || normalizeVerifyEtContact(normalized.receiverAccount);
    if (!payerPhone && normalized.transactionId) {
            const eventEvidence = await pool.query(
                `SELECT payer_phone, raw_message
                 FROM payment_verification_events
                 WHERE regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                 ORDER BY created_at DESC
                 LIMIT 1`,
                [normalizeReference(normalized.transactionId)]
            );
            const evidence = eventEvidence.rows[0];
            payerPhone = extractVerifyEtPhone(evidence?.payer_phone, evidence?.raw_message);
    }
    const webhookSenderMetadata = extractVerifyEtSenderHints({
        senderPhone: payerPhone,
        senderAccount: event.sender_account || event.senderAccount ||
            event.payer_account || event.payerAccount ||
            eventData.sender_account || eventData.senderAccount ||
            eventData.payer_account || eventData.payerAccount,
        senderName: event.sender_name || event.senderName ||
            event.payer_name || event.payerName ||
            eventData.sender_name || eventData.senderName ||
            eventData.payer_name || eventData.payerName,
        sms_text: rawPaymentTexts.join('\n')
    });
    console.info(
        `[PAYMENT VERIFY] Verify.ET webhook received event=${normalized.eventType || 'none'} status=${normalized.status || 'none'} raw_transaction_id=${JSON.stringify(normalized.rawTransactionId.slice(0, 160))} transaction_id=${normalized.transactionId || 'none'} amount_etb=${(normalized.amountCents / 100).toFixed(2)} amount_cents=${normalized.amountCents} provider=${JSON.stringify(normalized.provider || 'unknown')} verified=${normalized.verified} test_event=${testEvent}`
    );
    const verifyRequestId = extractVerifyEtRequestId(event);
    const idempotencyKey = String(
        event.idempotencyKey || event.idempotency_key ||
        eventData.idempotencyKey || eventData.idempotency_key ||
        req.headers['idempotency-key'] || req.headers['x-idempotency-key'] || ''
    ).trim();
    const webhookReceiptValues = [
        event.receiptUrl, event.receipt_url, event.receiptToken, event.receipt_token,
        eventData.receiptUrl, eventData.receipt_url,
        eventData.receiptToken, eventData.receipt_token,
        ...rawPaymentTexts
    ].filter(value => typeof value === 'string' && value.trim());
    const eventId = String(req.headers['x-webhook-event-id'] || event.id || '').trim();
    let duplicateEvent = false;
    let allowFallbackMatch = !verifyRequestId;
    if (eventId) {
        const existing = await pool.query(
            `SELECT id FROM payment_verification_audit
             WHERE outcome = 'webhook' AND details = $1::text
             LIMIT 1`,
            [`event:${eventId} credited`]
        );
        duplicateEvent = existing.rows.length > 0;
        if (duplicateEvent) {
            console.info(
                `[PAYMENT VERIFY] Verify.ET webhook already-credited event_id=${eventId}; checking only for a pending repeated request to reject.`
            );
        }
    }
    if (webhookUserId && !/^\d+$/.test(webhookUserId)) {
        await logAudit('manual_review', event, 'Verify.ET webhook contained an invalid user identifier; deposit kept pending.', req);
        console.warn(
            `[PAYMENT VERIFY] Verify.ET webhook invalid user identifier=${JSON.stringify(webhookUserId)}; no deposit was selected.`
        );
        return res.sendStatus(204);
    }
    if (normalized.isFailure) {
        await logAudit('manual_review', {
            transaction_id: normalized.transactionId,
            amount: normalized.amountCents / 100,
            provider: normalized.provider
        }, `Verify.ET webhook verification failed/not found (${normalized.status || normalized.eventType || 'failed'}); terminal mismatch or negative outcome is auto-rejected.`);
    }
    if (normalized.status === 'not_found' && normalized.verified === false) {
        if (verifyRequestId) {
            const mappingResult = await pool.query(
                `SELECT * FROM payment_verification_verify_et_requests
                 WHERE verify_request_id = $1::text
                 LIMIT 1`,
                [verifyRequestId]
            );
            const terminalMapping = mappingResult.rows[0];
            if (terminalMapping && ['manual', 'corepay'].includes(terminalMapping.source_type)) {
                const rejectionReason = 'Verify.ET could not find this transaction; the deposit was rejected.';
                await rejectVerifyEtDepositByPolicy(terminalMapping, rejectionReason);
                await setVerifyEtRequestState(terminalMapping, 'rejected', event);
            }
        }
        if (verifyRequestId) {
            await pool.query(
                `UPDATE payment_verification_verify_et_requests
                 SET status = 'not_found', verified = FALSE, raw_result = $1::jsonb,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE verify_request_id = $2::text
                   AND lower(status) IN ('pending', 'verifying', 'submitted', 'unknown', 'not_verified')`,
                [JSON.stringify(event), verifyRequestId]
            );
            await pool.query(
                `UPDATE payment_verification_verify_et_jobs
                 SET status = 'needs_review', lease_until = NULL,
                     next_attempt_at = CURRENT_TIMESTAMP + INTERVAL '24 hours',
                     last_error = 'Verify.ET returned status=not_found',
                     updated_at = CURRENT_TIMESTAMP
                 WHERE source_request_id = (
                     SELECT source_request_id
                     FROM payment_verification_verify_et_requests
                     WHERE verify_request_id = $1::text
                     LIMIT 1
                 )
                   AND source_type = (
                     SELECT source_type
                     FROM payment_verification_verify_et_requests
                     WHERE verify_request_id = $1::text
                     LIMIT 1
                 )`,
                [verifyRequestId]
            );
        }
        console.warn(
            `[PAYMENT VERIFY] Verify.ET webhook terminal status=not_found request_id=${verifyRequestId || 'none'}; deposit rejected with no re-POST loop.`
        );
        return res.sendStatus(204);
    }
    let mapping = null;
    let duplicateReceiptBlocked = false;
    let mappingFailureReason = !normalized.transactionId
        ? 'Verify.ET webhook has no transaction reference; deposit kept pending.'
        : normalized.amountCents <= 0
            ? `Verify.ET transaction ${normalized.transactionId} has no valid ETB amount; deposit kept pending.`
            : `Verify.ET transaction ${normalized.transactionId} has no matching pending deposit request; deposit kept pending.`;
    if (verifyRequestId) {
        const mappingResult = await pool.query(
            `SELECT * FROM payment_verification_verify_et_requests
             WHERE verify_request_id = $1::text`,
            [verifyRequestId]
        );
        const foundMapping = mappingResult.rows[0] || null;
        const foundStatus = String(foundMapping?.status || '').trim().toLowerCase();
        const verifiedWebhookRetry = foundMapping &&
            normalized.verified && !normalized.isFailure && normalized.currency === 'ETB' &&
            normalized.amountCents === Number(foundMapping.amount_cents);
        const finalWebhookStatuses = new Set([
            'matched', 'duplicate', 'request_closed', 'rejected'
        ]);
        if (foundMapping && foundMapping.source_type === 'corepay' &&
            (foundStatus === 'processing' ||
                VERIFY_ET_FINAL_REQUEST_STATUSES.has(foundStatus) &&
                (!verifiedWebhookRetry || finalWebhookStatuses.has(foundStatus)))) {
            console.info(
                `[PAYMENT VERIFY] Verify.ET webhook ignored locked request_id=${verifyRequestId} status=${foundStatus}.`
            );
            return res.sendStatus(204);
        }
        if (foundMapping && ['manual', 'corepay'].includes(foundMapping.source_type)) {
            mapping = { ...foundMapping, match_method: 'verify_request_id' };
            allowFallbackMatch = false;
        } else if (foundMapping) {
            allowFallbackMatch = false;
            mappingFailureReason = `Verify.ET webhook source ${foundMapping.source_type} is outside Manual Pay/COREPAY auto-approval; deposit kept pending.`;
        } else {
            allowFallbackMatch = true;
            mappingFailureReason = `Verify.ET webhook request ID ${verifyRequestId} was not found; deposit kept pending.`;
        }
    }
    if (!mapping && allowFallbackMatch && verifyRequestId) {
        const sourceMatch = await findVerifyEtSourceCorrelation(
            'verify_request_id',
            verifyRequestId,
            normalized
        );
        if (sourceMatch.mapping) {
            mapping = sourceMatch.mapping;
            allowFallbackMatch = false;
        } else if (sourceMatch.ambiguous) {
            mappingFailureReason = `Verify.ET request ID ${verifyRequestId} matched multiple Manual Pay/COREPAY deposits.`;
            allowFallbackMatch = false;
        }
    }
    if (!mapping && allowFallbackMatch && idempotencyKey) {
        const idempotencyResult = await pool.query(
            `SELECT * FROM payment_verification_verify_et_requests
             WHERE lower(idempotency_key) = lower($1::text)
               AND source_type IN ('manual', 'corepay')
             ORDER BY updated_at DESC
             LIMIT 2`,
            [idempotencyKey]
        );
        if (idempotencyResult.rows.length === 1) {
            mapping = { ...idempotencyResult.rows[0], match_method: 'idempotency_key' };
        } else if (idempotencyResult.rows.length > 1) {
            mappingFailureReason = 'Verify.ET webhook idempotency key matched multiple deposits; deposit kept pending.';
            allowFallbackMatch = false;
        }
    }
    if (!mapping && allowFallbackMatch && idempotencyKey) {
        const sourceMatch = await findVerifyEtSourceCorrelation(
            'verify_idempotency_key',
            idempotencyKey,
            normalized
        );
        if (sourceMatch.mapping) {
            mapping = sourceMatch.mapping;
            allowFallbackMatch = false;
        } else if (sourceMatch.ambiguous) {
            mappingFailureReason = 'Verify.ET webhook idempotency key matched multiple Manual Pay/COREPAY deposits.';
            allowFallbackMatch = false;
        }
    }
    if (!mapping && allowFallbackMatch && webhookReceiptValues.length) {
        const receiptResult = await pool.query(
            `SELECT * FROM payment_verification_verify_et_requests
             WHERE source_type IN ('manual', 'corepay')
               AND COALESCE(receipt_url, '') <> ''
             ORDER BY updated_at DESC
             LIMIT 100`
        );
        const receiptMatches = receiptResult.rows.filter(row =>
            verifyEtReceiptAliasesMatch(
                webhookReceiptValues,
                [row.receipt_url, row.transaction_id]
            )
        );
        if (receiptMatches.length === 1) {
            mapping = { ...receiptMatches[0], match_method: 'receipt_alias' };
        } else if (receiptMatches.length > 1) {
            mappingFailureReason = 'Verify.ET webhook receipt alias matched multiple deposits; deposit kept pending.';
            allowFallbackMatch = false;
        }
    }
    if (!mapping && allowFallbackMatch && normalized.transactionId) {
        const canonicalResult = await pool.query(
            `SELECT * FROM payment_verification_verify_et_requests
             WHERE source_type IN ('manual', 'corepay')
               AND regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
             ORDER BY updated_at DESC
             LIMIT 2`,
            [normalizeReference(normalized.transactionId)]
        );
        if (canonicalResult.rows.length === 1) {
            mapping = { ...canonicalResult.rows[0], match_method: 'canonical_transaction_id' };
        } else if (canonicalResult.rows.length > 1) {
            mappingFailureReason = `Verify.ET canonical transaction ${normalized.transactionId} matched multiple deposits; deposit kept pending.`;
            allowFallbackMatch = false;
        }
    }
    let exactReferenceCandidatesFound = false;
    if (!mapping && normalized.transactionId && normalized.amountCents > 0) {
        const pending = await findPendingRequest({
            transactionId: normalized.transactionId,
            amountCents: normalized.amountCents,
            receiverAccount,
            unlimited: true,
            sourceTypes: ['manual', 'corepay']
        });
        exactReferenceCandidatesFound = pending.referenceCandidates.length > 0;
        const manualReceiverAccounts = receiverAccount &&
            pending.candidates.some(candidate => candidate.table === 'manual')
            ? await getVerifyEtManualReceiverAccounts(normalized.provider)
            : [];
        const providerMatchedCandidates = pending.candidates.filter(candidate => {
            const row = candidate.row;
            const storedProviders = candidate.table === 'corepay'
                ? [row.method, row.bank_name]
                : [row.payment_provider, row.message, row.description];
            const recognizedProviders = storedProviders.filter(value =>
                verifyEtBankFromProvider(value) ||
                String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '') ===
                    String(normalized.provider || '').toLowerCase().replace(/[^a-z0-9]/g, '')
            );
            return !recognizedProviders.length || recognizedProviders.some(value =>
                verifyEtProviderMatchesConfigured(normalized.provider, value)
            );
        });
        let userMatchedCandidates = providerMatchedCandidates.filter(candidate => {
            const row = candidate.row;
            const storedReference = cleanVerifyEtTransactionNumber(row.transaction_id) ||
                cleanVerifyEtTransactionNumber(row.message) ||
                cleanVerifyEtTransactionNumber(row.description);
            if (!storedReference ||
                normalizeReference(storedReference) !== normalizeReference(normalized.transactionId)) {
                return false;
            }
            if (webhookUserId && String(
                row.user_id
            ) !== webhookUserId) return false;
            if (!receiverAccount) return true;
            if (candidate.table === 'corepay') {
                return normalizeVerifyEtContact(
                    row.account_number || row.recipient_account || ''
                ) === receiverAccount;
            }
            if (candidate.table === 'manual') {
                return manualReceiverAccounts.includes(receiverAccount);
            }
            return true;
        });
        userMatchedCandidates = resolveVerifyEtFallbackCandidates(
            userMatchedCandidates,
            webhookSenderMetadata
        ).candidates;
        if (normalized.verified && !normalized.isFailure &&
            normalized.currency === 'ETB' && normalized.amountCents > 0) {
            const duplicateCheck = await rejectVerifyEtPreviouslyApprovedCandidates(
                userMatchedCandidates,
                normalized.amountCents,
                normalized.provider
            );
            userMatchedCandidates = duplicateCheck.candidates;
            duplicateReceiptBlocked = duplicateCheck.rejected;
        }
        if (userMatchedCandidates.length === 1) {
            const candidate = userMatchedCandidates[0];
            mapping = {
                id: 0,
                verify_request_id: verifyRequestId || `webhook-${eventId || normalized.transactionId}`,
                transaction_id: normalized.transactionId,
                bank: normalized.provider,
                amount_cents: normalized.amountCents,
                source_type: candidate.table,
                source_request_id: Number(candidate.row.id),
                match_method: 'receipt_reference',
                status: 'pending'
            };
        } else if (userMatchedCandidates.length > 1) {
            const matches = userMatchedCandidates.map(candidate =>
                `${candidate.table}#${candidate.row.id}=${Number(candidate.row.amount).toFixed(2)} ETB`
            ).join(', ');
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} matched multiple pending requests for user ${webhookUserId || 'unknown'} (${matches}); deposit kept pending.`;
        } else if (webhookUserId && pending.candidates.length) {
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} matched pending request(s), but none belong to webhook user ${webhookUserId}; deposit kept pending.`;
        } else if (pending.accountCandidates.length && !userMatchedCandidates.length) {
            const expectedAmounts = pending.accountCandidates.map(candidate =>
                `${candidate.table}#${candidate.row.id}=${Number(candidate.row.amount).toFixed(2)} ETB`
            ).join(', ');
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} amount ${(normalized.amountCents / 100).toFixed(2)} ETB did not match pending request amount(s) ${expectedAmounts}; deposit kept pending.`;
        } else if (pending.referenceCandidates.length) {
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} matched a pending request reference but the receiver account did not match; deposit kept pending.`;
        } else {
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} has no matching pending deposit request; deposit kept pending.`;
        }
    }
    if (!mapping && !duplicateReceiptBlocked && allowFallbackMatch &&
        !exactReferenceCandidatesFound && normalized.transactionId &&
        normalized.verified && !normalized.isFailure &&
        normalized.currency === 'ETB' && normalized.amountCents > 0) {
        const [manualResult, corepayResult] = await Promise.all([
            pool.query(
                `SELECT r.id, r.user_id, u.phone, r.amount, r.status, r.type,
                        COALESCE(r.payment_provider, '') AS payment_provider,
                        COALESCE(r.transaction_id, '') AS transaction_id,
                        COALESCE(r.message, '') AS message,
                        COALESCE(r.description, '') AS description,
                        COALESCE(verify_meta.sender_metadata, '{}'::jsonb) AS sender_metadata,
                        r.created_at
                 FROM requests r
                 LEFT JOIN users u ON u.id = r.user_id
                 LEFT JOIN LATERAL (
                     SELECT v.sender_metadata
                     FROM payment_verification_verify_et_requests v
                     WHERE v.source_type = 'manual' AND v.source_request_id = r.id
                     ORDER BY v.updated_at DESC, v.id DESC
                     LIMIT 1
                 ) verify_meta ON TRUE
                 WHERE lower(r.type) = 'deposit'
                   AND lower(r.status) IN ('pending', 'manual_review')
                   AND ($1::text = '' OR r.user_id::text = $1::text)
                   AND ROUND(r.amount::numeric * 100)::integer = $2::integer
                   AND r.created_at >= NOW() - INTERVAL '30 minutes'
                   AND NOT EXISTS (
                       SELECT 1 FROM payment_verification_verify_et_requests v
                       WHERE v.source_type = 'manual'
                         AND v.source_request_id = r.id
                         AND lower(v.status) IN ('processing', 'matched', 'verified', 'approved')
                   )
                 ORDER BY r.created_at DESC, r.id DESC`,
                [webhookUserId, normalized.amountCents]
            ),
            pool.query(
                `SELECT r.id, r.user_id, r.agent_id, u.phone, r.amount, r.status, r.type,
                        COALESCE(r.transaction_id, '') AS transaction_id,
                        COALESCE(r.account_number, '') AS account_number,
                        COALESCE(r.recipient_account, '') AS recipient_account,
                        COALESCE(r.method, '') AS method,
                        COALESCE(r.bank_name, '') AS bank_name,
                        COALESCE(r.payment_message, '') AS payment_message,
                        COALESCE(verify_meta.sender_metadata, '{}'::jsonb) AS sender_metadata,
                        r.created_at
                 FROM corepay_requests r
                 LEFT JOIN users u ON u.id = r.user_id
                 LEFT JOIN LATERAL (
                     SELECT v.sender_metadata
                     FROM payment_verification_verify_et_requests v
                     WHERE v.source_type = 'corepay' AND v.source_request_id = r.id
                     ORDER BY v.updated_at DESC, v.id DESC
                     LIMIT 1
                 ) verify_meta ON TRUE
                 WHERE lower(r.type) = 'deposit'
                   AND lower(r.status) IN ('pending', 'manual_review')
                   AND ($1::text = '' OR r.user_id::text = $1::text)
                   AND ROUND(r.amount::numeric * 100)::integer = $2::integer
                   AND r.created_at >= NOW() - INTERVAL '30 minutes'
                   AND NOT EXISTS (
                       SELECT 1 FROM payment_verification_verify_et_requests v
                       WHERE v.source_type = 'corepay'
                         AND v.source_request_id = r.id
                         AND lower(v.status) IN ('processing', 'matched', 'verified', 'approved')
                   )
                 ORDER BY r.created_at DESC, r.id DESC`,
                [webhookUserId, normalized.amountCents]
            )
        ]);
        let fallbackCandidates = [
            ...manualResult.rows.map(row => ({ table: 'manual', row })),
            ...corepayResult.rows.map(row => ({ table: 'corepay', row }))
        ];
        fallbackCandidates = resolveVerifyEtFallbackCandidates(
            fallbackCandidates,
            webhookSenderMetadata
        ).candidates;
        const getStoredReference = candidate => {
            const row = candidate.row;
            const receiptUrl = normalized.provider === 'cbe'
                ? getCbeReceiptUrl(row.transaction_id, row.message, row.description)
                : '';
            return receiptUrl || cleanVerifyEtTransactionNumber(row.transaction_id) ||
                cleanVerifyEtTransactionNumber(row.message) ||
                cleanVerifyEtTransactionNumber(row.description);
        };
        const manualReceiverAccounts = receiverAccount && fallbackCandidates.some(
            candidate => candidate.table === 'manual'
        )
            ? await getVerifyEtManualReceiverAccounts(normalized.provider)
            : [];
        fallbackCandidates = fallbackCandidates.filter(candidate => {
            const row = candidate.row;
            if (receiverAccount) {
                if (candidate.table === 'corepay' &&
                    normalizeVerifyEtContact(
                        row.account_number || row.recipient_account || ''
                    ) !== receiverAccount) return false;
                if (candidate.table === 'manual' &&
                    !manualReceiverAccounts.includes(receiverAccount)) return false;
            }
            return true;
        });
        const allowUnlabeledProviderForUniqueVerifiedCandidate =
            normalized.verified && !normalized.isFailure &&
            normalized.currency === 'ETB' &&
            fallbackCandidates.length === 1 &&
            Math.round(Number(fallbackCandidates[0].row.amount) * 100) ===
                normalized.amountCents;
        fallbackCandidates = fallbackCandidates.filter(candidate => {
            return verifyEtFallbackCandidateMatchesProvider(
                candidate,
                normalized.provider,
                allowUnlabeledProviderForUniqueVerifiedCandidate
            );
        });
        const duplicateCheck = await rejectVerifyEtPreviouslyApprovedCandidates(
            fallbackCandidates,
            normalized.amountCents,
            normalized.provider
        );
        fallbackCandidates = duplicateCheck.candidates;
        duplicateReceiptBlocked = duplicateCheck.rejected;
        const uniqueFallbackCandidates = [];
        for (const candidate of fallbackCandidates) {
            const storedReference = getStoredReference(candidate);
            if (!storedReference ||
                (!await isVerifyEtReceiptAlreadyApproved(storedReference) &&
                    !await isVerifyEtReceiptAlreadyApproved(normalized.transactionId))) {
                uniqueFallbackCandidates.push(candidate);
            } else {
                await rejectVerifyEtPendingDuplicate({
                    source_type: candidate.table,
                    source_request_id: Number(candidate.row.id),
                    transaction_id: storedReference || normalized.transactionId,
                    amount_cents: normalized.amountCents,
                    bank: normalized.provider
                }, 'duplicate_receipt_repeated');
                duplicateReceiptBlocked = true;
            }
        }
        fallbackCandidates = uniqueFallbackCandidates;
        const fallbackSelection = resolveVerifyEtFallbackCandidates(
            fallbackCandidates,
            webhookSenderMetadata
        );
        fallbackCandidates = fallbackSelection.candidates;
        const eligibleFallbackCount = fallbackCandidates.length;
        if (fallbackSelection.selected) {
            const candidate = fallbackSelection.selected;
            const storedReference = getStoredReference(candidate);
            const matchedTransactionId = storedReference || normalized.transactionId;
            if (await isVerifyEtReceiptAlreadyApproved(normalized.transactionId)) {
                await rejectVerifyEtPendingDuplicate({
                    source_type: candidate.table,
                    source_request_id: Number(candidate.row.id),
                    transaction_id: storedReference,
                    amount_cents: normalized.amountCents,
                    bank: normalized.provider
                }, 'duplicate_receipt_repeated');
                duplicateReceiptBlocked = true;
                mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} was already approved; repeated request rejected.`;
            } else {
                mapping = {
                    id: 0,
                    verify_request_id: verifyRequestId ||
                        `webhook-${eventId || normalized.transactionId}`,
                    idempotency_key: '',
                    receipt_url: normalized.provider === 'cbe'
                        ? getCbeReceiptUrl(...webhookReceiptValues)
                        : '',
                    transaction_id: storedReference || normalized.transactionId,
                    webhook_transaction_id: normalized.transactionId,
                    bank: normalized.provider,
                    amount_cents: normalized.amountCents,
                    source_type: candidate.table,
                    source_request_id: Number(candidate.row.id),
                    match_method: 'amount_reference_fallback',
                    verifyEtReference: normalized.transactionId || matchedTransactionId,
                    status: 'pending'
                };
            }
        } else if (fallbackSelection.ambiguous) {
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} had ${eligibleFallbackCount} eligible recent deposits with identical sender metadata within ${VERIFY_ET_FALLBACK_AMBIGUITY_WINDOW_MS}ms; deposit kept pending.`;
        } else if (eligibleFallbackCount > 1) {
            mappingFailureReason = `Verify.ET transaction ${normalized.transactionId} had ${eligibleFallbackCount} eligible recent deposits matching provider/amount after receiver/user filters; deposit kept pending.`;
        } else if (!duplicateReceiptBlocked) {
            mappingFailureReason = `Verify.ET recent provider/amount fallback found no eligible deposit for transaction ${normalized.transactionId}; deposit kept pending.`;
        }
    }
    if (!mapping) {
        const [manualCount, corepayCount] = await Promise.all([
            pool.query(
                `SELECT COUNT(*)::integer AS count
                 FROM requests r
                 WHERE lower(r.type) = 'deposit'
                   AND lower(r.status) IN ('pending', 'manual_review')
                   AND ($1::integer <= 0 OR ROUND(r.amount::numeric * 100)::integer = $1::integer)
                   AND ($2::text = '' OR r.user_id::text = $2::text)
                   AND r.created_at >= NOW() - INTERVAL '30 minutes'
                   AND NOT EXISTS (
                       SELECT 1 FROM payment_verification_verify_et_requests v
                       WHERE v.source_type = 'manual'
                         AND v.source_request_id = r.id
                         AND lower(v.status) IN ('processing', 'matched', 'verified', 'approved')
                   )`,
                [normalized.amountCents, webhookUserId]
            ),
            pool.query(
                `SELECT COUNT(*)::integer AS count
                 FROM corepay_requests r
                 WHERE lower(r.type) = 'deposit'
                   AND lower(r.status) IN ('pending', 'manual_review')
                   AND ($1::integer <= 0 OR ROUND(r.amount::numeric * 100)::integer = $1::integer)
                   AND ($2::text = '' OR r.user_id::text = $2::text)
                   AND r.created_at >= NOW() - INTERVAL '30 minutes'
                   AND NOT EXISTS (
                       SELECT 1 FROM payment_verification_verify_et_requests v
                       WHERE v.source_type = 'corepay'
                         AND v.source_request_id = r.id
                         AND lower(v.status) IN ('processing', 'matched', 'verified', 'approved')
                   )`,
                [normalized.amountCents, webhookUserId]
            )
        ]);
        const candidateCount =
            Number(manualCount.rows[0]?.count || 0) +
            Number(corepayCount.rows[0]?.count || 0);
        console.warn(
            `[PAYMENT VERIFY] Verify.ET webhook unmatched verify_request_id=${verifyRequestId || 'none'} candidate_count=${candidateCount} transaction_id=${normalized.transactionId || 'none'} amount_cents=${normalized.amountCents || 0} reason=${mappingFailureReason}`
        );
        await logAudit('manual_review', {
            transaction_id: normalized.transactionId,
            amount: normalized.amountCents / 100,
            provider: normalized.provider
        }, `Verify.ET webhook event:${eventId} ${mappingFailureReason}`, req);
        return res.sendStatus(204);
    }
    if (['manual', 'corepay'].includes(mapping.source_type)) {
        const storedReferenceResult = mapping.source_type === 'manual'
            ? await pool.query(
                `SELECT transaction_id, message, description
                 FROM requests
                 WHERE id = $1::bigint AND lower(status) IN ('pending', 'manual_review')
                   AND lower(type) = 'deposit'`,
                [mapping.source_request_id]
            )
            : await pool.query(
                `SELECT transaction_id, ''::text AS message, ''::text AS description
                 FROM corepay_requests
                 WHERE id = $1::bigint AND lower(status) = 'pending'
                   AND lower(type) = 'deposit'`,
                [mapping.source_request_id]
            );
        const stored = storedReferenceResult.rows[0];
        const storedTransactionId = String(stored?.transaction_id || '').trim();
        const storedCbeReceiptUrl = mapping.bank === 'cbe'
            ? getCbeReceiptUrl(
                storedTransactionId, stored?.message, stored?.description
            )
            : '';
        const mappedCbeReceiptUrl = mapping.bank === 'cbe'
            ? getCbeReceiptUrl(mapping.transaction_id)
            : '';
        const mappedReference = mappedCbeReceiptUrl || storedCbeReceiptUrl ||
            (mapping.source_type === 'corepay' &&
            isVerifyEtReceiptUrl(mapping.transaction_id)
                ? String(mapping.transaction_id).trim()
                : cleanVerifyEtTransactionNumber(mapping.transaction_id)) ||
            cleanVerifyEtTransactionNumber(storedTransactionId) ||
            cleanVerifyEtTransactionNumber(stored?.message) ||
            cleanVerifyEtTransactionNumber(stored?.description);
        if (storedCbeReceiptUrl || mappedCbeReceiptUrl) {
            mapping.receipt_url_identity = storedCbeReceiptUrl || mappedCbeReceiptUrl;
        }
        if (mappedReference) {
            mapping.transaction_id = mappedReference;
        }
    }
    if (!testEvent && duplicateEvent && normalized.verified && !normalized.isFailure &&
        normalized.currency === 'ETB' &&
        normalized.amountCents === Number(mapping.amount_cents) &&
        ['manual', 'corepay'].includes(mapping.source_type)) {
        await rejectVerifyEtPendingDuplicate(mapping, 'duplicate_request_repeated');
        await logAudit('duplicate', {
            transaction_id: mapping.transaction_id,
            amount: normalized.amountCents / 100,
            provider: mapping.bank
        }, `Verify.ET previously credited event_id=${eventId} repeated for ${mapping.source_type} request #${mapping.source_request_id}; no wallet credit applied.`, req);
        return res.sendStatus(204);
    }
    if (!testEvent && normalized.verified && !normalized.isFailure &&
        normalized.currency === 'ETB' &&
        normalized.amountCents === Number(mapping.amount_cents) &&
        ['manual', 'corepay'].includes(mapping.source_type) &&
        (await isVerifyEtReceiptAlreadyApproved(mapping.transaction_id) ||
            (normalized.transactionId &&
                await isVerifyEtReceiptAlreadyApproved(normalized.transactionId)))) {
        await rejectVerifyEtPendingDuplicate(mapping, 'duplicate_receipt_repeated');
        await logAudit('duplicate', {
            transaction_id: mapping.transaction_id,
            amount: normalized.amountCents / 100,
            provider: mapping.bank
        }, `Verify.ET repeated receipt ${mapping.transaction_id} rejected for ${mapping.source_type} request #${mapping.source_request_id}; no wallet credit applied.`, req);
        return res.sendStatus(204);
    }
    if (!testEvent && normalized.verified && !normalized.isFailure &&
        normalized.currency === 'ETB' &&
        normalized.amountCents === Number(mapping.amount_cents) &&
        ['manual', 'corepay'].includes(mapping.source_type)) {
        let matchFailure = '';
        let receiverFailureStatus = '';
        try {
            const ownerResult = mapping.source_type === 'manual'
                ? await pool.query(
                    `SELECT r.id, r.user_id, r.amount, r.status, r.type, u.phone
                     FROM requests r
                     JOIN users u ON u.id = r.user_id
                     WHERE r.id = $1::bigint`,
                    [mapping.source_request_id]
                )
                : await pool.query(
                    `SELECT r.id, r.user_id, r.agent_id, r.amount, r.status, r.type,
                            r.account_number, r.recipient_account, r.method, r.bank_name,
                            r.payment_message, u.phone
                     FROM corepay_requests r
                     JOIN users u ON u.id = r.user_id
                     WHERE r.id = $1::bigint`,
                    [mapping.source_request_id]
                );
            const request = ownerResult.rows[0];
            const requestStatus = String(request?.status || '').toLowerCase();
            const requestCanBeApproved = ['manual', 'corepay'].includes(mapping.source_type)
                ? ['pending', 'manual_review'].includes(requestStatus)
                : requestStatus === 'pending';
            if (!request || !requestCanBeApproved ||
                String(request.type).toLowerCase() !== 'deposit') {
                matchFailure = 'The mapped deposit is no longer pending.';
            } else if (Math.round(Number(request.amount) * 100) !== normalized.amountCents) {
                matchFailure = 'The webhook amount does not exactly match the pending deposit.';
                receiverFailureStatus = 'amount_mismatch';
            } else if (webhookUserId && webhookUserId !== String(request.user_id)) {
                matchFailure = 'The webhook user does not match the deposit owner.';
            } else {
                let senderPhone = payerPhone;
                if (!senderPhone && mapping.transaction_id) {
                    const eventEvidence = await pool.query(
                        `SELECT payer_phone, raw_message
                         FROM payment_verification_events
                         WHERE regexp_replace(upper(COALESCE(transaction_id, '')), '[^A-Z0-9]', '', 'g') = $1::text
                         ORDER BY created_at DESC
                         LIMIT 1`,
                        [normalizeReference(mapping.transaction_id)]
                    );
                    const evidence = eventEvidence.rows[0];
                    senderPhone = extractVerifyEtPhone(
                        evidence?.payer_phone,
                        evidence?.raw_message
                    );
                }
                const requestedPhone = normalizeVerifyEtPhone(request.phone);
                if (senderPhone && (!requestedPhone || senderPhone !== requestedPhone)) {
                    matchFailure = 'The payment sender phone does not match the requesting user phone.';
                } else {
                    const receiverMatches = await verifyEtReceiverMatches(
                        mapping,
                        request,
                        receiverAccount,
                        { ...normalized, isVerifyEtWebhook: true }
                    );
                    if (receiverMatches !== true) {
                        receiverFailureStatus = receiverMatches === null
                            ? 'receiver_missing' : 'receiver_account_mismatch';
                        matchFailure = receiverMatches === null
                            ? 'Could not verify the receiving account; the deposit was rejected.'
                            : 'This receipt was sent to a different account and cannot be accepted.';
                    }
                }
            }
        } catch (error) {
            await logAudit('error', {
                transaction_id: mapping.transaction_id,
                amount: normalized.amountCents / 100,
                provider: mapping.bank
            }, `Verify.ET webhook phone/account matching failed: ${error.message}`, req);
            return res.sendStatus(204);
        }
        if (matchFailure) {
            if (receiverFailureStatus) {
                await setVerifyEtRequestState(mapping, receiverFailureStatus, normalized);
            }
            const mismatchOrInvalid = [
                'amount_mismatch',
                'receiver_account_mismatch',
                'candidate_account_mismatch',
                'receiver_missing'
            ].includes(receiverFailureStatus);
            if (mismatchOrInvalid) {
                const rejectionReason = receiverFailureStatus === 'amount_mismatch'
                    ? 'The Verify.ET payment amount does not match the requested deposit; the deposit was rejected.'
                    : receiverFailureStatus === 'receiver_missing'
                        ? 'Verify.ET could not confirm the receiving account; the deposit was rejected.'
                        : 'The Verify.ET receiver account does not match the configured deposit receiver; the deposit was rejected.';
                const rejectionApplied = ['manual', 'corepay'].includes(mapping.source_type)
                    ? await rejectVerifyEtDepositByPolicy(mapping, rejectionReason) : false;
                await setVerifyEtRequestState(
                    mapping,
                    rejectionApplied ? 'rejected' : receiverFailureStatus,
                    normalized
                );
                await logAudit(rejectionApplied ? 'rejected' : 'manual_review', {
                    transaction_id: mapping.transaction_id,
                    amount: normalized.amountCents / 100,
                    provider: mapping.bank
                }, rejectionReason, req);
                console.warn(
                    `[PAYMENT VERIFY] Verify.ET webhook auto_rejected source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${mapping.transaction_id} reason=${receiverFailureStatus}`
                );
                return res.sendStatus(204);
            }
            console.warn(
                `[PAYMENT VERIFY] Verify.ET webhook manual_review source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${mapping.transaction_id} reason=${matchFailure}`
            );
            await logAudit('manual_review', {
                transaction_id: mapping.transaction_id,
                amount: normalized.amountCents / 100,
                provider: mapping.bank
            }, `Verify.ET ${matchFailure} Deposit kept pending.`, req);
            return res.sendStatus(204);
        }
    }
    console.info(
        `[PAYMENT VERIFY] Verify.ET webhook matched source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${mapping.transaction_id} request_amount_cents=${mapping.amount_cents}`
    );
    const matchedTransactionId = mapping.match_method === 'amount_reference_fallback'
        ? mapping.transaction_id
        : normalized.transactionId || mapping.transaction_id;
    if (mapping.match_method === 'amount_reference_fallback') {
        console.info(
            `[PAYMENT VERIFY] Verify.ET webhook reference differed from pending receipt; using verified amount/provider match source_type=${mapping.source_type} request_id=${mapping.source_request_id} stored_transaction_id=${mapping.transaction_id} verify_et_reference=${normalized.transactionId}`
        );
    }
    if (!normalized.transactionId) {
        console.info(
            `[PAYMENT VERIFY] Verify.ET webhook transaction reference omitted; using stored pending deposit reference source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${matchedTransactionId}`
        );
    }
    try {
        const verificationResult = testEvent
            ? {
                ...event,
                type: 'verification.test',
                status: 'test',
                verified: false,
                transactionNumber: matchedTransactionId,
                webhookUserId,
                isVerifyEtWebhook: true,
                data: [event.data || event]
            }
            : {
                ...event,
                verified: normalized.verified,
                transactionNumber: matchedTransactionId,
                verifyEtReference: normalized.transactionId || matchedTransactionId,
                webhookUserId,
                isVerifyEtWebhook: true,
                data: [event.data || event]
            };
        const outcome = await processVerifyEtCompleted(mapping, {
            ...verificationResult
        });
        console.info(
            `[PAYMENT VERIFY] Verify.ET webhook processing source_type=${mapping.source_type} request_id=${mapping.source_request_id} transaction_id=${mapping.transaction_id} outcome=${outcome.processed ? 'credited' : outcome.reason || 'not_processed'}`
        );
        if (eventId && outcome.processed && !duplicateEvent) {
            await pool.query(`
                INSERT INTO payment_verification_audit
                    (outcome, transaction_id, amount_cents, provider, details, ip_address)
                VALUES ('webhook','',NULL,'verify-et',$1,'')
            `, [`event:${eventId} credited`]);
        }
        return res.sendStatus(204);
    } catch (error) {
        await logAudit('error', {
            transaction_id: mapping.transaction_id,
            provider: mapping.bank
        }, `Verify.ET webhook processing failed: ${error.message}`, req);
        return res.sendStatus(204);
    }
});

module.exports = {
    router,
    isVerificationEnabled,
    requireVerifiedDeposit,
    isVerifiedPayment,
    isVerifyEtReceiptAlreadyApproved,
    lockVerifyEtReceipt,
    rejectDuplicateReceiptBeforeManualApproval,
    recordManualDepositApproval,
    submitVerifyEtVerification,
    queueVerifyEtVerification,
    pollVerifyEtRequest,
    extractVerifyEtRequestId,
    mergeVerifyEtStatusPayload,
    logUnknownVerifyEtResponse,
    hasVerifyEtSubmittedStatus,
    getVerifyEtResponseStatusFields,
    getVerifyEtResponseKeyPaths,
    redactVerifyEtPayload,
    logVerifyEtFullSuccessResponse,
    cleanVerifyEtTransactionNumber,
    extractVerifyEtReference,
    verifyEtBankFromProvider,
    verifyEtBankForInput,
    extractVerifyEtDepositInput,
    decodeVerifyEtReceiptQr,
    extractVerifyEtReceiptImageText,
    extractVerifyEtSenderHints,
    normalizeVerifyEtPayload,
    getExplicitVerifyEtDepositFailure,
    normalizeVerifyEtPhone,
    extractVerifyEtPhone,
    extractVerifyEtReceiverAccount,
    verifyEtFallbackCandidateMatchesProvider,
    verifyEtReceiverMatches,
    resolveVerifyEtFallbackCandidates,
    normalizeVerifyEtReceiverProvider,
    getVerifyEtEnvironmentReceiverAccounts,
    scheduleVerifyEtApiRecheck,
    buildVerifyEtPayload,
    findPendingRequest
};
