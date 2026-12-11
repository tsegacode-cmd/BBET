'use strict';

const accountPaymentLimits = require('./agent-payment-limits');

function normalizeMerchantLimits(input, globalLimits) {
    return accountPaymentLimits.normalizePaymentLimitOverrides(input, globalLimits, 'Merchant ID');
}

function getEffectiveMerchantLimits(globalLimits, merchantLimits = {}) {
    return accountPaymentLimits.getEffectivePaymentLimits(globalLimits, merchantLimits);
}

function amountLimitMessage(type, amount, limits) {
    return accountPaymentLimits.amountLimitMessage(type, amount, limits, 'Merchant ID');
}

module.exports = {
    hasAtMostTwoDecimalPlaces: accountPaymentLimits.hasAtMostTwoDecimalPlaces,
    normalizeMerchantLimits,
    getEffectiveMerchantLimits,
    amountLimitMessage
};
