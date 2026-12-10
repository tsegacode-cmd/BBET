const express = require('express');
const authToken = require('./auth-token');
const database = require('../database/db');
const pool = database.pool || database.db;
const { chargeGameStake } = require('./game-wallet');

if (!pool || typeof pool.query !== 'function') {
    throw new Error('Level Bingo settings require an initialized PostgreSQL pool.');
}

const router = express.Router();
const MAX_EVENT_PLAYERS = 300;
let publishEventUpdate = () => {};

const DEFAULT_SETTINGS = {
    enabled: true,
    maxPlayers: MAX_EVENT_PLAYERS,
    entryFee: 100,
    championLevel: 8,
    rtp: 95,
    resetFrequency: 'daily',
    eventExpiresAt: '',
    scheduleEnabled: false,
    scheduleStart: '00:00',
    scheduleEnd: '23:59',
    minGameTransactions: 0,
    minActiveDays: 0,
    unlockRule: 'either'
};

const SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS level_bingo_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS level_bingo_pool (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        amount REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS level_bingo_pool_players (
        user_id BIGINT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS level_bingo_champions (
        user_id BIGINT PRIMARY KEY,
        username TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS level_bingo_events (
        id BIGSERIAL PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('open', 'closing', 'settled')),
        started_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        max_players INTEGER NOT NULL,
        entry_fee_cents INTEGER NOT NULL,
        prize_pool_cents BIGINT NOT NULL DEFAULT 0,
        rtp REAL NOT NULL,
        settled_at BIGINT
    );
    CREATE INDEX IF NOT EXISTS idx_level_bingo_events_status ON level_bingo_events(status, expires_at);
    CREATE TABLE IF NOT EXISTS level_bingo_event_players (
        event_id BIGINT NOT NULL,
        user_id BIGINT NOT NULL,
        username TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'eliminated', 'champion', 'expired')),
        current_level INTEGER NOT NULL DEFAULT 1,
        entry_fee_cents INTEGER NOT NULL DEFAULT 0,
        joined_at BIGINT NOT NULL,
        PRIMARY KEY (event_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_level_bingo_event_players_status
        ON level_bingo_event_players(event_id, status);
    CREATE TABLE IF NOT EXISTS level_bingo_payouts (
        event_id BIGINT NOT NULL,
        user_id BIGINT NOT NULL,
        username TEXT NOT NULL,
        amount_cents BIGINT NOT NULL,
        paid_at BIGINT NOT NULL,
        PRIMARY KEY (event_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS level_bingo_event_carryover (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        amount_cents BIGINT NOT NULL DEFAULT 0
    );
    ALTER TABLE level_bingo_events
        ALTER COLUMN prize_pool_cents TYPE BIGINT USING prize_pool_cents::BIGINT;
    ALTER TABLE level_bingo_payouts
        ALTER COLUMN amount_cents TYPE BIGINT USING amount_cents::BIGINT;
    ALTER TABLE level_bingo_event_carryover
        ALTER COLUMN amount_cents TYPE BIGINT USING amount_cents::BIGINT;
    INSERT INTO level_bingo_event_carryover (id, amount_cents) VALUES (1, 0) ON CONFLICT DO NOTHING;
    INSERT INTO level_bingo_pool (id, amount) VALUES (1, 0) ON CONFLICT DO NOTHING;
`;
const schemaReady = pool.query(SCHEMA_SQL)
    .then(() => pool.query(`INSERT INTO level_bingo_settings (id, settings_json, updated_at)
        VALUES (1, $1::text, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO NOTHING`, [JSON.stringify(DEFAULT_SETTINGS)]))
    .then(() => true)
    .catch(error => {
        console.error('[LEVEL BINGO] Could not initialize settings tables:', error.message);
        return error;
    });

router.use((req, res, next) => {
    schemaReady.then(ready => {
        if (ready !== true) {
            return res.status(503).json({
                success: false,
                message: `Level Bingo settings are unavailable: ${ready.message}`
            });
        }
        next();
    });
});

async function getSettings(db = pool) {
    const result = await db.query('SELECT settings_json FROM level_bingo_settings WHERE id = 1');
    const row = result.rows[0];
    if (!row) return { ...DEFAULT_SETTINGS };
    try {
        const stored = JSON.parse(row.settings_json);
        const storedMaxPlayers = Number(stored.maxPlayers ?? stored.totalPlayers ?? DEFAULT_SETTINGS.maxPlayers);
        return {
            ...DEFAULT_SETTINGS,
            ...stored,
            maxPlayers: Number.isInteger(storedMaxPlayers)
                ? Math.min(MAX_EVENT_PLAYERS, Math.max(2, storedMaxPlayers))
                : DEFAULT_SETTINGS.maxPlayers,
            entryFee: Number(stored.entryFee ?? DEFAULT_SETTINGS.entryFee),
            championLevel: 8,
            resetFrequency: ['daily', 'custom'].includes(stored.resetFrequency)
                ? stored.resetFrequency
                : DEFAULT_SETTINGS.resetFrequency,
            eventExpiresAt: typeof stored.eventExpiresAt === 'string' ? stored.eventExpiresAt : ''
        };
    } catch (error) {
        console.error('[LEVEL BINGO] Invalid stored settings:', error.message);
        return { ...DEFAULT_SETTINGS };
    }
}

function isScheduleOpen(settings, now = new Date()) {
    if (!settings.scheduleEnabled) return true;
    const current = now.getHours() * 60 + now.getMinutes();
    const [startHour, startMinute] = settings.scheduleStart.split(':').map(Number);
    const [endHour, endMinute] = settings.scheduleEnd.split(':').map(Number);
    const start = startHour * 60 + startMinute;
    const end = endHour * 60 + endMinute;
    return start <= end ? current >= start && current <= end : current >= start || current <= end;
}

function validateSettings(value) {
    if (!value || typeof value !== 'object') return 'Settings are required.';
    const integerInRange = (n, min, max) => Number.isInteger(Number(n)) && Number(n) >= min && Number(n) <= max;
    const validMoney = n => Number.isFinite(Number(n)) && Number(n) >= 0 && Number(n) <= 1000000
        && Math.abs(Number(n) * 100 - Math.round(Number(n) * 100)) < 0.000001;
    if (typeof value.enabled !== 'boolean' || typeof value.scheduleEnabled !== 'boolean') return 'Enabled settings must be boolean values.';
    if (!integerInRange(value.maxPlayers, 2, MAX_EVENT_PLAYERS)) return `Maximum players must be between 2 and ${MAX_EVENT_PLAYERS}.`;
    if (!validMoney(value.entryFee)) return 'Entry fee must be between 0 and 1,000,000 ETB.';
    if (!Number.isFinite(Number(value.rtp)) || Number(value.rtp) < 1 || Number(value.rtp) > 100) return 'RTP must be between 1% and 100%.';
    if (!integerInRange(value.minGameTransactions, 0, 1000000) || !integerInRange(value.minActiveDays, 0, 3650)) return 'Unlock requirements must be non-negative whole numbers.';
    if (!['either', 'both'].includes(value.unlockRule)) return 'Choose either or both unlock requirements.';
    if (!['daily', 'custom'].includes(value.resetFrequency)) return 'Choose a daily or custom event reset schedule.';
    if (value.resetFrequency === 'custom') {
        const expiry = Date.parse(value.eventExpiresAt);
        if (!Number.isFinite(expiry) || expiry <= Date.now()) return 'Choose a future custom event expiration date and time.';
    }
    const validTime = time => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
    if (!validTime(value.scheduleStart) || !validTime(value.scheduleEnd)) return 'Enter a valid daily schedule.';
    return null;
}

function getDailyExpiry(now) {
    const expiresAt = new Date(now);
    expiresAt.setHours(24, 0, 0, 0);
    return expiresAt.getTime();
}

function getEventExpiry(settings, now) {
    if (settings.resetFrequency === 'daily') return getDailyExpiry(now);
    const customExpiry = Date.parse(settings.eventExpiresAt);
    return Number.isFinite(customExpiry) && customExpiry > now ? customExpiry : null;
}

function estimateChampionCount(maxPlayers) {
    let qualifiers = Math.max(0, Math.floor(Number(maxPlayers) || 0));
    for (let level = 1; level < 8; level++) {
        qualifiers = Math.ceil(qualifiers / 2);
    }
    return Math.floor(qualifiers / 2);
}

function calculatePayoutPoolCents(poolCents, rtp) {
    return Math.floor((Number(poolCents) || 0) * Number(rtp) / 100);
}

function dividePayoutPoolCents(poolCents, winnerCount) {
    const totalCents = Math.max(0, Math.floor(Number(poolCents) || 0));
    const count = Math.max(0, Math.floor(Number(winnerCount) || 0));
    if (!count) return [];
    const share = Math.floor(totalCents / count);
    const remainder = totalCents - share * count;
    return Array.from({ length: count }, (_, index) => share + (index < remainder ? 1 : 0));
}

async function getCurrentEvent(now = Date.now()) {
    const activeResult = await pool.query(`
        SELECT * FROM level_bingo_events
        WHERE status IN ('open', 'closing')
        ORDER BY id DESC LIMIT 1
    `);
    const active = activeResult.rows[0];
    if (active) {
        if (active.status === 'open' && active.expires_at <= now) {
            await pool.query("UPDATE level_bingo_events SET status = 'closing' WHERE id = $1::bigint AND status = 'open'",
                [active.id]);
            return {
                ...active,
                status: 'closing',
                max_players: Math.min(MAX_EVENT_PLAYERS, Number(active.max_players) || MAX_EVENT_PLAYERS)
            };
        }
        return {
            ...active,
            max_players: Math.min(MAX_EVENT_PLAYERS, Number(active.max_players) || MAX_EVENT_PLAYERS)
        };
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const liveResult = await client.query(`SELECT * FROM level_bingo_events
            WHERE status IN ('open', 'closing') ORDER BY id DESC LIMIT 1 FOR UPDATE`);
        const live = liveResult.rows[0];
        if (live) {
            await client.query('COMMIT');
            return {
                ...live,
                max_players: Math.min(MAX_EVENT_PLAYERS, Number(live.max_players) || MAX_EVENT_PLAYERS)
            };
        }
    const settings = await getSettings(client);
    const expiresAt = getEventExpiry(settings, now);
    if (!expiresAt) {
        await client.query('COMMIT');
        return null;
    }

    const carryoverResult = await client.query('SELECT amount_cents FROM level_bingo_event_carryover WHERE id = 1 FOR UPDATE');
    const carryover = Number(carryoverResult.rows[0] && carryoverResult.rows[0].amount_cents) || 0;
    const createdEventResult = await client.query(`SELECT * FROM level_bingo_events
        WHERE status IN ('open', 'closing') ORDER BY id DESC LIMIT 1 FOR UPDATE`);
    const createdEvent = createdEventResult.rows[0];
    if (createdEvent) {
        await client.query('COMMIT');
        return {
            ...createdEvent,
            max_players: Math.min(MAX_EVENT_PLAYERS, Number(createdEvent.max_players) || MAX_EVENT_PLAYERS)
        };
    }
    const result = await client.query(`
        INSERT INTO level_bingo_events
            (status, started_at, expires_at, max_players, entry_fee_cents, prize_pool_cents, rtp)
        VALUES ('open', $1::bigint, $2::bigint, $3::integer, $4::integer, $5::bigint, $6::double precision)
        RETURNING *
    `, [
        now,
        expiresAt,
        settings.maxPlayers,
        Math.round(settings.entryFee * 100),
        carryover,
        settings.rtp
    ]);
    if (carryover > 0) {
        await client.query('UPDATE level_bingo_event_carryover SET amount_cents = 0 WHERE id = 1');
    }
    await client.query('COMMIT');
    return result.rows[0];
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('[LEVEL BINGO] Event creation rollback failed:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }
}

async function getEventMetrics(now = Date.now()) {
    const event = await getCurrentEvent(now);
    if (!event) {
        const settings = await getSettings();
        const carryoverResult = await pool.query('SELECT amount_cents FROM level_bingo_event_carryover WHERE id = 1');
        const carryoverCents = Number(carryoverResult.rows[0] && carryoverResult.rows[0].amount_cents) || 0;
        const projectedAmountCents = carryoverCents +
            Math.round(settings.maxPlayers * settings.entryFee * 100);
        const estimatedChampionCount = estimateChampionCount(settings.maxPlayers);
        const projectedPayoutCents = calculatePayoutPoolCents(projectedAmountCents, settings.rtp);
        const projectedShareCents = estimatedChampionCount > 0
            ? Math.floor(projectedPayoutCents / estimatedChampionCount)
            : 0;
        return {
            event: null,
            amount: 0,
            collectedAmount: 0,
            payoutPool: 0,
            projectedAmount: projectedAmountCents / 100,
            projectedPayoutPool: projectedPayoutCents / 100,
            entrants: 0,
            champions: 0,
            totalChampionPlayers: 0,
            maxPlayers: settings.maxPlayers,
            slotsRemaining: settings.maxPlayers,
            estimatedChampionCount,
            estimatedShare: 0,
            projectedShare: projectedShareCents / 100,
            championShare: 0,
            open: false
        };
    }
    const countsResult = await pool.query(`
        SELECT COUNT(*) AS entrants,
               SUM(CASE WHEN status = 'champion' THEN 1 ELSE 0 END) AS champions
        FROM level_bingo_event_players WHERE event_id = $1::bigint
    `, [event.id]);
    const counts = countsResult.rows[0];
    const entrants = Number(counts.entrants) || 0;
    const champions = Number(counts.champions) || 0;
    const poolCents = Number(event.prize_pool_cents) || 0;
    const eventMaxPlayers = Math.min(MAX_EVENT_PLAYERS,
        Number(event.max_players) || MAX_EVENT_PLAYERS);
    const slotsRemaining = Math.max(0, eventMaxPlayers - entrants);
    const projectedPoolCents = poolCents + slotsRemaining * Number(event.entry_fee_cents);
    const estimatedChampionCount = Math.max(
        champions,
        estimateChampionCount(eventMaxPlayers)
    );
    const payoutCents = calculatePayoutPoolCents(poolCents, event.rtp);
    const projectedPayoutCents = calculatePayoutPoolCents(projectedPoolCents, event.rtp);
    const projectedChampionShareCents = estimatedChampionCount > 0
        ? Math.floor(projectedPayoutCents / estimatedChampionCount)
        : 0;
    const estimatedShareCents = champions > 0
        ? Math.floor(payoutCents / champions)
        : projectedChampionShareCents;
    const championShareCents = champions > 0
        ? Math.floor(payoutCents / champions)
        : 0;
    return {
        event: {
            id: Number(event.id),
            status: event.status,
            startedAt: Number(event.started_at),
            expiresAt: Number(event.expires_at),
            maxPlayers: eventMaxPlayers,
            entryFee: Number(event.entry_fee_cents) / 100
        },
        amount: poolCents / 100,
        collectedAmount: poolCents / 100,
        payoutPool: payoutCents / 100,
        projectedAmount: projectedPoolCents / 100,
        projectedPayoutPool: projectedPayoutCents / 100,
        entrants,
        champions,
        totalChampionPlayers: champions,
        maxPlayers: eventMaxPlayers,
        slotsRemaining,
        estimatedChampionCount,
        estimatedShare: estimatedShareCents / 100,
        projectedShare: projectedChampionShareCents / 100,
        championShare: championShareCents / 100,
        open: event.status === 'open' && event.expires_at > now
    };
}

async function getEventPlayer(eventId, userId) {
    if (!eventId || !userId) return null;
    const result = await pool.query(`
        SELECT event_id, user_id, username, status, current_level, entry_fee_cents, joined_at
        FROM level_bingo_event_players WHERE event_id = $1::bigint AND user_id = $2::bigint
    `, [eventId, userId]);
    return result.rows[0] || null;
}

async function canEnterEvent(userId, level, now = Date.now()) {
    const event = await getCurrentEvent(now);
    const metrics = await getEventMetrics(now);
    const entry = event && await getEventPlayer(event.id, userId);
    if (entry) {
        return {
            allowed: event.status === 'open' && entry.status === 'active' && Number(entry.current_level) === Number(level),
            event,
            entry,
            metrics
        };
    }
    return {
        allowed: Boolean(event && event.status === 'open' && event.expires_at > now
            && Number(level) === 1 && metrics.slotsRemaining > 0),
        event,
        entry: null,
        metrics
    };
}

async function enrollMatchPlayers(players, level, now = Date.now()) {
    const event = await getCurrentEvent(now);
    if (!event || event.status !== 'open' || event.expires_at <= now) {
        throw new Error('LEVEL_BINGO_EVENT_CLOSED');
    }
    const entryFeeCents = Number(event.entry_fee_cents) || 0;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const liveResult = await client.query('SELECT * FROM level_bingo_events WHERE id = $1::bigint FOR UPDATE', [event.id]);
        const liveEvent = liveResult.rows[0];
        if (!liveEvent || liveEvent.status !== 'open' || liveEvent.expires_at <= now) {
            throw new Error('LEVEL_BINGO_EVENT_CLOSED');
        }

        const existingResult = await client.query(`
            SELECT status, current_level FROM level_bingo_event_players
            WHERE event_id = $1::bigint AND user_id = ANY($2::bigint[])
            FOR UPDATE
        `, [liveEvent.id, players.map(player => player.id)]);
        const existingByUser = new Map(existingResult.rows.map(entry => [String(entry.user_id), entry]));
        const currentEntries = players.map(player => existingByUser.get(String(player.id)) || null);
        currentEntries.forEach(entry => {
            if (entry && entry.status !== 'active') throw new Error('LEVEL_BINGO_RUN_FINISHED');
            if (entry && Number(entry.current_level) !== Number(level)) throw new Error('LEVEL_BINGO_WRONG_LEVEL');
            if (!entry && Number(level) !== 1) throw new Error('LEVEL_BINGO_MUST_START_AT_LEVEL_ONE');
        });

        const newPlayers = players.filter((player, index) => !currentEntries[index]);
        const entrantResult = await client.query(
            'SELECT COUNT(*) AS count FROM level_bingo_event_players WHERE event_id = $1::bigint',
            [liveEvent.id]);
        const entrantCount = Number(entrantResult.rows[0].count) || 0;
        const eventLimit = Math.min(MAX_EVENT_PLAYERS,
            Number(liveEvent.max_players) || MAX_EVENT_PLAYERS);
        if (entrantCount + newPlayers.length > eventLimit) {
            throw new Error('LEVEL_BINGO_EVENT_FULL');
        }

        const accountsResult = await client.query(
            'SELECT id, balance, bonus_balance, status FROM users WHERE id = ANY($1::bigint[]) FOR UPDATE',
            [newPlayers.map(player => player.id)]);
        const accountsByUser = new Map(accountsResult.rows.map(account => [String(account.id), account]));
        const accounts = newPlayers.map(player => accountsByUser.get(String(player.id)));
        if (accounts.some(account => !account || account.status !== 'active')) {
            throw new Error('PLAYER_ACCOUNT_UNAVAILABLE');
        }
        if (accounts.some(account => Number(account.balance) + (Number(account.bonus_balance) || 0) < entryFeeCents / 100)) {
            throw new Error('LEVEL_BINGO_INSUFFICIENT_BALANCE');
        }

        for (let index = 0; index < newPlayers.length; index += 1) {
            const player = newPlayers[index];
            if (entryFeeCents > 0) {
                const amount = entryFeeCents / 100;
                let wallet;
                try {
                    wallet = await chargeGameStake(client, player.id, amount);
                } catch (error) {
                    if (error.code === 'INSUFFICIENT_BALANCE') throw new Error('LEVEL_BINGO_INSUFFICIENT_BALANCE');
                    throw error;
                }
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference, balance_before, balance_after, status, created_at)
                    VALUES ($1::bigint, $2::text, 'level_bingo_entry', $3::double precision, 'wallet',
                            $4::text, $5::double precision, $6::double precision, 'completed', CURRENT_TIMESTAMP)`,
                [player.id, player.username, amount, `level-bingo-event-${liveEvent.id}`,
                    wallet.balanceBefore, wallet.balance]);
            }
            await client.query(`
                INSERT INTO level_bingo_event_players
                    (event_id, user_id, username, status, current_level, entry_fee_cents, joined_at)
                VALUES ($1::bigint, $2::bigint, $3::text, 'active', 1, $4::integer, $5::bigint)
            `, [liveEvent.id, player.id, player.username, entryFeeCents, now]);
        }

        if (newPlayers.length && entryFeeCents > 0) {
            await client.query('UPDATE level_bingo_events SET prize_pool_cents = prize_pool_cents + $1::bigint WHERE id = $2::bigint',
                [entryFeeCents * newPlayers.length, liveEvent.id]);
        }
        const result = {
            eventId: Number(liveEvent.id),
            entryFeesCharged: players.map((player, index) => currentEntries[index] ? 0 : entryFeeCents / 100)
        };
        await client.query('COMMIT');
        let metrics = null;
        try {
            metrics = await getEventMetrics(now);
        } catch (metricsError) {
            console.error('[LEVEL BINGO] Could not refresh event metrics after enrollment:', metricsError.message);
        }
        return { ...result, metrics };
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('[LEVEL BINGO] Enrollment rollback failed:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }
}

async function recordMatchOutcome(eventId, level, winnerId, loserId) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const eventResult = await client.query("SELECT status FROM level_bingo_events WHERE id = $1::bigint FOR UPDATE", [eventId]);
        const event = eventResult.rows[0];
        if (!event || !['open', 'closing'].includes(event.status)) throw new Error('LEVEL_BINGO_EVENT_CLOSED');
        const playerResult = await client.query(`
            SELECT status, current_level FROM level_bingo_event_players
            WHERE event_id = $1::bigint AND user_id = ANY($2::bigint[]) FOR UPDATE
        `, [eventId, [winnerId, loserId].filter(id => id != null)]);
        const players = playerResult.rows;
        if (players.some(player => !player || player.status !== 'active' || Number(player.current_level) !== Number(level))) {
            throw new Error('LEVEL_BINGO_RUN_STATE_CHANGED');
        }
        if (winnerId == null) {
            await client.query('COMMIT');
            let metrics = null;
            try {
                metrics = await getEventMetrics();
            } catch (metricsError) {
                console.error('[LEVEL BINGO] Could not refresh event metrics after match result:', metricsError.message);
            }
            return { winnerStatus: null, nextLevel: Number(level), champion: false, metrics };
        }

        await client.query(`
            UPDATE level_bingo_event_players
            SET status = 'eliminated'
            WHERE event_id = $1::bigint AND user_id = $2::bigint AND status = 'active'
        `, [eventId, loserId]);
        const champion = Number(level) === 8;
        await client.query(`
            UPDATE level_bingo_event_players
            SET status = $1::text, current_level = $2::integer
            WHERE event_id = $3::bigint AND user_id = $4::bigint AND status = 'active'
        `, [champion ? 'champion' : 'active', champion ? 8 : Number(level) + 1, eventId, winnerId]);
        const result = {
            winnerStatus: champion ? 'champion' : 'active',
            nextLevel: champion ? 8 : Number(level) + 1,
            champion
        };
        await client.query('COMMIT');
        let metrics = null;
        try {
            metrics = await getEventMetrics();
        } catch (metricsError) {
            console.error('[LEVEL BINGO] Could not refresh event metrics after match result:', metricsError.message);
        }
        return { ...result, metrics };
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('[LEVEL BINGO] Match result rollback failed:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }
}

async function settleExpiredEvent(eventId, activeMatches = 0, now = Date.now()) {
    if (activeMatches > 0) {
        await pool.query("UPDATE level_bingo_events SET status = 'closing' WHERE id = $1::bigint AND status = 'open'",
            [eventId]);
        return null;
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const eventResult = await client.query('SELECT * FROM level_bingo_events WHERE id = $1::bigint FOR UPDATE', [eventId]);
        const liveEvent = eventResult.rows[0];
        if (!liveEvent || liveEvent.status === 'settled' || liveEvent.expires_at > now) {
            await client.query('COMMIT');
            return null;
        }
        const championsResult = await client.query(`
            SELECT user_id, username FROM level_bingo_event_players
            WHERE event_id = $1::bigint AND status = 'champion' ORDER BY user_id
            FOR UPDATE
        `, [eventId]);
        const champions = championsResult.rows;
        const poolCents = Number(liveEvent.prize_pool_cents) || 0;
        const awards = [];

        if (!champions.length && poolCents > 0) {
            await client.query('UPDATE level_bingo_event_carryover SET amount_cents = amount_cents + $1::bigint WHERE id = 1',
                [poolCents]);
        } else if (champions.length > 0 && poolCents > 0) {
            const payoutCents = calculatePayoutPoolCents(poolCents, liveEvent.rtp);
            const shares = dividePayoutPoolCents(payoutCents, champions.length);
            for (let index = 0; index < champions.length; index += 1) {
                const champion = champions[index];
                const amountCents = shares[index];
                let updatedBalance = null;
                if (amountCents > 0) {
                    const insert = await client.query(`
                        INSERT INTO level_bingo_payouts
                            (event_id, user_id, username, amount_cents, paid_at)
                        VALUES ($1::bigint, $2::bigint, $3::text, $4::bigint, $5::bigint)
                        ON CONFLICT DO NOTHING RETURNING user_id
                    `, [eventId, champion.user_id, champion.username, amountCents, now]);
                    if (insert.rowCount === 1) {
                        const accountResult = await client.query('SELECT balance FROM users WHERE id = $1::bigint FOR UPDATE',
                            [champion.user_id]);
                        const account = accountResult.rows[0];
                        if (!account) throw new Error('LEVEL_BINGO_CHAMPION_ACCOUNT_UNAVAILABLE');
                        const before = Math.round(Number(account.balance) * 100) / 100;
                        const amount = amountCents / 100;
                        const after = Math.round((before + amount) * 100) / 100;
                        await client.query('UPDATE users SET balance = $1::double precision, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                            [after, champion.user_id]);
                        await client.query(`INSERT INTO transactions
                            (user_id, username, transaction_type, amount, method, reference, balance_before, balance_after, status, created_at)
                            VALUES ($1::bigint, $2::text, 'level_bingo_prize', $3::double precision, 'wallet',
                                    $4::text, $5::double precision, $6::double precision, 'completed', CURRENT_TIMESTAMP)`,
                        [champion.user_id, champion.username, amount, `level-bingo-event-${eventId}`, before, after]);
                        updatedBalance = after;
                    }
                }
                awards.push({
                    userId: Number(champion.user_id),
                    username: champion.username,
                    amount: amountCents / 100,
                    balance: updatedBalance
                });
            }
        }
        await client.query(`
            UPDATE level_bingo_event_players SET status = 'expired'
            WHERE event_id = $1::bigint AND status = 'active'
        `, [eventId]);
        await client.query(`
            UPDATE level_bingo_events SET status = 'settled', settled_at = $1::bigint
            WHERE id = $2::bigint AND status != 'settled'
        `, [now, eventId]);
        const result = { eventId: Number(eventId), pool: poolCents / 100, awards, champions: champions.length };
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('[LEVEL BINGO] Event settlement rollback failed:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }
}

async function updateOpenEventSettings(settings, now = Date.now()) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const eventResult = await client.query("SELECT id FROM level_bingo_events WHERE status = 'open' ORDER BY id DESC LIMIT 1 FOR UPDATE");
        const event = eventResult.rows[0];
        if (!event) {
            await client.query('COMMIT');
            return;
        }
        const entrantsResult = await client.query(
            'SELECT COUNT(*) AS count FROM level_bingo_event_players WHERE event_id = $1::bigint',
            [event.id]);
        const entrants = Number(entrantsResult.rows[0].count) || 0;
        if (entrants > 0) {
            await client.query('COMMIT');
            return;
        }
    const expiresAt = getEventExpiry(settings, now);
    if (!expiresAt) {
        await client.query("UPDATE level_bingo_events SET status = 'closing' WHERE id = $1::bigint", [event.id]);
        await client.query('COMMIT');
        return;
    }
    await client.query(`
        UPDATE level_bingo_events
        SET started_at = $1::bigint, expires_at = $2::bigint, max_players = $3::integer,
            entry_fee_cents = $4::integer, rtp = $5::double precision
        WHERE id = $6::bigint AND status = 'open'
    `, [now, expiresAt, Math.min(MAX_EVENT_PLAYERS, settings.maxPlayers),
        Math.round(settings.entryFee * 100), settings.rtp, event.id]);
    await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(rollbackError =>
            console.error('[LEVEL BINGO] Settings update rollback failed:', rollbackError.message));
        throw error;
    } finally {
        client.release();
    }
}

async function getGameActivity(userId) {
    const tablesResult = await pool.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'game_activity_events'"
    );
    const hasActivityEvents = Boolean(tablesResult.rows.length);
    const activityEvents = hasActivityEvents ? `
        UNION ALL
        SELECT 'game-stake:' || id AS activity_id, CAST(created_at AS DATE) AS activity_day
        FROM game_activity_events
        WHERE user_id = $1::bigint AND event_type = 'game_stake'
          AND game_type IS NOT NULL AND trim(game_type) != ''
        UNION ALL
        SELECT NULL AS activity_id, CAST(created_at AS DATE) AS activity_day
        FROM game_activity_events
        WHERE user_id = $1::bigint AND event_type = 'game_opened'
        UNION ALL
        SELECT 'bet:' || activity.bet_id AS activity_id, CAST(activity.created_at AS DATE) AS activity_day
        FROM game_activity_events AS activity
        WHERE activity.user_id = $1::bigint AND activity.event_type = 'bet_booked'
          AND activity.bet_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM bets
              WHERE bets.id = activity.bet_id AND bets.user_id = activity.user_id
          )
    ` : '';
    const result = await pool.query(`
        SELECT COUNT(DISTINCT activity_id) AS games, COUNT(DISTINCT activity_day) AS activeDays
        FROM (
            SELECT 'bet:' || id AS activity_id, CAST(created_at AS DATE) AS activity_day
            FROM bets
            WHERE user_id = $1::bigint AND game_type IS NOT NULL AND trim(game_type) != ''
            UNION ALL
            SELECT 'transaction:' || id AS activity_id, CAST(created_at AS DATE) AS activity_day
            FROM transactions
            WHERE user_id = $1::bigint AND status = 'completed'
              AND (lower(transaction_type) LIKE '%game%'
                OR lower(transaction_type) LIKE '%bet%'
                OR lower(transaction_type) LIKE '%stake%')
              AND transaction_type NOT IN (
                  'level_bingo_entry', 'level_bingo_stake', 'level_bingo_refund', 'level_bingo_prize'
              )
            ${activityEvents}
        )
    `, [userId]);
    const gameTransactions = result.rows[0];
    return {
        games: Number(gameTransactions.games) || 0,
        activeDays: Number(gameTransactions.activeDays) || 0
    };
}

async function getEligibility(userId, requestedLevel) {
    const settings = await getSettings();
    const activity = await getGameActivity(userId);
    const gamesMet = activity.games >= settings.minGameTransactions;
    const daysMet = activity.activeDays >= settings.minActiveDays;
    const requirements = [
        settings.minGameTransactions > 0 ? gamesMet : null,
        settings.minActiveDays > 0 ? daysMet : null
    ].filter(value => value !== null);
    const criteriaMet = requirements.length === 0
        || (settings.unlockRule === 'both' ? requirements.every(Boolean) : requirements.some(Boolean));
    const scheduleOpen = isScheduleOpen(settings);
    const metrics = await getEventMetrics();
    const event = metrics.event;
    const player = event ? await getEventPlayer(event.id, userId) : null;
    const currentLevel = player ? Number(player.current_level) : 1;
    const eventOpen = Boolean(metrics.open);
    const levelAllowed = requestedLevel == null || Number(requestedLevel) === currentLevel;
    const tournamentAllowed = player
        ? player.status === 'active' && eventOpen
        : eventOpen && metrics.slotsRemaining > 0;
    let reason = '';
    if (!settings.enabled) {
        reason = 'Level Bingo is currently disabled.';
    } else if (!scheduleOpen) {
        reason = 'Level Bingo is outside its scheduled play hours.';
    } else if (!criteriaMet) {
        const missing = [];
        if (settings.minGameTransactions > activity.games) {
            missing.push(`${settings.minGameTransactions - activity.games} more recorded game transaction(s)`);
        }
        if (settings.minActiveDays > activity.activeDays) {
            missing.push(`${settings.minActiveDays - activity.activeDays} more active day(s)`);
        }
        reason = `Eligibility requirements not met: ${missing.join(settings.unlockRule === 'both' ? ' and ' : ' or ')}.`;
    } else if (!event) {
        reason = settings.resetFrequency === 'custom'
            ? 'The next Level Bingo event has not been scheduled. Contact the administrator.'
            : 'The next Level Bingo event is being prepared.';
    } else if (!eventOpen) {
        reason = event.status === 'closing'
            ? 'This Level Bingo event has expired. Wait for the next event.'
            : 'The Level Bingo event is closed.';
    } else if (player && player.status === 'eliminated') {
        reason = 'You were eliminated from this event. You can enter again when the next event starts.';
    } else if (player && player.status === 'champion') {
        reason = 'You are already a Level 8 champion in this event.';
    } else if (!player && metrics.slotsRemaining <= 0) {
        reason = 'This event has reached its player limit. Try again in the next event.';
    } else if (!levelAllowed) {
        reason = `Your current tournament level is ${currentLevel}.`;
    }
    return {
        eligible: settings.enabled && scheduleOpen && criteriaMet && tournamentAllowed && levelAllowed,
        settings,
        activity,
        scheduleOpen,
        event: metrics,
        playerState: player ? {
            eventId: Number(player.event_id),
            status: player.status,
            currentLevel,
            entryFeePaid: Number(player.entry_fee_cents) / 100
        } : null,
        currentLevel,
        reason
    };
}

function readRootAdmin(req, callback) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) return callback(null);
    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        return callback(null);
    }
    authToken.verify(token, (claims, error) => {
        const roles = ['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer'];
        callback(!error && claims && claims.scope === 'root-admin' && roles.includes(claims.role) ? claims : null);
    });
}

function requirePlayer(req, res, next) {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    authToken.verify(token, (claims, error) => {
        const userId = claims && Number(claims.uid);
        if (error || !claims || claims.scope !== 'app' || !Number.isInteger(userId) || userId <= 0) {
            return res.status(401).json({ success: false, message: error || 'Sign in to continue.' });
        }
        req.levelBingoUserId = userId;
        next();
    });
}

router.get('/settings', async (req, res) => {
    try {
    const metrics = await getEventMetrics();
    const settings = await getSettings();
    res.json({
        success: true,
        settings,
        scheduleOpen: isScheduleOpen(settings),
        pool: metrics
    });
    } catch (error) {
        console.error('[LEVEL BINGO] Could not load settings:', error.message);
        res.status(500).json({ success: false, message: `Could not load Level Bingo settings: ${error.message}` });
    }
});

router.get('/eligibility', requirePlayer, async (req, res) => {
    const requestedLevel = req.query.level == null ? null : Number(req.query.level);
    try {
    const result = await getEligibility(req.levelBingoUserId, requestedLevel);
    res.json({
        success: true,
        eligible: result.eligible,
        activity: result.activity,
        scheduleOpen: result.scheduleOpen,
        reason: result.reason,
        settings: result.settings,
        event: result.event,
        playerState: result.playerState,
        currentLevel: result.currentLevel
    });
    } catch (error) {
        console.error('[LEVEL BINGO] Could not load player eligibility:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load Level Bingo eligibility.' });
    }
});

router.post('/entry', requirePlayer, async (req, res) => {
    const userId = req.levelBingoUserId;
    const cardId = Number(req.body && req.body.cardId);
    if (!Number.isInteger(cardId) || cardId < 1 || cardId > 600) {
        return res.status(400).json({ success: false, message: 'Choose a valid cartela before entering Level Bingo.' });
    }

    let account;
    try {
        const accountResult = await pool.query(
            'SELECT username, balance, status FROM users WHERE id = $1::bigint',
            [userId]);
        account = accountResult.rows[0];
    } catch (error) {
        console.error('[LEVEL BINGO] Could not load player account:', error.message);
        return res.status(500).json({ success: false, message: 'Could not confirm your Level Bingo entry.' });
    }
    if (!account || account.status !== 'active') {
        return res.status(403).json({ success: false, message: 'Your account is not available for Level Bingo.' });
    }

    let access;
    try {
        access = await getEligibility(userId, 1);
    } catch (error) {
        console.error('[LEVEL BINGO] Could not check player eligibility:', error.message);
        return res.status(500).json({ success: false, message: 'Could not confirm your Level Bingo entry.' });
    }
    if (!access.eligible) {
        return res.status(403).json({
            success: false,
            message: access.reason || 'You cannot enter this Level Bingo event.'
        });
    }

    let enrollment;
    try {
        enrollment = await enrollMatchPlayers([{
            id: userId,
            username: account.username
        }], 1);
    } catch (error) {
        const statusCode = error.message === 'LEVEL_BINGO_INSUFFICIENT_BALANCE' ? 402
            : error.message === 'PLAYER_ACCOUNT_UNAVAILABLE' ? 403
                : 409;
        const messages = {
            LEVEL_BINGO_INSUFFICIENT_BALANCE: 'Not enough wallet balance for the event entry fee. No fee was charged.',
            LEVEL_BINGO_EVENT_FULL: 'The event has no remaining player slots. No fee was charged.',
            LEVEL_BINGO_EVENT_CLOSED: 'The event is closed. No fee was charged.',
            LEVEL_BINGO_RUN_FINISHED: 'Your Level Bingo entry has already ended.',
            LEVEL_BINGO_WRONG_LEVEL: 'Your tournament level changed. Refresh the selection page.',
            LEVEL_BINGO_MUST_START_AT_LEVEL_ONE: 'New players must enter at Level 1.',
            PLAYER_ACCOUNT_UNAVAILABLE: 'Your account is not available for Level Bingo.'
        };
        const message = messages[error.message];
        if (!message) console.error('[LEVEL BINGO] Could not enroll player:', error.message);
        res.status(message ? statusCode : 500).json({
            success: false,
            message: message || 'Could not confirm Level Bingo entry. Refresh your balance and event status before retrying.'
        });
        return;
    }

    publishEventUpdate();
    const updatedAccountResult = await pool.query('SELECT balance FROM users WHERE id = $1::bigint', [userId]);
    const updatedAccount = updatedAccountResult.rows[0];
    const updatedAccess = await getEligibility(userId, 1);
    res.json({
        success: true,
        entryFeeCharged: enrollment.entryFeesCharged[0],
        balance: Number(updatedAccount.balance) || 0,
        access: updatedAccess,
        event: enrollment.metrics
    });
});

router.post('/settings', (req, res) => {
    readRootAdmin(req, async claims => {
        if (!claims) return res.status(401).json({ success: false, message: 'Admin sign-in required.' });
        if (!['superroot', 'admin'].includes(claims.role)) {
            return res.status(403).json({ success: false, message: 'Only Superroot and Admin roles can change Level Bingo settings.' });
        }
        const error = validateSettings(req.body);
        if (error) return res.status(400).json({ success: false, message: error });
        const settings = {
            ...DEFAULT_SETTINGS,
            ...req.body,
            maxPlayers: Math.min(MAX_EVENT_PLAYERS, Number(req.body.maxPlayers)),
            entryFee: Number(req.body.entryFee),
            championLevel: 8,
            rtp: Number(req.body.rtp),
            minGameTransactions: Number(req.body.minGameTransactions),
            minActiveDays: Number(req.body.minActiveDays)
        };
        try {
            await pool.query(`INSERT INTO level_bingo_settings (id, settings_json, updated_at)
                VALUES (1, $1::text, CURRENT_TIMESTAMP)
                ON CONFLICT(id) DO UPDATE SET settings_json = EXCLUDED.settings_json, updated_at = EXCLUDED.updated_at`,
            [JSON.stringify(settings)]);
            await updateOpenEventSettings(settings);
            return res.json({ success: true, settings, pool: await getEventMetrics() });
        } catch (error) {
            console.error('[LEVEL BINGO] Could not save settings:', error.message);
            return res.status(500).json({ success: false, message: 'Could not save Level Bingo settings.' });
        }
    });
});

module.exports = router;
module.exports.getSettings = getSettings;
module.exports.getEligibility = getEligibility;
module.exports.isScheduleOpen = isScheduleOpen;
module.exports.validateSettings = validateSettings;
module.exports.getGameActivity = getGameActivity;
module.exports.getCurrentEvent = getCurrentEvent;
module.exports.getEventMetrics = getEventMetrics;
module.exports.getEventPlayer = getEventPlayer;
module.exports.canEnterEvent = canEnterEvent;
module.exports.enrollMatchPlayers = enrollMatchPlayers;
module.exports.recordMatchOutcome = recordMatchOutcome;
module.exports.settleExpiredEvent = settleExpiredEvent;
module.exports.estimateChampionCount = estimateChampionCount;
module.exports.calculatePayoutPoolCents = calculatePayoutPoolCents;
module.exports.dividePayoutPoolCents = dividePayoutPoolCents;
module.exports.setEventUpdatePublisher = publisher => {
    publishEventUpdate = typeof publisher === 'function' ? publisher : () => {};
};
