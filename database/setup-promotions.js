require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');
const { getPostgresConfig } = require('./postgres-config');
const fs = require('fs');
const path = require('path');

const sqlPath = path.join(__dirname, 'add-promotions-table.sql');

console.log('🎉 Setting up Promotions table...');

if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL is required');
    process.exit(1);
}

const db = new Pool(getPostgresConfig());

// Read SQL file
const sql = fs.readFileSync(sqlPath, 'utf8');

// Execute SQL
(async () => {
    try {
        await db.query(sql);
        console.log('✅ Promotions table created successfully');
        console.log('✅ Sample promotion inserted');

        const result = await db.query('SELECT COUNT(*)::int AS count FROM promotions');
        console.log(`✅ Promotions table has ${result.rows[0].count} record(s)`);
        await db.end();
        console.log('✅ Database connection closed');
    } catch (error) {
        console.error('❌ Promotion setup error:', error.message);
        await db.end();
        process.exit(1);
    }
})();
