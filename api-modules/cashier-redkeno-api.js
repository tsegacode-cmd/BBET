const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const getSiteBrandName = require('./site-brand-name');
const cashierGameWallet = require('./cashier-game-wallet');

const MAX_STAKE = 1_000_000;
const MAX_ALLOCATION = 1_000_000_000;
const DRAW_COUNT = 20;
const NUMBER_POOL = 80;
const CASHIER_ROUND_OFFSET = 1_000_000_000;
const TICKET_VALIDITY_DAYS = 14;
const TICKET_VALIDITY_MS = TICKET_VALIDITY_DAYS * 24 * 60 * 60 * 1000;

function toPostgresSql(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${++index}`);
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
        CREATE TABLE IF NOT EXISTS agent_cashiers (
            id SERIAL PRIMARY KEY,
            owner_user_id BIGINT,
            full_name TEXT NOT NULL,
            username TEXT NOT NULL UNIQUE,
            phone TEXT NOT NULL DEFAULT '',
            password_hash TEXT NOT NULL,
            float_balance REAL NOT NULL DEFAULT 0,
            red_keno_balance REAL NOT NULL DEFAULT 0,
            shop_name TEXT NOT NULL,
            location TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_bets (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            client_request_id TEXT NOT NULL,
            round INTEGER NOT NULL,
            interval_seconds INTEGER NOT NULL,
            spot INTEGER NOT NULL,
            picks_json TEXT NOT NULL,
            stake REAL NOT NULL,
            rtp REAL NOT NULL,
            status TEXT NOT NULL DEFAULT 'open',
            payout REAL NOT NULL DEFAULT 0,
            hits_json TEXT,
            ticket_code TEXT,
            paper_id BIGINT,
            potential_win REAL NOT NULL DEFAULT 0,
            slip_number INTEGER NOT NULL DEFAULT 1,
            redeemed_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            settled_at TIMESTAMPTZ
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_papers (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            paper_code TEXT NOT NULL UNIQUE,
            round INTEGER NOT NULL,
            interval_seconds INTEGER NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_ledger (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            entry_type TEXT NOT NULL,
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            bet_id BIGINT,
            actor_role TEXT NOT NULL,
            actor_id TEXT NOT NULL DEFAULT '',
            actor_name TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_state (
            cashier_id BIGINT PRIMARY KEY,
            state_json TEXT NOT NULL,
            saved_at BIGINT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_redemptions (
            id SERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            bet_id BIGINT NOT NULL UNIQUE,
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            actor_id TEXT NOT NULL DEFAULT '',
            actor_name TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_red_keno_clock (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            started_at BIGINT NOT NULL
        );
        INSERT INTO cashier_red_keno_clock (id, started_at)
        VALUES (1, ${Date.now()})
        ON CONFLICT (id) DO NOTHING;
        CREATE TABLE IF NOT EXISTS red_keno_draws (
            round INTEGER NOT NULL,
            interval_seconds INTEGER NOT NULL,
            numbers TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (round, interval_seconds)
        );
        CREATE TABLE IF NOT EXISTS red_keno_round_completions (
            round INTEGER NOT NULL,
            interval_seconds INTEGER NOT NULL,
            completed_at BIGINT NOT NULL,
            PRIMARY KEY (round, interval_seconds)
        );
        CREATE TABLE IF NOT EXISTS game_control (
            game_name TEXT PRIMARY KEY,
            enabled BOOLEAN DEFAULT TRUE,
            visible BOOLEAN DEFAULT TRUE,
            health_status TEXT DEFAULT 'healthy',
            bonus_budget REAL DEFAULT 0,
            timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await addColumnIfMissing(db, 'agent_cashiers', 'red_keno_balance', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'paper_id', 'INTEGER');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'ticket_code', 'TEXT');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'potential_win', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'slip_number', 'INTEGER NOT NULL DEFAULT 1');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'redeemed_at', 'TIMESTAMPTZ');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'expires_at', 'TIMESTAMPTZ');
    await addColumnIfMissing(db, 'cashier_red_keno_bets', 'settled_at', 'TIMESTAMPTZ');

    await db.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_cashier_red_keno_request
        ON cashier_red_keno_bets(cashier_id, client_request_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_cashier_red_keno_ticket_code
        ON cashier_red_keno_bets(ticket_code) WHERE ticket_code IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_cashier_red_keno_bets_paper
        ON cashier_red_keno_bets(paper_id, id);
        CREATE INDEX IF NOT EXISTS idx_cashier_red_keno_ledger
        ON cashier_red_keno_ledger(cashier_id, created_at DESC, id DESC);
    `);

    const ungrouped = await db.query(`
        SELECT id, cashier_id, round, interval_seconds, ticket_code, created_at
        FROM cashier_red_keno_bets
        WHERE paper_id IS NULL
        ORDER BY id
    `);
    for (const bet of ungrouped.rows) {
        const code = bet.ticket_code || await generateTicketCode(db);
        const paper = await db.query(
            `INSERT INTO cashier_red_keno_papers
             (cashier_id, paper_code, round, interval_seconds, created_at)
             VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (paper_code) DO UPDATE SET paper_code = EXCLUDED.paper_code
             RETURNING id`,
            [bet.cashier_id, code, bet.round, bet.interval_seconds, bet.created_at]
        );
        await db.query('UPDATE cashier_red_keno_bets SET paper_id = $1 WHERE id = $2', [paper.rows[0].id, bet.id]);
    }
}

function validAmount(value, maximum) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > maximum ||
        Math.abs(Math.round(amount * 100) - amount * 100) > 0.000001) return null;
    return Math.round(amount * 100) / 100;
}

function combination(n, r) {
    if (r < 0 || r > n) return 0;
    r = Math.min(r, n - r);
    let value = 1;
    for (let i = 1; i <= r; i++) value = value * (n - r + i) / i;
    return value;
}

function payoutFor(stake, spot, hitCount, rtp) {
    const baseMultiplier = spot === 1 && hitCount === 1 ? 8 : (hitCount === spot ? 1 : 0);
    if (!baseMultiplier) return 0;
    const probability = combination(DRAW_COUNT, spot) *
        combination(NUMBER_POOL - DRAW_COUNT, spot - hitCount) /
        combination(NUMBER_POOL, spot);
    if (!(probability > 0)) return 0;
    return Math.round(stake * (rtp / 100) / probability * 100) / 100;
}

function randomDraw() {
    const pool = Array.from({ length: NUMBER_POOL }, (_, index) => index + 1);
    for (let index = pool.length - 1; index > 0; index -= 1) {
        const swapIndex = crypto.randomInt(index + 1);
        [pool[index], pool[swapIndex]] = [pool[swapIndex], pool[index]];
    }
    return pool.slice(0, DRAW_COUNT);
}

async function generateTicketCode(db) {
    for (let attempt = 0; attempt < 10; attempt++) {
        let code = String(crypto.randomInt(1, 10));
        for (let index = 1; index < 19; index++) code += String(crypto.randomInt(0, 10));
        const result = await db.query(
            `SELECT 1 FROM cashier_red_keno_bets WHERE ticket_code = $1
             UNION ALL
             SELECT 1 FROM cashier_red_keno_papers WHERE paper_code = $1
             LIMIT 1`,
            [code]
        );
        if (!result.rows.length) return code;
    }
    throw new Error('Could not generate a unique Red Keno ticket code');
}

async function generatePaperCode(db) {
    for (let attempt = 0; attempt < 10; attempt++) {
        let code = String(crypto.randomInt(1, 10));
        for (let index = 1; index < 19; index++) code += String(crypto.randomInt(0, 10));
        const result = await db.query(
            `SELECT 1 FROM cashier_red_keno_papers WHERE paper_code = $1
             UNION ALL
             SELECT 1 FROM cashier_red_keno_bets WHERE ticket_code = $1
             LIMIT 1`,
            [code]
        );
        if (!result.rows.length) return code;
    }
    throw new Error('Could not generate a unique Red Keno paper code');
}

async function allocateFunds(db, { cashierId, amount, actorRole, actorId, actorName, reason }) {
    await ensureSchema(db);
    const client = await db.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const cashierResult = await client.query(
            'SELECT id, red_keno_balance, status FROM agent_cashiers WHERE id = $1 FOR UPDATE',
            [cashierId]
        );
        const cashier = cashierResult.rows[0];
        if (!cashier) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return { error: 'Cashier account not found', status: 404 };
        }
        if (cashier.status !== 'active') {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return { error: 'Funds can only be allocated to an active cashier', status: 409 };
        }
        const balance = Math.round(((Number(cashier.red_keno_balance) || 0) + amount) * 100) / 100;
        await client.query(
            'UPDATE agent_cashiers SET red_keno_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [balance, cashierId]
        );
        await client.query(
            `INSERT INTO cashier_red_keno_ledger
             (cashier_id, entry_type, amount, balance_after, actor_role, actor_id, actor_name, description)
             VALUES ($1,'allocation',$2,$3,$4,$5,$6,$7)`,
            [cashierId, amount, balance, actorRole, String(actorId || ''), actorName || '', reason]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        return { balance };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Red Keno allocation rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function settleBetRecord(db, betId, cashierId, transactionClient = null) {
    const ownsClient = !transactionClient;
    if (ownsClient) await ensureSchema(db);
    const client = transactionClient || await db.connect();
    let transactionStarted = false;
    const rollback = async () => {
        if (!ownsClient || !transactionStarted) return;
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Cashier Red Keno settlement rollback failed:', rollbackError.message);
        }
        transactionStarted = false;
    };
    try {
        if (ownsClient) {
            await client.query('BEGIN');
            transactionStarted = true;
        }
        const betResult = await client.query(
            'SELECT * FROM cashier_red_keno_bets WHERE id = $1 AND cashier_id = $2 FOR UPDATE',
            [betId, cashierId]
        );
        const bet = betResult.rows[0];
        if (!bet) {
            await rollback();
            return { error: 'Red Keno bet not found.', status: 404 };
        }
        if (bet.status !== 'open') {
            const cashier = await client.query('SELECT red_keno_balance FROM agent_cashiers WHERE id = $1', [cashierId]);
            if (ownsClient) {
                await client.query('COMMIT');
                transactionStarted = false;
            }
            return {
                settled: true,
                hits: JSON.parse(bet.hits_json || '[]'),
                payout: Number(bet.payout),
                ticketCode: bet.ticket_code,
                potentialWin: Number(bet.potential_win),
                slipNumber: Number(bet.slip_number),
                status: bet.status,
                redeemedAt: bet.redeemed_at,
                expiresAt: bet.expires_at,
                balance: Number(cashier.rows[0]?.red_keno_balance || 0)
            };
        }
        const drawResult = await client.query(
            'SELECT numbers FROM red_keno_draws WHERE round = $1 AND interval_seconds = $2',
            [bet.round, bet.interval_seconds]
        );
        if (!drawResult.rows[0]) {
            await rollback();
            return { error: 'This Red Keno draw is not ready to settle.', status: 409 };
        }
        const drawn = JSON.parse(drawResult.rows[0].numbers);
        const picks = JSON.parse(bet.picks_json);
        const hits = picks.filter(number => drawn.includes(number));
        const payout = payoutFor(Number(bet.stake), Number(bet.spot), hits.length, Number(bet.rtp));
        const settledAt = new Date();
        const expiresAt = new Date(settledAt.getTime() + TICKET_VALIDITY_MS).toISOString();
        const cashierResult = await client.query(
            'SELECT red_keno_balance FROM agent_cashiers WHERE id = $1 FOR UPDATE',
            [cashierId]
        );
        if (!cashierResult.rows[0]) {
            await rollback();
            return { error: 'Cashier account not found.', status: 404 };
        }
        const balanceBefore = Number(cashierResult.rows[0].red_keno_balance) || 0;
        const balanceAfter = Math.round((balanceBefore + payout) * 100) / 100;
        if (payout > 0) {
            await client.query(
                'UPDATE agent_cashiers SET red_keno_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [balanceAfter, cashierId]
            );
            await client.query(
                `INSERT INTO cashier_red_keno_ledger
                 (cashier_id, entry_type, amount, balance_after, bet_id, actor_role, actor_id, actor_name, description)
                 VALUES ($1,'payout',$2,$3,$4,'system',$5,'system',$6)`,
                [cashierId, payout, balanceAfter, betId, String(cashierId), `Red Keno payout · draw ${bet.round}`]
            );
        }
        await client.query(
            `UPDATE cashier_red_keno_bets
             SET status = $1, payout = $2, hits_json = $3, settled_at = $4, expires_at = $5
             WHERE id = $6 AND cashier_id = $7 AND status = 'open'`,
            [payout > 0 ? 'won' : 'lost', payout, JSON.stringify(hits), settledAt.toISOString(), expiresAt, betId, cashierId]
        );
        if (ownsClient) {
            await client.query('COMMIT');
            transactionStarted = false;
        }
        return {
            settled: true,
            hits,
            payout,
            ticketCode: bet.ticket_code,
            potentialWin: Number(bet.potential_win),
            slipNumber: Number(bet.slip_number),
            status: payout > 0 ? 'won' : 'lost',
            redeemedAt: null,
            expiresAt,
            balance: balanceAfter
        };
    } catch (error) {
        await rollback();
        throw error;
    } finally {
        if (ownsClient) client.release();
    }
}

function createCashierRedKenoRouter({ db, getCashierFromRequest }) {
    const router = express.Router();
    router.use(express.json({ limit: '256kb' }));
    const schemaReady = ensureSchema(db);

    router.get('/tickets/check/:ticketCode', async (req, res) => {
        const ticketCode = String(req.params.ticketCode || '');
        if (!/^[0-9]{19}$/.test(ticketCode)) {
            return res.status(400).json({ success: false, message: 'Enter a valid 19-digit ticket number.' });
        }
        const paper = await db.query(
            `SELECT id, paper_code, round, created_at, cashier_id
             FROM cashier_red_keno_papers WHERE paper_code = $1`,
            [ticketCode]
        );
        const tickets = paper.rows[0]
            ? await db.query(
                `SELECT b.*, c.full_name, c.username, c.shop_name, c.location
                 FROM cashier_red_keno_bets b
                 JOIN agent_cashiers c ON c.id = b.cashier_id
                 WHERE b.paper_id = $1 ORDER BY b.slip_number, b.id`,
                [paper.rows[0].id]
            )
            : await db.query(
                `SELECT b.*, c.full_name, c.username, c.shop_name, c.location
                 FROM cashier_red_keno_bets b
                 JOIN agent_cashiers c ON c.id = b.cashier_id
                 WHERE b.ticket_code = $1`,
                [ticketCode]
            );
        if (!tickets.rows.length) return res.status(404).json({ success: false, message: 'Ticket not found.' });
        const totalStake = tickets.rows.reduce((sum, bet) => sum + Number(bet.stake), 0);
        const totalPayout = tickets.rows.reduce((sum, bet) => sum + Number(bet.payout), 0);
        res.json({
            success: true,
            ticket: {
                gameName: 'Red Keno',
                brandName: getSiteBrandName(),
                ticketCode: paper.rows[0]?.paper_code || tickets.rows[0].ticket_code,
                round: Number(tickets.rows[0].round),
                status: tickets.rows.some(bet => bet.status === 'open') ? 'open' : totalPayout > 0 ? 'won' : 'lost',
                stake: totalStake,
                payout: totalPayout,
                slips: tickets.rows.map(bet => ({
                    slipNumber: Number(bet.slip_number),
                    spot: Number(bet.spot),
                    picks: JSON.parse(bet.picks_json),
                    stake: Number(bet.stake),
                    payout: Number(bet.payout),
                    potentialWin: Number(bet.potential_win),
                    hits: JSON.parse(bet.hits_json || '[]'),
                    status: bet.status
                })),
                cashierName: tickets.rows[0].full_name || tickets.rows[0].username || 'Cashier'
            }
        });
    });

    router.get('/tickets/qr/:ticketCode', async (req, res) => {
        const ticketCode = String(req.params.ticketCode || '');
        if (!/^[0-9]{19}$/.test(ticketCode)) {
            return res.status(400).json({ success: false, message: 'Enter a valid 19-digit ticket number.' });
        }
        if (req.query.preview !== '1') {
            const exists = await db.query(
                `SELECT 1 FROM cashier_red_keno_papers WHERE paper_code = $1
                 UNION ALL SELECT 1 FROM cashier_red_keno_bets WHERE ticket_code = $1 LIMIT 1`,
                [ticketCode]
            );
            if (!exists.rows[0]) return res.status(404).json({ success: false, message: 'Ticket not found.' });
        }
        const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
        const checkUrl = new URL('/red-keno/ticket-check.html', baseUrl);
        checkUrl.searchParams.set('code', ticketCode);
        const svg = await QRCode.toString(checkUrl.toString(), {
            type: 'svg',
            errorCorrectionLevel: 'M',
            margin: 1,
            width: 160
        });
        res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'image/svg+xml; charset=utf-8' }).send(svg);
    });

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

    async function scheduleSettings(database = db) {
        const clockResult = await database.query('SELECT started_at FROM cashier_red_keno_clock WHERE id = 1');
        if (!clockResult.rows[0]) throw new Error('Cashier Red Keno draw clock is unavailable');
        const timerResult = await database.query(
            `SELECT timer_duration_seconds FROM game_control WHERE game_name = 'red-keno-cashier'`
        );
        const controlResult = await database.query(
            `SELECT enabled FROM game_control WHERE game_name = 'red-keno'`
        );
        const configured = Number(timerResult.rows[0]?.timer_duration_seconds);
        const interval = Number.isInteger(configured) && configured >= 31 && configured <= 3600 ? configured : 60;
        const startedAt = Number(clockResult.rows[0].started_at);
        const localRound = Math.floor(Math.max(0, Date.now() - startedAt) / (interval * 1000));
        return {
            interval,
            startedAt,
            round: localRound > 0 ? CASHIER_ROUND_OFFSET + localRound : 0,
            nextRound: CASHIER_ROUND_OFFSET + localRound + 1,
            enabled: !controlResult.rows[0] || controlResult.rows[0].enabled === true
        };
    }

    async function currentRtp(cashierId, database = db) {
        const row = await database.query(
            `SELECT rtp, minimum_rtp, standard_rtp, high_rtp
             FROM game_rtp_settings WHERE game_name = 'red-keno'`
        );
        const settings = row.rows[0];
        if (settings) {
            const rtp = Number(settings.rtp);
            if (Number.isFinite(rtp) && rtp >= 1 && rtp <= 100) return rtp;
        }
        const cashierSetting = await database.query(
            `SELECT target_rtp FROM cashier_game_wallets
             WHERE cashier_id = $1 AND game_key = 'red-keno'`,
            [cashierId]
        );
        if (cashierSetting.rows[0]) {
            const rtp = Number(cashierSetting.rows[0].target_rtp);
            if (Number.isFinite(rtp) && rtp >= 1 && rtp <= 100) return rtp;
        }
        return 95;
    }

    let advanceServerRoundsInFlight = false;
    async function advanceServerRounds() {
        if (advanceServerRoundsInFlight) return;
        advanceServerRoundsInFlight = true;
        let client;
        let transactionStarted = false;
        try {
            await schemaReady;
            client = await db.connect();
            await client.query('BEGIN');
            transactionStarted = true;
            const clock = await client.query('SELECT started_at FROM cashier_red_keno_clock WHERE id = 1');
            if (!clock.rows[0]) throw new Error('Cashier Red Keno draw clock is unavailable');
            const timer = await client.query(
                `SELECT timer_duration_seconds FROM game_control WHERE game_name = 'red-keno-cashier'`
            );
            const configured = Number(timer.rows[0]?.timer_duration_seconds);
            const interval = Number.isInteger(configured) && configured >= 31 && configured <= 3600 ? configured : 60;
            const startedAt = Number(clock.rows[0].started_at);
            const intervalMs = interval * 1000;
            const now = Date.now();
            const localRound = Math.floor(Math.max(0, now - startedAt) / intervalMs);
            if (localRound < 1) {
                await client.query('COMMIT');
                transactionStarted = false;
                return;
            }
            const round = CASHIER_ROUND_OFFSET + localRound;
            const rounds = await client.query(
                `SELECT DISTINCT round, interval_seconds
                 FROM cashier_red_keno_bets
                 WHERE status = 'open' AND round <= $1`,
                [round]
            );
            const map = new Map(rounds.rows.map(item => [`${item.round}:${item.interval_seconds}`, item]));
            map.set(`${round}:${interval}`, { round, interval_seconds: interval });
            for (const item of map.values()) {
                const existing = await client.query(
                    'SELECT 1 FROM red_keno_draws WHERE round = $1 AND interval_seconds = $2',
                    [item.round, item.interval_seconds]
                );
                if (!existing.rows[0]) {
                    await client.query(
                        `INSERT INTO red_keno_draws (round, interval_seconds, numbers)
                         VALUES ($1,$2,$3)
                         ON CONFLICT (round, interval_seconds) DO NOTHING`,
                        [item.round, item.interval_seconds, JSON.stringify(randomDraw())]
                    );
                }
                const openBets = await client.query(
                    `SELECT id, cashier_id FROM cashier_red_keno_bets
                     WHERE round = $1 AND interval_seconds = $2 AND status = 'open'`,
                    [item.round, item.interval_seconds]
                );
                for (const bet of openBets.rows) {
                    const settled = await settleBetRecord(db, Number(bet.id), Number(bet.cashier_id), client);
                    if (settled.error) throw new Error(settled.error);
                }
            }
            await client.query('COMMIT');
            transactionStarted = false;
        } catch (error) {
            if (client && transactionStarted) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Cashier Red Keno round rollback failed:', rollbackError.message);
                }
            }
            throw error;
        } finally {
            if (client) client.release();
            advanceServerRoundsInFlight = false;
        }
    }

    const timer = setInterval(() => {
        advanceServerRounds().catch(error => {
            console.error('Could not automatically advance cashier Red Keno rounds:', error.message);
        });
    }, 1000);
    timer.unref();

    router.get('/session', async (req, res) => {
        await schemaReady;
        const result = await db.query(
            `SELECT id, full_name, username, shop_name, location, red_keno_balance, status
             FROM agent_cashiers WHERE id = $1`,
            [req.cashier.id]
        );
        if (!result.rows[0]) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
        res.json({ success: true, cashier: result.rows[0] });
    });

    router.get('/draws/:drawId', async (req, res) => {
        await schemaReady;
        const drawId = Number(req.params.drawId);
        if (!Number.isSafeInteger(drawId) || drawId < 1) {
            return res.status(400).json({ success: false, message: 'Enter a valid Red Keno draw ID.' });
        }
        try {
            const draw = await db.query(
                `SELECT round, numbers, interval_seconds FROM red_keno_draws
                 WHERE round = $1 ORDER BY created_at DESC LIMIT 1`,
                [drawId]
            );
            if (!draw.rows[0]) return res.status(404).json({ success: false, message: 'This Red Keno draw has not been recorded yet.' });
            const tickets = await db.query(
                `SELECT b.id, b.round, b.spot, b.picks_json, b.stake, b.payout,
                        b.potential_win, b.hits_json, b.status, b.ticket_code,
                        p.paper_code, b.slip_number, c.full_name, c.username
                 FROM cashier_red_keno_bets b
                 LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
                 JOIN agent_cashiers c ON c.id = b.cashier_id
                 WHERE b.round = $1 AND b.cashier_id = $2
                 ORDER BY b.slip_number, b.id`,
                [drawId, req.cashier.id]
            );
            const normalized = tickets.rows.map(bet => ({
                betId: Number(bet.id),
                round: Number(bet.round),
                slipNumber: Number(bet.slip_number),
                cashierName: bet.full_name || bet.username || 'Cashier',
                ticketCode: bet.paper_code || bet.ticket_code,
                picks: JSON.parse(bet.picks_json || '[]'),
                stake: Number(bet.stake),
                payout: Number(bet.payout),
                potentialWin: Number(bet.potential_win),
                hits: JSON.parse(bet.hits_json || '[]'),
                status: bet.status === 'open' ? 'pending' : Number(bet.payout) > 0 ? 'won' : 'lost'
            }));
            res.json({
                success: true,
                drawId,
                numbers: JSON.parse(draw.rows[0].numbers),
                interval: Number(draw.rows[0].interval_seconds),
                tickets: normalized
            });
        } catch (error) {
            res.status(500).json({ success: false, message: 'Could not load the Red Keno draw result.' });
        }
    });

    router.get('/state', async (req, res) => {
        await schemaReady;
        const saved = await db.query(
            'SELECT state_json, saved_at FROM cashier_red_keno_state WHERE cashier_id = $1',
            [req.cashier.id]
        );
        const openBets = await db.query(
            `SELECT b.*, p.paper_code
             FROM cashier_red_keno_bets b
             LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
             WHERE b.cashier_id = $1 AND b.status = 'open'
             ORDER BY b.id`,
            [req.cashier.id]
        );
        res.json({
            success: true,
            state: saved.rows[0] ? JSON.parse(saved.rows[0].state_json) : null,
            savedAt: saved.rows[0] ? Number(saved.rows[0].saved_at) : null,
            pendingBets: openBets.rows.map(bet => ({
                betId: bet.id,
                round: Number(bet.round),
                interval: Number(bet.interval_seconds),
                spot: Number(bet.spot),
                picks: JSON.parse(bet.picks_json),
                stake: Number(bet.stake),
                rtp: Number(bet.rtp),
                ticketCode: bet.paper_code || bet.ticket_code,
                potentialWin: Number(bet.potential_win),
                slipNumber: Number(bet.slip_number),
                createdAt: bet.created_at,
                expiresAt: bet.expires_at
            }))
        });
    });

    router.post('/state', async (req, res) => {
        await schemaReady;
        const state = req.body?.state;
        if (!state || typeof state !== 'object' || Array.isArray(state)) {
            return res.status(400).json({ success: false, message: 'A valid game state is required.' });
        }
        const serialized = JSON.stringify(state);
        if (serialized.length > 200_000) {
            return res.status(413).json({ success: false, message: 'Red Keno game state is too large.' });
        }
        const savedAt = Date.now();
        await db.query(
            `INSERT INTO cashier_red_keno_state (cashier_id, state_json, saved_at)
             VALUES ($1,$2,$3)
             ON CONFLICT (cashier_id) DO UPDATE SET
                state_json = EXCLUDED.state_json,
                saved_at = EXCLUDED.saved_at,
                updated_at = CURRENT_TIMESTAMP`,
            [req.cashier.id, serialized, savedAt]
        );
        res.json({ success: true, savedAt });
    });

    router.post('/bets', async (req, res) => {
        await schemaReady;
        const body = req.body || {};
        const stake = validAmount(body.stake, MAX_STAKE);
        const spot = Number(body.spot);
        const round = Number(body.round);
        const interval = Number(body.interval);
        const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
        const picks = body.picks;
        if (stake === null || !Number.isInteger(spot) || spot < 1 || spot > 10 ||
            !Number.isInteger(round) || round < 1 || !Number.isInteger(interval) ||
            !Array.isArray(picks) || picks.length !== spot ||
            picks.some(number => !Number.isInteger(number) || number < 1 || number > NUMBER_POOL) ||
            new Set(picks).size !== picks.length || !/^[a-zA-Z0-9._:-]{8,100}$/.test(requestId)) {
            return res.status(400).json({ success: false, message: 'Enter valid bet details.' });
        }
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const existing = await client.query(
                `SELECT b.*, p.paper_code
                 FROM cashier_red_keno_bets b
                 LEFT JOIN cashier_red_keno_papers p ON p.id = b.paper_id
                 WHERE b.cashier_id = $1 AND b.client_request_id = $2`,
                [req.cashier.id, requestId]
            );
            if (existing.rows[0]) {
                await client.query('COMMIT');
                return res.json({ success: true, betId: existing.rows[0].id, repeated: true });
            }
            const schedule = await scheduleSettings(client);
            if (!schedule.enabled) throw Object.assign(new Error('Red Keno is currently disabled.'), { status: 409 });
            if (interval !== schedule.interval || round !== schedule.nextRound) {
                throw Object.assign(new Error('The next Red Keno draw has changed.'), { status: 409 });
            }
            const drawExists = await client.query(
                'SELECT 1 FROM red_keno_draws WHERE round = $1 AND interval_seconds = $2',
                [round, interval]
            );
            if (drawExists.rows[0]) throw Object.assign(new Error('This draw has already started.'), { status: 409 });
            const rtp = await currentRtp(req.cashier.id, client);
            const potentialWin = payoutFor(stake, spot, spot, rtp);
            const ticketCode = await generateTicketCode(client);
            const cashier = await client.query(
                'SELECT red_keno_balance, status FROM agent_cashiers WHERE id = $1 FOR UPDATE',
                [req.cashier.id]
            );
            if (!cashier.rows[0] || cashier.rows[0].status !== 'active') {
                throw Object.assign(new Error('Cashier account is not active.'), { status: 403 });
            }
            const paperCode = await generatePaperCode(client);
            const paper = await client.query(
                `INSERT INTO cashier_red_keno_papers
                 (cashier_id, paper_code, round, interval_seconds)
                 VALUES ($1,$2,$3,$4)
                 RETURNING id, paper_code`,
                [req.cashier.id, paperCode, round, interval]
            );
            const balanceBefore = Number(cashier.rows[0].red_keno_balance) || 0;
            const balanceAfter = Math.round((balanceBefore + stake) * 100) / 100;
            await client.query(
                'UPDATE agent_cashiers SET red_keno_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [balanceAfter, req.cashier.id]
            );
            const inserted = await client.query(
                `INSERT INTO cashier_red_keno_bets
                 (cashier_id, client_request_id, round, interval_seconds, spot, picks_json, stake, rtp,
                  paper_id, ticket_code, potential_win, slip_number, expires_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL)
                 RETURNING *`,
                [
                    req.cashier.id, requestId, round, interval, spot,
                    JSON.stringify(picks.slice().sort((a, b) => a - b)),
                    stake, rtp, paper.rows[0].id, ticketCode, potentialWin,
                    1
                ]
            );
            await client.query(
                `INSERT INTO cashier_red_keno_ledger
                 (cashier_id, entry_type, amount, balance_after, bet_id, actor_role, actor_id, actor_name, description)
                 VALUES ($1,'stake',$2,$3,$4,'cashier',$5,$6,$7)`,
                [
                    req.cashier.id, stake, balanceAfter, inserted.rows[0].id,
                    String(req.cashier.id), req.cashier.username || '',
                    `Red Keno cash collected · draw ${round} · spot ${spot}`
                ]
            );
            await client.query('COMMIT');
            res.status(201).json({
                success: true,
                betId: inserted.rows[0].id,
                round,
                interval,
                spot,
                picks,
                stake,
                rtp,
                ticketCode: paper.rows[0].paper_code,
                paperCode: paper.rows[0].paper_code,
                potentialWin,
                balance: balanceAfter
            });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Red Keno bet rollback failed:', rollbackError.message);
            }
            res.status(error.status || 500).json({
                success: false,
                message: error.status ? error.message : 'Could not place Red Keno bet.'
            });
        } finally {
            client.release();
        }
    });

    router.post('/bets/:id/settle', async (req, res) => {
        const betId = Number(req.params.id);
        if (!Number.isSafeInteger(betId) || betId < 1) {
            return res.status(400).json({ success: false, message: 'Invalid Red Keno bet ID.' });
        }
        try {
            const result = await settleBetRecord(db, betId, req.cashier.id);
            if (result.error) return res.status(result.status).json({ success: false, message: result.error });
            res.json({ success: true, ...result });
        } catch (error) {
            res.status(500).json({ success: false, message: 'Could not settle Red Keno bet.' });
        }
    });

    router.post('/tickets/redeem', async (req, res) => {
        await schemaReady;
        const ticketCode = typeof req.body?.ticketCode === 'string' ? req.body.ticketCode.trim() : '';
        if (!/^[0-9]{19}$/.test(ticketCode)) {
            return res.status(400).json({ success: false, message: 'Enter or scan a valid 19-digit ticket code.' });
        }
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            const paper = await client.query(
                'SELECT id FROM cashier_red_keno_papers WHERE cashier_id = $1 AND paper_code = $2 FOR UPDATE',
                [req.cashier.id, ticketCode]
            );
            const bets = paper.rows[0]
                ? await client.query(
                    `SELECT id, status, payout, round, ticket_code, redeemed_at, expires_at
                     FROM cashier_red_keno_bets
                     WHERE cashier_id = $1 AND paper_id = $2
                     ORDER BY slip_number, id FOR UPDATE`,
                    [req.cashier.id, paper.rows[0].id]
                )
                : await client.query(
                    `SELECT id, status, payout, round, ticket_code, redeemed_at, expires_at
                     FROM cashier_red_keno_bets
                     WHERE cashier_id = $1 AND ticket_code = $2 FOR UPDATE`,
                    [req.cashier.id, ticketCode]
                );
            if (!bets.rows.length) {
                await client.query('ROLLBACK');
                return res.status(404).json({ success: false, message: 'Ticket not found for this cashier.' });
            }
            if (bets.rows.some(bet => bet.status === 'open')) {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'This ticket is still pending its draw.' });
            }
            const unredeemedBets = bets.rows.filter(bet => !bet.redeemed_at);
            const cashier = await client.query(
                'SELECT red_keno_balance, status FROM agent_cashiers WHERE id = $1 FOR UPDATE',
                [req.cashier.id]
            );
            if (!cashier.rows[0] || cashier.rows[0].status !== 'active') {
                await client.query('ROLLBACK');
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            if (!unredeemedBets.length) {
                await client.query('COMMIT');
                return res.json({
                    success: true,
                    ticketCode,
                    alreadyRedeemed: true,
                    status: bets.rows.some(bet => Number(bet.payout) > 0) ? 'won' : 'lost',
                    prize: Math.round(bets.rows.reduce((sum, bet) => sum + Number(bet.payout), 0) * 100) / 100,
                    balance: Number(cashier.rows[0].red_keno_balance) || 0
                });
            }
            const prize = Math.round(unredeemedBets.reduce((sum, bet) => sum + Number(bet.payout), 0) * 100) / 100;
            let balanceAfter = Number(cashier.rows[0].red_keno_balance) || 0;
            if (balanceAfter < prize) {
                await client.query('ROLLBACK');
                return res.status(409).json({ success: false, message: 'Insufficient Red Keno balance to redeem this prize.' });
            }
            for (const bet of unredeemedBets) {
                const betPrize = Math.round(Number(bet.payout) * 100) / 100;
                balanceAfter = Math.round((balanceAfter - betPrize) * 100) / 100;
                await client.query(
                    `INSERT INTO cashier_red_keno_redemptions
                     (cashier_id, bet_id, amount, balance_after, actor_id, actor_name)
                     VALUES ($1,$2,$3,$4,$5,$6)
                     ON CONFLICT (bet_id) DO NOTHING`,
                    [req.cashier.id, bet.id, betPrize, balanceAfter, String(req.cashier.id), req.cashier.username || '']
                );
                await client.query(
                    'UPDATE cashier_red_keno_bets SET redeemed_at = CURRENT_TIMESTAMP WHERE id = $1 AND redeemed_at IS NULL',
                    [bet.id]
                );
            }
            await client.query(
                'UPDATE agent_cashiers SET red_keno_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [balanceAfter, req.cashier.id]
            );
            await client.query('COMMIT');
            res.json({ success: true, ticketCode, alreadyRedeemed: false, status: prize > 0 ? 'won' : 'lost', prize, balance: balanceAfter });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Cashier Red Keno redemption rollback failed:', rollbackError.message);
            }
            res.status(500).json({ success: false, message: 'Could not redeem Red Keno ticket.' });
        } finally {
            client.release();
        }
    });

    router.get('/tickets/check/:ticketCode', async (req, res) => {
        const ticketCode = String(req.params.ticketCode || '');
        if (!/^[0-9]{19}$/.test(ticketCode)) {
            return res.status(400).json({ success: false, message: 'Enter a valid 19-digit ticket number.' });
        }
        const paper = await db.query(
            `SELECT id, paper_code, round, created_at, cashier_id
             FROM cashier_red_keno_papers WHERE paper_code = $1`,
            [ticketCode]
        );
        let tickets;
        if (paper.rows[0]) {
            tickets = await db.query(
                `SELECT b.*, c.full_name, c.username, c.shop_name, c.location
                 FROM cashier_red_keno_bets b
                 JOIN agent_cashiers c ON c.id = b.cashier_id
                 WHERE b.paper_id = $1
                 ORDER BY b.slip_number, b.id`,
                [paper.rows[0].id]
            );
        } else {
            tickets = await db.query(
                `SELECT b.*, c.full_name, c.username, c.shop_name, c.location
                 FROM cashier_red_keno_bets b
                 JOIN agent_cashiers c ON c.id = b.cashier_id
                 WHERE b.ticket_code = $1`,
                [ticketCode]
            );
        }
        if (!tickets.rows.length) return res.status(404).json({ success: false, message: 'Ticket not found.' });
        const totalStake = tickets.rows.reduce((sum, bet) => sum + Number(bet.stake), 0);
        const totalPayout = tickets.rows.reduce((sum, bet) => sum + Number(bet.payout), 0);
        res.json({
            success: true,
            ticket: {
                gameName: 'Red Keno',
                brandName: getSiteBrandName(),
                ticketCode: paper.rows[0]?.paper_code || tickets.rows[0].ticket_code,
                round: Number(tickets.rows[0].round),
                status: tickets.rows.some(bet => bet.status === 'open') ? 'open' : totalPayout > 0 ? 'won' : 'lost',
                stake: totalStake,
                payout: totalPayout,
                cashierName: tickets.rows[0].full_name || tickets.rows[0].username || 'Cashier',
                slips: tickets.rows.map(bet => ({
                    slipNumber: Number(bet.slip_number),
                    spot: Number(bet.spot),
                    picks: JSON.parse(bet.picks_json),
                    stake: Number(bet.stake),
                    payout: Number(bet.payout),
                    potentialWin: Number(bet.potential_win),
                    hits: JSON.parse(bet.hits_json || '[]'),
                    status: bet.status
                }))
            }
        });
    });

    router.get('/tickets/qr/:ticketCode', async (req, res) => {
        const ticketCode = String(req.params.ticketCode || '');
        if (!/^[0-9]{19}$/.test(ticketCode)) {
            return res.status(400).json({ success: false, message: 'Enter a valid 19-digit ticket number.' });
        }
        if (req.query.preview !== '1') {
            const exists = await db.query(
                `SELECT 1 FROM cashier_red_keno_papers WHERE paper_code = $1
                 UNION ALL
                 SELECT 1 FROM cashier_red_keno_bets WHERE ticket_code = $1
                 LIMIT 1`,
                [ticketCode]
            );
            if (!exists.rows[0]) return res.status(404).json({ success: false, message: 'Ticket not found.' });
        }
        const baseUrl = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
        const checkUrl = new URL('/red-keno/ticket-check.html', baseUrl);
        checkUrl.searchParams.set('code', ticketCode);
        const svg = await QRCode.toString(checkUrl.toString(), {
            type: 'svg',
            errorCorrectionLevel: 'M',
            margin: 1,
            width: 160
        });
        res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'image/svg+xml; charset=utf-8' }).send(svg);
    });

    return router;
}

module.exports = {
    createCashierRedKenoRouter,
    ensureSchema,
    allocateFunds,
    validAmount,
    MAX_ALLOCATION
};
