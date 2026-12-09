// Fast Keno - server API.
//
// Persists the in-progress session and owns the draw for each round so a reload
// resumes the same ticket against the same 20 numbers. The client never draws
// locally: it asks the server for the current round's numbers, and the server
// generates them once and re-issues the same 20 on every subsequent request for
// that round.
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');

const router = express.Router();
router.use(cors());
router.use(express.json());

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
    `CREATE TABLE IF NOT EXISTS fast_keno_state (
        user_id    BIGINT PRIMARY KEY,
        state_json TEXT    NOT NULL,
        version    INTEGER NOT NULL DEFAULT 1,
        saved_at   BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS fast_keno_draws (
        user_id    BIGINT NOT NULL,
        round      INTEGER NOT NULL,
        numbers    TEXT    NOT NULL,
        seed       TEXT    NOT NULL,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, round)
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
        console.error('fast-keno schema error:', error.message);
        schemaSettled(false);
    }
}

router.use((req, res, next) => {
    schemaReady.then((ok) => {
        if (ok === false) return fail(res, 'Fast Keno store not ready on this server', 503);
        next();
    });
});

// Deterministic Fisher-Yates using xmur3 + mulberry32, matching the client's
// makeDraw() exactly so the server and client produce the same sequence for the
// same seed.
function xmur3(seed) {
    for (var i = 0, h = 1779033703 ^ seed.length; i < seed.length; i++) {
        h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
        h = h << 13 | h >>> 19;
    }
    return function () {
        h = Math.imul(h ^ h >>> 16, 2246822507);
        h = Math.imul(h ^ h >>> 13, 3266489909);
        return (h ^= h >>> 16) >>> 0;
    };
}

function mulberry32(a) {
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        var t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

function seededDraw(seedStr) {
    var seed = xmur3(String(seedStr));
    var rand = mulberry32(seed());
    var pool = [];
    for (var n = 1; n <= 80; n++) pool.push(n);
    for (var i = pool.length - 1; i > 0; i--) {
        var j = Math.floor(rand() * (i + 1));
        var tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
    }
    return pool.slice(0, 20).sort(function (a, b) { return a - b; });
}

const FAST_KENO_INTERVAL_MS = 30000;
const FAST_KENO_STARTED_AT = Date.UTC(2026, 0, 1);

router.get('/schedule', (req, res) => {
    const elapsed = Math.max(0, Date.now() - FAST_KENO_STARTED_AT);
    const round = Math.floor(elapsed / FAST_KENO_INTERVAL_MS);
    const startedAt = FAST_KENO_STARTED_AT + (round * FAST_KENO_INTERVAL_MS);
    const remainingMs = Math.max(0, startedAt + FAST_KENO_INTERVAL_MS - Date.now());
    const countdown = Math.max(0, Math.ceil(remainingMs / 1000));
    res.json({ success: true, round, nextRound: round + 1, startedAt, countdown, interval: 30 });
});

// GET /api/fast-keno/draw?userId=X&round=N
// Returns the 20 numbers for this round, generating and caching them on first call.
router.get('/draw', async (req, res) => {
    const userId = parseId(req.query.userId);
    const round = parseInt(req.query.round, 10) || 0;
    if (!userId || !round) return fail(res, 'userId and round are required', 400);
    try {
        const { rows } = await pool.query(
            'SELECT numbers, seed FROM fast_keno_draws WHERE user_id = $1 AND round = $2',
            [userId, round]
        );
        let { numbers, seed } = rows[0] || {};
        if (numbers && typeof numbers === 'string') {
            try { numbers = JSON.parse(numbers); } catch (error) { numbers = null; }
        }
        if (!numbers || !numbers.length) {
            seed = 'fast-keno-round-' + round;
            numbers = seededDraw(seed);
            await pool.query(
                `INSERT INTO fast_keno_draws (user_id, round, numbers, seed)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (user_id, round) DO UPDATE SET numbers = EXCLUDED.numbers, seed = EXCLUDED.seed`,
                [userId, round, JSON.stringify(numbers), seed]
            );
        }
        res.json({ success: true, round, numbers, seed });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// GET /api/fast-keno/state?userId=X
router.get('/state', async (req, res) => {
    const userId = parseId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
        const { rows } = await pool.query(
            'SELECT state_json, saved_at FROM fast_keno_state WHERE user_id = $1',
            [userId]
        );
        const row = rows[0];
        if (!row) return res.json({ success: true, state: null });
        let state;
        try { state = JSON.parse(row.state_json); } catch (error) { return res.json({ success: true, state: null }); }
        state.savedAt = row.saved_at;
        res.json({ success: true, state });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// POST /api/fast-keno/state
router.post('/state', async (req, res) => {
    const body = req.body || {};
    const userId = parseId(body.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    if (!body.state || typeof body.state !== 'object') return fail(res, 'state object is required', 400);

    const savedAt = Date.now();
    const json = JSON.stringify(body.state);
    if (json.length > 512 * 1024) return fail(res, 'State is too large', 413);
    try {
        await pool.query(
        `INSERT INTO fast_keno_state (user_id, state_json, saved_at, updated_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET
             state_json = excluded.state_json,
             saved_at   = excluded.saved_at,
             updated_at = CURRENT_TIMESTAMP`,
        [userId, json, savedAt]);
        res.json({ success: true, savedAt });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// DELETE /api/fast-keno/state?userId=X
router.delete('/state', async (req, res) => {
    const userId = parseId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
        await pool.query('DELETE FROM fast_keno_state WHERE user_id = $1', [userId]);
        res.json({ success: true });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

runSchema();
module.exports = router;
