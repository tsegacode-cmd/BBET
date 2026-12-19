const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const os = require('os');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const QRCode = require('qrcode');

// Load .env before anything reads process.env
require('dotenv').config();

const pg = require('pg');
pg.defaults.ssl = require('./database/postgres-config').getPostgresConfig().ssl;

const dbModule = require('./database/db');
if (!dbModule.pool || typeof dbModule.pool.query !== 'function') {
    throw new Error('Database module did not initialize a PostgreSQL pool.');
}
const authToken = require('./api-modules/auth-token');
const paymentLimits = require('./api-modules/payment-limits');
const levelBingoSettingsAPI = require('./api-modules/level-bingo-settings-api');
const referralAPI = require('./api-modules/referral-api');
const familyEarnAPI = require('./api-modules/family-earn-api');
const { sharedGamePlatformProfit } = require('./api-modules/shared-game-economics');
const agentPortalAPI = require('./api-modules/agent-portal-api');
const corepayStore = require('./api-modules/corepay-store');
const agentManagementAPI = require('./api-modules/agent-management-api');
const agentChildStore = require('./api-modules/agent-child-store');
const pageContentAPI = require('./api-modules/page-content-api');
const siteSettingsAPI = require('./api-modules/site-settings-api');
const accountAuthConfig = require('./api-modules/account-auth-config');
const bettingApiSettingsAPI = require('./api-modules/betting-api-settings');
const textbeePaymentAPI = require('./api-modules/textbee-payment-api');
const paymentVerificationAPI = require('./api-modules/payment-verification');
const providerAPI = require('./api-modules/provider-api');
const sportResultMapping = require('./api-modules/sport-result-mapping');
const { calculateLiveOdds } = require('./api-modules/live-sport-odds');
const { CORE_ODDS_API_MARKETS, mapTheOddsApiEvent } = require('./api-modules/sport-own-odds');
const { normalizeEthiopianPhone } = require('./api-modules/ethiopian-phone');
const dialogConfigAPI = require('./api-modules/dialog-config-api');
const cache = require('./api-modules/optional-cache');
const storage = require('./api-modules/object-storage');
const { sendInlineFile } = require('./api-modules/inline-file');
const { chargeGameStake } = require('./api-modules/game-wallet');
const sportCashoutEngine = require('./api-modules/sport-cashout-engine');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const SITE_TITLE_SCRIPT_VERSION = '20261113212200';
const FILE_UPLOAD_ASSET_VERSION = '20261205-upload-control-1';

const LEGACY_SITE_NAMES = [
    'Gobes Games',
    'Gobes',
    'Gobez Games',
    'Gobez',
    'Kasa Games',
    'Kasa',
    'Kassa Games',
    'Kassa',
    'Selam Games',
    'BETKI BET ETHIOPIA'
];

function escapeRegExp(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeHtml(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function replaceLegacySiteName(value, siteName) {
    if (typeof value !== 'string') return '';
    const configuredName = typeof siteName === 'string' ? siteName : '';
    const names = LEGACY_SITE_NAMES.slice();
    if (configuredName) names.push(configuredName);
    names.sort((left, right) => right.length - left.length);
    const namePattern = new RegExp(`\\b(?:${names.map(escapeRegExp).join('|')})\\b`, 'gi');
    return value.replace(namePattern, match =>
        configuredName && match.toLowerCase() === configuredName.toLowerCase()
            ? escapeHtml(match)
            : configuredName ? escapeHtml(configuredName) : '');
}

function applyConfiguredSiteName(html, siteName) {
    if (typeof html !== 'string') return '';
    const configuredName = typeof siteName === 'string' ? siteName : '';
    const replaceConfiguredName = value => replaceLegacySiteName(value, configuredName);
    let brandedHtml = html.replace(/(<title\b[^>]*>)([\s\S]*?)(<\/title\s*>)/gi, (_match, open, title, close) => {
        let nextTitle = replaceConfiguredName(title);
        if (!configuredName) nextTitle = nextTitle.replace(/^\s*[-|–—]\s*|\s*[-|–—]\s*$/g, '').trim();
        return `${open}${nextTitle}${close}`;
    });

    return brandedHtml.replace(
        /(<(?!html\b)([a-z][\w:-]*)\b(?=[^>]*\bdata-site-brand-name\b)[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
        (_match, open, _tagName, content, close) => `${open}${replaceConfiguredName(content)}${close}`
    );
}

function injectSiteTitleScript(html) {
    html = applyConfiguredSiteName(html, '');
    const scriptSource = `/public/js/site-title.js?v=${SITE_TITLE_SCRIPT_VERSION}`;
    if (/<script\b[^>]*\bsrc=["'][^"']*site-title\.js(?:\?[^"']*)?["']/i.test(html)) {
        return html;
    }
    return html.replace(/<\/head>/i, `    <script defer src="${scriptSource}"></script>\n</head>`);
}

function injectFileUploadAssets(html) {
    const stylesheetSource = `/public/css/file-upload.css?v=${FILE_UPLOAD_ASSET_VERSION}`;
    const scriptSource = `/public/js/file-upload.js?v=${FILE_UPLOAD_ASSET_VERSION}`;
    let assets = '';

    if (!/<link\b[^>]*href=["'][^"']*\/public\/css\/file-upload\.css(?:\?[^"']*)?["']/i.test(html)) {
        assets += `    <link rel="stylesheet" href="${stylesheetSource}">\n`;
    }
    if (!/<script\b[^>]*src=["'][^"']*\/public\/js\/file-upload\.js(?:\?[^"']*)?["']/i.test(html)) {
        assets += `    <script defer src="${scriptSource}"></script>\n`;
    }

    return assets ? html.replace(/<\/head>/i, `${assets}</head>`) : html;
}

function injectSharedPageAssets(html) {
    return injectFileUploadAssets(injectSiteTitleScript(html));
}

function serveBrandedHtml(filePath, res, next) {
    fs.readFile(filePath, 'utf8', (error, html) => {
        if (error) return next(error);
        res.set('Cache-Control', 'no-cache');
        return res.type('html').send(injectSharedPageAssets(html));
    });
}

// Request timeout middleware
const REQUEST_TIMEOUT = 25000;
app.use((req, res, next) => {
    const timeout = setTimeout(() => {
        if (res.headersSent) return;
        console.error(`⏱️ Request timeout: ${req.method} ${req.path}`);
        return res.status(504).json({ success: false, message: 'Request timeout - server took too long to respond' });
    }, REQUEST_TIMEOUT);
    
    res.on('finish', () => clearTimeout(timeout));
    res.on('close', () => clearTimeout(timeout));
    next();
});

// Use the PostgreSQL pool for main database operations
const db = dbModule.db;

// Export database functions for other modules
const dbRunWithRetry = dbModule.dbRun;
const dbGetWithRetry = dbModule.dbGet;
const dbAllWithRetry = dbModule.dbAll;
const dbTransaction = dbModule.dbTransaction;

async function getSignupBonusAmount(transaction) {
    await ensureRootFinanceTables();
    const settings = await transaction.get(
        'SELECT enabled, amount FROM initial_fund_settings ORDER BY id DESC LIMIT 1'
    );
    if (!settings || !(settings.enabled === true || Number(settings.enabled) === 1)) return 0;
    const amount = Number(settings.amount);
    return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;
}

async function recordSignupBonus(transaction, userId, username, amount) {
    if (!(amount > 0)) return;
    await transaction.run(
        'UPDATE users SET bonus_balance = bonus_balance + $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [amount, userId]
    );
    await transaction.run(`INSERT INTO transactions
        (user_id, username, transaction_type, amount, method, reference,
         balance_before, balance_after, status, created_at)
        VALUES ($1, $2, 'initial_fund_bonus', $3, 'bonus_wallet', 'signup-bonus', 0, $3,
                'completed', CURRENT_TIMESTAMP)`,
    [userId, username, amount]);
}

async function getTableColumns(tableName) {
    const rows = await dbAllWithRetry(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
    );
    return Array.isArray(rows) ? rows.map(row => ({ name: row.column_name })) : [];
}

let leaderboardHistoryReady;
function ensureLeaderboardHistory() {
    if (!leaderboardHistoryReady) {
        leaderboardHistoryReady = dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_game_history (
            id BIGSERIAL PRIMARY KEY,
            source_key TEXT NOT NULL UNIQUE,
            user_id BIGINT NOT NULL,
            username TEXT NOT NULL,
            stake_amount INTEGER NOT NULL,
            game_type TEXT NOT NULL,
            room_id TEXT,
            round_number INTEGER,
            player_count INTEGER NOT NULL DEFAULT 0,
            won INTEGER NOT NULL DEFAULT 0,
            prize_amount REAL NOT NULL DEFAULT 0,
            played_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, []).then(() => dbRun(
            'CREATE INDEX IF NOT EXISTS idx_leaderboard_history_played ON leaderboard_game_history(played_at, stake_amount)',
            []
        )).then(async () => getTableColumns('leaderboard_game_history')).then(columns => {
            if (columns.some(column => column.name === 'player_count')) return;
            return dbRun('ALTER TABLE leaderboard_game_history ADD COLUMN IF NOT EXISTS player_count INTEGER NOT NULL DEFAULT 0', []);
        }).then(async () => getTableColumns('leaderboard_players')).then(columns => {
            if (columns.some(column => column.name === 'user_id')) return;
            return dbRun('ALTER TABLE leaderboard_players ADD COLUMN IF NOT EXISTS user_id BIGINT', []);
        }).then(() => dbRun(
            `CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_players_user_stake
             ON leaderboard_players(user_id, stake_amount) WHERE user_id IS NOT NULL`,
            []
        )        ).then(() => ensureLeaderboardPayoutTables()).then(() => dbGet(
            `SELECT table_name AS name
             FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = 'bets'`,
            []
        )).then(betsTable => {
            if (!betsTable) return;
            return dbRun(`INSERT INTO leaderboard_game_history
                (source_key, user_id, username, stake_amount, game_type, won, prize_amount, played_at)
                SELECT 'bet:' || b.id, b.user_id,
                       COALESCE(NULLIF(b.username, ''), u.username, CAST(b.user_id AS TEXT)),
                       CAST(b.stake_amount AS INTEGER), COALESCE(NULLIF(b.game_type, ''), 'game'),
                       CASE WHEN COALESCE(b.actual_win, 0) > 0 THEN 1 ELSE 0 END,
                       GREATEST(COALESCE(b.actual_win, 0), 0),
                       COALESCE(b.updated_at, b.created_at, CURRENT_TIMESTAMP)
                FROM bets b
                LEFT JOIN users u ON u.id = b.user_id
                WHERE CAST(b.stake_amount AS INTEGER) > 0
                  AND CAST(b.stake_amount AS REAL) = CAST(b.stake_amount AS INTEGER)
                  AND LOWER(COALESCE(b.status, '')) NOT IN ('open', 'pending')
                ON CONFLICT (source_key) DO NOTHING`, []);
        }).then(() => {
            const totals = dbGetAll(`SELECT user_id, username, stake_amount,
                    COUNT(*) AS games,
                    SUM(won) AS wins,
                    ROUND(100.0 * SUM(won) / COUNT(*), 2) AS win_rate,
                    SUM(prize_amount) AS prize_amount,
                    MAX(played_at) AS last_played
                FROM leaderboard_game_history h
                GROUP BY user_id, username, stake_amount`, []);
            return totals.then(players => Promise.all(players.map(player => dbGet(
                'SELECT id FROM leaderboard_players WHERE user_id = ? AND stake_amount = ?',
                [player.user_id, player.stake_amount]
            ).then(existing => {
                if (existing) {
                    return dbRun(`UPDATE leaderboard_players SET username = ?, wins = ?, games = ?,
                        win_rate = ?, prize_amount = ?, status = 'active', last_played = ?, updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?`, [
                        player.username, player.wins, player.games, player.win_rate,
                        player.prize_amount, player.last_played, existing.id
                    ]);
                }
                return dbRun(`INSERT INTO leaderboard_players
                    (user_id, username, stake_amount, wins, games, win_rate, prize_amount, status, last_played)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`, [
                    player.user_id, player.username, player.stake_amount, player.wins,
                    player.games, player.win_rate, player.prize_amount, player.last_played
                ]);
            }))));
        }).catch(error => {
            leaderboardHistoryReady = null;
            throw error;
        });
    }
    return leaderboardHistoryReady;
}

const leaderboardStakes = [10, 20, 100];
const leaderboardPeriodDurations = {
    daily: 24 * 60 * 60 * 1000,
    '2days': 2 * 24 * 60 * 60 * 1000,
    '3days': 3 * 24 * 60 * 60 * 1000,
    '4days': 4 * 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000,
    monthly: 30 * 24 * 60 * 60 * 1000,
    never: null
};
let leaderboardPayoutTablesReady;

function ensureLeaderboardPayoutTables() {
    if (!leaderboardPayoutTablesReady) {
        leaderboardPayoutTablesReady = dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_period_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            period_start TEXT NOT NULL,
            period_end TEXT,
            reset_period TEXT NOT NULL
        )`, []).then(() => dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_settlements (
            id BIGSERIAL PRIMARY KEY,
            period_start TEXT NOT NULL,
            period_end TEXT NOT NULL,
            stake_amount INTEGER NOT NULL,
            pool_amount REAL NOT NULL,
            awarded_amount REAL NOT NULL DEFAULT 0,
            rollover_amount REAL NOT NULL DEFAULT 0,
            winners_count INTEGER NOT NULL DEFAULT 0,
            distribution_method TEXT NOT NULL,
            settled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(period_start, stake_amount)
        )`, [])).then(() => dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_awards (
            id BIGSERIAL PRIMARY KEY,
            settlement_id BIGINT NOT NULL,
            period_start TEXT NOT NULL,
            user_id BIGINT NOT NULL,
            username TEXT NOT NULL,
            stake_amount INTEGER NOT NULL,
            rank_position INTEGER NOT NULL,
            amount REAL NOT NULL,
            popup_seen_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(period_start, user_id, stake_amount)
        )`, [])).then(() => dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_announcements (
            id BIGSERIAL PRIMARY KEY,
            settlement_id BIGINT NOT NULL UNIQUE,
            stake_amount INTEGER NOT NULL,
            period_start TEXT NOT NULL,
            message TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, [])).then(() => dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_point_purchases (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            period_start TEXT NOT NULL,
            amount_etb REAL NOT NULL,
            points INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, [])).then(() => dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_stake_settings (
            stake_amount INTEGER PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 1,
            prize_pool REAL NOT NULL DEFAULT 0,
            distribution_method TEXT NOT NULL DEFAULT 'decreasing',
            distribution_weights TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, [])).then(() => dbRun('CREATE INDEX IF NOT EXISTS idx_leaderboard_awards_user_seen ON leaderboard_awards(user_id, popup_seen_at)', [])).then(() => {
            const migrations = [];
            migrations.push(dbRun(
                'CREATE INDEX IF NOT EXISTS idx_leaderboard_point_purchases_user_period ON leaderboard_point_purchases(user_id, period_start)',
                []
            ));
            for (const stake of leaderboardStakes) {
                for (const [column, definition] of [
                    [`prize_pool_${stake}`, 'REAL NOT NULL DEFAULT 0'],
                    [`distribution_${stake}`, "TEXT NOT NULL DEFAULT 'decreasing'"],
                    [`distribution_weights_${stake}`, "TEXT NOT NULL DEFAULT ''"]
                ]) {
                    migrations.push(dbRun(`ALTER TABLE leaderboard_settings ADD COLUMN IF NOT EXISTS ${column} ${definition}`, [])
                        .catch(error => {
                            if (!/duplicate column name/i.test(error.message)) throw error;
                        }));
                }
            }
            return Promise.all(migrations);
        }).then(async () => {
            const settings = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
            await Promise.all(leaderboardStakes.map(stake => dbRun(`INSERT INTO leaderboard_stake_settings
                (stake_amount, enabled, prize_pool, distribution_method, distribution_weights)
                VALUES (?, 1, ?, ?, ?) ON CONFLICT (stake_amount) DO NOTHING`, [
                stake,
                Math.max(0, Number(settings && settings[`prize_pool_${stake}`]) || 0),
                settings && settings[`distribution_${stake}`] || 'decreasing',
                settings && settings[`distribution_weights_${stake}`] || ''
            ])));
        }).catch(error => {
            leaderboardPayoutTablesReady = null;
            throw error;
        });
    }
    return leaderboardPayoutTablesReady;
}

async function getLeaderboardPeriodState(resetPeriod) {
    await ensureLeaderboardPayoutTables();
    let state = await dbGet('SELECT * FROM leaderboard_period_state WHERE id = 1', []);
    if (state && (state.period_end === '' || state.period_end == null)) {
        const duration = leaderboardPeriodDurations[resetPeriod];
        const periodEnd = duration == null
            ? null
            : new Date(Date.now() + duration).toISOString();
        await dbRun(
            'UPDATE leaderboard_period_state SET period_end = ?, reset_period = ? WHERE id = 1',
            [periodEnd, resetPeriod]
        );
        state = await dbGet('SELECT * FROM leaderboard_period_state WHERE id = 1', []);
    }
    if (!state) {
        const now = new Date();
        const duration = leaderboardPeriodDurations[resetPeriod];
        const start = now.toISOString();
        const end = duration == null ? null : new Date(now.getTime() + duration).toISOString();
        await dbRun(`INSERT INTO leaderboard_period_state (id, period_start, period_end, reset_period)
            VALUES (1, ?, ?, ?) ON CONFLICT (id) DO NOTHING`, [start, end, resetPeriod]);
        state = await dbGet('SELECT * FROM leaderboard_period_state WHERE id = 1', []);
    }

    return state;
}

async function getLeaderboardStakeSettings(enabledOnly = false) {
    await ensureLeaderboardPayoutTables();
    const rows = await dbGetAll(`SELECT stake_amount, enabled, prize_pool, distribution_method, distribution_weights
        FROM leaderboard_stake_settings ${enabledOnly ? 'WHERE enabled = 1' : ''}
        ORDER BY stake_amount ASC`, []);
    if (!rows.length) {
        return leaderboardStakes.map(stake => ({
            stake_amount: stake,
            enabled: 1,
            prize_pool: 0,
            distribution_method: 'decreasing',
            distribution_weights: ''
        }));
    }
    if (enabledOnly && !rows.some(row => Number(row.enabled) === 1)) {
        return leaderboardStakes.map(stake => ({
            stake_amount: stake,
            enabled: 1,
            prize_pool: 0,
            distribution_method: 'decreasing',
            distribution_weights: ''
        }));
    }
    if (!enabledOnly && !rows.some(row => Number(row.enabled) === 1)) {
        return leaderboardStakes.map(stake => ({
            stake_amount: stake,
            enabled: 1,
            prize_pool: 0,
            distribution_method: 'decreasing',
            distribution_weights: ''
        }));
    }
    return rows;
}

async function ensureLeaderboardGameSettings() {
    await ensureLeaderboardPayoutTables();
    await dbRun(`CREATE TABLE IF NOT EXISTS leaderboard_game_settings (
        game_type TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        minimum_players INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`, []);
    await dbRun(`ALTER TABLE leaderboard_game_settings ADD COLUMN IF NOT EXISTS minimum_players INTEGER NOT NULL DEFAULT 1`, [])
        .catch(error => {
            if (!/duplicate column name/i.test(error.message)) throw error;
        });
    for (const gameType of ['bingo', 'speedBingo', 'spinwin']) {
        await dbRun(`INSERT INTO leaderboard_game_settings (game_type, enabled)
            VALUES (?, 1) ON CONFLICT (game_type) DO NOTHING`, [gameType]);
    }
    await dbRun(`INSERT INTO leaderboard_game_settings (game_type, enabled)
        SELECT DISTINCT TRIM(game_type), 1
        FROM leaderboard_game_history
        WHERE TRIM(COALESCE(game_type, '')) <> ''
        ON CONFLICT (game_type) DO NOTHING`, []);
    return dbGetAll(`SELECT game_type, enabled, minimum_players
        FROM leaderboard_game_settings
        ORDER BY LOWER(game_type) ASC`, []);
}

function leaderboardGameHistoryFilter(gameTypes, column = 'game_type') {
    if (!gameTypes.length) return { sql: ' AND 0 = 1', params: [] };
    return {
        sql: ` AND ${column} IN (${gameTypes.map(() => '?').join(', ')})`,
        params: gameTypes
    };
}

function leaderboardQualificationFilter(configuredGames, column = 'game_type') {
    const enabledGames = (configuredGames || []).filter(game => Number(game.enabled) === 1);
    if (!enabledGames.length) return { sql: ' AND 0 = 1', params: [] };
    const playerCountColumn = column.includes('.') ? column.replace(/\.game_type$/, '.player_count') : 'player_count';
    const clauses = enabledGames.map(game => {
        const minimum = Math.max(1, Math.min(600, Number(game.minimum_players) || 1));
        return `((${column} = ? AND (${playerCountColumn} >= ? OR (${playerCountColumn} = 0 AND ? = 1))))`;
    });
    const params = enabledGames.flatMap(game => [
        String(game.game_type),
        Math.max(1, Math.min(600, Number(game.minimum_players) || 1)),
        Math.max(1, Math.min(600, Number(game.minimum_players) || 1))
    ]);
    return { sql: ` AND (${clauses.join(' OR ')})`, params };
}

function calculateLeaderboardAwards(poolAmount, winnerCount, method, configuredWeights, maximumWinners) {
    if (winnerCount < 1 || poolAmount <= 0) return [];
    const count = Math.min(winnerCount, maximumWinners);
    let weights;
    if (method === 'equal') {
        weights = Array(count).fill(1);
    } else if (method === 'topHeavy') {
        const remainingWeight = count > 3 ? 30 / (count - 3) : 0;
        weights = Array.from({ length: count }, (_, index) =>
            index === 0 ? 30 : index === 1 ? 25 : index === 2 ? 15 : remainingWeight
        );
    } else if (method === 'custom') {
        const parsed = String(configuredWeights || '').split(',')
            .map(value => Number(value.trim()))
            .filter(value => Number.isFinite(value) && value > 0);
        weights = Array.from({ length: count }, (_, index) => parsed[index] || parsed[parsed.length - 1] || 1);
    } else {
        weights = Array.from({ length: count }, (_, index) => count - index);
    }
    const weightTotal = weights.reduce((total, weight) => total + weight, 0);
    let distributed = 0;
    return weights.map((weight, index) => {
        const amount = index === weights.length - 1
            ? Math.round((poolAmount - distributed) * 100) / 100
            : Math.round((poolAmount * weight / weightTotal) * 100) / 100;
        distributed += amount;
        return amount;
    });
}

async function settleLeaderboardPeriod(state, settings, settledAt = new Date()) {
    const end = state.period_end;
    if (!end) return false;
    const periodStart = state.period_start;
    const endDate = new Date(end);
    const winnerLimit = Math.min(50, Math.max(1, Number(settings.max_players_shown) || 10));
    const rankingColumns = {
        wins: 'wins DESC, winnings DESC',
        winrate: 'win_rate DESC, wins DESC',
        earnings: 'winnings DESC, wins DESC',
        games: 'games DESC, wins DESC'
    };
    const orderBy = rankingColumns[settings.ranking_method] || rankingColumns.wins;
    const configuredStakes = await getLeaderboardStakeSettings(true);
    const configuredGames = await ensureLeaderboardGameSettings();
    const gameFilter = leaderboardQualificationFilter(configuredGames);

    await dbTransaction(async transaction => {
        for (const stakeSetting of configuredStakes) {
            const stake = Number(stakeSetting.stake_amount);
            const existingSettlement = await transaction.get(
                'SELECT id FROM leaderboard_settlements WHERE period_start = ? AND stake_amount = ?',
                [periodStart, stake]
            );
            if (existingSettlement) continue;

            const priorRollover = await transaction.get(
                'SELECT COALESCE(rollover_amount, 0) AS amount FROM leaderboard_settlements WHERE stake_amount = ? ORDER BY id DESC LIMIT 1',
                [stake]
            );
            const configuredPool = Math.max(0, Number(stakeSetting.prize_pool) || 0);
            const poolAmount = Math.round((configuredPool + (Number(priorRollover && priorRollover.amount) || 0)) * 100) / 100;
            const players = await transaction.all(`WITH game_stats AS (
                    SELECT h.user_id, MAX(h.username) AS username, COUNT(*) AS games,
                        SUM(h.won) AS wins,
                        ROUND(100.0 * SUM(h.won) / COUNT(*), 2) AS win_rate,
                        SUM(CASE WHEN h.won = 1 THEN h.prize_amount ELSE 0 END) AS winnings
                    FROM leaderboard_game_history h
                    WHERE h.stake_amount = ?${gameFilter.sql}
                        AND CAST(h.played_at AS TIMESTAMPTZ) >= CAST(? AS TIMESTAMPTZ) AND CAST(h.played_at AS TIMESTAMPTZ) < CAST(? AS TIMESTAMPTZ)
                    GROUP BY h.user_id
                ), purchased_points AS (
                    SELECT user_id, SUM(points) AS purchased_points
                    FROM leaderboard_point_purchases
                    WHERE period_start = ?
                    GROUP BY user_id
                )
                SELECT u.id AS userId, COALESCE(game_stats.username, u.username) AS username,
                    COALESCE(game_stats.games, 0) AS games,
                    COALESCE(game_stats.wins, 0) AS wins,
                    COALESCE(game_stats.win_rate, 0) AS win_rate,
                    COALESCE(game_stats.winnings, 0) AS winnings,
                    COALESCE(game_stats.games, 0) + COALESCE(purchased_points.purchased_points, 0) AS points
                FROM users u
                LEFT JOIN game_stats ON game_stats.user_id = u.id
                LEFT JOIN purchased_points ON purchased_points.user_id = u.id
                WHERE (game_stats.user_id IS NOT NULL OR purchased_points.user_id IS NOT NULL)
                    AND COALESCE(game_stats.games, 0) + COALESCE(purchased_points.purchased_points, 0) >= ?
                    AND COALESCE(game_stats.win_rate, 0) >= ?
                ORDER BY points DESC, ${orderBy}, wins DESC,
                    LOWER(COALESCE(game_stats.username, u.username)) ASC
                LIMIT ?`, [
                stake, ...gameFilter.params, periodStart, end, periodStart,
                Math.max(1, Number(settings.min_rounds_qualify) || 1),
                Math.max(0, Math.min(100, Number(settings.min_win_rate) || 0)), winnerLimit
            ]);
            const eligible = players.filter(player =>
                Number.isInteger(Number(player.userId)) && Number(player.userId) > 0
            );
            const distribution = stakeSetting.distribution_method || 'decreasing';
            const configuredWeights = stakeSetting.distribution_weights || '';
            const shares = calculateLeaderboardAwards(poolAmount, eligible.length, distribution, configuredWeights, winnerLimit);
            const awardPlan = [];
            for (let index = 0; index < shares.length; index++) {
                const player = eligible[index];
                const account = await transaction.get('SELECT balance FROM users WHERE id = ?', [Number(player.userId)]);
                if (account && shares[index] > 0) {
                    awardPlan.push({ player, rank: index + 1, amount: shares[index] });
                }
            }
            const plannedAmount = Math.round(awardPlan.reduce((total, award) => total + award.amount, 0) * 100) / 100;
            const rolloverAmount = Math.round(Math.max(0, poolAmount - plannedAmount) * 100) / 100;
            const created = await transaction.run(`INSERT INTO leaderboard_settlements
                (period_start, period_end, stake_amount, pool_amount, awarded_amount, rollover_amount, winners_count, distribution_method, settled_at)
                VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?) RETURNING id`,
            [periodStart, end, stake, poolAmount, rolloverAmount, distribution, settledAt.toISOString()]);
            const settlementId = Number(created.id);
            const winners = [];

            for (const award of awardPlan) {
                const { player, rank, amount } = award;
                const account = await transaction.get('SELECT balance FROM users WHERE id = ?', [Number(player.userId)]);
                if (!account) continue;
                const currentBalance = Math.round((Number(account.balance) || 0) * 100) / 100;
                const newBalance = Math.round((currentBalance + amount) * 100) / 100;
                const changed = await transaction.run(
                    'UPDATE users SET balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    [newBalance, Number(player.userId)]
                );
                if (changed.changes !== 1) {
                    throw new Error(`Could not credit leaderboard prize to player ${player.userId}.`);
                }
                await transaction.run(
                    `UPDATE leaderboard_settlements SET awarded_amount = awarded_amount + ?,
                        rollover_amount = GREATEST(0, rollover_amount - ?), winners_count = winners_count + 1
                     WHERE id = ?`,
                    [amount, amount, settlementId]
                );
                await transaction.run(
                    `INSERT INTO fund_operations
                     (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                     VALUES (?, 'LEADERBOARD_PRIZE', ?, ?, 'system', ?, ?, CURRENT_TIMESTAMP)`,
                    [Number(player.userId), amount, `${stake} ETB leaderboard prize, rank ${rank}`, currentBalance, newBalance]
                );
                await transaction.run(`INSERT INTO leaderboard_awards
                    (settlement_id, period_start, user_id, username, stake_amount, rank_position, amount)
                    VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [settlementId, periodStart, Number(player.userId), player.username, stake, rank, amount]);
                winners.push({ rank, username: player.username, amount });
            }

            const awardedAmount = Math.round(winners.reduce((total, winner) => total + winner.amount, 0) * 100) / 100;
            if (!awardPlan.length) {
                await transaction.run(`UPDATE leaderboard_settlements SET rollover_amount = ?, settled_at = ?
                    WHERE id = ?`, [poolAmount, settledAt.toISOString(), settlementId]);
            } else if (Math.abs(plannedAmount - awardedAmount) > 0.001) {
                throw new Error(`Leaderboard payout total mismatch for stake ${stake}.`);
            }
            if (winners.length) {
                const winnerText = winners.map(winner =>
                    `${winner.rank}. ${winner.username} (${winner.amount.toLocaleString()} ETB)`
                ).join(', ');
                await transaction.run(`INSERT INTO leaderboard_announcements
                    (settlement_id, stake_amount, period_start, message, expires_at)
                    VALUES (?, ?, ?, ?, (CAST(? AS TIMESTAMPTZ) + INTERVAL '24 hours'))`,
                [settlementId, stake, periodStart, `${stake} ETB leaderboard winners: ${winnerText}`, settledAt.toISOString()]);
            }
        }

        const nextPeriod = settings.reset_period;
        const duration = leaderboardPeriodDurations[nextPeriod];
        const nextStart = endDate.toISOString();
        const nextEnd = duration == null ? null : new Date(endDate.getTime() + duration).toISOString();
        await transaction.run(`UPDATE leaderboard_period_state
            SET period_start = ?, period_end = ?, reset_period = ? WHERE id = 1`,
        [nextStart, nextEnd, nextPeriod]);
    });
    return true;
}

let leaderboardSettlementCheckPromise;
function runLeaderboardSettlementCheck() {
    if (leaderboardSettlementCheckPromise) return leaderboardSettlementCheckPromise;
    const check = (async () => {
        await ensureLeaderboardHistory();
        await syncLeaderboardBetHistory();
        const settings = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const resetPeriod = settings && settings.reset_period || 'daily';
        let state = await getLeaderboardPeriodState(resetPeriod);
        if (state.reset_period !== resetPeriod) {
            const now = new Date();
            const duration = leaderboardPeriodDurations[resetPeriod];
            await dbRun(`UPDATE leaderboard_period_state SET period_start = ?, period_end = ?, reset_period = ? WHERE id = 1`,
                [now.toISOString(), duration == null ? null : new Date(now.getTime() + duration).toISOString(), resetPeriod]);
            return;
        }
        if (!state.period_end || new Date(state.period_end).getTime() > Date.now()) return;
        const effectiveSettings = settings || {
            min_rounds_qualify: 10, min_win_rate: 50, max_players_shown: 10,
            ranking_method: 'wins', reset_period: 'daily'
        };
        for (let runs = 0; runs < 100 && state.period_end && new Date(state.period_end).getTime() <= Date.now(); runs++) {
            await settleLeaderboardPeriod(state, effectiveSettings);
            state = await dbGet('SELECT * FROM leaderboard_period_state WHERE id = 1', []);
        }
    })();
    leaderboardSettlementCheckPromise = check;
    return check.finally(() => {
        if (leaderboardSettlementCheckPromise === check) leaderboardSettlementCheckPromise = null;
    });
}

let leaderboardSettlementTimer;
function startLeaderboardSettlementScheduler() {
    if (leaderboardSettlementTimer) return;
    leaderboardSettlementTimer = setInterval(() => {
        runLeaderboardSettlementCheck().catch(error =>
            console.error('Could not process scheduled leaderboard payouts:', error.message)
        );
    }, 30 * 1000);
    leaderboardSettlementTimer.unref();
    runLeaderboardSettlementCheck().catch(error =>
        console.error('Could not initialize scheduled leaderboard payouts:', error.message)
    );
}

let leaderboardBetHistorySyncPromise;
let leaderboardBetHistorySyncedAt = 0;
async function syncLeaderboardBetHistory() {
    if (leaderboardBetHistorySyncPromise) return leaderboardBetHistorySyncPromise;
    if (Date.now() - leaderboardBetHistorySyncedAt < 5000) return;

    leaderboardBetHistorySyncPromise = (async () => {
        const betsTable = await dbGet(
            `SELECT table_name AS name
             FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = 'bets'`,
            []
        );
        if (!betsTable) return;

        const imported = await dbRun(`INSERT INTO leaderboard_game_history
        (source_key, user_id, username, stake_amount, game_type, won, prize_amount, played_at)
        SELECT 'bet:' || b.id, b.user_id,
               COALESCE(NULLIF(b.username, ''), u.username, CAST(b.user_id AS TEXT)),
               CAST(b.stake_amount AS INTEGER), COALESCE(NULLIF(b.game_type, ''), 'game'),
               CASE WHEN COALESCE(b.actual_win, 0) > 0 THEN 1 ELSE 0 END,
               GREATEST(COALESCE(b.actual_win, 0), 0),
               COALESCE(b.updated_at, b.created_at, CURRENT_TIMESTAMP)
        FROM bets b
        LEFT JOIN users u ON u.id = b.user_id
        WHERE CAST(b.stake_amount AS INTEGER) > 0
          AND CAST(b.stake_amount AS REAL) = CAST(b.stake_amount AS INTEGER)
          AND LOWER(COALESCE(b.status, '')) NOT IN ('open', 'pending')
        ON CONFLICT (source_key) DO NOTHING`, []);
        if (!imported.changes) return;

        const players = await dbGetAll(`SELECT user_id, username, stake_amount,
            COUNT(*) AS games, SUM(won) AS wins,
            ROUND(100.0 * SUM(won) / COUNT(*), 2) AS win_rate,
            SUM(prize_amount) AS prize_amount, MAX(played_at) AS last_played
        FROM leaderboard_game_history
        GROUP BY user_id, username, stake_amount`, []);
        await Promise.all(players.map(async player => {
            const existing = await dbGet(
            'SELECT id FROM leaderboard_players WHERE user_id = ? AND stake_amount = ?',
            [player.user_id, player.stake_amount]
            );
            if (existing) {
                await dbRun(`UPDATE leaderboard_players SET username = ?, wins = ?, games = ?,
                win_rate = ?, prize_amount = ?, status = 'active', last_played = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?`, [
                    player.username, player.wins, player.games, player.win_rate,
                    player.prize_amount, player.last_played, existing.id
                ]);
            } else {
                await dbRun(`INSERT INTO leaderboard_players
                (user_id, username, stake_amount, wins, games, win_rate, prize_amount, status, last_played)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`, [
                    player.user_id, player.username, player.stake_amount, player.wins,
                    player.games, player.win_rate, player.prize_amount, player.last_played
                ]);
            }
        }));
    })();
    try {
        await leaderboardBetHistorySyncPromise;
        leaderboardBetHistorySyncedAt = Date.now();
    } finally {
        leaderboardBetHistorySyncPromise = null;
    }
}

module.exports.db = db;
module.exports.dbRunWithRetry = dbRunWithRetry;
module.exports.dbGetWithRetry = dbGetWithRetry;
module.exports.dbAllWithRetry = dbAllWithRetry;
module.exports.dbTransaction = dbTransaction;

console.log('✅ PostgreSQL database pool initialized');

// Get network IP for mobile access
function getNetworkIP() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return 'localhost';
}

// Middleware
app.use(cors({
    origin(origin, callback) {
        if (!origin) return callback(null, true);

        try {
            const parsedOrigin = new URL(origin);
            const allowedPorts = new Set(['', '3000', '3100', '4175']);
            const hostname = parsedOrigin.hostname;
            const localHost = hostname === 'localhost' ||
                hostname === '::1' ||
                hostname === '[::1]' ||
                /^127\./.test(hostname) ||
                /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hostname);
            const localProtocol = parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:';
            callback(null, localHost && localProtocol && allowedPorts.has(parsedOrigin.port));
        } catch (error) {
            callback(error);
        }
    },
    credentials: true
}));
app.use(express.json({
    limit: '50mb',
    verify: (req, res, buffer) => {
        if (['/api/textbee-payments/webhook', '/api/payments/verify',
            '/api/payments/verify-et/webhook'].includes(
            String(req.originalUrl || '').split('?')[0]
        )) {
            req.rawBody = Buffer.from(buffer);
        }
    }
}));

// Fast Keno only works inside the SPA shell: the router injects its fragment plus
// fast-keno.css and fast-keno.js. A direct hit on the folder path would otherwise
// be served by express.static as a bare, unstyled and script-less fragment, so send
// those requests to the hash route the router actually uses.
app.get(['/fast-keno', '/fast-keno/'], (req, res) => {
    res.redirect('/index.html#/fast-keno');
});
app.get(['/levelbingo', '/levelbingo/', '/bingo-tournament', '/bingo-tournament/'], (req, res, next) => {
    if (req.query.__spaTemplate === '1') return next();
    res.redirect('/levelbingo/index.html');
});
app.get(['/red-keno', '/red-keno/', '/redkeno', '/redkeno/'], (req, res) => {
    res.redirect('/index.html#/red-keno');
});
app.get(['/slot-machine-casino', '/slot-machine-casino/'], (req, res) => {
    if (req.query.__spaTemplate === '1') return res.sendFile(path.join(__dirname, 'Slot Machine Casino', 'index.html'));
    res.redirect('/index.html#/slot-machine-casino');
});
app.get(['/plinko', '/plinko/'], (req, res) => {
    if (req.query.__spaTemplate === '1') return res.sendFile(path.join(__dirname, 'Plinko', 'index.html'));
    res.redirect('/index.html#/plinko');
});
// Expressed as a RegExp against the percent-encoded path, not as the string
// '/Boomb Mines'. Express 4 matches routes against the still-encoded URL, so a
// route string containing a literal space never matches and the request fell
// through to express.static, which served the game fragment as a bare page.
app.get(/^\/Boomb%20Mines\/?$/i, (req, res) => {
    res.redirect('/index.html#/boom-mines');
});
// A direct hit on the Spin Win VR folder is served as a bare fragment without
// the shell, so redirect to the hash route the router uses (spaces are encoded).
app.get(/^\/Spinwin%20virtual\/?$/i, (req, res) => {
    res.redirect('/index.html#/spin-win-vr');
});
// Same reason as above for Virtual Football: express.static would serve the
// fragment bare, with no shell, no stylesheet and no game script.
app.get(/^\/virtual%20football\/?$/i, (req, res) => {
    res.redirect('/index.html#/virtual-football');
});

app.get(['/quiz', '/quiz/', '/quiz/index.html'], (req, res, next) => {
    if (req.query.__spaTemplate === '1') return next();
    res.redirect('/index.html#/quiz');
});

// Game folders use the shared SPA router for room selection and play screens;
// send both canonical routes and legacy folder-file URLs through the shell.
app.get([
    '/bingo', '/bingo/', '/bingo/index.html',
    '/bingo/select', '/bingo/select/', '/bingo/select/index.html',
    '/bingo/play', '/bingo/play/', '/bingo/play/index.html',
    '/speed-bingo', '/speed-bingo/', '/speed-bingo/index.html',
    '/speed-bingo/select', '/speed-bingo/select/', '/speed-bingo/select/index.html',
    '/speed-bingo/play', '/speed-bingo/play/', '/speed-bingo/play/index.html',
    '/spinwin', '/spinwin/', '/spinwin/index.html',
    '/spinwin/select', '/spinwin/select/', '/spinwin/select/index.html',
    '/spinwin/play', '/spinwin/play/', '/spinwin/play/index.html',
    '/spin-win', '/spin-win/', '/spin-win/select', '/spin-win/select/'
], (req, res, next) => {
    if (req.query.__spaTemplate === '1' || req.query.embedded === '1') {
        const gameFiles = {
            '/bingo/index.html': 'bingo/index.html',
            '/bingo/select/index.html': 'bingo/select/index.html',
            '/bingo/play/index.html': 'bingo/play/index.html',
            '/speed-bingo/index.html': 'speed-bingo/index.html',
            '/speed-bingo/select/index.html': 'speed-bingo/select/index.html',
            '/speed-bingo/play/index.html': 'speed-bingo/play/index.html',
            '/spinwin/index.html': 'spinwin/index.html',
            '/spinwin/select/index.html': 'spinwin/select/index.html',
            '/spinwin/play/index.html': 'spinwin/play/index.html'
        };
        const gameFile = gameFiles[req.path];
        if (gameFile) return res.sendFile(path.join(__dirname, gameFile));
        return next();
    }
    serveBrandedHtml(path.join(__dirname, 'index.html'), res, next);
});
app.get(['/referral-income', '/referral-income/'], (req, res) => {
    res.redirect('/user-profile.html?tab=referral');
});

app.get(['/agent', '/agent/'], (req, res) => {
    res.redirect('/agent/login.html');
});

app.get(['/cashier', '/cashier/'], (req, res) => {
    if (req.path === '/cashier/' || req.originalUrl.endsWith('/')) {
        return res.redirect(301, '/cashier');
    }
    return res.sendFile(path.join(__dirname, 'cashier', 'index.html'));
});

app.use('/cashier/shop-dashboard', async (req, res, next) => {
    try {
        const cashier = await agentManagementAPI.getCashierFromRequest(req);
        if (!cashier) return res.redirect('/cashier/');
        req.cashier = cashier;
        next();
    } catch (error) {
        console.error('Could not authorize cashier dashboard:', error.message);
        res.status(500).send('Could not authorize cashier dashboard.');
    }
});

app.use('/cashier/redkeno', async (req, res, next) => {
    try {
        const cashier = await agentManagementAPI.getCashierFromRequest(req);
        if (!cashier) return res.redirect('/cashier/');
        req.cashier = cashier;
        next();
    } catch (error) {
        console.error('Could not authorize cashier Red Keno:', error.message);
        res.status(500).send('Could not authorize cashier Red Keno.');
    }
});

app.use('/cashier/bingo', async (req, res, next) => {
    try {
        const cashier = await agentManagementAPI.getCashierFromRequest(req);
        if (!cashier) return res.redirect('/cashier/');
        req.cashier = cashier;
        next();
    } catch (error) {
        console.error('Could not authorize cashier Bingo:', error.message);
        res.status(500).send('Could not authorize cashier Bingo.');
    }
});

app.use('/cashier/spinwin', async (req, res, next) => {
    try {
        const cashier = await agentManagementAPI.getCashierFromRequest(req);
        if (!cashier) return res.redirect('/cashier/');
        req.cashier = cashier;
        next();
    } catch (error) {
        console.error('Could not authorize cashier Spin Win VR:', error.message);
        res.status(500).send('Could not authorize cashier Spin Win VR.');
    }
});

app.use('/api', (req, res, next) => {
    if (getRootAdminPortal(req) === 'staff') {
        // Legacy API modules read root_admin_session directly; expose only the selected Staff token to them.
        const cookies = (req.headers.cookie || '').split(';').map(part => part.trim()).filter(Boolean);
        const staffCookie = cookies.find(part => part.startsWith(`${STAFF_ADMIN_COOKIE}=`));
        const portalCookies = cookies.filter(part => !part.startsWith(`${ROOT_ADMIN_COOKIE}=`));
        if (staffCookie) {
            portalCookies.push(staffCookie.replace(`${STAFF_ADMIN_COOKIE}=`, `${ROOT_ADMIN_COOKIE}=`));
        }
        req.headers.cookie = portalCookies.join('; ');
    }
    next();
});

app.use('/api/agent-management', requireAuth, agentManagementAPI.managementRouter);
app.use('/api/cashier', agentManagementAPI.cashierRouter);

app.get(['/', '/index'], (req, res) => {
    serveBrandedHtml(path.join(__dirname, 'index.html'), res, error => {
        console.error('Could not serve the branded home page:', error.message);
        res.status(500).send('Could not load the website.');
    });
});

app.get([
    '/root/portal',
    '/root/portal/',
    '/root/portal/login',
    '/root/portal/login/',
    '/root/portal/login.html'
], (req, res) => {
    res.redirect('/root/portal/index.html');
});

app.use((req, res, next) => {
    if (req.method !== 'GET' || req.query.__spaTemplate === '1' || req.query.embedded === '1') {
        return next();
    }

    let decodedPath;
    try {
        decodedPath = decodeURIComponent(req.path);
    } catch (error) {
        return next();
    }

    const filePath = path.resolve(__dirname, `.${decodedPath}`);
    if (filePath !== __dirname && !filePath.startsWith(`${__dirname}${path.sep}`)) {
        return next();
    }
    if (filePath.includes(`${path.sep}node_modules${path.sep}`) ||
        path.basename(filePath).startsWith('_')) {
        return next();
    }

    fs.stat(filePath, (statError, fileStats) => {
        if (statError) return next();
        const htmlPath = fileStats.isDirectory() ? path.join(filePath, 'index.html') : filePath;
        if (!htmlPath.toLowerCase().endsWith('.html')) return next();
        serveBrandedHtml(htmlPath, res, next);
    });
});

app.use(express.static(__dirname));

app.get('/api/public-uploads', async (req, res) => {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    if (!storage.isPublicAssetKey(key)) {
        return res.status(404).json({ success: false, message: 'Public upload not found.' });
    }
    try {
        const object = await storage.readPublicObject(key);
        const extension = path.extname(key).toLowerCase();
        const contentTypeByExtension = {
            '.ico': 'image/x-icon',
            '.jpg': 'image/jpeg',
            '.png': 'image/png',
            '.webp': 'image/webp',
            '.mp4': 'video/mp4',
            '.webm': 'video/webm'
        };
        res.set({
            'Content-Type': contentTypeByExtension[extension] || object.contentType,
            'Content-Disposition': 'inline',
            'Cache-Control': 'public, max-age=86400, immutable',
            'X-Content-Type-Options': 'nosniff'
        });
        res.send(object.data);
    } catch (error) {
        if (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata && error.$metadata.httpStatusCode === 404) {
            return res.status(404).json({ success: false, message: 'Public upload not found.' });
        }
        console.error('Could not load public upload from object storage:', error.message);
        res.status(500).json({ success: false, message: 'Could not load public upload.' });
    }
});

app.get('/provider/launch', (req, res, next) => {
    res.set('Cache-Control', 'no-store, max-age=0');
    res.sendFile(path.join(__dirname, 'provider-launch.html'), error => {
        if (error) {
            console.error('Could not serve the provider launch page:', error.message);
            if (!res.headersSent) next(error);
        }
    });
});

app.use('/api', providerAPI.hostedSessionGuard);

// Health check endpoint (fast response for load balancers)
app.get('/health', async (req, res) => {
    const databaseHealthy = typeof dbModule.dbHealthCheck === 'function' && await dbModule.dbHealthCheck();
    res.status(databaseHealthy ? 200 : 503).json({
        status: databaseHealthy ? 'ok' : 'error',
        database: databaseHealthy ? 'connected' : 'error',
        timestamp: Date.now()
    });
});

// Import Lucky API
const luckyAPI = require('./api-modules/lucky-api');
app.use('/api/lucky', luckyAPI);

// Player/operator support conversations use signed player tokens and the
// root-admin session cookie; do not expose the legacy PHP chat handlers.
const liveChatAPI = require('./api-modules/live-chat-api');
app.use('/api/live-chat', liveChatAPI);

// Import Fund API
const fundAPI = require('./api-modules/fund-api');
app.use('/api/fund', fundAPI);

const walletAPI = require('./api-modules/wallet-api');
app.use('/api/wallet', walletAPI);

const paymentGatewayAPI = require('./api-modules/payment-gateway-api');
app.use('/api/payment-gateways', paymentGatewayAPI);

const corepayAPI = require('./api-modules/corepay-api');
app.use('/api/corepay', corepayAPI);
const receiptRetention = require('./api-modules/receipt-retention');
app.use('/api/dialog-config', dialogConfigAPI);

// Import Boom Mines API
// The mine layout and the payout for a round are decided and held here, so a
// client can only learn whether the tile it tapped held a gem.
const boomMinesAPI = require('./api-modules/boom-mines-api');
app.use('/api/boom-mines', boomMinesAPI);

const slotMachineCasinoAPI = require('./api-modules/slot-machine-casino-api');
app.use('/api/slot-machine-casino', slotMachineCasinoAPI);
const plinkoAPI = require('./api-modules/plinko-api');
app.use('/api/plinko', plinkoAPI);

// Spin Win VR - server-authoritative European roulette spin wheel.
const spinWinVrAPI = require('./api-modules/spinwin-vr-api');
app.use('/api/spinwin-vr', spinWinVrAPI);

// Game session persistence — one endpoint for every game page.
// Each game passes its own name and state blob; the server stores per (user, game).
const gameStateAPI = require('./api-modules/game-state-api');
app.use('/api/game-state', gameStateAPI);

// Virtual Football - the running round, its clocks and the bet records. The
// session lives here so a reload resumes the same fixtures at the same second.
const virtualFootballAPI = require('./api-modules/virtual-football-api');
app.use('/api/virtual-football', virtualFootballAPI);

// Public catalog of in-app casino games with working launch routes.
const virtualCasinoCatalogAPI = require('./api-modules/virtual-casino-catalog-api');
app.use('/api/virtual-casino', virtualCasinoCatalogAPI);

// Fast Keno - the draw is server-owned so a reload resumes the same ticket against
// the same 20 numbers, and the bet row on the server is never orphaned.
const fastKenoAPI = require('./api-modules/fast-keno-api');
app.use('/api/fast-keno', fastKenoAPI);

// Red Keno has a globally shared server draw and per-player saved tickets.
const redKenoAPI = require('./api-modules/red-keno-api');
app.use('/api/red-keno', redKenoAPI);

// Game RTP Settings API
const gameRTPAPI = require('./api-modules/game-rtp-api');
app.use('/api/game-rtp', gameRTPAPI);

// Game Control API
const gameControlAPI = require('./api-modules/game-control-api');
app.use('/api/game-control', gameControlAPI);
gameRTPAPI.setRootAuth(requireAuth);
gameControlAPI.setRootAuth(requireAuth);

app.use('/api/level-bingo', levelBingoSettingsAPI);

// Free Gift API
const freeGiftAPI = require('./api-modules/free-gift-api');
app.use('/api/free-gifts', freeGiftAPI);

// Daily Gift API
const dailyGiftAPI = require('./api-modules/daily-gift-api');
app.use('/api/daily-gifts', dailyGiftAPI);

// Bingo Bonus API
const bingoBonusAPI = require('./api-modules/bingo-bonus-api');
app.use('/api/bingo-bonuses', bingoBonusAPI);

// Promo Code API
const promoCodeAPI = require('./api-modules/promo-code-api');
app.use('/api/promo-codes', promoCodeAPI);

const cashbackBonusAPI = require('./api-modules/cashback-bonus-api');
app.use('/api/cashback-bonuses', cashbackBonusAPI);

const rootBonusAdminAPI = require('./api-modules/root-bonus-admin-api');
app.use('/api/root-bonus-admin', rootBonusAdminAPI);
const quizBonusAPI = require('./api-modules/quiz-bonus-api');
app.use('/api/quiz-bonus', quizBonusAPI);
const bonusEarningsAPI = require('./api-modules/bonus-earnings-api');
app.use('/api/bonus-earnings', bonusEarningsAPI);
app.use('/api/page-content', pageContentAPI);
app.use('/api/site-settings', siteSettingsAPI);
app.use('/api/betting-api-settings', bettingApiSettingsAPI);
app.use('/api/textbee-payments', textbeePaymentAPI);
app.use('/api/payments', paymentVerificationAPI.router);

const freeSpinAPI = require('./api-modules/free-spin-api');
app.use('/api/free-spins', freeSpinAPI);
app.use('/api/referrals', referralAPI);
app.use('/api/family-earn', familyEarnAPI);
app.use('/api/agent-portal', agentPortalAPI);
app.use('/api/provider/v1', providerAPI.publicRouter);

// ==================== SPORT OWN MANAGE API ====================
const ROOT_ADMIN_ROLES = new Set(['superroot', 'admin', 'marketer', 'finance', 'finisher', 'it', 'auditor', 'support', 'viewer', 'sportsbook', 'moderator', 'owner']);
const ROOT_ADMIN_ROLE_LIST = Array.from(ROOT_ADMIN_ROLES);
const ROOT_PORTAL_ROLES = new Set(['superroot', 'admin', 'owner']);
const STAFF_PORTAL_ROLES = new Set(ROOT_ADMIN_ROLE_LIST.filter(role => role !== 'superroot' && role !== 'owner'));
const ROOT_STAFF_MANAGEMENT_ROLE_LIST = ROOT_ADMIN_ROLE_LIST.filter(role => role !== 'superroot');
const ROOT_STAFF_MANAGEMENT_ROLES = new Set(ROOT_STAFF_MANAGEMENT_ROLE_LIST);
const SPORT_SETTLER_ROLES = new Set(['superroot', 'admin', 'finisher']);
const ROOT_ADMIN_COOKIE = 'root_admin_session';
const STAFF_ADMIN_COOKIE = 'staff_admin_session';
const ROOT_DASHBOARD_SECTIONS = [
    { id: 'analytics', label: 'Dashboard' },
    { id: 'home', label: 'Home' },
    { id: 'staff-control', label: 'Staff Control' },
    { id: 'user-control', label: 'User Control' },
    { id: 'agent-management', label: 'Agent Management' },
    { id: 'credentials', label: 'Credentials & OTP' },
    { id: 'game-rtp-profit', label: 'Game & RTP Profit' },
    { id: 'activity-sessions', label: 'Activity & Sessions' },
    { id: 'sport-own-match', label: 'Sport Own Match' },
    { id: 'sport-settings', label: 'Settings' },
    { id: 'sport-prediction-settings', label: 'Sport Prediction Settings' },
    { id: 'betting-api-settings', label: 'API & Betting Settings' },
    { id: 'provider-api', label: 'Game Provider API' },
    { id: 'finance', label: 'Finance' },
    { id: 'wallet-settings', label: 'Wallet Settings' },
    { id: 'leaderboard', label: 'Leaderboard' },
    { id: 'marketing', label: 'Marketing' },
    { id: 'bonus', label: 'Bonus Management' },
    { id: 'family-earn', label: 'Family Earn' },
    { id: 'lucky-management', label: 'Lucky Management' },
    { id: 'fund-management', label: 'Fund Management' },
    { id: 'page-content', label: 'Page Content' },
    { id: 'website-control', label: 'Website Control' },
    { id: 'live-chat', label: 'Live Chat' }
];
const ROOT_DASHBOARD_PERMISSION_SECTIONS = ROOT_DASHBOARD_SECTIONS.map(section => section.id);
const ROOT_DASHBOARD_SUBTAB_MARKER = '__subtabs_configured__';

function isRootDashboardSubtabPermission(value) {
    const match = /^subtab:([a-z0-9-]+):([a-z0-9_.-]{1,120})$/i.exec(String(value || ''));
    return Boolean(match && ROOT_DASHBOARD_PERMISSION_SECTIONS.includes(match[1]));
}

function isValidRootDashboardPermission(value) {
    return value === ROOT_DASHBOARD_SUBTAB_MARKER ||
        ROOT_DASHBOARD_PERMISSION_SECTIONS.includes(value) ||
        isRootDashboardSubtabPermission(value);
}

let rootStaffControlTablesReady;
function ensureRootStaffControlTables() {
    if (!rootStaffControlTablesReady) {
        rootStaffControlTablesReady = dbRun(`CREATE TABLE IF NOT EXISTS root_staff_role_permissions (
            role TEXT PRIMARY KEY,
            sections_json TEXT NOT NULL,
            updated_by TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, []).then(() => dbRun(`CREATE TABLE IF NOT EXISTS root_staff_user_permissions (
            user_id BIGINT PRIMARY KEY,
            sections_json TEXT NOT NULL,
            updated_by TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, [])).catch(error => {
            rootStaffControlTablesReady = null;
            throw error;
        });
    }
    return rootStaffControlTablesReady;
}

async function getRootDashboardPermissions(role) {
    const normalizedRole = String(role || '').trim().toLowerCase();
    if (!ROOT_ADMIN_ROLES.has(normalizedRole)) return [];
    if (normalizedRole === 'superroot') {
        return ROOT_DASHBOARD_SECTIONS.map(section => section.id);
    }

    await ensureRootStaffControlTables();
    const row = await dbGet(
        'SELECT sections_json FROM root_staff_role_permissions WHERE role = ?',
        [normalizedRole]
    );
    if (!row) return ['home', ROOT_DASHBOARD_SUBTAB_MARKER];

    let savedSections;
    try {
        savedSections = JSON.parse(row.sections_json);
    } catch (error) {
        console.error(`Invalid dashboard permissions saved for ${normalizedRole}:`, error.message);
        throw new Error('Saved dashboard permissions are invalid.');
    }
    if (!Array.isArray(savedSections)) {
        throw new Error('Saved dashboard permissions are invalid.');
    }
    const allowed = new Set(savedSections.filter(isValidRootDashboardPermission));
    allowed.add('home');
    const allowedSections = ROOT_DASHBOARD_SECTIONS
        .map(section => section.id)
        .filter(section => allowed.has(section));
    const allowedMain = new Set(allowedSections);
    const allowedSubtabs = Array.from(allowed).filter(section => {
        const match = /^subtab:([a-z0-9-]+):/i.exec(section);
        return match && allowedMain.has(match[1]);
    });
    return [...allowedSections, ROOT_DASHBOARD_SUBTAB_MARKER, ...allowedSubtabs];
}

async function getEffectiveRootDashboardPermissions(role, staffUserId) {
    const normalizedRole = String(role || '').trim().toLowerCase();
    if (normalizedRole === 'superroot' || !staffUserId) return getRootDashboardPermissions(normalizedRole);
    await ensureRootStaffControlTables();
    const override = await dbGet(
        'SELECT sections_json FROM root_staff_user_permissions WHERE user_id = ?',
        [staffUserId]
    );
    if (!override) return getRootDashboardPermissions(normalizedRole);

    let sections;
    try {
        sections = JSON.parse(override.sections_json);
    } catch (error) {
        console.error(`Invalid dashboard permissions saved for Root staff account ${staffUserId}:`, error.message);
        throw new Error('Saved account dashboard permissions are invalid.');
    }
    if (!Array.isArray(sections)) throw new Error('Saved account dashboard permissions are invalid.');
    const allowed = new Set(sections.filter(isValidRootDashboardPermission));
    allowed.add('home');
    const allowedSections = ROOT_DASHBOARD_SECTIONS
        .map(section => section.id)
        .filter(section => allowed.has(section));
    const allowedMain = new Set(allowedSections);
    const subtabs = Array.from(allowed).filter(section => {
        const match = /^subtab:([a-z0-9-]+):/i.exec(section);
        return match && allowedMain.has(match[1]);
    });
    return [...allowedSections, ROOT_DASHBOARD_SUBTAB_MARKER, ...subtabs];
}

function normalizeRootDashboardPermissionList(sections) {
    if (!Array.isArray(sections) ||
        sections.some(section => typeof section !== 'string' || !isValidRootDashboardPermission(section))) {
        return null;
    }
    const selectedMainSections = new Set(['home', ...sections.filter(section =>
        ROOT_DASHBOARD_PERMISSION_SECTIONS.includes(section)
    )]);
    const selectedSubtabs = sections.filter(section => {
        const match = /^subtab:([a-z0-9-]+):/i.exec(section);
        return match && selectedMainSections.has(match[1]);
    });
    return Array.from(new Set([
        ...selectedMainSections,
        ...(sections.includes(ROOT_DASHBOARD_SUBTAB_MARKER) ? [ROOT_DASHBOARD_SUBTAB_MARKER] : []),
        ...selectedSubtabs
    ]));
}

function getRootDashboardSectionForRequest(requestPath) {
    const path = String(requestPath || '').split('?')[0];
    if (/^\/api\/agent-management(?:\/|$)/.test(path)) return 'agent-management';
    if (/^\/api\/admin\/(?:account-auth-settings|account-password-reset)(?:\/|$)/.test(path)) return 'credentials';
    if (/^\/api\/admin\/(?:root-accounts|staff-control)(?:\/|$)/.test(path)) return 'staff-control';
    if (/^\/api\/admin\/provider-api(?:\/|$)/.test(path)) return 'provider-api';
    if (/^\/api\/admin\/(?:users|user-presence)(?:\/|$)/.test(path)) return 'user-control';
    if (/^\/api\/admin\/analytics(?:\/|$)/.test(path)) return 'analytics';
    if (/^\/api\/admin\/(?:staff-activity|game-activity|database-backups)(?:\/|$)/.test(path)) {
        return 'activity-sessions';
    }
    if (/^\/api\/admin\/(?:database-stats|system-repair)(?:\/|$)/.test(path)) return 'home';
    if (/^\/api\/admin\/leaderboard(?:\/|$)/.test(path)) return 'leaderboard';
    if (/^\/api\/admin\/game-bets(?:\/|$)/.test(path)) return 'game-rtp-profit';
    if (/^\/api\/admin\/(?:initial-fund-settings|fund-operations|charge-funds|deduct-funds)(?:\/|$)/.test(path)) {
        return 'finance';
    }
    if (/^\/api\/requests(?:\/|$)/.test(path)) return 'finance';
    if (/^\/api\/admin\/winner-notification-campaign(?:\/|$)/.test(path)) return 'marketing';
    return null;
}

function getRootDashboardSubtabForRequest(requestPath, requestMethod) {
    const path = String(requestPath || '').split('?')[0];
    const method = String(requestMethod || '').toUpperCase();
    const agentManagementSubtabs = {
        accounts: 'subtab:agent-management:agent-management-accounts-tab',
        analysis: 'subtab:agent-management:agent-management-analysis-tab',
        wallet: 'subtab:agent-management:agent-management-wallet-tab',
        shopWallet: 'subtab:agent-management:agent-management-shop-wallet-tab',
        children: 'subtab:agent-management:agent-management-children-tab',
        agentChildren: 'subtab:agent-management:agent-management-agent-children-tab',
        activity: 'subtab:agent-management:agent-management-activity-tab',
        reports: 'subtab:agent-management:agent-management-reports-tab',
        grandReport: 'subtab:agent-management:agent-management-grand-report-tab',
        unclaimed: 'subtab:agent-management:agent-management-unclaimed-tab'
    };
    const allAgentManagementSubtabs = Object.values(agentManagementSubtabs);
    if (path === '/api/agent-management/owners' && method === 'GET') {
        return allAgentManagementSubtabs;
    }
    if (/^\/api\/agent-management\/agent-children(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.agentChildren];
    }
    if (/^\/api\/agent-management\/(?:children(?:\/|$))/.test(path)) {
        return [agentManagementSubtabs.children];
    }
    if (/^\/api\/agent-management\/reports\/activity(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.activity];
    }
    if (/^\/api\/agent-management\/reports\/tickets(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.reports];
    }
    if (/^\/api\/agent-management\/reports\/unclaimed(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.unclaimed];
    }
    if (/^\/api\/agent-management\/reports\/brand-qr(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.analysis];
    }
    if (/^\/api\/agent-management\/unclaimed\/access(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.accounts, agentManagementSubtabs.unclaimed];
    }
    if (/^\/api\/agent-management\/(?:wallet-mode|game-package-pools)(?:\/|$)/.test(path) ||
        /^\/api\/agent-management\/owners\/\d+\/(?:game-wallet|game-wallet-settings|wallet-mode)(?:\/|$)/.test(path) ||
        /^\/api\/agent-management\/cashiers\/\d+\/game-wallet(?:\/|$)/.test(path) ||
        /^\/api\/agent-management\/sportsbook\/tax-settings(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.shopWallet];
    }
    if (/^\/api\/agent-management\/(?:owners\/\d+\/(?:cashiers|corepay-visibility|merchant-limits)|owners\/\d+|cashiers\/\d+(?:\/redkeno-fund)?)(?:\/|$)/.test(path)) {
        return [agentManagementSubtabs.accounts];
    }
    if (/^\/api\/admin\/staff-control\/permissions(?:\/|$)/.test(path)) return null;
    if (path === '/api/admin/staff-control/accounts' && method === 'POST') {
        return ['subtab:staff-control:staff-control-create-account-tab'];
    }
    if (/^\/api\/admin\/(?:staff-control\/accounts(?:\/|$)|staff-control\/activity(?:\/|$)|root-accounts(?:\/|$))/.test(path)) {
        return ['subtab:staff-control:staff-control-list-tab'];
    }
    return null;
}

function getRootAdminCredentials() {
    const rawCredentials = process.env.ROOT_ADMIN_CREDENTIALS;
    if (!rawCredentials) return null;
    const credentials = JSON.parse(rawCredentials);
    if (!credentials || Array.isArray(credentials) || typeof credentials !== 'object') {
        throw new Error('ROOT_ADMIN_CREDENTIALS must be a JSON object');
    }

    const entries = Object.entries(credentials);
    if (!entries.length || entries.some(([username, account]) =>
        !username.trim() ||
        !account ||
        typeof account.password !== 'string' ||
        !account.password ||
        !ROOT_ADMIN_ROLES.has(account.role)
    )) {
        throw new Error('Each root admin must have a password and a valid role');
    }
    return credentials;
}

function isConfiguredRootUsername(username) {
    const credentials = getRootAdminCredentials();
    return !!credentials && Object.keys(credentials).some(name =>
        name.toLowerCase() === String(username || '').trim().toLowerCase()
    );
}

function getRootAdminPortal(req) {
    const requestedPortal = String(
        req.get('x-admin-portal') ||
        (req.query && req.query.portal) ||
        ''
    ).toLowerCase();
    if (requestedPortal === 'staff') return 'staff';
    if (requestedPortal === 'root') return 'root';

    const referer = req.get('referer');
    if (referer) {
        try {
            const refererUrl = new URL(referer);
            if (refererUrl.pathname.startsWith('/staff/') ||
                refererUrl.searchParams.get('embedded') === '1') {
                return 'staff';
            }
        } catch (error) {
            console.warn('Could not determine admin portal from request referrer:', error.message);
        }
    }
    return 'root';
}

function getAuthUser(req) {
    const portal = getRootAdminPortal(req);
    const cookieName = portal === 'staff' ? STAFF_ADMIN_COOKIE : ROOT_ADMIN_COOKIE;
    const allowedPortalRoles = portal === 'staff' ? STAFF_PORTAL_ROLES : ROOT_PORTAL_ROLES;
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith(cookieName + '='));
    if (!cookie) return Promise.resolve(null);

    let token;
    try {
        token = decodeURIComponent(cookie.slice(cookieName.length + 1));
    } catch (error) {
        return Promise.resolve(null);
    }
    if (!token) return Promise.resolve(null);

    return new Promise((resolve) => {
        authToken.verify(token, (claims, error) => {
            if (error || !claims || claims.scope !== 'root-admin' ||
                !claims.uname || claims.portal !== portal ||
                !allowedPortalRoles.has(claims.role)) {
                resolve(null);
                return;
            }
            (async () => {
                await ensureStaffAuditTables();
                if (!claims.sid) {
                    resolve(null);
                    return;
                }
                let session;
                try {
                    session = await dbGet('SELECT logout_at FROM staff_sessions WHERE id = $1', [claims.sid]);
                } catch (error) {
                    console.error('Could not verify root admin staff session:', error.message);
                    resolve(null);
                    return;
                }
                if (!session || session.logout_at) {
                    resolve(null);
                    return;
                }
                if (!claims.staffUserId) {
                    resolve({
                        username: claims.uname,
                        role: claims.role,
                        sessionId: claims.sid
                    });
                    return;
                }

                let account;
                try {
                    account = await dbGet(
                        'SELECT id, username, role, status FROM users WHERE id = $1',
                        [claims.staffUserId]
                    );
                } catch (error) {
                    console.error('Could not verify root staff account:', error.message);
                    resolve(null);
                    return;
                }
                    if (!account || String(account.status || 'active').toLowerCase() !== 'active' ||
                        !allowedPortalRoles.has(String(account.role || '').toLowerCase())) {
                        resolve(null);
                    } else {
                        resolve({
                            username: account.username,
                            role: String(account.role).toLowerCase(),
                            staffUserId: Number(account.id),
                            sessionId: claims.sid
                        });
                    }
            })().catch(accountError => {
                console.error('Could not validate Root staff session:', accountError.message);
                resolve(null);
            });
        });
    });
}

// Works both as a promise (await requireAuth(req, res)) and as plain Express
// middleware (app.get(path, requireAuth, handler)). The middleware form used to
// stop here once the session was valid: nobody called next(), so the request
// never reached its handler and the 25s timer answered 504 — which is why the
// root dashboard showed "Loading..." instead of the rows in the database.
function requireAuth(req, res, next) {
    if (req.authUser) {
        if (typeof next === 'function') next();
        return Promise.resolve(req.authUser);
    }

    const requestPath = String(req.originalUrl || req.path || '').split('?')[0];
    if (req.method === 'POST' && requestPath === '/api/admin/root-login') {
        if (typeof next === 'function') next();
        return Promise.resolve(null);
    }
    if (req.method === 'POST' && requestPath === '/api/admin/root-logout') {
        if (typeof next === 'function') next();
        return Promise.resolve(null);
    }

    return getAuthUser(req).then(async user => {
        if (!user) {
            if (!res.headersSent) {
                res.status(401).json({ success: false, error: 'Unauthorized' });
            }
            return null;
        }
        req.authUser = user;
        let requiredSection = getRootDashboardSectionForRequest(requestPath);
        let requiredSubtabs = getRootDashboardSubtabForRequest(requestPath, req.method);
        if (requiredSubtabs && !Array.isArray(requiredSubtabs)) requiredSubtabs = [requiredSubtabs];
        const staffDeleteMatch = req.method === 'DELETE' && /^\/api\/admin\/users\/(\d+)$/.exec(requestPath);
        if (staffDeleteMatch) {
            const target = await dbGet('SELECT role FROM users WHERE id = $1::bigint', [staffDeleteMatch[1]]);
            if (target && ROOT_ADMIN_ROLES.has(String(target.role || '').toLowerCase())) {
                requiredSection = 'staff-control';
                requiredSubtabs = ['subtab:staff-control:staff-control-list-tab'];
            }
        }
        const sectionlessSessionRoutes = ['/api/admin/root-session', '/api/admin/root-logout'];
        if (requestPath.startsWith('/api/admin/') &&
            !requiredSection &&
            !sectionlessSessionRoutes.includes(requestPath) &&
            user.role !== 'superroot') {
            if (!res.headersSent) {
                res.status(403).json({ success: false, message: 'This Root API route is not assigned to a dashboard section.' });
            }
            return null;
        }
        if (requiredSection) {
            try {
                const permissions = await getEffectiveRootDashboardPermissions(user.role, user.staffUserId);
                if (!permissions.includes(requiredSection)) {
                    if (!res.headersSent) {
                        res.status(403).json({ success: false, message: 'Your staff role does not have access to this dashboard section.' });
                    }
                    return null;
                }
                const hasSectionSubtabRules = requiredSubtabs &&
                    requiredSubtabs.length > 0 &&
                    permissions.includes(ROOT_DASHBOARD_SUBTAB_MARKER) &&
                    permissions.some(permission => permission.startsWith(`subtab:${requiredSection}:`));
                if (user.role !== 'superroot' &&
                    hasSectionSubtabRules &&
                    !requiredSubtabs.some(subtab => permissions.includes(subtab))) {
                    if (!res.headersSent) {
                        res.status(403).json({ success: false, message: 'Your staff account does not have access to this dashboard tab.' });
                    }
                    return null;
                }
            } catch (permissionError) {
                console.error('Could not verify Root dashboard permissions:', permissionError.message);
                if (!res.headersSent) {
                    res.status(500).json({ success: false, message: 'Could not verify dashboard permissions.' });
                }
                return null;
            }
        }
        try {
            await ensureStaffAuditTables();
            const sessionId = await getStaffSessionId(req);
            if (sessionId) {
                await dbRun(
                    'UPDATE staff_sessions SET last_seen = CURRENT_TIMESTAMP WHERE id = ? AND logout_at IS NULL',
                    [sessionId]
                );
            }
            if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.path !== '/api/admin/root-logout') {
                res.once('finish', () => {
                    dbRun(
                        `INSERT INTO staff_activity_events
                         (username, role, session_id, event_type, method, route, status_code, details)
                         VALUES (?, ?, ?, 'change', ?, ?, ?, ?)`,
                        [user.username, user.role, sessionId, req.method, req.path, res.statusCode,
                            `${res.statusCode < 400 ? 'Staff action completed' : 'Staff action failed'}${
                                req.body && typeof req.body === 'object'
                                    ? (() => {
                                        const fields = Object.keys(req.body)
                                            .filter(field => !/password|secret|token|auth|otp|pin|credential/i.test(field))
                                            .slice(0, 30);
                                        return fields.length ? `; submitted fields: ${fields.join(', ')}` : '';
                                    })()
                                    : ''
                            }`]
                    ).catch(error => console.error('Could not record staff activity:', error.message));
                });
            }
        } catch (error) {
            console.error('Could not initialize staff activity tracking:', error.message);
            if (!res.headersSent) {
                res.status(500).json({ success: false, message: 'Could not initialize staff activity tracking.' });
            }
            return null;
        }
        if (typeof next === 'function') next();
        return user;
    }).catch(error => {
        console.error('Could not authenticate staff activity request:', error.message);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Could not authenticate staff activity request.' });
        }
        return null;
    });
}

app.use('/api/admin', requireAuth);
app.use('/api/admin/provider-api', providerAPI.adminRouter);

let gameActivityTablesReady;
function ensureGameActivityTables() {
    if (!gameActivityTablesReady) {
        gameActivityTablesReady = dbRun(`CREATE TABLE IF NOT EXISTS game_activity_sessions (
            id TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL,
            username TEXT NOT NULL,
            started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            last_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            ended_at TEXT,
            current_game TEXT
        )`, []).then(() => dbRun(`CREATE TABLE IF NOT EXISTS game_activity_events (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            session_id TEXT,
            username TEXT NOT NULL,
            event_type TEXT NOT NULL,
            game_type TEXT,
            amount REAL,
            description TEXT,
            bet_id BIGINT,
            details_json TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, [])).then(() => Promise.all([
            dbRun('CREATE INDEX IF NOT EXISTS idx_game_activity_events_created ON game_activity_events(created_at)', []),
            dbRun('CREATE INDEX IF NOT EXISTS idx_game_activity_events_user ON game_activity_events(user_id, created_at)', []),
            dbRun('CREATE INDEX IF NOT EXISTS idx_game_activity_sessions_last_seen ON game_activity_sessions(last_seen)', []),
            dbRun(`CREATE UNIQUE INDEX IF NOT EXISTS idx_game_activity_bet_event
                   ON game_activity_events(bet_id, event_type)
                   WHERE bet_id IS NOT NULL AND event_type IN ('bet_booked', 'bet_settled')`, []),
            dbRun('CREATE TABLE IF NOT EXISTS game_activity_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)', [])
        ])).catch(error => {
            gameActivityTablesReady = null;
            throw error;
        });
    }
    return gameActivityTablesReady;
}

let gameRiskLimitsReady;
function ensureGameRiskLimits() {
    if (!gameRiskLimitsReady) {
        gameRiskLimitsReady = dbRunWithRetry(`CREATE TABLE IF NOT EXISTS game_control (
            game_name TEXT PRIMARY KEY,
            enabled INTEGER DEFAULT 1,
            visible INTEGER DEFAULT 1,
            health_status TEXT DEFAULT 'healthy',
            bonus_budget REAL DEFAULT 0,
            timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
            max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0),
            max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0),
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`, []).then(async () => {
            const columns = await getTableColumns('game_control');
            const existing = new Set(columns.map(column => column.name));
            if (!existing.has('max_bet')) {
                await dbRunWithRetry(
                    'ALTER TABLE game_control ADD COLUMN IF NOT EXISTS max_bet REAL CHECK(max_bet IS NULL OR max_bet > 0)',
                    []
                );
            }
            if (!existing.has('max_daily_loss')) {
                await dbRunWithRetry(
                    'ALTER TABLE game_control ADD COLUMN IF NOT EXISTS max_daily_loss REAL CHECK(max_daily_loss IS NULL OR max_daily_loss > 0)',
                    []
                );
            }
        }).catch(error => {
            gameRiskLimitsReady = null;
            throw error;
        });
    }
    return gameRiskLimitsReady;
}

function normalizeRiskGameKey(gameType) {
    const key = String(gameType || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
    const aliases = {
        'fast-keno': 'keno',
        keno: 'keno',
        redkeno: 'red-keno',
        'red-keno': 'red-keno',
        'spinwin-vr': 'spinwin-virtual',
        'spinwin-virtual': 'spinwin-virtual',
        'virtual-football': 'virtual-football',
        boommines: 'boom-mines',
        'boom-mines': 'boom-mines'
    };
    return aliases[key] || null;
}

async function getGenericGameRiskRejection(tx, userId, gameKey, amount) {
    const limits = await tx.get(
        'SELECT max_bet, max_daily_loss FROM game_control WHERE game_name = ?',
        [gameKey]
    );
    if (!limits) return null;
    if (limits.max_bet != null && amount > Number(limits.max_bet)) {
        return `Maximum ${gameKey} stake is ${Number(limits.max_bet).toFixed(2)} ETB.`;
    }
    if (limits.max_daily_loss == null) return null;

    const eventTypes = {
        keno: ['fast keno', 'keno'],
        'red-keno': ['red keno', 'red-keno', 'redkeno'],
        'virtual-football': ['virtual football', 'virtual-football']
    }[gameKey];
    if (!eventTypes) return null;
    const placeholders = eventTypes.map(() => '?').join(', ');
    const lossRow = await tx.get(
        `SELECT COALESCE(SUM(
            CASE WHEN event_type = 'game_stake' THEN COALESCE(amount, 0)
                 WHEN event_type = 'game_payout' THEN -COALESCE(amount, 0)
                 ELSE 0 END
         ), 0) AS net_loss
         FROM game_activity_events
         WHERE user_id = ? AND LOWER(TRIM(game_type)) IN (${placeholders})
           AND CAST(created_at AS DATE) = CURRENT_DATE`,
        [userId, ...eventTypes]
    );
    const currentLoss = Math.max(0, Number(lossRow && lossRow.net_loss) || 0);
    if (currentLoss + amount > Number(limits.max_daily_loss)) {
        const remaining = Math.max(0, Number(limits.max_daily_loss) - currentLoss);
        return `Daily loss cap reached for ${gameKey}. Remaining stake exposure: ${remaining.toFixed(2)} ETB.`;
    }
    return null;
}

let staffAuditTablesReady;
function ensureStaffAuditTables() {
    if (!staffAuditTablesReady) {
        staffAuditTablesReady = dbRun(`CREATE TABLE IF NOT EXISTS staff_sessions (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            role TEXT NOT NULL,
            login_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            last_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            logout_at TEXT,
            ip_address TEXT,
            user_agent TEXT
        )`, []).then(() => dbRun(`CREATE TABLE IF NOT EXISTS staff_activity_events (
            id BIGSERIAL PRIMARY KEY,
            username TEXT NOT NULL,
            role TEXT NOT NULL,
            session_id TEXT,
            event_type TEXT NOT NULL,
            method TEXT,
            route TEXT,
            status_code INTEGER,
            details TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, [])).then(() => dbRun(`CREATE TABLE IF NOT EXISTS staff_database_backups (
            id TEXT PRIMARY KEY,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            file_size INTEGER NOT NULL
        )`, [])).then(() => Promise.all([
            dbRun('CREATE INDEX IF NOT EXISTS idx_staff_activity_created ON staff_activity_events(created_at)', []),
            dbRun('CREATE INDEX IF NOT EXISTS idx_staff_activity_username ON staff_activity_events(username, created_at)', []),
            dbRun('CREATE INDEX IF NOT EXISTS idx_staff_sessions_login ON staff_sessions(login_at)', [])
        ])).catch(error => {
            staffAuditTablesReady = null;
            throw error;
        });
    }
    return staffAuditTablesReady;
}

function getStaffSessionId(req) {
    return new Promise(resolve => {
        const portal = getRootAdminPortal(req);
        const cookieName = portal === 'staff'
            ? STAFF_ADMIN_COOKIE
            : ROOT_ADMIN_COOKIE;
        const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
            .find(part => part.startsWith(cookieName + '='));
        if (!cookie) return resolve(null);
        let token;
        try {
            token = decodeURIComponent(cookie.slice(cookieName.length + 1));
        } catch (error) {
            return resolve(null);
        }
        authToken.verify(token, (claims, error) => {
            resolve(!error && claims && claims.scope === 'root-admin' && claims.portal === portal
                ? claims.sid || null
                : null);
        });
    });
}

function verifyAppToken(token) {
    return new Promise(resolve => {
        if (!token) return resolve(null);
        authToken.verify(token, (claims, error) => {
            if (error || !claims || claims.scope !== 'app' || !claims.uid || !claims.uname) {
                return resolve(null);
            }
            resolve({ ...claims, sid: claims.sid || crypto.createHash('sha256').update(token).digest('hex') });
        });
    });
}

app.post('/api/activity/ping', async (req, res) => {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, message: 'Sign in to record session activity.' });

    const game = typeof req.body.game === 'string' ? req.body.game.trim().slice(0, 100) : '';
    try {
        await ensureGameActivityTables();
        const existing = await dbGet(
            'SELECT id, current_game FROM game_activity_sessions WHERE id = ? AND user_id = ? AND ended_at IS NULL',
            [claims.sid, claims.uid]
        );
        if (!existing) {
            const inserted = await dbRun(
                `INSERT INTO game_activity_sessions (id, user_id, username, current_game)
                 VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
                [claims.sid, claims.uid, claims.uname, game || null]
            );
            if (inserted && inserted.changes === 1) {
                await dbRun(
                    `INSERT INTO game_activity_events (user_id, session_id, username, event_type, description)
                     VALUES (?, ?, ?, 'login', 'Activity tracking started for existing login')`,
                    [claims.uid, claims.sid, claims.uname]
                );
            }
        }
        const result = await dbRun(
            `UPDATE game_activity_sessions
             SET last_seen = CURRENT_TIMESTAMP, current_game = ?
             WHERE id = ? AND user_id = ? AND ended_at IS NULL`,
            [game || null, claims.sid, claims.uid]
        );
        if (!result || result.changes !== 1) {
            return res.status(404).json({ success: false, message: 'The signed-in activity session was not found.' });
        }
        if (game && (!existing || existing.current_game !== game)) {
            await dbRun(
                `INSERT INTO game_activity_events (user_id, session_id, username, event_type, game_type, description)
                 VALUES (?, ?, ?, 'game_opened', ?, ?)`,
                [claims.uid, claims.sid, claims.uname, game, `Player opened ${game}`]
            );
        }
        res.json({ success: true });
    } catch (error) {
        console.error('Could not update player activity session:', error.message);
        res.status(500).json({ success: false, message: 'Could not update the activity session.' });
    }
});

app.post('/api/activity/logout', async (req, res) => {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, message: 'Sign in to close the activity session.' });

    try {
        await ensureGameActivityTables();
        await dbTransaction(async tx => {
            const session = await tx.get(
                'SELECT id, user_id, username FROM game_activity_sessions WHERE id = ? AND user_id = ? AND ended_at IS NULL',
                [claims.sid, claims.uid]
            );
            if (!session) return;
            await tx.run('UPDATE game_activity_sessions SET ended_at = CURRENT_TIMESTAMP, last_seen = CURRENT_TIMESTAMP, current_game = NULL WHERE id = ?', [claims.sid]);
            await tx.run(
                `INSERT INTO game_activity_events (user_id, session_id, username, event_type, description)
                 VALUES (?, ?, ?, 'logout', 'Player signed out')`,
                [session.user_id, session.id, session.username]
            );
        });
        res.json({ success: true });
    } catch (error) {
        console.error('Could not close player activity session:', error.message);
        res.status(500).json({ success: false, message: 'Could not close the activity session.' });
    }
});

app.get('/api/admin/game-activity', requireAuth, async (req, res) => {
    try {
        await ensureGameActivityTables();
        const betsTable = await dbGet("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'bets'");
        const historyImported = await dbGet("SELECT value FROM game_activity_meta WHERE key = 'bet-history-imported'");
        if (betsTable && !historyImported) {
            await dbTransaction(async tx => {
                await tx.run(
                    `INSERT INTO game_activity_events
                     (user_id, session_id, username, event_type, game_type, amount, description, bet_id, details_json, created_at)
                     SELECT b.user_id, NULL,
                            COALESCE(NULLIF(b.username, ''), u.username, CAST(b.user_id AS TEXT)),
                            'bet_booked', b.game_type, COALESCE(b.stake_amount, 0),
                            'Historical bet: ' || COALESCE(NULLIF(b.game_name, ''), b.game_type),
                            b.id, NULL, COALESCE(b.created_at, CURRENT_TIMESTAMP)
                     FROM bets b LEFT JOIN users u ON u.id = b.user_id
                     WHERE TRUE ON CONFLICT DO NOTHING`
                );
                await tx.run(
                    `INSERT INTO game_activity_events
                     (user_id, session_id, username, event_type, game_type, amount, description, bet_id, details_json, created_at)
                     SELECT b.user_id, NULL,
                            COALESCE(NULLIF(b.username, ''), u.username, CAST(b.user_id AS TEXT)),
                            'bet_settled', b.game_type, COALESCE(b.actual_win, 0),
                            'Historical settlement: ' || COALESCE(NULLIF(b.game_name, ''), b.game_type),
                            b.id, NULL, COALESCE(b.updated_at, b.created_at, CURRENT_TIMESTAMP)
                     FROM bets b LEFT JOIN users u ON u.id = b.user_id
                     WHERE LOWER(COALESCE(b.status, '')) NOT IN ('open', 'pending')
                     ON CONFLICT DO NOTHING`
                );
                await tx.run(
                    "INSERT INTO game_activity_meta (key, value) VALUES ('bet-history-imported', CURRENT_TIMESTAMP)"
                );
            });
        }
        const { q = '', game = '', type = '', from = '', to = '' } = req.query;
        const conditions = [];
        const params = [];
        const summaryConditions = [];
        const summaryParams = [];
        if (q) {
            const searchCondition = `(e.username LIKE ? OR CAST(e.user_id AS TEXT) LIKE ? OR e.game_type LIKE ?
                OR e.description LIKE ? OR e.details_json LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.fullname LIKE ?)`;
            conditions.push(searchCondition);
            summaryConditions.push(searchCondition);
            const term = `%${String(q).slice(0, 100)}%`;
            params.push(term, term, term, term, term, term, term, term);
            summaryParams.push(term, term, term, term, term, term, term, term);
        }
        if (game) {
            conditions.push('e.game_type = ?');
            summaryConditions.push('e.game_type = ?');
            params.push(String(game).slice(0, 100));
            summaryParams.push(String(game).slice(0, 100));
        }
        if (type) {
            conditions.push('e.event_type = ?');
            params.push(String(type).slice(0, 40));
        }
        if (from) {
            conditions.push('CAST(e.created_at AS DATE) >= CAST(? AS DATE)');
            summaryConditions.push('CAST(e.created_at AS DATE) >= CAST(? AS DATE)');
            params.push(String(from).slice(0, 10));
            summaryParams.push(String(from).slice(0, 10));
        }
        if (to) {
            conditions.push('CAST(e.created_at AS DATE) <= CAST(? AS DATE)');
            summaryConditions.push('CAST(e.created_at AS DATE) <= CAST(? AS DATE)');
            params.push(String(to).slice(0, 10));
            summaryParams.push(String(to).slice(0, 10));
        }
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const summaryWhere = summaryConditions.length ? `WHERE ${summaryConditions.join(' AND ')}` : '';
        const [summary, events, sessions, games] = await Promise.all([
            dbGet(
                `SELECT
                    COUNT(CASE WHEN e.event_type = 'game_stake' THEN 1 END) +
                    COUNT(CASE WHEN e.event_type = 'bet_booked'
                               AND NOT EXISTS (
                                   SELECT 1 FROM game_activity_events stake
                                   WHERE stake.event_type = 'game_stake'
                                     AND stake.user_id = e.user_id
                                     AND stake.game_type = e.game_type
                                     AND ABS(stake.amount - e.amount) < 0.005
                                     AND stake.created_at BETWEEN (CAST(e.created_at AS TIMESTAMPTZ) - INTERVAL '2 minutes')
                                                              AND (CAST(e.created_at AS TIMESTAMPTZ) + INTERVAL '2 minutes')
                               ) THEN 1 END) AS rounds,
                    COALESCE(SUM(CASE
                        WHEN e.event_type = 'game_stake' THEN e.amount
                        WHEN e.event_type = 'bet_booked'
                             AND NOT EXISTS (
                                 SELECT 1 FROM game_activity_events stake
                                 WHERE stake.event_type = 'game_stake'
                                   AND stake.user_id = e.user_id
                                   AND stake.game_type = e.game_type
                                   AND ABS(stake.amount - e.amount) < 0.005
                                   AND stake.created_at BETWEEN (CAST(e.created_at AS TIMESTAMPTZ) - INTERVAL '2 minutes')
                                                            AND (CAST(e.created_at AS TIMESTAMPTZ) + INTERVAL '2 minutes')
                             ) THEN e.amount
                        ELSE 0 END), 0) AS stakes,
                    COALESCE(SUM(CASE
                        WHEN e.event_type = 'game_payout' THEN e.amount
                        WHEN e.event_type = 'bet_settled'
                             AND NOT EXISTS (
                                 SELECT 1 FROM game_activity_events payout
                                 WHERE payout.event_type = 'game_payout'
                                   AND payout.user_id = e.user_id
                                   AND payout.game_type = e.game_type
                                   AND ABS(payout.amount - e.amount) < 0.005
                                   AND payout.created_at BETWEEN (CAST(e.created_at AS TIMESTAMPTZ) - INTERVAL '2 minutes')
                                                             AND (CAST(e.created_at AS TIMESTAMPTZ) + INTERVAL '2 minutes')
                             ) THEN e.amount
                        ELSE 0 END), 0) AS payouts
                 FROM game_activity_events e
                 LEFT JOIN users u ON u.id = e.user_id ${summaryWhere}`,
                summaryParams
            ),
            dbGetAll(
                `SELECT e.id, e.user_id AS userId, e.session_id AS sessionId, e.username,
                        e.event_type AS eventType, e.game_type AS gameType, e.amount,
                        e.description, e.bet_id AS betId, e.details_json AS details,
                        e.created_at AS createdAt
                 FROM game_activity_events e
                 LEFT JOIN users u ON u.id = e.user_id ${where}
                 ORDER BY e.created_at DESC, e.id DESC LIMIT 500`,
                params
            ),
            dbGetAll(
                `SELECT s.id, s.user_id AS userId, s.username, s.started_at AS startedAt,
                        s.last_seen AS lastSeen, s.ended_at AS endedAt, s.current_game AS currentGame,
                        CASE WHEN s.ended_at IS NULL AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                             THEN 1 ELSE 0 END AS online
                 FROM game_activity_sessions s
                 LEFT JOIN users u ON u.id = s.user_id
                 WHERE (? = '' OR s.username LIKE ? OR CAST(s.user_id AS TEXT) LIKE ?
                        OR s.current_game LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)
                   AND ((? = '' AND ? = '') OR EXISTS (
                       SELECT 1 FROM game_activity_events matching
                       WHERE matching.session_id = s.id
                         AND (? = '' OR matching.game_type = ?)
                         AND (? = '' OR matching.event_type = ?)
                   ))
                   AND (? = '' OR CAST(s.last_seen AS DATE) >= CAST(? AS DATE))
                   AND (? = '' OR CAST(s.last_seen AS DATE) <= CAST(? AS DATE))
                 ORDER BY s.last_seen DESC LIMIT 500`,
                [q ? String(q).slice(0, 100) : '', ...Array(5).fill(`%${String(q).slice(0, 100)}%`),
                    game ? String(game).slice(0, 100) : '', type ? String(type).slice(0, 40) : '',
                    game ? String(game).slice(0, 100) : '', game ? String(game).slice(0, 100) : '',
                    type ? String(type).slice(0, 40) : '', type ? String(type).slice(0, 40) : '',
                    from ? String(from).slice(0, 10) : '', from ? String(from).slice(0, 10) : '',
                    to ? String(to).slice(0, 10) : '', to ? String(to).slice(0, 10) : '']
            ),
            dbGetAll(
                `SELECT DISTINCT game_type AS gameType FROM game_activity_events
                 WHERE game_type IS NOT NULL AND game_type != '' ORDER BY game_type`
            )
        ]);
        const stakes = Number(summary && summary.stakes) || 0;
        const payouts = Number(summary && summary.payouts) || 0;
        res.json({
            success: true,
            summary: {
                onlineSessions: sessions.filter(session => session.online === 1).length,
                rounds: Number(summary && summary.rounds) || 0,
                stakes,
                payouts,
                grossProfit: stakes - payouts,
                rtp: stakes > 0 ? payouts / stakes * 100 : 0
            },
            events,
            sessions,
            games: games.map(row => row.gameType)
        });
    } catch (error) {
        console.error('Could not load game activity:', error.message);
        res.status(500).json({ success: false, message: 'Could not load game activity.' });
    }
});

// Promise-based DB helpers. Express 4
// does not auto-await Promise-returning middleware, so every db call must be
// awaited explicitly here or the response is sent after the 25s timeout.
function postgresQueryText(sql) {
    let parameterIndex = 0;
    return sql.replace(/\?/g, () => `$${++parameterIndex}`);
}

const dbGet = async (sql, params = []) => {
    const result = await dbModule.pool.query(postgresQueryText(sql), params);
    return result.rows[0];
};
const dbGetAll = async (sql, params = []) => {
    const result = await dbModule.pool.query(postgresQueryText(sql), params);
    return result.rows;
};
const dbRun = async (sql, params = []) => {
    const result = await dbModule.pool.query(postgresQueryText(sql), params);
    return {
        id: result.rows[0] && result.rows[0].id,
        changes: result.rowCount,
        rowCount: result.rowCount,
        rows: result.rows
    };
};

async function rollbackPostgresClient(client, context) {
    if (!client) return;
    try {
        await client.query('ROLLBACK');
    } catch (rollbackError) {
        console.error(`[${context || 'PostgreSQL transaction'}] Could not roll back transaction:`, rollbackError.message);
    }
}

async function playerPasswordMatches(storedPassword, suppliedPassword) {
    const stored = String(storedPassword || '');
    const supplied = String(suppliedPassword || '');
    if (/^\$2[aby]\$/.test(stored)) return bcrypt.compare(supplied, stored);
    if (/^[a-f0-9]{64}$/i.test(stored)) {
        const suppliedHash = crypto.createHash('sha256').update(supplied).digest();
        const storedHash = Buffer.from(stored, 'hex');
        return crypto.timingSafeEqual(suppliedHash, storedHash);
    }
    const storedBytes = Buffer.from(stored);
    const suppliedBytes = Buffer.from(supplied);
    return storedBytes.length === suppliedBytes.length &&
        crypto.timingSafeEqual(storedBytes, suppliedBytes);
}

async function rootStaffPasswordMatches(storedPassword, suppliedPassword) {
    const stored = String(storedPassword || '');
    if (/^\$2[aby]\$/.test(stored)) {
        return bcrypt.compare(String(suppliedPassword || ''), stored);
    }
    return playerPasswordMatches(stored, suppliedPassword);
}

let rootPasswordOverridesTableReady;
function ensureRootPasswordOverridesTable() {
    if (!rootPasswordOverridesTableReady) {
        rootPasswordOverridesTableReady = dbRun(`CREATE TABLE IF NOT EXISTS root_admin_password_overrides (
            username TEXT PRIMARY KEY,
            password_hash TEXT NOT NULL,
            updated_by TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, []).catch(error => {
            rootPasswordOverridesTableReady = null;
            throw error;
        });
    }
    return rootPasswordOverridesTableReady;
}

app.post('/api/admin/root-login', async (req, res) => {
    const portal = !req.body || req.body.portal === undefined ? 'root' : req.body.portal;
    const allowedPortalRoles = portal === 'root'
        ? ROOT_PORTAL_ROLES
        : portal === 'staff'
            ? STAFF_PORTAL_ROLES
            : null;
    if (!allowedPortalRoles) {
        return res.status(400).json({ success: false, message: 'Choose a valid login portal.' });
    }

    let credentials;
    try {
        credentials = getRootAdminCredentials();
    } catch (error) {
        console.error('Invalid root admin credential configuration:', error.message);
        return res.status(500).json({ success: false, message: 'Root admin login is misconfigured on the server' });
    }

    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!username || !password) {
        return res.status(401).json({ success: false, message: 'Invalid username or password' });
    }

    const entry = credentials
        ? Object.entries(credentials).find(([name]) => name.toLowerCase() === username.toLowerCase())
        : null;
    let authenticatedUsername = '';
    let authenticatedRole = '';
    let managedStaffUserId = null;
    try {
        await ensureStaffAuditTables();
        if (entry) {
            const [configuredUsername, account] = entry;
            if (!allowedPortalRoles.has(String(account.role || '').toLowerCase())) {
                return res.status(401).json({ success: false, message: 'Invalid username or password' });
            }
            await ensureRootPasswordOverridesTable();
            let override;
            try {
                override = await dbGet(
                    'SELECT password_hash FROM root_admin_password_overrides WHERE username = $1',
                    [configuredUsername]
                );
            } catch (error) {
                throw new Error(`Could not read root password overrides: ${error.message}`);
            }
            const passwordMatches = override
                ? await bcrypt.compare(password, override.password_hash)
                : crypto.timingSafeEqual(
                    crypto.createHash('sha256').update(password).digest(),
                    crypto.createHash('sha256').update(account.password).digest()
                );
            if (!passwordMatches) {
                return res.status(401).json({ success: false, message: 'Invalid username or password' });
            }
            authenticatedUsername = configuredUsername;
            authenticatedRole = account.role;
        } else {
            const staffAccount = await dbGet(
                `SELECT id, username, role, status, password
                 FROM users WHERE LOWER(username) = LOWER($1)`,
                [username]
            );
            if (!staffAccount ||
                String(staffAccount.status || 'active').toLowerCase() !== 'active' ||
                !allowedPortalRoles.has(String(staffAccount.role || '').toLowerCase()) ||
                !await rootStaffPasswordMatches(staffAccount.password, password)) {
                return res.status(401).json({ success: false, message: 'Invalid username or password' });
            }
            authenticatedUsername = staffAccount.username;
            authenticatedRole = String(staffAccount.role).toLowerCase();
            managedStaffUserId = Number(staffAccount.id);
        }
    } catch (error) {
        console.error('Could not verify root admin credentials:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify root admin credentials' });
    }

    const sessionId = crypto.randomUUID();
    authToken.sign({
        uid: managedStaffUserId || authenticatedUsername,
        uname: authenticatedUsername,
        role: authenticatedRole,
        portal,
        scope: 'root-admin',
        sid: sessionId,
        ...(managedStaffUserId ? { staffUserId: managedStaffUserId } : {})
    }, '24h', async (token, error) => {
        if (error || !token) {
            console.error('Could not issue root admin session:', error || 'Token not created');
            return res.status(500).json({ success: false, message: 'Could not start a root admin session' });
        }
        try {
            await dbRun(
                `INSERT INTO staff_sessions (id, username, role, ip_address, user_agent)
                 VALUES ($1, $2, $3, $4, $5)`,
                [sessionId, authenticatedUsername, authenticatedRole,
                    req.ip || req.socket.remoteAddress || null,
                    String(req.get('user-agent') || '').slice(0, 500)]
            );
            await dbRun(
                `INSERT INTO staff_activity_events
                 (username, role, session_id, event_type, details)
                 VALUES ($1, $2, $3, 'login', 'Staff signed in')`,
                [authenticatedUsername, authenticatedRole, sessionId]
            );
        } catch (auditError) {
            console.error('Could not record root admin login:', auditError.message);
            return res.status(500).json({ success: false, message: 'Could not record staff login.' });
        }
        res.cookie(portal === 'staff' ? STAFF_ADMIN_COOKIE : ROOT_ADMIN_COOKIE, token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: 24 * 60 * 60 * 1000,
            path: '/api'
        });
        res.json({
            success: true,
            user: { username: authenticatedUsername, role: authenticatedRole },
            loginTime: Date.now()
        });
    });

});

app.get('/api/admin/root-accounts', requireAuth, (req, res) => {
    if (req.authUser.role !== 'superroot') {
        return res.status(403).json({ success: false, message: 'Only Superroot can view configured Root accounts.' });
    }

    try {
        const credentials = getRootAdminCredentials();
        if (!credentials) {
            return res.status(503).json({ success: false, message: 'Root staff accounts are not configured on the server.' });
        }
        ensureRootPasswordOverridesTable()
            .then(() => dbAllWithRetry(
                'SELECT username FROM root_admin_password_overrides',
                []
            ))
            .then(overrides => {
                const overriddenUsers = new Set(overrides.map(row => row.username.toLowerCase()));
                res.json({
                    success: true,
                    accounts: Object.entries(credentials).map(([username, account]) => ({
                        username,
                        role: account.role,
                        status: 'configured',
                        passwordReset: overriddenUsers.has(username.toLowerCase())
                    }))
                });
            })
            .catch(error => {
                console.error('Could not load root staff password status:', error.message);
                if (!res.headersSent) {
                    res.status(500).json({ success: false, message: 'Could not load root staff accounts.' });
                }
            });
    } catch (error) {
        console.error('Could not list configured root staff accounts:', error.message);
        res.status(500).json({ success: false, message: 'Root staff account configuration is invalid.' });
    }
});

app.post('/api/admin/root-accounts/:username/password', requireAuth, async (req, res) => {
    if (req.authUser.role !== 'superroot') {
        return res.status(403).json({ success: false, message: 'Only Superroot can reset root staff passwords.' });
    }

    const username = typeof req.params.username === 'string' ? req.params.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 10) {
        return res.status(400).json({ success: false, message: 'Root staff passwords must be at least 10 characters.' });
    }

    try {
        const credentials = getRootAdminCredentials();
        if (!credentials) {
            return res.status(503).json({ success: false, message: 'Root staff accounts are not configured on the server.' });
        }
        const configured = Object.keys(credentials).find(name => name.toLowerCase() === username.toLowerCase());
        if (!configured) {
            return res.status(404).json({ success: false, message: 'Root staff account not found.' });
        }

        await ensureRootPasswordOverridesTable();
        const passwordHash = await bcrypt.hash(password, 12);
        await dbRun(
            `INSERT INTO root_admin_password_overrides (username, password_hash, updated_by, updated_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
         ON CONFLICT (username) DO UPDATE SET
                password_hash = excluded.password_hash,
                updated_by = excluded.updated_by,
                updated_at = excluded.updated_at`,
            [configured, passwordHash, req.authUser.username]
        );
        await dbRun(
            'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP WHERE username = ? AND logout_at IS NULL',
            [configured]
        );
        console.log(`✅ Root staff password reset: ${configured} by ${req.authUser.username}`);
        res.json({ success: true, message: 'Root staff password reset successfully.' });
    } catch (error) {
        console.error('Could not reset root staff password:', error.message);
        res.status(500).json({ success: false, message: 'Could not reset root staff password.' });
    }
});

app.get('/api/admin/root-session', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    const portal = typeof req.query.portal === 'string' ? req.query.portal : 'root';
    const allowedPortalRoles = portal === 'root'
        ? ROOT_PORTAL_ROLES
        : portal === 'staff'
            ? STAFF_PORTAL_ROLES
            : null;
    if (!allowedPortalRoles || !allowedPortalRoles.has(user.role)) {
        if (res.headersSent) return;
        return res.status(403).json({ success: false, message: 'This account does not belong to this portal.' });
    }
    try {
        const sections = await getEffectiveRootDashboardPermissions(user.role, user.staffUserId);
        if (res.headersSent) return;
        return res.json({
            success: true,
            user: { username: user.username, role: user.role, sections }
        });
    } catch (error) {
        console.error('Could not load Root dashboard permissions:', error.message);
        if (res.headersSent) return;
        return res.status(500).json({ success: false, message: 'Could not load dashboard permissions.' });
    }
});

app.get('/api/admin/staff-control/accounts', requireAuth, async (req, res) => {
    try {
        const rolePlaceholders = ROOT_STAFF_MANAGEMENT_ROLE_LIST.map(() => '?').join(', ');
        const accounts = await dbGetAll(
            `SELECT id, fullname, username, phone, email, role, status, created_at AS createdAt
             FROM users
             WHERE LOWER(role) IN (${rolePlaceholders})
             ORDER BY created_at DESC, id DESC`,
            ROOT_STAFF_MANAGEMENT_ROLE_LIST
        );
        const summary = await dbGet(
            `SELECT COUNT(*) AS total,
                    SUM(CASE WHEN LOWER(COALESCE(status, 'active')) = 'active' THEN 1 ELSE 0 END) AS active,
                    SUM(CASE WHEN LOWER(COALESCE(status, 'active')) != 'active' THEN 1 ELSE 0 END) AS inactive
             FROM users WHERE LOWER(role) IN (${rolePlaceholders})`,
            ROOT_STAFF_MANAGEMENT_ROLE_LIST
        );
        res.json({
            success: true,
            accounts,
            summary: {
                total: Number(summary && summary.total) || 0,
                active: Number(summary && summary.active) || 0,
                inactive: Number(summary && summary.inactive) || 0
            }
        });
    } catch (error) {
        console.error('Could not load Root staff accounts:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Root staff accounts.' });
    }
});

app.post('/api/admin/staff-control/accounts', requireAuth, async (req, res) => {
    const body = req.body || {};
    const fullname = typeof body.fullname === 'string' ? body.fullname.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const phone = normalizeEthiopianPhone(body.phone) || '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = typeof body.role === 'string' ? body.role.trim().toLowerCase() : '';

    if (!fullname || fullname.length > 100 || username.length < 3 || username.length > 100 ||
        !phone || !email || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({
            success: false,
            message: 'Full name, username (3–100 characters), valid Ethiopian phone number, and valid email are required.'
        });
    }
    if (!ROOT_STAFF_MANAGEMENT_ROLES.has(role)) {
        return res.status(400).json({ success: false, message: 'Choose a valid Root staff role.' });
    }
    if (password.length < 10) {
        return res.status(400).json({ success: false, message: 'Staff passwords must be at least 10 characters.' });
    }

    try {
        const usernameConflict = await dbGet(
            'SELECT id FROM users WHERE LOWER(username) = LOWER($1)',
            [username]
        );
        if (usernameConflict || isConfiguredRootUsername(username)) {
            return res.status(400).json({ success: false, message: 'Username conflicts with an existing account.' });
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const result = await dbRun(
            `INSERT INTO users
             (fullname, username, phone, email, password, balance, role, status, permissions, created_at)
             VALUES (?, ?, ?, ?, ?, 0, ?, 'active', '[]', CURRENT_TIMESTAMP)`,
            [fullname, username, phone, email, passwordHash, role]
        );
        res.status(201).json({
            success: true,
            message: 'Staff account created successfully.',
            account: {
                id: result.lastID,
                fullname,
                username,
                phone,
                email,
                role,
                status: 'active'
            }
        });
    } catch (error) {
        console.error('Could not create Root staff account:', error.message);
        if (error && error.code === '23505') {
            return res.status(400).json({ success: false, message: 'Username is already registered.' });
        }
        res.status(500).json({ success: false, message: 'Could not create Root staff account.' });
    }
});

app.get('/api/admin/staff-control/permissions', requireAuth, async (req, res) => {
    if (req.authUser.role !== 'superroot') {
        return res.status(403).json({ success: false, message: 'Only Superroot can manage Root staff permissions.' });
    }

    try {
        const permissions = {};
        for (const role of ROOT_STAFF_MANAGEMENT_ROLE_LIST) {
            permissions[role] = await getRootDashboardPermissions(role);
        }
        res.json({
            success: true,
            roles: ROOT_STAFF_MANAGEMENT_ROLE_LIST,
            sections: ROOT_DASHBOARD_SECTIONS,
            permissions
        });
    } catch (error) {
        console.error('Could not load Root staff permissions:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Root staff permissions.' });
    }
});

app.put('/api/admin/staff-control/permissions/:role', requireAuth, async (req, res) => {
    if (req.authUser.role !== 'superroot') {
        return res.status(403).json({ success: false, message: 'Only Superroot can manage Root staff permissions.' });
    }

    const role = String(req.params.role || '').trim().toLowerCase();
    if (!ROOT_STAFF_MANAGEMENT_ROLES.has(role)) {
        return res.status(400).json({ success: false, message: 'Choose a configurable Root staff role.' });
    }
    const selectedSections = normalizeRootDashboardPermissionList(req.body && req.body.sections);
    if (!selectedSections) {
        return res.status(400).json({ success: false, message: 'One or more dashboard sections are invalid.' });
    }

    try {
        await ensureRootStaffControlTables();
        await dbRun(
            `INSERT INTO root_staff_role_permissions (role, sections_json, updated_by, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(role) DO UPDATE SET
                sections_json = excluded.sections_json,
                updated_by = excluded.updated_by,
                updated_at = excluded.updated_at`,
            [role, JSON.stringify(selectedSections), req.authUser.username]
        );
        res.json({ success: true, role, sections: selectedSections });
    } catch (error) {
        console.error('Could not save Root staff permissions:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Root staff permissions.' });
    }
});

app.get('/api/admin/staff-control/permissions/accounts/:id', requireAuth, async (req, res) => {
    if (req.authUser.role !== 'superroot') {
        return res.status(403).json({ success: false, message: 'Only Superroot can manage Root staff permissions.' });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'A valid staff account id is required.' });
    }
    try {
        const account = await dbGet(
            'SELECT id, username, fullname, role FROM users WHERE id = ?',
            [id]
        );
        if (!account || !ROOT_STAFF_MANAGEMENT_ROLES.has(String(account.role || '').toLowerCase())) {
            return res.status(404).json({ success: false, message: 'Root staff account not found.' });
        }
        await ensureRootStaffControlTables();
        const override = await dbGet(
            'SELECT sections_json FROM root_staff_user_permissions WHERE user_id = ?',
            [id]
        );
        const sections = override
            ? await getEffectiveRootDashboardPermissions(account.role, id)
            : await getRootDashboardPermissions(account.role);
        res.json({
            success: true,
            account: { id: Number(account.id), username: account.username, fullname: account.fullname, role: account.role },
            customized: Boolean(override),
            sections
        });
    } catch (error) {
        console.error('Could not load Root staff account permissions:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Root staff account permissions.' });
    }
});

app.put('/api/admin/staff-control/permissions/accounts/:id', requireAuth, async (req, res) => {
    if (req.authUser.role !== 'superroot') {
        return res.status(403).json({ success: false, message: 'Only Superroot can manage Root staff permissions.' });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'A valid staff account id is required.' });
    }
    try {
        const account = await dbGet('SELECT id, role FROM users WHERE id = ?', [id]);
        if (!account || !ROOT_STAFF_MANAGEMENT_ROLES.has(String(account.role || '').toLowerCase())) {
            return res.status(404).json({ success: false, message: 'Root staff account not found.' });
        }
        await ensureRootStaffControlTables();
        if (req.body && req.body.inheritRole === true) {
            await dbRun('DELETE FROM root_staff_user_permissions WHERE user_id = ?', [id]);
            return res.json({
                success: true,
                customized: false,
                sections: await getRootDashboardPermissions(account.role)
            });
        }
        const sections = normalizeRootDashboardPermissionList(req.body && req.body.sections);
        if (!sections) {
            return res.status(400).json({ success: false, message: 'One or more dashboard sections are invalid.' });
        }
        await dbRun(
            `INSERT INTO root_staff_user_permissions (user_id, sections_json, updated_by, updated_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(user_id) DO UPDATE SET
                sections_json = excluded.sections_json,
                updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP`,
            [id, JSON.stringify(sections), req.authUser.username]
        );
        res.json({ success: true, customized: true, sections });
    } catch (error) {
        console.error('Could not save Root staff account permissions:', error.message);
        res.status(500).json({ success: false, message: 'Could not save Root staff account permissions.' });
    }
});

app.put('/api/admin/staff-control/accounts/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'A valid staff account id is required.' });
    }

    const { fullname, username, phone, email, role, status } = req.body || {};
    try {
        const account = await dbGet('SELECT id, username, role, status FROM users WHERE id = ?', [id]);
        if (!account || !ROOT_STAFF_MANAGEMENT_ROLES.has(String(account.role || '').toLowerCase())) {
            return res.status(404).json({ success: false, message: 'Root staff account not found.' });
        }
        if (Number(req.authUser.staffUserId) === id &&
            ((role !== undefined && String(role).toLowerCase() !== String(account.role).toLowerCase()) ||
             (status !== undefined && String(status).toLowerCase() !== String(account.status).toLowerCase()))) {
            return res.status(400).json({ success: false, message: 'You cannot change your own staff role or status.' });
        }

        const updates = [];
        const values = [];
        const addUpdate = (column, value) => {
            updates.push(`${column} = ?`);
            values.push(value);
        };
        if (fullname !== undefined) {
            if (typeof fullname !== 'string' || !fullname.trim() || fullname.trim().length > 100) {
                return res.status(400).json({ success: false, message: 'Full name must be between 1 and 100 characters.' });
            }
            addUpdate('fullname', fullname.trim());
        }
        if (username !== undefined) {
            if (typeof username !== 'string' || username.trim().length < 3 || username.trim().length > 100) {
                return res.status(400).json({ success: false, message: 'Username must be between 3 and 100 characters.' });
            }
            const cleanUsername = username.trim();
            const conflict = await dbGet(
                'SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id != $2',
                [cleanUsername, id]
            );
            if (conflict) return res.status(400).json({ success: false, message: 'Username already exists.' });
            if (isConfiguredRootUsername(cleanUsername)) {
                return res.status(400).json({ success: false, message: 'Username conflicts with a configured Root account.' });
            }
            addUpdate('username', cleanUsername);
        }
        if (phone !== undefined) {
            const normalizedPhone = normalizeEthiopianPhone(phone);
            if (!normalizedPhone) {
                return res.status(400).json({ success: false, message: 'Enter a valid Ethiopian phone number (09XXXXXXXX or +2519XXXXXXXX).' });
            }
            addUpdate('phone', normalizedPhone);
        }
        if (email !== undefined) {
            if (typeof email !== 'string' || email.trim().length > 200 ||
                (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) {
                return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
            }
            addUpdate('email', email.trim());
        }
        if (role !== undefined) {
            const cleanRole = typeof role === 'string' ? role.trim().toLowerCase() : '';
            if (!ROOT_STAFF_MANAGEMENT_ROLES.has(cleanRole)) {
                return res.status(400).json({ success: false, message: 'Choose a valid Root staff role.' });
            }
            addUpdate('role', cleanRole);
        }
        if (status !== undefined) {
            const cleanStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
            if (!['active', 'suspended', 'banned'].includes(cleanStatus)) {
                return res.status(400).json({ success: false, message: 'Choose a valid account status.' });
            }
            addUpdate('status', cleanStatus);
        }
        if (!updates.length) {
            return res.json({ success: true, message: 'No changes made.' });
        }

        values.push(id);
        await dbRun(
            `UPDATE users SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            values
        );
        if ((role !== undefined && String(role).toLowerCase() !== String(account.role).toLowerCase()) ||
            (status !== undefined && String(status).toLowerCase() !== String(account.status || 'active').toLowerCase())) {
            await dbRun(
                'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP WHERE username = ? AND logout_at IS NULL',
                [account.username]
            );
        } else if (username !== undefined && username.trim() !== account.username) {
            await dbRun(
                'UPDATE staff_sessions SET username = ? WHERE username = ? AND logout_at IS NULL',
                [username.trim(), account.username]
            );
        }
        res.json({ success: true, message: 'Root staff account updated.' });
    } catch (error) {
        console.error('Could not update Root staff account:', error.message);
        res.status(500).json({ success: false, message: 'Could not update Root staff account.' });
    }
});

app.post('/api/admin/staff-control/accounts/:id/password', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'A valid staff account id is required.' });
    }
    if (password.length < 10) {
        return res.status(400).json({ success: false, message: 'Root staff passwords must be at least 10 characters.' });
    }

    try {
        const account = await dbGet('SELECT username, role FROM users WHERE id = $1', [id]);
        if (!account || !ROOT_STAFF_MANAGEMENT_ROLES.has(String(account.role || '').toLowerCase())) {
            return res.status(404).json({ success: false, message: 'Root staff account not found.' });
        }
        const passwordHash = await bcrypt.hash(password, 12);
        await dbRun(
            'UPDATE users SET password = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [passwordHash, id]
        );
        await dbRun(
            'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP WHERE username = ? AND logout_at IS NULL',
            [account.username]
        );
        res.json({ success: true, message: 'Root staff password reset successfully.' });
    } catch (error) {
        console.error('Could not reset Root staff password:', error.message);
        res.status(500).json({ success: false, message: 'Could not reset Root staff password.' });
    }
});

app.get('/api/admin/staff-control/activity', requireAuth, async (req, res) => {
    const page = Math.min(1000000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const pageSize = Math.min(100, Math.max(10, Number.parseInt(req.query.pageSize, 10) || 25));
    const username = typeof req.query.username === 'string' ? req.query.username.trim().slice(0, 100) : '';
    const role = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : '';
    const eventType = typeof req.query.eventType === 'string' ? req.query.eventType.trim().toLowerCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100).toLowerCase() : '';
    const from = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const to = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const isValidDate = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const date = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };

    if ((role && !ROOT_ADMIN_ROLES.has(role)) ||
        (eventType && !['login', 'logout', 'change'].includes(eventType)) ||
        (from && !isValidDate(from)) || (to && !isValidDate(to)) ||
        (from && to && from > to)) {
        return res.status(400).json({ success: false, message: 'One or more activity filters are invalid.' });
    }

    const filters = [];
    const values = [];
    if (username) {
        filters.push('LOWER(activity.username) = LOWER(?)');
        values.push(username);
    }
    if (role) {
        filters.push('LOWER(activity.role) = ?');
        values.push(role);
    }
    if (eventType) {
        filters.push('LOWER(activity.event_type) = ?');
        values.push(eventType);
    }
    if (search) {
        const searchPattern = `%${search}%`;
        filters.push(`(
            LOWER(COALESCE(activity.username, '')) LIKE ? OR
            LOWER(COALESCE(activity.role, '')) LIKE ? OR
            LOWER(COALESCE(activity.details, '')) LIKE ? OR
            LOWER(COALESCE(activity.route, '')) LIKE ? OR
            LOWER(COALESCE(activity.method, '')) LIKE ? OR
            EXISTS (
                SELECT 1 FROM users staff
                WHERE LOWER(staff.username) = LOWER(activity.username)
                AND (
                    LOWER(COALESCE(staff.fullname, '')) LIKE ? OR
                    LOWER(COALESCE(staff.phone, '')) LIKE ? OR
                    LOWER(COALESCE(staff.email, '')) LIKE ?
                )
            )
        )`);
        values.push(...Array(8).fill(searchPattern));
    }
    if (from) {
        filters.push('CAST(activity.created_at AS DATE) >= CAST(? AS DATE)');
        values.push(from);
    }
    if (to) {
        filters.push('CAST(activity.created_at AS DATE) <= CAST(? AS DATE)');
        values.push(to);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    try {
        await ensureStaffAuditTables();
        const [count, summary, events] = await Promise.all([
            dbGet(`SELECT COUNT(*) AS total FROM staff_activity_events activity ${where}`, values),
            dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN LOWER(activity.event_type) = 'login' THEN 1 ELSE 0 END) AS logins,
                        SUM(CASE WHEN LOWER(activity.event_type) = 'change' THEN 1 ELSE 0 END) AS changes,
                        SUM(CASE WHEN COALESCE(activity.status_code, 0) >= 400 THEN 1 ELSE 0 END) AS failures
                 FROM staff_activity_events activity ${where}`,
                values
            ),
            dbGetAll(
                `SELECT activity.id, activity.username, activity.role, activity.session_id AS sessionId,
                        activity.event_type AS eventType, activity.method, activity.route,
                        activity.status_code AS statusCode, activity.details, activity.created_at AS createdAt
                 FROM staff_activity_events activity ${where}
                 ORDER BY activity.created_at DESC, activity.id DESC LIMIT ? OFFSET ?`,
                [...values, pageSize, (page - 1) * pageSize]
            )
        ]);
        const total = Number(count && count.total) || 0;
        res.json({
            success: true,
            events,
            summary: {
                total: Number(summary && summary.total) || 0,
                logins: Number(summary && summary.logins) || 0,
                changes: Number(summary && summary.changes) || 0,
                failures: Number(summary && summary.failures) || 0
            },
            pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) }
        });
    } catch (error) {
        console.error('Could not load filtered Root staff activity:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Root staff activity.' });
    }
});

app.get('/api/admin/staff-activity', requireAuth, async (req, res) => {
    try {
        await ensureStaffAuditTables();
        const [events, sessions] = await Promise.all([
            dbGetAll(
                `SELECT id, username, role, session_id AS sessionId, event_type AS eventType,
                        method, route, status_code AS statusCode, details, created_at AS createdAt
                 FROM staff_activity_events ORDER BY created_at DESC, id DESC LIMIT 500`
            ),
            dbGetAll(
                `SELECT id, username, role, login_at AS loginAt, last_seen AS lastSeen,
                        logout_at AS logoutAt, ip_address AS ipAddress,
                        CASE WHEN logout_at IS NULL AND CAST(last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                             THEN 1 ELSE 0 END AS online
                 FROM staff_sessions ORDER BY login_at DESC LIMIT 200`
            )
        ]);
        res.json({ success: true, events, sessions });
    } catch (error) {
        console.error('Could not load staff activity:', error.message);
        res.status(500).json({ success: false, message: 'Could not load staff activity.' });
    }
});

const databaseBackupDirectory = path.join(__dirname, '..', 'selam-games-private-backups');

app.get('/api/admin/database-backups', requireAuth, async (req, res) => {
    try {
        await ensureStaffAuditTables();
        const backups = await dbGetAll(
            `SELECT id, created_by AS createdBy, created_at AS createdAt, file_size AS fileSize
             FROM staff_database_backups ORDER BY created_at DESC LIMIT 100`
        );
        res.json({ success: true, backups });
    } catch (error) {
        console.error('Could not list database backups:', error.message);
        res.status(500).json({ success: false, message: 'Could not list database backups.' });
    }
});

app.post('/api/admin/database-backups', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'it'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot create database backups.' });
    }
    try {
        await ensureStaffAuditTables();
        fs.mkdirSync(databaseBackupDirectory, { recursive: true });
        const backupId = `kasa-games-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}.db`;
        const backupPath = path.join(databaseBackupDirectory, backupId);
        await db.backup(backupPath);
        const fileSize = fs.statSync(backupPath).size;
        await dbRun(
            'INSERT INTO staff_database_backups (id, created_by, file_size) VALUES (?, ?, ?)',
            [backupId, req.authUser.username, fileSize]
        );
        res.json({ success: true, backup: { id: backupId, createdBy: req.authUser.username, fileSize } });
    } catch (error) {
        console.error('Could not create database backup:', error.message);
        res.status(500).json({ success: false, message: 'Could not create database backup.' });
    }
});

app.post('/api/admin/database-backups/:id/restore', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Only Superroot or Admin can restore a database backup.' });
    }
    return res.status(501).json({
        success: false,
        message: 'Database backup restoration is not available through this PostgreSQL endpoint.'
    });
});

app.delete('/api/admin/game-bets', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    if (!['superroot', 'admin'].includes(user.role)) {
        return res.status(403).json({ success: false, message: 'Only a superroot or admin can clear game bet history' });
    }

    try {
        const result = await dbRun('DELETE FROM bets', []);
        res.json({ success: true, deletedCount: result.changes });
    } catch (error) {
        console.error('Could not clear game bet history:', error.message);
        res.status(500).json({ success: false, message: 'Could not clear game bet history' });
    }
});

app.post('/api/admin/root-logout', async (req, res) => {
    const portal = getRootAdminPortal(req);
    const user = await getAuthUser(req);
    if (user) {
        try {
            await ensureStaffAuditTables();
            const sessionId = await getStaffSessionId(req);
            if (sessionId) {
                await dbRun(
                    'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP, last_seen = CURRENT_TIMESTAMP WHERE id = ? AND logout_at IS NULL',
                    [sessionId]
                );
            }
            await dbRun(
                `INSERT INTO staff_activity_events
                 (username, role, session_id, event_type, method, route, status_code, details)
                 VALUES (?, ?, ?, 'logout', 'POST', '/api/admin/root-logout', 200, ?)`,
                [user.username, user.role, sessionId, portal === 'staff' ? 'Staff signed out' : 'Root admin signed out']
            );
        } catch (error) {
            console.error('Could not record root admin logout:', error.message);
            return res.status(500).json({ success: false, message: 'Could not record staff logout.' });
        }
    }
    const cookieOptions = {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api'
    };
    [ROOT_ADMIN_COOKIE, STAFF_ADMIN_COOKIE].forEach(cookieName => {
        res.clearCookie(cookieName, cookieOptions);
        res.clearCookie(cookieName, { ...cookieOptions, path: '/' });
    });
    res.json({ success: true });
});

// Respond helper
function respond(res, data, code = 200) {
    res.status(code).json(data);
}

const ESPN_FOOTBALL_LEAGUES = new Set([
    'premier league', 'epl', 'bundesliga', 'serie a', 'la liga', 'ligue 1', 'eredivisie',
    'primeira liga', 'championship', 'scottish premiership', 'uefa champions league',
    'champions league', 'ucl',
    'uefa europa league', 'uefa europa conference league', 'conference league', 'fa cup',
    'copa del rey', 'dfb pokal', 'coppa italia', 'mls', 'liga mx', 'brasileirao',
    'argentine primera division', 'belgian pro league', 'turkish super lig',
    'austrian bundesliga', 'swiss super league', 'danish superliga', 'fifa world cup',
    'world cup qualifiers', 'uefa euro', 'uefa nations league', 'copa america', 'afcon',
    'concacaf gold cup', 'a league', 'j1 league', 'k league 1'
]);
const ESPN_OTHER_SPORTS = new Set([
    'nba', 'wnba', 'ncaa basketball', 'nfl', 'ncaa football', 'nhl', 'mlb', 'ufc', 'boxing',
    'atp', 'atp tour', 'wta', 'wta tour', 'grand slam', 'pga', 'lpga', 'ipl', 'icc', 'icc cricket',
    'formula 1', 'f1', 'nascar', 'motogp', 'khl', 'iihf international', 'euroleague',
    'ehf champions league', 'ihf world championship', 'bundesliga handball',
    'fivb international', 'cev champions league', 'italian superlega', 'pfl', 'bellator',
    'world boxing', 'wbc', 'ibf', 'npb', 'kbo', 'bpl', 'united rugby championship',
    'six nations', 'rugby world cup'
]);
const ESPN_FOOTBALL_COMPETITIONS = {
    'premier league': 'eng.1', 'english premier league': 'eng.1', 'english premier': 'eng.1',
    epl: 'eng.1', bundesliga: 'ger.1', 'serie a': 'ita.1',
    'la liga': 'esp.1', 'ligue 1': 'fra.1', eredivisie: 'ned.1', 'primeira liga': 'por.1',
    championship: 'eng.2', 'scottish premiership': 'sco.1', 'uefa champions league': 'uefa.champions',
    'uefa europa league': 'uefa.europa',     'uefa europa conference league': 'uefa.europa.conf', 'champions league': 'uefa.champions',
    ucl: 'uefa.champions',
    'conference league': 'uefa.europa.conf', 'fa cup': 'eng.fa', 'copa del rey': 'esp.copa_del_rey',
    'dfb pokal': 'ger.dfb_pokal', 'coppa italia': 'ita.coppa_italia', mls: 'usa.1',
    'liga mx': 'mex.1', brasileirao: 'bra.1', 'argentine primera division': 'arg.1',
    'belgian pro league': 'bel.1', 'turkish super lig': 'tur.1', 'austrian bundesliga': 'aut.1',
    'swiss super league': 'sui.1', 'danish superliga': 'den.1', 'a league': 'aus.1',
    'j1 league': 'jpn.1', 'k league 1': 'kor.1'
};

function normalizeLeagueName(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function resolveEspnCompetition(league) {
    const sport = String(league.sport || '').toLowerCase();
    const name = normalizeLeagueName(league.name);
    const code = normalizeLeagueName(league.code).replace(/\s/g, '');
    if (/ethiopian|ethiopia/.test(`${name} ${String(league.country || '').toLowerCase()}`)) return null;
    if (sport === 'football') {
        if (code === 'epl' || code === 'engpremier' || code === 'englishpremier') return 'eng.1';
        if (!ESPN_FOOTBALL_LEAGUES.has(name) && !ESPN_FOOTBALL_LEAGUES.has(code) &&
            !ESPN_FOOTBALL_COMPETITIONS[name]) return null;
        return ESPN_FOOTBALL_COMPETITIONS[name] || ESPN_FOOTBALL_COMPETITIONS[code] || null;
    }
    if (ESPN_OTHER_SPORTS.has(name) || ESPN_OTHER_SPORTS.has(code)) {
        if (name === 'ncaa basketball') return 'mens-college-basketball';
        if (name === 'ncaa football') return 'college-football';
        if (name === 'formula 1' || name === 'f1') return 'f1';
        if (name === 'icc cricket') return 'icc';
        if (name === 'ipl') return 'ipl';
        if (name === 'atp tour' || code === 'atp') return 'atp';
        if (name === 'wta tour' || code === 'wta') return 'wta';
        if (name === 'nba' || code === 'nba') return 'nba';
        if (name === 'wnba' || code === 'wnba') return 'wnba';
        if (name === 'nhl' || code === 'nhl') return 'nhl';
        if (name === 'ncaa basketball' || code === 'ncaa') return 'mens-college-basketball';
        if (name === 'formula 1' || code === 'f1') return 'f1';
        if (name === 'nascar' || code === 'nascar') return 'nascar';
        if (name === 'motogp' || code === 'motogp') return 'motogp';
        return name.replace(/\s/g, '-');
    }
    return null;
}

function espnDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '')
        ? value.replace(/-/g, '')
        : '';
}

function isValidIsoDate(value) {
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function fetchFixtureJson(url, timeoutMs = 15000, headers = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: controller.signal });
        const text = await response.text();
        if (!response.ok) return { ok: false, status: response.status };
        try { return { ok: true, payload: JSON.parse(text), status: response.status }; }
        catch (error) { return { ok: false, status: response.status, parseError: true }; }
    } catch (error) {
        return { ok: false, status: 0, error: error.name === 'AbortError' ? 'timeout' : error.message };
    } finally {
        clearTimeout(timeout);
    }
}

async function fetchEspnFixtureEvents(league, competition, from, to, mode, query) {
    const sportPaths = {
        football: 'soccer',
        basketball: 'basketball',
        tennis: 'tennis',
        'ice-hockey': 'hockey',
        hockey: 'hockey',
        baseball: 'baseball',
        cricket: 'cricket',
        mma: 'mma',
        boxing: 'boxing',
        volleyball: 'volleyball',
        handball: 'handball',
        rugby: 'rugby',
        motorsport: 'racing'
    };
    const sportPath = sportPaths[String(league.sport || '').toLowerCase()] || String(league.sport || '').toLowerCase();
    const dateValues = [];
    const start = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
        dateValues.push(cursor.toISOString().slice(0, 10).replace(/-/g, ''));
    }
    const dailyResults = await Promise.all(dateValues.map(async dateValue => {
        const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/${sportPath}/${competition}/scoreboard`);
        url.searchParams.set('dates', dateValue);
        return fetchFixtureJson(url, 15000, { 'User-Agent': 'BETKIBET/1.0' });
    }));
    const eventsById = new Map();
    for (const result of dailyResults) {
        if (!result.ok) continue;
        for (const event of (result.payload.events || [])) {
            if (event.id) eventsById.set(String(event.id), event);
        }
    }
    return [...eventsById.values()].map(event => {
        const competitionData = (event.competitions || [])[0] || {};
        const competitors = [...(competitionData.competitors || [])];
        if (!competitors.length && Array.isArray(event.competitions)) {
            for (const item of event.competitions) {
                if (Array.isArray(item.competitors) && item.competitors.length) {
                    competitors.push(...item.competitors);
                    break;
                }
            }
        }
        const home = competitors.find(team => team.homeAway === 'home') || competitors[0] || {};
        const away = competitors.find(team => team.homeAway === 'away') || competitors[1] || {};
        const eventStatus = event.status || competitionData.status || {};
        const state = eventStatus.type && eventStatus.type.state || '';
        const completed = Boolean(eventStatus.type && eventStatus.type.completed) || state === 'post';
        const score = team => {
            const value = team.score;
            return value !== undefined && value !== null && /^\d+$/.test(String(value)) ? Number(value) : null;
        };
        return {
            external_id: String(event.id || ''),
            sport: league.sport,
            league_code: league.code,
            league_name: league.name,
            home_team_name: home.team && home.team.displayName || home.displayName || '',
            away_team_name: away.team && away.team.displayName || away.displayName || '',
            kickoff: event.date || '',
            status: completed ? 'completed' : state || 'scheduled',
            completed,
            home_score: score(home),
            away_score: score(away),
            source_url: event.links && event.links[0] && event.links[0].href || '',
            source: 'ESPN'
        };
    }).filter(event => event.home_team_name && event.away_team_name)
        .filter(event => mode === 'results'
            ? event.completed
            : !event.completed &&
                !['in', 'live'].includes(String(event.status || '').toLowerCase()) &&
                Number.isFinite(new Date(event.kickoff).getTime()))
        .filter(event => !query || `${event.home_team_name} ${event.away_team_name} ${event.league_name}`.toLowerCase().includes(query));
}

function openLigaLeagueSlug(league) {
    const name = normalizeLeagueName(league.name);
    if (league.sport === 'football' && (name === 'bundesliga' || name.includes('bundesliga'))) return 'bl1';
    return null;
}

async function fetchOpenLigaEvents(league, from, to, mode, query) {
    const slug = openLigaLeagueSlug(league);
    if (!slug) return [];
    const season = Number(String(from).slice(0, 4));
    const result = await fetchFixtureJson(`https://api.openligadb.de/getmatchdata/${slug}/${season}`, 15000);
    if (!result.ok || !Array.isArray(result.payload)) return [];
    return result.payload.map(match => {
        const kickoff = match.matchDateTime || '';
        const completed = Boolean(match.matchIsFinished);
        const goals = Array.isArray(match.matchResults) ? match.matchResults.find(item => item.resultTypeID === 2 || item.resultName === 'Endergebnis') : null;
        return {
            external_id: String(match.matchID || ''),
            sport: league.sport,
            league_code: league.code,
            league_name: league.name,
            home_team_name: match.team1 && match.team1.teamName || '',
            away_team_name: match.team2 && match.team2.teamName || '',
            kickoff,
            status: completed ? 'completed' : 'scheduled',
            completed,
            home_score: goals ? Number(goals.pointsTeam1) : null,
            away_score: goals ? Number(goals.pointsTeam2) : null,
            source_url: '',
            source: 'OpenLigaDB'
        };
    }).filter(event => event.kickoff >= `${from}T00:00:00Z` && event.kickoff <= `${to}T23:59:59Z`)
        .filter(event => mode === 'results' ? event.completed : !event.completed)
        .filter(event => !query || `${event.home_team_name} ${event.away_team_name} ${event.league_name}`.toLowerCase().includes(query));
}

async function fetchTheSportsDBEvents(league, from, to, mode, query) {
    const name = normalizeLeagueName(league.name);
    const allowed = new Set(['bundesliga', 'premier league', 'epl', 'la liga', 'serie a', 'ligue 1']);
    if (!allowed.has(name)) return [];
    const key = process.env.THESPORTSDB_API_KEY || '3';
    const events = [];
    const cursor = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    for (let day = new Date(cursor); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
        const date = day.toISOString().slice(0, 10);
        const url = `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(key)}/eventsday.php?d=${date}&s=Soccer&l=${encodeURIComponent(league.name)}`;
        const result = await fetchFixtureJson(url, 15000);
        if (result.ok && Array.isArray(result.payload.events)) events.push(...result.payload.events);
    }
    return events.map(event => {
        const completed = Boolean(event.strStatus === 'Match Finished' || event.intHomeScore !== null);
        return {
            external_id: String(event.idEvent || ''),
            sport: league.sport,
            league_code: league.code,
            league_name: league.name,
            home_team_name: event.strHomeTeam || '',
            away_team_name: event.strAwayTeam || '',
            kickoff: `${event.dateEvent || ''}T${event.strTime || '12:00:00'}Z`,
            status: completed ? 'completed' : 'scheduled',
            completed,
            home_score: event.intHomeScore == null ? null : Number(event.intHomeScore),
            away_score: event.intAwayScore == null ? null : Number(event.intAwayScore),
            source_url: event.strVideo || '',
            source: 'TheSportsDB'
        };
    }).filter(event => event.home_team_name && event.away_team_name)
        .filter(event => mode === 'results' ? event.completed : !event.completed)
        .filter(event => !query || `${event.home_team_name} ${event.away_team_name} ${event.league_name}`.toLowerCase().includes(query));
}

async function fetchConfiguredFixtureEvents(league, from, to, mode, query) {
    let baseUrl = String(process.env.SPORT_FIXTURE_PROVIDER_URL || '').trim();
    if (!baseUrl && bettingApiSettingsAPI.getFixtureProviderProfile) {
        try {
            const profile = await bettingApiSettingsAPI.getFixtureProviderProfile();
            if (profile && profile.configured) baseUrl = String(profile.baseUrl || '').trim();
        } catch (error) {
            console.warn('[SPORT] Could not load configured fixture provider profile:', error.message);
        }
    }
    if (!baseUrl) return [];
    const url = new URL(baseUrl);
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);
    url.searchParams.set('league', league.name);
    url.searchParams.set('mode', mode);
    const headers = {};
    if (process.env.SPORT_FIXTURE_PROVIDER_KEY) headers.Authorization = `Bearer ${process.env.SPORT_FIXTURE_PROVIDER_KEY}`;
    if (process.env.SPORT_FIXTURE_PROVIDER_API_KEY) headers['X-API-Key'] = process.env.SPORT_FIXTURE_PROVIDER_API_KEY;
    const result = await fetchFixtureJson(url, 15000, headers);
    if (!result.ok) return [];
    const payload = result.payload;
    const sourceEvents = Array.isArray(payload) ? payload :
        Array.isArray(payload.events) ? payload.events :
        Array.isArray(payload.matches) ? payload.matches :
        Array.isArray(payload.response) ? payload.response : [];
    return sourceEvents.map(event => {
        const home = event.home_team_name || event.homeTeam && (event.homeTeam.name || event.homeTeam) || event.teams && event.teams.home && event.teams.home.name || '';
        const away = event.away_team_name || event.awayTeam && (event.awayTeam.name || event.awayTeam) || event.teams && event.teams.away && event.teams.away.name || '';
        const kickoff = event.kickoff || event.utcDate || event.date || event.fixture && event.fixture.date || '';
        const completed = event.completed === true ||
            ['finished', 'ft', 'completed'].includes(String(event.status || '').toLowerCase());
        const score = event.score && event.score.fullTime || event.goals || {};
        return {
            external_id: String(event.external_id || event.id || event.idEvent || event.fixture && event.fixture.id || ''),
            sport: league.sport,
            league_code: league.code,
            league_name: league.name,
            home_team_name: String(home),
            away_team_name: String(away),
            kickoff: String(kickoff),
            status: completed ? 'completed' : 'scheduled',
            completed,
            home_score: event.home_score != null ? event.home_score : (score.home != null ? score.home : ((event.goals && event.goals.home) ?? null)),
            away_score: event.away_score != null ? event.away_score : (score.away != null ? score.away : ((event.goals && event.goals.away) ?? null)),
            source_url: event.source_url || '',
            source: 'Configured provider'
        };
    }).filter(event => event.home_team_name && event.away_team_name)
        .filter(event => mode === 'results' ? event.completed : !event.completed)
        .filter(event => !query || `${event.home_team_name} ${event.away_team_name} ${event.league_name}`.toLowerCase().includes(query));
}

async function fetchOddsApiFixtureEvents(league, from, to, mode, query) {
    if (!bettingApiSettingsAPI.getOddsApiKey) return [];
    const apiKey = await bettingApiSettingsAPI.getOddsApiKey();
    if (!apiKey) return [];
    const sportKeys = {
        EPL: 'soccer_epl', BUN: 'soccer_germany_bundesliga',
        SERIEA: 'soccer_italy_serie_a', LALIGA: 'soccer_spain_la_liga',
        LIGUE1: 'soccer_france_ligue_one', UCL: 'soccer_uefa_champs_league',
        MLS: 'soccer_usa_mls', NBA: 'basketball_nba', WNBA: 'basketball_wnba',
        NHL: 'icehockey_nhl', NFL: 'americanfootball_nfl'
    };
    const sportKey = sportKeys[String(league.code || '').toUpperCase()];
    if (!sportKey) return [];
    const url = new URL(`https://api.the-odds-api.com/v4/sports/${sportKey}/events`);
    url.searchParams.set('apiKey', apiKey);
    url.searchParams.set('regions', 'eu');
    url.searchParams.set('dateFormat', 'iso');
    const result = await fetchFixtureJson(url, 15000);
    if (!result.ok || !Array.isArray(result.payload)) return [];
    return result.payload.map(event => ({
        external_id: String(event.id || ''),
        sport: league.sport,
        league_code: league.code,
        league_name: league.name,
        home_team_name: event.home_team || '',
        away_team_name: event.away_team || '',
        kickoff: event.commence_time || '',
        status: 'scheduled',
        completed: false,
        home_score: null,
        away_score: null,
        source_url: '',
        source: 'The Odds API'
    })).filter(event => event.kickoff >= `${from}T00:00:00Z` && event.kickoff <= `${to}T23:59:59Z`)
        .filter(event => mode === 'fixtures')
        .filter(event => !query || `${event.home_team_name} ${event.away_team_name}`.toLowerCase().includes(query));
}

app.get('/api/sport-own-manage/web-search', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { sport, league_code: leagueCode, from, to, mode } = req.query;
    const startDate = espnDate(from);
    const endDate = espnDate(to);
    if (!startDate || !endDate || !isValidIsoDate(from) || !isValidIsoDate(to) || startDate > endDate) {
        return res.status(400).json({ success: false, error: 'Choose a valid start and end date.' });
    }
    const start = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    if ((end - start) / 86400000 > 13) {
        return res.status(400).json({ success: false, error: 'Search up to 14 days at a time.' });
    }
    if (!['fixtures', 'results'].includes(mode)) {
        return res.status(400).json({ success: false, error: 'Choose fixtures or results search.' });
    }
    try {
        let league = await dbGetWithRetry(
            'SELECT code, name, sport, country FROM sport_leagues WHERE UPPER(code) = UPPER(?) AND is_active = 1',
            [String(leagueCode || '')]
        );
        if (!league) {
            const worldFixtureCatalog = {
                EPL: ['Premier League', 'football', 'England'], BUN: ['Bundesliga', 'football', 'Germany'],
                SERIEA: ['Serie A', 'football', 'Italy'], LALIGA: ['La Liga', 'football', 'Spain'],
                LIGUE1: ['Ligue 1', 'football', 'France'], ERED: ['Eredivisie', 'football', 'Netherlands'],
                POR1: ['Primeira Liga', 'football', 'Portugal'], SCO: ['Scottish Premiership', 'football', 'Scotland'],
                UCL: ['UEFA Champions League', 'football', 'Europe'], UEL: ['UEFA Europa League', 'football', 'Europe'],
                UECL: ['UEFA Europa Conference League', 'football', 'Europe'], MLS: ['MLS', 'football', 'United States'],
                MEX: ['Liga MX', 'football', 'Mexico'], BRA: ['Brasileirao', 'football', 'Brazil'],
                ARG: ['Argentine Primera Division', 'football', 'Argentina'], BEL: ['Belgian Pro League', 'football', 'Belgium'],
                TUR: ['Turkish Super Lig', 'football', 'Turkey'], AUSL: ['A-League', 'football', 'Australia'],
                J1: ['J1 League', 'football', 'Japan'], K1: ['K League 1', 'football', 'South Korea'],
                NBA: ['NBA', 'basketball', 'United States'],
                WNBA: ['WNBA', 'basketball', 'United States'], ATP: ['ATP Tour', 'tennis', ''],
                WTA: ['WTA Tour', 'tennis', ''], NHL: ['NHL', 'ice-hockey', 'United States'],
                NCAA: ['NCAA Basketball', 'basketball', 'United States'], EuroLeague: ['EuroLeague', 'basketball', 'Europe'],
                GRANDSLAM: ['Grand Slam', 'tennis', ''], KHL: ['KHL', 'ice-hockey', 'Europe'],
                IIHF: ['IIHF International', 'ice-hockey', ''], EHF: ['EHF Champions League', 'handball', 'Europe'],
                IHF: ['IHF World Championship', 'handball', ''], BL: ['Bundesliga Handball', 'handball', 'Germany'],
                FIVB: ['FIVB International', 'volleyball', ''], CEV: ['CEV Champions League', 'volleyball', 'Europe'],
                'ITA-VOL': ['Italian SuperLega', 'volleyball', 'Italy'], UFC: ['UFC', 'mma', ''],
                PFL: ['PFL', 'mma', ''], BELLATOR: ['Bellator', 'mma', ''], 'BOX-WB': ['World Boxing', 'boxing', ''],
                'BOX-WBC': ['WBC', 'boxing', ''], 'BOX-IBF': ['IBF', 'boxing', ''], MLB: ['MLB', 'baseball', 'United States'],
                NPB: ['NPB', 'baseball', 'Japan'], KBO: ['KBO', 'baseball', 'South Korea'],
                IPL: ['IPL', 'cricket', 'India'], ICC: ['ICC', 'cricket', ''], BPL: ['BPL', 'cricket', 'Bangladesh'],
                URC: ['United Rugby Championship', 'rugby', ''], SIX: ['Six Nations', 'rugby', 'Europe'],
                RWC: ['Rugby World Cup', 'rugby', ''], F1: ['Formula 1', 'motorsport', ''],
                NASCAR: ['NASCAR', 'motorsport', 'United States'], MOTOGP: ['MotoGP', 'motorsport', '']
            };
            const catalogEntry = worldFixtureCatalog[String(leagueCode || '').toUpperCase()];
            if (catalogEntry) league = { code: String(leagueCode).toUpperCase(), name: catalogEntry[0], sport: catalogEntry[1], country: catalogEntry[2] };
        }
        if (!league) return res.status(404).json({ success: false, error: 'Select an active Sport Own league.' });
        if (sport && league.sport !== sport) {
            return res.status(400).json({ success: false, error: 'Selected league does not belong to this sport.' });
        }
        const query = String(req.query.q || '').trim().toLowerCase();
        const sourceEvents = [];
        const sourceNames = [];
        const addSourceEvents = (name, events) => {
            if (!Array.isArray(events) || !events.length) return;
            sourceNames.push(name);
            sourceEvents.push(...events);
        };

        const competition = resolveEspnCompetition(league);
        if (competition) {
            addSourceEvents('ESPN', await fetchEspnFixtureEvents(league, competition, from, to, mode, query));
        }

        if (!sourceEvents.length) {
            addSourceEvents('Configured provider', await fetchConfiguredFixtureEvents(league, from, to, mode, query));
            addSourceEvents('The Odds API', await fetchOddsApiFixtureEvents(league, from, to, mode, query));
        }

        let secondaryEvents = [];
        if (openLigaLeagueSlug(league)) {
            secondaryEvents = await fetchOpenLigaEvents(league, from, to, mode, query);
        }
        if (!secondaryEvents.length) {
            secondaryEvents = await fetchTheSportsDBEvents(league, from, to, mode, query);
        }
        addSourceEvents(secondaryEvents[0]?.source || 'Secondary provider', secondaryEvents);

        const dedupeKey = event => {
            if (event.external_id) return `id:${String(event.external_id)}`;
            const kickoff = new Date(event.kickoff).getTime();
            const kickoffKey = Number.isFinite(kickoff)
                ? Math.floor(kickoff / 300000)
                : String(event.kickoff || '');
            return `match:${String(event.league_code || '').toUpperCase()}|${normalizeLeagueName(event.home_team_name)}|${normalizeLeagueName(event.away_team_name)}|${kickoffKey}`;
        };
        const uniqueEvents = [];
        const seenEvents = new Set();
        for (const event of sourceEvents) {
            const key = dedupeKey(event);
            if (seenEvents.has(key)) continue;
            seenEvents.add(key);
            uniqueEvents.push(event);
        }
        if (uniqueEvents.length) {
            return respond(res, {
                success: true,
                source: sourceNames.length > 1 ? sourceNames.join(' + ') : (sourceNames[0] || 'Provider'),
                league: { code: league.code, name: league.name },
                data: uniqueEvents
            });
        }

        respond(res, {
            success: true,
            fallback: true,
            source: 'Manual',
            message: 'No free fixture feed for this league. Add or import fixtures manually.',
            league: { code: league.code, name: league.name },
            data: []
        });
    } catch (error) {
        console.error('[SPORT] Online event search failed:', error.message);
        respond(res, { success: false, error: 'Could not search online sports events. Please try again.' }, 502);
    }
});

app.post('/api/sport-own-manage/matches/:id/import-score', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    if (!SPORT_SETTLER_ROLES.has(admin.role)) {
        return res.status(403).json({ success: false, error: 'Your role cannot approve match results.' });
    }
    const { external_id: externalId, home_score: homeScore, away_score: awayScore } = req.body;
    if (typeof externalId !== 'string' || !externalId.trim() ||
        !Number.isInteger(homeScore) || homeScore < 0 ||
        !Number.isInteger(awayScore) || awayScore < 0) {
        return res.status(400).json({ success: false, error: 'A source event ID and valid whole-number scores are required.' });
    }
    try {
        const match = await dbGetWithRetry(
            'SELECT id, status, metadata, home_team_name, away_team_name, league_code, kickoff FROM sport_matches WHERE id = ?',
            [req.params.id]
        );
        if (!match) return res.status(404).json({ success: false, error: 'Match not found.' });
        if (match.status === 'done') {
            return res.status(409).json({ success: false, error: 'This match has already been settled and cannot be changed.' });
        }
        const onlineResult = await fetchEspnFinishedResult(match);
        if (!onlineResult || onlineResult.external_id !== externalId.trim()) {
            return res.status(404).json({
                success: false,
                error: 'No matching online result was found for this match, date, and kickoff. Enter the result manually instead.'
            });
        }
        if (onlineResult.home_score !== homeScore || onlineResult.away_score !== awayScore) {
            return res.status(409).json({
                success: false,
                error: 'The entered score does not match the online result for this exact match and kickoff.'
            });
        }
        const now = new Date().toISOString();
        let metadata = {};
        try {
            const parsed = JSON.parse(match.metadata || '{}');
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) metadata = parsed;
        } catch (error) {
            console.warn(`[SPORT] Replacing invalid metadata for match ${match.id} during score approval.`);
        }
        metadata.result_source = 'ESPN';
        metadata.result_external_id = externalId.trim();
        metadata.result_approved_by = admin.username;
        metadata.result_approved_at = now;
        const update = await dbRunWithRetry(
            `UPDATE sport_matches
             SET home_score = ?, away_score = ?, status = 'finished', phase = 'ended', metadata = ?, updated_at = ?
             WHERE id = ? AND status <> 'done'`,
            [homeScore, awayScore, JSON.stringify(metadata), now, match.id]
        );
        if (!update.changes) return res.status(409).json({ success: false, error: 'Match status changed. Refresh and try again.' });
        respond(res, { success: true, id: match.id, home_score: homeScore, away_score: awayScore, message: 'Score approved. Bet settlement remains manual.' });
    } catch (error) {
        console.error('[SPORT] Could not approve imported score:', error.message);
        respond(res, { success: false, error: 'Could not save the approved score.' }, 500);
    }
});

// GET /api/sport-own-manage/leagues - List leagues with search and filters
app.get('/api/sport-own-manage/leagues', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const search = req.query.search || '';
    const country = req.query.country || '';
    const continent = req.query.continent || '';
    const tier = req.query.tier || '';
    const sport = req.query.sport || 'football';
    const type = req.query.type || '';
    const active = req.query.active !== undefined ? req.query.active : '1';
    const limit = parseInt(req.query.limit) || 500;
    const offset = parseInt(req.query.offset) || 0;

    const where = ['1=1'];
    const params = [];

    if (search) {
        const searchTerm = `%${search}%`;
        const first = params.length + 1;
        params.push(searchTerm, searchTerm, searchTerm);
        where.push(`(name ILIKE $${first} OR code ILIKE $${first + 1} OR short_name ILIKE $${first + 2})`);
    }
    const addFilter = (column, value) => {
        params.push(value);
        where.push(`${column} = $${params.length}`);
    };
    if (sport && sport !== 'all') addFilter('sport', sport);
    if (type) addFilter('league_type', type);
    if (country) addFilter('country', country);
    if (continent) addFilter('continent', continent);
    if (tier !== '') addFilter('tier', parseInt(tier));
    if (active !== '' && active !== 'all') addFilter('is_active', parseInt(active, 10));

    const filters = where.join(' AND ');
    const sql = `SELECT * FROM sport_leagues WHERE ${filters} ORDER BY is_active DESC, tier, country, name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const result = await client.query(sql, params);
        const countResult = await client.query(
            `SELECT COUNT(*) AS total FROM sport_leagues WHERE ${filters}`,
            params.slice(0, -2)
        );
        await client.query('COMMIT');
        respond(res, { success: true, data: result.rows, total: countResult.rows[0].total, limit, offset });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

// GET /api/sport-own-manage/countries - Get distinct countries
app.get('/api/sport-own-manage/countries', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    try {
        const databaseCountriesPromise = dbModule.pool.query({
            text: `SELECT DISTINCT country, country_code, continent
                   FROM sport_leagues
                   WHERE country IS NOT NULL AND country <> ''
                   ORDER BY country`,
            values: [],
            query_timeout: 7000
        }).then(result => result.rows);

        let sourceError = '';
        let providerTimeout;
        const providerCountriesPromise = Promise.race([
            getSportsDbCountries(),
            new Promise((resolve, reject) => {
                providerTimeout = setTimeout(
                    () => reject(new Error('TheSportsDB country request timed out.')),
                    8000
                );
            })
        ]).catch(error => {
            sourceError = 'Could not load country list from TheSportsDB.';
            console.warn('[SPORT] Could not load TheSportsDB country list:', error.message);
            return [];
        }).finally(() => clearTimeout(providerTimeout));

        const [databaseCountries, providerCountries] = await Promise.all([
            databaseCountriesPromise,
            providerCountriesPromise
        ]);

        const countries = new Map();
        [...databaseCountries, ...providerCountries].forEach(countryRow => {
            const countryName = String(countryRow.country || '').trim();
            if (countryName && !countries.has(countryName.toLowerCase())) {
                countries.set(countryName.toLowerCase(), {
                    country: countryName,
                    country_code: countryRow.country_code || '',
                    continent: countryRow.continent || ''
                });
            }
        });

        if (sourceError && !countries.size) {
            if (res.headersSent) return;
            return respond(res, { success: false, error: sourceError }, 502);
        }
        if (res.headersSent) return;
        return respond(res, {
            success: true,
            data: [...countries.values()].sort((left, right) => left.country.localeCompare(right.country)),
            source_error: sourceError
        });
    } catch (error) {
        console.error('[SPORT] Could not load league countries:', error.message);
        if (res.headersSent) return;
        return respond(res, { success: false, error: 'Could not load league countries.' }, 500);
    }
});

// GET /api/sport-own-manage/clubs - List clubs with search and filters
app.get('/api/sport-own-manage/clubs', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const search = req.query.search || '';
    const country = req.query.country || '';
    const leagueCode = req.query.league_code || '';
    const sport = req.query.sport || 'football';
    const active = req.query.active !== undefined ? req.query.active : '1';
    const limit = parseInt(req.query.limit) || 500;
    const offset = parseInt(req.query.offset) || 0;

    const where = ['1=1'];
    const params = [];

    if (search) {
        const searchTerm = `%${search}%`;
        const first = params.length + 1;
        params.push(searchTerm, searchTerm);
        where.push(`(club_name ILIKE $${first} OR club_code ILIKE $${first + 1})`);
    }
    const addFilter = (column, value) => {
        params.push(value);
        where.push(`${column} = $${params.length}`);
    };
    if (sport) addFilter('sport', sport);
    if (country) addFilter('country', country);
    if (leagueCode) addFilter('league_code', leagueCode.toUpperCase());
    if (active !== '') addFilter('is_active', parseInt(active));

    // Map existing schema to expected API response format
    const sql = `SELECT 
        id,
        club_code as code,
        club_name as name,
        club_code,
        club_name,
        '' as short_name,
        sport,
        country,
        '' as country_code,
        league_code,
        '' as city,
        NULL as founded,
        '' as stadium,
        NULL as stadium_capacity,
        COALESCE(NULLIF(logo_url, ''), '/api/sport-own-manage/club-logo/' || club_code || '.svg') as logo_url,
        primary_color,
        secondary_color,
        kit_type,
        is_active,
        COALESCE(rating, 1500) as rating,
        0 as is_national_team,
        created_at,
        updated_at
        FROM sport_clubs WHERE ${where.join(' AND ')} ORDER BY club_name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const result = await client.query(sql, params);
        const countResult = await client.query(
            `SELECT COUNT(*) AS total FROM sport_clubs WHERE ${where.join(' AND ')}`,
            params.slice(0, -2)
        );
        await client.query('COMMIT');
        respond(res, { success: true, data: result.rows, total: countResult.rows[0].total, limit, offset });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

let sportsDbLookupQueue = Promise.resolve();
let sportsDbLastRequestAt = 0;
let sportsDbRateLimitUntil = 0;
const SPORTS_DB_MIN_REQUEST_INTERVAL_MS = 6500;
const sportsDbLogoCache = new Map();
const sportsDbLeagueCache = new Map();
const sportsDbCountryCache = { expiresAt: 0, promise: null };
const sportsDbGlobalLeagueCache = { expiresAt: 0, promise: null };
const sportsDbLeagueImportCache = new Map();
const sportsDbClubImportCache = new Map();
const sportsDbWorldLeagueImport = {
    running: false,
    startedAt: null,
    completedAt: null,
    totalCountries: 0,
    processedCountries: 0,
    currentCountry: '',
    imported: 0,
    failedCountries: 0,
    lastError: ''
};
const sportsDbGlobalLeagueCountries = {
    '4328': 'England',
    '4329': 'England',
    '4330': 'Scotland',
    '4331': 'Germany',
    '4332': 'Italy',
    '4334': 'France',
    '4335': 'Spain',
    '4336': 'Greece',
    '4337': 'Netherlands',
    '4338': 'Belgium'
};
const sportsDbLeagueNames = {
    EPL: 'English Premier League',
    LALIGA: 'Spanish La Liga',
    SERIEA: 'Italian Serie A',
    BUNDES: 'German Bundesliga',
    LIGUE1: 'French Ligue 1',
    ETHPL: 'Ethiopian Premier League',
    ERED: 'Dutch Eredivisie',
    POR1: 'Portuguese Primeira Liga',
    GRE1: 'Greek Super League',
    SCO1: 'Scottish Premier League',
    TUR1: 'Turkish Super Lig',
    CZE1: 'Czech First League',
    SUI1: 'Swiss Super League',
    KEN1: 'Kenyan Premier League',
    NGA1: 'Nigeria Premier Football League',
    SEN1: 'Senegal Premier League',
    TAN1: 'Tanzanian Premier League',
    UGA1: 'Uganda Premier League',
    ZAM1: 'Zambian Super League'
};

function fetchSportsDb(endpoint) {
    const request = sportsDbLookupQueue.then(async () => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const intervalWait = Math.max(0, SPORTS_DB_MIN_REQUEST_INTERVAL_MS - (Date.now() - sportsDbLastRequestAt));
            const rateLimitWait = Math.max(0, sportsDbRateLimitUntil - Date.now());
            const waitMs = Math.max(intervalWait, rateLimitWait);
            if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
            sportsDbLastRequestAt = Date.now();

            const response = await fetch(`https://www.thesportsdb.com/api/v1/json/123/${endpoint}`, {
                signal: AbortSignal.timeout(10000)
            });
            if (response.status === 429) {
                const retryAfter = Number(response.headers.get('retry-after'));
                sportsDbRateLimitUntil = Date.now() +
                    (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 60000);
                if (attempt === 0) continue;
                throw new Error('TheSportsDB rate limit reached after waiting to retry.');
            }
            if (!response.ok) throw new Error(`TheSportsDB returned HTTP ${response.status}`);
            return response.json();
        }
        throw new Error('TheSportsDB request could not be completed.');
    });
    sportsDbLookupQueue = request.catch(() => ({}));
    return request;
}

async function getSportsDbCountries() {
    if (sportsDbCountryCache.promise && sportsDbCountryCache.expiresAt > Date.now()) {
        return sportsDbCountryCache.promise;
    }

    const promise = fetchSportsDb('all_countries.php').then(payload =>
        (payload.countries || [])
            .map(item => String(item.name_en || '').trim())
            .filter(Boolean)
            .map(country => ({ country, country_code: '', continent: '' }))
    );
    sportsDbCountryCache.promise = promise;
    sportsDbCountryCache.expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    try {
        return await promise;
    } catch (error) {
        sportsDbCountryCache.promise = null;
        sportsDbCountryCache.expiresAt = 0;
        throw error;
    }
}

async function getSportsDbGlobalLeagues() {
    if (sportsDbGlobalLeagueCache.promise && sportsDbGlobalLeagueCache.expiresAt > Date.now()) {
        return sportsDbGlobalLeagueCache.promise;
    }

    const promise = fetchSportsDb('all_leagues.php').then(payload => payload.leagues || []);
    sportsDbGlobalLeagueCache.promise = promise;
    sportsDbGlobalLeagueCache.expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    try {
        return await promise;
    } catch (error) {
        sportsDbGlobalLeagueCache.promise = null;
        sportsDbGlobalLeagueCache.expiresAt = 0;
        throw error;
    }
}

function sportsDbLogoUrl(...values) {
    for (const value of values) {
        if (!value) continue;
        try {
            const url = new URL(String(value));
            if (url.protocol === 'https:' &&
                ['r2.thesportsdb.com', 'www.thesportsdb.com'].includes(url.hostname) &&
                /\/images\/media\/(team|league)\//i.test(url.pathname)) {
                return url.href;
            }
        } catch (error) {
            // Ignore malformed asset URLs from the external catalog.
        }
    }
    return '';
}

async function importSportsDbLeagues(country) {
    const countryName = country.trim();
    const cacheKey = countryName.toLowerCase() || '*';
    if (sportsDbLeagueImportCache.has(cacheKey)) return sportsDbLeagueImportCache.get(cacheKey);

    const importPromise = (async () => {
        const query = new URLSearchParams({ c: countryName, s: 'Soccer' });
        const [payload, globalLeagues] = await Promise.all([
            countryName ? fetchSportsDb(`search_all_leagues.php?${query}`) : Promise.resolve({ countries: [] }),
            getSportsDbGlobalLeagues()
        ]);
        const leaguesById = new Map((payload.countries || []).map(item => [String(item.idLeague), item]));
        globalLeagues.forEach(item => {
            const globalCountry = sportsDbGlobalLeagueCountries[String(item.idLeague)];
            if (globalCountry && (!countryName || globalCountry.toLowerCase() === cacheKey)) {
                const id = String(item.idLeague);
                leaguesById.set(id, { ...item, ...(leaguesById.get(id) || {}), strCountry: globalCountry });
            }
        });
        if (!countryName) {
            for (const item of globalLeagues) {
                if (!item.idLeague || sportsDbLogoUrl(item.strBadge, item.strLogo)) continue;
                try {
                    const details = await fetchSportsDb(
                        `lookupleague.php?id=${encodeURIComponent(item.idLeague)}`
                    );
                    const fullLeague = (details.leagues || [])[0];
                    if (fullLeague) {
                        const id = String(fullLeague.idLeague || item.idLeague);
                        leaguesById.set(id, {
                            ...item,
                            ...fullLeague,
                            strCountry: fullLeague.strCountry ||
                                sportsDbGlobalLeagueCountries[id] || item.strCountry
                        });
                    }
                } catch (error) {
                    console.warn(`[SPORT] Could not load logo details for TheSportsDB league ${item.idLeague}:`, error.message);
                }
            }
        }
        const records = [...leaguesById.values()]
            .filter(item => item.idLeague && /^\d+$/.test(String(item.idLeague)) && item.strLeague &&
                (item.strCountry || sportsDbGlobalLeagueCountries[String(item.idLeague)] || countryName))
            .map(item => {
                const externalId = String(item.idLeague);
                return {
                    id: `sportsdb_league_${externalId}`,
                    code: `TSDB${externalId}`,
                    name: String(item.strLeague).trim(),
                    short_name: String(item.strLeagueAlternate || '').trim(),
                    sport: 'football',
                    league_type: item.idCup && String(item.idCup) !== '0' ? 'cup' : 'league',
                    country: String(item.strCountry || sportsDbGlobalLeagueCountries[externalId] || countryName).trim(),
                    country_code: '',
                    continent: '',
                    tier: 1,
                    season: String(item.strCurrentSeason || ''),
                    logo_url: sportsDbLogoUrl(item.strBadge, item.strLogo),
                    is_active: 1,
                    is_published: 0,
                    updated_at: new Date().toISOString()
                };
            });

        if (records.length) {
            await dbModule.pool.query(
                `INSERT INTO sport_leagues
                    (id, code, name, short_name, sport, league_type, country, country_code, continent,
                     tier, season, logo_url, is_active, is_published, created_at, updated_at)
                 SELECT item.id, item.code, item.name, item.short_name, item.sport, item.league_type,
                        item.country, item.country_code, item.continent, item.tier, item.season,
                        item.logo_url, item.is_active, item.is_published, item.updated_at, item.updated_at
                 FROM jsonb_to_recordset($1::jsonb) AS item(
                    id text, code text, name text, short_name text, sport text, league_type text,
                    country text, country_code text, continent text, tier integer, season text,
                    logo_url text, is_active integer, is_published integer, updated_at text
                 )
                 ON CONFLICT (code) DO UPDATE SET
                    name = EXCLUDED.name,
                    short_name = EXCLUDED.short_name,
                    country = EXCLUDED.country,
                    season = EXCLUDED.season,
                    logo_url = CASE WHEN EXCLUDED.logo_url <> '' THEN EXCLUDED.logo_url ELSE sport_leagues.logo_url END,
                    is_active = 1,
                    updated_at = EXCLUDED.updated_at`,
                [JSON.stringify(records)]
            );
        }
        return records.length;
    })();

    sportsDbLeagueImportCache.set(cacheKey, importPromise);
    try {
        return await importPromise;
    } catch (error) {
        sportsDbLeagueImportCache.delete(cacheKey);
        throw error;
    }
}

async function importSportsDbClubs(leagueCode) {
    const cacheKey = leagueCode.trim().toUpperCase();
    if (sportsDbClubImportCache.has(cacheKey)) return sportsDbClubImportCache.get(cacheKey);

    const importPromise = (async () => {
        const league = await dbGetWithRetry(
            'SELECT code, name, sport, country FROM sport_leagues WHERE UPPER(code) = UPPER(?)',
            [cacheKey]
        );
        if (!league || !/^TSDB\d+$/.test(league.code) || league.sport !== 'football') {
            const error = new Error('Choose a football league imported from TheSportsDB.');
            error.status = 400;
            throw error;
        }

        const query = new URLSearchParams({ l: league.name });
        const payload = await fetchSportsDb(`search_all_teams.php?${query}`);
        const records = (payload.teams || [])
            .filter(item => item.strTeam)
            .map(item => {
                const externalId = String(item.idTeam || '');
                const teamId = externalId && /^\d+$/.test(externalId)
                    ? externalId
                    : normalizeClubName(item.strTeam) || 'team';
                return {
                    sport: 'football',
                    league_code: league.code,
                    league_name: league.name,
                    club_code: `TSDB${league.code.slice(4)}_${teamId}`,
                    club_name: String(item.strTeam).trim(),
                    country: String(item.strCountry || league.country || '').trim(),
                    logo_url: sportsDbLogoUrl(item.strTeamBadge, item.strBadge, item.strTeamLogo),
                    primary_color: '#334155',
                    secondary_color: '#94a3b8',
                    kit_type: 'solid',
                    is_active: 1,
                    updated_at: new Date().toISOString()
                };
            });

        if (records.length) {
            await dbModule.pool.query(
                `INSERT INTO sport_clubs
                    (sport, league_code, league_name, club_code, club_name, country, logo_url,
                     primary_color, secondary_color, kit_type, is_active, created_at, updated_at)
                 SELECT item.sport, item.league_code, item.league_name, item.club_code, item.club_name,
                        item.country, item.logo_url, item.primary_color, item.secondary_color,
                        item.kit_type, item.is_active, item.updated_at, item.updated_at
                 FROM jsonb_to_recordset($1::jsonb) AS item(
                    sport text, league_code text, league_name text, club_code text, club_name text,
                    country text, logo_url text, primary_color text, secondary_color text, kit_type text,
                    is_active integer, updated_at text
                 )
                 ON CONFLICT (sport, club_code) DO UPDATE SET
                    league_code = EXCLUDED.league_code,
                    league_name = EXCLUDED.league_name,
                    club_name = EXCLUDED.club_name,
                    country = EXCLUDED.country,
                    logo_url = CASE WHEN EXCLUDED.logo_url <> '' THEN EXCLUDED.logo_url ELSE sport_clubs.logo_url END,
                    is_active = 1,
                    updated_at = EXCLUDED.updated_at`,
                [JSON.stringify(records)]
            );
        }
        return records.length;
    })();

    sportsDbClubImportCache.set(cacheKey, importPromise);
    try {
        return await importPromise;
    } catch (error) {
        sportsDbClubImportCache.delete(cacheKey);
        throw error;
    }
}

function getSportsDbWorldLeagueImportStatus() {
    return { ...sportsDbWorldLeagueImport };
}

function startSportsDbWorldLeagueImport() {
    if (sportsDbWorldLeagueImport.running ||
        (sportsDbWorldLeagueImport.completedAt && !sportsDbWorldLeagueImport.lastError &&
            !sportsDbWorldLeagueImport.failedCountries)) {
        return getSportsDbWorldLeagueImportStatus();
    }

    Object.assign(sportsDbWorldLeagueImport, {
        running: true,
        startedAt: new Date().toISOString(),
        completedAt: null,
        totalCountries: 0,
        processedCountries: 0,
        currentCountry: '',
        imported: 0,
        failedCountries: 0,
        lastError: ''
    });

    setImmediate(async () => {
        const priorityCountries = [
            'England', 'Spain', 'Italy', 'Germany', 'France', 'Brazil', 'Argentina',
            'Portugal', 'Netherlands', 'Scotland', 'Turkey', 'Belgium', 'Greece',
            'Ethiopia', 'United States', 'Mexico', 'Japan', 'South Korea',
            'Saudi Arabia', 'Egypt', 'South Africa', 'Nigeria'
        ];
        const priority = new Map(priorityCountries.map((country, index) => [country.toLowerCase(), index]));
        try {
            const countries = await getSportsDbCountries();
            const uniqueCountries = Array.from(new Map(countries
                .map(item => String(item.country || '').trim())
                .filter(Boolean)
                .map(country => [country.toLowerCase(), country])).values())
                .sort((left, right) => {
                    const leftPriority = priority.has(left.toLowerCase())
                        ? priority.get(left.toLowerCase()) : priorityCountries.length;
                    const rightPriority = priority.has(right.toLowerCase())
                        ? priority.get(right.toLowerCase()) : priorityCountries.length;
                    return leftPriority - rightPriority || left.localeCompare(right);
                });
            sportsDbWorldLeagueImport.totalCountries = uniqueCountries.length;

            sportsDbWorldLeagueImport.currentCountry = 'Worldwide catalog';
            sportsDbWorldLeagueImport.imported += await importSportsDbLeagues('');
            for (const country of uniqueCountries) {
                sportsDbWorldLeagueImport.currentCountry = country;
                try {
                    sportsDbWorldLeagueImport.imported += await importSportsDbLeagues(country);
                } catch (error) {
                    sportsDbWorldLeagueImport.failedCountries += 1;
                    sportsDbWorldLeagueImport.lastError = `${country}: ${error.message}`;
                    console.error(`[SPORT] Could not import TheSportsDB leagues for ${country}:`, error.message);
                } finally {
                    sportsDbWorldLeagueImport.processedCountries += 1;
                }
            }
        } catch (error) {
            sportsDbWorldLeagueImport.lastError = error.message;
            console.error('[SPORT] Could not start worldwide TheSportsDB league import:', error.message);
        } finally {
            sportsDbWorldLeagueImport.running = false;
            sportsDbWorldLeagueImport.currentCountry = '';
            sportsDbWorldLeagueImport.completedAt = new Date().toISOString();
        }
    });

    return getSportsDbWorldLeagueImportStatus();
}

app.post('/api/sport-own-manage/catalog/leagues', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const country = String(req.body.country || '').trim();
    if (!country) {
        if (!sportsDbWorldLeagueImport.running) {
            try {
                const catalog = await dbGetWithRetry(`SELECT
                    COUNT(*) FILTER (WHERE code LIKE 'TSDB%' AND is_active = 1) AS active,
                    COUNT(*) FILTER (WHERE code LIKE 'TSDB%' AND is_active = 1
                                     AND COALESCE(logo_url, '') <> '') AS with_logo
                    FROM sport_leagues`, []);
                if (Number(catalog && catalog.active) >= 90 &&
                    Number(catalog && catalog.with_logo) >= 90) {
                    Object.assign(sportsDbWorldLeagueImport, {
                        running: false,
                        completedAt: sportsDbWorldLeagueImport.completedAt || new Date().toISOString(),
                        imported: Number(catalog.active),
                        failedCountries: 0,
                        lastError: ''
                    });
                }
            } catch (error) {
                console.error('[SPORT] Could not verify the saved worldwide league catalog:', error.message);
                return respond(res, {
                    success: false,
                    error: 'Could not verify the saved worldwide league catalog.'
                }, 500);
            }
        }
        const worldImport = startSportsDbWorldLeagueImport();
        return respond(res, {
            success: true,
            source: 'TheSportsDB',
            country: 'all countries',
            world_import: worldImport
        });
    }
    try {
        const imported = await importSportsDbLeagues(country);
        respond(res, { success: true, source: 'TheSportsDB', imported, country: country || 'all countries' });
    } catch (error) {
        console.error(`[SPORT] Could not import TheSportsDB leagues for ${country || 'all countries'}:`, error.message);
        const message = country
            ? "Could not load this country's football leagues from TheSportsDB. Try again later."
            : 'Could not load worldwide football leagues from TheSportsDB. Try again later.';
        respond(res, { success: false, error: message }, 502);
    }
});

app.get('/api/sport-own-manage/catalog/leagues/status', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        const count = await dbGetWithRetry(
            "SELECT COUNT(*) AS total FROM sport_leagues WHERE code LIKE 'TSDB%'",
            []
        );
        respond(res, {
            success: true,
            ...getSportsDbWorldLeagueImportStatus(),
            total_leagues: Number(count && count.total) || 0
        });
    } catch (error) {
        console.error('[SPORT] Could not read worldwide league import status:', error.message);
        respond(res, { success: false, error: 'Could not read worldwide league import status.' }, 500);
    }
});

app.post('/api/sport-own-manage/catalog/clubs', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const leagueCode = String(req.body.league_code || '').trim();
    if (!/^TSDB\d+$/i.test(leagueCode)) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, error: 'Choose a football league imported from TheSportsDB.' });
    }
    try {
        let importTimeout;
        const imported = await Promise.race([
            importSportsDbClubs(leagueCode),
            new Promise((resolve, reject) => {
                importTimeout = setTimeout(
                    () => reject(new Error('TheSportsDB club import timed out.')),
                    12000
                );
            })
        ]).finally(() => clearTimeout(importTimeout));
        if (res.headersSent) return;
        return respond(res, { success: true, source: 'TheSportsDB', imported, league_code: leagueCode });
    } catch (error) {
        console.error(`[SPORT] Could not import TheSportsDB clubs for ${leagueCode}:`, error.message);
        const status = error.status || 502;
        const message = status === 400
            ? error.message
            : "Could not load this league's clubs from TheSportsDB. Try again later.";
        if (res.headersSent) return;
        return respond(res, { success: false, error: message }, status);
    }
});

function normalizeClubName(name) {
    return String(name || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\b(fc|cf|afc|sc|sv|vfl|club|football club)\b/g, '')
        .replace(/[^a-z0-9]/g, '');
}

async function lookupSportsDbClubLogo(club) {
    if (sportsDbLogoCache.has(club.id)) return sportsDbLogoCache.get(club.id);

    const lookup = (async () => {
        const wantedName = normalizeClubName(club.club_name);
        const matchesClub = candidate => {
            const names = [candidate.strTeam, candidate.strTeamAlternate, candidate.strTeamShort]
                .filter(Boolean)
                .flatMap(name => name.split(',').map(alias => normalizeClubName(alias)));
            return names.includes(wantedName);
        };
        const findLogo = result => {
            const team = (result.teams || []).find(matchesClub);
            const logoUrl = team && (team.strTeamBadge || team.strBadge || team.strTeamLogo);
            return logoUrl && logoUrl.startsWith('https://r2.thesportsdb.com/images/media/team/') ? logoUrl : '';
        };

        const sourceLeagueName = sportsDbLeagueNames[club.league_code] || club.league_name;
        if (sourceLeagueName) {
            let leagueTeams = sportsDbLeagueCache.get(sourceLeagueName);
            if (!leagueTeams) {
                const leagueParams = new URLSearchParams({ l: sourceLeagueName });
                leagueTeams = fetchSportsDb(`search_all_teams.php?${leagueParams}`);
                sportsDbLeagueCache.set(sourceLeagueName, leagueTeams);
                leagueTeams.catch(() => sportsDbLeagueCache.delete(sourceLeagueName));
            }
            const leagueLogo = findLogo(await leagueTeams);
            if (leagueLogo) return leagueLogo;
        }

        const teamNames = [
            club.club_name,
            club.club_name.replace(/\s+(?:a\.?f\.?c\.?|f\.?c\.?|c\.?f\.?|s\.?c\.?)$/i, '').trim()
        ].filter((name, index, names) => name && names.indexOf(name) === index);
        for (const teamName of teamNames) {
            const teamParams = new URLSearchParams({ t: teamName });
            const teamLogo = findLogo(await fetchSportsDb(`searchteams.php?${teamParams}`));
            if (teamLogo) return teamLogo;
        }
        return '';
    })();
    const cachedLookup = lookup.catch(error => {
        sportsDbLogoCache.delete(club.id);
        throw error;
    });
    sportsDbLogoCache.set(club.id, cachedLookup);
    return cachedLookup;
}

app.get('/api/sport-own-manage/club-logo/:clubCode.svg', async (req, res) => {
    const user = await getAuthUser(req);
    const publicMatchClubOnly = user ? '' : `AND EXISTS (
        SELECT 1 FROM sport_matches m
        WHERE m.is_published = 1
          AND m.status IN ('scheduled', 'published', 'live')
          AND (UPPER(m.home_team_code) = UPPER(c.club_code)
               OR UPPER(m.away_team_code) = UPPER(c.club_code))
    )`;

    try {
        const clubResult = await dbModule.pool.query(`SELECT c.id, c.club_code, c.club_name, c.league_code, c.logo_url, c.primary_color, c.secondary_color,
                   l.name AS league_name
            FROM sport_clubs c
            LEFT JOIN sport_leagues l ON UPPER(l.code) = UPPER(c.league_code)
            WHERE UPPER(c.club_code) = UPPER($1) AND c.is_active = 1 ${publicMatchClubOnly}`,
        [req.params.clubCode.toUpperCase()]);
        const club = clubResult.rows[0];
        if (!club) return res.status(404).json({ success: false, error: 'Club not found' });

        if (club.logo_url && /^https:\/\/r2\.thesportsdb\.com\/images\/media\/team\//i.test(club.logo_url)) {
            res.set('Cache-Control', 'public, max-age=86400');
            return res.redirect(302, club.logo_url);
        }

        try {
            const logoUrl = await lookupSportsDbClubLogo(club);
            if (logoUrl) {
                dbModule.pool.query(
                    'UPDATE sport_clubs SET logo_url = $1, updated_at = $2 WHERE id = $3',
                    [logoUrl, new Date().toISOString(), club.id]
                ).catch(updateErr => console.warn(`Could not cache logo URL for ${club.club_code}:`, updateErr.message));
                res.set('Cache-Control', 'public, max-age=86400');
                return res.redirect(302, logoUrl);
            }
            sportsDbLogoCache.set(club.id, Promise.resolve(''));
        } catch (lookupErr) {
            console.warn(`Could not look up real club logo for ${club.club_code}:`, lookupErr.message);
            sportsDbLogoCache.set(club.id, Promise.resolve(''));
        }

        const safeColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
        const hue = [...club.club_code].reduce((value, character) => (value * 31 + character.charCodeAt(0)) % 360, 7);
        const storedPrimary = safeColor(club.primary_color, '#334155');
        const storedSecondary = safeColor(club.secondary_color, '#94a3b8');
        const primary = storedPrimary === '#334155' ? `hsl(${hue} 64% 38%)` : storedPrimary;
        const secondary = storedSecondary === '#94a3b8' ? `hsl(${(hue + 38) % 360} 90% 94%)` : storedSecondary;
        const initials = club.club_name
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map(part => part[0].toUpperCase())
            .join('');
        const escapedInitials = initials.replace(/[&<>"']/g, '');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 72"><path fill="${primary}" stroke="${secondary}" stroke-width="3" d="M32 3 58 13v21c0 16-11 27-26 35C17 61 6 50 6 34V13z"/><path fill="none" stroke="${secondary}" stroke-width="2" d="M32 10 51 17v17c0 12-8 21-19 28-11-7-19-16-19-28V17z"/><text x="32" y="40" text-anchor="middle" fill="${secondary}" font-family="Arial,sans-serif" font-size="19" font-weight="700">${escapedInitials}</text></svg>`;
        res.set('Content-Type', 'image/svg+xml; charset=utf-8');
        res.set('Cache-Control', 'public, max-age=86400');
        res.send(svg);
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST /api/sport-own-manage/leagues - Create or update league
app.post('/api/sport-own-manage/leagues', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { code, name, short_name, sport, country, country_code, continent, tier, season, logo_url, is_active, is_published } = req.body;
    const leagueType = req.body.league_type || req.body.leagueType || 'league';
    const editId = req.body.editId || req.body.id;
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,10}$/.test(code.trim()) ||
        typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ success: false, error: 'A valid code and name are required' });
    }
    if (!['league', 'tournament', 'cup'].includes(leagueType)) {
        return res.status(400).json({ success: false, error: 'Type must be league, tournament, or cup' });
    }

    const now = new Date().toISOString();
    const values = [
        code.trim().toUpperCase(), name.trim(), short_name || '', sport || 'football',
        leagueType, country || '', country_code || '', continent || '', parseInt(tier, 10) || 1,
        season || '', logo_url || '', is_active ? 1 : 0, is_published ? 1 : 0, now
    ];

    if (editId) {
        try {
            const result = await dbModule.pool.query(`UPDATE sport_leagues SET code=$1, name=$2, short_name=$3, sport=$4, league_type=$5, country=$6, country_code=$7, continent=$8, tier=$9, season=$10, logo_url=$11, is_active=$12, is_published=$13, updated_at=$14 WHERE id=$15`,
                [...values, editId]);
            if (!result.rowCount) return res.status(404).json({ success: false, error: 'League or tournament not found' });
            respond(res, { success: true, id: editId, message: 'League updated' });
        } catch (error) {
            const duplicate = error.code === '23505';
            return res.status(duplicate ? 400 : 500).json({
                success: false,
                error: duplicate ? 'A league or tournament with this code already exists' : error.message
            });
        }
    } else {
        const id = 'league_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        try {
            await dbModule.pool.query(`INSERT INTO sport_leagues (id, code, name, short_name, sport, league_type, country, country_code, continent, tier, season, logo_url, is_active, is_published, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
                [id, ...values.slice(0, -1), now, now]);
            respond(res, { success: true, id, message: 'League created' });
        } catch (error) {
            const duplicate = error.code === '23505';
            return res.status(duplicate ? 400 : 500).json({
                success: false,
                error: duplicate ? 'A league or tournament with this code already exists' : error.message
            });
        }
    }
});

// POST /api/sport-own-manage/clubs - Create or update club
app.post('/api/sport-own-manage/clubs', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const code = String(req.body.code || req.body.club_code || '').trim();
    const name = String(req.body.name || req.body.club_name || '').trim();
    const short_name = req.body.short_name || '';
    const sport = req.body.sport || 'football';
    const country = req.body.country || '';
    const country_code = req.body.country_code || '';
    const league_code = req.body.league_code || '';
    const city = req.body.city || '';
    const founded = req.body.founded || null;
    const stadium = req.body.stadium || '';
    const stadium_capacity = req.body.stadium_capacity || null;
    let logo_url = req.body.logo_url || req.body.logoUrl || '';
    const primary_color = req.body.primary_color || '#334155';
    const secondary_color = req.body.secondary_color || '#94a3b8';
    const kit_type = req.body.kit_type || 'solid';
    const is_active = req.body.is_active !== undefined ? req.body.is_active : 1;
    const is_national_team = req.body.is_national_team || 0;
    const ratingValue = req.body.rating == null || req.body.rating === '' ? null : Number(req.body.rating);
    if (ratingValue !== null && (!Number.isFinite(ratingValue) || ratingValue < 500 || ratingValue > 2500)) {
        return res.status(400).json({ success: false, error: 'Club rating must be between 500 and 2500.' });
    }
    const editId = req.body.editId || req.body.id;
    if (!code || !name) return res.status(400).json({ success: false, error: 'code and name required' });

    const now = new Date().toISOString();

    if (/^data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,/i.test(logo_url)) {
        const match = logo_url.match(/^data:image\/([^;]+);base64,(.+)$/i);
        if (!match) return res.status(400).json({ success: false, error: 'Invalid club logo image' });
        const imageType = match[1].toLower();
        const extension = imageType === 'svg+xml' ? 'svg' : imageType === 'jpeg' || imageType === 'jpg' ? 'jpg' : imageType;
        const buffer = Buffer.from(match[2], 'base64');
        if (!Number.isFinite(buffer.length) || buffer.length < 1 || buffer.length > 1.5 * 1024 * 1024) {
            return res.status(400).json({ success: false, error: 'Club logo must be 1.5 MB or smaller' });
        }
        const directory = path.join(__dirname, 'media', 'club-logos');
        fs.mkdirSync(directory, { recursive: true });
        const filename = `club-${code.toUpperCase().replace(/[^A-Z0-9_-]/g, '')}-${crypto.randomUUID()}.${extension}`;
        fs.writeFileSync(path.join(directory, filename), buffer);
        logo_url = `/media/club-logos/${filename}`;
    }

    if (editId) {
        try {
            await dbModule.pool.query(`UPDATE sport_clubs SET club_code=$1, club_name=$2, sport=$3, country=$4, league_code=$5, logo_url=$6, primary_color=$7, secondary_color=$8, kit_type=$9, is_active=$10, rating=COALESCE($11, rating), updated_at=$12 WHERE id=$13`,
                [code.toUpperCase(), name, sport || 'football', country || '', league_code ? league_code.toUpperCase() : '', logo_url || `/api/sport-own-manage/club-logo/${code.toUpperCase()}.svg`, primary_color || '#334155', secondary_color || '#94a3b8', kit_type || 'solid', is_active ? 1 : 0, ratingValue, now, editId]);
            respond(res, { success: true, id: editId, data: {
                id: editId, club_code: code.toUpperCase(), club_name: name,
                code: code.toUpperCase(), name, logo_url: logo_url || `/api/sport-own-manage/club-logo/${code.toUpperCase()}.svg`
            }, message: 'Club updated' });
        } catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    } else {
        try {
            const result = await dbModule.pool.query(`INSERT INTO sport_clubs (sport, league_code, league_name, club_code, club_name, country, logo_url, primary_color, secondary_color, kit_type, is_active, rating, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
                [sport || 'football', league_code ? league_code.toUpperCase() : '', '', code.toUpperCase(), name, country || '', logo_url || `/api/sport-own-manage/club-logo/${code.toUpperCase()}.svg`, primary_color || '#334155', secondary_color || '#94a3b8', kit_type || 'solid', is_active ? 1 : 0, ratingValue, now, now]);
            const clubId = result.rows[0].id;
            respond(res, { success: true, id: clubId, data: {
                id: clubId, club_code: code.toUpperCase(), club_name: name,
                code: code.toUpperCase(), name, logo_url: logo_url || `/api/sport-own-manage/club-logo/${code.toUpperCase()}.svg`
            }, message: 'Club created' });
        } catch (error) {
            if (error.code === '23505') {
                if (ratingValue !== null) {
                    try {
                        const updated = await dbModule.pool.query(
                            'UPDATE sport_clubs SET rating=$1, updated_at=$2 WHERE sport=$3 AND club_code=$4 RETURNING id',
                            [ratingValue, now, sport || 'football', code.toUpperCase()]
                        );
                        if (updated.rows[0]) {
                            return respond(res, { success: true, id: updated.rows[0].id, message: 'Club rating updated' });
                        }
                    } catch (ratingError) {
                        console.error('[SPORT] Could not update club rating:', ratingError.message);
                    }
                }
                return res.status(400).json({ success: false, error: 'Club code already exists for this sport' });
            }
            res.status(500).json({ success: false, error: error.message });
        }
    }
});

async function somResolveMatchPost(postId, client) {
    if (postId && postId !== '__new__') {
        const result = await client.query('SELECT id FROM sport_match_posts WHERE id = $1', [postId]);
        if (!result.rows[0]) throw new Error('Selected post was not found');
        return result.rows[0].id;
    }

    if (postId !== '__new__') {
        const draft = await client.query(
            'SELECT id FROM sport_match_posts WHERE is_published = 0 ORDER BY post_number DESC LIMIT 1'
        );
        if (draft.rows[0]) return draft.rows[0].id;
    }

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['sport_match_posts_post_number']);
    const numberResult = await client.query(
        'SELECT COALESCE(MAX(post_number), 0) + 1 AS post_number FROM sport_match_posts'
    );
    const postNumber = numberResult.rows[0].post_number;
    const newPostId = 'post_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const now = new Date().toISOString();
    await client.query(
        'INSERT INTO sport_match_posts (id, post_number, title, is_published, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $5)',
        [newPostId, postNumber, 'Post ' + postNumber, now, now]
    );
    return newPostId;
}

// Public fixture feed for the Sport Prediction page.
app.get('/api/sport-prediction/matches', async (req, res) => {
    const requestedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isInteger(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 100;
    let client;
    let failureMessage = 'Could not load published matches';
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const matchResult = await client.query(`SELECT m.*,
                   (SELECT c.logo_url FROM sport_clubs c
                    WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.is_active = 1
                    ORDER BY c.updated_at DESC LIMIT 1) AS home_team_logo_url,
                   (SELECT c.logo_url FROM sport_clubs c
                    WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.is_active = 1
                    ORDER BY c.updated_at DESC LIMIT 1) AS away_team_logo_url
            FROM sport_matches m
            WHERE m.is_published = 1 AND m.status IN ('scheduled', 'published', 'live')
                AND substr(m.id, 1, 8) <> 'oddsapi_'
            ORDER BY m.kickoff ASC LIMIT $1`, [limit]);
        const matches = matchResult.rows;
        if (!matches.length) {
            await client.query('COMMIT');
            if (res.headersSent) return;
            return res.json({ success: true, data: [] });
        }

        const ids = matches.map(match => match.id);
        const placeholders = ids.map((_, index) => `$${index + 1}`).join(', ');
        failureMessage = 'Could not load published match odds';
        const oddsResult = await client.query(`SELECT * FROM sport_odds
                WHERE is_active = 1 AND match_id IN (${placeholders})
                ORDER BY market_key, pick_key`, ids);
        const oddsByMatch = new Map();
        oddsResult.rows.forEach(odd => {
            const key = String(odd.match_id);
            if (!oddsByMatch.has(key)) oddsByMatch.set(key, []);
            oddsByMatch.get(key).push(odd);
        });
        matches.forEach(match => {
            match.odds = oddsByMatch.get(String(match.id)) || [];
        });
        await client.query('COMMIT');
        if (res.headersSent) return;
        res.json({ success: true, data: matches });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        if (res.headersSent) return;
        console.error('[SPORT PREDICTION] Could not load published fixtures:', error.message);
        res.status(500).json({ success: false, message: failureMessage });
    } finally {
        if (client) client.release();
    }
});

app.get('/api/sport-prediction/multiple-cards', async (req, res) => {
    try {
        const rows = await dbAllWithRetry(`SELECT c.id AS card_id, c.title, c.created_at AS card_created_at,
                    s.position, s.match_id, s.market_key, s.pick_key, s.pick_label,
                    s.odds_value AS quoted_odds,
                    m.sport, m.league_code, m.league_name, m.home_team_code, m.home_team_name,
                    m.away_team_code, m.away_team_name, m.kickoff,
                    o.odds_value AS current_odds, o.is_active AS current_is_active,
                    o.is_auto_adjusted, o.previous_odds_value
                FROM sport_multiple_cards c
                JOIN sport_multiple_card_selections s ON s.card_id = c.id
                JOIN sport_matches m ON m.id = s.match_id
                LEFT JOIN sport_odds o ON o.id = (
                    SELECT current.id FROM sport_odds current
                    WHERE current.match_id = s.match_id
                        AND current.market_key = s.market_key AND current.pick_key = s.pick_key
                    ORDER BY current.updated_at DESC, current.created_at DESC LIMIT 1
                )
                WHERE c.is_published = 1 AND m.is_published = 1
                    AND m.status IN ('scheduled', 'published')
                    AND CAST(m.kickoff AS TIMESTAMPTZ) > CURRENT_TIMESTAMP
                ORDER BY c.created_at DESC, s.position ASC`, []);
        const cards = new Map();
        rows.forEach(row => {
            if (!cards.has(row.card_id)) {
                cards.set(row.card_id, {
                    id: row.card_id,
                    title: row.title,
                    created_at: row.card_created_at,
                    selections: []
                });
            }
            cards.get(row.card_id).selections.push({
                position: Number(row.position),
                market_key: row.market_key,
                pick_key: row.pick_key,
                pick_label: row.pick_label,
                quoted_odds: Number(row.quoted_odds),
                current_odds: row.current_odds == null ? null : Number(row.current_odds),
                is_active: Number(row.current_is_active) === 1,
                is_auto_adjusted: Number(row.is_auto_adjusted) === 1,
                previous_odds_value: row.previous_odds_value == null ? null : Number(row.previous_odds_value),
                match: {
                    id: row.match_id,
                    sport: row.sport,
                    league_code: row.league_code,
                    league_name: row.league_name,
                    home_team_code: row.home_team_code,
                    home_team_name: row.home_team_name,
                    away_team_code: row.away_team_code,
                    away_team_name: row.away_team_name,
                    kickoff: row.kickoff
                }
            });
        });
        res.json({
            success: true,
            data: Array.from(cards.values()).filter(card => card.selections.length === 5)
        });
    } catch (error) {
        console.error('[SPORT] Could not load published multiple cards:', error.message);
        res.status(500).json({ success: false, message: 'Could not load published multiple cards.' });
    }
});

function sportDbRun(sql, params) {
    return dbModule.dbRun(sql, params);
}

function sportDbGet(sql, params) {
    return dbModule.dbGet(sql, params);
}

function sportDbAll(sql, params) {
    return dbModule.dbAll(sql, params);
}

let sportTransactionQueue = Promise.resolve();
function withSportTransaction(operation) {
    const transaction = sportTransactionQueue.then(async () => {
        return dbModule.dbTransaction(async (tx) => {
            const txRun = (sql, params) => tx.run(sql, params || []);
            const txGet = (sql, params) => tx.get(sql, params || []);
            const txAll = (sql, params) => tx.all(sql, params || []);
            
            return await operation({
                query: (sql, params = []) => tx.query(sql, params),
                run: txRun,
                get: txGet,
                all: txAll
            });
        });
    });
    sportTransactionQueue = transaction.catch(() => {});
    return transaction;
}

function getProviderSportCategory(sportKey) {
    const category = String(sportKey || '').split('_')[0].toLowerCase();
    if (category === 'soccer' || category === 'americanfootball') return 'football';
    return category || 'football';
}

function getProviderTeamCode(teamName) {
    const code = String(teamName || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 24)
        .toUpperCase();
    return `API_${code || 'TEAM'}`;
}

async function syncSportBetProviderEvents(events) {
    const now = new Date().toISOString();
    const upcoming = events.filter(event => {
        if (!event) return false;
        const kickoff = Date.parse(event.time);
        return event.id && event.home && event.away &&
            event.home !== event.away && Number.isFinite(kickoff) && kickoff > Date.now();
    });
    const providerMatchIds = [];

    await withSportTransaction(async tx => {
        const candidates = await tx.all(`SELECT id, external_id, home_team_name, away_team_name, kickoff
            FROM sport_matches
            WHERE is_published = 1 AND status IN ('scheduled', 'published', 'live')`);
        const usedMatchIds = new Set();

        for (const event of upcoming) {
            const existing = sportResultMapping.findUniqueMatch({
                id: event.id,
                commence_time: event.time,
                home_team: event.home,
                away_team: event.away
            }, candidates);
            if (existing && usedMatchIds.has(String(existing.id))) continue;
            const externalIdMatches = await tx.all(
                'SELECT id FROM sport_matches WHERE external_id = ?',
                [String(event.id)]
            );
            if (externalIdMatches.some(match => !existing || String(match.id) !== String(existing.id))) {
                continue;
            }
            let matchId = existing ? String(existing.id) : '';

            if (!matchId) {
                matchId = `oddsapi_${Buffer.from(String(event.id), 'utf8').toString('hex')}`;
                const league = String(event.league || event.sport || 'Other');
                const leagueCode = league.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase().slice(0, 40) || 'OTHER';
                await tx.run(`INSERT INTO sport_matches
                    (id, external_id, sport, league_code, league_name, home_team_code, home_team_name,
                     away_team_code, away_team_name, kickoff, status, phase, home_score, away_score,
                     is_published, published_at, metadata, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'pre', 0, 0, 1, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        external_id=excluded.external_id, sport=excluded.sport,
                        league_code=excluded.league_code, league_name=excluded.league_name,
                        home_team_code=excluded.home_team_code, home_team_name=excluded.home_team_name,
                        away_team_code=excluded.away_team_code, away_team_name=excluded.away_team_name,
                        kickoff=excluded.kickoff, is_published=1, updated_at=excluded.updated_at
                    WHERE sport_matches.status IN ('scheduled', 'published')`,
                [
                    matchId, String(event.id), getProviderSportCategory(event.sport),
                    leagueCode, league.replace(/[_-]+/g, ' '),
                    getProviderTeamCode(event.home), String(event.home),
                    getProviderTeamCode(event.away), String(event.away),
                    new Date(event.time).toISOString(), now,
                    JSON.stringify({ provider: 'The Odds API', sportKey: event.sport }),
                    now, now
                ]);
            } else if (!existing.external_id) {
                await tx.run(`UPDATE sport_matches SET external_id = ?, updated_at = ?
                    WHERE id = ? AND external_id IS NULL`, [String(event.id), now, matchId]);
            }

            usedMatchIds.add(matchId);
            providerMatchIds.push(matchId);

            const picks = [
                { key: '1', label: String(event.home), price: Number(event.odds && event.odds.home) },
                { key: 'X', label: 'Draw', price: Number(event.odds && event.odds.draw) },
                { key: '2', label: String(event.away), price: Number(event.odds && event.odds.away) }
            ];
            for (const pick of picks) {
                if (!Number.isFinite(pick.price) || pick.price <= 1) {
                    if (pick.key === 'X') {
                        await tx.run(`UPDATE sport_odds SET is_active = 0, updated_at = ?
                            WHERE match_id = ? AND market_key = 'winner' AND pick_key = 'X'`,
                        [now, matchId]);
                    }
                    continue;
                }

                const current = await tx.get(`SELECT id FROM sport_odds
                    WHERE match_id = ? AND market_key = 'winner' AND pick_key = ?
                    ORDER BY updated_at DESC LIMIT 1`, [matchId, pick.key]);
                if (current) {
                    await tx.run(`UPDATE sport_odds SET pick_label = ?,
                        previous_odds_value = CASE WHEN is_auto_adjusted <> -1 AND odds_value <> ? THEN odds_value ELSE previous_odds_value END,
                        odds_value = CASE WHEN is_auto_adjusted <> -1 THEN ? ELSE odds_value END,
                        is_active = 1, is_auto_adjusted = CASE WHEN is_auto_adjusted = -1 THEN -1 ELSE 0 END, updated_at = ?
                        WHERE id = ?`,
                    [pick.label, pick.price, pick.price, now, current.id]);
                } else {
                    const oddId = `oddsapi_${Buffer.from(`${String(event.id)}:${pick.key}`, 'utf8').toString('hex')}`;
                    await tx.run(`INSERT INTO sport_odds
                        (id, match_id, market_key, pick_key, pick_label, odds_value, is_active, created_at, updated_at)
                        VALUES (?, ?, 'winner', ?, ?, ?, 1, ?, ?)`,
                    [oddId, matchId, pick.key, pick.label, pick.price, now, now]);
                }
            }
        }
    });

    return Array.from(new Set(providerMatchIds));
}

async function loadSportBetMatches(providerMatchIds) {
    const localMatches = await sportDbAll(`SELECT m.*,
            (SELECT c.logo_url FROM sport_clubs c
             WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.is_active = 1
             ORDER BY c.updated_at DESC LIMIT 1) AS home_team_logo_url,
            (SELECT c.logo_url FROM sport_clubs c
             WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.is_active = 1
             ORDER BY c.updated_at DESC LIMIT 1) AS away_team_logo_url
        FROM sport_matches m
        WHERE m.is_published = 1 AND m.status IN ('scheduled', 'published', 'live')
            AND substr(m.id, 1, 8) <> 'oddsapi_'
        ORDER BY m.kickoff ASC LIMIT 100`, []);
    let providerMatches = [];
    if (providerMatchIds.length) {
        const placeholders = providerMatchIds.map(() => '?').join(', ');
        providerMatches = await sportDbAll(`SELECT m.*,
                (SELECT c.logo_url FROM sport_clubs c
                 WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.is_active = 1
                 ORDER BY c.updated_at DESC LIMIT 1) AS home_team_logo_url,
                (SELECT c.logo_url FROM sport_clubs c
                 WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.is_active = 1
                 ORDER BY c.updated_at DESC LIMIT 1) AS away_team_logo_url
            FROM sport_matches m
            WHERE m.id IN (${placeholders}) AND m.is_published = 1
                AND m.status IN ('scheduled', 'published', 'live')`, providerMatchIds);
    }

    const matchesById = new Map();
    localMatches.concat(providerMatches).forEach(match => matchesById.set(String(match.id), match));
    const matches = Array.from(matchesById.values())
        .sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff))
        .slice(0, 200);
    if (!matches.length) return matches;

    const ids = matches.map(match => match.id);
    const placeholders = ids.map(() => '?').join(', ');
    const odds = await sportDbAll(`SELECT * FROM sport_odds
        WHERE match_id IN (${placeholders}) ORDER BY market_key, pick_key`, ids);
    const oddsByMatch = new Map();
    odds.forEach(odd => {
        const key = String(odd.match_id);
        if (!oddsByMatch.has(key)) oddsByMatch.set(key, []);
        oddsByMatch.get(key).push(odd);
    });
    matches.forEach(match => {
        match.odds = oddsByMatch.get(String(match.id)) || [];
    });
    return matches;
}

app.get('/api/sportbet/fixtures', async (req, res) => {
    try {
        let feed;
        try {
            feed = await bettingApiSettingsAPI.getConfiguredOddsEvents();
        } catch (error) {
            console.error('[SPORT BET] Could not load The Odds API feed:', error.message);
            feed = {
                configured: false,
                provider: 'The Odds API',
                events: [],
                errors: [error.message || 'The provider feed could not be loaded.']
            };
        }

        const providerMatchIds = feed.configured
            ? await syncSportBetProviderEvents(Array.isArray(feed.events) ? feed.events : [])
            : [];
        const data = await loadSportBetMatches(providerMatchIds);
        res.json({
            success: true,
            data,
            provider: {
                name: feed.provider || 'The Odds API',
                configured: Boolean(feed.configured),
                syncedCount: providerMatchIds.length,
                errors: Array.isArray(feed.errors) ? feed.errors : [],
                cached: Boolean(feed.cached)
            }
        });
    } catch (error) {
        console.error('[SPORT BET] Could not load fixtures:', error.message);
        res.status(500).json({ success: false, message: 'Could not load Sport Bet fixtures.' });
    }
});

async function requireSportPlayer(req, res) {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) {
        res.status(401).json({ success: false, message: 'Sign in to place or view sports bets.' });
        return null;
    }
    const claims = await new Promise(resolve => {
        authToken.verify(tokenMatch[1], (payload, error) => resolve(error ? null : payload));
    });
    if (!claims || claims.scope !== 'app' || !Number.isInteger(Number(claims.uid))) {
        res.status(401).json({ success: false, message: 'Your player session is invalid or expired. Sign in again.' });
        return null;
    }
    try {
        const user = await sportDbGet('SELECT id, username, balance FROM users WHERE id = ?', [Number(claims.uid)]);
        if (!user) {
            res.status(401).json({ success: false, message: 'Player account was not found.' });
            return null;
        }
        return user;
    } catch (error) {
        console.error('[SPORT] Could not verify player account:', error.message);
        res.status(500).json({ success: false, message: 'Could not verify player account.' });
        return null;
    }
}

async function getSportCashoutSettings(query) {
    const rows = await query.all(
        'SELECT setting_key, setting_value FROM sport_own_match_settings WHERE setting_key LIKE ?',
        ['sport_cashout_%']
    );
    const saved = Object.fromEntries((rows || []).map(row => [row.setting_key, row.setting_value]));
    return sportCashoutEngine.normalizeSettings({
        enabled: saved.sport_cashout_enabled !== '0',
        margin_percent: saved.sport_cashout_margin_percent,
        no_goal_cap_percent: saved.sport_cashout_no_goal_cap_percent,
        lock_rules: saved.sport_cashout_lock_rules,
        no_goal_profit_override: saved.sport_cashout_no_goal_profit_override
    });
}

async function getSportCashoutQuote(query, slipId, userId) {
    const slip = await query.get(`SELECT id, user_id, username, stake, potential_win, payout, status,
                                         COALESCE(cashout_paid, 0) AS cashout_paid,
                                         COALESCE(remaining_fraction, 1) AS remaining_fraction
                                  FROM sport_prediction_slips WHERE id = ? AND user_id = ?`,
        [slipId, userId]);
    if (!slip) {
        const error = new Error('Booked slip not found.');
        error.statusCode = 404;
        throw error;
    }
    if (slip.status !== 'open') {
        const error = new Error('This slip is no longer available for cash-out.');
        error.statusCode = 409;
        throw error;
    }

    const selections = await query.all(`SELECT s.match_id, s.market_key, s.pick_key, s.pick_label, s.odds_value,
                                               s.status AS selection_status,
                                               m.home_team_name, m.away_team_name,
                                               m.status AS match_status, m.phase AS match_phase,
                                               m.kickoff,
                                               m.home_score, m.away_score,
                                               m.cashout_override,
                                               m.cashout_margin_override, m.cashout_no_goal_cap_override,
                                               (SELECT o.odds_value FROM sport_odds o
                                                WHERE o.match_id = s.match_id
                                                  AND o.market_key = s.market_key
                                                  AND o.pick_key = s.pick_key
                                                ORDER BY o.updated_at DESC, o.created_at DESC LIMIT 1) AS current_odds,
                                               (SELECT o.is_active FROM sport_odds o
                                                WHERE o.match_id = s.match_id
                                                  AND o.market_key = s.market_key
                                                  AND o.pick_key = s.pick_key
                                                ORDER BY o.updated_at DESC, o.created_at DESC LIMIT 1) AS current_is_active
                                        FROM sport_prediction_selections s
                                        JOIN sport_matches m ON m.id = s.match_id
                                        WHERE s.slip_id = ? ORDER BY s.id`, [slipId]);
    if (!selections.length) {
        const error = new Error('This slip has no priced selections.');
        error.statusCode = 409;
        throw error;
    }

    let hasLiveSelection = false;
    const unsettledSelections = [];
    for (const selection of selections) {
        const selectionStatus = String(selection.selection_status || '').toLowerCase();
        const matchStatus = String(selection.match_status || '').toLowerCase().replace(/[_\s]+/g, '-');
        const matchPhase = String(selection.match_phase || '').toLowerCase().replace(/[_\s]+/g, '-');
        const matchName = [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ') ||
            ('Match ' + selection.match_id);
        const pickName = selection.pick_label || selection.pick_key || 'selection';
        if (selectionStatus === 'lost') {
            const error = new Error(`Cash-out is unavailable: ${matchName} (${pickName}) has lost.`);
            error.statusCode = 409;
            throw error;
        }
        if (selectionStatus === 'won') continue;
        if (selectionStatus !== 'open') {
            const error = new Error(`Cash-out is unavailable: ${matchName} (${pickName}) has unsupported result status "${selectionStatus || 'unknown'}".`);
            error.statusCode = 409;
            throw error;
        }
        const terminalMatchStates = [
            'finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full-time', 'fulltime',
            'settled', 'cancelled', 'canceled', 'abandoned', 'postponed'
        ];
        if (terminalMatchStates.includes(matchStatus) || terminalMatchStates.includes(matchPhase)) {
            const error = new Error(`Cash-out is unavailable: ${matchName} is no longer active.`);
            error.statusCode = 409;
            throw error;
        }
        unsettledSelections.push(matchName);
        const kickoffTime = Date.parse(selection.kickoff);
        const kickoffReached = Number.isFinite(kickoffTime) && kickoffTime <= Date.now();
        const liveByStatus = ['live', 'in-play', 'playing'].includes(matchStatus) ||
            ['live', 'in-play', 'playing'].includes(matchPhase);
        const liveByKickoff = ['scheduled', 'published'].includes(matchStatus) && kickoffReached &&
            !['suspended', 'postponed', 'abandoned'].includes(matchPhase);
        if (liveByStatus || liveByKickoff) hasLiveSelection = true;

        const bookedOdds = Number(selection.odds_value);
        const currentOdds = Number(selection.current_odds);
        if (Number(selection.current_is_active) !== 1 || !Number.isFinite(currentOdds) ||
            currentOdds <= 1 || !Number.isFinite(bookedOdds) || bookedOdds <= 1) {
            const reason = Number(selection.current_is_active) !== 1
                ? 'current odds are suspended or unavailable'
                : 'valid current odds are unavailable';
            const error = new Error(`Cash-out is unavailable: ${reason} for ${matchName} (${pickName}).`);
            error.statusCode = 409;
            throw error;
        }
    }
    const remainingPotentialWin = Number(slip.potential_win);
    if (!Number.isFinite(remainingPotentialWin) || remainingPotentialWin <= 0) {
        const error = new Error('Cash-out is unavailable: this slip has no remaining potential payout.');
        error.statusCode = 409;
        throw error;
    }
    const globalSettings = await getSportCashoutSettings(query);
    const settings = sportCashoutEngine.applyMatchOverrides(globalSettings, selections);
    if (settings.lock_rules === 'live' && !hasLiveSelection) {
        const error = new Error('Cash-out is unavailable: at least one unsettled selection must be live.');
        error.statusCode = 409;
        throw error;
    }
    if (settings.lock_rules === 'kickoff') {
        const kickoffReached = selections.some(selection => {
            const kickoffTime = Date.parse(selection.kickoff);
            return Number.isFinite(kickoffTime) && kickoffTime <= Date.now();
        });
        if (!kickoffReached) {
            const error = new Error('Cash-out is unavailable before kickoff.');
            error.statusCode = 409;
            throw error;
        }
    }
    const noGoalsScored = selections.every(selection =>
        Number(selection.home_score || 0) === 0 && Number(selection.away_score || 0) === 0);
    const quote = sportCashoutEngine.calculateQuote({
        stake: slip.stake,
        selections,
        settings,
        remainingPotentialWin,
        noGoalsScored
    });
    if (!settings.enabled) {
        const error = new Error('Cash-out is disabled for this bet.');
        error.statusCode = 409;
        throw error;
    }
    if (quote == null) {
        const error = new Error('The current cash-out value is too low to pay.');
        error.statusCode = 409;
        throw error;
    }
    return {
        slip,
        quote,
        margin: settings.margin_percent / 100,
        settings,
        selections: selections.length
    };
}

app.get('/api/sport-prediction/bets/:id/cashout-quote', async (req, res) => {
    const user = await requireSportPlayer(req, res);
    if (!user) return;
    res.set('Cache-Control', 'no-store');
    try {
        const quote = await getSportCashoutQuote({
            get: sportDbGet,
            all: sportDbAll
        }, String(req.params.id), user.id);
        res.json({
            success: true,
            data: {
                amount: quote.quote,
                margin: quote.margin,
                selections: quote.selections
            }
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('[SPORT] Could not calculate cash-out quote:', error.message);
        res.status(500).json({ success: false, message: 'Could not calculate the cash-out quote.' });
    }
});

app.post('/api/sport-prediction/bets/:id/cashout', async (req, res) => {
    const user = await requireSportPlayer(req, res);
    if (!user) return;
    const amount = Number(req.body.amount);
    const requestId = String(req.body.request_id || '');
    if (!Number.isFinite(amount) || amount < 0.01 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.0001 ||
        !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
        return res.status(400).json({ success: false, message: 'Enter a valid cash-out amount and request ID.' });
    }
    try {
        const result = await withSportTransaction(async tx => {
            const previous = await tx.get(
                'SELECT slip_id, user_id, amount, quote, balance_after, remaining_fraction FROM sport_prediction_cashouts WHERE request_id = ?',
                [requestId]
            );
            if (previous) {
                if (String(previous.slip_id) !== String(req.params.id) ||
                    Number(previous.user_id) !== Number(user.id) ||
                    Math.abs(Number(previous.amount) - amount) >= 0.005) {
                    const error = new Error('This cash-out request ID has already been used.');
                    error.statusCode = 409;
                    throw error;
                }
                const currentSlip = await tx.get('SELECT status FROM sport_prediction_slips WHERE id = ?', [previous.slip_id]);
                const currentBalance = await tx.get('SELECT balance FROM users WHERE id = ?', [user.id]);
                if (!currentSlip || !currentBalance) throw new Error('Cash-out history could not be verified.');
                return {
                    amount: Number(previous.amount),
                    quote: Number(previous.quote),
                    balance: Number(currentBalance.balance),
                    remaining_fraction: Number(previous.remaining_fraction),
                    status: currentSlip ? currentSlip.status : 'cashed_out',
                    already_paid: true
                };
            }

            const lockedSlip = await tx.get(
                "SELECT id FROM sport_prediction_slips WHERE id = ? AND status = 'open' FOR UPDATE",
                [String(req.params.id)]
            );
            if (!lockedSlip) {
                const error = new Error('This slip has already changed or settled.');
                error.statusCode = 409;
                throw error;
            }
            const quoted = await getSportCashoutQuote(tx, String(req.params.id), user.id);
            if (amount > quoted.quote + 0.001) {
                const error = new Error('The cash-out quote changed. Review the new amount before confirming.');
                error.statusCode = 409;
                error.quote = quoted.quote;
                throw error;
            }

            const fractionToClose = Math.min(1, amount / quoted.quote);
            const remainingFraction = Number(quoted.slip.remaining_fraction) * (1 - fractionToClose);
            const fullCashout = remainingFraction < 0.000001;
            const now = new Date().toISOString();
            const balanceBeforeRow = await tx.get('SELECT balance FROM users WHERE id = ?', [user.id]);
            if (!balanceBeforeRow) {
                const error = new Error('Player account was not found.');
                error.statusCode = 401;
                throw error;
            }
            const balanceBefore = Number(balanceBeforeRow.balance) || 0;
            const credit = await tx.run(
                'UPDATE users SET balance = ROUND(balance + ?, 2), updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [amount, user.id]
            );
            if (!credit.changes) throw new Error('Could not credit the cash-out.');
            const balanceAfterRow = await tx.get('SELECT balance FROM users WHERE id = ?', [user.id]);
            const balanceAfter = Number(balanceAfterRow.balance) || 0;
            const paidAfter = Math.round((Number(quoted.slip.cashout_paid) + amount) * 100) / 100;
            const updated = await tx.run(`UPDATE sport_prediction_slips
                SET cashout_paid = ?, remaining_fraction = ?, potential_win = ?,
                    status = ?, payout = ?, settled_at = ?
                WHERE id = ? AND user_id = ? AND status = 'open'`,
                [
                    paidAfter,
                    fullCashout ? 0 : remainingFraction,
                    fullCashout ? 0 : Math.round(
                        Number(quoted.slip.potential_win) * (1 - fractionToClose) * 100
                    ) / 100,
                    fullCashout ? 'cashed_out' : 'open',
                    fullCashout ? paidAfter : Number(quoted.slip.payout) || 0,
                    fullCashout ? now : null,
                    req.params.id,
                    user.id
                ]);
            if (!updated.changes) {
                const error = new Error('This slip has already changed. Refresh and try again.');
                error.statusCode = 409;
                throw error;
            }
            await tx.run(`INSERT INTO sport_prediction_cashouts
                (slip_id, user_id, request_id, quote, amount, balance_after, remaining_fraction, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [req.params.id, user.id, requestId, quoted.quote, amount, balanceAfter,
                    fullCashout ? 0 : remainingFraction, now]);
            await tx.run(`INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference,
                 balance_before, balance_after, status, created_at)
                VALUES (?, ?, 'sport_cashout', ?, 'wallet', ?, ?, ?, 'completed', ?)`,
                [user.id, quoted.slip.username || user.username, amount,
                    String(req.params.id) + ':' + requestId, balanceBefore, balanceAfter, now]);
            const settledSlip = await tx.get(
                'SELECT id, user_id, stake, payout, cashback, cashout_paid, status, settled_at FROM sport_prediction_slips WHERE id = ?',
                [req.params.id]
            );
            await agentChildStore.creditSportProfit(tx, settledSlip);
            return {
                amount,
                quote: quoted.quote,
                balance: balanceAfter,
                remaining_fraction: fullCashout ? 0 : remainingFraction,
                status: fullCashout ? 'cashed_out' : 'open',
                already_paid: false
            };
        });
        if (!result.already_paid) {
            io.to('user:' + user.id).emit('sport_cashout', {
                slip_id: req.params.id,
                amount: result.amount,
                status: result.status
            });
        }
        if (res.headersSent) return;
        res.json({ success: true, data: result });
    } catch (error) {
        if (res.headersSent) return;
        if (error.statusCode) {
            return res.status(error.statusCode).json({
                success: false,
                message: error.message,
                ...(error.quote == null ? {} : { data: { amount: error.quote } })
            });
        }
        console.error('[SPORT] Could not process cash-out:', error.message);
        res.status(500).json({ success: false, message: 'Could not process the cash-out.' });
    }
});

function getLiveBetAvailabilityError(match) {
    const status = String(match.status || '').toLowerCase();
    const phase = String(match.phase || '').toLowerCase();
    const terminalStatuses = ['finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full-time',
        'full_time', 'cancelled', 'canceled', 'abandoned', 'postponed'];
    if (terminalStatuses.includes(status) || terminalStatuses.includes(phase)) {
        return 'This match has finished and no more bets can be accepted.';
    }
    const liveStatuses = ['live', 'in_progress', 'in-progress', 'started', 'halftime', 'half-time', '1h', '2h'];
    if (!['scheduled', 'published', ...liveStatuses].includes(status)) {
        return 'This match is not available for betting.';
    }
    if (Number(match.market_suspended) === 1 || match.market_suspended === true) {
        return 'This market is temporarily suspended. Try again shortly.';
    }
    const live = liveStatuses.includes(status) || Number(match.has_started) === 1 || match.has_started === true;
    if (live && Number(match.live_betting_enabled) !== 1) {
        return 'Live betting is disabled for this match.';
    }
    return null;
}

app.post('/api/sport-prediction/paper-slips', async (req, res) => {
    const user = await requireSportPlayer(req, res);
    if (!user) return;

    const stake = Number(req.body.stake);
    const requestedSelections = req.body.selections;
    const requestId = String(req.body.request_id || '');
    const requestedPaperSlipId = String(req.body.paper_slip_id || '');
    if (!Number.isFinite(stake) || stake <= 0 || stake > 1000000 ||
        Math.abs(stake * 100 - Math.round(stake * 100)) > 0.0001 ||
        !Array.isArray(requestedSelections) || requestedSelections.length < 1 ||
        requestedSelections.length > 20 || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId) ||
        (requestedPaperSlipId && !/^SHOPBETID[0-9]{8}$/.test(requestedPaperSlipId))) {
        return res.status(400).json({ success: false, message: 'Enter a valid stake, request ID, and 1–20 selections.' });
    }

    const stakeLimiterSettings = await getStakeLimiterSettings();
    const stakeValidation = await validateStakeLimiter({ stake, selections: requestedSelections }, stakeLimiterSettings);
    if (!stakeValidation.valid) {
        return res.status(400).json({ success: false, message: stakeValidation.error });
    }

    const seenMarkets = new Set();
    for (const selection of requestedSelections) {
        if (!selection || !selection.match_id || !selection.market_key || !selection.pick_key) {
            return res.status(400).json({ success: false, message: 'Every selection must include a match, market, and pick.' });
        }
        const key = `${selection.match_id}:${selection.market_key}`;
        if (seenMarkets.has(key)) {
            return res.status(400).json({ success: false, message: 'Choose only one outcome per market in a slip.' });
        }
        seenMarkets.add(key);
    }

    try {
        const paperSlip = await withSportTransaction(async tx => {
            const existing = await tx.get(`SELECT * FROM cashier_sportsbook_paper_slips
                WHERE request_id = ?`, [requestId]);
            if (existing) {
                if (Number(existing.player_id) !== Number(user.id) || Number(existing.stake) !== stake) {
                    const error = new Error('This Bet ID request was already used.');
                    error.statusCode = 409;
                    throw error;
                }
                if (requestedPaperSlipId && existing.paper_slip_id !== requestedPaperSlipId) {
                    const error = new Error('This Bet ID request was already assigned a different ID.');
                    error.statusCode = 409;
                    throw error;
                }
                const requestedKeys = requestedSelections.map(selection =>
                    `${selection.match_id}:${selection.market_key}:${selection.pick_key}`).sort();
                const savedSelections = JSON.parse(existing.selections_json);
                const savedKeys = savedSelections.map(selection =>
                    `${selection.match_id}:${selection.market_key}:${selection.pick_key}`).sort();
                if (requestedKeys.length !== savedKeys.length ||
                    requestedKeys.some((key, index) => key !== savedKeys[index])) {
                    const error = new Error('This Bet ID request was already used for a different slip.');
                    error.statusCode = 409;
                    throw error;
                }
                return {
                    id: existing.paper_slip_id,
                    paper_slip_id: existing.paper_slip_id,
                    stake: Number(existing.stake),
                    total_odds: Number(existing.total_odds),
                    potential_win: Number(existing.potential_win),
                    status: existing.status,
                    created_at: existing.created_at,
                    selections: savedSelections
                };
            }

            const selections = [];
            let totalOdds = 1;
            for (const requested of requestedSelections) {
                const current = await tx.get(`SELECT m.id AS match_id, m.home_team_name, m.away_team_name,
                        m.league_code, m.league_name, m.kickoff, m.status, m.phase,
                        m.live_betting_enabled, m.market_suspended,
                        CASE WHEN m.kickoff IS NOT NULL
                                  AND CAST(m.kickoff AS TIMESTAMPTZ) <= CURRENT_TIMESTAMP
                             THEN 1 ELSE 0 END AS has_started,
                        o.market_key, o.pick_key,
                        o.pick_label, o.odds_value
                    FROM sport_matches m
                    JOIN sport_odds o ON o.match_id = m.id
                    WHERE m.id = ? AND m.is_published = 1
                      AND o.market_key = ? AND o.pick_key = ? AND o.is_active = 1
                    FOR UPDATE OF m, o`,
                    [String(requested.match_id), String(requested.market_key), String(requested.pick_key)]);
                if (!current) {
                    const error = new Error('A selected match or price is no longer available. Refresh and try again.');
                    error.statusCode = 409;
                    throw error;
                }
                const availabilityError = getLiveBetAvailabilityError(current);
                if (availabilityError) {
                    const error = new Error(availabilityError);
                    error.statusCode = 409;
                    throw error;
                }
                const expectedOdds = Number(requested.expected_odds);
                const currentOdds = Number(current.odds_value);
                if (!Number.isFinite(expectedOdds) || expectedOdds <= 1 ||
                    Math.abs(expectedOdds - currentOdds) >= 0.005) {
                    const error = new Error('Odds changed. Review the current prices before creating a paper slip.');
                    error.statusCode = 409;
                    error.code = 'ODDS_CHANGED';
                    error.oddsChanged = [{
                        match_id: current.match_id,
                        market_key: current.market_key,
                        pick_key: current.pick_key,
                        pick_label: current.pick_label,
                        previous_odds: expectedOdds,
                        current_odds: currentOdds
                    }];
                    throw error;
                }
                totalOdds *= currentOdds;
                selections.push({
                    match_id: current.match_id,
                    market_key: current.market_key,
                    pick_key: current.pick_key,
                    pick_label: current.pick_label,
                    odds_value: currentOdds,
                    home_team_name: current.home_team_name,
                    away_team_name: current.away_team_name,
                    league_code: current.league_code,
                    league_name: current.league_name,
                    kickoff: current.kickoff
                });
            }

            const potentialWin = Math.round(stake * totalOdds * 100) / 100;
            if (!Number.isFinite(totalOdds) || totalOdds <= 1 ||
                !Number.isFinite(potentialWin) || potentialWin > 1000000000) {
                const error = new Error('The possible payout is outside the permitted limit.');
                error.statusCode = 400;
                throw error;
            }
            let paperSlipId = requestedPaperSlipId;
            if (paperSlipId && await tx.get(
                'SELECT 1 FROM cashier_sportsbook_paper_slips WHERE paper_slip_id = ?', [paperSlipId])) {
                const error = new Error('This SHOPBETID is already in use. Generate a new ID and try again.');
                error.statusCode = 409;
                error.code = 'PAPER_BET_ID_TAKEN';
                throw error;
            }
            if (!paperSlipId) {
                do {
                    paperSlipId = `SHOPBETID${String(crypto.randomInt(0, 100000000)).padStart(8, '0')}`;
                } while (await tx.get('SELECT 1 FROM cashier_sportsbook_paper_slips WHERE paper_slip_id = ?', [paperSlipId]));
            }

            const createdAt = new Date().toISOString();
            await tx.run(`INSERT INTO cashier_sportsbook_paper_slips
                (paper_slip_id, request_id, player_id, player_name, stake, total_odds,
                 potential_win, selections_json, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
                [paperSlipId, requestId, user.id, user.username, stake, totalOdds,
                    potentialWin, JSON.stringify(selections), createdAt]);
            return {
                id: paperSlipId,
                paper_slip_id: paperSlipId,
                stake,
                total_odds: totalOdds,
                potential_win: potentialWin,
                status: 'pending',
                created_at: createdAt,
                selections
            };
        });
        if (res.headersSent) return;
        res.set('Cache-Control', 'no-store');
        res.status(201).json({
            success: true,
            data: {
                ...paperSlip,
                message: paperSlip.status === 'pending'
                    ? 'Take this Bet ID to a cashier to pay the stake and book a paper ticket.'
                    : 'This Bet ID was already created.'
            }
        });
    } catch (error) {
        if (res.headersSent) return;
        if (error.statusCode) {
            return res.status(error.statusCode).json({
                success: false,
                message: error.message,
                ...(error.code ? { code: error.code } : {}),
                ...(error.oddsChanged ? { odds_changed: error.oddsChanged } : {})
            });
        }
        console.error('[SPORT] Could not create paper Bet ID:', error.message);
        res.status(500).json({ success: false, message: 'Could not create the paper Bet ID.' });
    }
});

app.post('/api/sport-prediction/bookings', async (req, res) => {
    const user = await requireSportPlayer(req, res);
    if (!user) return;

    const stake = Number(req.body.stake);
    const requestedSelections = req.body.selections;
    if (!Number.isFinite(stake) || stake <= 0 || !Array.isArray(requestedSelections) ||
        requestedSelections.length < 1 || requestedSelections.length > 20) {
        return res.status(400).json({ success: false, message: 'Enter a valid stake and between 1 and 20 selections.' });
    }

    // Server-side Stake Limiter validation
    const stakeLimiterSettings = await getStakeLimiterSettings();
    const stakeValidation = await validateStakeLimiter({ stake, selections: requestedSelections }, stakeLimiterSettings);
    if (!stakeValidation.valid) {
        return res.status(400).json({ success: false, message: stakeValidation.error });
    }

    const requestedSlipId = req.body.slip_id == null
        ? 'SPORT_' + Date.now() + '_' + crypto.randomBytes(5).toString('hex')
        : String(req.body.slip_id);
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestedSlipId)) {
        return res.status(400).json({ success: false, message: 'Invalid booking request ID.' });
    }
    const seenMarkets = new Set();
    for (const selection of requestedSelections) {
        if (!selection || !selection.match_id || !selection.market_key || !selection.pick_key) {
            return res.status(400).json({ success: false, message: 'Every selection must include a match, market, and pick.' });
        }
        const key = String(selection.match_id) + ':' + String(selection.market_key);
        if (seenMarkets.has(key)) {
            return res.status(400).json({ success: false, message: 'Choose only one outcome per market in a slip.' });
        }
        seenMarkets.add(key);
    }

    try {
        const booking = await withSportTransaction(async tx => {
            const existingSlip = await tx.get('SELECT * FROM sport_prediction_slips WHERE id = ?', [requestedSlipId]);
            if (existingSlip) {
                if (Number(existingSlip.user_id) !== Number(user.id)) {
                    const error = new Error('Booking request ID has already been used.');
                    error.statusCode = 409;
                    throw error;
                }
                const requestedKeys = requestedSelections.map(selection =>
                    String(selection.match_id) + ':' + String(selection.market_key) + ':' + String(selection.pick_key)).sort();
                const existingSelections = await tx.all(`SELECT s.*, m.home_team_code, m.home_team_name,
                                                                     m.away_team_code, m.away_team_name,
                                                                     m.league_code, m.kickoff
                                                              FROM sport_prediction_selections s
                                                              JOIN sport_matches m ON m.id = s.match_id
                                                              WHERE s.slip_id = ? ORDER BY s.id`, [requestedSlipId]);
                const existingKeys = existingSelections.map(selection =>
                    String(selection.match_id) + ':' + String(selection.market_key) + ':' + String(selection.pick_key)).sort();
                if (Number(existingSlip.stake) !== stake ||
                    requestedKeys.length !== existingKeys.length ||
                    requestedKeys.some((key, index) => key !== existingKeys[index])) {
                    const error = new Error('Booking request ID was already used for a different bet.');
                    error.statusCode = 409;
                    throw error;
                }
                const currentBalance = await tx.get('SELECT balance FROM users WHERE id = ?', [user.id]);
                if (!currentBalance) throw new Error('Player account was not found.');
                return {
                    id: existingSlip.id,
                    stake: Number(existingSlip.stake),
                    total_odds: Number(existingSlip.total_odds),
                    potential_win: Number(existingSlip.potential_win),
                    payout: Number(existingSlip.payout),
                    balance: Number(currentBalance.balance),
                    status: existingSlip.status,
                    created_at: existingSlip.created_at,
                    already_booked: true,
                    selections: existingSelections
                };
            }
            const currentUser = await tx.get('SELECT username, balance, bonus_balance FROM users WHERE id = ?', [user.id]);
            if (!currentUser) {
                const error = new Error('Player account was not found.');
                error.statusCode = 401;
                throw error;
            }
            const balanceBefore = Number(currentUser.balance) || 0;
            const availableBalance = balanceBefore + (Number(currentUser.bonus_balance) || 0);
            if (stake > availableBalance) {
                const error = new Error('Insufficient balance.');
                error.statusCode = 400;
                throw error;
            }
            const now = new Date().toISOString();
            const slipId = requestedSlipId;
            const selections = [];
            let totalOdds = 1;
            for (const requested of requestedSelections) {
                const row = await tx.get(`SELECT m.id AS match_id, m.home_team_code, m.home_team_name,
                                                     m.away_team_code, m.away_team_name, m.league_code,
                                                     m.kickoff, m.status, m.phase, m.is_published,
                                                     m.live_betting_enabled, m.market_suspended,
                                                     CASE WHEN m.kickoff IS NOT NULL
                                                               AND CAST(m.kickoff AS TIMESTAMPTZ) <= CURRENT_TIMESTAMP
                                                          THEN 1 ELSE 0 END AS has_started,
                                                     o.market_key, o.pick_key, o.pick_label, o.odds_value
                                              FROM sport_matches m
                                              JOIN sport_odds o ON o.match_id = m.id
                                              WHERE m.id = ? AND o.market_key = ? AND o.pick_key = ?
                                                AND o.is_active = 1 AND m.is_published = 1
                                              FOR UPDATE OF m, o`,
                    [String(requested.match_id), String(requested.market_key), String(requested.pick_key)]);
                if (!row) {
                    const error = new Error('A selected match or price is no longer available. Refresh the page and try again.');
                    error.statusCode = 409;
                    throw error;
                }
                const availabilityError = getLiveBetAvailabilityError(row);
                if (availabilityError) {
                    const error = new Error(availabilityError);
                    error.statusCode = 409;
                    throw error;
                }
                totalOdds *= Number(row.odds_value);
                selections.push(row);
            }
            const changedPrices = requestedSelections.map((requested, index) => {
                if (requested.expected_odds == null) {
                    return {
                        match_id: selections[index].match_id,
                        market_key: selections[index].market_key,
                        pick_key: selections[index].pick_key,
                        pick_label: selections[index].pick_label,
                        previous_odds: null,
                        current_odds: Number(selections[index].odds_value)
                    };
                }
                const expectedOdds = Number(requested.expected_odds);
                const currentOdds = Number(selections[index].odds_value);
                return !Number.isFinite(expectedOdds) || expectedOdds <= 1 ||
                    Math.abs(expectedOdds - currentOdds) >= 0.005
                    ? {
                        match_id: selections[index].match_id,
                        market_key: selections[index].market_key,
                        pick_key: selections[index].pick_key,
                        pick_label: selections[index].pick_label,
                        previous_odds: expectedOdds,
                        current_odds: currentOdds
                    }
                    : null;
            }).filter(Boolean);
            if (changedPrices.length) {
                const error = new Error('Odds changed. Review and accept the updated prices before booking.');
                error.statusCode = 409;
                error.code = 'ODDS_CHANGED';
                error.oddsChanged = changedPrices;
                error.currentTotalOdds = totalOdds;
                error.currentPotentialWin = stake * totalOdds;
                throw error;
            }
            const potentialWin = stake * totalOdds;
            if (!Number.isFinite(totalOdds) || !Number.isFinite(potentialWin)) {
                const error = new Error('The combined odds are invalid.');
                error.statusCode = 400;
                throw error;
            }
            const riskSettingsRows = await tx.all(
                'SELECT setting_key, setting_value FROM sport_own_match_settings WHERE setting_key IN (?, ?, ?, ?)',
                ['risk_minimizer_enabled', 'max_selection_liability', 'auto_risk_odds_enabled', 'auto_odds_enabled']
            );
            const riskSettings = Object.fromEntries(riskSettingsRows.map(row => [row.setting_key, row.setting_value]));
            const riskEnabled = riskSettings.risk_minimizer_enabled !== '0';
            const autoRiskOddsEnabled = riskSettings.auto_risk_odds_enabled === undefined
                ? riskSettings.auto_odds_enabled !== '0'
                : riskSettings.auto_risk_odds_enabled !== '0';
            const configuredLiability = Number(riskSettings.max_selection_liability);
            const maxLiability = Number.isFinite(configuredLiability) && configuredLiability >= 1 && configuredLiability <= 1000000000
                ? configuredLiability
                : 1000000;
            if (riskEnabled) {
                for (const selection of selections) {
                    const exposure = await tx.get(`SELECT COALESCE(SUM(p.potential_win), 0) AS liability
                                                   FROM sport_prediction_selections s
                                                   JOIN sport_prediction_slips p ON p.id = s.slip_id
                                                   WHERE s.match_id = ? AND s.market_key = ? AND s.pick_key = ?
                                                     AND s.status = 'open' AND p.status = 'open'`,
                        [selection.match_id, selection.market_key, selection.pick_key]);
                    if (Number(exposure.liability) + potentialWin > maxLiability) {
                        const error = new Error('Bet rejected: this selection would exceed the market risk limit of ' +
                            maxLiability.toLocaleString('en-US') + ' ETB. The odds have not changed.');
                        error.statusCode = 409;
                        throw error;
                    }
                }
            }
            await chargeGameStake(tx, user.id, stake);
            await tx.run(`INSERT INTO sport_prediction_slips
                              (id, user_id, username, stake, total_odds, potential_win, status, created_at)
                              VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
                [slipId, user.id, currentUser.username, stake, totalOdds, potentialWin, now]);
            for (const selection of selections) {
                await tx.run(`INSERT INTO sport_prediction_selections
                                  (slip_id, match_id, market_key, pick_key, pick_label, odds_value, status)
                                  VALUES (?, ?, ?, ?, ?, ?, 'open')`,
                    [slipId, selection.match_id, selection.market_key, selection.pick_key,
                        selection.pick_label, Number(selection.odds_value)]);
            }
            const adjustedSelections = [];
            if (riskEnabled && autoRiskOddsEnabled) {
                for (const selection of selections) {
                    const exposure = await tx.get(`SELECT COALESCE(SUM(p.potential_win), 0) AS liability
                        FROM sport_prediction_selections s
                        JOIN sport_prediction_slips p ON p.id = s.slip_id
                        WHERE s.match_id = ? AND s.market_key = ? AND s.pick_key = ?
                          AND s.status = 'open' AND p.status = 'open'`,
                        [selection.match_id, selection.market_key, selection.pick_key]);
                    const liability = Number(exposure.liability) || 0;
                    if (liability < maxLiability * 0.75) continue;
                    const riskRatio = Math.min(1, Math.max(0, (maxLiability - liability) / (maxLiability * 0.25)));
                    const adjustmentFactor = Math.max(0.9, riskRatio);
                    const adjustedOdds = Math.max(1.01, Math.floor(Number(selection.odds_value) * adjustmentFactor * 100) / 100);
                    if (adjustedOdds >= Number(selection.odds_value)) continue;
                    await tx.run(`UPDATE sport_odds
                        SET previous_odds_value = odds_value, odds_value = ?,
                            is_auto_adjusted = 1, updated_at = ?
                        WHERE match_id = ? AND market_key = ? AND pick_key = ? AND is_active = 1
                          AND is_auto_adjusted <> -1`,
                        [adjustedOdds, now, selection.match_id, selection.market_key, selection.pick_key]);
                    adjustedSelections.push({
                        match_id: selection.match_id,
                        market_key: selection.market_key,
                        pick_key: selection.pick_key,
                        previous_odds: Number(selection.odds_value),
                        current_odds: adjustedOdds
                    });
                }
            }
            const balanceAfter = await tx.get('SELECT balance FROM users WHERE id = ?', [user.id]);
            await tx.run(`INSERT INTO transactions
                              (user_id, username, transaction_type, amount, method, reference,
                               balance_before, balance_after, status, created_at)
                              VALUES (?, ?, 'sport_bet', ?, 'wallet', ?, ?, ?, 'completed', ?)`,
                [user.id, currentUser.username, -stake, slipId, balanceBefore, Number(balanceAfter.balance), now]);
            return {
                id: slipId,
                stake: stake,
                total_odds: totalOdds,
                potential_win: potentialWin,
                balance: Number(balanceAfter.balance),
                status: 'open',
                created_at: now,
                already_booked: false,
                adjusted_selections: adjustedSelections,
                selections: selections.map(selection => ({
                    match_id: selection.match_id,
                    market_key: selection.market_key,
                    pick_key: selection.pick_key,
                    pick_label: selection.pick_label,
                    odds_value: Number(selection.odds_value),
                    home_team_code: selection.home_team_code,
                    home_team_name: selection.home_team_name,
                    away_team_code: selection.away_team_code,
                    away_team_name: selection.away_team_name,
                    league_code: selection.league_code,
                    kickoff: selection.kickoff
                }))
            };
        });
        if (!booking.already_booked) {
            io.emit('sport_bet_placed', { bet: { id: booking.id, user_id: user.id } });
            if (booking.adjusted_selections && booking.adjusted_selections.length) {
                io.emit('sport_odds_changed', { selections: booking.adjusted_selections });
            }
        }
        if (res.headersSent) return;
        res.json({ success: true, data: booking });
    } catch (error) {
        if (res.headersSent) return;
        if (error.statusCode) {
            const details = error.code === 'ODDS_CHANGED'
                ? {
                    code: error.code,
                    odds_changed: error.oddsChanged,
                    total_odds: error.currentTotalOdds,
                    potential_win: error.currentPotentialWin
                }
                : {};
            return res.status(error.statusCode).json({ success: false, message: error.message, ...details });
        }
        console.error('[SPORT] Could not book accumulator:', error.message);
        res.status(500).json({ success: false, message: 'Could not place the sports bet.' });
    }
});

app.get('/api/sport-prediction/bets', async (req, res) => {
    const user = await requireSportPlayer(req, res);
    if (!user) return;
    res.set('Cache-Control', 'no-store');
    const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 100, 200));
    try {
        const slips = await sportDbAll(`SELECT * FROM sport_prediction_slips
                                       WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, [user.id, limit]);
        const selections = slips.length ? await sportDbAll(`SELECT s.*, m.home_team_code, m.home_team_name,
                                                                    m.away_team_code, m.away_team_name,
                                                                    m.league_code, m.kickoff, m.status AS match_status,
                                                                    m.phase AS match_phase, m.home_score, m.away_score,
                                                                    r.pick_key AS result_pick_key,
                                                                    r.pick_label AS result_pick_label
                                                             FROM sport_prediction_selections s
                                                             JOIN sport_matches m ON m.id = s.match_id
                                                             LEFT JOIN sport_match_market_results r
                                                               ON r.match_id = s.match_id AND r.market_key = s.market_key
                                                             WHERE s.slip_id IN (${slips.map(() => '?').join(',')})
                                                             ORDER BY s.id`, slips.map(slip => slip.id)) : [];
        const selectionsBySlip = new Map();
        selections.forEach(selection => {
            if (!selectionsBySlip.has(selection.slip_id)) selectionsBySlip.set(selection.slip_id, []);
            selectionsBySlip.get(selection.slip_id).push(selection);
        });
        if (res.headersSent) return;
        res.json({
            success: true,
            balance: Number(user.balance) || 0,
            data: slips.map(slip => ({ ...slip, selections: selectionsBySlip.get(slip.id) || [] }))
        });
    } catch (error) {
        if (res.headersSent) return;
        console.error('[SPORT] Could not load player bet history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load sports bet history.' });
    }
});

// GET /api/sport-own-manage/posts - List match slips
app.get('/api/sport-own-manage/posts', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    try {
        const rows = await dbAllWithRetry(`SELECT p.id, p.post_number, p.title, p.is_published, p.created_at, p.updated_at,
                       COUNT(m.id) AS match_count
               FROM sport_match_posts p
               LEFT JOIN sport_matches m ON m.post_id = p.id
               GROUP BY p.id
               ORDER BY p.post_number DESC`);
        respond(res, { success: true, data: rows });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

app.put('/api/sport-own-manage/posts/:id', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ success: false, error: 'Post title is required' });

    try {
        const result = await dbModule.pool.query(
            'UPDATE sport_match_posts SET title = $1, updated_at = $2 WHERE id = $3',
            [title, new Date().toISOString(), req.params.id]
        );
        if (!result.rowCount) return res.status(404).json({ success: false, error: 'Post not found' });
        respond(res, { success: true, message: 'Post updated' });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/sport-own-manage/posts/:id/publish', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    const isPublished = req.body.is_published ? 1 : 0;
    const now = new Date().toISOString();

    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        const locked = await client.query(`SELECT id FROM sport_matches
            WHERE post_id = $1 AND status IN ('finished', 'done') FOR UPDATE`, [req.params.id]);
        if (locked.rowCount) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(409).json({ success: false, error: 'A post containing finished matches cannot be published or unpublished.' });
        }
        const post = await client.query(
            'UPDATE sport_match_posts SET is_published = $1, updated_at = $2 WHERE id = $3',
            [isPublished, now, req.params.id]
        );
        if (!post.rowCount) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(404).json({ success: false, error: 'Post not found' });
        }
        await client.query(`UPDATE sport_matches
                    SET is_published = $1, published_at = $2, status = CASE
                        WHEN $3 = 1 THEN 'published'
                        WHEN status = 'published' THEN 'scheduled'
                        ELSE status
                    END, updated_at = $4
                    WHERE post_id = $5 AND status NOT IN ('finished', 'done')`,
        [isPublished, isPublished ? now : null, isPublished, now, req.params.id]);
        await client.query(`UPDATE sport_odds SET is_active = $1, updated_at = $2
            WHERE match_id IN (SELECT id FROM sport_matches WHERE post_id = $3 AND status NOT IN ('finished', 'done'))`,
        [isPublished, now, req.params.id]);
        await client.query('COMMIT');
        respond(res, { success: true, is_published: isPublished, message: isPublished ? 'Post published' : 'Post unpublished' });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

app.delete('/api/sport-own-manage/posts/:id', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        const locked = await client.query(`SELECT id FROM sport_matches
            WHERE post_id = $1 AND status IN ('finished', 'done') FOR UPDATE`, [req.params.id]);
        if (locked.rowCount) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(409).json({ success: false, error: 'A post containing finished matches cannot be deleted.' });
        }
        await client.query('DELETE FROM sport_odds WHERE match_id IN (SELECT id FROM sport_matches WHERE post_id = $1)', [req.params.id]);
        await client.query('DELETE FROM sport_matches WHERE post_id = $1', [req.params.id]);
        const post = await client.query('DELETE FROM sport_match_posts WHERE id = $1', [req.params.id]);
        if (!post.rowCount) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(404).json({ success: false, error: 'Post not found' });
        }
        await client.query('COMMIT');
        respond(res, { success: true, message: 'Post and its matches deleted' });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

function parseLiveBettingFlag(value) {
    if (value === undefined || value === null) return null;
    if (value === true || value === 1 || value === '1' || value === 'true') return 1;
    if (value === false || value === 0 || value === '0' || value === 'false') return 0;
    return NaN;
}

// POST /api/sport-own-manage/matches - Create or update match
app.post('/api/sport-own-manage/matches', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id, post_id, external_id, sport, league_code, league_name, home_team_code, home_team_name, away_team_code, away_team_name, kickoff, status, phase, home_score, away_score, is_published, published_at, metadata, live_betting_enabled,
        cashout_override, cashout_margin_override, cashout_no_goal_cap_override } = req.body;
    const hasCashoutOverride = Object.prototype.hasOwnProperty.call(req.body, 'cashout_override');
    const hasCashoutMarginOverride = Object.prototype.hasOwnProperty.call(req.body, 'cashout_margin_override');
    const hasCashoutNoGoalCapOverride = Object.prototype.hasOwnProperty.call(req.body, 'cashout_no_goal_cap_override');
    const liveBettingFlag = parseLiveBettingFlag(live_betting_enabled);
    if (Number.isNaN(liveBettingFlag)) {
        return res.status(400).json({ success: false, error: 'live_betting_enabled must be true or false.' });
    }
    const normalizedCashoutOverride = ['inherit', 'on', 'off'].includes(String(cashout_override || '').toLowerCase())
        ? String(cashout_override).toLowerCase()
        : 'inherit';
    const marginOverride = cashout_margin_override === '' || cashout_margin_override == null
        ? null : Math.max(0, Math.min(50, Number(cashout_margin_override)));
    const noGoalCapOverride = cashout_no_goal_cap_override === '' || cashout_no_goal_cap_override == null
        ? null : Math.max(1, Math.min(100, Number(cashout_no_goal_cap_override)));
    if (!Number.isFinite(marginOverride) && marginOverride !== null ||
        !Number.isFinite(noGoalCapOverride) && noGoalCapOverride !== null) {
        return res.status(400).json({ success: false, error: 'Invalid Cash Out match overrides.' });
    }
    if (['finished', 'done'].includes(String(status || '').toLowerCase())) {
        return res.status(400).json({ success: false, error: 'Use the match lifecycle actions to finish or settle a match.' });
    }
    let matchId = id;
    if (!matchId && external_id) {
        try {
            const existing = await dbGetWithRetry(
                'SELECT id FROM sport_matches WHERE external_id = ? LIMIT 1',
                [String(external_id)]
            );
            if (existing) matchId = existing.id;
        } catch (error) {
            console.warn('[SPORT] Could not check external fixture duplicate:', error.message);
        }
    }
    if (!matchId) matchId = 'match_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    const now = new Date().toISOString();
    const parseScore = value => {
        if (value === undefined || value === null || value === '') return null;
        const score = Number(value);
        return Number.isInteger(score) && score >= 0 ? score : NaN;
    };
    const homeScore = parseScore(home_score);
    const awayScore = parseScore(away_score);
    if (Number.isNaN(homeScore) || Number.isNaN(awayScore)) {
        return res.status(400).json({ success: false, error: 'Scores must be whole numbers zero or greater' });
    }

    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        let resolvedPostId = post_id || null;

        if (id && !post_id) {
            const matchResult = await client.query('SELECT post_id, status FROM sport_matches WHERE id = $1 FOR UPDATE', [id]);
            const match = matchResult.rows[0];
            if (match) {
                if (['finished', 'done'].includes(match.status)) {
                    await rollbackPostgresClient(client, 'server transaction');
                    return res.status(409).json({ success: false, error: 'Finished matches cannot be edited.' });
                }
                resolvedPostId = match.post_id;
            }
        }

        if (!resolvedPostId) resolvedPostId = await somResolveMatchPost(post_id || null, client);

        await client.query(
            `INSERT INTO sport_matches (id, post_id, external_id, sport, league_code, league_name, home_team_code, home_team_name, away_team_code, away_team_name, kickoff, status, phase, home_score, away_score, is_published, published_at, metadata, cashout_override, cashout_margin_override, cashout_no_goal_cap_override, live_betting_enabled, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
             ON CONFLICT (id) DO UPDATE SET post_id = EXCLUDED.post_id, external_id = EXCLUDED.external_id,
                sport = EXCLUDED.sport, league_code = EXCLUDED.league_code, league_name = EXCLUDED.league_name,
                home_team_code = EXCLUDED.home_team_code, home_team_name = EXCLUDED.home_team_name,
                away_team_code = EXCLUDED.away_team_code, away_team_name = EXCLUDED.away_team_name,
                kickoff = EXCLUDED.kickoff, status = EXCLUDED.status, phase = EXCLUDED.phase,
                home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score,
                is_published = EXCLUDED.is_published, published_at = EXCLUDED.published_at,
                metadata = EXCLUDED.metadata,
                cashout_override = CASE WHEN $26 THEN EXCLUDED.cashout_override ELSE sport_matches.cashout_override END,
                cashout_margin_override = CASE WHEN $27 THEN EXCLUDED.cashout_margin_override ELSE sport_matches.cashout_margin_override END,
                cashout_no_goal_cap_override = CASE WHEN $28 THEN EXCLUDED.cashout_no_goal_cap_override ELSE sport_matches.cashout_no_goal_cap_override END,
                live_betting_enabled = CASE WHEN $25 THEN EXCLUDED.live_betting_enabled ELSE sport_matches.live_betting_enabled END,
                created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
            [matchId, resolvedPostId, external_id || null, sport || 'football', (league_code || '').toUpperCase(), league_name || '', (home_team_code || '').toUpperCase(), home_team_name || '', (away_team_code || '').toUpperCase(), away_team_name || '', kickoff || null, status || 'scheduled', phase || 'pre', homeScore, awayScore, is_published ? 1 : 0, published_at || null, metadata || null, normalizedCashoutOverride, marginOverride, noGoalCapOverride, liveBettingFlag == null ? 0 : liveBettingFlag, now, now, liveBettingFlag !== null,
                hasCashoutOverride, hasCashoutMarginOverride, hasCashoutNoGoalCapOverride]
        );

        await client.query('COMMIT');
        respond(res, { success: true, id: matchId, post_id: resolvedPostId, message: 'Match saved' });
    } catch (err) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        if (err.message === 'Selected post was not found') {
            return res.status(400).json({ success: false, error: err.message });
        }
        return res.status(500).json({ success: false, error: err.message });
    } finally {
        if (client) client.release();
    }
});

app.get('/api/sport-own-manage/settings', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        const rows = await sportDbAll(
            'SELECT setting_key, setting_value FROM sport_own_match_settings',
            []
        );
        const saved = Object.fromEntries(rows.map(row => [row.setting_key, row.setting_value]));
        const configuredLimit = Number(saved.max_selection_liability);
        const cashoutSettings = sportCashoutEngine.normalizeSettings({
            enabled: saved.sport_cashout_enabled !== '0',
            margin_percent: saved.sport_cashout_margin_percent,
            no_goal_cap_percent: saved.sport_cashout_no_goal_cap_percent,
            lock_rules: saved.sport_cashout_lock_rules,
            no_goal_profit_override: saved.sport_cashout_no_goal_profit_override
        });
        res.json({
            success: true,
            settings: {
                auto_odds_enabled: saved.auto_odds_enabled !== '0',
                auto_risk_odds_enabled: saved.auto_risk_odds_enabled === undefined
                    ? saved.auto_odds_enabled !== '0'
                    : saved.auto_risk_odds_enabled !== '0',
                risk_minimizer_enabled: saved.risk_minimizer_enabled !== '0',
                auto_result_fetch_enabled: saved.auto_result_fetch_enabled !== '0',
                max_selection_liability: Number.isFinite(configuredLimit) && configuredLimit >= 1 && configuredLimit <= 1000000000
                    ? configuredLimit
                    : 1000000,
                sport_cashout_enabled: cashoutSettings.enabled,
                sport_cashout_margin_percent: cashoutSettings.margin_percent,
                sport_cashout_no_goal_cap_percent: cashoutSettings.no_goal_cap_percent,
                sport_cashout_lock_rules: cashoutSettings.lock_rules,
                sport_cashout_no_goal_profit_override: cashoutSettings.no_goal_profit_override
            }
        });
    } catch (error) {
        console.error('[SPORT OWN MATCH] Could not load odds and risk settings:', error.message);
        res.status(500).json({ success: false, error: 'Could not load odds and risk settings.' });
    }
});

app.put('/api/sport-own-manage/settings', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    const settings = req.body || {};
    const modifiesCashout = [
        'sport_cashout_enabled',
        'sport_cashout_margin_percent',
        'sport_cashout_no_goal_cap_percent',
        'sport_cashout_lock_rules',
        'sport_cashout_no_goal_profit_override'
    ].some(key => Object.prototype.hasOwnProperty.call(settings, key));
    if (modifiesCashout && !['superroot', 'admin', 'owner', 'sportsbook'].includes(String(user.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, error: 'You are not authorized to modify global Cash Out settings.' });
    }
    const liabilityLimit = Number(settings.max_selection_liability);
    if (!Number.isFinite(liabilityLimit) || liabilityLimit < 1 || liabilityLimit > 1000000000) {
        return res.status(400).json({ success: false, error: 'The per-selection liability limit must be between 1 and 1,000,000,000 ETB.' });
    }
    const values = {
        auto_odds_enabled: settings.auto_odds_enabled === true ? '1' : '0',
        auto_risk_odds_enabled: (settings.auto_risk_odds_enabled === undefined
            ? settings.auto_odds_enabled === true
            : settings.auto_risk_odds_enabled === true) ? '1' : '0',
        risk_minimizer_enabled: settings.risk_minimizer_enabled === true ? '1' : '0',
        auto_result_fetch_enabled: settings.auto_result_fetch_enabled !== false ? '1' : '0',
        max_selection_liability: String(liabilityLimit)
    };
    if (modifiesCashout) {
        const cashout = sportCashoutEngine.normalizeSettings({
            enabled: settings.sport_cashout_enabled,
            margin_percent: settings.sport_cashout_margin_percent,
            no_goal_cap_percent: settings.sport_cashout_no_goal_cap_percent,
            lock_rules: settings.sport_cashout_lock_rules,
            no_goal_profit_override: settings.sport_cashout_no_goal_profit_override
        });
        values.sport_cashout_enabled = cashout.enabled ? '1' : '0';
        values.sport_cashout_margin_percent = String(cashout.margin_percent);
        values.sport_cashout_no_goal_cap_percent = String(cashout.no_goal_cap_percent);
        values.sport_cashout_lock_rules = cashout.lock_rules;
        values.sport_cashout_no_goal_profit_override = cashout.no_goal_profit_override ? '1' : '0';
    }
    try {
        await withSportTransaction(async tx => {
            for (const [key, value] of Object.entries(values)) {
                await tx.run(`INSERT INTO sport_own_match_settings (setting_key, setting_value)
                              VALUES (?, ?)
                              ON CONFLICT(setting_key) DO UPDATE SET
                                  setting_value = excluded.setting_value,
                                  updated_at = CURRENT_TIMESTAMP`,
                    [key, value]);
            }
        });
        res.json({
            success: true,
            settings: {
                auto_odds_enabled: values.auto_odds_enabled === '1',
                auto_risk_odds_enabled: values.auto_risk_odds_enabled === '1',
                risk_minimizer_enabled: values.risk_minimizer_enabled === '1',
                auto_result_fetch_enabled: values.auto_result_fetch_enabled === '1',
                max_selection_liability: liabilityLimit,
                sport_cashout_enabled: values.sport_cashout_enabled === undefined ? undefined : values.sport_cashout_enabled === '1',
                sport_cashout_margin_percent: values.sport_cashout_margin_percent,
                sport_cashout_no_goal_cap_percent: values.sport_cashout_no_goal_cap_percent,
                sport_cashout_lock_rules: values.sport_cashout_lock_rules,
                sport_cashout_no_goal_profit_override: values.sport_cashout_no_goal_profit_override === '1'
            }
        });
    } catch (error) {
        console.error('[SPORT OWN MATCH] Could not save odds and risk settings:', error.message);
        res.status(500).json({ success: false, error: 'Could not save odds and risk settings.' });
    }
});

async function loadPickedCards() {
    const rows = await sportDbAll(`SELECT c.id AS card_id, c.title, c.is_published, c.created_at, c.updated_at,
                s.position, s.match_id, s.market_key, s.pick_key, s.pick_label, s.odds_value,
                m.home_team_name, m.away_team_name, m.kickoff
            FROM sport_multiple_cards c
            LEFT JOIN sport_multiple_card_selections s ON s.card_id = c.id
            LEFT JOIN sport_matches m ON m.id = s.match_id
            ORDER BY c.created_at DESC, s.position ASC`, []);
    const cards = new Map();
    rows.forEach(row => {
        if (!cards.has(row.card_id)) {
            cards.set(row.card_id, {
                id: row.card_id,
                title: row.title,
                is_published: Number(row.is_published),
                created_at: row.created_at,
                updated_at: row.updated_at,
                selections: []
            });
        }
        if (row.match_id != null) {
            cards.get(row.card_id).selections.push({
                position: Number(row.position),
                match_id: row.match_id,
                market_key: row.market_key,
                pick_key: row.pick_key,
                pick_label: row.pick_label,
                odds_value: Number(row.odds_value),
                home_team_name: row.home_team_name,
                away_team_name: row.away_team_name,
                kickoff: row.kickoff
            });
        }
    });
    return Array.from(cards.values());
}

async function savePickedCard(cardId, body) {
    const title = String(body.title || '').trim();
    const selections = body.selections;
    if (!title || title.length > 80) {
        const error = new Error('Card title is required and must be 80 characters or fewer.');
        error.statusCode = 400;
        throw error;
    }
    if (!Array.isArray(selections) || selections.length !== 5) {
        const error = new Error('A multiple card must contain exactly five selections.');
        error.statusCode = 400;
        throw error;
    }
    const matchIds = selections.map(selection => String(selection && selection.match_id || ''));
    if (matchIds.some(id => !id) || new Set(matchIds).size !== 5) {
        const error = new Error('Choose five different matches for each card.');
        error.statusCode = 400;
        throw error;
    }

    const id = cardId || 'multiple_' + Date.now() + '_' + crypto.randomBytes(5).toString('hex');
    const now = new Date().toISOString();
    await withSportTransaction(async tx => {
        if (cardId) {
            const existing = await tx.get('SELECT id FROM sport_multiple_cards WHERE id = ?', [cardId]);
            if (!existing) {
                const error = new Error('Multiple card not found.');
                error.statusCode = 404;
                throw error;
            }
        }
        const validatedSelections = [];
        for (const [index, selection] of selections.entries()) {
            const marketKey = String(selection.market_key || 'winner');
            const pickKey = String(selection.pick_key || '');
            if (marketKey !== 'winner' || !pickKey) {
                const error = new Error('Each selection must choose a home, draw, or away winner price.');
                error.statusCode = 400;
                throw error;
            }
            const match = await tx.get(`SELECT m.id, m.is_published, m.status, m.kickoff
                FROM sport_matches m WHERE m.id = ?`, [matchIds[index]]);
            const kickoffTime = match ? new Date(match.kickoff).getTime() : NaN;
            if (!match || Number(match.is_published) !== 1 ||
                !['scheduled', 'published'].includes(String(match.status)) ||
                !Number.isFinite(kickoffTime) || kickoffTime <= Date.now()) {
                const error = new Error('Every selected match must be posted, published, and upcoming.');
                error.statusCode = 400;
                throw error;
            }
            const odd = await tx.get(`SELECT pick_label, odds_value FROM sport_odds
                WHERE match_id = ? AND market_key = 'winner' AND pick_key = ? AND is_active = 1
                ORDER BY updated_at DESC, created_at DESC LIMIT 1`,
                [matchIds[index], pickKey]);
            if (!odd || !Number.isFinite(Number(odd.odds_value)) || Number(odd.odds_value) < 1.01) {
                const error = new Error('One of the selected winner prices is no longer available.');
                error.statusCode = 409;
                throw error;
            }
            validatedSelections.push({
                position: index + 1,
                match_id: matchIds[index],
                market_key: marketKey,
                pick_key: pickKey,
                pick_label: odd.pick_label,
                odds_value: Number(odd.odds_value)
            });
        }

        await tx.run(`INSERT INTO sport_multiple_cards (id, title, is_published, created_at, updated_at)
            VALUES (?, ?, 1, ?, ?)
            ON CONFLICT(id) DO UPDATE SET title = excluded.title,
                is_published = 1, updated_at = excluded.updated_at`,
            [id, title, now, now]);
        await tx.run('DELETE FROM sport_multiple_card_selections WHERE card_id = ?', [id]);
        for (const selection of validatedSelections) {
            await tx.run(`INSERT INTO sport_multiple_card_selections
                (card_id, position, match_id, market_key, pick_key, pick_label, odds_value)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [id, selection.position, selection.match_id, selection.market_key,
                    selection.pick_key, selection.pick_label, selection.odds_value]);
        }
    });
    return id;
}

app.get('/api/sport-own-manage/picked-cards', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        res.json({ success: true, data: await loadPickedCards() });
    } catch (error) {
        console.error('[SPORT OWN MATCH] Could not load picked cards:', error.message);
        res.status(500).json({ success: false, error: 'Could not load picked cards.' });
    }
});

app.post('/api/sport-own-manage/picked-cards', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        const id = await savePickedCard(null, req.body || {});
        io.emit('sport_multiple_cards_changed');
        res.json({ success: true, id, message: 'Multiple card saved and published.' });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
        console.error('[SPORT OWN MATCH] Could not save picked card:', error.message);
        res.status(500).json({ success: false, error: 'Could not save picked card.' });
    }
});

app.put('/api/sport-own-manage/picked-cards/:id', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        const id = await savePickedCard(req.params.id, req.body || {});
        io.emit('sport_multiple_cards_changed');
        res.json({ success: true, id, message: 'Multiple card updated and published.' });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
        console.error('[SPORT OWN MATCH] Could not update picked card:', error.message);
        res.status(500).json({ success: false, error: 'Could not update picked card.' });
    }
});

app.put('/api/sport-own-manage/picked-cards/:id/publish', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    const value = req.body && req.body.is_published;
    if (![true, false, 0, 1].includes(value)) {
        return res.status(400).json({ success: false, error: 'is_published must be true or false.' });
    }
    try {
        const result = await sportDbRun(`UPDATE sport_multiple_cards SET is_published = ?, updated_at = ?
            WHERE id = ?`, [value ? 1 : 0, new Date().toISOString(), req.params.id]);
        if (!result.changes) return res.status(404).json({ success: false, error: 'Multiple card not found.' });
        io.emit('sport_multiple_cards_changed');
        res.json({ success: true, is_published: value ? 1 : 0 });
    } catch (error) {
        console.error('[SPORT OWN MATCH] Could not change picked card publication:', error.message);
        res.status(500).json({ success: false, error: 'Could not change picked card publication.' });
    }
});

app.delete('/api/sport-own-manage/picked-cards/:id', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        const result = await sportDbRun('DELETE FROM sport_multiple_cards WHERE id = ?', [req.params.id]);
        if (!result.changes) return res.status(404).json({ success: false, error: 'Multiple card not found.' });
        io.emit('sport_multiple_cards_changed');
        res.json({ success: true });
    } catch (error) {
        console.error('[SPORT OWN MATCH] Could not delete picked card:', error.message);
        res.status(500).json({ success: false, error: 'Could not delete picked card.' });
    }
});

// GET /api/sport-own-manage/matches - List matches
app.get('/api/sport-own-manage/matches', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const sport = req.query.sport || '';
    const league = req.query.league || '';
    const status = req.query.status || '';
    const published = req.query.published || '';

    const where = ['1=1'];
    const params = [];
    if (sport) { where.push('m.sport = ?'); params.push(sport); }
    if (league) { where.push('m.league_code = ?'); params.push(league.toUpperCase()); }
    if (status) { where.push('m.status = ?'); params.push(status); }
    if (published !== '') { where.push('m.is_published = ?'); params.push(parseInt(published)); }

    const sql = `SELECT m.*, p.post_number, p.title AS post_title, p.is_published AS post_is_published,
                        (SELECT c.logo_url FROM sport_clubs c
                         WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.is_active = 1
                         ORDER BY c.updated_at DESC LIMIT 1) AS home_team_logo_url,
                        (SELECT c.logo_url FROM sport_clubs c
                         WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.is_active = 1
                         ORDER BY c.updated_at DESC LIMIT 1) AS away_team_logo_url,
                        (SELECT c.primary_color FROM sport_clubs c
                         WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.is_active = 1
                         ORDER BY c.updated_at DESC LIMIT 1) AS home_primary_color,
                        (SELECT c.secondary_color FROM sport_clubs c
                         WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.is_active = 1
                         ORDER BY c.updated_at DESC LIMIT 1) AS home_secondary_color,
                        (SELECT c.primary_color FROM sport_clubs c
                         WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.is_active = 1
                         ORDER BY c.updated_at DESC LIMIT 1) AS away_primary_color,
                        (SELECT c.secondary_color FROM sport_clubs c
                         WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.is_active = 1
                         ORDER BY c.updated_at DESC LIMIT 1) AS away_secondary_color
                 FROM sport_matches m
                 LEFT JOIN sport_match_posts p ON p.id = m.post_id
                 WHERE ${where.join(' AND ')}
                 ORDER BY m.kickoff ASC`;
    try {
        const rows = await dbAllWithRetry(sql, params);
        respond(res, { success: true, data: rows });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/sport-own-manage/matches/:id/finish', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    if (!SPORT_SETTLER_ROLES.has(admin.role)) {
        return res.status(403).json({ success: false, error: 'Your role cannot change match results.' });
    }
    if (typeof req.body.finished !== 'boolean') {
        return res.status(400).json({ success: false, error: 'finished must be true or false' });
    }
    const matchId = req.params.id;
    const now = new Date().toISOString();
    try {
        const match = await sportDbGet('SELECT id, status, is_published FROM sport_matches WHERE id = ?', [matchId]);
        if (!match) return res.status(404).json({ success: false, error: 'Match not found.' });
        if (match.status === 'done') {
            return res.status(409).json({ success: false, error: 'A done match cannot be reopened.' });
        }
        if (req.body.finished && !['scheduled', 'published', 'live', 'finished'].includes(match.status)) {
            return res.status(409).json({ success: false, error: 'This match cannot be marked finished from its current status.' });
        }
        if (!req.body.finished && match.status !== 'finished') {
            return res.status(409).json({ success: false, error: 'Only a finished match can be reopened.' });
        }
        const status = req.body.finished ? 'finished' : (Number(match.is_published) === 1 ? 'published' : 'scheduled');
        const updated = await sportDbRun(`UPDATE sport_matches SET status = ?, phase = ?, updated_at = ?
                                           WHERE id = ? AND status = ? AND status <> 'done'`,
            [status, req.body.finished ? 'ended' : 'pre', now, matchId, match.status]);
        if (!updated.changes) {
            return res.status(409).json({ success: false, error: 'Match status changed; refresh before trying again.' });
        }
        io.emit(req.body.finished ? 'sport_match_ended' : 'sport_match_published', {
            match: { id: matchId, status: status, is_published: Number(match.is_published) }
        });
        if (req.body.finished) {
            setTimeout(() => {
                autoFetchSportMatchResults(matchId).catch(error => {
                    console.error('[SPORT] Delayed free-result fetch failed:', matchId, error.message);
                });
            }, 10 * 1000);
        }
        res.json({ success: true, status: status });
    } catch (error) {
        console.error('[SPORT] Could not update match finish status:', error.message);
        res.status(500).json({ success: false, error: 'Could not update match finish status.' });
    }
});

app.get('/api/sport-own-manage/matches/:id/settlement', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    try {
        const match = await sportDbGet(`SELECT m.*,
            (SELECT c.logo_url FROM sport_clubs c WHERE UPPER(c.club_code)=UPPER(m.home_team_code) AND c.is_active=1 ORDER BY c.updated_at DESC LIMIT 1) AS home_team_logo_url,
            (SELECT c.logo_url FROM sport_clubs c WHERE UPPER(c.club_code)=UPPER(m.away_team_code) AND c.is_active=1 ORDER BY c.updated_at DESC LIMIT 1) AS away_team_logo_url,
            (SELECT c.primary_color FROM sport_clubs c WHERE UPPER(c.club_code)=UPPER(m.home_team_code) AND c.is_active=1 ORDER BY c.updated_at DESC LIMIT 1) AS home_primary_color,
            (SELECT c.secondary_color FROM sport_clubs c WHERE UPPER(c.club_code)=UPPER(m.home_team_code) AND c.is_active=1 ORDER BY c.updated_at DESC LIMIT 1) AS home_secondary_color,
            (SELECT c.primary_color FROM sport_clubs c WHERE UPPER(c.club_code)=UPPER(m.away_team_code) AND c.is_active=1 ORDER BY c.updated_at DESC LIMIT 1) AS away_primary_color,
            (SELECT c.secondary_color FROM sport_clubs c WHERE UPPER(c.club_code)=UPPER(m.away_team_code) AND c.is_active=1 ORDER BY c.updated_at DESC LIMIT 1) AS away_secondary_color
            FROM sport_matches m WHERE m.id = ?`, [req.params.id]);
        if (res.headersSent) return;
        if (!match) return res.status(404).json({ success: false, error: 'Match not found.' });
        const odds = await sportDbAll(`SELECT market_key, pick_key, pick_label, odds_value
                                       FROM sport_odds WHERE match_id = ?
                                       ORDER BY market_key, pick_key`, [req.params.id]);
        const results = await sportDbAll(`SELECT market_key, pick_key, pick_label, settled_by, settled_at
                                           FROM sport_match_market_results WHERE match_id = ?`,
            [req.params.id]);
        if (res.headersSent) return;
        res.json({ success: true, data: { match: match, odds: odds, results: results } });
    } catch (error) {
        if (res.headersSent) return;
        console.error('[SPORT] Could not load match settlement:', error.message);
        res.status(500).json({ success: false, error: 'Could not load match markets and results.' });
    }
});

async function applySportMatchResults(tx, matchId, outcomes, settledBy, now, withoutLegalConfirmed = false, manualResult = false) {
    const match = await tx.get(
        'SELECT id, status, kickoff, home_team_name, away_team_name, league_code, metadata FROM sport_matches WHERE id = ? FOR UPDATE',
        [matchId]
    );
    if (!match) {
        const error = new Error('Match not found.');
        error.statusCode = 404;
        throw error;
    }
    if (match.status !== 'finished') {
        const error = new Error('Mark the match finished before recording its results.');
        error.statusCode = 409;
        throw error;
    }
    const onlineResult = withoutLegalConfirmed ? null : await fetchEspnFinishedResult(match);
    if (onlineResult && onlineResult.highConfidence) {
        const oddsForVerification = await tx.all(
            `SELECT market_key, pick_key, pick_label
             FROM sport_odds WHERE match_id = ? ORDER BY market_key, pick_key`,
            [matchId]
        );
        const officialOutcomes = sportResultMapping.deriveMarketOutcomes(match, oddsForVerification, {
            home: onlineResult.home_score,
            away: onlineResult.away_score
        });
        if (officialOutcomes) {
            const officialByMarket = new Map(officialOutcomes.map(outcome =>
                [String(outcome.market_key), String(outcome.pick_key)]
            ));
            const conflictingOutcome = outcomes.find(outcome =>
                officialByMarket.has(String(outcome.market_key)) &&
                String(officialByMarket.get(String(outcome.market_key))) !== String(outcome.pick_key)
            );
            if (conflictingOutcome) {
                const error = new Error(
                    `Result does not match official result for this date/time: ` +
                    `${match.home_team_name} ${onlineResult.home_score} - ${onlineResult.away_score} ${match.away_team_name}`
                );
                error.statusCode = 409;
                throw error;
            }
        }
    }
    const odds = await tx.all(`SELECT market_key, pick_key, pick_label
                               FROM sport_odds WHERE match_id = ?
                               ORDER BY market_key, pick_key`, [matchId]);
    const markets = new Map();
    odds.forEach(odd => {
        if (!markets.has(odd.market_key)) markets.set(odd.market_key, new Set());
        markets.get(odd.market_key).add(String(odd.pick_key));
    });
    if (!markets.size) {
        const error = new Error('This match has no active odds markets to settle.');
        error.statusCode = 400;
        throw error;
    }
    const outcomesByMarket = new Map();
    for (const outcome of outcomes) {
        const marketKey = outcome && String(outcome.market_key);
        const pickKey = outcome && String(outcome.pick_key);
        if (!outcome || !markets.has(marketKey) ||
            (pickKey !== '__no_winning_outcome__' && !markets.get(marketKey).has(pickKey)) ||
            outcomesByMarket.has(marketKey)) {
            const error = new Error('One or more selected market outcomes are invalid.');
            error.statusCode = 400;
            throw error;
        }
        outcomesByMarket.set(marketKey, pickKey);
    }
    if (outcomesByMarket.size !== markets.size) {
        const error = new Error('Select one winning outcome for every active market.');
        error.statusCode = 400;
        throw error;
    }

    for (const [marketKey, pickKey] of outcomesByMarket) {
        const pickedOutcome = odds.find(odd =>
            odd.market_key === marketKey && String(odd.pick_key) === pickKey);
        await tx.run(`INSERT INTO sport_match_market_results
                      (match_id, market_key, pick_key, pick_label, settled_by, settled_at)
                      VALUES (?, ?, ?, ?, ?, ?)
                      ON CONFLICT (match_id, market_key) DO UPDATE SET
                          pick_key = EXCLUDED.pick_key, pick_label = EXCLUDED.pick_label,
                          settled_by = EXCLUDED.settled_by, settled_at = EXCLUDED.settled_at`,
            [matchId, marketKey, pickKey,
                pickedOutcome ? pickedOutcome.pick_label : 'No listed outcome won', settledBy, now]);
        await tx.run(`UPDATE sport_prediction_selections
                      SET result_pick_key = ?, status = CASE WHEN pick_key = ? THEN 'won' ELSE 'lost' END
                      WHERE match_id = ? AND market_key = ?`,
            [pickKey, pickKey, matchId, marketKey]);
    }

    const affectedSlips = await tx.all(`SELECT DISTINCT p.id, p.user_id, p.username, p.stake,
                                                p.potential_win, p.cashout_paid, p.status
                                        FROM sport_prediction_slips p
                                        JOIN sport_prediction_selections s ON s.slip_id = p.id
                                        WHERE s.match_id = ? AND p.status = 'open'`, [matchId]);
    let wonSlips = 0;
    let lostSlips = 0;
    for (const slip of affectedSlips) {
        const legs = await tx.all('SELECT status FROM sport_prediction_selections WHERE slip_id = ?', [slip.id]);
        if (legs.some(leg => leg.status === 'lost')) {
            await tx.run(`UPDATE sport_prediction_slips SET status = 'lost', settled_at = ?
                          WHERE id = ? AND status = 'open'`, [now, slip.id]);
            const cashbackSettings = await getCashbackSettings();
            if (cashbackSettings && cashbackSettings.enabled) {
                await applyCashback(tx, slip, legs, cashbackSettings, settledBy, now);
            } else {
                await tx.run('UPDATE sport_prediction_slips SET cashback = 0, cashback_tier = NULL, cashback_lose_count = 0 WHERE id = ?', [slip.id]);
            }
            const settledSlip = await tx.get(
                'SELECT id, user_id, stake, payout, cashback, cashout_paid, status, settled_at FROM sport_prediction_slips WHERE id = ?',
                [slip.id]
            );
            await agentChildStore.creditSportProfit(tx, settledSlip);
            lostSlips++;
            continue;
        }
        if (!legs.length || legs.some(leg => leg.status !== 'won')) continue;
        const payout = Number(slip.potential_win);
        const balanceBeforeRow = await tx.get('SELECT balance FROM users WHERE id = ?', [slip.user_id]);
        if (!balanceBeforeRow) throw new Error('A booked player account could not be found.');
        const balanceBefore = Number(balanceBeforeRow.balance) || 0;
        const credit = await tx.run('UPDATE users SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [payout, slip.user_id]);
        if (!credit.changes) throw new Error('Could not credit a winning accumulator.');
        const balanceAfterRow = await tx.get('SELECT balance FROM users WHERE id = ?', [slip.user_id]);
        await tx.run(`INSERT INTO transactions
                      (user_id, username, transaction_type, amount, method, reference,
                       balance_before, balance_after, status, created_at)
                      VALUES (?, ?, 'sport_winnings', ?, 'wallet', ?, ?, ?, 'completed', ?)`,
            [slip.user_id, slip.username, payout, slip.id, balanceBefore,
                Number(balanceAfterRow.balance), now]);
        await tx.run(`UPDATE sport_prediction_slips SET status = 'won',
                      payout = COALESCE(cashout_paid, 0) + ?, settled_at = ?
                      WHERE id = ? AND status = 'open'`, [payout, now, slip.id]);
        const settledSlip = await tx.get(
            'SELECT id, user_id, stake, payout, cashback, cashout_paid, status, settled_at FROM sport_prediction_slips WHERE id = ?',
            [slip.id]
        );
        await agentChildStore.creditSportProfit(tx, settledSlip);
        wonSlips++;
    }

    let metadata = {};
    try { metadata = JSON.parse(match.metadata || '{}'); } catch (error) { metadata = {}; }
    if (manualResult) {
        metadata.manual_result_set = true;
        metadata.manual_result_set_by = settledBy;
        metadata.manual_result_set_at = now;
    }
    const updated = await tx.run(`UPDATE sport_matches SET status = 'done', phase = 'ended',
                                  settled_at = ?, metadata = ?, updated_at = ? WHERE id = ? AND status = 'finished'`,
        [now, JSON.stringify(metadata), now, matchId]);
    if (!updated.changes) throw new Error('Match status changed while results were being saved.');
    return { won_slips: wonSlips, lost_slips: lostSlips };
}

async function calculateWithoutLegalRisk(matchId, outcomes) {
    const marketOutcomes = new Map(
        (Array.isArray(outcomes) ? outcomes : [])
            .filter(outcome => outcome && outcome.market_key)
            .map(outcome => [String(outcome.market_key), String(outcome.pick_key)])
    );
    const slips = await sportDbAll(`
        SELECT DISTINCT p.id, p.user_id, p.username, p.stake, p.potential_win
        FROM sport_prediction_slips p
        JOIN sport_prediction_selections s ON s.slip_id = p.id
        WHERE s.match_id = ? AND p.status = 'open'
    `, [matchId]);

    let winnerCount = 0;
    let loserCount = 0;
    let winnerAmount = 0;
    let loserAmount = 0;
    for (const slip of slips) {
        const selections = await sportDbAll(`
            SELECT market_key, pick_key
            FROM sport_prediction_selections
            WHERE slip_id = ? AND match_id = ?
        `, [slip.id, matchId]);
        const lost = selections.some(selection => {
            const selectedOutcome = marketOutcomes.get(String(selection.market_key));
            return selectedOutcome && String(selectedOutcome) !== '__no_winning_outcome__'
                ? String(selectedOutcome) !== String(selection.pick_key)
                : true;
        });
        if (lost) {
            loserCount += 1;
            loserAmount += Number(slip.stake) || 0;
        } else if (selections.length) {
            winnerCount += 1;
            winnerAmount += Number(slip.potential_win) || 0;
        }
    }
    return {
        booked_players: slips.length,
        winner_count: winnerCount,
        loser_count: loserCount,
        winner_amount: Math.round(winnerAmount * 100) / 100,
        loser_amount: Math.round(loserAmount * 100) / 100,
        risk_level: 'DANGEROUS'
    };
}

app.post('/api/sport-own-manage/matches/:id/without-legal/risk', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    try {
        const risk = await calculateWithoutLegalRisk(req.params.id, req.body.outcomes);
        return respond(res, { success: true, data: risk });
    } catch (error) {
        console.error('[SPORT] Could not calculate Without Legal risk:', error.message);
        return respond(res, { success: false, error: 'Could not calculate the match risk.' }, 500);
    }
});

app.post('/api/sport-own-manage/matches/:id/without-legal/confirm', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    if (!['superroot', 'admin'].includes(String(admin.role || '').toLowerCase())) {
        return respond(res, { success: false, error: 'Only Root Admin or Superroot can confirm Without Legal settlement.' }, 403);
    }
    const signature = String(req.body.signature || '');
    const outcomes = req.body.outcomes;
    if (!/^data:image\/(?:png|jpeg);base64,/i.test(signature) ||
        signature.length < 100 ||
        !Array.isArray(outcomes) || !outcomes.length) {
        return respond(res, { success: false, error: 'A signature and complete market outcomes are required.' }, 400);
    }
    try {
        const match = await sportDbGet(
            'SELECT id, home_team_name, away_team_name, kickoff, league_name, league_code FROM sport_matches WHERE id = ?',
            [req.params.id]
        );
        if (!match) return respond(res, { success: false, error: 'Match not found.' }, 404);
        const risk = await calculateWithoutLegalRisk(req.params.id, outcomes);
        const confirmedAt = new Date().toISOString();
        const detailedOutcomes = [];
        for (const outcome of outcomes) {
            const odd = await sportDbGet(
                `SELECT market_key, pick_key, pick_label
                 FROM sport_odds
                 WHERE match_id = ? AND market_key = ? AND pick_key = ?
                 LIMIT 1`,
                [match.id, outcome.market_key, outcome.pick_key]
            );
            detailedOutcomes.push({
                market_key: outcome.market_key,
                market_label: outcome.market_key,
                pick_key: outcome.pick_key,
                pick_label: odd ? odd.pick_label : (
                    outcome.pick_key === '__no_winning_outcome__'
                        ? 'No listed outcome won'
                        : outcome.pick_key
                )
            });
        }
        const result = await sportDbRun(`
            INSERT INTO sport_without_legal_records
                (match_id, match_home, match_away, match_league, kickoff, root_username, confirmed_at,
                 signature_data, outcomes_json, booked_players, winner_count, loser_count,
                 winner_amount, loser_amount, risk_level)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id
        `, [
            match.id, match.home_team_name || 'Home', match.away_team_name || 'Away',
            match.league_name || match.league_code || 'League',
            match.kickoff || '', admin.username || admin.role, confirmedAt,
            signature, JSON.stringify(detailedOutcomes), risk.booked_players, risk.winner_count,
            risk.loser_count, risk.winner_amount, risk.loser_amount, risk.risk_level
        ]);
        return respond(res, {
            success: true,
            data: {
                id: result.id,
                match_id: match.id,
                root_username: admin.username || admin.role,
                confirmed_at: confirmedAt,
                signature,
                ...risk
            }
        });
    } catch (error) {
        console.error('[SPORT] Could not confirm Without Legal settlement:', error.message);
        return respond(res, { success: false, error: 'Could not record the Without Legal confirmation.' }, 500);
    }
});

app.get('/api/sport-own-manage/without-legal', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    try {
        const records = await sportDbAll(`
            SELECT * FROM sport_without_legal_records
            ORDER BY confirmed_at DESC, id DESC
            LIMIT 500
        `, []);
        return respond(res, { success: true, data: records });
    } catch (error) {
        console.error('[SPORT] Could not load Without Legal records:', error.message);
        return respond(res, { success: false, error: 'Could not load Without Legal reports.' }, 500);
    }
});

app.post('/api/sport-own-manage/matches/:id/results', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    if (!SPORT_SETTLER_ROLES.has(admin.role)) {
        return res.status(403).json({ success: false, error: 'Your role cannot settle match results.' });
    }
    const outcomes = req.body.outcomes;
    if (!Array.isArray(outcomes)) {
        return res.status(400).json({ success: false, error: 'Select a winning outcome for every market.' });
    }
    const matchId = req.params.id;
    const now = new Date().toISOString();
    try {
        const requestSetting = await sportDbGet(
            "SELECT setting_value FROM sport_own_match_settings WHERE setting_key = 'sport_manual_result_request'",
            []
        );
        const permissionSetting = await sportDbGet(
            "SELECT setting_value FROM sport_own_match_settings WHERE setting_key = 'sport_manual_result_permission'",
            []
        );
        if (String(permissionSetting?.setting_value || '0') !== '1') {
            return res.status(403).json({ success: false, error: 'Manual result setting is disabled. Enable it in Sport Settings.' });
        }
        if (String(requestSetting?.setting_value || '0') === '1' && req.body.approved_request_id) {
            const approved = await sportDbGet(
                "SELECT id, match_id, outcomes_json FROM sport_manual_result_requests WHERE id = ? AND match_id = ? AND status = 'approved'",
                [String(req.body.approved_request_id), matchId]
            );
            if (!approved) {
                return res.status(409).json({ success: false, error: 'This manual result request is not approved.' });
            }
            let requestedOutcomes = [];
            try { requestedOutcomes = JSON.parse(approved.outcomes_json || '[]'); } catch (error) { requestedOutcomes = []; }
            const normalizeOutcomes = values => (Array.isArray(values) ? values : [])
                .map(outcome => `${outcome.market_key}|${outcome.pick_key}`)
                .sort();
            if (JSON.stringify(normalizeOutcomes(requestedOutcomes)) !== JSON.stringify(normalizeOutcomes(outcomes))) {
                return res.status(409).json({ success: false, error: 'The submitted outcomes do not match the approved request.' });
            }
        } else if (String(requestSetting?.setting_value || '0') === '1') {
            return res.status(409).json({
                success: false,
                error: 'Manual result approval is enabled. Submit a result request first.',
                requires_request: true
            });
        }
        const withoutLegalConfirmed = req.body.without_legal_confirmed === true;
        if (withoutLegalConfirmed) {
            const confirmation = await sportDbGet(
                `SELECT id FROM sport_without_legal_records
                 WHERE match_id = ? AND root_username = ?
                 ORDER BY confirmed_at DESC LIMIT 1`,
                [matchId, admin.username]
            );
            if (!confirmation) {
                return res.status(403).json({
                    success: false,
                    error: 'Root account confirmation and signature are required for Without Legal settlement.'
                });
            }
        }
        const summary = await withSportTransaction(tx =>
            applySportMatchResults(tx, matchId, outcomes, admin.username, now, withoutLegalConfirmed, true));
        io.emit('sport_match_settled', { match: { id: matchId, status: 'done' } });
        if (res.headersSent) return;
        res.json({ success: true, status: 'done', data: summary });
    } catch (error) {
        if (res.headersSent) return;
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, error: error.message });
        console.error('[SPORT] Could not record match results:', error.message);
        res.status(500).json({ success: false, error: 'Could not record match results and settle booked slips.' });
    }
});

app.get('/api/sport-own-manage/manual-result/settings', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    try {
        const rows = await sportDbAll(
            'SELECT setting_key, setting_value FROM sport_own_match_settings WHERE setting_key IN (?, ?)',
            ['sport_manual_result_permission', 'sport_manual_result_request']
        );
        const settings = Object.fromEntries(rows.map(row => [row.setting_key, row.setting_value]));
        const requests = await sportDbAll(
            'SELECT id, match_id, requested_by, requested_by_role, outcomes_json, status, requested_at, reviewed_at, reviewed_by, review_note FROM sport_manual_result_requests ORDER BY requested_at DESC LIMIT 200',
            []
        );
        respond(res, { success: true, data: {
            manual_result_permission: settings.sport_manual_result_permission === '1',
            manual_result_request: settings.sport_manual_result_request === '1',
            requests
        } });
    } catch (error) {
        respond(res, { success: false, error: 'Could not load manual result settings.' }, 500);
    }
});

app.put('/api/sport-own-manage/manual-result/settings', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    if (!['superroot', 'admin'].includes(String(admin.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, error: 'Only authorized administrators can change manual result settings.' });
    }
    await withSportTransaction(async tx => {
        await tx.run(`INSERT INTO sport_own_match_settings (setting_key, setting_value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = EXCLUDED.updated_at`,
            ['sport_manual_result_permission', req.body.manual_result_permission === true ? '1' : '0', new Date().toISOString()]);
        await tx.run(`INSERT INTO sport_own_match_settings (setting_key, setting_value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = EXCLUDED.updated_at`,
            ['sport_manual_result_request', req.body.manual_result_request === true ? '1' : '0', new Date().toISOString()]);
    });
    respond(res, { success: true });
});

app.post('/api/sport-own-manage/matches/:id/manual-result-request', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    const outcomes = req.body.outcomes;
    if (!Array.isArray(outcomes) || !outcomes.length) {
        return res.status(400).json({ success: false, error: 'Select match outcomes before requesting approval.' });
    }
    const requestId = 'result_req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
    await sportDbRun(
        `INSERT INTO sport_manual_result_requests
         (id, match_id, requested_by, requested_by_role, outcomes_json, status, requested_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        [requestId, req.params.id, admin.username || admin.role, admin.role, JSON.stringify(outcomes), new Date().toISOString()]
    );
    respond(res, { success: true, data: { id: requestId, status: 'pending' } });
});

app.post('/api/sport-own-manage/manual-result-requests/:id/review', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    if (!['superroot', 'admin'].includes(String(admin.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, error: 'Only authorized administrators can review manual result requests.' });
    }
    const status = req.body.status === 'approved' ? 'approved' : req.body.status === 'rejected' ? 'rejected' : '';
    if (!status) return res.status(400).json({ success: false, error: 'Choose approved or rejected.' });
    const result = await sportDbRun(
        `UPDATE sport_manual_result_requests SET status = ?, reviewed_at = ?, reviewed_by = ?, review_note = ?
         WHERE id = ? AND status = 'pending'`,
        [status, new Date().toISOString(), admin.username || admin.role, String(req.body.note || '').slice(0, 500), req.params.id]
    );
    if (!result.changes) return res.status(409).json({ success: false, error: 'Request was already reviewed.' });
    respond(res, { success: true });
});

app.get('/api/sport-own-manage/bookings', async (req, res) => {
    const admin = await requireAuth(req, res);
    if (!admin) return;
    try {
        const slips = await sportDbAll(`SELECT * FROM sport_prediction_slips ORDER BY created_at DESC LIMIT 500`);
        const selections = slips.length ? await sportDbAll(`SELECT s.*, m.home_team_name, m.away_team_name,
                                                                    m.league_name, m.kickoff, m.status AS match_status,
                                                                    m.phase AS match_phase, m.home_score, m.away_score,
                                                                    r.pick_key AS result_pick_key,
                                                                    r.pick_label AS result_pick_label
                                                             FROM sport_prediction_selections s
                                                             JOIN sport_matches m ON m.id = s.match_id
                                                             LEFT JOIN sport_match_market_results r
                                                               ON r.match_id = s.match_id AND r.market_key = s.market_key
                                                             WHERE s.slip_id IN (${slips.map(() => '?').join(',')})
                                                             ORDER BY s.id`, slips.map(slip => slip.id)) : [];
        const selectionsBySlip = new Map();
        selections.forEach(selection => {
            if (!selectionsBySlip.has(selection.slip_id)) selectionsBySlip.set(selection.slip_id, []);
            selectionsBySlip.get(selection.slip_id).push(selection);
        });
        if (res.headersSent) return;
        res.json({
            success: true,
            data: slips.map(slip => ({ ...slip, selections: selectionsBySlip.get(slip.id) || [] }))
        });
    } catch (error) {
        if (res.headersSent) return;
        console.error('[SPORT] Could not load booked slips for dashboard:', error.message);
        res.status(500).json({ success: false, error: 'Could not load booked player slips.' });
    }
});

app.post('/api/sport-own-manage/matches/:id/publish', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const value = req.body.is_published;
    if (value !== true && value !== false && value !== 0 && value !== 1) {
        return res.status(400).json({ success: false, error: 'is_published must be true or false' });
    }
    const isPublished = value ? 1 : 0;
    const now = new Date().toISOString();
    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        const matchResult = await client.query(
            'SELECT post_id, status FROM sport_matches WHERE id = $1 FOR UPDATE',
            [req.params.id]
        );
        const match = matchResult.rows[0];
        if (!match) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(404).json({ success: false, error: 'Match not found' });
        }
        if (['finished', 'done'].includes(match.status)) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(409).json({ success: false, error: 'Finished matches cannot be published or unpublished.' });
        }

        const status = isPublished ? 'published' : (match.status === 'published' ? 'scheduled' : match.status);
        const update = await client.query(`UPDATE sport_matches SET is_published = $1, published_at = $2, status = $3, updated_at = $4
               WHERE id = $5 AND status NOT IN ('finished', 'done')`,
        [isPublished, isPublished ? now : null, status, now, req.params.id]);
        if (!update.rowCount) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(409).json({ success: false, error: 'Match status changed and cannot be published.' });
        }
        await client.query('UPDATE sport_odds SET is_active = $1, updated_at = $2 WHERE match_id = $3',
            [isPublished, now, req.params.id]);
        if (match.post_id) {
            await client.query(`UPDATE sport_match_posts SET is_published = CASE WHEN EXISTS (
                    SELECT 1 FROM sport_matches WHERE post_id = $1 AND is_published = 0
                ) THEN 0 ELSE 1 END, updated_at = $2 WHERE id = $3`,
            [match.post_id, now, match.post_id]);
        }
        await client.query('COMMIT');
        io.emit(isPublished ? 'sport_match_published' : 'sport_match_unpublished', {
            match: { id: req.params.id, is_published: isPublished, status }
        });
        respond(res, {
            success: true,
            id: req.params.id,
            is_published: isPublished,
            message: isPublished ? 'Match published' : 'Match unpublished'
        });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

// POST /api/sport-own-manage/odds - Create or update odds
app.post('/api/sport-own-manage/odds', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id, match_id, market_key, pick_key, pick_label, odds_value, is_active } = req.body;
    const parsedOdds = odds_value === undefined ? NaN : Number(odds_value);
    if (!match_id || !market_key || !pick_key || !pick_label) {
        return res.status(400).json({ success: false, error: 'Match, market, and selection details are required' });
    }
    if (!Number.isFinite(parsedOdds) || parsedOdds < 1.01) {
        return res.status(400).json({ success: false, error: 'Odds must be a number of at least 1.01' });
    }
    const oddId = id || 'odd_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    const now = new Date().toISOString();

    try {
        const result = await dbRunWithRetry(
            `INSERT INTO sport_odds
                (id, match_id, market_key, pick_key, pick_label, odds_value, is_active, created_at, updated_at)
            SELECT ?::text, m.id, ?::text, ?::text, ?::text, ?::double precision, ?::integer, ?::text, ?::text
            FROM sport_matches m WHERE m.id = ? AND m.status NOT IN ('finished', 'done')`,
            [oddId, market_key, pick_key, pick_label, parsedOdds, is_active ? 1 : 0, now, now, match_id]
        );

        if (!result.changes) return res.status(409).json({ success: false, error: 'Match not found or its markets are locked.' });
        respond(res, { success: true, id: oddId, message: 'Odd saved' });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/sport-own-manage/odds - List odds
app.get('/api/sport-own-manage/odds', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const matchId = req.query.match_id || '';
    const marketKey = req.query.market_key || '';

    const where = ['1=1'];
    const params = [];
    if (matchId) { where.push('match_id = ?'); params.push(matchId); }
    if (marketKey) { where.push('market_key = ?'); params.push(marketKey); }

    const sql = `SELECT * FROM sport_odds WHERE ${where.join(' AND ')} ORDER BY market_key, pick_key`;
    try {
        const rows = await dbAllWithRetry(sql, params);
        respond(res, { success: true, data: rows });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/sport-own-manage/publish - Publish matches
app.post('/api/sport-own-manage/publish', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { match_ids, include_odds, published_at } = req.body;
    if (!match_ids || !Array.isArray(match_ids) || match_ids.length === 0) {
        return res.status(400).json({ success: false, error: 'match_ids required' });
    }

    const placeholders = match_ids.map(() => '?').join(',');
    const now = new Date().toISOString();
    const pubAt = published_at || now;

    try {
        const result = await dbTransaction(async (tx) => {
            const matchResult = await tx.run(
                `UPDATE sport_matches SET is_published = 1, published_at = ?, status = 'published', updated_at = ?
                WHERE id IN (${placeholders}) AND status NOT IN ('finished', 'done')`,
                [pubAt, now, ...match_ids]
            );
            const published = matchResult.changes;

            await tx.run(
                `UPDATE sport_match_posts
                SET is_published = CASE WHEN EXISTS (
                    SELECT 1 FROM sport_matches
                    WHERE post_id = sport_match_posts.id AND is_published = 0
                ) THEN 0 ELSE 1 END, updated_at = ?
                WHERE id IN (SELECT post_id FROM sport_matches WHERE id IN (${placeholders}))`,
                [now, ...match_ids]
            );

            if (include_odds) {
                await tx.run(
                    `UPDATE sport_odds SET is_active = 1, updated_at = ?
                    WHERE match_id IN (${placeholders})
                      AND match_id IN (SELECT id FROM sport_matches WHERE status NOT IN ('finished', 'done'))`,
                    [now, ...match_ids]
                );
            }

            return published;
        });

        respond(res, { success: true, published: result, message: `Published ${result} match(es) to main page` });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

// PUT /api/sport-own-manage/matches/:id - Update match
app.put('/api/sport-own-manage/matches/:id', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id } = req.params;
    const { post_id, external_id, sport, league_code, league_name, home_team_code, home_team_name, away_team_code, away_team_name, kickoff, status, phase, home_score, away_score, is_published, published_at, metadata, live_betting_enabled,
        cashout_override, cashout_margin_override, cashout_no_goal_cap_override } = req.body;
    const hasCashoutOverride = Object.prototype.hasOwnProperty.call(req.body, 'cashout_override');
    const hasCashoutMarginOverride = Object.prototype.hasOwnProperty.call(req.body, 'cashout_margin_override');
    const hasCashoutNoGoalCapOverride = Object.prototype.hasOwnProperty.call(req.body, 'cashout_no_goal_cap_override');
    const liveBettingFlag = parseLiveBettingFlag(live_betting_enabled);
    if (Number.isNaN(liveBettingFlag)) {
        return res.status(400).json({ success: false, error: 'live_betting_enabled must be true or false.' });
    }
    const normalizedCashoutOverride = ['inherit', 'on', 'off'].includes(String(cashout_override || '').toLowerCase())
        ? String(cashout_override).toLowerCase()
        : 'inherit';
    const marginOverride = cashout_margin_override === '' || cashout_margin_override == null ? null : Number(cashout_margin_override);
    const noGoalCapOverride = cashout_no_goal_cap_override === '' || cashout_no_goal_cap_override == null ? null : Number(cashout_no_goal_cap_override);
    if ((marginOverride !== null && (!Number.isFinite(marginOverride) || marginOverride < 0 || marginOverride > 50)) ||
        (noGoalCapOverride !== null && (!Number.isFinite(noGoalCapOverride) || noGoalCapOverride < 1 || noGoalCapOverride > 100))) {
        return res.status(400).json({ success: false, error: 'Invalid Cash Out match overrides.' });
    }
    if (['finished', 'done'].includes(String(status || '').toLowerCase())) {
        return res.status(400).json({ success: false, error: 'Use the match lifecycle actions to finish or settle a match.' });
    }
    const now = new Date().toISOString();

    const parseScore = value => {
        if (value === undefined || value === null || value === '') return null;
        const score = Number(value);
        return Number.isInteger(score) && score >= 0 ? score : NaN;
    };
    const homeScore = parseScore(home_score);
    const awayScore = parseScore(away_score);
    if (Number.isNaN(homeScore) || Number.isNaN(awayScore)) {
        return res.status(400).json({ success: false, error: 'Scores must be whole numbers zero or greater' });
    }

    try {
        const match = await dbGetWithRetry('SELECT status, phase, live_betting_enabled FROM sport_matches WHERE id = ?', [id]);
        if (!match) return res.status(404).json({ success: false, error: 'Match not found' });
        if (['finished', 'done'].includes(match.status)) {
            return res.status(409).json({ success: false, error: 'Finished matches cannot be edited.' });
        }

        const result = await dbRunWithRetry(
            `UPDATE sport_matches SET post_id=COALESCE(?, post_id), external_id=?, sport=?, league_code=?, league_name=?, home_team_code=?, home_team_name=?, away_team_code=?, away_team_name=?, kickoff=?, status=?, phase=?, home_score=?, away_score=?, is_published=?, published_at=?, metadata=?,
                cashout_override=CASE WHEN ?::boolean THEN ? ELSE cashout_override END,
                cashout_margin_override=CASE WHEN ?::boolean THEN ? ELSE cashout_margin_override END,
                cashout_no_goal_cap_override=CASE WHEN ?::boolean THEN ? ELSE cashout_no_goal_cap_override END,
                live_betting_enabled=COALESCE(?::integer, live_betting_enabled), updated_at=?
             WHERE id=? AND status NOT IN ('finished', 'done')`,
            [post_id && post_id !== '__new__' ? post_id : null, external_id || null, sport || 'football', (league_code || '').toUpperCase(), league_name || '', (home_team_code || '').toUpperCase(), home_team_name || '', (away_team_code || '').toUpperCase(), away_team_name || '', kickoff || null, status || 'scheduled', phase || 'pre', homeScore, awayScore, is_published ? 1 : 0, published_at || null, metadata || null,
                hasCashoutOverride, normalizedCashoutOverride,
                hasCashoutMarginOverride, marginOverride,
                hasCashoutNoGoalCapOverride, noGoalCapOverride,
                liveBettingFlag, now, id]
        );

        if (!result.changes) return res.status(409).json({ success: false, error: 'Match status changed and cannot be edited.' });
        const nextStatus = status || 'scheduled';
        const nextPhase = phase || 'pre';
        const liveBettingChanged = liveBettingFlag !== null &&
            Number(match.live_betting_enabled) !== liveBettingFlag;
        if ((match.status === 'live' || match.phase === 'live') !==
            (nextStatus === 'live' || nextPhase === 'live') || liveBettingChanged) {
            io.emit('sport_match_updated', {
                match: {
                    id,
                    status: nextStatus,
                    phase: nextPhase,
                    live_betting_enabled: liveBettingFlag === null
                        ? Number(match.live_betting_enabled)
                        : liveBettingFlag
                }
            });
        }
        respond(res, { success: true, id, message: 'Match updated' });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

// DELETE /api/sport-own-manage/matches - Delete match
app.delete('/api/sport-own-manage/matches', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Match ID required' });

    try {
        const result = await dbTransaction(async (tx) => {
            const match = await tx.get('SELECT status FROM sport_matches WHERE id = ?', [id]);
            if (!match) {
                const error = new Error('Match not found');
                error.statusCode = 404;
                throw error;
            }
            const isFinished = ['finished', 'done'].includes(match.status);
            const dependency = await tx.get(`SELECT
                (SELECT COUNT(*) FROM sport_prediction_selections WHERE match_id = ?) +
                (SELECT COUNT(*) FROM sport_match_market_results WHERE match_id = ?) AS count`,
                [id, id]
            );
            if (Number(dependency && dependency.count) > 0) {
                const error = new Error('This match has betting or result history and cannot be deleted.');
                error.statusCode = 409;
                throw error;
            }
            await tx.run('DELETE FROM sport_odds WHERE match_id = ?', [id]);
            const deleted = await tx.run(isFinished
                ? `DELETE FROM sport_matches WHERE id = ? AND status IN ('finished', 'done')`
                : `DELETE FROM sport_matches WHERE id = ? AND status NOT IN ('finished', 'done')`, [id]);
            if (!deleted.changes) {
                const error = new Error('Match status changed before it could be deleted.');
                error.statusCode = 409;
                throw error;
            }
            return deleted;
        });

        respond(res, { success: true, deleted: result.changes });
    } catch (err) {
        return res.status(err.statusCode || 500).json({ success: false, error: err.message });
    }
});

// PUT /api/sport-own-manage/odds/:id - Update odds
app.put('/api/sport-own-manage/odds/:id', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id } = req.params;
    const { odds_value, is_active, pick_label, pick_key, market_key } = req.body;
    const parsedOdds = odds_value === undefined ? null : Number(odds_value);
    if (parsedOdds !== null && (!Number.isFinite(parsedOdds) || parsedOdds < 1.01)) {
        return res.status(400).json({ success: false, error: 'Odds must be a number of at least 1.01' });
    }
    const activeValue = is_active === undefined ? null : (is_active ? 1 : 0);
    const now = new Date().toISOString();

    try {
        const match = await dbGetWithRetry(
            `SELECT m.id AS match_id, m.status FROM sport_odds o
            JOIN sport_matches m ON m.id = o.match_id WHERE o.id = ?`, [id]
        );
        if (!match) return res.status(404).json({ success: false, error: 'Market selection not found' });
        if (['finished', 'done'].includes(match.status)) {
            return res.status(409).json({ success: false, error: 'Markets for finished matches cannot be changed.' });
        }

        const result = await dbRunWithRetry(
            `UPDATE sport_odds
                SET odds_value = COALESCE(?::double precision, odds_value),
                    is_active = COALESCE(?::integer, is_active),
                    pick_label = COALESCE(?::text, pick_label),
                    pick_key = COALESCE(?::text, pick_key),
                    market_key = COALESCE(?::text, market_key),
                    previous_odds_value = CASE WHEN ?::double precision IS NOT NULL AND ?::double precision <> odds_value THEN odds_value ELSE previous_odds_value END,
                    is_auto_adjusted = CASE WHEN ?::double precision IS NOT NULL THEN -1 ELSE is_auto_adjusted END,
                    updated_at = ?
                WHERE id = ? AND match_id IN (
                    SELECT id FROM sport_matches WHERE status NOT IN ('finished', 'done')
                )`,
            [parsedOdds, activeValue, pick_label || null, pick_key || null, market_key || null,
                parsedOdds, parsedOdds, parsedOdds, now, id]
        );

        if (!result.changes) return res.status(409).json({ success: false, error: 'Match status changed and its markets are locked.' });
        liveOddsBaseCache.delete(String(match.match_id));
        respond(res, { success: true, id, message: 'Odd updated' });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

// DELETE /api/sport-own-manage/odds - Delete odds
app.delete('/api/sport-own-manage/odds', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'Odd ID required' });

    try {
        const match = await dbGetWithRetry(
            `SELECT m.status FROM sport_odds o
            JOIN sport_matches m ON m.id = o.match_id WHERE o.id = ?`, [id]
        );
        if (!match) return res.status(404).json({ success: false, error: 'Market selection not found' });
        if (['finished', 'done'].includes(match.status)) {
            return res.status(409).json({ success: false, error: 'Markets for finished matches cannot be changed.' });
        }

        const result = await dbRunWithRetry(
            `DELETE FROM sport_odds WHERE id = ? AND match_id IN (
                SELECT id FROM sport_matches WHERE status NOT IN ('finished', 'done')
            )`, [id]
        );

        respond(res, { success: true, deleted: result.changes });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/sport-own-manage/matches/:id/import-odds', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    try {
        const matchId = String(req.params.id || '');
        const match = await sportDbGet('SELECT * FROM sport_matches WHERE id = ?', [matchId]);
        if (!match) return res.status(404).json({ success: false, error: 'Match not found.' });
        if (match.sport !== 'football') {
            return res.status(400).json({ success: false, error: 'Provider odds import currently supports football matches only.' });
        }
        if (['finished', 'done', 'live', 'ended', 'cancelled'].includes(String(match.status || '').toLowerCase())) {
            return res.status(409).json({ success: false, error: 'Only upcoming matches can import pre-match odds.' });
        }
        if (Number(match.is_published) === 1 || String(match.status || '').toLowerCase() === 'published') {
            return res.status(409).json({ success: false, error: 'Fetch Odd is only available for unpublished, upcoming, non-live matches.' });
        }
        const kickoffTime = Date.parse(match.kickoff);
        if (!Number.isFinite(kickoffTime) || kickoffTime <= Date.now()) {
            return res.status(409).json({ success: false, error: 'The match kickoff must be in the future to import pre-match odds.' });
        }

        const feed = await bettingApiSettingsAPI.getConfiguredOddsEvents();
        if (!feed.configured) {
            return res.status(503).json({
                success: false,
                error: feed.errors[0] || 'Configure The Odds API before importing provider odds.'
            });
        }

        const matchForLookup = { ...match, external_id: '' };
        const matchingEvents = new Map();
        (feed.events || []).forEach(event => {
            if (getProviderSportCategory(event.sport) !== 'football') return;
            const linkedMatch = sportResultMapping.findUniqueMatch({
                id: event.id,
                commence_time: event.time,
                home_team: event.home,
                away_team: event.away
            }, [matchForLookup]);
            if (linkedMatch) matchingEvents.set(`${event.sport}:${event.id}`, event);
        });

        if (matchingEvents.size !== 1) {
            return res.status(matchingEvents.size ? 409 : 404).json({
                success: false,
                error: matchingEvents.size
                    ? 'More than one provider fixture matches this teams-and-kickoff combination.'
                    : 'No exact provider fixture matched these teams and kickoff time (within 5 minutes). Check the match details and configured Odds API sports.'
            });
        }

        const providerEvent = Array.from(matchingEvents.values())[0];
        const providerOdds = await bettingApiSettingsAPI.getConfiguredEventOdds(
            providerEvent.sport,
            providerEvent.id,
            CORE_ODDS_API_MARKETS
        );
        const sourceMatch = {
            id: providerOdds.event.id,
            commence_time: providerOdds.event.commence_time,
            home_team: providerOdds.event.home_team,
            away_team: providerOdds.event.away_team
        };
        if (!sportResultMapping.findUniqueMatch(sourceMatch, [matchForLookup])) {
            return res.status(409).json({
                success: false,
                error: 'The provider fixture details changed and no longer match this teams-and-kickoff combination.'
            });
        }
        const providerKickoffTime = Date.parse(providerOdds.event.commence_time);
        if (!Number.isFinite(providerKickoffTime) || providerKickoffTime <= Date.now()) {
            return res.status(409).json({
                success: false,
                error: 'The provider fixture is no longer upcoming, so pre-match odds were not imported.'
            });
        }

        const importedOdds = mapTheOddsApiEvent(providerOdds.event, match);
        if (!importedOdds.length) {
            return res.status(422).json({
                success: false,
                error: 'The provider has no available core-market prices for this match in the configured region.'
            });
        }

        const now = new Date().toISOString();
        const providerKickoff = new Date(providerKickoffTime).toISOString();
        let importedIsActive = Number(match.is_published) === 1 || match.status === 'published';
        await withSportTransaction(async tx => {
            const lockedMatch = await tx.get(
                'SELECT id, status, is_published, kickoff FROM sport_matches WHERE id = ? FOR UPDATE',
                [matchId]
            );
            if (!lockedMatch) {
                const error = new Error('Match not found.');
                error.statusCode = 404;
                throw error;
            }
            if (Number(lockedMatch.is_published) === 1 ||
                String(lockedMatch.status || '').toLowerCase() === 'published') {
                const error = new Error('Fetch Odd is only available for unpublished matches.');
                error.statusCode = 409;
                throw error;
            }
            if (['finished', 'done', 'live', 'ended', 'cancelled'].includes(String(lockedMatch.status || '').toLowerCase())) {
                const error = new Error('Only upcoming matches can import pre-match odds.');
                error.statusCode = 409;
                throw error;
            }
            if (!Number.isFinite(Date.parse(lockedMatch.kickoff)) || Date.parse(lockedMatch.kickoff) <= Date.now()) {
                const error = new Error('The match kickoff has passed; pre-match odds were not imported.');
                error.statusCode = 409;
                throw error;
            }
            importedIsActive = Number(lockedMatch.is_published) === 1 || lockedMatch.status === 'published';
            await tx.run('UPDATE sport_matches SET kickoff = ?, updated_at = ? WHERE id = ?', [
                providerKickoff, now, matchId
            ]);

            for (const odd of importedOdds) {
                const existing = await tx.get(
                    `SELECT id FROM sport_odds
                     WHERE match_id = ? AND market_key = ? AND pick_key = ?
                     ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
                    [matchId, odd.market_key, odd.pick_key]
                );
                if (existing) {
                    await tx.run(
                        `UPDATE sport_odds
                         SET pick_label = ?,
                             is_active = ?, updated_at = ?
                         WHERE id = ?`,
                        [odd.pick_label, importedIsActive ? 1 : 0, now, existing.id]
                    );
                } else {
                    const oddId = 'odd_provider_' + crypto.randomBytes(16).toString('hex');
                    await tx.run(
                        `INSERT INTO sport_odds
                            (id, match_id, market_key, pick_key, pick_label, odds_value, is_active, is_auto_adjusted, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
                        [oddId, matchId, odd.market_key, odd.pick_key, odd.pick_label, odd.odds_value,
                            importedIsActive ? 1 : 0, now, now]
                    );
                }
            }
        });

        const marketKeys = Array.from(new Set(importedOdds.map(odd => odd.market_key)));
        const bookmakerCount = (providerOdds.event.bookmakers || []).filter(bookmaker =>
            bookmaker && Array.isArray(bookmaker.markets) &&
            bookmaker.markets.some(market => market && CORE_ODDS_API_MARKETS.includes(market.key))
        ).length;
        io.emit('sport_odds_changed', {
            match_id: matchId,
            selections: importedOdds.map(odd => ({
                market_key: odd.market_key,
                pick_key: odd.pick_key,
                odds_value: odd.odds_value
            }))
        });
        res.json({
            success: true,
            data: {
                provider: providerOdds.provider,
                selection_count: importedOdds.length,
                market_count: marketKeys.length,
                markets: marketKeys,
                bookmaker_count: bookmakerCount,
                kickoff: providerOdds.event.commence_time,
                is_active: importedIsActive
            }
        });
    } catch (error) {
        console.error('[SPORT OWN MATCH] Could not import provider odds:', error.message);
        res.status(error.statusCode || 502).json({
            success: false,
            error: error.statusCode ? error.message : 'Could not import provider odds. Please try again.'
        });
    }
});

// DELETE /api/sport-own-manage/leagues - Delete league/tournament
app.delete('/api/sport-own-manage/leagues', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    const { id } = req.body;
    if (!id) return res.status(400).json({ success: false, error: 'League ID required' });

    let client;
    let transactionStarted = false;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const leagueResult = await client.query(
            'SELECT code FROM sport_leagues WHERE id = $1 FOR UPDATE',
            [id]
        );
        const league = leagueResult.rows[0];
        if (!league) {
            await rollbackPostgresClient(client, 'server transaction');
            transactionStarted = false;
            return res.status(404).json({ success: false, error: 'League or tournament not found' });
        }

        const lockedResult = await client.query(
            `SELECT COUNT(*)::int AS count FROM sport_matches
             WHERE league_code = $1 AND status IN ('finished', 'done')`,
            [league.code]
        );
        if (Number(lockedResult.rows[0]?.count) > 0) {
            await rollbackPostgresClient(client, 'server transaction');
            transactionStarted = false;
            return res.status(409).json({ success: false, error: 'A league containing finished matches cannot be deleted.' });
        }

        await client.query(
            'DELETE FROM sport_odds WHERE match_id IN (SELECT id FROM sport_matches WHERE league_code = $1)',
            [league.code]
        );
        await client.query(
            `DELETE FROM sport_matches WHERE league_code = $1
             AND status NOT IN ('finished', 'done')`,
            [league.code]
        );
        const deleteResult = await client.query(
            'DELETE FROM sport_leagues WHERE id = $1 RETURNING id',
            [id]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        respond(res, { success: true, deleted: deleteResult.rows.length });
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back Sport Own Match league deletion:', rollbackError.message);
            }
        }
        console.error('Could not delete Sport Own Match league:', error.message);
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

// POST /api/sport-own-manage/init-tables - Initialize tables
app.post('/api/sport-own-manage/init-tables', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;

    // Tables are already created at startup
    respond(res, { success: true, message: 'Tables already initialized at startup' });
});

// GET /api/sport-own-manage/stake-limiter - Get stake limiter settings (public for sport prediction page)
app.get('/api/sport-own-manage/stake-limiter', async (req, res) => {
    try {
        const settings = await getStakeLimiterSettings();
        respond(res, { success: true, settings });
    } catch (err) {
        respond(res, { success: false, error: err.message }, 500);
    }
});

// POST /api/sport-own-manage/stake-limiter - Save stake limiter settings (admin)
app.post('/api/sport-own-manage/stake-limiter', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        await saveStakeLimiterSettings(req.body);
        respond(res, { success: true, message: 'Stake Limiter settings saved' });
    } catch (err) {
        respond(res, { success: false, error: err.message }, 500);
    }
});

// GET /api/sport-own-manage/cashback-adjuster - Get cashback adjuster settings (public for sport prediction page)
app.get('/api/sport-own-manage/cashback-adjuster', async (req, res) => {
    try {
        const settings = await getCashbackSettings();
        respond(res, { success: true, settings });
    } catch (err) {
        respond(res, { success: false, error: err.message }, 500);
    }
});

app.get('/api/sport-own-manage/cashback-adjuster/admin', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        const settings = await getCashbackSettings(true);
        respond(res, { success: true, settings });
    } catch (err) {
        respond(res, { success: false, error: err.message }, 500);
    }
});

// POST /api/sport-own-manage/cashback-adjuster - Save cashback adjuster settings (admin)
app.post('/api/sport-own-manage/cashback-adjuster', async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
        await saveCashbackSettings(req.body);
        respond(res, { success: true, message: 'Cashback Adjuster settings saved' });
    } catch (err) {
        respond(res, { success: false, error: err.message }, 500);
    }
});

// Create indexes for better query performance
async function runServerSchemaQuery(sql, params, label) {
    try {
        return await dbModule.pool.query(sql, params || []);
    } catch (error) {
        console.error(label, error.message);
        throw error;
    }
}

void (async () => {
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)', [], '⚠️ Could not create username index:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone)', [], '⚠️ Could not create phone index:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_requests_user_id ON requests(user_id)', [], '⚠️ Could not create requests user_id index:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status)', [], '⚠️ Could not create requests status index:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_bets_user_id ON bets(user_id)', [], '⚠️ Could not create bets user_id index:');
})().catch(error => { throw error; });

// Game RTP settings table
void (async () => {
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS game_rtp_settings (
        id BIGSERIAL PRIMARY KEY,
        game_name TEXT UNIQUE NOT NULL,
        rtp REAL NOT NULL DEFAULT 95,
        profit_margin REAL NOT NULL DEFAULT 5,
        win_adjustment TEXT NOT NULL DEFAULT 'medium',
        minimum_rtp REAL,
        standard_rtp REAL,
        high_rtp REAL,
        active_rtp_level TEXT NOT NULL DEFAULT 'standard',
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
    `, [], '⚠️ Could not create game_rtp_settings table:');
    const columns = await getTableColumns('game_rtp_settings');
    const existingColumns = new Set(columns.map(column => column.name));
    const levelColumns = [
        ['minimum_rtp', 'REAL'],
        ['standard_rtp', 'REAL'],
        ['high_rtp', 'REAL'],
        ['active_rtp_level', "TEXT NOT NULL DEFAULT 'standard'"]
    ];
    for (const [name, type] of levelColumns) {
        if (existingColumns.has(name)) continue;
        await runServerSchemaQuery(
            `ALTER TABLE game_rtp_settings ADD COLUMN IF NOT EXISTS ${name} ${type}`,
            [],
            `⚠️ Could not add ${name} to game_rtp_settings:`
        );
    }
    await runServerSchemaQuery(`
        INSERT INTO game_rtp_settings (game_name, rtp, profit_margin)
        VALUES ('bingo', 77, 23), ('speed-bingo', 77, 23), ('spin-win', 77, 23)
        ON CONFLICT(game_name) DO UPDATE SET
            rtp = 77,
            profit_margin = 23,
            updated_at = CURRENT_TIMESTAMP
        WHERE game_rtp_settings.rtp = 95 AND game_rtp_settings.profit_margin = 5
    `, [], '⚠️ Could not initialize shared-game RTP defaults:');
})().catch(error => { throw error; });

// Sport Clubs/Teams table
void runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_clubs (
        id BIGSERIAL PRIMARY KEY,
        sport TEXT NOT NULL,
        league_code TEXT,
        league_name TEXT,
        club_code TEXT NOT NULL,
        club_name TEXT NOT NULL,
        country TEXT,
        logo_url TEXT,
        primary_color VARCHAR(7),
        secondary_color VARCHAR(7),
        kit_type VARCHAR(20) DEFAULT 'solid',
        rating REAL,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(sport, club_code)
    )
`, [], '⚠️ Could not create sport_clubs table:').catch(error => { throw error; });


// Sport Leagues table
void (async () => {
    await runServerSchemaQuery(`CREATE INDEX IF NOT EXISTS idx_sport_clubs_active ON sport_clubs(is_active)`, [], '⚠️ Could not create sport_clubs active index:');
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_leagues (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        short_name TEXT,
        sport TEXT NOT NULL DEFAULT 'football',
        league_type TEXT NOT NULL DEFAULT 'league',
        country TEXT NOT NULL,
        country_code TEXT,
        continent TEXT,
        tier INTEGER DEFAULT 1,
        season TEXT,
        logo_url TEXT,
        is_active INTEGER DEFAULT 1,
        is_published INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`, [], '⚠️ Could not create sport_leagues table:');

// Sport Tournaments table
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_tournaments (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        short_name TEXT,
        sport TEXT NOT NULL DEFAULT 'football',
        league_type TEXT NOT NULL DEFAULT 'cup',
        country TEXT,
        country_code TEXT,
        continent TEXT,
        season TEXT,
        logo_url TEXT,
        is_active INTEGER DEFAULT 1,
        is_published INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`, [], '⚠️ Could not create sport_tournaments table:');

// Matches Table
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_matches (
        id TEXT PRIMARY KEY,
        post_id TEXT,
        external_id TEXT,
        sport TEXT NOT NULL,
        league_code TEXT NOT NULL,
        league_name TEXT NOT NULL,
        home_team_code TEXT NOT NULL,
        home_team_name TEXT NOT NULL,
        away_team_code TEXT NOT NULL,
        away_team_name TEXT NOT NULL,
        kickoff TEXT,
        status TEXT DEFAULT 'scheduled',
        phase TEXT DEFAULT 'pre',
        home_score INTEGER DEFAULT 0,
        away_score INTEGER DEFAULT 0,
        live_betting_enabled INTEGER NOT NULL DEFAULT 0,
        market_suspended INTEGER NOT NULL DEFAULT 0,
        live_minute INTEGER NOT NULL DEFAULT 0,
        home_red_cards INTEGER NOT NULL DEFAULT 0,
        away_red_cards INTEGER NOT NULL DEFAULT 0,
        is_published INTEGER DEFAULT 0,
        published_at TEXT,
        metadata TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`, [], '⚠️ Could not create sport_matches table:');

    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_match_posts (
        id TEXT PRIMARY KEY,
        post_number INTEGER NOT NULL UNIQUE,
        title TEXT NOT NULL,
        is_published INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`, [], '⚠️ Could not create sport_match_posts table:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS post_id TEXT', [], '⚠️ Could not add sport_matches post_id column:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS live_betting_enabled INTEGER NOT NULL DEFAULT 0', [], 'Could not add live betting flag:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS market_suspended INTEGER NOT NULL DEFAULT 0', [], 'Could not add live market suspension flag:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS live_minute INTEGER NOT NULL DEFAULT 0', [], 'Could not add live match minute:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS home_red_cards INTEGER NOT NULL DEFAULT 0', [], 'Could not add home red-card count:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS away_red_cards INTEGER NOT NULL DEFAULT 0', [], 'Could not add away red-card count:');
    await runServerSchemaQuery("ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS cashout_override TEXT", [], 'Could not add sport match cash-out override column:');
    await runServerSchemaQuery("ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS cashout_margin_override REAL", [], 'Could not add sport match cash-out margin override column:');
    await runServerSchemaQuery("ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS cashout_no_goal_cap_override REAL", [], 'Could not add sport match cash-out no-goal cap override column:');
    await runServerSchemaQuery("ALTER TABLE sport_clubs ADD COLUMN IF NOT EXISTS rating REAL", [], 'Could not add sport club rating column:');
    const legacyMatches = await runServerSchemaQuery('SELECT COUNT(*) AS count FROM sport_matches WHERE post_id IS NULL', []);
    if (Number(legacyMatches.rows[0].count) > 0) {
        const numberResult = await runServerSchemaQuery('SELECT COALESCE(MAX(post_number), 0) + 1 AS post_number FROM sport_match_posts', []);
        const postNumber = numberResult.rows[0].post_number;
        const postId = 'post_legacy_' + postNumber;
        const now = new Date().toISOString();
        await runServerSchemaQuery(
            'INSERT INTO sport_match_posts (id, post_number, title, is_published, created_at, updated_at) VALUES ($1, $2, $3, 0, $4, $5)',
            [postId, postNumber, 'Post ' + postNumber, now, now],
            '⚠️ Could not create legacy match post:'
        );
        await runServerSchemaQuery('UPDATE sport_matches SET post_id = $1 WHERE post_id IS NULL', [postId], '⚠️ Could not assign legacy matches to a post:');
    }

// Odds Table
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_odds (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        market_key TEXT NOT NULL,
        pick_key TEXT NOT NULL,
        pick_label TEXT NOT NULL,
        odds_value REAL NOT NULL,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE
    )
`, [], '⚠️ Could not create sport_odds table:');
    await runServerSchemaQuery('ALTER TABLE sport_odds ADD COLUMN IF NOT EXISTS previous_odds_value REAL', [], 'Could not add previous odds value:');
    await runServerSchemaQuery('ALTER TABLE sport_odds ADD COLUMN IF NOT EXISTS is_auto_adjusted INTEGER NOT NULL DEFAULT 0', [], 'Could not add auto-adjusted odds flag:');

// Indexes for performance
    const sportIndexes = [
        'idx_sport_leagues_code ON sport_leagues(code)',
        'idx_sport_leagues_sport ON sport_leagues(sport)',
        'idx_sport_leagues_country ON sport_leagues(country)',
        'idx_sport_leagues_continent ON sport_leagues(continent)',
        'idx_sport_leagues_tier ON sport_leagues(tier)',
        'idx_sport_leagues_active ON sport_leagues(is_active)',
        'idx_sport_tournaments_code ON sport_tournaments(code)',
        'idx_sport_tournaments_sport ON sport_tournaments(sport)',
        'idx_sport_tournaments_country ON sport_tournaments(country)',
        'idx_sport_clubs_code ON sport_clubs(club_code)',
        'idx_sport_clubs_name ON sport_clubs(club_name)',
        'idx_sport_clubs_country ON sport_clubs(country)',
        'idx_sport_clubs_league ON sport_clubs(league_code)',
        'idx_sport_clubs_active ON sport_clubs(is_active)',
        'idx_sport_matches_league ON sport_matches(league_code)',
        'idx_sport_matches_kickoff ON sport_matches(kickoff)',
        'idx_sport_matches_status ON sport_matches(status)',
        'idx_sport_matches_published ON sport_matches(is_published)',
        'idx_sport_odds_match ON sport_odds(match_id)',
        'idx_sport_odds_market ON sport_odds(market_key)'
    ];
    for (const index of sportIndexes) {
        const name = index.split(' ')[0];
        await runServerSchemaQuery(`CREATE INDEX IF NOT EXISTS ${index}`, [], `⚠️ Could not create ${name} index:`);
    }

    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_match_market_results (
        match_id TEXT NOT NULL,
        market_key TEXT NOT NULL,
        pick_key TEXT NOT NULL,
        pick_label TEXT NOT NULL,
        settled_by TEXT NOT NULL,
        settled_at TEXT NOT NULL,
        PRIMARY KEY (match_id, market_key),
        FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE
    )
`, [], 'Could not create sport match market results table:');

    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_without_legal_records (
        id BIGSERIAL PRIMARY KEY,
        match_id TEXT NOT NULL,
        match_home TEXT NOT NULL,
        match_away TEXT NOT NULL,
        match_league TEXT NOT NULL DEFAULT 'League',
        kickoff TEXT,
        root_username TEXT NOT NULL,
        confirmed_at TEXT NOT NULL,
        signature_data TEXT NOT NULL,
        outcomes_json TEXT NOT NULL,
        booked_players INTEGER NOT NULL DEFAULT 0,
        winner_count INTEGER NOT NULL DEFAULT 0,
        loser_count INTEGER NOT NULL DEFAULT 0,
        winner_amount REAL NOT NULL DEFAULT 0,
        loser_amount REAL NOT NULL DEFAULT 0,
        risk_level TEXT NOT NULL DEFAULT 'DANGEROUS',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`, [], 'Could not create Sport Without Legal records table:');
    await runServerSchemaQuery(
        'ALTER TABLE sport_without_legal_records ADD COLUMN IF NOT EXISTS match_league TEXT NOT NULL DEFAULT \'League\'',
        [],
        'Could not add Without Legal match league column:'
    );

    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_prediction_slips (
        id TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        username TEXT NOT NULL,
        stake REAL NOT NULL,
        total_odds REAL NOT NULL,
        potential_win REAL NOT NULL,
        payout REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        settled_at TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
`, [], 'Could not create sport prediction slips table:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_sport_prediction_slips_user ON sport_prediction_slips(user_id, created_at)', [], 'Could not create sport prediction slips index:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_sport_prediction_slips_status ON sport_prediction_slips(status, id)', [], 'Could not create sport prediction slips status index:');

    for (const [column, definition] of [
        ['cashback', 'REAL NOT NULL DEFAULT 0'],
        ['cashback_tier', 'TEXT'],
        ['cashback_lose_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['cashout_paid', 'REAL NOT NULL DEFAULT 0'],
        ['remaining_fraction', 'REAL NOT NULL DEFAULT 1']
    ]) {
        await runServerSchemaQuery(`ALTER TABLE sport_prediction_slips ADD COLUMN IF NOT EXISTS ${column} ${definition}`, [], `Could not add sport slip ${column} column:`);
    }

    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_prediction_cashouts (
        id BIGSERIAL PRIMARY KEY,
        slip_id TEXT NOT NULL,
        user_id BIGINT NOT NULL,
        request_id TEXT NOT NULL UNIQUE,
        quote REAL NOT NULL,
        amount REAL NOT NULL,
        balance_after REAL NOT NULL,
        remaining_fraction REAL NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (slip_id) REFERENCES sport_prediction_slips(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
`, [], 'Could not create sport prediction cash-outs table:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_sport_prediction_cashouts_slip ON sport_prediction_cashouts(slip_id, created_at)', [], 'Could not create sport prediction cash-outs index:');

    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_prediction_selections (
        id BIGSERIAL PRIMARY KEY,
        slip_id TEXT NOT NULL,
        match_id TEXT NOT NULL,
        market_key TEXT NOT NULL,
        pick_key TEXT NOT NULL,
        pick_label TEXT NOT NULL,
        odds_value REAL NOT NULL,
        result_pick_key TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        FOREIGN KEY (slip_id) REFERENCES sport_prediction_slips(id) ON DELETE CASCADE,
        FOREIGN KEY (match_id) REFERENCES sport_matches(id)
    )
`, [], 'Could not create sport prediction selections table:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_sport_prediction_selections_match ON sport_prediction_selections(match_id, market_key)', [], 'Could not create sport prediction selections index:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_sport_prediction_selections_exposure ON sport_prediction_selections(match_id, market_key, pick_key, status, slip_id)', [], 'Could not create sport selection exposure index:');
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS sport_own_match_settings (
        setting_key TEXT PRIMARY KEY,
        setting_value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
`, [], 'Could not create sport own match settings table:');
    await runServerSchemaQuery(`INSERT INTO sport_own_match_settings (setting_key, setting_value) VALUES
                ('auto_odds_enabled', '1'),
                ('risk_minimizer_enabled', '1'),
                ('auto_result_fetch_enabled', '1'),
                ('max_selection_liability', '1000000'),
                ('sport_cashout_enabled', '1'),
                ('sport_cashout_margin_percent', '5'),
                ('sport_cashout_no_goal_cap_percent', '90'),
                ('sport_cashout_lock_rules', 'live'),
                ('sport_cashout_no_goal_profit_override', '0'),
                ('sport_manual_result_permission', '0'),
                ('sport_manual_result_request', '0') ON CONFLICT DO NOTHING`, [], 'Could not initialize sport own match settings:');
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS sport_manual_result_requests (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        requested_by TEXT,
        requested_by_role TEXT,
        outcomes_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        requested_at TEXT NOT NULL,
        reviewed_at TEXT,
        reviewed_by TEXT,
        review_note TEXT
    )`, [], 'Could not create manual sport result requests table:');
    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_sport_manual_result_requests_match ON sport_manual_result_requests(match_id, status)', [], 'Could not create manual sport result requests index:');
    await runServerSchemaQuery(`INSERT INTO sport_own_match_settings (setting_key, setting_value)
                SELECT 'auto_risk_odds_enabled', setting_value
                FROM sport_own_match_settings WHERE setting_key = 'auto_odds_enabled' ON CONFLICT DO NOTHING`,
        [], 'Could not initialize automatic risk odds setting:');
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS sport_multiple_cards (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    is_published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
)`, [], 'Could not create sport multiple cards table:');
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS sport_multiple_card_selections (
        card_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        match_id TEXT NOT NULL,
        market_key TEXT NOT NULL,
        pick_key TEXT NOT NULL,
        pick_label TEXT NOT NULL,
        odds_value REAL NOT NULL,
        PRIMARY KEY (card_id, position),
        UNIQUE (card_id, match_id),
        FOREIGN KEY (card_id) REFERENCES sport_multiple_cards(id) ON DELETE CASCADE,
        FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE
    )`, [], 'Could not create sport multiple card selections table:');
    await runServerSchemaQuery('ALTER TABLE sport_matches ADD COLUMN IF NOT EXISTS settled_at TEXT', [], 'Could not add sport match settled_at column:');

// Create transactions table if it doesn't exist (for fund API compatibility)
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS transactions (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL,
        username TEXT,
        transaction_type TEXT NOT NULL,
        amount REAL NOT NULL,
        method TEXT,
        reference TEXT,
        balance_before REAL,
        balance_after REAL,
        request_id BIGINT,
        status TEXT DEFAULT 'completed',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )
`, [], '⚠️ Could not create transactions table:');

    await runServerSchemaQuery('CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id)', [], '⚠️ Could not create transactions user_id index:');
})().catch(error => { throw error; });

// ========================================
// AUTHENTICATION API ENDPOINTS
// ========================================

function getAccountPhoneVariants(value) {
    const raw = String(value || '').trim().replace(/[\s()-]/g, '');
    const normalized = normalizeEthiopianPhone(raw);
    if (!normalized) return raw ? [raw] : [];
    const nationalNumber = normalized.slice(4);
    return [normalized, `0${nationalNumber}`, `251${nationalNumber}`];
}

app.get('/api/auth/options', async (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, options: await accountAuthConfig.getPublicAccountAuthOptions() });
    } catch (error) {
        console.error('[ACCOUNT AUTH] Could not load public auth options:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load sign-in options.' });
    }
});

app.get('/api/admin/account-auth-settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, settings: await accountAuthConfig.getAdminAccountAuthSettings() });
    } catch (error) {
        console.error('[ACCOUNT AUTH] Could not load admin settings:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load account authentication settings.' });
    }
});

app.put('/api/admin/account-auth-settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        const settings = await accountAuthConfig.saveAccountAuthSettings(req.body);
        return res.json({ success: true, settings, message: 'Account authentication settings saved.' });
    } catch (error) {
        const status = /settings|choose|check|needs|must use|ACCOUNT_AUTH_ENCRYPTION_KEY/i.test(error.message) ? 400 : 500;
        if (status === 500) console.error('[ACCOUNT AUTH] Could not save admin settings:', error.message);
        return res.status(status).json({
            success: false,
            message: status === 400 ? error.message : 'Could not save account authentication settings.'
        });
    }
});

app.post('/api/admin/account-auth-settings/telegram/contact-webhook', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        if (!settings.telegram.enabled || !settings.telegram.miniAppEnabled || !settings.telegram.botToken) {
            return res.status(400).json({ success: false, message: 'Enable Telegram Mini App sign-in and save the bot settings first.' });
        }
        let publicBase;
        try {
            publicBase = new URL(process.env.PUBLIC_BASE_URL || '');
        } catch (error) {
            return res.status(400).json({ success: false, message: 'Set PUBLIC_BASE_URL to the public HTTPS site origin first.' });
        }
        if (publicBase.protocol !== 'https:' || publicBase.username || publicBase.password ||
            publicBase.search || publicBase.hash || (publicBase.pathname !== '/' && publicBase.pathname !== '') ||
            ['localhost', '127.0.0.1', '[::1]'].includes(publicBase.hostname.toLowerCase())) {
            return res.status(400).json({ success: false, message: 'PUBLIC_BASE_URL must be a clean public HTTPS origin.' });
        }

        const webhookUrl = `${publicBase.origin}/api/auth/telegram/contact-webhook`;
        const webhookInfo = await callTelegramBotApi(settings.telegram.botToken, 'getWebhookInfo');
        const currentWebhookUrl = String(webhookInfo && webhookInfo.url || '');
        if (currentWebhookUrl && currentWebhookUrl !== webhookUrl) {
            return res.status(409).json({
                success: false,
                message: 'This bot already has a different webhook. It was not changed; connect contact updates to this app before enabling Mini App contact sign-up.'
            });
        }

        let secret = settings.telegram.contactWebhookSecret || '';
        if (!secret) {
            secret = crypto.randomBytes(32).toString('hex');
            await accountAuthConfig.saveTelegramContactWebhookSecret(secret);
        }
        const webhookParameters = { url: webhookUrl, secret_token: secret };
        if (Array.isArray(webhookInfo.allowed_updates) && webhookInfo.allowed_updates.length) {
            webhookParameters.allowed_updates = Array.from(new Set([
                ...webhookInfo.allowed_updates,
                'message',
                'callback_query'
            ]));
        }
        await callTelegramBotApi(settings.telegram.botToken, 'setWebhook', webhookParameters);
        await callTelegramBotApi(settings.telegram.botToken, 'setMyCommands', {
            commands: [
                { command: 'start', description: 'Start / Open Menu' },
                { command: 'changepassword', description: 'Change account password' }
            ]
        });
        return res.json({ success: true, configured: true, message: 'Telegram contact and account-action webhook is configured.' });
    } catch (error) {
        console.error('[TELEGRAM AUTH] Could not configure contact-share webhook:', error.message);
        return res.status(502).json({ success: false, message: 'Could not configure the Telegram contact-share webhook.' });
    }
});

const ACCOUNT_PASSWORD_RESET_LINK_TTL_MS = 30 * 60 * 1000;
let accountPasswordResetLinksTableReady;
function ensureAccountPasswordResetLinksTable() {
    if (!accountPasswordResetLinksTableReady) {
        accountPasswordResetLinksTableReady = dbRun(`CREATE TABLE IF NOT EXISTS account_password_reset_links (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            token_hash TEXT NOT NULL UNIQUE,
            created_by TEXT NOT NULL,
            expires_at BIGINT NOT NULL,
            used_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, []).then(() => dbRun(
            'CREATE INDEX IF NOT EXISTS idx_account_password_reset_links_user ON account_password_reset_links(user_id, expires_at)',
            []
        )).catch(error => {
            accountPasswordResetLinksTableReady = null;
            throw error;
        });
    }
    return accountPasswordResetLinksTableReady;
}

app.get('/api/admin/account-password-reset/users', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        await ensureAccountPasswordResetLinksTable();
        const users = await dbAllWithRetry(`SELECT id, fullname, username, phone, email, role, created_at
            FROM users
            WHERE LOWER(COALESCE(role, 'user')) IN ('user', 'vip')
              AND TRIM(COALESCE(phone, '')) <> ''
            ORDER BY created_at DESC, id DESC`, []);
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, users });
    } catch (error) {
        console.error('[AUTH] Could not load reset-link accounts:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load accounts for password reset.' });
    }
});

app.post('/api/admin/account-password-reset/users/:id/link', requireAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
        return res.status(400).json({ success: false, message: 'A valid account is required.' });
    }
    try {
        const authOptions = await accountAuthConfig.getPublicAccountAuthOptions();
        if (authOptions.authFormMode === 'telegram-only') {
            return res.status(403).json({ success: false, message: 'Password reset is disabled while Telegram-only sign-in is active.' });
        }
        await ensureAccountPasswordResetLinksTable();
        const user = await dbGetWithRetry(`SELECT id, fullname, username, phone
            FROM users
            WHERE id = $1 AND LOWER(COALESCE(role, 'user')) IN ('user', 'vip')
              AND TRIM(COALESCE(phone, '')) <> ''`, [userId]);
        if (!user) return res.status(404).json({ success: false, message: 'Player account with a phone number not found.' });

        const configuredBaseUrl = process.env.PUBLIC_BASE_URL;
        const baseUrl = configuredBaseUrl || `${req.protocol}://${req.get('host')}`;
        const publicUrl = new URL(baseUrl);
        const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname.toLowerCase());
        if ((!configuredBaseUrl && !localHost) || (publicUrl.protocol !== 'https:' && !localHost) ||
            publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash) {
            throw new Error("Configure PUBLIC_BASE_URL with the site's clean HTTPS origin before creating reset links.");
        }
        const resetUrl = new URL('/auth.html', publicUrl);
        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = Date.now() + ACCOUNT_PASSWORD_RESET_LINK_TTL_MS;
        await dbTransaction(async tx => {
            await tx.run(`UPDATE account_password_reset_links
                SET used_at = COALESCE(used_at, CURRENT_TIMESTAMP)
                WHERE user_id = $1 AND used_at IS NULL`, [userId]);
            await tx.run(`INSERT INTO account_password_reset_links
                (user_id, token_hash, created_by, expires_at)
                VALUES ($1, $2, $3, $4)`, [
                userId,
                crypto.createHash('sha256').update(token).digest('hex'),
                String(req.authUser.username || req.authUser.role),
                expiresAt
            ]);
        });
        resetUrl.hash = `reset=${token}`;
        res.set('Cache-Control', 'no-store');
        return res.json({
            success: true,
            user: { id: user.id, fullname: user.fullname, username: user.username, phone: user.phone },
            resetUrl: resetUrl.toString(),
            expiresAt
        });
    } catch (error) {
        console.error('[AUTH] Could not create player reset link:', error.message);
        const message = /PUBLIC_BASE_URL/.test(error.message)
            ? error.message
            : 'Could not create a password reset link.';
        return res.status(500).json({ success: false, message });
    }
});

const TELEGRAM_LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const TELEGRAM_CONTACT_REQUEST_TTL_MS = 5 * 60 * 1000;
const TELEGRAM_PASSWORD_CHANGE_TTL_MS = 5 * 60 * 1000;
const TELEGRAM_WIDGET_CONTACT_TTL_MS = 24 * 60 * 60 * 1000;
let telegramMiniAppAuthTablesReady;

function ensureTelegramMiniAppAuthTables() {
    if (!telegramMiniAppAuthTablesReady) {
        telegramMiniAppAuthTablesReady = db.query(`
            CREATE TABLE IF NOT EXISTS telegram_miniapp_contact_requests (
                request_id TEXT PRIMARY KEY,
                telegram_id TEXT NOT NULL,
                telegram_username TEXT NOT NULL DEFAULT '',
                request_source TEXT NOT NULL DEFAULT 'miniapp',
                challenge_id TEXT,
                phone TEXT,
                contact_error TEXT,
                user_id BIGINT,
                credentials_ciphertext TEXT,
                delivery_status TEXT NOT NULL DEFAULT 'none'
                    CHECK (delivery_status IN ('none', 'pending', 'sending', 'sent')),
                delivery_started_at TIMESTAMPTZ,
                expires_at TIMESTAMPTZ NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_telegram_contact_requests_lookup
                ON telegram_miniapp_contact_requests(telegram_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS telegram_login_challenges (
                challenge_id TEXT PRIMARY KEY,
                poll_secret_hash TEXT NOT NULL,
                telegram_id TEXT,
                user_id BIGINT,
                expires_at TIMESTAMPTZ NOT NULL,
                approved_at TIMESTAMPTZ,
                consumed_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_telegram_login_challenges_expiry
                ON telegram_login_challenges(expires_at);
            ALTER TABLE telegram_miniapp_contact_requests
                ADD COLUMN IF NOT EXISTS request_source TEXT NOT NULL DEFAULT 'miniapp';
            CREATE TABLE IF NOT EXISTS telegram_password_change_requests (
                telegram_id TEXT PRIMARY KEY,
                expires_at TIMESTAMPTZ NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
        `).catch(error => {
            telegramMiniAppAuthTablesReady = null;
            throw error;
        });
    }
    return telegramMiniAppAuthTablesReady;
}

async function callTelegramBotApi(botToken, method, parameters = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(parameters),
            signal: controller.signal,
            redirect: 'error'
        });
        const result = await response.json();
        if (!response.ok || !result || result.ok !== true) {
            throw new Error('Telegram Bot API request failed.');
        }
        return result.result;
    } finally {
        clearTimeout(timeout);
    }
}

async function telegramPersistentReplyMarkup(telegramId, user, includeContact = false) {
    const linkedUser = user || await getLinkedTelegramUser(telegramId);
    const keyboard = [[{ text: '🚀 Start' }]];
    if (includeContact || !linkedUser || !String(linkedUser.phone || '').trim()) {
        keyboard.push([{ text: '📱 Share Contact', request_contact: true }]);
    }
    keyboard.push([{ text: '🔑 Change Password' }]);
    return {
        keyboard,
        resize_keyboard: true,
        is_persistent: true
    };
}

async function sendTelegramPersistentMenu(settings, chatId, telegramId, user) {
    await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
        chat_id: String(chatId),
        text: 'Press 🚀 Start anytime to open the bot menu.',
        reply_markup: await telegramPersistentReplyMarkup(telegramId, user)
    });
}

function getTelegramMiniAppWebAppUrl() {
    const configuredUrl = String(process.env.PUBLIC_BASE_URL || '').trim();
    let publicUrl;
    try {
        publicUrl = new URL(configuredUrl);
    } catch (error) {
        throw new Error('Telegram Mini App buttons require PUBLIC_BASE_URL to be configured.');
    }
    if (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password ||
        publicUrl.search || publicUrl.hash || (publicUrl.pathname !== '/' && publicUrl.pathname !== '') ||
        ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname.toLowerCase())) {
        throw new Error('PUBLIC_BASE_URL must be a clean public HTTPS origin for Telegram Mini App buttons.');
    }
    return `${publicUrl.origin}/`;
}

async function sendTelegramWebAppMessage(settings, chatId, text, options = {}) {
    const webAppUrl = getTelegramMiniAppWebAppUrl();
    if (options.removeReplyKeyboard) {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: String(chatId),
            text: 'Contact received. Your account information is ready.',
            reply_markup: { remove_keyboard: true }
        });
    }
    await sendTelegramPersistentMenu(settings, chatId, chatId);
    await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
        chat_id: String(chatId),
        text,
        protect_content: options.protectContent === true,
        reply_markup: {
            inline_keyboard: [
                [{
                    text: '🎮 Play / Open WebApp',
                    web_app: { url: webAppUrl }
                }],
                [{
                    text: '🔑 Change Password',
                    callback_data: 'telegram_change_password'
                }]
            ]
        }
    });
}

async function startTelegramPasswordChange(settings, telegramId, chatId) {
    await agentChildStore.ensureSchema();
    const user = await getLinkedTelegramUser(telegramId);
    if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: String(chatId),
            text: 'No active account is linked to this Telegram account.',
            reply_markup: await telegramPersistentReplyMarkup(telegramId, user)
        });
        return;
    }

    await dbRunWithRetry(`
        INSERT INTO telegram_password_change_requests (telegram_id, expires_at)
        VALUES ($1::text, $2::timestamptz)
        ON CONFLICT (telegram_id)
        DO UPDATE SET expires_at = EXCLUDED.expires_at, created_at = CURRENT_TIMESTAMP
    `, [String(telegramId), new Date(Date.now() + TELEGRAM_PASSWORD_CHANGE_TTL_MS)]);
    await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
        chat_id: String(chatId),
        text: 'Send your new password as a message within 5 minutes. It must be 6–256 characters. Use /cancel to stop.',
        reply_markup: await telegramPersistentReplyMarkup(telegramId, user)
    });
}

async function deleteTelegramPasswordMessage(settings, chatId, messageId) {
    try {
        await callTelegramBotApi(settings.telegram.botToken, 'deleteMessage', {
            chat_id: String(chatId),
            message_id: messageId
        });
        return true;
    } catch (error) {
        console.warn('[TELEGRAM AUTH] Could not delete a password message:', error.message);
        return false;
    }
}

async function applyTelegramPasswordChange(telegramId, newPassword) {
    return dbTransaction(async tx => {
        const request = await tx.get(`
            SELECT telegram_id
              FROM telegram_password_change_requests
             WHERE telegram_id = $1::text
             FOR UPDATE
        `, [String(telegramId)]);
        if (!request) return { status: 'missing' };
        const liveRequest = await tx.get(`
            SELECT telegram_id
              FROM telegram_password_change_requests
             WHERE telegram_id = $1::text
               AND expires_at > CURRENT_TIMESTAMP
             FOR UPDATE
        `, [String(telegramId)]);
        if (!liveRequest) {
            await tx.run('DELETE FROM telegram_password_change_requests WHERE telegram_id = $1::text', [String(telegramId)]);
            return { status: 'expired' };
        }

        const user = await tx.get(`
            SELECT users.id, users.status
              FROM telegram_user_links
              JOIN users ON users.id = telegram_user_links.user_id
             WHERE telegram_user_links.telegram_id = $1::text
             FOR UPDATE OF users
        `, [String(telegramId)]);
        if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
            await tx.run('DELETE FROM telegram_password_change_requests WHERE telegram_id = $1::text', [String(telegramId)]);
            return { status: 'unavailable' };
        }

        const passwordHash = await bcrypt.hash(newPassword, 12);
        await tx.run(`
            UPDATE users
               SET password = $1::text, must_change_password = FALSE, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2::bigint
        `, [passwordHash, user.id]);
        await tx.run('DELETE FROM telegram_password_change_requests WHERE telegram_id = $1::text', [String(telegramId)]);
        return { status: 'updated' };
    });
}

async function handleTelegramPasswordInput(settings, message, telegramId) {
    if (typeof message.text !== 'string' || !message.text) return false;
    const request = await dbGetWithRetry(`
        SELECT expires_at > CURRENT_TIMESTAMP AS active
          FROM telegram_password_change_requests
         WHERE telegram_id = $1::text
    `, [String(telegramId)]);
    if (!request) return false;

    const deleteMessage = () => deleteTelegramPasswordMessage(
        settings,
        message.chat.id,
        message.message_id
    );
    if (!request.active) {
        await dbRunWithRetry('DELETE FROM telegram_password_change_requests WHERE telegram_id = $1::text', [String(telegramId)]);
        const deleted = await deleteMessage();
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: String(telegramId),
            text: deleted
                ? 'Your password-change request expired. Send /changepassword to start again.'
                : 'Your password-change request expired. Send /changepassword to start again, and delete your previous message for security.',
            reply_markup: await telegramPersistentReplyMarkup(telegramId)
        });
        return true;
    }

    if (message.text.length < 6 || message.text.length > 256) {
        const deleted = await deleteMessage();
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: String(telegramId),
            text: deleted
                ? 'Password must be 6–256 characters. Send a new password now, or /cancel.'
                : 'Password must be 6–256 characters. Telegram could not remove your message; delete it manually, then send a new password or /cancel.',
            reply_markup: await telegramPersistentReplyMarkup(telegramId)
        });
        return true;
    }

    const result = await applyTelegramPasswordChange(telegramId, message.text);
    const deleted = await deleteMessage();
    let text;
    if (result.status === 'updated') {
        text = deleted
            ? 'Your password has been updated. You can now sign in with it on the website.'
            : 'Your password has been updated. Telegram could not remove your password message; please delete it manually.';
    } else if (result.status === 'expired') {
        text = 'Your password-change request expired. Send /changepassword to start again.';
    } else if (result.status === 'unavailable') {
        text = 'No active account is linked to this Telegram account.';
    } else {
        text = 'There is no active password-change request. Send /changepassword to start again.';
    }
    await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
        chat_id: String(telegramId),
        text,
        reply_markup: await telegramPersistentReplyMarkup(telegramId)
    });
    return true;
}

function telegramMiniAppPasswordKey() {
    const secret = String(process.env.ACCOUNT_AUTH_ENCRYPTION_KEY || '');
    if (secret.length < 32) {
        throw new Error('Telegram credential delivery requires ACCOUNT_AUTH_ENCRYPTION_KEY.');
    }
    return crypto.createHash('sha256').update(`telegram-miniapp-credentials:${secret}`).digest();
}

function encryptTelegramMiniAppPassword(password) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', telegramMiniAppPasswordKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${ciphertext.toString('hex')}`;
}

function decryptTelegramMiniAppPassword(value) {
    const [ivHex, tagHex, ciphertextHex] = String(value || '').split('.');
    if (!ivHex || !tagHex || !ciphertextHex) throw new Error('Stored Telegram credentials are invalid.');
    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        telegramMiniAppPasswordKey(),
        Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
        decipher.update(Buffer.from(ciphertextHex, 'hex')),
        decipher.final()
    ]).toString('utf8');
}

async function approveTelegramLoginChallenge(challengeId, telegramId, userId) {
    if (!challengeId) return;
    const result = await dbRunWithRetry(`
        UPDATE telegram_login_challenges
           SET telegram_id = $1::text, user_id = $2::bigint, approved_at = CURRENT_TIMESTAMP
         WHERE challenge_id = $3::text
           AND expires_at > CURRENT_TIMESTAMP
           AND consumed_at IS NULL
           AND (user_id IS NULL OR (user_id = $2::bigint AND telegram_id = $1::text))
        RETURNING challenge_id
    `, [String(telegramId), userId, challengeId]);
    if (!result.changes) throw new Error('This Telegram QR sign-in has expired. Start a new QR sign-in.');
}

async function telegramAuthSession(user) {
    await ensureGameActivityTables();
    const activitySessionId = crypto.randomBytes(16).toString('hex');
    await dbRunWithRetry(
        'INSERT INTO game_activity_sessions (id, user_id, username) VALUES ($1, $2, $3)',
        [activitySessionId, user.id, user.username]
    );
    await dbRunWithRetry(
        `INSERT INTO game_activity_events (user_id, session_id, username, event_type, description)
         VALUES ($1, $2, $3, 'login', 'Signed in with Telegram')`,
        [user.id, activitySessionId, user.username]
    );
    const session = await new Promise(resolve => {
        authToken.sign({ uid: user.id, uname: user.username, sid: activitySessionId, scope: 'app' }, '7d',
            token => resolve(token));
    });
    if (!session) throw new Error('Could not create a Telegram sign-in session.');
    return {
        success: true,
        message: 'Telegram sign-in successful.',
        session,
        user: {
            id: user.id,
            fullname: user.fullname,
            username: user.username,
            phone: user.phone || '',
            balance: Number(user.balance) || 0,
            bonus_balance: Number(user.bonus_balance) || 0,
            coins: Number(user.coins) || 0,
            tickets: Number(user.tickets) || 0,
            spins: Number(user.spins) || 0,
            email: user.email || '',
            mustChangePassword: user.must_change_password === true
        }
    };
}

async function getLinkedTelegramUser(telegramId) {
    return dbGetWithRetry(
        `SELECT users.* FROM telegram_user_links
         JOIN users ON users.id = telegram_user_links.user_id
         WHERE telegram_user_links.telegram_id = $1::text`,
        [String(telegramId)]
    );
}

async function resolveTelegramQrUser(telegramUser) {
    await agentChildStore.ensureSchema();
    const telegramId = String(telegramUser.id);
    const phone = accountAuthConfig.normalizeTelegramMiniAppPhone(
        telegramUser.phone_number || telegramUser.phone || ''
    );
    const phoneVariants = phone ? getAccountPhoneVariants(phone) : [];
    const fullName = [
        String(telegramUser.first_name || '').trim(),
        String(telegramUser.last_name || '').trim()
    ].filter(Boolean).join(' ').trim().slice(0, 200) ||
        String(telegramUser.username || '').trim() ||
        `Telegram user ${telegramId}`;

    return dbTransaction(async tx => {
        await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`telegram:${telegramId}`]);
        let user = await tx.get(`
            SELECT users.* FROM telegram_user_links
            JOIN users ON users.id = telegram_user_links.user_id
            WHERE telegram_user_links.telegram_id = $1::text
            FOR UPDATE OF users
        `, [telegramId]);

        if (user) {
            if (String(user.status || 'active').toLowerCase() !== 'active') {
                throw new Error('This Telegram-linked account is not available.');
            }
            if (phone && !String(user.phone || '').trim()) {
                const phoneOwner = await findTelegramPhoneOwner(tx, phoneVariants, user.id);
                if (phoneOwner) {
                    throw new Error('This Telegram phone number is already registered to another account.');
                }
                await tx.run(
                    'UPDATE users SET phone = $1::text, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                    [phone, user.id]
                );
                user.phone = phone;
            }
            await tx.run(
                'UPDATE telegram_user_links SET telegram_username = $1::text WHERE telegram_id = $2::text',
                [String(telegramUser.username || ''), telegramId]
            );
            return user;
        }

        if (phoneVariants.length) {
            const phoneOwner = await findTelegramPhoneOwner(tx, phoneVariants);
            if (phoneOwner) {
                user = await tx.get('SELECT * FROM users WHERE id = $1::bigint FOR UPDATE', [phoneOwner.id]);
                if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
                    throw new Error('The account matching this Telegram phone number is not available.');
                }
                const existingLink = await tx.get(
                    'SELECT telegram_id FROM telegram_user_links WHERE user_id = $1::bigint FOR UPDATE',
                    [user.id]
                );
                if (existingLink && String(existingLink.telegram_id) !== telegramId) {
                    throw new Error('This account is already linked to another Telegram account.');
                }
                if (!existingLink) {
                    await tx.run(
                        'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
                        [telegramId, user.id, String(telegramUser.username || '')]
                    );
                }
                return user;
            }
        }

        const username = await chooseTelegramAccountUsername(tx, telegramUser);
        const passwordHash = await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12);
        const result = await tx.run(`
            INSERT INTO users
                (fullname, username, phone, email, password, balance, bonus_balance, role, status, permissions,
                 must_change_password, created_at, updated_at)
            VALUES ($1::text, $2::text, $3::text, '', $4::text, 0, 0, 'user', 'active', '[]', TRUE,
                    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id
        `, [fullName, username, phone, passwordHash]);
        const userId = Number(result.id);
        await recordSignupBonus(tx, userId, username, await getSignupBonusAmount(tx));
        await tx.run(
            'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
            [telegramId, userId, String(telegramUser.username || '')]
        );
        return tx.get('SELECT * FROM users WHERE id = $1::bigint', [userId]);
    });
}

async function completeTelegramSignIn(telegramUser, res) {
    const user = await resolveTelegramQrUser(telegramUser);
    if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
        return res.status(403).json({ success: false, message: 'This account is not available.' });
    }
    return res.json(await telegramAuthSession(user));
}

async function deliverPendingTelegramWidgetCredentials(settings, telegramId, user) {
    const request = await dbTransaction(async tx => {
        const pending = await tx.get(`
            SELECT request_id, credentials_ciphertext
              FROM telegram_miniapp_contact_requests
             WHERE telegram_id = $1::text
               AND request_source = 'bot'
               AND (delivery_status = 'pending' OR
                    (delivery_status = 'sending' AND delivery_started_at < CURRENT_TIMESTAMP - INTERVAL '1 minute'))
               AND credentials_ciphertext IS NOT NULL
               AND expires_at > CURRENT_TIMESTAMP
             ORDER BY created_at DESC
             LIMIT 1
             FOR UPDATE SKIP LOCKED
        `, [String(telegramId)]);
        if (!pending) return null;
        await tx.run(`
            UPDATE telegram_miniapp_contact_requests
               SET delivery_status = 'sending', delivery_started_at = CURRENT_TIMESTAMP,
                   updated_at = CURRENT_TIMESTAMP
             WHERE request_id = $1::text
        `, [pending.request_id]);
        return pending;
    });
    if (!request) return;

    const password = decryptTelegramMiniAppPassword(request.credentials_ciphertext);
    try {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: String(telegramId),
            text: [
                'Your account is ready.',
                `Username: ${user.username}`,
                `Generated Password: ${password}`,
                'Keep this message private. Use the details above to sign in on the website.'
            ].join('\n'),
            protect_content: true,
            reply_markup: {
                keyboard: [
                    [{ text: '📱 Share Phone Contact', request_contact: true }],
                    [{ text: '🚀 Start' }],
                    [{ text: '🔑 Change Password' }]
                ],
                resize_keyboard: true,
                is_persistent: true
            }
        });
    } catch (error) {
        await dbRunWithRetry(`
            UPDATE telegram_miniapp_contact_requests
               SET delivery_status = 'pending', delivery_started_at = NULL,
                   updated_at = CURRENT_TIMESTAMP
             WHERE request_id = $1::text AND delivery_status = 'sending'
        `, [request.request_id]);
        throw error;
    }
    await dbRunWithRetry(`
        UPDATE telegram_miniapp_contact_requests
           SET credentials_ciphertext = NULL, delivery_status = 'sent',
               updated_at = CURRENT_TIMESTAMP
         WHERE request_id = $1::text AND delivery_status = 'sending'
    `, [request.request_id]);
}

async function completeTelegramWidgetSignIn(telegramUser, settings) {
    await agentChildStore.ensureSchema();
    await ensureTelegramMiniAppAuthTables();
    const telegramId = String(telegramUser.id);
    let user = await getLinkedTelegramUser(telegramId);

    if (!user) {
        const requestId = crypto.randomBytes(24).toString('hex');
        const outcome = await dbTransaction(async tx => {
            await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`telegram:${telegramId}`]);
            const linked = await tx.get(`
                SELECT users.* FROM telegram_user_links
                JOIN users ON users.id = telegram_user_links.user_id
                WHERE telegram_user_links.telegram_id = $1::text
                FOR UPDATE OF users
            `, [telegramId]);
            if (linked) return { user: linked };

            const firstName = String(telegramUser.first_name || '').trim();
            const lastName = String(telegramUser.last_name || '').trim();
            const telegramUsername = String(telegramUser.username || '').trim();
            const fullName = [firstName, lastName].filter(Boolean).join(' ').trim().slice(0, 200) ||
                telegramUsername ||
                `Telegram user ${telegramId}`;
            const fallbackUsername = fullName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
            const usernameHint = /^[A-Za-z0-9_]{5,32}$/.test(telegramUsername)
                ? telegramUsername
                : fallbackUsername.length >= 5
                    ? fallbackUsername
                    : `tg_${telegramId}`;
            const password = accountAuthConfig.generateTelegramAccountPassword();
            const passwordHash = await bcrypt.hash(password, 12);
            const credentialsCiphertext = encryptTelegramMiniAppPassword(password);
            let username = '';
            let inserted;
            for (let attempt = 0; attempt < 12; attempt += 1) {
                username = await chooseTelegramAccountUsername(tx, {
                    ...telegramUser,
                    username: usernameHint
                });
                inserted = await tx.run(`
                    INSERT INTO users
                        (fullname, username, phone, email, password, balance, bonus_balance, role, status, permissions,
                         must_change_password, created_at, updated_at)
                    VALUES ($1::text, $2::text, NULL, '', $3::text, 0, 0, 'user', 'active', '[]', FALSE,
                            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    ON CONFLICT DO NOTHING
                    RETURNING id
                `, [fullName, username, passwordHash]);
                if (inserted.id != null) break;
            }
            if (!inserted || inserted.id == null) {
                throw new Error('Could not generate a unique Telegram account username.');
            }
            const userId = Number(inserted.id);
            await recordSignupBonus(tx, userId, username, await getSignupBonusAmount(tx));
            await tx.run(
                'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
                [telegramId, userId, telegramUsername]
            );
            await tx.run(`
                INSERT INTO telegram_miniapp_contact_requests
                    (request_id, telegram_id, telegram_username, request_source,
                     credentials_ciphertext, delivery_status, expires_at)
                VALUES ($1::text, $2::text, $3::text, 'bot', $4::text, 'pending', $5::timestamptz)
            `, [
                requestId,
                telegramId,
                telegramUsername,
                credentialsCiphertext,
                new Date(Date.now() + TELEGRAM_WIDGET_CONTACT_TTL_MS)
            ]);
            const createdUser = await tx.get('SELECT * FROM users WHERE id = $1::bigint', [userId]);
            return { user: createdUser };
        });
        user = outcome.user;
    }

    if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
        throw new Error('This Telegram-linked account is not available.');
    }
    await deliverPendingTelegramWidgetCredentials(settings, telegramId, user);
    return telegramAuthSession(user);
}

app.post('/api/auth/telegram', async (req, res) => {
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        const botToken = String(settings.telegram.botToken || '').trim();
        if (!settings.telegram.enabled || !botToken) {
            return res.status(503).json({ success: false, message: 'Telegram sign-in is not configured.' });
        }
        const verification = accountAuthConfig.verifyTelegramWidgetPayload(
            req.body && req.body.user,
            botToken
        );
        if (!verification.valid) {
            console.error(`[TELEGRAM WIDGET AUTH] ${verification.reason}`);
            const message = verification.reason === 'expired_auth_date'
                ? 'Telegram sign-in failed: expired_auth_date.'
                : 'Telegram sign-in failed: invalid_hash.';
            return res.status(401).json({
                success: false,
                error: verification.reason,
                message
            });
        }
        const session = await completeTelegramWidgetSignIn(req.body.user, settings);
        return res.json(session);
    } catch (error) {
        const errorCode = String(error && error.code || '');
        const isDatabaseError = /^[0-9A-Z]{5}$/.test(errorCode) ||
            /^(?:ECONN[A-Z]+|ETIMEDOUT|EHOST[A-Z]+|ENOTFOUND|EAI_AGAIN|ERR_SOCKET_CONNECTION_TIMEOUT)$/.test(errorCode);
        if (isDatabaseError) {
            console.error('[TELEGRAM WIDGET AUTH] database error:', error);
            return res.status(500).json({
                success: false,
                error: 'database_error',
                message: 'Telegram sign-in failed because of a database error.'
            });
        }
        console.error('[TELEGRAM WIDGET AUTH] Sign-in failed:', error);
        return res.status(500).json({
            success: false,
            error: 'telegram_sign_in_failed',
            message: 'Telegram sign-in failed. Please try again.'
        });
    }
});

async function resolveTelegramPasswordResetUser(telegramUser) {
    const settings = await accountAuthConfig.getAccountAuthSettings();
    if (!settings.telegram.enabled || !settings.telegram.botToken) {
        return { status: 503, message: 'Telegram password reset is not configured.' };
    }
    if (!accountAuthConfig.verifyTelegramLoginPayload(telegramUser, settings.telegram.botToken)) {
        return { status: 401, message: 'Telegram verification expired or is invalid. Please try again.' };
    }

    const telegramId = String(telegramUser.id);
    const user = await dbGetWithRetry(`
        SELECT users.id, users.status
          FROM telegram_user_links
          JOIN users ON users.id = telegram_user_links.user_id
         WHERE telegram_user_links.telegram_id = $1::text
    `, [telegramId]);
    if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
        return { status: 404, message: 'No active website account is linked to this Telegram account.' };
    }
    return { telegramId, user };
}

app.post('/api/auth/telegram/reset-password/verify', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const result = await resolveTelegramPasswordResetUser(req.body && req.body.user);
        if (result.status) {
            return res.status(result.status).json({ success: false, message: result.message });
        }
        return res.json({ success: true, message: 'Telegram identity verified.' });
    } catch (error) {
        console.error('[TELEGRAM PASSWORD RESET] Could not verify Telegram identity:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify this Telegram account. Please try again.' });
    }
});

app.post('/api/auth/telegram/reset-password', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const newPassword = req.body && typeof req.body.newPassword === 'string'
        ? req.body.newPassword
        : '';
    if (newPassword.length < 6 || newPassword.length > 256) {
        return res.status(400).json({ success: false, message: 'Password must be between 6 and 256 characters.' });
    }

    try {
        const identity = await resolveTelegramPasswordResetUser(req.body && req.body.user);
        if (identity.status) {
            return res.status(identity.status).json({ success: false, message: identity.message });
        }

        const passwordHash = crypto.createHash('sha256').update(newPassword).digest('hex');
        const updated = await dbTransaction(async tx => {
            const linkedUser = await tx.get(`
                SELECT users.id, users.status
                  FROM telegram_user_links
                  JOIN users ON users.id = telegram_user_links.user_id
                 WHERE telegram_user_links.telegram_id = $1::text
                 FOR UPDATE OF telegram_user_links, users
            `, [identity.telegramId]);
            if (!linkedUser || String(linkedUser.status || 'active').toLowerCase() !== 'active') {
                return false;
            }
            const result = await tx.run(
                'UPDATE users SET password = $1::text, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                [passwordHash, linkedUser.id]
            );
            return Boolean(result && result.changes);
        });
        if (!updated) {
            return res.status(404).json({ success: false, message: 'No active website account is linked to this Telegram account.' });
        }
        return res.json({ success: true, message: 'Password reset successfully. You can now sign in with your new password.' });
    } catch (error) {
        console.error('[TELEGRAM PASSWORD RESET] Could not reset password:', error.message);
        return res.status(500).json({ success: false, message: 'Could not reset the password. Please try again.' });
    }
});

app.post('/api/auth/telegram/miniapp', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        if (!settings.telegram.enabled || !settings.telegram.miniAppEnabled || !settings.telegram.botToken) {
            return res.status(503).json({ success: false, message: 'Telegram Mini App sign-in is not configured.' });
        }
        const initData = req.body && req.body.initData;
        const telegramUser = accountAuthConfig.verifyTelegramMiniAppData(
            initData,
            settings.telegram.botToken
        );
        if (!telegramUser) {
            return res.status(401).json({ success: false, message: 'Telegram Mini App identity could not be verified.' });
        }
        const challengeId = accountAuthConfig.getTelegramMiniAppChallengeId(initData);
        if (challengeId === null) {
            return res.status(400).json({ success: false, message: 'This Telegram QR sign-in link is invalid.' });
        }
        const user = await getLinkedTelegramUser(telegramUser.id);
        if (challengeId && req.body.confirmQr !== true) {
            return res.status(428).json({
                success: false,
                code: 'QR_CONFIRMATION_REQUIRED',
                message: 'Confirm this sign-in in Telegram to continue.'
            });
        }
        if (!user) {
            return res.status(428).json({
                success: false,
                code: 'CONTACT_REQUIRED',
                message: 'Share your own Telegram phone number to create or finish linking your account.'
            });
        }
        if (String(user.status || 'active').toLowerCase() !== 'active') {
            return res.status(403).json({ success: false, message: 'This account is not available.' });
        }
        await dbRunWithRetry(
            'UPDATE telegram_user_links SET telegram_username = $1::text WHERE telegram_id = $2::text',
            [String(telegramUser.username || ''), String(telegramUser.id)]
        );
        if (challengeId) {
            await approveTelegramLoginChallenge(challengeId, telegramUser.id, user.id);
            return res.json({
                success: true,
                approved: true,
                message: 'Browser sign-in approved. Return to the browser.'
            });
        }
        return res.json(await telegramAuthSession(user));
    } catch (error) {
        if (/This Telegram QR sign-in has expired/.test(error.message)) {
            return res.status(410).json({ success: false, message: error.message });
        }
        console.error('[TELEGRAM AUTH] Mini App sign-in failed:', error);
        return res.status(500).json({ success: false, message: 'Telegram Mini App sign-in failed.' });
    }
});

app.post('/api/auth/telegram/miniapp-reset-password', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const newPassword = req.body && typeof req.body.newPassword === 'string'
        ? req.body.newPassword
        : '';
    if (newPassword.length < 6 || newPassword.length > 256) {
        return res.status(400).json({ success: false, message: 'Password must be between 6 and 256 characters.' });
    }

    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        if (!settings.telegram.enabled || !settings.telegram.miniAppEnabled || !settings.telegram.botToken) {
            return res.status(503).json({ success: false, message: 'Telegram Mini App password reset is not configured.' });
        }
        const telegramUser = accountAuthConfig.verifyTelegramMiniAppData(
            req.body && req.body.initData,
            settings.telegram.botToken
        );
        if (!telegramUser) {
            return res.status(401).json({ success: false, message: 'Telegram identity could not be verified. Reopen the Mini App and try again.' });
        }

        const passwordHash = crypto.createHash('sha256').update(newPassword).digest('hex');
        const result = await dbTransaction(async tx => {
            const linkedUser = await tx.get(`
                SELECT users.id, users.status
                  FROM telegram_user_links
                  JOIN users ON users.id = telegram_user_links.user_id
                 WHERE telegram_user_links.telegram_id = $1::text
                 FOR UPDATE OF telegram_user_links, users
            `, [String(telegramUser.id)]);
            if (!linkedUser) return 'missing';
            if (String(linkedUser.status || 'active').toLowerCase() !== 'active') return 'unavailable';

            const update = await tx.run(
                'UPDATE users SET password = $1::text, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                [passwordHash, linkedUser.id]
            );
            return update && update.changes ? 'updated' : 'missing';
        });
        if (result === 'missing') {
            return res.status(404).json({ success: false, message: 'No website account is linked to this Telegram account.' });
        }
        if (result === 'unavailable') {
            return res.status(403).json({ success: false, message: 'This linked account is not available for password reset.' });
        }
        return res.json({ success: true, message: 'Password reset successfully. You can now sign in with your new password.' });
    } catch (error) {
        console.error('[TELEGRAM AUTH] Mini App password reset failed:', error.message);
        return res.status(500).json({ success: false, message: 'Could not reset the password. Please try again.' });
    }
});

app.post('/api/auth/telegram/miniapp/contact/start', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        if (!settings.telegram.enabled || !settings.telegram.miniAppEnabled || !settings.telegram.botToken) {
            return res.status(503).json({ success: false, message: 'Telegram Mini App sign-in is not configured.' });
        }
        if (!settings.telegram.contactWebhookSecret) {
            return res.status(503).json({
                success: false,
                message: 'Telegram contact sharing is not configured yet. Ask an administrator to configure the Mini App contact webhook.'
            });
        }
        const initData = req.body && req.body.initData;
        const telegramUser = accountAuthConfig.verifyTelegramMiniAppData(initData, settings.telegram.botToken);
        if (!telegramUser) {
            return res.status(401).json({ success: false, message: 'Telegram Mini App identity could not be verified.' });
        }
        const challengeId = accountAuthConfig.getTelegramMiniAppChallengeId(initData);
        if (challengeId === null) {
            return res.status(400).json({ success: false, message: 'This Telegram QR sign-in link is invalid.' });
        }
        await ensureTelegramMiniAppAuthTables();
        await dbRunWithRetry(
            'DELETE FROM telegram_miniapp_contact_requests WHERE expires_at <= CURRENT_TIMESTAMP'
        );
        await dbRunWithRetry(
            `DELETE FROM telegram_login_challenges
              WHERE expires_at <= CURRENT_TIMESTAMP
                 OR consumed_at < CURRENT_TIMESTAMP - INTERVAL '1 day'`
        );
        if (challengeId) {
            const challenge = await dbGetWithRetry(`
                SELECT challenge_id FROM telegram_login_challenges
                 WHERE challenge_id = $1::text
                   AND expires_at > CURRENT_TIMESTAMP
                   AND consumed_at IS NULL
            `, [challengeId]);
            if (!challenge) {
                return res.status(410).json({ success: false, message: 'This Telegram QR sign-in has expired. Start a new QR sign-in.' });
            }
        }
        const requestId = crypto.randomBytes(24).toString('hex');
        await dbTransaction(async tx => {
            await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`telegram:${telegramUser.id}`]);
            await tx.run(`UPDATE telegram_miniapp_contact_requests
                SET expires_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE telegram_id = $1::text AND request_source = 'miniapp' AND phone IS NULL
                  AND user_id IS NULL AND expires_at > CURRENT_TIMESTAMP`,
            [String(telegramUser.id)]);
            await tx.run(`
                INSERT INTO telegram_miniapp_contact_requests
                    (request_id, telegram_id, telegram_username, request_source, challenge_id, expires_at)
                VALUES ($1::text, $2::text, $3::text, 'miniapp', $4::text, $5::timestamptz)
            `, [
                requestId,
                String(telegramUser.id),
                String(telegramUser.username || ''),
                challengeId || null,
                new Date(Date.now() + TELEGRAM_CONTACT_REQUEST_TTL_MS)
            ]);
        });
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, requestId });
    } catch (error) {
        console.error('[TELEGRAM AUTH] Could not start contact sign-up:', error.message);
        return res.status(500).json({ success: false, message: 'Could not start Telegram contact sign-up.' });
    }
});

async function handleTelegramBotContact(settings, message, telegramId, contact) {
    const isOwnContact = accountAuthConfig.isOwnTelegramContact(contact, telegramId);
    const phone = isOwnContact ? accountAuthConfig.normalizeTelegramMiniAppPhone(contact.phone_number) : null;
    if (!phone) {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: telegramId,
            text: isOwnContact
                ? 'Telegram did not provide a valid international phone number. Please share your own contact again.'
                : 'Please share your own Telegram contact, not a contact from your address book.',
            reply_markup: await telegramPersistentReplyMarkup(telegramId, null, true)
        });
        return;
    }

    await agentChildStore.ensureSchema();
    const request = await dbGetWithRetry(`
        UPDATE telegram_miniapp_contact_requests
           SET phone = $1::text, contact_error = NULL,
               telegram_username = $2::text, updated_at = CURRENT_TIMESTAMP
         WHERE request_id = (
             SELECT request_id
               FROM telegram_miniapp_contact_requests
              WHERE telegram_id = $3::text
                AND request_source = 'bot'
                AND expires_at > CURRENT_TIMESTAMP
              ORDER BY created_at DESC
              LIMIT 1
         )
        RETURNING request_id
    `, [phone, String(message.from.username || ''), telegramId]);
    if (!request) {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: telegramId,
            text: 'This contact request expired. Send /start to request account sign-up again.',
            reply_markup: await telegramPersistentReplyMarkup(telegramId)
        });
        return;
    }

    const telegramUser = {
        id: telegramId,
        username: String(message.from.username || ''),
        first_name: String(message.from.first_name || contact.first_name || ''),
        last_name: String(message.from.last_name || contact.last_name || '')
    };
    const outcome = await dbTransaction(async tx => {
        const contactRequest = await tx.get(`
            SELECT * FROM telegram_miniapp_contact_requests
             WHERE request_id = $1::text
               AND telegram_id = $2::text
               AND request_source = 'bot'
               AND expires_at > CURRENT_TIMESTAMP
             FOR UPDATE
        `, [request.request_id, telegramId]);
        if (!contactRequest) return { error: 'This contact request expired. Send /start to try again.' };

        await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`telegram:${telegramId}`]);
        await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`phone:${phone}`]);
        let user;
        let credentialsCiphertext = contactRequest.credentials_ciphertext;
        let deliveryStatus = contactRequest.delivery_status;

        if (contactRequest.user_id) {
            user = await tx.get('SELECT * FROM users WHERE id = $1::bigint FOR UPDATE', [contactRequest.user_id]);
            if (!user) return { error: 'This Telegram-linked account is no longer available.' };
        } else {
            user = await tx.get(`
                SELECT users.* FROM telegram_user_links
                JOIN users ON users.id = telegram_user_links.user_id
                WHERE telegram_user_links.telegram_id = $1::text
                FOR UPDATE OF users
            `, [telegramId]);
            if (user && user.phone &&
                !getAccountPhoneVariants(user.phone).includes(phone)) {
                return { error: 'This Telegram account is linked to a different phone number. Contact support to update it.' };
            }
            if (user && !String(user.phone || '').trim()) {
                const phoneOwner = await findTelegramPhoneOwner(tx, getAccountPhoneVariants(phone), user.id);
                if (phoneOwner) {
                    return { error: 'This phone number is already registered to another account. Sign in with that account instead.' };
                }
                await tx.run('UPDATE users SET phone = $1::text, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                    [phone, user.id]);
                user.phone = phone;
                credentialsCiphertext = null;
                deliveryStatus = 'none';
            }

            if (!user) {
                const phoneOwner = await findTelegramPhoneOwner(tx, getAccountPhoneVariants(phone));
                if (phoneOwner) {
                    user = await tx.get('SELECT * FROM users WHERE id = $1::bigint FOR UPDATE', [phoneOwner.id]);
                    if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
                        return { error: 'This account is not available. Contact support for help.' };
                    }
                    const ownerLink = await tx.get(
                        'SELECT telegram_id FROM telegram_user_links WHERE user_id = $1::bigint FOR UPDATE',
                        [user.id]
                    );
                    if (ownerLink && String(ownerLink.telegram_id) !== telegramId) {
                        return { error: 'This account is already linked to another Telegram account. Sign in with your existing account instead.' };
                    }
                    if (!ownerLink) {
                        await tx.run(
                            'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
                            [telegramId, user.id, telegramUser.username]
                        );
                    }
                    credentialsCiphertext = null;
                    deliveryStatus = 'none';
                } else {
                    const fullName = [telegramUser.first_name, telegramUser.last_name]
                        .filter(Boolean).join(' ').trim().slice(0, 200);
                    if (!fullName) return { error: 'Telegram did not provide an account name.' };
                    const username = await chooseTelegramAccountUsername(tx, telegramUser);
                    const password = accountAuthConfig.generateTelegramAccountPassword();
                    credentialsCiphertext = encryptTelegramMiniAppPassword(password);
                    const passwordHash = await bcrypt.hash(password, 12);
                    const result = await tx.run(`
                        INSERT INTO users
                            (fullname, username, phone, email, password, balance, bonus_balance, role, status, permissions,
                             must_change_password, created_at, updated_at)
                        VALUES ($1::text, $2::text, $3::text, '', $4::text, 0, 0, 'user', 'active', '[]', FALSE,
                                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                        RETURNING id
                    `, [fullName, username, phone, passwordHash]);
                    await recordSignupBonus(tx, Number(result.id), username, await getSignupBonusAmount(tx));
                    user = await tx.get('SELECT * FROM users WHERE id = $1::bigint', [result.id]);
                    await tx.run(
                        'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
                        [telegramId, user.id, telegramUser.username]
                    );
                    deliveryStatus = 'pending';
                }
            }

            await tx.run(
                'UPDATE telegram_user_links SET telegram_username = $1::text WHERE telegram_id = $2::text',
                [telegramUser.username, telegramId]
            );
            await tx.run(`
                UPDATE telegram_miniapp_contact_requests
                   SET user_id = $1::bigint, credentials_ciphertext = $2::text,
                       delivery_status = $3::text, updated_at = CURRENT_TIMESTAMP
                 WHERE request_id = $4::text
            `, [user.id, credentialsCiphertext, deliveryStatus, request.request_id]);
        }

        return { user, credentialsCiphertext, deliveryStatus, requestId: request.request_id };
    });

    if (outcome.error) {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: telegramId,
            text: outcome.error,
            reply_markup: await telegramPersistentReplyMarkup(telegramId)
        });
        return;
    }
    if (String(outcome.user.status || 'active').toLowerCase() !== 'active') {
        await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
            chat_id: telegramId,
            text: 'This account is not available. Contact support for help.',
            reply_markup: await telegramPersistentReplyMarkup(telegramId, outcome.user)
        });
        return;
    }
    if (outcome.credentialsCiphertext && outcome.deliveryStatus === 'pending') {
        const password = decryptTelegramMiniAppPassword(outcome.credentialsCiphertext);
        await sendTelegramWebAppMessage(settings, telegramId, [
                'Your account is ready.',
                `Username: ${outcome.user.username}`,
                `Phone Number: ${outcome.user.phone}`,
                `Generated Password: ${password}`,
                'Keep this message private. Use these details to sign in on the website.'
            ].join('\n'), { removeReplyKeyboard: true, protectContent: true });
        await dbRunWithRetry(`
            UPDATE telegram_miniapp_contact_requests
               SET credentials_ciphertext = NULL, delivery_status = 'sent',
                   updated_at = CURRENT_TIMESTAMP
             WHERE request_id = $1::text AND delivery_status = 'pending'
        `, [outcome.requestId]);
        return;
    }
    await sendTelegramWebAppMessage(
        settings,
        telegramId,
        'Your existing account is linked. Use the button below to open the Mini App, or sign in with your existing password on the website.',
        { removeReplyKeyboard: true }
    );
}

app.post('/api/auth/telegram/contact-webhook', async (req, res) => {
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        const expected = Buffer.from(String(settings.telegram.contactWebhookSecret || ''));
        const supplied = Buffer.from(String(req.get('X-Telegram-Bot-Api-Secret-Token') || ''));
        if (!expected.length || expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
            return res.status(401).json({ ok: false });
        }
        await ensureTelegramMiniAppAuthTables();
        const update = req.body || {};
        const callbackQuery = update.callback_query;
        const message = update.message || callbackQuery && callbackQuery.message;
        const sender = callbackQuery && callbackQuery.from || message && message.from;
        const senderId = sender && String(sender.id || '');
        const chatId = message && message.chat && String(message.chat.id || '');
        const isPrivateChat = Boolean(message && message.chat &&
            message.chat.type === 'private' && chatId === senderId);
        const contact = message && message.contact;
        const startText = String(message && message.text || '');
        const startMatch = startText.match(/^\/start(?:@[\w]+)?(?:\s+(qr_[a-f0-9]{64}))?/i);
        const isStartButton = startText.trim() === '🚀 Start';
        if (callbackQuery) {
            if (callbackQuery.id) {
                try {
                    await callTelegramBotApi(settings.telegram.botToken, 'answerCallbackQuery', {
                        callback_query_id: callbackQuery.id
                    });
                } catch (error) {
                    console.warn('[TELEGRAM AUTH] Could not acknowledge a bot button:', error.message);
                }
            }
            if (callbackQuery.data === 'telegram_change_password' &&
                isPrivateChat && /^\d+$/.test(senderId || '')) {
                await startTelegramPasswordChange(settings, senderId, chatId);
            }
            return res.json({ ok: true });
        }
        if (isPrivateChat && /^\d+$/.test(senderId || '') &&
            (/^\/changepassword(?:@[\w]+)?(?:\s|$)/i.test(startText) || startText === '🔑 Change Password')) {
            await startTelegramPasswordChange(settings, senderId, chatId);
            return res.json({ ok: true });
        }
        if (isPrivateChat && /^\/cancel(?:@[\w]+)?(?:\s|$)/i.test(startText)) {
            const cancelled = await dbRunWithRetry(
                'DELETE FROM telegram_password_change_requests WHERE telegram_id = $1::text',
                [senderId]
            );
            await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
                chat_id: senderId,
                text: cancelled.changes
                    ? 'Password change cancelled.'
                    : 'There is no active password-change request.',
                reply_markup: await telegramPersistentReplyMarkup(senderId)
            });
            return res.json({ ok: true });
        }
        if (isPrivateChat && /^\d+$/.test(senderId || '') && (startMatch || isStartButton)) {
            const challengeId = startMatch && startMatch[1] && startMatch[1].replace(/^qr_/i, '');
            if (!challengeId) {
                const requestId = crypto.randomBytes(24).toString('hex');
                await dbRunWithRetry(`
                    UPDATE telegram_miniapp_contact_requests
                       SET expires_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                     WHERE telegram_id = $1::text AND request_source = 'bot'
                       AND user_id IS NULL AND expires_at > CURRENT_TIMESTAMP
                `, [senderId]);
                await dbRunWithRetry(`
                    INSERT INTO telegram_miniapp_contact_requests
                        (request_id, telegram_id, telegram_username, request_source, expires_at)
                    VALUES ($1::text, $2::text, $3::text, 'bot', $4::timestamptz)
                `, [
                    requestId,
                    senderId,
                    String(message.from.username || ''),
                    new Date(Date.now() + TELEGRAM_CONTACT_REQUEST_TTL_MS)
                ]);
                await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
                    chat_id: senderId,
                    text: 'Share your own phone number to create an account or link your existing account.',
                    reply_markup: await telegramPersistentReplyMarkup(senderId, null, true)
                });
                return res.json({ ok: true });
            }
            const challenge = await dbGetWithRetry(`
                SELECT challenge_id FROM telegram_login_challenges
                 WHERE challenge_id = $1::text
                   AND expires_at > CURRENT_TIMESTAMP
                   AND consumed_at IS NULL
            `, [challengeId]);
            if (challenge) {
                await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
                    chat_id: senderId,
                    text: 'Approve the sign-in request to continue in your browser.',
                    reply_markup: {
                        inline_keyboard: [[{
                            text: 'Open Telegram sign-in',
                            url: `https://t.me/${settings.telegram.botUsername.replace(/^@/, '')}?startapp=qr_${challengeId}`
                        }]]
                    }
                });
                await sendTelegramPersistentMenu(settings, senderId, senderId);
            } else {
                await callTelegramBotApi(settings.telegram.botToken, 'sendMessage', {
                    chat_id: senderId,
                    text: 'This sign-in request expired. Return to the browser and scan a new QR code.',
                    reply_markup: await telegramPersistentReplyMarkup(senderId)
                });
            }
            return res.json({ ok: true });
        }
        if (!isPrivateChat || !/^\d+$/.test(senderId || '')) return res.json({ ok: true });
        if (await handleTelegramPasswordInput(settings, message, senderId)) return res.json({ ok: true });
        if (!contact) return res.json({ ok: true });

        const isOwnContact = accountAuthConfig.isOwnTelegramContact(contact, senderId);
        const phone = isOwnContact ? accountAuthConfig.normalizeTelegramMiniAppPhone(contact.phone_number) : null;
        const errorMessage = !isOwnContact
            ? 'Share your own Telegram contact, not a contact from your address book.'
            : !phone
                ? 'Telegram returned a phone number that is not in international format.'
                : null;
        const miniAppRequest = await dbRunWithRetry(`
            UPDATE telegram_miniapp_contact_requests
               SET phone = $1::text, contact_error = $2::text,
                   telegram_username = $3::text, updated_at = CURRENT_TIMESTAMP
             WHERE request_id = (
                 SELECT request_id
                   FROM telegram_miniapp_contact_requests
                  WHERE telegram_id = $4::text
                    AND expires_at > CURRENT_TIMESTAMP
                  ORDER BY created_at DESC
                  LIMIT 1
             )
                  AND request_source = 'miniapp'
                  AND phone IS NULL
                  AND user_id IS NULL
            RETURNING request_id
        `, [phone, errorMessage, String(message.from.username || ''), senderId]);
        if (miniAppRequest.changes) return res.json({ ok: true });
        await handleTelegramBotContact(settings, message, senderId, contact);
        return res.json({ ok: true });
    } catch (error) {
        console.error('[TELEGRAM AUTH] Could not process contact update:', error.message);
        return res.status(500).json({ ok: false });
    }
});

async function telegramUsernameAvailable(tx, username) {
    return !(await tx.get('SELECT id FROM users WHERE LOWER(username) = LOWER($1::text) LIMIT 1', [username]));
}

async function chooseTelegramAccountUsername(tx, telegramUser) {
    const telegramUsername = String(telegramUser.username || '').trim();
    if (/^[A-Za-z0-9_]{5,32}$/.test(telegramUsername) &&
        await telegramUsernameAvailable(tx, telegramUsername)) {
        return telegramUsername;
    }
    const base = `tg_${String(telegramUser.id)}`;
    if (await telegramUsernameAvailable(tx, base)) return base;
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const username = `${base}_${crypto.randomBytes(3).toString('hex')}`;
        if (await telegramUsernameAvailable(tx, username)) return username;
    }
    throw new Error('Could not generate a unique account username.');
}

async function findTelegramPhoneOwner(tx, phoneVariants, excludedUserId) {
    if (!phoneVariants.length) return null;
    const placeholders = phoneVariants.map((_phone, index) => `$${index + 1}::text`).join(', ');
    const values = phoneVariants.slice();
    const exclude = excludedUserId == null ? '' : ` AND id <> $${values.push(excludedUserId)}::bigint`;
    return tx.get(`SELECT id FROM users WHERE phone IN (${placeholders})${exclude} LIMIT 1 FOR UPDATE`, values);
}

app.post('/api/auth/telegram/miniapp/contact/complete', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let requestId = String(req.body && req.body.requestId || '');
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        if (!settings.telegram.enabled || !settings.telegram.miniAppEnabled || !settings.telegram.botToken ||
            !settings.telegram.contactWebhookSecret) {
            return res.status(503).json({ success: false, message: 'Telegram Mini App contact sign-up is not configured.' });
        }
        const initData = req.body && req.body.initData;
        const telegramUser = accountAuthConfig.verifyTelegramMiniAppData(initData, settings.telegram.botToken);
        if (!telegramUser) {
            return res.status(401).json({ success: false, message: 'Telegram Mini App identity could not be verified.' });
        }
        const challengeId = accountAuthConfig.getTelegramMiniAppChallengeId(initData);
        if (challengeId === null) {
            return res.status(400).json({ success: false, message: 'This Telegram QR sign-in link is invalid.' });
        }
        if (!/^[a-f0-9]{48}$/i.test(requestId)) {
            return res.status(400).json({ success: false, message: 'The Telegram contact request is invalid.' });
        }
        await agentChildStore.ensureSchema();
        await ensureTelegramMiniAppAuthTables();

        const outcome = await dbTransaction(async tx => {
            const request = await tx.get(`
                SELECT * FROM telegram_miniapp_contact_requests
                 WHERE request_id = $1::text
                   AND telegram_id = $2::text
                   AND request_source = 'miniapp'
                   AND expires_at > CURRENT_TIMESTAMP
                 FOR UPDATE
            `, [requestId, String(telegramUser.id)]);
            if (!request) return { error: 'Contact request expired. Start again from Telegram.' };
            if (request.challenge_id !== (challengeId || null)) {
                return { error: 'The Telegram QR sign-in request does not match this Mini App.' };
            }
            if (request.contact_error) return { error: request.contact_error };
            if (!request.phone) return { pending: true };

            await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`telegram:${telegramUser.id}`]);
            await tx.get('SELECT pg_advisory_xact_lock(hashtext($1::text))', [`phone:${request.phone}`]);

            let user;
            let credentialsCiphertext = request.credentials_ciphertext;
            let deliveryStatus = request.delivery_status;
            if (request.user_id) {
                user = await tx.get('SELECT * FROM users WHERE id = $1::bigint FOR UPDATE', [request.user_id]);
                if (!user) return { error: 'The Telegram-linked account is no longer available.' };
            } else {
                const linked = await tx.get(`
                    SELECT users.* FROM telegram_user_links
                    JOIN users ON users.id = telegram_user_links.user_id
                    WHERE telegram_user_links.telegram_id = $1::text
                    FOR UPDATE OF users
                `, [String(telegramUser.id)]);
                const phoneVariants = getAccountPhoneVariants(request.phone);
                if (linked) {
                    if (linked.phone && !getAccountPhoneVariants(linked.phone).some(value => phoneVariants.includes(value))) {
                        return { error: 'This Telegram account is linked to a different phone number. Contact support to update it.' };
                    }
                    user = linked;
                    if (!String(linked.phone || '').trim()) {
                        const phoneOwner = await findTelegramPhoneOwner(tx, phoneVariants, linked.id);
                        if (phoneOwner) {
                            return { error: 'This phone number is already registered to another account. Sign in with that account instead.' };
                        }
                        await tx.run(`
                            UPDATE users
                               SET phone = $1::text, updated_at = CURRENT_TIMESTAMP
                             WHERE id = $2::bigint
                        `, [request.phone, linked.id]);
                        user.phone = request.phone;
                        credentialsCiphertext = null;
                        deliveryStatus = 'none';
                    } else {
                        deliveryStatus = request.delivery_status || 'none';
                    }
                } else {
                    const phoneOwner = await findTelegramPhoneOwner(tx, phoneVariants);
                    if (phoneOwner) {
                        const ownerLink = await tx.get(
                            'SELECT telegram_id FROM telegram_user_links WHERE user_id = $1::bigint FOR UPDATE',
                            [phoneOwner.id]
                        );
                        if (ownerLink && String(ownerLink.telegram_id) !== String(telegramUser.id)) {
                            return { error: 'This account is already linked to another Telegram account. Sign in with your existing account instead.' };
                        }
                        user = await tx.get('SELECT * FROM users WHERE id = $1::bigint FOR UPDATE', [phoneOwner.id]);
                        if (!user || String(user.status || 'active').toLowerCase() !== 'active') {
                            return { error: 'This account is not available. Contact support for help.' };
                        }
                        if (!ownerLink) {
                            await tx.run(
                                'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
                                [String(telegramUser.id), user.id, String(telegramUser.username || '')]
                            );
                        }
                        deliveryStatus = 'none';
                        credentialsCiphertext = null;
                    } else {
                        const firstName = String(telegramUser.first_name || '').trim();
                        const fullName = [firstName, telegramUser.last_name].filter(Boolean).join(' ').trim().slice(0, 200);
                        if (!fullName) return { error: 'Telegram did not provide an account name.' };
                        const username = await chooseTelegramAccountUsername(tx, telegramUser);
                        const password = accountAuthConfig.generateTelegramAccountPassword();
                        const passwordHash = await bcrypt.hash(password, 12);
                        credentialsCiphertext = encryptTelegramMiniAppPassword(password);
                        const signupBonus = await getSignupBonusAmount(tx);
                        const result = await tx.run(`
                            INSERT INTO users
                                (fullname, username, phone, email, password, balance, bonus_balance, role, status, permissions,
                                 must_change_password, created_at, updated_at)
                            VALUES ($1::text, $2::text, $3::text, '', $4::text, 0, 0, 'user', 'active', '[]', FALSE,
                                    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                            RETURNING id
                        `, [
                            fullName,
                            username,
                            request.phone,
                            passwordHash
                        ]);
                        const userId = Number(result.id);
                        await recordSignupBonus(tx, userId, username, signupBonus);
                        await tx.run(
                            'INSERT INTO telegram_user_links (telegram_id, user_id, telegram_username) VALUES ($1::text, $2::bigint, $3::text)',
                            [String(telegramUser.id), userId, String(telegramUser.username || '')]
                        );
                        user = await tx.get('SELECT * FROM users WHERE id = $1::bigint', [userId]);
                        deliveryStatus = 'pending';
                    }
                }
                await tx.run(
                    'UPDATE telegram_user_links SET telegram_username = $1::text WHERE telegram_id = $2::text',
                    [String(telegramUser.username || ''), String(telegramUser.id)]
                );
                await tx.run(`
                    UPDATE telegram_miniapp_contact_requests
                       SET user_id = $1::bigint, credentials_ciphertext = $2::text,
                           delivery_status = $3::text, updated_at = CURRENT_TIMESTAMP
                     WHERE request_id = $4::text
                `, [user.id, credentialsCiphertext, deliveryStatus, requestId]);
            }

            if (credentialsCiphertext && (deliveryStatus === 'pending' ||
                (deliveryStatus === 'sending' && Date.now() - new Date(request.delivery_started_at).getTime() > 60000))) {
                await tx.run(`
                    UPDATE telegram_miniapp_contact_requests
                       SET delivery_status = 'sending', delivery_started_at = CURRENT_TIMESTAMP,
                           updated_at = CURRENT_TIMESTAMP
                     WHERE request_id = $1::text
                `, [requestId]);
                return { user, credentialsCiphertext, deliverCredentials: true };
            }
            if (deliveryStatus === 'sending') return { pending: true };
            return { user, deliverCredentials: false };
        });

        if (outcome.error) return res.status(400).json({ success: false, message: outcome.error });
        if (outcome.pending) return res.json({ success: true, pending: true });
        if (outcome.deliverCredentials) {
            try {
                const password = decryptTelegramMiniAppPassword(outcome.credentialsCiphertext);
                await sendTelegramWebAppMessage(settings, telegramUser.id, [
                        'Your account is ready.',
                        `Username: ${outcome.user.username}`,
                        `Phone Number: ${outcome.user.phone}`,
                        `Generated Password: ${password}`,
                        'Keep this message private. You can use these details to sign in on the website.'
                    ].join('\n'), { protectContent: true });
                await dbRunWithRetry(`
                    UPDATE telegram_miniapp_contact_requests
                       SET credentials_ciphertext = NULL, delivery_status = 'sent',
                           updated_at = CURRENT_TIMESTAMP
                     WHERE request_id = $1::text AND delivery_status = 'sending'
                `, [requestId]);
            } catch (error) {
                console.error('[TELEGRAM AUTH] Could not deliver new account credentials:', error.message);
                await dbRunWithRetry(`
                    UPDATE telegram_miniapp_contact_requests
                       SET delivery_status = 'pending', delivery_started_at = NULL,
                           updated_at = CURRENT_TIMESTAMP
                     WHERE request_id = $1::text AND delivery_status = 'sending'
                `, [requestId]);
                return res.status(502).json({
                    success: false,
                    code: 'CREDENTIAL_DELIVERY_FAILED',
                    message: 'The account is ready, but Telegram could not deliver the sign-in details. Tap continue to retry.'
                });
            }
        }

        if (outcome.user.status && String(outcome.user.status).toLowerCase() !== 'active') {
            return res.status(403).json({ success: false, message: 'This account is not available.' });
        }
        if (challengeId) {
            return res.json({
                success: true,
                qrApprovalRequired: true,
                message: 'Your account is ready. Confirm sign-in to this browser.'
            });
        }
        return res.json(await telegramAuthSession(outcome.user));
    } catch (error) {
        console.error('[TELEGRAM AUTH] Mini App contact sign-in failed:', error.message);
        return res.status(500).json({ success: false, message: 'Telegram Mini App sign-in failed.' });
    }
});

app.post('/api/auth/telegram/qr/start', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const settings = await accountAuthConfig.getAccountAuthSettings();
        if (!settings.telegram.enabled || !settings.telegram.miniAppEnabled || !settings.telegram.botUsername) {
            return res.status(503).json({ success: false, message: 'Telegram QR sign-in is not configured.' });
        }
        await ensureTelegramMiniAppAuthTables();
        await dbRunWithRetry(
            `DELETE FROM telegram_login_challenges
              WHERE expires_at <= CURRENT_TIMESTAMP
                 OR consumed_at < CURRENT_TIMESTAMP - INTERVAL '1 day'`
        );
        const challengeId = crypto.randomBytes(32).toString('hex');
        const pollSecret = crypto.randomBytes(32).toString('hex');
        await dbRunWithRetry(`
            INSERT INTO telegram_login_challenges
                (challenge_id, poll_secret_hash, expires_at)
            VALUES ($1::text, $2::text, $3::timestamptz)
        `, [
            challengeId,
            crypto.createHash('sha256').update(pollSecret).digest('hex'),
            new Date(Date.now() + TELEGRAM_LOGIN_CHALLENGE_TTL_MS)
        ]);
        const botUsername = settings.telegram.botUsername.replace(/^@/, '');
        const deepLink = `https://t.me/${encodeURIComponent(botUsername)}?start=qr_${challengeId}`;
        const qrCode = await QRCode.toDataURL(deepLink, {
            width: 280,
            margin: 2,
            errorCorrectionLevel: 'M'
        });
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, challengeId, pollSecret, qrCode, deepLink });
    } catch (error) {
        console.error('[TELEGRAM AUTH] Could not create QR sign-in:', error.message);
        return res.status(500).json({ success: false, message: 'Could not create a Telegram QR sign-in.' });
    }
});

app.post('/api/auth/telegram/qr/status', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const challengeId = String(req.body && req.body.challengeId || '');
        const pollSecret = String(req.body && req.body.pollSecret || '');
        if (!/^[a-f0-9]{64}$/i.test(challengeId) || !/^[a-f0-9]{64}$/i.test(pollSecret)) {
            return res.status(400).json({ success: false, message: 'The Telegram QR sign-in is invalid.' });
        }
        await ensureTelegramMiniAppAuthTables();
        const pollSecretHash = crypto.createHash('sha256').update(pollSecret).digest('hex');
        const challenge = await dbGetWithRetry(`
            SELECT challenge_id, user_id
              FROM telegram_login_challenges
             WHERE challenge_id = $1::text
               AND poll_secret_hash = $2::text
               AND expires_at > CURRENT_TIMESTAMP
               AND consumed_at IS NULL
        `, [challengeId, pollSecretHash]);
        if (!challenge) {
            return res.status(410).json({ success: false, message: 'This Telegram QR sign-in expired. Start a new one.' });
        }
        if (!challenge.user_id) {
            return res.json({ success: true, pending: true });
        }
        const outcome = await dbTransaction(async tx => {
            const locked = await tx.get(`
                SELECT user_id FROM telegram_login_challenges
                 WHERE challenge_id = $1::text
                   AND poll_secret_hash = $2::text
                   AND expires_at > CURRENT_TIMESTAMP
                   AND consumed_at IS NULL
                 FOR UPDATE
            `, [challengeId, pollSecretHash]);
            if (!locked) return null;
            const user = await tx.get('SELECT * FROM users WHERE id = $1::bigint FOR UPDATE', [locked.user_id]);
            if (!user || String(user.status || 'active').toLowerCase() !== 'active') return null;
            await tx.run(
                'UPDATE telegram_login_challenges SET consumed_at = CURRENT_TIMESTAMP WHERE challenge_id = $1::text',
                [challengeId]
            );
            return user;
        });
        if (!outcome) {
            return res.status(410).json({ success: false, message: 'This Telegram QR sign-in has already been used.' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json(await telegramAuthSession(outcome));
    } catch (error) {
        console.error('[TELEGRAM AUTH] Could not complete QR sign-in:', error.message);
        return res.status(500).json({ success: false, message: 'Could not complete Telegram QR sign-in.' });
    }
});

// Create users table if it doesn't exist
void (async () => {
    await runServerSchemaQuery(`
    CREATE TABLE IF NOT EXISTS users (
        id BIGSERIAL PRIMARY KEY,
        fullname VARCHAR(200) NOT NULL,
        username VARCHAR(100) UNIQUE NOT NULL,
        phone VARCHAR(20),
        email VARCHAR(200),
        password VARCHAR(255) NOT NULL,
        balance DECIMAL(10,2) DEFAULT 0,
        city VARCHAR(100),
        address TEXT,
        bank_account VARCHAR(100),
        wallet_account VARCHAR(100),
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )
`, [], '❌ Error creating users table:');
await runServerSchemaQuery(
    'ALTER TABLE users ALTER COLUMN phone DROP NOT NULL',
    [],
    '❌ Could not make users.phone nullable for Telegram Login Widget accounts:'
);
    console.log('✅ Users table ready');
        
    const userColumns = await getTableColumns('users');
    const existingUserColumns = new Set(userColumns.map(column => column.name));
    const requiredUserColumns = [
        ['role', "TEXT DEFAULT 'user'"],
        ['status', "TEXT DEFAULT 'active'"],
        ['permissions', 'TEXT DEFAULT NULL'],
        ['bonus_balance', 'REAL NOT NULL DEFAULT 0'],
        ['coins', 'REAL NOT NULL DEFAULT 0'],
        ['tickets', 'REAL NOT NULL DEFAULT 0'],
        ['spins', 'REAL NOT NULL DEFAULT 0']
    ];
    for (const [name, definition] of requiredUserColumns) {
        if (existingUserColumns.has(name)) continue;
        await runServerSchemaQuery(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${name} ${definition}`, [], `❌ Could not add users.${name} column:`);
        console.log(`✅ Added missing users.${name} column`);
    }

    // Create fund_operations table
    await runServerSchemaQuery(`
            CREATE TABLE IF NOT EXISTS fund_operations (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                operation VARCHAR(20) NOT NULL,
                amount DECIMAL(10,2) NOT NULL,
                reason TEXT,
                admin_username VARCHAR(100),
                old_balance DECIMAL(10,2),
                new_balance DECIMAL(10,2),
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id)
            )
        `, [], '❌ Error creating fund_operations table:');
    console.log('✅ Fund operations table ready');
        
    // Create initial_fund_settings table
    await runServerSchemaQuery(`
            CREATE TABLE IF NOT EXISTS initial_fund_settings (
                id BIGSERIAL PRIMARY KEY,
                enabled BOOLEAN DEFAULT FALSE,
                amount DECIMAL(10,2) DEFAULT 0,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `, [], '❌ Error creating initial_fund_settings table:');
    console.log('✅ Initial fund settings table ready');
    const initialFundSettings = await runServerSchemaQuery('SELECT COUNT(*) AS count FROM initial_fund_settings', []);
    if (Number(initialFundSettings.rows[0].count) === 0) {
        await runServerSchemaQuery('INSERT INTO initial_fund_settings (enabled, amount) VALUES (FALSE, 10000)', [], '❌ Could not create default initial fund settings:');
        console.log('✅ Default initial fund settings created (OFF, 10000 ETB)');
    }
        
    // Create promotions table if it doesn't exist
    await runServerSchemaQuery(`
            CREATE TABLE IF NOT EXISTS promotions (
                id BIGSERIAL PRIMARY KEY,
                title VARCHAR(200) NOT NULL,
                message TEXT NOT NULL,
                message_link_text VARCHAR(100),
                message_link_url TEXT,
                type VARCHAR(20) NOT NULL,
                campaign_category VARCHAR(20) NOT NULL DEFAULT 'announcement',
                popup_style TEXT NOT NULL DEFAULT 'fullscreen',
                popup_on_login INTEGER NOT NULL DEFAULT 1,
                popup_on_homepage INTEGER NOT NULL DEFAULT 1,
                popup_auto_slide INTEGER NOT NULL DEFAULT 1,
                popup_slide_interval INTEGER NOT NULL DEFAULT 12,
                image TEXT,
                images TEXT,
                image_link TEXT,
                button_text VARCHAR(100),
                button_link TEXT,
                sound TEXT,
                popup_background_color TEXT,
                popup_text_color TEXT,
                scrolling_background_color TEXT,
                scrolling_text_color TEXT,
                status VARCHAR(20) DEFAULT 'active',
                start_date DATE NOT NULL,
                end_date DATE NOT NULL,
                views INTEGER DEFAULT 0,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `, [], '❌ Error creating promotions table:');
    console.log('✅ Promotions table ready');
    const promotionColumns = await getTableColumns('promotions');
    const promotionColumnSet = new Set(promotionColumns.map(column => column.name));
    const promotionMigrations = [
                        ['campaign_category', "VARCHAR(20) NOT NULL DEFAULT 'announcement'"],
                        ['message_link_text', 'VARCHAR(100)'],
                        ['message_link_url', 'TEXT'],
                        ['popup_style', "TEXT NOT NULL DEFAULT 'fullscreen'"],
                        ['popup_on_login', 'INTEGER NOT NULL DEFAULT 1'],
                        ['popup_on_homepage', 'INTEGER NOT NULL DEFAULT 1'],
                        ['popup_auto_slide', 'INTEGER NOT NULL DEFAULT 1'],
                        ['popup_slide_interval', 'INTEGER NOT NULL DEFAULT 12'],
                        ['images', 'TEXT'],
                        ['image_link', 'TEXT'],
                        ['button_text', 'VARCHAR(100)'],
                        ['button_link', 'TEXT'],
                        ['popup_background_color', 'TEXT'],
                        ['popup_text_color', 'TEXT'],
                        ['scrolling_background_color', 'TEXT'],
                        ['scrolling_text_color', 'TEXT']
                    ].filter(([name]) => !promotionColumnSet.has(name));
    for (const [name, type] of promotionMigrations) {
        await runServerSchemaQuery(`ALTER TABLE promotions ADD COLUMN IF NOT EXISTS ${name} ${type}`, [], `❌ Error adding promotions.${name}:`);
    }
        
    // Create hero_slides table if it doesn't exist
    await runServerSchemaQuery(`
            CREATE TABLE IF NOT EXISTS hero_slides (
                id BIGSERIAL PRIMARY KEY,
                title VARCHAR(200) NOT NULL,
                description TEXT NOT NULL,
                button_text VARCHAR(100),
                button_link VARCHAR(200),
                image TEXT,
                video TEXT,
                image_scale INTEGER NOT NULL DEFAULT 100,
                image_position_x INTEGER NOT NULL DEFAULT 50,
                image_position_y INTEGER NOT NULL DEFAULT 50,
                image_brightness INTEGER NOT NULL DEFAULT 110,
                image_contrast INTEGER NOT NULL DEFAULT 110,
                image_saturation INTEGER NOT NULL DEFAULT 115,
                status VARCHAR(20) DEFAULT 'active',
                slide_order INTEGER DEFAULT 1,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `, [], '❌ Error creating hero_slides table:');
    const heroSlideColumns = await getTableColumns('hero_slides');
    const heroSlideColumnSet = new Set(heroSlideColumns.map(column => column.name));
    const heroSlideMigrations = [
                        ['video', 'TEXT'],
                        ['image_scale', 'INTEGER NOT NULL DEFAULT 100'],
                        ['image_position_x', 'INTEGER NOT NULL DEFAULT 50'],
                        ['image_position_y', 'INTEGER NOT NULL DEFAULT 50'],
                        ['image_brightness', 'INTEGER NOT NULL DEFAULT 110'],
                        ['image_contrast', 'INTEGER NOT NULL DEFAULT 110'],
                        ['image_saturation', 'INTEGER NOT NULL DEFAULT 115']
                    ].filter(([name]) => !heroSlideColumnSet.has(name));
    for (const [name, type] of heroSlideMigrations) {
        await runServerSchemaQuery(`ALTER TABLE hero_slides ADD COLUMN IF NOT EXISTS ${name} ${type}`, [], `❌ Error adding hero_slides.${name}:`);
    }
    console.log('✅ Hero slides table ready');
        
    // Create leaderboard_settings table
    await runServerSchemaQuery(`
            CREATE TABLE IF NOT EXISTS leaderboard_settings (
                id BIGSERIAL PRIMARY KEY,
                min_rounds_qualify INTEGER DEFAULT 10,
                min_win_rate INTEGER DEFAULT 50,
                max_players_shown INTEGER DEFAULT 10,
                reset_period VARCHAR(20) DEFAULT 'daily',
                ranking_method VARCHAR(20) DEFAULT 'wins',
                show_inactive_players VARCHAR(10) DEFAULT 'no',
                leaderboard_enabled BOOLEAN DEFAULT TRUE,
                point_exchange_amount REAL DEFAULT 1,
                point_limit_amount REAL DEFAULT 0,
                point_limit_period VARCHAR(20) DEFAULT 'daily',
                last_updated TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `, [], '❌ Error creating leaderboard_settings table:');
    console.log('✅ Leaderboard settings table ready');
    await runServerSchemaQuery('ALTER TABLE leaderboard_settings ADD COLUMN IF NOT EXISTS point_exchange_amount REAL DEFAULT 1', [], '❌ Error adding leaderboard point exchange column:');
    await runServerSchemaQuery('ALTER TABLE leaderboard_settings ADD COLUMN IF NOT EXISTS point_limit_amount REAL DEFAULT 0', [], '❌ Error adding leaderboard point limit column:');
    await runServerSchemaQuery("ALTER TABLE leaderboard_settings ADD COLUMN IF NOT EXISTS point_limit_period VARCHAR(20) DEFAULT 'daily'", [], '❌ Error adding leaderboard point limit period column:');
        
    // Create leaderboard_players table
    await runServerSchemaQuery(`
            CREATE TABLE IF NOT EXISTS leaderboard_players (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT,
                username VARCHAR(100) NOT NULL,
                stake_amount INTEGER NOT NULL,
                wins INTEGER DEFAULT 0,
                games INTEGER DEFAULT 0,
                win_rate DECIMAL(5,2) DEFAULT 0,
                prize_amount DECIMAL(10,2) DEFAULT 0,
                rank_position INTEGER,
                status VARCHAR(20) DEFAULT 'active',
                last_played TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )
        `, [], '❌ Error creating leaderboard_players table:');
    console.log('✅ Leaderboard players table ready');
})().catch(error => { throw error; });

// ========================================
// AUTHENTICATION API ENDPOINTS
// ========================================

// POST - User Signup
app.post('/api/auth/signup', async (req, res) => {
    const { fullname, username, password, otp } = req.body;
    const submittedPhone = String(req.body.phone || '').trim();
    const phone = normalizeEthiopianPhone(submittedPhone) || submittedPhone.replace(/[\s()-]/g, '');
    const signupMethod = req.body.signup_method === 'sms' ? 'sms' : 'password';
    const referralCode = String(req.body.referral_code || '').trim().toUpperCase();
    let authOptions;
    try {
        authOptions = await accountAuthConfig.getPublicAccountAuthOptions();
    } catch (error) {
        console.error('[AUTH] Could not load signup configuration:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load sign-up configuration.' });
    }
    if (authOptions.authFormMode === 'telegram-only') {
        return res.status(403).json({ success: false, message: 'Sign-up is available through Telegram only.' });
    }
    
    // Validation
    if (!fullname || !username || !password || (signupMethod === 'sms' && (!phone || !otp))) {
        return res.status(400).json({
            success: false,
            message: 'Complete all required account fields.'
        });
    }
    
    if (username.length < 3) {
        return res.status(400).json({
            success: false,
            message: 'Username must be at least 3 characters'
        });
    }
    
    if (password.length < 6) {
        return res.status(400).json({
            success: false,
            message: 'Password must be at least 6 characters'
        });
    }
    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) {
        return res.status(400).json({ success: false, message: 'Enter a valid phone number with its country calling code.' });
    }

    if (signupMethod === 'sms') {
        if (!authOptions.smsSignupAvailable) {
            return res.status(400).json({ success: false, message: 'SMS verification is not configured.' });
        }
    }
    
    try {
        // Check if username OR phone already exists
        const phoneVariants = getAccountPhoneVariants(phone);
        const phoneCondition = phoneVariants.length
            ? ` OR phone IN (${phoneVariants.map((_, index) => `$${index + 2}`).join(', ')})`
            : '';
        const row = await dbGetWithRetry(
            `SELECT id, username, phone FROM users WHERE username = $1${phoneCondition}`,
            [username, ...phoneVariants]
        );
        
        if (row) {
            if (row.username === username) {
                return res.status(400).json({ success: false, message: 'Username already exists' });
            }
            if (row.phone) {
                return res.status(400).json({ success: false, message: 'Phone number already registered' });
            }
        }
        
        console.log('✅ New user cash balance will start at 0 ETB');
        
        const query = `INSERT INTO users (fullname, username, phone, password, balance, created_at) 
                       VALUES ($1, $2, $3, $4, 0, CURRENT_TIMESTAMP)
                       RETURNING id`;

        await referralAPI.tablesReady;
        const signup = await dbTransaction(async tx => {
            const signupBonus = await getSignupBonusAmount(tx);
            if (signupMethod === 'sms') {
                const verifiedOtp = await tx.get(
                    `SELECT id FROM otps
                     WHERE phone = $1 AND otp = $2 AND purpose = 'signup' AND used = FALSE
                       AND attempts < 5 AND expires_at > NOW()
                     ORDER BY id DESC LIMIT 1`,
                    [phone, String(otp)]
                );
                if (!verifiedOtp) {
                    await tx.run(
                        `UPDATE otps SET attempts = attempts + 1
                         WHERE id = (
                             SELECT id FROM otps WHERE phone = $1 AND purpose = 'signup'
                               AND used = FALSE AND attempts < 5 AND expires_at > NOW()
                             ORDER BY id DESC LIMIT 1
                         )`,
                        [phone]
                    );
                    return null;
                }
                await tx.run('UPDATE otps SET used = TRUE WHERE id = $1', [verifiedOtp.id]);
            }
            const result = await tx.run(query, [fullname, username, phone || null, password]);
            const newId = Number(result.id);
            if (!Number.isSafeInteger(newId) || newId < 1) {
                throw new Error('Account creation did not return a valid user ID');
            }
            await recordSignupBonus(tx, newId, username, signupBonus);
            const referral = await referralAPI.applySignupReferral(tx, newId, referralCode);
            return { newId, referral, signupBonus };
        });
        if (!signup) {
            return res.status(400).json({ success: false, message: 'Invalid or expired verification code.' });
        }

        console.log('✅ User created with ID:', signup.newId, `Bonus wallet: ${signup.signupBonus} ETB`);
        const newId = signup.newId;
        await ensureGameActivityTables();
        const activitySessionId = crypto.randomBytes(16).toString('hex');
        await dbRunWithRetry(
            'INSERT INTO game_activity_sessions (id, user_id, username) VALUES ($1, $2, $3)',
            [activitySessionId, newId, username]
        );
        await dbRunWithRetry(
            `INSERT INTO game_activity_events (user_id, session_id, username, event_type, description)
             VALUES ($1, $2, $3, 'login', 'Account created and signed in')`,
            [newId, activitySessionId, username]
        );
        const createdUser = await dbGetWithRetry(
            'SELECT balance, bonus_balance, coins, tickets, spins FROM users WHERE id = $1',
            [newId]
        );

        // Same session token as a normal sign-in, so a brand new account can
        // use the Fund straight away.
        authToken.sign({ uid: newId, uname: username, sid: activitySessionId, scope: 'app' }, '7d', function(token) {
            res.json({
                success: true,
                message: 'Account created successfully',
                session: token || null,
                user: {
                    id: newId,
                    fullname: fullname,
                    username: username,
                    phone: phone,
                    balance: Number(createdUser && createdUser.balance) || 0,
                    bonus_balance: Number(createdUser && createdUser.bonus_balance) || 0,
                    coins: Number(createdUser && createdUser.coins) || 0,
                    tickets: Number(createdUser && createdUser.tickets) || 0,
                    spins: Number(createdUser && createdUser.spins) || 0,
                    email: '',
                    referral_rewarded: signup.referral.rewarded
                }
            });
        });
    } catch (err) {
        console.error('❌ Error creating user:', err.message);
        return res.status(err.status || 500).json({
            success: false,
            message: err.status === 400 ? err.message : 'Failed to create account: ' + err.message
        });
    }
});

// POST - User Login
app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body;
    try {
        const options = await accountAuthConfig.getPublicAccountAuthOptions();
        if (options.authFormMode === 'telegram-only') {
            return res.status(403).json({ success: false, message: 'Password sign-in is disabled. Continue with Telegram.' });
        }
    } catch (error) {
        console.error('[AUTH] Could not load login configuration:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load sign-in configuration.' });
    }
    
    if (!username || !password) {
        return res.status(400).json({
            success: false,
            message: 'All fields are required'
        });
    }
    
    // Find user by username or phone
    const query = `SELECT * FROM users WHERE username = $1 OR phone = $2`;
    
    try {
        await agentChildStore.ensureSchema();
        const user = await dbGetWithRetry(query, [username, username]);
        
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Invalid username/phone or password'
            });
        }
        
        // Support legacy plain-text accounts and the SHA-256 hashes used by admin resets.
        if (!await playerPasswordMatches(user.password, password)) {
            return res.status(401).json({
                success: false,
                message: 'Invalid username/phone or password'
            });
        }
        
        console.log('✅ User logged in:', user.username);
        await ensureGameActivityTables();
        const activitySessionId = crypto.randomBytes(16).toString('hex');
        await dbRunWithRetry(
            'INSERT INTO game_activity_sessions (id, user_id, username) VALUES ($1, $2, $3)',
            [activitySessionId, user.id, user.username]
        );
        await dbRunWithRetry(
            `INSERT INTO game_activity_events (user_id, session_id, username, event_type, description)
             VALUES ($1, $2, $3, 'login', 'Player signed in')`,
            [user.id, activitySessionId, user.username]
        );

        // A session token so pages that act on this user's behalf (Fund chat,
        // receipts) never have to ask for the password again.
        authToken.sign({ uid: user.id, uname: user.username, sid: activitySessionId, scope: 'app' }, '7d', function(token) {
            res.json({
                success: true,
                message: 'Login successful',
                session: token || null,
                user: {
                    id: user.id,
                    fullname: user.fullname,
                    username: user.username,
                    phone: user.phone,
                    balance: user.balance,
                    bonus_balance: user.bonus_balance || 0,
                    coins: user.coins || 0,
                    tickets: user.tickets || 0,
                    spins: user.spins || 0,
                    email: user.email || '',
                    mustChangePassword: user.must_change_password === true
                }
            });
        });
    } catch (err) {
        console.error('❌ Error finding user:', err.message);
        return res.status(500).json({
            success: false,
            message: 'Database error: ' + err.message
        });
    }
});

app.post('/api/auth/reset-password', async (req, res) => {
    try {
        const options = await accountAuthConfig.getPublicAccountAuthOptions();
        if (options.authFormMode === 'telegram-only') {
            return res.status(403).json({ success: false, message: 'Password reset is disabled while Telegram-only sign-in is active.' });
        }
    } catch (error) {
        console.error('[AUTH] Could not load reset configuration:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load password-reset configuration.' });
    }
    const submittedPhone = String(req.body.phone || '').trim();
    const phone = normalizeEthiopianPhone(submittedPhone) || submittedPhone.replace(/[\s()-]/g, '');
    const otp = String(req.body.otp || '').trim();
    const newPassword = String(req.body.newPassword || '');
    if (!phone || !otp || newPassword.length < 6) {
        return res.status(400).json({ success: false, message: 'Enter the phone, verification code, and a password of at least 6 characters.' });
    }

    try {
        const passwordHash = crypto.createHash('sha256').update(newPassword).digest('hex');
        const result = await dbTransaction(async tx => {
            const verifiedOtp = await tx.get(
                `SELECT id FROM otps
                 WHERE phone = $1 AND otp = $2 AND purpose = 'reset' AND used = FALSE
                   AND attempts < 5 AND expires_at > NOW()
                 ORDER BY id DESC LIMIT 1`,
                [phone, otp]
            );
            if (!verifiedOtp) {
                await tx.run(
                    `UPDATE otps SET attempts = attempts + 1
                     WHERE id = (
                         SELECT id FROM otps WHERE phone = $1 AND purpose = 'reset'
                           AND used = FALSE AND attempts < 5 AND expires_at > NOW()
                         ORDER BY id DESC LIMIT 1
                     )`,
                    [phone]
                );
                return false;
            }
            const phoneVariants = getAccountPhoneVariants(phone);
            const user = await tx.get(
                `SELECT id FROM users WHERE phone IN (${phoneVariants.map((_, index) => `$${index + 1}`).join(', ')})
                 ORDER BY id LIMIT 1`,
                phoneVariants
            );
            if (!user) return false;
            const update = await tx.run(
                'UPDATE users SET password = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [passwordHash, user.id]
            );
            if (!update.changes) return false;
            await tx.run('UPDATE otps SET used = TRUE WHERE id = $1', [verifiedOtp.id]);
            return true;
        });
        if (!result) {
            return res.status(400).json({ success: false, message: 'Invalid or expired code, or phone number is not registered.' });
        }
        return res.json({ success: true, message: 'Password reset successfully. You can now sign in.' });
    } catch (error) {
        console.error('[AUTH] Could not reset password:', error.message);
        return res.status(500).json({ success: false, message: 'Could not reset the password. Please try again.' });
    }
});

app.post('/api/auth/password-reset-link/validate', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = typeof (req.body && req.body.token) === 'string' ? req.body.token.trim() : '';
    if (!/^[a-f0-9]{64}$/i.test(token)) {
        return res.status(400).json({ success: false, message: 'This password reset link is invalid or expired.' });
    }
    try {
        const options = await accountAuthConfig.getPublicAccountAuthOptions();
        if (options.authFormMode === 'telegram-only') {
            return res.status(403).json({ success: false, message: 'Password reset is disabled while Telegram-only sign-in is active.' });
        }
        await ensureAccountPasswordResetLinksTable();
        const resetLink = await dbGetWithRetry(`SELECT u.phone
            FROM account_password_reset_links r
            JOIN users u ON u.id = r.user_id
            WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > $2`, [
            crypto.createHash('sha256').update(token).digest('hex'),
            Date.now()
        ]);
        if (!resetLink) {
            return res.status(400).json({ success: false, message: 'This password reset link is invalid or expired.' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, phone: resetLink.phone });
    } catch (error) {
        console.error('[AUTH] Could not validate password reset link:', error.message);
        return res.status(500).json({ success: false, message: 'Could not validate this password reset link.' });
    }
});

app.post('/api/auth/password-reset-link/complete', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const token = typeof (req.body && req.body.token) === 'string' ? req.body.token.trim() : '';
    const newPassword = typeof (req.body && req.body.newPassword) === 'string' ? req.body.newPassword : '';
    const confirmPassword = typeof (req.body && req.body.confirmPassword) === 'string' ? req.body.confirmPassword : '';
    if (!/^[a-f0-9]{64}$/i.test(token)) {
        return res.status(400).json({ success: false, message: 'This password reset link is invalid or expired.' });
    }
    if (newPassword.length < 6 || newPassword.length > 256) {
        return res.status(400).json({ success: false, message: 'Password must be 6–256 characters.' });
    }
    if (newPassword !== confirmPassword) {
        return res.status(400).json({ success: false, message: 'The new password and confirmation do not match.' });
    }
    try {
        const options = await accountAuthConfig.getPublicAccountAuthOptions();
        if (options.authFormMode === 'telegram-only') {
            return res.status(403).json({ success: false, message: 'Password reset is disabled while Telegram-only sign-in is active.' });
        }
        await ensureAccountPasswordResetLinksTable();
        const passwordHash = crypto.createHash('sha256').update(newPassword).digest('hex');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const updated = await dbTransaction(async tx => {
            const resetLink = await tx.get(`SELECT id, user_id
                FROM account_password_reset_links
                WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2`, [tokenHash, Date.now()]);
            if (!resetLink) return false;
            const result = await tx.run(
                'UPDATE users SET password = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [passwordHash, resetLink.user_id]
            );
            if (!result.changes) return false;
            await tx.run(`UPDATE account_password_reset_links SET used_at = CURRENT_TIMESTAMP
                WHERE id = $1 AND used_at IS NULL`, [resetLink.id]);
            await tx.run(`UPDATE account_password_reset_links SET used_at = CURRENT_TIMESTAMP
                WHERE user_id = $1 AND id <> $2 AND used_at IS NULL`, [resetLink.user_id, resetLink.id]);
            return true;
        });
        if (!updated) {
            return res.status(400).json({ success: false, message: 'This password reset link is invalid or expired.' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, message: 'Password reset successfully. You can now sign in.' });
    } catch (error) {
        console.error('[AUTH] Could not complete password reset link:', error.message);
        return res.status(500).json({ success: false, message: 'Could not reset the password. Please try again.' });
    }
});

// POST - Logout Confirmation - Check if user can safely logout
app.post('/api/auth/logout-confirm', async (req, res) => {
    try {
        const { userId } = req.body;
        
        if (!userId) {
            return res.json({ success: false, message: 'User ID required' });
        }
        
        console.log(`🚪 [LOGOUT CONFIRM] Checking logout status for user ${userId}`);
        
        // Get user from database
        const user = await dbGetWithRetry('SELECT * FROM users WHERE id = $1', [userId]);
        
        if (!user) {
            return res.json({ success: false, message: 'User not found' });
        }
        
        // Check for pending withdrawals
        const withdrawalResult = await dbGetWithRetry(
            `SELECT COUNT(*) AS count FROM withdrawals WHERE user_id = $1 AND status = 'pending'`,
            [userId]
        );
        const pendingWithdrawals = withdrawalResult ? withdrawalResult.count : 0;
        
        // Check for pending deposits
        const depositResult = await dbGetWithRetry(
            `SELECT COUNT(*) AS count FROM deposits WHERE user_id = $1 AND status = 'pending'`,
            [userId]
        );
        const pendingDeposits = depositResult ? depositResult.count : 0;
        
        await ensureGameActivityTables();
        const activeGameResult = await dbGetWithRetry(
            `SELECT COUNT(*) AS count FROM game_activity_sessions
             WHERE user_id = $1 AND ended_at IS NULL AND current_game IS NOT NULL
               AND CAST(last_seen AS TIMESTAMPTZ) >= NOW() - INTERVAL '2 minutes'`,
            [userId]
        );
        const activeGames = activeGameResult ? activeGameResult.count : 0;
        
        const warnings = [];
        if (pendingWithdrawals > 0) {
            warnings.push(`You have ${pendingWithdrawals} pending withdrawal request(s). They will remain pending after logout.`);
        }
        if (pendingDeposits > 0) {
            warnings.push(`You have ${pendingDeposits} pending deposit request(s). They will remain pending after logout.`);
        }
        if (activeGames > 0) {
            warnings.push(`You have ${activeGames} active game session(s). You may lose progress if you logout now.`);
        }
        
        res.json({
            success: true,
            canLogout: true,
            warnings: warnings,
            counts: {
                pendingWithdrawals: pendingWithdrawals,
                pendingDeposits: pendingDeposits,
                activeGames: activeGames
            }
        });
    } catch (error) {
        console.error('❌ Logout confirm error:', error);
        res.json({ success: false, message: 'Server error: ' + error.message });
    }
});

// GET - Fetch all users for dashboard
app.get('/api/auth/users', async (req, res) => {
    const query = `SELECT id, fullname, username, phone, email, balance, bonus_balance, coins, tickets, spins, city, address, 
                   bank_account, wallet_account, created_at, updated_at 
                   FROM users ORDER BY created_at DESC`;
    
    try {
        const rows = await dbAllWithRetry(query, []);
        console.log('✅ Fetched', rows.length, 'users');
        res.json({
            success: true,
            data: rows,
            count: rows.length
        });
    } catch (err) {
        console.error('❌ Error fetching users:', err.message);
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// GET - Fetch single user
app.get('/api/auth/user/:id', async (req, res) => {
    const { id } = req.params;
    
    const query = `SELECT id, fullname, username, phone, email, balance, bonus_balance, coins, tickets, spins, city, address, 
                   bank_account, wallet_account, created_at, updated_at 
                   FROM users WHERE id = $1`;
    
    try {
        const user = await dbGetWithRetry(query, [id]);
        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }
        
        res.json({
            success: true,
            user: user
        });
    } catch (err) {
        console.error('❌ Error fetching user:', err.message);
        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.get('/api/profile/me', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    const userId = Number(claims && claims.uid);
    if (!Number.isSafeInteger(userId) || userId < 1) {
        return res.status(401).json({ success: false, message: 'Sign in to load your profile.' });
    }

    try {
        const user = await dbGetWithRetry(
            `SELECT id, fullname, username, phone, email, balance, bonus_balance, coins, tickets, spins, city, address,
                    bank_account, wallet_account, created_at, updated_at
             FROM users WHERE id = $1`,
            [userId]
        );
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, user });
    } catch (error) {
        console.error('Could not load the signed-in player profile from PostgreSQL:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load your profile.' });
    }
});

app.post('/api/auth/update-profile', async (req, res) => {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) {
        return res.status(401).json({ success: false, message: 'Sign in to update profile information.' });
    }

    const userId = Number(claims.uid);
    if (req.body.userId != null && Number(req.body.userId) !== userId) {
        return res.status(403).json({ success: false, message: 'You can only update your own profile.' });
    }

    const fieldLimits = { email: 254, phone: 16, city: 100, address: 2000, bank_account: 100, wallet_account: 100 };
    const fields = Object.keys(fieldLimits).filter(field => req.body[field] !== undefined);
    if (!fields.length) {
        return res.status(400).json({ success: false, message: 'Provide at least one profile field to update.' });
    }
    for (const field of fields) {
        if (typeof req.body[field] !== 'string' || req.body[field].length > fieldLimits[field]) {
            return res.status(400).json({
                success: false,
                message: `${field.replace('_', ' ')} must be text no longer than ${fieldLimits[field]} characters.`
            });
        }
    }
    if (fields.includes('phone') && req.body.phone !== '' && !/^\+[1-9]\d{7,14}$/.test(req.body.phone.trim())) {
        return res.status(400).json({ success: false, message: 'Enter a valid phone number with its country calling code.' });
    }
    if (fields.includes('email') && req.body.email.trim() !== '' &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.body.email.trim())) {
        return res.status(400).json({ success: false, message: 'Enter a valid email address or leave it blank.' });
    }

    try {
        if (fields.includes('phone') && req.body.phone.trim()) {
            const phoneVariants = getAccountPhoneVariants(req.body.phone.trim());
            const existingPhone = await dbGetWithRetry(
                `SELECT id FROM users WHERE phone IN (${phoneVariants.map((_, index) => `$${index + 1}`).join(', ')})
                 AND id <> $${phoneVariants.length + 1}`,
                [...phoneVariants, userId]
            );
            if (existingPhone) {
                return res.status(409).json({ success: false, message: 'Phone number already registered.' });
            }
        }
        const assignments = fields.map((field, index) => `${field} = $${index + 1}`);
        const values = fields.map(field => {
            const value = req.body[field].trim();
            return field === 'phone' && !value ? null : value;
        });
        await dbRunWithRetry(`UPDATE users SET ${assignments.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${values.length + 1}`, [...values, userId]);

        const user = await dbGetWithRetry(
            'SELECT id, username, email, phone, city, address, bank_account, wallet_account FROM users WHERE id = $1',
            [userId]
        );
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        return res.json({ success: true, message: 'Profile updated successfully.', user });
    } catch (error) {
        console.error('Could not update player profile:', error.message);
        return res.status(500).json({ success: false, message: 'Could not save profile information.' });
    }
});

app.post('/api/auth/change-password', async (req, res) => {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) {
        return res.status(401).json({ success: false, message: 'Sign in to change your password.' });
    }

    const userId = Number(claims.uid);
    const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';
    if (newPassword.length < 6 || newPassword.length > 256) {
        return res.status(400).json({ success: false, message: 'Choose a password of 6–256 characters.' });
    }
    if (newPassword !== confirmPassword) {
        return res.status(400).json({ success: false, message: 'The new password and confirmation do not match.' });
    }
    if (currentPassword === newPassword) {
        return res.status(400).json({ success: false, message: 'Choose a new password that differs from your current password.' });
    }

    try {
        await agentChildStore.ensureSchema();
        const user = await dbGetWithRetry(
            'SELECT password, COALESCE(must_change_password, FALSE) AS must_change_password FROM users WHERE id = $1',
            [userId]
        );
        const mustChangePassword = user && user.must_change_password === true;
        if (!user || (currentPassword
            ? !await playerPasswordMatches(user.password, currentPassword)
            : !mustChangePassword)) {
            return res.status(400).json({ success: false, message: 'Your current password is incorrect.' });
        }
        const passwordHash = await bcrypt.hash(newPassword, 12);
        const update = await dbRunWithRetry(
            `UPDATE users SET password = $1, must_change_password = FALSE, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2 AND password = $3`,
            [passwordHash, userId, user.password]
        );
        if (!update.rowCount) {
            return res.status(409).json({ success: false, message: 'Your password changed in another session. Sign in again.' });
        }
        res.json({ success: true, message: 'Password changed successfully.' });
    } catch (error) {
        console.error('Could not change player password:', error.message);
        res.status(500).json({ success: false, message: 'Could not change your password. Please try again.' });
    }
});

let payoutAccountsTableReady;
function ensurePayoutAccountsTable() {
    if (!payoutAccountsTableReady) {
        payoutAccountsTableReady = dbRunWithRetry(`CREATE TABLE IF NOT EXISTS player_payout_accounts (
                    id SERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            account_type TEXT NOT NULL CHECK (account_type IN ('bank', 'wallet')),
            provider_name TEXT NOT NULL,
            holder_name TEXT NOT NULL,
            account_number TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id),
            UNIQUE (user_id, account_type, provider_name, account_number)
        )`).catch(error => {
            payoutAccountsTableReady = null;
            throw error;
        });
    }
    return payoutAccountsTableReady;
}

app.get('/api/player/payout-accounts', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims || !Number.isInteger(Number(claims.uid)) || Number(claims.uid) < 1) {
        return res.status(401).json({ success: false, message: 'Sign in to view saved payout accounts.' });
    }
    try {
        await ensurePayoutAccountsTable();
        const accounts = await dbAllWithRetry(
            `SELECT id, account_type, provider_name, holder_name, account_number, created_at
             FROM player_payout_accounts WHERE user_id = $1 ORDER BY id DESC`,
            [Number(claims.uid)]
        );
        return res.json({ success: true, accounts: accounts || [] });
    } catch (error) {
        console.error('Could not load player payout accounts:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load saved payout accounts.' });
    }
});

app.post('/api/player/payout-accounts', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims || !Number.isInteger(Number(claims.uid)) || Number(claims.uid) < 1) {
        return res.status(401).json({ success: false, message: 'Sign in to save a payout account.' });
    }

    const accountType = String(req.body.accountType || '').trim().toLowerCase();
    const providerName = String(req.body.providerName || '').trim();
    const holderName = String(req.body.holderName || '').trim();
    const accountNumber = String(req.body.accountNumber || '').trim();
    if (!['bank', 'wallet'].includes(accountType) ||
        !providerName || providerName.length > 80 ||
        !holderName || holderName.length > 100 ||
        !accountNumber || accountNumber.length > 80) {
        return res.status(400).json({
            success: false,
            message: 'Choose a bank or wallet and enter its provider, holder name, and account number.'
        });
    }

    try {
        await ensurePayoutAccountsTable();
        await dbRunWithRetry(
            `INSERT INTO player_payout_accounts (user_id, account_type, provider_name, holder_name, account_number)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (user_id, account_type, provider_name, account_number) DO NOTHING
             RETURNING id`,
            [Number(claims.uid), accountType, providerName, holderName, accountNumber]
        );
        return res.status(201).json({ success: true, message: 'Payout account saved.' });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({ success: false, message: 'This payout account is already saved.' });
        }
        console.error('Could not save player payout account:', error.message);
        return res.status(500).json({ success: false, message: 'Could not save this payout account.' });
    }
});

app.delete('/api/player/payout-accounts/:id', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims || !Number.isInteger(Number(claims.uid)) || Number(claims.uid) < 1) {
        return res.status(401).json({ success: false, message: 'Sign in to remove a payout account.' });
    }
    const accountId = Number(req.params.id);
    if (!Number.isInteger(accountId) || accountId < 1) {
        return res.status(400).json({ success: false, message: 'Choose a valid payout account.' });
    }
    try {
        await ensurePayoutAccountsTable();
        const result = await dbRunWithRetry(
            'DELETE FROM player_payout_accounts WHERE id = $1 AND user_id = $2',
            [accountId, Number(claims.uid)]
        );
        if (!result.changes) return res.status(404).json({ success: false, message: 'Payout account not found.' });
        return res.json({ success: true, message: 'Payout account removed.' });
    } catch (error) {
        console.error('Could not remove player payout account:', error.message);
        return res.status(500).json({ success: false, message: 'Could not remove this payout account.' });
    }
});

// PUT - Update user balance
app.put('/api/auth/user/:id/balance', async (req, res) => {
    const { id } = req.params;
    const { balance } = req.body;
    
    if (balance === undefined) {
        return res.status(400).json({
            success: false,
            message: 'Balance is required'
        });
    }
    
    const query = `UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`;
    
    try {
        await dbRunWithRetry(query, [balance, id]);
        console.log('✅ User balance updated');
        res.json({
            success: true,
            message: 'Balance updated successfully'
        });
    } catch (err) {
        console.error('❌ Error updating balance:', err.message);
        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// POST - Apply a relative balance change (deduct a stake, credit a refund).
//
// components/wallet-sync.js posts here to take a player's stake, but the route
// only existed on the old port-9527 server, so on this server it 404ed and the
// stake was silently never taken. Bingo books its cards through that component,
// which is why its stakes were never charged while the fund still credited
// 10% of them. Applied as a delta inside a transaction so a concurrent update
// cannot clobber the new value.
app.post('/api/game/update-balance', async (req, res) => {
    const { userId, amount, type, description, gameType } = req.body || {};
    const delta = parseFloat(amount);

    if (!userId) {
        return res.status(400).json({ success: false, message: 'userId is required' });
    }
    if (!Number.isFinite(delta) || delta === 0) {
        return res.status(400).json({ success: false, message: 'amount must be a non-zero number' });
    }

    const isDeduct = String(type || '').toUpperCase() !== 'ADD';
    
    try {
        await ensureGameActivityTables();
        await ensureGameRiskLimits();
        const user = await dbGetWithRetry('SELECT balance, username FROM users WHERE id = $1', [userId]);
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        const oldBalance = parseFloat(user.balance) || 0;
        const newBalance = Math.round((isDeduct ? oldBalance - delta : oldBalance + delta) * 100) / 100;
        if (isDeduct && newBalance < 0) {
            return res.status(400).json({
                success: false,
                code: 'INSUFFICIENT_BALANCE',
                message: 'Insufficient balance',
                oldBalance,
                amount: Math.abs(delta)
            });
        }
        const normalizedGame = typeof gameType === 'string' ? gameType.trim().slice(0, 100) : 'Game';
        const activityDescription = typeof description === 'string' ? description.trim().slice(0, 500) : '';
        const riskGameKey = normalizeRiskGameKey(normalizedGame);

        const transactionResult = await dbTransaction(async (tx) => {
            if (isDeduct && riskGameKey) {
                const riskError = await getGenericGameRiskRejection(tx, userId, riskGameKey, Math.abs(delta));
                if (riskError) return { riskError };
            }
            await tx.run('UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [newBalance, userId]);
            await tx.run(
                `INSERT INTO fund_operations (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                 VALUES ($1, $2, $3, $4, 'system', $5, $6, CURRENT_TIMESTAMP)`,
                [userId, isDeduct ? 'GAME_STAKE' : 'GAME_CREDIT',
                 isDeduct ? -Math.abs(delta) : Math.abs(delta),
                 activityDescription || (normalizedGame ? normalizedGame + (isDeduct ? ' stake' : ' payout') : 'Game transaction'),
                 oldBalance, newBalance]
            );
            const activitySession = await tx.get(
                `SELECT id FROM game_activity_sessions
                 WHERE user_id = $1 AND ended_at IS NULL
                 ORDER BY last_seen DESC LIMIT 1`,
                [userId]
            );
            if (activitySession) {
                await tx.run(
                    'UPDATE game_activity_sessions SET last_seen = CURRENT_TIMESTAMP, current_game = $1 WHERE id = $2',
                    [normalizedGame || 'Game', activitySession.id]
                );
            }
            await tx.run(
                `INSERT INTO game_activity_events
                 (user_id, session_id, username, event_type, game_type, amount, description)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [userId, activitySession ? activitySession.id : null, user.username,
                    isDeduct ? 'game_stake' : 'game_payout', normalizedGame || 'Game',
                    Math.abs(delta), activityDescription || (isDeduct ? 'Game stake' : 'Game payout')]
            );
            return { riskError: null };
        });
        if (transactionResult && transactionResult.riskError) {
            return res.status(409).json({ success: false, message: transactionResult.riskError, code: 'GAME_RISK_LIMIT' });
        }
        
        console.log('✅ ' + (isDeduct ? 'Deducted' : 'Credited') + ' ' + delta + ' ETB for user ' + userId);
        res.json({ success: true, oldBalance, newBalance, amount: delta });
    } catch (err) {
        console.error('❌ Error updating balance:', err.message);
        return res.status(500).json({ success: false, message: err.message });
    }
});

// GET - Read a player's current balance. wallet-sync.js polls this to refresh
// the header; it was a 404 here for the same reason as the route above.
app.get('/api/game/balance/:userId', async (req, res) => {
    try {
        const user = await dbGetWithRetry('SELECT balance FROM users WHERE id = $1', [req.params.userId]);
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });
        res.json({ success: true, balance: parseFloat(user.balance) || 0 });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
});

// DELETE - Delete user
app.delete('/api/auth/user/:id', async (req, res) => {
    const { id } = req.params;
    
    try {
        await dbRunWithRetry('DELETE FROM users WHERE id = $1', [id]);
        console.log('✅ User deleted');
        res.json({
            success: true,
            message: 'User deleted successfully'
        });
    } catch (err) {
        console.error('❌ Error deleting user:', err.message);
        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

let rootFinanceTablesReady;
function ensureRootFinanceTables() {
    if (!rootFinanceTablesReady) {
        rootFinanceTablesReady = (async () => {
            await dbModule.pool.query(`
                CREATE TABLE IF NOT EXISTS fund_operations (
                    id BIGSERIAL PRIMARY KEY,
                    user_id BIGINT NOT NULL REFERENCES users(id),
                    operation VARCHAR(20) NOT NULL,
                    amount DECIMAL(10,2) NOT NULL,
                    reason TEXT,
                    admin_username VARCHAR(100),
                    old_balance DECIMAL(10,2),
                    new_balance DECIMAL(10,2),
                    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await dbModule.pool.query(`
                CREATE TABLE IF NOT EXISTS initial_fund_settings (
                    id BIGSERIAL PRIMARY KEY,
                    enabled BOOLEAN DEFAULT FALSE,
                    amount DECIMAL(10,2) DEFAULT 0,
                    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
                )
            `);
        })().catch(error => {
            rootFinanceTablesReady = null;
            throw error;
        });
    }
    return rootFinanceTablesReady;
}

// GET - Get initial fund settings
app.get('/api/admin/initial-fund-settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Only Root Admin or Admin can view initial fund settings.' });
    }
    try {
        await ensureRootFinanceTables();
        const settings = await dbModule.dbGet(
            'SELECT * FROM initial_fund_settings ORDER BY id DESC LIMIT 1'
        );
        return res.json({
            success: true,
            settings: settings
                ? {
                    enabled: settings.enabled === true || Number(settings.enabled) === 1,
                    amount: Number(settings.amount) || 0
                }
                : { enabled: false, amount: 10000 }
        });
    } catch (error) {
        console.error('Could not fetch initial fund settings:', error);
        return res.status(500).json({ success: false, message: 'Could not load initial fund settings.' });
    }
});

// POST - Save initial fund settings
app.post('/api/admin/initial-fund-settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Only Root Admin or Admin can change initial fund settings.' });
    }
    const { enabled, amount } = req.body || {};
    if (typeof enabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Choose whether initial funds are enabled.' });
    }
    const parsedAmount = Number(amount);

    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
        return res.status(400).json({
            success: false,
            message: 'Invalid amount'
        });
    }
    
    let client;
    let transactionStarted = false;
    try {
        await ensureRootFinanceTables();
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const result = await client.query(
            'SELECT id FROM initial_fund_settings ORDER BY id DESC LIMIT 1 FOR UPDATE'
        );
        if (result.rows.length) {
            await client.query(
                'UPDATE initial_fund_settings SET enabled = $1, amount = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
                [enabled, parsedAmount, result.rows[0].id]
            );
        } else {
            await client.query(
                'INSERT INTO initial_fund_settings (enabled, amount) VALUES ($1, $2)',
                [enabled, parsedAmount]
            );
        }
        await client.query('COMMIT');
        transactionStarted = false;
        console.log(`Initial fund settings updated: ${enabled ? 'ON' : 'OFF'}, ${parsedAmount} ETB`);
        return res.json({ success: true, message: 'Settings updated successfully' });
    } catch (error) {
        if (client && transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back initial fund settings transaction:', rollbackError);
            }
        }
        console.error('Could not save initial fund settings:', error);
        return res.status(500).json({ success: false, message: 'Could not save initial fund settings.' });
    } finally {
        if (client) client.release();
    }
});

let sportPredictionSettingsReady;
async function ensureSportPredictionSettingsTable() {
    if (!sportPredictionSettingsReady) {
        sportPredictionSettingsReady = (async () => {
            await db.query(`CREATE TABLE IF NOT EXISTS sport_settings (
                id SERIAL PRIMARY KEY,
                scope_type TEXT NOT NULL,
                scope_value TEXT NOT NULL,
                rtp_target REAL DEFAULT 95.0,
                profit_margin REAL DEFAULT 5.0,
                min_bet REAL DEFAULT 1.0,
                max_bet REAL DEFAULT 10000.0,
                auto_adjust_enabled BOOLEAN DEFAULT FALSE,
                auto_target_rtp REAL DEFAULT 95.0,
                auto_step REAL DEFAULT 1.0,
                commission REAL DEFAULT 0.0,
                is_enabled BOOLEAN DEFAULT TRUE,
                display_name TEXT,
                sport_code TEXT,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            )`);
            await db.query('ALTER TABLE sport_settings ADD COLUMN IF NOT EXISTS display_name TEXT');
            await db.query('ALTER TABLE sport_settings ADD COLUMN IF NOT EXISTS sport_code TEXT');
            await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sport_settings_scope
                ON sport_settings(scope_type, scope_value)`);
        })().catch(error => {
            sportPredictionSettingsReady = null;
            throw error;
        });
    }
    return sportPredictionSettingsReady;
}

app.get('/api/admin/sport-prediction/settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Not authorized to manage sport prediction settings.' });
    }
    try {
        await ensureSportPredictionSettingsTable();
        const result = await db.query(`SELECT scope_type, scope_value, rtp_target, profit_margin,
                min_bet, max_bet, auto_adjust_enabled, auto_target_rtp, auto_step,
                commission, is_enabled, display_name, sport_code
            FROM sport_settings
            WHERE scope_type IN ('global', 'sport', 'league')
            ORDER BY scope_type, scope_value`);
        const rows = Array.isArray(result.rows) ? result.rows : [];
        return res.json({
            success: true,
            settings: {
                global: rows.find(row => row.scope_type === 'global' && row.scope_value === 'global') || null,
                sports: rows.filter(row => row.scope_type === 'sport'),
                leagues: rows.filter(row => row.scope_type === 'league')
            }
        });
    } catch (error) {
        console.error('[ROOT SPORT PREDICTION] Could not load settings:', error);
        return res.status(500).json({ success: false, message: 'Could not load sport prediction settings.' });
    }
});

app.put('/api/admin/sport-prediction/settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Not authorized to manage sport prediction settings.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sports = body.sports;
    const leagues = body.leagues;
    const numberValue = value => {
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    };
    const validEntries = entries => Array.isArray(entries) && entries.every(entry =>
        entry && typeof entry.id === 'string' && /^[a-z0-9][a-z0-9-]{0,119}$/i.test(entry.id) &&
        typeof entry.enabled === 'boolean' &&
        ['rtp', 'margin'].every(key => numberValue(entry[key]) !== null) &&
        (entry.minBet === undefined || numberValue(entry.minBet) !== null) &&
        (entry.maxBet === undefined || numberValue(entry.maxBet) !== null) &&
        (entry.commission === undefined || numberValue(entry.commission) !== null)
    );
    if (typeof body.globalEnabled !== 'boolean' ||
        !['defaultRTP', 'defaultMargin', 'minBet', 'maxBet', 'autoTargetRTP', 'autoStep']
            .every(key => numberValue(body[key]) !== null) ||
        typeof body.autoAdjustEnabled !== 'boolean' ||
        !validEntries(sports) || !validEntries(leagues)) {
        return res.status(400).json({ success: false, message: 'Invalid sport prediction settings.' });
    }

    let client;
    try {
        await ensureSportPredictionSettingsTable();
        client = await db.connect();
        await client.query('BEGIN');
        const upsert = async (scopeType, scopeValue, setting, displayName, sportCode) => {
            await client.query(`INSERT INTO sport_settings (
                    scope_type, scope_value, rtp_target, profit_margin, min_bet, max_bet,
                    auto_adjust_enabled, auto_target_rtp, auto_step, commission, is_enabled,
                    display_name, sport_code, updated_at
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CURRENT_TIMESTAMP)
                ON CONFLICT (scope_type, scope_value) DO UPDATE SET
                    rtp_target = EXCLUDED.rtp_target,
                    profit_margin = EXCLUDED.profit_margin,
                    min_bet = EXCLUDED.min_bet,
                    max_bet = EXCLUDED.max_bet,
                    auto_adjust_enabled = EXCLUDED.auto_adjust_enabled,
                    auto_target_rtp = EXCLUDED.auto_target_rtp,
                    auto_step = EXCLUDED.auto_step,
                    commission = EXCLUDED.commission,
                    is_enabled = EXCLUDED.is_enabled,
                    display_name = EXCLUDED.display_name,
                    sport_code = EXCLUDED.sport_code,
                    updated_at = CURRENT_TIMESTAMP`,
            [
                scopeType,
                scopeValue,
                numberValue(setting.rtp),
                numberValue(setting.margin),
                numberValue(setting.minBet !== undefined ? setting.minBet : body.minBet),
                numberValue(setting.maxBet !== undefined ? setting.maxBet : body.maxBet),
                scopeType === 'global' ? body.autoAdjustEnabled : false,
                numberValue(scopeType === 'global' ? body.autoTargetRTP : setting.rtp),
                numberValue(scopeType === 'global' ? body.autoStep : 1),
                numberValue(setting.commission !== undefined ? setting.commission : 0),
                setting.enabled,
                displayName,
                sportCode
            ]);
        };
        await upsert('global', 'global', {
            enabled: body.globalEnabled,
            rtp: body.defaultRTP,
            margin: body.defaultMargin,
            minBet: body.minBet,
            maxBet: body.maxBet
        }, 'Global', null);
        await client.query("DELETE FROM sport_settings WHERE scope_type = 'league'");
        for (const sport of sports) {
            await upsert('sport', sport.id, sport, sport.name || sport.id, sport.id);
        }
        for (const league of leagues) {
            await upsert('league', league.id, league, league.name || league.id, league.sport || null);
        }
        await client.query('COMMIT');
        return res.json({ success: true, message: 'Sport prediction settings saved.' });
    } catch (error) {
        if (client) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('[ROOT SPORT PREDICTION] Could not roll back settings save:', rollbackError);
            }
        }
        console.error('[ROOT SPORT PREDICTION] Could not save settings:', error);
        return res.status(500).json({ success: false, message: 'Could not save sport prediction settings.' });
    } finally {
        if (client) client.release();
    }
});

app.get('/api/admin/analytics', requireAuth, async (req, res) => {
    const isoDate = value => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
        const parsed = new Date(`${value}T00:00:00.000Z`);
        return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? null : value;
    };
    const period = String(req.query.period || '30d').toLowerCase();
    const today = new Date().toISOString().slice(0, 10);
    let from = null;
    let to = today;
    if (period === 'today') {
        from = today;
    } else if (period === '7d' || period === '30d') {
        const days = period === '7d' ? 6 : 29;
        const start = new Date(`${today}T00:00:00.000Z`);
        start.setUTCDate(start.getUTCDate() - days);
        from = start.toISOString().slice(0, 10);
    } else if (period === 'month') {
        from = `${today.slice(0, 7)}-01`;
    } else if (period === 'custom') {
        from = req.query.from ? isoDate(String(req.query.from)) : null;
        to = req.query.to ? isoDate(String(req.query.to)) : null;
        if ((req.query.from && !from) || (req.query.to && !to) || (!from && !to) || (from && to && from > to)) {
            return res.status(400).json({
                success: false,
                message: 'Choose a valid custom date range.',
                games: [],
                cashierGames: [],
                agents: [],
                cashiers: []
            });
        }
    } else if (period !== 'all') {
        return res.status(400).json({
            success: false,
            message: 'Choose a supported analytics period.',
            games: [],
            cashierGames: [],
            agents: [],
            cashiers: []
        });
    } else {
        to = null;
    }

    const dateFilter = column => {
        if (!from && !to) return { sql: '', params: [] };
        if (from && to) return { sql: `CAST(${column} AS DATE) BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)`, params: [from, to] };
        return from
            ? { sql: `CAST(${column} AS DATE) >= CAST(? AS DATE)`, params: [from] }
            : { sql: `CAST(${column} AS DATE) <= CAST(? AS DATE)`, params: [to] };
    };
    const whereFor = filter => filter.sql ? `WHERE ${filter.sql}` : '';
    const total = (rows, key) => rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);

    try {
        const tableRows = await dbAllWithRetry("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'", []);
        const tables = new Set((Array.isArray(tableRows) ? tableRows : []).map(row => row.name));
        const query = (table, sql, params) => tables.has(table) ? dbAllWithRetry(sql, params) : Promise.resolve([]);
        const betFilter = dateFilter('created_at');

        const [onlineGames, sports, lucky, donations, fundPayouts, fundRequests,
            paymentRequests, packageFills, dailyGifts, freeGifts, bingoGifts,
            promoGifts, cashback, signupBonuses, firstDepositBonuses, agents,
            agentEarnings, agentRequests, cashiers, cashierDeposits] = await Promise.all([
            query('bets', `SELECT COALESCE(NULLIF(game_type, ''), NULLIF(game_name, ''), 'Other') AS game,
                    COUNT(*) AS booked, COALESCE(SUM(stake_amount), 0) AS stake,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')
                        THEN stake_amount ELSE 0 END), 0) AS settled_stake,
                    COALESCE(SUM(actual_win), 0) AS payout
                FROM bets ${whereFor(betFilter)}
                GROUP BY COALESCE(NULLIF(game_type, ''), NULLIF(game_name, ''), 'Other')
                ORDER BY game`, betFilter.params),
            query('sport_prediction_slips', `SELECT COUNT(*) AS booked,
                    COALESCE(SUM(stake), 0) AS stake,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')
                        THEN stake ELSE 0 END), 0) AS settled_stake,
                    COALESCE(SUM(CASE WHEN LOWER(COALESCE(status, '')) IN ('won', 'cashed_out')
                        THEN COALESCE(payout, 0) ELSE COALESCE(cashout_paid, 0) END), 0) AS payout,
                    COALESCE(SUM(cashback), 0) AS cashback
                FROM sport_prediction_slips ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('lucky_wallet_ledger', `SELECT
                    SUM(CASE WHEN kind = 'bet' THEN 1 ELSE 0 END) AS booked,
                    COALESCE(SUM(CASE WHEN kind = 'bet' THEN -amount ELSE 0 END), 0) AS stake,
                    COALESCE(SUM(CASE WHEN kind = 'win' THEN amount ELSE 0 END), 0) AS payout
                FROM lucky_wallet_ledger ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('fund_donations', `SELECT COUNT(*) AS booked, COALESCE(SUM(amount), 0) AS donated,
                    COALESCE(SUM(platform_fee), 0) AS profit
                FROM fund_donations ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('fund_payout_requests', `SELECT
                    COALESCE(SUM(CASE WHEN LOWER(status) IN ('paid', 'completed')
                        THEN COALESCE(approved_amount, requested_amount, 0) ELSE 0 END), 0) AS paid,
                    COALESCE(SUM(CASE WHEN LOWER(status) IN ('paid', 'completed', 'approved')
                        THEN COALESCE(approved_amount, requested_amount, 0) ELSE 0 END), 0) AS funded,
                    COALESCE(SUM(CASE WHEN LOWER(status) IN ('paid', 'completed', 'approved')
                        THEN COALESCE(platform_fee_total, 0) ELSE 0 END), 0) AS profit
                FROM fund_payout_requests ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('fund_requests', `SELECT COUNT(*) AS booked,
                    COALESCE(SUM(CASE WHEN LOWER(status) IN ('approved', 'completed')
                        THEN COALESCE(approvedAmount, 0) ELSE 0 END), 0) AS approved
                FROM fund_requests ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('requests', `SELECT
                    COALESCE(SUM(CASE WHEN LOWER(type) LIKE '%deposit%' THEN amount ELSE 0 END), 0) AS deposits,
                    COALESCE(SUM(CASE WHEN LOWER(type) LIKE '%withdraw%' THEN amount ELSE 0 END), 0) AS withdrawals
                FROM requests ${whereFor(dateFilter('created_at'))}
                    ${dateFilter('created_at').sql ? "AND LOWER(status) IN ('approved', 'completed', 'paid')" : "WHERE LOWER(status) IN ('approved', 'completed', 'paid')"}`,
                dateFilter('created_at').params),
            query('root_game_package_pool_ledger', `SELECT
                    COALESCE(SUM(CASE WHEN entry_type = 'top_up' THEN amount ELSE 0 END), 0) AS package_fill,
                    COALESCE(SUM(CASE WHEN entry_type = 'allocation' THEN amount ELSE 0 END), 0) AS package_allocated
                FROM root_game_package_pool_ledger ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('daily_gift_wallet_ledger', `SELECT LOWER(reward_type) AS reward_type, COALESCE(SUM(amount), 0) AS amount
                FROM daily_gift_wallet_ledger ${whereFor(dateFilter('created_at'))} GROUP BY LOWER(reward_type)`,
                dateFilter('created_at').params),
            query('free_gift_wallet_ledger', `SELECT LOWER(reward_type) AS reward_type, COALESCE(SUM(amount), 0) AS amount
                FROM free_gift_wallet_ledger ${whereFor(dateFilter('created_at'))} GROUP BY LOWER(reward_type)`,
                dateFilter('created_at').params),
            query('bingo_bonus_wallet_ledger', `SELECT LOWER(reward_type) AS reward_type, COALESCE(SUM(amount), 0) AS amount
                FROM bingo_bonus_wallet_ledger ${whereFor(dateFilter('created_at'))} GROUP BY LOWER(reward_type)`,
                dateFilter('created_at').params),
            query('promo_code_wallet_ledger', `SELECT LOWER(reward_type) AS reward_type, COALESCE(SUM(amount), 0) AS amount
                FROM promo_code_wallet_ledger ${whereFor(dateFilter('created_at'))} GROUP BY LOWER(reward_type)`,
                dateFilter('created_at').params),
            query('cashback_bonus_wallet_ledger', `SELECT COALESCE(SUM(amount), 0) AS amount
                FROM cashback_bonus_wallet_ledger ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('transactions', `SELECT COUNT(*) AS claim_count,
                    COALESCE(SUM(amount), 0) AS bonus_amount
                FROM transactions
                ${dateFilter('created_at').sql
                    ? `WHERE ${dateFilter('created_at').sql} AND LOWER(transaction_type) = 'initial_fund_bonus'`
                    : `WHERE LOWER(transaction_type) = 'initial_fund_bonus'`}`,
                dateFilter('created_at').params),
            query('first_deposit_bonus_claims', `SELECT COUNT(*) AS claim_count,
                    COALESCE(SUM(bonus_amount), 0) AS bonus_amount
                FROM first_deposit_bonus_claims ${whereFor(dateFilter('created_at'))}`,
                dateFilter('created_at').params),
            query('users', `SELECT id, fullname, role FROM users
                WHERE role IN ('master_agent', 'own_shop') ORDER BY LOWER(fullname)`, []),
            query('agent_child_profit_ledger', `SELECT agent_id AS id, COALESCE(SUM(agent_profit), 0) AS profit,
                    COALESCE(SUM(payout_amount), 0) AS payout
                FROM agent_child_profit_ledger ${whereFor(dateFilter('created_at'))} GROUP BY agent_id`,
                dateFilter('created_at').params),
            query('agent_wallet_requests', `SELECT agent_id AS id,
                    COALESCE(SUM(CASE WHEN LOWER(type) LIKE '%deposit%' THEN amount ELSE 0 END), 0) AS deposits,
                    COALESCE(SUM(CASE WHEN LOWER(type) LIKE '%withdraw%' THEN amount ELSE 0 END), 0) AS withdrawals
                FROM agent_wallet_requests
                ${dateFilter('created_at').sql
                    ? `WHERE ${dateFilter('created_at').sql} AND LOWER(status) IN ('accepted', 'approved', 'paid')`
                    : `WHERE LOWER(status) IN ('accepted', 'approved', 'paid')`}
                GROUP BY agent_id`, dateFilter('created_at').params),
            query('agent_cashiers', `SELECT c.id, c.full_name, c.status, owner.fullname AS agent_name
                FROM agent_cashiers c LEFT JOIN users owner ON owner.id = c.owner_user_id
                ORDER BY LOWER(c.full_name)`, []),
            query('cashier_customer_deposits', `SELECT cashier_id AS id, COALESCE(SUM(amount), 0) AS amount
                FROM cashier_customer_deposits ${whereFor(dateFilter('created_at'))} GROUP BY cashier_id`,
                dateFilter('created_at').params)
        ]);

        const cashierSources = [
            ['cashier_sportsbook_tickets', 'Sportsbook', 'stake', 'payout', "LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')"],
            ['cashier_red_keno_bets', 'Red Keno (Cashier)', 'stake', 'payout', "LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')"],
            ['cashier_spinwin_vr_tickets', 'Spin Win (Cashier)', 'stake', 'payout', "LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')"],
            ['cashier_virtual_football_tickets', 'Virtual Football (Cashier)', 'stake', 'payout', "LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')"],
            ['cashier_bingo_bookings', 'Bingo (Cashier)', 'stake', 'payout', '1'],
            ['cashier_racing_tickets', 'Racing (Cashier)', 'stake', 'payout', "LOWER(COALESCE(status, '')) NOT IN ('open', 'pending')"]
        ];
        const cashierGameQueries = cashierSources.filter(([table]) => tables.has(table));
        const cashierGameParams = [];
        const cashierGameSql = cashierGameQueries.map(([table, game, stake, payout, settled]) => {
            const bingo = table === 'cashier_bingo_bookings';
            const filter = dateFilter(bingo ? 'b.created_at' : 'created_at');
            cashierGameParams.push(...filter.params);
            const source = bingo
                ? 'cashier_bingo_bookings b LEFT JOIN cashier_bingo_rounds r ON r.round = b.round'
                : table;
            const cashierId = bingo ? 'b.cashier_id' : 'cashier_id';
            const stakeAmount = bingo ? 'b.stake' : stake;
            const payoutAmount = bingo ? 'b.payout' : payout;
            const settledCondition = bingo
                ? `COALESCE(jsonb_extract_path_text((r.state_json)::jsonb, 'completionReason'), '') <> ''`
                : settled;
            return `SELECT ${cashierId} AS cashierId, '${game}' AS game, COUNT(*) AS booked,
                COALESCE(SUM(${stakeAmount}), 0) AS stake,
                COALESCE(SUM(COALESCE(${payoutAmount}, 0)), 0) AS payout,
                COALESCE(SUM(CASE WHEN ${settledCondition} THEN ${stakeAmount} ELSE 0 END), 0) AS settled_stake
                FROM ${source} ${whereFor(filter)} GROUP BY ${cashierId}`;
        }).join(' UNION ALL ');
        const cashierGameRows = cashierGameSql
            ? await dbAllWithRetry(cashierGameSql, cashierGameParams)
            : [];
        const agentEarningsById = new Map(agentEarnings.map(row => [Number(row.id), row]));
        const agentRequestsById = new Map(agentRequests.map(row => [Number(row.id), row]));
        const cashierDepositsById = new Map(cashierDeposits.map(row => [Number(row.id), row]));
        const cashierTotalsById = new Map();
        cashierGameRows.forEach(row => {
            const id = Number(row.cashierId);
            const current = cashierTotalsById.get(id) || { booked: 0, stake: 0, settledStake: 0, payout: 0 };
            current.booked += Number(row.booked) || 0;
            current.stake += Number(row.stake) || 0;
            current.settledStake += Number(row.settled_stake) || 0;
            current.payout += Number(row.payout) || 0;
            cashierTotalsById.set(id, current);
        });
        const cashierBreakdown = cashiers.map(cashier => {
            const totals = cashierTotalsById.get(Number(cashier.id)) || {};
            return {
                id: Number(cashier.id),
                name: cashier.full_name,
                agent: cashier.agent_name || '',
                profit: (Number(totals.settledStake) || 0) - (Number(totals.payout) || 0),
                booked: Number(totals.booked) || 0,
                stake: Number(totals.stake) || 0,
                payout: Number(totals.payout) || 0,
                deposits: Number((cashierDepositsById.get(Number(cashier.id)) || {}).amount) || 0,
                withdrawals: null
            };
        });
        const agentBreakdown = agents.map(agent => {
            const earnings = agentEarningsById.get(Number(agent.id)) || {};
            const requests = agentRequestsById.get(Number(agent.id)) || {};
            return {
                id: Number(agent.id),
                name: agent.fullname,
                role: agent.role,
                profit: Number(earnings.profit) || 0,
                payout: Number(earnings.payout) || 0,
                deposits: Number(requests.deposits) || 0,
                withdrawals: Number(requests.withdrawals) || 0
            };
        });

        const cashierSummary = cashierGameRows.reduce((summary, row) => ({
            booked: summary.booked + (Number(row.booked) || 0),
            stake: summary.stake + (Number(row.stake) || 0),
            settledStake: summary.settledStake + (Number(row.settled_stake) || 0),
            payout: summary.payout + (Number(row.payout) || 0)
        }), { booked: 0, stake: 0, settledStake: 0, payout: 0 });
        const sportsSummary = sports[0] || {};
        const luckySummary = lucky[0] || {};
        const donationSummary = donations[0] || {};
        const fundPayoutSummary = fundPayouts[0] || {};
        const fundRequestSummary = fundRequests[0] || {};
        const paymentSummary = paymentRequests[0] || {};
        const rewardRows = dailyGifts.concat(freeGifts, bingoGifts, promoGifts);
        const rewardsByType = rewardRows.reduce((summary, row) => {
            const type = String(row.reward_type || '').toLowerCase();
            summary[type] = (summary[type] || 0) + (Number(row.amount) || 0);
            return summary;
        }, {});
        const onlineStake = total(onlineGames, 'stake');
        const onlineSettledStake = total(onlineGames, 'settled_stake');
        const onlinePayout = total(onlineGames, 'payout');
        const sportsStake = Number(sportsSummary.stake) || 0;
        const sportsPayout = Number(sportsSummary.payout) || 0;
        const luckyStake = Number(luckySummary.stake) || 0;
        const luckyPayout = Number(luckySummary.payout) || 0;
        const cashierStake = Number(cashierSummary.stake) || 0;
        const cashierPayout = Number(cashierSummary.payout) || 0;
        const fundProfit = (Number(donationSummary.profit) || 0) + (Number(fundPayoutSummary.profit) || 0);
        const packageSummary = packageFills[0] || {};

        res.json({
            success: true,
            period: { key: period, from, to },
            summary: {
                profit: onlineSettledStake - onlinePayout +
                    (Number(sportsSummary.settled_stake) || 0) - sportsPayout -
                    (Number(sportsSummary.cashback) || 0) +
                    luckyStake - luckyPayout +
                    (Number(cashierSummary.settledStake) || 0) - cashierPayout + fundProfit,
                booked: total(onlineGames, 'booked') +
                    (Number(sportsSummary.booked) || 0) +
                    (Number(luckySummary.booked) || 0) + (Number(cashierSummary.booked) || 0),
                stake: onlineStake + sportsStake + luckyStake + cashierStake,
                payout: onlinePayout + sportsPayout + luckyPayout + cashierPayout,
                deposits: Number(paymentSummary.deposits) || 0,
                withdrawals: Number(paymentSummary.withdrawals) || 0,
                packageFill: Number(packageSummary.package_fill) || 0,
                packageAllocated: Number(packageSummary.package_allocated) || 0,
                giftTotal: (Number(rewardsByType.balance) || 0) + (Number(rewardsByType.bonus) || 0),
                coinGifts: Number(rewardsByType.coins) || 0,
                ticketGifts: Number(rewardsByType.tickets) || 0,
                bonusTotal: Number(rewardsByType.bonus) || 0,
                cashbackTotal: (Number(cashback[0] && cashback[0].amount) || 0) +
                    (Number(sportsSummary.cashback) || 0),
                signupBonusCount: Number(signupBonuses[0] && signupBonuses[0].claim_count) || 0,
                signupBonusAmount: Number(signupBonuses[0] && signupBonuses[0].bonus_amount) || 0,
                firstDepositBonusCount: Number(firstDepositBonuses[0] && firstDepositBonuses[0].claim_count) || 0,
                firstDepositBonusAmount: Number(firstDepositBonuses[0] && firstDepositBonuses[0].bonus_amount) || 0,
                fundBooked: Number(fundRequestSummary.booked) || 0,
                fundApproved: Number(fundRequestSummary.approved) || 0,
                donated: Number(donationSummary.donated) || 0,
                fundPaid: Number(fundPayoutSummary.paid) || 0,
                fundProfit,
                funded: Number(fundPayoutSummary.funded) || 0
            },
            games: onlineGames.map(game => ({
                game: game.game,
                booked: Number(game.booked) || 0,
                stake: Number(game.stake) || 0,
                payout: Number(game.payout) || 0,
                profit: (Number(game.settled_stake) || 0) - (Number(game.payout) || 0)
            })),
            sportsPrediction: {
                booked: Number(sportsSummary.booked) || 0,
                stake: sportsStake,
                payout: sportsPayout,
                profit: (Number(sportsSummary.settled_stake) || 0) - sportsPayout -
                    (Number(sportsSummary.cashback) || 0)
            },
            lucky: {
                booked: Number(luckySummary.booked) || 0,
                stake: luckyStake,
                payout: luckyPayout,
                profit: luckyStake - luckyPayout
            },
            fund: {
                booked: Number(fundRequestSummary.booked) || 0,
                approved: Number(fundRequestSummary.approved) || 0,
                donated: Number(donationSummary.donated) || 0,
                paid: Number(fundPayoutSummary.paid) || 0,
                funded: Number(fundPayoutSummary.funded) || 0,
                profit: fundProfit
            },
            agents: agentBreakdown,
            cashiers: cashierBreakdown,
            cashierGames: cashierGameRows.map(row => ({
                game: row.game,
                booked: Number(row.booked) || 0,
                stake: Number(row.stake) || 0,
                payout: Number(row.payout) || 0,
                profit: (Number(row.settled_stake) || 0) - (Number(row.payout) || 0)
            }))
        });
    } catch (error) {
        console.error('Could not load Root dashboard analytics:', error);
        res.status(500).json({
            success: false,
            message: 'Could not load dashboard analytics.',
            summary: {},
            games: [],
            cashierGames: [],
            agents: [],
            cashiers: [],
            sportsPrediction: {},
            lucky: {},
            fund: {}
        });
    }
});

// GET - Root dashboard home summary
app.get('/api/admin/home-summary', requireAuth, async (req, res) => {
    try {
        await ensureGameActivityTables();

        const roleExclusions = ROOT_ADMIN_ROLE_LIST.map(role => role.toLowerCase());
        const rolePlaceholders = roleExclusions.map(() => '?').join(', ');
        const catalog = [
            { key: 'bingo', label: 'Bingo' },
            { key: 'speed-bingo', label: 'Speed Bingo' },
            { key: 'spinwin', label: 'Spin & Win' },
            { key: 'sport-prediction', label: 'Sport Prediction' },
            { key: 'fast-keno', label: 'Fast Keno' },
            { key: 'red-keno', label: 'Red Keno' },
            { key: 'virtual-football', label: 'Virtual Football' },
            { key: 'boom-mines', label: 'Boom Mines' },
            { key: 'slot-machine', label: 'Slot Machine Casino' },
            { key: 'spinwin-vr', label: 'Spin Win VR' },
            { key: 'lucky', label: 'Lucky' },
            { key: 'free-spin', label: 'Free Spin' }
        ];

        const [totalUsers, onlineUsers, playingUsers, shops, totalAgents, onlineAgents, liveGames] = await Promise.all([
            dbGet(
                `SELECT COUNT(*) AS count FROM users
                 WHERE LOWER(COALESCE(role, '')) NOT IN (${rolePlaceholders})`,
                roleExclusions
            ),
            dbGet(
                `SELECT COUNT(DISTINCT s.user_id) AS count
                 FROM game_activity_sessions s
                 LEFT JOIN users u ON u.id = s.user_id
                 WHERE s.ended_at IS NULL
                   AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                   AND LOWER(COALESCE(u.role, '')) NOT IN (${rolePlaceholders})`,
                roleExclusions
            ),
            dbGet(
                `SELECT COUNT(DISTINCT s.user_id) AS count
                 FROM game_activity_sessions s
                 LEFT JOIN users u ON u.id = s.user_id
                 WHERE s.ended_at IS NULL
                   AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                   AND NULLIF(TRIM(COALESCE(s.current_game, '')), '') IS NOT NULL
                   AND LOWER(COALESCE(u.role, '')) NOT IN (${rolePlaceholders})`,
                roleExclusions
            ),
            dbGet(
                `SELECT COUNT(*) AS count FROM users
                 WHERE LOWER(COALESCE(role, '')) = 'own_shop'`
            ),
            dbGet(
                `SELECT COUNT(*) AS count FROM users
                 WHERE LOWER(COALESCE(role, '')) IN ('master_agent', 'own_shop')`
            ),
            dbGet(
                `SELECT COUNT(DISTINCT s.user_id) AS count
                 FROM game_activity_sessions s
                 INNER JOIN users u ON u.id = s.user_id
                 WHERE s.ended_at IS NULL
                   AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                   AND LOWER(COALESCE(u.role, '')) IN ('master_agent', 'own_shop')`
            ),
            dbGetAll(
                `SELECT LOWER(TRIM(s.current_game)) AS gameKey, COUNT(DISTINCT s.user_id) AS players
                 FROM game_activity_sessions s
                 LEFT JOIN users u ON u.id = s.user_id
                 WHERE s.ended_at IS NULL
                   AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                   AND NULLIF(TRIM(COALESCE(s.current_game, '')), '') IS NOT NULL
                   AND LOWER(COALESCE(u.role, '')) NOT IN (${rolePlaceholders})
                 GROUP BY LOWER(TRIM(s.current_game))`,
                roleExclusions
            )
        ]);

        const playerMap = new Map();
        (Array.isArray(liveGames) ? liveGames : []).forEach(row =>
            playerMap.set(String(row.gameKey || '').toLowerCase(), Number(row.players) || 0));
        const games = catalog.map(game => ({
            ...game,
            players: playerMap.get(game.key) || 0,
            active: (playerMap.get(game.key) || 0) > 0
        }));

        playerMap.forEach((players, key) => {
            if (!catalog.some(game => game.key === key)) {
                games.push({
                    key,
                    label: key.replace(/[-_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()),
                    players,
                    active: players > 0
                });
            }
        });

        res.json({
            success: true,
            totalUsers: Number(totalUsers && totalUsers.count) || 0,
            onlineUsers: Number(onlineUsers && onlineUsers.count) || 0,
            playingUsers: Number(playingUsers && playingUsers.count) || 0,
            shops: Number(shops && shops.count) || 0,
            totalAgents: Number(totalAgents && totalAgents.count) || 0,
            onlineAgents: Number(onlineAgents && onlineAgents.count) || 0,
            totalGames: catalog.length,
            activeGames: games.filter(game => game.active).length,
            games
        });
    } catch (error) {
        console.error('Could not load Root dashboard home summary:', error);
        res.status(500).json({
            success: false,
            message: 'Could not load dashboard summary.',
            totalUsers: 0,
            onlineUsers: 0,
            playingUsers: 0,
            shops: 0,
            totalAgents: 0,
            onlineAgents: 0,
            totalGames: 0,
            activeGames: 0,
            games: []
        });
    }
});

// GET - Paginated online account lists for the Root dashboard home page
app.get('/api/admin/online-account-list', requireAuth, async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = 5;
    if (!['shops', 'staff'].includes(type)) {
        return res.status(400).json({
            success: false,
            message: 'Choose a valid online account type.',
            users: [],
            pagination: { page: 1, pageSize, total: 0, totalPages: 1 }
        });
    }

    try {
        await ensureGameActivityTables();
        const roleCondition = type === 'shops'
            ? "LOWER(COALESCE(u.role, '')) = 'own_shop'"
            : `LOWER(COALESCE(u.role, '')) NOT IN ('', 'user', 'vip', 'master_agent', 'own_shop')`;
        const presenceJoin = `INNER JOIN (
            SELECT s.user_id,
                   MAX(s.last_seen) AS lastSeen,
                   (SELECT active.current_game
                    FROM game_activity_sessions active
                    WHERE active.user_id = s.user_id
                      AND active.ended_at IS NULL
                      AND CAST(active.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                    ORDER BY active.last_seen DESC LIMIT 1) AS currentGame
            FROM game_activity_sessions s
            WHERE s.ended_at IS NULL
              AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
            GROUP BY s.user_id
        ) presence ON presence.user_id = u.id`;
        const where = `WHERE ${roleCondition}`;

        const countRow = await dbGet(
            `SELECT COUNT(DISTINCT u.id) AS total FROM users u ${presenceJoin} ${where}`
        );
        const total = Number(countRow && countRow.total) || 0;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const safePage = Math.min(page, totalPages);
        const users = await dbGetAll(
            `SELECT u.id, COALESCE(NULLIF(TRIM(u.fullname), ''), NULLIF(TRIM(u.username), ''), 'Unnamed account') AS name,
                    u.username, u.role, presence.lastSeen AS lastSeen,
                    presence.currentGame AS currentGame
             FROM users u ${presenceJoin} ${where}
             ORDER BY presence.lastSeen DESC,
                      LOWER(COALESCE(NULLIF(TRIM(u.fullname), ''), NULLIF(TRIM(u.username), ''), 'Unnamed account'))
             LIMIT ? OFFSET ?`,
            [pageSize, (safePage - 1) * pageSize]
        );
        res.json({
            success: true,
            type,
            users: Array.isArray(users) ? users : [],
            pagination: {
                page: safePage,
                pageSize,
                total,
                totalPages
            }
        });
    } catch (error) {
        console.error('Could not load online account list:', error);
        res.status(500).json({
            success: false,
            message: 'Could not load online account list.',
            users: [],
            pagination: { page: 1, pageSize, total: 0, totalPages: 1 }
        });
    }
});

// GET - Fetch all users for admin dashboard
app.get('/api/admin/user-presence', requireAuth, async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(10, Number.parseInt(req.query.pageSize, 10) || 25));
    const filter = typeof req.query.filter === 'string' ? req.query.filter.trim().toLowerCase() : 'all';
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLowerCase() : '';
    if (!['all', 'online', 'playing', 'offline'].includes(filter)) {
        return res.status(400).json({ success: false, message: 'Choose a valid user presence filter.' });
    }

    const presenceJoin = `LEFT JOIN (
        SELECT s.user_id,
               MAX(CASE WHEN s.ended_at IS NULL AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                        THEN 1 ELSE 0 END) AS is_online,
               MAX(CASE WHEN s.ended_at IS NULL AND CAST(s.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                              AND NULLIF(TRIM(COALESCE(s.current_game, '')), '') IS NOT NULL
                        THEN 1 ELSE 0 END) AS is_playing,
               (SELECT current_game FROM game_activity_sessions active
                WHERE active.user_id = s.user_id AND active.ended_at IS NULL
                  AND CAST(active.last_seen AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '2 minutes')
                ORDER BY active.last_seen DESC LIMIT 1) AS current_game,
               MAX(s.last_seen) AS last_seen
        FROM game_activity_sessions s
        GROUP BY s.user_id
    ) p ON p.user_id = u.id`;
    const baseConditions = [`LOWER(COALESCE(u.role, '')) NOT IN (${ROOT_ADMIN_ROLE_LIST.map(() => '?').join(', ')})`];
    const baseValues = ROOT_ADMIN_ROLE_LIST.map(role => role.toLowerCase());
    if (search) {
        baseConditions.push(`(
            LOWER(COALESCE(u.fullname, '')) LIKE ? OR
            LOWER(COALESCE(u.username, '')) LIKE ? OR
            LOWER(COALESCE(u.phone, '')) LIKE ? OR
            LOWER(COALESCE(u.email, '')) LIKE ? OR
            LOWER(COALESCE(u.role, '')) LIKE ? OR
            LOWER(COALESCE(p.current_game, '')) LIKE ?
        )`);
        const searchTerm = `%${search}%`;
        baseValues.push(...Array(6).fill(searchTerm));
    }
    const filteredConditions = baseConditions.slice();
    const filteredValues = baseValues.slice();
    if (filter === 'online') filteredConditions.push('COALESCE(p.is_online, 0) = 1');
    if (filter === 'playing') filteredConditions.push('COALESCE(p.is_playing, 0) = 1');
    if (filter === 'offline') filteredConditions.push('COALESCE(p.is_online, 0) = 0');
    const baseWhere = `WHERE ${baseConditions.join(' AND ')}`;
    const filteredWhere = `WHERE ${filteredConditions.join(' AND ')}`;

    try {
        await ensureGameActivityTables();
        const [summary, count, users] = await Promise.all([
            dbGet(
                `SELECT COUNT(*) AS total,
                        SUM(CASE WHEN COALESCE(p.is_online, 0) = 1 THEN 1 ELSE 0 END) AS online,
                        SUM(CASE WHEN COALESCE(p.is_playing, 0) = 1 THEN 1 ELSE 0 END) AS playing
                 FROM users u ${presenceJoin} ${baseWhere}`,
                baseValues
            ),
            dbGet(`SELECT COUNT(*) AS total FROM users u ${presenceJoin} ${filteredWhere}`, filteredValues),
            dbGetAll(
                `SELECT u.id, u.fullname, u.username, u.phone, u.email, u.role,
                        COALESCE(p.is_online, 0) AS online,
                        COALESCE(p.is_playing, 0) AS playing,
                        p.current_game AS currentGame, p.last_seen AS lastSeen
                 FROM users u ${presenceJoin} ${filteredWhere}
                 ORDER BY COALESCE(p.is_online, 0) DESC, p.last_seen DESC, LOWER(u.username)
                 LIMIT ? OFFSET ?`,
                [...filteredValues, pageSize, (page - 1) * pageSize]
            )
        ]);
        const total = Number(count && count.total) || 0;
        const summaryTotal = Number(summary && summary.total) || 0;
        const online = Number(summary && summary.online) || 0;
        const playing = Number(summary && summary.playing) || 0;
        res.json({
            success: true,
            users,
            summary: { total: summaryTotal, online, playing, offline: Math.max(0, summaryTotal - online) },
            pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) }
        });
    } catch (error) {
        console.error('Could not load online user presence:', error.message);
        res.status(500).json({ success: false, message: 'Could not load online user presence.' });
    }
});

function normalizeRootUserId(value) {
    const id = String(value == null ? '' : value);
    if (!/^[1-9]\d*$/.test(id) || id.length > 19 ||
        (id.length === 19 && id > '9223372036854775807')) {
        return null;
    }
    return id;
}

app.get('/api/admin/users', requireAuth, async (req, res) => {
    const query = `SELECT id, fullname, username, phone, email, balance, city, address,
                   bank_account, wallet_account, created_at, updated_at, role, status, permissions,
                   merchant_id, COALESCE(merchant_access_enabled, FALSE) AS merchant_access_enabled
                   FROM users ORDER BY created_at DESC`;
    
    try {
        const result = await dbModule.pool.query({
            text: query,
            values: [],
            query_timeout: 7000
        });
        const rows = result.rows;
        console.log('✅ Fetched', rows.length, 'users for admin');
        if (res.headersSent) return;
        return res.json({
            success: true,
            users: rows,
            count: rows.length
        });
    } catch (err) {
        console.error('❌ Error fetching users:', err.message);
        if (res.headersSent) return;
        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// POST - Create a new user
app.post('/api/admin/users', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(req.authUser.role)) {
        if (res.headersSent) return;
        return res.status(403).json({ success: false, message: 'Only Root Admin or Admin can create users.' });
    }

    const { fullname, username, phone, email, password, balance, role, status, permissions } = req.body;
    const cleanFullname = typeof fullname === 'string' ? fullname.trim() : '';
    const cleanUsername = typeof username === 'string' ? username.trim() : '';
    const cleanPhone = normalizeEthiopianPhone(phone) || '';
    const cleanEmail = typeof email === 'string' ? email.trim() : '';
    const cleanRole = typeof role === 'string' ? role.trim().toLowerCase() : 'user';
    const mustChangePassword = cleanRole === 'user';
    const cleanStatus = status === undefined ? 'active' : status;
    const allowedRoles = new Set([
        'user', 'vip', 'finance_agent', 'master_agent', 'own_shop',
        'marketing', 'moderator', 'owner', 'root',
        ...ROOT_STAFF_MANAGEMENT_ROLE_LIST
    ]);
    const allowedPermissions = new Set([
        'play_games', 'deposit', 'withdraw', 'lucky_draw', 'chat', 'leaderboard'
    ]);
    const selectedPermissions = permissions === undefined ? [] : permissions;

    if (!cleanFullname || cleanFullname.length > 100 || cleanUsername.length < 3 || !cleanPhone || !cleanEmail) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: 'Full name, username (at least 3 characters), a valid Ethiopian phone number, and email are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: 'A valid email address is required.' });
    }
    if (!allowedRoles.has(cleanRole)) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: 'Invalid user role.' });
    }
    if (ROOT_ADMIN_ROLES.has(cleanRole) && req.authUser.role !== 'superroot') {
        if (res.headersSent) return;
        return res.status(403).json({ success: false, message: 'Only Superroot can create Root staff accounts.' });
    }
    if (!['active', 'suspended', 'banned'].includes(cleanStatus)) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: 'Invalid user status.' });
    }
    const minimumPasswordLength = ROOT_ADMIN_ROLES.has(cleanRole) ? 10 : 6;
    if (typeof password !== 'string' || password.length < minimumPasswordLength) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: `Password must be at least ${minimumPasswordLength} characters.` });
    }
    if (!Number.isFinite(balance === undefined ? 0 : balance) || (balance === undefined ? 0 : balance) < 0) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: 'Balance must be a non-negative number.' });
    }
    if (!Array.isArray(selectedPermissions) ||
        selectedPermissions.some(permission => !allowedPermissions.has(permission))) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, message: 'Invalid user permissions.' });
    }

    try {
        await agentChildStore.ensureSchema();
        const existingUser = await dbGet('SELECT id FROM users WHERE username = $1', [cleanUsername]);
        if (existingUser) {
            if (res.headersSent) return;
            return res.status(400).json({ success: false, message: 'Username already exists' });
        }
        if (ROOT_ADMIN_ROLES.has(cleanRole)) {
            const caseInsensitiveConflict = await dbGet(
                'SELECT id FROM users WHERE LOWER(username) = LOWER($1)',
                [cleanUsername]
            );
            if (caseInsensitiveConflict || isConfiguredRootUsername(cleanUsername)) {
                if (res.headersSent) return;
                return res.status(400).json({ success: false, message: 'Username conflicts with an existing Root account.' });
            }
        }

        const initialBalance = Number.isFinite(Number(balance)) ? Number(balance) : 0;
        const hashedPassword = ROOT_ADMIN_ROLES.has(cleanRole)
            ? await bcrypt.hash(password, 12)
            : crypto.createHash('sha256').update(password).digest('hex');
        let createdUser;
        if (['master_agent', 'own_shop'].includes(cleanRole)) {
            await corepayStore.ready;
            createdUser = await dbTransaction(async tx => {
                for (let attempt = 0; attempt < 100; attempt += 1) {
                    const merchantId = String(crypto.randomInt(100000, 1000000));
                    const inserted = await tx.get(
                        `INSERT INTO users
                         (fullname, username, phone, email, password, balance, role, status, permissions,
                          merchant_id, merchant_access_enabled, created_at)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, CURRENT_TIMESTAMP)
                         ON CONFLICT (merchant_id) WHERE merchant_id IS NOT NULL DO NOTHING
                         RETURNING id`,
                        [
                            cleanFullname, cleanUsername, cleanPhone, cleanEmail, hashedPassword,
                            initialBalance, cleanRole, cleanStatus, JSON.stringify(selectedPermissions), merchantId
                        ]
                    );
                    if (inserted) return { id: inserted.id, merchantId };
                }
                throw new Error('Could not generate an available six-digit Merchant ID.');
            });
        } else {
            const inserted = await dbRun(
                `INSERT INTO users
                 (fullname, username, phone, email, password, balance, role, status, permissions,
                  must_change_password, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CURRENT_TIMESTAMP)
                 RETURNING id`,
                [
                    cleanFullname,
                    cleanUsername,
                    cleanPhone,
                    cleanEmail,
                    hashedPassword,
                    initialBalance,
                    cleanRole,
                    cleanStatus,
                    JSON.stringify(selectedPermissions),
                    mustChangePassword
                ]
            );
            createdUser = { id: inserted.id, merchantId: null };
        }

        console.log('Created user ID: ' + createdUser.id);
        if (res.headersSent) return;
        return res.status(201).json({
            success: true,
            message: 'User created successfully',
            user: {
                id: createdUser.id,
                fullname: cleanFullname,
                username: cleanUsername,
                phone: cleanPhone,
                email: cleanEmail,
                balance: initialBalance,
                role: cleanRole,
                status: cleanStatus,
                permissions: selectedPermissions,
                merchantId: createdUser.merchantId,
                merchantAccessEnabled: false,
                mustChangePassword
            }
        });
    } catch (error) {
        console.error('❌ Error creating user:', error);
        if (error && error.code === '23505' && error.constraint !== 'idx_users_merchant_id_unique') {
            if (res.headersSent) return;
            return res.status(400).json({ success: false, message: 'Username or phone number is already registered.' });
        }
        if (res.headersSent) return;
        return res.status(500).json({ success: false, message: 'Failed to create user.' });
    }
});

// PUT - Update an existing user
app.put('/api/admin/users/:id', requireAuth, async (req, res) => {
    try {
        await corepayStore.ready;
        const id = normalizeRootUserId(req.params.id);
        if (!id) {
            return res.status(400).json({ success: false, message: 'A valid user id is required.' });
        }
        const { username, phone, email, balance, role, status, permissions } = req.body;
        const allowedPermissions = new Set([
            'play_games', 'deposit', 'withdraw', 'lucky_draw', 'chat', 'leaderboard'
        ]);
        const cleanRole = typeof role === 'string' ? role.trim().toLowerCase() : role;
        if (role !== undefined && !new Set([
            'user', 'vip', 'finance_agent', 'master_agent', 'own_shop',
            'marketing', 'moderator', 'owner', 'root', ...ROOT_STAFF_MANAGEMENT_ROLE_LIST
        ]).has(cleanRole)) {
            return res.status(400).json({ success: false, message: 'Invalid user role.' });
        }
        if (['master_agent', 'own_shop'].includes(cleanRole) && !['superroot', 'admin'].includes(req.authUser.role)) {
            return res.status(403).json({ success: false, message: 'Only Root Admin or Admin can assign agent portal roles.' });
        }
        const existingUser = await dbGet('SELECT id, role, username, status FROM users WHERE id = $1::bigint', [id]);
        if (!existingUser) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        if (String(existingUser.role || '').toLowerCase() === 'superroot') {
            return res.status(403).json({ success: false, message: 'Superroot accounts cannot be changed in User Control.' });
        }
        const targetIsStaff = ROOT_ADMIN_ROLES.has(String(existingUser.role || '').toLowerCase());
        const assignsStaffRole = role !== undefined && ROOT_ADMIN_ROLES.has(cleanRole);
        if ((targetIsStaff || assignsStaffRole) && req.authUser.role !== 'superroot') {
            return res.status(403).json({ success: false, message: 'Only Superroot can edit Root staff accounts or assign Root staff roles.' });
        }
        if (targetIsStaff && String(req.authUser.staffUserId || '') === id &&
            ((role !== undefined && cleanRole !== String(existingUser.role).toLowerCase()) ||
             (status !== undefined && String(status).toLowerCase() !== String(existingUser.status || 'active').toLowerCase()))) {
            return res.status(400).json({ success: false, message: 'You cannot change your own staff role or status.' });
        }
        if (permissions !== undefined &&
            (!Array.isArray(permissions) || permissions.some(permission => !allowedPermissions.has(permission)))) {
            return res.status(400).json({ success: false, message: 'Invalid user permissions.' });
        }

        const updates = [];
        const values = [];
        const addUpdate = (column, value) => {
            updates.push(`${column} = $${values.length + 1}`);
            values.push(value);
        };

        if (username !== undefined) {
            if (typeof username !== 'string' || !username.trim()) {
                return res.status(400).json({ success: false, message: 'Username cannot be empty' });
            }
            const conflict = await dbGet(
                'SELECT id FROM users WHERE username = $1::text AND id != $2::bigint',
                [username.trim(), id]
            );
            if (conflict) return res.status(400).json({ success: false, message: 'Username already exists' });
            addUpdate('username', username.trim());
        }
        if (phone !== undefined) {
            const normalizedPhone = normalizeEthiopianPhone(phone);
            if (!normalizedPhone) {
                return res.status(400).json({ success: false, message: 'Enter a valid Ethiopian phone number (09XXXXXXXX or +2519XXXXXXXX).' });
            }
            addUpdate('phone', normalizedPhone);
        }
        if (email !== undefined) addUpdate('email', email);
        if (balance !== undefined) {
            if (!Number.isFinite(balance)) return res.status(400).json({ success: false, message: 'Balance must be a valid number' });
            addUpdate('balance', balance);
        }
        const ownerRoles = new Set(['master_agent', 'own_shop']);
        const resultingRole = role === undefined ? String(existingUser.role || '').toLowerCase() : cleanRole;
        const resultingRoleIsOwner = ownerRoles.has(resultingRole);
        const currentRoleIsOwner = ownerRoles.has(String(existingUser.role || '').toLowerCase());
        if (role !== undefined) {
            addUpdate('role', cleanRole);
            if (resultingRoleIsOwner !== currentRoleIsOwner) {
                addUpdate('merchant_access_enabled', false);
            }
        }
        if (status !== undefined) {
            if (!['active', 'suspended', 'banned'].includes(status)) {
                return res.status(400).json({ success: false, message: 'Invalid user status' });
            }
            addUpdate('status', status);
        }
        if (permissions !== undefined) addUpdate('permissions', JSON.stringify(permissions));

        if (!updates.length) {
            return res.json({ success: true, message: 'No changes made', id });
        }

        values.push(id);
        const updateResult = await dbRun(
            `UPDATE users SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${values.length}::bigint`,
            values
        );
        if (!updateResult || updateResult.changes === 0) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        if (targetIsStaff &&
            ((role !== undefined && cleanRole !== String(existingUser.role).toLowerCase()) ||
             (status !== undefined && String(status).toLowerCase() !== String(existingUser.status || 'active').toLowerCase()))) {
            await dbRun(
                'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP WHERE username = $1 AND logout_at IS NULL',
                [existingUser.username]
            );
        } else if (targetIsStaff && username !== undefined && username.trim() !== existingUser.username) {
            await dbRun(
                'UPDATE staff_sessions SET username = $1 WHERE username = $2 AND logout_at IS NULL',
                [username.trim(), existingUser.username]
            );
        }
        if (targetIsStaff && role !== undefined && !ROOT_ADMIN_ROLES.has(cleanRole)) {
            await ensureRootStaffControlTables();
            await dbRun('DELETE FROM root_staff_user_permissions WHERE user_id = $1::bigint', [id]);
        }
        const merchantId = resultingRoleIsOwner
            ? await corepayStore.ensureMerchantIdForOwner(id)
            : null;
        console.log(`✅ User updated: ID ${id}`);
        res.json({ success: true, message: 'User updated successfully', id, merchantId });
    } catch (error) {
        console.error('❌ Error updating user:', error);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Failed to update user: ' + error.message });
        }
    }
});

app.post('/api/admin/users/:id/password', requireAuth, async (req, res) => {
    const id = normalizeRootUserId(req.params.id);
    const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';

    try {
        if (!id) {
            return res.status(400).json({ success: false, message: 'A valid user id is required.' });
        }
        const account = await dbGet('SELECT username, role FROM users WHERE id = $1::bigint', [id]);
        if (!account) return res.status(404).json({ success: false, message: 'User not found.' });
        const isRootStaff = ROOT_ADMIN_ROLES.has(String(account.role || '').toLowerCase());
        if (isRootStaff && req.authUser.role !== 'superroot') {
            return res.status(403).json({ success: false, message: 'Only Superroot can reset Root staff passwords.' });
        }
        if (!isRootStaff && !['superroot', 'admin'].includes(req.authUser.role)) {
            return res.status(403).json({ success: false, message: 'Only Superroot and Admin can reset player passwords.' });
        }
        const minimumPasswordLength = isRootStaff ? 10 : 6;
        if (password.length < minimumPasswordLength) {
            return res.status(400).json({ success: false, message: `Password must be at least ${minimumPasswordLength} characters.` });
        }
        const passwordHash = isRootStaff
            ? await bcrypt.hash(password, 12)
            : crypto.createHash('sha256').update(password).digest('hex');
        const result = await dbRun(
            'UPDATE users SET password = $1::text, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
            [passwordHash, id]
        );
        if (!result || result.changes === 0) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        if (isRootStaff) {
            await dbRun(
                'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP WHERE username = $1 AND logout_at IS NULL',
                [account.username]
            );
        }
        console.log(`✅ Player password reset: user ${id} by ${req.authUser.username}`);
        res.json({ success: true, message: 'Player password reset successfully.' });
    } catch (error) {
        console.error('Could not reset player password:', error.message);
        if (res.headersSent) return;
        res.status(500).json({ success: false, message: 'Could not reset player password.' });
    }
});

// POST - Charge funds to user
app.post('/api/admin/charge-funds', async (req, res) => {
    const body = req.body || {};
    const userId = Number(body.userId);
    const amount = Number(body.amount);
    if (!Number.isSafeInteger(userId) || userId < 1 || !Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid user ID or amount' });
    }

    let client;
    let transactionStarted = false;
    try {
        await ensureRootFinanceTables();
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const userResult = await client.query('SELECT balance FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (!userResult.rows.length) {
            await rollbackPostgresClient(client, 'server transaction');
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const oldBalance = Number(userResult.rows[0].balance) || 0;
        const balanceResult = await client.query(
            'UPDATE users SET balance = COALESCE(balance, 0) + $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING balance',
            [amount, userId]
        );
        const newBalance = Number(balanceResult.rows[0].balance) || 0;
        await client.query(
            `INSERT INTO fund_operations
                (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
             VALUES ($1, 'charge', $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
            [userId, amount, String(body.reason || ''), String(body.adminUsername || req.authUser?.username || '').slice(0, 100), oldBalance, newBalance]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        console.log(`Charged ${amount} ETB to user ${userId}`);
        return res.json({ success: true, message: 'Funds charged successfully', newBalance, oldBalance });
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back charge-funds transaction:', rollbackError);
            }
        }
        console.error('Could not charge funds:', error);
        return res.status(500).json({ success: false, message: 'Failed to charge funds.' });
    } finally {
        if (client) client.release();
    }
});

// DELETE - Delete a user
app.delete('/api/admin/users/:id', requireAuth, async (req, res) => {
    try {
        const id = normalizeRootUserId(req.params.id);
        if (!id) {
            return res.status(400).json({ success: false, message: 'A valid user id is required' });
        }
        const target = await dbGet('SELECT role, username FROM users WHERE id = $1::bigint', [id]);
        if (!target) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }
        if (ROOT_ADMIN_ROLES.has(String(target.role || '').toLowerCase()) &&
            req.authUser.role !== 'superroot' &&
            !ROOT_STAFF_MANAGEMENT_ROLES.has(String(target.role || '').toLowerCase())) {
            return res.status(403).json({ success: false, message: 'Only Superroot can delete this Root account.' });
        }
        if (String(req.authUser.staffUserId || '') === id) {
            return res.status(400).json({ success: false, message: 'You cannot delete your own staff account.' });
        }
        if (ROOT_ADMIN_ROLES.has(String(target.role || '').toLowerCase())) {
            await dbRun(
                'UPDATE staff_sessions SET logout_at = CURRENT_TIMESTAMP WHERE username = $1 AND logout_at IS NULL',
                [target.username]
            );
            await ensureRootStaffControlTables();
        }

        const deleted = await dbTransaction(async tx => {
            const user = await tx.get('SELECT id FROM users WHERE id = $1::bigint', [id]);
            if (!user) return false;
            if (ROOT_ADMIN_ROLES.has(String(target.role || '').toLowerCase())) {
                await tx.run('DELETE FROM root_staff_user_permissions WHERE user_id = $1::bigint', [id]);
            }
            const result = await tx.run('DELETE FROM users WHERE id = $1::bigint', [id]);
            return result.changes > 0;
        });
        if (!deleted) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        console.log(`✅ User deleted permanently: ID ${id}`);
        res.json({ success: true, message: 'User deleted successfully', id });
    } catch (error) {
        console.error('❌ Error deleting user:', error);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: 'Failed to delete user: ' + error.message });
        }
    }
});

// POST - Deduct funds from user
app.post('/api/admin/deduct-funds', async (req, res) => {
    const body = req.body || {};
    const userId = Number(body.userId);
    const amount = Number(body.amount);
    if (!Number.isSafeInteger(userId) || userId < 1 || !Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid user ID or amount' });
    }

    let client;
    let transactionStarted = false;
    try {
        await ensureRootFinanceTables();
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        transactionStarted = true;
        const userResult = await client.query('SELECT balance FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (!userResult.rows.length) {
            await rollbackPostgresClient(client, 'server transaction');
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const oldBalance = Number(userResult.rows[0].balance) || 0;
        if (oldBalance < amount) {
            await rollbackPostgresClient(client, 'server transaction');
            transactionStarted = false;
            return res.status(400).json({ success: false, message: 'Insufficient balance' });
        }
        const balanceResult = await client.query(
            'UPDATE users SET balance = balance - $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING balance',
            [amount, userId]
        );
        const newBalance = Number(balanceResult.rows[0].balance) || 0;
        await client.query(
            `INSERT INTO fund_operations
                (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
             VALUES ($1, 'deduct', $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
            [userId, amount, String(body.reason || ''), String(body.adminUsername || req.authUser?.username || '').slice(0, 100), oldBalance, newBalance]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        console.log(`Deducted ${amount} ETB from user ${userId}`);
        return res.json({ success: true, message: 'Funds deducted successfully', newBalance, oldBalance });
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Could not roll back deduct-funds transaction:', rollbackError);
            }
        }
        console.error('Could not deduct funds:', error);
        return res.status(500).json({ success: false, message: 'Failed to deduct funds.' });
    } finally {
        if (client) client.release();
    }
});

// GET - Fetch fund operations
app.get('/api/admin/fund-operations', async (_req, res) => {
    try {
        await ensureRootFinanceTables();
        const result = await dbModule.pool.query(
            `SELECT fo.*, u.username
             FROM fund_operations fo
             LEFT JOIN users u ON fo.user_id = u.id
             ORDER BY fo.created_at DESC
             LIMIT 100`
        );
        res.json({ success: true, operations: Array.isArray(result.rows) ? result.rows : [] });
    } catch (error) {
        console.error('Could not fetch fund operations:', error);
        res.status(500).json({ success: false, message: 'Could not load fund operations.', operations: [] });
    }
});

// GET - Fetch database statistics
app.get('/api/admin/database-stats', requireAuth, async (req, res) => {
    const stats = {};

    try {
        const databaseSize = await dbGet('SELECT pg_database_size(current_database()) AS bytes');
        stats.size = `${(Number(databaseSize.bytes) / (1024 * 1024)).toFixed(1)} MB`;
    } catch (error) {
        console.error('Could not read PostgreSQL database size:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load database statistics.' });
    }

    // Each figure comes from the table it is named after. The old sessions
    // and logs queries read users.last_login, a column the table does not
    // have, so both silently fell back to 0 and the panel never showed the
    // real numbers.
    const readCount = async (sql) => {
        try {
            const row = await dbGet(sql, []);
            return Number(row && row.count ? row.count : 0).toLocaleString();
        } catch (err) {
            return '0';
        }
    };
    
    stats.users = await readCount('SELECT COUNT(*) as count FROM users');
    stats.transactions = await readCount('SELECT COUNT(*) as count FROM transactions');
    stats.sessions = await readCount('SELECT COUNT(*) as count FROM game_sessions');
    stats.logs = await readCount('SELECT COUNT(*) as count FROM activity_logs');
    stats.winners = await readCount("SELECT COUNT(DISTINCT user_id) as count FROM transactions WHERE transaction_type = 'win'");
    
    res.json({ success: true, stats });
});

app.post('/api/admin/system-repair', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'it'].includes(req.authUser && req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot run database maintenance.' });
    }

    try {
        const result = await db.query(`
            SELECT COUNT(*) AS table_count
            FROM information_schema.tables
            WHERE table_schema = 'public'
        `);
        if (!result.rows || result.rows[0] == null) {
            throw new Error('PostgreSQL connectivity check returned no result');
        }
        res.json({ success: true, message: 'PostgreSQL connectivity and schema checks passed.' });
    } catch (error) {
        console.error('Could not run safe database maintenance:', error.message);
        res.status(500).json({ success: false, message: 'Could not run database maintenance.' });
    }
});

function isSafePromotionLink(value) {
    if (value == null || value === '') return true;
    const link = String(value).trim();
    return /^https?:\/\/[^\s]+$/i.test(link) ||
        /^\/(?!\/)[^\s]*$/.test(link) ||
        /^#[^\s]*$/.test(link);
}

function isSafePromotionMessageLinkUrl(value) {
    const link = String(value || '').trim();
    if (!link || /\s/.test(link)) return false;
    if (/^\/(?!\/)[^\s]*$/.test(link) || /^#[^\s]*$/.test(link)) return true;
    try {
        const destination = new URL(link);
        return ['http:', 'https:'].includes(destination.protocol) && Boolean(destination.hostname);
    } catch (error) {
        return false;
    }
}

function normalizePromotionMessageLink(textValue, urlValue) {
    const text = typeof textValue === 'string' ? textValue.trim() : '';
    const url = typeof urlValue === 'string' ? urlValue.trim() : '';
    if (text.length > 100 || url.length > 2048 || Boolean(text) !== Boolean(url) ||
        (url && !isSafePromotionMessageLinkUrl(url))) {
        return { valid: false, text: null, url: null };
    }
    return { valid: true, text: text || null, url: url || null };
}

function isSafePromotionImage(value) {
    const image = String(value || '').trim();
    if (!image || image.length > 7 * 1024 * 1024) return false;
    return /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(image) ||
        /^https?:\/\/[^\s]+$/i.test(image) ||
        /^\/(?!\/)[^\s]*$/.test(image);
}

function normalizePromotionColor(value) {
    if (value == null || value === '') return { valid: true, value: null };
    const color = String(value).trim();
    return /^#[0-9a-f]{6}$/i.test(color)
        ? { valid: true, value: color.toLowerCase() }
        : { valid: false, value: null };
}

function normalizePromotionPopupFlag(value) {
    if (value === true || value === 1 || value === '1') return 1;
    if (value === false || value === 0 || value === '0') return 0;
    return null;
}

let winnerNotificationCampaignTableReady;
function ensureWinnerNotificationCampaignTable() {
    if (!winnerNotificationCampaignTableReady) {
        winnerNotificationCampaignTableReady = dbRunWithRetry(`CREATE TABLE IF NOT EXISTS winner_notification_campaigns (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            page_scope TEXT NOT NULL DEFAULT 'all',
            min_amount INTEGER NOT NULL DEFAULT 1,
            max_amount INTEGER NOT NULL DEFAULT 3000,
            status TEXT NOT NULL DEFAULT 'inactive',
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`, []).catch(error => {
            winnerNotificationCampaignTableReady = null;
            throw error;
        });
    }
    return winnerNotificationCampaignTableReady;
}

function normalizeWinnerNotificationCampaign(body) {
    const minAmount = Number(body.min_amount);
    const maxAmount = Number(body.max_amount);
    const pageScope = body.page_scope;
    const status = body.status;
    if (!Number.isInteger(minAmount) || minAmount < 1 || minAmount > 3000 ||
        !Number.isInteger(maxAmount) || maxAmount < 1 || maxAmount > 3000 ||
        minAmount > maxAmount ||
        !['all', 'homepage'].includes(pageScope) ||
        !['active', 'inactive'].includes(status)) {
        return null;
    }
    return { minAmount, maxAmount, pageScope, status };
}

app.get('/api/admin/winner-notification-campaign', requireAuth, async (req, res) => {
    try {
        await ensureWinnerNotificationCampaignTable();
        const campaign = await dbGetWithRetry(
            'SELECT id, page_scope, min_amount, max_amount, status, updated_at FROM winner_notification_campaigns WHERE id = 1',
            []
        );
        res.json({ success: true, data: campaign || null });
    } catch (error) {
        console.error('Could not load winner notification campaign:', error.message);
        res.status(500).json({ success: false, error: 'Could not load winner notification campaign.' });
    }
});

app.post('/api/admin/winner-notification-campaign', requireAuth, async (req, res) => {
    const values = normalizeWinnerNotificationCampaign(req.body || {});
    if (!values) return res.status(400).json({ success: false, error: 'Check the winner notification scope, status, and 1–3000 ETB amount range.' });
    try {
        await ensureWinnerNotificationCampaignTable();
        const result = await dbRunWithRetry(`INSERT INTO winner_notification_campaigns
            (id, page_scope, min_amount, max_amount, status, updated_at)
            VALUES (1, ?, ?, ?, ?, CURRENT_TIMESTAMP)`, [
            values.pageScope, values.minAmount, values.maxAmount, values.status
        ]);
        res.status(201).json({ success: true, id: result.lastID });
    } catch (error) {
        if (/unique|constraint/i.test(error.message)) {
            return res.status(409).json({ success: false, error: 'A winner notification campaign already exists. Edit the existing one.' });
        }
        console.error('Could not create winner notification campaign:', error.message);
        res.status(500).json({ success: false, error: 'Could not create winner notification campaign.' });
    }
});

app.put('/api/admin/winner-notification-campaign/:id', requireAuth, async (req, res) => {
    if (Number(req.params.id) !== 1) return res.status(404).json({ success: false, error: 'Winner notification campaign not found.' });
    const values = normalizeWinnerNotificationCampaign(req.body || {});
    if (!values) return res.status(400).json({ success: false, error: 'Check the winner notification scope, status, and 1–3000 ETB amount range.' });
    try {
        await ensureWinnerNotificationCampaignTable();
        const result = await dbRunWithRetry(`UPDATE winner_notification_campaigns SET
            page_scope = ?, min_amount = ?, max_amount = ?, status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = 1`, [values.pageScope, values.minAmount, values.maxAmount, values.status]);
        if (!result.changes) return res.status(404).json({ success: false, error: 'Winner notification campaign not found.' });
        res.json({ success: true });
    } catch (error) {
        console.error('Could not update winner notification campaign:', error.message);
        res.status(500).json({ success: false, error: 'Could not update winner notification campaign.' });
    }
});

app.delete('/api/admin/winner-notification-campaign/:id', requireAuth, async (req, res) => {
    if (Number(req.params.id) !== 1) return res.status(404).json({ success: false, error: 'Winner notification campaign not found.' });
    try {
        await ensureWinnerNotificationCampaignTable();
        const result = await dbRunWithRetry('DELETE FROM winner_notification_campaigns WHERE id = 1', []);
        if (!result.changes) return res.status(404).json({ success: false, error: 'Winner notification campaign not found.' });
        res.json({ success: true });
    } catch (error) {
        console.error('Could not delete winner notification campaign:', error.message);
        res.status(500).json({ success: false, error: 'Could not delete winner notification campaign.' });
    }
});

app.get('/api/player/winner-notifications', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, error: 'Sign in to view live winner notices.' });
    try {
        await Promise.all([ensureWinnerNotificationCampaignTable(), ensureLeaderboardHistory()]);
        const campaign = await dbGetWithRetry(
            'SELECT page_scope, min_amount, max_amount, status FROM winner_notification_campaigns WHERE id = 1',
            []
        );
        const cursorResult = await dbGetWithRetry('SELECT COALESCE(MAX(id), 0) AS id FROM leaderboard_game_history', []);
        const latestId = Number(cursorResult && cursorResult.id) || 0;
        const incomingCursor = Number(req.query.cursor);
        const cursor = Number.isSafeInteger(incomingCursor) && incomingCursor >= 0
            ? incomingCursor
            : Math.max(0, latestId - 5);
        const page = req.query.page === 'home' ? 'home' : 'all';
        if (!campaign || campaign.status !== 'active' ||
            (campaign.page_scope === 'homepage' && page !== 'home')) {
            return res.json({
                success: true,
                enabled: Boolean(campaign && campaign.status === 'active'),
                data: [],
                cursor,
                scope: campaign && campaign.page_scope
            });
        }
        const data = await dbAllWithRetry(`SELECT id, username, prize_amount AS amount,
                game_type AS game, played_at AS created_at
            FROM leaderboard_game_history
            WHERE id > ? AND won = 1
              AND prize_amount >= ? AND prize_amount <= ?
              AND CAST(played_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '5 minutes')
            ORDER BY id ASC LIMIT 5`, [
            cursor, Number(campaign.min_amount), Number(campaign.max_amount)
        ]);
        const nextCursor = data.length === 5 ? Number(data[data.length - 1].id) : latestId;
        res.json({
            success: true,
            enabled: true,
            data,
            cursor: nextCursor,
            scope: campaign.page_scope
        });
    } catch (error) {
        console.error('Could not load live winner notifications:', error.message);
        res.status(500).json({ success: false, error: 'Could not load live winner notifications.' });
    }
});

// GET - Fetch active promotions
app.get('/api/promotions', async (req, res) => {
    const today = new Date().toISOString().split('T')[0];
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const includeInactive = req.query.include_inactive === '1' && type === 'sport-match';
    const includeAllCampaigns = req.query.include_inactive === '1' && !type;
    const query = includeInactive
        ? 'SELECT * FROM promotions WHERE type = $1 ORDER BY created_at DESC'
        : includeAllCampaigns
        ? `SELECT * FROM promotions
           WHERE campaign_category IN ('game', 'bonus', 'gift', 'announcement', 'small_popup')
           ORDER BY created_at DESC`
        : `SELECT * FROM promotions
           WHERE status = 'active'
           AND start_date <= $1
           AND end_date >= $2${type ? ' AND type = $3' : ''}
           ORDER BY created_at DESC`;
    const params = includeInactive ? [type] : (includeAllCampaigns ? [] : (type ? [today, today, type] : [today, today]));

    try {
        let rows;
        if (includeInactive || includeAllCampaigns) {
            rows = (await dbModule.pool.query(query, params)).rows;
        } else {
            const activeRows = await cache.getOrLoad('promotions:active', 20, async () => {
                const result = await dbModule.pool.query(
                    `SELECT * FROM promotions
                     WHERE status = 'active' AND start_date <= $1 AND end_date >= $2
                     ORDER BY created_at DESC`,
                    [today, today]
                );
                return result.rows;
            });
            rows = type ? activeRows.filter(promotion => promotion.type === type) : activeRows;
        }
        console.log('✅ Fetched', rows.length, 'active promotions');
        res.json({ success: true, data: rows, count: rows.length });
    } catch (error) {
        console.error('❌ Error fetching promotions:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

let promotionNotificationReadsReady;
function ensurePromotionNotificationReadsTable() {
    if (!promotionNotificationReadsReady) {
        promotionNotificationReadsReady = dbRunWithRetry(`CREATE TABLE IF NOT EXISTS promotion_notification_reads (
            user_id BIGINT NOT NULL,
            promotion_id BIGINT NOT NULL,
            read_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, promotion_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (promotion_id) REFERENCES promotions(id) ON DELETE CASCADE
        )`, []).then(() => dbRunWithRetry(
            'CREATE INDEX IF NOT EXISTS idx_promotion_notification_reads_user ON promotion_notification_reads(user_id, read_at)',
            []
        )).catch(error => {
            promotionNotificationReadsReady = null;
            throw error;
        });
    }
    return promotionNotificationReadsReady;
}

app.get('/api/player/notifications', async (req, res) => {
    const tokenMatch = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) {
        return res.status(401).json({ success: false, message: 'Sign in to view notifications.' });
    }

    try {
        await ensurePromotionNotificationReadsTable();
        const today = new Date().toISOString().split('T')[0];
        const userId = Number(claims.uid);
        const [notifications, unread] = await Promise.all([
            dbAllWithRetry(`SELECT p.id, p.title, p.message, p.message_link_text, p.image, p.campaign_category,
                    p.button_text, p.button_link, p.created_at,
                    CASE WHEN r.read_at IS NULL THEN 0 ELSE 1 END AS is_read
                FROM promotions p
                LEFT JOIN promotion_notification_reads r
                    ON r.promotion_id = p.id AND r.user_id = ?
                WHERE p.status = 'active' AND p.type != 'sport-match'
                  AND p.start_date <= ? AND p.end_date >= ?
                ORDER BY p.created_at DESC
                LIMIT 50`, [userId, today, today]),
            dbGetWithRetry(`SELECT COUNT(*) AS count
                FROM promotions p
                LEFT JOIN promotion_notification_reads r
                    ON r.promotion_id = p.id AND r.user_id = ?
                WHERE p.status = 'active' AND p.type != 'sport-match'
                  AND p.start_date <= ? AND p.end_date >= ?
                  AND r.read_at IS NULL`, [userId, today, today])
        ]);
        res.json({
            success: true,
            data: notifications,
            unreadCount: Number(unread && unread.count) || 0
        });
    } catch (error) {
        console.error('❌ Error loading player notifications:', error.message);
        res.status(500).json({ success: false, message: 'Unable to load notifications.' });
    }
});

app.post('/api/player/notifications/read', async (req, res) => {
    const tokenMatch = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) {
        return res.status(401).json({ success: false, message: 'Sign in to update notifications.' });
    }

    try {
        await ensurePromotionNotificationReadsTable();
        const today = new Date().toISOString().split('T')[0];
        const promotionIds = Array.isArray(req.body.promotionIds)
            ? [...new Set(req.body.promotionIds.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 50)
            : [];
        if (!promotionIds.length) {
            return res.status(400).json({ success: false, message: 'Select notifications to mark as read.' });
        }
        const placeholders = promotionIds.map(() => '?').join(', ');
        const result = await dbRunWithRetry(`INSERT INTO promotion_notification_reads (user_id, promotion_id)
            SELECT ?, p.id FROM promotions p
            WHERE p.status = 'active' AND p.type != 'sport-match'
              AND p.start_date <= ? AND p.end_date >= ?
              AND p.id IN (${placeholders}) ON CONFLICT DO NOTHING`, [Number(claims.uid), today, today, ...promotionIds]);
        res.json({ success: true, markedRead: result.changes });
    } catch (error) {
        console.error('❌ Error marking player notifications read:', error.message);
        res.status(500).json({ success: false, message: 'Unable to update notifications.' });
    }
});

// POST - Create new promotion
app.post('/api/promotions', async (req, res) => {
    const { title, message, type, campaign_category, popup_style, popup_on_login, popup_on_homepage, popup_auto_slide, popup_slide_interval, image, images, image_link, button_text, button_link, sound, status, start_date, end_date,
        message_link_text, message_link_url, popup_background_color, popup_text_color, scrolling_background_color, scrolling_text_color } = req.body;
    
    // Validation
    if (!title || !message || !type) {
        return res.status(400).json({
            success: false,
            error: 'Title, message, and type are required'
        });
    }
    const campaignCategories = ['game', 'bonus', 'gift', 'announcement', 'small_popup'];
    const campaignCategory = campaign_category || (type === 'sport-match' ? 'game' : 'announcement');
    if (!campaignCategories.includes(campaignCategory)) {
        return res.status(400).json({ success: false, error: 'Choose a valid campaign category.' });
    }
    if (campaignCategory === 'small_popup' && type === 'sport-match') {
        return res.status(400).json({ success: false, error: 'Small popup campaigns cannot use the sport-match display type.' });
    }
    const promotionType = campaignCategory === 'small_popup' ? 'both' : type;
    const popupStyle = campaignCategory === 'small_popup' ? 'corner' : (popup_style || 'fullscreen');
    const popupOnLogin = campaignCategory === 'small_popup' ? 1 :
        popup_on_login == null ? 1 : normalizePromotionPopupFlag(popup_on_login);
    const popupOnHomepage = campaignCategory === 'small_popup' ? 1 :
        popup_on_homepage == null ? 1 : normalizePromotionPopupFlag(popup_on_homepage);
    const popupAutoSlide = popup_auto_slide == null
        ? (popupStyle === 'fullscreen' ? 1 : 0)
        : normalizePromotionPopupFlag(popup_auto_slide);
    const popupSlideInterval = popup_slide_interval == null ? 12 : Number(popup_slide_interval);
    if (!['fullscreen', 'corner'].includes(popupStyle) || popupOnLogin == null || popupOnHomepage == null ||
        popupAutoSlide == null || !Number.isInteger(popupSlideInterval) || popupSlideInterval < 3 || popupSlideInterval > 120) {
        return res.status(400).json({ success: false, error: 'Choose a valid popup style and popup timing.' });
    }
    const promotionImages = images == null ? [image] : images;
    if (promotionType === 'sport-match' && (
        !Array.isArray(promotionImages) ||
        promotionImages.length < 1 ||
        promotionImages.length > 5 ||
        promotionImages.some(promotionImage => !isSafePromotionImage(promotionImage)) ||
        !button_link
    )) {
        return res.status(400).json({ success: false, error: 'Sport promotions require 1 to 5 valid banner images and a Play button link.' });
    }
    if (promotionType === 'sport-match' && typeof button_text === 'string' && button_text.trim().length > 100) {
        return res.status(400).json({ success: false, error: 'Promotion button text must be 100 characters or fewer.' });
    }
    if (!isSafePromotionLink(image_link) || !isSafePromotionLink(button_link)) {
        return res.status(400).json({ success: false, error: 'Promotion links must use http(s), a site-relative path, or a hash link.' });
    }
    const messageLink = normalizePromotionMessageLink(message_link_text, message_link_url);
    if (!messageLink.valid) {
        return res.status(400).json({ success: false, error: 'Enter both a popup message link label and a valid destination (maximum 100 and 2048 characters).' });
    }
    const promotionColors = {
        popup_background_color: normalizePromotionColor(popup_background_color),
        popup_text_color: normalizePromotionColor(popup_text_color),
        scrolling_background_color: normalizePromotionColor(scrolling_background_color),
        scrolling_text_color: normalizePromotionColor(scrolling_text_color)
    };
    if (Object.values(promotionColors).some(color => !color.valid)) {
        return res.status(400).json({ success: false, error: 'Promotion colors must be valid six-digit hex colors.' });
    }
    
    // Set default dates if not provided
    const startDate = start_date || new Date().toISOString().split('T')[0];
    const endDate = end_date || new Date(Date.now() + 7*24*60*60*1000).toISOString().split('T')[0];
    
    const primaryImage = promotionType === 'sport-match' ? promotionImages[0] : image;
    const imageList = promotionType === 'sport-match' ? JSON.stringify(promotionImages) : null;
    const promotionButtonText = promotionType === 'sport-match'
        ? (typeof button_text === 'string' && button_text.trim() ? button_text.trim() : 'VIEW SPORT MATCHES')
        : (button_text || 'PLAY NOW!');
    const query = `INSERT INTO promotions
        (title, message, message_link_text, message_link_url, type, campaign_category, popup_style, popup_on_login, popup_on_homepage, popup_auto_slide, popup_slide_interval,
         image, images, image_link, button_text, button_link, sound,
         popup_background_color, popup_text_color, scrolling_background_color, scrolling_text_color,
         status, start_date, end_date, views)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, 0)
        RETURNING id`;

    try {
        const result = await dbModule.pool.query(query, [title, message, messageLink.text, messageLink.url, promotionType, campaignCategory, popupStyle, popupOnLogin, popupOnHomepage,
        popupAutoSlide, popupSlideInterval, primaryImage, imageList, image_link ? String(image_link).trim() : null,
        promotionButtonText, button_link ? String(button_link).trim() : null, sound,
        promotionColors.popup_background_color.value, promotionColors.popup_text_color.value,
        promotionColors.scrolling_background_color.value, promotionColors.scrolling_text_color.value,
        status || 'active', startDate, endDate]);
        const id = result.rows[0].id;
        await cache.invalidate('promotions:active');
        console.log('✅ Promotion created with ID:', id);
        res.json({ success: true, message: 'Promotion created successfully', id });
    } catch (error) {
        console.error('❌ Error creating promotion:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// PUT - Update promotion
app.put('/api/promotions/:id', async (req, res) => {
    const { id } = req.params;
    const { title, message, type, campaign_category, popup_style, popup_on_login, popup_on_homepage, popup_auto_slide, popup_slide_interval, image, images, image_link, button_text, button_link, sound, status, start_date, end_date,
        message_link_text, message_link_url, popup_background_color, popup_text_color, scrolling_background_color, scrolling_text_color } = req.body;
    const campaignCategories = ['game', 'bonus', 'gift', 'announcement', 'small_popup'];
    if (campaign_category != null && !campaignCategories.includes(campaign_category)) {
        return res.status(400).json({ success: false, error: 'Choose a valid campaign category.' });
    }
    if (campaign_category === 'small_popup' && type === 'sport-match') {
        return res.status(400).json({ success: false, error: 'Small popup campaigns cannot use the sport-match display type.' });
    }
    const promotionType = campaign_category === 'small_popup' ? 'both' : type;
    const popupStyle = campaign_category === 'small_popup' ? 'corner' : (popup_style == null ? null : popup_style);
    const popupOnLogin = campaign_category === 'small_popup' ? 1 :
        popup_on_login == null ? null : normalizePromotionPopupFlag(popup_on_login);
    const popupOnHomepage = campaign_category === 'small_popup' ? 1 :
        popup_on_homepage == null ? null : normalizePromotionPopupFlag(popup_on_homepage);
    const popupAutoSlide = popup_auto_slide == null ? null : normalizePromotionPopupFlag(popup_auto_slide);
    const popupSlideInterval = popup_slide_interval == null ? null : Number(popup_slide_interval);
    if ((popupStyle != null && !['fullscreen', 'corner'].includes(popupStyle)) ||
        (popup_on_login != null && popupOnLogin == null) ||
        (popup_on_homepage != null && popupOnHomepage == null) ||
        (popup_auto_slide != null && popupAutoSlide == null) ||
        (popup_slide_interval != null &&
            (!Number.isInteger(popupSlideInterval) || popupSlideInterval < 3 || popupSlideInterval > 120))) {
        return res.status(400).json({ success: false, error: 'Choose a valid popup style and popup timing.' });
    }
    const promotionColors = {
        popup_background_color: normalizePromotionColor(popup_background_color),
        popup_text_color: normalizePromotionColor(popup_text_color),
        scrolling_background_color: normalizePromotionColor(scrolling_background_color),
        scrolling_text_color: normalizePromotionColor(scrolling_text_color)
    };
    if (Object.entries(promotionColors).some(([field, color]) =>
        Object.prototype.hasOwnProperty.call(req.body, field) && !color.valid
    )) {
        return res.status(400).json({ success: false, error: 'Promotion colors must be valid six-digit hex colors.' });
    }
    if (promotionType === 'sport-match' && typeof button_text === 'string' && button_text.trim().length > 100) {
        return res.status(400).json({ success: false, error: 'Promotion button text must be 100 characters or fewer.' });
    }
    let imageToSave = image;
    let imagesToSave = null;
    if (promotionType === 'sport-match' && images != null) {
        if (!Array.isArray(images) || images.length < 1 || images.length > 5 ||
            images.some(promotionImage => !isSafePromotionImage(promotionImage))) {
            return res.status(400).json({ success: false, error: 'Sport promotions require 1 to 5 valid banner images.' });
        }
        imageToSave = images[0];
        imagesToSave = JSON.stringify(images);
    } else if (promotionType === 'sport-match' && image != null) {
        if (!isSafePromotionImage(image)) {
            return res.status(400).json({ success: false, error: 'Sport promotions require a valid banner image.' });
        }
        imagesToSave = JSON.stringify([image]);
    }
    if (!isSafePromotionLink(image_link) || !isSafePromotionLink(button_link)) {
        return res.status(400).json({ success: false, error: 'Promotion links must use http(s), a site-relative path, or a hash link.' });
    }
    const hasMessageLinkFields = Object.prototype.hasOwnProperty.call(req.body, 'message_link_text') ||
        Object.prototype.hasOwnProperty.call(req.body, 'message_link_url');
    if (hasMessageLinkFields &&
        (!Object.prototype.hasOwnProperty.call(req.body, 'message_link_text') ||
         !Object.prototype.hasOwnProperty.call(req.body, 'message_link_url'))) {
        return res.status(400).json({ success: false, error: 'Provide both popup message link fields together.' });
    }
    const messageLink = hasMessageLinkFields
        ? normalizePromotionMessageLink(message_link_text, message_link_url)
        : { valid: true, text: null, url: null };
    if (!messageLink.valid) {
        return res.status(400).json({ success: false, error: 'Enter both a popup message link label and a valid destination (maximum 100 and 2048 characters).' });
    }
    
    const query = `UPDATE promotions SET
                   title = $1, message = $2,
                   message_link_text = CASE WHEN $3::int = 1 THEN $4 ELSE message_link_text END,
                   message_link_url = CASE WHEN $5::int = 1 THEN $6 ELSE message_link_url END,
                   type = $7, campaign_category = COALESCE($8, campaign_category), image = COALESCE($9, image), images = COALESCE($10, images),
                   popup_style = COALESCE($11, popup_style), popup_on_login = COALESCE($12, popup_on_login), popup_on_homepage = COALESCE($13, popup_on_homepage),
                   popup_auto_slide = COALESCE($14, popup_auto_slide), popup_slide_interval = COALESCE($15, popup_slide_interval),
                   image_link = COALESCE($16, image_link), button_text = COALESCE($17, button_text), button_link = COALESCE($18, button_link), sound = $19,
                   popup_background_color = CASE WHEN $20::int = 1 THEN $21 ELSE popup_background_color END,
                   popup_text_color = CASE WHEN $22::int = 1 THEN $23 ELSE popup_text_color END,
                   scrolling_background_color = CASE WHEN $24::int = 1 THEN $25 ELSE scrolling_background_color END,
                   scrolling_text_color = CASE WHEN $26::int = 1 THEN $27 ELSE scrolling_text_color END,
                   status = $28, start_date = $29, end_date = $30, updated_at = CURRENT_TIMESTAMP
                   WHERE id = $31`;
    
    const promotionButtonText = promotionType === 'sport-match'
        ? (typeof button_text === 'string' && button_text.trim() ? button_text.trim() : 'VIEW SPORT MATCHES')
        : button_text;
    try {
        const result = await dbModule.pool.query(query, [title, message,
        hasMessageLinkFields ? 1 : 0, messageLink.text,
        hasMessageLinkFields ? 1 : 0, messageLink.url,
        promotionType, campaign_category || null, imageToSave == null ? null : imageToSave, imagesToSave,
        popupStyle, popupOnLogin, popupOnHomepage,
        popupAutoSlide, popupSlideInterval,
        image_link == null ? null : String(image_link).trim(),
        promotionButtonText == null ? null : String(promotionButtonText),
        button_link == null ? null : String(button_link).trim(), sound,
        Object.prototype.hasOwnProperty.call(req.body, 'popup_background_color') ? 1 : 0,
        promotionColors.popup_background_color.value,
        Object.prototype.hasOwnProperty.call(req.body, 'popup_text_color') ? 1 : 0,
        promotionColors.popup_text_color.value,
        Object.prototype.hasOwnProperty.call(req.body, 'scrolling_background_color') ? 1 : 0,
        promotionColors.scrolling_background_color.value,
        Object.prototype.hasOwnProperty.call(req.body, 'scrolling_text_color') ? 1 : 0,
        promotionColors.scrolling_text_color.value,
        status, start_date, end_date, id]);
        await cache.invalidate('promotions:active');
        console.log('✅ Promotion updated, rows affected:', result.rowCount);
        res.json({ success: true, message: 'Promotion updated successfully' });
    } catch (error) {
        console.error('❌ Error updating promotion:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// DELETE - Delete promotion
app.delete('/api/promotions/:id', async (req, res) => {
    const { id } = req.params;
    
    try {
        const result = await dbModule.pool.query('DELETE FROM promotions WHERE id = $1', [id]);
        await cache.invalidate('promotions:active');
        console.log('✅ Promotion deleted, rows affected:', result.rowCount);
        res.json({ success: true, message: 'Promotion deleted successfully' });
    } catch (error) {
        console.error('❌ Error deleting promotion:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========================================
// HERO SLIDES API ENDPOINTS
// ========================================

app.post(
    '/api/admin/slides/upload-video',
    express.raw({ type: ['video/mp4', 'video/webm'], limit: '12mb' }),
    (req, res, next) => {
        req.heroSlideVideoBuffer = req.body;
        req.body = {};
        next();
    },
    requireAuth,
    async (req, res) => {
        if (!['superroot', 'admin', 'marketer'].includes(req.authUser.role)) {
            return res.status(403).json({ success: false, error: 'Your role cannot manage website slides.' });
        }
        if (!Buffer.isBuffer(req.heroSlideVideoBuffer) || req.heroSlideVideoBuffer.length === 0) {
            return res.status(400).json({ success: false, error: 'Choose a non-empty MP4 or WebM video.' });
        }

        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const extension = contentType === 'video/mp4' ? '.mp4' : contentType === 'video/webm' ? '.webm' : null;
        if (!extension) {
            return res.status(415).json({ success: false, error: 'Only MP4 and WebM videos are supported.' });
        }

        const filename = `${crypto.randomBytes(16).toString('hex')}${extension}`;
        try {
            const video = await storage.uploadBuffer(req.heroSlideVideoBuffer, {
                filename,
                contentType,
                folder: 'banner-videos',
                localDirectory: path.join(__dirname, 'media', 'banner-videos'),
                localUrlPrefix: '/media/banner-videos'
            });
            res.status(201).json({ success: true, video });
        } catch (error) {
            console.error('❌ Error saving hero slide video:', error.message);
            res.status(500).json({ success: false, error: 'Could not save the banner video.' });
        }
    }
);

function parseHeroSlideAdjustments(body) {
    const fields = {
        image_scale: { min: 100, max: 250 },
        image_position_x: { min: 0, max: 100 },
        image_position_y: { min: 0, max: 100 },
        image_brightness: { min: 50, max: 150 },
        image_contrast: { min: 50, max: 150 },
        image_saturation: { min: 0, max: 200 }
    };
    const values = {};
    for (const [field, limits] of Object.entries(fields)) {
        const rawValue = body[field];
        if (rawValue == null || rawValue === '') {
            values[field] = null;
            continue;
        }
        const value = Number(rawValue);
        if (!Number.isInteger(value) || value < limits.min || value > limits.max) {
            return { error: `${field.replace(/_/g, ' ')} must be a whole number from ${limits.min} to ${limits.max}.` };
        }
        values[field] = value;
    }
    return { values };
}

// GET - Public requests receive active slides; Root can request inactive slides for management.
app.get('/api/slides', async (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    const query = includeInactive
        ? 'SELECT * FROM hero_slides ORDER BY slide_order ASC'
        : "SELECT * FROM hero_slides WHERE status = 'active' ORDER BY slide_order ASC";
    
    try {
        const rows = includeInactive
            ? (await dbModule.pool.query(query)).rows
            : await cache.getOrLoad('slides:active', 20, async () => {
                const result = await dbModule.pool.query(query);
                return result.rows;
            });
        console.log('✅ Fetched', rows.length, includeInactive ? 'banner slides' : 'active slides');
        const slides = rows.map(row => ({ ...row, video: storage.normalizePublicUrl(row.video) }));
        res.json({ success: true, data: slides, count: slides.length });
    } catch (error) {
        console.error('❌ Error fetching slides:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST - Create new slide
app.post('/api/slides', async (req, res) => {
    const { title, description, button_text, button_link, image, video, status, slide_order } = req.body;
    const parsedAdjustments = parseHeroSlideAdjustments(req.body);
    if (parsedAdjustments.error) {
        return res.status(400).json({ success: false, error: parsedAdjustments.error });
    }
    const adjustments = parsedAdjustments.values;

    const normalizedTitle = typeof title === 'string' ? title.trim() : '';
    const normalizedDescription = typeof description === 'string' ? description.trim() : '';
    const hasMedia = Boolean(
        (typeof image === 'string' && image.trim()) ||
        (typeof video === 'string' && video.trim())
    );

    if (!hasMedia && (!normalizedTitle || !normalizedDescription)) {
        return res.status(400).json({
            success: false,
            error: 'Add a title and description, or upload a banner image or video'
        });
    }
    
    const query = `INSERT INTO hero_slides (
                       title, description, button_text, button_link, image, video, status, slide_order,
                       image_scale, image_position_x, image_position_y, image_brightness, image_contrast,
                       image_saturation
                   ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                   RETURNING id`;

    try {
        const result = await db.query(query, [
            normalizedTitle,
            normalizedDescription,
            button_text || 'Learn More',
            button_link || '#',
            image || null,
            video || null,
            status || 'active',
            slide_order || 1,
            adjustments.image_scale ?? 100,
            adjustments.image_position_x ?? 50,
            adjustments.image_position_y ?? 50,
            adjustments.image_brightness ?? 110,
            adjustments.image_contrast ?? 110,
            adjustments.image_saturation ?? 115
        ]);
        const id = result.rows[0]?.id;
        if (!id) throw new Error('Hero slide insert did not return an ID');
        await cache.invalidate('slides:active');
        console.log('✅ Slide created with ID:', id);
        res.json({
            success: true,
            message: 'Slide created successfully',
            id
        });
    } catch (err) {
        console.error('❌ Error creating slide:', err.message);
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// PUT - Update slide
app.put('/api/slides/:id', async (req, res) => {
    const { id } = req.params;
    const { title, description, button_text, button_link, image, video, status, slide_order } = req.body;
    const parsedAdjustments = parseHeroSlideAdjustments(req.body);
    if (parsedAdjustments.error) {
        return res.status(400).json({ success: false, error: parsedAdjustments.error });
    }
    const adjustments = parsedAdjustments.values;
    
    const query = `UPDATE hero_slides SET 
                   title = $1, description = $2, button_text = $3, button_link = $4, 
                   image = $5, video = $6, status = $7, slide_order = $8,
                   image_scale = COALESCE($9, image_scale),
                   image_position_x = COALESCE($10, image_position_x),
                   image_position_y = COALESCE($11, image_position_y),
                   image_brightness = COALESCE($12, image_brightness),
                   image_contrast = COALESCE($13, image_contrast),
                   image_saturation = COALESCE($14, image_saturation),
                   updated_at = CURRENT_TIMESTAMP
                   WHERE id = $15`;
    
    try {
        const result = await dbModule.pool.query(query, [
        title, description, button_text, button_link, image, video || null, status, slide_order,
        adjustments.image_scale, adjustments.image_position_x, adjustments.image_position_y,
        adjustments.image_brightness, adjustments.image_contrast, adjustments.image_saturation, id
        ]);
        await cache.invalidate('slides:active');
        console.log('✅ Slide updated, rows affected:', result.rowCount);
        res.json({ success: true, message: 'Slide updated successfully' });
    } catch (error) {
        console.error('❌ Error updating slide:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// DELETE - Delete slide
app.delete('/api/slides/:id', async (req, res) => {
    const { id } = req.params;
    
    try {
        const result = await dbModule.pool.query('DELETE FROM hero_slides WHERE id = $1', [id]);
        await cache.invalidate('slides:active');
        console.log('✅ Slide deleted, rows affected:', result.rowCount);
        res.json({ success: true, message: 'Slide deleted successfully' });
    } catch (error) {
        console.error('❌ Error deleting slide:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========================================
// LEADERBOARD SETTINGS API
// ========================================

app.get('/api/admin/leaderboard/analysis', requireAuth, async (req, res) => {
    try {
        await ensureLeaderboardHistory();
        await syncLeaderboardBetHistory();
        await ensureGameActivityTables();
        const period = String(req.query.period || 'week');
        const selectedDate = String(req.query.date || '');
        const parsedSelectedDate = new Date(`${selectedDate}T00:00:00.000Z`);
        const dateIsValid = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) &&
            Number.isFinite(parsedSelectedDate.getTime()) &&
            parsedSelectedDate.toISOString().slice(0, 10) === selectedDate;
        if (!['today', 'week', 'month', 'all'].includes(period) ||
            (selectedDate && !dateIsValid)) {
            return res.status(400).json({ success: false, error: 'Choose a valid analysis period and calendar date.' });
        }
        const historyCondition = dateIsValid
            ? "CAST(CAST(played_at AS TIMESTAMPTZ) AS DATE) = CAST(? AS DATE)"
            : period === 'today'
                ? "CAST(CAST(played_at AS TIMESTAMPTZ) AS DATE) = CURRENT_DATE"
                : period === 'week'
                    ? "CAST(played_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '7 days')"
                    : period === 'month'
                        ? "CAST(played_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '30 days')"
                        : '1 = 1';
        const eventCondition = dateIsValid
            ? "CAST(CAST(created_at AS TIMESTAMPTZ) AS DATE) = CAST(? AS DATE)"
            : period === 'today'
                ? "CAST(CAST(created_at AS TIMESTAMPTZ) AS DATE) = CURRENT_DATE"
                : period === 'week'
                    ? "CAST(created_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '7 days')"
                    : period === 'month'
                        ? "CAST(created_at AS TIMESTAMPTZ) >= (CURRENT_TIMESTAMP - INTERVAL '30 days')"
                        : '1 = 1';
        const historyParams = dateIsValid ? [selectedDate] : [];
        const settings = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const orderBy = {
            wins: 'wins DESC, winnings DESC',
            winrate: 'winRate DESC, wins DESC',
            earnings: 'winnings DESC, wins DESC',
            games: 'games DESC, wins DESC'
        }[(settings && settings.ranking_method) || 'wins'] || 'wins DESC, winnings DESC';
        const configuredGames = await ensureLeaderboardGameSettings();
        const qualificationFilter = leaderboardQualificationFilter(configuredGames);
        const filteredHistoryCondition = `(${historyCondition})${qualificationFilter.sql}`;
        const filteredHistoryParams = [...historyParams, ...qualificationFilter.params];
        const summary = await dbGet(`SELECT COUNT(*) AS rounds,
                COUNT(DISTINCT user_id) AS players,
                COALESCE(SUM(won), 0) AS wins,
                COALESCE(SUM(CASE WHEN won = 1 THEN prize_amount ELSE 0 END), 0) AS winnings
            FROM leaderboard_game_history WHERE ${filteredHistoryCondition}`, filteredHistoryParams);
        const awardSummary = await dbGet(`SELECT COALESCE(SUM(amount), 0) AS awards
            FROM leaderboard_awards WHERE ${eventCondition}`, dateIsValid ? [selectedDate] : []);
        const players = await dbGetAll(`SELECT user_id AS userId,
                MAX(h.username) AS username,
                COUNT(*) AS games,
                SUM(won) AS wins,
                ROUND(100.0 * SUM(won) / COUNT(*), 1) AS winRate,
                SUM(CASE WHEN won = 1 THEN prize_amount ELSE 0 END) AS winnings
            FROM leaderboard_game_history h
            WHERE ${filteredHistoryCondition}
            GROUP BY user_id
            HAVING COUNT(*) >= ?
               AND 100.0 * SUM(won) / COUNT(*) >= ?
            ORDER BY ${orderBy}
            LIMIT ?`, [
            ...filteredHistoryParams,
            Math.max(1, Number(settings && settings.min_rounds_qualify) || 10),
            Math.max(0, Math.min(100, Number(settings && settings.min_win_rate) || 0)),
            Math.min(100, Math.max(1, Number(settings && settings.max_players_shown) || 10))
        ]);
        const activity = await dbGetAll(`SELECT * FROM (
            SELECT h.username, h.game_type AS gameType,
                stake_amount AS stake, won, prize_amount AS prize, played_at AS playedAt,
                'result' AS eventType
            FROM leaderboard_game_history h
            WHERE ${filteredHistoryCondition}
            UNION ALL
            SELECT e.username, COALESCE(NULLIF(e.game_type, ''), 'Game') AS gameType,
                CASE WHEN event_type = 'game_stake' THEN amount ELSE NULL END AS stake,
                NULL AS won,
                CASE WHEN event_type = 'game_payout' THEN amount ELSE NULL END AS prize,
                created_at AS playedAt, event_type AS eventType
            FROM game_activity_events e
            WHERE e.event_type IN ('game_stake', 'game_payout')
              AND ${eventCondition}
            UNION ALL
            SELECT a.username, 'Leaderboard prize' AS gameType, a.stake_amount AS stake,
                1 AS won, amount AS prize, created_at AS playedAt, 'leaderboard_prize' AS eventType
            FROM leaderboard_awards a
            WHERE ${eventCondition}
        )
            ORDER BY CAST(playedAt AS TIMESTAMPTZ) DESC
            LIMIT 50`, [
                ...filteredHistoryParams,
                ...(dateIsValid ? [selectedDate, selectedDate] : [])
            ]);
        res.json({
            success: true,
            data: {
                period,
                selected_date: dateIsValid ? selectedDate : null,
                summary: {
                    rounds: Number(summary.rounds) || 0,
                    players: Number(summary.players) || 0,
                    wins: Number(summary.wins) || 0,
                    winnings: Number(summary.winnings) || 0,
                    awards: Number(awardSummary.awards) || 0
                },
                players,
                activity
            }
        });
    } catch (error) {
        console.error('Could not load leaderboard analysis:', error.message);
        res.status(500).json({ success: false, error: 'Could not load leaderboard analysis.' });
    }
});

// GET - Fetch leaderboard settings
app.get('/api/leaderboard/settings', async (req, res) => {
    try {
        await runLeaderboardSettlementCheck();
        await ensureLeaderboardPayoutTables();
        const row = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const settings = row || {
            min_rounds_qualify: 10,
            min_win_rate: 50,
            max_players_shown: 10,
            reset_period: 'daily',
            ranking_method: 'wins',
            show_inactive_players: 'no',
            leaderboard_enabled: 1,
            point_exchange_amount: 1,
            point_limit_amount: 0,
            point_limit_period: 'daily',
            ...Object.fromEntries(leaderboardStakes.flatMap(stake => [
                [`prize_pool_${stake}`, 0],
                [`distribution_${stake}`, 'decreasing'],
                [`distribution_weights_${stake}`, '']
            ]))
        };
        const period = await getLeaderboardPeriodState(settings.reset_period || 'daily');
        const stakeSettings = await getLeaderboardStakeSettings();
        const stakes = await Promise.all(stakeSettings.map(async configured => {
            const rollover = await dbGet(`SELECT COALESCE(rollover_amount, 0) AS amount
                FROM leaderboard_settlements WHERE stake_amount = ? ORDER BY id DESC LIMIT 1`, [configured.stake_amount]);
            return {
                stake_amount: Number(configured.stake_amount),
                enabled: Number(configured.enabled) === 1,
                prize_pool: Number(configured.prize_pool) || 0,
                current_prize_pool: Math.round(((Number(configured.prize_pool) || 0) +
                    (Number(rollover && rollover.amount) || 0)) * 100) / 100,
                distribution_method: configured.distribution_method,
                distribution_weights: configured.distribution_weights
            };
        }));
        const gameSettings = await ensureLeaderboardGameSettings();
        const games = gameSettings.map(game => ({
            game_type: game.game_type,
            enabled: Number(game.enabled) === 1,
            minimum_players: Math.max(1, Math.min(600, Number(game.minimum_players) || 1))
        }));
        res.json({
            success: true,
            data: { ...settings, stakes, games, ...period, server_time: new Date().toISOString() }
        });
    } catch (error) {
        console.error('❌ Error fetching settings:', error.message);
        res.status(500).json({ success: false, error: 'Unable to load leaderboard settings.' });
    }
});

// POST - Save leaderboard settings
app.post('/api/leaderboard/settings', requireAuth, async (req, res) => {
    const {
        min_rounds_qualify,
        min_win_rate,
        max_players_shown,
        reset_period,
        ranking_method,
        show_inactive_players,
        leaderboard_enabled,
        point_exchange_amount,
        point_limit_amount,
        point_limit_period
    } = req.body;
    const validResetPeriods = new Set(['daily', '2days', '3days', '4days', 'weekly', 'monthly', 'never']);
    const validRankingMethods = new Set(['wins', 'winrate', 'earnings', 'games']);
    const validDistributionMethods = new Set(['decreasing', 'equal', 'topHeavy', 'custom']);
    const configuredStakes = req.body.stakes;
    const configuredGames = req.body.qualifying_games;
    const rounds = Number(min_rounds_qualify);
    const winRate = Number(min_win_rate);
    const maxPlayers = Number(max_players_shown);

    const pointExchange = Number(point_exchange_amount);
    const pointLimit = Number(point_limit_amount);
    const pointLimitPeriod = String(point_limit_period || 'daily');
    if (!Number.isInteger(rounds) || rounds < 1 ||
        !Number.isFinite(winRate) || winRate < 0 || winRate > 100 ||
        !Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 50 ||
        !validResetPeriods.has(reset_period) ||
        !validRankingMethods.has(ranking_method) ||
        !['yes', 'no'].includes(show_inactive_players) ||
        !['daily', 'weekly'].includes(pointLimitPeriod) ||
        !Number.isFinite(pointExchange) || pointExchange < 0.01 || pointExchange > 10000 ||
        !Number.isFinite(pointLimit) || pointLimit < 0 || pointLimit > 1000000000 ||
        !Array.isArray(configuredStakes) || configuredStakes.length < 1 || configuredStakes.length > 20 ||
        (configuredGames !== undefined && (!Array.isArray(configuredGames) || configuredGames.length > 100))) {
        return res.status(400).json({ success: false, error: 'Invalid leaderboard settings' });
    }
    const seenStakes = new Set();
    const normalizedStakes = [];
    for (const configured of configuredStakes) {
        const stake = Number(configured && configured.stake_amount);
        const pool = Number(configured && configured.prize_pool);
        const method = configured && configured.distribution_method || 'decreasing';
        const weights = String(configured && configured.distribution_weights || '').trim();
        const parsedWeights = weights ? weights.split(',').map(value => Number(value.trim())) : [];
        if (!Number.isInteger(stake) || stake < 1 || stake > 20000 || seenStakes.has(stake) ||
            !Number.isFinite(pool) || pool < 0 || pool > 1000000000 ||
            !validDistributionMethods.has(method) ||
            (method === 'custom' && (!parsedWeights.length || parsedWeights.length > 50 ||
                parsedWeights.some(value => !Number.isFinite(value) || value <= 0)))) {
            return res.status(400).json({ success: false, error: `Invalid qualification stake, prize pool, or distribution settings for ${stake} ETB.` });
        }
        seenStakes.add(stake);
        normalizedStakes.push({ stake, pool, method, weights });
    }
    const seenGames = new Set();
    const normalizedGames = [];
    for (const configured of configuredGames || []) {
        const gameType = String(configured && configured.game_type || '').trim();
        const minimumPlayers = Number(configured && configured.minimum_players);
        if (!gameType || gameType.length > 100 || seenGames.has(gameType) ||
            typeof (configured && configured.enabled) !== 'boolean' ||
            !Number.isInteger(minimumPlayers) || minimumPlayers < 1 || minimumPlayers > 600) {
            return res.status(400).json({ success: false, error: `Invalid leaderboard game qualification setting: ${gameType || 'unknown game'}.` });
        }
        seenGames.add(gameType);
        normalizedGames.push({ gameType, enabled: configured.enabled, minimumPlayers });
    }

    try {
        await ensureLeaderboardHistory();
        await syncLeaderboardBetHistory();
        await ensureLeaderboardPayoutTables();
        const availableGames = await ensureLeaderboardGameSettings();
        const availableGameTypes = new Set(availableGames.map(game => game.game_type));
        if (normalizedGames.some(game => !availableGameTypes.has(game.gameType))) {
            return res.status(400).json({ success: false, error: 'A game qualification setting is no longer available. Reload settings and try again.' });
        }
        const current = await dbGet('SELECT reset_period FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const result = await dbTransaction(async transaction => {
            const saved = await transaction.run(`INSERT INTO leaderboard_settings
                (min_rounds_qualify, min_win_rate, max_players_shown, reset_period, ranking_method,
                 show_inactive_players, leaderboard_enabled, point_exchange_amount, point_limit_amount, point_limit_period, last_updated)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) RETURNING id`, [
                rounds, winRate, maxPlayers, reset_period, ranking_method,
                show_inactive_players, leaderboard_enabled === true || leaderboard_enabled === 1 ? 1 : 0,
                pointExchange, pointLimit, pointLimitPeriod
            ]);
            await transaction.run('UPDATE leaderboard_stake_settings SET enabled = 0');
            for (const configured of normalizedStakes) {
                await transaction.run(`INSERT INTO leaderboard_stake_settings
                    (stake_amount, enabled, prize_pool, distribution_method, distribution_weights, updated_at)
                    VALUES (?, 1, ?, ?, ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(stake_amount) DO UPDATE SET
                        enabled = 1, prize_pool = excluded.prize_pool,
                        distribution_method = excluded.distribution_method,
                        distribution_weights = excluded.distribution_weights,
                        updated_at = CURRENT_TIMESTAMP`, [
                    configured.stake, configured.pool, configured.method, configured.weights
                ]);
            }
            if (configuredGames !== undefined) {
                for (const game of normalizedGames) {
                    await transaction.run(`UPDATE leaderboard_game_settings SET enabled = ?, minimum_players = ?, updated_at = CURRENT_TIMESTAMP
                        WHERE game_type = ?`, [game.enabled ? 1 : 0, game.minimumPlayers, game.gameType]);
                }
            }
            return saved;
        });
        if (current && current.reset_period !== reset_period) {
            const now = new Date();
            const duration = leaderboardPeriodDurations[reset_period];
            await dbRun(`UPDATE leaderboard_period_state SET period_start = ?, period_end = ?, reset_period = ? WHERE id = 1`,
                [now.toISOString(), duration == null ? null : new Date(now.getTime() + duration).toISOString(), reset_period]);
        } else {
            await getLeaderboardPeriodState(reset_period);
        }
        res.json({ success: true, message: 'Settings saved successfully', id: result.id });
    } catch (error) {
        console.error('❌ Error saving settings:', error.message);
        res.status(500).json({ success: false, error: 'Unable to save leaderboard settings.' });
    }
});

// ========================================
// LEADERBOARD PLAYERS API
// ========================================

app.get('/api/leaderboard/announcements', async (req, res) => {
    try {
        await ensureLeaderboardPayoutTables();
        const rows = await dbGetAll(`WITH latest_active_announcements AS (
                SELECT announcement.id, announcement.settlement_id, announcement.stake_amount,
                    announcement.message, announcement.created_at, announcement.expires_at
                FROM leaderboard_announcements announcement
                WHERE CAST(announcement.expires_at AS TIMESTAMPTZ) > CURRENT_TIMESTAMP
                  AND announcement.id = (
                    SELECT candidate.id
                    FROM leaderboard_announcements candidate
                    WHERE candidate.stake_amount = announcement.stake_amount
                      AND CAST(candidate.expires_at AS TIMESTAMPTZ) > CURRENT_TIMESTAMP
                    ORDER BY CAST(candidate.created_at AS TIMESTAMPTZ) DESC, candidate.id DESC
                    LIMIT 1
                )
            )
            SELECT announcement.id, announcement.stake_amount AS stake,
                announcement.message, announcement.created_at AS createdAt,
                announcement.expires_at AS expiresAt,
                award.username, award.rank_position AS rank, award.amount
            FROM latest_active_announcements announcement
            LEFT JOIN leaderboard_awards award ON award.settlement_id = announcement.settlement_id
            ORDER BY CAST(announcement.created_at AS TIMESTAMPTZ) DESC, award.rank_position ASC`, []);
        if (res.headersSent) return;
        const announcementsById = new Map();
        rows.forEach(row => {
            if (!announcementsById.has(row.id)) {
                announcementsById.set(row.id, {
                    id: Number(row.id),
                    stake: Number(row.stake),
                    message: row.message,
                    createdAt: row.createdAt,
                    expiresAt: row.expiresAt,
                    winners: []
                });
            }
            if (row.username != null) {
                announcementsById.get(row.id).winners.push({
                    username: row.username,
                    rank: Number(row.rank),
                    amount: Number(row.amount) || 0
                });
            }
        });
        if (res.headersSent) return;
        return res.json({ success: true, data: Array.from(announcementsById.values()) });
    } catch (error) {
        console.error('Could not load leaderboard announcements:', error.message);
        if (res.headersSent) return;
        return res.status(500).json({ success: false, error: 'Unable to load leaderboard announcements.' });
    }
});

app.get('/api/leaderboard/winners', async (req, res) => {
    try {
        await ensureLeaderboardPayoutTables();
        const rows = await dbGetAll(`WITH latest_settlements AS (
                SELECT stake_amount, MAX(id) AS settlement_id
                FROM leaderboard_settlements
                GROUP BY stake_amount
            )
            SELECT s.stake_amount AS stake, s.period_start AS periodStart,
                s.period_end AS periodEnd, s.settled_at AS settledAt,
                s.awarded_amount AS awardedAmount,
                a.username, a.rank_position AS rank, a.amount
            FROM latest_settlements latest
            JOIN leaderboard_settlements s ON s.id = latest.settlement_id
            LEFT JOIN leaderboard_awards a ON a.settlement_id = s.id
            ORDER BY s.stake_amount ASC, a.rank_position ASC`, []);
        const byStake = new Map();
        rows.forEach(row => {
            const stake = Number(row.stake);
            if (!byStake.has(stake)) {
                byStake.set(stake, {
                    stake,
                    periodStart: row.periodStart,
                    periodEnd: row.periodEnd,
                    settledAt: row.settledAt,
                    awardedAmount: Number(row.awardedAmount) || 0,
                    winners: []
                });
            }
            if (row.username != null) {
                byStake.get(stake).winners.push({
                    username: row.username,
                    rank: Number(row.rank),
                    amount: Number(row.amount) || 0
                });
            }
        });
        res.json({ success: true, data: Array.from(byStake.values()) });
    } catch (error) {
        console.error('Could not load settled leaderboard winners:', error.message);
        res.status(500).json({ success: false, error: 'Unable to load settled leaderboard winners.' });
    }
});

function getLeaderboardPointLimitStart(limitPeriod) {
    const now = new Date();
    const daysSinceMonday = (now.getUTCDay() + 6) % 7;
    const dayOfMonth = now.getUTCDate() - (limitPeriod === 'weekly' ? daysSinceMonday : 0);
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), dayOfMonth)).toISOString();
}

app.get('/api/leaderboard/my-points', async (req, res) => {
    const tokenMatch = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, error: 'Sign in to view your leaderboard points.' });

    try {
        await runLeaderboardSettlementCheck();
        await ensureLeaderboardPayoutTables();
        const settings = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const period = await getLeaderboardPeriodState(settings && settings.reset_period || 'daily');
        const limitPeriod = settings && settings.point_limit_period === 'weekly' ? 'weekly' : 'daily';
        const limitStart = getLeaderboardPointLimitStart(limitPeriod);
        const [user, pointTotal, spendTotal] = await Promise.all([
            dbGet('SELECT balance FROM users WHERE id = ?', [claims.uid]),
            dbGet(`SELECT COALESCE(SUM(points), 0) AS points
                FROM leaderboard_point_purchases WHERE user_id = ? AND period_start = ?`,
            [claims.uid, period.period_start]),
            dbGet(`SELECT COALESCE(SUM(amount_etb), 0) AS amount
                FROM leaderboard_point_purchases WHERE user_id = ? AND CAST(created_at AS TIMESTAMPTZ) >= CAST(? AS TIMESTAMPTZ)`,
            [claims.uid, limitStart])
        ]);
        if (!user) return res.status(404).json({ success: false, error: 'Player account not found.' });
        res.json({
            success: true,
            data: {
                walletBalance: Number(user.balance) || 0,
                purchasedPoints: Number(pointTotal && pointTotal.points) || 0,
                spentThisLimitPeriod: Math.round((Number(spendTotal && spendTotal.amount) || 0) * 100) / 100,
                pointExchangeAmount: Number(settings && settings.point_exchange_amount) || 1,
                pointLimitAmount: Number(settings && settings.point_limit_amount) || 0,
                pointLimitPeriod: limitPeriod
            }
        });
    } catch (error) {
        console.error('Could not load player leaderboard points:', error.message);
        res.status(500).json({ success: false, error: 'Unable to load your leaderboard points.' });
    }
});

app.post('/api/leaderboard/buy-points', async (req, res) => {
    const tokenMatch = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, error: 'Sign in to buy leaderboard points.' });

    const requestedAmount = Number(req.body && req.body.amount_etb);
    const amountEtb = Math.round(requestedAmount * 100) / 100;
    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0 ||
        requestedAmount > 1000000000 || Math.abs(requestedAmount - amountEtb) > 1e-8) {
        return res.status(400).json({ success: false, error: 'Enter a valid ETB amount with up to two decimal places.' });
    }

    try {
        await runLeaderboardSettlementCheck();
        await ensureLeaderboardPayoutTables();
        const settings = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        if (settings && !Number(settings.leaderboard_enabled)) {
            return res.status(403).json({ success: false, error: 'Leaderboard point purchases are currently disabled.' });
        }
        const period = await getLeaderboardPeriodState(settings && settings.reset_period || 'daily');
        const exchangeAmount = Math.max(0.01, Number(settings && settings.point_exchange_amount) || 1);
        const pointsToBuy = Math.floor(amountEtb / exchangeAmount + 1e-9);
        if (pointsToBuy < 1) {
            return res.status(400).json({
                success: false,
                error: `The minimum purchase is ${exchangeAmount.toLocaleString()} ETB for 1 point.`
            });
        }
        const pointLimit = Math.max(0, Number(settings && settings.point_limit_amount) || 0);
        const limitPeriod = settings && settings.point_limit_period === 'weekly' ? 'weekly' : 'daily';
        const limitStart = getLeaderboardPointLimitStart(limitPeriod);
        const result = await dbTransaction(async transaction => {
            const user = await transaction.get('SELECT balance FROM users WHERE id = ?', [claims.uid]);
            if (!user) return { error: 'account_missing' };
            const spend = await transaction.get(`SELECT COALESCE(SUM(amount_etb), 0) AS amount
                FROM leaderboard_point_purchases
                WHERE user_id = ? AND CAST(created_at AS TIMESTAMPTZ) >= CAST(? AS TIMESTAMPTZ)`, [claims.uid, limitStart]);
            const spentAmount = Number(spend && spend.amount) || 0;
            if (pointLimit > 0 && spentAmount + amountEtb > pointLimit + 1e-8) {
                return { error: 'point_limit' };
            }
            const currentBalance = Math.round((Number(user.balance) || 0) * 100) / 100;
            if (currentBalance < amountEtb) return { error: 'insufficient_balance' };
            const nextBalance = Math.round((currentBalance - amountEtb) * 100) / 100;
            const debit = await transaction.run(
                'UPDATE users SET balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND balance >= ?',
                [nextBalance, claims.uid, amountEtb]
            );
            if (debit.changes !== 1) return { error: 'insufficient_balance' };
            await transaction.run(`INSERT INTO leaderboard_point_purchases
                (user_id, period_start, amount_etb, points)
                VALUES (?, ?, ?, ?)`, [claims.uid, period.period_start, amountEtb, pointsToBuy]);
            const pointTotal = await transaction.get(`SELECT COALESCE(SUM(points), 0) AS points
                FROM leaderboard_point_purchases WHERE user_id = ? AND period_start = ?`,
            [claims.uid, period.period_start]);
            return {
                balance: nextBalance,
                pointsBought: pointsToBuy,
                purchasedPoints: Number(pointTotal && pointTotal.points) || 0,
                spentThisLimitPeriod: Math.round((spentAmount + amountEtb) * 100) / 100
            };
        });

        if (result.error === 'account_missing') {
            return res.status(404).json({ success: false, error: 'Player account not found.' });
        }
        if (result.error === 'insufficient_balance') {
            return res.status(400).json({ success: false, error: 'Your wallet balance is not enough for this purchase.' });
        }
        if (result.error === 'point_limit') {
            return res.status(400).json({
                success: false,
                error: `This purchase exceeds your ${limitPeriod} leaderboard point-buy limit of ${pointLimit.toLocaleString()} ETB.`
            });
        }
        res.json({ success: true, data: { ...result, userId: Number(claims.uid) } });
    } catch (error) {
        console.error('Could not purchase leaderboard points:', error.message);
        res.status(500).json({ success: false, error: 'Unable to purchase leaderboard points.' });
    }
});

app.get('/api/admin/leaderboard/winners', requireAuth, async (req, res) => {
    const selectedDate = String(req.query.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
        return res.status(400).json({ success: false, error: 'A valid winner date is required.' });
    }
    try {
        await ensureLeaderboardPayoutTables();
        const rows = await dbGetAll(`SELECT a.id, a.username, a.stake_amount AS stake,
                a.rank_position AS rank, a.amount, a.created_at AS paidAt,
                s.period_end AS periodEnd
            FROM leaderboard_awards a
            JOIN leaderboard_settlements s ON s.id = a.settlement_id
            WHERE CAST(a.created_at AS DATE) = ?
            ORDER BY CAST(a.created_at AS TIMESTAMPTZ) DESC, a.stake_amount, a.rank_position`, [selectedDate]);
        const summary = rows.reduce((totals, award) => {
            totals.winners += 1;
            totals.paid += Number(award.amount) || 0;
            return totals;
        }, { winners: 0, paid: 0 });
        res.json({
            success: true,
            data: rows,
            summary: { winners: summary.winners, paid: Math.round(summary.paid * 100) / 100 }
        });
    } catch (error) {
        console.error('Could not load leaderboard payout history:', error.message);
        res.status(500).json({ success: false, error: 'Unable to load leaderboard payout history.' });
    }
});

app.get('/api/leaderboard/my-awards', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, error: 'Sign in to view your leaderboard prizes.' });
    try {
        await ensureLeaderboardPayoutTables();
        const account = await dbGet('SELECT balance FROM users WHERE id = ?', [Number(claims.uid)]);
        if (!account) return res.status(404).json({ success: false, error: 'Player account was not found.' });
        const awards = await dbGetAll(`SELECT id, username, stake_amount AS stake, rank_position AS rank,
                amount, created_at AS createdAt
            FROM leaderboard_awards
            WHERE user_id = ? AND popup_seen_at IS NULL
            ORDER BY CAST(created_at AS TIMESTAMPTZ) DESC
            LIMIT 10`, [Number(claims.uid)]);
        res.json({ success: true, data: awards, user_id: Number(claims.uid), balance: Number(account.balance) || 0 });
    } catch (error) {
        console.error('Could not load player leaderboard awards:', error.message);
        res.status(500).json({ success: false, error: 'Unable to load your leaderboard prizes.' });
    }
});

app.post('/api/leaderboard/my-awards/:awardId/seen', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, error: 'Sign in to confirm your prize notice.' });
    const awardId = Number(req.params.awardId);
    if (!Number.isInteger(awardId) || awardId < 1) {
        return res.status(400).json({ success: false, error: 'Invalid leaderboard prize notice.' });
    }
    try {
        await ensureLeaderboardPayoutTables();
        const result = await dbRun(`UPDATE leaderboard_awards SET popup_seen_at = CURRENT_TIMESTAMP
            WHERE id = ? AND user_id = ? AND popup_seen_at IS NULL`, [awardId, Number(claims.uid)]);
        if (!result.changes) {
            return res.status(404).json({ success: false, error: 'Prize notice was already seen or does not exist.' });
        }
        res.json({ success: true });
    } catch (error) {
        console.error('Could not acknowledge leaderboard award:', error.message);
        res.status(500).json({ success: false, error: 'Unable to confirm the prize notice.' });
    }
});

app.post('/api/admin/leaderboard/settle', requireAuth, async (req, res) => {
    try {
        await ensureLeaderboardHistory();
        await syncLeaderboardBetHistory();
        const settings = await dbGet('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const effectiveSettings = settings || {
            min_rounds_qualify: 10, min_win_rate: 50, max_players_shown: 10,
            ranking_method: 'wins', reset_period: 'daily'
        };
        const state = await getLeaderboardPeriodState(effectiveSettings.reset_period);
        const end = new Date().toISOString();
        await dbRun('UPDATE leaderboard_period_state SET period_end = ? WHERE id = 1', [end]);
        await settleLeaderboardPeriod({ ...state, period_end: end }, effectiveSettings);
        const settlements = await dbGetAll(`SELECT stake_amount AS stake, awarded_amount AS awarded,
                rollover_amount AS rollover, winners_count AS winners
            FROM leaderboard_settlements WHERE period_start = ? ORDER BY stake_amount`,
        [state.period_start]);
        if (res.headersSent) return;
        res.json({ success: true, data: settlements });
    } catch (error) {
        if (res.headersSent) return;
        console.error('Could not settle leaderboard period:', error.message);
        res.status(500).json({ success: false, error: 'Could not settle the leaderboard period.' });
    }
});

// GET - Fetch leaderboard players by stake
app.get('/api/leaderboard/:stake', async (req, res) => {
    const stake = Number(req.params.stake);
    if (!Number.isInteger(stake) || stake < 1 || stake > 20000) {
        if (res.headersSent) return;
        return res.status(400).json({ success: false, error: 'Unsupported leaderboard stake' });
    }

    try {
        await runLeaderboardSettlementCheck();
        const settings = await dbGetWithRetry('SELECT * FROM leaderboard_settings ORDER BY id DESC LIMIT 1', []);
        const config = settings || {
            min_rounds_qualify: 10,
            min_win_rate: 50,
            max_players_shown: 10,
            ranking_method: 'wins',
            show_inactive_players: 'no',
            leaderboard_enabled: 1
        };
        const managementRequest = req.query.admin === '1';
        const configuredGames = await ensureLeaderboardGameSettings();
        const gameFilter = leaderboardQualificationFilter(configuredGames, 'h.game_type');
        const stakeSetting = await dbGet(
            'SELECT enabled, prize_pool, distribution_method, distribution_weights FROM leaderboard_stake_settings WHERE stake_amount = ?',
            [stake]
        );
        const publicFallbackStakes = new Set([10, 20, 100]);
        const isPublicFallbackStake = publicFallbackStakes.has(stake);
        const isStakeEnabled = stakeSetting && Number(stakeSetting.enabled) === 1;
        if (!stakeSetting && !isPublicFallbackStake) {
            if (res.headersSent) return;
            return res.status(404).json({ success: false, error: 'This stake is not enabled for the leaderboard.' });
        }
        if (!managementRequest && !isStakeEnabled && !isPublicFallbackStake) {
            if (res.headersSent) return;
            return res.status(404).json({ success: false, error: 'This stake is not enabled for the leaderboard.' });
        }
        if (!managementRequest && isPublicFallbackStake && stakeSetting && Number(stakeSetting.enabled) === 0) {
            // Public fallback stakes remain visible even when the stored admin flag is off,
            // so the default public board continues to render real leaderboard data.
        }
        if (!config.leaderboard_enabled && !managementRequest) {
            if (res.headersSent) return;
            return res.json({ success: true, data: [], count: 0 });
        }

        const orderBy = {
            wins: 'wins DESC',
            winrate: 'win_rate DESC',
            earnings: 'prize_amount DESC',
            games: 'games DESC'
        }[config.ranking_method] || 'wins DESC';
        const period = await getLeaderboardPeriodState(config.reset_period || 'daily');
        const historyPeriod = period.period_end
            ? ' AND CAST(h.played_at AS TIMESTAMPTZ) < CAST(? AS TIMESTAMPTZ)'
            : '';
        const query = `WITH game_stats AS (
                SELECT h.user_id, MAX(h.username) AS username, COUNT(*) AS games,
                    SUM(h.won) AS wins,
                    ROUND(100.0 * SUM(h.won) / COUNT(*), 2) AS win_rate,
                    SUM(h.prize_amount) AS prize_amount, MAX(h.played_at) AS last_played
                FROM leaderboard_game_history h
                WHERE h.stake_amount = ? AND CAST(h.played_at AS TIMESTAMPTZ) >= CAST(? AS TIMESTAMPTZ)${historyPeriod}${gameFilter.sql}
                GROUP BY h.user_id
            ), purchased_points AS (
                SELECT user_id, SUM(points) AS purchased_points
                FROM leaderboard_point_purchases
                WHERE period_start = ?
                GROUP BY user_id
            )
            SELECT COALESCE(lp.id, u.id) AS id, u.id AS user_id,
                COALESCE(game_stats.username, u.username) AS username, ? AS stake_amount,
                COALESCE(game_stats.wins, 0) AS wins, COALESCE(game_stats.games, 0) AS games,
                COALESCE(game_stats.win_rate, 0) AS win_rate,
                COALESCE(game_stats.prize_amount, 0) AS prize_amount,
                COALESCE(game_stats.games, 0) + COALESCE(purchased_points.purchased_points, 0) AS points,
                game_stats.last_played
            FROM users u
            LEFT JOIN game_stats ON game_stats.user_id = u.id
            LEFT JOIN purchased_points ON purchased_points.user_id = u.id
            LEFT JOIN leaderboard_players lp ON lp.user_id = u.id AND lp.stake_amount = ?
            WHERE (game_stats.user_id IS NOT NULL OR purchased_points.user_id IS NOT NULL)
                AND COALESCE(game_stats.games, 0) + COALESCE(purchased_points.purchased_points, 0) >= ?
                AND COALESCE(game_stats.win_rate, 0) >= ?
            ORDER BY points DESC, ${orderBy}, wins DESC,
                LOWER(COALESCE(game_stats.username, u.username)) ASC${managementRequest ? '' : ' LIMIT ?'}` ;
        const params = [stake, period.period_start];
        if (period.period_end) params.push(period.period_end);
        params.push(...gameFilter.params);
        params.push(period.period_start, stake, stake);
        params.push(
            Number(config.min_rounds_qualify) || 1,
            Number(config.min_win_rate) || 0
        );
        if (!managementRequest) {
            params.push(Math.min(Math.max(Number(config.max_players_shown) || 10, 1), 50));
        }
        const rows = await dbAllWithRetry(query, params);
        const rollover = await dbGet(`SELECT COALESCE(rollover_amount, 0) AS amount
            FROM leaderboard_settlements WHERE stake_amount = ? ORDER BY id DESC LIMIT 1`, [stake]);
        const poolAmount = Math.max(0, Number(stakeSetting.prize_pool) || 0) +
            (Number(rollover && rollover.amount) || 0);
        const shares = calculateLeaderboardAwards(
            poolAmount,
            rows.length,
            stakeSetting.distribution_method || 'decreasing',
            stakeSetting.distribution_weights || '',
            Math.min(Math.max(Number(config.max_players_shown) || 10, 1), 50)
        );
        const rankedRows = rows.map((row, index) => ({
            ...row,
            rank: index + 1,
            period_prize: shares[index] || 0
        }));
        console.log(`✅ Fetched ${rankedRows.length} players for ${stake} ETB stake`);
        if (res.headersSent) return;
        return res.json({ success: true, data: rankedRows, count: rankedRows.length });
    } catch (error) {
        if (res.headersSent) return;
        console.error('❌ Error fetching leaderboard:', error.message);
        return res.status(500).json({ success: false, error: error.message });
    }
});

// POST - Add/Update leaderboard player
app.post('/api/leaderboard/player', async (req, res) => {
    const { username, stake_amount, wins, games, win_rate, prize_amount, rank_position } = req.body;
    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        const existing = await client.query(
            'SELECT id FROM leaderboard_players WHERE username = $1 AND stake_amount = $2 FOR UPDATE',
            [username, stake_amount]
        );
        if (existing.rows[0]) {
            await client.query(`UPDATE leaderboard_players SET
                    wins = $1, games = $2, win_rate = $3, prize_amount = $4,
                    rank_position = $5, updated_at = CURRENT_TIMESTAMP
                    WHERE id = $6`,
            [wins, games, win_rate, prize_amount, rank_position, existing.rows[0].id]);
            await client.query('COMMIT');
            return res.json({ success: true, message: 'Player updated' });
        }
        const inserted = await client.query(`INSERT INTO leaderboard_players
                (username, stake_amount, wins, games, win_rate, prize_amount, rank_position)
                VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [username, stake_amount, wins, games, win_rate, prize_amount, rank_position]);
        await client.query('COMMIT');
        res.json({ success: true, message: 'Player added', id: inserted.rows[0].id });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        res.status(500).json({ success: false, error: error.message });
    } finally {
        if (client) client.release();
    }
});

// DELETE - Remove player from leaderboard
app.delete('/api/leaderboard/player/:id', async (req, res) => {
    const { id } = req.params;
    
    try {
        await dbModule.pool.query('DELETE FROM leaderboard_players WHERE id = $1', [id]);
        console.log('✅ Player deleted');
        res.json({ success: true, message: 'Player removed from leaderboard' });
    } catch (error) {
        console.error('❌ Error deleting player:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ========================================
// SOCKET.IO - MULTIPLAYER GAME SYSTEM
// ========================================

const http = require('http');
const socketIo = require('socket.io');
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const LIVE_ODDS_SYNC_INTERVAL_MS = 10 * 1000;
const LIVE_SCOREBOARD_CACHE_MS = 8 * 1000;
const LIVE_GOAL_SUSPENSION_MS = 3000;
const liveScoreboardCache = new Map();
const liveOddsBaseCache = new Map();
const liveMarketResumeTimers = new Map();
let liveOddsSyncInFlight = false;

function liveOddsConfigFromEnvironment() {
    const read = (key, fallback) => {
        const value = Number(process.env[key]);
        return Number.isFinite(value) ? value : fallback;
    };
    return {
        marginPercent: read('SPORT_LIVE_ODDS_MARGIN_PERCENT', 5),
        minOdds: read('SPORT_LIVE_ODDS_MIN', 1.01),
        maxOdds: read('SPORT_LIVE_ODDS_MAX', 100)
    };
}

function parseLiveMinute(event, sport, kickoff) {
    const status = event.status || {};
    const statusType = status.type || {};
    const text = [statusType.shortDetail, statusType.detail].filter(Boolean).join(' ');
    const quotedMinute = text.match(/(\d{1,3})(?:\s*\+\s*(\d{1,2}))?\s*['′]/);
    if (quotedMinute) {
        return Math.max(0, Math.min(130, Number(quotedMinute[1]) + Number(quotedMinute[2] || 0)));
    }

    const clock = String(status.displayClock || '').match(/^(\d{1,3}):\d{2}$/);
    const period = Number(status.period) || 1;
    if (clock) {
        const clockMinute = Number(clock[1]);
        if (sport === 'football') return Math.min(130, (period > 1 ? 45 : 0) + clockMinute);
        const periodLength = sport === 'basketball' || sport === 'american-football' ? 12 :
            sport === 'ice-hockey' ? 20 : sport === 'volleyball' || sport === 'tennis' ? 0 : 30;
        if (periodLength) {
            const elapsed = Math.max(0, periodLength - clockMinute);
            return Math.min(130, (period - 1) * periodLength + elapsed);
        }
    }
    const kickoffTime = Date.parse(kickoff);
    return Number.isFinite(kickoffTime)
        ? Math.max(0, Math.min(130, Math.floor((Date.now() - kickoffTime) / 60000)))
        : 0;
}

function espnRedCards(competitor) {
    const statistics = Array.isArray(competitor && competitor.statistics) ? competitor.statistics : [];
    const item = statistics.find(stat => /red.?cards?/i.test(String(stat.name || stat.displayName || '')));
    const count = Number(item && (item.value != null ? item.value : item.displayValue));
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

async function getCachedLiveScoreboard(match) {
    const kickoff = new Date(match.kickoff);
    if (!Number.isFinite(kickoff.getTime())) return [];
    const league = await sportDbGet(
        'SELECT code, name, sport, country FROM sport_leagues WHERE UPPER(code) = UPPER(?) AND sport = ? AND is_active = 1',
        [match.league_code, match.sport]
    ) || await sportDbGet(
        'SELECT code, name, sport, country FROM sport_tournaments WHERE UPPER(code) = UPPER(?) AND sport = ? AND is_active = 1',
        [match.league_code, match.sport]
    );
    if (!league) return [];
    const competition = resolveEspnCompetition(league);
    if (!competition) return [];
    const sportPaths = {
        football: 'soccer', basketball: 'basketball', tennis: 'tennis',
        'ice-hockey': 'hockey', baseball: 'baseball', cricket: 'cricket',
        mma: 'mma', boxing: 'boxing', volleyball: 'volleyball',
        handball: 'handball', rugby: 'rugby', motorsport: 'racing',
        'american-football': 'football'
    };
    const sport = String(match.sport || '').toLowerCase();
    const date = kickoff.toISOString().slice(0, 10).replace(/-/g, '');
    const cacheKey = [sport, competition, date].join(':');
    const cached = liveScoreboardCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.events;

    const path = sportPaths[sport] || sport;
    const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/${path}/${competition}/scoreboard`);
    url.searchParams.set('dates', date);
    const result = await fetchFixtureJson(url, 8000, { 'User-Agent': 'BETKIBET/1.0' });
    const events = result.ok && Array.isArray(result.payload.events) ? result.payload.events : [];
    liveScoreboardCache.set(cacheKey, { events, expiresAt: Date.now() + LIVE_SCOREBOARD_CACHE_MS });
    if (!result.ok) {
        console.warn('[SPORT LIVE ODDS] ESPN scoreboard unavailable:', sport, competition, result.status || result.error || 'unknown error');
    }
    return events;
}

async function findEspnLiveState(match) {
    const events = await getCachedLiveScoreboard(match);
    for (const event of events) {
        const competition = (event.competitions || [])[0] || {};
        const competitors = competition.competitors || [];
        const home = competitors.find(team => team.homeAway === 'home') || competitors[0] || {};
        const away = competitors.find(team => team.homeAway === 'away') || competitors[1] || {};
        const homeName = home.team && home.team.displayName || home.displayName || '';
        const awayName = away.team && away.team.displayName || away.displayName || '';
        const expectedHome = normalizeAutoResultTeamName(match.home_team_name);
        const expectedAway = normalizeAutoResultTeamName(match.away_team_name);
        const foundHome = normalizeAutoResultTeamName(homeName);
        const foundAway = normalizeAutoResultTeamName(awayName);
        const direct = expectedHome && expectedAway && expectedHome === foundHome && expectedAway === foundAway;
        const reversed = expectedHome && expectedAway && expectedHome === foundAway && expectedAway === foundHome;
        if ((!direct && !reversed) ||
            (match.external_id && event.id && String(match.external_id) !== String(event.id))) continue;

        const parseScore = value => value != null && /^\d+$/.test(String(value)) ? Number(value) : null;
        const firstScore = parseScore(home.score);
        const secondScore = parseScore(away.score);
        if (firstScore === null || secondScore === null) continue;
        const status = event.status || competition.status || {};
        const statusType = status.type || {};
        const completed = Boolean(statusType.completed) || String(statusType.state || '').toLowerCase() === 'post';
        const inProgress = String(statusType.state || '').toLowerCase() === 'in';
        if (!completed && !inProgress) continue;
        return {
            completed,
            inProgress,
            homeScore: reversed ? secondScore : firstScore,
            awayScore: reversed ? firstScore : secondScore,
            minute: parseLiveMinute(event, String(match.sport || '').toLowerCase(), match.kickoff),
            homeRedCards: espnRedCards(reversed ? away : home),
            awayRedCards: espnRedCards(reversed ? home : away)
        };
    }
    return null;
}

function scheduleLiveMarketResume(matchId) {
    const key = String(matchId);
    const existing = liveMarketResumeTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
        liveMarketResumeTimers.delete(key);
        try {
            const result = await sportDbRun(`UPDATE sport_matches SET market_suspended = 0, updated_at = ?
                WHERE id = ? AND status IN ('scheduled', 'published', 'live')`,
            [new Date().toISOString(), key]);
            if (result.changes) {
                io.emit('sport_match_updated', {
                    match: { id: key, market_suspended: 0 }
                });
            }
        } catch (error) {
            console.error('[SPORT LIVE ODDS] Could not resume market:', key, error.message);
        }
    }, LIVE_GOAL_SUSPENSION_MS);
    liveMarketResumeTimers.set(key, timer);
}

async function syncLiveSportOdds() {
    if (liveOddsSyncInFlight) return;
    liveOddsSyncInFlight = true;
    try {
        const matches = await sportDbAll(`SELECT m.*,
                COALESCE((SELECT c.rating FROM sport_clubs c
                    WHERE UPPER(c.club_code) = UPPER(m.home_team_code) AND c.sport = m.sport
                    ORDER BY c.updated_at DESC LIMIT 1), 1500) AS home_team_rating,
                COALESCE((SELECT c.rating FROM sport_clubs c
                    WHERE UPPER(c.club_code) = UPPER(m.away_team_code) AND c.sport = m.sport
                    ORDER BY c.updated_at DESC LIMIT 1), 1500) AS away_team_rating
            FROM sport_matches m
            WHERE m.live_betting_enabled = 1
              AND m.status IN ('scheduled', 'published', 'live')
              AND (m.status = 'live' OR
                   (m.kickoff IS NOT NULL AND CAST(m.kickoff AS TIMESTAMPTZ) <= CURRENT_TIMESTAMP
                    AND CAST(m.kickoff AS TIMESTAMPTZ) >= CURRENT_TIMESTAMP - INTERVAL '5 hours'))`,
        []);
        const activeIds = new Set(matches.map(match => String(match.id)));
        for (const matchId of liveOddsBaseCache.keys()) {
            if (!activeIds.has(matchId)) liveOddsBaseCache.delete(matchId);
        }

        for (const match of matches) {
            try {
                const state = await findEspnLiveState(match);
                const now = new Date().toISOString();
                if (state && state.completed) {
                    await sportDbRun(`UPDATE sport_matches SET status = 'finished', phase = 'ended',
                        home_score = ?, away_score = ?, live_minute = ?, home_red_cards = ?,
                        away_red_cards = ?, market_suspended = 0, updated_at = ?
                        WHERE id = ? AND live_betting_enabled = 1 AND status IN ('scheduled', 'published', 'live')`,
                    [state.homeScore, state.awayScore, state.minute,
                        state.homeRedCards == null ? Number(match.home_red_cards) || 0 : state.homeRedCards,
                        state.awayRedCards == null ? Number(match.away_red_cards) || 0 : state.awayRedCards,
                        now, match.id]);
                    io.emit('sport_match_ended', {
                        match: { id: match.id, status: 'finished', home_score: state.homeScore, away_score: state.awayScore }
                    });
                    setTimeout(() => {
                        autoFetchSportMatchResults(match.id).catch(error => {
                            console.error('[SPORT LIVE ODDS] Finished-match result lookup failed:', match.id, error.message);
                        });
                    }, 10 * 1000);
                    continue;
                }

                const liveMinute = state ? state.minute :
                    parseLiveMinute({}, String(match.sport || '').toLowerCase(), match.kickoff);
                const homeScore = state ? state.homeScore : Number(match.home_score) || 0;
                const awayScore = state ? state.awayScore : Number(match.away_score) || 0;
                const homeRedCards = state && state.homeRedCards != null
                    ? state.homeRedCards : Number(match.home_red_cards) || 0;
                const awayRedCards = state && state.awayRedCards != null
                    ? state.awayRedCards : Number(match.away_red_cards) || 0;
                const result = await withSportTransaction(async tx => {
                    const current = await tx.get(`SELECT status, live_betting_enabled, home_score, away_score
                        FROM sport_matches WHERE id = ? FOR UPDATE`, [match.id]);
                    if (!current || Number(current.live_betting_enabled) !== 1 ||
                        !['scheduled', 'published', 'live'].includes(current.status)) return null;
                    const changed = homeScore !== (Number(current.home_score) || 0) ||
                        awayScore !== (Number(current.away_score) || 0);
                    const nextStatus = state && state.inProgress ? 'live' : current.status;
                    const nextPhase = state && state.inProgress ? 'live' : (match.phase || 'pre');
                    await tx.run(`UPDATE sport_matches SET status = ?, phase = ?,
                            home_score = ?, away_score = ?, live_minute = ?,
                            home_red_cards = ?, away_red_cards = ?,
                            market_suspended = CASE WHEN ? = 1 THEN 1 ELSE market_suspended END,
                            updated_at = ? WHERE id = ? AND live_betting_enabled = 1`,
                    [nextStatus, nextPhase, homeScore, awayScore, liveMinute,
                        homeRedCards, awayRedCards, changed ? 1 : 0, now, match.id]);

                    const currentOdds = await tx.all(`SELECT id, market_key, pick_key, pick_label,
                            odds_value, is_active FROM sport_odds
                        WHERE match_id = ? AND is_active = 1 ORDER BY market_key, pick_key`, [match.id]);
                    if (!currentOdds.length) return { scoreChanged: changed, status: nextStatus, selections: [] };
                    let baseline = liveOddsBaseCache.get(String(match.id));
                    if (!baseline) {
                        baseline = new Map();
                        liveOddsBaseCache.set(String(match.id), baseline);
                    }
                    currentOdds.forEach(odd => {
                        if (!baseline.has(String(odd.id))) baseline.set(String(odd.id), Number(odd.odds_value));
                    });
                    const prematchOdds = currentOdds.map(odd => ({
                        ...odd,
                        odds_value: baseline.get(String(odd.id))
                    }));
                    const liveOdds = calculateLiveOdds({
                        odds: prematchOdds,
                        homeTeamName: match.home_team_name,
                        awayTeamName: match.away_team_name,
                        homeRating: Number(match.home_team_rating),
                        awayRating: Number(match.away_team_rating),
                        homeScore,
                        awayScore,
                        minute: liveMinute,
                        homeRedCards,
                        awayRedCards,
                        ...liveOddsConfigFromEnvironment()
                    });
                    const selections = [];
                    for (const odd of liveOdds) {
                        const previousOdds = currentOdds.find(item => String(item.id) === String(odd.id));
                        const oldValue = Number(previousOdds && previousOdds.odds_value);
                        const newValue = Number(odd.odds_value);
                        if (!Number.isFinite(oldValue) || !Number.isFinite(newValue) ||
                            Math.abs(oldValue - newValue) < 0.005) continue;
                        const updated = await tx.run(`UPDATE sport_odds
                            SET previous_odds_value = odds_value, odds_value = ?,
                                is_auto_adjusted = 1, updated_at = ?
                            WHERE id = ? AND match_id = ? AND is_active = 1`,
                        [newValue, now, odd.id, match.id]);
                        if (updated.changes) {
                            selections.push({
                                match_id: match.id,
                                market_key: odd.market_key,
                                pick_key: odd.pick_key,
                                pick_label: odd.pick_label,
                                previous_odds: oldValue,
                                current_odds: newValue
                            });
                        }
                    }
                    return {
                        scoreChanged: changed,
                        status: nextStatus,
                        phase: nextPhase,
                        selections
                    };
                });
                if (!result) continue;
                if (result.scoreChanged) scheduleLiveMarketResume(match.id);
                if (result.status !== match.status || result.scoreChanged) {
                    io.emit('sport_match_updated', {
                        match: {
                            id: match.id,
                            status: result.status,
                            phase: result.phase,
                            home_score: homeScore,
                            away_score: awayScore,
                            live_minute: liveMinute,
                            live_betting_enabled: 1,
                            market_suspended: result.scoreChanged ? 1 : 0
                        }
                    });
                }
                if (result.selections.length) {
                    io.emit('sport_odds_changed', {
                        match_id: match.id,
                        live: true,
                        selections: result.selections
                    });
                }
            } catch (error) {
                console.error('[SPORT LIVE ODDS] Could not sync match:', match.id, error.message);
            }
        }
    } catch (error) {
        console.error('[SPORT LIVE ODDS] Sync loop failed:', error.message);
    } finally {
        liveOddsSyncInFlight = false;
    }
}

sportDbRun("UPDATE sport_matches SET market_suspended = 0 WHERE market_suspended = 1 AND status IN ('scheduled', 'published', 'live')")
    .catch(error => console.error('[SPORT LIVE ODDS] Could not clear stale market suspensions:', error.message));
syncLiveSportOdds();
setInterval(syncLiveSportOdds, LIVE_ODDS_SYNC_INTERVAL_MS);

async function autoFinishExpiredSportMatches() {
    try {
        const result = await dbModule.pool.query(`SELECT id FROM sport_matches
            WHERE status IN ('scheduled', 'published', 'live')
              AND kickoff IS NOT NULL
              AND (CAST(kickoff AS TIMESTAMPTZ) + INTERVAL '130 minutes') <= CURRENT_TIMESTAMP`);
        const now = new Date().toISOString();
        for (const match of result.rows) {
            try {
                const update = await dbModule.pool.query(`UPDATE sport_matches SET status = 'finished', phase = 'ended', updated_at = $1
                    WHERE id = $2 AND status IN ('scheduled', 'published', 'live')`,
                [now, match.id]);
                if (update.rowCount) {
                    io.emit('sport_match_ended', { match: { id: match.id, status: 'finished' } });
                    setTimeout(() => {
                        autoFetchSportMatchResults(match.id).catch(error => {
                            console.error('[SPORT] Delayed automatic finish-result fetch failed:', match.id, error.message);
                        });
                    }, 10 * 1000);
                }
            } catch (error) {
                console.error('[SPORT] Could not automatically finish match:', error.message);
            }
        }
    } catch (error) {
        console.error('[SPORT] Could not find matches ready to finish:', error.message);
    }
}

autoFinishExpiredSportMatches();
setInterval(autoFinishExpiredSportMatches, 60 * 1000);

function normalizeAutoResultTeamName(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\b(fc|cf|club|football club)\b/g, ' ')
        .replace(/[^a-z0-9]/g, '');
}

function parseAutoResultMetadata(match) {
    try {
        const parsed = JSON.parse(match.metadata || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
        return {};
    }
}

async function fetchEspnFinishedResult(match) {
    if (!match.kickoff) return null;
    const league = await sportDbGet(
        'SELECT code, name, sport, country FROM sport_leagues WHERE UPPER(code) = UPPER(?) AND is_active = 1',
        [match.league_code]
    );
    if (!league) return null;
    const competition = resolveEspnCompetition(league);
    if (!competition) return null;

    const kickoff = new Date(match.kickoff);
    if (!Number.isFinite(kickoff.getTime())) return null;
    const sportPath = league.sport === 'football' ? 'soccer' :
        league.sport === 'ice-hockey' ? 'hockey' :
        league.sport === 'tennis' ? 'tennis' : league.sport;
    const dateValues = [kickoff.toISOString().slice(0, 10).replace(/-/g, '')];

    for (const dateValue of dateValues) {
        const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/${sportPath}/${competition}/scoreboard`);
        url.searchParams.set('dates', dateValue);
        try {
            const response = await fetch(url, {
                signal: AbortSignal.timeout(15000),
                headers: { Accept: 'application/json', 'User-Agent': 'BETKIBET/1.0' }
            });
            if (!response.ok) continue;
            const payload = await response.json();
            for (const event of payload.events || []) {
                const competitionData = (event.competitions || [])[0] || {};
                const competitors = competitionData.competitors || [];
                const home = competitors.find(team => team.homeAway === 'home') || competitors[0] || {};
                const away = competitors.find(team => team.homeAway === 'away') || competitors[1] || {};
                const eventStatus = event.status || competitionData.status || {};
                const completed = Boolean(eventStatus.type && eventStatus.type.completed) ||
                    String(eventStatus.type && eventStatus.type.state || '').toLowerCase() === 'post';
                if (!completed) continue;

                const homeName = home.team && home.team.displayName || home.displayName || '';
                const awayName = away.team && away.team.displayName || away.displayName || '';
                const homeScore = Number(home.score);
                const awayScore = Number(away.score);
                if (!Number.isSafeInteger(homeScore) || homeScore < 0 ||
                    !Number.isSafeInteger(awayScore) || awayScore < 0) continue;

                const expectedHome = normalizeAutoResultTeamName(match.home_team_name);
                const expectedAway = normalizeAutoResultTeamName(match.away_team_name);
                const foundHome = normalizeAutoResultTeamName(homeName);
                const foundAway = normalizeAutoResultTeamName(awayName);
                if (!expectedHome || !expectedAway || !foundHome || !foundAway) continue;

                const homeMatch = expectedHome === foundHome;
                const awayMatch = expectedAway === foundAway;
                const reversedMatch = expectedHome === foundAway && expectedAway === foundHome;
                if (!(homeMatch && awayMatch) && !reversedMatch) continue;

                const eventKickoff = new Date(event.date || kickoff);
                const dateDifferenceMs = Number.isFinite(eventKickoff.getTime())
                    ? Math.abs(eventKickoff.getTime() - kickoff.getTime())
                    : Number.POSITIVE_INFINITY;
                const metadata = parseAutoResultMetadata(match);
                if (metadata.result_external_id &&
                    String(metadata.result_external_id) !== String(event.id || '')) continue;
                const sameUtcDate = Number.isFinite(eventKickoff.getTime()) &&
                    eventKickoff.toISOString().slice(0, 10) === kickoff.toISOString().slice(0, 10);
                if (sameUtcDate && dateDifferenceMs <= 5 * 60 * 1000) {
                    return {
                        highConfidence: true,
                        home_score: reversedMatch ? awayScore : homeScore,
                        away_score: reversedMatch ? homeScore : awayScore,
                        external_id: String(event.id || ''),
                        source_url: event.links && event.links[0] && event.links[0].href || '',
                        home_name: homeName,
                        away_name: awayName
                    };
                }
            }
        } catch (error) {
            console.warn('[SPORT] ESPN free-result request failed:', error.message);
        }
    }
    return null;
}

function decodeLookupHtml(value) {
    return String(value || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, ' ')
        .trim();
}

let sportFreeResultHintTimeoutLoggedAt = 0;
const SPORT_FREE_RESULT_HINT_TIMEOUT_LOG_INTERVAL_MS = 60 * 1000;

async function fetchFreeResultHint(match) {
    if (!match || !match.kickoff || !match.home_team_name || !match.away_team_name) return null;
    const kickoff = new Date(match.kickoff);
    if (!Number.isFinite(kickoff.getTime())) return null;
    const date = kickoff.toISOString().slice(0, 10);
    const query = `${match.home_team_name} ${match.away_team_name} score ${date}`;
    try {
        const response = await fetch(
            `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
            { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'BETKIBET/1.0' } }
        );
        if (!response.ok) return null;
        const text = decodeLookupHtml(await response.text());
        const normalizedText = normalizeAutoResultTeamName(text);
        const home = normalizeAutoResultTeamName(match.home_team_name);
        const away = normalizeAutoResultTeamName(match.away_team_name);
        if (!normalizedText.includes(home) || !normalizedText.includes(away)) return null;
        const scoreMatch = text.match(/(?:^|[^0-9])(\d{1,2})\s*[-–:]\s*(\d{1,2})(?:[^0-9]|$)/);
        if (!scoreMatch) return null;
        const homeScore = Number(scoreMatch[1]);
        const awayScore = Number(scoreMatch[2]);
        if (!Number.isSafeInteger(homeScore) || !Number.isSafeInteger(awayScore)) return null;
        return {
            source: 'Free web lookup',
            date,
            home_score: homeScore,
            away_score: awayScore,
            text: `${match.home_team_name} ${homeScore} - ${awayScore} ${match.away_team_name}`
        };
    } catch (error) {
        const timedOut = error?.name === 'TimeoutError' ||
            /timeout|timed out|abort/i.test(String(error?.message || ''));
        const now = Date.now();
        if (!timedOut || now - sportFreeResultHintTimeoutLoggedAt >=
            SPORT_FREE_RESULT_HINT_TIMEOUT_LOG_INTERVAL_MS) {
            console.warn('[SPORT] Free result hint lookup failed:', timedOut
                ? 'lookup timed out'
                : error.message);
            if (timedOut) sportFreeResultHintTimeoutLoggedAt = now;
        }
        return null;
    }
}

let sportFreeResultSyncInFlight = false;
const SPORT_FREE_RESULT_SYNC_INTERVAL_MS = 10 * 1000;

async function autoFetchSportMatchResults(matchId) {
    if (sportFreeResultSyncInFlight && !matchId) return;
    if (!matchId) sportFreeResultSyncInFlight = true;
    try {
        const settingRow = await sportDbGet(
            "SELECT setting_value FROM sport_own_match_settings WHERE setting_key = 'auto_result_fetch_enabled'",
            []
        );
        if (settingRow && settingRow.setting_value === '0') return;

        const matches = matchId
            ? await sportDbAll(`SELECT * FROM sport_matches WHERE id = ? AND status = 'finished'
                                AND kickoff IS NOT NULL AND CAST(kickoff AS TIMESTAMPTZ) <= CURRENT_TIMESTAMP`, [matchId])
            : await sportDbAll(`SELECT * FROM sport_matches
                                WHERE status = 'finished'
                                  AND kickoff IS NOT NULL
                                  AND CAST(kickoff AS TIMESTAMPTZ) <= CURRENT_TIMESTAMP
                                  AND is_published = 1
                                ORDER BY kickoff ASC LIMIT 50`, []);

        for (const match of matches) {
            const metadata = parseAutoResultMetadata(match);
            if (metadata.auto_result_settled === true || metadata.suggested_result) continue;

            const result = await fetchEspnFinishedResult(match);
            if (!result) {
                const hint = await fetchFreeResultHint(match);
                if (hint) {
                    const metadata = parseAutoResultMetadata(match);
                    await sportDbRun('UPDATE sport_matches SET metadata = ?, updated_at = ? WHERE id = ?',
                        [JSON.stringify({
                            ...metadata,
                            free_result_hint: {
                                ...hint,
                                fetched_at: new Date().toISOString(),
                                status: 'advisory_only'
                            }
                        }), new Date().toISOString(), match.id]);
                }
                continue;
            }

            if (!result.highConfidence) {
                const uncertainMetadata = {
                    ...metadata,
                    suggested_result: {
                        home_score: result.home_score,
                        away_score: result.away_score,
                        external_id: result.external_id,
                        source: 'ESPN',
                        source_url: result.source_url,
                        found_home_name: result.home_name,
                        found_away_name: result.away_name,
                        fetched_at: new Date().toISOString(),
                        status: 'needs_admin_confirmation'
                    }
                };
                await sportDbRun('UPDATE sport_matches SET metadata = ?, updated_at = ? WHERE id = ?',
                    [JSON.stringify(uncertainMetadata), new Date().toISOString(), match.id]);
                continue;
            }

            await withSportTransaction(async tx => {
                const current = await tx.get('SELECT * FROM sport_matches WHERE id = ? FOR UPDATE', [match.id]);
                if (!current || current.status !== 'finished') return { skipped: true };
                const metadataNow = parseAutoResultMetadata(current);
                if (metadataNow.auto_result_settled === true || metadataNow.suggested_result) {
                    return { skipped: true };
                }
                const odds = await tx.all(`SELECT market_key, pick_key, pick_label
                                           FROM sport_odds WHERE match_id = ? ORDER BY market_key, pick_key`,
                    [match.id]);
                const outcomes = sportResultMapping.deriveMarketOutcomes(match, odds, {
                    home: result.home_score,
                    away: result.away_score
                });
                if (!outcomes) return { skipped: true };
                const summary = await applySportMatchResults(tx, match.id, outcomes, 'ESPN auto', new Date().toISOString());
                const finalMetadata = {
                    ...metadataNow,
                    auto_result_settled: true,
                    result_source: 'ESPN',
                    result_external_id: result.external_id,
                    result_source_url: result.source_url,
                    result_settled_at: new Date().toISOString()
                };
                await tx.run('UPDATE sport_matches SET metadata = ? WHERE id = ?', [
                    JSON.stringify(finalMetadata), match.id
                ]);
                io.emit('sport_match_settled', { match: { id: match.id, status: 'done' } });
                return { settled: true, summary };
            });
        }
    } catch (error) {
        console.error('[SPORT] Free ESPN result sync failed:', error.message);
    } finally {
        if (!matchId) sportFreeResultSyncInFlight = false;
    }
}

autoFetchSportMatchResults();
setInterval(() => autoFetchSportMatchResults(), SPORT_FREE_RESULT_SYNC_INTERVAL_MS);

let sportResultSyncInFlight = false;
const SPORT_RESULT_SYNC_INTERVAL_MS = 10 * 1000;

async function autoSettleSportMatchesFromProvider() {
    if (sportResultSyncInFlight) return;
    sportResultSyncInFlight = true;
    const checkedAt = new Date().toISOString();
    let settledMatches = 0;
    let skippedMatches = 0;
    const errors = [];

    try {
        const config = bettingApiSettingsAPI.getOddsFeedConfig();
        if (!config.autoSettleEnabled) {
            bettingApiSettingsAPI.recordAutoSettlementStatus({
                lastCheckedAt: checkedAt,
                lastError: '',
                settledMatches: 0,
                skippedMatches: 0
            });
            return;
        }

        const feed = await bettingApiSettingsAPI.getConfiguredScores();
        errors.push(...feed.errors);
        const events = Array.from(new Map(
            feed.events.filter(event => event && event.id).map(event => [String(event.id), event])
        ).values());
        const matches = await sportDbAll(`SELECT m.id, m.external_id, m.home_team_name, m.away_team_name,
                                                 m.kickoff, m.status
                                          FROM sport_matches m
                                          WHERE m.status IN ('scheduled', 'published', 'live', 'finished')
                                            AND m.kickoff IS NOT NULL
                                            AND julianday(m.kickoff) BETWEEN julianday('now', '-3 days')
                                                                         AND julianday('now', '+1 day')
                                            AND (m.is_published = 1 OR EXISTS (
                                                SELECT 1 FROM sport_prediction_selections s
                                                JOIN sport_prediction_slips p ON p.id = s.slip_id
                                                WHERE s.match_id = m.id AND p.status = 'open'
                                            ))`, []);
        const usedMatchIds = new Set();

        for (const event of events) {
            const score = sportResultMapping.getCompletedScore(event);
            if (!score) continue;
            const match = sportResultMapping.findUniqueMatch(event, matches);
            if (!match || usedMatchIds.has(String(match.id))) continue;
            usedMatchIds.add(String(match.id));

            const odds = await sportDbAll(`SELECT market_key, pick_key, pick_label
                                           FROM sport_odds WHERE match_id = ?
                                           ORDER BY market_key, pick_key`, [match.id]);
            const outcomes = sportResultMapping.deriveMarketOutcomes(match, odds, score);
            try {
                const result = await withSportTransaction(async tx => {
                    const current = await tx.get('SELECT status FROM sport_matches WHERE id = ?', [match.id]);
                    if (!current || !['scheduled', 'published', 'live', 'finished'].includes(current.status)) {
                        return { skipped: true };
                    }
                    const updated = await tx.run(`UPDATE sport_matches
                                                  SET status = 'finished', phase = 'ended',
                                                      home_score = ?, away_score = ?, updated_at = ?
                                                  WHERE id = ? AND status IN ('scheduled', 'published', 'live', 'finished')`,
                        [score.home, score.away, checkedAt, match.id]);
                    if (!updated.changes) return { skipped: true };
                    if (!outcomes) return { finishedOnly: true };
                    const summary = await applySportMatchResults(
                        tx, match.id, outcomes, 'The Odds API', checkedAt
                    );
                    return { settled: true, summary: summary };
                });
                if (result.settled) {
                    settledMatches++;
                    io.emit('sport_match_settled', { match: { id: match.id, status: 'done' } });
                    io.emit('sport_match_ended', {
                        match: { id: match.id, status: 'done', home_score: score.home, away_score: score.away }
                    });
                } else if (result.finishedOnly) {
                    skippedMatches++;
                    io.emit('sport_match_ended', {
                        match: { id: match.id, status: 'finished', home_score: score.home, away_score: score.away }
                    });
                }
            } catch (error) {
                errors.push(`${match.home_team_name} vs ${match.away_team_name}: ${error.message}`);
                console.error('[SPORT] Automatic provider settlement failed:', match.id, error.message);
            }
        }
    } catch (error) {
        errors.push(error.message);
        console.error('[SPORT] Could not sync provider match results:', error.message);
    } finally {
        bettingApiSettingsAPI.recordAutoSettlementStatus({
            lastCheckedAt: checkedAt,
            lastError: errors.slice(0, 3).join(' · '),
            settledMatches: settledMatches,
            skippedMatches: skippedMatches
        });
        sportResultSyncInFlight = false;
    }
}

bettingApiSettingsAPI.runAutoSettlement = autoSettleSportMatchesFromProvider;
autoSettleSportMatchesFromProvider();
setInterval(autoSettleSportMatchesFromProvider, SPORT_RESULT_SYNC_INTERVAL_MS);

// Let the Fund API broadcast chat messages it has already stored
if (fundAPI && typeof fundAPI.setSocketIO === 'function') {
    fundAPI.setSocketIO(io);
}

// Game rooms state (in-memory for now)
const gameRooms = {
    spinwin: {},
    bingo: {},
    speedBingo: {},
    keshkesh: {},
    levelBingo: {}
};

const levelBingoQueues = new Map();
const levelBingoMatches = new Map();
const levelBingoSocketUsers = new Map();
const levelBingoAccountSockets = new Map();
const levelBingoSocketAccounts = new Map();

function levelBingoSelectionRoom(level) {
    return `level-bingo-selection-${level}`;
}

function publishLevelBingoCardStates(level) {
    const cards = (levelBingoQueues.get(level) || []).map(player => ({
        userId: player.id,
        username: player.username,
        cardId: player.cardId
    }));
    io.to(levelBingoSelectionRoom(level)).emit('levelBingoCardStates', { level, cards });
}

function validLevelBingoCard(columns) {
    if (!Array.isArray(columns) || columns.length !== 5) return false;
    return columns.every((numbers, column) => {
        if (!Array.isArray(numbers) || numbers.length !== 5) return false;
        const min = column * 15 + 1;
        const max = min + 14;
        return numbers.every(number => Number.isInteger(number) && number >= min && number <= max)
            && new Set(numbers).size === 5;
    });
}

function verifyLevelBingoPlayer(token, callback) {
    authToken.verify(token, async (claims, error) => {
        if (error || !claims || claims.scope !== 'app' || !Number.isInteger(Number(claims.uid))) {
            callback(null, error || 'Sign in to play Level Bingo.');
            return;
        }

        try {
            const user = await dbGetWithRetry('SELECT id, username, status FROM users WHERE id = ?', [Number(claims.uid)]);
            if (!user || user.status !== 'active') {
                callback(null, 'Your account is not available for Level Bingo.');
                return;
            }
            callback({ id: Number(user.id), username: user.username }, null);
        } catch (err) {
            console.error('[LEVEL BINGO] Account lookup failed:', err.message);
            callback(null, 'Could not verify your account. Please try again.');
        }
    });
}

function clearLevelBingoMatch(match) {
    if (match.ballTimer) clearInterval(match.ballTimer);
    if (match.startTimer) clearTimeout(match.startTimer);
    for (const player of match.players.values()) {
        if (player.reconnectTimer) clearTimeout(player.reconnectTimer);
        levelBingoSocketUsers.delete(player.socketId);
    }
    levelBingoMatches.delete(match.id);
}

function getLevelBingoProgress(match, player) {
    const called = new Set(match.calledNumbers);
    const markedCount = player.columns.reduce((total, column) =>
        total + column.filter(number => called.has(number)).length, 0);
    return {
        markedCount,
        hasLine: hasValidLevelBingoLine(player.columns, match.calledNumbers)
    };
}

function publishLevelBingoProgress(match) {
    const players = Array.from(match.players.values());
    players.forEach(player => {
        const opponent = players.find(item => item.id !== player.id);
        io.to(player.socketId).emit('levelBingoProgress', {
            matchId: match.id,
            calledCount: match.calledNumbers.length,
            own: getLevelBingoProgress(match, player),
            opponent: {
                username: opponent.username,
                ...getLevelBingoProgress(match, opponent)
            }
        });
    });
}

async function broadcastLevelBingoEvent() {
    try {
        io.emit('levelBingoEventUpdated', await levelBingoSettingsAPI.getEventMetrics());
    } catch (error) {
        console.error('[LEVEL BINGO] Could not publish event metrics:', error.message);
    }
}
levelBingoSettingsAPI.setEventUpdatePublisher(broadcastLevelBingoEvent);

let levelBingoEventProcessing = false;
async function processLevelBingoEvent() {
    if (levelBingoEventProcessing) return;
    levelBingoEventProcessing = true;
    try {
        const event = await levelBingoSettingsAPI.getCurrentEvent();
        if (!event) {
            broadcastLevelBingoEvent();
            return;
        }
        if (event.status === 'closing') {
            for (const [level, queue] of levelBingoQueues) {
                queue.forEach(player => io.to(player.socketId).emit('levelBingoEventClosed', {
                    message: 'The event expired before your match began. Return to the lobby for the next event.'
                }));
                levelBingoQueues.delete(level);
                publishLevelBingoCardStates(level);
            }
            const activeMatches = Array.from(levelBingoMatches.values())
                .filter(match => match.eventId === Number(event.id));
            const settlement = await levelBingoSettingsAPI.settleExpiredEvent(event.id, activeMatches.length);
            if (settlement) {
                settlement.awards.forEach(award => {
                    const sockets = levelBingoAccountSockets.get(award.userId) || new Set();
                    sockets.forEach(socketId => io.to(socketId).emit('levelBingoChampionPaid', {
                        amount: award.amount,
                        balance: award.balance,
                        pool: settlement.pool,
                        eventId: settlement.eventId
                    }));
                });
            }
        }
        broadcastLevelBingoEvent();
    } catch (error) {
        console.error('[LEVEL BINGO] Could not process event expiration:', error.message);
    } finally {
        levelBingoEventProcessing = false;
    }
}

async function finishLevelBingoMatch(match, winnerId, message, claimantId) {
    if (match.finished || match.settling) return;
    match.settling = true;
    let progression;
    try {
        const loserId = winnerId == null
            ? null
            : Array.from(match.players.keys()).find(userId => userId !== winnerId);
        progression = await levelBingoSettingsAPI.recordMatchOutcome(
            match.eventId,
            match.level,
            winnerId,
            loserId
        );
    } catch (error) {
        console.error('[LEVEL BINGO] Could not save match progression:', error.message);
        for (const player of match.players.values()) {
            if (player.connected) io.to(player.socketId).emit('levelBingoMatchCancelled', {
                message: 'The tournament result could not be saved. Return to the lobby and try again.'
            });
        }
        match.finished = true;
        match.settling = false;
        clearLevelBingoMatch(match);
        void processLevelBingoEvent();
        return;
    }
    match.finished = true;
    match.settling = false;
    if (match.ballTimer) clearInterval(match.ballTimer);

    for (const player of match.players.values()) {
        const opponent = Array.from(match.players.values()).find(item => item.id !== player.id);
        let playerMessage = message || '';
        if (claimantId != null && winnerId != null) {
            playerMessage = player.id === winnerId
                ? (winnerId === claimantId
                    ? 'Your BINGO claim was valid. You won this match.'
                    : 'Your opponent made an invalid BINGO claim. You win this match.')
                : (player.id === claimantId
                    ? 'Your BINGO claim was not valid. You lost this match.'
                    : 'Your opponent completed a valid BINGO. You lost this match.');
        }
        if (player.connected) {
            io.to(player.socketId).emit('levelBingoResult', {
                matchId: match.id,
                level: match.level,
                won: winnerId != null && player.id === winnerId,
                draw: winnerId == null,
                opponent: opponent.username,
                message: playerMessage,
                champion: Boolean(progression.champion && player.id === winnerId),
                championPayout: 0,
                payoutPending: Boolean(progression.champion && player.id === winnerId),
                poolSettled: false,
                currentLevel: player.id === winnerId ? progression.nextLevel : match.level,
                entrantStatus: winnerId == null
                    ? 'active'
                    : player.id === winnerId ? progression.winnerStatus : 'eliminated',
                event: progression.metrics
            });
        }
    }
    clearLevelBingoMatch(match);
    broadcastLevelBingoEvent();
    void processLevelBingoEvent();
}

function hasValidLevelBingoLine(columns, calledNumbers) {
    const called = new Set(calledNumbers);
    const hasLine = numbers => numbers.every(number => number == null || called.has(number));
    const lines = [];
    for (let row = 0; row < 5; row++) {
        lines.push(columns.map((column, index) => row === 2 && index === 2 ? null : column[row]));
    }
    for (let column = 0; column < 5; column++) {
        lines.push(columns[column].map((number, row) => row === 2 && column === 2 ? null : number));
    }
    lines.push(columns.map((column, index) => index === 2 ? null : column[index]));
    lines.push(columns.map((column, index) => index === 2 ? null : column[4 - index]));
    return lines.some(hasLine);
}

const levelBingoEventProcessor = setInterval(processLevelBingoEvent, 5000);
levelBingoEventProcessor.unref?.();
void processLevelBingoEvent();

// Socket.IO connection handler
io.on('connection', (socket) => {
    console.log('🎮 Player connected:', socket.id);

    socket.on('joinLevelBingoSelection', async (data) => {
        const level = Number(data && data.level);
        if (!Number.isInteger(level) || level < 1 || level > 8) return;
        socket.join(levelBingoSelectionRoom(level));
        socket.emit('levelBingoCardStates', {
            level,
            cards: (levelBingoQueues.get(level) || []).map(player => ({
                userId: player.id,
                username: player.username,
                cardId: player.cardId
            }))
        });
        try {
            socket.emit('levelBingoEventUpdated', await levelBingoSettingsAPI.getEventMetrics());
        } catch (error) {
            console.error('[LEVEL BINGO] Could not load event metrics for selection:', error.message);
            socket.emit('levelBingoError', { message: 'Could not load Level Bingo event details. Please try again.' });
        }
    });

    socket.on('joinLevelBingoMatch', (data) => {
        verifyLevelBingoPlayer(data && data.token, async (user, error) => {
            if (!socket.connected) return;
            if (error) {
                socket.emit('levelBingoError', { message: error });
                return;
            }
            levelBingoAccountSockets.set(user.id, levelBingoAccountSockets.get(user.id) || new Set());
            levelBingoAccountSockets.get(user.id).add(socket.id);
            levelBingoSocketAccounts.set(socket.id, user.id);
            const level = Number(data.level);
            const cardId = Number(data.cardId);
            let eligibility;
            try {
                eligibility = await levelBingoSettingsAPI.getEligibility(user.id, level);
            } catch (eligibilityError) {
                console.error('[LEVEL BINGO] Could not check player eligibility:', eligibilityError.message);
                socket.emit('levelBingoError', { message: 'Could not verify Level Bingo eligibility. Please try again.' });
                return;
            }
            if (!eligibility.eligible) {
                socket.emit('levelBingoError', { message: eligibility.reason });
                return;
            }
            const settings = eligibility.settings;
            if (!Number.isInteger(level) || level < 1 || level > settings.championLevel
                || !Number.isInteger(cardId) || cardId < 1 || cardId > 600
                || !validLevelBingoCard(data.columnNumbers)) {
                socket.emit('levelBingoError', { message: 'Invalid level or cartela data.' });
                return;
            }

            for (const [queuedLevel, queue] of levelBingoQueues) {
                const existing = queue.find(player => player.id === user.id);
                if (existing) {
                    if (existing.socketId === socket.id && queuedLevel === level) return;
                    socket.emit('levelBingoError', { message: 'Your account is already waiting for a match.' });
                    return;
                }
            }
            for (const match of levelBingoMatches.values()) {
                if (match.players.has(user.id)) {
                    socket.emit('levelBingoError', { message: 'Your account is already in a match.' });
                    return;
                }
            }

            const queue = levelBingoQueues.get(level) || [];
            if (queue.some(player => player.cardId === cardId)) {
                socket.emit('levelBingoError', {
                    code: 'LEVEL_BINGO_CARD_TAKEN',
                    message: 'That cartela was booked by another player. Choose another card; your event entry fee will not be charged again.'
                });
                return;
            }
            let opponentIndex = queue.findIndex(player => player.id !== user.id);
            if (opponentIndex !== -1) {
                const waitingPlayer = queue[opponentIndex];
                let waitingEligibility;
                try {
                    waitingEligibility = await levelBingoSettingsAPI.getEligibility(waitingPlayer.id, level);
                } catch (eligibilityError) {
                    console.error('[LEVEL BINGO] Could not recheck waiting player eligibility:', eligibilityError.message);
                    queue.splice(opponentIndex, 1);
                    levelBingoSocketUsers.delete(waitingPlayer.socketId);
                    io.to(waitingPlayer.socketId).emit('levelBingoError', {
                        message: 'Could not verify eligibility. Please rejoin the match queue.'
                    });
                    publishLevelBingoCardStates(level);
                    opponentIndex = -1;
                }
                if (opponentIndex !== -1 && !waitingEligibility.eligible) {
                    queue.splice(opponentIndex, 1);
                    levelBingoSocketUsers.delete(waitingPlayer.socketId);
                    io.to(waitingPlayer.socketId).emit('levelBingoError', {
                        message: waitingEligibility.reason || 'Level Bingo settings changed. Please rejoin the match queue.'
                    });
                    publishLevelBingoCardStates(level);
                    opponentIndex = -1;
                }
            }
            if (opponentIndex === -1) {
                queue.push({
                    id: user.id,
                    username: user.username,
                    level,
                    cardId,
                    columns: data.columnNumbers,
                    socketId: socket.id
                });
                levelBingoQueues.set(level, queue);
                levelBingoSocketUsers.set(socket.id, user.id);
                publishLevelBingoCardStates(level);
                socket.emit('levelBingoWaiting', { level });
                return;
            }

            const opponent = queue.splice(opponentIndex, 1)[0];
            if (queue.length) levelBingoQueues.set(level, queue);
            else levelBingoQueues.delete(level);
            publishLevelBingoCardStates(level);

            let enrollment;
            try {
                enrollment = await levelBingoSettingsAPI.enrollMatchPlayers([opponent, user].map(player => ({
                    id: player.id,
                    username: player.username
                })), level);
            } catch (chargeError) {
                console.error('[LEVEL BINGO] Could not enroll matched players:', chargeError.message);
                const notices = {
                    LEVEL_BINGO_INSUFFICIENT_BALANCE: 'Each new entrant needs enough wallet balance for the event entry fee. No entry was charged.',
                    LEVEL_BINGO_EVENT_FULL: 'The event has no remaining player slots. No entry fee was charged.',
                    LEVEL_BINGO_EVENT_CLOSED: 'The event has expired. No entry fee was charged.',
                    LEVEL_BINGO_RUN_FINISHED: 'One of these tournament runs has already ended.',
                    LEVEL_BINGO_WRONG_LEVEL: 'Your saved tournament level changed. Return to the lobby and refresh.',
                    LEVEL_BINGO_MUST_START_AT_LEVEL_ONE: 'New players must start at Level 1.',
                    PLAYER_ACCOUNT_UNAVAILABLE: 'Could not verify player accounts. No entry fee was charged.'
                };
                const notice = notices[chargeError.message] || 'Could not enroll players. No entry fee was charged.';
                levelBingoSocketUsers.delete(opponent.socketId);
                levelBingoSocketUsers.delete(socket.id);
                [opponent, { ...user, socketId: socket.id }].forEach(player =>
                    io.to(player.socketId).emit('levelBingoError', { message: notice }));
                broadcastLevelBingoEvent();
                return;
            }

            const matchId = crypto.randomUUID();
            const players = new Map();
            [opponent, {
                id: user.id,
                username: user.username,
                level,
                cardId,
                columns: data.columnNumbers,
                socketId: socket.id
            }].forEach(player => {
                players.set(player.id, { ...player, connected: false, reconnectTimer: null });
            });
            const match = {
                id: matchId,
                level,
                players,
                calledNumbers: [],
                pool: Array.from({ length: 75 }, (_, index) => index + 1),
                settings,
                eventId: enrollment.eventId,
                entryFeesCharged: enrollment.entryFeesCharged,
                started: false,
                finished: false,
                startTimer: null,
                ballTimer: null
            };
            levelBingoMatches.set(matchId, match);
            for (const player of players.values()) {
                levelBingoSocketUsers.set(player.socketId, player.id);
                levelBingoSocketAccounts.set(player.socketId, player.id);
                if (!levelBingoAccountSockets.has(player.id)) levelBingoAccountSockets.set(player.id, new Set());
                levelBingoAccountSockets.get(player.id).add(player.socketId);
                const playerIndex = [opponent.id, user.id].indexOf(player.id);
                io.to(player.socketId).emit('levelBingoMatched', {
                    matchId,
                    level,
                    stake: enrollment.entryFeesCharged[playerIndex],
                    entryFeeCharged: enrollment.entryFeesCharged[playerIndex],
                    prize: enrollment.metrics.estimatedShare,
                    event: enrollment.metrics,
                    opponent: Array.from(players.values()).find(item => item.id !== player.id).username
                });
            }
            broadcastLevelBingoEvent();
        });
    });

    socket.on('resumeLevelBingoMatch', (data) => {
        verifyLevelBingoPlayer(data && data.token, async (user, error) => {
            if (!socket.connected) return;
            if (error) {
                socket.emit('levelBingoError', { message: error });
                return;
            }
            levelBingoSocketAccounts.set(socket.id, user.id);
            if (!levelBingoAccountSockets.has(user.id)) levelBingoAccountSockets.set(user.id, new Set());
            levelBingoAccountSockets.get(user.id).add(socket.id);
            const match = data && levelBingoMatches.get(data.matchId);
            const player = match && match.players.get(user.id);
            if (!match || match.finished || !player) {
                socket.emit('levelBingoMatchCancelled', { message: 'This match is no longer available.' });
                return;
            }

            const opponent = Array.from(match.players.values()).find(item => item.id !== user.id);
            let eventMetrics;
            try {
                eventMetrics = await levelBingoSettingsAPI.getEventMetrics();
            } catch (metricsError) {
                console.error('[LEVEL BINGO] Could not load event metrics while resuming a match:', metricsError.message);
                socket.emit('levelBingoError', { message: 'Could not load Level Bingo event details. Please try again.' });
                return;
            }
            if (player.reconnectTimer) clearTimeout(player.reconnectTimer);
            levelBingoSocketUsers.delete(player.socketId);
            player.socketId = socket.id;
            player.connected = true;
            levelBingoSocketUsers.set(socket.id, user.id);

            socket.emit('levelBingoMatchState', {
                matchId: match.id,
                level: match.level,
                stake: match.entryFeesCharged[Array.from(match.players.keys()).indexOf(user.id)],
                entryFeeCharged: match.entryFeesCharged[Array.from(match.players.keys()).indexOf(user.id)],
                prize: eventMetrics.championShare,
                event: eventMetrics,
                opponent: opponent.username,
                calledNumbers: match.calledNumbers,
                started: match.started,
                progress: {
                    own: getLevelBingoProgress(match, player),
                    opponent: { username: opponent.username, ...getLevelBingoProgress(match, opponent) }
                }
            });

            if (!match.started && !match.startTimer
                && Array.from(match.players.values()).every(item => item.connected)) {
                match.startTimer = setTimeout(() => {
                    match.startTimer = null;
                    if (match.finished || !Array.from(match.players.values()).every(item => item.connected)) return;
                    match.started = true;
                    for (const participant of match.players.values()) {
                        io.to(participant.socketId).emit('levelBingoStarted', { matchId: match.id });
                    }
                    match.ballTimer = setInterval(() => {
                        if (match.finished) return;
                        if (!match.pool.length) {
                            finishLevelBingoMatch(match, null, 'All balls were called without a valid BINGO claim.');
                            return;
                        }
                        const index = Math.floor(Math.random() * match.pool.length);
                        const number = match.pool.splice(index, 1)[0];
                        match.calledNumbers.push(number);
                        for (const participant of match.players.values()) {
                            io.to(participant.socketId).emit('levelBingoBall', {
                                matchId: match.id,
                                number,
                                calledNumbers: match.calledNumbers
                            });
                        }
                        publishLevelBingoProgress(match);
                    }, 900);
                }, 3000);
            }
        });
    });

    socket.on('claimLevelBingo', (data) => {
        const userId = levelBingoSocketUsers.get(socket.id);
        const match = data && levelBingoMatches.get(data.matchId);
        const player = match && match.players.get(userId);
        if (!player || match.finished || !player.connected) return;
        if (!match.started) {
            socket.emit('levelBingoError', { message: 'Wait for the match to start before calling BINGO.' });
            return;
        }

        const valid = hasValidLevelBingoLine(player.columns, match.calledNumbers);
        if (valid) {
            finishLevelBingoMatch(match, player.id, '', player.id);
        } else {
            const opponent = Array.from(match.players.values()).find(item => item.id !== player.id);
            finishLevelBingoMatch(match, opponent.id, '', player.id);
        }
    });

    socket.on('cancelLevelBingoQueue', () => {
        const userId = levelBingoSocketUsers.get(socket.id);
        if (userId == null) return;
        for (const [level, queue] of levelBingoQueues) {
            const index = queue.findIndex(player => player.id === userId && player.socketId === socket.id);
            if (index !== -1) {
                queue.splice(index, 1);
                if (!queue.length) levelBingoQueues.delete(level);
                publishLevelBingoCardStates(level);
                break;
            }
        }
        levelBingoSocketUsers.delete(socket.id);
    });

    socket.on('disconnect', () => {
        const accountId = levelBingoSocketAccounts.get(socket.id);
        if (accountId != null) {
            const sockets = levelBingoAccountSockets.get(accountId);
            if (sockets) {
                sockets.delete(socket.id);
                if (!sockets.size) levelBingoAccountSockets.delete(accountId);
            }
            levelBingoSocketAccounts.delete(socket.id);
        }
        const userId = levelBingoSocketUsers.get(socket.id);
        if (userId == null) return;
        for (const [level, queue] of levelBingoQueues) {
            const index = queue.findIndex(player => player.id === userId && player.socketId === socket.id);
            if (index !== -1) {
                queue.splice(index, 1);
                if (!queue.length) levelBingoQueues.delete(level);
                levelBingoSocketUsers.delete(socket.id);
                publishLevelBingoCardStates(level);
                return;
            }
        }
        for (const match of levelBingoMatches.values()) {
            const player = match.players.get(userId);
            if (player && player.socketId === socket.id) {
                player.connected = false;
                player.reconnectTimer = setTimeout(() => {
                    if (!player.connected && !match.finished) {
                        for (const remaining of match.players.values()) {
                            if (remaining.connected) {
                                io.to(remaining.socketId).emit('levelBingoMatchCancelled', {
                                    message: 'Your opponent disconnected. Your event entry remains active; return to the lobby to find another player.'
                                });
                            }
                        }
                        clearLevelBingoMatch(match);
                        processLevelBingoEvent();
                    }
                }, 20000);
                levelBingoSocketUsers.delete(socket.id);
                return;
            }
        }
        levelBingoSocketUsers.delete(socket.id);
    });
    
    // ========================================
    // SPIN WIN MULTIPLAYER
    // ========================================
    
    // Join Spin Win room
    socket.on('joinSpinWinRoom', (data) => {
        const { roomId, userId, username, cardNumber } = data;
        console.log(`🎰 ${username} joining Spin Win Room ${roomId} with card ${cardNumber}`);
        
        // Initialize room if it doesn't exist
        if (!gameRooms.spinwin[roomId]) {
            gameRooms.spinwin[roomId] = {
                players: {},
                gameState: 'waiting',
                drawnNumbers: [],
                winners: [],
                timer: 60,
                status: 'LIVE'
            };
        }
        
        // Add player to room
        gameRooms.spinwin[roomId].players[socket.id] = {
            userId,
            username,
            cardNumber,
            socketId: socket.id,
            joinedAt: Date.now()
        };
        
        // Join socket room
        socket.join(`spinwin-${roomId}`);
        
        // Send current room state to new player
        socket.emit('roomState', {
            roomId,
            timer: gameRooms.spinwin[roomId].timer,
            status: gameRooms.spinwin[roomId].status,
            players: Object.values(gameRooms.spinwin[roomId].players).map(p => ({
                username: p.username,
                cardNumber: p.cardNumber
            })),
            totalPlayers: Object.keys(gameRooms.spinwin[roomId].players).length
        });
        
        // Broadcast to all players in room
        io.to(`spinwin-${roomId}`).emit('playerJoined', {
            player: { username, cardNumber },
            totalPlayers: Object.keys(gameRooms.spinwin[roomId].players).length,
            players: Object.values(gameRooms.spinwin[roomId].players).map(p => ({
                username: p.username,
                cardNumber: p.cardNumber
            }))
        });
        
        console.log(`✅ Room ${roomId} now has ${Object.keys(gameRooms.spinwin[roomId].players).length} players`);
    });
    
    // Start Spin Win game
    socket.on('startSpinWinGame', (data) => {
        const { roomId } = data;
        console.log(`🎰 Starting Spin Win game in room ${roomId}`);
        
        if (gameRooms.spinwin[roomId]) {
            gameRooms.spinwin[roomId].gameState = 'playing';
            gameRooms.spinwin[roomId].drawnNumbers = [];
            gameRooms.spinwin[roomId].winners = [];
            
            // Broadcast game start to all players
            io.to(`spinwin-${roomId}`).emit('gameStarted', {
                roomId,
                timestamp: Date.now()
            });
        }
    });
    
    // Draw number in Spin Win
    socket.on('drawSpinWinNumber', (data) => {
        const { roomId, number } = data;
        
        if (gameRooms.spinwin[roomId]) {
            gameRooms.spinwin[roomId].drawnNumbers.push(number);
            
            // Broadcast to all players
            io.to(`spinwin-${roomId}`).emit('numberDrawn', {
                number,
                drawnNumbers: gameRooms.spinwin[roomId].drawnNumbers
            });
        }
    });
    
    // Player wins in Spin Win
    socket.on('spinWinWinner', (data) => {
        const { roomId, userId, username, cardNumber, prize } = data;
        console.log(`🏆 ${username} won in Spin Win Room ${roomId}!`);
        
        if (gameRooms.spinwin[roomId]) {
            gameRooms.spinwin[roomId].winners.push({
                userId,
                username,
                cardNumber,
                prize,
                timestamp: Date.now()
            });
            
            // Broadcast winner to all players
            io.to(`spinwin-${roomId}`).emit('winnerAnnounced', {
                username,
                cardNumber,
                prize
            });
        }
    });
    
    // Leave Spin Win room
    socket.on('leaveSpinWinRoom', (data) => {
        const { roomId } = data;
        
        if (gameRooms.spinwin[roomId] && gameRooms.spinwin[roomId].players[socket.id]) {
            const player = gameRooms.spinwin[roomId].players[socket.id];
            delete gameRooms.spinwin[roomId].players[socket.id];
            
            socket.leave(`spinwin-${roomId}`);
            
            // Broadcast player left
            io.to(`spinwin-${roomId}`).emit('playerLeft', {
                username: player.username,
                totalPlayers: Object.keys(gameRooms.spinwin[roomId].players).length
            });
            
            console.log(`👋 ${player.username} left Spin Win Room ${roomId}`);
        }
    });

    // ========================================
    // DISCONNECT HANDLER
    // ========================================
    
    socket.on('disconnect', () => {
        console.log('👋 Player disconnected:', socket.id);
        
        // Remove player from all rooms
        Object.keys(gameRooms).forEach(gameType => {
            Object.keys(gameRooms[gameType]).forEach(roomId => {
                if (gameRooms[gameType][roomId].players && gameRooms[gameType][roomId].players[socket.id]) {
                    const player = gameRooms[gameType][roomId].players[socket.id];
                    delete gameRooms[gameType][roomId].players[socket.id];
                    
                    // Broadcast player left
                    io.to(`${gameType}-${roomId}`).emit('playerLeft', {
                        username: player.username,
                        totalPlayers: Object.keys(gameRooms[gameType][roomId].players).length
                    });
                }
            });
        });
    });
});

// Replace app.listen with server.listen for Socket.IO
const networkIP = getNetworkIP();

// ========================================
// DEPOSIT & WITHDRAWAL REQUESTS API
// ========================================

// Create deposits/withdrawals table on startup
void (async () => {
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS requests (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    username VARCHAR(100) DEFAULT '',
    type VARCHAR(50) NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    description TEXT DEFAULT '',
    message TEXT DEFAULT '',
    receipt_image TEXT DEFAULT NULL,
    status VARCHAR(20) DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
)`, [], '❌ Could not create requests table:');
    console.log('✅ Requests table ready');
    await runServerSchemaQuery('ALTER TABLE requests ADD COLUMN IF NOT EXISTS receipt_image TEXT DEFAULT NULL', [], '⚠️ Could not add requests.receipt_image column:');
    await runServerSchemaQuery('ALTER TABLE requests ADD COLUMN IF NOT EXISTS transaction_id TEXT NOT NULL DEFAULT \'\'', [], '⚠️ Could not add requests.transaction_id column:');
})().catch(error => { throw error; });

// POST /api/requests/create
app.post('/api/requests/create', async (req, res) => {
    const tokenMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims || !Number.isInteger(Number(claims.uid)) || Number(claims.uid) < 1) {
        return res.status(401).json({ success: false, message: 'Sign in to submit a payment request.' });
    }

    const userId = Number(claims.uid);
    const type = String(req.body.type || '').trim();
    const amount = Number(req.body.amount);
    if (req.body.userId != null && Number(req.body.userId) !== userId) {
        return res.status(403).json({ success: false, message: 'You can only submit a request for your own account.' });
    }
    if (!['Deposit', 'Withdrawal'].includes(type) || !Number.isFinite(amount) || amount <= 0 ||
        amount > 1000000000) {
        return res.status(400).json({ success: false, message: 'Provide a valid request type and amount.' });
    }
    let amountLimitError;
    try {
        amountLimitError = await paymentLimits.walletAmountLimitMessage(type === 'Deposit' ? 'deposit' : 'withdrawal', amount);
    } catch (error) {
        console.error('Could not validate player payment amount limits:', error.message);
        return res.status(500).json({ success: false, message: 'Could not validate payment limits. Please try again.' });
    }
    if (amountLimitError) {
        return res.status(400).json({ success: false, message: amountLimitError });
    }

    try {
        const receiptImage = req.body.receipt_image;
        if (receiptImage != null &&
            (typeof receiptImage !== 'string' || receiptImage.length > 2.1 * 1024 * 1024 ||
                !/^data:image\/(?:jpeg|png);base64,/i.test(receiptImage))) {
            return res.status(400).json({ success: false, message: 'The receipt must be a JPG or PNG image under 1.5 MB.' });
        }
        const client = await dbModule.pool.connect();
        try {
            await client.query('BEGIN');
            const userResult = await client.query('SELECT username, balance FROM users WHERE id = $1 FOR UPDATE', [userId]);
            const user = userResult.rows[0];
            if (!user) {
                await rollbackPostgresClient(client, 'server transaction');
                return res.status(404).json({ success: false, message: 'Player account was not found.' });
            }
            if (type === 'Withdrawal' && amount > (Number(user.balance) || 0)) {
                await rollbackPostgresClient(client, 'server transaction');
                return res.status(400).json({ success: false, message: 'The withdrawal amount cannot exceed your wallet balance.' });
            }
            const inserted = await client.query(
                `INSERT INTO requests (user_id, username, type, amount, description, message, receipt_image, transaction_id, payment_provider, status, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`,
                [
                    userId,
                    user.username || '',
                    type,
                    amount,
                    String(req.body.description || '').slice(0, 500),
                    [req.body.message, req.body.sms_text, req.body.smsText, req.body.sms]
                        .filter(value => typeof value === 'string' && value.trim())
                        .join('\n').slice(0, 2000),
                    receiptImage || null,
                    String(req.body.transactionId || req.body.transaction_id ||
                        req.body.transactionReference || req.body.referenceNumber ||
                        req.body.reference || req.body.sms_text || req.body.smsText ||
                        req.body.sms || req.body.message || '').trim().slice(0, 120),
                    String(req.body.provider || req.body.method || req.body.bank ||
                        req.body.bankName || '').trim().slice(0, 80)
                ]
            );
            await client.query('COMMIT');
            const requestId = Number(inserted.rows[0].id);
            console.log(`✅ [REQUEST] #${requestId} ${type} ${amount} ETB by user ${userId} (${user.username || ''})`);
            if (type === 'Deposit') {
                try {
                    await paymentVerificationAPI.queueVerifyEtVerification({
                        sourceType: 'manual',
                        sourceRequestId: requestId,
                        transactionId: req.body.transactionId || req.body.transaction_id ||
                            req.body.transactionReference || '',
                        referenceNumber: req.body.referenceNumber || '',
                        reference: req.body.reference || '',
                        provider: req.body.provider || req.body.method || req.body.bank ||
                            req.body.bankName || '',
                        settlementAccount: req.body.settlementAccount || '',
                        sms: req.body.sms || '',
                        sms_text: req.body.sms_text || req.body.smsText || '',
                        rawMessage: req.body.message || '',
                        description: req.body.description || '',
                        receiptUrl: req.body.receiptUrl || req.body.receipt_url || '',
                        receiptToken: req.body.receiptToken || req.body.receipt_token || '',
                        phone: req.body.phone || req.body.phoneNumber || '',
                        senderPhone: req.body.senderPhone || req.body.sender_phone || '',
                        senderAccount: req.body.senderAccount || req.body.sender_account ||
                            req.body.payerAccount || '',
                        senderName: req.body.senderName || req.body.sender_name ||
                            req.body.payerName || '',
                        amount
                    });
                } catch (verificationError) {
                    console.error(`[PAYMENT VERIFY] Could not submit manual deposit #${requestId}:`, verificationError.message);
                }
            }
            return res.json({
                success: true,
                requestId,
                status: 'pending',
                message: 'Request submitted successfully'
            });
        } catch (error) {
            await rollbackPostgresClient(client, 'server transaction');
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('Could not create player payment request:', error.message);
        return res.status(500).json({ success: false, message: 'Could not submit the payment request.' });
    }
});

// GET /api/requests — all requests (admin)
app.get('/api/requests', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'finance', 'finisher'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot view balance requests.' });
    }
    const { type, status } = req.query;
    let query = 'SELECT * FROM requests';
    const params = [];
    const conditions = [];
    if (type && type !== 'all') { params.push(type); conditions.push(`type = $${params.length}`); }
    if (status && status !== 'all') { params.push(status); conditions.push(`status = $${params.length}`); }
    if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
    query += ' ORDER BY created_at DESC';

    try {
        const result = await dbModule.pool.query(query, params);
        res.json({ success: true, requests: result.rows || [] });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message, requests: [] });
    }
});

// ========================================
// OTP API
// ========================================

void (async () => {
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS otps (
    id BIGSERIAL PRIMARY KEY,
    phone VARCHAR(20) NOT NULL,
    otp VARCHAR(6) NOT NULL,
    fullname VARCHAR(200) DEFAULT '',
    username VARCHAR(100) DEFAULT '',
    purpose VARCHAR(30) DEFAULT 'signup',
    used INTEGER DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ
)`, [], '❌ Could not create OTPs table:');
    console.log('✅ OTPs table ready');
    await runServerSchemaQuery("ALTER TABLE otps ADD COLUMN IF NOT EXISTS fullname VARCHAR(200) DEFAULT ''", [], 'Could not add OTP fullname column:');
    await runServerSchemaQuery("ALTER TABLE otps ADD COLUMN IF NOT EXISTS username VARCHAR(100) DEFAULT ''", [], 'Could not add OTP username column:');
    await runServerSchemaQuery('ALTER TABLE otps ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0', [], 'Could not add OTP attempts column:');
})().catch(error => { throw error; });

// POST /api/otp/send — generate OTP and store it
app.post('/api/otp/send', async (req, res) => {
    const submittedPhone = String(req.body.phone || '').trim();
    const phone = normalizeEthiopianPhone(submittedPhone) || submittedPhone.replace(/[\s()-]/g, '');
    const purpose = req.body.purpose;
    if (!phone || !['signup', 'reset'].includes(purpose)) {
        return res.status(400).json({ success: false, message: 'Phone and a supported OTP purpose are required.' });
    }
    if (!/^\+?\d{8,15}$/.test(phone)) {
        return res.status(400).json({ success: false, message: 'Enter a valid phone number in international format.' });
    }

    try {
        const options = await accountAuthConfig.getPublicAccountAuthOptions();
        if (options.authFormMode === 'telegram-only') {
            return res.status(403).json({ success: false, message: 'SMS sign-up and password reset are disabled while Telegram-only mode is active.' });
        }
        if (!options.smsResetAvailable) {
            return res.status(503).json({ success: false, message: 'SMS verification is not configured.' });
        }
        if (purpose === 'reset') {
            const phoneVariants = getAccountPhoneVariants(phone);
            const user = await dbGetWithRetry(
                `SELECT id FROM users WHERE phone IN (${phoneVariants.map(() => '?').join(', ')})`,
                phoneVariants
            );
            if (!user) return res.json({ success: true, message: 'If this number is registered, a code has been sent.' });
        }
        const recentOtp = await dbGetWithRetry(
            `SELECT id FROM otps WHERE phone = ? AND purpose = ?
             AND created_at > (CURRENT_TIMESTAMP - INTERVAL '60 seconds') ORDER BY id DESC LIMIT 1`,
            [phone, purpose]
        );
        if (recentOtp) {
            return res.status(429).json({ success: false, message: 'Please wait one minute before requesting another code.' });
        }

        const otp = crypto.randomInt(100000, 1000000).toString();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
        await dbRunWithRetry('DELETE FROM otps WHERE phone = ? AND purpose = ?', [phone, purpose]);
        await dbRunWithRetry(
            `INSERT INTO otps (phone, otp, fullname, username, purpose, used, created_at, expires_at)
             VALUES (?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP, ?)`,
            [phone, otp, String(req.body.fullname || '').slice(0, 200), String(req.body.username || '').slice(0, 100), purpose, expiresAt]
        );
        try {
            await accountAuthConfig.dispatchOtp(phone, otp);
        } catch (providerError) {
            await dbRunWithRetry('DELETE FROM otps WHERE phone = ? AND purpose = ? AND otp = ?', [phone, purpose, otp]);
            console.error('[OTP] Could not send code:', providerError.message);
            return res.status(502).json({ success: false, message: providerError.message || 'The SMS provider could not deliver the code.' });
        }
        return res.json({ success: true, message: 'Verification code sent. It expires in 10 minutes.' });
    } catch (error) {
        console.error('[OTP] Could not create code:', error.message);
        return res.status(500).json({ success: false, message: 'Could not send a verification code. Please try again.' });
    }
});

// POST /api/otp/verify — verify OTP
app.post('/api/otp/verify', async (req, res) => {
    const submittedPhone = String(req.body.phone || '').trim();
    const phone = normalizeEthiopianPhone(submittedPhone) || submittedPhone.replace(/[\s()-]/g, '');
    const otp = String(req.body.otp || '').trim();
    const purpose = req.body.purpose;
    if (!phone || !otp || !['signup', 'reset'].includes(purpose)) {
        return res.status(400).json({ success: false, message: 'Phone, code, and supported purpose are required.' });
    }
    try {
        const row = await dbGetWithRetry(
            `SELECT id FROM otps
             WHERE phone = ? AND otp = ? AND purpose = ? AND used = 0 AND expires_at > CURRENT_TIMESTAMP
               AND attempts < 5
             ORDER BY id DESC LIMIT 1`,
            [phone, otp, purpose]
        );
        if (!row) {
            await dbRunWithRetry(
                `UPDATE otps SET attempts = attempts + 1
                 WHERE id = (
                     SELECT id FROM otps WHERE phone = ? AND purpose = ? AND used = 0
                       AND attempts < 5 AND expires_at > CURRENT_TIMESTAMP
                     ORDER BY id DESC LIMIT 1
                 )`,
                [phone, purpose]
            );
        }
        return res.json({ success: Boolean(row), message: row ? 'OTP verified.' : 'Invalid or expired code.' });
    } catch (error) {
        console.error('[OTP] Could not verify code:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify the code.' });
    }
});

// GET /api/otp/list — admin: get all recent OTPs
app.get('/api/otp/list', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        const rows = await dbGetAll(
            `SELECT id, phone, purpose, used, created_at, expires_at FROM otps ORDER BY id DESC LIMIT 100`,
            []
        );
        return res.json({ success: true, otps: rows || [] });
    } catch (error) {
        console.error('[OTP] Could not load OTP activity:', error.message);
        return res.status(500).json({ success: false, message: 'Could not load OTP activity.' });
    }
});

// DELETE /api/otp/delete/:id — admin: remove one OTP
app.delete('/api/otp/delete/:id', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        await dbRunWithRetry('DELETE FROM otps WHERE id = ?', [req.params.id]);
        return res.json({ success: true });
    } catch (error) {
        console.error('[OTP] Could not delete OTP record:', error.message);
        return res.status(500).json({ success: false, message: 'Could not delete OTP record.' });
    }
});

// DELETE /api/otp/clear — admin: clear all OTPs
app.delete('/api/otp/clear', requireAuth, async (req, res) => {
    if (!['superroot', 'admin'].includes(String(req.authUser && req.authUser.role || '').toLowerCase())) {
        return res.status(403).json({ success: false, message: 'Root administrator access is required.' });
    }
    try {
        await dbRunWithRetry('DELETE FROM otps');
        return res.json({ success: true });
    } catch (error) {
        console.error('[OTP] Could not clear OTP records:', error.message);
        return res.status(500).json({ success: false, message: 'Could not clear OTP records.' });
    }
});

// ========================================
// BETS / GAME HISTORY API
// ========================================

// Create bets table on startup
void (async () => {
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS bets (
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
)`, [], '❌ Could not create bets table:');
    console.log('✅ Bets table ready');
    await runServerSchemaQuery('ALTER TABLE bets ADD COLUMN IF NOT EXISTS actual_win DECIMAL(10,2) DEFAULT 0', [], 'Could not add bets.actual_win column:');
})().catch(error => { throw error; });

// POST /api/bets/create
app.post('/api/bets/create', async (req, res) => {
    const { userId, username, gameType, gameName, stakeAmount, winAmount, potentialWin, roomId, details, betDetails } = req.body;
    if (!userId || !gameType) return res.json({ success: false, message: 'Missing fields' });
    const game = String(gameType).trim().slice(0, 100);
    const normalizedGame = game.toLowerCase().replace(/[\s_]+/g, '-');
    if (normalizedGame === 'red-keno' || normalizedGame === 'redkeno') {
        try {
            await dbRun(`CREATE TABLE IF NOT EXISTS game_control (
                game_name TEXT PRIMARY KEY,
                enabled INTEGER DEFAULT 1,
                visible INTEGER DEFAULT 1,
                health_status TEXT DEFAULT 'healthy',
                bonus_budget REAL DEFAULT 0,
                timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`, []);
            const control = await dbGet(
                'SELECT enabled FROM game_control WHERE LOWER(game_name) = ?',
                ['red-keno']
            );
            if (control && Number(control.enabled) === 0) {
                return res.status(403).json({
                    success: false,
                    message: 'Red Keno is currently disabled by the game controller.'
                });
            }
        } catch (error) {
            console.error('Could not verify Red Keno game controls:', error.message);
            return res.status(503).json({
                success: false,
                message: 'Red Keno game controls are unavailable. No bet was accepted.'
            });
        }
    }
    try {
        await ensureGameActivityTables();
    } catch (error) {
        console.error('Could not prepare game activity tracking:', error.message);
        return res.status(500).json({ success: false, message: 'Game activity tracking is unavailable.' });
    }
    const stake = Number(stakeAmount) || 0;
    const potentialPayout = Number(potentialWin !== undefined ? potentialWin : winAmount) || 0;
    const gameLabel = String(gameName || gameType).trim().slice(0, 100);
    let suppliedDetails = details !== undefined ? details : betDetails;
    if (typeof suppliedDetails === 'string') {
        try {
            suppliedDetails = JSON.parse(suppliedDetails);
        } catch (error) {
            suppliedDetails = { selectionDetails: suppliedDetails.slice(0, 1000) };
        }
    }
    const detailPayload = {
        ...(suppliedDetails && typeof suppliedDetails === 'object' && !Array.isArray(suppliedDetails) ? suppliedDetails : {}),
        roomId: roomId == null ? null : String(roomId).slice(0, 100),
        potentialPayout
    };
    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        let bet;
        try {
            bet = await client.query(`INSERT INTO bets
                    (user_id, username, game_type, game_name, stake_amount, win_amount, actual_win, status, created_at, updated_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    RETURNING id`,
            [userId, username || '', game, gameLabel, stake, potentialPayout, 0]);
        } catch (error) {
            await rollbackPostgresClient(client, 'server transaction');
            if (res.headersSent) return;
            return res.json({ success: false, message: error.message });
        }
        const betId = bet.rows[0].id;
        await client.query(`UPDATE game_activity_sessions SET last_seen = CURRENT_TIMESTAMP, current_game = $1
            WHERE id = (SELECT id FROM game_activity_sessions WHERE user_id = $2 AND ended_at IS NULL ORDER BY last_seen DESC LIMIT 1)`,
        [gameLabel, userId]);
        await client.query(`INSERT INTO game_activity_events
                (user_id, session_id, username, event_type, game_type, amount, description, bet_id, details_json)
                VALUES ($1, (SELECT id FROM game_activity_sessions WHERE user_id = $2 AND ended_at IS NULL ORDER BY last_seen DESC LIMIT 1),
                        COALESCE((SELECT username FROM users WHERE id = $3), $4), 'bet_booked', $5, $6, $7, $8, $9)`,
        [userId, userId, userId, username || '', game, stake,
            `Bet booked${roomId == null ? '' : ` in room ${String(roomId).slice(0, 100)}`}`,
            betId, JSON.stringify(detailPayload)]);
        await client.query('COMMIT');
        if (res.headersSent) return;
        res.json({ success: true, betId });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        if (res.headersSent) return;
        console.error('Could not record booked bet activity:', error.message);
        res.status(500).json({ success: false, message: 'Bet was saved, but activity tracking failed.' });
    } finally {
        if (client) client.release();
    }
});

// PUT /api/bets/:id/update
app.put('/api/bets/:id/update', async (req, res) => {
    const { id } = req.params;
    const { actualWin, status } = req.body;
    const payout = Math.max(0, Number(actualWin) || 0);
    try {
        await ensureGameActivityTables();
    } catch (error) {
        console.error('Could not prepare settled bet activity:', error.message);
        return res.status(500).json({ success: false, message: 'Could not record settled bet activity.' });
    }
    let client;
    let settlementStage = 'lookup';
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        const lookup = await client.query(
            'SELECT user_id, username, game_type, game_name, stake_amount FROM bets WHERE id = $1 FOR UPDATE',
            [id]
        );
        const bet = lookup.rows[0];
        if (!bet) {
            await rollbackPostgresClient(client, 'server transaction');
            return res.status(404).json({ success: false, message: 'Bet not found' });
        }
        settlementStage = 'update';
        await client.query(
            'UPDATE bets SET actual_win = $1, status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3',
            [payout, status || 'settled', id]
        );
        settlementStage = 'activity';
        const sessionResult = await client.query(`SELECT id FROM game_activity_sessions
            WHERE user_id = $1 AND ended_at IS NULL ORDER BY last_seen DESC LIMIT 1`,
        [bet.user_id]);
        const session = sessionResult.rows[0];
        const activityValues = [
            session ? session.id : null, bet.username || '', bet.game_type, payout,
            `${bet.game_name || bet.game_type} bet settled`,
            JSON.stringify({ stake: Number(bet.stake_amount) || 0, payout, status: status || 'settled' }),
            bet.user_id, id
        ];
        const activityUpdate = await client.query(`UPDATE game_activity_events
            SET session_id = $1, username = $2, game_type = $3, amount = $4, description = $5, details_json = $6
            WHERE user_id = $7 AND bet_id = $8 AND event_type = 'bet_settled'`,
        activityValues);
        if (!activityUpdate.rowCount) {
            await client.query(`INSERT INTO game_activity_events
                (user_id, session_id, username, event_type, game_type, amount, description, bet_id, details_json)
                VALUES ($1, $2, $3, 'bet_settled', $4, $5, $6, $7, $8)`,
            [bet.user_id, session ? session.id : null, bet.username || '', bet.game_type, payout,
                `${bet.game_name || bet.game_type} bet settled`, id,
                JSON.stringify({ stake: Number(bet.stake_amount) || 0, payout, status: status || 'settled' })]);
        }
        await client.query('COMMIT');
        if (res.headersSent) return;
        res.json({ success: true });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        if (res.headersSent) return;
        console.error('Could not update settled bet activity:', error.message);
        if (settlementStage === 'lookup') {
            return res.status(500).json({ success: false, message: error.message });
        }
        if (settlementStage === 'update') {
            return res.json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Bet was settled, but activity tracking failed.' });
    } finally {
        if (client) client.release();
    }
});

// GET /api/bets/:userId — user bet history
app.get('/api/bets/:userId', async (req, res) => {
    const userId = req.params.userId;
    const normalizeGameType = value => {
        const type = String(value || '').trim();
        const normalized = type.toLowerCase().replace(/[\s_]+/g, '-');
        if (/sport-?prediction/.test(normalized)) return 'sport-prediction';
        if (/sports?-?(?:bet|book)|sportsbook/.test(normalized)) return 'sportbet';
        if (/virtual-?casino/.test(normalized)) return 'virtual-casino';
        if (/(^|-)lucky($|-)/.test(normalized)) return 'lucky';
        return type;
    };

    try {
        const [genericBets, tableRows] = await Promise.all([
            dbGetAll('SELECT * FROM bets WHERE user_id = ? ORDER BY created_at DESC LIMIT 200', [userId]),
            dbGetAll(`SELECT table_name AS name
                FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_name IN ('sport_prediction_slips', 'lucky_participants', 'lucky_wallet_ledger', 'lucky_claims')`, [])
        ]);
        const availableTables = new Set(tableRows.map(row => row.name));
        const bets = (genericBets || []).map(bet => ({
            ...bet,
            game_type: normalizeGameType(bet.game_type)
        }));

        if (availableTables.has('sport_prediction_slips')) {
            const slips = await dbGetAll(`SELECT id, 'sport-prediction' AS game_type,
                    'Sport Prediction' AS game_name, stake AS stake_amount, potential_win AS win_amount,
                    COALESCE(payout, 0) AS actual_win,
                    CASE WHEN status IN ('won', 'lost', 'cashed_out') THEN 'settled' ELSE status END AS status,
                    created_at, settled_at AS updated_at
                FROM sport_prediction_slips
                WHERE user_id = ?
                ORDER BY created_at DESC
                LIMIT 200`, [userId]);
            bets.push(...slips);
        }

        if (availableTables.has('lucky_participants')) {
            const winAmount = availableTables.has('lucky_wallet_ledger')
                ? `(SELECT COALESCE(SUM(wl.amount), 0) FROM lucky_wallet_ledger wl
                    WHERE wl.user_id = p.user_id AND wl.kind = 'win'
                      AND (
                        (wl.ref_table = 'lucky_participants' AND wl.ref_id = p.id)
                        ${availableTables.has('lucky_claims')
                            ? "OR (wl.ref_table = 'lucky_claims' AND wl.ref_id IN (SELECT id FROM lucky_claims WHERE participant_id = p.id))"
                            : ''}
                      ))`
                : '0';
            const luckyBets = await dbGetAll(`SELECT 'LUCKY-' || p.id AS id, 'lucky' AS game_type,
                    'Lucky Game' AS game_name, p.ticket_number, p.entry_fee AS stake_amount,
                    0 AS win_amount, ${winAmount} AS actual_win, p.status,
                    p.entry_date AS created_at, p.won_at AS updated_at
                FROM lucky_participants p
                WHERE p.user_id = ?
                ORDER BY p.entry_date DESC
                LIMIT 200`, [userId]);
            bets.push(...luckyBets);
        }

        const { status, game, period } = req.query;
        const days = period === '7days' ? 7 : period === '30days' ? 30 : period === '90days' ? 90 : 0;
        const cutoff = days ? Date.now() - days * 24 * 60 * 60 * 1000 : 0;
        const filteredBets = bets.filter(bet => {
            const betStatus = String(bet.status || '').toLowerCase();
            const isOpen = ['open', 'pending', 'in_progress'].includes(betStatus);
            const hasWon = Number(bet.actual_win) > 0 || betStatus === 'won';
            if (status && status !== 'all') {
                if (status === 'won' && !hasWon) return false;
                if (status === 'lose' && (isOpen || hasWon)) return false;
                if (status === 'open' && !isOpen) return false;
                if (!['won', 'lose', 'open'].includes(status) && betStatus !== status) return false;
            }
            if (game && game !== 'all' && normalizeGameType(bet.game_type) !== normalizeGameType(game)) return false;
            if (cutoff) {
                const createdAt = new Date(bet.created_at).getTime();
                if (!Number.isFinite(createdAt) || createdAt < cutoff) return false;
            }
            return true;
        });
        filteredBets.sort((left, right) =>
            new Date(right.created_at).getTime() - new Date(left.created_at).getTime());
        const limitedBets = filteredBets.slice(0, 200);
        const wonBets = limitedBets.filter(bet =>
            Number(bet.actual_win) > 0 || String(bet.status).toLowerCase() === 'won');
        const totalWinnings = wonBets.reduce((sum, bet) => sum + (Number(bet.actual_win) || 0), 0);
        const totalStaked = limitedBets.reduce((sum, bet) => sum + (Number(bet.stake_amount) || 0), 0);

        if (res.headersSent) return;
        res.json({
            success: true,
            bets: limitedBets,
            summary: {
                wonBets: wonBets.length,
                totalWinnings,
                totalStaked,
                netProfit: totalWinnings - totalStaked
            }
        });
    } catch (error) {
        if (res.headersSent) return;
        console.error('Could not load user bet history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load bet history', bets: [] });
    }
});

// POST /api/transactions/create (game win transaction log)
app.post('/api/transactions/create', async (req, res) => {
    const { userId, amount, type, description, balanceBefore, balanceAfter } = req.body;
    if (!userId) return res.json({ success: false, message: 'Missing userId' });
    try {
        const result = await dbModule.pool.query(
        `INSERT INTO fund_operations (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
         VALUES ($1, $2, $3, $4, 'system', $5, $6, CURRENT_TIMESTAMP) RETURNING id`,
        [userId, type || 'charge', parseFloat(amount) || 0, description || '', parseFloat(balanceBefore) || 0, parseFloat(balanceAfter) || 0]);
        res.json({ success: true, transactionId: result.rows[0].id });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// PUT /api/users/:userId/balance (game winner balance update)
app.put('/api/users/:userId/balance', async (req, res) => {
    const { userId } = req.params;
    const { balance } = req.body;
    if (balance === undefined) return res.json({ success: false, message: 'Balance required' });
    try {
        await dbModule.pool.query(
            'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [parseFloat(balance), userId]
        );
        res.json({ success: true, newBalance: parseFloat(balance) });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

// GET /api/game/transactions/:userId — combined wallet and payment history
app.get('/api/game/transactions/:userId', async (req, res) => {
    const { userId } = req.params;
    const tokenMatch = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, message: 'Sign in to view transaction history.' });

    const requestedUserId = Number(userId);
    if (!Number.isSafeInteger(requestedUserId) || requestedUserId < 1) {
        return res.status(400).json({ success: false, message: 'Invalid user ID.' });
    }
    if (Number(claims.uid) !== requestedUserId) {
        return res.status(403).json({ success: false, message: 'You can only view your own transaction history.' });
    }

    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));

    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const schemaResult = await client.query(`SELECT table_name AS name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('gateway_payment_transactions', 'corepay_requests')`);
        const availableTables = new Set(schemaResult.rows.map(table => table.name));
        const valueParams = [];
        const userParameter = () => {
            valueParams.push(requestedUserId);
            return `$${valueParams.length}`;
        };
        const sources = [`
            SELECT fo.id, fo.user_id,
                CASE
                    WHEN UPPER(fo.operation) = 'CHARGE' THEN 'DEPOSIT'
                    WHEN UPPER(fo.operation) = 'DEDUCT' THEN 'WITHDRAWAL'
                    WHEN UPPER(fo.operation) IN ('GAME_STAKE', 'GAME_LOSS') THEN 'BET'
                    WHEN UPPER(fo.operation) IN ('GAME_WIN', 'GAME_CREDIT', 'LEADERBOARD_PRIZE') THEN 'WIN'
                    ELSE UPPER(fo.operation)
                END AS type,
                fo.amount, fo.reason AS description, fo.old_balance AS balance_before,
                fo.new_balance AS balance_after, 'completed' AS status,
                fo.created_at::timestamptz AS created_at,
                'wallet' AS source, NULL AS provider
            FROM fund_operations fo
            WHERE fo.user_id = ${userParameter()}`,
        `
            SELECT r.id, r.user_id,
                CASE WHEN LOWER(r.type) LIKE '%withdraw%' THEN 'WITHDRAWAL' ELSE 'DEPOSIT' END AS type,
                r.amount, COALESCE(NULLIF(r.description, ''), r.type) AS description,
                NULL AS balance_before, NULL AS balance_after, r.status,
                r.created_at::timestamptz AS created_at,
                'manual' AS source, NULL AS provider
            FROM requests r
            WHERE r.user_id = ${userParameter()}
              AND (LOWER(COALESCE(r.status, '')) <> 'approved' OR NOT EXISTS (
                  SELECT 1 FROM fund_operations fo
                  WHERE fo.user_id = r.user_id
                    AND STRPOS(COALESCE(fo.reason, ''), 'request #' || r.id || ')') > 0
              ))`,
        `
            SELECT t.id, t.user_id, UPPER(t.transaction_type) AS type, t.amount,
                COALESCE(NULLIF(t.method, ''), NULLIF(t.reference, ''), t.transaction_type) AS description,
                t.balance_before, t.balance_after, COALESCE(t.status, 'completed') AS status,
                t.created_at::timestamptz AS created_at, 'ledger' AS source, NULL AS provider
            FROM transactions t
            WHERE t.user_id = ${userParameter()}`];

        if (availableTables.has('gateway_payment_transactions')) {
            sources.push(`
                SELECT g.id, g.user_id, 'DEPOSIT' AS type, g.amount,
                    g.provider_id || ' payment ' || g.tx_ref ||
                        CASE WHEN COALESCE(g.provider_reference, '') = '' THEN ''
                             ELSE ' · ' || g.provider_reference END AS description,
                    NULL AS balance_before, NULL AS balance_after, g.status,
                    g.created_at::timestamptz AS created_at,
                    'automatic' AS source, g.provider_id AS provider
                FROM gateway_payment_transactions g
                WHERE g.user_id = ${userParameter()}
                  AND NOT EXISTS (
                      SELECT 1 FROM transactions t
                        WHERE t.user_id = g.user_id AND t.reference = g.tx_ref
                  )`);
        }

        if (availableTables.has('corepay_requests')) {
            sources.push(`
                SELECT c.id, c.user_id,
                    CASE WHEN LOWER(c.type) LIKE '%withdraw%' THEN 'WITHDRAWAL' ELSE 'DEPOSIT' END AS type,
                    c.amount,
                    'COREPAY ' || UPPER(c.method) ||
                        CASE WHEN COALESCE(c.transaction_id, '') = '' THEN ''
                             ELSE ' · ' || c.transaction_id END AS description,
                    NULL AS balance_before, NULL AS balance_after, c.status,
                    c.created_at::timestamptz AS created_at,
                    'corepay' AS source, c.method AS provider
                FROM corepay_requests c
                WHERE c.user_id = ${userParameter()}
                  AND (LOWER(COALESCE(c.status, '')) <> 'accepted' OR NOT EXISTS (
                      SELECT 1 FROM fund_operations fo
                      WHERE fo.user_id = c.user_id
                        AND STRPOS(COALESCE(fo.reason, ''), 'request #' || c.id || ')') > 0
                  ))`);
        }

        const query = `${sources.join('\nUNION ALL\n')}
            ORDER BY created_at DESC
            LIMIT $${valueParams.length + 1}`;
        valueParams.push(limit);
        const result = await client.query(query, valueParams);
        await client.query('COMMIT');

        let totalDeposits = 0;
        let totalWithdrawals = 0;
        result.rows.forEach(row => {
            if (!['completed', 'approved', 'accepted'].includes(String(row.status || '').toLowerCase())) return;
            const type = String(row.type || '').toUpperCase();
            if (type.includes('DEPOSIT')) totalDeposits += parseFloat(row.amount || 0);
            else if (type.includes('WITHDRAW')) totalWithdrawals += parseFloat(row.amount || 0);
        });
        res.json({
            success: true,
            transactions: result.rows,
            summary: { totalDeposits, totalWithdrawals, netBalance: totalDeposits - totalWithdrawals }
        });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        console.error('Could not load profile transaction history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load transaction history', transactions: [] });
    } finally {
        if (client) client.release();
    }
});

app.get('/api/requests/:id/receipt', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'finance', 'finisher'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot view balance request receipts.' });
    }

    const requestId = req.params.id;
    if (!/^[1-9]\d*$/.test(requestId)) {
        return res.status(400).json({ success: false, message: 'Invalid balance request ID.' });
    }

    try {
        const result = await dbModule.pool.query(
            'SELECT receipt_image FROM requests WHERE id = $1::bigint',
            [requestId]
        );
        const receiptImage = result.rows[0] && result.rows[0].receipt_image;
        const match = typeof receiptImage === 'string'
            ? receiptImage.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/i)
            : null;
        if (!match) return res.status(404).json({ success: false, message: 'No receipt image was attached.' });

        const data = Buffer.from(match[2], 'base64');
        if (!data.length || data.length > 1_500_000) {
            return res.status(404).json({ success: false, message: 'The stored receipt image is invalid.' });
        }
        sendInlineFile(res, match[1].toLowerCase(), data);
    } catch (error) {
        console.error('Could not load balance request receipt:', error.message);
        res.status(500).json({ success: false, message: 'Could not load the receipt image.' });
    }
});

// Player withdrawal requests are scoped to the signed-in app account.
app.get('/api/requests/me', async (req, res) => {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, message: 'Sign in to view withdrawal requests.' });

    try {
        const result = await dbModule.pool.query(`SELECT id, type, amount, description, message, status, created_at, updated_at
        FROM requests
        WHERE user_id = $1 AND LOWER(type) LIKE '%withdraw%'
        ORDER BY created_at DESC, id DESC
        LIMIT 100`, [Number(claims.uid)]);
        res.json({ success: true, requests: result.rows || [] });
    } catch (error) {
        console.error('Could not load a player withdrawal history:', error.message);
        res.status(500).json({ success: false, message: 'Could not load withdrawal requests.' });
    }
});

app.post('/api/requests/:id/cancel', async (req, res) => {
    const authorization = req.headers.authorization || '';
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const claims = await verifyAppToken(tokenMatch && tokenMatch[1]);
    if (!claims) return res.status(401).json({ success: false, message: 'Sign in to cancel a withdrawal.' });

    const requestId = Number(req.params.id);
    if (!Number.isSafeInteger(requestId) || requestId < 1) {
        return res.status(400).json({ success: false, message: 'Invalid withdrawal request ID.' });
    }

    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        const update = await client.query(`UPDATE requests
            SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND user_id = $2 AND LOWER(type) LIKE '%withdraw%' AND LOWER(status) = 'pending'`,
        [requestId, Number(claims.uid)]);
        if (update.rowCount === 1) {
            await client.query('COMMIT');
            return res.json({ success: true, message: 'Withdrawal request cancelled.' });
        }
        const lookup = await client.query(
            'SELECT type, status FROM requests WHERE id = $1 AND user_id = $2',
            [requestId, Number(claims.uid)]
        );
        await client.query('COMMIT');
        const request = lookup.rows[0];
        if (!request || !String(request.type || '').toLowerCase().includes('withdraw')) {
            return res.status(404).json({ success: false, message: 'Withdrawal request was not found.' });
        }
        res.status(409).json({
            success: false,
            message: `This withdrawal request is already ${String(request.status || 'closed').toLowerCase()}.`
        });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        console.error('Could not cancel or verify a player withdrawal request:', error.message);
        res.status(500).json({ success: false, message: 'Could not cancel this withdrawal request.' });
    } finally {
        if (client) client.release();
    }
});

// GET /api/requests/:userId — legacy requests lookup for a specific user
app.get('/api/requests/user/:userId', async (req, res) => {
    const { userId } = req.params;
    const { type, status } = req.query;
    const conditions = ['user_id = $1'];
    const params = [userId];
    if (type && type !== 'all') { params.push(type); conditions.push(`type = $${params.length}`); }
    if (status && status !== 'all') { params.push(status); conditions.push(`status = $${params.length}`); }
    const query = `SELECT * FROM requests WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC`;

    try {
        const result = await dbModule.pool.query(query, params);
        res.json({ success: true, requests: result.rows || [] });
    } catch (error) {
        res.json({ success: false, message: error.message, requests: [] });
    }
});

async function getManualRequestReviewState(executor, requestId) {
    const result = await executor.query(
        `SELECT r.id, r.user_id, r.username, r.type, r.amount, r.description,
                r.message, r.transaction_id, r.status, r.created_at, r.updated_at,
                u.username AS customer_username, u.balance AS customer_balance
         FROM requests r
         LEFT JOIN users u ON u.id = r.user_id
         WHERE r.id = $1::bigint`,
        [requestId]
    );
    return result.rows[0] || null;
}

// POST /api/requests/:id/approve
app.post('/api/requests/:id/approve', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'finisher'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot approve balance requests.' });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }

    try {
        const outcome = await dbTransaction(async tx => {
            const initialRequestResult = await tx.query('SELECT * FROM requests WHERE id = $1', [id]);
            const initialRequest = initialRequestResult.rows[0];
            if (!initialRequest) {
                return { status: 404, body: { success: false, message: 'Request not found.' } };
            }
            const initialType = String(initialRequest.type || '').toLowerCase();
            if (initialType === 'deposit') {
                const initialReceipt =
                    paymentVerificationAPI.cleanVerifyEtTransactionNumber(initialRequest.transaction_id) ||
                    paymentVerificationAPI.cleanVerifyEtTransactionNumber(initialRequest.message) ||
                    paymentVerificationAPI.cleanVerifyEtTransactionNumber(initialRequest.description);
                await paymentVerificationAPI.lockVerifyEtReceipt(tx, initialReceipt);
            }

            const requestResult = await tx.query('SELECT * FROM requests WHERE id = $1 FOR UPDATE', [id]);
            const request = requestResult.rows[0];
            if (!request) {
                return { status: 404, body: { success: false, message: 'Request not found.' } };
            }
            const allowedStatuses = String(request.type || '').toLowerCase() === 'deposit'
                ? ['pending', 'manual_review']
                : ['pending'];
            if (!allowedStatuses.includes(String(request.status || '').toLowerCase())) {
                const current = await getManualRequestReviewState(tx, id);
                return {
                    status: 409,
                    body: {
                        success: false,
                        status: current?.status || request.status,
                        updatedAt: current?.updated_at || request.updated_at,
                        request: current,
                        message: `Request is already ${request.status}.`
                    }
                };
            }
            const requestType = String(request.type || '').toLowerCase();
            if (!['deposit', 'withdrawal'].includes(requestType)) {
                return {
                    status: 400,
                    body: { success: false, message: 'Request type is invalid.' }
                };
            }
            if (requestType === 'deposit') {
                const receiptReference =
                    paymentVerificationAPI.cleanVerifyEtTransactionNumber(request.transaction_id) ||
                    paymentVerificationAPI.cleanVerifyEtTransactionNumber(request.message) ||
                    paymentVerificationAPI.cleanVerifyEtTransactionNumber(request.description);
                const duplicateReceipt =
                    await paymentVerificationAPI.rejectDuplicateReceiptBeforeManualApproval(
                        tx,
                        'manual',
                        id,
                        receiptReference,
                        req.authUser.username
                    );
                if (duplicateReceipt) {
                        const rejectedRequest = await getManualRequestReviewState(tx, id);
                    return {
                        status: 409,
                        body: {
                                status: rejectedRequest?.status || 'rejected',
                                updatedAt: rejectedRequest?.updated_at,
                                request: rejectedRequest,
                            success: false,
                            message: 'Receipt/reference was already approved. This request was REJECTED to prevent duplicate credit.'
                        }
                    };
                }
            }

            const amount = Number(request.amount);
            if (!Number.isFinite(amount) || amount <= 0) {
                return { status: 400, body: { success: false, message: 'Request amount is invalid.' } };
            }

            const userResult = await tx.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [request.user_id]);
            const user = userResult.rows[0];
            if (!user) {
                return { status: 404, body: { success: false, message: 'User not found.' } };
            }

            const oldBalance = Number(user.balance) || 0;
            const isWithdrawal = requestType === 'withdrawal';
            const newBalance = Math.round((oldBalance + (isWithdrawal ? -amount : amount)) * 100) / 100;
            if (isWithdrawal && newBalance < 0) {
                return {
                    status: 409,
                    body: {
                        success: false,
                        message: `Insufficient balance. Has ${oldBalance} ETB, needs ${amount} ETB.`
                    }
                };
            }

            const approveStatusGuard = requestType === 'deposit'
                ? `status IN ('pending', 'manual_review')`
                : `status = 'pending'`;
            const update = await tx.query(
                `UPDATE requests SET status = $1, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2 AND ${approveStatusGuard}
                 RETURNING status, updated_at`,
                ['approved', id]
            );
            if (update.rowCount !== 1) {
                const current = await getManualRequestReviewState(tx, id);
                return {
                    status: 409,
                    body: {
                        success: false,
                        status: current?.status || 'unknown',
                        updatedAt: current?.updated_at,
                        request: current || { id: request.id, status: 'unknown' },
                        message: 'Request is no longer pending.'
                    }
                };
            }

            if (requestType === 'deposit' &&
                !await paymentVerificationAPI.recordManualDepositApproval(
                    tx,
                    'manual',
                    request,
                    req.authUser.username
                )) {
                throw Object.assign(
                    new Error('Receipt/reference is already linked to another deposit.'),
                    { status: 409 }
                );
            }

            await tx.query('UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [newBalance, user.id]);
            if (!isWithdrawal) {
                await tx.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    VALUES ($1, $2, 'deposit', $3, 'admin_approved', $4, $5, $6, 'completed', CURRENT_TIMESTAMP)`,
                [user.id, user.username || '', amount, `request:${id}`, oldBalance, newBalance]);
            }
            await tx.query(
                `INSERT INTO fund_operations (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP)`,
                [user.id, isWithdrawal ? 'deduct' : 'charge', amount,
                    `${request.type} approved (request #${id})`, req.authUser.username, oldBalance, newBalance]
            );

            const updatedRequest = await getManualRequestReviewState(tx, id);
            return {
                status: 200,
                body: {
                    success: true,
                    status: 'approved',
                    updatedAt: updatedRequest?.updated_at || update.rows[0].updated_at,
                    request: updatedRequest,
                    message: `${isWithdrawal ? 'Withdrawal' : 'Deposit'} approved`,
                    type: request.type,
                    amount,
                    oldBalance,
                    newBalance,
                    userId: user.id,
                    username: user.username
                }
            };
        });
        if (outcome.status !== 200) return res.status(outcome.status).json(outcome.body);

        console.log(`✅ [APPROVE] Request #${id} (${outcome.body.type}) — user ${outcome.body.username}: ${outcome.body.oldBalance} → ${outcome.body.newBalance} ETB`);
        return res.json(outcome.body);
    } catch (error) {
        console.error(`Could not approve balance request #${id}:`, error.message);
        const status = Number(error.status) >= 400 && Number(error.status) < 600
            ? Number(error.status) : 500;
        return res.status(status).json({
            success: false,
            message: status === 409
                ? error.message
                : 'Could not approve this balance request.'
        });
    }
});

// POST /api/requests/:id/reject
app.post('/api/requests/:id/reject', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'finisher'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot reject balance requests.' });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    try {
        const outcome = await dbTransaction(async tx => {
            const result = await tx.query(
                `UPDATE requests SET status = $1, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2 AND status IN ('pending', 'manual_review')
                 RETURNING id, status, updated_at`,
                ['rejected', id]
            );
            if (result.rowCount === 1) {
                const request = await getManualRequestReviewState(tx, id);
                return {
                    status: 200,
                    body: {
                        success: true,
                        status: request.status,
                        updatedAt: request.updated_at,
                        request,
                        message: 'Request rejected'
                    }
                };
            }

            const request = await getManualRequestReviewState(tx, id);
            if (!request) return { status: 404, body: { success: false, message: 'Request not found.' } };
            return {
                status: 409,
                body: {
                    success: false,
                    status: request.status,
                    updatedAt: request.updated_at,
                    request,
                    message: `Request is already ${request.status}.`
                }
            };
        });
        if (outcome.status !== 200) return res.status(outcome.status).json(outcome.body);

        console.log(`❌ [REJECT] Request #${id} rejected by ${req.authUser.username}`);
        return res.json(outcome.body);
    } catch (error) {
        console.error(`Could not reject balance request #${id}:`, error.message);
        return res.status(500).json({ success: false, message: 'Could not reject this balance request.' });
    }
});

app.post('/api/requests/:id/pending', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'finisher'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'Your role cannot update balance requests.' });
    }
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ success: false, message: 'Invalid request ID.' });
    }
    try {
        const outcome = await dbTransaction(async tx => {
            const result = await tx.query(
                `UPDATE requests
                 SET status = 'pending', updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1 AND lower(type) = 'deposit'
                   AND status IN ('pending', 'manual_review')
                 RETURNING id, status, updated_at`,
                [id]
            );
            if (result.rowCount === 1) {
                const request = await getManualRequestReviewState(tx, id);
                return {
                    status: 200,
                    body: {
                        success: true,
                        status: request.status,
                        updatedAt: request.updated_at,
                        request,
                        message: 'Deposit request is pending review.'
                    }
                };
            }
            const request = await getManualRequestReviewState(tx, id);
            if (!request) return { status: 404, body: { success: false, message: 'Request not found.' } };
            return {
                status: 409,
                body: {
                    success: false,
                    status: request.status,
                    updatedAt: request.updated_at,
                    request,
                    message: String(request.type || '').toLowerCase() !== 'deposit'
                        ? 'Only deposit requests can be returned to pending.'
                        : `Request is already ${request.status}.`
                }
            };
        });
        return res.status(outcome.status).json(outcome.body);
    } catch (error) {
        console.error(`Could not return balance request #${id} to pending:`, error.message);
        return res.status(500).json({ success: false, message: 'Could not update this balance request.' });
    }
});

// ========================================
// DEPOSIT SETTINGS API
// ========================================
void (async () => {
    await runServerSchemaQuery(`CREATE TABLE IF NOT EXISTS deposit_settings (
    id BIGSERIAL PRIMARY KEY,
    key TEXT UNIQUE NOT NULL,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
)`, [], '❌ Could not create deposit_settings table:');
    // Insert defaults if empty
    const defaults = [
            ['cbe_phone',        '0968347171'],
            ['cbe_holder',       'Tsegaw Bizuyahehu'],
            ['cbe_ussd',         '*847*1*1*'],
            ['cbe_min',          '10'],
            ['ebirr_phone',      '0968347171'],
            ['ebirr_holder',     'Tsegaw Bizuyahehu'],
            ['ebirr_ussd',       '*681*'],
            ['ebirr_min',        '10'],
            ['telebirr_phone',   '0968347171'],
            ['telebirr_holder',  'Tsegaw Bizuyahehu'],
            ['telebirr_ussd',    ''],
            ['telebirr_min',     '10'],
            ['bank_holder',      'Tsegaw Bizuyahehu'],
            ['bank_number',      '1000123456789'],
            ['bank_name',        'Commercial Bank of Ethiopia (CBE)'],
            ['bank_min',         '10'],
            ['awash_holder',     'Tsegaw Bizuyahehu'],
            ['awash_number',     '01320123456789'],
            ['abyssinia_holder', 'Tsegaw Bizuyahehu'],
            ['abyssinia_number', '12345678901'],
            ['dashen_holder',    'Tsegaw Bizuyahehu'],
            ['dashen_number',    '0012345678901'],
            ['manual_deposit_telebirr_enabled', 'true'],
            ['manual_deposit_ebirr_enabled', 'true'],
            ['manual_deposit_cbe_enabled', 'true'],
            ['manual_deposit_bank_enabled', 'true'],
            ['manual_deposit_crypto_enabled', 'true'],
            ['manual_withdraw_telebirr_enabled', 'true'],
            ['manual_withdraw_ebirr_enabled', 'true'],
            ['manual_withdraw_cbe_enabled', 'true'],
            ['manual_withdraw_cbe_bank_enabled', 'true'],
            ['manual_withdraw_awash_bank_enabled', 'true'],
            ['manual_withdraw_dashen_bank_enabled', 'true'],
            ['manual_withdraw_abyssinia_bank_enabled', 'true'],
            ['manual_payments_enabled', 'true'],
            ['automatic_payments_enabled', 'true'],
            ['wallet_deposit_min_amount', String(paymentLimits.DEFAULT_LIMITS.depositMinimum)],
            ['wallet_deposit_max_amount', String(paymentLimits.DEFAULT_LIMITS.depositMaximum)],
            ['wallet_withdraw_min_amount', String(paymentLimits.DEFAULT_LIMITS.withdrawalMinimum)],
            ['wallet_withdraw_max_amount', String(paymentLimits.DEFAULT_LIMITS.withdrawalMaximum)],
            ['corepay_enabled', 'false'],
            ['corepay_manual_enabled', 'false'],
            ['corepay_automatic_enabled', 'false'],
            ['payment_verification_enabled', 'false'],
            ['logo_cbe_birr', '/media/cbebirr.png'],
            ['logo_ebirr', '/media/EBIRR.png'],
            ['logo_telebirr', '/media/Telebirrlogo.png'],
            ['logo_cbe_bank', '/media/cbebirr.png']
    ];
    for (const [key, value] of defaults) {
        await runServerSchemaQuery('INSERT INTO deposit_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [key, value], `Could not initialize deposit setting ${key}:`);
    }
    console.log('✅ Deposit settings table ready');
})().catch(error => { throw error; });

// GET /api/deposit-settings
app.get('/api/deposit-settings', async (req, res) => {
    try {
        const result = await dbModule.pool.query('SELECT key, value FROM deposit_settings');
        const settings = {};
        result.rows.forEach(r => { settings[r.key] = r.value; });
        const manualProviders = JSON.parse(settings.manual_payment_providers || '[]');
        if (!Array.isArray(manualProviders)) throw new Error('Stored manual payment providers are invalid');
        settings.manual_payment_providers = JSON.stringify(manualProviders.map(provider => ({
            ...provider,
            logo: settings[`logo_manual_${provider.id}`] || ''
        })));
        const defaults = {
            logo_cbe_birr: '/media/cbebirr.png',
            logo_ebirr: '/media/EBIRR.png',
            logo_telebirr: '/media/Telebirrlogo.png',
            logo_cbe_bank: '/media/cbebirr.png',
            manual_payment_timer_minutes: '10',
            corepay_payment_timer_minutes: '15',
            manual_deposit_telebirr_enabled: 'true',
            manual_deposit_ebirr_enabled: 'true',
            manual_deposit_cbe_enabled: 'true',
            manual_deposit_bank_enabled: 'true',
            manual_deposit_crypto_enabled: 'true',
            manual_withdraw_telebirr_enabled: 'true',
            manual_withdraw_ebirr_enabled: 'true',
            manual_withdraw_cbe_enabled: 'true',
            manual_withdraw_cbe_bank_enabled: 'true',
            manual_withdraw_awash_bank_enabled: 'true',
            manual_withdraw_dashen_bank_enabled: 'true',
            manual_withdraw_abyssinia_bank_enabled: 'true',
            manual_payments_enabled: 'true',
            automatic_payments_enabled: 'true',
            manual_payment_providers: '[]',
            corepay_deposit_transaction_visible: 'true',
            corepay_deposit_transaction_required: 'false',
            corepay_deposit_receipt_visible: 'true',
            corepay_deposit_receipt_required: 'true',
            manual_deposit_transaction_visible: 'true',
            manual_deposit_transaction_required: 'false',
            manual_deposit_sms_visible: 'true',
            manual_deposit_sms_required: 'false',
            manual_deposit_receipt_visible: 'true',
            manual_deposit_receipt_required: 'false',
            wallet_deposit_min_amount: String(paymentLimits.DEFAULT_LIMITS.depositMinimum),
            wallet_deposit_max_amount: String(paymentLimits.DEFAULT_LIMITS.depositMaximum),
            wallet_withdraw_min_amount: String(paymentLimits.DEFAULT_LIMITS.withdrawalMinimum),
            wallet_withdraw_max_amount: String(paymentLimits.DEFAULT_LIMITS.withdrawalMaximum),
            corepay_enabled: settings.corepay_enabled === undefined
                ? (settings.corpay_enabled || 'false')
                : settings.corepay_enabled,
            corepay_manual_enabled: 'false',
            corepay_automatic_enabled: 'false',
            payment_verification_enabled: 'false'
        };
        Object.entries(defaults).forEach(([key, value]) => {
            if (settings[key] === undefined) settings[key] = value;
        });
        if (settings.bank_accounts === undefined) {
            settings.bank_accounts = JSON.stringify([{
                bank_name: settings.bank_name || '',
                account_number: settings.bank_number || '',
                holder_name: settings.bank_holder || ''
            }].filter(account => account.bank_name || account.account_number || account.holder_name));
        }
        if (settings.corepay_enabled !== 'true') {
            settings.corepay_manual_enabled = 'false';
            settings.corepay_automatic_enabled = 'false';
        }
        settings.corpay_enabled = settings.corepay_enabled;
        res.json({ success: true, settings });
    } catch (error) {
        res.json({ success: false, message: error.message });
    }
});

app.post(
    '/api/deposit-settings/logos/:logoKey',
    requireAuth,
    express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '2mb' }),
    async (req, res) => {
        const allowedLogoKeys = new Set([
            'logo_cbe_birr', 'logo_ebirr', 'logo_telebirr',
            'logo_cbe_bank', 'logo_awash_bank', 'logo_abyssinia_bank', 'logo_dashen_bank'
        ]);
        const manualLogoProviderIds = new Set([
            'telebirr', 'cbe-birr', 'e-birr', 'hello-cash', 'm-pesa-ethiopia',
            'amole', 'coopay', 'kacha', 'm-birr', 'yaya-wallet', 'santim-pay',
            'arif-pay', 'cbe', 'awash', 'abyssinia', 'dashen', 'debub-global',
            'wegagen', 'goh-betoch', 'united', 'nib', 'cooperative-bank-of-oromia',
            'oromia-bank', 'oromia-international', 'omo', 'sidama', 'siket',
            'tsedey', 'zemen', 'hibret', 'bunna', 'lion', 'enat', 'berhan',
            'abay', 'addis-international', 'ahadu', 'amhara', 'gadaa', 'siinqee',
            'tsehay', 'hijra', 'shabelle', 'rammis', 'zamzam'
        ]);
        manualLogoProviderIds.forEach(id => allowedLogoKeys.add(`logo_manual_${id}`));
        if (!['superroot', 'admin', 'finisher'].includes(req.authUser.role)) {
            return res.status(403).json({ success: false, message: 'You do not have permission to change payment logos' });
        }
        const dynamicLogoMatch = /^logo_manual_([a-z0-9-]{1,48})$/.exec(req.params.logoKey);
        let isConfiguredManualProviderLogo = false;
        if (dynamicLogoMatch) {
            try {
                const providerSetting = await dbModule.pool.query(
                    "SELECT value FROM deposit_settings WHERE key = 'manual_payment_providers'"
                );
                const providers = JSON.parse(providerSetting.rows[0]?.value || '[]');
                isConfiguredManualProviderLogo = Array.isArray(providers) &&
                    providers.some(provider => provider && provider.id === dynamicLogoMatch[1]);
            } catch (error) {
                console.error('Could not verify manual payment provider logo:', error.message);
                return res.status(500).json({ success: false, message: 'Could not verify the payment provider.' });
            }
        }
        if (!allowedLogoKeys.has(req.params.logoKey) && !isConfiguredManualProviderLogo) {
            return res.status(400).json({ success: false, message: 'Unsupported payment logo' });
        }

        const contentType = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const image = req.body;
        const isPng = contentType === 'image/png' &&
            Buffer.isBuffer(image) && image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        const isJpeg = contentType === 'image/jpeg' &&
            Buffer.isBuffer(image) && image.length >= 3 && image[0] === 255 && image[1] === 216 && image[2] === 255;
        const isWebp = contentType === 'image/webp' &&
            Buffer.isBuffer(image) && image.length >= 12 &&
            image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP';
        if (!isPng && !isJpeg && !isWebp) {
            return res.status(400).json({ success: false, message: 'Upload a valid PNG, JPEG, or WebP image.' });
        }

        const extension = isPng ? 'png' : isJpeg ? 'jpg' : 'webp';
        const filename = `${req.params.logoKey}-${crypto.randomUUID()}.${extension}`;
        const directory = path.join(__dirname, 'media', 'uploads', 'payment-logos');
        const filePath = path.join(directory, filename);
        const url = `/media/uploads/payment-logos/${filename}`;
        try {
            await fs.promises.mkdir(directory, { recursive: true });
            await fs.promises.writeFile(filePath, image, { flag: 'wx' });
            await dbModule.pool.query(
                `INSERT INTO deposit_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                 ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
                [req.params.logoKey, url]
            );
            return res.json({ success: true, url });
        } catch (error) {
            try {
                await fs.promises.unlink(filePath);
            } catch (cleanupError) {
                if (cleanupError.code !== 'ENOENT') {
                    console.error('Could not remove failed payment logo upload:', cleanupError.message);
                }
            }
            console.error('Could not save payment logo:', error.message);
            return res.status(500).json({ success: false, message: 'Could not save payment logo.' });
        }
    }
);

// POST /api/deposit-settings
app.post('/api/deposit-settings', requireAuth, async (req, res) => {
    if (!['superroot', 'admin', 'finisher'].includes(req.authUser.role)) {
        return res.status(403).json({ success: false, message: 'You do not have permission to change payment settings' });
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({ success: false, message: 'Payment settings must be an object' });
    }
    const settings = { ...req.body };
    if (Object.prototype.hasOwnProperty.call(settings, 'corepay_enabled') ||
        Object.prototype.hasOwnProperty.call(settings, 'corpay_enabled')) {
        const corepayValue = Object.prototype.hasOwnProperty.call(settings, 'corepay_enabled')
            ? settings.corepay_enabled
            : settings.corpay_enabled;
        settings.corepay_enabled = corepayValue;
        settings.corpay_enabled = corepayValue;
        if (String(corepayValue) === 'false') {
            settings.corepay_manual_enabled = false;
            settings.corepay_automatic_enabled = false;
        }
    }
    const keys = Object.keys(settings);
    const allowedKeys = new Set([
        'cbe_phone', 'cbe_holder', 'cbe_ussd', 'cbe_min',
        'ebirr_phone', 'ebirr_holder', 'ebirr_ussd', 'ebirr_min',
        'telebirr_phone', 'telebirr_holder', 'telebirr_ussd', 'telebirr_min',
        'bank_holder', 'bank_number', 'bank_name', 'bank_min',
        'bank_accounts', 'manual_payment_timer_minutes', 'corepay_payment_timer_minutes',
        'manual_payment_providers',
        'awash_holder', 'awash_number', 'abyssinia_holder', 'abyssinia_number',
        'dashen_holder', 'dashen_number',
        'manual_deposit_telebirr_enabled', 'manual_deposit_ebirr_enabled',
        'manual_deposit_cbe_enabled', 'manual_deposit_bank_enabled',
        'manual_deposit_crypto_enabled', 'manual_withdraw_telebirr_enabled',
        'manual_withdraw_ebirr_enabled', 'manual_withdraw_cbe_enabled',
        'manual_withdraw_cbe_bank_enabled', 'manual_withdraw_awash_bank_enabled',
        'manual_withdraw_dashen_bank_enabled', 'manual_withdraw_abyssinia_bank_enabled',
        'manual_payments_enabled', 'automatic_payments_enabled', 'corepay_enabled', 'corpay_enabled',
        'corepay_manual_enabled', 'corepay_automatic_enabled',
        'payment_verification_enabled',
        'corepay_deposit_transaction_visible', 'corepay_deposit_transaction_required',
        'corepay_deposit_receipt_visible', 'corepay_deposit_receipt_required',
        'manual_deposit_transaction_visible', 'manual_deposit_transaction_required',
        'manual_deposit_sms_visible', 'manual_deposit_sms_required',
        'manual_deposit_receipt_visible', 'manual_deposit_receipt_required'
    ]);
    if (!keys.length) return res.status(400).json({ success: false, message: 'No settings provided' });
    if (keys.some(key => !allowedKeys.has(key))) {
        return res.status(400).json({ success: false, message: 'Unsupported payment setting' });
    }
    if (settings.manual_payment_providers !== undefined) {
        if (typeof settings.manual_payment_providers !== 'string' ||
            settings.manual_payment_providers.length > 100000) {
            return res.status(400).json({ success: false, message: 'Manual provider settings are too large or invalid.' });
        }
        let providers;
        try {
            providers = JSON.parse(settings.manual_payment_providers);
        } catch (error) {
            return res.status(400).json({ success: false, message: 'Manual provider settings must be valid JSON.' });
        }
        if (!Array.isArray(providers) || providers.length > 100) {
            return res.status(400).json({ success: false, message: 'Configure no more than 100 manual providers.' });
        }
        const ids = new Set();
        const normalizedProviders = [];
        for (const provider of providers) {
            if (!provider || typeof provider !== 'object' || Array.isArray(provider) ||
                typeof provider.id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(provider.id) ||
                typeof provider.name !== 'string' || !provider.name.trim() || provider.name.trim().length > 80 ||
                !['wallet', 'bank'].includes(provider.type) || ids.has(provider.id) ||
                !['phone', 'accountNumber', 'accountHolder', 'ussd'].every(key =>
                    provider[key] === undefined || typeof provider[key] === 'string') ||
                !Number.isFinite(Number(provider.minimum)) || Number(provider.minimum) < 1 ||
                Number(provider.minimum) > 1000000 ||
                typeof provider.depositEnabled !== 'boolean' ||
                typeof provider.withdrawEnabled !== 'boolean') {
                return res.status(400).json({ success: false, message: 'One or more manual provider settings are invalid.' });
            }
            const phone = String(provider.phone || '').trim();
            const accountNumber = String(provider.accountNumber || '').trim();
            const accountHolder = String(provider.accountHolder || '').trim();
            const ussd = String(provider.ussd || '').trim();
            if (phone.length > 40 || accountNumber.length > 80 ||
                accountHolder.length > 100 || ussd.length > 100) {
                return res.status(400).json({ success: false, message: `${provider.name} has a field that is too long.` });
            }
            if ((provider.depositEnabled || provider.withdrawEnabled) &&
                (!accountHolder || (provider.type === 'wallet' ? !phone : !accountNumber))) {
                return res.status(400).json({
                    success: false,
                    message: `Enter the ${provider.type === 'wallet' ? 'phone number' : 'account number'} and account holder before enabling ${provider.name}.`
                });
            }
            ids.add(provider.id);
            normalizedProviders.push({
                id: provider.id,
                name: provider.name.trim(),
                type: provider.type,
                phone,
                accountNumber,
                accountHolder,
                ussd,
                minimum: String(Number(provider.minimum)),
                depositEnabled: provider.depositEnabled,
                withdrawEnabled: provider.withdrawEnabled
            });
        }
        settings.manual_payment_providers = JSON.stringify(normalizedProviders);
    }
    if (keys.some(key => !['string', 'number', 'boolean'].includes(typeof settings[key]))) {
        return res.status(400).json({ success: false, message: 'Payment setting values must be simple values' });
    }
    for (const key of ['manual_payment_timer_minutes', 'corepay_payment_timer_minutes']) {
        if (settings[key] !== undefined) {
            const minutes = Number(settings[key]);
            if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
                return res.status(400).json({ success: false, message: 'Payment timers must be whole minutes from 1 to 120.' });
            }
        }
    }
    if (settings.bank_accounts !== undefined) {
        if (typeof settings.bank_accounts !== 'string' || settings.bank_accounts.length > 6000) {
            return res.status(400).json({ success: false, message: 'Bank accounts must be provided as text under 6000 characters.' });
        }
        const entries = settings.bank_accounts.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (!entries.length || entries.length > 20 || entries.some(line => {
            const fields = line.split('|').map(value => value.trim());
            return fields.length !== 3 || fields.some(value => !value || value.length > 100);
        })) {
            return res.status(400).json({
                success: false,
                message: 'Enter 1–20 bank accounts, one per line in the format: Bank name | Account number | Holder name.'
            });
        }
    }
    let client;
    try {
        client = await dbModule.pool.connect();
        await client.query('BEGIN');
        for (const key of keys) {
            await client.query(`INSERT INTO deposit_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
            [key, String(settings[key])]);
        }
        await client.query('COMMIT');
        console.log('✅ [DEPOSIT SETTINGS] Updated:', keys.join(', '));
        res.json({ success: true, message: 'Settings saved' });
    } catch (error) {
        if (client) {
            await rollbackPostgresClient(client, 'server transaction');
        }
        console.error('Could not save payment settings:', error.message);
        res.status(500).json({ success: false, message: 'Could not save payment settings' });
    } finally {
        if (client) client.release();
    }
});

function startServer() {
    return server.listen(PORT, HOST, () => {
        startLeaderboardSettlementScheduler();
        receiptRetention.startScheduler();
        console.log('='.repeat(70));
        console.log('\n💻 LOCAL ACCESS:\n');
        console.log(`   Website: http://localhost:${PORT}`);
        console.log(`   Admin:   http://localhost:${PORT}/root/portal/index.html`);
        console.log(`   API:     http://localhost:${PORT}/api/promotions`);
        console.log('\n📱 MOBILE ACCESS:\n');
        console.log(`   Website: http://${networkIP}:${PORT}`);
        console.log(`   Admin:   http://${networkIP}:${PORT}/root/portal/index.html`);
        console.log(`   Lucky:   http://${networkIP}:${PORT}/pages/lucky/lucky.html`);
        console.log('\n📋 MOBILE SETUP:\n');
        console.log('   1. Connect mobile to SAME WiFi network');
        console.log(`   2. Open browser: http://${networkIP}:${PORT}`);
        console.log('   3. If blocked, allow Node.js through Windows Firewall');
        console.log('\n🔥 FIREWALL COMMAND (Run PowerShell as Administrator):\n');
        console.log('   New-NetFirewallRule -DisplayName "Node.js Server" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow');
        console.log('\n' + '='.repeat(70));
        console.log('\n✅ Server is ready with multiplayer support!\n');
        console.log('🎮 Socket.IO multiplayer enabled for Spin Win, Bingo, Speed Bingo, Keshkesh\n');
    });
}

if (require.main === module) {
    startServer();
}


// A throwing callback inside a database query takes the whole process down, and with
// it every game on the site. One typo in the fund API did exactly that right after a
// player placed a bet, so the wallet then reported "Database server not running".
// The error is still logged in full; the process stays up to serve the next request.
process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught exception (server kept running):', err);
});

process.on('unhandledRejection', (reason) => {
    console.error('❌ Unhandled promise rejection (server kept running):', reason);
});

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\n🛑 Shutting down server...');
    server.close(async () => {
        try {
            await dbModule.dbClose();
            console.log('✅ Database connection closed');
            process.exit(0);
        } catch (error) {
            console.error('❌ Error closing database:', error.message);
            process.exit(1);
        }
    });
});


// ========================================
// ROOM TIMER SYSTEM - BROADCAST TO ALL DEVICES
// Real-time status synchronization across all IPs and devices
// ========================================

// Initialize room timers for all games
const roomTimers = {
    spinwin: {},
    bingo: {},
    speedBingo: {},
    keshkesh: {},
    levelBingo: {}
};

// Initialize room states for all games
const roomStates = {
    spinwin: {},
    bingo: {},
    speedBingo: {},
    keshkesh: {},
    levelBingo: {}
};

let sharedGameRoundResetPeriodDays = 365;
let sharedGameRoomStartupReady = null;
let sharedGameRoomTablesReady = null;

function ensureSharedGameRoomTables() {
    if (!sharedGameRoomTablesReady) {
        sharedGameRoomTablesReady = (async () => {
            await dbRunWithRetry(`CREATE TABLE IF NOT EXISTS shared_game_room_states (
        game_type TEXT NOT NULL,
        room_id BIGINT NOT NULL,
        state_json TEXT NOT NULL,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (game_type, room_id)
    )`, []);
            const updatedAtColumn = await dbGetWithRetry(
                `SELECT data_type FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = $1::text
           AND column_name = $2::text`,
                ['shared_game_room_states', 'updated_at']
            );
            if (updatedAtColumn && updatedAtColumn.data_type !== 'bigint') {
                if (updatedAtColumn.data_type === 'timestamp with time zone' ||
                    updatedAtColumn.data_type === 'timestamp without time zone') {
                    await dbRunWithRetry(`ALTER TABLE shared_game_room_states
                ALTER COLUMN updated_at TYPE BIGINT
                USING (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT`, []);
                } else if (updatedAtColumn.data_type === 'text' || updatedAtColumn.data_type === 'character varying') {
                    await dbRunWithRetry(`ALTER TABLE shared_game_room_states
                ALTER COLUMN updated_at TYPE BIGINT
                USING CASE
                    WHEN BTRIM(updated_at::text) ~ '^[0-9]+$' THEN BTRIM(updated_at::text)::BIGINT
                    WHEN BTRIM(updated_at::text) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN
                        (EXTRACT(EPOCH FROM BTRIM(updated_at::text)::TIMESTAMPTZ) * 1000)::BIGINT
                    ELSE 0
                END`, []);
            } else {
                await dbRunWithRetry(`ALTER TABLE shared_game_room_states
                ALTER COLUMN updated_at TYPE BIGINT USING updated_at::BIGINT`, []);
            }
        }
        await dbRunWithRetry(`CREATE TABLE IF NOT EXISTS game_round_reset_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        period_days INTEGER NOT NULL DEFAULT 365,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`, []);
        await dbRunWithRetry(`INSERT INTO game_round_reset_settings (id, period_days)
        VALUES (1, $1) ON CONFLICT DO NOTHING`, [365]);
        const resetSettings = await dbGetWithRetry(
            'SELECT period_days FROM game_round_reset_settings WHERE id = 1',
            []
        );
        const periodDays = Number(resetSettings && resetSettings.period_days);
        if (Number.isInteger(periodDays) && periodDays >= 1 && periodDays <= 3650) {
            sharedGameRoundResetPeriodDays = periodDays;
        }
        })();
    }
    return sharedGameRoomTablesReady.catch(error => {
        sharedGameRoomTablesReady = null;
        console.error('[SHARED GAME] Could not initialize room state tables:', error);
        throw error;
    });
}

function saveSharedRoomState(gameType, roomId) {
    const state = roomStates[gameType] && roomStates[gameType][roomId];
    if (!state) return Promise.resolve();
    return persistSharedRoomState(db, gameType, roomId, state).catch(error => {
        console.error(`[SHARED GAME] Could not persist ${gameType} Room ${roomId}:`, error);
    });
}

async function persistSharedRoomState(transaction, gameType, roomId, state) {
    const { resetTimer, ...persistedState } = state;
    await transaction.query(`INSERT INTO shared_game_room_states (game_type, room_id, state_json, updated_at)
        VALUES ($1::text, $2::bigint, $3::text, $4::bigint)
        ON CONFLICT(game_type, room_id) DO UPDATE
        SET state_json = EXCLUDED.state_json, updated_at = EXCLUDED.updated_at`,
    [gameType, Number(roomId), JSON.stringify(persistedState), Date.now()]);
}

function getRoomPayload(gameType, roomId) {
    const state = roomStates[gameType] && roomStates[gameType][roomId];
    if (!state) return null;
    const { participants, results, numberPool, resetTimer, ...publicState } = state;
    const bookedCardOwners = Object.values(participants || {}).reduce((owners, participant) => {
        const username = String(participant && participant.username || '').trim();
        if (!username) return owners;
        for (const card of participant.cards || []) {
            const cardId = Number(card && card.cardId);
            if (Number.isInteger(cardId)) owners[cardId] = username;
        }
        return owners;
    }, {});
    const timerEndTime = normalizeSharedGameTimestamp(state.timerEndTime);
    const timer = state.phase === 'booking' && timerEndTime !== null
        ? Math.max(0, Math.ceil((timerEndTime - Date.now()) / 1000))
        : 0;
    return {
        ...publicState,
        bookedCardOwners,
        gameType,
        roomId: Number(roomId),
        timerStartTime: normalizeSharedGameTimestamp(state.timerStartTime),
        timerEndTime,
        timer,
        serverTime: Date.now()
    };
}

function normalizeSharedGameTimestamp(value) {
    if (value == null || value === '') return null;
    const numericValue = Number(value);
    if (Number.isFinite(numericValue) && numericValue > 0) return numericValue;
    if (typeof value === 'string') {
        const parsedValue = Date.parse(value);
        if (Number.isFinite(parsedValue)) return parsedValue;
    }
    return null;
}

function broadcastRoomState(gameType, roomId) {
    const state = getRoomPayload(gameType, roomId);
    if (!state) return;
    io.to(sharedGameTypeRoom(gameType)).emit('game_state_update', { gameType, roomId: Number(roomId), state });
}

async function restoreRoomStates() {
    let result;
    try {
        await ensureSharedGameRoomTables();
        result = await db.query('SELECT game_type, room_id, state_json, updated_at FROM shared_game_room_states');
    } catch (error) {
        console.error('[ROOM STATE] Could not load saved room states:', error.message);
        throw error;
    }
    for (const row of result.rows) {
        if (!roomStates[row.game_type]) continue;
        try {
            const restored = JSON.parse(row.state_json);
            if (!restored || typeof restored !== 'object') continue;
            const previous = roomStates[row.game_type][row.room_id] || {};
            roomStates[row.game_type][row.room_id] = {
                ...previous,
                ...restored,
                phase: String(restored.phase || previous.phase || 'booking').toLowerCase(),
                timer: 0,
                timerStartTime: normalizeSharedGameTimestamp(restored.timerStartTime),
                timerEndTime: normalizeSharedGameTimestamp(restored.timerEndTime),
                roundCycleStartedAt: normalizeSharedGameTimestamp(restored.roundCycleStartedAt) ||
                    normalizeSharedGameTimestamp(row.updated_at) || Date.now(),
                bookedCards: Array.isArray(restored.bookedCards) ? restored.bookedCards : [],
                playerNames: Array.isArray(restored.playerNames) ? restored.playerNames : [],
                participants: restored.participants && typeof restored.participants === 'object' ? restored.participants : {},
                calledNumbers: Array.isArray(restored.calledNumbers) ? restored.calledNumbers : [],
                results: restored.results && typeof restored.results === 'object' ? restored.results : {}
            };
        } catch (error) {
            console.error(`[ROOM STATE] Could not restore ${row.game_type} room ${row.room_id}:`, error.message);
        }
    }
}

const sharedGameBallTimers = {};
const sharedGameSpinTimers = {};

function sharedGameRoomName(gameType, roomId) {
    return `shared-game:${gameType}:${roomId}`;
}

function sharedGameTypeRoom(gameType) {
    return `shared-game-type:${gameType}`;
}

const tentativeCardSelections = new Map();

function getTentativeCardSelectionState(gameType, roomId) {
    const roomKey = `${gameType}:${roomId}`;
    const selections = tentativeCardSelections.get(roomKey);
    const cardOwners = {};
    if (selections) {
        for (const selection of selections.values()) {
            for (const cardNumber of selection.cardNumbers) {
                cardOwners[cardNumber] = selection.playerName;
            }
        }
    }
    return { roomKey, cardOwners, cardNumbers: Object.keys(cardOwners).map(Number) };
}

function broadcastTentativeCardSelection(gameType, roomId, playerId, exceptSocketId) {
    const { cardNumbers, cardOwners } = getTentativeCardSelectionState(gameType, roomId);
    io.to(sharedGameRoomName(gameType, roomId))
        .except(exceptSocketId)
        .emit('card_selected_by_other', { gameType, roomId, playerId, cardNumbers, cardOwners });
}

function clearTentativeCardSelection(gameType, roomId, socketId) {
    const { roomKey } = getTentativeCardSelectionState(gameType, roomId);
    const selections = tentativeCardSelections.get(roomKey);
    if (!selections || !selections.delete(socketId)) return;
    if (selections.size === 0) tentativeCardSelections.delete(roomKey);
    broadcastTentativeCardSelection(gameType, roomId, socketId, socketId);
}

io.on('connection', (socket) => {
    socket.on('card_selected', (data) => {
        const gameType = data && data.gameType;
        const roomId = Number(data && data.roomId);
        if (!['bingo', 'speedBingo'].includes(gameType)
            || !Number.isInteger(roomId)
            || !roomStates[gameType]
            || !roomStates[gameType][roomId]) {
            return;
        }

        const cardNumbers = Array.isArray(data.cardNumbers)
            ? [...new Set(data.cardNumbers.map(Number).filter(cardNumber =>
                Number.isInteger(cardNumber) && cardNumber >= 1 && cardNumber <= 600
            ))].slice(0, 1)
            : [];
        const { roomKey } = getTentativeCardSelectionState(gameType, roomId);
        let selections = tentativeCardSelections.get(roomKey);
        if (cardNumbers.length === 0) {
            if (selections) {
                selections.delete(socket.id);
                if (selections.size === 0) tentativeCardSelections.delete(roomKey);
            }
        } else {
            if (!selections) {
                selections = new Map();
                tentativeCardSelections.set(roomKey, selections);
            }
            const playerName = typeof data.playerName === 'string'
                ? data.playerName.trim().replace(/\s+/g, ' ').slice(0, 30)
                : '';
            selections.set(socket.id, {
                cardNumbers,
                playerName: playerName || 'Player'
            });
        }

        broadcastTentativeCardSelection(gameType, roomId, socket.id, socket.id);
    });

    socket.on('get_room_state', (data) => {
        const gameType = data && data.gameType;
        const roomId = Number(data && data.roomId);
        if (!['bingo', 'speedBingo'].includes(gameType)
            || !Number.isInteger(roomId)
            || !roomStates[gameType]
            || !roomStates[gameType][roomId]) {
            return;
        }

        const { cardNumbers, cardOwners } = getTentativeCardSelectionState(gameType, roomId);
        socket.emit('card_selected_by_other', {
            gameType,
            roomId,
            playerId: 'room-state',
            cardNumbers,
            cardOwners
        });
    });

    socket.on('disconnect', () => {
        for (const [roomKey, selections] of tentativeCardSelections) {
            if (!selections.delete(socket.id)) continue;
            if (selections.size === 0) {
                tentativeCardSelections.delete(roomKey);
                continue;
            }
            const [gameType, rawRoomId] = roomKey.split(':');
            broadcastTentativeCardSelection(gameType, Number(rawRoomId), socket.id, socket.id);
        }
    });
});

function validSharedGameCard(card) {
    if (!card || !Number.isInteger(Number(card.cardId)) || Number(card.cardId) < 1 || Number(card.cardId) > 600) return false;
    const columns = card.columnNumbers;
    if (!Array.isArray(columns) || columns.length !== 5) return false;
    const validRanges = columns.every((numbers, columnIndex) => {
        if (!Array.isArray(numbers) || numbers.length !== 5) return false;
        const min = columnIndex * 15 + 1;
        return numbers.every(number => Number.isInteger(number) && number >= min && number <= min + 14)
            && new Set(numbers).size === 5;
    });
    if (!validRanges) return false;

    let seed = Number(card.cardId) * 1234567 + 891011;
    const expected = [];
    for (let column = 0; column < 5; column++) {
        const min = column * 15 + 1;
        const used = new Set();
        const numbers = [];
        while (numbers.length < 5) {
            seed = (seed * 1664525 + 1013904223) % 4294967296;
            const number = min + (seed % 15);
            if (!used.has(number)) {
                used.add(number);
                numbers.push(number);
            }
        }
        expected.push(numbers);
    }
    return JSON.stringify(columns.map(column => column.map(Number))) === JSON.stringify(expected);
}

function verifySharedGamePlayer(token, callback) {
    authToken.verify(token, async (claims, error) => {
        if (error || !claims || claims.scope !== 'app' || !Number.isInteger(Number(claims.uid))) {
            callback(null, error || 'Sign in to play.');
            return;
        }
        try {
            const user = await dbGetWithRetry('SELECT id, username, status FROM users WHERE id = ?', [Number(claims.uid)]);
            if (!user || user.status !== 'active') {
                callback(null, 'Your account is not available for this game.');
                return;
            }
            callback({ id: Number(user.id), username: user.username }, null);
        } catch (lookupError) {
            console.error('[SHARED GAME] Account lookup failed:', lookupError.message);
            callback(null, 'Could not verify your account. Please try again.');
        }
    });
}

const sharedGameStakes = {
    bingo: { 1: 10, 2: 20, 3: 50, 4: 100, 5: 200, 6: 500, 7: 1000, 8: 1500, 9: 2000 },
    speedBingo: { 1: 15, 2: 30, 3: 75, 4: 150, 5: 300, 6: 750, 7: 1500, 8: 2250, 9: 3000 },
    spinwin: { 1: 10, 2: 20, 3: 50, 4: 100, 5: 200, 6: 500, 7: 1000, 8: 1500, 9: 2000 }
};
const MAX_SPINWIN_ROOM_CARDS = 108;

const sharedGameRTPKeys = {
    bingo: 'bingo',
    speedBingo: 'speed-bingo',
    spinwin: 'spin-win'
};

async function bookSharedGameCards(user, room, gameType, roomId, stake, cardNumbers, cardData) {
    const totalStakes = stake * cardNumbers.length;
    const normalizedCardNumbers = cardNumbers.map(Number);
    const userId = String(user.id);

    return dbTransaction(async transaction => {
        const account = await transaction.get(
            'SELECT id FROM users WHERE id = $1::bigint AND status = $2::text FOR UPDATE',
            [user.id, 'active']
        );
        if (!account) throw new Error('GAME_ACCOUNT_UNAVAILABLE');

        const wallet = await chargeGameStake(transaction, user.id, totalStakes);
        const oldBalance = wallet.balanceBefore;
        const chargedBalance = wallet.balance;

        await transaction.run(
            `INSERT INTO fund_operations (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
             VALUES ($1::bigint, 'GAME_STAKE', $2, $3, 'system', $4, $5, CURRENT_TIMESTAMP)`,
            [user.id, -totalStakes, `${gameType} Room ${roomId} card booking`, oldBalance, chargedBalance]
        );

        const rtpKey = sharedGameRTPKeys[gameType];
        const rtpSetting = rtpKey
            ? await transaction.get('SELECT rtp FROM game_rtp_settings WHERE game_name = $1::text', [rtpKey])
            : null;
        const payoutRate = rtpKey ? Number(rtpSetting ? rtpSetting.rtp : 77) : 80;
        if (!Number.isFinite(payoutRate) || payoutRate < 0 || payoutRate > 100 ||
            (rtpKey && payoutRate > 99)) {
            throw new Error('GAME_RTP_CONFIGURATION_INVALID');
        }
        const prizeContribution = Math.floor(totalStakes * payoutRate / 100);
        const participant = {
            userId: user.id,
            username: user.username,
            cards: cardData.map(card => ({
                cardId: Number(card.cardId),
                columnNumbers: card.columnNumbers.map(column => column.map(Number))
            })),
            stakeAmount: totalStakes,
            platformProfit: sharedGamePlatformProfit(totalStakes, payoutRate),
            rtp: payoutRate
        };
        const participants = { ...(room.participants || {}), [userId]: participant };
        const nextRoom = {
            ...room,
            participants,
            bookedCards: [...(room.bookedCards || []), ...normalizedCardNumbers],
            players: Object.keys(participants).length,
            playerNames: Object.values(participants).map(player => player.username),
            prizePool: (Number(room.prizePool) || 0) + prizeContribution,
            status: 'LIVE',
            bookingInProgress: false
        };
        await persistSharedRoomState(transaction, gameType, roomId, nextRoom);
        return { balance: chargedBalance, roomState: nextRoom, totalStakes, normalizedCardNumbers };
    });
}

function hasSharedGameWinningLine(columns, calledNumbers) {
    const called = new Set(calledNumbers);
    const lineIsComplete = numbers => numbers.every(number => number == null || called.has(number));
    const lines = [];
    for (let row = 0; row < 5; row++) {
        lines.push(columns.map((column, index) => row === 2 && index === 2 ? null : column[row]));
    }
    for (let column = 0; column < 5; column++) {
        lines.push(columns[column].map((number, row) => row === 2 && column === 2 ? null : number));
    }
    lines.push(columns.map((column, index) => index === 2 ? null : column[index]));
    lines.push(columns.map((column, index) => index === 2 ? null : column[4 - index]));
    return lines.some(lineIsComplete);
}

function resetSharedGameRoundCycleIfExpired(room, now) {
    const cycleStartedAt = Number(room.roundCycleStartedAt) || now;
    const cycleDuration = sharedGameRoundResetPeriodDays * 24 * 60 * 60 * 1000;
    if (now - cycleStartedAt < cycleDuration) return false;

    room.roundNumber = 1;
    room.roundCycleStartedAt = now;
    return true;
}

function scheduleSharedGameRoundReset(gameType, roomId, delay = 8000) {
    const room = roomStates[gameType] && roomStates[gameType][roomId];
    if (!room) return;
    if (room.resetTimer) clearTimeout(room.resetTimer);
    room.resetTimer = setTimeout(() => {
        const now = Date.now();
        if (!resetSharedGameRoundCycleIfExpired(room, now)) {
            room.roundNumber = (Number(room.roundNumber) || 1) + 1;
        }
        room.players = 0;
        room.playerNames = [];
        room.bookedCards = [];
        room.prizePool = 0;
        room.participants = {};
        room.calledNumbers = [];
        room.numberPool = [];
        room.winningNumber = null;
        room.winnerUserId = null;
        room.spinFinishesAt = null;
        room.results = {};
        room.phase = 'booking';
        const waitsForPlayers = ['bingo', 'speedBingo', 'spinwin'].includes(gameType);
        room.status = waitsForPlayers ? 'WAITING' : 'LIVE';
        room.timerStartTime = waitsForPlayers ? null : now;
        room.timerEndTime = waitsForPlayers ? null : now + (Number(room.duration) || 60) * 1000;
        room.timer = waitsForPlayers ? 0 : (Number(room.duration) || 60);
        room.resetTimer = null;
        saveSharedRoomState(gameType, roomId);
        io.to(sharedGameTypeRoom(gameType)).emit('round_reset', { gameType, roomId: Number(roomId), state: getRoomPayload(gameType, roomId) });
        startRoomTimer(gameType, roomId, room.duration || 60);
    }, delay);
    room.resetTimer.unref?.();
}

async function finishSharedGame(gameType, roomId, winnerId, reason) {
    const room = roomStates[gameType] && roomStates[gameType][roomId];
    if (!room || room.phase !== 'playing' || room.settling) return false;
    room.settling = true;
    if (sharedGameBallTimers[gameType] && sharedGameBallTimers[gameType][roomId]) {
        clearInterval(sharedGameBallTimers[gameType][roomId]);
        sharedGameBallTimers[gameType][roomId] = null;
    }
    if (sharedGameSpinTimers[gameType] && sharedGameSpinTimers[gameType][roomId]) {
        clearTimeout(sharedGameSpinTimers[gameType][roomId]);
        sharedGameSpinTimers[gameType][roomId] = null;
    }

    try {
        await familyEarnAPI.tablesReady;
        await ensureLeaderboardHistory();
        const finishedAt = Date.now();
        const outcome = await dbTransaction(async transaction => {
            let winnerBalance = null;
            const results = {};
            const prize = winnerId == null
                ? 0
                : Math.max(0, Math.round((Number(room.prizePool) || 0) * 100) / 100);

            if (winnerId != null) {
                const winnerAccount = await transaction.get(
                    'SELECT balance FROM users WHERE id = $1::bigint AND status = $2::text',
                    [Number(winnerId), 'active']
                );
                if (!winnerAccount) throw new Error('GAME_WINNER_ACCOUNT_UNAVAILABLE');

                const oldBalance = Math.round((Number(winnerAccount.balance) || 0) * 100) / 100;
                winnerBalance = Math.round((oldBalance + prize) * 100) / 100;
                const update = await transaction.run(
                    'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint',
                    [winnerBalance, Number(winnerId)]
                );
                if (update.changes !== 1) throw new Error('GAME_WINNER_CREDIT_FAILED');

                await transaction.run(
                    `INSERT INTO fund_operations (user_id, operation, amount, reason, admin_username, old_balance, new_balance, created_at)
                     VALUES ($1::bigint, 'GAME_WIN', $2, $3, 'system', $4, $5, CURRENT_TIMESTAMP)`,
                    [Number(winnerId), prize, `${gameType} Room ${roomId} round ${room.roundNumber} prize`, oldBalance, winnerBalance]
                );
            }

            for (const userId of Object.keys(room.participants || {})) {
                const won = winnerId != null && Number(userId) === Number(winnerId);
                const participant = room.participants[userId];
                const stakeAmount = Number(sharedGameStakes[gameType] && sharedGameStakes[gameType][roomId]);
                results[userId] = {
                    won,
                    draw: winnerId == null,
                    reason,
                    finishedAt,
                    ...(won ? { balance: winnerBalance, prize } : {})
                };

                if (Number.isInteger(stakeAmount) && stakeAmount > 0) {
                    const settledStake = Number(participant.stakeAmount) ||
                        stakeAmount * (Array.isArray(participant.cards) ? participant.cards.length : 0);
                    if (settledStake > 0) {
                        const rtpKey = sharedGameRTPKeys[gameType];
                        const rtpRow = await transaction.get('SELECT rtp FROM game_rtp_settings WHERE game_name = $1::text', [rtpKey]);
                        const configuredRtp = Number(participant.rtp);
                        const rtp = Number.isFinite(configuredRtp)
                            ? configuredRtp
                            : Number(rtpRow ? rtpRow.rtp : 77);
                        const platformProfit = Number.isFinite(Number(participant.platformProfit))
                            ? Number(participant.platformProfit)
                            : sharedGamePlatformProfit(settledStake, rtp);
                        const settlementKey = `shared:${gameType}:${roomId}:${room.roundNumber}:${userId}`;
                        const existingSettlement = await transaction.get(`SELECT bet_id
                            FROM family_earn_bet_platform_profit WHERE settlement_key = $1::text`, [settlementKey]);
                        if (!existingSettlement) {
                            const gameName = gameType === 'speedBingo'
                                ? 'Speed Bingo'
                                : gameType === 'spinwin' ? 'Spin & Win' : 'Bingo';
                            const settledBet = await transaction.run(`INSERT INTO bets
                                (user_id, username, game_type, game_name, stake_amount, win_amount, actual_win,
                                 status, created_at, updated_at)
                                VALUES ($1::bigint, $2::text, $3::text, $4::text, $5, $6, $7, $8::text,
                                    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                                RETURNING id`, [
                                Number(userId),
                                participant.username || '',
                                rtpKey,
                                gameName,
                                settledStake,
                                won ? prize : 0,
                                won ? prize : 0,
                                won ? 'won' : 'lost'
                            ]);
                            await transaction.run(`INSERT INTO family_earn_bet_platform_profit
                                (bet_id, platform_profit, rtp, settlement_key) VALUES ($1::bigint, $2, $3, $4::text)`, [
                                Number(settledBet.id),
                                platformProfit,
                                rtp,
                                settlementKey
                            ]);
                        }
                    }
                }

                if (Number.isInteger(stakeAmount) && stakeAmount > 0) {
                    const sourceKey = `shared:${gameType}:${roomId}:${room.roundNumber}:${userId}`;
                    const historyInsert = await transaction.run(`INSERT INTO leaderboard_game_history
                        (source_key, user_id, username, stake_amount, game_type, room_id, round_number, player_count, won, prize_amount, played_at)
                        VALUES ($1::text, $2::bigint, $3::text, $4::integer, $5::text, $6::text, $7::integer,
                            $8::integer, $9::integer, $10::numeric, TO_TIMESTAMP($11::double precision))
                        ON CONFLICT DO NOTHING`, [
                        sourceKey,
                        Number(userId),
                        participant.username,
                        stakeAmount,
                        gameType,
                        String(roomId),
                        Number(room.roundNumber) || 0,
                        Object.keys(room.participants || {}).length,
                        won ? 1 : 0,
                        won ? prize : 0,
                        Math.floor(finishedAt / 1000)
                    ]);

                    if (historyInsert.changes) {
                        const totals = await transaction.get(`SELECT COUNT(*) AS games,
                                SUM(won) AS wins,
                                ROUND(100.0 * SUM(won) / COUNT(*), 2) AS win_rate,
                                SUM(prize_amount) AS prize_amount,
                                MAX(played_at) AS last_played
                            FROM leaderboard_game_history WHERE user_id = $1::bigint AND stake_amount = $2::integer`,
                        [Number(userId), stakeAmount]);
                        const existing = await transaction.get(
                            'SELECT id FROM leaderboard_players WHERE user_id = $1::bigint AND stake_amount = $2::integer',
                            [Number(userId), stakeAmount]
                        );
                        const values = [
                            participant.username,
                            Number(totals.wins) || 0,
                            Number(totals.games) || 0,
                            Number(totals.win_rate) || 0,
                            Number(totals.prize_amount) || 0,
                            totals.last_played
                        ];
                        if (existing) {
                            await transaction.run(`UPDATE leaderboard_players
                                SET username = $1::text, wins = $2::integer, games = $3::integer,
                                    win_rate = $4::numeric, prize_amount = $5::numeric,
                                    status = 'active', last_played = $6::timestamptz,
                                    updated_at = CURRENT_TIMESTAMP
                                WHERE id = $7::bigint`, [...values, existing.id]);
                        } else {
                            await transaction.run(`INSERT INTO leaderboard_players
                                (user_id, username, stake_amount, wins, games, win_rate, prize_amount, status, last_played)
                                VALUES ($1::bigint, $2::text, $3::integer, $4::integer, $5::integer,
                                    $6::numeric, $7::numeric, 'active', $8::timestamptz)`, [
                                Number(userId), participant.username, stakeAmount,
                                values[1], values[2], values[3], values[4], values[5]
                            ]);
                        }
                    }
                }
            }

            const nextRoom = {
                ...room,
                phase: 'result',
                status: 'FINISHED',
                finishedAt,
                settling: false,
                results
            };
            await persistSharedRoomState(transaction, gameType, roomId, nextRoom);
            return { nextRoom, winnerBalance };
        });

        Object.assign(room, outcome.nextRoom);
        const completedParticipantIds = Object.keys(outcome.nextRoom.participants || {}).map(Number);
        setImmediate(() => {
            familyEarnAPI.processFamilyEarnForChildren(completedParticipantIds).catch(error => {
                console.error('[Family Earn] Could not process a completed shared-game round:', error.message);
            });
        });
        for (const userId of Object.keys(room.participants || {})) {
            const playerResult = room.results[userId];
            io.to(`shared-game-user:${userId}`).emit('room_game_result', {
                gameType,
                roomId: Number(roomId),
                roundNumber: room.roundNumber,
                won: playerResult.won,
                draw: playerResult.draw,
                reason,
                winner: winnerId == null ? null : room.participants[String(winnerId)]?.username,
                prizePool: room.prizePool,
                ...(Number.isInteger(room.winningNumber) ? { winningNumber: room.winningNumber } : {}),
                ...(playerResult.won ? { balance: outcome.winnerBalance, prize: playerResult.prize } : {})
            });
        }
        broadcastRoomState(gameType, roomId);
        scheduleSharedGameRoundReset(gameType, roomId);
        return true;
    } catch (error) {
        room.settling = false;
        console.error(`[SHARED GAME] Could not settle ${gameType} Room ${roomId}:`, error.message);
        const errorRoom = winnerId == null ? sharedGameRoomName(gameType, roomId) : `shared-game-user:${winnerId}`;
        io.to(errorRoom).emit('room_game_error', {
            gameType,
            roomId: Number(roomId),
            message: 'Round settlement failed. The game is resuming; please try again.'
        });
        startAuthoritativeRoomGame(gameType, roomId, true);
        return false;
    }
}

function startAuthoritativeRoomGame(gameType, roomId, resume = false) {
    const room = roomStates[gameType] && roomStates[gameType][roomId];
    if (!room || room.phase === 'result' || room.settling || !room.players || !Object.keys(room.participants || {}).length) return;
    room.phase = 'playing';
    room.status = 'PLAYING';
    room.timer = 0;
    room.timerEndTime = null;
    if (resume && Array.isArray(room.numberPool) && !room.numberPool.length && room.calledNumbers.length >= 75) {
        finishSharedGame(gameType, roomId, null, 'All balls were called without a valid BINGO claim.');
        return;
    }
    if (!resume || !Array.isArray(room.numberPool)) {
        const balls = Array.from({ length: 75 }, (_, index) => index + 1);
        for (let i = balls.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [balls[i], balls[j]] = [balls[j], balls[i]];
        }
        room.numberPool = balls;
        room.calledNumbers = [];
    }
    saveSharedRoomState(gameType, roomId);
    io.to(sharedGameRoomName(gameType, roomId)).emit('room_game_started', {
        gameType, roomId: Number(roomId), roundNumber: room.roundNumber,
        calledNumbers: room.calledNumbers, serverTime: Date.now()
    });
    broadcastRoomState(gameType, roomId);

    if (gameType === 'spinwin') {
        const participants = room.participants || {};
        if (!Number.isInteger(room.winningNumber)) {
            const bookedCards = [...new Set((room.bookedCards || []).map(Number))];
            const candidates = [0, ...bookedCards];
            room.winningNumber = candidates[crypto.randomInt(candidates.length)];
            room.winnerUserId = Object.keys(participants).find(userId =>
                participants[userId].cards.some(card => Number(card.cardId) === room.winningNumber)
            ) || null;
            room.spinFinishesAt = Date.now() + 9000;
            saveSharedRoomState(gameType, roomId);
        }

        io.to(sharedGameRoomName(gameType, roomId)).emit('room_game_spin_started', {
            gameType,
            roomId: Number(roomId),
            roundNumber: room.roundNumber,
            winningNumber: room.winningNumber,
            finishesAt: room.spinFinishesAt,
            serverTime: Date.now()
        });
        sharedGameSpinTimers[gameType] = sharedGameSpinTimers[gameType] || {};
        if (sharedGameSpinTimers[gameType][roomId]) clearTimeout(sharedGameSpinTimers[gameType][roomId]);
        const spinDelay = Math.max(0, Number(room.spinFinishesAt) - Date.now());
        sharedGameSpinTimers[gameType][roomId] = setTimeout(() => {
            sharedGameSpinTimers[gameType][roomId] = null;
            const winnerId = room.winnerUserId == null ? null : Number(room.winnerUserId);
            finishSharedGame(gameType, roomId, winnerId, winnerId == null ? 'spin_no_winner' : 'spin_winner');
        }, spinDelay);
        sharedGameSpinTimers[gameType][roomId].unref?.();
        return;
    }

    sharedGameBallTimers[gameType] = sharedGameBallTimers[gameType] || {};
    if (sharedGameBallTimers[gameType][roomId]) clearInterval(sharedGameBallTimers[gameType][roomId]);
    const interval = gameType === 'speedBingo' ? 300 : 1000;
    sharedGameBallTimers[gameType][roomId] = setInterval(() => {
        if (room.phase !== 'playing') {
            clearInterval(sharedGameBallTimers[gameType][roomId]);
            sharedGameBallTimers[gameType][roomId] = null;
            return;
        }
        const number = room.numberPool.shift();
        if (!Number.isInteger(number)) {
            finishSharedGame(gameType, roomId, null, 'All balls were called without a valid BINGO claim.');
            return;
        }
        room.calledNumbers.push(number);
        saveSharedRoomState(gameType, roomId);
        io.to(sharedGameRoomName(gameType, roomId)).emit('room_game_ball', {
            gameType, roomId: Number(roomId), roundNumber: room.roundNumber,
            number, calledNumbers: room.calledNumbers, serverTime: Date.now()
        });
    }, interval);
}

// Initialize room states with default values
function ensureSharedBookingRoomState(gameType, roomId) {
    if (!['bingo', 'speedBingo', 'spinwin'].includes(gameType)
        || !Number.isInteger(roomId) || roomId < 1 || roomId > 9) {
        return null;
    }

    if (!roomStates[gameType][roomId]) {
        const now = Date.now();
        roomStates[gameType][roomId] = {
            timer: 0,
            status: 'WAITING',
            players: 0,
            playerNames: [],
            bookedCards: [],
            prizePool: 0,
            roundNumber: 1,
            roundCycleStartedAt: now,
            timerStartTime: null,
            timerEndTime: null,
            phase: 'booking',
            participants: {},
            calledNumbers: [],
            results: {}
        };
        console.warn(`[SHARED GAME] Initialized missing ${gameType} Room ${roomId} state.`);
    }

    return roomStates[gameType][roomId];
}

function initializeRoomStates() {
    // Spin Win rooms (1-9)
    for (let i = 1; i <= 9; i++) {
        roomStates.spinwin[i] = {
            timer: 0,
            status: 'WAITING',
            players: 0,
            playerNames: [], // Track player names
            bookedCards: [],
            prizePool: 0,
            roundNumber: 1,
            roundCycleStartedAt: Date.now(),
            timerStartTime: null,
            timerEndTime: null,
            phase: 'booking',
            participants: {},
            calledNumbers: [],
            results: {}
        };
        
        roomStates.bingo[i] = {
            timer: 0,
            status: 'WAITING',
            players: 0,
            playerNames: [], // Track player names
            bookedCards: [],
            prizePool: 0,
            roundNumber: 1,
            roundCycleStartedAt: Date.now(),
            timerStartTime: null,
            timerEndTime: null,
            phase: 'booking',
            participants: {},
            calledNumbers: [],
            results: {}
        };
        
        roomStates.speedBingo[i] = {
            timer: 0,
            status: 'WAITING',
            players: 0,
            playerNames: [], // Track player names
            bookedCards: [],
            prizePool: 0,
            roundNumber: 1,
            roundCycleStartedAt: Date.now(),
            timerStartTime: null,
            timerEndTime: null,
            phase: 'booking',
            participants: {},
            calledNumbers: [],
            results: {}
        };
        
        roomStates.keshkesh[i] = {
            timer: 60,
            status: 'LIVE',
            players: 0,
            playerNames: [], // Track player names
            bookedCards: [],
            prizePool: 0,
            roundNumber: 1,
            timerStartTime: Date.now(),
            timerEndTime: Date.now() + 60000,
            phase: 'booking',
            participants: {},
            calledNumbers: [],
            results: {}
        };
    }
    
    // Level Bingo rooms (levels 1-10)
    for (let i = 1; i <= 10; i++) {
        roomStates.levelBingo[i] = {
            timer: 60,
            status: 'LIVE',
            players: 0,
            playerNames: [],
            bookedCards: [],
            prizePool: 0,
            roundNumber: 1,
            timerStartTime: Date.now(),
            timerEndTime: Date.now() + 60000
        };
    }
    
    console.log('✅ Room states initialized for all games');
}

// Initialize room states on server start
initializeRoomStates();

// Start timer for a room with real-time status broadcasting
function startRoomTimer(gameType, roomId, duration = 60) {
    const timerKey = `${gameType}-${roomId}`;
    if (roomTimers[gameType][roomId]) clearInterval(roomTimers[gameType][roomId]);

    const room = roomStates[gameType][roomId];
    if (!room) return;
    room.duration = duration;
    room.timerStartTime = normalizeSharedGameTimestamp(room.timerStartTime);
    room.timerEndTime = normalizeSharedGameTimestamp(room.timerEndTime);
    if (room.phase === 'playing') {
        startAuthoritativeRoomGame(gameType, roomId, true);
        return;
    }
    if (room.phase === 'result') {
        scheduleSharedGameRoundReset(gameType, roomId, Math.max(0, 8000 - (Date.now() - (room.finishedAt || Date.now()))));
        return;
    }
    if (['bingo', 'speedBingo', 'spinwin'].includes(gameType)
        && room.phase === 'booking' && !(room.players > 0) && !Object.keys(room.participants || {}).length) {
        room.status = 'WAITING';
        room.timer = 0;
        room.timerStartTime = null;
        room.timerEndTime = null;
        roomTimers[gameType][roomId] = null;
        saveSharedRoomState(gameType, roomId);
        io.to(sharedGameTypeRoom(gameType)).emit('timer_update', {
            gameType,
            serverTime: Date.now(),
            rooms: { [roomId]: getRoomPayload(gameType, roomId) }
        });
        return;
    }
    if (!room.timerEndTime || room.phase !== 'booking') {
        room.phase = 'booking';
        room.timerStartTime = Date.now();
        room.timerEndTime = Date.now() + duration * 1000;
    }
    if (room.timerEndTime <= Date.now()) {
        if (room.players > 0 && Object.keys(room.participants || {}).length > 0) {
            startAuthoritativeRoomGame(gameType, roomId);
            return;
        }
        resetSharedGameRoundCycleIfExpired(room, Date.now());
        room.timerStartTime = Date.now();
        room.timerEndTime = Date.now() + duration * 1000;
    }
    saveSharedRoomState(gameType, roomId);

    roomTimers[gameType][roomId] = setInterval(() => {
        const timeLeft = Math.max(0, Math.ceil((room.timerEndTime - Date.now()) / 1000));
        room.timer = timeLeft;
        room.status = room.phase === 'playing' ? 'PLAYING' : 'LIVE';
        const payload = getRoomPayload(gameType, roomId);
        io.to(sharedGameTypeRoom(gameType)).emit('timer_update', { gameType, serverTime: Date.now(), rooms: { [roomId]: payload } });
        io.to(timerKey).emit('timerUpdate', { roomId: Number(roomId), timeLeft, status: room.status, players: room.players, prizePool: room.prizePool, timerEndTime: room.timerEndTime, serverTime: Date.now() });

        if (timeLeft <= 0) {
            if (room.bookingInProgress) return;
            clearInterval(roomTimers[gameType][roomId]);
            roomTimers[gameType][roomId] = null;
            if (room.phase === 'booking' && room.players > 0 && Object.keys(room.participants || {}).length > 0) {
                startAuthoritativeRoomGame(gameType, roomId);
            } else if (room.phase === 'booking') {
                resetSharedGameRoundCycleIfExpired(room, Date.now());
                room.timerStartTime = Date.now();
                room.timerEndTime = Date.now() + duration * 1000;
                room.timer = duration;
                saveSharedRoomState(gameType, roomId);
                startRoomTimer(gameType, roomId, duration);
            }
        }
    }, 500);
    console.log(`⏱️ Timer started for ${gameType} Room ${roomId} - ${duration} seconds`);
}

// Handle client requests for game state
io.on('connection', (socket) => {
    console.log('👤 New client connected:', socket.id);
    
    // Send initial state when client requests it
    socket.on('request_game_state', async (request) => {
        if (!await ensureSharedGameRoomStartupReady()) {
            socket.emit('error', { code: 'ROOM_STATE_UNAVAILABLE', message: 'Game room state is temporarily unavailable.' });
            return;
        }
        console.log('📡 Client requested game state');
        
        const publicGameTypes = {};
        for (const gameType of ['bingo', 'speedBingo', 'spinwin', 'levelBingo']) {
            publicGameTypes[gameType] = {};
            for (const roomId of Object.keys(roomStates[gameType])) {
                publicGameTypes[gameType][roomId] = getRoomPayload(gameType, roomId);
            }
        }
        const requestedGame = request && ['bingo', 'speedBingo', 'spinwin', 'levelBingo'].includes(request.gameType)
            ? request.gameType
            : null;
        if (requestedGame) socket.join(sharedGameTypeRoom(requestedGame));
        socket.emit('initial_state', {
            gameTypes: publicGameTypes,
            rooms: requestedGame ? publicGameTypes[requestedGame] : { ...roomStates.bingo, ...roomStates.levelBingo },
            serverTime: Date.now()
        });
    });
    
    // Handle specific room state requests (for select page)
    socket.on('get_room_state', async (data) => {
        if (!await ensureSharedGameRoomStartupReady()) {
            socket.emit('error', { code: 'ROOM_STATE_UNAVAILABLE', message: 'Game room state is temporarily unavailable.' });
            return;
        }
        const roomId = Number(data && data.roomId);
        const gameType = data && data.gameType || 'bingo';
        const roomState = ensureSharedBookingRoomState(gameType, roomId)
            || (roomStates[gameType] && roomStates[gameType][roomId]);
        console.log(`[SHARED GAME] Room state request: gameType=${gameType}, roomId=${roomId}, found=${Boolean(roomState)}, socket=${socket.id}`);
        if (roomState) {
            socket.join(sharedGameRoomName(gameType, roomId));
            socket.join(sharedGameTypeRoom(gameType));
            
            // Send room state to requesting client
            socket.emit('room_state_update', {
                gameType,
                roomId,
                bookedCards: roomState.bookedCards,
                bookedCardOwners: getRoomPayload(gameType, roomId).bookedCardOwners,
                players: roomState.players,
                playerNames: roomState.playerNames || [],
                prizePool: roomState.prizePool,
                status: roomState.status,
                timer: getRoomPayload(gameType, roomId).timer,
                timerEndTime: normalizeSharedGameTimestamp(roomState.timerEndTime),
                roundNumber: roomState.roundNumber,
                phase: roomState.phase,
                calledNumbers: roomState.calledNumbers || [],
                serverTime: Date.now()
            });
            
            console.log(`✅ Sent state for ${gameType} Room ${roomId}: ${roomState.players} players, ${roomState.bookedCards.length} cards, ${roomState.prizePool} ETB`);
        } else {
            console.error(`[SHARED GAME] Room state lookup failed: gameType=${gameType}, roomId=${roomId}, socket=${socket.id}`);
            socket.emit('error', { code: 'ROOM_STATE_UNAVAILABLE', message: 'Game room state is temporarily unavailable.' });
        }
    });
    
    // Handle booking requests
    socket.on('book_card', (data) => {
        const gameType = data && data.gameType;
        if (!['bingo', 'speedBingo', 'spinwin'].includes(gameType)) {
            socket.emit('error', { code: 'INVALID_GAME', message: 'This game room is not available.' });
            return;
        }
        verifySharedGamePlayer(data && data.token, async (user, authError) => {
            if (!await ensureSharedGameRoomStartupReady()) {
                console.error(`[SHARED GAME] Booking rejected before room lookup: gameType=${gameType}, roomId=${data && data.roomId}, socket=${socket.id}, startupReady=false`);
                socket.emit('error', { code: 'ROOM_STATE_UNAVAILABLE', message: 'Game room state is temporarily unavailable.' });
                return;
            }
            if (!socket.connected) return;
            if (authError) {
                socket.emit('error', { code: 'AUTH_REQUIRED', message: authError });
                return;
            }
            const roomId = Number(data.roomId);
            const cardNumbers = data.cardNumbers;
            const cardData = data.cardData;
            const maximumCardsPerBooking = gameType === 'spinwin' ? 36 : 5;
            const room = ensureSharedBookingRoomState(gameType, roomId);
            console.info(
                `[SHARED GAME] Booking lookup: gameType=${gameType}, roomId=${roomId}, ` +
                `roomFound=${Boolean(room)}, phase=${room && room.phase || 'missing'}, ` +
                `userId=${user.id}, socket=${socket.id}`
            );
            if (!room) {
                console.error(`[SHARED GAME] Booking room lookup failed: gameType=${gameType}, roomId=${roomId}, roomExists=false, socket=${socket.id}`);
            }
            if (!room
                || !Array.isArray(cardNumbers) || !cardNumbers.length || cardNumbers.length > maximumCardsPerBooking
                || cardNumbers.some(id => !Number.isInteger(Number(id)) || Number(id) < 1 || Number(id) > 600)
                || new Set(cardNumbers.map(Number)).size !== cardNumbers.length
                || !Array.isArray(cardData) || cardData.length !== cardNumbers.length
                || new Set(cardData.map(card => Number(card && card.cardId))).size !== cardData.length
                || cardNumbers.map(Number).some(id => !cardData.some(card => Number(card && card.cardId) === id))
                || cardData.some(card => !validSharedGameCard(card))) {
                socket.emit('error', { code: 'INVALID_BOOKING', message: 'Invalid room or cartela data.' });
                return;
            }
            const timerEndTime = normalizeSharedGameTimestamp(room.timerEndTime);
            if (room.phase !== 'booking' || (timerEndTime !== null && timerEndTime <= Date.now())) {
                socket.emit('error', { code: 'ROUND_CLOSED', message: 'This round has closed. Join the next round.' });
                return;
            }
            if (gameType === 'spinwin') {
                const bookedCardCount = new Set(room.bookedCards.map(Number)).size;
                const availableRoomCards = Math.max(0, MAX_SPINWIN_ROOM_CARDS - bookedCardCount);
                if (cardNumbers.length > availableRoomCards) {
                    socket.emit('error', {
                        code: 'ROOM_CAPACITY_EXCEEDED',
                        message: availableRoomCards === 0
                            ? `This room is full (${MAX_SPINWIN_ROOM_CARDS}/${MAX_SPINWIN_ROOM_CARDS} cards booked).`
                            : `Only ${availableRoomCards} card${availableRoomCards === 1 ? '' : 's'} remain in this room.`,
                        bookedCards: room.bookedCards,
                        availableRoomCards
                    });
                    return;
                }
            }
            const bookedCardIds = new Set(
                (Array.isArray(room.bookedCards) ? room.bookedCards : [])
                    .map(Number)
                    .filter(Number.isInteger)
            );
            const alreadyBooked = cardNumbers.map(Number).filter(cardId => bookedCardIds.has(cardId));
            if (alreadyBooked.length) {
                socket.emit('error', { code: 'CARDS_TAKEN', message: 'Some cartelas are already booked.', cards: alreadyBooked });
                return;
            }

            if (room.bookingInProgress) {
                socket.emit('error', { code: 'BOOKING_IN_PROGRESS', message: 'Another booking is being processed. Please try again.' });
                return;
            }

            if (room.participants && room.participants[String(user.id)]) {
                socket.emit('error', { code: 'ALREADY_BOOKED', message: 'You already have cards booked in this round.' });
                return;
            }
            const stake = sharedGameStakes[gameType] && sharedGameStakes[gameType][roomId];
            if (!Number.isInteger(stake) || stake <= 0) {
                socket.emit('error', { code: 'INVALID_ROOM', message: 'This room is not available for booking.' });
                return;
            }

            room.bookingInProgress = true;
            let booking;
            try {
                booking = await bookSharedGameCards(user, room, gameType, roomId, stake, cardNumbers, cardData);
            } catch (error) {
                room.bookingInProgress = false;
                const errorCode = error && (error.code || error.errorCode);
                const errorMessage = error && error.message
                    ? String(error.message)
                    : String(error || 'Unknown booking error.');
                console.error(`[SHARED GAME] Could not charge ${gameType} Room ${roomId}:`, {
                    userId: user.id,
                    cardNumbers: cardNumbers.map(Number),
                    code: errorCode,
                    message: errorMessage,
                    detail: error && error.detail,
                    constraint: error && error.constraint,
                    stack: error && error.stack
                });
                if (errorCode === 'INSUFFICIENT_BALANCE'
                    || errorCode === 'GAME_INSUFFICIENT_BALANCE'
                    || errorMessage === 'GAME_INSUFFICIENT_BALANCE') {
                    socket.emit('error', {
                        code: 'INSUFFICIENT_BALANCE',
                        message: errorMessage === 'GAME_INSUFFICIENT_BALANCE'
                            ? 'Your balance is not enough to book these cards.'
                            : errorMessage,
                        errorCode
                    });
                } else {
                    let reason = errorMessage;
                    if (reason === 'GAME_ACCOUNT_UNAVAILABLE') {
                        reason = 'Your account is not available for this booking.';
                    } else if (reason === 'GAME_RTP_CONFIGURATION_INVALID') {
                        reason = 'The game payout configuration is invalid.';
                    }
                    socket.emit('error', {
                        code: 'BOOKING_FAILED',
                        message: `Could not complete the booking: ${reason}`,
                        errorCode,
                        reason: errorMessage
                    });
                }
                return;
            }

            Object.assign(room, booking.roomState);
            clearTentativeCardSelection(gameType, roomId, socket.id);
            startRoomTimer(gameType, roomId, room.duration || 60);
            socket.join(sharedGameRoomName(gameType, roomId));
            socket.join(sharedGameTypeRoom(gameType));
            socket.join(`shared-game-user:${user.id}`);

            const confirmation = {
                gameType, roomId, cardNumbers: booking.normalizedCardNumbers,
                playerId: `user_${user.id}`, playerName: user.username,
                userId: user.id, stake, totalStakes: booking.totalStakes, state: getRoomPayload(gameType, roomId)
            };
            io.to(sharedGameTypeRoom(gameType)).except(socket.id).emit('booking_confirmed', confirmation);
            socket.emit('booking_confirmed', { ...confirmation, balance: booking.balance });
            broadcastRoomState(gameType, roomId);
        });
    });

    socket.on('resume_room_game', (data) => {
        verifySharedGamePlayer(data && data.token, async (user, authError) => {
            if (!await ensureSharedGameRoomStartupReady()) {
                socket.emit('room_game_error', { message: 'Game room state is temporarily unavailable.' });
                return;
            }
            if (!socket.connected) return;
            if (authError) {
                socket.emit('room_game_error', { message: authError });
                return;
            }
            const gameType = data && data.gameType;
            if (!['bingo', 'speedBingo', 'spinwin'].includes(gameType)) {
                socket.emit('room_game_error', { message: 'This game room is not available.' });
                return;
            }
            const roomId = Number(data.roomId);
            const room = roomStates[gameType] && roomStates[gameType][roomId];
            const participant = room && room.participants && room.participants[String(user.id)];
            if (!participant || (data.roundNumber && Number(data.roundNumber) !== Number(room.roundNumber))) {
                socket.emit('room_game_error', { message: 'No active booking was found for this account in that room.' });
                return;
            }
            socket.join(sharedGameRoomName(gameType, roomId));
            socket.join(sharedGameTypeRoom(gameType));
            socket.join(`shared-game-user:${user.id}`);
            socket.emit('room_game_state', {
                gameType, roomId, roundNumber: room.roundNumber,
                phase: room.phase, timerEndTime: normalizeSharedGameTimestamp(room.timerEndTime),
                calledNumbers: room.calledNumbers || [],
                winningNumber: Number.isInteger(room.winningNumber) ? room.winningNumber : null,
                spinFinishesAt: room.spinFinishesAt || null,
                cards: participant.cards,
                result: room.results && room.results[String(user.id)] || null,
                prizePool: room.prizePool, serverTime: Date.now()
            });
        });
    });

    socket.on('claim_room_bingo', (data) => {
        verifySharedGamePlayer(data && data.token, async (user, authError) => {
            if (!await ensureSharedGameRoomStartupReady()) {
                socket.emit('room_game_claim_result', { won: false, message: 'Game room state is temporarily unavailable.' });
                return;
            }
            if (!socket.connected) return;
            if (authError) {
                socket.emit('room_game_claim_result', { won: false, message: authError });
                return;
            }
            const gameType = data && data.gameType;
            if (!['bingo', 'speedBingo', 'spinwin'].includes(gameType)) {
                socket.emit('room_game_claim_result', { won: false, message: 'This game room is not available.' });
                return;
            }
            if (gameType === 'spinwin') {
                socket.emit('room_game_claim_result', { won: false, message: 'Spin & Win results are determined by the server.' });
                return;
            }
            const roomId = Number(data.roomId);
            const room = roomStates[gameType] && roomStates[gameType][roomId];
            const participant = room && room.participants && room.participants[String(user.id)];
            if (!room || room.phase !== 'playing' || room.settling || !participant
                || (data.roundNumber != null && Number(data.roundNumber) !== Number(room.roundNumber))) {
                socket.emit('room_game_claim_result', { won: false, message: 'There is no active game to claim.' });
                return;
            }
            socket.join(`shared-game-user:${user.id}`);
            const claimedCard = participant.cards.find(card => Number(card.cardId) === Number(data.cardId));
            const winningCard = claimedCard && hasSharedGameWinningLine(claimedCard.columnNumbers, room.calledNumbers)
                ? claimedCard
                : participant.cards.find(card => hasSharedGameWinningLine(card.columnNumbers, room.calledNumbers));
            if (winningCard) {
                finishSharedGame(gameType, roomId, user.id, 'valid_bingo').then((finished) => {
                    socket.emit('room_game_claim_result', {
                        won: finished,
                        message: finished
                            ? 'BINGO verified and prize credited by the server.'
                            : 'The round could not be settled yet. Please try your claim again.'
                    });
                }).catch((error) => {
                    console.error(`[SHARED GAME] Claim settlement failed for ${gameType} Room ${roomId}:`, error.message);
                    socket.emit('room_game_claim_result', {
                        won: false,
                        message: 'The round could not be settled yet. Please try again.'
                    });
                });
                return;
            }
            socket.emit('room_game_claim_result', { won: false, message: 'Your BINGO claim was not valid.' });
        });
    });

    // ========================================
    // FUND CHAT (donor <-> cause contact person)
    // ========================================
    // The message itself is persisted by POST /api/fund/chat/:causeId. The
    // socket only joins the room and relays what was stored, so history and
    // live delivery cannot disagree.

    const fundRoom = (causeId) => 'fund:cause:' + causeId;

    socket.on('joinFundChat', (data) => {
        const causeId = parseInt(data && data.causeId);
        if (!causeId) return;
        socket.join(fundRoom(causeId));
        console.log(`💬 Socket joined fund chat for cause ${causeId}`);
    });

    socket.on('leaveFundChat', (data) => {
        const causeId = parseInt(data && data.causeId);
        if (!causeId) return;
        socket.leave(fundRoom(causeId));
    });

    // The contact person replying. Guarded so a client cannot inject a message
    // that never went through the API.
    socket.on('fundContactReply', async (data) => {
        const causeId = parseInt(data && data.causeId);
        const body = String((data && data.body) || '').trim();
        if (!causeId || !body || body.length > 2000) return;

        // With no key configured every client would match, so fail closed
        // rather than let anyone post as a contact.
        const expectedKey = process.env.FUND_CONTACT_KEY;
        if (!expectedKey) {
            console.warn('⚠️ Rejected fund chat reply: FUND_CONTACT_KEY is not set on the server');
            return;
        }
        if (data.contactKey !== expectedKey) {
            console.warn(`⚠️ Rejected fund chat reply for cause ${causeId}: bad contact key`);
            return;
        }

        // Store the reply first. A reply that only went out over the socket
        // would vanish as soon as the page reloaded.
        const stored = {
            cause_id: causeId,
            sender_name: data.contactName || 'Support',
            body,
            direction: 'from_contact',
            created_at: new Date().toISOString().replace('T', ' ').slice(0, 19)
        };

        try {
            const result = await dbModule.pool.query(
                `INSERT INTO fund_messages (cause_id, user_id, sender_name, body, direction)
                 VALUES ($1, NULL, $2, $3, 'from_contact') RETURNING id`,
                [causeId, stored.sender_name, body]
            );
            stored.id = result.rows[0].id;
            io.to(fundRoom(causeId)).emit('fundChatMessage', stored);
        } catch (error) {
            console.error('⚠️ Could not store fund chat reply:', error.message);
        }
    });

    // ========================================
    // PERSON-TO-PERSON MESSAGING
    // ========================================
    const userRoom = (userId) => 'fund:user:' + userId;

    socket.on('joinFundUserChat', (data) => {
        const userId = parseInt(data && data.userId);
        if (!userId) return;
        socket.join(userRoom(userId));
        console.log(`💬 Socket joined user chat for user ${userId}`);
    });

    socket.on('leaveFundUserChat', (data) => {
        const userId = parseInt(data && data.userId);
        if (!userId) return;
        socket.leave(userRoom(userId));
    });
});

// Initialize timers for all game rooms (1-9)
console.log('🎮 Initializing room timers for all games...');

const sharedGameTimerKeys = {
    bingo: 'bingo',
    speedBingo: 'speed-bingo',
    spinwin: 'spin-win'
};
const sharedGameTimerDurations = { bingo: 120, speedBingo: 60, spinwin: 50 };
(async () => {
    try {
        const result = await db.query(
            'SELECT LOWER(game_name) AS game_name, timer_duration_seconds FROM game_control'
        );
        const timerSettings = Array.isArray(result.rows) ? result.rows : [];
        for (const setting of timerSettings) {
            const gameType = Object.keys(sharedGameTimerKeys).find(
                key => sharedGameTimerKeys[key] === setting.game_name
            );
            const duration = Number(setting.timer_duration_seconds);
            if (gameType && Number.isInteger(duration) && duration >= 5 && duration <= 3600) {
                sharedGameTimerDurations[gameType] = duration;
            }
        }
    } catch (error) {
        console.error('[SHARED GAME] Could not load configured timer durations; using defaults:', error.message);
    }
})();

gameControlAPI.setTimerSavedHandler(async (gameName, duration, previousDuration) => {
    const normalizedName = String(gameName || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (normalizedName === 'virtual-football-cashier') {
        const clock = await dbGetWithRetry(`SELECT transition_at, transition_round
            FROM cashier_virtual_football_clock_state WHERE id = 1`, []);
        if (!clock) throw new Error('Cashier Virtual Football clock is unavailable.');
        const now = Date.now();
        const legacyEpoch = Date.UTC(2026, 0, 1);
        const legacyRoundDuration = 101_000;
        const currentRound = now < Number(clock.transition_at)
            ? Math.floor(Math.max(0, now - legacyEpoch) / legacyRoundDuration) + 1
            : Number(clock.transition_round) + Math.floor(
                (now - Number(clock.transition_at)) / ((Number(previousDuration) || 120) * 1000)
            );
        await dbRunWithRetry(`UPDATE cashier_virtual_football_clock_state
            SET transition_at = ?, transition_round = ? WHERE id = 1`, [now, currentRound + 1]);
        return;
    }

    const gameType = Object.keys(sharedGameTimerKeys).find(
        key => sharedGameTimerKeys[key] === normalizedName
    );
    if (!gameType) return;

    sharedGameTimerDurations[gameType] = duration;
    for (let roomId = 1; roomId <= 9; roomId++) {
        const room = roomStates[gameType] && roomStates[gameType][roomId];
        if (!room) continue;

        room.duration = duration;
        if (room.phase === 'booking' && (room.timerEndTime || room.players > 0)) {
            room.timerStartTime = Date.now();
            room.timerEndTime = room.timerStartTime + duration * 1000;
            startRoomTimer(gameType, roomId, duration);
        } else {
            saveSharedRoomState(gameType, roomId);
        }

        io.to(sharedGameTypeRoom(gameType)).emit('timer_update', {
            gameType,
            serverTime: Date.now(),
            rooms: { [roomId]: getRoomPayload(gameType, roomId) }
        });
    }

    io.to(sharedGameTypeRoom(gameType)).emit('game_timer_setting_updated', {
        gameName: normalizedName,
        gameType,
        duration,
        serverTime: Date.now()
    });
});

gameControlAPI.setRoundResetPeriodSavedHandler(periodDays => {
    sharedGameRoundResetPeriodDays = periodDays;
    const now = Date.now();
    for (const [gameType, rooms] of Object.entries(roomStates)) {
        for (const [roomId, room] of Object.entries(rooms)) {
            room.roundCycleStartedAt = now;
            saveSharedRoomState(gameType, roomId);
        }
    }
    io.emit('game_round_reset_period_updated', { periodDays, serverTime: now });
});

function ensureSharedGameRoomStartupReady() {
    if (!sharedGameRoomStartupReady) {
        sharedGameRoomStartupReady = (async () => {
            await restoreRoomStates();
            for (let i = 1; i <= 9; i++) {
                startRoomTimer('spinwin', i, sharedGameTimerDurations.spinwin);
                startRoomTimer('bingo', i, sharedGameTimerDurations.bingo);
                startRoomTimer('speedBingo', i, sharedGameTimerDurations.speedBingo);
                startRoomTimer('keshkesh', i, 60);
            }

            for (let i = 1; i <= 10; i++) {
                startRoomTimer('levelBingo', i, 60);
            }

            console.log('✅ Room timers initialized for all games - Real-time status sync enabled!');
            return true;
        })().catch(error => {
            sharedGameRoomStartupReady = null;
            console.error('[SHARED GAME] Could not initialize room timers:', error);
            return false;
        });
    }
    return sharedGameRoomStartupReady;
}

ensureSharedGameRoomStartupReady();

// ===== CASHBACK ADJUSTER HELPERS =====
async function getCashbackSettings(includeDisabled) {
    try {
        await dbModule.ensureSystemSettingsTable();
        const row = await sportDbGet(`SELECT setting_value FROM system_settings WHERE setting_key = 'cashback_adjuster'`);
        if (row && row.setting_value) {
            const settings = JSON.parse(row.setting_value);
            return settings.enabled || includeDisabled ? settings : null;
        }
    } catch (e) {
        console.warn('[CASHBACK] Could not load settings:', e.message);
    }
    return null;
}

async function saveCashbackSettings(settings) {
    settings = {
        ...(settings && typeof settings === 'object' ? settings : {}),
        enabled: settings && settings.enabled === true,
        minSelections: Math.max(1, Number(settings?.minSelections) || 1),
        minOdd: Math.max(1.01, Number(settings?.minOdd) || 1.01),
        maxCap: Math.max(0, Number(settings?.maxCap) || 0),
        tiers: Array.isArray(settings?.tiers) ? settings.tiers : []
    };
    await dbModule.ensureSystemSettingsTable();
    await sportDbRun(`INSERT INTO system_settings (setting_key, setting_value, setting_type, description, updated_at)
                      VALUES ('cashback_adjuster', ?, 'json', 'Cashback Adjuster settings for sport prediction', ?)
                      ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value,
                          setting_type = EXCLUDED.setting_type, description = EXCLUDED.description,
                          updated_at = EXCLUDED.updated_at`,
        [JSON.stringify(settings), new Date().toISOString()]);
}

async function applyCashback(tx, slip, legs, settings, settledBy, now) {
    if (!settings || settings.enabled !== true) return;
    const selections = await tx.all(
        'SELECT odds_value, status FROM sport_prediction_selections WHERE slip_id = ?',
        [slip.id]
    );
    const minSelections = Number(settings.minSelections) || 1;
    const minOdd = Number(settings.minOdd) || 1.01;
    if (selections.length < minSelections ||
        selections.some(selection => Number(selection.odds_value) < minOdd)) {
        await tx.run('UPDATE sport_prediction_slips SET cashback = 0, cashback_tier = NULL, cashback_lose_count = 0 WHERE id = ?', [slip.id]);
        return;
    }
    // Count losing legs
    const loseCount = legs.filter(leg => leg.status === 'lost').length;
    if (loseCount === 0) return;

    // Find matching tier
    let matchedTier = null;
    for (const tier of settings.tiers) {
        if (tier.lose_count === loseCount) {
            matchedTier = tier;
            break;
        }
    }
    if (!matchedTier) return;

    // Calculate base amount
    let baseAmount = 0;
    if (settings.applyTo === 'stake') {
        baseAmount = Number(slip.stake) || 0;
    } else if (settings.applyTo === 'potential_win') {
        baseAmount = Number(slip.potential_win) || 0;
    } else {
        baseAmount = ((Number(slip.stake) || 0) + (Number(slip.potential_win) || 0)) / 2;
    }

    // Apply max stake percent
    const cappedAmount = baseAmount * (matchedTier.max_stake_percent / 100);

    // Calculate cashback
    let cashback = cappedAmount * (matchedTier.cashback_percent / 100);

    // Apply max cap
    if (settings.maxCap > 0 && cashback > settings.maxCap) {
        cashback = settings.maxCap;
    }

    if (cashback <= 0) return;

    // Credit cashback to user
    const balanceBeforeRow = await tx.get('SELECT balance FROM users WHERE id = ?', [slip.user_id]);
    if (!balanceBeforeRow) return;
    const balanceBefore = Number(balanceBeforeRow.balance) || 0;

    await tx.run('UPDATE users SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [cashback, slip.user_id]);

    const balanceAfterRow = await tx.get('SELECT balance FROM users WHERE id = ?', [slip.user_id]);
    const balanceAfter = Number(balanceAfterRow.balance) || 0;

    // Record transaction
    const txType = settings.type === 'real' ? 'cashback_real' : 'cashback_bonus';
    await tx.run(`INSERT INTO transactions
                  (user_id, username, transaction_type, amount, method, reference,
                   balance_before, balance_after, status, created_at)
                  VALUES (?, ?, ?, ?, 'wallet', ?, ?, ?, 'completed', ?)`,
        [slip.user_id, slip.username, txType, cashback, slip.id, balanceBefore, balanceAfter, now]);

    // Update slip with cashback info
    await tx.run(`UPDATE sport_prediction_slips SET cashback = ?, cashback_tier = ?, cashback_lose_count = ? WHERE id = ?`,
        [cashback, JSON.stringify(matchedTier), loseCount, slip.id]);

    // Emit real-time notification
    io.to('user:' + slip.user_id).emit('cashbackReceived', {
        amount: cashback,
        tier: matchedTier,
        loseCount: loseCount,
        slipId: slip.id,
        type: settings.type
    });
}

// ===== STAKE LIMITER HELPERS =====
async function getStakeLimiterSettings() {
    try {
        await dbModule.ensureSystemSettingsTable();
        const row = await sportDbGet(`SELECT setting_value FROM system_settings WHERE setting_key = 'stake_limiter'`);
        if (row && row.setting_value) {
            const settings = JSON.parse(row.setting_value);
            return settings.enabled ? settings : null;
        }
    } catch (e) {
        console.warn('[STAKE_LIMITER] Could not load settings:', e.message);
    }
    return null;
}

async function saveStakeLimiterSettings(settings) {
    await dbModule.ensureSystemSettingsTable();
    await sportDbRun(`INSERT INTO system_settings (setting_key, setting_value, setting_type, description, updated_at)
                      VALUES ('stake_limiter', ?, 'json', 'Stake Limiter settings for sport prediction', ?)
                      ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value,
                          setting_type = EXCLUDED.setting_type, description = EXCLUDED.description,
                          updated_at = EXCLUDED.updated_at`,
        [JSON.stringify(settings), new Date().toISOString()]);
}

async function validateStakeLimiter(slip, settings) {
    if (!settings || !settings.enabled) return { valid: true };

    const stake = Number(slip.stake) || 0;
    const selections = slip.selections || [];

    if (selections.length > (settings.maxSelections || 20)) {
        return { valid: false, error: 'Maximum ' + settings.maxSelections + ' selections allowed per slip' };
    }
    if (stake < (settings.minTotal || 1)) {
        return { valid: false, error: 'Minimum total stake is ' + settings.minTotal + ' ETB' };
    }
    if (stake > (settings.maxTotal || 10000)) {
        return { valid: false, error: 'Maximum total stake is ' + settings.maxTotal + ' ETB' };
    }
    for (var i = 0; i < selections.length; i++) {
        var selStake = stake / selections.length; // Equal stake per selection
        if (selStake < (settings.minPerSelection || 0.1)) {
            return { valid: false, error: 'Selection ' + (i+1) + ' minimum stake is ' + settings.minPerSelection + ' ETB' };
        }
        if (selStake > (settings.maxPerSelection || 5000)) {
            return { valid: false, error: 'Selection ' + (i+1) + ' maximum stake is ' + settings.maxPerSelection + ' ETB' };
        }
    }
    return { valid: true };
}

console.log('✅ Room timers initialized for all games - Real-time status sync enabled!');

Object.assign(app, module.exports, { startServer });
module.exports = app;
