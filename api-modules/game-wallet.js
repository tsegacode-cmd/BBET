function roundMoney(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) / 100 : 0;
}

async function chargeGameStake(client, userId, requestedAmount) {
    const requested = Number(requestedAmount);
    if (!Number.isFinite(requested) || requested <= 0) {
        throw new Error('Game stake must be greater than zero.');
    }
    const amount = roundMoney(requested);
    if (amount <= 0) throw new Error('Game stake must be greater than zero.');

    const result = await client.query(
        'SELECT balance, bonus_balance FROM users WHERE id = $1 FOR UPDATE',
        [userId]
    );
    const user = result.rows[0];
    if (!user) {
        throw Object.assign(new Error('Player account was not found.'), {
            status: 404,
            responseStatus: 404,
            code: 'GAME_ACCOUNT_NOT_FOUND',
            errorCode: 'GAME_ACCOUNT_NOT_FOUND'
        });
    }

    const balanceBefore = roundMoney(user.balance);
    const bonusBefore = roundMoney(user.bonus_balance);
    if (balanceBefore + bonusBefore + 1e-9 < amount) {
        throw Object.assign(new Error('Your wallet balance is not enough for this stake.'), {
            status: 400,
            responseStatus: 400,
            code: 'INSUFFICIENT_BALANCE',
            errorCode: 'INSUFFICIENT_BALANCE',
            balance: roundMoney(balanceBefore + bonusBefore)
        });
    }

    const bonusSpent = roundMoney(Math.min(bonusBefore, amount));
    const cashSpent = roundMoney(amount - bonusSpent);
    const balanceAfter = roundMoney(balanceBefore - cashSpent);
    const bonusBalanceAfter = roundMoney(bonusBefore - bonusSpent);
    const updated = await client.query(
        `UPDATE users SET balance = $1, bonus_balance = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $3 RETURNING balance, bonus_balance`,
        [balanceAfter, bonusBalanceAfter, userId]
    );
    if (!updated.rowCount) {
        throw new Error('Could not charge the game stake.');
    }

    return {
        balanceBefore,
        bonusBalanceBefore: bonusBefore,
        balance: roundMoney(updated.rows[0].balance),
        bonusBalance: roundMoney(updated.rows[0].bonus_balance),
        cashSpent,
        bonusSpent,
        totalBalance: roundMoney(Number(updated.rows[0].balance) + Number(updated.rows[0].bonus_balance))
    };
}

module.exports = { chargeGameStake, roundMoney };
