// Boom Mines API - server-authoritative mines game with provable fairness.
//
// The mine layout is generated and kept on the server for the whole life of a
// round. The client only ever learns whether the tile it tapped held a gem or a
// mine, so a player cannot re-roll, read the layout from the page source, or
// pick a tile after seeing the result. That is the whole reason this game does
// not follow the client-authoritative pattern the other games use.
//
// Provable fairness: a 32-byte server seed is drawn per round, hashed with
// SHA-256 and only the hash is handed out at bet time. The layout is a
// Fisher-Yates shuffle driven by HMAC-SHA256(serverSeed, clientSeed:nonce).
// Every reveal advances the nonce, so the sequence of tiles the server can still
// hand out is fixed the moment the bet is placed. On cash-out (or on a mine) the
// server seed is revealed and the player can recompute the entire round.
const express = require('express');
const { pool } = require('../database/db');
const cors = require('cors');
const crypto = require('crypto');
const gameRiskLimits = require('./game-risk-limits');
const { chargeGameStake } = require('./game-wallet');

const router = express.Router();
router.use(cors());
router.use(express.json());

const GAME_TYPE = 'boom-mines';
const GAME_NAME = 'Boom Mines';
const TILE_COUNT = 25;

// Fallback limits. The live values always come from boom_mines_settings, which
// is seeded from these and can be edited without a deploy.
const DEFAULT_SETTINGS = {
    min_bet: 5,
    max_bet: 5000,
    max_payout: 50000,
    house_edge: 1
};

async function initTables() {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS boom_mines_settings (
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
            `INSERT INTO boom_mines_settings (id, min_bet, max_bet, max_payout, house_edge, enabled)
             VALUES (1, $1, $2, $3, $4, 1) ON CONFLICT DO NOTHING`,
            [DEFAULT_SETTINGS.min_bet, DEFAULT_SETTINGS.max_bet, DEFAULT_SETTINGS.max_payout, DEFAULT_SETTINGS.house_edge]
        );
        await pool.query(`
            CREATE TABLE IF NOT EXISTS boom_mines_rounds (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                username TEXT DEFAULT '',
                bet_id BIGINT,
                mine_count INTEGER NOT NULL,
                bet_amount REAL NOT NULL,
                mine_layout TEXT NOT NULL,
                server_seed TEXT NOT NULL,
                server_seed_hash TEXT NOT NULL,
                client_seed TEXT NOT NULL,
                nonce INTEGER DEFAULT 0,
                revealed_count INTEGER DEFAULT 0,
                multiplier REAL DEFAULT 0,
                status TEXT DEFAULT 'active',
                payout REAL DEFAULT 0,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id)
            )
        `);
        await pool.query('CREATE INDEX IF NOT EXISTS idx_boom_mines_round_user ON boom_mines_rounds(user_id)');
        await pool.query('CREATE INDEX IF NOT EXISTS idx_boom_mines_round_status ON boom_mines_rounds(status)');
        await pool.query(`
            CREATE TABLE IF NOT EXISTS boom_mines_reveals (
                id BIGSERIAL PRIMARY KEY,
                round_id BIGINT NOT NULL,
                nonce INTEGER NOT NULL,
                tile_index INTEGER NOT NULL,
                is_mine INTEGER NOT NULL,
                revealed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (round_id) REFERENCES boom_mines_rounds(id)
            )
        `);
        await pool.query('CREATE INDEX IF NOT EXISTS idx_boom_mines_reveal_round ON boom_mines_reveals(round_id)');
        await pool.query(`
            CREATE TABLE IF NOT EXISTS boom_mines_ledger (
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
        console.log('✅ Boom Mines tables initialized');
}

const tablesReady = initTables().then(() => true).catch(error => {
    console.error('Error initializing Boom Mines tables:', error.message);
    return false;
});
router.use((req, res, next) => {
    tablesReady.then(ready => {
        if (!ready) return res.status(503).json({ success: false, message: 'Boom Mines is temporarily unavailable' });
        next();
    });
});

// ---------- fair shuffle ----------

// Turns a hex string into a stream of floats in [0, 1) by walking it four hex
// characters at a time. Each 4-char chunk is a full 16-bit draw, so the stream
// is uniform and reproducible from the seed alone.
function floatStream(hex) {
    const floats = [];
    for (let i = 0; i + 4 <= hex.length; i += 4) {
        floats.push(parseInt(hex.substr(i, 4), 16) / 0x10000);
    }
    return floats;
}

// HMAC-SHA256 over `clientSeed:nonce`, expanded until it holds at least `needed`
// floats. The expansion is deterministic, so a verifier can reproduce it.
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

// Fisher-Yates driven by the HMAC stream. The first `mineCount` positions of the
// finished permutation are the mines; the rest are gems.
function buildMineLayout(serverSeed, clientSeed, nonce, mineCount) {
    const tiles = [];
    for (let i = 0; i < TILE_COUNT; i += 1) tiles.push(i);

    const floats = hmacStream(serverSeed, clientSeed, nonce, TILE_COUNT);
    for (let i = tiles.length - 1; i > 0; i -= 1) {
        const j = Math.floor(floats[tiles.length - 1 - i] * (i + 1));
        const swap = tiles[i];
        tiles[i] = tiles[j];
        tiles[j] = swap;
    }

    return tiles.slice(0, mineCount).sort((a, b) => a - b);
}

function hashSeed(seed) {
    return crypto.createHash('sha256').update(seed).digest('hex');
}

function normalizeBoomMineGameName(value) {
    const compact = String(value == null ? '' : value)
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, '-')
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');

    const aliases = new Set([
        'boom-mine',
        'boom-mines',
        'boommine',
        'boommine-game',
        'boomb-mine',
        'boomb-mines',
        'boomb-mine-game',
        'boom-minefield'
    ]);

    return aliases.has(compact) ? 'boom-mines' : compact;
}

// ---------- payouts ----------

// multiplier = (1 - houseEdge/100) / P(surviving `picks` taps)
//
// P is the product over k of (safe - k) / (total - k), so the multiplier grows as
// the board empties: with 1 mine the first gem pays under 1x and the twenty-fourth
// pays about 24x, while with 24 mines a single gem is worth about 33x. The house
// edge is applied once to the whole product rather than compounded per pick, and
// the result is floored to 2 decimals so rounding never favours the player.
function multiplierFor(picks, mineCount, houseEdgePercent) {
    const safe = TILE_COUNT - mineCount;
    if (picks < 1 || picks > safe) return 0;
    const edge = 1 - (Number(houseEdgePercent) || 0) / 100;
    let survival = 1;
    for (let k = 0; k < picks; k += 1) {
        survival *= (safe - k) / (TILE_COUNT - k);
    }
    if (survival <= 0) return 0;
    return Math.floor((edge / survival) * 100) / 100;
}

function round2(value) {
    return Math.round(value * 100) / 100;
}

async function readSettings() {
    const { rows } = await pool.query('SELECT * FROM boom_mines_settings WHERE id = 1');
    const row = rows[0];
    if (!row) {
        return {
                min_bet: DEFAULT_SETTINGS.min_bet,
                max_bet: DEFAULT_SETTINGS.max_bet,
                max_payout: DEFAULT_SETTINGS.max_payout,
                house_edge: DEFAULT_SETTINGS.house_edge,
                enabled: 1
            };
    }
    const gameName = normalizeBoomMineGameName('boom-mines');
    const rtpResult = await pool.query('SELECT rtp FROM game_rtp_settings WHERE game_name = $1', [gameName]);
    if (rtpResult.rows[0]) {
        const rtp = Number(rtpResult.rows[0].rtp);
        if (Number.isFinite(rtp)) row.house_edge = Math.max(0, Math.min(100, 100 - rtp));
    }
    const controlResult = await pool.query('SELECT enabled FROM game_control WHERE game_name = $1', [gameName]);
    if (controlResult.rows[0]) row.enabled = controlResult.rows[0].enabled === 1 ? 1 : 0;
    return row;
}

// ---------- helpers ----------

// `error` is a stable machine-readable code so the client can react to a
// specific failure (the insufficient-balance dialog) without matching on the
// human-facing message text.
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

// Insert into the shared `bets` table so Boom Mines shows up in the same bet
// history and summary the other games use. The table is created here as well so
// this router does not depend on server.js having reached its own CREATE TABLE
// before the first request arrives.
async function ensureBetsTable() {
    try {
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
    } catch (error) {
        console.error('Boom Mines could not ensure bets table:', error.message);
        throw error;
    }
}

// GET /api/boom-mines/config - limits and the payout ladder for every mine count.
// The client never invents a price; it renders whatever the server publishes.
router.get('/config', async (req, res) => {
    try {
        const settings = await readSettings();
        const houseEdge = parseFloat(settings.house_edge) || 0;
        const table = {};
        for (let mines = 1; mines <= 24; mines += 1) {
            const safe = TILE_COUNT - mines;
            const row = [];
            for (let picks = 1; picks <= safe; picks += 1) {
                row.push(multiplierFor(picks, mines, houseEdge));
            }
            table[mines] = row;
        }
        res.json({
            success: true,
            game: { type: GAME_TYPE, name: GAME_NAME, tiles: TILE_COUNT },
            minBet: parseFloat(settings.min_bet) || 0,
            maxBet: parseFloat(settings.max_bet) || 0,
            maxPayout: parseFloat(settings.max_payout) || 0,
            houseEdge,
            enabled: settings.enabled === 1,
            maxMines: 24,
            payout: table
        });
    } catch (error) {
        console.error('Could not load Boom Mines settings:', error.message);
        fail(res, 'Could not load game settings', 500);
    }
});

// POST /api/boom-mines/bet - lock in the mine layout and take the stake.
//
// The stake is validated against the settings row, never against a number the
// client sent, and it is debited inside the same transaction that stores the
// round. A player who closes the tab mid-round keeps the stake and can return to
// it through GET /api/boom-mines/round/:id.
router.post('/bet', async (req, res) => {
    const userId = parseUserId(req.body && req.body.userId);
    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }

    const mineCount = parseInt(req.body && req.body.mineCount, 10);
    const betAmount = round2(parseFloat(req.body && req.body.betAmount));
    if (!Number.isFinite(mineCount) || mineCount < 1 || mineCount > 24) {
        return fail(res, 'Choose between 1 and 24 mines');
    }
    if (!Number.isFinite(betAmount) || betAmount <= 0) {
        return fail(res, 'Enter a valid bet amount');
    }

    try {
        const settings = await readSettings();
        if (settings.enabled !== 1) {
            return fail(res, 'Boom Mines is temporarily closed', 503);
        }
        const minBet = parseFloat(settings.min_bet) || 0;
        const maxBet = parseFloat(settings.max_bet) || 0;
        const maxPayout = parseFloat(settings.max_payout) || 0;
        const houseEdge = parseFloat(settings.house_edge) || 0;
        if (betAmount < minBet) {
            return fail(res, `Minimum bet is ${minBet} ETB`);
        }
        if (betAmount > maxBet) {
            return fail(res, `Maximum bet is ${maxBet} ETB`);
        }

        const safe = TILE_COUNT - mineCount;
        const bestMultiplier = multiplierFor(safe, mineCount, houseEdge);
        const bestWin = round2(Math.min(betAmount * bestMultiplier, maxPayout));

        const risk = await gameRiskLimits.checkDirectGameRisk(pool, userId, 'boom-mines', GAME_TYPE, betAmount);
        if (risk) return fail(res, risk.message, 409, risk.code);
        await ensureBetsTable();

        const client = await pool.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const userResult = await client.query(
                'SELECT id, username FROM users WHERE id = $1 FOR UPDATE',
                [userId]
            );
            const user = userResult.rows[0];
            if (!user) throw Object.assign(new Error('User not found. Please log in again.'), { responseStatus: 404 });

            const activeResult = await client.query(
                "SELECT id FROM boom_mines_rounds WHERE user_id = $1 AND status = 'active' FOR UPDATE",
                [userId]
            );
            if (activeResult.rows[0]) throw Object.assign(new Error('You already have a round in play'), { responseStatus: 400 });

            let wallet;
            try {
                wallet = await chargeGameStake(client, userId, betAmount);
            } catch (error) {
                error.responseStatus = error.responseStatus || error.status || 400;
                error.errorCode = error.errorCode || error.code;
                throw error;
            }
            const newBalance = wallet.balance;

            const serverSeed = crypto.randomBytes(32).toString('hex');
            const serverSeedHash = hashSeed(serverSeed);
            const clientSeed = cleanClientSeed(req.body && req.body.clientSeed);
            const layout = buildMineLayout(serverSeed, clientSeed, 0, mineCount);
            const roundResult = await client.query(
                `INSERT INTO boom_mines_rounds
                 (user_id, username, bet_id, mine_count, bet_amount, mine_layout,
                  server_seed, server_seed_hash, client_seed, nonce, revealed_count,
                  multiplier, status, payout, created_at, updated_at)
                 VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, 0, 0, 0, 'active', 0,
                         CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`,
                [userId, user.username || '', mineCount, betAmount, JSON.stringify(layout),
                    serverSeed, serverSeedHash, clientSeed]
            );
            const roundId = roundResult.rows[0].id;
            const betResult = await client.query(
                `INSERT INTO bets (user_id, username, game_type, game_name, stake_amount, win_amount, actual_win, status, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, 0, 'open', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`,
                [user.id, user.username || '', GAME_TYPE, GAME_NAME, betAmount, bestWin]
            );
            const betId = betResult.rows[0].id;
            await client.query('UPDATE boom_mines_rounds SET bet_id = $1 WHERE id = $2', [betId, roundId]);
            await client.query(
                `INSERT INTO boom_mines_ledger (round_id, user_id, amount, balance_after, kind, note)
                 VALUES ($1, $2, $3, $4, 'bet', $5)`,
                [roundId, userId, -betAmount, newBalance, `Stake - ${mineCount} mines`]
            );
            await client.query('COMMIT');
            transactionStarted = false;
            console.log('💣 Boom Mines round ' + roundId + ' - user ' + userId + ' - ' + betAmount + ' ETB / ' + mineCount + ' mines');
            res.json({
                success: true,
                roundId,
                mineCount,
                safeTiles: safe,
                betAmount,
                balance: newBalance,
                bonusBalance: wallet.bonusBalance,
                serverSeedHash,
                clientSeed,
                firstMultiplier: multiplierFor(1, mineCount, houseEdge),
                maxWin: bestWin
            });
        } catch (error) {
            if (transactionStarted) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Could not roll back Boom Mines bet:', rollbackError.message);
                }
            }
            if (error.responseStatus) return fail(res, error.message, error.responseStatus, error.errorCode);
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('Could not start Boom Mines round:', error.message);
        if (!res.headersSent) fail(res, 'Could not start the round', 500);
    }
});

// POST /api/boom-mines/reveal - open one tile.
//
// Returns only what the player could already see: gem or mine. On a mine the
// full layout is released together with both seeds, so the round can be verified
// after the fact.
router.post('/reveal', async (req, res) => {
    const userId = parseUserId(req.body && req.body.userId);
    const roundId = parseInt(req.body && req.body.roundId, 10);
    const tile = parseInt(req.body && req.body.tile, 10);

    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    if (!Number.isFinite(roundId) || !Number.isFinite(tile) || tile < 0 || tile >= TILE_COUNT) {
        return fail(res, 'Invalid tile');
    }

    let client;
    let transactionStarted = false;
    try {
        const settings = await readSettings();
        const houseEdge = parseFloat(settings.house_edge) || 0;
        const maxPayout = parseFloat(settings.max_payout) || 0;
        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const roundResult = await client.query('SELECT * FROM boom_mines_rounds WHERE id = $1 FOR UPDATE', [roundId]);
        const round = roundResult.rows[0];
        if (!round) throw Object.assign(new Error('Round not found'), { responseStatus: 404 });
        if (Number(round.user_id) !== userId) throw Object.assign(new Error('That round belongs to another player'), { responseStatus: 403 });
        if (round.status !== 'active') throw Object.assign(new Error('This round is already finished'), { responseStatus: 409 });

        const layout = JSON.parse(round.mine_layout);
        const isMine = layout.indexOf(tile) !== -1;
        const revealResult = await client.query(
            'SELECT tile_index FROM boom_mines_reveals WHERE round_id = $1',
            [roundId]
        );
        if (revealResult.rows.some(row => Number(row.tile_index) === tile)) {
            throw Object.assign(new Error('That tile is already open'), { responseStatus: 409 });
        }

        const mineCount = Number(round.mine_count);
        const betAmount = parseFloat(round.bet_amount) || 0;
        if (isMine) {
            await client.query(
                `UPDATE boom_mines_rounds
                 SET revealed_count = revealed_count + 1, multiplier = 0, status = 'lost',
                     payout = 0, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1 AND status = 'active'`,
                [roundId]
            );
            await client.query(
                'INSERT INTO boom_mines_reveals (round_id, nonce, tile_index, is_mine) VALUES ($1, $2, $3, 1)',
                [roundId, round.revealed_count, tile]
            );
            if (round.bet_id) {
                await client.query(
                    `UPDATE bets SET actual_win = 0, status = 'settled', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
                    [round.bet_id]
                );
            }
            await client.query(
                `INSERT INTO boom_mines_ledger (round_id, user_id, amount, balance_after, kind, note)
                 VALUES ($1, $2, 0, 0, 'lost', $3)`,
                [roundId, userId, `Hit a mine with ${mineCount} mines on the board`]
            );
            const userResult = await client.query('SELECT balance FROM users WHERE id = $1', [userId]);
            if (!userResult.rows[0]) throw Object.assign(new Error('Round lost'), { responseStatus: 500 });
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({
                success: true,
                isMine: true,
                tile,
                revealedCount: Number(round.revealed_count) + 1,
                gemsFound: Number(round.revealed_count),
                multiplier: 0,
                balance: parseFloat(userResult.rows[0].balance) || 0,
                mines: layout,
                safeTiles: TILE_COUNT - mineCount,
                betAmount,
                serverSeed: round.server_seed,
                clientSeed: round.client_seed,
                serverSeedHash: round.server_seed_hash
            });
        }

        const picks = Number(round.revealed_count) + 1;
        const multiplier = multiplierFor(picks, mineCount, houseEdge);
        const payout = round2(Math.min(betAmount * multiplier, maxPayout));
        const safe = TILE_COUNT - mineCount;
        const updateResult = await client.query(
            `UPDATE boom_mines_rounds
             SET revealed_count = $1, nonce = $2, multiplier = $3, updated_at = CURRENT_TIMESTAMP
             WHERE id = $4 AND status = 'active'`,
            [picks, picks, multiplier, roundId]
        );
        if (!updateResult.rowCount) throw Object.assign(new Error('This round is already finished'), { responseStatus: 409 });
        await client.query(
            'INSERT INTO boom_mines_reveals (round_id, nonce, tile_index, is_mine) VALUES ($1, $2, $3, 0)',
            [roundId, round.nonce, tile]
        );

        let response;
        if (picks >= safe) {
            response = await creditPayout(client, {
                round, userId, picks, multiplier, payout, force: 'cleared', houseEdge, maxPayout, res
            });
        } else {
            response = {
                success: true,
                isMine: false,
                tile,
                revealedCount: picks,
                multiplier,
                nextMultiplier: picks < safe ? multiplierFor(picks + 1, mineCount, houseEdge) : null,
                gemsFound: picks,
                payout,
                safeTiles: safe
            };
        }
        await client.query('COMMIT');
        transactionStarted = false;
        res.json(response);
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Boom Mines reveal:', rollbackError.message);
            }
        }
        if (!res.headersSent) fail(res, error.message, error.responseStatus || 500, error.errorCode);
    } finally {
        if (client) client.release();
    }
});

// Credit a settled payout. Shared by the manual cash-out and by the automatic
// payout when the last gem is opened.
async function creditPayout(client, opts) {
    const { round, userId, picks, multiplier, payout, force, houseEdge, maxPayout, res } = opts;
    const safe = TILE_COUNT - round.mine_count;
    const note = force === 'cleared'
        ? `Cleared all ${safe} gems`
        : `Cashed out after ${picks} gems`;

    const userResult = await client.query('SELECT balance FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const user = userResult.rows[0];
    if (!user) throw Object.assign(new Error('User not found. Please log in again.'), { responseStatus: 404 });

    const balance = parseFloat(user.balance) || 0;
    const newBalance = round2(balance + payout);
    const balanceResult = await client.query(
        'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND balance = $3',
        [newBalance, userId, balance]
    );
    if (!balanceResult.rowCount) throw Object.assign(new Error('Could not credit the win'), { responseStatus: 500 });

    const roundResult = await client.query(
        `UPDATE boom_mines_rounds
         SET status = 'cashed_out', multiplier = $1, payout = $2, revealed_count = $3, nonce = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $5 AND status = 'active'`,
        [multiplier, payout, picks, picks, round.id]
    );
    if (!roundResult.rowCount) throw Object.assign(new Error('This round is already finished'), { responseStatus: 409 });

    if (round.bet_id) {
        await client.query(
            `UPDATE bets SET actual_win = $1, win_amount = $2, status = 'settled', updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [payout, payout, round.bet_id]
        );
    }

    await client.query(
        'INSERT INTO boom_mines_ledger (round_id, user_id, amount, balance_after, kind, note) VALUES ($1, $2, $3, $4, $5, $6)',
        [round.id, userId, payout, newBalance, 'win', note]
    );
    await client.query(
        `INSERT INTO fund_operations (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
         VALUES ($1, 'GAME_CREDIT', $2, $3, 'system', $4, $5, CURRENT_TIMESTAMP)`,
        [userId, payout, `${GAME_NAME} - ${note}`, balance, newBalance]
    );

    return {
        success: true,
        cashedOut: true,
        auto: force === 'cleared',
        payout,
        multiplier,
        gemsFound: picks,
        balance: newBalance,
        mines: JSON.parse(round.mine_layout),
        safeTiles: safe,
        maxWin: round2(Math.min(parseFloat(round.bet_amount) * multiplierFor(safe, round.mine_count, houseEdge), maxPayout)),
        serverSeed: round.server_seed,
        clientSeed: round.client_seed,
        serverSeedHash: round.server_seed_hash
    };
}

// POST /api/boom-mines/cashout - bank the current multiplier.
//
// A round with no gem opened pays nothing, so it is closed out as a loss rather
// than handing back a stake that was already spent.
router.post('/cashout', async (req, res) => {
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
        const houseEdge = parseFloat(settings.house_edge) || 0;
        const maxPayout = parseFloat(settings.max_payout) || 0;

        client = await pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const roundResult = await client.query('SELECT * FROM boom_mines_rounds WHERE id = $1 FOR UPDATE', [roundId]);
        const round = roundResult.rows[0];
        if (!round) throw Object.assign(new Error('Round not found'), { responseStatus: 404 });
        if (Number(round.user_id) !== userId) throw Object.assign(new Error('That round belongs to another player'), { responseStatus: 403 });
        if (round.status !== 'active') throw Object.assign(new Error('This round is already finished'), { responseStatus: 409 });

        const picks = Number(round.revealed_count);
        if (picks < 1) {
            await client.query(
                `UPDATE boom_mines_rounds SET status = 'lost', multiplier = 0, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
                [roundId]
            );
            if (round.bet_id) {
                await client.query(
                    `UPDATE bets SET actual_win = 0, status = 'settled', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
                    [round.bet_id]
                );
            }
            await client.query(
                `INSERT INTO boom_mines_ledger (round_id, user_id, amount, balance_after, kind, note)
                 VALUES ($1, $2, 0, 0, 'lost', $3)`,
                [roundId, userId, 'Closed before opening a gem']
            );
            const userResult = await client.query('SELECT balance FROM users WHERE id = $1', [userId]);
            if (!userResult.rows[0]) throw Object.assign(new Error('Round closed'), { responseStatus: 500 });
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({
                success: true,
                cashedOut: true,
                empty: true,
                payout: 0,
                multiplier: 0,
                gemsFound: 0,
                balance: parseFloat(userResult.rows[0].balance) || 0,
                mines: JSON.parse(round.mine_layout),
                safeTiles: TILE_COUNT - Number(round.mine_count),
                serverSeed: round.server_seed,
                clientSeed: round.client_seed,
                serverSeedHash: round.server_seed_hash
            });
        }

        const mineCount = Number(round.mine_count);
        const multiplier = multiplierFor(picks, mineCount, houseEdge);
        const payout = round2(Math.min((parseFloat(round.bet_amount) || 0) * multiplier, maxPayout));
        const response = await creditPayout(client, { round, userId, picks, multiplier, payout, houseEdge, maxPayout });
        await client.query('COMMIT');
        transactionStarted = false;
        res.json(response);
    } catch (error) {
        if (transactionStarted && client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Boom Mines cashout:', rollbackError.message);
            }
        }
        if (!res.headersSent) fail(res, error.message, error.responseStatus || 500, error.errorCode);
    } finally {
        if (client) client.release();
    }
});

// GET /api/boom-mines/round/:id - the live round, so a refresh or a dropped
// connection does not cost the player their board.
router.get('/round/:id', async (req, res) => {
    const userId = parseUserId(req.query.userId);
    const roundId = parseInt(req.params.id, 10);

    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }
    if (!Number.isFinite(roundId)) {
        return fail(res, 'Invalid round');
    }

    try {
        const settings = await readSettings();
        const houseEdge = parseFloat(settings.house_edge) || 0;
        const maxPayout = parseFloat(settings.max_payout) || 0;
        const roundResult = await pool.query('SELECT * FROM boom_mines_rounds WHERE id = $1', [roundId]);
        const round = roundResult.rows[0];
        if (!round) return fail(res, 'Round not found', 404);
        if (Number(round.user_id) !== userId) return fail(res, 'That round belongs to another player', 403);
        const revealResult = await pool.query(
            'SELECT tile_index, is_mine FROM boom_mines_reveals WHERE round_id = $1 ORDER BY id ASC',
            [roundId]
        );
        const balanceResult = await pool.query('SELECT balance FROM users WHERE id = $1', [userId]);
        const user = balanceResult.rows[0];
        if (!user) return fail(res, 'Could not read your balance', 500);

        const rows = revealResult.rows;
        const mineCount = Number(round.mine_count);
        const safe = TILE_COUNT - mineCount;
        const active = round.status === 'active';
        const gems = rows.length;
        const lost = rows.some(row => row.is_mine === 1 || row.is_mine === true);
        const finished = !active;
        res.json({
            success: true,
            roundId: round.id,
            status: round.status,
            mineCount,
            safeTiles: safe,
            betAmount: parseFloat(round.bet_amount) || 0,
            balance: parseFloat(user.balance) || 0,
            revealed: rows.map(row => row.tile_index),
            gemsFound: lost ? gems - 1 : gems,
            multiplier: active ? multiplierFor(Math.max(gems, 1), mineCount, houseEdge) : parseFloat(round.multiplier) || 0,
            nextMultiplier: active && gems < safe ? multiplierFor(gems + 1, mineCount, houseEdge) : null,
            payout: parseFloat(round.payout) || 0,
            maxWin: round2(Math.min((parseFloat(round.bet_amount) || 0) * multiplierFor(safe, mineCount, houseEdge), maxPayout)),
            clientSeed: round.client_seed,
            serverSeedHash: round.server_seed_hash,
            serverSeed: finished ? round.server_seed : null,
            mines: finished ? JSON.parse(round.mine_layout) : null,
            createdAt: round.created_at
        });
    } catch (error) {
        console.error('Could not read Boom Mines round:', error.message);
        fail(res, 'Could not read the round', 500);
    }
});

// GET /api/boom-mines/history/:userId - recent rounds for the player.
router.get('/history/:userId', async (req, res) => {
    const userId = parseUserId(req.params.userId);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);

    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }

    try {
        const { rows } = await pool.query(
            `SELECT id, mine_count, bet_amount, revealed_count, multiplier, status, payout, created_at
             FROM boom_mines_rounds WHERE user_id = $1 ORDER BY id DESC LIMIT $2`,
            [userId, limit]
        );
        res.json({ success: true, rounds: rows || [] });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

// GET /api/boom-mines/verify - recompute a finished round from its seeds.
router.get('/verify', (req, res) => {
    const serverSeed = String(req.query.serverSeed || '');
    const clientSeed = String(req.query.clientSeed || '');
    const mineCount = parseInt(req.query.mineCount, 10);

    if (!serverSeed || !clientSeed || !Number.isFinite(mineCount) || mineCount < 1 || mineCount > 24) {
        return fail(res, 'serverSeed, clientSeed and mineCount are required');
    }

    const layout = buildMineLayout(serverSeed, clientSeed, 0, mineCount);
    res.json({
        success: true,
        mineCount,
        mines: layout,
        serverSeedHash: hashSeed(serverSeed),
        hashMatches: hashSeed(serverSeed) === String(req.query.serverSeedHash || hashSeed(serverSeed))
    });
});

// GET /api/boom-mines/active/:userId - the player's open round, if any. Called on
// load so a refresh lands back on the board instead of a fresh bet form.
router.get('/active/:userId', async (req, res) => {
    const userId = parseUserId(req.params.userId);

    if (!userId) {
        return fail(res, 'Log in to play', 401);
    }

    try {
        const { rows } = await pool.query(
            "SELECT id FROM boom_mines_rounds WHERE user_id = $1 AND status = 'active' ORDER BY id DESC LIMIT 1",
            [userId]
        );
        if (!rows[0]) return res.json({ success: true, roundId: null });
        res.json({ success: true, roundId: rows[0].id });
    } catch (error) {
        fail(res, error.message, 500);
    }
});

module.exports = router;
module.exports.buildMineLayout = buildMineLayout;
module.exports.multiplierFor = multiplierFor;
