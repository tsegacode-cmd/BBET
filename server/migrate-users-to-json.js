// Export PostgreSQL users to a JSON backup for diagnostics.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const dbModule = require('../database/db');

async function exportUsers() {
    const users = await dbModule.dbAll(
        'SELECT id, username, email, phone, balance, role, status, created_at FROM users'
    );
    const outputPath = path.join(__dirname, 'users-postgresql-export.json');
    fs.writeFileSync(outputPath, JSON.stringify(users, null, 2));
    console.log(`Exported ${users.length} users to ${outputPath}`);
    await dbModule.dbClose();
}

exportUsers().catch(error => {
    console.error('PostgreSQL user export failed:', error.message);
    process.exitCode = 1;
});
