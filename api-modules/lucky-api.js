// Lucky API - PostgreSQL
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const crypto = require('crypto');
const authToken = require('./auth-token');
const { chargeGameStake } = require('./game-wallet');

const router = express.Router();
router.use(cors());
router.use(express.json());

function requireLuckySession(req, res, next) {
    const authorization = req.get('authorization') || req.get('x-auth-token') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();

    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !Number.isInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to continue' });
        }
        req.luckyUserId = userId;
        next();
    });
}

function requireLuckyAdminSession(req, res, next) {
    const cookieName = 'root_admin_session=';
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith(cookieName));
    if (!cookie) {
        return res.status(401).json({ success: false, message: 'Admin sign-in required' });
    }

    let token;
    try {
        token = decodeURIComponent(cookie.slice(cookieName.length));
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Invalid admin session' });
    }

    authToken.verify(token, (claims, error) => {
        const allowedRoles = ['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer'];
        if (error || !claims || claims.scope !== 'root-admin' || !allowedRoles.includes(claims.role)) {
            return res.status(401).json({ success: false, message: error || 'Admin sign-in required' });
        }
        req.luckyAdminClaims = claims;
        next();
    });
}

function requireLuckyWriterSession(req, res, next) {
    requireLuckyAdminSession(req, res, () => {
        const allowedRoles = ['superroot', 'admin', 'finisher'];
        if (!req.luckyAdminClaims || !allowedRoles.includes(req.luckyAdminClaims.role)) {
            return res.status(403).json({ success: false, message: 'You do not have permission to manage Lucky draws' });
        }
        next();
    });
}

function identifyLuckyBooker(req, res, next) {
    const authorization = req.get('authorization') || req.get('x-auth-token') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
        if (Number(req.body && req.body.user_id) > 0) {
            return res.status(401).json({ success: false, message: 'Sign in to book a ticket to your account' });
        }
        req.luckyUserId = 0;
        return next();
    }

    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !Number.isInteger(userId) || userId <= 0 || claims.scope !== 'app') {
            return res.status(401).json({ success: false, message: error || 'Sign in to continue' });
        }
        req.luckyUserId = userId;
        next();
    });
}

// Initialize tables
async function initTables() {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS lucky_equipment (
                id BIGSERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                image TEXT,
                value REAL NOT NULL,
                entry_fee REAL NOT NULL,
                max_target INTEGER NOT NULL,
                current_participants INTEGER DEFAULT 0,
                win_rate INTEGER DEFAULT 1,
                description TEXT,
                visible INTEGER DEFAULT 1,
                enabled INTEGER DEFAULT 1,
                scheduled_date TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS lucky_prizes (
                id BIGSERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                type TEXT NOT NULL,
                image TEXT,
                value REAL NOT NULL,
                entry_fee REAL NOT NULL,
                max_target INTEGER NOT NULL,
                current_participants INTEGER DEFAULT 0,
                win_rate INTEGER DEFAULT 1,
                description TEXT,
                visible INTEGER DEFAULT 1,
                enabled INTEGER DEFAULT 1,
                scheduled_date TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS lucky_participants (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT DEFAULT 0,
                user_name TEXT,
                phone_number TEXT,
                item_type TEXT NOT NULL CHECK(item_type IN ('equipment','prize')),
                item_id BIGINT NOT NULL,
                ticket_number TEXT NOT NULL,
                entry_fee REAL DEFAULT 0,
                entry_date TEXT DEFAULT CURRENT_TIMESTAMP,
                won_at TEXT,
                status TEXT DEFAULT 'pending' CHECK(status IN ('pending','won','lost')),
                UNIQUE(item_type, item_id, ticket_number)
            );
            CREATE TABLE IF NOT EXISTS lucky_claims (
                id BIGSERIAL PRIMARY KEY,
                participant_id BIGINT NOT NULL,
                user_id BIGINT NOT NULL DEFAULT 0,
                user_name TEXT,
                phone_number TEXT,
                item_type TEXT NOT NULL,
                item_id BIGINT NOT NULL,
                item_name TEXT,
                prize_value REAL DEFAULT 0,
                status TEXT DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
                admin_note TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(participant_id)
            );
            CREATE TABLE IF NOT EXISTS lucky_wallet_ledger (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                amount REAL NOT NULL,
                balance_after REAL NOT NULL,
                kind TEXT NOT NULL,
                ref_table TEXT,
                ref_id BIGINT,
                note TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS lucky_draw_status (
                item_type TEXT NOT NULL CHECK(item_type IN ('equipment','prize')),
                item_id BIGINT NOT NULL,
                item_name TEXT NOT NULL,
                phase TEXT NOT NULL CHECK(phase IN ('countdown','drawing','completed')),
                countdown_started_at BIGINT NOT NULL,
                countdown_ends_at BIGINT NOT NULL,
                drawing_started_at BIGINT,
                scheduled_at BIGINT,
                auto_draw INTEGER NOT NULL DEFAULT 0,
                winner_participant_id BIGINT,
                winner_name TEXT,
                ticket_number TEXT,
                item_value REAL,
                payout_amount REAL,
                wallet_credited INTEGER DEFAULT 0,
                completed_at BIGINT,
                popup_expires_at BIGINT,
                promotion_expires_at BIGINT,
                PRIMARY KEY(item_type, item_id)
            );
        `);
        await pool.query('ALTER TABLE lucky_draw_status ADD COLUMN IF NOT EXISTS scheduled_at BIGINT');
        await pool.query('ALTER TABLE lucky_draw_status ADD COLUMN IF NOT EXISTS auto_draw INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE lucky_participants ADD COLUMN IF NOT EXISTS user_name TEXT');
        await pool.query('ALTER TABLE lucky_participants ADD COLUMN IF NOT EXISTS phone_number TEXT');
        await pool.query('ALTER TABLE lucky_participants ADD COLUMN IF NOT EXISTS won_at TEXT');
        await pool.query(`UPDATE lucky_participants SET won_at = entry_date
            WHERE status = 'won' AND won_at IS NULL`);
        console.log('✅ Lucky tables initialized');
    } catch (error) {
        console.error('Lucky PostgreSQL schema error:', error.message);
        throw error;
    }
}

// Initialize tables on startup
const tablesReady = initTables().then(() => true).catch(error => {
    console.error('Lucky tables are unavailable:', error.message);
    return false;
});
router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (!ready) return res.status(503).json({ success: false, message: 'Lucky games are temporarily unavailable' });
        next();
    });
});

// GET Equipment
router.get('/equipment', async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM lucky_equipment ORDER BY created_at DESC');
        res.json({ success: true, data: result.rows });
    } catch (error) { res.json({ success: false, message: error.message }); }
});

router.get('/prizes', async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM lucky_prizes ORDER BY created_at DESC');
        res.json({ success: true, data: result.rows });
    } catch (error) { res.json({ success: false, message: error.message }); }
});

async function saveLuckyCatalogItem(table, kind, data, res) {
    try {
        const columns = kind === 'equipment' ? 'name, category, image, value, entry_fee, max_target, current_participants, win_rate, description, visible, enabled, scheduled_date'
            : 'name, type, image, value, entry_fee, max_target, current_participants, win_rate, description, visible, enabled, scheduled_date';
        const kindValue = kind === 'equipment' ? data.category : data.type;
        const result = await pool.query('INSERT INTO ' + table + ' (' + columns + ') VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id', [
            data.name, kindValue, data.image || '', data.value, data.entryFee, data.maxTarget,
            data.currentParticipants || 0, data.winRate || 1, data.description || '',
            data.visible ? 1 : 0, data.enabled ? 1 : 0, data.scheduledDate || null
        ]);
        res.json({ success: true, message: kind === 'equipment' ? 'Equipment saved' : 'Prize saved', id: result.rows[0].id });
    } catch (error) { res.json({ success: false, message: error.message }); }
}

router.post('/equipment', (req, res) => saveLuckyCatalogItem('lucky_equipment', 'equipment', req.body, res));
router.post('/prizes', (req, res) => saveLuckyCatalogItem('lucky_prizes', 'prize', req.body, res));

async function updateLuckyCatalogItem(table, label, req, res) {
    const id = parseInt(req.params.id);
    const data = req.body || {};
    if (!id) return res.json({ success: false, message: 'Invalid ' + label.toLowerCase() + ' id' });
    try {
        const found = await pool.query('SELECT * FROM ' + table + ' WHERE id = $1', [id]);
        const row = found.rows[0];
        if (!row) return res.json({ success: false, message: label + ' not found' });
        if (data.name !== undefined) {
            const name = String(data.name || '').trim().replace(/\s+/g, ' ');
            if (!name) return res.json({ success: false, message: 'Name is required' });
            if (name.length > 80) return res.json({ success: false, message: 'Name must be 80 characters or fewer' });
        }
        const pick = (snake, camel) => data[snake] !== undefined ? data[snake] : data[camel];
        const values = [];
        const sets = [];
        const add = (column, value) => {
            if (value === undefined) return;
            values.push(value);
            sets.push(column + ' = $' + values.length);
        };
        const addNumber = (column, value) => {
            if (value === undefined) return;
            const number = Number(value);
            if (!isNaN(number) && number >= 0) add(column, number);
        };
        const addBool = (column, value) => { if (value !== undefined) add(column, value ? 1 : 0); };
        add('name', data.name !== undefined ? String(data.name).trim().replace(/\s+/g, ' ') : undefined);
        const kindField = label === 'Equipment' ? 'category' : 'type';
        add(kindField, data[kindField]);
        add('description', data.description);
        add('scheduled_date', pick('scheduled_date', 'scheduledDate'));
        addNumber('value', data.value);
        addNumber('entry_fee', pick('entry_fee', 'entryFee'));
        addNumber('max_target', pick('max_target', 'maxTarget'));
        addNumber('current_participants', pick('current_participants', 'currentParticipants'));
        addNumber('win_rate', pick('win_rate', 'winRate'));
        addBool('visible', data.visible);
        addBool('enabled', data.enabled);
        if (data.image !== undefined) add('image', data.image);
        if (!sets.length) return res.json({ success: true, message: 'Nothing to update', id, name: row.name });
        values.push(id);
        await pool.query('UPDATE ' + table + ' SET ' + sets.join(', ') + ' WHERE id = $' + values.length, values);
        const updated = await pool.query('SELECT name FROM ' + table + ' WHERE id = $1', [id]);
        res.json({ success: true, message: label + ' updated', id, name: updated.rows[0] ? updated.rows[0].name : row.name });
    } catch (error) { res.json({ success: false, message: error.message }); }
}

router.put('/equipment/:id', (req, res) => updateLuckyCatalogItem('lucky_equipment', 'Equipment', req, res));
router.put('/prizes/:id', (req, res) => updateLuckyCatalogItem('lucky_prizes', 'Prize', req, res));

router.delete('/equipment/:id', async (req, res) => {
    try { await pool.query('DELETE FROM lucky_equipment WHERE id = $1', [req.params.id]); res.json({ success: true, message: 'Equipment deleted' }); }
    catch (error) { res.json({ success: false, message: error.message }); }
});
router.delete('/prizes/:id', async (req, res) => {
    try { await pool.query('DELETE FROM lucky_prizes WHERE id = $1', [req.params.id]); res.json({ success: true, message: 'Prize deleted' }); }
    catch (error) { res.json({ success: false, message: error.message }); }
});
router.put('/toggle-visibility', async (req, res) => {
    const { id, type } = req.body;
    const table = type === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    try { await pool.query('UPDATE ' + table + ' SET visible = CASE WHEN visible = 1 THEN 0 ELSE 1 END WHERE id = $1', [id]); res.json({ success: true, message: 'Visibility toggled' }); }
    catch (error) { res.json({ success: false, message: error.message }); }
});
router.put('/toggle-status', async (req, res) => {
    const { id, type } = req.body;
    const table = type === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    try { await pool.query('UPDATE ' + table + ' SET enabled = CASE WHEN enabled = 1 THEN 0 ELSE 1 END WHERE id = $1', [id]); res.json({ success: true, message: 'Status toggled' }); }
    catch (error) { res.json({ success: false, message: error.message }); }
});

router.get('/booked-tickets', requireLuckySession, async (req, res) => {
    try {
        const result = await pool.query(`SELECT p.*, CASE WHEN p.item_type = 'equipment' THEN e.name WHEN p.item_type = 'prize' THEN pr.name END AS item_name
            FROM lucky_participants p LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
            LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
            WHERE p.user_id = $1 ORDER BY p.entry_date DESC`, [req.luckyUserId]);
        res.json({ success: true, data: result.rows });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not load booked tickets' }); }
});

router.get('/booked-tickets/admin/all', requireLuckyAdminSession, async (req, res) => {
    try {
        const result = await pool.query(`SELECT p.*,
            CASE WHEN p.item_type = 'equipment' THEN e.name WHEN p.item_type = 'prize' THEN pr.name END AS item_name,
            CASE WHEN p.item_type = 'equipment' THEN e.value WHEN p.item_type = 'prize' THEN pr.value END AS item_value,
            COALESCE((SELECT wl.amount FROM lucky_wallet_ledger wl WHERE wl.user_id = p.user_id AND wl.kind = 'win'
                AND ((wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id) OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                    SELECT 1 FROM lucky_claims c WHERE c.id = wl.ref_id AND c.participant_id = p.id))) ORDER BY wl.id DESC LIMIT 1), 0) AS payout_amount,
            CASE WHEN EXISTS (SELECT 1 FROM lucky_wallet_ledger wl WHERE wl.user_id = p.user_id AND wl.kind = 'win'
                AND ((wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id) OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                    SELECT 1 FROM lucky_claims c WHERE c.id = wl.ref_id AND c.participant_id = p.id)))) THEN 1 ELSE 0 END AS wallet_credited,
            (SELECT c.status FROM lucky_claims c WHERE c.participant_id = p.id LIMIT 1) AS claim_status
            FROM lucky_participants p LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
            LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id ORDER BY p.entry_date DESC`);
        res.json({ success: true, data: result.rows });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not load booked tickets' }); }
});

router.get('/booked-tickets/:itemType/:itemId', async (req, res) => {
    const { itemType, itemId } = req.params;
    try {
        const result = await pool.query('SELECT ticket_number FROM lucky_participants WHERE item_type = $1 AND item_id = $2', [itemType, itemId]);
        res.json({ success: true, data: result.rows.map(row => parseInt(row.ticket_number)) });
    } catch (error) { res.json({ success: false, message: error.message }); }
});

// POST Book Ticket
// Deduces the entry fee from the user's wallet atomically.
// The price is ALWAYS read from the database - the client-sent entry_fee is ignored.
router.post('/book-ticket', identifyLuckyBooker, async (req, res) => {
    const { user_name, phone_number, item_type, item_id, ticket_number } = req.body;
    
    if (!item_type || !item_id || !ticket_number) {
        return res.json({ success: false, message: 'Missing required fields' });
    }
    if (item_type !== 'equipment' && item_type !== 'prize') {
        return res.json({ success: false, message: 'Invalid item type' });
    }
    
    // Server-side validation of the name and phone the user typed into the popup.
    const cleanName = String(user_name || '').trim().replace(/\s+/g, ' ');
    const cleanPhone = String(phone_number || '').replace(/\D/g, '');
    
    if (!cleanName) {
        return res.json({ success: false, message: 'Name is required' });
    }
    if (cleanName.length < 2 || cleanName.length > 60) {
        return res.json({ success: false, message: 'Name must be between 2 and 60 characters' });
    }
    if (!/^[\p{L}\p{M}][\p{L}\p{M}\s.'-]*$/u.test(cleanName)) {
        return res.json({ success: false, message: 'Name contains invalid characters' });
    }
    if (!cleanPhone) {
        return res.json({ success: false, message: 'Phone number is required' });
    }
    if (cleanPhone.length < 9 || cleanPhone.length > 15) {
        return res.json({ success: false, message: 'Enter a valid phone number (9-15 digits)' });
    }
    
    const uid = Number(req.luckyUserId);
    const safeUid = Number.isSafeInteger(uid) && uid > 0 ? uid : 0;
    const safeItemId = Number(item_id);
    if (!Number.isSafeInteger(safeItemId) || safeItemId < 1) {
        return res.json({ success: false, message: 'Lucky game not found' });
    }
    const table = item_type === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const itemResult = await client.query(
            `SELECT id, name, entry_fee, enabled, visible, max_target, current_participants
             FROM ${table} WHERE id = $1 FOR UPDATE`,
            [safeItemId]
        );
        const item = itemResult.rows[0];
        if (!item) {
            throw Object.assign(new Error('Lucky game not found'), { responseStatus: 404 });
        }
        if (Number(item.enabled) !== 1 || Number(item.visible) !== 1) {
            throw Object.assign(new Error('This lucky game is closed'), { responseStatus: 409 });
        }
        if (Number(item.max_target) > 0 &&
            Number(item.current_participants) >= Number(item.max_target)) {
            throw Object.assign(new Error('This Lucky game is full and waiting for its draw'), { responseStatus: 409 });
        }

        const fee = Number(item.entry_fee);
        const safeFee = Number.isFinite(fee) ? fee : 0;
        let newBalance = null;

        if (safeUid > 0) {
            if (safeFee > 0) {
                try {
                    const wallet = await chargeGameStake(client, safeUid, safeFee);
                    newBalance = wallet.balance;
                } catch (error) {
                    error.responseStatus = error.responseStatus || error.status || 409;
                    throw error;
                }
            } else {
                const userResult = await client.query('SELECT id, balance FROM users WHERE id = $1', [safeUid]);
                if (!userResult.rows[0]) {
                    throw Object.assign(new Error('User not found. Please log in again.'), { responseStatus: 404 });
                }
                newBalance = Number(userResult.rows[0].balance) || 0;
            }
        }

        const participantResult = await client.query(
            `INSERT INTO lucky_participants
             (user_id, user_name, phone_number, item_type, item_id, ticket_number, entry_fee, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
             RETURNING id`,
            [safeUid, cleanName, cleanPhone, item_type, safeItemId, String(ticket_number), safeFee]
        );
        const participantId = participantResult.rows[0]?.id;
        if (!participantId) throw new Error('Lucky participant insert did not return an ID');

        await client.query(
            `UPDATE ${table} SET current_participants = current_participants + 1 WHERE id = $1`,
            [safeItemId]
        );

        const maxTarget = Number(item.max_target);
        const currentParticipants = Number(item.current_participants);
        if (maxTarget > 0 && currentParticipants + 1 >= maxTarget) {
            const now = Date.now();
            await client.query(
                `INSERT INTO lucky_draw_status
                 (item_type, item_id, item_name, phase, countdown_started_at, countdown_ends_at)
                 VALUES ($1, $2, $3, 'countdown', $4, $5)
                 ON CONFLICT (item_type, item_id) DO NOTHING`,
                [item_type, safeItemId, item.name || 'Lucky Game', now, now + 15000]
            );
        }

        if (safeUid > 0) {
            await client.query(
                `INSERT INTO lucky_wallet_ledger
                 (user_id, amount, balance_after, kind, ref_table, ref_id, note)
                 VALUES ($1, $2, $3, 'bet', 'lucky_participants', $4, $5)`,
                [safeUid, -safeFee, newBalance, participantId,
                    `Booked ticket ${ticket_number} - ${item.name}`]
            );
        }

        await client.query('COMMIT');
        transactionStarted = false;
        return res.json({
            success: true,
            message: 'Ticket booked successfully',
            id: participantId,
            entry_fee: safeFee,
            new_balance: newBalance
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Lucky ticket booking:', rollbackError.message);
            }
        }
        console.error('Lucky ticket booking PostgreSQL error:', error.message);
        if (error.responseStatus) {
            return res.status(error.responseStatus).json({ success: false, message: error.message });
        }
        if (error.code === '23505') {
            return res.json({ success: false, message: 'This ticket number is already booked' });
        }
        return res.status(500).json({ success: false, message: 'Could not book this ticket' });
    } finally {
        if (client) client.release();
    }
});

router.get('/draw-status', async (req, res) => {
    const itemType = req.query.itemType, itemId = Number(req.query.itemId);
    const filter = (itemType === 'equipment' || itemType === 'prize') && Number.isInteger(itemId) && itemId > 0;
    const activeParams = filter ? [itemType, itemId] : [];
    const activeFilter = filter ? ' AND item_type = $1 AND item_id = $2' : '';
    const now = Date.now();
    const latestParams = filter ? [now, now, itemType, itemId] : [now, now];
    const latestFilter = filter ? ' AND item_type = $3 AND item_id = $4' : '';
    try {
        const active = await pool.query(`SELECT item_type, item_id, item_name, phase, countdown_started_at, countdown_ends_at, drawing_started_at, scheduled_at, auto_draw FROM lucky_draw_status WHERE phase IN ('countdown','drawing') ${activeFilter} ORDER BY countdown_started_at DESC`, activeParams);
        const latest = await pool.query(`SELECT item_type, item_id, item_name, winner_name, ticket_number, item_value, payout_amount, wallet_credited, completed_at, popup_expires_at, promotion_expires_at FROM lucky_draw_status WHERE phase = 'completed' AND (promotion_expires_at > $1 OR (promotion_expires_at IS NULL AND completed_at > $2::BIGINT - 86400000)) ${latestFilter} ORDER BY completed_at DESC`, latestParams);
        const draws = active.rows;
        draws.forEach(draw => { if (draw.phase === 'countdown' && Number(draw.countdown_ends_at) <= now) draw.phase = 'ready'; });
        res.json({ success: true, data: { activeDraw: draws[0] || null, activeDraws: draws, latestResult: latest.rows[0] || null, latestResults: latest.rows } });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not load Lucky draw status' }); }
});

router.post('/draw/prepare', requireLuckyWriterSession, async (req, res) => {
    const { itemType } = req.body || {};
    const itemId = Number(req.body && req.body.itemId), seconds = Number(req.body && req.body.countdownSeconds);
    if ((itemType !== 'equipment' && itemType !== 'prize') || !Number.isInteger(itemId) || itemId <= 0 || !Number.isInteger(seconds) || seconds < 5 || seconds > 300) {
        if ((itemType === 'equipment' || itemType === 'prize') && Number.isInteger(itemId) && itemId > 0) return res.status(400).json({ success: false, message: 'Manual countdown must be between 5 and 300 seconds' });
        return res.status(400).json({ success: false, message: 'A valid Lucky item is required' });
    }
    const table = itemType === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    try {
        const itemResult = await pool.query('SELECT id,name,enabled,max_target,current_participants FROM ' + table + ' WHERE id=$1', [itemId]);
        const item = itemResult.rows[0];
        if (!item) return res.status(404).json({ success: false, message: 'Lucky item not found' });
        if (Number(item.enabled) !== 1 || !(Number(item.max_target) > 0) || Number(item.current_participants) < Number(item.max_target)) return res.status(409).json({ success: false, message: 'This Lucky item is not ready to draw' });
        const now = Date.now();
        await pool.query(`INSERT INTO lucky_draw_status (item_type,item_id,item_name,phase,countdown_started_at,countdown_ends_at) VALUES ($1,$2,$3,'countdown',$4,$5) ON CONFLICT DO NOTHING`, [itemType,itemId,item.name,now,now+seconds*1000]);
        await pool.query(`UPDATE lucky_draw_status SET countdown_started_at=$1,countdown_ends_at=$2 WHERE item_type=$3 AND item_id=$4 AND phase='countdown' AND auto_draw=0`, [now,now+seconds*1000,itemType,itemId]);
        const status = await pool.query(`SELECT item_type,item_id,item_name,phase,countdown_started_at,countdown_ends_at,drawing_started_at,scheduled_at,auto_draw FROM lucky_draw_status WHERE item_type=$1 AND item_id=$2`, [itemType,itemId]);
        if (!status.rows[0]) return res.status(500).json({ success: false, message: 'Could not load the Lucky draw countdown' });
        res.json({ success: true, data: status.rows[0] });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not prepare the Lucky draw' }); }
});

router.post('/draw/schedule', requireLuckyWriterSession, async (req, res) => {
    const itemType = req.body && req.body.itemType, itemId = Number(req.body && req.body.itemId), scheduledAt = Number(req.body && req.body.scheduledAt);
    if ((itemType !== 'equipment' && itemType !== 'prize') || !Number.isInteger(itemId) || itemId <= 0 || !Number.isSafeInteger(scheduledAt) || scheduledAt <= Date.now()) return res.status(400).json({ success: false, message: 'Choose a valid future draw time and Lucky item' });
    const table = itemType === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    try {
        const result = await pool.query(`SELECT s.phase,s.countdown_ends_at,i.enabled,i.max_target,i.current_participants FROM lucky_draw_status s JOIN ${table} i ON i.id=s.item_id WHERE s.item_type=$1 AND s.item_id=$2`, [itemType,itemId]);
        const status = result.rows[0];
        if (!status || status.phase !== 'countdown' || Number(status.enabled) !== 1 || Number(status.max_target) <= 0 || Number(status.current_participants) < Number(status.max_target)) return res.status(409).json({ success: false, message: 'This Lucky card is not ready to schedule' });
        if (scheduledAt < Number(status.countdown_ends_at)) return res.status(409).json({ success: false, message: 'The 15-second card countdown must finish before the scheduled draw' });
        const update = await pool.query(`UPDATE lucky_draw_status SET countdown_ends_at=$1,scheduled_at=$2,auto_draw=1 WHERE item_type=$3 AND item_id=$4 AND phase='countdown'`, [scheduledAt,scheduledAt,itemType,itemId]);
        if (update.rowCount !== 1) return res.status(500).json({ success: false, message: 'Could not save the Lucky draw schedule' });
        const draw = await pool.query(`SELECT item_type,item_id,item_name,phase,countdown_started_at,countdown_ends_at,drawing_started_at,scheduled_at,auto_draw FROM lucky_draw_status WHERE item_type=$1 AND item_id=$2`, [itemType,itemId]);
        if (!draw.rows[0]) return res.status(500).json({ success: false, message: 'Could not load the saved Lucky draw schedule' });
        res.json({ success: true, data: draw.rows[0] });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not load the Lucky draw schedule' }); }
});

router.post('/draw/cancel-schedule', requireLuckyWriterSession, async (req, res) => {
    const itemType = req.body && req.body.itemType, itemId = Number(req.body && req.body.itemId);
    if ((itemType !== 'equipment' && itemType !== 'prize') || !Number.isInteger(itemId) || itemId <= 0) return res.status(400).json({ success: false, message: 'A valid Lucky item is required' });
    try {
        const result = await pool.query(`UPDATE lucky_draw_status SET auto_draw=0,scheduled_at=NULL,countdown_ends_at=$1 WHERE item_type=$2 AND item_id=$3 AND phase='countdown' AND auto_draw=1`, [Date.now(),itemType,itemId]);
        if (result.rowCount !== 1) return res.status(409).json({ success: false, message: 'There is no upcoming scheduled draw to cancel' });
        res.json({ success: true, message: 'Lucky draw schedule cancelled' });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not cancel the Lucky draw schedule' }); }
});

router.post('/draw/start', requireLuckyWriterSession, async (req, res) => {
    const itemType = req.body && req.body.itemType, itemId = Number(req.body && req.body.itemId);
    if ((itemType !== 'equipment' && itemType !== 'prize') || !Number.isInteger(itemId) || itemId <= 0) return res.status(400).json({ success: false, message: 'A valid Lucky item is required' });
    try {
        const statusResult = await pool.query('SELECT phase,countdown_ends_at,scheduled_at,auto_draw FROM lucky_draw_status WHERE item_type=$1 AND item_id=$2', [itemType,itemId]);
        const status = statusResult.rows[0];
        if (!status) return res.status(409).json({ success: false, message: 'The Lucky draw countdown is not ready' });
        if (status.phase !== 'countdown' || Number(status.countdown_ends_at) > Date.now()) return res.status(409).json({ success: false, message: status.phase === 'countdown' ? 'Please wait for the Lucky draw countdown to finish' : 'This Lucky draw has already started', countdownEndsAt: status.countdown_ends_at });
        const startedAt = Date.now();
        const update = await pool.query(`UPDATE lucky_draw_status SET phase='drawing',drawing_started_at=$1 WHERE item_type=$2 AND item_id=$3 AND phase='countdown' AND countdown_ends_at <= $4`, [startedAt,itemType,itemId,startedAt]);
        if (update.rowCount !== 1) return res.status(409).json({ success: false, message: 'The Lucky draw could not be started' });
        const draw = await pool.query(`SELECT item_type,item_id,item_name,phase,countdown_started_at,countdown_ends_at,drawing_started_at,scheduled_at,auto_draw FROM lucky_draw_status WHERE item_type=$1 AND item_id=$2`, [itemType,itemId]);
        if (!draw.rows[0]) return res.status(500).json({ success: false, message: 'Could not load the active Lucky draw' });
        res.json({ success: true, data: draw.rows[0] });
    } catch (error) { res.status(500).json({ success: false, message: 'Could not start the Lucky draw' }); }
});

router.post('/draw/auto-winner', requireLuckyWriterSession, async (req, res) => {
    const itemType = req.body && req.body.itemType;
    const itemId = Number(req.body && req.body.itemId);
    if ((itemType !== 'equipment' && itemType !== 'prize') || !Number.isInteger(itemId) || itemId <= 0) {
        return res.status(400).json({ success: false, message: 'A valid Lucky item is required' });
    }

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const statusResult = await client.query(
            `SELECT phase, auto_draw, winner_participant_id, drawing_started_at
             FROM lucky_draw_status WHERE item_type = $1 AND item_id = $2 FOR UPDATE`,
            [itemType, itemId]
        );
        const status = statusResult.rows[0];
        if (!status || status.phase !== 'drawing' || Number(status.auto_draw) !== 1) {
            throw Object.assign(new Error('This Lucky draw is not scheduled for automatic selection'), { responseStatus: 409 });
        }
        if (Date.now() - Number(status.drawing_started_at) < 30000) {
            throw Object.assign(new Error('The 30-second drawing animation has not finished'), { responseStatus: 409 });
        }

        let winner;
        if (Number(status.winner_participant_id) > 0) {
            const winnerResult = await client.query(
                `SELECT id, ticket_number FROM lucky_participants
                 WHERE id = $1 AND item_type = $2 AND item_id = $3 AND status IN ('pending', 'won')`,
                [status.winner_participant_id, itemType, itemId]
            );
            winner = winnerResult.rows[0];
            if (!winner) throw Object.assign(new Error('The selected Lucky ticket is no longer available'), { responseStatus: 409 });
        } else {
            const ticketsResult = await client.query(
                `SELECT id, ticket_number FROM lucky_participants
                 WHERE item_type = $1 AND item_id = $2 AND status = 'pending'
                 ORDER BY id`,
                [itemType, itemId]
            );
            const tickets = ticketsResult.rows;
            if (!tickets.length) throw Object.assign(new Error('There are no eligible tickets in this Lucky draw'), { responseStatus: 409 });
            winner = tickets[crypto.randomInt(tickets.length)];
            const updateResult = await client.query(
                `UPDATE lucky_draw_status SET winner_participant_id = $1
                 WHERE item_type = $2 AND item_id = $3 AND phase = 'drawing'
                   AND auto_draw = 1 AND winner_participant_id IS NULL`,
                [winner.id, itemType, itemId]
            );
            if (updateResult.rowCount !== 1) {
                throw Object.assign(new Error('The automatic Lucky ticket could not be selected'), { responseStatus: 409 });
            }
        }
        await client.query('COMMIT');
        transactionStarted = false;
        res.json({
            success: true,
            data: { participantId: Number(winner.id), ticketNumber: winner.ticket_number }
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back automatic Lucky draw selection:', rollbackError.message);
            }
        }
        console.error('Could not select automatic Lucky winner:', error.message);
        if (!res.headersSent) res.status(error.responseStatus || 500).json({
            success: false,
            message: error.message || 'Could not save the automatic Lucky selection'
        });
    } finally {
        if (client) client.release();
    }
});

// POST Set Winner
router.post('/set-winner', requireLuckyWriterSession, async (req, res) => {
    const body = req.body || {};
    const participantId = Number(body.participantId);
    const itemId = Number(body.itemId);
    const itemType = body.itemType;
    if (!Number.isInteger(participantId) || participantId <= 0 ||
        !Number.isInteger(itemId) || itemId <= 0 ||
        (itemType !== 'equipment' && itemType !== 'prize')) {
        return res.status(400).json({ success: false, message: 'A valid participant, item, and type are required' });
    }

    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const winnerResult = await client.query(
            `SELECT p.*,
                CASE WHEN p.item_type = 'equipment' THEN e.name ELSE pr.name END AS item_name,
                CASE WHEN p.item_type = 'equipment' THEN e.value ELSE pr.value END AS item_value,
                s.phase AS draw_phase, s.auto_draw, s.winner_participant_id
             FROM lucky_participants p
             LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
             LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
             LEFT JOIN lucky_draw_status s ON s.item_type = p.item_type AND s.item_id = p.item_id
             WHERE p.id = $1
             FOR UPDATE OF p`,
            [participantId]
        );
        const winner = winnerResult.rows[0];
        if (!winner || winner.item_type !== itemType || Number(winner.item_id) !== itemId) {
            throw Object.assign(new Error('The selected ticket does not belong to this Lucky draw'), { responseStatus: 404 });
        }
        if (!winner.item_name) throw Object.assign(new Error('The Lucky prize no longer exists'), { responseStatus: 404 });
        if (winner.status !== 'pending' && winner.status !== 'won') {
            throw Object.assign(new Error('This ticket has already lost and cannot be selected as the winner'), { responseStatus: 409 });
        }

        const itemValue = Number(winner.item_value);
        if (!Number.isFinite(itemValue) || itemValue < 0) {
            throw Object.assign(new Error('The Lucky prize has an invalid value'), { responseStatus: 409 });
        }
        const ledgerResult = await client.query(
            `SELECT amount, balance_after
             FROM lucky_wallet_ledger
             WHERE user_id = $1 AND kind = 'win'
                AND (
                    (ref_table = 'lucky_participants' AND ref_id = $2)
                    OR (ref_table = 'lucky_claims' AND ref_id IN (
                        SELECT id FROM lucky_claims WHERE participant_id = $3
                    ))
                )
             ORDER BY id DESC LIMIT 1`,
            [winner.user_id, participantId, participantId]
        );
        const ledgerRow = ledgerResult.rows[0];
        if (winner.status === 'won' && (itemType === 'equipment' || ledgerRow || itemValue === 0)) {
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({
                success: true,
                message: 'Winner was already confirmed',
                alreadyConfirmed: true,
                payout: Number(ledgerRow && ledgerRow.amount) || 0,
                walletUpdated: Boolean(ledgerRow),
                new_balance: ledgerRow ? Number(ledgerRow.balance_after) : null
            });
        }

        if (winner.draw_phase !== 'drawing') {
            throw Object.assign(new Error('Start the Lucky draw after the countdown before confirming a winner'), { responseStatus: 409 });
        }
        if (Number(winner.auto_draw) === 1 && Number(winner.winner_participant_id) !== participantId) {
            throw Object.assign(new Error('This ticket was not selected by the automatic Lucky draw'), { responseStatus: 409 });
        }
        if (itemType === 'prize' && itemValue > 0 && Number(winner.user_id) <= 0) {
            throw Object.assign(new Error('A signed-in ticket owner is required for an automatic wallet payout'), { responseStatus: 409 });
        }

        const existingWinnerResult = await client.query(
            `SELECT id FROM lucky_participants
             WHERE item_type = $1 AND item_id = $2 AND status = 'won' AND id <> $3
             LIMIT 1`,
            [itemType, itemId, participantId]
        );
        if (existingWinnerResult.rows[0]) {
            throw Object.assign(new Error('This Lucky draw already has a different confirmed winner'), { responseStatus: 409 });
        }

        const winnerUpdate = await client.query(
            `UPDATE lucky_participants
             SET status = 'won', won_at = COALESCE(won_at, CURRENT_TIMESTAMP)
             WHERE id = $1 AND status IN ('pending', 'won')`,
            [participantId]
        );
        if (winnerUpdate.rowCount !== 1) {
            throw Object.assign(new Error('Could not confirm the winning ticket'), { responseStatus: 500 });
        }
        await client.query(
            `UPDATE lucky_participants SET status = 'lost'
             WHERE item_type = $1 AND item_id = $2 AND id <> $3 AND status = 'pending'`,
            [itemType, itemId, participantId]
        );
        const table = itemType === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
        const itemUpdate = await client.query(`UPDATE ${table} SET enabled = 0 WHERE id = $1`, [itemId]);
        if (itemUpdate.rowCount !== 1) {
            throw Object.assign(new Error('Could not close the completed Lucky draw'), { responseStatus: 500 });
        }

        let payload;
        if (itemType !== 'prize' || itemValue === 0 || ledgerRow) {
            payload = {
                success: true,
                message: 'Winner confirmed successfully',
                alreadyConfirmed: Boolean(ledgerRow),
                payout: Number(ledgerRow && ledgerRow.amount) || 0,
                walletUpdated: Boolean(ledgerRow),
                new_balance: ledgerRow ? Number(ledgerRow.balance_after) : null
            };
        } else {
            const userResult = await client.query('SELECT balance FROM users WHERE id = $1 FOR UPDATE', [winner.user_id]);
            const userRow = userResult.rows[0];
            if (!userRow) throw Object.assign(new Error('The winning user account could not be found'), { responseStatus: 404 });
            const balance = Number(userRow.balance);
            if (!Number.isFinite(balance)) throw Object.assign(new Error('The winning user balance is invalid'), { responseStatus: 500 });
            const newBalance = Math.round((balance + itemValue) * 100) / 100;
            await client.query('UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [newBalance, winner.user_id]);
            await client.query(
                `INSERT INTO lucky_wallet_ledger
                    (user_id, amount, balance_after, kind, ref_table, ref_id, note, created_at)
                 VALUES ($1, $2, $3, 'win', 'lucky_participants', $4, $5, CURRENT_TIMESTAMP)`,
                [winner.user_id, itemValue, newBalance, participantId, `Lucky draw win - ${winner.item_name}`]
            );
            payload = {
                success: true,
                message: 'Winner confirmed and prize credited to the user balance',
                payout: itemValue,
                walletUpdated: true,
                new_balance: newBalance
            };
        }

        const now = Date.now();
        await client.query(
            `INSERT INTO lucky_draw_status
                (item_type, item_id, item_name, phase, countdown_started_at, countdown_ends_at,
                 drawing_started_at, winner_participant_id, winner_name, ticket_number, item_value,
                 payout_amount, wallet_credited, completed_at, popup_expires_at, promotion_expires_at)
             VALUES ($1, $2, $3, 'completed', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT (item_type, item_id) DO UPDATE SET
                 item_name = EXCLUDED.item_name, phase = EXCLUDED.phase,
                 countdown_started_at = EXCLUDED.countdown_started_at,
                 countdown_ends_at = EXCLUDED.countdown_ends_at,
                 drawing_started_at = EXCLUDED.drawing_started_at,
                 winner_participant_id = EXCLUDED.winner_participant_id,
                 winner_name = EXCLUDED.winner_name, ticket_number = EXCLUDED.ticket_number,
                 item_value = EXCLUDED.item_value, payout_amount = EXCLUDED.payout_amount,
                 wallet_credited = EXCLUDED.wallet_credited, completed_at = EXCLUDED.completed_at,
                 popup_expires_at = EXCLUDED.popup_expires_at,
                 promotion_expires_at = EXCLUDED.promotion_expires_at`,
            [
                winner.item_type, winner.item_id, winner.item_name,
                now - 15000, now, now, winner.id, winner.user_name || 'Lucky Winner',
                winner.ticket_number, itemValue, Number(payload.payout) || 0,
                payload.walletUpdated ? 1 : 0, now, now + 10000, now + 24 * 60 * 60 * 1000
            ]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        res.json(payload);
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Lucky draw winner confirmation:', rollbackError.message);
            }
        }
        console.error('Could not confirm Lucky draw winner:', error.message);
        if (!res.headersSent) res.status(error.responseStatus || 500).json({
            success: false,
            message: error.responseStatus ? error.message : 'Could not save the Lucky draw result'
        });
    } finally {
        if (client) client.release();
    }
});

// GET Recent Winners
router.get('/recent-winners', async (req, res) => {
    const sql = `
        SELECT
            p.id, p.item_type, p.item_id, p.ticket_number,
            COALESCE(p.won_at, p.entry_date) as win_date, p.user_name,
            CASE
                WHEN p.item_type = 'equipment' THEN e.name
                WHEN p.item_type = 'prize' THEN pr.name
            END as item_name,
            CASE
                WHEN p.item_type = 'equipment' THEN e.value
                WHEN p.item_type = 'prize' THEN pr.value
            END as item_value,
            COALESCE((
                SELECT wl.amount
                FROM lucky_wallet_ledger wl
                WHERE wl.user_id = p.user_id
                    AND wl.kind = 'win'
                    AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                            SELECT 1 FROM lucky_claims c
                            WHERE c.id = wl.ref_id AND c.participant_id = p.id
                        ))
                    )
                ORDER BY wl.id DESC
                LIMIT 1
            ), 0) as payout_amount,
            CASE WHEN EXISTS (
                SELECT 1
                FROM lucky_wallet_ledger wl
                WHERE wl.user_id = p.user_id
                    AND wl.kind = 'win'
                    AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                            SELECT 1 FROM lucky_claims c
                            WHERE c.id = wl.ref_id AND c.participant_id = p.id
                        ))
                    )
            ) THEN 1 ELSE 0 END as wallet_credited
        FROM lucky_participants p
        LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
        LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
        WHERE p.status = 'won'
        ORDER BY COALESCE(p.won_at, p.entry_date) DESC, p.id DESC
        LIMIT 20
    `;
    try {
        const { rows } = await pool.query(sql);
        res.json({ success: true, data: rows });
    } catch (error) {
        console.error('Could not load recent Lucky winners:', error.message);
        res.json({ success: false, message: error.message });
    }
});

// GET paginated public winner history. Personal contact details are never returned.
router.get('/winner-history', async (req, res) => {
    const pageSize = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const itemType = req.query.item_type;
    if (itemType && itemType !== 'equipment' && itemType !== 'prize') {
        return res.status(400).json({ success: false, message: 'Invalid Lucky winner type' });
    }

    const filter = itemType ? 'WHERE p.status = $1 AND p.item_type = $2' : 'WHERE p.status = $1';
    const filterParams = itemType ? ['won', itemType] : ['won'];
    try {
        const countResult = await pool.query(
            `SELECT COUNT(*) AS total FROM lucky_participants p ${filter}`,
            filterParams
        );
        const total = Number(countResult.rows[0] && countResult.rows[0].total) || 0;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const page = Math.min(requestedPage, totalPages);
        const limitPlaceholder = filterParams.length + 1;
        const offsetPlaceholder = filterParams.length + 2;
        const sql = `
            SELECT
                p.id, p.item_type, p.ticket_number,
                COALESCE(p.won_at, p.entry_date) as win_date, p.user_name, p.phone_number,
                CASE
                    WHEN p.item_type = 'equipment' THEN e.name
                    WHEN p.item_type = 'prize' THEN pr.name
                END as item_name,
                CASE
                    WHEN p.item_type = 'equipment' THEN e.value
                    WHEN p.item_type = 'prize' THEN pr.value
                END as item_value,
                c.status as claim_status,
                c.updated_at as claim_updated_at,
                COALESCE((
                    SELECT wl.amount
                    FROM lucky_wallet_ledger wl
                    WHERE wl.user_id = p.user_id
                        AND wl.kind = 'win'
                        AND (
                            (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                            OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                                SELECT 1 FROM lucky_claims c
                                WHERE c.id = wl.ref_id AND c.participant_id = p.id
                            ))
                        )
                    ORDER BY wl.id DESC
                    LIMIT 1
                ), 0) as payout_amount,
                CASE WHEN EXISTS (
                    SELECT 1
                    FROM lucky_wallet_ledger wl
                    WHERE wl.user_id = p.user_id
                        AND wl.kind = 'win'
                        AND (
                            (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                            OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                                SELECT 1 FROM lucky_claims c
                                WHERE c.id = wl.ref_id AND c.participant_id = p.id
                            ))
                        )
                ) THEN 1 ELSE 0 END as wallet_credited
            FROM lucky_participants p
            LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
            LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
            LEFT JOIN lucky_claims c ON c.participant_id = p.id
            ${filter}
            ORDER BY COALESCE(p.won_at, p.entry_date) DESC, p.id DESC
            LIMIT $${limitPlaceholder} OFFSET $${offsetPlaceholder}
        `;

        const result = await pool.query(sql, filterParams.concat([pageSize, (page - 1) * pageSize]));
        const data = result.rows.map(row => {
            const digits = String(row.phone_number || '').replace(/\D/g, '');
            const winner = Object.assign({}, row, {
                phone_last4: digits.slice(-4),
                wallet_credited: Number(row.wallet_credited) === 1
            });
            delete winner.phone_number;
            return winner;
        });
        res.json({ success: true, data, pagination: { page, pageSize, total, totalPages } });
    } catch (error) {
        console.error('Could not load Lucky winner history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Lucky winner history' });
    }
});

// ==================== TICKET CHECK / WINNINGS / CLAIMS ====================

// GET Current User Balance
router.get('/balance/:userId', requireLuckySession, async (req, res) => {
    const requestedUserId = parseInt(req.params.userId, 10) || 0;
    if (requestedUserId !== req.luckyUserId) {
        return res.status(403).json({ success: false, message: 'You can only view your own balance' });
    }
    try {
        const result = await pool.query(
            'SELECT id, fullname, username, balance FROM users WHERE id = $1',
            [req.luckyUserId]
        );
        const row = result.rows[0];
        if (!row) return res.status(404).json({ success: false, message: 'User not found' });
        res.json({ success: true, data: { id: row.id, name: row.fullname, balance: parseFloat(row.balance) || 0 } });
    } catch (error) {
        console.error('Could not load Lucky balance:', error.message);
        res.status(500).json({ success: false, message: 'Could not load balance' });
    }
});

// GET the signed-in user's Lucky ticket charges and confirmed payouts.
router.get('/my-transactions/:userId', requireLuckySession, async (req, res) => {
    const requestedUserId = parseInt(req.params.userId, 10) || 0;
    if (requestedUserId !== req.luckyUserId) {
        return res.status(403).json({ success: false, message: 'You can only view your own transactions' });
    }

    try {
        const result = await pool.query(
            `SELECT id, amount, kind, note, created_at
             FROM lucky_wallet_ledger
             WHERE user_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT 100`,
            [req.luckyUserId]
        );
        const transactions = result.rows.map(row => ({
            id: `lucky-${row.id}`,
            type: row.kind === 'win' ? 'win' : 'bet',
            amount: Number(row.amount),
            description: row.note || (row.kind === 'win' ? 'Lucky game winnings' : 'Lucky game ticket'),
            source: 'lucky',
            created_at: row.created_at,
            status: 'Completed'
        }));
        res.json({ success: true, transactions });
    } catch (error) {
        console.error('Could not load Lucky transactions:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Lucky transactions' });
    }
});

// POST Check Ticket
// Looks up the booking and reports whether it won, lost, or is still pending.
// If lost, returns the actual winning ticket number for that same draw.
router.post('/check-ticket', requireLuckySession, async (req, res) => {
    const { ticket_number, item_type, item_id } = req.body || {};
    
    if (!ticket_number) {
        return res.status(400).json({ success: false, message: 'Enter a ticket number' });
    }
    
    const params = [String(ticket_number).trim(), req.luckyUserId];
    let sql = `
        SELECT p.*,
            COALESCE(p.won_at, p.entry_date) as win_date,
            CASE WHEN p.item_type = 'equipment' THEN e.name ELSE pr.name END as item_name,
            CASE WHEN p.item_type = 'equipment' THEN e.category ELSE pr.type END as item_subtype,
            CASE WHEN p.item_type = 'equipment' THEN e.value ELSE pr.value END as item_value,
            CASE WHEN p.item_type = 'equipment' THEN e.image ELSE pr.image END as item_image,
            COALESCE((
                SELECT wl.amount
                FROM lucky_wallet_ledger wl
                WHERE wl.user_id = p.user_id
                    AND wl.kind = 'win'
                    AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                            SELECT 1 FROM lucky_claims claim_ledger
                            WHERE claim_ledger.id = wl.ref_id AND claim_ledger.participant_id = p.id
                        ))
                    )
                ORDER BY wl.id DESC
                LIMIT 1
            ), 0) as payout_amount,
            CASE WHEN EXISTS (
                SELECT 1
                FROM lucky_wallet_ledger wl
                WHERE wl.user_id = p.user_id
                    AND wl.kind = 'win'
                    AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                            SELECT 1 FROM lucky_claims claim_ledger
                            WHERE claim_ledger.id = wl.ref_id AND claim_ledger.participant_id = p.id
                        ))
                    )
            ) THEN 1 ELSE 0 END as wallet_credited
        FROM lucky_participants p
        LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
        LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
        WHERE p.ticket_number = $1 AND p.user_id = $2`;
    
    if (item_type) { params.push(item_type); sql += ` AND p.item_type = $${params.length}`; }
    if (item_id)   { params.push(item_id); sql += ` AND p.item_id = $${params.length}`; }
    sql += ' ORDER BY p.id DESC LIMIT 1';
    
    try {
        const result = await pool.query(sql, params);
        const row = result.rows[0];
        if (!row) {
            return res.json({
                success: true,
                found: false,
                result: 'not_found',
                message: 'No ticket with that number belongs to your account.'
            });
        }
        
        // If lost, find the winner of the same draw so we can show the real number
        if (row.status === 'lost') {
            const winnerResult = await pool.query(
                `SELECT ticket_number, user_name, COALESCE(won_at, entry_date) as win_date FROM lucky_participants
                 WHERE item_type = $1 AND item_id = $2 AND status = 'won'
                 ORDER BY COALESCE(won_at, entry_date) DESC, id DESC LIMIT 1`,
                [row.item_type, row.item_id],
            );
            const winner = winnerResult.rows[0];
            return res.json({
                success: true,
                found: true,
                result: 'lost',
                ticket_number: row.ticket_number,
                item_name: row.item_name,
                item_type: row.item_type,
                winning_ticket: winner ? winner.ticket_number : null,
                win_date: winner ? winner.win_date : null,
                booked_date: row.entry_date,
                message: winner
                    ? `Sorry, ticket ${row.ticket_number} did not win. The winning number for this draw was ${winner.ticket_number}.`
                    : `Sorry, ticket ${row.ticket_number} did not win.`
            });
        }
        
        if (row.status === 'pending') {
            return res.json({
                success: true,
                found: true,
                result: 'pending',
                ticket_number: row.ticket_number,
                item_name: row.item_name,
                item_type: row.item_type,
                win_date: null,
                booked_date: row.entry_date,
                message: `Ticket ${row.ticket_number} is valid but this draw has not happened yet.`
            });
        }
        
        // Won - look up claim status
        const claimResult = await pool.query(
            `SELECT id, status, admin_note FROM lucky_claims WHERE participant_id = $1`,
            [row.id],
        );
        const claim = claimResult.rows[0];
        res.json({
            success: true,
            found: true,
            result: 'won',
            participant_id: row.id,
            ticket_number: row.ticket_number,
            item_name: row.item_name,
            item_type: row.item_type,
            item_subtype: row.item_subtype,
            item_image: row.item_image,
            prize_value: parseFloat(row.item_value) || 0,
            payout_amount: parseFloat(row.payout_amount) || 0,
            wallet_credited: Number(row.wallet_credited) === 1,
            user_name: row.user_name,
            win_date: row.win_date,
            booked_date: row.entry_date,
            claim: claim ? { id: claim.id, status: claim.status, admin_note: claim.admin_note } : null,
            message: row.item_type === 'prize' && Number(row.wallet_credited) === 1
                ? `Congratulations! Ticket ${row.ticket_number} won ${parseFloat(row.item_value) || 0} ETB, and ${parseFloat(row.payout_amount) || 0} ETB was credited to your Bag and Drinking Money.`
                : (row.item_type === 'equipment'
                    ? `Congratulations! Ticket ${row.ticket_number} won ${row.item_name}.`
                    : `Congratulations! Ticket ${row.ticket_number} won ${parseFloat(row.item_value) || 0} ETB. The payout is awaiting confirmation.`)
        });
    } catch (error) {
        console.error('Could not check Lucky ticket:', error.message);
        return res.status(500).json({ success: false, message: 'Could not check this ticket' });
    }
});

// GET My Winnings for a user
router.get('/my-winnings/:userId', requireLuckySession, async (req, res) => {
    const requestedUserId = parseInt(req.params.userId, 10) || 0;
    if (requestedUserId !== req.luckyUserId) {
        return res.status(403).json({ success: false, message: 'You can only view your own winnings' });
    }
    
    const sql = `
        SELECT p.id, p.item_type, p.item_id, p.ticket_number,
            COALESCE(p.won_at, p.entry_date) as win_date, p.user_name,
            CASE WHEN p.item_type = 'equipment' THEN e.name ELSE pr.name END as item_name,
            CASE WHEN p.item_type = 'equipment' THEN e.category ELSE pr.type END as item_subtype,
            CASE WHEN p.item_type = 'equipment' THEN e.image ELSE pr.image END as item_image,
            CASE WHEN p.item_type = 'equipment' THEN e.value ELSE pr.value END as item_value,
            c.id as claim_id, c.status as claim_status, c.admin_note,
            COALESCE((
                SELECT wl.amount
                FROM lucky_wallet_ledger wl
                WHERE wl.user_id = p.user_id
                    AND wl.kind = 'win'
                    AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                            SELECT 1 FROM lucky_claims claim_ledger
                            WHERE claim_ledger.id = wl.ref_id AND claim_ledger.participant_id = p.id
                        ))
                    )
                ORDER BY wl.id DESC
                LIMIT 1
            ), 0) as payout_amount,
            CASE WHEN EXISTS (
                SELECT 1
                FROM lucky_wallet_ledger wl
                WHERE wl.user_id = p.user_id
                    AND wl.kind = 'win'
                    AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        OR (wl.ref_table = 'lucky_claims' AND EXISTS (
                            SELECT 1 FROM lucky_claims claim_ledger
                            WHERE claim_ledger.id = wl.ref_id AND claim_ledger.participant_id = p.id
                        ))
                    )
            ) THEN 1 ELSE 0 END as wallet_credited
        FROM lucky_participants p
        LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
        LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
        LEFT JOIN lucky_claims c ON c.participant_id = p.id
        WHERE p.user_id = $1 AND p.status = 'won'
        ORDER BY COALESCE(p.won_at, p.entry_date) DESC, p.id DESC`;
    
    try {
        const result = await pool.query(sql, [req.luckyUserId]);
        const winnings = result.rows.map(r => ({
            participant_id: r.id,
            item_type: r.item_type,
            item_id: r.item_id,
            item_name: r.item_name,
            item_subtype: r.item_subtype,
            item_image: r.item_image,
            ticket_number: r.ticket_number,
            prize_value: parseFloat(r.item_value) || 0,
            win_date: r.win_date,
            claim_status: r.claim_status || null,
            claim_id: r.claim_id || null,
            admin_note: r.admin_note || null,
            payout_amount: parseFloat(r.payout_amount) || 0,
            wallet_credited: Number(r.wallet_credited) === 1
        }));
        const total = winnings.reduce((sum, w) => sum + w.prize_value, 0);
        res.json({ success: true, data: { winnings, total } });
    } catch (error) {
        console.error('Could not load Lucky winnings:', error.message);
        res.status(500).json({ success: false, message: 'Could not load winnings' });
    }
});

// POST Claim - submit a claim for a won ticket, pending admin approval
router.post('/claim', requireLuckySession, async (req, res) => {
    const pid = parseInt(req.body.participant_id, 10);
    if (!pid) {
        return res.status(400).json({ success: false, message: 'Invalid ticket' });
    }
    
    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const participantResult = await client.query(
            `SELECT p.*,
                CASE WHEN p.item_type = 'equipment' THEN e.name ELSE pr.name END AS item_name,
                CASE WHEN p.item_type = 'equipment' THEN e.value ELSE pr.value END AS item_value
             FROM lucky_participants p
             LEFT JOIN lucky_equipment e ON p.item_type = 'equipment' AND p.item_id = e.id
             LEFT JOIN lucky_prizes pr ON p.item_type = 'prize' AND p.item_id = pr.id
             WHERE p.id = $1 AND p.user_id = $2 AND p.status = 'won'
             FOR UPDATE OF p`,
            [pid, req.luckyUserId]
        );
        const row = participantResult.rows[0];
        if (!row) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.json({ success: false, message: 'No winning ticket found for your account' });
        }

        const claimResult = await client.query(
            `INSERT INTO lucky_claims
             (participant_id, user_id, user_name, phone_number, item_type, item_id, item_name, prize_value, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [pid, req.luckyUserId, row.user_name, row.phone_number, row.item_type, row.item_id,
                row.item_name, parseFloat(row.item_value) || 0]
        );
        if (!claimResult.rows[0]) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.json({ success: false, message: 'You already submitted a claim for this ticket' });
        }

        await client.query('COMMIT');
        transactionStarted = false;
        res.json({
            success: true,
            message: 'Claim submitted. An admin will review it shortly.',
            claim_id: claimResult.rows[0].id
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Lucky claim submission:', rollbackError.message);
            }
        }
        console.error('Could not submit Lucky claim:', error.message);
        if (!res.headersSent) res.json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});

// GET Claims (admin)
router.get('/claims', requireLuckyAdminSession, async (req, res) => {
    const statusFilter = req.query.status || 'pending';
    const itemType = req.query.item_type;
    const allowedStatuses = ['pending', 'approved', 'rejected', 'all'];
    if (!allowedStatuses.includes(statusFilter) ||
        (itemType && itemType !== 'equipment' && itemType !== 'prize')) {
        return res.status(400).json({ success: false, message: 'Invalid Lucky claim filter' });
    }

    const conditions = [];
    const params = [];
    if (statusFilter !== 'all') {
        params.push(statusFilter);
        conditions.push(`c.status = $${params.length}`);
    }
    if (itemType) {
        params.push(itemType);
        conditions.push(`c.item_type = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `
        SELECT c.*, p.ticket_number, COALESCE(p.won_at, p.entry_date) as win_date
        FROM lucky_claims c
        LEFT JOIN lucky_participants p ON p.id = c.participant_id
        ${where}
        ORDER BY c.created_at DESC, c.id DESC
    `;

    try {
        const result = await pool.query(sql, params);
        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Could not load Lucky claims:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Lucky claims' });
    }
});

// POST Approve/Reject a claim (admin)
// Prize wins are paid during winner confirmation; equipment delivery is confirmed manually.
router.post('/claims/:id/:action', requireLuckyWriterSession, async (req, res) => {
    const claimId = parseInt(req.params.id);
    const action = req.params.action;
    const { admin_note } = req.body;
    
    if (!['approve', 'reject'].includes(action)) {
        return res.json({ success: false, message: 'Invalid action' });
    }
    if (!claimId) {
        return res.json({ success: false, message: 'Invalid claim' });
    }
    
    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    let client;
    let transactionStarted = false;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const claimResult = await client.query('SELECT * FROM lucky_claims WHERE id = $1 FOR UPDATE', [claimId]);
        const claim = claimResult.rows[0];
        if (!claim) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.json({ success: false, message: 'Claim not found' });
        }
        if (claim.status !== 'pending') {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return res.json({ success: false, message: `Claim already ${claim.status}` });
        }

        const claimUpdate = await client.query(
            'UPDATE lucky_claims SET status = $1, admin_note = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 AND status = $4',
            [newStatus, admin_note || '', claimId, 'pending']
        );
        if (claimUpdate.rowCount !== 1) throw new Error('Could not update claim');

        if (action === 'approve' && claim.item_type === 'prize' && claim.user_id) {
            const value = parseFloat(claim.prize_value) || 0;
            const ledgerResult = await client.query(
                `SELECT 1 FROM lucky_wallet_ledger
                 WHERE user_id = $1 AND kind = 'win'
                    AND (
                        (ref_table = 'lucky_participants' AND ref_id = $2)
                        OR (ref_table = 'lucky_claims' AND ref_id = $3)
                    )
                 LIMIT 1`,
                [claim.user_id, claim.participant_id, claimId]
            );
            if (ledgerResult.rows[0]) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.json({
                    success: true,
                    message: 'Claim approved; payout was already credited for this winner',
                    credited: false
                });
            }

            const userResult = await client.query('SELECT balance FROM users WHERE id = $1 FOR UPDATE', [claim.user_id]);
            const user = userResult.rows[0];
            if (!user) throw new Error('User not found for payout');
            const newBalance = Math.round(((parseFloat(user.balance) || 0) + value) * 100) / 100;
            await client.query('UPDATE users SET balance = $1 WHERE id = $2', [newBalance, claim.user_id]);
            await client.query(
                `INSERT INTO lucky_wallet_ledger
                    (user_id, amount, balance_after, kind, ref_table, ref_id, note)
                 VALUES ($1, $2, $3, 'win', 'lucky_participants', $4, $5)`,
                [claim.user_id, value, newBalance, claim.participant_id, `Prize claim approved: ${claim.item_name}`]
            );
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({ success: true, message: 'Claim approved and balance credited', new_balance: newBalance });
        }

        await client.query('COMMIT');
        transactionStarted = false;
        res.json({ success: true, message: `Claim ${newStatus}`, credited: false });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Lucky claim update:', rollbackError.message);
            }
        }
        console.error('Could not update Lucky claim:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
    } finally {
        if (client) client.release();
    }
});


module.exports = router;
