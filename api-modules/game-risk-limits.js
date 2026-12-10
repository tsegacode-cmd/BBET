const riskSettingsInitialization = new WeakMap();

async function ensureRiskSettings(pool) {
    let initialization = riskSettingsInitialization.get(pool);
    if (!initialization) {
        initialization = (async () => {
            await pool.query(`CREATE TABLE IF NOT EXISTS game_control (
                game_name TEXT PRIMARY KEY,
                enabled INTEGER DEFAULT 1,
                visible INTEGER DEFAULT 1,
                health_status TEXT DEFAULT 'healthy',
                bonus_budget REAL DEFAULT 0,
                timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
                max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0),
                max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0),
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )`);
            const result = await pool.query(`SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = $1::text`, ['game_control']);
            const existing = new Set((Array.isArray(result.rows) ? result.rows : [])
                .map(column => column.column_name));
            const missing = [
                ['max_bet', 'REAL CHECK(max_bet IS NULL OR max_bet > 0)'],
                ['max_daily_loss', 'REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0)']
            ].filter(([name]) => !existing.has(name));
            for (const [name, definition] of missing) {
                await pool.query(`ALTER TABLE game_control ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
            }
        })().catch(error => {
            riskSettingsInitialization.delete(pool);
            throw error;
        });
        riskSettingsInitialization.set(pool, initialization);
    }
    return initialization;
}

async function checkDirectGameRisk(pool, userId, gameKey, gameType, stake) {
    await ensureRiskSettings(pool);
    const settingsResult = await pool.query(
        'SELECT max_bet, max_daily_loss FROM game_control WHERE game_name = $1::text',
        [gameKey]
    );
    const limits = Array.isArray(settingsResult.rows) ? settingsResult.rows[0] : null;
    if (!limits) return null;
    if (limits.max_bet != null && stake > Number(limits.max_bet)) {
        return {
            message: `Maximum ${gameKey} stake is ${Number(limits.max_bet).toFixed(2)} ETB.`,
            code: 'GAME_RISK_LIMIT'
        };
    }
    if (limits.max_daily_loss == null) return null;

    const lossResult = await pool.query(
        `SELECT COALESCE(SUM(
            CAST(stake_amount AS DOUBLE PRECISION) - COALESCE(CAST(actual_win AS DOUBLE PRECISION), 0)
         ), 0) AS net_loss
         FROM bets
         WHERE user_id = $1::bigint AND game_type = $2::text
           AND CAST(created_at AS DATE) = CURRENT_DATE`,
        [userId, gameType]
    );
    const currentLoss = Math.max(0, Number(lossResult.rows[0] && lossResult.rows[0].net_loss) || 0);
    const dailyLimit = Number(limits.max_daily_loss);
    if (currentLoss + stake > dailyLimit) {
        const remaining = Math.max(0, dailyLimit - currentLoss);
        return {
            message: `Daily loss cap reached for ${gameKey}. Remaining stake exposure: ${remaining.toFixed(2)} ETB.`,
            code: 'GAME_RISK_LIMIT'
        };
    }
    return null;
}

module.exports = { checkDirectGameRisk };
