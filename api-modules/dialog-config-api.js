const express = require('express');
const authToken = require('./auth-token');
const database = require('../database/db');
const pool = database.pool || database.db;

if (!pool || typeof pool.query !== 'function') {
    throw new Error('Dialog configuration requires an initialized PostgreSQL pool.');
}

const router = express.Router();

const schemaReady = pool.query(`
    CREATE TABLE IF NOT EXISTS dialog_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        config_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`);

const DEFAULT_CONFIG = {
    notificationDurationMs: 3000,
    successTitle: 'Success',
    errorTitle: 'Failed',
    warningTitle: 'Warning',
    infoTitle: 'Working',
    confirmTitle: 'Please confirm',
    noticeTitle: 'Notice',
    cancelLabel: 'Cancel',
    confirmLabel: 'Confirm',
    closeLabel: 'Close',
    deleteLabel: 'Delete'
};

const tablesReady = schemaReady.then(() => pool.query(
    'INSERT INTO dialog_config (id, config_json) VALUES (1, $1) ON CONFLICT DO NOTHING',
    [JSON.stringify(DEFAULT_CONFIG)]
)).catch(error => {
    console.error('Could not initialize dialog configuration:', error.message);
    throw error;
});

async function getConfig() {
    await tablesReady;
    const result = await pool.query('SELECT config_json FROM dialog_config WHERE id = 1');
    const row = result.rows[0];
    if (!row) return { ...DEFAULT_CONFIG };
    try {
        const saved = JSON.parse(row.config_json);
        return { ...DEFAULT_CONFIG, ...saved };
    } catch (error) {
        return { ...DEFAULT_CONFIG };
    }
}

function verifyRootSession(req) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) return Promise.resolve(null);

    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        return Promise.resolve(null);
    }

    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            resolve(error ? null : claims);
        });
    });
}

router.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        return res.json({ success: true, data: await getConfig() });
    } catch (error) {
        console.error('Could not load dialog configuration:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load dialog settings.' });
    }
});

router.put('/', async (req, res) => {
    try {
        await tablesReady;
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Dialog settings are unavailable.' });
    }
    const claims = await verifyRootSession(req);
    if (!claims || !['superroot', 'admin'].includes(String(claims.role || '').toLowerCase())) {
        return res.status(401).json({ success: false, message: 'Admin sign-in required.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : null;
    if (!body) return res.status(400).json({ success: false, message: 'Dialog settings are required.' });

    const next = { ...DEFAULT_CONFIG };
    for (const key of Object.keys(DEFAULT_CONFIG)) {
        if (typeof body[key] === typeof DEFAULT_CONFIG[key]) {
            const value = typeof body[key] === 'string' ? body[key].trim() : body[key];
            if (typeof value === 'string' && (!value || value.length > 80)) continue;
            if (typeof value === 'number' && (!Number.isFinite(value) || value < 500 || value > 300000)) continue;
            next[key] = value;
        }
    }

    await pool.query(`
        INSERT INTO dialog_config (id, config_json, updated_at)
        VALUES (1, $1, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
            config_json = excluded.config_json,
            updated_at = CURRENT_TIMESTAMP
    `, [JSON.stringify(next)]);

    return res.json({ success: true, data: next });
});

module.exports = router;
