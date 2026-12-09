// Red Keno - server API.
//
// Persists the in-progress session and owns the draw for each round so a reload
// resumes the same ticket against the same 20 numbers.
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { pool } = require('../database/db');

const router = express.Router();
router.use(cors());
router.use(express.json());

const RED_KENO_DEFAULT_INTERVAL = 60;
const RED_KENO_MIN_INTERVAL = 31;
const CASHIER_RED_KENO_ROUND_OFFSET = 1_000_000_000;
const CASHIER_RED_KENO_ROUND_SUFFIX = 'ETHWOLDBMWSTKH';

function fail(res, message, code) {
    return res.status(code || 400).json({ success: false, message });
}

function parseId(value) {
    const text = String(value == null ? '' : value);
    if (!/^[1-9]\d*$/.test(text)) return null;
    try {
        return BigInt(text) <= 9223372036854775807n ? text : null;
    } catch (error) {
        return null;
    }
}

function randomDraw() {
    const numbers = [];
    for (let number = 1; number <= 80; number++) numbers.push(number);
    for (let index = numbers.length - 1; index > 0; index--) {
        const other = crypto.randomInt(index + 1);
        [numbers[index], numbers[other]] = [numbers[other], numbers[index]];
    }
    return numbers.slice(0, 20);
}

async function ensureSchema() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS red_keno_state (
            user_id BIGINT PRIMARY KEY,
            state_json TEXT NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            saved_at BIGINT NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS red_keno_draws (
            round BIGINT NOT NULL,
            interval_seconds INTEGER NOT NULL,
            numbers TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (round, interval_seconds)
        );
        CREATE TABLE IF NOT EXISTS red_keno_clock (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            started_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_clock (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            started_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_round_series (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            started_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS red_keno_round_completions (
            round BIGINT NOT NULL,
            interval_seconds INTEGER NOT NULL,
            completed_at BIGINT NOT NULL,
            PRIMARY KEY (round, interval_seconds)
        );
        CREATE TABLE IF NOT EXISTS game_control (
            game_name TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 1,
            visible INTEGER NOT NULL DEFAULT 1,
            health_status TEXT NOT NULL DEFAULT 'healthy',
            bonus_budget REAL NOT NULL DEFAULT 0,
            timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE game_control
            ADD COLUMN IF NOT EXISTS timer_duration_seconds INTEGER NOT NULL DEFAULT 60;
        ALTER TABLE red_keno_state ALTER COLUMN saved_at TYPE BIGINT USING saved_at::BIGINT;
        ALTER TABLE red_keno_draws ALTER COLUMN round TYPE BIGINT USING round::BIGINT;
        ALTER TABLE red_keno_clock ALTER COLUMN started_at TYPE BIGINT USING started_at::BIGINT;
        ALTER TABLE cashier_red_keno_clock ALTER COLUMN started_at TYPE BIGINT USING started_at::BIGINT;
        ALTER TABLE cashier_red_keno_round_series ALTER COLUMN started_at TYPE BIGINT USING started_at::BIGINT;
        ALTER TABLE red_keno_round_completions ALTER COLUMN round TYPE BIGINT USING round::BIGINT;
        ALTER TABLE red_keno_round_completions ALTER COLUMN completed_at TYPE BIGINT USING completed_at::BIGINT;
    `);

    const now = Date.now();
    await pool.query(`
        INSERT INTO red_keno_clock (id, started_at) VALUES (1, $1)
        ON CONFLICT (id) DO NOTHING
    `, [now]);
    await pool.query(`
        INSERT INTO cashier_red_keno_clock (id, started_at) VALUES (1, $1)
        ON CONFLICT (id) DO NOTHING
    `, [now]);
    await pool.query(`
        INSERT INTO cashier_red_keno_round_series (id, started_at) VALUES (1, $1)
        ON CONFLICT (id) DO NOTHING
    `, [now]);
}

const schemaReady = ensureSchema().then(() => true).catch(error => {
    console.error('red-keno schema error:', error.message);
    return false;
});

router.use(async (req, res, next) => {
    try {
        if (!await schemaReady) return fail(res, 'Red Keno store not ready on this server', 503);
        next();
    } catch (error) {
        return fail(res, 'Red Keno store not ready on this server', 503);
    }
});

function cashierRoundPrefix(yearIndex) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let remaining = Math.max(0, yearIndex);
    let prefix = '';
    do {
        prefix = alphabet[remaining % alphabet.length] + prefix;
        remaining = Math.floor(remaining / alphabet.length);
    } while (remaining > 0);
    return prefix.padStart(3, 'A');
}

function cashierRoundLabel(settings, round, interval) {
    if (!settings || round < 1) return null;
    const intervalMs = interval * 1000;
    const roundStartedAt = settings.startedAt + ((round - 1) * intervalMs);
    const seriesDate = new Date(settings.seriesStartedAt);
    let yearIndex = new Date(roundStartedAt).getUTCFullYear() - seriesDate.getUTCFullYear();
    const anniversaryAt = index => {
        const anniversary = new Date(settings.seriesStartedAt);
        anniversary.setUTCFullYear(seriesDate.getUTCFullYear() + index);
        return anniversary.getTime();
    };
    while (yearIndex > 0 && roundStartedAt < anniversaryAt(yearIndex)) yearIndex -= 1;
    while (roundStartedAt >= anniversaryAt(yearIndex + 1)) yearIndex += 1;
    const seriesYearStartedAt = anniversaryAt(yearIndex);
    const yearlyRound = Math.floor(Math.max(0, roundStartedAt - seriesYearStartedAt) / intervalMs) + 1;
    return `${cashierRoundPrefix(yearIndex)}${yearlyRound}${CASHIER_RED_KENO_ROUND_SUFFIX}`;
}

async function getScheduleSettings(source) {
    const cashier = source === 'cashier';
    const clockTable = cashier ? 'cashier_red_keno_clock' : 'red_keno_clock';
    const gameName = cashier ? 'red-keno-cashier' : 'red-keno';
    const clockResult = await pool.query(`SELECT started_at FROM ${clockTable} WHERE id = 1`);
    const clock = clockResult.rows[0];
    if (!clock) throw new Error('Red Keno clock is unavailable');

    const settingsResult = await pool.query(
        'SELECT timer_duration_seconds FROM game_control WHERE game_name = $1',
        [gameName]
    );
    const configured = Number(settingsResult.rows[0] && settingsResult.rows[0].timer_duration_seconds);
    const settings = {
        source: cashier ? 'cashier' : 'web',
        interval: Number.isInteger(configured) &&
            configured >= RED_KENO_MIN_INTERVAL && configured <= 3600
            ? configured
            : RED_KENO_DEFAULT_INTERVAL,
        startedAt: Number(clock.started_at)
    };
    if (cashier) {
        const seriesResult = await pool.query(
            'SELECT started_at FROM cashier_red_keno_round_series WHERE id = 1'
        );
        if (!seriesResult.rows[0]) throw new Error('Cashier Red Keno round series is unavailable');
        settings.seriesStartedAt = Number(seriesResult.rows[0].started_at);
    }
    return settings;
}

router.get('/schedule', async (req, res) => {
    try {
        const source = req.query.source === 'cashier' ? 'cashier' : 'web';
        const settings = await getScheduleSettings(source);
        const intervalMs = settings.interval * 1000;
        const serverNow = Date.now();
        const localRound = Math.floor(Math.max(0, serverNow - settings.startedAt) / intervalMs);
        const startedAt = settings.startedAt + (localRound * intervalMs);
        const round = source === 'cashier' && localRound > 0
            ? CASHIER_RED_KENO_ROUND_OFFSET + localRound
            : localRound;
        const nextRound = source === 'cashier'
            ? CASHIER_RED_KENO_ROUND_OFFSET + localRound + 1
            : localRound + 1;
        const countdown = Math.max(0, Math.ceil((startedAt + intervalMs - serverNow) / 1000));
        const response = { success: true, round, nextRound, startedAt, serverNow, countdown, interval: settings.interval };
        if (source === 'cashier') {
            response.roundLabel = localRound > 0
                ? cashierRoundLabel(settings, localRound, settings.interval)
                : null;
            response.nextRoundLabel = cashierRoundLabel(settings, localRound + 1, settings.interval);
            response.roundResetStartedAt = settings.seriesStartedAt;
        }
        return res.json(response);
    } catch (error) {
        console.error('[RED KENO] Could not load schedule:', error.message);
        return fail(res, 'Could not load Red Keno draw timing', 500);
    }
});

router.post('/complete', async (req, res) => {
    const round = Number(req.body && req.body.round);
    const interval = Number(req.body && req.body.interval);
    const requestedSource = req.body && req.body.source === 'cashier' ? 'cashier' : 'web';
    if (!Number.isSafeInteger(round) || round < 1 ||
        !Number.isInteger(interval) || interval < RED_KENO_MIN_INTERVAL || interval > 3600) {
        return fail(res, 'A valid round and interval are required', 400);
    }

    const source = requestedSource === 'cashier' && round >= CASHIER_RED_KENO_ROUND_OFFSET
        ? 'cashier'
        : 'web';
    const localRound = source === 'cashier' ? round - CASHIER_RED_KENO_ROUND_OFFSET : round;
    let settings;
    try {
        settings = await getScheduleSettings(source);
    } catch (error) {
        console.error('[RED KENO] Could not load schedule for completion:', error.message);
        return fail(res, 'Could not load Red Keno draw timing', 500);
    }
    if (interval !== settings.interval) return fail(res, 'The Red Keno draw interval has changed', 409);

    const completedAt = Date.now();
    const intervalMs = interval * 1000;
    const currentRound = Math.floor(Math.max(0, completedAt - settings.startedAt) / intervalMs);
    if (localRound > currentRound || localRound < currentRound - 1) {
        return fail(res, 'Only the current or just-finished Red Keno round can be completed', 409);
    }

    try {
        const drawResult = await pool.query(`
            SELECT (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS created_at_ms
            FROM red_keno_draws WHERE round = $1 AND interval_seconds = $2
        `, [round, interval]);
        const draw = drawResult.rows[0];
        if (!draw) return fail(res, 'The Red Keno draw has not been recorded', 409);
        if (!Number.isFinite(Number(draw.created_at_ms)) ||
            completedAt - Number(draw.created_at_ms) < 29000) {
            return fail(res, 'The Red Keno draw is still in progress', 409);
        }

        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const completion = await client.query(`
                INSERT INTO red_keno_round_completions (round, interval_seconds, completed_at)
                VALUES ($1, $2, $3)
                ON CONFLICT (round, interval_seconds) DO NOTHING
                RETURNING round
            `, [round, interval, completedAt]);
            if (completion.rowCount) {
                const clockTable = source === 'cashier' ? 'cashier_red_keno_clock' : 'red_keno_clock';
                const nextClockStart = completedAt - localRound * intervalMs;
                const updated = await client.query(`
                    UPDATE ${clockTable} SET started_at = $1
                    WHERE id = 1 AND started_at = $2
                `, [nextClockStart, settings.startedAt]);
                if (updated.rowCount !== 1) {
                    throw new Error('The Red Keno schedule changed during completion');
                }
            }
            await client.query('COMMIT');
            return res.json({ success: true, round, interval, nextCountdown: interval });
        } catch (error) {
            await client.query('ROLLBACK');
            if (error.message === 'The Red Keno schedule changed during completion') {
                return fail(res, error.message, 409);
            }
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('[RED KENO] Could not complete round:', error.message);
        return fail(res, 'Could not save the Red Keno timer', 500);
    }
});

router.get('/draw', async (req, res) => {
    const round = Number.parseInt(req.query.round, 10) || 0;
    const interval = Number.parseInt(req.query.interval, 10) || 0;
    const requestedSource = req.query.source === 'cashier' ? 'cashier' : 'web';
    if (!round || !interval) return fail(res, 'round and interval are required', 400);

    const source = requestedSource === 'cashier' && round >= CASHIER_RED_KENO_ROUND_OFFSET
        ? 'cashier'
        : 'web';
    const localRound = source === 'cashier' ? round - CASHIER_RED_KENO_ROUND_OFFSET : round;
    try {
        const settings = await getScheduleSettings(source);
        const currentRound = Math.floor(Math.max(0, Date.now() - settings.startedAt) / (settings.interval * 1000));
        if (interval !== settings.interval || localRound < 1 || localRound > currentRound) {
            return fail(res, 'This Red Keno draw is not open yet', 409);
        }

        await pool.query(`
            INSERT INTO red_keno_draws (round, interval_seconds, numbers)
            VALUES ($1, $2, $3)
            ON CONFLICT (round, interval_seconds) DO NOTHING
        `, [round, interval, JSON.stringify(randomDraw())]);
        const result = await pool.query(`
            SELECT numbers, (EXTRACT(EPOCH FROM created_at) * 1000)::BIGINT AS started_at
            FROM red_keno_draws WHERE round = $1 AND interval_seconds = $2
        `, [round, interval]);
        const row = result.rows[0];
        if (!row) return fail(res, 'Could not load the Red Keno draw', 500);
        let numbers;
        try {
            numbers = JSON.parse(row.numbers);
        } catch (error) {
            console.error('[RED KENO] Invalid stored draw:', error.message);
            return fail(res, 'The recorded Red Keno draw is invalid', 500);
        }
        return res.json({
            success: true,
            round,
            numbers,
            startedAt: Number(row.started_at) || null
        });
    } catch (error) {
        console.error('[RED KENO] Could not load draw:', error.message);
        return fail(res, 'Could not load the Red Keno draw', 500);
    }
});

router.get('/state', async (req, res) => {
    const userId = parseId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
        const result = await pool.query(
            'SELECT state_json, saved_at FROM red_keno_state WHERE user_id = $1',
            [userId]
        );
        const row = result.rows[0];
        if (!row) return res.json({ success: true, state: null });
        let state;
        try {
            state = JSON.parse(row.state_json);
        } catch (error) {
            return res.json({ success: true, state: null });
        }
        state.savedAt = row.saved_at;
        return res.json({ success: true, state });
    } catch (error) {
        console.error('[RED KENO] Could not load player state:', error.message);
        return fail(res, 'Could not load Red Keno state', 500);
    }
});

router.post('/state', async (req, res) => {
    const body = req.body || {};
    const userId = parseId(body.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    if (!body.state || typeof body.state !== 'object') return fail(res, 'state object is required', 400);

    const savedAt = Date.now();
    const json = JSON.stringify(body.state);
    if (json.length > 512 * 1024) return fail(res, 'State is too large', 413);
    try {
        await pool.query(`
            INSERT INTO red_keno_state (user_id, state_json, saved_at, updated_at)
            VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
            ON CONFLICT (user_id) DO UPDATE SET
                state_json = EXCLUDED.state_json,
                saved_at = EXCLUDED.saved_at,
                updated_at = CURRENT_TIMESTAMP
        `, [userId, json, savedAt]);
        return res.json({ success: true, savedAt });
    } catch (error) {
        console.error('[RED KENO] Could not save player state:', error.message);
        return fail(res, 'Could not save Red Keno state', 500);
    }
});

router.delete('/state', async (req, res) => {
    const userId = parseId(req.query.userId);
    if (!userId) return fail(res, 'Log in to play', 401);
    try {
        await pool.query('DELETE FROM red_keno_state WHERE user_id = $1', [userId]);
        return res.json({ success: true });
    } catch (error) {
        console.error('[RED KENO] Could not delete player state:', error.message);
        return fail(res, 'Could not delete Red Keno state', 500);
    }
});

module.exports = router;
