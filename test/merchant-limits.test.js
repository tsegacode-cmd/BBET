const assert = require('node:assert/strict');
const test = require('node:test');
const {
    amountLimitMessage,
    getEffectiveMerchantLimits,
    normalizeMerchantLimits
} = require('../api-modules/merchant-limits');

const globalLimits = {
    depositMinimum: 10,
    depositMaximum: 50000,
    withdrawalMinimum: 20,
    withdrawalMaximum: 40000
};

test('blank merchant limits inherit the global wallet limits', () => {
    const result = normalizeMerchantLimits({
        depositMinimum: '',
        depositMaximum: '',
        withdrawalMinimum: '',
        withdrawalMaximum: ''
    }, globalLimits);

    assert.deepEqual(result, {
        limits: {
            depositMinimum: null,
            depositMaximum: null,
            withdrawalMinimum: null,
            withdrawalMaximum: null
        }
    });
    assert.deepEqual(getEffectiveMerchantLimits(globalLimits, result.limits), globalLimits);
});

test('effective merchant limits can narrow, but cannot widen, global limits', () => {
    const result = normalizeMerchantLimits({
        depositMinimum: 100,
        depositMaximum: 25000,
        withdrawalMinimum: 50,
        withdrawalMaximum: 30000
    }, globalLimits);

    assert.equal(result.error, undefined);
    assert.deepEqual(getEffectiveMerchantLimits(globalLimits, result.limits), {
        depositMinimum: 100,
        depositMaximum: 25000,
        withdrawalMinimum: 50,
        withdrawalMaximum: 30000
    });
    assert.match(amountLimitMessage('deposit', 50, getEffectiveMerchantLimits(globalLimits, result.limits)), /100 and 25,000 ETB/);
    assert.equal(normalizeMerchantLimits({
        depositMinimum: 0.29,
        depositMaximum: '',
        withdrawalMinimum: '',
        withdrawalMaximum: ''
    }, globalLimits).limits.depositMinimum, 0.29);
});

test('merchant limits reject invalid values and empty effective ranges', () => {
    assert.match(normalizeMerchantLimits({
        depositMinimum: 1.001,
        depositMaximum: '',
        withdrawalMinimum: '',
        withdrawalMaximum: ''
    }, globalLimits).error, /up to 2 decimal places/);
    assert.match(normalizeMerchantLimits({
        depositMinimum: 50001,
        depositMaximum: '',
        withdrawalMinimum: '',
        withdrawalMaximum: ''
    }, globalLimits).error, /cannot exclude all amounts/);
});
