// PostgreSQL compatibility export for legacy imports.
const dbModule = require('../database/db');

async function initDatabase() {
    await dbModule.ensureSystemSettingsTable();
}

async function getInitialFundSettings() {
    const row = await dbModule.dbGet(
        "SELECT setting_value FROM system_settings WHERE setting_key = 'initial_fund'"
    );
    if (!row || !row.setting_value) return { enabled: false, amount: 10000 };
    try {
        return JSON.parse(row.setting_value);
    } catch {
        return { enabled: false, amount: 10000 };
    }
}

async function updateInitialFundSettings(enabled, amount) {
    await dbModule.dbRun(
        `INSERT INTO system_settings (setting_key, setting_value, setting_type)
         VALUES ('initial_fund', $1, 'json')
         ON CONFLICT (setting_key) DO UPDATE
         SET setting_value = EXCLUDED.setting_value,
             setting_type = EXCLUDED.setting_type,
             updated_at = CURRENT_TIMESTAMP`,
        [JSON.stringify({ enabled: Boolean(enabled), amount: Number(amount) || 0 })]
    );
}

async function saveDatabase() {
    await dbModule.ensureSystemSettingsTable();
}

module.exports = {
    initDatabase,
    db: dbModule.db,
    database: dbModule.db,
    getInitialFundSettings,
    updateInitialFundSettings,
    saveDatabase
};
