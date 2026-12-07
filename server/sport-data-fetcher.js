/**
 * Sport Prediction - External Data Fetcher Service
 * Connects to sports data providers (API/WebSocket) and syncs to local database
 * Run as: node sport-data-fetcher.js
 */

const WebSocket = require('ws');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const { database, saveDatabase } = require('./database-simple');
const { initDatabase } = require('./database-simple');

// ========================================
// CONFIGURATION
// ========================================
const CONFIG_PATH = path.join(__dirname, 'sports-api-config.json');
let PROVIDERS = loadConfig();

function loadConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
            log('Loaded sports API config from file');
            return config;
        }
    } catch (err) {
        log(`Config load error: ${err.message}`, 'warn');
    }
    return getDefaultConfig();
}

function getDefaultConfig() {
    return {
        sportradar: { enabled: false, apiKey: '', baseUrl: 'https://api.sportradar.com/soccer/trial/v4/en', wsUrl: 'wss://ws.sportradar.com', rateLimit: 1000 },
        apifootball: { enabled: false, apiKey: '', baseUrl: 'https://api-football-v1.p.rapidapi.com/v3', wsUrl: null, rateLimit: 1000 },
        theoddsapi: { enabled: false, apiKey: '', baseUrl: 'https://api.the-odds-api.com/v4', wsUrl: null, rateLimit: 500 },
        custom: { enabled: true, apiKey: '', baseUrl: 'http://localhost:3001/api/sports', wsUrl: 'ws://localhost:3001/ws', rateLimit: 1000 }
    };
}

function saveConfig() {
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(PROVIDERS, null, 2));
        log('Sports API config saved');
    } catch (err) {
        log(`Config save error: ${err.message}`, 'error');
    }
}

function updateProviderConfig(name, config) {
    if (PROVIDERS[name]) {
        PROVIDERS[name] = { ...PROVIDERS[name], ...config };
        saveConfig();
    }
}

const SYNC_INTERVAL = 5 * 60 * 1000; // 5 minutes
const LIVE_SYNC_INTERVAL = 30 * 1000; // 30 seconds for live matches

// ========================================
// STATE
// ========================================
let wsConnections = {};
let syncTimers = {};
let isRunning = false;

// ========================================
// UTILITY FUNCTIONS
// ========================================
function log(msg, level = 'info') {
    const prefix = level === 'error' ? '❌' : level === 'warn' ? '⚠️' : '📡';
    console.log(`[SPORT-FETCHER] ${prefix} ${new Date().toISOString()} - ${msg}`);
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ========================================
// DATABASE HELPERS
// ========================================
function getSportMatches() {
    return database.sport_matches || [];
}

function getSportOdds() {
    return database.sport_odds || [];
}

function upsertMatch(match) {
    const matches = getSportMatches();
    const idx = matches.findIndex(m => m.id === match.id || m.external_id === match.external_id);
    if (idx >= 0) {
        matches[idx] = { ...matches[idx], ...match, updated_at: new Date().toISOString() };
    } else {
        matches.push({ ...match, id: matches.length + 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    }
    saveDatabase();
    return matches[idx];
}

function upsertOdds(odds) {
    const allOdds = getSportOdds();
    odds.forEach(odd => {
        const idx = allOdds.findIndex(o => o.match_id === odd.match_id && o.market_key === odd.market_key && o.pick_key === odd.pick_key);
        if (idx >= 0) {
            allOdds[idx] = { ...allOdds[idx], ...odd, updated_at: new Date().toISOString() };
        } else {
            allOdds.push({ ...odd, id: allOdds.length + 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        }
    });
    saveDatabase();
}

function addLiveEvent(event) {
    if (!database.sport_live_events) database.sport_live_events = [];
    database.sport_live_events.push({
        id: database.sport_live_events.length + 1,
        ...event,
        created_at: new Date().toISOString()
    });
    saveDatabase();
}

function updateMatchStatus(matchId, status, extra = {}) {
    const matches = getSportMatches();
    const idx = matches.findIndex(m => m.id === matchId);
    if (idx >= 0) {
        matches[idx] = { ...matches[idx], status, ...extra, updated_at: new Date().toISOString() };
        saveDatabase();
    }
}

// ========================================
// PROVIDER: Custom REST API
// ========================================
async function fetchFromCustomAPI(endpoint, params = {}) {
    const provider = PROVIDERS.custom;
    if (!provider.enabled || !provider.baseUrl) return null;

    const url = new URL(`${provider.baseUrl}${endpoint}`);
    Object.keys(params).forEach(k => url.searchParams.append(k, params[k]));

    try {
        const res = await fetch(url.toString(), {
            headers: {
                'Authorization': `Bearer ${provider.apiKey}`,
                'Content-Type': 'application/json'
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
    } catch (err) {
        log(`Custom API error: ${err.message}`, 'error');
        return null;
    }
}

async function syncMatchesFromCustom() {
    log('Syncing matches from custom API...');
    const data = await fetchFromCustomAPI('/matches', { status: 'scheduled,live', limit: 100 });
    if (!data || !data.matches) return;

    for (const match of data.matches) {
        const internal = convertToInternalMatch(match);
        upsertMatch(internal);

        if (match.odds && match.odds.length) {
            const internalOdds = match.odds.map(o => convertToInternalOdd(internal.id, o));
            upsertOdds(internalOdds);
        }
    }
    log(`Synced ${data.matches.length} matches`);
}

async function syncLiveEventsFromCustom() {
    const liveMatches = getSportMatches().filter(m => m.status === 'live');
    for (const match of liveMatches) {
        if (!match.external_id) continue;
        const data = await fetchFromCustomAPI(`/matches/${match.external_id}/events`);
        if (data && data.events) {
            for (const event of data.events) {
                addLiveEvent({
                    match_id: match.id,
                    event_type: event.type,
                    minute: event.minute,
                    team: event.team,
                    player_name: event.player,
                    description: event.description,
                    home_score: event.home_score,
                    away_score: event.away_score
                });
            }
        }
    }
}

function convertToInternalMatch(external) {
    return {
        external_id: external.id,
        sport: external.sport || 'football',
        league_code: external.league?.code || 'UNK',
        league_name: external.league?.name || 'Unknown League',
        home_team_code: external.home?.code || 'HOM',
        home_team_name: external.home?.name || 'Home Team',
        away_team_code: external.away?.code || 'AWY',
        away_team_name: external.away?.name || 'Away Team',
        home_team_rating: external.home?.rating || 70,
        away_team_rating: external.away?.rating || 70,
        kickoff: external.kickoff || external.start_time,
        status: mapStatus(external.status),
        phase: mapPhase(external.status),
        home_score: external.home_score || 0,
        away_score: external.away_score || 0,
        winner: external.winner,
        is_published: 1
    };
}

function convertToInternalOdd(matchId, external) {
    return {
        match_id: matchId,
        market_key: external.market || 'winner',
        pick_key: external.selection || external.pick,
        pick_label: external.label || external.selection,
        odds_value: parseFloat(external.odds || external.price),
        is_active: 1
    };
}

function mapStatus(status) {
    const map = {
        'scheduled': 'scheduled',
        'not_started': 'scheduled',
        'live': 'live',
        'in_play': 'live',
        'half_time': 'live',
        'finished': 'ended',
        'ended': 'ended',
        'cancelled': 'cancelled',
        'postponed': 'cancelled'
    };
    return map[status?.toLowerCase()] || 'scheduled';
}

function mapPhase(status) {
    const map = {
        'scheduled': 'pre',
        'not_started': 'pre',
        'live': 'live',
        'in_play': 'live',
        'half_time': 'live',
        'finished': 'ended',
        'ended': 'ended'
    };
    return map[status?.toLowerCase()] || 'pre';
}

// ========================================
// PROVIDER: WebSocket Connection
// ========================================
function connectWebSocket(providerName) {
    const provider = PROVIDERS[providerName];
    if (!provider.enabled || !provider.wsUrl) return;

    log(`Connecting to ${providerName} WebSocket...`);
    const ws = new WebSocket(provider.wsUrl, {
        headers: { 'Authorization': `Bearer ${provider.apiKey}` }
    });

    ws.on('open', () => {
        log(`${providerName} WebSocket connected`);
        // Subscribe to live matches
        ws.send(JSON.stringify({ action: 'subscribe', channels: ['matches', 'odds', 'events'] }));
    });

    ws.on('message', (data) => {
        try {
            const msg = JSON.parse(data);
            handleWebSocketMessage(providerName, msg);
        } catch (err) {
            log(`WS message parse error: ${err.message}`, 'error');
        }
    });

    ws.on('error', (err) => {
        log(`${providerName} WS error: ${err.message}`, 'error');
    });

    ws.on('close', () => {
        log(`${providerName} WS closed, reconnecting in 10s...`);
        setTimeout(() => connectWebSocket(providerName), 10000);
    });

    wsConnections[providerName] = ws;
}

function handleWebSocketMessage(providerName, msg) {
    switch (msg.type) {
        case 'match_update':
            handleMatchUpdate(msg.data);
            break;
        case 'odds_update':
            handleOddsUpdate(msg.data);
            break;
        case 'live_event':
            handleLiveEvent(msg.data);
            break;
    }
}

function handleMatchUpdate(data) {
    const match = convertToInternalMatch(data);
    upsertMatch(match);
    log(`Match updated: ${match.home_team_name} vs ${match.away_team_name}`);
}

function handleOddsUpdate(data) {
    const match = getSportMatches().find(m => m.external_id === data.match_id);
    if (!match) return;
    const odds = data.odds.map(o => convertToInternalOdd(match.id, o));
    upsertOdds(odds);
    log(`Odds updated for match ${match.id}`);
}

function handleLiveEvent(data) {
    const match = getSportMatches().find(m => m.external_id === data.match_id);
    if (!match) return;
    addLiveEvent({
        match_id: match.id,
        event_type: data.type,
        minute: data.minute,
        team: data.team,
        player_name: data.player,
        description: data.description,
        home_score: data.home_score,
        away_score: data.away_score
    });
    log(`Live event: ${data.type} at ${data.minute}'`);
}

// ========================================
// MAIN SYNC LOOP
// ========================================
async function runSyncCycle() {
    if (!isRunning) return;

    try {
        await syncMatchesFromCustom();
        await syncLiveEventsFromCustom();
    } catch (err) {
        log(`Sync cycle error: ${err.message}`, 'error');
    }

    if (isRunning) {
        setTimeout(runSyncCycle, SYNC_INTERVAL);
    }
}

async function runLiveSyncCycle() {
    if (!isRunning) return;

    try {
        await syncLiveEventsFromCustom();
    } catch (err) {
        log(`Live sync error: ${err.message}`, 'error');
    }

    if (isRunning) {
        setTimeout(runLiveSyncCycle, LIVE_SYNC_INTERVAL);
    }
}

// ========================================
// START/STOP
// ========================================
async function start() {
    if (isRunning) return;
    isRunning = true;

    await initDatabase();
    initSportPredictionDB();

    log('Starting sport data fetcher...');

    // Connect to WebSocket providers
    Object.keys(PROVIDERS).forEach(name => {
        if (PROVIDERS[name].enabled && PROVIDERS[name].wsUrl) {
            connectWebSocket(name);
        }
    });

    // Start sync cycles
    runSyncCycle();
    runLiveSyncCycle();

    log('Sport data fetcher started');
}

function stop() {
    isRunning = false;
    Object.values(wsConnections).forEach(ws => ws.close());
    wsConnections = {};
    log('Sport data fetcher stopped');
}

function initSportPredictionDB() {
    if (!database.sport_matches) database.sport_matches = [];
    if (!database.sport_odds) database.sport_odds = [];
    if (!database.sport_bets) database.sport_bets = [];
    if (!database.sport_results) database.sport_results = [];
    if (!database.sport_live_events) database.sport_live_events = [];
    if (!database.sport_settings) {
        database.sport_settings = [
            { id: 1, scope_type: 'global', scope_value: 'global', rtp_target: 95, profit_margin: 5, min_bet: 1, max_bet: 10000, auto_adjust_enabled: 0, auto_target_rtp: 95, auto_step: 1, commission: 0, is_enabled: 1 }
        ];
    }
    saveDatabase();
}

// ========================================
// CLI / MODULE EXPORT
// ========================================
if (require.main === module) {
    start();

    process.on('SIGINT', () => {
        log('Shutting down...');
        stop();
        process.exit(0);
    });

    process.on('SIGTERM', () => {
        log('Shutting down...');
        stop();
        process.exit(0);
    });
}

module.exports = { start, stop, PROVIDERS, fetchFromCustomAPI, syncMatchesFromCustom, syncLiveEventsFromCustom, updateProviderConfig };