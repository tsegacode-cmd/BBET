// Level Bingo Tournament Engine
// ---------------------------------------------------------------------------
// Tournament eligibility, event entries, progression, and payouts are server-authoritative.
let LEVELBINGO_TOTAL_LEVELS = 8;
let levelBingoSettings = {
    maxPlayers: 300,
    entryFee: 100,
    championLevel: 8,
    rtp: 95,
    resetFrequency: 'daily',
    eventExpiresAt: ''
};
let levelBingoPool = {
    amount: 0, entrants: 0, champions: 0, maxPlayers: 300,
    slotsRemaining: 300, estimatedShare: 0, event: null
};
let levelBingoEligibility = null;

function applySettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    levelBingoSettings = settings;
    LEVELBINGO_TOTAL_LEVELS = Number(settings.championLevel) || 8;
    if (window.LevelBingo) {
        window.LevelBingo.TOTAL_LEVELS = LEVELBINGO_TOTAL_LEVELS;
    }
}

function addProjectedPoolMetrics(stats) {
    if (!stats || typeof stats !== 'object') return stats;
    const maxPlayers = Number(stats.maxPlayers || stats.event && stats.event.maxPlayers || levelBingoSettings.maxPlayers) || 0;
    const entrants = Number(stats.entrants) || 0;
    const slotsRemaining = Number.isFinite(Number(stats.slotsRemaining))
        ? Math.max(0, Number(stats.slotsRemaining))
        : Math.max(0, maxPlayers - entrants);
    const collectedAmount = Number(stats.collectedAmount ?? stats.amount) || 0;
    const entryFee = Number((stats.event && stats.event.entryFee) ?? levelBingoSettings.entryFee) || 0;
    const projectedAmount = Number.isFinite(Number(stats.projectedAmount))
        ? Number(stats.projectedAmount)
        : collectedAmount + slotsRemaining * entryFee;
    const champions = Number(stats.totalChampionPlayers ?? stats.champions) || 0;
    let estimatedChampionCount;
    if (Number.isFinite(Number(stats.estimatedChampionCount))) {
        estimatedChampionCount = Math.max(champions, Number(stats.estimatedChampionCount));
    } else {
        let qualifiers = maxPlayers;
        for (let level = 1; level < LEVELBINGO_TOTAL_LEVELS; level++) {
            qualifiers = Math.ceil(qualifiers / 2);
        }
        estimatedChampionCount = Math.max(champions, Math.floor(qualifiers / 2));
    }
    const projectedPayoutCents = Number.isFinite(Number(stats.projectedPayoutPool))
        ? Math.round(Number(stats.projectedPayoutPool) * 100)
        : Math.floor(Math.round(projectedAmount * 100) * levelBingoSettings.rtp / 100);
    const payoutPool = Number.isFinite(Number(stats.payoutPool))
        ? Number(stats.payoutPool)
        : Math.floor(Math.round(collectedAmount * 100) * levelBingoSettings.rtp / 100) / 100;
    const projectedPayoutPool = projectedPayoutCents / 100;
    const projectedShare = estimatedChampionCount > 0
        ? Math.floor(projectedPayoutCents / estimatedChampionCount) / 100
        : 0;
    return {
        ...stats,
        collectedAmount,
        projectedAmount,
        payoutPool,
        projectedPayoutPool,
        estimatedChampionCount,
        projectedShare
    };
}

function getLevelBingoUser() {
    try {
        const user = JSON.parse(sessionStorage.getItem('currentUser')
            || localStorage.getItem('currentUser') || '{}');
        return user && typeof user === 'object' ? user : {};
    } catch (e) {
        return {};
    }
}

function getLevelBingoUsername() {
    return getLevelBingoUser().username || 'You';
}

function getTournamentStorageKey(user = getLevelBingoUser()) {
    if (user.id != null && String(user.id)) return 'levelBingoTournament:user:' + String(user.id);
    if (user.username) return 'levelBingoTournament:name:' + String(user.username).toLowerCase();
    return 'levelBingoTournament:guest';
}

function getCurrentLevel() {
    return getTournamentState().level || 1;
}

function setCurrentLevel(level) {
    const state = getTournamentState();
    state.level = level;
    saveTournamentState(state);
}

function getStakeForLevel(level) {
    if (Number(level) !== 1) return 0;
    return levelBingoEligibility && levelBingoEligibility.playerState
        ? 0
        : Number(levelBingoSettings.entryFee) || 0;
}

function getPrizeForLevel(level) {
    return Number(level) === LEVELBINGO_TOTAL_LEVELS
        ? Number(levelBingoPool.championShare) || 0
        : 0;
}

function syncTournamentState(access) {
    if (!access || !access.event) return;
    const state = getTournamentState();
    const playerState = access.playerState;
    const eventId = access.event.event && access.event.event.id;
    if (state.eventId !== eventId) {
        state.level = 1;
        state.eliminated = false;
        state.champion = false;
        state.history = [];
    }
    state.eventId = eventId || null;
    if (playerState) {
        state.level = Number(playerState.currentLevel) || 1;
        state.eliminated = playerState.status === 'eliminated';
        state.champion = playerState.status === 'champion';
    } else {
        state.level = 1;
        state.eliminated = false;
        state.champion = false;
    }
    saveTournamentState(state);
}

async function loadSettings() {
    const response = await fetch('/api/level-bingo/settings');
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Could not load Level Bingo settings.');
    applySettings(result.settings);
    levelBingoPool = addProjectedPoolMetrics(result.pool || levelBingoPool);
    return result.settings;
}

function getPoolStats() {
    return addProjectedPoolMetrics(levelBingoPool);
}

function formatEventCountdown(metrics, now = Date.now()) {
    const expiresAt = Number(metrics && metrics.event && metrics.event.expiresAt);
    if (!expiresAt) return 'Not scheduled';
    const seconds = Math.max(0, Math.floor((expiresAt - now) / 1000));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainingSeconds = seconds % 60;
    return (days ? days + 'd ' : '') +
        String(hours).padStart(2, '0') + ':' +
        String(minutes).padStart(2, '0') + ':' +
        String(remainingSeconds).padStart(2, '0');
}

async function loadEligibility(level) {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    if (!token) return { eligible: false, reason: 'Sign in to unlock Level Bingo.' };
    const query = level == null ? '' : '?level=' + encodeURIComponent(level);
    const response = await fetch('/api/level-bingo/eligibility' + query, {
        headers: { Authorization: 'Bearer ' + token }
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Could not check Level Bingo access.');
    applySettings(result.settings);
    levelBingoEligibility = result;
    if (result.event) levelBingoPool = addProjectedPoolMetrics(result.event);
    syncTournamentState(result);
    return result;
}

// ---------------------------------------------------------------------------
// Tournament state (persisted so a refresh does not lose the run)
// ---------------------------------------------------------------------------
function getTournamentState() {
    const user = getLevelBingoUser();
    const storageKey = getTournamentStorageKey(user);
    try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
            const state = JSON.parse(raw);
            state.username = user.username || state.username || 'You';
            state.userId = user.id == null ? null : String(user.id);
            return state;
        }
    } catch (e) { /* fall through */ }

    // Migrate old single-player progress only when its saved username matches.
    if (user.id != null && user.username) {
        try {
            const legacy = JSON.parse(localStorage.getItem('levelBingoTournament') || 'null');
            if (legacy && legacy.username === user.username) {
                legacy.userId = String(user.id);
                localStorage.setItem(storageKey, JSON.stringify(legacy));
                return legacy;
            }
        } catch (e) { /* use a new account state */ }
    }

    return {
        level: 1,
        eliminated: false,
        champion: false,
        username: getLevelBingoUsername(),
        userId: user.id == null ? null : String(user.id),
        history: []
    };
}

function saveTournamentState(state) {
    const user = getLevelBingoUser();
    state.username = user.username || state.username || 'You';
    state.userId = user.id == null ? null : String(user.id);
    localStorage.setItem(getTournamentStorageKey(user), JSON.stringify(state));
    localStorage.setItem('levelBingoLevel', String(state.level || 1));
}

function resetTournament() {
    saveTournamentState({
        level: 1,
        eliminated: false,
        champion: false,
        username: getLevelBingoUsername(),
        history: []
    });
}

function applyMatchResult(result) {
    if (!result || !result.event) return getTournamentState();
    const state = getTournamentState();
    state.eventId = result.event.event && result.event.event.id || state.eventId || null;
    state.level = Number(result.currentLevel) || state.level || 1;
    state.eliminated = result.entrantStatus === 'eliminated';
    state.champion = result.entrantStatus === 'champion';
    state.lastPayoutPending = Boolean(result.payoutPending);
    state.history = state.history || [];
    state.history.push({ level: Number(result.level) || state.level, won: Boolean(result.won), at: Date.now() });
    levelBingoPool = result.event;
    saveTournamentState(state);
    return state;
}

// Record the result of the current level and advance (or eliminate).
function recordLevelResult(level, won) {
    const state = getTournamentState();
    state.history = state.history || [];
    state.history.push({ level: level, won: !!won, at: Date.now() });

    if (won) {
        if (level >= LEVELBINGO_TOTAL_LEVELS) {
            state.champion = true;
            state.eliminated = false;
            state.level = LEVELBINGO_TOTAL_LEVELS;
        } else {
            state.level = level + 1;
        }
    } else {
        state.eliminated = true;
    }
    saveTournamentState(state);
    return state;
}

window.LevelBingo = {
    TOTAL_LEVELS: LEVELBINGO_TOTAL_LEVELS,
    getStakeForLevel,
    getPrizeForLevel,
    getCurrentLevel,
    setCurrentLevel,
    getTournamentState,
    loadSettings,
    getPoolStats,
    formatEventCountdown,
    loadEligibility,
    updateEligibility: function (access) {
        if (!access || typeof access !== 'object') return;
        levelBingoEligibility = access;
        if (access.event) levelBingoPool = addProjectedPoolMetrics(access.event);
        syncTournamentState(access);
    },
    saveTournamentState,
    resetTournament,
    recordLevelResult,
    applyMatchResult,
    syncTournamentState,
    updatePoolStats: function (stats) {
        if (stats && typeof stats === 'object') levelBingoPool = addProjectedPoolMetrics(stats);
    }
};

console.log('🏆 Level Bingo tournament engine loaded');
