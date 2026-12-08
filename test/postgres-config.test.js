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

test('PostgreSQL pool defaults are bounded and use explicit timeouts', () => {
    withPoolMax(undefined, () => {
        const config = getPostgresConfig('postgres://user:pass@localhost/app');
        assert.equal(config.max, 8);
        assert.equal(config.idleTimeoutMillis, 30000);
        assert.equal(config.connectionTimeoutMillis, 20000);
        assert.equal(config.keepAlive, true);
    });
});

test('PostgreSQL pool maximum can be configured with PG_POOL_MAX', () => {
    withPoolMax('6', () => {
        assert.equal(getPostgresConfig('postgres://user:pass@localhost/app').max, 6);
    });
});

test('invalid PG_POOL_MAX values are rejected', () => {
    withPoolMax('0', () => {
        assert.throws(
            () => getPostgresConfig('postgres://user:pass@localhost/app'),
            /PG_POOL_MAX must be a positive integer/
        );
    });
});
