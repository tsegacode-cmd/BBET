// Initialize Lucky Tables in PostgreSQL
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');
const { getPostgresConfig } = require('./postgres-config');

if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
}

const db = new Pool(getPostgresConfig());

console.log('🔄 Initializing Lucky tables...');

(async () => {
    await db.query(`
        CREATE TABLE IF NOT EXISTS lucky_equipment (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            image TEXT,
            value REAL NOT NULL,
            entry_fee REAL NOT NULL,
            max_target INTEGER NOT NULL,
            current_participants INTEGER DEFAULT 0,
            win_rate INTEGER DEFAULT 1,
            description TEXT,
            visible BOOLEAN DEFAULT TRUE,
            enabled BOOLEAN DEFAULT TRUE,
            scheduled_date TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )
    `);
    console.log('✅ lucky_equipment table created');

    await db.query(`
        CREATE TABLE IF NOT EXISTS lucky_prizes (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            image TEXT,
            value REAL NOT NULL,
            entry_fee REAL NOT NULL,
            max_target INTEGER NOT NULL,
            current_participants INTEGER DEFAULT 0,
            win_rate INTEGER DEFAULT 1,
            description TEXT,
            visible BOOLEAN DEFAULT TRUE,
            enabled BOOLEAN DEFAULT TRUE,
            scheduled_date TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )
    `);
    console.log('✅ lucky_prizes table created');

    await db.query(`
        CREATE TABLE IF NOT EXISTS lucky_participants (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL,
            item_type TEXT NOT NULL CHECK(item_type IN ('equipment','prize')),
            item_id INTEGER NOT NULL,
            ticket_number TEXT NOT NULL,
            entry_date TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            status TEXT DEFAULT 'pending' CHECK(status IN ('pending','won','lost')),
            UNIQUE(item_type, item_id, ticket_number)
        )
    `);
    console.log('✅ lucky_participants table created');

    await db.query(`
        CREATE TABLE IF NOT EXISTS lucky_winners (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL,
            item_type TEXT NOT NULL CHECK(item_type IN ('equipment','prize')),
            item_id INTEGER NOT NULL,
            ticket_number TEXT NOT NULL,
            prize_value REAL NOT NULL,
            win_date TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            claimed BOOLEAN DEFAULT FALSE
        )
    `);
    console.log('✅ lucky_winners table created');

    await db.end();
    console.log('✅ Database pool closed. Lucky tables initialized successfully!');
})().catch(async (error) => {
    console.error('❌ Lucky table initialization error:', error);
    await db.end();
    process.exit(1);
});
