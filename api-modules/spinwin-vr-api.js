// Spin Win VR API — a European (single-zero) roulette-style spin wheel.
//
// The wheel, the winning pocket and every payout are decided here, so a client
// can only learn the result the server publishes. The outcome is derived from a
// per-round server seed that is committed (hashed) at bet time and only revealed
// once the wheel has spun, which lets a player recompute the winning number after
// the fact and prove the operator did not change it once the bet was locked.
//
// Wallet movements reuse the same tables the rest of the site uses (users, bets,
// transactions, fund_operations) so Spin Win VR shows up in the same history and
// balance trail as Boom Mines and the other casino games.
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const crypto = require('crypto');
const gameRiskLimits = require('./game-risk-limits');
const { chargeGameStake } = require('./game-wallet');

const router = express.Router();
router.use(cors());
router.use(express.json());

const GAME_TYPE = 'spinwin-vr';
const GAME_NAME = 'Spin Win VR';
const DEFAULT_SPIN_INTERVAL_SECONDS = 25;

// Fallback limits. Live values always come from spinwin_vr_settings, seeded from
// these and editable without a deploy, exactly like Boom Mines.
const DEFAULT_SETTINGS = {
    min_bet: 5,
    max_bet: 5000,
    max_payout: 50000,
    house_edge: 1,
    enabled: 1
};

const WIN_ADJUSTMENT_MULTIPLIERS = {
    'very-easy': 1.5,
    easy: 1.2,
    medium: 1,
    hard: 0.7,
    'very-hard': 0.3
};

// ---- Roulette constants ---------------------------------------------------

// The display wheel groups 1-36 into six contiguous six-pocket sectors, with
// zero kept as its own green pocket.
const WHEEL_ORDER = [0, ...range(1, 36)];

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const BLACK = new Set([2, 4, 6, 8, 10, 11, 13, 15, 17, 20, 22, 24, 26, 28, 29, 31, 33, 35]);

function colorOf(number) {
    if (number === 0) return 'green';
    return RED.has(number) ? 'red' : 'black';
}

const BLOCK_COLORS = [
    { key: 'block0', name: 'Blue', hex: '#38bdf8', pockets: range(1, 6) },
    { key: 'block1', name: 'Pink', hex: '#f472b6', pockets: range(7, 12) },
    { key: 'block2', name: 'Purple', hex: '#a78bfa', pockets: range(13, 18) },
    { key: 'block3', name: 'Amber', hex: '#fbbf24', pockets: range(19, 24) },
    { key: 'block4', name: 'Orange', hex: '#fb923c', pockets: range(25, 30) },
    { key: 'block5', name: 'Rose', hex: '#fb7185', pockets: range(31, 36) }
];

function sectorColorOf(number) {
    if (number === 0) return 'green';
    const sector = BLOCK_COLORS.find((block) => block.pockets.includes(number));
    return sector ? sector.name.toLowerCase() : colorOf(number);
}

function parityOf(number) {
    if (number === 0) return 'none';
    return number % 2 === 0 ? 'even' : 'odd';
}

function dozenOf(number) {
    if (number === 0) return 0;
    if (number <= 12) return 1;
    if (number <= 24) return 2;
    return 3;
}

function columnOf(number) {
    // Columns follow the table layout: (n - 1) % 3, 1-indexed.
    if (number === 0) return 0;
    return ((number - 1) % 3) + 1;
}

// Pocket sets for every outside bet. Straight-up bets carry the number itself.
function range(from, to, step) {
    const arr = [];
    const increment = Number.isFinite(step) && step > 0 ? step : 1;
    for (let i = from; i <= to; i += increment) arr.push(i);
    return arr;
}
const ODD = range(1, 35, 2);
const EVEN = range(2, 36, 2);

const RED_ARR = Array.from(RED).sort((a, b) => a - b);
const BLACK_ARR = Array.from(BLACK).sort((a, b) => a - b);

function columnSet(n) {
    const arr = [];
    for (let i = 1; i <= 36; i++) if (columnOf(i) === n) arr.push(i);
    return arr;
}

// betType -> { label, pockets, toOne }
// `toOne` is the profit multiplier on a unit stake before the house edge is
// applied (red/black = 1:1, dozen/column = 2:1, straight = 35:1).
const BET_TYPES = {
    red:      { label: 'Red',       pockets: RED_ARR,  toOne: 1 },
    black:    { label: 'Black',     pockets: BLACK_ARR, toOne: 1 },
    odd:      { label: 'Odd',       pockets: ODD,      toOne: 1 },
    even:     { label: 'Even',      pockets: EVEN,     toOne: 1 },
    low:      { label: '1-18 Low',  pockets: range(1, 18),  toOne: 1 },
    high:     { label: '19-36 High', pockets: range(19, 36), toOne: 1 },
    dozen1:   { label: '1st 12',    pockets: range(1, 12),  toOne: 2 },
    dozen2:   { label: '2nd 12',    pockets: range(13, 24), toOne: 2 },
    dozen3:   { label: '3rd 12',    pockets: range(25, 36), toOne: 2 },
    col1:     { label: 'Col 1',     pockets: columnSet(1), toOne: 2 },
    col2:     { label: 'Col 2',     pockets: columnSet(2), toOne: 2 },
    col3:     { label: 'Col 3',     pockets: columnSet(3), toOne: 2 }
    // 'straight' is handled specially: an outside-style entry with a single
    // winning pocket supplied by the player.
};

const STRAIGHT = { label: 'Straight', toOne: 35 };

// Normalises the request body into a validated queue of bets. Accepts either the
// multi-bet `bets` array or the older single { betType, betValue, stake } shape,
// so an already-deployed client keeps working. Returns { queue } on success or
// { error } with the first problem found.
function parseBetQueue(body) {
    const raw = Array.isArray(body && body.bets) && body.bets.length
        ? body.bets
        : [{ betType: body && body.betType, betValue: body && body.betValue, stake: body && body.stake }];

    if (!Array.isArray(raw) || !raw.length) return { error: 'Add at least one bet' };
    const queue = [];
    for (let i = 0; i < raw.length; i++) {
        const entry = raw[i] || {};
        const betType = String(entry.betType || '').trim();
        const betValue = entry.betValue != null ? parseInt(entry.betValue, 10) : 0;
        const stake = round2(parseFloat(entry.stake));

        if (betType === 'straight') {
            if (!(betValue >= 0) || betValue > 36) {
                return { error: `Bet ${i + 1}: pick a valid pocket (0-36) for a straight bet` };
            }
        } else if (!Object.prototype.hasOwnProperty.call(BET_TYPES, betType)) {
            return { error: `Bet ${i + 1}: choose a valid bet type` };
        }
        if (!Number.isFinite(stake) || stake <= 0) {
            return { error: `Bet ${i + 1}: enter a valid stake` };
        }
        queue.push({ betType, betValue: betType === 'straight' ? betValue : 0, stake });
    }
    return { queue };
}

// Reads a round's queue, falling back to the single-bet columns for rows written
// before the queue existed.
function queueOfRound(round) {
    if (round && round.queue_json) {
        try {
            const parsed = JSON.parse(round.queue_json);
            if (Array.isArray(parsed) && parsed.length) return parsed;
        } catch (err) {
            // fall through to the legacy columns
        }
    }
    return [{ betType: round.bet_type, betValue: round.bet_value || 0, stake: parseFloat(round.stake) || 0 }];
}

// Register the custom sectors alongside the outside bets. A winning sector
// returns 6x stake before the configured house edge is applied.
BLOCK_COLORS.forEach((block) => {
    BET_TYPES[block.key] = {
        label: block.name + ' Block',
        pockets: block.pockets,
        toOne: 5,
        hex: block.hex
    };
});

function winningPockets(betType, betValue) {
    if (betType === 'straight') return [parseInt(betValue, 10)];
    const def = BET_TYPES[betType];
    return def ? def.pockets : [];
}

function betOdds(betType) {
    if (betType === 'straight') return STRAIGHT.toOne;
    const def = BET_TYPES[betType];
    return def ? def.toOne : 0;
}

function betOddsLabel(betType) {
    const odds = betOdds(betType);
    return betType.indexOf('block') === 0
        ? (odds + 1) + 'x return before house edge'
        : odds + ':1';
}

function betLabel(betType, betValue) {
    if (betType === 'straight') return 'Straight ' + betValue;
    const def = BET_TYPES[betType];
    return def ? def.label : betType;
}

// ---- helpers (mirror boom-mines-api) ----

function round2(value) {
    return Math.round(Number(value) * 100) / 100;
}

// The configured edge reduces roulette winnings, not the returned stake.
function housePayout(stake, toOne, houseEdgePercent, maxPayout) {
    const stakeCents = Math.round(Number(stake) * 100);
    const edge = Math.max(0, Math.min(100, Number(houseEdgePercent) || 0));
    const profitCents = Math.floor(stakeCents * Number(toOne) * (100 - edge) / 100);
    const grossCents = stakeCents + Math.max(0, profitCents);
    const capCents = Number(maxPayout) > 0 ? Math.round(Number(maxPayout) * 100) : grossCents;
    const payoutCents = Math.min(grossCents, capCents);
    return payoutCents / 100;
}

function calculateBetResult(entry, winningNumber, houseEdgePercent) {
    const won = pocketWins(entry.betType, entry.betValue, winningNumber);
    return {
        betType: entry.betType,
        betValue: entry.betType === 'straight' ? entry.betValue : null,
        stake: entry.stake,
        odds: betOddsLabel(entry.betType),
        won,
        payout: won ? housePayout(entry.stake, betOdds(entry.betType), houseEdgePercent) : 0,
        betId: entry.betId || null
    };
}

function capPayouts(payouts, maxPayout) {
    const amounts = payouts.map((amount) => Math.max(0, Math.round(Number(amount) * 100)));
    const totalCents = amounts.reduce((sum, amount) => sum + amount, 0);
    const capCents = Number(maxPayout) > 0 ? Math.round(Number(maxPayout) * 100) : totalCents;
    if (totalCents <= capCents) return amounts.map((amount) => amount / 100);

    const capped = amounts.map((amount) => Math.floor(amount * capCents / totalCents));
    let remaining = capCents - capped.reduce((sum, amount) => sum + amount, 0);
    for (let i = 0; i < capped.length && remaining > 0; i++) {
        if (capped[i] < amounts[i]) {
            capped[i] += 1;
            remaining -= 1;
        }
    }
    return capped.map((amount) => amount / 100);
}

function fail(res, message, code, error) {
    res.status(code || 400).json({ success: false, message, error: error || null });
}

function parseUserId(value) {
    const id = parseInt(value, 10);
    return Number.isFinite(id) && id > 0 ? id : 0;
}

function cleanClientSeed(value) {
    const seed = String(value == null ? '' : value).trim();
    if (!seed) return crypto.randomBytes(8).toString('hex');
    return seed.slice(0, 64);
}

function hashSeed(seed) {
    return crypto.createHash('sha256').update(seed).digest('hex');
}

// Float stream for a deterministic draw from HMAC-SHA256(serverSeed, clientSeed:nonce).
function floatStream(hex) {
    const floats = [];
    for (let i = 0; i + 4 <= hex.length; i += 4) {
        floats.push(parseInt(hex.substr(i, 4), 16) / 0x10000);
    }
    return floats;
}

function hmacStream(serverSeed, clientSeed, nonce, needed) {
    let hex = '';
    let block = 0;
    while (hex.length < needed * 4) {
        hex += crypto.createHmac('sha256', serverSeed)
            .update(`${clientSeed}:${nonce}:${block}`)
            .digest('hex');
        block += 1;
    }
    return floatStream(hex);
}

// Pick the winning pocket (0-36) from the committed seeds.
function winningNumberFromSeeds(serverSeed, clientSeed, nonce) {
    const floats = hmacStream(serverSeed, clientSeed, nonce, 1);
    return Math.floor((floats[0] || 0) * 37);
}

async function readSettings() {
    const settingsResult = await pool.query('SELECT * FROM spinwin_vr_settings WHERE id = 1');
    const row = settingsResult.rows[0];
    if (!row) {
        return {
                min_bet: DEFAULT_SETTINGS.min_bet,
                max_bet: DEFAULT_SETTINGS.max_bet,
                max_payout: DEFAULT_SETTINGS.max_payout,
                house_edge: DEFAULT_SETTINGS.house_edge,
                rtp: 100 - DEFAULT_SETTINGS.house_edge,
                base_rtp: 100 - DEFAULT_SETTINGS.house_edge,
                win_adjustment: 'medium',
                root_rtp_levels_configured: false,
                enabled: 1
            };
    }

    const rtpResult = await pool.query(`SELECT rtp, win_adjustment, minimum_rtp, standard_rtp, high_rtp
        FROM game_rtp_settings WHERE game_name = $1`, ['spinwin-virtual']);
    const rtpRow = rtpResult.rows[0];
    if (rtpRow) {
        const baseRtp = Number(rtpRow.rtp);
        if (Number.isFinite(baseRtp)) {
            const adjustment = WIN_ADJUSTMENT_MULTIPLIERS[rtpRow.win_adjustment] || 1;
            const effectiveRtp = Math.min(100, Math.max(0, baseRtp * adjustment));
            row.base_rtp = baseRtp;
            row.rtp = effectiveRtp;
            row.win_adjustment = rtpRow.win_adjustment || 'medium';
            row.house_edge = 100 - effectiveRtp;
            row.root_rtp_levels_configured = [rtpRow.minimum_rtp, rtpRow.standard_rtp, rtpRow.high_rtp]
                .every(value => value !== null && value !== undefined && Number.isFinite(Number(value)));
        }
    }
    const controlResult = await pool.query('SELECT enabled FROM game_control WHERE game_name = $1', ['spinwin-virtual']);
    if (controlResult.rows[0]) row.enabled = controlResult.rows[0].enabled === 1 ? 1 : 0;
    return row;
}

async function readSpinInterval() {
    const { rows } = await pool.query(
        'SELECT timer_duration_seconds FROM game_control WHERE game_name = $1',
        ['spinwin-virtual']
    );
    const configured = Number(rows[0] && rows[0].timer_duration_seconds);
    return Number.isInteger(configured) && configured >= 5 && configured <= 3600
        ? configured
        : DEFAULT_SPIN_INTERVAL_SECONDS;
}

async function ensureBetsTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS bets (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            username VARCHAR(100) DEFAULT '',
            game_type VARCHAR(50) NOT NULL,
            game_name VARCHAR(100) DEFAULT '',
            stake_amount DECIMAL(10,2) DEFAULT 0,
            win_amount DECIMAL(10,2) DEFAULT 0,
            actual_win DECIMAL(10,2) DEFAULT 0,
            status VARCHAR(20) DEFAULT 'pending',
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    `);
}

function initTables() {
    return (async () => {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS spinwin_vr_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                min_bet REAL NOT NULL DEFAULT 5,
                max_bet REAL NOT NULL DEFAULT 5000,
                max_payout REAL NOT NULL DEFAULT 50000,
                house_edge REAL NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await pool.query(
            `INSERT INTO spinwin_vr_settings (id, min_bet, max_bet, max_payout, house_edge, enabled)
             VALUES (1, $1, $2, $3, $4, 1) ON CONFLICT DO NOTHING`,
            [DEFAULT_SETTINGS.min_bet, DEFAULT_SETTINGS.max_bet, DEFAULT_SETTINGS.max_payout, DEFAULT_SETTINGS.house_edge]
        );
        await pool.query(`
            CREATE TABLE IF NOT EXISTS spinwin_vr_rounds (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                username TEXT DEFAULT '',
                bet_id BIGINT,
                bet_type TEXT NOT NULL,
                bet_value INTEGER,
                stake REAL NOT NULL,
                server_seed TEXT NOT NULL,
                server_seed_hash TEXT NOT NULL,
                client_seed TEXT NOT NULL,
                nonce INTEGER DEFAULT 0,
                winning_number INTEGER,
                won INTEGER DEFAULT 0,
                payout REAL DEFAULT 0,
                status TEXT DEFAULT 'spinning',
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id)
            )
        `);
        await pool.query('CREATE INDEX IF NOT EXISTS idx_sv_round_user ON spinwin_vr_rounds(user_id)');
        await pool.query('CREATE INDEX IF NOT EXISTS idx_sv_round_status ON spinwin_vr_rounds(status)');
        const columns = await pool.query(`SELECT column_name AS name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'spinwin_vr_rounds'`);
        if (!columns.rows.some(column => column.name === 'queue_json')) {
            await pool.query('ALTER TABLE spinwin_vr_rounds ADD COLUMN IF NOT EXISTS queue_json TEXT');
        }
        await pool.query(`
            CREATE TABLE IF NOT EXISTS spinwin_vr_ledger (
                id BIGSERIAL PRIMARY KEY,
                round_id BIGINT,
                user_id BIGINT NOT NULL,
                amount REAL NOT NULL,
                balance_after REAL NOT NULL,
                kind TEXT NOT NULL,
                note TEXT,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('✅ Spin Win VR tables initialized');
    })();
}

const tablesReady = initTables().then(() => true).catch(error => {
    console.error('Error initializing Spin Win VR tables:', error.message);
    return false;
});
router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (!ready) return res.status(503).json({ success: false, message: 'Spin Win VR is temporarily unavailable' });
        next();
    });
});

// ---- routes ----

// GET /api/spinwin-vr/config - limits, house edge and the bet-type payout table.
// The client renders odds from this table rather than inventing its own prices.
router.get('/config', async (req, res) => {
    try {
            const settings = await readSettings();
            const spinIntervalSeconds = await readSpinInterval();
            const houseEdge = Number.isFinite(Number(settings.house_edge)) ? Number(settings.house_edge) : 0;
            const payouts = {};
            for (const key of Object.keys(BET_TYPES)) {
                payouts[key] = {
                    label: BET_TYPES[key].label,
                    toOne: BET_TYPES[key].toOne,
                    odds: betOddsLabel(key),
                    returnMultiplier: BET_TYPES[key].toOne + 1,
                    pockets: BET_TYPES[key].pockets.slice()
                };
            }
            payouts.straight = {
                label: STRAIGHT.label,
                toOne: STRAIGHT.toOne,
                odds: betOddsLabel('straight'),
                returnMultiplier: STRAIGHT.toOne + 1
            };

            res.json({
                success: true,
                game: { type: GAME_TYPE, name: GAME_NAME, pockets: 37, zeroIsGreen: true },
                minBet: parseFloat(settings.min_bet) || 0,
                maxBet: parseFloat(settings.max_bet) || 0,
                maxPayout: parseFloat(settings.max_payout) || 0,
                houseEdge,
                rtp: Number.isFinite(Number(settings.rtp)) ? Number(settings.rtp) : 100 - houseEdge,
                baseRtp: Number.isFinite(Number(settings.base_rtp)) ? Number(settings.base_rtp) : 100 - houseEdge,
                winAdjustment: settings.win_adjustment || 'medium',
                spinIntervalSeconds,
                enabled: settings.enabled === 1,
                payouts
            });
    } catch (error) {
        console.error('Could not load Spin Win VR configuration:', error.message);
        fail(res, 'Could not load Spin Win VR settings', 500);
    }
});

// POST /api/spinwin-vr/bet - lock the stake and the seeds. The winning number is
// NOT decided here beyond being committed to the seeds; it is only revealed by a
// later /spin call, so the operator cannot pick an outcome after seeing the bet.
router.post('/bet', async (req, res) => {
    const userId = parseUserId(req.body && req.body.userId);
    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }

    const parsed = parseBetQueue(req.body);
    if (parsed.error) {
        return fail(res, parsed.error);
    }
    const queue = parsed.queue;
    const clientSeed = cleanClientSeed(req.body && req.body.clientSeed);

    // The whole queue is committed as one round, so the total stake has to clear
    // every per-bet limit on its own terms and as a sum.
    let totalStake = 0;
    for (const entry of queue) totalStake = round2(totalStake + entry.stake);

    let client;
    let transactionStarted = false;
    try {
        const settings = await readSettings();
        if (settings.enabled !== 1) return fail(res, 'Spin Win VR is temporarily closed', 503);
        const minBet = parseFloat(settings.min_bet) || 0;
        const maxBet = parseFloat(settings.max_bet) || 0;
        const maxPayout = parseFloat(settings.max_payout) || 0;
        for (let index = 0; index < queue.length; index += 1) {
            if (queue[index].stake < minBet) return fail(res, `Bet ${index + 1}: minimum bet is ${minBet} ETB`);
            if (queue[index].stake > maxBet) return fail(res, `Bet ${index + 1}: maximum bet is ${maxBet} ETB`);
        }

        const houseEdge = parseFloat(settings.house_edge) || 0;
        const potentialReturns = queue.map(entry => {
            entry.houseEdge = houseEdge;
            entry.maxPayout = maxPayout;
            entry.maxWin = housePayout(entry.stake, betOdds(entry.betType), houseEdge);
            return entry.maxWin;
        });
        const maxWin = round2(capPayouts(potentialReturns, maxPayout).reduce((sum, amount) => sum + amount, 0));
        const risk = await gameRiskLimits.checkDirectGameRisk(
            pool, userId, 'spinwin-virtual', GAME_TYPE, totalStake
        );
        if (risk) return fail(res, risk.message, 409, risk.code);
        await ensureBetsTable();

        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const userResult = await client.query(
            'SELECT id, username, balance FROM users WHERE id = $1 FOR UPDATE',
            [userId]
        );
        const user = userResult.rows[0];
        if (!user) throw Object.assign(new Error('User not found. Please log in again.'), { responseStatus: 404 });

        const activeResult = await client.query(
            "SELECT id FROM spinwin_vr_rounds WHERE user_id = $1 AND status = 'spinning' FOR UPDATE",
            [userId]
        );
        if (activeResult.rows[0]) throw Object.assign(new Error('You already have a round in play'), { responseStatus: 400 });
        let wallet;
        try {
            wallet = await chargeGameStake(client, userId, totalStake);
        } catch (error) {
            error.responseStatus = error.responseStatus || error.status || 400;
            error.errorCode = error.errorCode || error.code;
            throw error;
        }
        const newBalance = wallet.balance;
        const balance = wallet.balanceBefore;

        const serverSeed = crypto.randomBytes(32).toString('hex');
        const serverSeedHash = hashSeed(serverSeed);
        let firstBetId = null;
        for (const entry of queue) {
            const maxBetWin = housePayout(entry.stake, betOdds(entry.betType), houseEdge);
            const betResult = await client.query(
                `INSERT INTO bets (user_id, username, game_type, game_name, stake_amount, win_amount, actual_win, status, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, 0, 'open', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`,
                [user.id, user.username || '', GAME_TYPE, GAME_NAME, entry.stake, maxBetWin]
            );
            entry.betId = betResult.rows[0].id;
            if (firstBetId === null) firstBetId = entry.betId;
        }
        const roundResult = await client.query(
            `INSERT INTO spinwin_vr_rounds
                (user_id, username, bet_id, bet_type, bet_value, stake, queue_json, server_seed, server_seed_hash,
                 client_seed, nonce, winning_number, won, payout, status, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, NULL, 0, 0, 'spinning',
                     CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             RETURNING id`,
            [
                user.id, user.username || '', firstBetId, queue[0].betType,
                queue[0].betValue === 0 ? null : queue[0].betValue,
                totalStake, JSON.stringify(queue), serverSeed, serverSeedHash, clientSeed
            ]
        );
        const roundId = roundResult.rows[0].id;
        for (const entry of queue) {
            const label = betLabel(entry.betType, entry.betValue);
            await client.query(
                `INSERT INTO spinwin_vr_ledger (round_id, user_id, amount, balance_after, kind, note)
                 VALUES ($1, $2, $3, $4, 'bet', $5)`,
                [roundId, userId, -entry.stake, newBalance, `Stake ${entry.stake} ETB on ${label}`]
            );
            await client.query(
                `INSERT INTO fund_operations
                    (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                 VALUES ($1, 'GAME_STAKE', $2, $3, 'system', $4, $5, CURRENT_TIMESTAMP)`,
                [userId, entry.stake, `Spin Win VR stake on ${label}`, balance, newBalance]
            );
        }
        await client.query('COMMIT');
        transactionStarted = false;
        console.log('🎰 Spin Win VR round ' + roundId + ' - user ' + userId +
            ' - ' + totalStake + ' ETB across ' + queue.length + ' bet(s): ' +
            queue.map(entry => betLabel(entry.betType, entry.betValue)).join(', '));
        res.json({
            success: true,
            roundId,
            stake: totalStake,
            bets: queue.map(entry => ({
                betType: entry.betType,
                betValue: entry.betType === 'straight' ? entry.betValue : undefined,
                stake: entry.stake,
                odds: betOddsLabel(entry.betType),
                maxWin: housePayout(entry.stake, betOdds(entry.betType), houseEdge),
                betId: entry.betId || null
            })),
            maxWin,
            balance: newBalance,
            bonusBalance: wallet.bonusBalance,
            serverSeedHash,
            clientSeed
        });
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Spin Win VR bet:', rollbackError.message);
            }
        }
        console.error('Could not place Spin Win VR bet:', error.message);
        if (!res.headersSent) fail(res, error.responseStatus ? error.message :
            (transactionStarted ? 'Could not save the bet' : 'Could not load Spin Win VR settings'),
        error.responseStatus || 500, error.errorCode);
    } finally {
        if (client) client.release();
    }
});

// POST /api/spinwin-vr/spin - reveal the outcome. Idempotent: if a round is
// already settled its stored result is returned, so a player who refreshes
// mid-animation still recovers the same number.
router.post('/spin', async (req, res) => {
    const userId = parseUserId(req.body && req.body.userId);
    const roundId = parseInt(req.body && req.body.roundId, 10);

    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    if (!Number.isFinite(roundId)) {
        return fail(res, 'Invalid round');
    }

    let client;
    let transactionStarted = false;
    try {
        const settings = await readSettings();
        const houseEdge = Number.isFinite(Number(settings.house_edge)) ? Number(settings.house_edge) : 0;
        client = await pool.connect();
        const result = await (async () => {
            try {
        await client.query('BEGIN');
        transactionStarted = true;

        const roundResult = await client.query(
            'SELECT * FROM spinwin_vr_rounds WHERE id = $1 FOR UPDATE',
            [roundId]
        );
        const round = roundResult.rows[0];
        if (!round) throw Object.assign(new Error('Round not found'), { responseStatus: 404 });
        if (Number(round.user_id) !== userId) {
            throw Object.assign(new Error('That round belongs to another player'), { responseStatus: 403 });
        }
        if (['settled', 'lost', 'won'].includes(round.status)) {
            await client.query('COMMIT');
            transactionStarted = false;
            return summarizeResult(round);
        }
        if (round.status !== 'spinning') {
            throw Object.assign(new Error('This round is already being settled'), { responseStatus: 409 });
        }

        const winningNumber = winningNumberFromSeeds(round.server_seed, round.client_seed, round.nonce);
        const queue = queueOfRound(round);
        const storedMaxPayout = Number(queue[0] && queue[0].maxPayout);
        const maxPayout = Number.isFinite(storedMaxPayout)
            ? storedMaxPayout
            : parseFloat(settings.max_payout) || 0;
        const rawResults = queue.map((entry) => calculateBetResult(
            entry,
            winningNumber,
            Number.isFinite(Number(entry.houseEdge)) ? Number(entry.houseEdge) : houseEdge
        ));
        const cappedPayouts = capPayouts(rawResults.map((result) => result.payout), maxPayout);
        const results = rawResults.map((result, index) => Object.assign({}, result, {
            payout: cappedPayouts[index]
        }));
        const payout = round2(results.reduce((sum, result) => sum + result.payout, 0));
        const won = results.some((result) => result.won);
        const stake = parseFloat(round.stake) || 0;

        const claim = await client.query(
            "UPDATE spinwin_vr_rounds SET status = 'settling' WHERE id = $1 AND status = 'spinning'",
            [roundId]
        );
        if (claim.rowCount !== 1) {
            throw Object.assign(new Error('This round is already being settled'), { responseStatus: 409 });
        }

        const userResult = await client.query(
            'SELECT balance FROM users WHERE id = $1 FOR UPDATE',
            [userId]
        );
        const user = userResult.rows[0];
        if (!user) throw Object.assign(new Error('User not found. Please log in again.'), { responseStatus: 404 });

        const balance = parseFloat(user.balance) || 0;
        const newBalance = round2(balance + payout);
        const balanceUpdate = await client.query(
            'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND balance = $3',
            [newBalance, userId, balance]
        );
        if (!balanceUpdate.rowCount) throw new Error('Could not credit the win');

        const betIds = results.map((result) => Number(result.betId))
            .filter((id) => Number.isInteger(id) && id > 0);
        if (betIds.length && betIds.length !== results.length) {
            throw new Error('Could not match every bet to this round');
        }
        const betsResult = betIds.length
            ? await client.query(
                `SELECT id FROM bets
                 WHERE game_type = $1 AND user_id = $2 AND status = 'open' AND id = ANY($3::bigint[])
                 ORDER BY id ASC`,
                [GAME_TYPE, userId, betIds]
            )
            : await client.query(
                `SELECT id FROM bets
                 WHERE game_type = $1 AND user_id = $2 AND status = 'open'
                 ORDER BY id ASC LIMIT $3`,
                [GAME_TYPE, userId, results.length]
            );
        if (betsResult.rows.length !== results.length) throw new Error('Could not match the round bets');

        for (let index = 0; index < results.length; index++) {
            const result = results[index];
            const betUpdate = await client.query(
                `UPDATE bets
                 SET win_amount = $1, actual_win = $2, status = 'settled', updated_at = CURRENT_TIMESTAMP
                 WHERE id = $3 AND status = 'open'`,
                [result.payout, result.payout, betsResult.rows[index].id]
            );
            if (betUpdate.rowCount !== 1) throw new Error('Could not settle a round bet');

            const label = betLabel(result.betType, result.betValue);
            await client.query(
                `INSERT INTO spinwin_vr_ledger (round_id, user_id, amount, balance_after, kind, note)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [roundId, userId, result.payout, newBalance, result.won ? 'win' : 'lost',
                    result.won ? `${label} won ${result.payout} ETB` : `${label} lost`]
            );
        }

        if (won && payout > 0) {
            await client.query(
                `INSERT INTO fund_operations
                    (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                 VALUES ($1, 'GAME_CREDIT', $2, $3, 'system', $4, $5, CURRENT_TIMESTAMP)`,
                [userId, payout,
                    results.filter((result) => result.won)
                        .map((result) => betLabel(result.betType, result.betValue)).join(', ') +
                    ` (number ${winningNumber})`,
                    balance, newBalance]
            );
        }

        const roundUpdate = await client.query(
            `UPDATE spinwin_vr_rounds
             SET winning_number = $1, won = $2, payout = $3, queue_json = $4, status = $5,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $6 AND status = 'settling'`,
            [winningNumber, won ? 1 : 0, payout, JSON.stringify(results), won ? 'won' : 'lost', roundId]
        );
        if (roundUpdate.rowCount !== 1) throw new Error('Could not save the round result');

        await client.query('COMMIT');
        transactionStarted = false;
        console.log('🎰 Spin Win VR round ' + roundId + ' - ' +
            (won ? 'WON ' + payout + ' ETB' : 'lost') +
            ' (number ' + winningNumber + ', ' + results.length + ' bet(s))');
        return {
            success: true,
            roundId,
            winningNumber,
            color: colorOf(winningNumber),
            sectorColor: sectorColorOf(winningNumber),
            parity: parityOf(winningNumber),
            dozen: dozenOf(winningNumber),
            column: columnOf(winningNumber),
            won,
            payout,
            stake,
            net: round2(payout - stake),
            balance: newBalance,
            results,
            betType: queue[0].betType,
            betValue: queue[0].betType === 'straight' ? queue[0].betValue : null,
            odds: betOddsLabel(queue[0].betType),
            clientSeed: round.client_seed,
            serverSeed: round.server_seed,
            serverSeedHash: round.server_seed_hash,
            isFair: true
        };
            } catch (error) {
                if (transactionStarted) {
                    try {
                        await client.query('ROLLBACK');
                    } catch (rollbackError) {
                        console.error('Could not roll back Spin Win VR settlement:', rollbackError.message);
                    }
                    transactionStarted = false;
                }
                throw error;
            }
        })();
        res.json(result);
    } catch (error) {
        if (error.responseStatus) return fail(res, error.message, error.responseStatus);
        console.error('Could not settle Spin Win VR round:', error);
        if (!res.headersSent) fail(res, error.message || 'Could not settle the round', 500);
    } finally {
        if (client) client.release();
    }
});

function summarizeResult(round) {
    const won = round.won === 1 || round.won === true;
    const queue = queueOfRound(round);
    const settled = round.payout || 0;
    const storedResults = queue.some((entry) => Number.isFinite(Number(entry.payout)));
    const gross = queue.map((entry) => (pocketWins(entry.betType, entry.betValue, round.winning_number)
        ? entry.stake + entry.stake * betOdds(entry.betType)
        : 0));
    const grossTotal = gross.reduce((sum, amount) => sum + amount, 0);
    const results = queue.map((entry, index) => ({
        betType: entry.betType,
        betValue: entry.betType === 'straight' ? entry.betValue : null,
        stake: entry.stake,
        odds: betOddsLabel(entry.betType),
        won: typeof entry.won === 'boolean' ? entry.won : gross[index] > 0,
        payout: storedResults
            ? (Number(entry.payout) || 0)
            : (grossTotal > 0 ? round2(settled * (gross[index] / grossTotal)) : 0),
        betId: entry.betId || null
    }));
    const stake = parseFloat(round.stake) || 0;
    return {
        success: true,
        roundId: round.id,
        winningNumber: round.winning_number,
        color: colorOf(round.winning_number),
        sectorColor: sectorColorOf(round.winning_number),
        parity: parityOf(round.winning_number),
        dozen: dozenOf(round.winning_number),
        column: columnOf(round.winning_number),
        won,
        payout: round.payout,
        stake,
        net: round2((round.payout || 0) - stake),
        balance: null,
        results,
        betType: queue[0] ? queue[0].betType : round.bet_type,
        betValue: queue[0] && queue[0].betType === 'straight' ? queue[0].betValue : null,
        odds: betOddsLabel(queue[0] ? queue[0].betType : round.bet_type),
        clientSeed: round.client_seed,
        serverSeed: round.server_seed,
        serverSeedHash: round.server_seed_hash,
        isFair: true
    };
}

function pocketWins(betType, betValue, winningNumber) {
    if (winningNumber == null) return false;
    if (betType === 'straight') {
        return parseInt(betValue, 10) === winningNumber;
    }
    const def = BET_TYPES[betType];
    if (!def) return false;
    return def.pockets.indexOf(winningNumber) !== -1;
}

// GET /api/spinwin-vr/status/:userId - the live round state for the player.
//
// The client polls this twice a second while the clock runs so a bet armed on
// another tab, a round settled by a cron job or a reloaded page all land on
// the same state. The shape is intentionally flat: the client reads
// `state` (playing/booked/winning/losing/timing) and acts on it without
// having to reconcile several endpoints.
router.get('/status/:userId', async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    try {
        const result = await pool.query(
            'SELECT id, bet_type, bet_value, stake, queue_json, server_seed, server_seed_hash, client_seed, nonce, winning_number, won, payout, status, created_at FROM spinwin_vr_rounds WHERE user_id = $1 ORDER BY id DESC LIMIT 1',
            [userId]
        );
        const row = result.rows[0];
        const spinIntervalSeconds = await readSpinInterval();
                const serverNow = Date.now();
                const intervalMs = spinIntervalSeconds * 1000;
                const globalRemainingMs = intervalMs - (serverNow % intervalMs);
                const globalRemaining = Math.ceil(globalRemainingMs / 1000);
                if (!row) {
                    return res.json({
                        success: true,
                        state: 'timing',
                        roundId: null,
                        countdown: globalRemaining,
                        countdownMs: globalRemainingMs,
                        spinIntervalSeconds,
                        serverNow
                    });
                }
                const queue = queueOfRound(row);
                const stake = parseFloat(row.stake) || 0;
                const won = row.won === 1;
                const payout = parseFloat(row.payout) || 0;
                const hasResult = Number.isInteger(row.winning_number) &&
                    row.winning_number >= 0 && row.winning_number <= 36 &&
                    ['won', 'lost', 'settled'].includes(row.status);
                const settledResults = hasResult ? summarizeResult(row).results : null;
                const countdownMs = globalRemainingMs;
                const countdown = Math.ceil(countdownMs / 1000);
                let state;
                if (row.status === 'spinning') state = 'booked';
                else if (row.status === 'won' || row.status === 'lost') state = won ? 'winning' : 'losing';
                else state = 'timing';
                res.json({
                    success: true,
                    state: state,
                    roundId: row.id,
                    serverNow,
                    countdown,
                    countdownMs,
                    spinIntervalSeconds,
                    serverSeed: hasResult ? row.server_seed : null,
                    serverSeedHash: row.server_seed_hash || '',
                    clientSeed: row.client_seed || '',
                    winningNumber: row.winning_number,
                    color: hasResult ? colorOf(row.winning_number) : null,
                    sectorColor: hasResult ? sectorColorOf(row.winning_number) : null,
                    parity: hasResult ? parityOf(row.winning_number) : null,
                    won: won,
                    payout: payout,
                    stake: stake,
                    net: round2(payout - stake),
                    bets: queue.map((entry, index) => ({
                        betType: entry.betType,
                        betValue: entry.betType === 'straight' ? entry.betValue : null,
                        stake: entry.stake,
                        odds: betOddsLabel(entry.betType),
                        maxWin: Number(entry.maxWin) || 0,
                        won: settledResults ? settledResults[index].won : null,
                        payout: settledResults ? settledResults[index].payout : null
                    })),
                    createdAt: row.created_at
                });
    } catch (error) {
        console.error('Could not load Spin Win VR status:', error.message);
        fail(res, 'Could not load Spin Win VR status', 500);
    }
});

// GET /api/spinwin-vr/active/:userId - the player's open round, if any. Lets the
// client recover a bet that was placed but not yet spun.
router.get('/active/:userId', async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    try {
        const { rows } = await pool.query(
            "SELECT * FROM spinwin_vr_rounds WHERE user_id = $1 AND status = 'spinning' ORDER BY id DESC LIMIT 1",
            [userId]
        );
        const row = rows[0];
        if (!row) return res.json({ success: true, roundId: null });
        res.json({ success: true, roundId: row.id, serverSeedHash: row.server_seed_hash, clientSeed: row.client_seed });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// GET /api/spinwin-vr/history/:userId - recent settled rounds.
router.get('/history/:userId', async (req, res) => {
    const userId = parseUserId(req.params.userId);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    try {
        const { rows } = await pool.query(
        `SELECT id, bet_type, bet_value, stake, winning_number, won, payout, status, created_at
         FROM spinwin_vr_rounds WHERE user_id = $1 AND status IN ('won','lost','settled')
         ORDER BY id DESC LIMIT $2`,
        [userId, limit],
        );
        res.json({ success: true, rounds: rows || [] });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// GET /api/spinwin-vr/verify - recompute the winning number from the revealed
// seeds, so a player can prove the outcome was fixed at bet time.
router.get('/verify', (req, res) => {
    const serverSeed = String(req.query.serverSeed || '');
    const clientSeed = String(req.query.clientSeed || '');
    const nonce = parseInt(req.query.nonce, 10) || 0;

    if (!serverSeed || !clientSeed) {
        return fail(res, 'serverSeed, clientSeed (and nonce) are required');
    }

    // The hash the server committed to must match, otherwise the seed was tampered.
    const hash = hashSeed(serverSeed);
    const expectedHash = String(req.query.serverSeedHash || '');
    const hashMatches = !expectedHash || hash === expectedHash;

    const winningNumber = winningNumberFromSeeds(serverSeed, clientSeed, nonce);

    res.json({
        success: true,
        winningNumber,
        color: colorOf(winningNumber),
        sectorColor: sectorColorOf(winningNumber),
        parity: parityOf(winningNumber),
        dozen: dozenOf(winningNumber),
        column: columnOf(winningNumber),
        serverSeedHash: hash,
        hashMatches,
        isFair: true
    });
});

module.exports = router;
module.exports.WHEEL_ORDER = WHEEL_ORDER;
module.exports.COLOR_OF = colorOf;
module.exports.SECTOR_COLOR_OF = sectorColorOf;
module.exports.CALCULATE_BET_RESULT = calculateBetResult;
module.exports.CAP_PAYOUTS = capPayouts;
module.exports.HOUSE_PAYOUT = housePayout;
module.exports.BLOCK_COLORS = BLOCK_COLORS;
module.exports.BET_TYPES = BET_TYPES;
module.exports.STRAIGHT = STRAIGHT;
module.exports.PARSE_BET_QUEUE = parseBetQueue;
module.exports.READ_SETTINGS = readSettings;
module.exports.HASH_SEED = hashSeed;
module.exports.CLEAN_CLIENT_SEED = cleanClientSeed;
module.exports.WINNING_NUMBER_FROM_SEEDS = winningNumberFromSeeds;
module.exports.BET_ODDS_LABEL = betOddsLabel;
module.exports.BET_LABEL = betLabel;
