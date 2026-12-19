// PostgreSQL Configuration and Helper Functions
require('dotenv').config();
const { pool } = require('./db');

function getDatabase() {
    return pool;
}

function toPostgresSql(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${++index}`);
}

// Database helper class
class Database {
    constructor() {
        this.db = getDatabase();
    }

    // Run a query (INSERT, UPDATE, DELETE)
    run(sql, params = []) {
        const postgresSql = toPostgresSql(sql);
        return this.db.query(postgresSql, params).then((result) => ({
            id: result.rows[0]?.id,
            changes: result.rowCount
        }));
    }

    // Get a single row
    get(sql, params = []) {
        const postgresSql = toPostgresSql(sql);
        return this.db.query(postgresSql, params).then((result) => result.rows[0]);
    }

    // Get all rows
    all(sql, params = []) {
        const postgresSql = toPostgresSql(sql);
        return this.db.query(postgresSql, params).then((result) => result.rows);
    }

    // Close database connection
    close() {
        return this.db.end();
    }
}

// Export database instance
module.exports = {
    Database,
    getDatabase,
    DB_PATH: null
};
