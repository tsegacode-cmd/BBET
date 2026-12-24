const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { URL } = require('url');
const { dbRun, dbGet, dbExec } = require('../database/db');
const authToken = require('./auth-token');
const { normalizeEthiopianPhone } = require('./ethiopian-phone');
const SMS_PROVIDERS = new Set(['generic', 'ethio-telecom', 'textbee', 'twilio']);
const HTTP_SMS_PROVIDERS = new Set(['generic', 'ethio-telecom']);

function isSupportedSmsProvider(provider) {
    return SMS_PROVIDERS.has(provider);
}

function generateTelegramAccountPassword() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
    return Array.from({ length: 14 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
}

const DEFAULTS = {
    noticeEnabled: false,
    noticeText: '',
    noticeColor: 'orange',
    authFormMode: 'both',
    authPageTitle: 'BETKI BET',
    authPageSubtitle: 'Sign in or create your account to continue',
    loginFormVisible: true,
    signupFormVisible: true,
    telegramButtonVisible: true,
    telegramButtonText: 'Sign up or continue with Telegram',
    telegramQrButtonVisible: false,
    telegramAccountSwitchButtonVisible: false,
    telegramOtpReceiver: '',
    supportTelegramUrl: '',
    supportTelegramContacts: [],
    providers: {
        ethiopia: { enabled: false, provider: 'generic', providerName: '', endpoint: '', apiKeyHeader: 'Authorization', senderId: '', deviceId: '', accountSid: '', from: '', bodyTemplate: '{"to":"{{phone}}","message":"{{message}}"}' },
        international: { enabled: false, provider: 'generic', providerName: '', endpoint: '', apiKeyHeader: 'Authorization', senderId: '', deviceId: '', accountSid: '', from: '', bodyTemplate: '{"to":"{{phone}}","message":"{{message}}"}' }
    },
    telegram: { enabled: false, botUsername: '', miniAppEnabled: false, contactWebhookSecret: '' }
};

dbExec(`
    CREATE TABLE IF NOT EXISTS account_auth_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings_json TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO account_auth_settings (id, settings_json)
    VALUES (1, '{}')
    ON CONFLICT (id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS telegram_user_links (
        telegram_id TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL UNIQUE,
        telegram_username TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    );
    ALTER TABLE telegram_user_links
        ADD COLUMN IF NOT EXISTS telegram_username TEXT NOT NULL DEFAULT '';
`).catch((error) => console.error('[ACCOUNT AUTH] Could not initialize auth tables:', error.message));

function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeSettings(current, incoming) {
    const result = {
        ...DEFAULTS,
        ...current,
        ...incoming,
        providers: { ...DEFAULTS.providers, ...(current.providers || {}), ...(incoming.providers || {}) },
        telegram: { ...DEFAULTS.telegram, ...(current.telegram || {}), ...(incoming.telegram || {}) }
    };
    for (const region of ['ethiopia', 'international']) {
        result.providers[region] = {
            ...DEFAULTS.providers[region],
            ...(current.providers && current.providers[region] || {}),
            ...(incoming.providers && incoming.providers[region] || {})
        };
    }
    return result;
}

async function encrypt(value) {
    if (!value) return '';
    const key = await authToken.getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${encrypted.toString('base64')}`;
}

async function decrypt(value) {
    if (!value) return '';
    const parts = String(value).split('.');
    if (parts.length !== 3) throw new Error('Stored account authentication secret is invalid.');
    const key = await authToken.getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[0], 'base64'));
    decipher.setAuthTag(Buffer.from(parts[1], 'base64'));
    return Buffer.concat([
        decipher.update(Buffer.from(parts[2], 'base64')),
        decipher.final()
    ]).toString('utf8');
}

async function readStoredSettings() {
    const row = await dbGet('SELECT settings_json FROM account_auth_settings WHERE id = $1', [1]);
    let parsed = {};
    try {
        parsed = JSON.parse(row && row.settings_json || '{}');
    } catch (error) {
        console.error('[ACCOUNT AUTH] Could not parse saved settings:', error.message);
    }
    const settings = mergeSettings(DEFAULTS, isObject(parsed) ? parsed : {});
    if (settings.telegramButtonText === 'Continue with Telegram') {
        settings.telegramButtonText = DEFAULTS.telegramButtonText;
    }
    return settings;
}

async function getAccountAuthSettings() {
    const settings = await readStoredSettings();
    for (const region of ['ethiopia', 'international']) {
        settings.providers[region].apiKey = await decrypt(settings.providers[region].apiKeyEncrypted);
        settings.providers[region].accountToken = await decrypt(settings.providers[region].accountTokenEncrypted);
    }
    settings.telegram.botToken = await decrypt(settings.telegram.botTokenEncrypted);
    return settings;
}

function validText(value, maxLength) {
    return typeof value === 'string' && value.length <= maxLength && !/[\u0000-\u001f]/.test(value);
}

async function saveAccountAuthSettings(input) {
    if (!isObject(input) || !isObject(input.providers) || !isObject(input.telegram)) {
        throw new Error('Account authentication settings are incomplete.');
    }
    if (input.authFormMode !== 'both' && input.authFormMode !== 'telegram-only') {
        throw new Error('Choose a supported login form mode.');
    }
    if (typeof input.loginFormVisible !== 'boolean' ||
        typeof input.signupFormVisible !== 'boolean' ||
        typeof input.telegramQrButtonVisible !== 'boolean' ||
        typeof input.telegramAccountSwitchButtonVisible !== 'boolean') {
        throw new Error('Check the authentication visibility settings.');
    }
    if (typeof input.noticeEnabled !== 'boolean' || !validText(input.noticeText, 240) ||
        !['red', 'orange'].includes(input.noticeColor)) {
        throw new Error('Check the auth page notice settings.');
    }
    const authPageTitle = validText(input.authPageTitle || '', 80) ? String(input.authPageTitle).trim() : 'BETKI BET';
    const authPageSubtitle = validText(input.authPageSubtitle || '', 160) ? String(input.authPageSubtitle).trim() : 'Sign in or create your account to continue';
    const telegramButtonText = validText(input.telegramButtonText || '', 80)
        ? String(input.telegramButtonText).trim()
        : 'Sign up or continue with Telegram';
    const telegramOtpReceiver = validText(input.telegramOtpReceiver || '', 80) ? String(input.telegramOtpReceiver).trim() : '';
    const current = await readStoredSettings();
    const supportTelegramContacts = input.supportTelegramContacts === undefined
        ? [input.supportTelegramUrl == null ? current.supportTelegramUrl || '' : input.supportTelegramUrl.trim()].filter(Boolean)
        : input.supportTelegramContacts;
    if (!Array.isArray(supportTelegramContacts) || supportTelegramContacts.length > 6 ||
        supportTelegramContacts.some(url => typeof url !== 'string' || !validText(url, 512) ||
            !isValidTelegramSupportUrl(url.trim()))) {
        throw new Error('Check settings: add up to six valid HTTPS Telegram support links.');
    }
    const normalizedSupportTelegramContacts = supportTelegramContacts.map(url => url.trim());
    const supportTelegramUrl = normalizedSupportTelegramContacts[0] || '';
    if (typeof input.telegram.enabled !== 'boolean' || typeof input.telegram.miniAppEnabled !== 'boolean' ||
        !validText(input.telegram.botUsername || '', 64) ||
        (input.telegram.botUsername && !/^[A-Za-z0-9_]{5,32}$/.test(input.telegram.botUsername.replace(/^@/, '')))) {
        throw new Error('Check the Telegram bot settings.');
    }
    const next = mergeSettings(current, input);
    const savedRegions = {};
    for (const region of ['ethiopia', 'international']) {
        if (!isObject(input.providers[region])) throw new Error(`Check the ${region} OTP provider settings.`);
        const provider = next.providers[region];
        const previousProvider = current.providers[region] || {};
        const retainedApiKeyEncrypted = previousProvider.provider === provider.provider
            ? previousProvider.apiKeyEncrypted || ''
            : '';
        const retainedAccountTokenEncrypted = previousProvider.provider === provider.provider
            ? previousProvider.accountTokenEncrypted || ''
            : '';
        if (typeof provider.enabled !== 'boolean' ||
            !isSupportedSmsProvider(provider.provider) ||
            !validText(provider.providerName || '', 80) ||
            !validText(provider.endpoint || '', 512) ||
            !validText(provider.apiKeyHeader || '', 80) ||
            !validText(provider.senderId || '', 80) ||
            !validText(provider.deviceId || '', 160) ||
            !validText(provider.accountSid || '', 80) ||
            !validText(provider.from || '', 80) ||
            !validText(provider.bodyTemplate || '', 4000)) {
            throw new Error(`Check the ${region} OTP provider settings.`);
        }
        const apiKeyInput = input.providers[region].apiKey;
        const accountTokenInput = input.providers[region].accountToken;
        if (apiKeyInput != null && !validText(apiKeyInput, 2048) ||
            accountTokenInput != null && !validText(accountTokenInput, 2048)) {
            throw new Error(`${region}: API credentials must be printable and 2048 characters or fewer.`);
        }
        const apiKey = typeof apiKeyInput === 'string' ? apiKeyInput.trim() : '';
        const accountToken = typeof accountTokenInput === 'string' ? accountTokenInput.trim() : '';
        const bodyTemplate = provider.bodyTemplate || DEFAULTS.providers[region].bodyTemplate;
        if (provider.enabled) {
            if (HTTP_SMS_PROVIDERS.has(provider.provider)) {
                if (!isPublicHttpsUrl(provider.endpoint) || !isObject(parseBodyTemplate(bodyTemplate))) {
                    throw new Error(`${region}: This SMS provider needs a public HTTPS endpoint and a JSON object request body.`);
                }
                if (provider.provider === 'ethio-telecom' && !(apiKey || retainedApiKeyEncrypted)) {
                    throw new Error(`${region}: Ethio Telecom needs an API key or token.`);
                }
            } else if (provider.provider === 'textbee') {
                if (!provider.deviceId || !(apiKey || retainedApiKeyEncrypted)) {
                    throw new Error(`${region}: TextBee needs a device ID and API key.`);
                }
            } else if (provider.provider === 'twilio') {
                if (!provider.accountSid || !provider.from || !(accountToken || retainedAccountTokenEncrypted)) {
                    throw new Error(`${region}: Twilio needs an account SID, sender number, and auth token.`);
                }
            }
        }
        savedRegions[region] = {
            ...provider,
            providerName: provider.providerName.trim(),
            bodyTemplate,
            apiKeyEncrypted: apiKey ? await encrypt(apiKey) : retainedApiKeyEncrypted,
            accountTokenEncrypted: accountToken ? await encrypt(accountToken) : retainedAccountTokenEncrypted
        };
        delete savedRegions[region].apiKey;
        delete savedRegions[region].accountToken;
    }

    const botToken = input.telegram.botToken;
    if (botToken != null && !validText(botToken, 512)) {
        throw new Error('Telegram bot token must be printable and 512 characters or fewer.');
    }
    if (next.telegram.enabled && (!next.telegram.botUsername || !(botToken || next.telegram.botTokenEncrypted))) {
        throw new Error('Telegram login needs the bot username and bot token.');
    }
    if (next.authFormMode === 'telegram-only' &&
        (!next.telegram.enabled || !(botToken || next.telegram.botTokenEncrypted))) {
        throw new Error('Enable and configure Telegram before hiding password sign-in.');
    }
    const telegram = {
        enabled: next.telegram.enabled,
        botUsername: next.telegram.botUsername.replace(/^@/, ''),
        miniAppEnabled: next.telegram.miniAppEnabled,
        contactWebhookSecret: current.telegram.contactWebhookSecret || '',
        botTokenEncrypted: botToken ? await encrypt(botToken.trim()) : next.telegram.botTokenEncrypted || ''
    };
    const stored = {
        noticeEnabled: next.noticeEnabled,
        noticeText: next.noticeText.trim(),
        noticeColor: next.noticeColor,
        authFormMode: next.authFormMode,
        authPageTitle,
        authPageSubtitle,
        loginFormVisible: input.loginFormVisible,
        signupFormVisible: input.signupFormVisible,
        telegramButtonVisible: Boolean(input.telegramButtonVisible),
        telegramButtonText,
        telegramQrButtonVisible: input.telegramQrButtonVisible,
        telegramAccountSwitchButtonVisible: input.telegramAccountSwitchButtonVisible,
        telegramOtpReceiver,
        supportTelegramUrl,
        supportTelegramContacts: normalizedSupportTelegramContacts,
        providers: savedRegions,
        telegram
    };
    await dbRun(
        `UPDATE account_auth_settings
         SET settings_json = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [JSON.stringify(stored), 1]
    );
    return getAdminAccountAuthSettings();
}

async function saveTelegramContactWebhookSecret(secret) {
    if (!validText(secret, 256) || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
        throw new Error('Telegram webhook secret is invalid.');
    }
    const settings = await readStoredSettings();
    settings.telegram.contactWebhookSecret = secret;
    await dbRun(
        `UPDATE account_auth_settings
         SET settings_json = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [JSON.stringify(settings), 1]
    );
}

function isPublicHttpsUrl(value) {
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            !parsed.search &&
            !parsed.hash &&
            (!parsed.port || parsed.port === '443') &&
            parsed.hostname.includes('.') &&
            !net.isIP(parsed.hostname) &&
            !/(^|\.)localhost$/i.test(parsed.hostname) &&
            !/(^|\.)local$/i.test(parsed.hostname);
    } catch (error) {
        return false;
    }
}

function isValidTelegramSupportUrl(value) {
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:' &&
            ['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me'].includes(parsed.hostname.toLowerCase()) &&
            !parsed.username &&
            !parsed.password &&
            !parsed.port &&
            parsed.pathname.split('/').filter(Boolean).length > 0;
    } catch (error) {
        return false;
    }
}

function parseBodyTemplate(value) {
    try {
        return JSON.parse(value);
    } catch (error) {
        return null;
    }
}

function withoutSecrets(settings) {
    const result = JSON.parse(JSON.stringify(settings));
    for (const region of ['ethiopia', 'international']) {
        const provider = result.providers[region];
        provider.apiKeyConfigured = Boolean(provider.apiKeyEncrypted);
        provider.accountTokenConfigured = Boolean(provider.accountTokenEncrypted);
        delete provider.apiKey;
        delete provider.accountToken;
        delete provider.apiKeyEncrypted;
        delete provider.accountTokenEncrypted;
    }
    result.telegram.botTokenConfigured = Boolean(result.telegram.botTokenEncrypted);
    result.telegram.contactWebhookConfigured = Boolean(result.telegram.contactWebhookSecret);
    delete result.telegram.botToken;
    delete result.telegram.botTokenEncrypted;
    delete result.telegram.contactWebhookSecret;
    return result;
}

async function getAdminAccountAuthSettings() {
    return withoutSecrets(await getAccountAuthSettings());
}

async function getPublicAccountAuthOptions() {
    const settings = await readStoredSettings();
    const providers = {};
    for (const region of ['ethiopia', 'international']) {
        const provider = settings.providers[region];
        providers[region] = Boolean(provider.enabled && (
            provider.provider === 'generic' && provider.endpoint && provider.bodyTemplate ||
            provider.provider === 'ethio-telecom' && provider.endpoint && provider.bodyTemplate && provider.apiKeyEncrypted ||
            provider.provider === 'textbee' && provider.deviceId && provider.apiKeyEncrypted ||
            provider.provider === 'twilio' && provider.accountSid && provider.from && provider.accountTokenEncrypted
        ));
    }
    return {
        smsSignupAvailable: providers.ethiopia || providers.international,
        smsResetAvailable: providers.ethiopia || providers.international,
        smsProviders: providers,
        telegramEnabled: settings.telegram.enabled && Boolean(settings.telegram.botUsername && settings.telegram.botTokenEncrypted),
        telegramBotUsername: settings.telegram.botUsername,
        telegramMiniAppEnabled: settings.telegram.miniAppEnabled,
        telegramContactWebhookConfigured: Boolean(settings.telegram.contactWebhookSecret),
        telegramButtonVisible: settings.telegramButtonVisible !== false,
        telegramButtonText: settings.telegramButtonText || 'Sign up or continue with Telegram',
        loginFormVisible: settings.loginFormVisible !== false,
        signupFormVisible: settings.signupFormVisible !== false,
        telegramQrButtonVisible: settings.telegramQrButtonVisible === true,
        telegramAccountSwitchButtonVisible: settings.telegramAccountSwitchButtonVisible === true,
        telegramOtpReceiver: settings.telegramOtpReceiver || '',
        authFormMode: settings.authFormMode,
        noticeEnabled: settings.noticeEnabled,
        noticeText: settings.noticeText,
        noticeColor: settings.noticeColor,
        authPageTitle: settings.authPageTitle || 'BETKI BET',
        authPageSubtitle: settings.authPageSubtitle || 'Sign in or create your account to continue',
        telegramSupportUrl: isValidTelegramSupportUrl(settings.supportTelegramUrl)
            ? settings.supportTelegramUrl
            : '',
        supportTelegramContacts: (Array.isArray(settings.supportTelegramContacts) && settings.supportTelegramContacts.length
            ? settings.supportTelegramContacts
            : settings.supportTelegramUrl ? [settings.supportTelegramUrl] : [])
            .filter(isValidTelegramSupportUrl)
            .slice(0, 6)
    };
}

function isPrivateAddress(address) {
    if (net.isIPv4(address)) {
        const parts = address.split('.').map(Number);
        return parts[0] === 10 || parts[0] === 127 || parts[0] === 0 || parts[0] >= 224 ||
            (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
            (parts[0] === 169 && parts[1] === 254) ||
            (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
            (parts[0] === 192 && (parts[1] === 168 || parts[1] === 0 || parts[1] === 88)) ||
            (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19 || parts[1] === 51)) ||
            (parts[0] === 203 && parts[1] === 0 && parts[2] === 113);
    }
    if (net.isIPv6(address)) {
        const lower = address.toLowerCase();
        const firstSegment = Number.parseInt(lower.split(':')[0], 16);
        return !Number.isInteger(firstSegment) || (firstSegment & 0xe000) !== 0x2000 ||
            lower.startsWith('2001:db8:') ||
            lower === '::1' || lower === '::' || lower.startsWith('fc') ||
            lower.startsWith('fd') || lower.startsWith('fe80:');
    }
    return true;
}

function replaceTemplateValues(value, variables) {
    if (typeof value === 'string') {
        return value.replace(/\{\{(phone|otp|message|senderId)\}\}/g, (_match, key) => variables[key] || '');
    }
    if (Array.isArray(value)) return value.map(item => replaceTemplateValues(item, variables));
    if (isObject(value)) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceTemplateValues(item, variables)]));
    }
    return value;
}

async function sendOtp(phone, otp, region, provider) {
    const variables = { phone, otp, message: `Your verification code is ${otp}. It expires in 10 minutes.`, senderId: provider.senderId || '' };
    let url;
    let headers = {};
    let body;

    if (provider.provider === 'textbee') {
        url = `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(provider.deviceId)}/send-sms`;
        headers = { 'Content-Type': 'application/json', 'x-api-key': provider.apiKey };
        body = JSON.stringify({ recipients: [phone], message: variables.message });
    } else if (provider.provider === 'twilio') {
        url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(provider.accountSid)}/Messages.json`;
        headers = {
            Authorization: `Basic ${Buffer.from(`${provider.accountSid}:${provider.accountToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        };
        body = new URLSearchParams({ To: phone, From: provider.from, Body: variables.message }).toString();
    } else {
        url = provider.endpoint;
        if (!isPublicHttpsUrl(url)) throw new Error('SMS provider endpoint must use a public HTTPS URL.');
        const parsed = new URL(url);
        const addresses = await dns.lookup(parsed.hostname, { all: true });
        if (!addresses.length || addresses.some(address => isPrivateAddress(address.address))) {
            throw new Error('SMS provider endpoint must resolve to a public server.');
        }
        const headerName = provider.apiKeyHeader || 'Authorization';
        headers = { 'Content-Type': 'application/json' };
        if (provider.apiKey) headers[headerName] = headerName.toLowerCase() === 'authorization' && !/^Bearer\s/i.test(provider.apiKey)
            ? `Bearer ${provider.apiKey}`
            : provider.apiKey;
        body = JSON.stringify(replaceTemplateValues(parseBodyTemplate(provider.bodyTemplate), variables));
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let response;
    try {
        response = await fetch(url, { method: 'POST', headers, body, signal: controller.signal, redirect: 'error' });
    } finally {
        clearTimeout(timeout);
    }
    if (!response.ok) {
        console.error(`[OTP] ${region} provider returned HTTP ${response.status}.`);
        throw new Error('The SMS provider rejected the request. Check the provider configuration and credentials.');
    }
}

async function dispatchOtp(phone, otp) {
    const settings = await getAccountAuthSettings();
    const cleanedPhone = String(phone).replace(/[\s()-]/g, '');
    const isEthiopian = /^(?:09|2519|\+2519)/.test(cleanedPhone);
    const region = isEthiopian ? 'ethiopia' : 'international';
    const provider = settings.providers[region];
    if (!provider.enabled) {
        throw new Error(`SMS OTP is not configured for ${region === 'ethiopia' ? 'Ethiopia' : 'international'} numbers.`);
    }
    await sendOtp(cleanedPhone, otp, region, provider);
    return region;
}

function verifyTelegramLoginPayload(payload, botToken) {
    const now = Math.floor(Date.now() / 1000);
    const authDate = Number(payload && payload.auth_date);
    if (!isObject(payload) || typeof payload.hash !== 'string' || !/^\d+$/.test(String(payload.id || '')) ||
        !authDate || authDate > now + 30 || now - authDate > 300) return false;
    const checkString = Object.keys(payload).filter(key => key !== 'hash')
        .sort().map(key => `${key}=${payload[key]}`).join('\n');
    const secret = crypto.createHash('sha256').update(botToken).digest();
    const expected = crypto.createHmac('sha256', secret).update(checkString).digest();
    let received;
    try { received = Buffer.from(payload.hash, 'hex'); } catch (error) { return false; }
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

function verifyTelegramWidgetPayload(payload, botToken) {
    if (!isObject(payload)) return { valid: false, reason: 'invalid_hash' };

    const fields = Object.fromEntries(
        Object.entries(payload).filter(([, value]) => value !== undefined && value !== null)
    );
    const authDate = Number(fields.auth_date);
    const now = Math.floor(Date.now() / 1000);
    if (Number.isFinite(authDate) && authDate > 0 && now - authDate > 300) {
        return { valid: false, reason: 'expired_auth_date' };
    }
    if (!/^[a-f0-9]{64}$/i.test(String(fields.hash || '')) ||
        !/^\d+$/.test(String(fields.id || '')) ||
        !Number.isSafeInteger(authDate) || authDate <= 0 || authDate > now + 30) {
        return { valid: false, reason: 'invalid_hash' };
    }

    const token = String(botToken || '').trim();
    if (!token) return { valid: false, reason: 'invalid_hash' };
    const checkString = Object.keys(fields).filter(key => key !== 'hash')
        .sort().map(key => `${key}=${fields[key]}`).join('\n');
    const secret = crypto.createHash('sha256').update(token).digest();
    const expected = crypto.createHmac('sha256', secret).update(checkString).digest();
    const received = Buffer.from(fields.hash, 'hex');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
        return { valid: false, reason: 'invalid_hash' };
    }
    return { valid: true };
}

function verifyTelegramMiniAppDataDetailed(initData, botToken) {
    if (typeof initData !== 'string' || !initData.trim()) {
        return { valid: false, reason: 'missing_init_data' };
    }
    if (initData.length > 10000) return { valid: false, reason: 'invalid_hash' };

    const params = new URLSearchParams(initData);
    const entries = Array.from(params.entries());
    const keys = new Set();
    for (const [key] of entries) {
        if (keys.has(key)) return { valid: false, reason: 'invalid_hash' };
        keys.add(key);
    }

    const hash = params.get('hash') || '';
    if (!/^[a-f0-9]{64}$/i.test(hash)) return { valid: false, reason: 'invalid_hash' };

    const authDateValue = params.get('auth_date') || '';
    if (!/^\d+$/.test(authDateValue)) {
        return { valid: false, reason: 'invalid_auth_date' };
    }
    const authDate = Number(authDateValue);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(authDate) || authDate <= 0 || authDate > now + 30) {
        return { valid: false, reason: 'invalid_auth_date' };
    }
    if (now - authDate > 300) return { valid: false, reason: 'expired_auth_date' };

    const token = String(botToken || '').trim();
    if (!token) return { valid: false, reason: 'invalid_hash' };
    const checkString = entries.filter(([key]) => key !== 'hash')
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, value]) => `${key}=${value}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
    const expected = crypto.createHmac('sha256', secret).update(checkString).digest();
    const received = Buffer.from(hash, 'hex');
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
        return { valid: false, reason: 'invalid_hash' };
    }

    try {
        const user = JSON.parse(params.get('user') || 'null');
        if (!isObject(user) || !/^\d+$/.test(String(user.id || ''))) {
            return { valid: false, reason: 'invalid_payload' };
        }
        return { valid: true, user };
    } catch (error) {
        return { valid: false, reason: 'invalid_payload' };
    }
}

function verifyTelegramMiniAppData(initData, botToken) {
    const verification = verifyTelegramMiniAppDataDetailed(initData, botToken);
    return verification.valid ? verification.user : null;
}

function getTelegramMiniAppChallengeId(initData) {
    if (typeof initData !== 'string') return '';
    const params = new URLSearchParams(initData);
    const startParam = params.get('start_param') ||
        params.get('startapp') ||
        params.get('tgWebAppStartParam') ||
        '';
    if (!startParam.startsWith('qr_')) return '';
    const match = startParam.match(/^qr_([a-f0-9]{64})$/i);
    return match ? match[1] : null;
}

function isOwnTelegramContact(contact, telegramUserId) {
    return Boolean(contact && contact.user_id != null &&
        String(contact.user_id) === String(telegramUserId));
}

function normalizeTelegramMiniAppPhone(value) {
    const raw = String(value || '').trim();
    const ethiopian = normalizeEthiopianPhone(raw);
    if (ethiopian) return ethiopian;
    const compact = raw.replace(/[\s().-]/g, '');
    return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

module.exports = {
    getAccountAuthSettings,
    getAdminAccountAuthSettings,
    getPublicAccountAuthOptions,
    saveAccountAuthSettings,
    dispatchOtp,
    verifyTelegramLoginPayload,
    verifyTelegramWidgetPayload,
    verifyTelegramMiniAppData,
    verifyTelegramMiniAppDataDetailed,
    generateTelegramAccountPassword,
    getTelegramMiniAppChallengeId,
    isOwnTelegramContact,
    normalizeTelegramMiniAppPhone,
    saveTelegramContactWebhookSecret,
    isValidTelegramSupportUrl,
    isSupportedSmsProvider,
    DEFAULTS
};
