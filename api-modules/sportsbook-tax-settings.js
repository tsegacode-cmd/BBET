const DEFAULT_TAX_RATE_PERCENT = 15;

function validRate(value) {
    return Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100;
}

async function ensureSchema(db) {
    await db.query(`CREATE TABLE IF NOT EXISTS sportsbook_settings (
        setting_key TEXT PRIMARY KEY,
        setting_value REAL NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const legacyResult = await db.query(`SELECT setting_value FROM sportsbook_settings
        WHERE setting_key = 'cashier_win_tax_percent'`);
    const legacySetting = legacyResult.rows[0];
    const migratedRate = legacySetting && Number.isFinite(Number(legacySetting.setting_value)) &&
        Number(legacySetting.setting_value) >= 0 && Number(legacySetting.setting_value) <= 100
        ? Number(legacySetting.setting_value)
        : DEFAULT_TAX_RATE_PERCENT;
    await db.query(`INSERT INTO sportsbook_settings (setting_key, setting_value)
        VALUES ('cashier_stake_tax_percent', $1::double precision) ON CONFLICT DO NOTHING`, [migratedRate]);
    await db.query(`INSERT INTO sportsbook_settings (setting_key, setting_value)
        VALUES ('cashier_win_tax_percent', $1::double precision) ON CONFLICT DO NOTHING`, [DEFAULT_TAX_RATE_PERCENT]);
}

async function getTaxRates(db) {
    const result = await db.query(`SELECT setting_key, setting_value FROM sportsbook_settings
        WHERE setting_key IN ('cashier_stake_tax_percent', 'cashier_win_tax_percent')`);
    const rows = result.rows;
    const settings = new Map(rows.map(row => [row.setting_key, Number(row.setting_value)]));
    const stakeTaxRatePercent = settings.get('cashier_stake_tax_percent');
    const winTaxRatePercent = settings.get('cashier_win_tax_percent');
    if (!validRate(stakeTaxRatePercent) || !validRate(winTaxRatePercent)) {
        throw new Error('Sportsbook stake or possible-win tax setting is missing or invalid.');
    }
    return { stakeTaxRatePercent, winTaxRatePercent };
}

async function getTaxRatePercent(db) {
    return (await getTaxRates(db)).stakeTaxRatePercent;
}

module.exports = { DEFAULT_TAX_RATE_PERCENT, ensureSchema, getTaxRatePercent, getTaxRates, validRate };
