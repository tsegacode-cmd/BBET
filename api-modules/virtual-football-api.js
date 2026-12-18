// Virtual Football API — session state and bet records.
//
// The shared-round endpoint owns fixture timing. This API stores each user's
// bets and session preferences so they can be restored against the shared fixtures.
//
// The snapshot is stored as one JSON blob per user rather than as columns. Its
// shape belongs to the simulator (every match, every clock, the goal feed, the
// results list, the bet slip), it changes shape between builds, and it is only ever
// read and written as a whole — so normalising it into relational columns would buy
// nothing but a migration every time the simulator grows a field.
//
// Bets are kept in their own table, one row per placed selection, because those
// rows outlive the round: they are the WON / LOST / HISTORY sections of the slip and the
// audit trail for the payout.
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');

const router = express.Router();
router.use(cors());
router.use(express.json());


const STATE_VERSION = 3;

// Guard against a runaway client filling the row with a runaway blob.
const MAX_STATE_BYTES = 512 * 1024;

function fail(res, message, code) {
    return res.status(code || 400).json({ success: false, message: message });
}

function parseUserId(value) {
    const id = parseInt(value, 10);
    return Number.isFinite(id) && id > 0 ? id : 0;
}

// The whole schema has to be in place before the first request, and it is created
// on a shared file that other parts of the server are already writing to — so a
// CREATE that comes back SQLITE_BUSY is a transient collision, not a reason to give
// up. Giving up is what it used to do: the statements ran once, lost the race, and
// the tables silently never existed, which left every state save failing at runtime
// with "no such table" and no clue why.
const SCHEMA = [
    `
        CREATE TABLE IF NOT EXISTS virtual_football_state (
            user_id BIGINT PRIMARY KEY,
            version INTEGER NOT NULL DEFAULT ${STATE_VERSION},
            round INTEGER NOT NULL DEFAULT 0,
            state_json TEXT NOT NULL,
            saved_at BIGINT NOT NULL DEFAULT 0,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    `,
    // One row per placed selection. match_id is the fixture it was placed on, not
    // a round, because a round rolls over and these rows must not.
    `
        CREATE TABLE IF NOT EXISTS virtual_football_bets (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            match_id TEXT,
            pick TEXT NOT NULL,
            label TEXT,
            odds REAL NOT NULL DEFAULT 1,
            stake REAL NOT NULL DEFAULT 0,
            hit INTEGER DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'open',
            home_code TEXT,
            away_code TEXT,
            league_code TEXT,
            is_accumulator INTEGER DEFAULT 0,
            combined_odds REAL,
            slip_id TEXT,
            hg INTEGER,
            ag INTEGER,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    `,
    'CREATE INDEX IF NOT EXISTS idx_vf_bets_user ON virtual_football_bets(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_vf_bets_status ON virtual_football_bets(user_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_vf_bets_match ON virtual_football_bets(user_id, match_id)'
];

const SCHEMA_ATTEMPTS = 6;
const SCHEMA_RETRY_MS = 400;

// Resolved once the schema is in place (or has given up trying). Every route waits
// on this: creating the tables is asynchronous, so without the gate the very first
// request after a restart could reach a table that does not exist yet and fail with
// a bare "no such table".
const tablesReady = (async () => {
    for (let index = 0; index < SCHEMA.length; index += 1) {
        let lastError;
        for (let attempt = 0; attempt < SCHEMA_ATTEMPTS; attempt += 1) {
            try {
                await pool.query(SCHEMA[index]);
                lastError = null;
                break;
            } catch (error) {
                lastError = error;
                if (error.code !== '40P01' && error.code !== '55P03') break;
                if (attempt + 1 < SCHEMA_ATTEMPTS) {
                    await new Promise(resolve => setTimeout(resolve, SCHEMA_RETRY_MS));
                }
            }
        }
        if (lastError) throw lastError;
    }
    await pool.query('ALTER TABLE virtual_football_bets ADD COLUMN IF NOT EXISTS slip_id TEXT');
    console.log('Virtual Football tables initialized');
})().catch(error => {
    console.error('Error creating Virtual Football schema:', error.message);
    return false;
});

router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (ready === false) return fail(res, 'Virtual Football is not set up on this server', 503);
        next();
    });
});

// ---- shared match round ----------------------------------------------------

const SHARED_ROUND_DURATION_MS = 101000; // 80s betting + 15s live + 6s result
const SHARED_ROUND_STARTED_AT = Date.UTC(2026, 0, 1);

router.get('/shared-round', (req, res) => {
    const serverNow = Date.now();
    const elapsed = Math.max(0, serverNow - SHARED_ROUND_STARTED_AT);
    const round = Math.floor(elapsed / SHARED_ROUND_DURATION_MS) + 1;
    const startedAt = SHARED_ROUND_STARTED_AT + ((round - 1) * SHARED_ROUND_DURATION_MS);
    const seed = ((round * 2654435761) >>> 0) ^ 0x56463131;
    res.json({ success: true, round, seed, startedAt, serverNow, duration: SHARED_ROUND_DURATION_MS });
});

// ---- session state ---------------------------------------------------------

// GET /api/virtual-football/state?userId=1
// The stored session, or state: null when there is nothing to resume.
router.get('/state', async (req, res) => {
    const userId = parseUserId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
        const result = await pool.query(
            'SELECT version, round, state_json, saved_at FROM virtual_football_state WHERE user_id = $1::bigint',
            [userId]);
        const row = result.rows[0];
        if (!row) return res.json({ success: true, state: null });

            let snapshot = null;
            try {
                snapshot = JSON.parse(row.state_json);
            } catch (parseErr) {
                // A corrupt blob is dropped rather than served: the client falls back
                // to a fresh round, which is recoverable, where a broken payload is not.
                console.warn('Virtual Football state for user', userId, 'is unreadable:', parseErr.message);
                return res.json({ success: true, state: null });
            }
            if (snapshot && typeof snapshot === 'object') {
                // The row is the authority on who owns this state and when it was
                // written, so the client cannot restamp either one.
                snapshot.userId = String(userId);
                snapshot.round = row.round;
                snapshot.savedAt = row.saved_at;
                snapshot.v = row.version;
            }
        return res.json({ success: true, state: snapshot });
    } catch (error) {
        console.error('Could not load Virtual Football state:', error.message);
        return fail(res, error.message, 500);
    }
});

// POST /api/virtual-football/state
// Upsert the session for a user. The whole document is replaced, which is what the
// simulator produces: a snapshot is always a complete picture, never a patch.
router.post('/state', async (req, res) => {
    const body = req.body || {};
    const userId = parseUserId(body.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    if (!Array.isArray(body.matches) || !body.matches.length) return fail(res, 'A snapshot needs its matches');

    // Stamp snapshots with the server clock for consistent persisted metadata.
    const savedAt = Date.now();
    const snapshot = Object.assign({}, body, { userId: String(userId), savedAt, v: STATE_VERSION });
    const json = JSON.stringify(snapshot);
    if (json.length > MAX_STATE_BYTES) {
        return fail(res, 'Snapshot is too large to store', 413);
    }

    try {
    await pool.query(
        `INSERT INTO virtual_football_state (user_id, version, round, state_json, saved_at, updated_at)
         VALUES ($1::bigint, $2::integer, $3::integer, $4::text, $5::bigint, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET
             version = excluded.version,
             round = excluded.round,
             state_json = excluded.state_json,
             saved_at = excluded.saved_at,
             updated_at = CURRENT_TIMESTAMP`,
        [userId, STATE_VERSION, parseInt(body.round, 10) || 0, json, savedAt]);
        return res.json({ success: true, savedAt });
    } catch (error) {
        console.error('Could not save Virtual Football state:', error.message);
        return fail(res, error.message, 500);
    }
});

// DELETE /api/virtual-football/state?userId=1
// Ends the session: signing out or switching account must not leave the round
// behind for whoever signs in next on the same device.
router.delete('/state', async (req, res) => {
    const userId = parseUserId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
        await pool.query('DELETE FROM virtual_football_state WHERE user_id = $1::bigint', [userId]);
        return res.json({ success: true });
    } catch (error) {
        console.error('Could not delete Virtual Football state:', error.message);
        return fail(res, error.message, 500);
    }
});

// ---- bets ------------------------------------------------------------------

// POST /api/virtual-football/bets
// Files a committed ticket. One row per selection, so the slip's WON / LOST tabs
// and the payout trail both read straight off the table.
router.post('/bets', async (req, res) => {
    const body = req.body || {};
    const userId = parseUserId(body.userId);
    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    const bets = Array.isArray(body.bets) ? body.bets : [];
    if (!bets.length) {
        return res.json({ success: true, saved: 0 });
    }
    if (bets.some((b) => !b || !b.matchId || !b.pick || !(Number(b.stake) > 0) || !(Number(b.odds) > 0))) {
        return fail(res, 'Each bet needs a match, selection, positive odds and positive stake');
    }

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        for (const bet of bets) {
            await client.query(`
                INSERT INTO virtual_football_bets
                    (user_id, match_id, pick, label, odds, stake, status, home_code, away_code,
                     league_code, is_accumulator, combined_odds, slip_id, created_at, updated_at)
                VALUES ($1::bigint, $2::text, $3::text, $4::text, $5::double precision,
                        $6::double precision, 'open', $7::text, $8::text, $9::text,
                        $10::integer, $11::double precision, $12::text,
                        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `, [
                userId,
                bet.matchId || null,
                String(bet.pick || ''),
                bet.label || null,
                parseFloat(bet.odds) || 1,
                parseFloat(bet.stake) || 0,
                bet.homeCode || null,
                bet.awayCode || null,
                bet.leagueCode || null,
                bet.isAccumulator ? 1 : 0,
                parseFloat(bet.combinedOdds) || null,
                bet.slipId || null
            ]);
        }
        await client.query('COMMIT');
        transactionStarted = false;
        res.json({ success: true, saved: bets.length });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Virtual Football bet insert:', rollbackError.message);
            }
        }
        console.error('Virtual Football bet insert failed:', error.message);
        fail(res, error.message, 500);
    } finally {
        if (client) client.release();
    }
});

// POST /api/virtual-football/bets/settle
// Settles a match's open selections against the final score and writes the result
// back into the shared bets/transactions trail the rest of the site renders.
router.post('/bets/settle', async (req, res) => {
    const body = req.body || {};
    const userId = parseUserId(body.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    const bets = Array.isArray(body.bets) ? body.bets : [];
    if (!bets.length) return res.json({ success: true, settled: 0 });
    let client;
    let transactionStarted = false;
    let settled = 0;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        for (const bet of bets) {
            const result = await client.query(`
                UPDATE virtual_football_bets
                SET status = $1::text, hit = $2::integer, hg = $3::integer, ag = $4::integer,
                    updated_at = CURRENT_TIMESTAMP
                WHERE user_id = $5::bigint AND match_id = $6::text AND pick = $7::text AND status = 'open'
            `, [bet.hit ? 'won' : 'lost', bet.hit ? 1 : 0,
                parseInt(bet.hg, 10) || 0, parseInt(bet.ag, 10) || 0,
                userId, bet.matchId || null, String(bet.pick || '')]);
            settled += result.rowCount;
        }
        await client.query('COMMIT');
        transactionStarted = false;
        return res.json({ success: true, settled });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Virtual Football settle rollback failed:', rollbackError.message);
            }
        }
        console.error('Virtual Football bet settle failed:', error.message);
        return fail(res, error.message, 500);
    } finally {
        if (client) client.release();
    }
});

// GET /api/virtual-football/bets/open?userId=1
// Server-backed tickets that are placed but not settled yet.
router.get('/bets/open', async (req, res) => {
    const userId = parseUserId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
    const result = await pool.query(
        `SELECT id, match_id, pick, label, odds, stake, status, home_code, away_code,
                league_code, is_accumulator, combined_odds, slip_id, created_at
         FROM virtual_football_bets
         WHERE user_id = $1::bigint AND status = 'open'
         ORDER BY id DESC`,
        [userId]);
        return res.json({ success: true, bets: result.rows.map((r) => ({
                id: r.id, matchId: r.match_id, pick: r.pick, label: r.label,
                odds: r.odds, stake: r.stake, status: r.status, homeCode: r.home_code,
                awayCode: r.away_code, leagueCode: r.league_code,
                isAccumulator: r.is_accumulator === 1, combinedOdds: r.combined_odds,
                slipId: r.slip_id, createdAt: r.created_at
        })) });
    } catch (error) {
        console.error('Could not load open Virtual Football bets:', error.message);
        return fail(res, error.message, 500);
    }
});

// GET /api/virtual-football/bets/settled?userId=1
// The account's settled selections, newest first. These fill the slip's WON,
// LOST and HISTORY tabs on a device that has never seen the round.
router.get('/bets/settled', async (req, res) => {
    const userId = parseUserId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
    const result = await pool.query(
        `SELECT id, match_id, pick, label, odds, stake, hit, status, home_code, away_code,
                league_code, hg, ag, slip_id, created_at
         FROM virtual_football_bets
         WHERE user_id = $1::bigint AND status IN ('won', 'lost')
         ORDER BY id DESC`,
        [userId]);
            return res.json({
                success: true,
                bets: result.rows.map((r) => ({
                    id: r.id,
                    matchId: r.match_id,
                    pick: r.pick,
                    label: r.label,
                    odds: r.odds,
                    stake: r.stake,
                    hit: r.hit === 1,
                    status: r.status,
                    homeCode: r.home_code,
                    awayCode: r.away_code,
                    leagueCode: r.league_code,
                    hg: r.hg,
                    ag: r.ag,
                    slipId: r.slip_id,
                    createdAt: r.created_at
                }))
            });
    } catch (error) {
        console.error('Could not load settled Virtual Football bets:', error.message);
        return fail(res, error.message, 500);
    }
});

module.exports = router;
module.exports.STATE_VERSION = STATE_VERSION;