const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const authToken = require('../api-modules/auth-token');

function createPoolFixture() {
    const user = {
        id: 7,
        username: 'wallet-player',
        balance: 12,
        bonus_balance: 60,
        coins: 2000,
        tickets: 0,
        spins: 0
    };
    const walletSettingsColumns = ['id', 'coins_per_etb', 'fee_percent', 'updated_at'];
    const userColumns = ['id', 'username', 'balance', 'bonus_balance', 'coins', 'tickets', 'spins', 'updated_at'];
    const ledger = new Map();
    let settings = {
        id: 1,
        coins_per_etb: 100,
        fee_percent: 2,
        updated_at: '2026-01-01T00:00:00.000Z'
    };

    function selectColumns(columns, row) {
        const selected = {};
        for (const column of columns.split(',').map(value => value.trim())) {
            selected[column] = row[column];
        }
        return selected;
    }

    async function query(text, values = []) {
        const sql = text.replace(/\s+/g, ' ').trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
        if (sql.startsWith('ALTER TABLE wallet_exchange_settings')) {
            walletSettingsColumns.push('bonus_exchange_fee_percent');
            settings.bonus_exchange_fee_percent = 0;
            return { rows: [], rowCount: 0 };
        }
        if (sql.startsWith('CREATE TABLE') || sql.startsWith('ALTER TABLE')) return { rows: [], rowCount: 0 };
        if (sql.startsWith('INSERT INTO wallet_exchange_settings')) {
            if (!settings) {
                settings = { id: 1, coins_per_etb: 1000, fee_percent: 0, bonus_exchange_fee_percent: 0 };
            }
            return { rows: [], rowCount: 1 };
        }
        if (sql.includes('information_schema.columns')) {
            const columns = sql.includes("table_name = 'wallet_exchange_settings'")
                ? walletSettingsColumns
                : userColumns;
            return { rows: columns.map(column_name => ({ name: column_name })), rowCount: columns.length };
        }
        if (sql.startsWith('SELECT') && sql.includes('FROM users WHERE id = $1')) {
            return { rows: Number(values[0]) === user.id ? [selectColumns(sql.slice(7, sql.indexOf(' FROM users')), user)] : [], rowCount: 1 };
        }
        if (sql.startsWith('SELECT') && sql.includes('FROM wallet_exchange_settings WHERE id = 1')) {
            return { rows: settings ? [selectColumns(sql.slice(7, sql.indexOf(' FROM wallet_exchange_settings')), settings)] : [], rowCount: settings ? 1 : 0 };
        }
        if (sql.startsWith('UPDATE wallet_exchange_settings')) {
            settings.coins_per_etb = Number(values[0]);
            settings.fee_percent = Number(values[1]);
            settings.bonus_exchange_fee_percent = Number(values[2]);
            return { rows: [], rowCount: 1 };
        }
        if (sql === 'SELECT id FROM wallet_exchange_ledger WHERE request_key = $1') {
            const entry = ledger.get(values[0]);
            return { rows: entry ? [{ id: entry.id }] : [], rowCount: entry ? 1 : 0 };
        }
        if (sql.startsWith('INSERT INTO wallet_exchange_ledger')) {
            if (ledger.has(values[1])) {
                const error = new Error('duplicate request key');
                error.code = '23505';
                throw error;
            }
            ledger.set(values[1], { id: ledger.size + 1 });
            return { rows: [], rowCount: 1 };
        }
        if (sql.startsWith('UPDATE users SET')) {
            const match = sql.match(/^UPDATE users SET ([a-z_]+) = \$1, ([a-z_]+) = \$2/);
            assert.ok(match, `Unexpected user update SQL: ${sql}`);
            user[match[1]] = Number(values[0]);
            user[match[2]] = Number(values[1]);
            return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected PostgreSQL query in wallet test: ${sql}`);
    }

    return {
        query,
        async connect() {
            let snapshot;
            return {
                async query(text, values = []) {
                    const command = text.trim();
                    if (command === 'BEGIN') {
                        snapshot = {
                            user: { ...user },
                            settings: settings && { ...settings },
                            ledger: new Map(ledger)
                        };
                        return { rows: [], rowCount: 0 };
                    }
                    if (command === 'ROLLBACK') {
                        if (snapshot) {
                            Object.assign(user, snapshot.user);
                            settings = snapshot.settings;
                            ledger.clear();
                            for (const [key, value] of snapshot.ledger) ledger.set(key, value);
                        }
                        snapshot = null;
                        return { rows: [], rowCount: 0 };
                    }
                    if (command === 'COMMIT') {
                        snapshot = null;
                        return { rows: [], rowCount: 0 };
                    }
                    return query(text, values);
                },
                release() {}
            };
        }
    };
}

test('bonus-to-real exchange uses its own fee and credits the real wallet atomically', async t => {
    const databaseModulePath = require.resolve('../database/db');
    const originalDatabaseModule = require.cache[databaseModulePath];
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    process.env.FUND_TOKEN_SECRET = crypto.randomBytes(32).toString('hex');

    require.cache[databaseModulePath] = {
        id: databaseModulePath,
        filename: databaseModulePath,
        loaded: true,
        exports: { pool: createPoolFixture() }
    };
    const walletModulePath = require.resolve('../api-modules/wallet-api');
    delete require.cache[walletModulePath];

    const walletAPI = require('../api-modules/wallet-api');
    const app = express();
    app.use(express.json());
    app.use('/api/wallet', walletAPI);
    const server = await new Promise(resolve => {
        const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/wallet`;
    const sign = payload => new Promise((resolve, reject) => {
        authToken.sign(payload, '1h', (token, error) => error ? reject(new Error(error)) : resolve(token));
    });
    const playerToken = await sign({ scope: 'app', uid: 7, uname: 'wallet-player' });
    const adminToken = await sign({ scope: 'root-admin', role: 'admin', uname: 'root' });
    const request = (url, options) => fetch(`${baseUrl}${url}`, options).then(async response => ({
        status: response.status,
        body: await response.json()
    }));

    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        delete require.cache[walletModulePath];
        if (originalDatabaseModule) require.cache[databaseModulePath] = originalDatabaseModule;
        else delete require.cache[databaseModulePath];
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
    });

    const migratedSettings = await request('/', {
        headers: { Authorization: `Bearer ${playerToken}` }
    });
    assert.equal(migratedSettings.status, 200);
    assert.equal(migratedSettings.body.exchange.bonus_exchange_fee_percent, 0);

    const settings = await request('/settings', {
        method: 'PUT',
        headers: {
            Cookie: `root_admin_session=${adminToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            coins_per_etb: 100,
            fee_percent: 2,
            bonus_exchange_fee_percent: 12.5
        })
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.body.settings.bonus_exchange_fee_percent, 12.5);

    const bonusExchange = await request('/exchange', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${playerToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            direction: 'bonus_to_balance',
            amount: 40,
            request_key: 'bonus-exchange-request-001'
        })
    });
    assert.equal(bonusExchange.status, 400);
    assert.match(bonusExchange.body.message, /valid exchange direction/i);

    const bonusCoinExchange = await request('/exchange', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${playerToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            direction: 'bonus_to_coins',
            amount: 40,
            request_key: 'bonus-coin-exchange-001'
        })
    });
    assert.equal(bonusCoinExchange.status, 400);

    const coinExchange = await request('/exchange', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${playerToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            direction: 'coins_to_balance',
            amount: 2000,
            request_key: 'coin-exchange-request-001'
        })
    });
    assert.equal(coinExchange.status, 200);
    assert.equal(coinExchange.body.exchanged.fee_etb, 0.4);
    assert.equal(coinExchange.body.balances.balance, 31.6);
    assert.equal(coinExchange.body.balances.bonus_balance, 60);
});
