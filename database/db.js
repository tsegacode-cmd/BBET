/**
 * PostgreSQL connection manager.
 * Uses DATABASE_URL for the single application database pool.
 */
require('dotenv').config();

const pg = require('pg');
const { Pool } = pg;
const { getPostgresConfig } = require('./postgres-config');

if (!process.env.DATABASE_URL) {
    const error = new Error('DATABASE_URL is required to initialize the PostgreSQL pool.');
    console.error(`[DATABASE] ${error.message}`);
    throw error;
}

let pool;
try {
    const postgresConfig = getPostgresConfig();
    pg.defaults.ssl = postgresConfig.ssl;
    pool = new Pool(postgresConfig);
    if (!(pool instanceof Pool) || typeof pool.query !== 'function') {
        throw new TypeError('pg did not create a query-capable Pool instance.');
    }
} catch (error) {
    console.error('[DATABASE] Failed to initialize PostgreSQL pool:', error.message);
    throw error;
}

let systemSettingsTableReady;
function ensureSystemSettingsTable() {
    if (!systemSettingsTableReady) {
        systemSettingsTableReady = pool.query(`
            CREATE TABLE IF NOT EXISTS system_settings (
                id SERIAL PRIMARY KEY,
                setting_key VARCHAR(100) UNIQUE NOT NULL,
                setting_value TEXT,
                setting_type VARCHAR(50),
                description TEXT,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `).catch(error => {
            systemSettingsTableReady = null;
            throw error;
        });
    }
    return systemSettingsTableReady;
}

const pgQuery = pool.query.bind(pool);
pool.query = function pgSafeQuery(text, values, callback) {
    if (typeof values === 'function') {
        callback = values;
        values = [];
    } else if (values == null) {
        values = [];
    }
    if (typeof callback !== 'function') callback = undefined;

    let result;
    if (callback) {
        result = pgQuery(text, values, callback);
    } else {
        result = pgQuery(text, values);
    }
    if (result && typeof result.catch === 'function') {
        result.catch(error => {
            if (error && (error.code === '42601' || error.code === '08P01' || error.code === '42703')) {
                console.error(`PostgreSQL ${error.code} SQL:`, String(text || '').slice(0, 1000));
                console.error(`PostgreSQL ${error.code} parameters:`, values);
            }
        });
    }
    return result;
};

pool.on('error', (error) => {
    console.error('[DATABASE] Unexpected PostgreSQL pool error:', error);
});

function toPostgresSql(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${++index}`);
}

async function dbRun(sql, params = []) {
    const result = await pool.query(toPostgresSql(sql), params);
    return {
        id: result.rows && result.rows[0] ? result.rows[0].id : undefined,
        changes: result.rowCount,
        rowCount: result.rowCount,
        rows: result.rows
    };
}

async function dbGet(sql, params = []) {
    const result = await pool.query(toPostgresSql(sql), params);
    return result.rows[0] || undefined;
}

async function dbAll(sql, params = []) {
    const result = await pool.query(toPostgresSql(sql), params);
    return result.rows;
}

function dbRunCallback(sql, params, callback) {
    if (typeof params === 'function') {
        callback = params;
        params = [];
    }

    dbRun(sql, params).then((result) => {
        const context = { changes: result.changes, lastID: result.id };
        if (callback) callback.call(context, null, context);
    }).catch((error) => {
        if (callback) callback(error);
    });
}

function dbGetCallback(sql, params, callback) {
    if (typeof params === 'function') {
        callback = params;
        params = [];
    }

    dbGet(sql, params).then((row) => {
        if (callback) callback(null, row);
    }).catch((error) => {
        if (callback) callback(error);
    });
}

function dbAllCallback(sql, params, callback) {
    if (typeof params === 'function') {
        callback = params;
        params = [];
    }

    dbAll(sql, params).then((rows) => {
        if (callback) callback(null, rows);
    }).catch((error) => {
        if (callback) callback(error);
    });
}

async function dbTransaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const tx = {
            query: (sql, params = []) => client.query(sql, params),
            run: async (sql, params = []) => {
                const result = await client.query(toPostgresSql(sql), params);
                return {
                    id: result.rows && result.rows[0] ? result.rows[0].id : undefined,
                    changes: result.rowCount,
                    rowCount: result.rowCount,
                    rows: result.rows
                };
            },
            get: async (sql, params = []) => {
                const result = await client.query(toPostgresSql(sql), params);
                return result.rows[0] || undefined;
            },
            all: async (sql, params = []) => {
                const result = await client.query(toPostgresSql(sql), params);
                return result.rows;
            }
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Could not roll back PostgreSQL transaction:', rollbackError.message);
        }
        throw error;
    } finally {
        client.release();
    }
}

async function dbClose() {
    await pool.end();
}

async function dbHealthCheck() {
    try {
        const result = await pool.query('SELECT 1 AS ok');
        return result.rows[0] && result.rows[0].ok === 1;
    } catch (error) {
        return false;
    }
}

function dbStats() {
    return {
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        waitingCount: pool.waitingCount
    };
}

function createPostgresCompatDatabase(sourcePool) {
    const postgresPool = sourcePool || pool;
    const runSql = (sql, params = []) => postgresPool.query(toPostgresSql(sql), params);
    const normalizeQueryArgs = (params, callback) => {
        if (typeof params === 'function') {
            callback = params;
            params = [];
        }
        if (typeof callback !== 'function') callback = undefined;
        return { params: params || [], callback };
    };
    return {
        query: (sql, params, callback) => {
            const args = normalizeQueryArgs(params, callback);
            callback = args.callback;
            params = args.params;
            const promise = postgresPool.query(toPostgresSql(sql), params);
            if (callback) promise.then(result => callback(null, result)).catch(callback);
            return promise;
        },
        exec: (sql, callback) => {
            const promise = postgresPool.query(sql);
            if (callback) promise.then(() => callback(null)).catch(callback);
            return promise;
        },
        run: (sql, params, callback) => {
            const args = normalizeQueryArgs(params, callback);
            callback = args.callback;
            params = args.params;
            const promise = runSql(sql, params);
            promise.then(result => {
                const context = {
                    changes: result.rowCount,
                    rowCount: result.rowCount,
                    lastID: result.rows[0]?.id,
                };
                if (callback) callback.call(context, null);
            }).catch(error => {
                if (callback) callback.call({}, error);
            });
            return promise;
        },
        get: (sql, params, callback) => {
            const args = normalizeQueryArgs(params, callback);
            callback = args.callback;
            params = args.params;
            const promise = runSql(sql, params).then(result => result.rows[0]);
            if (callback) promise.then(row => callback(null, row)).catch(callback);
            return promise;
        },
        all: (sql, params, callback) => {
            const args = normalizeQueryArgs(params, callback);
            callback = args.callback;
            params = args.params;
            const promise = runSql(sql, params).then(result => result.rows);
            if (callback) promise.then(rows => callback(null, rows)).catch(callback);
            return promise;
        },
        serialize: callback => callback(),
        configure: () => {},
        on: () => {},
        close: callback => callback ? callback(null) : Promise.resolve(),
        prepare: sql => ({
            get: (...params) => {
                const callback = typeof params[params.length - 1] === 'function'
                    ? params.pop()
                    : null;
                if (params.length === 1 && Array.isArray(params[0])) params = params[0];
                return new Promise((resolve, reject) => {
                    postgresPool.query(toPostgresSql(sql), params)
                        .then(result => {
                            const row = result.rows[0];
                            if (callback) callback(null, row);
                            resolve(row);
                        })
                        .catch(error => {
                            if (callback) callback(error);
                            reject(error);
                        });
                });
            },
            all: (...params) => {
                const callback = typeof params[params.length - 1] === 'function'
                    ? params.pop()
                    : null;
                if (params.length === 1 && Array.isArray(params[0])) params = params[0];
                return new Promise((resolve, reject) => {
                    postgresPool.query(toPostgresSql(sql), params)
                        .then(result => {
                            if (callback) callback(null, result.rows);
                            resolve(result.rows);
                        })
                        .catch(error => {
                            if (callback) callback(error);
                            reject(error);
                        });
                });
            },
            run: (...params) => {
                const callback = typeof params[params.length - 1] === 'function'
                    ? params.pop()
                    : null;
                if (params.length === 1 && Array.isArray(params[0])) params = params[0];
                return new Promise((resolve, reject) => {
                    postgresPool.query(toPostgresSql(sql), params)
                        .then(result => {
                            const context = {
                                changes: result.rowCount,
                                rowCount: result.rowCount,
                                lastID: result.rows[0]?.id,
                            };
                            if (callback) callback.call(context, null);
                            resolve(context);
                        })
                        .catch(error => {
                            if (callback) callback.call({}, error);
                            reject(error);
                        });
                });
            },
            finalize: callback => callback ? callback(null) : Promise.resolve()
        })
    };
}

const db = pool;
db.run = dbRunCallback;
db.get = dbGetCallback;
db.all = dbAllCallback;
db.exec = (sql) => pool.query(sql);

module.exports = {
    db,
    pool,
    dbExec: (sql) => pool.query(sql),
    dbRun,
    dbGet,
    dbAll,
    dbRunWithRetry: dbRun,
    dbGetWithRetry: dbGet,
    dbAllWithRetry: dbAll,
    run: dbRunCallback,
    get: dbGetCallback,
    all: dbAllCallback,
    exec: (sql) => pool.query(sql),
    dbTransaction,
    dbClose,
    dbHealthCheck,
    dbStats,
    ensureSystemSettingsTable,
    createPostgresCompatDatabase
};
