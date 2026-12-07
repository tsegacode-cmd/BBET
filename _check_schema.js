const { Pool } = require('pg');
const { getPostgresConfig } = require('./database/postgres-config');

if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
}

const pool = new Pool(getPostgresConfig());

async function checkSchema() {
    try {
        const { rows: tables } = await pool.query(
            `SELECT schemaname AS schema, tablename AS name
             FROM pg_tables
             WHERE tablename LIKE $1
             ORDER BY schemaname, tablename`,
            ['sport_match%']
        );
        console.log('sport_match tables:', tables.map(table => `${table.schema}.${table.name}`));

        const { rows: columns } = await pool.query(
            `SELECT table_schema AS schema, column_name, data_type, is_nullable, column_default
             FROM information_schema.columns
             WHERE table_name = $1
               AND table_schema <> 'information_schema'
               AND table_schema NOT LIKE 'pg_%'
             ORDER BY table_schema, ordinal_position`,
            ['sport_match_posts']
        );
        console.log('sport_match_posts columns:', columns.length ? columns : 'no table');
    } finally {
        await pool.end();
    }
}

checkSchema().catch(error => {
    console.error('Schema check failed:', error);
    process.exitCode = 1;
});
