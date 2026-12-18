const express = require('express');
const { pool } = require('../database/db');
const authToken = require('./auth-token');

const router = express.Router();
const READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);

const COLLECTIONS = {
    'free-bonus': {
        table: 'free_gifts',
        id: 'id',
        fields: ['title', 'description', 'icon', 'image_url', 'reward_type', 'reward_amount', 'status', 'expires_at'],
        required: ['title', 'reward_type', 'reward_amount', 'expires_at'],
        insertColumns: 'title, description, icon, image_url, reward_type, reward_amount, status, expires_at',
        status: 'available'
    },
    'daily-streak': {
        table: 'daily_gifts',
        id: 'day_number',
        fields: ['title', 'description', 'icon', 'reward_type', 'reward_amount', 'status'],
        required: ['title', 'reward_type', 'reward_amount'],
        insertColumns: null,
        status: 'active'
    },
    'bingo-bonus': {
        table: 'bingo_bonuses',
        id: 'id',
        fields: ['title', 'description', 'icon', 'game_type', 'reward_type', 'reward_amount', 'min_stake', 'status', 'expires_at'],
        required: ['title', 'game_type', 'reward_type', 'reward_amount', 'expires_at'],
        insertColumns: 'title, description, icon, game_type, reward_type, reward_amount, min_stake, status, expires_at',
        status: 'available'
    },
    'promo-code': {
        table: 'promo_codes',
        id: 'id',
        fields: ['code', 'title', 'description', 'icon', 'reward_type', 'reward_amount', 'min_bet', 'status', 'expires_at'],
        required: ['code', 'title', 'reward_type', 'reward_amount', 'expires_at'],
        insertColumns: 'code, title, description, icon, reward_type, reward_amount, min_bet, status, expires_at',
        status: 'active'
    }
};

function requireRootAdmin(write = false) {
    return (req, res, next) => {
        const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
            .find(part => part.startsWith('root_admin_session='));
        if (!cookie) return res.status(401).json({ success: false, message: 'Admin sign-in required' });

        let token;
        try {
            token = decodeURIComponent(cookie.slice('root_admin_session='.length));
        } catch (error) {
            return res.status(401).json({ success: false, message: 'Invalid admin session' });
        }

        authToken.verify(token, (claims, error) => {
            const roles = write ? WRITE_ROLES : READ_ROLES;
            if (error || !claims || claims.scope !== 'root-admin' || !roles.has(claims.role)) {
                return res.status(error ? 401 : 403).json({
                    success: false,
                    message: error || (write ? 'You do not have permission to manage bonuses' : 'Admin sign-in required')
                });
            }
            next();
        });
    };
}

function normalizeRecord(spec, input, partial = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { error: 'A bonus record is required' };
    }
    const record = {};
    for (const field of spec.fields) {
        if (input[field] === undefined) continue;
        record[field] = input[field];
    }
    for (const field of spec.required) {
        const missing = record[field] == null || String(record[field]).trim() === '';
        if ((!partial && missing) || (partial && record[field] !== undefined && missing)) {
            return { error: `${field.replace(/_/g, ' ')} is required` };
        }
    }
    if (record.title !== undefined) record.title = String(record.title).trim().slice(0, 200);
    if (record.code !== undefined) {
        record.code = String(record.code).trim().toUpperCase();
        if (!/^[A-Z0-9-]{3,32}$/.test(record.code)) return { error: 'Code must be 3-32 letters, numbers, or hyphens' };
    }
    if (record.description !== undefined) record.description = String(record.description).trim().slice(0, 2000);
    if (record.icon !== undefined) record.icon = String(record.icon).trim().slice(0, 24);
    if (record.image_url !== undefined) {
        record.image_url = String(record.image_url).trim().slice(0, 2048);
        if (record.image_url && !(
            /^\/(?!\/)[^\s]*$/.test(record.image_url) ||
            /^https:\/\//i.test(record.image_url) ||
            /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(record.image_url)
        )) {
            return { error: 'Artwork must use a site path or a secure HTTPS image URL' };
        }
    }
    if (record.reward_amount !== undefined) {
        record.reward_amount = Number(record.reward_amount);
        if (!Number.isFinite(record.reward_amount) || record.reward_amount < 0) {
            return { error: 'Reward amount must be zero or greater' };
        }
    }
    if (record.status !== undefined) {
        const allowed = spec.table === 'promo_codes' || spec.table === 'daily_gifts'
            ? ['active', 'inactive']
            : spec.table === 'free_gifts'
                ? ['available', 'inactive']
                : ['available', 'inactive', 'claimed', 'expired'];
        if (!allowed.includes(String(record.status))) return { error: 'Invalid status' };
    }
    if (record.expires_at !== undefined) {
        const expiresAt = new Date(record.expires_at);
        if (!Number.isFinite(expiresAt.getTime())) return { error: 'A valid expiration date is required' };
        record.expires_at = expiresAt.toISOString();
    }
    if (record.reward_type !== undefined) {
        record.reward_type = String(record.reward_type).trim().slice(0, 32);
        if (!['balance', 'coins', 'bonus', 'try_again'].includes(record.reward_type)) {
            return { error: 'Choose a valid reward type' };
        }
        if (record.reward_type === 'try_again') record.reward_amount = 0;
    }
    if (record.game_type !== undefined) {
        record.game_type = String(record.game_type).trim().slice(0, 32);
        if (!['all', 'bingo', 'speed-bingo', 'level-bingo'].includes(record.game_type)) {
            return { error: 'Choose a valid bingo game type' };
        }
    }
    if (record.min_stake !== undefined) record.min_stake = String(record.min_stake).trim().slice(0, 32);
    if (record.min_bet !== undefined) record.min_bet = String(record.min_bet).trim().slice(0, 32);
    if (!partial && !record.status) record.status = spec.status;
    return { record };
}

router.use(express.json());

const BINGO_BONUS_LAYOUT_DEFAULTS = {
    page_max_width: 1440,
    card_min_width: 165,
    card_min_height: 224,
    tv_width: 280,
    tv_height: 245
};

async function ensureBingoBonusLayout() {
    await pool.query(`CREATE TABLE IF NOT EXISTS bingo_bonus_layout_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            page_max_width INTEGER NOT NULL DEFAULT 1440,
            card_min_width INTEGER NOT NULL DEFAULT 165,
            card_min_height INTEGER NOT NULL DEFAULT 224,
            tv_width INTEGER NOT NULL DEFAULT 280,
            tv_height INTEGER NOT NULL DEFAULT 245,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )`);
    await pool.query(
        `INSERT INTO bingo_bonus_layout_settings
                 (id, page_max_width, card_min_width, card_min_height, tv_width, tv_height)
                 VALUES (1, $1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        Object.values(BINGO_BONUS_LAYOUT_DEFAULTS)
    );
}

router.get('/bingo-layout', requireRootAdmin(), async (req, res) => {
    try {
        await ensureBingoBonusLayout();
        const { rows } = await pool.query(
            'SELECT page_max_width, card_min_width, card_min_height, tv_width, tv_height FROM bingo_bonus_layout_settings WHERE id = 1'
        );
        res.json({ success: true, settings: rows[0] || BINGO_BONUS_LAYOUT_DEFAULTS });
    } catch (error) {
        console.error('Could not load Bingo Bonus layout settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Bingo Bonus layout settings' });
    }
});

router.put('/bingo-layout', requireRootAdmin(true), async (req, res) => {
    const values = {};
    const ranges = {
        card_min_width: [120, 360],
        card_min_height: [160, 420],
        tv_width: [200, 520],
        tv_height: [180, 720]
    };
    for (const [field, [minimum, maximum]] of Object.entries(ranges)) {
        const value = Number(req.body && req.body[field]);
        if (!Number.isInteger(value) || value < minimum || value > maximum) {
            return res.status(400).json({
                success: false,
                message: `${field.replace(/_/g, ' ')} must be a whole number between ${minimum} and ${maximum}`
            });
        }
        values[field] = value;
    }

    try {
        await ensureBingoBonusLayout();
        await pool.query(
            `UPDATE bingo_bonus_layout_settings
             SET card_min_width = $1, card_min_height = $2, tv_width = $3, tv_height = $4,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = 1`,
            Object.values(values)
        );
        res.json({ success: true, settings: values });
    } catch (error) {
        console.error('Could not save Bingo Bonus layout settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Bingo Bonus layout settings' });
    }
});

router.get('/:collection', requireRootAdmin(), async (req, res) => {
    const spec = COLLECTIONS[req.params.collection];
    if (!spec) return res.status(404).json({ success: false, message: 'Unknown bonus collection' });
    const query = req.params.collection === 'daily-streak'
        ? `SELECT gift.* FROM daily_gifts AS gift
           INNER JOIN (SELECT day_number, MAX(id) AS latest_id FROM daily_gifts GROUP BY day_number) AS latest
               ON latest.latest_id = gift.id
           ORDER BY gift.day_number ASC`
        : req.params.collection === 'free-bonus'
            ? `SELECT gift.* FROM free_gifts AS gift
               WHERE gift.title NOT IN ('Welcome Bonus', 'Daily Login Reward', 'Weekend Special', 'Birthday Gift', 'Loyalty Reward', 'New Game Bonus')
                  OR gift.id = (
                      SELECT MAX(latest.id) FROM free_gifts AS latest WHERE latest.title = gift.title
                  )
               ORDER BY gift.id ASC`
        : req.params.collection === 'bingo-bonus'
            ? `SELECT bonus.* FROM bingo_bonuses AS bonus
               WHERE bonus.title NOT IN ('Bingo Welcome Bonus', 'Full House Jackpot', 'Speed Bingo Rush', 'Level Bingo Master', 'Weekend Bingo Fever', 'Multi-Game Combo')
                  OR bonus.id = (
                      SELECT MAX(latest.id) FROM bingo_bonuses AS latest WHERE latest.title = bonus.title
                  )
               ORDER BY bonus.id ASC`
        : `SELECT * FROM ${spec.table} ORDER BY ${spec.id} ASC`;
    try {
        const { rows } = await pool.query(query);
        res.json({ success: true, items: rows || [] });
    } catch (error) {
        console.error(`Could not load ${req.params.collection} settings:`, error.message);
        res.status(500).json({ success: false, message: 'Could not load bonus settings' });
    }
});

router.post('/:collection', requireRootAdmin(true), async (req, res) => {
    const spec = COLLECTIONS[req.params.collection];
    if (!spec || !spec.insertColumns || req.params.collection === 'daily-streak') {
        return res.status(400).json({ success: false, message: 'This bonus collection cannot create records' });
    }
    const normalized = normalizeRecord(spec, req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    const values = spec.fields.map(field => normalized.record[field] === undefined ? null : normalized.record[field]);
    try {
        const placeholders = values.map((value, index) => `$${index + 1}`).join(', ');
        const result = await pool.query(
            `INSERT INTO ${spec.table} (${spec.insertColumns}) VALUES (${placeholders}) RETURNING id`,
            values
        );
        res.status(201).json({ success: true, id: result.rows[0].id });
    } catch (error) {
        const duplicate = error.code === '23505';
        res.status(duplicate ? 409 : 500).json({
            success: false,
            message: duplicate ? 'That promo code already exists' : 'Could not create bonus'
        });
    }
});

router.put('/:collection/bulk-status', requireRootAdmin(true), async (req, res) => {
    const collection = req.params.collection;
    const table = collection === 'free-bonus' ? 'free_gifts' :
        collection === 'bingo-bonus' ? 'bingo_bonuses' : null;
    if (!table) {
        return res.status(400).json({ success: false, message: 'Bulk status changes are only available for Free and Bingo Bonuses' });
    }
    const status = req.body && req.body.status;
    if (!['available', 'inactive'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Choose available or inactive status' });
    }
    const query = collection === 'free-bonus'
        ? `UPDATE ${table} SET status = $1`
        : `UPDATE ${table} SET status = $1 WHERE LOWER(TRIM(COALESCE(status, ''))) = $2`;
    const values = collection === 'free-bonus'
        ? [status]
        : [status, status === 'available' ? 'inactive' : 'available'];
    try {
        const result = await pool.query(query, values);
        res.json({ success: true, status, changed: result.rowCount });
    } catch (error) {
        console.error(`Could not update all ${collection} statuses:`, error.message);
        res.status(500).json({ success: false, message: `Could not update ${collection} statuses` });
    }
});

router.put('/:collection/:id', requireRootAdmin(true), async (req, res) => {
    const spec = COLLECTIONS[req.params.collection];
    if (!spec) return res.status(404).json({ success: false, message: 'Unknown bonus collection' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || (req.params.collection === 'daily-streak' && id > 7)) {
        return res.status(400).json({ success: false, message: 'Invalid bonus identifier' });
    }
    const normalized = normalizeRecord(spec, req.body, true);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    const fields = Object.keys(normalized.record);
    if (!fields.length) return res.status(400).json({ success: false, message: 'No settings were provided' });
    const assignments = fields.map((field, index) => `${field} = $${index + 1}`).join(', ');
    const values = fields.map(field => normalized.record[field]);
    try {
        const result = await pool.query(
            `UPDATE ${spec.table} SET ${assignments} WHERE ${spec.id} = $${values.length + 1}`,
            [...values, id]
        );
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Bonus record not found' });
        res.json({ success: true });
    } catch (error) {
        const duplicate = error.code === '23505';
        res.status(duplicate ? 409 : 500).json({
            success: false,
            message: duplicate ? 'That promo code already exists' : 'Could not update bonus'
        });
    }
});

router.delete('/:collection/:id', requireRootAdmin(true), async (req, res) => {
    const spec = COLLECTIONS[req.params.collection];
    if (!spec || req.params.collection === 'daily-streak') {
        return res.status(400).json({ success: false, message: 'This bonus collection cannot delete records' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid bonus identifier' });
    const inactive = 'inactive';
    try {
        const result = await pool.query(
            `UPDATE ${spec.table} SET status = $1 WHERE ${spec.id} = $2`,
            [inactive, id]
        );
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Bonus record not found' });
        res.json({ success: true });
    } catch (error) {
        console.error(`Could not disable ${req.params.collection} record:`, error.message);
        res.status(500).json({ success: false, message: 'Could not disable bonus' });
    }
});

module.exports = router;
