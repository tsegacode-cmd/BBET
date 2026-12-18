const express = require('express');
const { pool } = require('../database/db');
const crypto = require('crypto');
const authToken = require('./auth-token');
const getSiteBrandName = require('./site-brand-name');
const paymentLimits = require('./payment-limits');

const router = express.Router();
const READ_ROLES = new Set(['superroot', 'admin', 'finisher', 'it', 'auditor']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'finisher']);
const PROVIDERS = [
    { id: 'santimpay', name: 'SantimPay', credentialEnv: ['SANTIMPAY_API_KEY', 'SANTIMPAY_PRIVATE_KEY'], adapterAvailable: false, withdrawalsAvailable: false },
    { id: 'chapa', name: 'Chapa', credentialEnv: ['CHAPA_SECRET_KEY'], adapterAvailable: true, withdrawalsAvailable: false },
    { id: 'lakipay', name: 'LakiPay', credentialEnv: ['LAKIPAY_API_KEY'], adapterAvailable: true, withdrawalsAvailable: false },
    { id: 'kachapay', name: 'KachaPay', credentialEnv: ['KACHAPAY_API_KEY'], adapterAvailable: false, withdrawalsAvailable: false },
    { id: 'cbe-birr', name: 'CBE Birr', credentialEnv: ['CBE_BIRR_API_KEY'], adapterAvailable: false, withdrawalsAvailable: false },
    { id: 'telebirr', name: 'Telebirr', credentialEnv: ['TELEBIRR_APP_ID', 'TELEBIRR_APP_KEY'], adapterAvailable: false, withdrawalsAvailable: false }
];
let initializationPromise;

router.use(express.json({ limit: '32kb' }));

async function pgQuery(client, sql, params = []) {
    const result = await client.query(sql, params);
    return { ...result, changes: result.rowCount };
}

async function pgOne(client, sql, params = []) {
    const { rows } = await client.query(sql, params);
    return rows[0];
}

async function automaticPaymentsEnabled(db) {
    const setting = await pgOne(db, "SELECT value FROM deposit_settings WHERE key = 'automatic_payments_enabled'");
    return !setting || setting.value !== 'false';
}

async function initialize(db) {
    if (!initializationPromise) {
        initializationPromise = (async () => {
            await pgQuery(db, `CREATE TABLE IF NOT EXISTS payment_gateway_settings (
            provider_id TEXT PRIMARY KEY,
            config_json TEXT NOT NULL,
            updated_by TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`);
            await pgQuery(db, `CREATE TABLE IF NOT EXISTS gateway_payment_transactions (
                id BIGSERIAL PRIMARY KEY,
                tx_ref TEXT NOT NULL UNIQUE,
                provider_id TEXT NOT NULL,
                user_id BIGINT NOT NULL,
                amount REAL NOT NULL,
                currency TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                checkout_url TEXT,
                provider_reference TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )`);
        })().catch(error => {
            initializationPromise = null;
            throw error;
        });
    }
    return initializationPromise;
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
                    message: error || 'You do not have permission to manage payment gateways'
                });
            }
            req.rootAdmin = claims;
            next();
        });
    };
}

function defaultConfig() {
    return {
        enabled: false,
        mode: 'sandbox',
        merchantId: '',
        apiBaseUrl: '',
        checkoutUrl: '',
        callbackUrl: '',
        returnUrl: '',
        docsUrl: '',
        currency: 'ETB',
        depositsEnabled: true,
        withdrawalsEnabled: false,
        minimumAmount: 10,
        maximumAmount: 100000,
        depositFeePercent: 0,
        withdrawalFeePercent: 0
    };
}

function normalizeConfig(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'Payment gateway settings are required' };
    }
    const mode = input.mode === 'live' ? 'live' : input.mode === 'sandbox' ? 'sandbox' : null;
    if (!mode) return { error: 'Choose sandbox or live mode' };

    const config = {
        enabled: input.enabled === true,
        mode,
        merchantId: String(input.merchantId || '').trim().slice(0, 160),
        apiBaseUrl: String(input.apiBaseUrl || '').trim().slice(0, 500),
        checkoutUrl: String(input.checkoutUrl || '').trim().slice(0, 500),
        callbackUrl: String(input.callbackUrl || '').trim().slice(0, 500),
        returnUrl: String(input.returnUrl || '').trim().slice(0, 500),
        docsUrl: String(input.docsUrl || '').trim().slice(0, 500),
        currency: String(input.currency || 'ETB').trim().toUpperCase(),
        depositsEnabled: input.depositsEnabled !== false,
        withdrawalsEnabled: input.withdrawalsEnabled === true,
        minimumAmount: Number(input.minimumAmount),
        maximumAmount: Number(input.maximumAmount),
        depositFeePercent: Number(input.depositFeePercent),
        withdrawalFeePercent: Number(input.withdrawalFeePercent)
    };

    for (const key of ['apiBaseUrl', 'checkoutUrl', 'callbackUrl', 'returnUrl', 'docsUrl']) {
        if (!config[key]) continue;
        let url;
        try {
            url = new URL(config[key]);
        } catch (error) {
            return { error: `${key.replace(/([A-Z])/g, ' $1')} must be a valid URL` };
        }
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
            return { error: `${key.replace(/([A-Z])/g, ' $1')} must use HTTPS` };
        }
    }

    if (!/^[A-Z]{3}$/.test(config.currency)) return { error: 'Currency must be a 3-letter code' };
    if (!Number.isFinite(config.minimumAmount) || config.minimumAmount <= 0 ||
        !Number.isFinite(config.maximumAmount) || config.maximumAmount < config.minimumAmount) {
        return { error: 'Enter valid minimum and maximum transaction amounts' };
    }
    for (const key of ['depositFeePercent', 'withdrawalFeePercent']) {
        if (!Number.isFinite(config[key]) || config[key] < 0 || config[key] > 100) {
            return { error: 'Fees must be between 0 and 100 percent' };
        }
    }
    return { config };
}

function presentProvider(provider, config, includeAdminDetails) {
    const livePaymentsEnabled = provider.id === 'chapa'
        ? process.env.CHAPA_LIVE_PAYMENTS_ENABLED === 'true'
        : provider.id === 'lakipay' && process.env.LAKIPAY_LIVE_PAYMENTS_ENABLED === 'true';
    const envReady = provider.credentialEnv.every(name => Boolean(process.env[name]));
    const settingsReady = ['chapa', 'lakipay'].includes(provider.id)
        ? Boolean(config.enabled && config.returnUrl)
        : Boolean(config.enabled && config.merchantId && config.apiBaseUrl &&
            config.checkoutUrl && config.callbackUrl && config.returnUrl);
    const liveModeReady = provider.id === 'chapa'
        ? config.mode !== 'live' || livePaymentsEnabled
        : provider.id !== 'lakipay' || config.mode === 'live' && livePaymentsEnabled;
    const active = envReady && settingsReady && provider.adapterAvailable && liveModeReady;
    const result = {
        id: provider.id,
        name: provider.name,
        active,
        enabled: config.enabled,
        mode: config.mode,
        currency: config.currency,
        depositsEnabled: config.depositsEnabled,
        withdrawalsEnabled: provider.withdrawalsAvailable && config.withdrawalsEnabled,
        withdrawalsAvailable: provider.withdrawalsAvailable,
        livePaymentsEnabled,
        minimumAmount: config.minimumAmount,
        maximumAmount: config.maximumAmount,
        depositFeePercent: config.depositFeePercent,
        withdrawalFeePercent: config.withdrawalFeePercent,
        status: active ? 'ready' : !config.enabled ? 'disabled' :
            provider.id === 'lakipay' && config.mode !== 'live' ? 'sandbox-not-supported' :
                ['chapa', 'lakipay'].includes(provider.id) && config.mode === 'live' && !livePaymentsEnabled ? 'live-credit-gate-required' :
                    !envReady ? 'credentials-required' : !provider.adapterAvailable ? 'adapter-required' : 'configuration-incomplete'
    };
    if (includeAdminDetails) {
        result.merchantId = config.merchantId;
        result.apiBaseUrl = config.apiBaseUrl;
        result.checkoutUrl = config.checkoutUrl;
        result.callbackUrl = config.callbackUrl;
        result.returnUrl = config.returnUrl;
        result.docsUrl = config.docsUrl;
        result.credentials = provider.credentialEnv.map(name => ({ name, configured: Boolean(process.env[name]) }));
        result.adapterAvailable = provider.adapterAvailable;
    }
    return result;
}

async function loadProviderSettings(db) {
    const { rows } = await db.query('SELECT provider_id, config_json FROM payment_gateway_settings');
    const configs = new Map(rows.map(row => {
        try {
            return [row.provider_id, { ...defaultConfig(), ...JSON.parse(row.config_json) }];
        } catch (error) {
            console.error(`Invalid saved settings for payment provider ${row.provider_id}:`, error.message);
            return [row.provider_id, defaultConfig()];
        }
    }));
    return PROVIDERS.map(provider => {
        const config = configs.get(provider.id) || defaultConfig();
        if (provider.id === 'chapa') {
            config.apiBaseUrl = config.apiBaseUrl || 'https://api.chapa.co/v1';
            config.checkoutUrl = config.checkoutUrl || 'https://api.chapa.co/v1/transaction/initialize';
            config.docsUrl = config.docsUrl || 'https://developer.chapa.co/integrations/accept-payments';
        } else if (provider.id === 'lakipay') {
            config.apiBaseUrl = config.apiBaseUrl || 'https://api.lakipay.co/api/v2';
            config.checkoutUrl = config.checkoutUrl || 'https://api.lakipay.co/api/v2/payment/checkout';
            config.docsUrl = config.docsUrl || 'https://reference.lakipay.co/';
        }
        return { provider, config };
    });
}

function getAppClaims(req, res) {
    const authorization = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    return new Promise(resolve => {
        authToken.verify(authorization, (claims, error) => {
            const userId = Number(claims && claims.uid);
            if (error || !claims || claims.scope !== 'app' || !Number.isSafeInteger(userId) || userId <= 0) {
                res.status(401).json({ success: false, message: error || 'Sign in to make a payment' });
                return resolve(null);
            }
            resolve({ userId });
        });
    });
}

function requestChapa(url, options) {
    return fetch(url, options).then(async response => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload || payload.status !== 'success') {
            const message = payload && (payload.message || payload.detail);
            throw new Error(message || `Chapa request failed (${response.status})`);
        }
        return payload;
    });
}

function requestLakipay(url, options) {
    return fetch(url, { ...options, redirect: 'error' }).then(async response => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload || payload.success === false) {
            const details = payload && (payload.message || payload.error && payload.error.message);
            throw new Error(details || `LakiPay request failed (${response.status})`);
        }
        return payload;
    });
}

function validCheckoutUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === 'checkout.chapa.co';
    } catch (error) {
        return false;
    }
}

function validLakipayCheckoutUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
    } catch (error) {
        return false;
    }
}

async function settleVerifiedDeposit(payment, data, mode, providerName, referenceField) {
    if (!data || String(data.status || '').toLowerCase() !== 'success') {
        throw new Error(`${providerName} has not confirmed this payment as successful`);
    }
    if (String(data[referenceField] || '') !== payment.tx_ref) {
        throw new Error(`${providerName} transaction reference does not match`);
    }
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || Math.abs(amount - payment.amount) >= 0.01 ||
        String(data.currency || '').toUpperCase() !== payment.currency) {
        throw new Error(`${providerName} payment amount or currency does not match the request`);
    }

    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const currentResult = await client.query(
            'SELECT * FROM gateway_payment_transactions WHERE tx_ref = $1 FOR UPDATE',
            [payment.tx_ref]
        );
        const current = currentResult.rows[0];
        if (!current) throw new Error('Payment transaction was not found');
        if (current.status === 'completed') {
            await client.query('COMMIT');
            transactionStarted = false;
            return { alreadyCompleted: true, amount: current.amount, status: current.status };
        }
        if (current.status === 'sandbox_completed') {
            await client.query('COMMIT');
            transactionStarted = false;
            return { alreadyCompleted: true, amount: current.amount, status: current.status };
        }
        if (current.status !== 'pending') throw new Error('Payment transaction is not pending');

        if (mode === 'sandbox') {
            await client.query(`UPDATE gateway_payment_transactions
                SET status = 'sandbox_completed', provider_reference = $1, updated_at = CURRENT_TIMESTAMP
                WHERE tx_ref = $2 AND status = 'pending'`,
            [String(data.reference || data.id || ''), current.tx_ref]);
            await client.query('COMMIT');
            transactionStarted = false;
            return { alreadyCompleted: false, amount: current.amount, status: 'sandbox_completed' };
        }

        const userResult = await client.query(
            'SELECT id, balance FROM users WHERE id = $1 FOR UPDATE',
            [current.user_id]
        );
        const user = userResult.rows[0];
        if (!user) throw new Error('Payment account was not found');
        const before = Number(user.balance) || 0;
        const after = Math.round((before + current.amount + Number.EPSILON) * 100) / 100;
        await client.query('UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [after, current.user_id]);
        await client.query(`INSERT INTO transactions
            (user_id, transaction_type, amount, balance_before, balance_after, description, status, reference_id)
            VALUES ($1, 'deposit', $2, $3, $4, $5, 'completed', $6)`,
        [current.user_id, current.amount, before, after, `${providerName} payment ${current.tx_ref}`, current.tx_ref]);
        await client.query(`UPDATE gateway_payment_transactions
            SET status = 'completed', provider_reference = $1, updated_at = CURRENT_TIMESTAMP
            WHERE tx_ref = $2 AND status = 'pending'`,
        [String(data.reference || data.id || current.provider_reference || ''), current.tx_ref]);
        await client.query('COMMIT');
        transactionStarted = false;
        return { alreadyCompleted: false, amount: current.amount, balance: after, status: 'completed' };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error(`Could not roll back ${providerName} payment settlement:`, rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

router.get('/providers', async (req, res) => {
    const db = pool;
    try {
        await initialize(db);
        const items = await loadProviderSettings(db);
        const automaticEnabled = await automaticPaymentsEnabled(db);
        const limits = await paymentLimits.getWalletPaymentLimits();
        res.json({
            success: true,
            automaticPaymentsEnabled: automaticEnabled,
            providers: automaticEnabled
                ? items.map(({ provider, config }) => {
                    const presented = presentProvider(provider, config, false);
                    presented.minimumAmount = Math.max(config.minimumAmount, limits.depositMinimum);
                    presented.maximumAmount = Math.min(config.maximumAmount, limits.depositMaximum);
                    presented.withdrawalMinimumAmount = limits.withdrawalMinimum;
                    presented.withdrawalMaximumAmount = limits.withdrawalMaximum;
                    return presented;
                }).filter(provider => provider.active && provider.minimumAmount <= provider.maximumAmount)
                : []
        });
    } catch (error) {
        console.error('Could not load active payment gateways:', error.message);
        res.status(500).json({ success: false, message: 'Could not load payment gateways' });
    }
});

router.post('/:providerId/checkout', async (req, res) => {
    const providerId = req.params.providerId;
    if (!['chapa', 'lakipay'].includes(providerId)) {
        return res.status(501).json({ success: false, message: 'This provider has no verified checkout adapter yet' });
    }
    const claims = await getAppClaims(req, res);
    if (!claims) return;
    const amount = Number(req.body && req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) {
        return res.status(400).json({ success: false, message: 'Enter a valid payment amount' });
    }

    const db = pool;
    try {
        await initialize(db);
        if (!(await automaticPaymentsEnabled(db))) {
            return res.status(503).json({ success: false, message: 'Automatic payments are currently disabled' });
        }
        const rows = await loadProviderSettings(db);
        const item = rows.find(row => row.provider.id === providerId);
        if (!item || !presentProvider(item.provider, item.config, false).active) {
            return res.status(503).json({ success: false, message: `${item ? item.provider.name : 'Payment provider'} is not fully configured for customer payments` });
        }
        const limits = await paymentLimits.getWalletPaymentLimits();
        const limitError = await paymentLimits.walletAmountLimitMessage('deposit', amount, limits);
        if (limitError) return res.status(400).json({ success: false, message: limitError });
        if (!item.config.depositsEnabled || amount < item.config.minimumAmount || amount > item.config.maximumAmount) {
            return res.status(400).json({ success: false, message: 'Amount is outside this provider’s enabled deposit limits' });
        }

        const user = await pgOne(db, 'SELECT * FROM users WHERE id = $1', [claims.userId]);
        if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
            return res.status(403).json({ success: false, message: 'Active customer account not found' });
        }
        const rawPhone = String(user.phone || '').replace(/\D/g, '');
        const localPhone = rawPhone.startsWith('251')
            ? `0${rawPhone.slice(3)}`
            : rawPhone.startsWith('9') || rawPhone.startsWith('7') ? `0${rawPhone}` : rawPhone;
        const internationalPhone = rawPhone.startsWith('251')
            ? rawPhone
            : rawPhone.startsWith('0') ? `251${rawPhone.slice(1)}` : /^(9|7)\d{8}$/.test(rawPhone) ? `251${rawPhone}` : '';
        const txRef = `gobez-${crypto.randomUUID()}`;
        const siteName = getSiteBrandName();
        const depositTitle = siteName ? `${siteName} wallet deposit` : 'Wallet deposit';

        if (providerId === 'chapa') {
            const email = String(user.email || '').trim();
            const fullName = String(user.full_name || user.fullname || user.name || user.username || '').trim();
            const nameParts = fullName.split(/\s+/).filter(Boolean);
            if (!email || !nameParts.length || !/^(09|07)\d{8}$/.test(localPhone)) {
                return res.status(400).json({ success: false, message: 'Your account needs a valid email, full name, and Ethiopian phone number before using Chapa' });
            }
        }

        await pgQuery(db, `INSERT INTO gateway_payment_transactions
            (tx_ref, provider_id, user_id, amount, currency, status)
            VALUES ($1, $2, $3, $4, $5, 'pending')`,
        [txRef, providerId, claims.userId, amount, item.config.currency]);

        let initialized;
        try {
            if (providerId === 'chapa') {
                const email = String(user.email || '').trim();
                const fullName = String(user.full_name || user.fullname || user.name || user.username || '').trim();
                const nameParts = fullName.split(/\s+/).filter(Boolean);
                initialized = await requestChapa('https://api.chapa.co/v1/transaction/initialize', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}`,
                        'Content-Type': 'application/json',
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({
                        amount: String(amount.toFixed(2)),
                        currency: item.config.currency,
                        email,
                        first_name: nameParts[0],
                        last_name: nameParts.slice(1).join(' ') || nameParts[0],
                        phone_number: localPhone,
                        tx_ref: txRef,
                        return_url: item.config.returnUrl,
                        customization: {
                            title: depositTitle,
                            description: `Wallet deposit for ${user.username || email}`
                        }
                    })
                });
            } else {
                const successUrl = new URL(item.config.returnUrl);
                successUrl.searchParams.set('provider', 'lakipay');
                successUrl.searchParams.set('tx_ref', txRef);
                successUrl.searchParams.set('status', 'success');
                const failedUrl = new URL(item.config.returnUrl);
                failedUrl.searchParams.set('provider', 'lakipay');
                failedUrl.searchParams.set('tx_ref', txRef);
                failedUrl.searchParams.set('status', 'failed');
                initialized = await requestLakipay('https://api.lakipay.co/api/v2/payment/checkout', {
                    method: 'POST',
                    headers: {
                        'X-API-Key': process.env.LAKIPAY_API_KEY,
                        'Content-Type': 'application/json',
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({
                        amount,
                        currency: item.config.currency,
                        description: depositTitle,
                        ...(internationalPhone ? { phone_number: internationalPhone } : {}),
                        redirects: { success: successUrl.toString(), failed: failedUrl.toString() },
                        reference: txRef,
                        supported_mediums: ['TELEBIRR', 'CBE']
                    })
                });
            }
        } catch (error) {
            await pgQuery(db, `UPDATE gateway_payment_transactions
                SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE tx_ref = $1 AND status = 'pending'`, [txRef]);
            console.error(`Could not initialize ${item.provider.name} checkout:`, error.message);
            return res.status(502).json({ success: false, message: `${item.provider.name} could not start the checkout. Please try again later.` });
        }

        const data = initialized.data || initialized;
        const checkoutUrl = providerId === 'chapa' ? data.checkout_url : data.payment_url;
        const providerReference = providerId === 'lakipay'
            ? data.lakipay_transaction_id
            : null;
        const validUrl = providerId === 'chapa'
            ? validCheckoutUrl(checkoutUrl)
            : validLakipayCheckoutUrl(checkoutUrl);
        if (!validUrl || providerId === 'lakipay' && !providerReference) {
            await pgQuery(db, `UPDATE gateway_payment_transactions
                SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE tx_ref = $1 AND status = 'pending'`, [txRef]);
            console.error(`${item.provider.name} returned an invalid checkout link or transaction ID`);
            return res.status(502).json({ success: false, message: `${item.provider.name} returned an invalid checkout response` });
        }
        await pgQuery(db, `UPDATE gateway_payment_transactions SET checkout_url = $1, provider_reference = $2,
            updated_at = CURRENT_TIMESTAMP WHERE tx_ref = $3`,
        [checkoutUrl, providerReference, txRef]);
        res.json({ success: true, checkoutUrl, txRef });
    } catch (error) {
        console.error(`Could not create ${providerId} checkout:`, error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not create payment checkout' });
    }
});

router.post('/transactions/:providerId/verify', async (req, res) => {
    const providerId = req.params.providerId;
    if (!['chapa', 'lakipay'].includes(providerId)) {
        return res.status(404).json({ success: false, message: 'Payment provider verification is unavailable' });
    }
    const claims = await getAppClaims(req, res);
    if (!claims) return;
    const txRef = typeof (req.body && req.body.tx_ref) === 'string' ? req.body.tx_ref.trim() : '';
    if (!/^gobez-[0-9a-f-]{36}$/i.test(txRef)) {
        return res.status(400).json({ success: false, message: 'Invalid payment transaction reference' });
    }

    const db = pool;
    try {
        await initialize(db);
        const payment = await pgOne(db, `SELECT * FROM gateway_payment_transactions
            WHERE tx_ref = $1 AND provider_id = $2 AND user_id = $3`, [txRef, providerId, claims.userId]);
        if (!payment) return res.status(404).json({ success: false, message: 'Payment request not found' });
        if (payment.status === 'sandbox_completed') {
            return res.json({ success: true, status: 'sandbox_completed', amount: payment.amount, balance: null });
        }
        if (payment.status === 'completed') {
            const user = await pgOne(db, 'SELECT balance FROM users WHERE id = $1', [claims.userId]);
            return res.json({ success: true, status: 'completed', amount: payment.amount, balance: Number(user && user.balance) || 0 });
        }
        if (payment.status !== 'pending') {
            return res.status(409).json({ success: false, status: payment.status, message: 'This payment request is no longer pending' });
        }

        let verified;
        let data;
        if (providerId === 'chapa') {
            verified = await requestChapa(`https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(txRef)}`, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${process.env.CHAPA_SECRET_KEY}`,
                    Accept: 'application/json'
                }
            });
            data = verified.data;
        } else {
            if (!payment.provider_reference) {
                throw new Error('LakiPay transaction ID is missing; the payment cannot be verified');
            }
            verified = await requestLakipay(`https://api.lakipay.co/api/v2/payment/transaction/${encodeURIComponent(payment.provider_reference)}`, {
                method: 'GET',
                headers: {
                    'X-API-Key': process.env.LAKIPAY_API_KEY,
                    Accept: 'application/json'
                }
            });
            data = verified.data || verified;
        }
        const settings = await pgOne(db, 'SELECT config_json FROM payment_gateway_settings WHERE provider_id = $1', [providerId]);
        const providerConfig = settings ? { ...defaultConfig(), ...JSON.parse(settings.config_json) } : defaultConfig();
        const livePaymentsEnabled = providerId === 'chapa'
            ? process.env.CHAPA_LIVE_PAYMENTS_ENABLED === 'true'
            : process.env.LAKIPAY_LIVE_PAYMENTS_ENABLED === 'true';
        const providerStatus = String(data && data.status || '').toLowerCase();
        if (['pending', 'initiated'].includes(providerStatus)) {
            return res.status(202).json({
                success: true,
                status: 'pending',
                amount: payment.amount,
                message: 'Payment is still processing. Check again shortly.'
            });
        }
        if (['failed', 'expired', 'canceled', 'refunded'].includes(providerStatus)) {
            await pgQuery(db, `UPDATE gateway_payment_transactions
                SET status = 'failed', updated_at = CURRENT_TIMESTAMP
                WHERE tx_ref = $1 AND status = 'pending'`, [txRef]);
            return res.status(409).json({
                success: false,
                status: 'failed',
                message: 'The provider reports that this payment did not complete.'
            });
        }
        const settlementMode = providerConfig.mode === 'live' && livePaymentsEnabled
            ? 'live'
            : 'sandbox';
        const settled = await settleVerifiedDeposit(
            payment,
            data,
            settlementMode,
            providerId === 'chapa' ? 'Chapa' : 'LakiPay',
            providerId === 'chapa' ? 'tx_ref' : 'reference'
        );
        if (settled.status === 'sandbox_completed') {
            return res.json({ success: true, status: 'sandbox_completed', amount: settled.amount, balance: null });
        }
        const user = await pgOne(db, 'SELECT balance FROM users WHERE id = $1', [claims.userId]);
        res.json({
            success: true,
            status: settled.status,
            amount: settled.amount,
            balance: Number(user && user.balance) || settled.balance || 0
        });
    } catch (error) {
        console.error(`${providerId} payment verification failed:`, error.message);
        if (!res.headersSent) res.status(409).json({ success: false, message: error.message || 'Payment is not verified yet' });
    }
});

router.get('/admin/providers', requireRootAdmin(), async (req, res) => {
    const db = pool;
    try {
        await initialize(db);
        const items = await loadProviderSettings(db);
        res.json({
            success: true,
            providers: items.map(({ provider, config }) => presentProvider(provider, config, true))
        });
    } catch (error) {
        console.error('Could not load payment gateway settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load payment gateway settings' });
    }
});

router.put('/admin/providers/:providerId', requireRootAdmin(true), async (req, res) => {
    const provider = PROVIDERS.find(item => item.id === req.params.providerId);
    if (!provider) return res.status(404).json({ success: false, message: 'Unknown payment provider' });
    const normalized = normalizeConfig(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });

    const db = pool;
    try {
        await initialize(db);
        await pgQuery(db, `INSERT INTO payment_gateway_settings (provider_id, config_json, updated_by, updated_at)
            VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
            ON CONFLICT(provider_id) DO UPDATE SET
                config_json = excluded.config_json,
                updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP`,
        [provider.id, JSON.stringify(normalized.config), String(req.rootAdmin.uname || 'admin')]);
        res.json({
            success: true,
            provider: presentProvider(provider, normalized.config, true),
            message: provider.adapterAvailable
                ? 'Payment provider settings saved'
                : 'Settings saved. This provider remains unavailable until its verified server adapter and credentials are configured.'
        });
    } catch (error) {
        console.error(`Could not save ${provider.id} gateway settings:`, error.message);
        res.status(500).json({ success: false, message: 'Could not save payment gateway settings' });
    }
});

router.get('/admin/limits', requireRootAdmin(), async (req, res) => {
    try {
        res.json({ success: true, limits: await paymentLimits.getWalletPaymentLimits() });
    } catch (error) {
        console.error('Could not load wallet payment limits:', error.message);
        res.status(500).json({ success: false, message: 'Could not load wallet payment limits' });
    }
});

router.put('/admin/limits', requireRootAdmin(true), async (req, res) => {
    const normalized = paymentLimits.normalizeWalletPaymentLimits(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });

    try {
        await paymentLimits.saveWalletPaymentLimits(normalized.limits);
        res.json({
            success: true,
            limits: normalized.limits,
            message: 'Deposit and withdrawal limits saved and applied to all payment methods.'
        });
    } catch (error) {
        console.error('Could not save wallet payment limits:', error.message);
        res.status(500).json({ success: false, message: 'Could not save wallet payment limits' });
    }
});

module.exports = router;
