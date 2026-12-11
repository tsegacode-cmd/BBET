const crypto = require('crypto');
const express = require('express');
const cashierGameWallet = require('./cashier-game-wallet');
const ticketExpiry = require('./unclaimed-ticket-expiry');

const ROUND_MS = 85_000;
const LEGACY_ROUND_MS = 90_000;
const BET_MS = 60_000;
const RACE_MS = 20_000;
const RESULT_MS = 5_000;
const EPOCH = Date.UTC(2026, 0, 1);
const MAX_STAKE = 1_000_000;

const GAMES = {
    dog: {
        label: 'Dog Racing',
        runners: [
            ['Bolt', 2.2], ['Rocket', 3.1], ['Shadow', 4.2],
            ['Ranger', 5.5], ['Dash', 7.5], ['Comet', 11]
        ]
    },
    horse: {
        label: 'Horse Racing',
        runners: [
            ['Thunder', 2.2], ['Midnight', 3.1], ['Wildfire', 4.2],
            ['Silver Star', 5.5], ['Red Comet', 7.5], ['Champion', 11]
        ]
    },
    car: {
        label: 'Car Racing',
        runners: [
            ['Falcon GT', 2.2], ['Viper X', 3.1], ['Storm RS', 4.2],
            ['Neon 7', 5.5], ['Apex R', 7.5], ['Velocity', 11]
        ]
    }
};

async function ensureSchema(db) {
    await ticketExpiry.ensureSchema(db);
    await db.query(`
        CREATE TABLE IF NOT EXISTS cashier_racing_rounds (
            game TEXT NOT NULL,
            round INTEGER NOT NULL,
            started_at BIGINT NOT NULL,
            server_seed TEXT NOT NULL,
            server_seed_hash TEXT NOT NULL,
            racers_json TEXT NOT NULL,
            finish_order_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (game, round)
        );
        CREATE TABLE IF NOT EXISTS cashier_racing_schedule (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            transition_at BIGINT NOT NULL,
            first_round INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS cashier_racing_tickets (
            id BIGSERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            game TEXT NOT NULL,
            round INTEGER NOT NULL,
            ticket_code TEXT NOT NULL UNIQUE,
            request_id TEXT NOT NULL,
            runner_key TEXT NOT NULL,
            runner_name TEXT NOT NULL,
            odds REAL NOT NULL,
            stake REAL NOT NULL,
            payout REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','won','lost','paid')),
            customer_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            paid_at TEXT,
            UNIQUE(cashier_id, game, request_id)
        );
        CREATE INDEX IF NOT EXISTS idx_cashier_racing_tickets
            ON cashier_racing_tickets(cashier_id, game, created_at DESC);
        CREATE TABLE IF NOT EXISTS cashier_racing_ledger (
            id BIGSERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            ticket_id BIGINT NOT NULL,
            entry_type TEXT NOT NULL CHECK(entry_type IN ('stake','payout')),
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            actor_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);
    await db.query('ALTER TABLE agent_cashiers ADD COLUMN IF NOT EXISTS float_balance REAL NOT NULL DEFAULT 0 CHECK(float_balance >= 0)');
    const scheduleResult = await db.query('SELECT transition_at, first_round FROM cashier_racing_schedule WHERE id = 1');
    const schedule = scheduleResult.rows[0];
    if (!schedule) {
        const legacyClock = roundClock(Date.now(), { roundDurationMs: LEGACY_ROUND_MS });
        await db.query(`INSERT INTO cashier_racing_schedule
            (id, transition_at, first_round) VALUES (1, $1::bigint, $2::integer) ON CONFLICT DO NOTHING`,
        [legacyClock.startedAt + BET_MS + RACE_MS + RESULT_MS, legacyClock.round + 1]);
    }
}

function roundClock(now = Date.now(), options = {}) {
    const epoch = options.epoch == null ? EPOCH : options.epoch;
    const roundDurationMs = options.roundDurationMs || ROUND_MS;
    const firstRound = options.firstRound || 1;
    const roundIndex = Math.floor((now - epoch) / roundDurationMs);
    const round = firstRound + roundIndex;
    const startedAt = epoch + roundIndex * roundDurationMs;
    const elapsed = now - startedAt;
    const phase = elapsed < BET_MS ? 'betting' : elapsed < BET_MS + RACE_MS ? 'racing' : 'result';
    const phaseEndsAt = phase === 'betting'
        ? startedAt + BET_MS
        : phase === 'racing' ? startedAt + BET_MS + RACE_MS : startedAt + BET_MS + RACE_MS + RESULT_MS;
    return { round, startedAt, now, phase, phaseEndsAt, betClosesAt: startedAt + BET_MS };
}

async function getRaceClock(db, now = Date.now()) {
    const result = await db.query('SELECT transition_at, first_round FROM cashier_racing_schedule WHERE id = 1');
    const schedule = result.rows[0];
    if (!schedule) throw new Error('Racing schedule is not initialized.');
    if (now < Number(schedule.transition_at)) {
        return roundClock(now, { roundDurationMs: LEGACY_ROUND_MS });
    }
    return roundClock(now, {
        epoch: Number(schedule.transition_at),
        firstRound: Number(schedule.first_round),
        roundDurationMs: ROUND_MS
    });
}

function seedFloat(seed, label) {
    const bytes = crypto.createHmac('sha256', seed).update(label).digest();
    return bytes.readUInt32BE(0) / 0x1_0000_0000;
}

function round2(value) {
    return Math.round(Number(value) * 100) / 100;
}

function createRacers(game) {
    return GAMES[game].runners.map(([name, odds], index) => ({
        key: `${game}-${index + 1}`,
        name,
        odds,
        lane: index + 1
    }));
}

function seededFinishOrder(game, round, seed, racers) {
    const draw = seedFloat(seed, `${game}:${round}:winner`);
    const weightTotal = racers.reduce((sum, racer) => sum + 1 / racer.odds, 0);
    let remaining = draw * weightTotal;
    const winner = racers.find(racer => {
        remaining -= 1 / racer.odds;
        return remaining < 0;
    }) || racers[racers.length - 1];
    const others = racers.filter(racer => racer.key !== winner.key);
    for (let index = others.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(seedFloat(seed, `${game}:${round}:order:${index}`) * (index + 1));
        [others[index], others[swapIndex]] = [others[swapIndex], others[index]];
    }
    return [winner, ...others];
}

async function getRound(db, game, now = Date.now()) {
    const clock = await getRaceClock(db, now);
    let result = await db.query('SELECT * FROM cashier_racing_rounds WHERE game = $1::text AND round = $2::integer',
        [game, clock.round]);
    let round = result.rows[0];
    if (!round) {
        const seed = crypto.randomBytes(32).toString('hex');
        const racers = createRacers(game);
        const order = seededFinishOrder(game, clock.round, seed, racers);
        await db.query(`INSERT INTO cashier_racing_rounds
            (game, round, started_at, server_seed, server_seed_hash, racers_json, finish_order_json)
            VALUES ($1::text, $2::integer, $3::bigint, $4::text, $5::text, $6::text, $7::text) ON CONFLICT DO NOTHING`,
            [game, clock.round, clock.startedAt, seed,
                crypto.createHash('sha256').update(seed).digest('hex'),
                JSON.stringify(racers), JSON.stringify(order.map(racer => racer.key))]);
        result = await db.query('SELECT * FROM cashier_racing_rounds WHERE game = $1::text AND round = $2::integer',
            [game, clock.round]);
        round = result.rows[0];
    }
    return { clock, round, racers: JSON.parse(round.racers_json) };
}

async function settleRound(db, game, round, finishOrder) {
    const winnerKey = finishOrder[0];
    await db.query(`UPDATE cashier_racing_tickets
        SET status = CASE WHEN runner_key = $1::text THEN 'won' ELSE 'lost' END,
            payout = CASE WHEN runner_key = $1::text THEN ROUND(stake * odds, 2) ELSE 0 END
        WHERE game = $2::text AND round = $3::integer AND status = 'open'`,
    [winnerKey, game, round]);
}

async function settleFinishedTickets(db, game, clock) {
    const result = await db.query(`SELECT DISTINCT round FROM cashier_racing_tickets
        WHERE game = $1::text AND status = 'open'`, [game]);
    for (const { round } of result.rows) {
        if (Number(round) > clock.round ||
            (Number(round) === clock.round && clock.phase !== 'result')) return;
        const storedResult = await db.query(`SELECT finish_order_json, started_at
            FROM cashier_racing_rounds
            WHERE game = $1::text AND round = $2::integer`, [game, round]);
        const stored = storedResult.rows[0];
        if (stored && clock.now >= Number(stored.started_at) + BET_MS + RACE_MS) {
            await settleRound(db, game, Number(round), JSON.parse(stored.finish_order_json));
        }
    }
}

function ticketDetails(ticket) {
    return {
        id: Number(ticket.id),
        game: ticket.game,
        round: Number(ticket.round),
        ticketCode: ticket.ticket_code,
        runner: ticket.runner_name,
        odds: Number(ticket.odds),
        stake: Number(ticket.stake),
        possibleWin: round2(Number(ticket.stake) * Number(ticket.odds)),
        payout: Number(ticket.payout),
        status: ticket.status,
        customerName: ticket.customer_name,
        createdAt: ticket.created_at,
        paidAt: ticket.paid_at
    };
}

function createCashierRacingRouter({ db, getCashierFromRequest }) {
    const schemaReady = Promise.resolve().then(async () => {
        await ensureSchema(db);
        await cashierGameWallet.ensureSchema(db);
    });
    const router = express.Router();
    router.use(express.json({ limit: '16kb' }));
    router.use((req, res, next) => {
        schemaReady.then(() => next()).catch(error => {
            console.error('Cashier racing database initialization failed:', error.message);
            if (!res.headersSent) res.status(500).json({ success: false, message: 'Cashier racing is unavailable.' });
        });
    });
    router.use(async (req, res, next) => {
        try {
            const cashier = await getCashierFromRequest(req);
            if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
            req.cashier = cashier;
            next();
        } catch (error) {
            console.error('Could not authorize cashier racing request:', error.message);
            res.status(500).json({ success: false, message: 'Could not verify cashier session.' });
        }
    });

    function validGame(value) {
        return Object.prototype.hasOwnProperty.call(GAMES, value);
    }

    router.get('/session', async (req, res) => {
        try {
            const result = await db.query(`SELECT id, full_name, username, shop_name, location, float_balance, status
                FROM agent_cashiers WHERE id = $1::bigint`, [req.cashier.id]);
            const cashier = result.rows[0];
            if (!cashier) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
            res.set('Cache-Control', 'no-store');
            return res.json({ success: true, cashier });
        } catch (error) {
            console.error('Could not load cashier racing session:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load cashier account.' });
        }
    });

    router.get('/:game/round', async (req, res) => {
        const { game } = req.params;
        if (!validGame(game)) return res.status(404).json({ success: false, message: 'Unknown racing game.' });
        try {
            const { clock, round, racers } = await getRound(db, game);
            await settleFinishedTickets(db, game, clock);
            const finishOrder = JSON.parse(round.finish_order_json);
            const response = {
                success: true,
                game,
                gameLabel: GAMES[game].label,
                round: clock.round,
                phase: clock.phase,
                now: clock.now,
                startedAt: clock.startedAt,
                betClosesAt: clock.betClosesAt,
                phaseEndsAt: clock.phaseEndsAt,
                resultCommitment: round.server_seed_hash,
                racers,
                finishOrder: clock.phase === 'betting' ? null : finishOrder,
                winner: clock.phase === 'result' ? finishOrder[0] : null,
                serverSeed: clock.phase === 'result' ? round.server_seed : null
            };
            res.set('Cache-Control', 'no-store');
            res.json(response);
        } catch (error) {
            console.error('Could not load cashier racing round:', error.message);
            res.status(500).json({ success: false, message: 'Could not load the racing round.' });
        }
    });

    router.post('/:game/tickets', async (req, res) => {
        const { game } = req.params;
        if (!validGame(game)) return res.status(404).json({ success: false, message: 'Unknown racing game.' });
        const requestId = typeof req.body.requestId === 'string' ? req.body.requestId.trim() : '';
        const runnerKey = typeof req.body.runnerKey === 'string' ? req.body.runnerKey : '';
        const stake = Number(req.body.stake);
        const customerName = typeof req.body.customerName === 'string'
            ? req.body.customerName.trim().slice(0, 60) : '';
        if (!/^[\w-]{8,80}$/.test(requestId)) {
            return res.status(400).json({ success: false, message: 'Refresh and submit again; the ticket request is invalid.' });
        }
        if (!Number.isFinite(stake) || stake <= 0 || stake > MAX_STAKE ||
            Math.round(stake * 100) !== stake * 100) {
            return res.status(400).json({ success: false, message: `Enter a stake from 0.01 to ${MAX_STAKE.toLocaleString()} ETB.` });
        }
        const client = await db.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const currentResult = await client.query(`SELECT id, status, float_balance FROM agent_cashiers
                WHERE id = $1::bigint FOR UPDATE`, [req.cashier.id]);
            const current = currentResult.rows[0];
            if (!current || current.status !== 'active') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const existingResult = await client.query(`SELECT * FROM cashier_racing_tickets
                WHERE cashier_id = $1::bigint AND game = $2::text AND request_id = $3::text`,
            [req.cashier.id, game, requestId]);
            const existing = existingResult.rows[0];
            if (existing) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.json({
                    success: true,
                    ticket: ticketDetails(existing),
                    floatBalance: Number(current.float_balance),
                    existing: true
                });
            }
            const { clock, round, racers } = await getRound(client, game);
            if (clock.phase !== 'betting') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'Betting is closed. Wait for the next race.' });
            }
            const runner = racers.find(item => item.key === runnerKey);
            if (!runner) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(400).json({ success: false, message: 'Select a valid runner for this race.' });
            }
            const packageCharge = await cashierGameWallet.deductPackageStake(client, {
                cashierId: req.cashier.id,
                gameKey: `${game}-racing`,
                amount: stake,
                actorName: req.cashier.username,
                description: `${GAMES[game].label} ticket stake · round ${clock.round}`
            });
            if (packageCharge.error) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(packageCharge.status).json({ success: false, message: packageCharge.error });
            }
            const ticketCode = `${game.toUpperCase()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
            const inserted = await client.query(`INSERT INTO cashier_racing_tickets
                (cashier_id, game, round, ticket_code, request_id, runner_key, runner_name,
                 odds, stake, customer_name)
                VALUES ($1::bigint, $2::text, $3::integer, $4::text, $5::text, $6::text,
                        $7::text, $8::double precision, $9::double precision, $10::text)
                RETURNING id`,
            [req.cashier.id, game, clock.round, ticketCode, requestId, runner.key,
                runner.name, runner.odds, stake, customerName]);
            const ticketId = inserted.rows[0].id;
            const balanceAfter = round2(Number(current.float_balance) + stake);
            await client.query(`UPDATE agent_cashiers SET float_balance = $1::double precision,
                updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`, [balanceAfter, req.cashier.id]);
            await client.query(`INSERT INTO cashier_racing_ledger
                (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name)
                VALUES ($1::bigint, $2::bigint, 'stake', $3::double precision,
                        $4::double precision, $5::text)`,
            [req.cashier.id, ticketId, stake, balanceAfter, req.cashier.username || '']);
            const ticketResult = await client.query('SELECT * FROM cashier_racing_tickets WHERE id = $1::bigint',
                [ticketId]);
            await client.query('COMMIT');
            transactionStarted = false;
            const result = { ticket: ticketResult.rows[0], balance: balanceAfter, existing: false };
            if (result.error) {
                return res.status(result.status).json({ success: false, message: result.error });
            }
            return res.status(201).json({
                success: true,
                ticket: ticketDetails(result.ticket),
                floatBalance: result.balance,
                existing: result.existing
            });
        } catch (error) {
            if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier racing ticket rollback failed:', rollbackError.message));
            console.error('Could not book cashier racing ticket:', error.message);
            return res.status(500).json({ success: false, message: 'Could not book the racing ticket.' });
        } finally {
            client.release();
        }
    });

    router.get('/:game/tickets', async (req, res) => {
        const { game } = req.params;
        if (!validGame(game)) return res.status(404).json({ success: false, message: 'Unknown racing game.' });
        try {
            const clock = await getRaceClock(db);
            await settleFinishedTickets(db, game, clock);
            const result = await db.query(`SELECT * FROM cashier_racing_tickets
                WHERE cashier_id = $1::bigint AND game = $2::text ORDER BY id DESC LIMIT 50`,
            [req.cashier.id, game]);
            res.set('Cache-Control', 'no-store');
            return res.json({ success: true, tickets: result.rows.map(ticketDetails) });
        } catch (error) {
            console.error('Could not load cashier racing tickets:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load racing tickets.' });
        }
    });

    router.get('/:game/tickets/:ticketCode', async (req, res) => {
        const { game, ticketCode } = req.params;
        if (!validGame(game)) return res.status(404).json({ success: false, message: 'Unknown racing game.' });
        try {
            const result = await db.query(`SELECT * FROM cashier_racing_tickets
                WHERE cashier_id = $1::bigint AND game = $2::text AND ticket_code = $3::text`,
            [req.cashier.id, game, ticketCode]);
            const ticket = result.rows[0];
            if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found.' });
            const clock = await getRaceClock(db);
            await settleFinishedTickets(db, game, clock);
            const refreshed = await db.query('SELECT * FROM cashier_racing_tickets WHERE id = $1::bigint', [ticket.id]);
            res.set('Cache-Control', 'no-store');
            return res.json({ success: true, ticket: ticketDetails(refreshed.rows[0]) });
        } catch (error) {
            console.error('Could not load cashier racing ticket:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load the racing ticket.' });
        }
    });

    router.post('/:game/tickets/:ticketCode/payout', async (req, res) => {
        const { game, ticketCode } = req.params;
        if (!validGame(game)) return res.status(404).json({ success: false, message: 'Unknown racing game.' });
        const client = await db.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const ticketResult = await client.query(`SELECT * FROM cashier_racing_tickets
                WHERE cashier_id = $1::bigint AND game = $2::text AND ticket_code = $3::text FOR UPDATE`,
            [req.cashier.id, game, ticketCode]);
            const ticket = ticketResult.rows[0];
            if (!ticket) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(404).json({ success: false, message: 'Ticket not found.' });
            }
            const clock = await getRaceClock(client);
            await settleFinishedTickets(client, game, clock);
            const refreshedResult = await client.query('SELECT * FROM cashier_racing_tickets WHERE id = $1::bigint',
                [ticket.id]);
            const refreshedTicket = refreshedResult.rows[0];
            if (refreshedTicket.status === 'paid') {
                const cashierResult = await client.query('SELECT float_balance FROM agent_cashiers WHERE id = $1::bigint',
                    [req.cashier.id]);
                await client.query('COMMIT');
                transactionStarted = false;
                return res.json({
                    success: true,
                    alreadyPaid: true,
                    ticket: ticketDetails(refreshedTicket),
                    floatBalance: Number(cashierResult.rows[0].float_balance)
                });
            }
            if (refreshedTicket.status === 'open') {
                await client.query('COMMIT');
                transactionStarted = false;
                const message = clock.round <= Number(refreshedTicket.round) && clock.phase !== 'result'
                    ? 'This ticket is waiting for its race result.'
                    : 'This ticket result is not available yet.';
                return res.status(409).json({ success: false, message });
            }
            if (refreshedTicket.status !== 'won') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'This ticket did not win.' });
            }
            const gameKey = game === 'dog' ? 'dog-racing' : game === 'horse' ? 'horse-racing' : 'car-racing';
            const redemptionDeadline = await ticketExpiry.getDeadline(
                client, gameKey, req.cashier.id, refreshedTicket.ticket_code, refreshedTicket.round
            );
            if (ticketExpiry.isExpired(redemptionDeadline)) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(410).json({
                    success: false,
                    message: `This ticket expired on ${redemptionDeadline} and can no longer be paid.`
                });
            }
            const cashierResult = await client.query(`SELECT float_balance, status FROM agent_cashiers
                WHERE id = $1::bigint FOR UPDATE`, [req.cashier.id]);
            const cashier = cashierResult.rows[0];
            if (!cashier || cashier.status !== 'active') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const payout = round2(refreshedTicket.payout);
            const balanceBefore = round2(cashier.float_balance);
            if (balanceBefore < payout) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'The cashier float does not have enough balance to pay this ticket.' });
            }
            const balanceAfter = round2(balanceBefore - payout);
            const paidResult = await client.query(`UPDATE cashier_racing_tickets
                SET status = 'paid', paid_at = CURRENT_TIMESTAMP
                WHERE id = $1::bigint AND status = 'won' RETURNING *`, [ticket.id]);
            if (!paidResult.rowCount) throw new Error('Ticket was already paid or its result changed');
            await client.query(`UPDATE agent_cashiers SET float_balance = $1::double precision,
                updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`, [balanceAfter, req.cashier.id]);
            await client.query(`INSERT INTO cashier_racing_ledger
                (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name)
                VALUES ($1::bigint, $2::bigint, 'payout', $3::double precision,
                        $4::double precision, $5::text)`,
            [req.cashier.id, ticket.id, payout, balanceAfter, req.cashier.username || '']);
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({
                success: true,
                alreadyPaid: false,
                ticket: ticketDetails(paidResult.rows[0]),
                floatBalance: balanceAfter
            });
        } catch (error) {
            if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Cashier racing payout rollback failed:', rollbackError.message));
            console.error('Could not pay cashier racing ticket:', error.message);
            return res.status(500).json({ success: false, message: 'Could not pay the racing ticket.' });
        } finally {
            client.release();
        }
    });

    return router;
}

module.exports = { createCashierRacingRouter, ensureSchema, GAMES, getRaceClock, roundClock };
