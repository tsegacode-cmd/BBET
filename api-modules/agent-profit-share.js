'use strict';

function splitProfitAmount(profitAmount, sharePercent) {
    const totalCents = Math.round(Number(profitAmount) * 100);
    const percentage = Number(sharePercent);
    if (!Number.isSafeInteger(totalCents) || totalCents < 0 ||
        !Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
        throw new RangeError('Profit amount and share percentage must be valid non-negative values.');
    }
    const childCents = Math.round(totalCents * percentage / 100);
    return {
        totalProfit: totalCents / 100,
        childProfit: childCents / 100,
        masterProfit: (totalCents - childCents) / 100
    };
}

module.exports = { splitProfitAmount };
