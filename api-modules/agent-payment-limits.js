'use strict';

const AMOUNT_LIMIT = 1_000_000;

function hasAtMostTwoDecimalPlaces(amount) {
    return Number.isFinite(amount) && Number(amount.toFixed(2)) === amount;
}

function normalizeOptionalAmount(value, fieldLabel) {
    if (value == null || value === '') return { value: null };
    const amount = Number(value);
    if (!hasAtMostTwoDecimalPlaces(amount) || amount <= 0 || amount > AMOUNT_LIMIT) {
        return { error: `${fieldLabel} must be from 0.01 to 1,000,000 ETB with up to 2 decimal places.` };
    }
    return { value: Math.round(amount * 100) / 100 };
}

function getEffectivePaymentLimits(globalLimits, accountLimits = {}) {
    return {
        depositMinimum: Math.max(globalLimits.depositMinimum, accountLimits.depositMinimum ?? globalLimits.depositMinimum),
        depositMaximum: Math.min(globalLimits.depositMaximum, accountLimits.depositMaximum ?? globalLimits.depositMaximum),
        withdrawalMinimum: Math.max(globalLimits.withdrawalMinimum, accountLimits.withdrawalMinimum ?? globalLimits.withdrawalMinimum),
        withdrawalMaximum: Math.min(globalLimits.withdrawalMaximum, accountLimits.withdrawalMaximum ?? globalLimits.withdrawalMaximum)
    };
}

function normalizePaymentLimitOverrides(input, globalLimits, label = 'Account') {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: `${label} deposit and withdrawal limits are required.` };
    }

    const fields = [
        ['depositMinimum', 'Deposit minimum'],
        ['depositMaximum', 'Deposit maximum'],
        ['withdrawalMinimum', 'Withdrawal minimum'],
        ['withdrawalMaximum', 'Withdrawal maximum']
    ];
    const limits = {};
    for (const [field, fieldLabel] of fields) {
        const result = normalizeOptionalAmount(input[field], fieldLabel);
        if (result.error) return result;
        limits[field] = result.value;
    }

    const effective = getEffectivePaymentLimits(globalLimits, limits);
    if (effective.depositMinimum > effective.depositMaximum ||
        effective.withdrawalMinimum > effective.withdrawalMaximum) {
        return { error: `${label} amount limits cannot exclude all amounts allowed by the global wallet limits.` };
    }
    return { limits };
}

function amountLimitMessage(type, amount, limits, label = 'Payment') {
    const deposit = type === 'deposit';
    const minimum = deposit ? limits.depositMinimum : limits.withdrawalMinimum;
    const maximum = deposit ? limits.depositMaximum : limits.withdrawalMaximum;
    const typeLabel = deposit ? 'Deposit' : 'Withdrawal';
    if (amount < minimum || amount > maximum) {
        return `${typeLabel} amount for this ${label} must be between ${minimum.toLocaleString()} and ${maximum.toLocaleString()} ETB.`;
    }
    return '';
}

module.exports = {
    hasAtMostTwoDecimalPlaces,
    normalizePaymentLimitOverrides,
    getEffectivePaymentLimits,
    amountLimitMessage
};
