const assert = require('node:assert/strict');
const test = require('node:test');
const {
    amountLimitMessage,
    getEffectivePaymentLimits,
    normalizePaymentLimitOverrides
} = require('../api-modules/agent-payment-limits');

const globalLimits = {
    depositMinimum: 10,
    depositMaximum: 50000,
    withdrawalMinimum: 20,
    withdrawalMaximum: 40000
};

test('blank per-account limits inherit the global limits', () => {
    const result = normalizePaymentLimitOverrides({
        depositMinimum: '',
        depositMaximum: '',
        withdrawalMinimum: null,
        withdrawalMaximum: null
    }, globalLimits, 'COREPAY');

    assert.deepEqual(result.limits, {
        depositMinimum: null,
        depositMaximum: null,
        withdrawalMinimum: null,
        withdrawalMaximum: null
    });
    assert.deepEqual(getEffectivePaymentLimits(globalLimits, result.limits), globalLimits);
});

test('per-account COREPAY limits narrow the global bounds and reject out-of-range amounts', () => {
    const result = normalizePaymentLimitOverrides({
        depositMinimum: 100,
        depositMaximum: 25000,
        withdrawalMinimum: 50,
        withdrawalMaximum: 30000
    }, globalLimits, 'COREPAY');
    const effectiveLimits = getEffectivePaymentLimits(globalLimits, result.limits);

    assert.equal(result.error, undefined);
    assert.deepEqual(effectiveLimits, {
        depositMinimum: 100,
        depositMaximum: 25000,
        withdrawalMinimum: 50,
        withdrawalMaximum: 30000
    });
    assert.equal(amountLimitMessage('deposit', 100, effectiveLimits, 'COREPAY account'), '');
    assert.match(amountLimitMessage('deposit', 99.99, effectiveLimits, 'COREPAY account'), /100 and 25,000 ETB/);
    assert.match(amountLimitMessage('withdraw', 30000.01, effectiveLimits, 'COREPAY account'), /50 and 30,000 ETB/);
});

test('per-account COREPAY limits reject invalid values and cannot widen global limits', () => {
    assert.match(normalizePaymentLimitOverrides({
        depositMinimum: 50001,
        depositMaximum: '',
        withdrawalMinimum: '',
        withdrawalMaximum: ''
    }, globalLimits, 'COREPAY').error, /cannot exclude all amounts/);

    assert.match(normalizePaymentLimitOverrides({
        depositMinimum: 1.001,
        depositMaximum: '',
        withdrawalMinimum: '',
        withdrawalMaximum: ''
    }, globalLimits, 'COREPAY').error, /up to 2 decimal places/);
});
