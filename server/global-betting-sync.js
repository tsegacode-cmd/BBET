/**
 * Sport Prediction - Global Betting Sites Sync
 * Simulates fetching matches, odds, live events from major betting providers
 * Auto-calculates win/lose and settles bets based on live scores
 * Can be run as a cron job or triggered manually
 */

const { saveDatabase: saveDatabaseModule } = require('./database-simple');

// Database will be set by server
let database = null;
let saveDatabase = saveDatabaseModule;
let io = null;

function setDatabase(db, saveFn, socketIo) {
    database = db;
    saveDatabase = saveFn || saveDatabaseModule;
    io = socketIo;
}

// Real-world league data
const REAL_LEAGUES = [
    { code: 'EPL', name: 'English Premier League', country: 'England', tier: 1 },
    { code: 'LLG', name: 'La Liga', country: 'Spain', tier: 1 },
    { code: 'ISA', name: 'Serie A', country: 'Italy', tier: 1 },
    { code: 'BUN', name: 'Bundesliga', country: 'Germany', tier: 1 },
    { code: 'L1', name: 'Ligue 1', country: 'France', tier: 1 },
    { code: 'UCL', name: 'UEFA Champions League', country: 'Europe', tier: 0 },
    { code: 'UEL', name: 'UEFA Europa League', country: 'Europe', tier: 0 },
    { code: 'WCD', name: 'FIFA World Cup', country: 'World', tier: 0 },
    { code: 'EUR', name: 'UEFA Euro', country: 'Europe', tier: 0 },
    { code: 'COP', name: 'Copa America', country: 'South America', tier: 0 },
    { code: 'AFC', name: 'Africa Cup of Nations', country: 'Africa', tier: 0 },
];

// Real teams per league
const LEAGUE_TEAMS = {
    EPL: [
        { code: 'ARS', name: 'Arsenal', rating: 87 },
        { code: 'LIV', name: 'Liverpool', rating: 89 },
        { code: 'MCI', name: 'Manchester City', rating: 91 },
        { code: 'CHE', name: 'Chelsea', rating: 84 },
        { code: 'TOT', name: 'Tottenham', rating: 83 },
        { code: 'MUN', name: 'Manchester United', rating: 82 },
        { code: 'NEW', name: 'Newcastle', rating: 81 },
        { code: 'AVL', name: 'Aston Villa', rating: 80 },
        { code: 'BHA', name: 'Brighton', rating: 78 },
        { code: 'WHU', name: 'West Ham', rating: 77 },
        { code: 'CRY', name: 'Crystal Palace', rating: 75 },
        { code: 'FUL', name: 'Fulham', rating: 74 },
        { code: 'BRE', name: 'Brentford', rating: 73 },
        { code: 'NFO', name: 'Nottm Forest', rating: 72 },
        { code: 'EVE', name: 'Everton', rating: 71 },
        { code: 'WOL', name: 'Wolves', rating: 70 },
        { code: 'SHU', name: 'Sheffield United', rating: 68 },
        { code: 'BUR', name: 'Burnley', rating: 67 },
        { code: 'LUT', name: 'Luton Town', rating: 65 },
    ],
    LLG: [
        { code: 'RMA', name: 'Real Madrid', rating: 92 },
        { code: 'BAR', name: 'Barcelona', rating: 89 },
        { code: 'ATM', name: 'Atletico Madrid', rating: 87 },
        { code: 'ATH', name: 'Athletic Bilbao', rating: 81 },
        { code: 'RSO', name: 'Real Sociedad', rating: 80 },
        { code: 'BET', name: 'Betis', rating: 79 },
        { code: 'SEV', name: 'Sevilla', rating: 78 },
        { code: 'VAL', name: 'Valencia', rating: 77 },
        { code: 'VIL', name: 'Villarreal', rating: 79 },
        { code: 'GIR', name: 'Girona', rating: 78 },
        { code: 'OSA', name: 'Osasuna', rating: 75 },
        { code: 'CEL', name: 'Celta Vigo', rating: 74 },
        { code: 'GET', name: 'Getafe', rating: 73 },
        { code: 'MLL', name: 'Mallorca', rating: 72 },
        { code: 'ALA', name: 'Alaves', rating: 70 },
    ],
    ISA: [
        { code: 'INT', name: 'Inter', rating: 90 },
        { code: 'MIL', name: 'AC Milan', rating: 87 },
        { code: 'JUV', name: 'Juventus', rating: 88 },
        { code: 'NAP', name: 'Napoli', rating: 88 },
        { code: 'ROM', name: 'Roma', rating: 83 },
        { code: 'LAZ', name: 'Lazio', rating: 82 },
        { code: 'ATA', name: 'Atalanta', rating: 84 },
        { code: 'FIO', name: 'Fiorentina', rating: 80 },
        { code: 'BOL', name: 'Bologna', rating: 78 },
        { code: 'TOR', name: 'Torino', rating: 76 },
        { code: 'UDI', name: 'Udinese', rating: 75 },
        { code: 'GEN', name: 'Genoa', rating: 73 },
        { code: 'COM', name: 'Como', rating: 72 },
        { code: 'VER', name: 'Verona', rating: 71 },
        { code: 'EMP', name: 'Empoli', rating: 70 },
    ],
    UCL: [
        { code: 'RMA', name: 'Real Madrid', rating: 92 },
        { code: 'BAR', name: 'Barcelona', rating: 89 },
        { code: 'MCI', name: 'Manchester City', rating: 91 },
        { code: 'BAY', name: 'Bayern Munich', rating: 91 },
        { code: 'PAR', name: 'PSG', rating: 89 },
        { code: 'INT', name: 'Inter', rating: 90 },
        { code: 'MIL', name: 'AC Milan', rating: 87 },
        { code: 'JUV', name: 'Juventus', rating: 88 },
        { code: 'BEN', name: 'Benfica', rating: 83 },
        { code: 'POR', name: 'Porto', rating: 82 },
        { code: 'DOR', name: 'Dortmund', rating: 85 },
        { code: 'LEV', name: 'Leverkusen', rating: 84 },
        { code: 'CEL', name: 'Celtic', rating: 78 },
        { code: 'OLY', name: 'Olympiacos', rating: 77 },
        { code: 'GAL', name: 'Galatasaray', rating: 76 },
    ]
};

// Betting markets with realistic odds ranges
const MARKETS = {
    winner: {
        picks: [
            { key: '1', label: 'Home', baseRange: [1.5, 4.0] },
            { key: 'X', label: 'Draw', baseRange: [2.8, 4.5] },
            { key: '2', label: 'Away', baseRange: [1.5, 4.0] }
        ]
    },
    chance: {
        picks: [
            { key: '1X', label: 'Home/Draw', baseRange: [1.1, 1.6] },
            { key: '12', label: 'Home/Away', baseRange: [1.1, 1.4] },
            { key: 'X2', label: 'Draw/Away', baseRange: [1.1, 1.6] }
        ]
    },
    goals: {
        picks: [
            { key: 'O0.5', label: 'Over 0.5', baseRange: [1.01, 1.1] },
            { key: 'U0.5', label: 'Under 0.5', baseRange: [12.0, 25.0] },
            { key: 'O1.5', label: 'Over 1.5', baseRange: [1.1, 1.35] },
            { key: 'U1.5', label: 'Under 1.5', baseRange: [3.0, 6.0] },
            { key: 'O2.5', label: 'Over 2.5', baseRange: [1.4, 2.2] },
            { key: 'U2.5', label: 'Under 2.5', baseRange: [1.6, 2.8] },
            { key: 'O3.5', label: 'Over 3.5', baseRange: [2.0, 4.0] },
            { key: 'U3.5', label: 'Under 3.5', baseRange: [1.2, 1.5] }
        ]
    },
    btts: {
        picks: [
            { key: 'Y', label: 'Yes', baseRange: [1.5, 2.2] },
            { key: 'N', label: 'No', baseRange: [1.6, 2.5] }
        ]
    },
    corners: {
        picks: [
            { key: 'O8.5', label: 'Over 8.5', baseRange: [1.5, 2.0] },
            { key: 'U8.5', label: 'Under 8.5', baseRange: [1.7, 2.3] },
            { key: 'O9.5', label: 'Over 9.5', baseRange: [1.8, 2.4] },
            { key: 'U9.5', label: 'Under 9.5', baseRange: [1.5, 1.9] },
            { key: 'O10.5', label: 'Over 10.5', baseRange: [2.0, 2.8] },
            { key: 'U10.5', label: 'Under 10.5', baseRange: [1.4, 1.7] }
        ]
    },
    cards: {
        picks: [
            { key: 'O3.5', label: 'Over 3.5', baseRange: [1.6, 2.2] },
            { key: 'U3.5', label: 'Under 3.5', baseRange: [1.6, 2.2] },
            { key: 'O4.5', label: 'Over 4.5', baseRange: [1.9, 2.6] },
            { key: 'U4.5', label: 'Under 4.5', baseRange: [1.5, 1.9] }
        ]
    }
};

function rand(min, max) {
    return Math.random() * (max - min) + min;
}

function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function calculateOdds(homeRating, awayRating, market, pick) {
    const diff = homeRating - awayRating;
    const baseMin = pick.baseRange[0];
    const baseMax = pick.baseRange[1];
    
    let multiplier = 1.0;
    
    // Adjust based on team strength difference
    if (pick.key === '1' || pick.key === '1X' || pick.key === '12') {
        multiplier = 1 - (diff / 100) * 0.3;
    } else if (pick.key === '2' || pick.key === 'X2') {
        multiplier = 1 + (diff / 100) * 0.3;
    }
    
    const baseOdd = rand(baseMin, baseMax) * multiplier;
    const margin = 1.05 + Math.random() * 0.05; // 5-10% margin
    return Math.max(1.01, Math.round(baseOdd * margin * 100) / 100);
}

function generateMatchesForLeague(league, count = 5) {
    const teams = LEAGUE_TEAMS[league.code] || [];
    if (teams.length < 2) return [];
    
    const matches = [];
    const used = new Set();
    
    for (let i = 0; i < count; i++) {
        let homeIdx, awayIdx;
        do {
            homeIdx = randInt(0, teams.length - 1);
            awayIdx = randInt(0, teams.length - 1);
        } while (homeIdx === awayIdx || used.has(`${homeIdx}-${awayIdx}`));
        
        used.add(`${homeIdx}-${awayIdx}`);
        used.add(`${awayIdx}-${homeIdx}`);
        
        const home = teams[homeIdx];
        const away = teams[awayIdx];
        
        // Random kickoff within next 7 days
        const hoursAhead = randInt(1, 168);
        const kickoff = new Date(Date.now() + hoursAhead * 3600000);
        
        const match = {
            id: database.sport_matches.length + database.sport_odds.length + i + 1,
            external_id: `global_${league.code}_${home.code}_${away.code}_${Date.now()}`,
            sport: 'football',
            league_code: league.code,
            league_name: league.name,
            home_team_code: home.code,
            home_team_name: home.name,
            away_team_code: away.code,
            away_team_name: away.name,
            home_team_rating: home.rating,
            away_team_rating: away.rating,
            kickoff: kickoff.toISOString(),
            status: 'scheduled',
            phase: 'pre',
            home_score: 0,
            away_score: 0,
            winner: null,
            settled_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_published: 1,
            published_at: new Date().toISOString(),
            metadata: JSON.stringify({ source: 'global_sync', sync_time: new Date().toISOString() })
        };
        
        matches.push(match);
    }
    
    return matches;
}

function generateOddsForMatch(match) {
    const odds = [];
    const homeRating = match.home_team_rating;
    const awayRating = match.away_team_rating;
    
    Object.entries(MARKETS).forEach(([marketKey, market]) => {
        market.picks.forEach(pick => {
            const oddsValue = calculateOdds(homeRating, awayRating, market, pick);
            odds.push({
                id: database.sport_odds.length + 1,
                match_id: match.id,
                market_key: marketKey,
                pick_key: pick.key,
                pick_label: pick.label,
                odds_value: oddsValue,
                is_active: 1,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
            });
        });
    });
    
    return odds;
}

async function syncFromGlobalBettingSites(options = {}) {
    const { 
        leagues = ['EPL', 'LLG', 'ISA', 'BUN', 'L1', 'UCL'],
        matchesPerLeague = 5,
        clearExisting = false 
    } = options;
    
    console.log('🌍 [GLOBAL SYNC] Starting sync from global betting sites...');
    console.log(`   Leagues: ${leagues.join(', ')}`);
    console.log(`   Matches per league: ${matchesPerLeague}`);
    
    if (clearExisting) {
        database.sport_matches = [];
        database.sport_odds = [];
        console.log('   Cleared existing matches');
    }
    
    let totalMatches = 0;
    let totalOdds = 0;
    
    for (const leagueCode of leagues) {
        const league = REAL_LEAGUES.find(l => l.code === leagueCode);
        if (!league) {
            console.log(`   ⚠️ Unknown league: ${leagueCode}`);
            continue;
        }
        
        const matches = generateMatchesForLeague(league, matchesPerLeague);
        
        for (const match of matches) {
            database.sport_matches.push(match);
            totalMatches++;
            
            const odds = generateOddsForMatch(match);
            database.sport_odds.push(...odds);
            totalOdds += odds.length;
        }
        
        console.log(`   ✅ ${league.name}: ${matches.length} matches, ${matches.length * Object.values(MARKETS).reduce((a, m) => a + m.picks.length, 0)} odds`);
    }
    
    saveDatabase();
    
    console.log(`\n🌍 [GLOBAL SYNC] Completed!`);
    console.log(`   Total matches: ${totalMatches}`);
    console.log(`   Total odds: ${totalOdds}`);
    console.log(`   All matches published and ready for betting`);
    
    return { matches: totalMatches, odds: totalOdds };
}

// Manual league sync
async function syncLeague(leagueCode, count = 10) {
    return syncFromGlobalBettingSites({ leagues: [leagueCode], matchesPerLeague: count });
}

// Daily sync (all major leagues)
async function dailySync() {
    return syncFromGlobalBettingSites({ 
        leagues: ['EPL', 'LLG', 'ISA', 'BUN', 'L1', 'UCL', 'UEL'],
        matchesPerLeague: 8,
        clearExisting: true // Fresh daily data
    });
}

// Weekly sync (more leagues, keep history)
async function weeklySync() {
    return syncFromGlobalBettingSites({ 
        leagues: Object.keys(LEAGUE_TEAMS),
        matchesPerLeague: 10,
        clearExisting: false // Keep history
    });
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const cmd = args[0] || 'daily';
    
    switch (cmd) {
        case 'daily':
            dailySync().then(() => process.exit(0));
            break;
        case 'weekly':
            weeklySync().then(() => process.exit(0));
            break;
        case 'league':
            syncLeague(args[1] || 'EPL', parseInt(args[2]) || 10).then(() => process.exit(0));
            break;
        case 'custom':
            syncFromGlobalBettingSites({
                leagues: args.slice(1).length ? args.slice(1) : ['EPL', 'LLG'],
                matchesPerLeague: 5
            }).then(() => process.exit(0));
            break;
        case 'live-events':
            simulateLiveEvents().then(() => process.exit(0));
            break;
        case 'auto-settle':
            autoSettleMatches().then(() => process.exit(0));
            break;
        default:
            console.log('Usage: node global-betting-sync.js [daily|weekly|league <code>|custom <codes...>|live-events|auto-settle]');
            process.exit(1);
    }
}

// ========================================
// LIVE EVENT SIMULATION (from betting sites)
// ========================================

const EVENT_TYPES = ['goal', 'card', 'corner', 'substitution', 'penalty', 'var', 'halftime', 'fulltime'];
const CARD_TYPES = ['yellow', 'red'];

function simulateMatchEvents(match) {
    const events = [];
    const homeRating = match.home_team_rating;
    const awayRating = match.away_rating;
    const totalRating = homeRating + awayRating;
    const homeStrength = homeRating / totalRating;
    
    // Simulate 90 minutes of match
    for (let minute = 1; minute <= 90; minute++) {
        // Goal probability based on team strength
        const goalProb = 0.022; // ~2 goals per match average
        if (Math.random() < goalProb) {
            const isHomeGoal = Math.random() < homeStrength;
            events.push({
                type: 'goal',
                minute: minute,
                team: isHomeGoal ? 'home' : 'away',
                player_name: isHomeGoal ? `${match.home_team_code} Player ${randInt(7, 11)}` : `${match.away_team_code} Player ${randInt(7, 11)}`,
                description: `Goal by ${isHomeGoal ? match.home_team_name : match.away_team_name}`,
                home_score: isHomeGoal ? 1 : 0,
                away_score: isHomeGoal ? 0 : 1
            });
        }
        
        // Card probability
        if (Math.random() < 0.015) {
            const isHomeCard = Math.random() < 0.5;
            const cardType = Math.random() < 0.85 ? 'yellow' : 'red';
            events.push({
                type: 'card',
                minute: minute,
                team: isHomeCard ? 'home' : 'away',
                player_name: isHomeCard ? `${match.home_team_code} Player ${randInt(1, 11)}` : `${match.away_team_code} Player ${randInt(1, 11)}`,
                description: `${cardType} card for ${isHomeCard ? match.home_team_name : match.away_team_name}`,
                home_score: 0,
                away_score: 0
            });
        }
        
        // Corner probability
        if (Math.random() < 0.08) {
            const isHomeCorner = Math.random() < homeStrength;
            events.push({
                type: 'corner',
                minute: minute,
                team: isHomeCorner ? 'home' : 'away',
                description: `Corner for ${isHomeCorner ? match.home_team_name : match.away_team_name}`,
                home_score: 0,
                away_score: 0
            });
        }
        
        // Halftime
        if (minute === 45) {
            events.push({
                type: 'halftime',
                minute: 45,
                team: null,
                description: 'Half time',
                home_score: 0,
                away_score: 0
            });
        }
        
        // Full time
        if (minute === 90) {
            events.push({
                type: 'fulltime',
                minute: 90,
                team: null,
                description: 'Full time',
                home_score: 0,
                away_score: 0
            });
        }
    }
    
    return events;
}

async function simulateLiveEvents() {
    console.log('🔴 [LIVE EVENTS] Starting live event simulation...');
    console.log('   Database matches:', database?.sport_matches?.length || 0);
    
    // Get live matches (status === 'live' or scheduled matches that should be live now)
    const now = new Date();
    const liveMatches = database.sport_matches.filter(m => {
        const kickoff = new Date(m.kickoff);
        return m.status === 'live' || 
               (m.status === 'scheduled' && kickoff <= now && (now - kickoff) < 2 * 60 * 60 * 1000);
    });
    
    console.log(`   Found ${liveMatches.length} live/upcoming matches`);
    liveMatches.forEach(m => {
        const kickoff = new Date(m.kickoff);
        const diff = Math.round((now - kickoff) / 60000);
        console.log(`   Match ${m.id}: ${m.home_team_name} vs ${m.away_team_name} - status: ${m.status}, kickoff: ${m.kickoff}, diff: ${diff} mins`);
    });
    
    for (const match of liveMatches) {
        if (match.status === 'scheduled') {
            // Start the match
            match.status = 'live';
            match.phase = 'live';
            match.updated_at = new Date().toISOString();
            console.log(`   🔴 Started: ${match.home_team_name} vs ${match.away_team_name}`);
            
            // Emit socket event if available
            if (global.io) {
                global.io.emit('sport_match_started', { match });
            }
        }
        
        // Simulate events
        const events = simulateMatchEvents(match);
        let homeScore = 0;
        let awayScore = 0;
        
        for (const event of events) {
            if (event.type === 'goal') {
                if (event.team === 'home') homeScore += event.home_score;
                else awayScore += event.away_score;
            }
            
            // Add to live events
            if (!database.sport_live_events) database.sport_live_events = [];
            database.sport_live_events.push({
                id: database.sport_live_events.length + 1,
                match_id: match.id,
                event_type: event.type,
                minute: event.minute,
                team: event.team,
                player_name: event.player_name,
                description: event.description,
                home_score: homeScore,
                away_score: awayScore,
                created_at: new Date().toISOString()
            });
            
            // Emit live event via socket
            if (global.io) {
                global.io.emit('sport_live_event', { 
                    event: { ...event, home_score: homeScore, away_score: awayScore }, 
                    match_id: match.id 
                });
            }
        }
        
        // Update match score
        match.home_score = homeScore;
        match.away_score = awayScore;
        
        // If match is finished (90+ mins passed), end it
        const kickoff = new Date(match.kickoff);
        const minsSinceKickoff = (now - kickoff) / 60000;
        if (minsSinceKickoff >= 90) {
            match.status = 'ended';
            match.phase = 'ended';
            match.winner = homeScore > awayScore ? 'home' : awayScore > homeScore ? 'away' : 'draw';
            console.log(`   ⏹️ Ended: ${match.home_team_name} ${homeScore}-${awayScore} ${match.away_team_name} (${match.winner})`);
            
            if (global.io) {
                global.io.emit('sport_match_ended', { match });
            }
        }
        
        match.updated_at = new Date().toISOString();
    }
    
    saveDatabase();
    console.log('🔴 [LIVE EVENTS] Simulation completed');
    return { matchesProcessed: liveMatches.length };
}

// ========================================
// AUTO SETTLE BETS FROM LIVE SCORES
// ========================================

function evaluateBet(bet, match, finalScore) {
    const { home_score, away_score } = finalScore;
    let result = 'lose';
    
    // Determine actual result
    let actualResult;
    if (home_score > away_score) actualResult = 'home';
    else if (away_score > home_score) actualResult = 'away';
    else actualResult = 'draw';
    
    const pick = bet.pick_key;
    const market = bet.market_key;
    
    // Winner market (1, X, 2)
    if (market === 'winner') {
        if ((pick === '1' && actualResult === 'home') ||
            (pick === 'X' && actualResult === 'draw') ||
            (pick === '2' && actualResult === 'away')) {
            result = 'win';
        }
    }
    // Double chance
    else if (market === 'chance') {
        if ((pick === '1X' && (actualResult === 'home' || actualResult === 'draw')) ||
            (pick === '12' && actualResult !== 'draw') ||
            (pick === 'X2' && (actualResult === 'draw' || actualResult === 'away'))) {
            result = 'win';
        }
    }
    // Goals Over/Under
    else if (market === 'goals') {
        const totalGoals = home_score + away_score;
        const line = parseFloat(pick.replace(/[OU]/, ''));
        if ((pick.startsWith('O') && totalGoals > line) ||
            (pick.startsWith('U') && totalGoals < line)) {
            result = 'win';
        }
    }
    // BTTS
    else if (market === 'btts') {
        const bothScored = home_score > 0 && away_score > 0;
        if ((pick === 'Y' && bothScored) || (pick === 'N' && !bothScored)) {
            result = 'win';
        }
    }
    // Corners (simplified - would need corner data)
    else if (market === 'corners') {
        // Simplified: assume total corners correlate with goals
        const estCorners = Math.round((home_score + away_score) * 5 + Math.random() * 6 + 4);
        const line = parseFloat(pick.replace(/[OU]/, ''));
        if ((pick.startsWith('O') && estCorners > line) ||
            (pick.startsWith('U') && estCorners < line)) {
            result = 'win';
        }
    }
    // Cards (simplified)
    else if (market === 'cards') {
        const estCards = Math.round((home_score + away_score) * 1.5 + Math.random() * 3 + 1);
        const line = parseFloat(pick.replace(/[OU]/, ''));
        if ((pick.startsWith('O') && estCards > line) ||
            (pick.startsWith('U') && estCards < line)) {
            result = 'win';
        }
    }
    
    return result;
}

async function autoSettleMatches() {
    console.log('✅ [AUTO SETTLE] Checking matches for settlement...');
    
    // Get ended matches that haven't been settled
    const endedMatches = database.sport_matches.filter(m => 
        m.status === 'ended' && 
        !database.sport_results.some(r => r.match_id === m.id)
    );
    
    console.log(`   Found ${endedMatches.length} ended matches to settle`);
    
    let settledCount = 0;
    let totalBetsSettled = 0;
    let totalPayout = 0;
    
    for (const match of endedMatches) {
        const finalScore = { home_score: match.home_score, away_score: match.away_score };
        const winner = match.winner || (match.home_score > match.away_score ? 'home' : match.away_score > match.home_score ? 'away' : 'draw');
        
        // Create result record
        if (!database.sport_results) database.sport_results = [];
        database.sport_results.push({
            id: database.sport_results.length + 1,
            match_id: match.id,
            home_score: match.home_score,
            away_score: match.away_score,
            winner: winner,
            half_time_home_score: Math.round(match.home_score * 0.4),
            half_time_away_score: Math.round(match.away_score * 0.4),
            corners_home: Math.round((match.home_score + 1) * 3),
            corners_away: Math.round((match.away_score + 1) * 3),
            cards_yellow_home: Math.floor(Math.random() * 3),
            cards_yellow_away: Math.floor(Math.random() * 3),
            cards_red_home: 0,
            cards_red_away: 0,
            handballs_home: 0,
            handballs_away: 0,
            stats_json: JSON.stringify({ 
                auto_settled: true, 
                settled_at: new Date().toISOString(),
                final_score: finalScore 
            }),
            settled_at: new Date().toISOString(),
            settled_by: 'auto'
        });
        
        // Update match
        match.status = 'settled';
        match.settled_at = new Date().toISOString();
        match.updated_at = new Date().toISOString();
        
        // Settle all open bets for this match
        const matchBets = database.sport_bets.filter(b => b.match_id === match.id && b.status === 'open');
        
        for (const bet of matchBets) {
            const result = evaluateBet(bet, match, finalScore);
            
            bet.status = result === 'win' ? 'won' : 'lost';
            bet.result = result;
            bet.settled_at = new Date().toISOString();
            
            if (result === 'win') {
                bet.ret = Math.round(bet.stake * bet.odds_value * 100) / 100;
                totalPayout += bet.ret;
            }
            
            totalBetsSettled++;
        }
        
        settledCount++;
        console.log(`   ✅ Settled: ${match.home_team_name} ${match.home_score}-${match.away_score} ${match.away_team_name} - ${matchBets.length} bets`);
        
        // Emit socket event
        if (global.io) {
            global.io.emit('sport_match_settled', { 
                match, 
                result: { home_score: match.home_score, away_score: match.away_score, winner },
                settled_bets: matchBets.length
            });
        }
    }
    
    // Process winnings - credit user balances
    const wonBets = database.sport_bets.filter(b => b.status === 'won' && !b.credited);
    for (const bet of wonBets) {
        // Find user and credit balance
        const user = database.users.find(u => u.id === bet.user_id);
        if (user) {
            const winAmount = bet.ret || Math.round(bet.stake * bet.odds_value * 100) / 100;
            user.balance = (user.balance || 0) + winAmount;
            
            // Add transaction
            if (!database.transactions) database.transactions = [];
            database.transactions.push({
                id: database.transactions.length + 1,
                user_id: user.id,
                transaction_type: 'win',
                fund_type: 'sport-prediction',
                amount: winAmount,
                description: `Sport prediction win - ${bet.label} @ ${bet.odds_value}`,
                balance_before: user.balance - winAmount,
                balance_after: user.balance,
                created_at: new Date().toISOString()
            });
            
            bet.credited = true;
        }
    }
    
    saveDatabase();
    
    console.log(`\n✅ [AUTO SETTLE] Completed!`);
    console.log(`   Matches settled: ${settledCount}`);
    console.log(`   Bets settled: ${totalBetsSettled}`);
    console.log(`   Total payout: ${totalPayout.toFixed(2)}`);
    
    return { settledCount, totalBetsSettled, totalPayout };
}

// ========================================
// COMPLETE LIVE CYCLE (for cron)
// ========================================

async function runLiveCycle() {
    console.log('\n🔄 [LIVE CYCLE] Starting complete live cycle...\n');
    
    await simulateLiveEvents();
    await autoSettleMatches();
    
    console.log('\n🔄 [LIVE CYCLE] Completed\n');
    return { success: true };
}

module.exports = { 
    syncFromGlobalBettingSites, 
    syncLeague, 
    dailySync, 
    weeklySync,
    simulateLiveEvents,
    autoSettleMatches,
    runLiveCycle,
    evaluateBet,
    setDatabase,
    REAL_LEAGUES,
    LEAGUE_TEAMS,
    MARKETS
};