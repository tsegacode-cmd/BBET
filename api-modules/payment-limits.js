'use strict';

const { pool } = require('../database/db');

const DEFAULT_LIMITS = Object.freeze({
    depositMinimum: 10,
    depositMaximum: 1_000_000,
    withdrawalMinimum: 10,
    withdrawalMaximum: 1_000_000
});

const SETTING_KEYS = Object.freeze({
    depositMinimum: 'wallet_deposit_min_amount',
    depositMaximum: 'wallet_deposit_max_amount',
    withdrawalMinimum: 'wallet_withdraw_min_amount',
    withdrawalMaximum: 'wallet_withdraw_max_amount'
});

async function getWalletPaymentLimits() {
    const keys = Object.values(SETTING_KEYS);
    const result = await pool.query(
        `SELECT key, value FROM deposit_settings
         WHERE key IN ($1::text, $2::text, $3::text, $4::text)`,
        keys
    );
    const rows = result?.rows;
    const saved = new Map(
        (Array.isArray(result?.rows) ? result.rows : Array.isArray(rows) ? rows : [])
            .map(row => [row.key, Number(row.value)])
    );
    const limits = {};

    Object.entries(SETTING_KEYS).forEach(([name, key]) => {
        const value = saved.get(key);
        if (value === undefined) {
            limits[name] = DEFAULT_LIMITS[name];
            return;
        }
        if (!Number.isFinite(value) || value <= 0 || value > 1_000_000 ||
            Math.round(value * 100) !== value * 100) {
            throw new Error('Saved wallet payment limits are invalid.');
        }
        limits[name] = value;
    });

    if (limits.depositMaximum < limits.depositMinimum ||
        limits.withdrawalMaximum < limits.withdrawalMinimum) {
        throw new Error('Saved wallet payment limits are inconsistent.');
    }

    return limits;
}

function normalizeWalletPaymentLimits(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'Deposit and withdrawal limits are required.' };
    }

    const limits = {
        depositMinimum: Number(input.depositMinimum),
        depositMaximum: Number(input.depositMaximum),
        withdrawalMinimum: Number(input.withdrawalMinimum),
        withdrawalMaximum: Number(input.withdrawalMaximum)
    };

    for (const [name, value] of Object.entries(limits)) {
        if (!Number.isFinite(value) || value <= 0 || value > 1_000_000 ||
            Math.round(value * 100) !== value * 100) {
            return { error: 'Enter limits from 0.01 to 1,000,000 ETB with up to 2 decimal places.' };
        }
        limits[name] = Math.round(value * 100) / 100;
    }

    if (limits.depositMaximum < limits.depositMinimum ||
        limits.withdrawalMaximum < limits.withdrawalMinimum) {
        return { error: 'Each maximum limit must be greater than or equal to its minimum limit.' };
    }

    return { limits };
}

async function saveWalletPaymentLimits(limits) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const [name, key] of Object.entries(SETTING_KEYS)) {
            await client.query(`INSERT INTO deposit_settings (key, value, updated_at)
                VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
            [key, String(limits[name])]);
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError => {
            console.error('Could not roll back wallet payment limit update:', rollbackError.message);
        });
        throw error;
    } finally {
        client.release();
    }
}

async function walletAmountLimitMessage(type, amount, limits) {
    if (!limits) limits = await getWalletPaymentLimits();
    const deposit = type === 'deposit';
    const minimum = deposit ? limits.depositMinimum : limits.withdrawalMinimum;
    const maximum = deposit ? limits.depositMaximum : limits.withdrawalMaximum;
    const label = deposit ? 'Deposit' : 'Withdrawal';

    if (!Number.isFinite(amount) || amount < minimum || amount > maximum) {
        return `${label} amount must be between ${minimum.toLocaleString()} and ${maximum.toLocaleString()} ETB.`;
    }
    return '';
}

module.exports = {
    DEFAULT_LIMITS,
    getWalletPaymentLimits,
    normalizeWalletPaymentLimits,
    saveWalletPaymentLimits,
    walletAmountLimitMessage
};
