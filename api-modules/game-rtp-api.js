const express = require('express');
const { pool } = require('../database/db');

const router = express.Router();
router.use(express.json());

const RTP_LEVELS = ['minimum', 'standard', 'high'];
let rootAuthHandler = null;

router.setRootAuth = handler => {
    if (typeof handler !== 'function') throw new TypeError('Root authorization handler must be a function');
    rootAuthHandler = handler;
};

router.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!rootAuthHandler) {
        return res.status(503).json({ success: false, message: 'Root authorization is unavailable.' });
    }
    rootAuthHandler(req, res, () => {
        if (!req.authUser || !['superroot', 'admin'].includes(req.authUser.role)) {
            return res.status(403).json({ success: false, message: 'Only Root administrators can change RTP settings.' });
        }
        next();
    });
});

function normalizeGameName(gameName) {
    if (gameName === null || gameName === undefined) return '';

    const normalized = String(gameName)
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, '-')
        .replace(/[^a-z0-9-]+/g, '-');

    const compact = normalized.replace(/-+/g, '-').replace(/^-|-$/g, '');
    const aliases = {
        'boommine': 'boom-mines',
        'boommines': 'boom-mines',
        'boom-mine': 'boom-mines',
        'boom-mines': 'boom-mines',
        'boom-mine-game': 'boom-mines',
        'boomb-mine': 'boom-mines',
        'boomb-mines': 'boom-mines',
        'boomb-mine-game': 'boom-mines',
        'boom-minefield': 'boom-mines',
        'redkeno': 'red-keno'
    };

    return aliases[compact] || compact;
}

const SHARED_POOL_GAME_NAMES = new Set(['bingo', 'speed-bingo', 'spin-win']);
const RTP_LEVEL_COLUMNS = [
    ['minimum_rtp', 'REAL'],
    ['standard_rtp', 'REAL'],
    ['high_rtp', 'REAL'],
    ['active_rtp_level', "TEXT NOT NULL DEFAULT 'standard'"]
];

async function ensureRtpLevelColumns() {
    await pool.query(`CREATE TABLE IF NOT EXISTS game_rtp_settings (
            id BIGSERIAL PRIMARY KEY,
            game_name TEXT UNIQUE NOT NULL,
            rtp REAL NOT NULL DEFAULT 95,
            profit_margin REAL NOT NULL DEFAULT 5,
            win_adjustment TEXT NOT NULL DEFAULT 'medium',
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )`);
    const { rows } = await pool.query(`SELECT column_name AS name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'game_rtp_settings'`);
    const existing = new Set(rows.map(column => column.name));
    for (const [name, definition] of RTP_LEVEL_COLUMNS) {
        if (!existing.has(name)) {
            await pool.query(`ALTER TABLE game_rtp_settings ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
        }
    }
}
function getRtpBounds(gameName) {
    return {
        minimum: ['keno', 'red-keno'].includes(gameName) ? 1 : 0,
        maximum: SHARED_POOL_GAME_NAMES.has(gameName) ? 99 : 100
    };
}

function roundedRtp(value) {
    return Math.round(Number(value) * 10) / 10;
}

function defaultLevels(rtp, gameName) {
    const bounds = getRtpBounds(gameName);
    const standard = Math.min(bounds.maximum, Math.max(bounds.minimum, roundedRtp(rtp)));
    return {
        minimum_rtp: Math.max(bounds.minimum, roundedRtp(standard - 5)),
        standard_rtp: standard,
        high_rtp: Math.min(bounds.maximum, roundedRtp(standard + 5)),
        active_rtp_level: 'standard'
    };
}

function settingsForRow(row, gameName) {
    const fallbackRtp = SHARED_POOL_GAME_NAMES.has(gameName) ? 77 : 95;
    const currentRtp = row && Number.isFinite(Number(row.rtp)) ? Number(row.rtp) : fallbackRtp;
    const defaults = defaultLevels(currentRtp, gameName);
    const profile = row && row.minimum_rtp !== null && row.minimum_rtp !== undefined &&
        row.standard_rtp !== null && row.standard_rtp !== undefined &&
        row.high_rtp !== null && row.high_rtp !== undefined &&
        Number.isFinite(Number(row.minimum_rtp)) && Number.isFinite(Number(row.standard_rtp)) && Number.isFinite(Number(row.high_rtp)) &&
        RTP_LEVELS.includes(row.active_rtp_level)
        ? {
            minimum_rtp: Number(row.minimum_rtp),
            standard_rtp: Number(row.standard_rtp),
            high_rtp: Number(row.high_rtp),
            active_rtp_level: row.active_rtp_level
        }
        : defaults;

    return {
        game_name: gameName,
        rtp: currentRtp,
        profit_margin: 100 - currentRtp,
        win_adjustment: row && row.win_adjustment || 'medium',
        ...profile
    };
}

function validateRtpLevels(input, gameName, currentRow) {
    const bounds = getRtpBounds(gameName);
    const hasLevels = ['minimum_rtp', 'standard_rtp', 'high_rtp'].every(key =>
        input[key] !== undefined
    );
    let profile = currentRow ? settingsForRow(currentRow, gameName) : defaultLevels(input.rtp, gameName);

    if (hasLevels) {
        profile = {
            minimum_rtp: Number(input.minimum_rtp),
            standard_rtp: Number(input.standard_rtp),
            high_rtp: Number(input.high_rtp),
            active_rtp_level: input.active_rtp_level || 'standard'
        };
    } else {
        profile.active_rtp_level = currentRow && RTP_LEVELS.includes(currentRow.active_rtp_level)
            ? currentRow.active_rtp_level
            : 'standard';
        const activeField = `${profile.active_rtp_level}_rtp`;
        const nextRtp = Number(input.rtp);
        if (Number.isFinite(nextRtp)) {
            profile[activeField] = nextRtp;
            if (profile.minimum_rtp > profile.standard_rtp) profile.minimum_rtp = profile.standard_rtp = nextRtp;
            if (profile.standard_rtp > profile.high_rtp) profile.standard_rtp = profile.high_rtp = nextRtp;
        }
    }

    const values = RTP_LEVELS.map(level => profile[`${level}_rtp`]);
    if (values.some(value => !Number.isFinite(value) || value < bounds.minimum || value > bounds.maximum)) {
        throw new Error(`RTP levels for ${gameName} must be between ${bounds.minimum} and ${bounds.maximum}`);
    }
    if (profile.minimum_rtp > profile.standard_rtp || profile.standard_rtp > profile.high_rtp) {
        throw new Error('RTP levels must be ordered Minimum ≤ Standard ≤ High.');
    }
    if (!RTP_LEVELS.includes(profile.active_rtp_level)) {
        throw new Error('Active RTP level must be Minimum, Standard, or High.');
    }

    profile = Object.fromEntries(RTP_LEVELS.map(level => [`${level}_rtp`, roundedRtp(profile[`${level}_rtp`])])
        .concat([['active_rtp_level', profile.active_rtp_level]]));
    return { ...profile, rtp: profile[`${profile.active_rtp_level}_rtp`] };
}

async function saveSetting(input) {
    const gameName = normalizeGameName(input && input.game_name);
    if (!gameName) throw new Error('Game name is required');
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT * FROM game_rtp_settings WHERE game_name = $1 FOR UPDATE', [gameName]);
        const currentRow = rows[0];
        const isSharedPoolGame = SHARED_POOL_GAME_NAMES.has(gameName);
        const legacyRtp = Number(input.rtp);
        const hasLevels = input.minimum_rtp !== undefined && input.standard_rtp !== undefined && input.high_rtp !== undefined;
        if (!hasLevels && !Number.isFinite(legacyRtp)) {
            const error = new Error('RTP must be a number');
            error.status = 400;
            throw error;
        }
        let effectiveInput = input;
        if (isSharedPoolGame) {
            const margin = input.profit_margin === undefined ? 100 - legacyRtp : Number(input.profit_margin);
            if (!Number.isFinite(margin) || margin < 1 || margin > 100 || Math.abs(legacyRtp + margin - 100) > 0.1) {
                const error = new Error('RTP + Platform Profit must equal 100%, with profit between 1 and 100');
                error.status = 400;
                throw error;
            }
            effectiveInput = { ...input, rtp: 100 - margin };
        }
        let profile;
        try {
            profile = validateRtpLevels(effectiveInput, gameName, currentRow);
        } catch (validationError) {
            validationError.status = 400;
            throw validationError;
        }

        const bounds = getRtpBounds(gameName);
        if (!Number.isFinite(profile.rtp) || profile.rtp < bounds.minimum || profile.rtp > bounds.maximum) {
            const error = new Error(`RTP must be between ${bounds.minimum} and ${bounds.maximum}`);
            error.status = 400;
            throw error;
        }
        if (!isSharedPoolGame && input.profit_margin !== undefined) {
            const margin = Number(input.profit_margin);
            if (!Number.isFinite(margin) || margin < 0 || margin > 100 || Math.abs(profile.rtp + margin - 100) > 0.1) {
                const error = new Error('RTP + Profit Margin must equal 100%');
                error.status = 400;
                throw error;
            }
        }
        const winAdjustment = input.win_adjustment || currentRow && currentRow.win_adjustment || 'medium';
        const validAdjustments = ['very-easy', 'easy', 'medium', 'hard', 'very-hard'];
        if (!validAdjustments.includes(winAdjustment)) {
            const error = new Error(`Invalid win adjustment for ${gameName}`);
            error.status = 400;
            throw error;
        }

        const result = await client.query(
            `INSERT INTO game_rtp_settings
                (game_name, rtp, profit_margin, win_adjustment, minimum_rtp, standard_rtp, high_rtp, active_rtp_level, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP)
             ON CONFLICT(game_name) DO UPDATE SET
                rtp = excluded.rtp,
                profit_margin = excluded.profit_margin,
                win_adjustment = excluded.win_adjustment,
                minimum_rtp = excluded.minimum_rtp,
                standard_rtp = excluded.standard_rtp,
                high_rtp = excluded.high_rtp,
                active_rtp_level = excluded.active_rtp_level,
                updated_at = excluded.updated_at
             RETURNING id`,
            [gameName, profile.rtp, 100 - profile.rtp, winAdjustment,
                profile.minimum_rtp, profile.standard_rtp, profile.high_rtp, profile.active_rtp_level]
        );
        await client.query('COMMIT');
        return {
            game_name: gameName,
            ...profile,
            profit_margin: 100 - profile.rtp,
            win_adjustment: winAdjustment,
            id: result.rows[0].id
        };
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError => console.error('Could not roll back game RTP settings:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }
}

router.get('/', async (req, res) => {
    try {
        await ensureRtpLevelColumns();
        const { rows } = await pool.query('SELECT * FROM game_rtp_settings ORDER BY game_name');
        res.json({ success: true, settings: rows.map(row => settingsForRow(row, row.game_name)) });
    } catch (error) {
        console.error('Error fetching all game RTP settings:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get('/:gameName', async (req, res) => {
    const { gameName } = req.params;
    const normalizedGameName = normalizeGameName(gameName);
    try {
        await ensureRtpLevelColumns();
        const { rows } = await pool.query('SELECT * FROM game_rtp_settings WHERE game_name = $1', [normalizedGameName]);
        res.json({ success: true, settings: settingsForRow(rows[0], normalizedGameName || gameName) });
    } catch (error) {
        console.error('Error fetching game RTP settings:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

router.post('/bulk', async (req, res) => {
    const { settings } = req.body;
    if (!Array.isArray(settings) || settings.length === 0) {
        return res.status(400).json({ success: false, message: 'At least one game setting is required' });
    }

    let client;
    let transactionStarted = false;
    try {
        await ensureRtpLevelColumns();
        const normalizedSettings = [];
        const seenGames = new Set();
        const validAdjustments = ['very-easy', 'easy', 'medium', 'hard', 'very-hard'];
        for (const setting of settings) {
            const gameName = normalizeGameName(setting && setting.game_name);
            if (!gameName) {
                return res.status(400).json({ success: false, message: 'Every setting must include a game name' });
            }
            if (seenGames.has(gameName)) {
                return res.status(400).json({ success: false, message: `Duplicate game setting: ${gameName}` });
            }
            seenGames.add(gameName);
            if (SHARED_POOL_GAME_NAMES.has(gameName)) continue;
            const rtp = Number(setting && setting.rtp);
            const bounds = getRtpBounds(gameName);
            if (!Number.isFinite(rtp) || rtp < bounds.minimum || rtp > bounds.maximum) {
                return res.status(400).json({ success: false, message: `RTP must be between ${bounds.minimum} and ${bounds.maximum}` });
            }
            const winAdjustment = setting.win_adjustment || 'medium';
            if (!validAdjustments.includes(winAdjustment)) {
                return res.status(400).json({ success: false, message: `Invalid win adjustment for ${gameName}` });
            }
            normalizedSettings.push({ ...setting, game_name: gameName, rtp, win_adjustment: winAdjustment });
        }

        if (!normalizedSettings.length) {
            return res.json({ success: true, message: 'Shared-game prize payout settings are managed separately', settings: [] });
        }

        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const resultSettings = [];
        for (const setting of normalizedSettings) {
            const currentResult = await client.query(
                'SELECT * FROM game_rtp_settings WHERE game_name = $1',
                [setting.game_name]
            );
            const currentRow = currentResult.rows[0];
            const profile = validateRtpLevels(setting, setting.game_name, currentRow);
            await client.query(`INSERT INTO game_rtp_settings
                    (game_name, rtp, profit_margin, win_adjustment, minimum_rtp, standard_rtp, high_rtp, active_rtp_level, updated_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP)
                    ON CONFLICT(game_name) DO UPDATE SET
                    rtp = excluded.rtp, profit_margin = excluded.profit_margin,
                    win_adjustment = excluded.win_adjustment,
                    minimum_rtp = excluded.minimum_rtp, standard_rtp = excluded.standard_rtp,
                    high_rtp = excluded.high_rtp, active_rtp_level = excluded.active_rtp_level,
                    updated_at = excluded.updated_at`,
            [setting.game_name, profile.rtp, 100 - profile.rtp, setting.win_adjustment,
                profile.minimum_rtp, profile.standard_rtp, profile.high_rtp, profile.active_rtp_level]);
            resultSettings.push({ game_name: setting.game_name, ...profile, win_adjustment: setting.win_adjustment });
        }
        await client.query('COMMIT');
        transactionStarted = false;
        res.json({ success: true, message: 'Game RTP settings saved successfully', settings: resultSettings });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back bulk game RTP settings:', rollbackError.message);
            }
        }
        console.error('Error saving bulk game RTP settings:', error.message);
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

router.post('/', async (req, res) => {
    const input = req.body || {};
    const gameName = normalizeGameName(input.game_name);
    if (!gameName) return res.status(400).json({ success: false, message: 'Game name is required' });

    try {
        await ensureRtpLevelColumns();
        const settings = await saveSetting(input);
        res.json({ success: true, message: 'Game RTP settings saved successfully', settings });
    } catch (error) {
        if (error.status === 400) return res.status(400).json({ success: false, message: error.message });
        console.error('Error saving game RTP settings:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
