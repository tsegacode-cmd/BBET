const test = require('node:test');
const assert = require('node:assert/strict');
const { checkDirectGameRisk } = require('../api-modules/game-risk-limits');

function createPool(columns = [
    'game_name', 'enabled', 'visible', 'health_status', 'bonus_budget',
    'timer_duration_seconds', 'max_bet', 'max_daily_loss', 'updated_at'
]) {
    const columnNames = new Set(columns);
    const limits = new Map();
    let netLoss = 0;
    return {
        columnNames,
        setLimits(gameKey, values) {
            limits.set(gameKey, values);
        },
        setNetLoss(value) {
            netLoss = value;
        },
        async query(sql, params = []) {
            const normalized = sql.trim().replace(/\s+/g, ' ').toLowerCase();
            if (normalized.startsWith('create table if not exists game_control')) {
                return { rows: [], rowCount: 0 };
            }
            if (normalized.includes('from information_schema.columns')) {
                assert.equal(params[0], 'game_control');
                return { rows: Array.from(columnNames, column_name => ({ column_name })), rowCount: columnNames.size };
            }
            if (normalized.startsWith('alter table game_control add column')) {
                const match = /add column if not exists ([a-z_]+)/i.exec(sql);
                assert.ok(match, 'expected a static game_control column migration');
                columnNames.add(match[1]);
                return { rows: [], rowCount: 0 };
            }
            if (normalized.startsWith('select max_bet, max_daily_loss from game_control')) {
                const row = limits.get(params[0]);
                return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
            }
            if (normalized.includes('as net_loss from bets')) {
                return { rows: [{ net_loss: netLoss }], rowCount: 1 };
            }
            throw new Error(`Unexpected PostgreSQL query in test: ${sql}`);
        }
    };
}

test('direct game risk checks enforce stake and daily-loss caps without inventing limits', async () => {
    const pool = createPool();
    assert.equal(await checkDirectGameRisk(pool, 7, 'spinwin-virtual', 'spinwin-vr', 1), null);
    pool.setLimits('spinwin-virtual', { max_bet: 20, max_daily_loss: null });

    const stakeRejection = await checkDirectGameRisk(pool, 7, 'spinwin-virtual', 'spinwin-vr', 21);
    assert.equal(stakeRejection.code, 'GAME_RISK_LIMIT');
    assert.match(stakeRejection.message, /Maximum spinwin-virtual stake/);
    assert.equal(await checkDirectGameRisk(pool, 7, 'spinwin-virtual', 'spinwin-vr', 20), null);

    pool.setLimits('boom-mines', { max_bet: null, max_daily_loss: 100 });
    pool.setNetLoss(70);
    const lossRejection = await checkDirectGameRisk(pool, 7, 'boom-mines', 'boom-mines', 31);
    assert.equal(lossRejection.code, 'GAME_RISK_LIMIT');
    assert.equal(await checkDirectGameRisk(pool, 7, 'boom-mines', 'boom-mines', 30), null);

    assert.equal(await checkDirectGameRisk(pool, 7, 'red-keno', 'red-keno', 1_000_000), null);
});

test('direct game risk checks add cap columns to an existing control table', async () => {
    const pool = createPool(['game_name', 'enabled']);
    assert.equal(await checkDirectGameRisk(pool, 7, 'keno', 'fast-keno', 5), null);
    assert.ok(pool.columnNames.has('max_bet'));
    assert.ok(pool.columnNames.has('max_daily_loss'));
});
