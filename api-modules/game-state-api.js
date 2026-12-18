// Shared per-game session state.
//
// One endpoint, one table, many games. Each game's client passes its own `game`
// name and whatever JSON blob it wants to persist; the server stores it keyed by
// (user_id, game) so two players on the same device carry independent sessions
// and one game's state never touches another's.
//
// Mounted at /api/game-state in server.js.
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');

const router = express.Router();
router.use(cors());
router.use(express.json());

const STATE_VERSION = 1;
const MAX_BYTES = 512 * 1024;

function fail(res, message, code) {
    return res.status(code || 400).json({ success: false, message: message });
}

function parseId(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function isBusy(err) {
    return err && (err.code === '40001' || err.code === '40P01' || /locked|busy/i.test(err.message || ''));
}

const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS game_sessions (
        user_id    BIGINT NOT NULL,
        game       TEXT    NOT NULL,
        state_json TEXT    NOT NULL,
        version    INTEGER NOT NULL DEFAULT ${STATE_VERSION},
        saved_at   BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, game)
    )`
];

const SCHEMA_ATTEMPTS = 6;
const SCHEMA_RETRY_MS = 400;
let schemaSettled;
const schemaReady = new Promise((resolve) => { schemaSettled = resolve; });

async function runSchema() {
    try {
        for (const statement of SCHEMA) {
            let attempt = 0;
            for (;;) {
                try {
                    await pool.query(statement);
                    break;
                } catch (error) {
                    if (!isBusy(error) || attempt >= SCHEMA_ATTEMPTS) throw error;
                    attempt += 1;
                    await new Promise(resolve => setTimeout(resolve, SCHEMA_RETRY_MS));
                }
            }
        }
        schemaSettled(true);
    } catch (error) {
        console.error('game-state schema error:', error.message);
        schemaSettled(false);
    }
}

router.use((req, res, next) => {
    schemaReady.then((ok) => {
        if (ok === false) return fail(res, 'Session store not ready on this server', 503);
        next();
    });
});

// GET /api/game-state?game=xxx&userId=1
router.get('/', async (req, res) => {
    const userId = parseId(req.query.userId);
    const game = String(req.query.game || '').trim();
    if (!userId || !game) return fail(res, 'game and userId are required', 400);
    try {
        const { rows } = await pool.query(
            'SELECT version, state_json, saved_at FROM game_sessions WHERE user_id = $1 AND game = $2',
            [userId, game]
        );
        const row = rows[0];
        if (!row) return res.json({ success: true, state: null });
        let state;
        try { state = JSON.parse(row.state_json); } catch (error) { return res.json({ success: true, state: null }); }
        if (!state || typeof state !== 'object' || Array.isArray(state)) {
            return res.json({ success: true, state: null });
        }
        state.savedAt = row.saved_at;
        state.version = row.version;
        res.json({ success: true, state });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// POST /api/game-state
// body: { game, userId, state }
router.post('/', async (req, res) => {
    const body = req.body || {};
    const userId = parseId(body.userId);
    const game = String(body.game || '').trim();
    if (!userId || !game) return fail(res, 'game and userId are required', 400);
    if (!body.state || typeof body.state !== 'object' || Array.isArray(body.state)) {
        return fail(res, 'state object is required', 400);
    }

    const savedAt = Date.now();
    const json = JSON.stringify(body.state);
    if (json.length > MAX_BYTES) return fail(res, 'State is too large', 413);
    try {
        await pool.query(
        `INSERT INTO game_sessions (user_id, game, state_json, version, saved_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, game) DO UPDATE SET
             state_json = excluded.state_json,
             version    = excluded.version,
             saved_at   = excluded.saved_at,
             updated_at = CURRENT_TIMESTAMP`,
        [userId, game, json, STATE_VERSION, savedAt]);
        res.json({ success: true, savedAt });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// DELETE /api/game-state?game=xxx&userId=1
router.delete('/', async (req, res) => {
    const userId = parseId(req.query.userId);
    const game = String(req.query.game || '').trim();
    if (!userId || !game) return fail(res, 'game and userId are required', 400);
    try {
        await pool.query('DELETE FROM game_sessions WHERE user_id = $1 AND game = $2', [userId, game]);
        res.json({ success: true });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

runSchema();
module.exports = router;
