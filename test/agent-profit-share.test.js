const test = require('node:test');
const assert = require('node:assert/strict');
const { splitProfitAmount } = require('../api-modules/agent-profit-share');

test('splits a child share from the Master Agent profit rate', () => {
    assert.deepEqual(splitProfitAmount(40, 20), {
        totalProfit: 40,
        childProfit: 8,
        masterProfit: 32
    });
});

test('a 20% Child Agent share splits a 300 ETB Master Agent profit into 60 and 240 ETB', () => {
    const masterProfit = Math.round((1000 * 30 / 100) * 100) / 100;
    assert.deepEqual(splitProfitAmount(masterProfit, 20), {
        totalProfit: 300,
        childProfit: 60,
        masterProfit: 240
    });
});

test('keeps cents balanced at zero and full child shares', () => {
    assert.deepEqual(splitProfitAmount(0.05, 50), {
        totalProfit: 0.05,
        childProfit: 0.03,
        masterProfit: 0.02
    });
    assert.deepEqual(splitProfitAmount(12.34, 100), {
        totalProfit: 12.34,
        childProfit: 12.34,
        masterProfit: 0
    });
    assert.deepEqual(splitProfitAmount(40, 0), {
        totalProfit: 40,
        childProfit: 0,
        masterProfit: 40
    });
});

test('rejects invalid share rates and profit amounts', () => {
    assert.throws(() => splitProfitAmount(10, -1), RangeError);
    assert.throws(() => splitProfitAmount(10, 101), RangeError);
    assert.throws(() => splitProfitAmount(-1, 50), RangeError);
});
