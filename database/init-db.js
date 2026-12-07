// Database Initialization Script for PostgreSQL
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');
const { getPostgresConfig } = require('./postgres-config');
const fs = require('fs');
const path = require('path');

if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL is required');
    process.exit(1);
}

const db = new Pool(getPostgresConfig());

// Read schema file
const schemaSQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

// Read seed file
const seedSQL = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');

// Initialize database
async function initializeDatabase() {
    console.log('🔧 Initializing database...');
    
    // Execute schema
    try {
        await db.query(schemaSQL);
        console.log('✅ Database schema created successfully');

        await db.query(seedSQL);
        console.log('✅ Database seeded successfully');
        await db.end();
        console.log('✅ Database initialization complete!');
    } catch (error) {
        console.error('❌ Database initialization error:', error.message);
        await db.end();
        process.exit(1);
    }
}

// Run initialization
initializeDatabase();
