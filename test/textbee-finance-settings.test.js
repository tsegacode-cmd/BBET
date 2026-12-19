const test = require('node:test');
const assert = require('node:assert/strict');
const {
    DEFAULT_FINANCE_SETTINGS,
    normalizeFinanceSettings
} = require('../api-modules/textbee-payment-api');

test('Finance API settings normalize and persist all fee, OTP, and callback fields', () => {
    const result = normalizeFinanceSettings({
        depositFees: { flatEtb: 4, percent: 2.5 },
        otp: { length: 8, expirySeconds: 240, template: 'Code {otp}; {minutes} min.' },
        paymentCallback: '/api/payment/verify'
    }, DEFAULT_FINANCE_SETTINGS);

    assert.deepEqual(result, {
        settings: {
            depositFees: { flatEtb: 4, percent: 2.5 },
            otp: { length: 8, expirySeconds: 240, template: 'Code {otp}; {minutes} min.' },
            paymentCallback: '/api/payment/verify'
        }
    });
});

test('Finance API settings reject invalid fee, OTP, and external callback values', () => {
    assert.match(normalizeFinanceSettings({
        depositFees: { flatEtb: -1, percent: 2 },
        otp: DEFAULT_FINANCE_SETTINGS.otp,
        paymentCallback: '/api/payment/callback'
    }, DEFAULT_FINANCE_SETTINGS).error, /deposit fees/i);
    assert.match(normalizeFinanceSettings({
        depositFees: DEFAULT_FINANCE_SETTINGS.depositFees,
        otp: { ...DEFAULT_FINANCE_SETTINGS.otp, length: 3 },
        paymentCallback: '/api/payment/callback'
    }, DEFAULT_FINANCE_SETTINGS).error, /OTP length/i);
    assert.match(normalizeFinanceSettings({
        depositFees: DEFAULT_FINANCE_SETTINGS.depositFees,
        otp: DEFAULT_FINANCE_SETTINGS.otp,
        paymentCallback: 'https://outside.example/callback'
    }, DEFAULT_FINANCE_SETTINGS).error, /local path/i);
});
