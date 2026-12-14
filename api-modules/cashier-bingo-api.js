const express = require('express');
const crypto = require('crypto');
const cashierGameWallet = require('./cashier-game-wallet');

const CARD_COUNT = 400;
const MAX_STAKE = 1_000_000;
const DEFAULT_SETTINGS = {
    payoutPercent: 77,
    shares: [50, 30, 20],
    callIntervalSeconds: 4,
    pattern: 'line'
};
const PATTERNS = [
    { key: 'line', label: 'Any row, column, or diagonal' },
    { key: 'horizontal', label: 'One horizontal line' },
    { key: 'vertical', label: 'One vertical line' },
    { key: 'two-horizontal', label: 'Two horizontal lines' },
    { key: 'two-vertical', label: 'Two vertical lines' },
    { key: 'b', label: 'B column' },
    { key: 'i', label: 'I column' },
    { key: 'n', label: 'N column' },
    { key: 'g', label: 'G column' },
    { key: 'o', label: 'O column' },
    { key: 'four-corners', label: 'Four corners' },
    { key: 'x', label: 'X pattern' },
    { key: 't', label: 'T pattern' },
    { key: 'l', label: 'L pattern' },
    { key: 'h', label: 'H pattern' },
    { key: 'plus', label: 'Plus pattern' },
    { key: 'diamond', label: 'Diamond pattern' },
    { key: 'blackout', label: 'Full card' }
];
const COLUMN_RANGES = [[1, 15], [16, 30], [31, 45], [46, 60], [61, 75]];

function randomSeeded(seed) {
    let value = seed >>> 0;
    return () => {
        value = (value * 1664525 + 1013904223) >>> 0;
        return value / 0x100000000;
    };
}

function seededShuffle(values, random) {
    const result = values.slice();
    for (let index = result.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        [result[index], result[swap]] = [result[swap], result[index]];
    }
    return result;
}

function makeCard(cardId) {
    const random = randomSeeded(cardId * 7919 + 104729);
    const columns = COLUMN_RANGES.map(([first, last]) =>
        seededShuffle(Array.from({ length: last - first + 1 }, (_, index) => first + index), random).slice(0, 5));
    const card = Array.from({ length: 5 }, (_, row) =>
        Array.from({ length: 5 }, (_, column) => columns[column][row]));
    card[2][2] = null;
    return card;
}

function shuffledNumbers() {
    const values = Array.from({ length: 75 }, (_, index) => index + 1);
    for (let index = values.length - 1; index > 0; index -= 1) {
        const swap = crypto.randomInt(index + 1);
        [values[index], values[swap]] = [values[swap], values[index]];
    }
    return values;
}

async function ensureSchema(db) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS cashier_bingo_cards (
            card_id BIGINT PRIMARY KEY CHECK(card_id BETWEEN 1 AND 400),
            numbers_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cashier_bingo_settings (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            payout_percent REAL NOT NULL DEFAULT 77,
            share_one REAL NOT NULL DEFAULT 50,
            share_two REAL NOT NULL DEFAULT 30,
            share_three REAL NOT NULL DEFAULT 20,
            call_interval_seconds INTEGER NOT NULL DEFAULT 4,
            pattern TEXT NOT NULL DEFAULT 'line',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_bingo_rounds (
            round SERIAL PRIMARY KEY,
            state_json TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_bingo_preferences (
            cashier_id BIGINT PRIMARY KEY,
            default_stake REAL NOT NULL DEFAULT 10 CHECK(default_stake > 0),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_bingo_migrations (
            migration TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_bingo_bookings (
            id SERIAL PRIMARY KEY,
            round INTEGER NOT NULL,
            cashier_id BIGINT NOT NULL,
            card_id BIGINT NOT NULL,
            request_id TEXT NOT NULL,
            player_name TEXT NOT NULL DEFAULT 'Walk-in player',
            stake REAL NOT NULL CHECK(stake > 0),
            winner_rank INTEGER,
            payout REAL NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(round, card_id),
            UNIQUE(cashier_id, request_id)
        );
        CREATE TABLE IF NOT EXISTS cashier_bingo_ledger (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            booking_id BIGINT,
            round INTEGER NOT NULL,
            entry_type TEXT NOT NULL,
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            actor_name TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);

    const client = await db.connect();
    try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext('cashier_bingo_rounds'))");
        for (let cardId = 1; cardId <= CARD_COUNT; cardId += 1) {
            await client.query(
                `INSERT INTO cashier_bingo_cards (card_id, numbers_json)
                 VALUES ($1,$2)
                 ON CONFLICT (card_id) DO NOTHING`,
                [cardId, JSON.stringify(makeCard(cardId))]
            );
        }
        await client.query(
            `INSERT INTO cashier_bingo_settings
             (id, payout_percent, share_one, share_two, share_three, call_interval_seconds, pattern)
             VALUES (1,$1,$2,$3,$4,$5,$6)
             ON CONFLICT (id) DO NOTHING`,
            [
                DEFAULT_SETTINGS.payoutPercent,
                DEFAULT_SETTINGS.shares[0],
                DEFAULT_SETTINGS.shares[1],
                DEFAULT_SETTINGS.shares[2],
                DEFAULT_SETTINGS.callIntervalSeconds,
                DEFAULT_SETTINGS.pattern
            ]
        );
        const round = await client.query('SELECT round FROM cashier_bingo_rounds ORDER BY round DESC LIMIT 1');
        if (!round.rows[0]) {
            const settings = await getSettings(client);
            await client.query(
                'INSERT INTO cashier_bingo_rounds (state_json) VALUES ($1)',
                [JSON.stringify(newRoundState(settings))]
            );
        }
        await client.query('COMMIT');
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Cashier Bingo schema rollback failed:', rollbackError.message);
        }
        throw error;
    } finally {
        client.release();
    }

    await db.query('CREATE INDEX IF NOT EXISTS idx_cashier_bingo_bookings_round ON cashier_bingo_bookings(round, card_id)');
}

async function getSettings(db) {
    const result = await db.query(
        `SELECT payout_percent, share_one, share_two, share_three,
                call_interval_seconds, pattern
         FROM cashier_bingo_settings WHERE id = 1`
    );
    const row = result.rows[0];
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
        payoutPercent: Number(row.payout_percent),
        shares: [Number(row.share_one), Number(row.share_two), Number(row.share_three)],
        callIntervalSeconds: Number(row.call_interval_seconds),
        pattern: row.pattern
    };
}

function newRoundState(settings) {
    return {
        phase: 'booking',
        pattern: settings.pattern,
        payoutPercent: settings.payoutPercent,
        shares: settings.shares,
        callIntervalSeconds: settings.callIntervalSeconds,
        ballOrder: shuffledNumbers(),
        shuffleRevision: 0,
        calledNumbers: [],
        nextCallAt: null,
        pausedRemainingMs: null,
        winnerTarget: null,
        completionReason: null,
        preselectedCardIds: [],
        selectionClearEnabled: false,
        disqualifiedCardIds: [],
        winners: []
    };
}

async function latestRound(db, forUpdate = false) {
    const result = await db.query(
        `SELECT round, state_json, created_at FROM cashier_bingo_rounds
         ORDER BY round DESC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`
    );
    if (!result.rows[0]) throw new Error('Cashier Bingo round state is missing.');
    const row = result.rows[0];
    let state;
    try {
        state = JSON.parse(row.state_json);
    } catch (error) {
        throw new Error(`Could not read Cashier Bingo round ${row.round}: ${error.message}`);
    }
    return { round: Number(row.round), createdAt: row.created_at, ...state };
}

async function saveRound(db, round) {
    const { round: roundNumber, createdAt, ...state } = round;
    const result = await db.query(
        `UPDATE cashier_bingo_rounds
         SET state_json = $1, updated_at = CURRENT_TIMESTAMP
         WHERE round = $2`,
        [JSON.stringify(state), roundNumber]
    );
    if (result.rowCount !== 1) throw new Error(`Cashier Bingo round ${roundNumber} is missing.`);
}

async function getCard(db, cardId) {
    const result = await db.query(
        'SELECT numbers_json FROM cashier_bingo_cards WHERE card_id = $1',
        [cardId]
    );
    if (!result.rows[0]) return null;
    return { cardId, numbers: JSON.parse(result.rows[0].numbers_json) };
}

async function getBookings(db, round) {
    const result = await db.query(
        `SELECT id, cashier_id AS cashierId, card_id AS cardId, player_name AS playerName,
                stake, winner_rank AS winnerRank, payout, created_at AS createdAt
         FROM cashier_bingo_bookings WHERE round = $1 ORDER BY card_id`,
        [round]
    );
    return result.rows;
}

function calledSet(calledNumbers) {
    return new Set(calledNumbers);
}

function patternGroups(pattern) {
    const rows = Array.from({ length: 5 }, (_, row) =>
        Array.from({ length: 5 }, (_, column) => [row, column]));
    const columns = Array.from({ length: 5 }, (_, column) =>
        Array.from({ length: 5 }, (_, row) => [row, column]));
    if (pattern === 'line') return [
        ...rows,
        ...columns,
        Array.from({ length: 5 }, (_, index) => [index, index]),
        Array.from({ length: 5 }, (_, index) => [index, 4 - index])
    ];
    if (pattern === 'horizontal') return rows;
    if (pattern === 'vertical') return columns;
    if (['b', 'i', 'n', 'g', 'o'].includes(pattern)) {
        return [columns[['b', 'i', 'n', 'g', 'o'].indexOf(pattern)]];
    }
    if (pattern === 'four-corners') return [[[0, 0], [0, 4], [4, 0], [4, 4]]];
    if (pattern === 'diamond') return [[[0, 2], [1, 1], [1, 3], [2, 0], [2, 4], [3, 1], [3, 3], [4, 2]]];
    if (pattern === 'blackout') {
        return [Array.from({ length: 25 }, (_, index) => [Math.floor(index / 5), index % 5])
            .filter(([row, column]) => row !== 2 || column !== 2)];
    }
    return rows;
}

function cardWins(numbers, calledNumbers, pattern) {
    const called = calledSet(calledNumbers);
    return patternGroups(pattern).some(group =>
        group.every(([row, column]) => {
            const value = numbers[row][column];
            return value == null || called.has(value);
        })
    );
}

function allocatePrizes(prizePool, shares) {
    const poolCents = Math.round(Number(prizePool) * 100);
    const exactCents = shares.map(share => poolCents * Number(share) / 100);
    const payouts = exactCents.map(Math.floor);
    let remaining = poolCents - payouts.reduce((total, cents) => total + cents, 0);
    const order = exactCents.map((amount, index) => ({ index, fraction: amount - payouts[index] }))
        .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
    for (let index = 0; remaining > 0; index += 1, remaining -= 1) {
        payouts[order[index % order.length].index] += 1;
    }
    return payouts.map(cents => cents / 100);
}

async function roundSummary(db, round) {
    const bookings = await getBookings(db, round.round);
    const stakeTotal = bookings.reduce((total, booking) => total + Number(booking.stake), 0);
    const prizePool = Math.round(stakeTotal * round.payoutPercent) / 100;
    const winners = [];
    for (const winner of round.winners || []) {
        winners.push({ ...winner, card: await getCard(db, winner.cardId) });
    }
    return {
        success: true,
        round: round.round,
        createdAt: round.createdAt,
        phase: round.phase,
        completionReason: round.completionReason || null,
        pattern: round.pattern,
        callIntervalSeconds: round.callIntervalSeconds,
        calledNumbers: round.calledNumbers,
        currentNumber: round.calledNumbers.length ? round.calledNumbers.at(-1) : null,
        remainingMs: round.phase === 'playing' && round.nextCallAt
            ? Math.max(0, Number(round.nextCallAt) - Date.now())
            : round.pausedRemainingMs,
        stakeTotal: Math.round(stakeTotal * 100) / 100,
        prizePool,
        availableCards: CARD_COUNT - bookings.length,
        payoutPercent: round.payoutPercent,
        shares: round.shares,
        winnerTarget: round.winnerTarget,
        preselectedCardIds: round.preselectedCardIds || [],
        disqualifiedCardIds: round.disqualifiedCardIds || [],
        bookings: await Promise.all(bookings.map(async booking => ({
            ...booking,
            payout: Number(booking.payout),
            winnerRank: booking.winnerRank == null ? null : Number(booking.winnerRank),
            card: await getCard(db, Number(booking.cardId))
        }))),
        winners
    };
}

function createCashierBingoRouter({ db, getCashierFromRequest }) {
    const router = express.Router();
    router.use(express.json({ limit: '32kb' }));
    const schemaReady = ensureSchema(db);

    router.use(async (req, res, next) => {
        try {
            await schemaReady;
            const cashier = await getCashierFromRequest(req);
            if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
            req.cashier = cashier;
            next();
        } catch (error) {
            return res.status(500).json({ success: false, message: 'Could not verify cashier session.' });
        }
    });

    function advanceCalls(round, now = Date.now()) {
        if (round.phase !== 'playing' || !Number.isFinite(Number(round.nextCallAt))) return false;
        let nextCallAt = Number(round.nextCallAt);
        let changed = false;
        while (now >= nextCallAt && round.calledNumbers.length < 75) {
            round.calledNumbers.push(round.ballOrder[round.calledNumbers.length]);
            nextCallAt += round.callIntervalSeconds * 1000;
            changed = true;
        }
        if (changed) {
            round.nextCallAt = nextCallAt;
            if (round.calledNumbers.length === 75) {
                round.phase = 'completed';
                round.nextCallAt = null;
            }
        }
        return changed;
    }

    async function withLockedLatestRound(operation) {
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            await client.query("SELECT pg_advisory_xact_lock(hashtext('cashier_bingo_rounds'))");
            const round = await latestRound(client, true);
            const result = await operation(client, round);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier Bingo round rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
    }

    async function updateCalls(now = Date.now()) {
        return withLockedLatestRound(async (client, round) => {
            if (advanceCalls(round, now)) await saveRound(client, round);
            return round;
        });
    }

    router.get('/session', async (req, res) => {
        const result = await db.query(
            `SELECT c.id, c.full_name, c.username, c.shop_name, c.location,
                    c.float_balance, c.status, COALESCE(p.default_stake, 10) AS default_stake
             FROM agent_cashiers c
             LEFT JOIN cashier_bingo_preferences p ON p.cashier_id = c.id
             WHERE c.id = $1`,
            [req.cashier.id]
        );
        if (!result.rows[0]) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
        res.json({ success: true, cashier: result.rows[0] });
    });

    router.put('/stake-setting', async (req, res) => {
        const defaultStake = Math.round(Number(req.body?.defaultStake) * 100) / 100;
        if (!Number.isFinite(defaultStake) || defaultStake < 0.01 || defaultStake > MAX_STAKE) {
            return res.status(400).json({ success: false, message: `Default stake must be between 0.01 and ${MAX_STAKE}.` });
        }
        await db.query(
            `INSERT INTO cashier_bingo_preferences (cashier_id, default_stake)
             VALUES ($1,$2)
             ON CONFLICT (cashier_id) DO UPDATE SET
                default_stake = EXCLUDED.default_stake,
                updated_at = CURRENT_TIMESTAMP`,
            [req.cashier.id, defaultStake]
        );
        res.json({ success: true, defaultStake });
    });

    router.get('/settings', async (req, res) => {
        res.json({ success: true, settings: await getSettings(db), patterns: PATTERNS });
    });

    router.put('/settings', async (req, res) => {
        const payoutPercent = Number(req.body?.payoutPercent);
        const shares = req.body?.shares;
        const callIntervalSeconds = Number(req.body?.callIntervalSeconds);
        const pattern = String(req.body?.pattern || '');
        if (!Number.isFinite(payoutPercent) || payoutPercent < 0 || payoutPercent > 100 ||
            !Array.isArray(shares) || shares.length !== 3 ||
            shares.some(share => !Number.isFinite(Number(share)) || Number(share) < 0) ||
            Math.round(shares.reduce((sum, share) => sum + Number(share), 0) * 100) !== 10000 ||
            !Number.isInteger(callIntervalSeconds) || callIntervalSeconds < 1 || callIntervalSeconds > 60 ||
            !PATTERNS.some(item => item.key === pattern)) {
            return res.status(400).json({ success: false, message: 'Check the payout percent, shares, interval, and pattern.' });
        }
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                `UPDATE cashier_bingo_settings
                 SET payout_percent=$1, share_one=$2, share_two=$3, share_three=$4,
                     call_interval_seconds=$5, pattern=$6, updated_at=CURRENT_TIMESTAMP
                 WHERE id=1`,
                [payoutPercent, ...shares.map(Number), callIntervalSeconds, pattern]
            );
            const round = await latestRound(client, true);
            round.pattern = pattern;
            round.payoutPercent = payoutPercent;
            round.shares = shares.map(Number);
            round.callIntervalSeconds = callIntervalSeconds;
            await saveRound(client, round);
            await client.query('COMMIT');
            res.json({ success: true, settings: await getSettings(db) });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Bingo settings rollback failed:', rollbackError.message);
            }
            res.status(500).json({ success: false, message: 'Could not save Cashier Bingo settings.' });
        } finally {
            client.release();
        }
    });

    router.get('/cards', async (req, res) => {
        const result = await db.query('SELECT card_id, numbers_json FROM cashier_bingo_cards ORDER BY card_id');
        res.json({
            success: true,
            cards: result.rows.map(row => ({ cardId: Number(row.card_id), numbers: JSON.parse(row.numbers_json) }))
        });
    });

    router.get('/round', async (req, res) => {
        await updateCalls();
        const round = await latestRound(db);
        res.json(await roundSummary(db, round));
    });

    router.post('/cards/book', async (req, res) => {
        const cardIds = req.body?.cardIds;
        const stake = Math.round(Number(req.body?.stake) * 100) / 100;
        const playerName = typeof req.body?.playerName === 'string'
            ? req.body.playerName.trim().slice(0, 80) || 'Walk-in player'
            : 'Walk-in player';
        const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
        if (!Array.isArray(cardIds) || !cardIds.length || cardIds.length > CARD_COUNT ||
            cardIds.some(cardId => !Number.isInteger(cardId) || cardId < 1 || cardId > CARD_COUNT) ||
            new Set(cardIds).size !== cardIds.length ||
            !Number.isFinite(stake) || stake <= 0 || stake > MAX_STAKE ||
            !/^[a-zA-Z0-9._:-]{8,100}$/.test(requestId)) {
            return res.status(400).json({ success: false, message: 'Choose valid cards, stake, and booking request.' });
        }

        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const round = await latestRound(client, true);
            if (round.phase !== 'booking') {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'Card booking is closed for this round.' });
            }
            const occupied = await client.query(
                `SELECT card_id FROM cashier_bingo_bookings
                 WHERE round = $1 AND card_id = ANY($2::int[])`,
                [round.round, cardIds]
            );
            if (occupied.rows.length) {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'One or more selected cards are already booked.' });
            }
            const cashier = await client.query(
                'SELECT float_balance, status FROM agent_cashiers WHERE id = $1 FOR UPDATE',
                [req.cashier.id]
            );
            if (!cashier.rows[0] || cashier.rows[0].status !== 'active') {
                await client.query('ROLLBACK');
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const totalStake = Math.round(stake * cardIds.length * 100) / 100;
            const updatedBalance = Math.round((Number(cashier.rows[0].float_balance) + totalStake) * 100) / 100;
            await client.query(
                'UPDATE agent_cashiers SET float_balance=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2',
                [updatedBalance, req.cashier.id]
            );
            const bookings = [];
            let balanceAfterEntry = updatedBalance - totalStake;
            for (const [index, cardId] of cardIds.entries()) {
                const inserted = await client.query(
                    `INSERT INTO cashier_bingo_bookings
                     (round, cashier_id, card_id, request_id, player_name, stake)
                     VALUES ($1,$2,$3,$4,$5,$6)
                     RETURNING id`,
                    [round.round, req.cashier.id, cardId, `${requestId}:${cardId}`, playerName, stake]
                );
                balanceAfterEntry = Math.round((balanceAfterEntry + stake) * 100) / 100;
                await client.query(
                    `INSERT INTO cashier_bingo_ledger
                     (cashier_id, booking_id, round, entry_type, amount, balance_after, actor_name, description)
                     VALUES ($1,$2,$3,'stake',$4,$5,$6,$7)`,
                    [
                        req.cashier.id, inserted.rows[0].id, round.round, stake, balanceAfterEntry,
                        req.cashier.username || '', `Cashier Bingo card ${cardId} stake`
                    ]
                );
                bookings.push({
                    id: inserted.rows[0].id,
                    round: round.round,
                    cardId,
                    stake,
                    playerName,
                    card: await getCard(client, cardId)
                });
            }
            round.preselectedCardIds = (round.preselectedCardIds || []).filter(cardId => !cardIds.includes(Number(cardId)));
            await saveRound(client, round);
            await client.query('COMMIT');
            res.status(201).json({ success: true, bookings, balance: updatedBalance, totalStake });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Bingo booking rollback failed:', rollbackError.message);
            }
            console.error('Cashier Bingo booking PostgreSQL error:', error.message);
            if (error.code === '23505') {
                return res.status(409).json({ success: false, message: 'A selected card was just booked.' });
            }
            res.status(500).json({ success: false, message: 'Could not book the selected Bingo cards.' });
        } finally {
            client.release();
        }
    });

    router.post('/cards/:cardId/book', async (req, res) => {
        const cardId = Number(req.params.cardId);
        const stake = Math.round(Number(req.body?.stake) * 100) / 100;
        const playerName = typeof req.body?.playerName === 'string'
            ? req.body.playerName.trim().slice(0, 80) || 'Walk-in player'
            : 'Walk-in player';
        const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
        if (!Number.isInteger(cardId) || cardId < 1 || cardId > CARD_COUNT ||
            !Number.isFinite(stake) || stake <= 0 || stake > MAX_STAKE ||
            !/^[a-zA-Z0-9._:-]{8,100}$/.test(requestId)) {
            return res.status(400).json({ success: false, message: 'Choose a valid card, stake, and request.' });
        }
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const round = await latestRound(client, true);
            if (round.phase !== 'booking') {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'Card booking is closed for this round.' });
            }
            const existing = await client.query(
                'SELECT id FROM cashier_bingo_bookings WHERE cashier_id=$1 AND request_id=$2',
                [req.cashier.id, requestId]
            );
            if (existing.rows[0]) {
                await client.query('COMMIT');
                return res.json({ success: true, existing: true });
            }
            const cashier = await client.query(
                'SELECT float_balance, status FROM agent_cashiers WHERE id=$1 FOR UPDATE',
                [req.cashier.id]
            );
            if (!cashier.rows[0] || cashier.rows[0].status !== 'active') {
                await client.query('ROLLBACK');
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const occupied = await client.query(
                'SELECT id FROM cashier_bingo_bookings WHERE round=$1 AND card_id=$2',
                [round.round, cardId]
            );
            if (occupied.rows[0]) {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'That card is already booked.' });
            }
            const updatedBalance = Math.round((Number(cashier.rows[0].float_balance) + stake) * 100) / 100;
            const inserted = await client.query(
                `INSERT INTO cashier_bingo_bookings
                 (round, cashier_id, card_id, request_id, player_name, stake)
                 VALUES ($1,$2,$3,$4,$5,$6)
                 RETURNING id`,
                [round.round, req.cashier.id, cardId, requestId, playerName, stake]
            );
            await client.query(
                'UPDATE agent_cashiers SET float_balance=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2',
                [updatedBalance, req.cashier.id]
            );
            await client.query(
                `INSERT INTO cashier_bingo_ledger
                 (cashier_id, booking_id, round, entry_type, amount, balance_after, actor_name, description)
                 VALUES ($1,$2,$3,'stake',$4,$5,$6,$7)`,
                [req.cashier.id, inserted.rows[0].id, round.round, stake, updatedBalance,
                 req.cashier.username || '', `Cashier Bingo card ${cardId} stake`]
            );
            await client.query('COMMIT');
            res.status(201).json({
                success: true,
                booking: { id: inserted.rows[0].id, round: round.round, cardId, stake, playerName },
                balance: updatedBalance
            });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Bingo card booking rollback failed:', rollbackError.message);
            }
            console.error('Cashier Bingo card booking PostgreSQL error:', error.message);
            if (error.code === '23505') return res.status(409).json({ success: false, message: 'That card is already booked.' });
            res.status(500).json({ success: false, message: 'Could not book this Bingo card.' });
        } finally {
            client.release();
        }
    });

    router.delete('/bookings/:bookingId', async (req, res) => {
        const bookingId = Number(req.params.bookingId);
        if (!Number.isInteger(bookingId) || bookingId < 1) {
            return res.status(400).json({ success: false, message: 'Invalid Bingo booking number.' });
        }
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const round = await latestRound(client, true);
            if (round.phase !== 'booking') {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'Booked cards cannot be changed after the round is ready.' });
            }
            const booking = await client.query(
                'SELECT * FROM cashier_bingo_bookings WHERE id=$1 AND cashier_id=$2 AND round=$3 FOR UPDATE',
                [bookingId, req.cashier.id, round.round]
            );
            if (!booking.rows[0]) {
                await client.query('ROLLBACK');
                return res.status(404).json({ success: false, message: 'Bingo booking not found for this cashier.' });
            }
            const cashier = await client.query(
                'SELECT float_balance FROM agent_cashiers WHERE id=$1 FOR UPDATE',
                [req.cashier.id]
            );
            const refunded = Math.round((Number(cashier.rows[0]?.float_balance || 0) - Number(booking.rows[0].stake)) * 100) / 100;
            if (refunded < 0) {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'Insufficient cashier balance to refund this card stake.' });
            }
            await client.query('DELETE FROM cashier_bingo_bookings WHERE id=$1', [bookingId]);
            await client.query(
                'UPDATE agent_cashiers SET float_balance=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2',
                [refunded, req.cashier.id]
            );
            await client.query(
                `INSERT INTO cashier_bingo_ledger
                 (cashier_id, booking_id, round, entry_type, amount, balance_after, actor_name, description)
                 VALUES ($1,$2,$3,'refund',$4,$5,$6,$7)`,
                [
                    req.cashier.id, bookingId, round.round, -Number(booking.rows[0].stake),
                    refunded, req.cashier.username || '', `Refund for Bingo card ${booking.rows[0].card_id}`
                ]
            );
            await client.query('COMMIT');
            res.json({ success: true, balance: refunded });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Bingo booking removal rollback failed:', rollbackError.message);
            }
            res.status(500).json({ success: false, message: 'Could not remove this Bingo card booking.' });
        } finally {
            client.release();
        }
    });

    router.post('/round/shuffle', async (req, res) => {
        const result = await withLockedLatestRound(async (client, round) => {
            if (round.phase !== 'booking' || round.calledNumbers.length) {
                return { status: 409, message: 'Shuffle is only available before the round is ready.' };
            }
            round.ballOrder = shuffledNumbers();
            round.shuffleRevision = Number(round.shuffleRevision || 0) + 1;
            await saveRound(client, round);
            return { status: 200, message: 'The 75-ball draw has been shuffled.' };
        });
        if (result.status !== 200) return res.status(result.status).json({ success: false, message: result.message });
        res.json({ success: true, message: result.message });
    });

    router.post('/round/ready', async (req, res) => {
        const result = await withLockedLatestRound(async (client, round) => {
            if (round.phase !== 'booking') {
                return { status: 409, message: 'This round is not accepting a ready command.' };
            }
            if (!(await getBookings(client, round.round)).length) {
                return { status: 409, message: 'Book at least one card before starting.' };
            }
            round.phase = 'ready';
            await saveRound(client, round);
            return { status: 200, message: 'Round is ready. Press Play to start the draw.' };
        });
        if (result.status !== 200) return res.status(result.status).json({ success: false, message: result.message });
        res.json({ success: true, message: result.message });
    });

    router.post('/round/play', async (req, res) => {
        const result = await withLockedLatestRound(async (client, round) => {
            if (!['ready', 'paused'].includes(round.phase)) {
                return { status: 409, message: 'The round must be ready or paused before play can start.' };
            }
            const wasPaused = round.phase === 'paused';
            round.phase = 'playing';
            round.nextCallAt = Date.now() + (wasPaused && Number.isFinite(round.pausedRemainingMs)
                ? Math.max(0, round.pausedRemainingMs)
                : round.callIntervalSeconds * 1000);
            round.pausedRemainingMs = null;
            await saveRound(client, round);
            return { status: 200, message: 'Bingo draw started.' };
        });
        if (result.status !== 200) return res.status(result.status).json({ success: false, message: result.message });
        res.json({ success: true, message: result.message });
    });

    router.post('/round/pause', async (req, res) => {
        const result = await withLockedLatestRound(async (client, round) => {
            const changed = advanceCalls(round);
            if (round.phase !== 'playing') {
                if (changed) await saveRound(client, round);
                return { status: 409, message: 'Only a playing round can be paused.' };
            }
            round.pausedRemainingMs = Math.max(0, Number(round.nextCallAt) - Date.now());
            round.nextCallAt = null;
            round.phase = 'paused';
            await saveRound(client, round);
            return { status: 200, message: 'Draw paused.' };
        });
        if (result.status !== 200) return res.status(result.status).json({ success: false, message: result.message });
        res.json({ success: true, message: result.message });
    });

    router.post('/round/finish', async (req, res) => {
        const result = await withLockedLatestRound(async (client, round) => {
            if (round.phase !== 'paused') {
                return { status: 409, message: 'Pause the draw before finishing this round.' };
            }
            round.phase = 'completed';
            round.nextCallAt = null;
            round.pausedRemainingMs = null;
            round.completionReason = 'cashier-finished';
            await saveRound(client, round);
            return { status: 200, message: `Round ${round.round} finished.` };
        });
        if (result.status !== 200) return res.status(result.status).json({ success: false, message: result.message });
        res.json({ success: true, message: result.message });
    });

    router.post('/round/new', async (req, res) => {
        const result = await withLockedLatestRound(async (client, completed) => {
            if (completed.phase !== 'completed') {
                return { status: 409, message: 'Finish the current round before starting another.' };
            }
            const settings = await getSettings(client);
            const nextState = newRoundState(settings);
            const bookings = await getBookings(client, completed.round);
            nextState.preselectedCardIds = bookings.map(booking => Number(booking.cardId));
            nextState.selectionClearEnabled = nextState.preselectedCardIds.length > 0;
            const nextRound = await client.query(
                'INSERT INTO cashier_bingo_rounds (state_json) VALUES ($1) RETURNING round',
                [JSON.stringify(nextState)]
            );
            return { status: 201, round: Number(nextRound.rows[0].round) };
        });
        if (result.status !== 201) return res.status(result.status).json({ success: false, message: result.message });
        res.status(201).json({ success: true, round: result.round });
    });

    return router;
}

module.exports = {
    createCashierBingoRouter,
    ensureSchema,
    makeCard,
    cardWins,
    allocatePrizes,
    PATTERNS,
    CARD_COUNT
};
