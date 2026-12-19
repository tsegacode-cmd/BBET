const test = require('node:test');
const assert = require('node:assert/strict');

test('child accounts can receive and retain a unique referral code', async t => {
    const databaseModulePath = require.resolve('../database/db');
    const referralModulePath = require.resolve('../api-modules/referral-api');
    const previousDatabaseModule = require.cache[databaseModulePath];
    const previousReferralModule = require.cache[referralModulePath];
    require.cache[databaseModulePath] = {
        id: databaseModulePath,
        filename: databaseModulePath,
        loaded: true,
        exports: {
            pool: {
                async query() {
                    return { rows: [] };
                }
            }
        }
    };
    delete require.cache[referralModulePath];

    t.after(() => {
        if (previousReferralModule) require.cache[referralModulePath] = previousReferralModule;
        else delete require.cache[referralModulePath];
        if (previousDatabaseModule) require.cache[databaseModulePath] = previousDatabaseModule;
        else delete require.cache[databaseModulePath];
    });

    const referralAPI = require('../api-modules/referral-api');
    await referralAPI.tablesReady;
    const codesByUser = new Map();
    const usedCodes = new Set();
    const transaction = {
        async query(sql, [userId, code]) {
            if (sql.startsWith('SELECT code')) {
                const existing = codesByUser.get(String(userId));
                return { rows: existing ? [{ code: existing }] : [] };
            }
            if (sql.includes('INSERT INTO referral_codes')) {
                if (usedCodes.has(code)) return { rows: [] };
                usedCodes.add(code);
                codesByUser.set(String(userId), code);
                return { rows: [{ code }] };
            }
            throw new Error(`Unexpected referral-code query: ${sql}`);
        }
    };

    const firstCode = await referralAPI.getOrCreateReferralCode(501, transaction);
    const repeatedCode = await referralAPI.getOrCreateReferralCode(501, transaction);
    const secondCode = await referralAPI.getOrCreateReferralCode(502, transaction);

    assert.match(firstCode, /^[A-F0-9]{10}$/);
    assert.equal(repeatedCode, firstCode);
    assert.match(secondCode, /^[A-F0-9]{10}$/);
    assert.notEqual(secondCode, firstCode);
});
