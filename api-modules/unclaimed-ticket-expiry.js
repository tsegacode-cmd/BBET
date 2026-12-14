const VALID_GAMES = new Set([
    'sportsbook', 'red-keno', 'spin-win-vr', 'bingo', 'virtual-football',
    'dog-racing', 'horse-racing', 'car-racing'
]);

async function ensureSchema(db) {
    await db.query(`CREATE TABLE IF NOT EXISTS agent_unclaimed_ticket_deadlines (
        game TEXT NOT NULL,
        cashier_id BIGINT NOT NULL,
        ticket_code TEXT NOT NULL,
        round_id TEXT NOT NULL DEFAULT '',
        redemption_deadline TEXT,
        updated_by TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (game, cashier_id, ticket_code, round_id)
    )`);
}

function normalizedRound(roundId) {
    return roundId == null ? '' : String(roundId);
}

async function getDeadline(db, game, cashierId, ticketCode, roundId) {
    if (!VALID_GAMES.has(game)) return null;
    const result = await db.query(`SELECT redemption_deadline FROM agent_unclaimed_ticket_deadlines
        WHERE game = $1::text AND cashier_id = $2::bigint AND ticket_code = $3::text AND round_id = $4::text`,
    [game, cashierId, String(ticketCode || ''), normalizedRound(roundId)]);
    const row = result.rows[0];
    return row && row.redemption_deadline || null;
}

function isExpired(deadline, today = new Date().toISOString().slice(0, 10)) {
    return Boolean(deadline && deadline < today);
}

function validDate(value) {
    return typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
        new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

async function saveDeadline(db, { game, cashierId, ticketCode, roundId, deadline, updatedBy }) {
    if (!VALID_GAMES.has(game) || !Number.isSafeInteger(cashierId) || cashierId < 1 ||
        typeof ticketCode !== 'string' || !ticketCode.trim() ||
        (deadline !== null && !validDate(deadline))) {
        throw new Error('Invalid ticket deadline details');
    }
    await db.query(`INSERT INTO agent_unclaimed_ticket_deadlines
        (game, cashier_id, ticket_code, round_id, redemption_deadline, updated_by, updated_at)
        VALUES ($1::text, $2::bigint, $3::text, $4::text, $5::text, $6::text, CURRENT_TIMESTAMP)
        ON CONFLICT(game, cashier_id, ticket_code, round_id) DO UPDATE SET
            redemption_deadline = excluded.redemption_deadline,
            updated_by = excluded.updated_by,
            updated_at = CURRENT_TIMESTAMP`, [
        game, cashierId, ticketCode.trim(), normalizedRound(roundId), deadline,
        String(updatedBy || 'Root').slice(0, 100)
    ]);
}

module.exports = { VALID_GAMES, ensureSchema, getDeadline, isExpired, validDate, saveDeadline };
