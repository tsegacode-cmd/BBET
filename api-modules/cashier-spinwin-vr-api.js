const crypto = require('crypto');
const express = require('express');
const spinWin = require('./spinwin-vr-api');
const cashierGameWallet = require('./cashier-game-wallet');

const ROUND_START_DELAY_MS = 18_000;

function round2(value) {
    return Math.round(Number(value) * 100) / 100;
}

async function tableColumns(db, tableName) {
    const result = await db.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
    );
    return new Set(result.rows.map(row => row.column_name));
}

async function addColumnIfMissing(db, tableName, columnName, definition) {
    const columns = await tableColumns(db, tableName);
    if (!columns.has(columnName)) {
        await db.query(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${columnName} ${definition}`);
    }
}

async function ensureSchema(db) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS cashier_spinwin_vr_rounds (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            starts_at TIMESTAMPTZ NOT NULL,
            closes_at TIMESTAMPTZ NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('open', 'settling', 'settled')),
            server_seed TEXT,
            server_seed_hash TEXT,
            client_seed TEXT,
            nonce INTEGER,
            winning_number INTEGER,
            settled_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_spinwin_vr_tickets (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            round_id BIGINT,
            ticket_code TEXT NOT NULL UNIQUE,
            request_id TEXT NOT NULL,
            customer_name TEXT NOT NULL DEFAULT '',
            queue_json TEXT NOT NULL,
            stake REAL NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('spinning', 'won', 'lost', 'paid')),
            server_seed TEXT NOT NULL,
            server_seed_hash TEXT NOT NULL,
            client_seed TEXT NOT NULL,
            nonce INTEGER NOT NULL,
            winning_number INTEGER,
            results_json TEXT,
            payout REAL NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            spun_at TIMESTAMPTZ,
            paid_at TIMESTAMPTZ,
            UNIQUE(cashier_id, request_id)
        );
        CREATE TABLE IF NOT EXISTS cashier_spinwin_vr_ledger (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            ticket_id BIGINT NOT NULL REFERENCES cashier_spinwin_vr_tickets(id),
            entry_type TEXT NOT NULL CHECK(entry_type IN ('stake', 'payout')),
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            actor_name TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await addColumnIfMissing(db, 'cashier_spinwin_vr_tickets', 'round_id', 'INTEGER');
    await addColumnIfMissing(db, 'cashier_spinwin_vr_rounds', 'server_seed', 'TEXT');
    await addColumnIfMissing(db, 'cashier_spinwin_vr_rounds', 'server_seed_hash', 'TEXT');
    await addColumnIfMissing(db, 'cashier_spinwin_vr_rounds', 'client_seed', 'TEXT');
    await addColumnIfMissing(db, 'cashier_spinwin_vr_rounds', 'nonce', 'INTEGER');
    await addColumnIfMissing(db, 'cashier_spinwin_vr_rounds', 'winning_number', 'INTEGER');

    await db.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_cashier_spinwin_vr_open_round
        ON cashier_spinwin_vr_rounds(cashier_id) WHERE status = 'open';
        CREATE INDEX IF NOT EXISTS idx_cashier_spinwin_vr_round_deadline
        ON cashier_spinwin_vr_rounds(closes_at) WHERE status = 'open';
        CREATE INDEX IF NOT EXISTS idx_cashier_spinwin_vr_tickets
        ON cashier_spinwin_vr_tickets(cashier_id, id DESC);
        CREATE INDEX IF NOT EXISTS idx_cashier_spinwin_vr_round_tickets
        ON cashier_spinwin_vr_tickets(cashier_id, round_id, id);
    `);
}

function parseStrictQueue(body) {
    const raw = Array.isArray(body?.bets) && body.bets.length
        ? body.bets
        : [{ betType: body?.betType, betValue: body?.betValue, stake: body?.stake }];
    for (const entry of raw) {
        if (!entry || !/^\d+(?:\.\d{1,2})?$/.test(String(entry.stake))) {
            return { error: 'Each bet must have a valid stake with up to two decimal places.' };
        }
        if (entry.betType === 'straight' &&
            !/^(?:0|[1-9]\d*)$/.test(String(entry.betValue))) {
            return { error: 'Choose a whole number from 0 to 36 for a straight bet.' };
        }
    }
    return spinWin.PARSE_BET_QUEUE(body, { maxQueue: null });
}

function queueOf(ticket) {
    try {
        const queue = JSON.parse(ticket.queue_json);
        return Array.isArray(queue) ? queue : [];
    } catch (error) {
        throw new Error(`Ticket ${ticket.ticket_code} has invalid stored bet data.`);
    }
}

function possibleTicketWin(queue) {
    if (!queue.length || !queue.every(bet =>
        Number.isFinite(Number(bet.houseEdge)) && Number.isFinite(Number(bet.maxPayout)))) {
        return null;
    }
    const houseEdge = Number(queue[0].houseEdge);
    const maxPayout = Number(queue[0].maxPayout);
    let maximum = 0;
    for (let winningNumber = 0; winningNumber <= 36; winningNumber += 1) {
        const results = queue.map(bet =>
            spinWin.CALCULATE_BET_RESULT(bet, winningNumber, houseEdge));
        const payouts = spinWin.CAP_PAYOUTS(results.map(result => result.payout), maxPayout);
        maximum = Math.max(maximum, payouts.reduce((sum, payout) => sum + payout, 0));
    }
    return round2(maximum);
}

function ticketDetails(ticket) {
    const settled = ticket.status !== 'spinning';
    const queue = queueOf(ticket);
    let results = [];
    if (settled && ticket.results_json) {
        results = JSON.parse(ticket.results_json);
    }
    return {
        id: Number(ticket.id),
        roundId: Number(ticket.id),
        bettingRoundId: ticket.round_id == null ? null : Number(ticket.round_id),
        ticketCode: ticket.ticket_code,
        customerName: ticket.customer_name,
        stake: Number(ticket.stake),
        possibleWin: possibleTicketWin(queue),
        status: ticket.status,
        outcome: !settled ? null : ticket.payout > 0 ? 'won' : 'lost',
        winningNumber: settled ? Number(ticket.winning_number) : null,
        payout: Number(ticket.payout),
        createdAt: ticket.created_at,
        spunAt: ticket.spun_at,
        paidAt: ticket.paid_at,
        serverSeedHash: ticket.server_seed_hash,
        serverSeed: settled ? ticket.server_seed : null,
        clientSeed: ticket.client_seed,
        nonce: Number(ticket.nonce),
        bets: queue.map((bet, index) => ({
            betType: bet.betType,
            betValue: bet.betType === 'straight' ? bet.betValue : null,
            label: spinWin.BET_LABEL(bet.betType, bet.betValue),
            stake: Number(bet.stake),
            odds: spinWin.BET_ODDS_LABEL(bet.betType),
            won: settled ? Boolean(results[index]?.won) : null,
            payout: settled ? Number(results[index]?.payout) || 0 : null
        }))
    };
}

async function makeTicketCode(db) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = `SW-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        const result = await db.query(
            'SELECT 1 FROM cashier_spinwin_vr_tickets WHERE ticket_code = $1',
            [code]
        );
        if (!result.rows[0]) return code;
    }
    throw new Error('Could not generate a unique Spin Win ticket number.');
}

function createCashierSpinWinVrRouter({ db, getCashierFromRequest }) {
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
            res.status(500).json({ success: false, message: 'Could not verify cashier session.' });
        }
    });

    async function cashierSpinIntervalSeconds(database = db) {
        const result = await database.query(
            `SELECT timer_duration_seconds FROM game_control
             WHERE game_name = 'spinwin-virtual-cashier'`
        );
        const configured = Number(result.rows[0]?.timer_duration_seconds);
        return Number.isInteger(configured) && configured >= 5 && configured <= 3600 ? configured : 60;
    }

    async function loadOwnedTicket(ticketCode, cashierId) {
        const result = await db.query(
            `SELECT * FROM cashier_spinwin_vr_tickets
             WHERE ticket_code = $1 AND cashier_id = $2`,
            [ticketCode, cashierId]
        );
        return result.rows[0];
    }

    async function createOpenRound(database, cashierId, startTime = Date.now()) {
        const startsAt = new Date(startTime).toISOString();
        const interval = await cashierSpinIntervalSeconds(database);
        const closesAt = new Date(startTime + interval * 1000).toISOString();
        const serverSeed = crypto.randomBytes(32).toString('hex');
        const clientSeed = spinWin.CLEAN_CLIENT_SEED(`cashier-round-${crypto.randomBytes(8).toString('hex')}`);
        const nonce = crypto.randomInt(0, 2147483647);
        const result = await database.query(
            `INSERT INTO cashier_spinwin_vr_rounds
             (cashier_id, starts_at, closes_at, status, server_seed, server_seed_hash,
              client_seed, nonce, created_at)
             VALUES ($1,$2,$3,'open',$4,$5,$6,$7,$8)
             ON CONFLICT (cashier_id) WHERE status = 'open' DO NOTHING
             RETURNING *`,
            [
                cashierId, startsAt, closesAt, serverSeed,
                spinWin.HASH_SEED(serverSeed), clientSeed, nonce, startsAt
            ]
        );
        if (result.rows[0]) return result.rows[0];
        const existing = await database.query(
            `SELECT * FROM cashier_spinwin_vr_rounds
             WHERE cashier_id = $1 AND status = 'open'
             ORDER BY id DESC LIMIT 1`,
            [cashierId]
        );
        if (!existing.rows[0]) throw new Error('Could not create or load the cashier Spin Win round.');
        return existing.rows[0];
    }

    async function settleTicketRecord(database, ticket, spunAt, winningNumber) {
        if (!Number.isInteger(winningNumber)) {
            winningNumber = spinWin.WINNING_NUMBER_FROM_SEEDS(
                ticket.server_seed, ticket.client_seed, ticket.nonce
            );
        }
        const queue = queueOf(ticket);
        const rawResults = queue.map(bet =>
            spinWin.CALCULATE_BET_RESULT(bet, winningNumber, Number(bet.houseEdge) || 0)
        );
        const payouts = spinWin.CAP_PAYOUTS(
            rawResults.map(result => result.payout),
            Number(queue[0]?.maxPayout) || 0
        );
        const results = rawResults.map((item, index) => ({ ...item, payout: payouts[index] }));
        const payout = round2(results.reduce((sum, item) => sum + item.payout, 0));
        const update = await database.query(
            `UPDATE cashier_spinwin_vr_tickets
             SET status=$1, winning_number=$2, results_json=$3, payout=$4, spun_at=$5
             WHERE id=$6 AND status='spinning'`,
            [payout > 0 ? 'won' : 'lost', winningNumber, JSON.stringify(results), payout, spunAt, ticket.id]
        );
        if (update.rowCount !== 1) throw new Error('Cashier Spin Win ticket changed during settlement.');
        const result = await database.query('SELECT * FROM cashier_spinwin_vr_tickets WHERE id=$1', [ticket.id]);
        return result.rows[0];
    }

    async function advanceRound(cashierId) {
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            let roundResult = await client.query(
                `SELECT * FROM cashier_spinwin_vr_rounds
                 WHERE cashier_id=$1 AND status='open'
                 ORDER BY id DESC LIMIT 1 FOR UPDATE`,
                [cashierId]
            );
            let round = roundResult.rows[0];
            if (!round) round = await createOpenRound(client, cashierId);

            let completedRoundDetails = null;
            if (Date.parse(round.closes_at) <= Date.now()) {
                const settledAt = new Date().toISOString();
                if (!round.server_seed) {
                    const serverSeed = crypto.randomBytes(32).toString('hex');
                    const clientSeed = spinWin.CLEAN_CLIENT_SEED(`cashier-round-${crypto.randomBytes(8).toString('hex')}`);
                    const nonce = crypto.randomInt(0, 2147483647);
                    await client.query(
                        `UPDATE cashier_spinwin_vr_rounds
                         SET server_seed=$1, server_seed_hash=$2, client_seed=$3, nonce=$4
                         WHERE id=$5`,
                        [serverSeed, spinWin.HASH_SEED(serverSeed), clientSeed, nonce, round.id]
                    );
                    round.server_seed = serverSeed;
                    round.server_seed_hash = spinWin.HASH_SEED(serverSeed);
                    round.client_seed = clientSeed;
                    round.nonce = nonce;
                }
                const winningNumber = spinWin.WINNING_NUMBER_FROM_SEEDS(
                    round.server_seed, round.client_seed, round.nonce
                );
                await client.query(
                    `UPDATE cashier_spinwin_vr_rounds SET status='settling'
                     WHERE id=$1 AND status='open'`,
                    [round.id]
                );
                const tickets = await client.query(
                    `SELECT * FROM cashier_spinwin_vr_tickets
                     WHERE cashier_id=$1 AND round_id=$2 AND status='spinning'
                     ORDER BY id FOR UPDATE`,
                    [cashierId, round.id]
                );
                for (const ticket of tickets.rows) {
                    await settleTicketRecord(client, ticket, settledAt, winningNumber);
                }
                await client.query(
                    `UPDATE cashier_spinwin_vr_rounds
                     SET status='settled', settled_at=$1, winning_number=$2
                     WHERE id=$3`,
                    [settledAt, winningNumber, round.id]
                );
                const details = await client.query(
                    `SELECT id, winning_number, server_seed, server_seed_hash, settled_at
                     FROM cashier_spinwin_vr_rounds WHERE id=$1`,
                    [round.id]
                );
                completedRoundDetails = details.rows[0];
                round = await createOpenRound(client, cashierId, Date.parse(settledAt) + ROUND_START_DELAY_MS);
            }
            await client.query('COMMIT');

            if (!completedRoundDetails) {
                const completed = await db.query(
                    `SELECT id FROM cashier_spinwin_vr_rounds
                     WHERE cashier_id=$1 AND status='settled'
                     ORDER BY id DESC LIMIT 1`,
                    [cashierId]
                );
                if (completed.rows[0]) {
                    const details = await db.query(
                        `SELECT id, winning_number, server_seed, server_seed_hash, settled_at
                         FROM cashier_spinwin_vr_rounds WHERE id=$1`,
                        [completed.rows[0].id]
                    );
                    completedRoundDetails = details.rows[0];
                }
            }
            const settledTickets = completedRoundDetails
                ? (await db.query(
                    `SELECT * FROM cashier_spinwin_vr_tickets
                     WHERE cashier_id=$1 AND round_id=$2 AND status IN ('won','lost','paid')
                     ORDER BY id`,
                    [cashierId, completedRoundDetails.id]
                )).rows.map(ticketDetails)
                : [];
            const now = Date.now();
            return {
                round: {
                    id: Number(round.id),
                    startsAt: round.starts_at,
                    closesAt: round.closes_at,
                    status: Date.parse(round.starts_at) > now ? 'spinning' : 'open',
                    remainingMs: Math.max(0, Date.parse(round.closes_at) - now),
                    serverSeedHash: round.server_seed_hash
                },
                lastCompletedRoundId: completedRoundDetails ? Number(completedRoundDetails.id) : null,
                lastCompletedRound: completedRoundDetails ? {
                    id: Number(completedRoundDetails.id),
                    winningNumber: Number(completedRoundDetails.winning_number),
                    serverSeed: completedRoundDetails.server_seed,
                    serverSeedHash: completedRoundDetails.server_seed_hash,
                    settledAt: completedRoundDetails.settled_at
                } : null,
                settledTickets
            };
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Spin Win round rollback failed:', rollbackError.message);
            }
            throw error;
        } finally {
            client.release();
        }
    }

    router.get('/session', async (req, res) => {
        const cashier = await db.query(
            `SELECT id, full_name, username, shop_name, location, float_balance, status
             FROM agent_cashiers WHERE id=$1 AND status='active'`,
            [req.cashier.id]
        );
        if (!cashier.rows[0]) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
        res.json({ success: true, cashier: cashier.rows[0] });
    });

    router.get('/tickets', async (req, res) => {
        const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
        const requestedOffset = Number(req.query.offset);
        const offset = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0;
        const total = await db.query(
            'SELECT COUNT(*)::int AS total FROM cashier_spinwin_vr_tickets WHERE cashier_id=$1',
            [req.cashier.id]
        );
        const tickets = await db.query(
            `SELECT * FROM cashier_spinwin_vr_tickets
             WHERE cashier_id=$1 ORDER BY id DESC LIMIT $2 OFFSET $3`,
            [req.cashier.id, limit, offset]
        );
        res.json({
            success: true,
            tickets: tickets.rows.map(ticketDetails),
            total: Number(total.rows[0].total)
        });
    });

    router.get('/round', async (req, res) => {
        res.json({ success: true, ...(await advanceRound(req.cashier.id)) });
    });

    router.get('/tickets/check/:ticketCode', async (req, res) => {
        const code = String(req.params.ticketCode || '').trim().toUpperCase();
        if (!/^SW-[A-F0-9]{12}$/.test(code)) {
            return res.status(400).json({ success: false, message: 'Enter a valid Spin Win ticket number.' });
        }
        const ticket = await loadOwnedTicket(code, req.cashier.id);
        if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found for this cashier.' });
        res.json({ success: true, ticket: ticketDetails(ticket) });
    });

    router.post('/tickets', async (req, res) => {
        const body = req.body || {};
        const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
        const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
        if (!/^[a-zA-Z0-9._:-]{8,100}$/.test(requestId) || customerName.length > 80) {
            return res.status(400).json({ success: false, message: 'Enter a valid request ID and customer name.' });
        }
        const parsed = parseStrictQueue(body);
        if (parsed.error) return res.status(400).json({ success: false, message: parsed.error });
        const queue = parsed.queue;
        const totalStake = round2(queue.reduce((total, bet) => total + bet.stake, 0));
        if (!Number.isSafeInteger(Math.round(totalStake * 100)) || totalStake <= 0) {
            return res.status(400).json({ success: false, message: 'Enter a valid total stake.' });
        }
        await advanceRound(req.cashier.id);
        const client = await db.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const cashier = await client.query(
                'SELECT float_balance, status FROM agent_cashiers WHERE id=$1 FOR UPDATE',
                [req.cashier.id]
            );
            if (!cashier.rows[0] || cashier.rows[0].status !== 'active') {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const existing = await client.query(
                `SELECT * FROM cashier_spinwin_vr_tickets
                 WHERE cashier_id=$1 AND request_id=$2`,
                [req.cashier.id, requestId]
            );
            if (existing.rows[0]) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(200).json({
                    success: true,
                    existing: true,
                    ticket: ticketDetails(existing.rows[0])
                });
            }
            const roundResult = await client.query(
                `SELECT * FROM cashier_spinwin_vr_rounds
                 WHERE cashier_id=$1 AND status='open'
                 ORDER BY id DESC LIMIT 1 FOR UPDATE`,
                [req.cashier.id]
            );
            const round = roundResult.rows[0];
            const now = Date.now();
            if (!round || Date.parse(round.starts_at) > now || Date.parse(round.closes_at) <= now) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'Betting is closed for this round. Wait for the next round.' });
            }
            const ticketCode = await makeTicketCode(client);
            const createdAt = new Date().toISOString();
            const inserted = await client.query(
                `INSERT INTO cashier_spinwin_vr_tickets
                 (cashier_id, round_id, ticket_code, request_id, customer_name, queue_json, stake,
                  status, server_seed, server_seed_hash, client_seed, nonce, created_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,'spinning',$8,$9,$10,$11,$12)
                 RETURNING *`,
                [
                    req.cashier.id, round.id, ticketCode, requestId, customerName,
                    JSON.stringify(queue), totalStake, round.server_seed,
                    round.server_seed_hash, round.client_seed, round.nonce, createdAt
                ]
            );
            const balanceAfter = round2(Number(cashier.rows[0].float_balance) + totalStake);
            await client.query(
                'UPDATE agent_cashiers SET float_balance=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2',
                [balanceAfter, req.cashier.id]
            );
            await client.query(
                `INSERT INTO cashier_spinwin_vr_ledger
                 (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name, created_at)
                 VALUES ($1,$2,'stake',$3,$4,$5,$6)`,
                [req.cashier.id, inserted.rows[0].id, totalStake, balanceAfter,
                 req.cashier.username || '', createdAt]
            );
            await client.query('COMMIT');
            transactionStarted = false;
            res.status(201).json({
                success: true,
                ticket: ticketDetails(inserted.rows[0]),
                floatBalance: balanceAfter,
                round: Number(round.id)
            });
        } catch (error) {
            if (transactionStarted) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Cashier Spin Win ticket rollback failed:', rollbackError.message);
                }
            }
            console.error('Cashier Spin Win ticket PostgreSQL error:', error.message);
            if (error.code === '23505') return res.status(409).json({ success: false, message: 'Ticket request was already used.' });
            res.status(500).json({ success: false, message: 'Could not create the Spin Win ticket.' });
        } finally {
            client.release();
        }
    });

    router.post('/tickets/:ticketCode/payout', async (req, res) => {
        const code = String(req.params.ticketCode || '').trim().toUpperCase();
        if (!/^SW-[A-F0-9]{12}$/.test(code)) {
            return res.status(400).json({ success: false, message: 'Enter a valid Spin Win ticket number.' });
        }
        const client = await db.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const ticketResult = await client.query(
                `SELECT * FROM cashier_spinwin_vr_tickets
                 WHERE ticket_code=$1 AND cashier_id=$2 FOR UPDATE`,
                [code, req.cashier.id]
            );
            const ticket = ticketResult.rows[0];
            if (!ticket) {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(404).json({ success: false, message: 'Ticket not found for this cashier.' });
            }
            if (ticket.status === 'paid') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.json({ success: true, alreadyPaid: true, ticket: ticketDetails(ticket) });
            }
            if (ticket.status !== 'won') {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'Only a winning, unpaid ticket can be paid.' });
            }
            const cashier = await client.query(
                'SELECT float_balance, status FROM agent_cashiers WHERE id=$1 FOR UPDATE',
                [req.cashier.id]
            );
            if (!cashier.rows[0] || cashier.rows[0].status !== 'active') {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const payout = round2(Number(ticket.payout));
            const balanceBefore = round2(Number(cashier.rows[0].float_balance));
            if (balanceBefore < payout) {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'The cashier float does not have enough balance to pay this ticket.' });
            }
            const balanceAfter = round2(balanceBefore - payout);
            const paidAt = new Date().toISOString();
            const paid = await client.query(
                `UPDATE cashier_spinwin_vr_tickets SET status='paid', paid_at=$1
                 WHERE id=$2 AND status='won'`,
                [paidAt, ticket.id]
            );
            if (paid.rowCount !== 1) throw new Error('Ticket was already paid or its result changed.');
            await client.query(
                'UPDATE agent_cashiers SET float_balance=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2',
                [balanceAfter, req.cashier.id]
            );
            await client.query(
                `INSERT INTO cashier_spinwin_vr_ledger
                 (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name, created_at)
                 VALUES ($1,$2,'payout',$3,$4,$5,$6)`,
                [req.cashier.id, ticket.id, payout, balanceAfter, req.cashier.username || '', paidAt]
            );
            const updated = await client.query(
                'SELECT * FROM cashier_spinwin_vr_tickets WHERE id=$1',
                [ticket.id]
            );
            await client.query('COMMIT');
            transactionStarted = false;
            res.json({
                success: true,
                alreadyPaid: false,
                floatBalance: balanceAfter,
                ticket: ticketDetails(updated.rows[0])
            });
        } catch (error) {
            if (transactionStarted) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Cashier Spin Win payout rollback failed:', rollbackError.message);
                }
            }
            console.error('Cashier Spin Win payout PostgreSQL error:', error.message);
            res.status(500).json({ success: false, message: 'Could not pay this Spin Win ticket.' });
        } finally {
            client.release();
        }
    });

    return router;
}

module.exports = {
    createCashierSpinWinVrRouter,
    ensureSchema,
    ticketDetails,
    round2
};
