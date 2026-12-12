const express = require('express');
const authToken = require('./auth-token');
const { pool } = require('../database/db');

const router = express.Router();
const READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);
const PAGE_KEYS = new Set([
    'home', 'bingo', 'speed-bingo', 'spinwin', 'spin-win-vr', 'fast-keno',
    'boom-mines', 'keshkesh', 'plinko', 'plinko-cup', 'ptop-game',
    'red-keno', 'virtual-football', 'sport-prediction', 'sportbet',
    'virtual-casino', 'virtual-sports', 'virtuals', 'fund',
    'corepay', 'manual-pay', 'lucky',
    'support-lucky', 'minesweeper', 'how-to-play',
    'campaigns', 'promotions', 'banner-slider', 'leaderboard', 'level-bingo',
    'free-gift', 'daily-gift', 'bingo-bonus', 'cashback-bonus', 'free-spin',
    'promo-code', 'referral', 'tournament', 'bonus'
]);
const CONTENT_TYPES = new Set(['title', 'subtitle', 'body', 'button']);
const ANIMATIONS = new Set(['none', 'fade', 'slide', 'pulse', 'glow']);
const FONTS = new Set(['inherit', 'Arial', 'Georgia', 'Tahoma', 'Trebuchet MS', 'Verdana', 'system-ui']);

const tablesReady = Promise.resolve().then(async () => {
await pool.query(`
    CREATE TABLE IF NOT EXISTS page_content_entries (
        id BIGSERIAL PRIMARY KEY,
        page_key TEXT NOT NULL,
        content_type TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        subtitle TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        button_text TEXT NOT NULL DEFAULT '',
        button_url TEXT NOT NULL DEFAULT '',
        text_color TEXT NOT NULL DEFAULT '#ffffff',
        font_family TEXT NOT NULL DEFAULT 'inherit',
        font_size INTEGER NOT NULL DEFAULT 18,
        bold INTEGER NOT NULL DEFAULT 0,
        italic INTEGER NOT NULL DEFAULT 0,
        animation TEXT NOT NULL DEFAULT 'none',
        three_d INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`);

await pool.query(`
    CREATE TABLE IF NOT EXISTS page_content_labels (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        lucky_balance_label TEXT NOT NULL DEFAULT 'Bag and Drinking Money · የመጠጥ ቦርሳ እና ገንዘብ',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`);
await pool.query(`
    INSERT INTO page_content_labels (id, lucky_balance_label)
    VALUES (1, 'Bag and Drinking Money · የመጠጥ ቦርሳ እና ገንዘብ') ON CONFLICT DO NOTHING
`);
await pool.query(`
    UPDATE page_content_labels
    SET lucky_balance_label = 'Bag and Drinking Money · የመጠጥ ቦርሳ እና ገንዘብ'
    WHERE id = 1 AND lucky_balance_label IN (
        'Drink Balance',
        'Drink Wallet and Money · የመጠጥ ቦርሳ እና ገንዘብ'
    )
`);
});

router.use((req, res, next) => {
    tablesReady.then(() => next()).catch(error => {
        console.error('[PAGE CONTENT] Schema initialization failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Page content is unavailable.' });
    });
});

function requireRootAdmin(write = false) {
    return (req, res, next) => {
        const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
            .find(part => part.startsWith('root_admin_session='));
        if (!cookie) return res.status(401).json({ success: false, message: 'Admin sign-in required.' });

        let token;
        try {
            token = decodeURIComponent(cookie.slice('root_admin_session='.length));
        } catch (error) {
            return res.status(401).json({ success: false, message: 'Invalid admin session.' });
        }

        authToken.verify(token, (claims, error) => {
            const roles = write ? WRITE_ROLES : READ_ROLES;
            if (error || !claims || claims.scope !== 'root-admin' || !roles.has(claims.role)) {
                return res.status(error ? 401 : 403).json({
                    success: false,
                    message: error || 'You do not have permission to manage page content.'
                });
            }
            next();
        });
    };
}

function validateRecord(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return 'A content entry is required.';
    if (!PAGE_KEYS.has(input.page_key)) return 'Choose a supported page.';
    if (!CONTENT_TYPES.has(input.content_type)) return 'Choose a valid content type.';
    if (!['active', 'inactive'].includes(input.status)) return 'Choose active or inactive status.';
    if (!FONTS.has(input.font_family)) return 'Choose a supported font.';
    if (!ANIMATIONS.has(input.animation)) return 'Choose a supported animation.';
    if (!/^#[0-9a-f]{6}$/i.test(input.text_color)) return 'Choose a valid text color.';
    if (!Number.isInteger(Number(input.font_size)) || Number(input.font_size) < 10 || Number(input.font_size) > 72) {
        return 'Font size must be between 10 and 72 pixels.';
    }
    if (!Number.isInteger(Number(input.sort_order)) || Number(input.sort_order) < 0 || Number(input.sort_order) > 10000) {
        return 'Display order must be a whole number from 0 to 10,000.';
    }
    const textFields = ['title', 'subtitle', 'body', 'button_text', 'button_url'];
    const limits = { title: 200, subtitle: 300, body: 4000, button_text: 100, button_url: 2048 };
    for (const field of textFields) {
        if (typeof input[field] !== 'string' || input[field].length > limits[field]) {
            return `${field.replace(/_/g, ' ')} must be text no longer than ${limits[field]} characters.`;
        }
    }
    if (input.button_url && !/^(?:\/(?!\/)|#|https:\/\/)/i.test(input.button_url.trim())) {
        return 'Button destination must be a site path, hash route, or HTTPS URL.';
    }
    if (input.content_type === 'title' && !input.title.trim()) return 'Enter a title.';
    if (input.content_type === 'subtitle' && !input.subtitle.trim()) return 'Enter a subtitle.';
    if (input.content_type === 'body' && !input.body.trim()) return 'Enter body text.';
    if (input.content_type === 'button' && (!input.button_text.trim() || !input.button_url.trim())) {
        return 'Enter both a button label and destination.';
    }
    return null;
}

function normalize(input) {
    return {
        page_key: input.page_key,
        content_type: input.content_type,
        title: input.title.trim(),
        subtitle: input.subtitle.trim(),
        body: input.body.trim(),
        button_text: input.button_text.trim(),
        button_url: input.button_url.trim(),
        text_color: input.text_color,
        font_family: input.font_family,
        font_size: Number(input.font_size),
        bold: input.bold === true || input.bold === 1 ? 1 : 0,
        italic: input.italic === true || input.italic === 1 ? 1 : 0,
        animation: input.animation,
        three_d: input.three_d === true || input.three_d === 1 ? 1 : 0,
        status: input.status,
        sort_order: Number(input.sort_order)
    };
}

async function listEntries(pageKey, activeOnly) {
    const conditions = [];
    const parameters = [];
    if (pageKey) {
        conditions.push('page_key = $1::text');
        parameters.push(pageKey);
    }
    if (activeOnly) conditions.push("status = 'active'");
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(`
        SELECT id, page_key, content_type, title, subtitle, body, button_text, button_url,
            text_color, font_family, font_size, bold, italic, animation, three_d,
            status, sort_order, updated_at
        FROM page_content_entries ${where}
        ORDER BY page_key, sort_order, id
    `, parameters);
    return result.rows;
}

router.get('/settings', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT lucky_balance_label
            FROM page_content_labels WHERE id = 1
        `);
        const settings = result.rows[0] || null;
        res.json({ success: true, data: settings });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not load page labels:', error.message);
        res.status(500).json({ success: false, message: 'Could not load page labels.' });
    }
});

router.put('/settings', requireRootAdmin(true), async (req, res) => {
    const balanceLabel = typeof req.body.lucky_balance_label === 'string' ? req.body.lucky_balance_label.trim() : '';
    if (!balanceLabel || balanceLabel.length > 200) {
        return res.status(400).json({
            success: false,
            message: 'Enter a live banner title (1–200 characters).'
        });
    }
    try {
        await pool.query(`
            UPDATE page_content_labels
            SET lucky_balance_label = $1::text, updated_at = CURRENT_TIMESTAMP
            WHERE id = 1
        `, [balanceLabel]);
        res.json({ success: true, data: { lucky_balance_label: balanceLabel } });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not save page labels:', error.message);
        res.status(500).json({ success: false, message: 'Could not save page labels.' });
    }
});

router.get('/', async (req, res) => {
    try {
        const pageKey = req.query.page ? String(req.query.page) : '';
        if (pageKey && !PAGE_KEYS.has(pageKey)) {
            return res.status(400).json({ success: false, message: 'Unknown page.' });
        }
        res.json({ success: true, data: await listEntries(pageKey, true) });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not load public content:', error.message);
        res.status(500).json({ success: false, message: 'Could not load page content.' });
    }
});

router.get('/admin', requireRootAdmin(), async (req, res) => {
    try {
        res.json({ success: true, data: await listEntries('', false) });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not load admin content:', error.message);
        res.status(500).json({ success: false, message: 'Could not load page content.' });
    }
});

router.post('/', requireRootAdmin(true), async (req, res) => {
    const error = validateRecord(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    try {
        const value = normalize(req.body);
        const result = await pool.query(`
            INSERT INTO page_content_entries (
                page_key, content_type, title, subtitle, body, button_text, button_url,
                text_color, font_family, font_size, bold, italic, animation, three_d, status, sort_order
            ) VALUES (
                $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text,
                $8::text, $9::text, $10::integer, $11::integer, $12::integer, $13::text, $14::integer,
                $15::text, $16::integer
            ) RETURNING id
        `, Object.values(value));
        res.status(201).json({ success: true, id: result.rows[0].id });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not create entry:', error.message);
        res.status(500).json({ success: false, message: 'Could not save page content.' });
    }
});

router.put('/:id', requireRootAdmin(true), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Invalid entry ID.' });
    const error = validateRecord(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    try {
        const value = normalize(req.body);
        const result = await pool.query(`
            UPDATE page_content_entries SET
                page_key = $1::text, content_type = $2::text, title = $3::text,
                subtitle = $4::text, body = $5::text, button_text = $6::text, button_url = $7::text,
                text_color = $8::text, font_family = $9::text, font_size = $10::integer,
                bold = $11::integer, italic = $12::integer, animation = $13::text, three_d = $14::integer,
                status = $15::text, sort_order = $16::integer, updated_at = CURRENT_TIMESTAMP
            WHERE id = $17::bigint
        `, [...Object.values(value), id]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Content entry not found.' });
        res.json({ success: true });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not update entry:', error.message);
        res.status(500).json({ success: false, message: 'Could not update page content.' });
    }
});

router.patch('/:id/status', requireRootAdmin(true), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || !['active', 'inactive'].includes(req.body.status)) {
        return res.status(400).json({ success: false, message: 'A valid entry ID and status are required.' });
    }
    try {
        const result = await pool.query('UPDATE page_content_entries SET status = $1::text, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
            [req.body.status, id]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Content entry not found.' });
        res.json({ success: true });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not change entry status:', error.message);
        res.status(500).json({ success: false, message: 'Could not update content status.' });
    }
});

router.delete('/:id', requireRootAdmin(true), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, message: 'Invalid entry ID.' });
    try {
        const result = await pool.query('DELETE FROM page_content_entries WHERE id = $1::bigint', [id]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Content entry not found.' });
        res.json({ success: true });
    } catch (error) {
        console.error('[PAGE CONTENT] Could not delete entry:', error.message);
        res.status(500).json({ success: false, message: 'Could not delete page content.' });
    }
});

module.exports = router;
