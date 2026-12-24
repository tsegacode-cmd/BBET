const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
    verifyTelegramLoginPayload,
    verifyTelegramWidgetPayload,
    verifyTelegramMiniAppData,
    verifyTelegramMiniAppDataDetailed,
    generateTelegramAccountPassword,
    getTelegramMiniAppChallengeId,
    isOwnTelegramContact,
    normalizeTelegramMiniAppPhone,
    isSupportedSmsProvider,
    DEFAULTS
} = require('../api-modules/account-auth-config');

const botToken = 'test-bot-token-not-for-production';

function signLoginWidget(payload) {
    const checkString = Object.keys(payload).sort().map(key => `${key}=${payload[key]}`).join('\n');
    const secret = crypto.createHash('sha256').update(botToken).digest();
    return {
        ...payload,
        hash: crypto.createHmac('sha256', secret).update(checkString).digest('hex')
    };
}

function signMiniAppData(params) {
    const checkString = Array.from(params.entries()).sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}=${value}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    params.set('hash', crypto.createHmac('sha256', secret).update(checkString).digest('hex'));
    return params.toString();
}

test('Telegram Login Widget signatures are verified and stale payloads are rejected', () => {
    const payload = signLoginWidget({
        id: '123456789',
        first_name: 'Test',
        auth_date: String(Math.floor(Date.now() / 1000))
    });
    assert.equal(verifyTelegramLoginPayload(payload, botToken), true);
    assert.equal(verifyTelegramLoginPayload({ ...payload, first_name: 'Changed' }, botToken), false);

    const stale = signLoginWidget({ id: '123456789', first_name: 'Test', auth_date: '1' });
    assert.equal(verifyTelegramLoginPayload(stale, botToken), false);
});

test('Telegram widget verification trims the token and excludes null or undefined fields', () => {
    const payload = {
        id: '123456789',
        first_name: 'Test',
        auth_date: String(Math.floor(Date.now() / 1000)),
        nullable_field: null,
        undefined_field: undefined
    };
    const checkString = Object.keys(payload)
        .filter(key => payload[key] !== null && payload[key] !== undefined)
        .sort()
        .map(key => `${key}=${payload[key]}`)
        .join('\n');
    const secret = crypto.createHash('sha256').update(botToken).digest();
    payload.hash = crypto.createHmac('sha256', secret).update(checkString).digest('hex');

    assert.deepEqual(verifyTelegramWidgetPayload(payload, ` ${botToken}\n`), { valid: true });
    assert.deepEqual(
        verifyTelegramWidgetPayload({ ...payload, hash: '0'.repeat(64) }, botToken),
        { valid: false, reason: 'invalid_hash' }
    );
    const expired = signLoginWidget({ id: '123456789', auth_date: '1' });
    assert.deepEqual(verifyTelegramWidgetPayload(expired, botToken), {
        valid: false,
        reason: 'expired_auth_date'
    });
});

test('Telegram Mini App initData requires a valid fresh signature', () => {
    const params = new URLSearchParams({
        auth_date: String(Math.floor(Date.now() / 1000)),
        query_id: 'sample-query',
        user: JSON.stringify({ id: 987654321, first_name: 'Mini' })
    });
    const validData = signMiniAppData(params);
    assert.equal(verifyTelegramMiniAppData(validData, botToken).id, 987654321);

    const tampered = new URLSearchParams(validData);
    tampered.set('user', JSON.stringify({ id: 123, first_name: 'Changed' }));
    assert.equal(verifyTelegramMiniAppData(tampered.toString(), botToken), null);
});

test('Telegram Mini App verification reports missing, expired, malformed, and invalid data reasons', () => {
    assert.deepEqual(verifyTelegramMiniAppDataDetailed('', botToken), {
        valid: false,
        reason: 'missing_init_data'
    });

    const expired = signMiniAppData(new URLSearchParams({
        auth_date: '1',
        user: JSON.stringify({ id: 987654321 })
    }));
    assert.deepEqual(verifyTelegramMiniAppDataDetailed(expired, botToken), {
        valid: false,
        reason: 'expired_auth_date'
    });

    const future = signMiniAppData(new URLSearchParams({
        auth_date: String(Math.floor(Date.now() / 1000) + 60),
        user: JSON.stringify({ id: 987654321 })
    }));
    assert.deepEqual(verifyTelegramMiniAppDataDetailed(future, botToken), {
        valid: false,
        reason: 'invalid_auth_date'
    });

    const malformedUser = signMiniAppData(new URLSearchParams({
        auth_date: String(Math.floor(Date.now() / 1000)),
        user: '{}'
    }));
    assert.deepEqual(verifyTelegramMiniAppDataDetailed(malformedUser, botToken), {
        valid: false,
        reason: 'invalid_payload'
    });

    const invalidHash = new URLSearchParams(expired);
    invalidHash.set('auth_date', String(Math.floor(Date.now() / 1000)));
    assert.deepEqual(
        verifyTelegramMiniAppDataDetailed(invalidHash.toString(), botToken),
        { valid: false, reason: 'invalid_hash' }
    );
});

test('Telegram QR start parameters are extracted only when valid', () => {
    const challengeId = 'a'.repeat(64);
    assert.equal(getTelegramMiniAppChallengeId(`start_param=qr_${challengeId}`), challengeId);
    assert.equal(getTelegramMiniAppChallengeId(`startapp=qr_${challengeId}`), challengeId);
    assert.equal(getTelegramMiniAppChallengeId(`tgWebAppStartParam=qr_${challengeId}`), challengeId);
    assert.equal(getTelegramMiniAppChallengeId('start_param=auth'), '');
    assert.equal(getTelegramMiniAppChallengeId('start_param=qr_invalid'), null);
});

test('Telegram contact sign-up accepts only the sender contact and normalizes phone numbers', () => {
    assert.equal(isOwnTelegramContact({ user_id: 123 }, '123'), true);
    assert.equal(isOwnTelegramContact({ user_id: 456 }, '123'), false);
    assert.equal(isOwnTelegramContact({ phone_number: '+251911123456' }, '123'), false);
    assert.equal(normalizeTelegramMiniAppPhone('09 11 123 456'), '+251911123456');
    assert.equal(normalizeTelegramMiniAppPhone('+1 (202) 555-0123'), '+12025550123');
    assert.equal(normalizeTelegramMiniAppPhone('not a phone'), null);
});

test('Telegram account passwords are readable, random strings with the requested length', () => {
    const first = generateTelegramAccountPassword();
    const second = generateTelegramAccountPassword();
    assert.equal(first.length, 14);
    assert.match(first, /^[A-HJ-NP-Za-km-z2-9!@#$%]+$/);
    assert.notEqual(first, second);
});

test('SMS OTP accepts built-in and custom provider transports', () => {
    for (const provider of ['ethio-telecom', 'generic', 'textbee', 'twilio']) {
        assert.equal(isSupportedSmsProvider(provider), true);
    }
    assert.equal(isSupportedSmsProvider('unknown-provider'), false);
});

test('auth visibility defaults keep password forms on and Telegram extras off', () => {
    assert.equal(DEFAULTS.loginFormVisible, true);
    assert.equal(DEFAULTS.signupFormVisible, true);
    assert.equal(DEFAULTS.telegramQrButtonVisible, false);
    assert.equal(DEFAULTS.telegramAccountSwitchButtonVisible, false);
    assert.equal(DEFAULTS.telegramButtonText, 'Sign up or continue with Telegram');
});
