const crypto = require('crypto');
const express = require('express');
const ticketExpiry = require('./unclaimed-ticket-expiry');
const cashierGameWallet = require('./cashier-game-wallet');

const ROUND_MS = 120_000;
const BET_MS = 80_000;
const LIVE_MS = 30_000;
const RESULT_MS = ROUND_MS - BET_MS - LIVE_MS;
const LEGACY_ROUND_MS = 101_000;
const LEGACY_BET_MS = 80_000;
const LEGACY_LIVE_MS = 15_000;
const DEFAULT_CASHIER_ROUND_SECONDS = 120;
const MIN_CASHIER_ROUND_SECONDS = 31;
const MAX_STAKE = 1_000_000;
const MIN_STAKE = 1;
const ROUND_EPOCH = Date.UTC(2026, 0, 1);
const MAX_TICKET_SELECTIONS = 8;

const LEAGUES = [
    { code: 'EPL', name: 'English Premier League', clubs: ['Arsenal','Liverpool','Man City','Chelsea','Tottenham','Man United','Newcastle','Aston Villa','Brighton','West Ham','Crystal Palace','Fulham','Brentford','Nottm Forest','Everton'] },
    { code: 'LLG', name: 'Spain LaLiga', clubs: ['Real Madrid','Barcelona','Atletico','Athletic','Real Sociedad','Betis','Sevilla','Valencia','Villarreal','Girona','Osasuna','Celta Vigo','Getafe','Mallorca','Alaves'] },
    { code: 'ISA', name: 'Italian Serie A', clubs: ['Inter','AC Milan','Juventus','Napoli','Roma','Lazio','Atalanta','Fiorentina','Bologna','Torino','Udinese','Genoa','Como','Verona','Empoli'] },
    { code: 'UCL', name: 'Champions League', clubs: ['Real Madrid','Barcelona','Man City','Bayern','PSG','Inter','AC Milan','Juventus','Benfica','Porto','Dortmund','Leverkusen','Celtic','Olympiacos','Galatasaray'] },
    { code: 'AFC', name: 'Africa Cup', clubs: ['Egypt','Morocco','Senegal','Nigeria','Algeria','Tunisia','Ghana','Ivory Coast','Cameroon','Kenya','South Africa','Ethiopia','Angola','Mali','DR Congo'] },
    { code: 'WCD', name: 'World Cup', clubs: ['Argentina','Brazil','France','England','Spain','Germany','Portugal','Netherlands','Belgium','Italy','Croatia','Uruguay','USA','Japan','Mexico'] },
    { code: 'EPH', name: 'Ethiopian Premier League', clubs: ['St George','Fasil Kenema','Ethiopian Coffee','Adama City','Hawassa City','Sidama Coffee','Wolkite City','Bahir Dar City','Ethiopian Insurance','Wolaita Dicha','Mekelle 70 Enderta','Hadiya Hossana','Dire Dawa City','Shire Endaselassie','Jimma Aba Jifar'] }
];

async function ensureSchema(db) {
    await ticketExpiry.ensureSchema(db);
    await db.query('ALTER TABLE agent_cashiers ADD COLUMN IF NOT EXISTS float_balance REAL NOT NULL DEFAULT 0 CHECK(float_balance >= 0)');
    await db.query(`
        CREATE TABLE IF NOT EXISTS cashier_virtual_football_rounds (
            round INTEGER PRIMARY KEY,
            started_at BIGINT NOT NULL,
            matches_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_virtual_football_clock_state (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            transition_at BIGINT NOT NULL,
            transition_round INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS game_control (
            game_name TEXT PRIMARY KEY,
            enabled INTEGER DEFAULT 1,
            visible INTEGER DEFAULT 1,
            health_status TEXT DEFAULT 'healthy',
            bonus_budget REAL DEFAULT 0,
            timer_duration_seconds INTEGER NOT NULL DEFAULT 60,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS cashier_virtual_football_tickets (
            id BIGSERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            ticket_code TEXT NOT NULL UNIQUE,
            request_id TEXT NOT NULL,
            round INTEGER NOT NULL,
            stake REAL NOT NULL,
            total_odds REAL NOT NULL,
            payout REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','won','lost','paid')),
            redeemed_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(cashier_id, request_id)
        );
        CREATE TABLE IF NOT EXISTS cashier_virtual_football_selections (
            id BIGSERIAL PRIMARY KEY,
            ticket_id BIGINT NOT NULL,
            match_id TEXT NOT NULL,
            league_code TEXT NOT NULL,
            market_key TEXT NOT NULL,
            pick_key TEXT NOT NULL,
            pick_label TEXT NOT NULL,
            odds REAL NOT NULL,
            result TEXT,
            FOREIGN KEY(ticket_id) REFERENCES cashier_virtual_football_tickets(id)
        );
        CREATE INDEX IF NOT EXISTS idx_cashier_vf_tickets
            ON cashier_virtual_football_tickets(cashier_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_cashier_vf_ticket_selections
            ON cashier_virtual_football_selections(ticket_id, id);
        CREATE TABLE IF NOT EXISTS cashier_virtual_football_ledger (
            id BIGSERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            ticket_id BIGINT,
            entry_type TEXT NOT NULL CHECK(entry_type IN ('stake','payout')),
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            actor_name TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);
    await db.query('ALTER TABLE game_control ADD COLUMN IF NOT EXISTS timer_duration_seconds INTEGER NOT NULL DEFAULT 60');
    const clockResult = await db.query('SELECT id FROM cashier_virtual_football_clock_state WHERE id = 1');
    const clockState = clockResult.rows[0];
    if (!clockState) {
        const legacyClock = roundClock(Date.now(), LEGACY_ROUND_MS, LEGACY_BET_MS, LEGACY_LIVE_MS);
        await db.query(`INSERT INTO cashier_virtual_football_clock_state (id, transition_at, transition_round)
            VALUES (1, $1::bigint, $2::integer) ON CONFLICT DO NOTHING`,
        [legacyClock.startedAt + LEGACY_ROUND_MS, legacyClock.round + 1]);
    }
}

async function cashierRoundTiming(db) {
    const result = await db.query(`SELECT timer_duration_seconds FROM game_control
        WHERE game_name = 'virtual-football-cashier'`);
    const row = result.rows[0];
    const configuredSeconds = Number(row && row.timer_duration_seconds);
    const roundDurationMs = Number.isInteger(configuredSeconds) &&
        configuredSeconds >= MIN_CASHIER_ROUND_SECONDS && configuredSeconds <= 3600
        ? configuredSeconds * 1000
        : DEFAULT_CASHIER_ROUND_SECONDS * 1000;
    const betDurationMs = Math.floor(roundDurationMs * 2 / 3);
    const liveDurationMs = Math.floor(roundDurationMs / 4);
    return {
        roundDurationMs,
        betDurationMs,
        liveDurationMs,
        resultDurationMs: roundDurationMs - betDurationMs - liveDurationMs
    };
}

function roundClock(now = Date.now(), roundDuration = ROUND_MS, betDuration = BET_MS, liveDuration = LIVE_MS) {
    const elapsed = Math.max(0, now - ROUND_EPOCH);
    const round = Math.floor(elapsed / roundDuration) + 1;
    const startedAt = ROUND_EPOCH + (round - 1) * roundDuration;
    const roundElapsed = now - startedAt;
    const betting = roundElapsed < betDuration;
    const playing = !betting && roundElapsed < betDuration + liveDuration;
    return {
        round,
        startedAt,
        phase: betting ? 'bet' : playing ? 'live' : 'result',
        phaseEndsAt: startedAt + (betting ? betDuration : playing ? betDuration + liveDuration : roundDuration),
        betClosesAt: startedAt + betDuration,
        roundDurationMs: roundDuration,
        betDurationMs: betDuration,
        liveDurationMs: liveDuration,
        now
    };
}

async function cashierRoundClock(db, now = Date.now()) {
    const timing = await cashierRoundTiming(db);
    const transitionResult = await db.query(`SELECT transition_at, transition_round
        FROM cashier_virtual_football_clock_state WHERE id = 1`);
    const transition = transitionResult.rows[0];
    if (!transition || now < Number(transition.transition_at)) {
        return roundClock(now, LEGACY_ROUND_MS, LEGACY_BET_MS, LEGACY_LIVE_MS);
    }
    const elapsed = now - Number(transition.transition_at);
    const roundIndex = Math.floor(elapsed / timing.roundDurationMs);
    const startedAt = Number(transition.transition_at) + roundIndex * timing.roundDurationMs;
    const roundElapsed = now - startedAt;
    const betting = roundElapsed < timing.betDurationMs;
    const playing = !betting && roundElapsed < timing.betDurationMs + timing.liveDurationMs;
    return {
        round: Number(transition.transition_round) + roundIndex,
        startedAt,
        phase: betting ? 'bet' : playing ? 'live' : 'result',
        phaseEndsAt: startedAt + (betting
            ? timing.betDurationMs
            : playing ? timing.betDurationMs + timing.liveDurationMs : timing.roundDurationMs),
        betClosesAt: startedAt + timing.betDurationMs,
        ...timing,
        now
    };
}

async function storedRoundClock(db, round, now = Date.now()) {
    const storedResult = await db.query('SELECT started_at FROM cashier_virtual_football_rounds WHERE round = $1::integer', [round]);
    const stored = storedResult.rows[0];
    if (stored) return { round, startedAt: Number(stored.started_at), now };
    const transitionResult = await db.query(`SELECT transition_at, transition_round
        FROM cashier_virtual_football_clock_state WHERE id = 1`);
    const transition = transitionResult.rows[0];
    const timing = transition && round >= Number(transition.transition_round)
        ? await cashierRoundTiming(db)
        : null;
    const startedAt = transition && round >= Number(transition.transition_round)
        ? Number(transition.transition_at) +
            (round - Number(transition.transition_round)) * timing.roundDurationMs
        : ROUND_EPOCH + (round - 1) * LEGACY_ROUND_MS;
    return { round, startedAt, now };
}

function secureRandom() {
    return crypto.randomInt(0, 1_000_000_000) / 1_000_000_000;
}

function poisson(lambda) {
    const limit = Math.exp(-lambda);
    let k = 0;
    let product = 1;
    do {
        k += 1;
        product *= Math.max(secureRandom(), Number.EPSILON);
    } while (product > limit);
    return k - 1;
}

function rating(name) {
    let hash = 0;
    for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return 70 + hash % 15;
}

function odds(probability) {
    return Math.max(1.01, Math.round(100 / (probability * 1.08)) / 100);
}

function poissonProbability(lambda, goals) {
    let probability = Math.exp(-lambda);
    for (let count = 1; count <= goals; count += 1) probability *= lambda / count;
    return probability;
}

function poissonUnderProbability(lambda, line) {
    const maxGoals = Math.floor(line);
    let total = 0;
    for (let goals = 0; goals <= maxGoals; goals += 1) total += poissonProbability(lambda, goals);
    return total;
}

const CORRECT_SCORE_GRID = Array.from({ length: 9 }, (_, homeGoals) =>
    Array.from({ length: 9 }, (_, awayGoals) => [homeGoals, awayGoals])
).flat();

function makeOdds(match) {
    const difference = (match.home.rating - match.away.rating) / 100;
    const homeChance = Math.min(.72, Math.max(.18, .46 + difference * .65));
    const awayChance = Math.min(.68, Math.max(.14, .30 - difference * .65));
    const drawChance = Math.max(.12, 1 - homeChance - awayChance);
    const rates = {
        home: Math.min(3.1, Math.max(.35, 1.45 + difference * .95)),
        away: Math.min(2.7, Math.max(.22, 1.12 - difference * .95))
    };
    const totalRate = rates.home + rates.away;
    const goalLines = [];
    for (let halfGoals = 1; halfGoals <= 15; halfGoals += 2) {
        const line = halfGoals / 2;
        const underProbability = poissonUnderProbability(totalRate, line);
        const key = String(halfGoals * 5).padStart(2, '0');
        goalLines.push(
            { key: `O${key}`, label: `Over ${line.toFixed(1)} Goals`, odds: odds(1 - underProbability) },
            { key: `U${key}`, label: `Under ${line.toFixed(1)} Goals`, odds: odds(underProbability) }
        );
    }
    const btts = (1 - Math.exp(-rates.home)) * (1 - Math.exp(-rates.away));
    const homeScores = 1 - Math.exp(-rates.home);
    const awayScores = 1 - Math.exp(-rates.away);
    const oddGoals = (1 - Math.exp(-2 * totalRate)) / 2;
    const over15 = 1 - poissonUnderProbability(totalRate, 1.5);
    const over25 = 1 - poissonUnderProbability(totalRate, 2.5);
    const under25 = poissonUnderProbability(totalRate, 2.5);
    return {
        winner: [
            { key: '1', label: '1 ' + match.home.name, odds: odds(homeChance) },
            { key: 'X', label: 'X Draw', odds: odds(drawChance) },
            { key: '2', label: '2 ' + match.away.name, odds: odds(awayChance) }
        ],
        chance: [
            { key: '1X', label: '1X Home or Draw', odds: odds(homeChance + drawChance) },
            { key: '12', label: '12 Home or Away', odds: odds(homeChance + awayChance) },
            { key: 'X2', label: 'X2 Draw or Away', odds: odds(drawChance + awayChance) }
        ],
        goals: goalLines,
        btts: [
            { key: 'Y', label: 'Both Teams to Score — Yes', odds: odds(btts) },
            { key: 'N', label: 'Both Teams to Score — No', odds: odds(1 - btts) }
        ],
        homeGoals: [
            { key: 'O05', label: `${match.home.name} Over 0.5 Goals`, odds: odds(homeScores) },
            { key: 'U05', label: `${match.home.name} Under 0.5 Goals`, odds: odds(1 - homeScores) },
            { key: 'O15', label: `${match.home.name} Over 1.5 Goals`, odds: odds(1 - poissonUnderProbability(rates.home, 1.5)) },
            { key: 'U15', label: `${match.home.name} Under 1.5 Goals`, odds: odds(poissonUnderProbability(rates.home, 1.5)) },
            { key: 'O25', label: `${match.home.name} Over 2.5 Goals`, odds: odds(1 - poissonUnderProbability(rates.home, 2.5)) },
            { key: 'U25', label: `${match.home.name} Under 2.5 Goals`, odds: odds(poissonUnderProbability(rates.home, 2.5)) }
        ],
        awayGoals: [
            { key: 'O05', label: `${match.away.name} Over 0.5 Goals`, odds: odds(awayScores) },
            { key: 'U05', label: `${match.away.name} Under 0.5 Goals`, odds: odds(1 - awayScores) },
            { key: 'O15', label: `${match.away.name} Over 1.5 Goals`, odds: odds(1 - poissonUnderProbability(rates.away, 1.5)) },
            { key: 'U15', label: `${match.away.name} Under 1.5 Goals`, odds: odds(poissonUnderProbability(rates.away, 1.5)) },
            { key: 'O25', label: `${match.away.name} Over 2.5 Goals`, odds: odds(1 - poissonUnderProbability(rates.away, 2.5)) },
            { key: 'U25', label: `${match.away.name} Under 2.5 Goals`, odds: odds(poissonUnderProbability(rates.away, 2.5)) }
        ],
        correctScore: CORRECT_SCORE_GRID.map(([homeGoals, awayGoals]) => ({
            key: `${homeGoals}-${awayGoals}`,
            label: `${homeGoals} - ${awayGoals}`,
            odds: Math.min(999.99, odds(poissonProbability(rates.home, homeGoals) * poissonProbability(rates.away, awayGoals)))
        })),
        popular: [
            { key: 'O15', label: 'Over 1.5 Total Goals', odds: odds(over15) },
            { key: 'O25', label: 'Over 2.5 Total Goals', odds: odds(over25) },
            { key: 'U25', label: 'Under 2.5 Total Goals', odds: odds(under25) },
            { key: 'Y', label: 'Both Teams to Score — Yes', odds: odds(btts) },
            { key: 'N', label: 'Both Teams to Score — No', odds: odds(1 - btts) },
            { key: 'O', label: 'Odd Total Goals', odds: odds(oddGoals) },
            { key: 'E', label: 'Even Total Goals', odds: odds(1 - oddGoals) },
            { key: 'H0', label: 'Home Team Clean Sheet', odds: odds(1 - awayScores) },
            { key: 'A0', label: 'Away Team Clean Sheet', odds: odds(1 - homeScores) }
        ]
    };
}

function buildRound(clock) {
    const matches = [];
    for (const league of LEAGUES) {
        const pool = league.clubs.map(name => ({ name, rating: rating(name) }));
        for (let index = pool.length - 1; index > 0; index -= 1) {
            const swap = crypto.randomInt(0, index + 1);
            [pool[index], pool[swap]] = [pool[swap], pool[index]];
        }
        for (let index = 0; index < 7; index += 1) {
            const home = pool[index * 2];
            const away = pool[index * 2 + 1];
            const difference = (home.rating - away.rating) / 100;
            const rates = {
                home: Math.min(3.1, Math.max(.35, 1.45 + difference * .95)),
                away: Math.min(2.7, Math.max(.22, 1.12 - difference * .95))
            };
            const match = {
                id: `${clock.round}-${league.code}-${index + 1}`,
                round: clock.round,
                leagueCode: league.code,
                leagueName: league.name,
                home: { ...home },
                away: { ...away },
                homeGoals: poisson(rates.home),
                awayGoals: poisson(rates.away),
                odds: null
            };
            match.odds = makeOdds(match);
            matches.push(match);
        }
    }
    return matches;
}

async function getRound(db, clock) {
    let result = await db.query('SELECT matches_json FROM cashier_virtual_football_rounds WHERE round = $1::integer', [clock.round]);
    let row = result.rows[0];
    if (!row) {
        const matches = buildRound(clock);
        await db.query(`INSERT INTO cashier_virtual_football_rounds (round, started_at, matches_json)
            VALUES ($1::integer, $2::bigint, $3::text) ON CONFLICT DO NOTHING`,
        [clock.round, clock.startedAt, JSON.stringify(matches)]);
        result = await db.query('SELECT matches_json FROM cashier_virtual_football_rounds WHERE round = $1::integer', [clock.round]);
        row = result.rows[0];
    }
    let matches;
    try {
        matches = JSON.parse(row.matches_json);
    } catch (error) {
        console.error('Cashier Virtual Football round data is invalid:', error.message);
        throw new Error('Virtual Football round data is unavailable.');
    }
    matches.forEach(match => {
        const hasCurrentMarkets = match.odds && match.odds.homeGoals && match.odds.correctScore &&
            match.odds.correctScore.some(option => option.key === '0-0') && match.odds.popular &&
            match.odds.popular.some(option => option.key === 'O15') &&
            match.odds.goals && match.odds.goals.some(option => option.key === 'O05');
        if (!hasCurrentMarkets) match.odds = makeOdds(match);
    });
    return matches;
}

function animationHash(value) {
    let hash = 0;
    for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return hash;
}

function liveMatchState(match, clock) {
    const betDurationMs = Number(clock.betDurationMs) || BET_MS;
    const liveDurationMs = Number(clock.liveDurationMs) || LIVE_MS;
    const elapsed = Math.max(0, Math.min(liveDurationMs - 1, clock.now - (clock.startedAt + betDurationMs)));
    const minute = Math.min(30, Math.floor(elapsed / liveDurationMs * 30) + 1);
    const halfMinute = minute <= 15 ? minute : minute - 15;
    const half = minute <= 15 ? 'FIRST HALF' : 'SECOND HALF';
    const events = [];
    const addGoalEvents = (count, side) => {
        for (let index = 0; index < count; index += 1) {
            const goalMinute = animationHash(`${match.id}:${side}:goal:${index}`) % 30 + 1;
            events.push({
                id: `${match.id}:${side}:goal:${index}`,
                minute: goalMinute,
                type: 'goal',
                side,
                team: match[side].name,
                label: `GOAL! ${match[side].name}`
            });
        }
    };
    addGoalEvents(match.homeGoals, 'home');
    addGoalEvents(match.awayGoals, 'away');

    const activityTypes = ['attack', 'shot', 'corner', 'save', 'offside', 'free_kick',
        'yellow_card', 'yellow_card', 'penalty', 'substitution', 'injury'];
    Array.from({ length: 30 }, (_, index) => index + 1).forEach(activityMinute => {
        const hash = animationHash(`${match.id}:activity:${activityMinute}`);
        const side = hash % 2 === 0 ? 'home' : 'away';
        const type = hash % 37 === 0 ? 'red_card' : activityTypes[Math.floor(hash / 2) % activityTypes.length];
        const labels = {
            attack: 'dangerous attack',
            shot: 'shot on goal',
            corner: 'corner kick',
            save: 'great save',
            offside: 'offside',
            free_kick: 'free kick',
            yellow_card: 'yellow card',
            red_card: 'RED CARD',
            penalty: 'penalty awarded',
            substitution: 'substitution',
            injury: 'player injury'
        };
        events.push({
            id: `${match.id}:activity:${activityMinute}`,
            minute: activityMinute,
            type,
            side,
            team: match[side].name,
            label: `${match[side].name} ${labels[type]}`
        });
    });

    const visibleEvents = events
        .filter(event => event.minute <= minute)
        .sort((first, second) => first.minute - second.minute || first.id.localeCompare(second.id));
    return {
        minute,
        half,
        halfMinute,
        homeGoals: visibleEvents.filter(event => event.type === 'goal' && event.side === 'home').length,
        awayGoals: visibleEvents.filter(event => event.type === 'goal' && event.side === 'away').length,
        homeYellowCards: visibleEvents.filter(event => event.type === 'yellow_card' && event.side === 'home').length,
        awayYellowCards: visibleEvents.filter(event => event.type === 'yellow_card' && event.side === 'away').length,
        homeRedCards: visibleEvents.filter(event => event.type === 'red_card' && event.side === 'home').length,
        awayRedCards: visibleEvents.filter(event => event.type === 'red_card' && event.side === 'away').length,
        events: visibleEvents
    };
}

function safeRoundResponse(clock, matches) {
    const mayShowResults = clock.phase === 'result';
    const publicMatches = matches.map(match => ({
        ...match,
        homeGoals: mayShowResults ? match.homeGoals : null,
        awayGoals: mayShowResults ? match.awayGoals : null,
        live: clock.phase === 'live' ? liveMatchState(match, clock) : null
    }));
    return {
        success: true,
        round: clock.round,
        phase: clock.phase,
        serverNow: clock.now,
        startedAt: clock.startedAt,
        betClosesAt: clock.betClosesAt,
        phaseEndsAt: clock.phaseEndsAt,
        duration: clock.roundDurationMs,
        matches: publicMatches
    };
}

async function makeTicketCode(db) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const code = String(crypto.randomInt(1, 10)) +
            Array.from({ length: 18 }, () => String(crypto.randomInt(0, 10))).join('');
        const result = await db.query('SELECT 1 FROM cashier_virtual_football_tickets WHERE ticket_code = $1::text', [code]);
        if (!result.rows.length) return code;
    }
    throw new Error('Could not generate a unique ticket number.');
}

function selectionHit(selection, match) {
    const home = match.homeGoals;
    const away = match.awayGoals;
    switch (selection.market_key) {
        case 'winner':
            return selection.pick_key === '1' ? home > away : selection.pick_key === 'X' ? home === away : home < away;
        case 'chance':
            return selection.pick_key === '1X' ? home >= away : selection.pick_key === '12' ? home !== away : home <= away;
        case 'goals':
            if (!/^[OU](05|15|25|35|45|55|65|75)$/.test(selection.pick_key)) return false;
            return selection.pick_key[0] === 'O'
                ? home + away > Number(selection.pick_key.slice(1)) / 10
                : home + away < Number(selection.pick_key.slice(1)) / 10;
        case 'btts':
            return selection.pick_key === 'Y' ? home > 0 && away > 0 : home === 0 || away === 0;
        case 'homeGoals':
            if (!/^[OU](05|15|25)$/.test(selection.pick_key)) return false;
            return selection.pick_key[0] === 'O'
                ? home > Number(selection.pick_key.slice(1)) / 10
                : home < Number(selection.pick_key.slice(1)) / 10;
        case 'awayGoals':
            if (!/^[OU](05|15|25)$/.test(selection.pick_key)) return false;
            return selection.pick_key[0] === 'O'
                ? away > Number(selection.pick_key.slice(1)) / 10
                : away < Number(selection.pick_key.slice(1)) / 10;
        case 'correctScore':
            return /^(?:[0-8])-(?:[0-8])$/.test(selection.pick_key) &&
                selection.pick_key === `${home}-${away}`;
        case 'popular':
            if (selection.pick_key === 'O15') return home + away >= 2;
            if (selection.pick_key === 'O25') return home + away >= 3;
            if (selection.pick_key === 'U25') return home + away <= 2;
            if (selection.pick_key === 'Y') return home > 0 && away > 0;
            if (selection.pick_key === 'N') return home === 0 || away === 0;
            if (selection.pick_key === 'O') return (home + away) % 2 === 1;
            if (selection.pick_key === 'E') return (home + away) % 2 === 0;
            if (selection.pick_key === 'H0') return away === 0;
            if (selection.pick_key === 'A0') return home === 0;
            return false;
        default:
            return false;
    }
}

function createCashierVirtualFootballRouter({ db, getCashierFromRequest }) {
    const schemaReady = Promise.resolve().then(async () => {
        await ensureSchema(db);
        await cashierGameWallet.ensureSchema(db);
    });
    const router = express.Router();
    router.use(express.json({ limit: '32kb' }));
    router.use((req, res, next) => {
        schemaReady.then(() => next()).catch(error => {
            console.error('Cashier Virtual Football database initialization failed:', error.message);
            if (!res.headersSent) res.status(500).json({ success: false, message: 'Cashier Virtual Football is unavailable.' });
        });
    });
    router.use(async (req, res, next) => {
        try {
            const cashier = await getCashierFromRequest(req);
            if (!cashier) return res.status(401).json({ success: false, message: 'Sign in to continue.' });
            req.cashier = cashier;
            next();
        } catch (error) {
            console.error('Could not authorize cashier Virtual Football request:', error.message);
            res.status(500).json({ success: false, message: 'Could not verify cashier session.' });
        }
    });

    router.get('/session', async (req, res) => {
        try {
            const result = await db.query(`SELECT id, full_name, username, shop_name, location, float_balance, status
                FROM agent_cashiers WHERE id = $1::bigint`, [req.cashier.id]);
            const cashier = result.rows[0];
            if (!cashier) return res.status(404).json({ success: false, message: 'Cashier account not found.' });
            const wallet = await cashierGameWallet.getCashierWallet(db, req.cashier.id, 'virtual-football');
            res.set('Cache-Control', 'no-store');
            return res.json({
                success: true,
                cashier: { ...cashier, walletMode: wallet.walletMode, packageBalance: wallet.packageBalance }
            });
        } catch (error) {
            console.error('Could not load cashier Virtual Football session:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load cashier account.' });
        }
    });

    router.get('/round', async (req, res) => {
        try {
            const clock = await cashierRoundClock(db);
            res.set('Cache-Control', 'no-store');
            return res.json(safeRoundResponse(clock, await getRound(db, clock)));
        } catch (error) {
            console.error('Could not load cashier Virtual Football round:', error.message);
            res.status(500).json({ success: false, message: 'Could not load the current football round.' });
        }
    });

    async function sendRoundResults(roundRow, clock, res) {
        if (!roundRow) return res.status(404).json({ success: false, message: 'No completed Virtual Football results were found.' });
        if (Number(roundRow.started_at) > clock.startedAt ||
            (Number(roundRow.started_at) === clock.startedAt && clock.phase !== 'result')) {
            return res.status(409).json({ success: false, message: 'Results for this round are not available yet.' });
        }
        try {
            const matches = await getRound(db, {
                round: Number(roundRow.round),
                startedAt: Number(roundRow.started_at),
                now: clock.now
            });
            res.set('Cache-Control', 'no-store');
            return res.json({
                success: true,
                round: Number(roundRow.round),
                matches: matches.map(match => ({
                    matchId: match.id,
                    leagueCode: match.leagueCode,
                    leagueName: match.leagueName,
                    home: match.home.name,
                    away: match.away.name,
                    homeGoals: match.homeGoals,
                    awayGoals: match.awayGoals
                }))
            });
        } catch (error) {
            console.error('Could not load cashier Virtual Football round results:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load results for this round.' });
        }
    }

    router.get('/round-results/latest', async (req, res) => {
        try {
            const clock = await cashierRoundClock(db);
            if (clock.phase === 'result') await getRound(db, clock);
            const rowResult = await db.query(`SELECT round, started_at
                FROM cashier_virtual_football_rounds
                WHERE started_at < $1::bigint OR (started_at = $1::bigint AND $2::text = 'result')
                ORDER BY started_at DESC LIMIT 1`, [clock.startedAt, clock.phase]);
            return await sendRoundResults(rowResult.rows[0], clock, res);
        } catch (error) {
            console.error('Could not find the latest cashier Virtual Football results:', error.message);
            return res.status(500).json({ success: false, message: 'Could not find the latest round results.' });
        }
    });

    router.get('/round-results/:roundId', async (req, res) => {
        const roundId = String(req.params.roundId || '').trim();
        if (!/^[1-9]\d{0,14}$/.test(roundId)) {
            return res.status(400).json({ success: false, message: 'Enter a valid Virtual Football round number.' });
        }
        try {
            const clock = await cashierRoundClock(db);
            const result = await db.query(`SELECT round, started_at
                FROM cashier_virtual_football_rounds WHERE round = $1::integer`, [Number(roundId)]);
            const roundRow = result.rows[0];
            if (!roundRow) return res.status(404).json({ success: false, message: 'No results were found for that round number.' });
            return await sendRoundResults(roundRow, clock, res);
        } catch (error) {
            console.error('Could not check cashier Virtual Football round results:', error.message);
            return res.status(500).json({ success: false, message: 'Could not check results for that round.' });
        }
    });

    router.post('/tickets', async (req, res) => {
        const body = req.body || {};
        const selections = body.selections;
        const stake = Number(body.stake);
        const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
        if (!Number.isFinite(stake) || stake < MIN_STAKE || stake > MAX_STAKE ||
            Math.round(stake * 100) !== stake * 100 ||
            !/^[a-zA-Z0-9._:-]{8,100}$/.test(requestId) ||
            !Array.isArray(selections) || selections.length < 1 || selections.length > MAX_TICKET_SELECTIONS) {
            return res.status(400).json({ success: false, message: 'Enter a valid stake and one to eight selections.' });
        }
        const client = await db.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const activeResult = await client.query(`SELECT id, status, float_balance FROM agent_cashiers
                WHERE id = $1::bigint FOR UPDATE`, [req.cashier.id]);
            const active = activeResult.rows[0];
            if (!active || active.status !== 'active') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(403).json({ success: false, message: 'Cashier account is not active.' });
            }
            const existingResult = await client.query(`SELECT id, ticket_code, stake, total_odds, status
                FROM cashier_virtual_football_tickets WHERE cashier_id = $1::bigint AND request_id = $2::text`,
            [req.cashier.id, requestId]);
            const existing = existingResult.rows[0];
            if (existing) {
                await client.query('COMMIT');
                transactionStarted = false;
                const wallet = await cashierGameWallet.getCashierWallet(db, req.cashier.id, 'virtual-football');
                return res.json({
                    success: true,
                    ticket: {
                        ticketCode: existing.ticket_code,
                        stake: Number(existing.stake),
                        odds: Number(existing.total_odds),
                        status: existing.status
                    },
                    balance: Number(active.float_balance),
                    walletMode: wallet.walletMode,
                    packageBalance: wallet.packageBalance
                });
            }
            const clock = await cashierRoundClock(client);
            if (clock.phase !== 'bet') {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'Betting is closed for this round.' });
            }
            const matches = await getRound(client, clock);
            const byId = new Map(matches.map(match => [match.id, match]));
            const verified = selections.map(selection => {
                const match = byId.get(String(selection.matchId || ''));
                const market = match && match.odds[String(selection.marketKey || '')];
                const option = market && market.find(candidate => candidate.key === String(selection.pickKey || ''));
                if (!match || !option || match.round !== clock.round) return null;
                return { match, marketKey: String(selection.marketKey), option };
            });
            if (verified.some(selection => !selection)) {
                await client.query('ROLLBACK');
                transactionStarted = false;
                return res.status(400).json({ success: false, message: 'One or more selections are invalid or no longer available.' });
            }
            const totalOdds = verified.reduce((total, selection) => total * selection.option.odds, 1);
            const ticketCode = await makeTicketCode(client);
            const packageCharge = await cashierGameWallet.deductPackageStake(client, {
                cashierId: req.cashier.id,
                gameKey: 'virtual-football',
                amount: stake,
                actorName: req.cashier.username,
                description: `Virtual Football ticket stake · round ${clock.round}`
            });
            if (packageCharge.error) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(packageCharge.status || 409).json({ success: false, message: packageCharge.error });
            }
            const inserted = await client.query(`INSERT INTO cashier_virtual_football_tickets
                (cashier_id, ticket_code, request_id, round, stake, total_odds, created_at)
                VALUES ($1::bigint, $2::text, $3::text, $4::integer, $5::double precision,
                        $6::double precision, CURRENT_TIMESTAMP) RETURNING id`,
            [req.cashier.id, ticketCode, requestId, clock.round, stake, totalOdds]);
            const ticketId = inserted.rows[0].id;
            for (const selection of verified) {
                await client.query(`INSERT INTO cashier_virtual_football_selections
                    (ticket_id, match_id, league_code, market_key, pick_key, pick_label, odds)
                    VALUES ($1::bigint, $2::text, $3::text, $4::text, $5::text, $6::text, $7::double precision)`,
                [ticketId, selection.match.id, selection.match.leagueCode, selection.marketKey,
                    selection.option.key, selection.option.label, selection.option.odds]);
            }
            const balance = Math.round(((Number(active.float_balance) || 0) + stake) * 100) / 100;
            await client.query(`UPDATE agent_cashiers SET float_balance = $1::double precision,
                updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`, [balance, req.cashier.id]);
            await client.query(`INSERT INTO cashier_virtual_football_ledger
                (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name, description)
                VALUES ($1::bigint, $2::bigint, 'stake', $3::double precision, $4::double precision,
                        $5::text, $6::text)`,
            [req.cashier.id, ticketId, stake, balance, req.cashier.username || '',
                `Virtual Football ticket ${ticketCode} · round ${clock.round}`]);
            await client.query('COMMIT');
            transactionStarted = false;
            const wallet = await cashierGameWallet.getCashierWallet(db, req.cashier.id, 'virtual-football');
            return res.status(201).json({
                success: true,
                ticket: {
                    ticketCode,
                    stake,
                    odds: totalOdds,
                    status: 'open'
                },
                balance,
                walletMode: wallet.walletMode,
                packageBalance: wallet.packageBalance
            });
        } catch (error) {
            if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Virtual Football ticket rollback failed:', rollbackError.message));
            console.error('Could not create cashier Virtual Football ticket:', error.message);
            return res.status(500).json({ success: false, message: 'Could not create Virtual Football ticket.' });
        } finally {
            client.release();
        }
    });

    async function settleTicket(client, ticketId, matches) {
        const selectionResult = await client.query(`SELECT s.*, m.matches_json
            FROM cashier_virtual_football_selections s
            JOIN cashier_virtual_football_tickets t ON t.id = s.ticket_id
            JOIN cashier_virtual_football_rounds m ON m.round = t.round
            WHERE s.ticket_id = $1::bigint`, [ticketId]);
        const selections = selectionResult.rows;
        if (!selections.length) throw new Error('Ticket selections are missing.');
        const byId = new Map(matches.map(match => [match.id, match]));
        let won = true;
        for (const selection of selections) {
            const match = byId.get(selection.match_id);
            if (!match) throw new Error('Ticket match result is missing.');
            const hit = selectionHit(selection, match);
            if (!hit) won = false;
            await client.query('UPDATE cashier_virtual_football_selections SET result = $1::text WHERE id = $2::bigint',
                [hit ? 'won' : 'lost', selection.id]);
        }
        const ticketResult = await client.query('SELECT stake, total_odds FROM cashier_virtual_football_tickets WHERE id = $1::bigint',
            [ticketId]);
        const ticket = ticketResult.rows[0];
        const payout = won ? Math.round(Number(ticket.stake) * Number(ticket.total_odds) * 100) / 100 : 0;
        await client.query(`UPDATE cashier_virtual_football_tickets SET status = $1::text, payout = $2::double precision
            WHERE id = $3::bigint AND status = 'open'`, [won ? 'won' : 'lost', payout, ticketId]);
        return { won, payout };
    }

    async function settleTicketInTransaction(database, ticketId, matches) {
        const client = await database.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const current = await client.query(`SELECT id, status FROM cashier_virtual_football_tickets
                WHERE id = $1::bigint FOR UPDATE`, [ticketId]);
            if (current.rows[0] && current.rows[0].status === 'open') {
                await settleTicket(client, ticketId, matches);
            }
            await client.query('COMMIT');
            transactionStarted = false;
        } catch (error) {
            if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Virtual Football settlement rollback failed:', rollbackError.message));
            throw error;
        } finally {
            client.release();
        }
    }

    async function maintainVirtualRounds() {
        try {
            const clock = await cashierRoundClock(db);
            const currentMatches = await getRound(db, clock);
            const openResult = await db.query(`SELECT id, round FROM cashier_virtual_football_tickets
                WHERE status = 'open' AND round <= $1::integer`, [clock.round]);
            for (const ticket of openResult.rows) {
                if (Number(ticket.round) === clock.round && clock.phase !== 'result') continue;
                const client = await db.connect();
                let transactionStarted = false;
                try {
                    await client.query('BEGIN');
                    transactionStarted = true;
                    const ticketResult = await client.query(`SELECT id, round, status
                        FROM cashier_virtual_football_tickets WHERE id = $1::bigint FOR UPDATE`, [ticket.id]);
                    if (!ticketResult.rows[0] || ticketResult.rows[0].status !== 'open') {
                        await client.query('COMMIT');
                        transactionStarted = false;
                        continue;
                    }
                    const ticketClock = Number(ticket.round) === clock.round
                        ? clock
                        : await storedRoundClock(client, Number(ticket.round), clock.now);
                const matches = Number(ticket.round) === clock.round
                    ? currentMatches
                        : await getRound(client, ticketClock);
                    await settleTicket(client, Number(ticket.id), matches);
                    await client.query('COMMIT');
                    transactionStarted = false;
                } catch (error) {
                    if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError =>
                        console.error('Virtual Football maintenance rollback failed:', rollbackError.message));
                    throw error;
                } finally {
                    client.release();
                }
            }
        } catch (error) {
            console.error('Could not automatically advance cashier Virtual Football rounds:', error.message);
        }
    }

    const roundMaintenanceTimer = setInterval(maintainVirtualRounds, 1000);
    roundMaintenanceTimer.unref();
    maintainVirtualRounds();

    async function ticketDetails(ticket, matches, mayShowResults) {
        const result = await db.query(`SELECT match_id AS "matchId", league_code AS "leagueCode",
                market_key AS "marketKey", pick_key AS "pickKey", pick_label AS label, odds, result
            FROM cashier_virtual_football_selections WHERE ticket_id = $1::bigint ORDER BY id`, [ticket.id]);
        const selections = result.rows;
        const byId = new Map(matches.map(match => [match.id, match]));
        return {
            ticketCode: ticket.ticket_code,
            round: Number(ticket.round),
            stake: Number(ticket.stake),
            odds: Number(ticket.total_odds),
            payout: Number(ticket.payout),
            status: ticket.status,
            redeemedAt: ticket.redeemed_at,
            createdAt: ticket.created_at,
            selections: selections.map(selection => {
                const match = byId.get(selection.matchId);
                return {
                    ...selection,
                    result: mayShowResults ? selection.result : null,
                    home: match && match.home.name,
                    away: match && match.away.name,
                    score: mayShowResults && match ? `${match.homeGoals} - ${match.awayGoals}` : null
                };
            })
        };
    }

    router.get('/tickets/check/:ticketCode', async (req, res) => {
        const code = String(req.params.ticketCode || '').trim();
        if (!/^[0-9]{19}$/.test(code)) return res.status(400).json({ success: false, message: 'Enter a valid 19-digit ticket number.' });
        try {
            const ticketResult = await db.query(`SELECT * FROM cashier_virtual_football_tickets
                WHERE cashier_id = $1::bigint AND ticket_code = $2::text`, [req.cashier.id, code]);
            const ticket = ticketResult.rows[0];
            if (!ticket) return res.status(404).json({ success: false, message: 'Ticket not found for this cashier.' });
            const clock = await cashierRoundClock(db);
            const ticketClock = await storedRoundClock(db, Number(ticket.round), clock.now);
            const matches = await getRound(db, ticketClock);
            if (clock.round > Number(ticket.round) && ticket.status === 'open') {
                await settleTicketInTransaction(db, ticket.id, matches);
                const refreshed = await db.query('SELECT * FROM cashier_virtual_football_tickets WHERE id = $1::bigint', [ticket.id]);
                Object.assign(ticket, refreshed.rows[0]);
            } else if (clock.round === Number(ticket.round) && clock.phase === 'result' && ticket.status === 'open') {
                await settleTicketInTransaction(db, ticket.id, matches);
                const refreshed = await db.query('SELECT * FROM cashier_virtual_football_tickets WHERE id = $1::bigint', [ticket.id]);
                Object.assign(ticket, refreshed.rows[0]);
            }
            res.set('Cache-Control', 'no-store');
            return res.json({ success: true, ticket: await ticketDetails(ticket, matches, clock.round > ticket.round || clock.phase === 'result') });
        } catch (error) {
            console.error('Could not check cashier Virtual Football ticket:', error.message);
            res.status(500).json({ success: false, message: 'Could not check the Virtual Football ticket.' });
        }
    });


    router.post('/tickets/redeem', async (req, res) => {
        const code = typeof (req.body && req.body.ticketCode) === 'string' ? req.body.ticketCode.trim() : '';
        if (!/^[0-9]{19}$/.test(code)) return res.status(400).json({ success: false, message: 'Enter a valid 19-digit ticket number.' });
        const client = await db.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const ticketResult = await client.query(`SELECT * FROM cashier_virtual_football_tickets
                WHERE cashier_id = $1::bigint AND ticket_code = $2::text FOR UPDATE`, [req.cashier.id, code]);
            const ticket = ticketResult.rows[0];
            if (!ticket) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(404).json({ success: false, message: 'Ticket not found for this cashier.' });
            }
            if (ticket.status === 'paid' || ticket.redeemed_at) {
                const cashierResult = await client.query('SELECT float_balance FROM agent_cashiers WHERE id = $1::bigint',
                    [req.cashier.id]);
                await client.query('COMMIT');
                transactionStarted = false;
                return res.json({
                    success: true,
                    ticketCode: code,
                    alreadyRedeemed: true,
                    payout: Number(ticket.payout),
                    balance: Number(cashierResult.rows[0].float_balance)
                });
            }
            const clock = await cashierRoundClock(client);
            if (clock.round <= Number(ticket.round) && clock.phase !== 'result') {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'This ticket is waiting for the Virtual Football result.' });
            }
            const ticketClock = await storedRoundClock(client, Number(ticket.round), clock.now);
            const matches = await getRound(client, ticketClock);
            if (ticket.status === 'open') await settleTicket(client, ticket.id, matches);
            const settledResult = await client.query('SELECT * FROM cashier_virtual_football_tickets WHERE id = $1::bigint',
                [ticket.id]);
            const settled = settledResult.rows[0];
            if (settled.status !== 'won' || Number(settled.payout) <= 0) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'This ticket is not a winning ticket and has no cash payout.' });
            }
            const redemptionDeadline = await ticketExpiry.getDeadline(
                client, 'virtual-football', req.cashier.id, ticket.ticket_code, ticket.round
            );
            if (ticketExpiry.isExpired(redemptionDeadline)) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(410).json({
                    success: false,
                    message: `This ticket expired on ${redemptionDeadline} and can no longer be redeemed.`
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
            const balanceBefore = Math.round(Number(cashier.float_balance || 0) * 100) / 100;
            const payout = Math.round(Number(settled.payout) * 100) / 100;
            if (balanceBefore < payout) {
                await client.query('COMMIT');
                transactionStarted = false;
                return res.status(409).json({ success: false, message: 'Insufficient cashier balance to redeem this prize.' });
            }
            const balanceAfter = Math.round((balanceBefore - payout) * 100) / 100;
            await client.query(`UPDATE agent_cashiers SET float_balance = $1::double precision,
                updated_at = CURRENT_TIMESTAMP WHERE id = $2::bigint`, [balanceAfter, req.cashier.id]);
            const paidResult = await client.query(`UPDATE cashier_virtual_football_tickets
                SET status = 'paid', redeemed_at = CURRENT_TIMESTAMP
                WHERE id = $1::bigint AND status = 'won' RETURNING id`, [ticket.id]);
            if (!paidResult.rowCount) throw new Error('Ticket was already redeemed or its result changed');
            await client.query(`INSERT INTO cashier_virtual_football_ledger
                (cashier_id, ticket_id, entry_type, amount, balance_after, actor_name, description)
                VALUES ($1::bigint, $2::bigint, 'payout', $3::double precision, $4::double precision,
                        $5::text, $6::text)`,
            [req.cashier.id, ticket.id, -payout, balanceAfter, req.cashier.username || '',
                `Virtual Football cash payout · ticket ${code}`]);
            await client.query('COMMIT');
            transactionStarted = false;
            return res.json({ success: true, ticketCode: code, alreadyRedeemed: false, payout, balance: balanceAfter });
        } catch (error) {
            if (transactionStarted) await client.query('ROLLBACK').catch(rollbackError =>
                console.error('Virtual Football redemption rollback failed:', rollbackError.message));
            console.error('Could not redeem cashier Virtual Football ticket:', error.message);
            return res.status(500).json({ success: false, message: 'Could not redeem Virtual Football ticket.' });
        } finally {
            client.release();
        }
    });

    router.get('/tickets', async (req, res) => {
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
        try {
        const result = await db.query(`SELECT id, ticket_code, round, stake, total_odds, payout, status,
                redeemed_at, created_at FROM cashier_virtual_football_tickets
            WHERE cashier_id = $1::bigint ORDER BY id DESC LIMIT $2::integer`, [req.cashier.id, limit]);
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, tickets: result.rows });
        } catch (error) {
            console.error('Could not load cashier Virtual Football tickets:', error.message);
            return res.status(500).json({ success: false, message: 'Could not load Virtual Football tickets.' });
        }
    });

    return router;
}

module.exports = { createCashierVirtualFootballRouter, ensureSchema };
