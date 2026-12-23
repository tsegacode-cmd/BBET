const test = require('node:test');
const assert = require('node:assert/strict');
const { chargeGameStake } = require('../api-modules/game-wallet');

function createClient(user) {
    return {
        async query(sql, params) {
            if (sql.startsWith('SELECT balance, bonus_balance')) {
                return { rows: user ? [{ balance: user.balance, bonus_balance: user.bonus_balance }] : [] };
            }
            if (sql.startsWith('UPDATE users')) {
                user.balance = params[0];
                user.bonus_balance = params[1];
                return { rowCount: 1, rows: [{ balance: user.balance, bonus_balance: user.bonus_balance }] };
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        }
    };
}

test('game stakes spend bonus funds first without reducing cash balance', async () => {
    const user = { balance: 12, bonus_balance: 20 };
    const charged = await chargeGameStake(createClient(user), 7, 15);

    assert.deepEqual(charged, {
        balanceBefore: 12,
        bonusBalanceBefore: 20,
        balance: 12,
        bonusBalance: 5,
        cashSpent: 0,
        bonusSpent: 15,
        totalBalance: 17
    });
});

test('game stakes use remaining bonus and debit only the cash shortfall', async () => {
    const user = { balance: 12, bonus_balance: 4 };
    const charged = await chargeGameStake(createClient(user), 7, 10);

    assert.equal(charged.balance, 6);
    assert.equal(charged.bonusBalance, 0);
    assert.equal(charged.cashSpent, 6);
    assert.equal(charged.bonusSpent, 4);
});

test('game stakes fail atomically when combined wallet funds are insufficient', async () => {
    const user = { balance: 2, bonus_balance: 3 };
    await assert.rejects(
        chargeGameStake(createClient(user), 7, 6),
        error => error.code === 'INSUFFICIENT_BALANCE'
    );
    assert.deepEqual(user, { balance: 2, bonus_balance: 3 });
});

test('null wallet balances are treated as zero and do not update the wallet when insufficient', async () => {
    const user = { balance: null, bonus_balance: null };
    await assert.rejects(
        chargeGameStake(createClient(user), 7, 1),
        error => error.code === 'INSUFFICIENT_BALANCE'
    );
    assert.deepEqual(user, { balance: null, bonus_balance: null });
});

test('invalid stored wallet balances fail clearly before charging', async () => {
    const user = { balance: 'not-a-balance', bonus_balance: 0 };
    await assert.rejects(
        chargeGameStake(createClient(user), 7, 1),
        error => error.code === 'INVALID_WALLET_BALANCE'
    );
    assert.deepEqual(user, { balance: 'not-a-balance', bonus_balance: 0 });
});
