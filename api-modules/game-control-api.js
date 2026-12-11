// Game Control API - manage game settings, health, rooms, and bonus budgets
const express = require('express');
const { pool } = require('../database/db');

const router = express.Router();
router.use(express.json());
router.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!rootAuthHandler) {
        return res.status(503).json({ success: false, message: 'Root authorization is unavailable.' });
    }
    rootAuthHandler(req, res, () => {
        if (!req.authUser || !['superroot', 'admin'].includes(req.authUser.role)) {
            return res.status(403).json({ success: false, message: 'Only Root administrators can change game controls.' });
        }
        next();
    });
});

let timerSavedHandler = null;
let roundResetPeriodSavedHandler = null;
let rootAuthHandler = null;

router.setRootAuth = handler => {
    if (typeof handler !== 'function') throw new TypeError('Root authorization handler must be a function');
    rootAuthHandler = handler;
};

router.setTimerSavedHandler = handler => {
    if (typeof handler !== 'function') {
        throw new TypeError('Game timer save handler must be a function');
    }
    timerSavedHandler = handler;
};

router.setRoundResetPeriodSavedHandler = handler => {
    if (typeof handler !== 'function') {
        throw new TypeError('Round reset period save handler must be a function');
    }
    roundResetPeriodSavedHandler = handler;
};

const DEFAULT_ROUND_RESET_PERIOD_DAYS = 365;
const RISK_LIMIT_GAME_KEYS = new Set([
    'keno', 'red-keno', 'spinwin-virtual', 'virtual-football', 'boom-mines',
    'slot-machine-casino', 'plinko'
]);

const DEFAULT_TIMER_SECONDS = {
    keno: 30,
    bingo: 120,
    'speed-bingo': 60,
    'spin-win': 50,
    'red-keno': 60,
    'red-keno-cashier': 60,
    'spinwin-virtual': 25,
    'spinwin-virtual-cashier': 60,
    'virtual-football-cashier': 120
};

function getDefaultTimerSeconds(gameName) {
    return DEFAULT_TIMER_SECONDS[String(gameName || '').trim().toLowerCase()] || 60;
}

async function ensureGameControlSchema() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS game_control (
            game_name TEXT PRIMARY KEY,
            enabled INTEGER DEFAULT 1,
            visible INTEGER DEFAULT 1,
            health_status TEXT DEFAULT 'healthy',
            bonus_budget REAL DEFAULT 0,
            timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
            max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0),
            max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0),
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )
    `);
    let columns = await pool.query(`SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'game_control'`);
    const existing = new Set(columns.rows.map(column => column.name));
    if (!existing.has('timer_duration_seconds')) {
        await pool.query('ALTER TABLE game_control ADD COLUMN IF NOT EXISTS timer_duration_seconds INTEGER NOT NULL DEFAULT 60');
        await pool.query(`UPDATE game_control
            SET timer_duration_seconds = CASE LOWER(game_name)
                WHEN 'bingo' THEN 120 WHEN 'spin-win' THEN 50 ELSE timer_duration_seconds END
            WHERE LOWER(game_name) IN ('bingo', 'spin-win')`);
    }
    for (const [name, definition] of [
        ['visible', 'INTEGER NOT NULL DEFAULT 1'],
        ['max_bet', 'REAL CHECK(max_bet IS NULL OR max_bet > 0)'],
        ['max_daily_loss', 'REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0)']
    ]) {
        if (!existing.has(name)) await pool.query(`ALTER TABLE game_control ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
    }
    await pool.query(`CREATE TABLE IF NOT EXISTS bingo_rooms (
        id BIGSERIAL PRIMARY KEY,
        room_number INTEGER UNIQUE NOT NULL,
        name TEXT NOT NULL,
        stake REAL NOT NULL DEFAULT 10,
        prize_pool REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'waiting',
        max_players INTEGER NOT NULL DEFAULT 100,
        current_players INTEGER NOT NULL DEFAULT 0,
        round_number INTEGER NOT NULL DEFAULT 1,
        start_time TIMESTAMPTZ,
        end_time TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS game_round_reset_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        period_days INTEGER NOT NULL DEFAULT ${DEFAULT_ROUND_RESET_PERIOD_DAYS},
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`);
    await pool.query(
        'INSERT INTO game_round_reset_settings (id, period_days) VALUES (1, $1) ON CONFLICT DO NOTHING',
        [DEFAULT_ROUND_RESET_PERIOD_DAYS]
    );
}

let gameControlSchemaReady;
router.use((req, res, next) => {
    if (!gameControlSchemaReady) {
        gameControlSchemaReady = ensureGameControlSchema().catch(error => {
            gameControlSchemaReady = null;
            throw error;
        });
    }
    gameControlSchemaReady.then(() => next()).catch(error => {
        console.error('Game control schema initialization failed:', error.message);
        res.status(500).json({ success: false, message: 'Could not initialize game controls.' });
    });
});

router.get('/round-reset-period', async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT period_days FROM game_round_reset_settings WHERE id = 1');
        res.json({
            success: true,
            settings: { period_days: Number(rows[0] && rows[0].period_days) || DEFAULT_ROUND_RESET_PERIOD_DAYS }
        });
    } catch (error) {
        console.error('Could not load round reset period:', error.message);
        res.status(500).json({ success: false, message: 'Could not load round reset period' });
    }
});

router.put('/round-reset-period', async (req, res) => {
    const periodDays = Number(req.body && req.body.period_days);
    if (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > 3650) {
        return res.status(400).json({
            success: false,
            message: 'Round reset period must be a whole number between 1 and 3650 days'
        });
    }

    try {
        await pool.query(
        `INSERT INTO game_round_reset_settings (id, period_days, updated_at)
         VALUES (1, $1, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
         period_days = excluded.period_days,
         updated_at = excluded.updated_at`,
        [periodDays]
        );
        try {
            if (roundResetPeriodSavedHandler) await roundResetPeriodSavedHandler(periodDays);
        } catch (error) {
            console.error('Round reset period was saved but could not be applied to active rooms:', error.message);
            return res.status(500).json({
                success: false,
                message: 'Round reset period was saved, but could not be applied to active rooms.'
            });
        }
        res.json({ success: true, settings: { period_days: periodDays } });
    } catch (error) {
        console.error('Could not save round reset period:', error.message);
        res.status(500).json({ success: false, message: 'Could not save round reset period' });
    }
});

// GET - Get game control settings
router.get('/settings/:gameName', async (req, res) => {
    const { gameName } = req.params;
    try {
        const { rows } = await pool.query('SELECT * FROM game_control WHERE game_name = $1', [gameName]);
        const row = rows[0];
        if (!row) {
            return res.json({
                success: true,
                settings: {
                    game_name: gameName,
                    enabled: true,
                    visible: true,
                    health_status: 'healthy',
                    bonus_budget: 0,
                    timer_duration_seconds: getDefaultTimerSeconds(gameName),
                    max_bet: null,
                    max_daily_loss: null
                }
            });
        }
        res.json({
            success: true,
            settings: {
                game_name: row.game_name,
                enabled: row.enabled === 1,
                visible: row.visible !== 0,
                health_status: row.health_status,
                bonus_budget: row.bonus_budget,
                timer_duration_seconds: Number(row.timer_duration_seconds) ||
                    getDefaultTimerSeconds(gameName),
                max_bet: row.max_bet == null ? null : Number(row.max_bet),
                max_daily_loss: row.max_daily_loss == null ? null : Number(row.max_daily_loss)
            }
        });
    } catch (error) {
        console.error('Error fetching game control settings:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

router.put('/risk-limits', async (req, res) => {
    const gameName = String(req.body && req.body.game_name || '').trim().toLowerCase();
    if (!RISK_LIMIT_GAME_KEYS.has(gameName)) {
        return res.status(400).json({ success: false, message: 'Choose one of the supported game keys.' });
    }

    const parseLimit = value => {
        if (value === null || value === undefined || value === '') return { value: null };
        const number = Number(value);
        if (!Number.isFinite(number) || number <= 0 || number > 1_000_000_000) {
            return { error: 'Limits must be empty or a positive amount no greater than 1,000,000,000 ETB.' };
        }
        return { value: Math.round(number * 100) / 100 };
    };
    const maxBet = parseLimit(req.body && req.body.max_bet);
    const maxDailyLoss = parseLimit(req.body && req.body.max_daily_loss);
    if (maxBet.error || maxDailyLoss.error) {
        return res.status(400).json({
            success: false,
            message: maxBet.error || maxDailyLoss.error
        });
    }

    try {
        await pool.query(
        `INSERT INTO game_control (game_name, max_bet, max_daily_loss, updated_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
         ON CONFLICT(game_name) DO UPDATE SET
         max_bet = excluded.max_bet,
         max_daily_loss = excluded.max_daily_loss,
         updated_at = CURRENT_TIMESTAMP`,
        [gameName, maxBet.value, maxDailyLoss.value]
        );
        res.json({
            success: true,
            settings: { game_name: gameName, max_bet: maxBet.value, max_daily_loss: maxDailyLoss.value }
        });
    } catch (error) {
        console.error(`Could not save ${gameName} risk limits:`, error.message);
        res.status(500).json({ success: false, message: 'Could not save game risk limits.' });
    }
});

router.put('/timer', async (req, res) => {
    const gameName = String(req.body && req.body.game_name || '').trim().toLowerCase();
    const duration = Number(req.body && req.body.timer_duration_seconds);
    const minimumDuration = [
        'red-keno', 'redkeno', 'red-keno-cashier', 'virtual-football-cashier'
    ].includes(gameName) ? 31 : 5;
    if (!gameName) {
        return res.status(400).json({ success: false, message: 'Game name is required' });
    }
    if (!Number.isInteger(duration) || duration < minimumDuration || duration > 3600) {
        return res.status(400).json({
            success: false,
            message: `Game timer must be a whole number between ${minimumDuration} and 3600 seconds`
        });
    }

    const canonicalGameName = gameName === 'redkeno' ? 'red-keno' : gameName;
    const saveTimer = async (previousDuration, applyTimer = true) => {
        try {
            await pool.query(
            `INSERT INTO game_control (game_name, timer_duration_seconds, updated_at)
             VALUES ($1, $2, CURRENT_TIMESTAMP)
             ON CONFLICT(game_name) DO UPDATE SET
             timer_duration_seconds = excluded.timer_duration_seconds,
             updated_at = excluded.updated_at`,
            [canonicalGameName, duration]
            );
        } catch (error) {
            console.error('Could not save game timer settings:', error.message);
            return res.status(500).json({ success: false, message: 'Could not save game timer settings' });
        }
        if (applyTimer && timerSavedHandler) {
            try {
                await timerSavedHandler(canonicalGameName, duration, previousDuration);
            } catch (error) {
                console.error('Game timer was saved but could not be applied to active rooms:', error.message);
                return res.status(500).json({
                    success: false,
                    message: 'Timer was saved, but could not be applied to active game rooms.'
                });
            }
        }
        res.json({ success: true, settings: { game_name: canonicalGameName, timer_duration_seconds: duration } });
    };

    const activeTicketTables = {
        'red-keno': 'cashier_red_keno_bets',
        'red-keno-cashier': 'cashier_red_keno_bets',
        'virtual-football-cashier': 'cashier_virtual_football_tickets'
    };
    const activeTicketTable = activeTicketTables[canonicalGameName];
    if (!activeTicketTable) return saveTimer();
    try {
        const { rows } = await pool.query(
            'SELECT timer_duration_seconds FROM game_control WHERE game_name = $1',
            [canonicalGameName]
        );
        const row = rows[0];
        const previousDuration = Number(row && row.timer_duration_seconds) ||
            getDefaultTimerSeconds(canonicalGameName);
        if (previousDuration === duration) return saveTimer(previousDuration, false);
        const openTickets = await pool.query(`SELECT COUNT(*) AS open_count FROM ${activeTicketTable} WHERE status = 'open'`);
        if (Number(openTickets.rows[0].open_count) > 0) {
            return res.status(409).json({
                success: false,
                message: canonicalGameName === 'virtual-football-cashier'
                    ? 'Wait for all cashier Virtual Football tickets to settle before changing the timer.'
                    : 'Settle all active cashier Red Keno tickets before changing the draw timer.'
            });
        }
        return saveTimer(previousDuration);
    } catch (error) {
        console.error('Could not check active tickets before changing the game timer:', error.message);
        res.status(500).json({ success: false, message: 'Could not check active tickets before changing the timer' });
    }
});

// POST - Toggle game enable/disable
router.post('/toggle', async (req, res) => {
    const { game_name, enabled } = req.body;

    if (!game_name) {
        return res.status(400).json({ success: false, message: 'Game name is required' });
    }

    try {
        await pool.query(
        `INSERT INTO game_control (game_name, enabled, timer_duration_seconds, updated_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
         ON CONFLICT(game_name) DO UPDATE SET
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
        [game_name, enabled ? 1 : 0, getDefaultTimerSeconds(game_name)]
        );
        res.json({ success: true, message: `${game_name} ${enabled ? 'enabled' : 'disabled'}` });
    } catch (error) {
        console.error('Error toggling game:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST - Toggle game visibility
router.post('/visibility', async (req, res) => {
    const { game_name, visible } = req.body;

    if (!game_name) {
        return res.status(400).json({ success: false, message: 'Game name is required' });
    }

    try {
        await pool.query(
        `INSERT INTO game_control (game_name, visible, timer_duration_seconds, updated_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
         ON CONFLICT(game_name) DO UPDATE SET
         visible = excluded.visible,
         updated_at = excluded.updated_at`,
        [game_name, visible ? 1 : 0, getDefaultTimerSeconds(game_name)]
        );
        res.json({ success: true, message: `${game_name} ${visible ? 'visible' : 'hidden'}` });
    } catch (error) {
        console.error('Error toggling visibility:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

// Helper: check whether a game is enabled in the centralized game_control table.
// Returns true if the row is missing or enabled = 1.
// Helper: map dashboard game names to bet table game_type values.
// The DB contains inconsistent casing from different clients, so we check
// the most likely variants in order.
function betGameTypes(dashboardGame) {
    const map = {
        'bingo': ['bingo', 'Bingo'],
        'spin-win': ['spinwin', 'Spin & Win', 'spinwin-vr', 'Spin Win VR'],
        'speed-bingo': ['speed-bingo', 'Speed Bingo'],
        'keno': ['fast-keno', 'Keno'],
        'red-keno': ['red-keno', 'Red Keno'],
        'boom-mines': ['boom-mines', 'Boom Mines'],
        'slot-machine-casino': ['slot-machine-casino', 'Slot Machine Casino'],
        'plinko': ['plinko', 'Plinko'],
        'spinwin-virtual': ['spinwin-vr', 'Spin Win VR', 'spinwin-virtual'],
        'virtual-football': ['virtual', 'Virtual Football'],
        'lucky': ['lucky', 'Lucky Draw'],
        'sport-prediction': ['sports', 'Sport Prediction']
    };
    return map[dashboardGame] || [dashboardGame];
}

// GET - Get completed bet totals for the game RTP and profit analysis.
router.get('/analysis', async (req, res) => {
    const { startDate, endDateExclusive } = req.query;
    const hasStartDate = typeof startDate === 'string' && startDate.length > 0;
    const hasEndDate = typeof endDateExclusive === 'string' && endDateExclusive.length > 0;
    const isValidDateTime = value =>
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value;

    if (hasStartDate !== hasEndDate ||
        (hasStartDate && (!isValidDateTime(startDate) ||
            !isValidDateTime(endDateExclusive) ||
            Date.parse(startDate) >= Date.parse(endDateExclusive)))) {
        return res.status(400).json({ success: false, message: 'A valid start and end date range is required' });
    }

    const dateFilter = hasStartDate
        ? ' AND CAST(created_at AS TIMESTAMPTZ) >= $1::timestamptz AND CAST(created_at AS TIMESTAMPTZ) < $2::timestamptz'
        : '';
    const params = hasStartDate ? [startDate, endDateExclusive] : [];

    try {
        const { rows } = await pool.query(`
        SELECT
            LOWER(game_type) as game_type,
            COUNT(*) as bet_count,
            COALESCE(SUM(stake_amount), 0) as total_bets,
            COALESCE(SUM(actual_win), 0) as total_payout
        FROM bets
        WHERE LOWER(COALESCE(status, '')) IN ('settled', 'won', 'lost')${dateFilter}
        GROUP BY LOWER(game_type)
        ORDER BY LOWER(game_type)
    `, params);
        res.json({ success: true, games: rows || [] });
    } catch (error) {
        console.error('Error fetching game analysis:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET - Get daily stats for a game
router.get('/daily-stats', async (req, res) => {
    const { game, date } = req.query;

    if (!game || !date) {
        return res.status(400).json({ success: false, message: 'Game and date are required' });
    }

    const types = betGameTypes(game);
    const placeholders = types.map((type, index) => `LOWER($${index + 2})`).join(', ');
    const params = types.map(t => t.toLowerCase());

    const sql = `
        SELECT
            COUNT(DISTINCT user_id) as players,
            COUNT(*) as games,
            COALESCE(SUM(stake_amount), 0) as total_stakes,
            COALESCE(SUM(actual_win), 0) as total_wins
        FROM bets
        WHERE CAST(created_at AS DATE) = $1::date
          AND LOWER(game_type) IN (${placeholders})
    `;

    try {
        const { rows } = await pool.query(sql, [date, ...params]);
        const row = rows[0];
        res.json({
            success: true,
            game: game,
            date: date,
            players: row ? row.players : 0,
            games: row ? row.games : 0,
            total_stakes: row ? row.total_stakes : 0,
            total_wins: row ? row.total_wins : 0
        });
    } catch (error) {
        console.error('Error fetching daily stats:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

// GET - Get game rooms for multiplayer games
router.get('/rooms', async (req, res) => {
    const { game } = req.query;

    if (!game) {
        return res.status(400).json({ success: false, message: 'Game parameter is required' });
    }

    if (!['bingo', 'speed-bingo', 'spin-win'].includes(game)) return res.json({ success: true, rooms: [] });
    try {
        const { rows } = await pool.query(
            'SELECT id, room_number AS room_id, stake, current_players AS players, status FROM bingo_rooms ORDER BY room_number ASC'
        );
        const rooms = rows.map(row => ({
            room_id: row.room_id,
            stake: parseFloat(row.stake) || 0,
            players: row.players || 0,
            status: row.status || 'WAITING'
        }));
        res.json({ success: true, rooms });
    } catch (error) {
        console.error('Error fetching game rooms:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

// POST - Manage bonus budget for VR games
router.post('/bonus', async (req, res) => {
    const { game_name, action, amount } = req.body;

    if (!game_name || !action || !amount) {
        return res.status(400).json({ success: false, message: 'Game name, action, and amount are required' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(
            `INSERT INTO game_control (game_name, bonus_budget, timer_duration_seconds)
             VALUES ($1, 0, $2) ON CONFLICT (game_name) DO NOTHING`,
            [game_name, getDefaultTimerSeconds(game_name)]
        );
        const { rows } = await client.query(
            'SELECT bonus_budget FROM game_control WHERE game_name = $1 FOR UPDATE',
            [game_name]
        );
        const currentBudget = Number(rows[0] && rows[0].bonus_budget) || 0;
        let newBudget;

        if (action === 'add') {
            newBudget = currentBudget + Number(amount);
        } else if (action === 'remove') {
            newBudget = Math.max(0, currentBudget - Number(amount));
        } else {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: 'Invalid action' });
        }

        await client.query(
            `UPDATE game_control SET bonus_budget = $1, updated_at = CURRENT_TIMESTAMP
             WHERE game_name = $2`,
            [newBudget, game_name]
        );
        await client.query('COMMIT');
        res.json({
            success: true,
            total_budget: newBudget,
            message: `Bonus budget ${action === 'add' ? 'added' : 'removed'} successfully`
        });
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError => console.error('Could not roll back bonus budget:', rollbackError.message));
        console.error('Error updating bonus budget:', error.message);
        res.status(500).json({ success: false, message: error.message });
    } finally {
        client.release();
    }
});

module.exports = router;
