const test = require('node:test');
const assert = require('node:assert/strict');
const { sharedGamePlatformProfit } = require('../api-modules/shared-game-economics');

test('shared-game platform profit follows the configured RTP contribution', () => {
    assert.equal(sharedGamePlatformProfit(500, 99), 5);
    assert.equal(sharedGamePlatformProfit(500, 90), 50);
});

test('shared-game platform profit rejects invalid RTP settings', () => {
    assert.throws(() => sharedGamePlatformProfit(500, 99.1), RangeError);
});
