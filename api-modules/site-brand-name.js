const { pool } = require('../database/db');

async function getSiteBrandName() {
    const result = await pool.query('SELECT site_name FROM site_brand_settings WHERE id = 1');
    const row = result.rows[0];
    return row && typeof row.site_name === 'string' ? row.site_name.trim() : '';
}

module.exports = getSiteBrandName;
