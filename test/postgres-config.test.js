const test = require('node:test');
const assert = require('node:assert/strict');
const { getPostgresConfig } = require('../database/postgres-config');

function withPoolMax(value, run) {
    const previous = process.env.PG_POOL_MAX;
    if (value === undefined) delete process.env.PG_POOL_MAX;
    else process.env.PG_POOL_MAX = value;
    try {
        run();
    } finally {
        if (previous === undefined) delete process.env.PG_POOL_MAX;
        else process.env.PG_POOL_MAX = previous;
    }
}

test('PostgreSQL pool uses the fixed shared-pool limits and explicit timeouts', () => {
    withPoolMax(undefined, () => {
        const config = getPostgresConfig('postgres://user:pass@localhost/app');
        assert.equal(config.max, 5);
        assert.equal(config.idleTimeoutMillis, 10000);
        assert.equal(config.connectionTimeoutMillis, 5000);
        assert.equal(config.keepAlive, true);
    });
});

test('PG_POOL_MAX cannot exceed the fixed PostgreSQL pool limit', () => {
    withPoolMax('20', () => {
        const config = getPostgresConfig('postgres://user:pass@localhost/app');
        assert.equal(config.max, 5);
    });
});
