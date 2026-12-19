const crypto = require('node:crypto');
const { Client } = require('pg');
const { getPostgresConfig } = require('../../database/postgres-config');

async function createFundPostgresFixture() {
    require('dotenv').config();
    const originalDatabaseUrl = process.env.DATABASE_URL;
    if (!originalDatabaseUrl) {
        throw new Error('DATABASE_URL is required for Fund PostgreSQL tests');
    }

    const admin = new Client(getPostgresConfig(originalDatabaseUrl));
    await admin.connect();
    const schema = `fund_test_${crypto.randomBytes(8).toString('hex')}`;
    await admin.query(`CREATE SCHEMA "${schema}"`);

    const isolatedUrl = new URL(originalDatabaseUrl);
    isolatedUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = isolatedUrl.toString();

    const databaseModulePath = require.resolve('../../database/db');
    if (require.cache[databaseModulePath]) {
        await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
        await admin.end();
        process.env.DATABASE_URL = originalDatabaseUrl;
        throw new Error('Fund PostgreSQL fixture must be created before loading database/db');
    }

    const { pool } = require('../../database/db');
    await pool.query(`
        CREATE TABLE users (
            id BIGINT PRIMARY KEY,
            username TEXT,
            fullname TEXT,
            phone TEXT,
            balance DOUBLE PRECISION NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )
    `);

    let closed = false;
    return {
        pool,
        async close() {
            if (closed) return;
            closed = true;
            await pool.end();
            await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
            await admin.end();
            process.env.DATABASE_URL = originalDatabaseUrl;
        }
    };
}

module.exports = { createFundPostgresFixture };
