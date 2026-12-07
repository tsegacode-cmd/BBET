'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const databasePath = require.resolve('../database/db');
const databaseModule = new Module(databasePath, module);
databaseModule.filename = databasePath;
databaseModule.loaded = true;
databaseModule.exports = {
    pool: {
        async query() {
            return { rows: [], rowCount: 0 };
        }
    }
};
require.cache[databasePath] = databaseModule;

const {
    calculatePayoutPoolCents,
    dividePayoutPoolCents,
    estimateChampionCount,
    validateSettings
} = require('../api-modules/level-bingo-settings-api');

function settings(maxPlayers) {
    return {
        enabled: true,
        scheduleEnabled: false,
        maxPlayers,
        entryFee: 100,
        rtp: 95,
        minGameTransactions: 0,
        minActiveDays: 0,
        unlockRule: 'either',
        resetFrequency: 'daily',
        eventExpiresAt: '',
        scheduleStart: '00:00',
        scheduleEnd: '23:59'
    };
}

test('caps the event at 300 players and validates the limit', () => {
    assert.equal(validateSettings(settings(300)), null);
    assert.match(validateSettings(settings(301)), /between 2 and 300/);
});

test('calculates the 300-player prize pool after the configured margin', () => {
    const grossPoolCents = 300 * 100 * 100;
    const payoutPoolCents = calculatePayoutPoolCents(grossPoolCents, 95);

    assert.equal(payoutPoolCents, 2850000);
    assert.equal(payoutPoolCents / 100, 28500);
    assert.equal(estimateChampionCount(300), 1);
});

test('distributes the final prize pool evenly across actual champions', () => {
    assert.deepEqual(dividePayoutPoolCents(2850000, 1), [2850000]);
    assert.deepEqual(dividePayoutPoolCents(2850000, 2), [1425000, 1425000]);
    assert.deepEqual(dividePayoutPoolCents(10, 3), [4, 3, 3]);
    assert.deepEqual(dividePayoutPoolCents(10, 0), []);
});

test('estimates champion counts for the configured event size', () => {
    assert.equal(estimateChampionCount(500), 2);
    assert.equal(estimateChampionCount(2), 0);
});
