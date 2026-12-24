'use strict';

const NO_WINNING_OUTCOME = '__no_winning_outcome__';
const MATCH_TIME_TOLERANCE_MS = 5 * 60 * 1000;

function normalizeTeamName(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
}

function getCompletedScore(event) {
    if (!event || event.completed !== true || !Array.isArray(event.scores)) return null;
    const homeName = normalizeTeamName(event.home_team);
    const awayName = normalizeTeamName(event.away_team);
    if (!homeName || !awayName) return null;
    const homeScores = event.scores.filter(score => normalizeTeamName(score.name) === homeName);
    const awayScores = event.scores.filter(score => normalizeTeamName(score.name) === awayName);
    if (homeScores.length !== 1 || awayScores.length !== 1) return null;
    const parseScore = value => {
        if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null;
        if (typeof value !== 'string' && typeof value !== 'number') return null;
        const score = Number(value);
        return Number.isSafeInteger(score) && score >= 0 ? score : null;
    };
    const home = parseScore(homeScores[0].score);
    const away = parseScore(awayScores[0].score);
    if (home === null || away === null) return null;
    return { home, away };
}

function findUniqueMatch(event, matches) {
    if (!event || !Array.isArray(matches)) return null;
    const eventKickoff = Date.parse(event.commence_time);
    if (!Number.isFinite(eventKickoff)) return null;
    const home = normalizeTeamName(event.home_team);
    const away = normalizeTeamName(event.away_team);
    if (!home || !away) return null;

    const candidates = matches.filter(match => {
        const kickoff = Date.parse(match.kickoff);
        if (!Number.isFinite(kickoff)) return false;
        if (normalizeTeamName(match.home_team_name) !== home ||
            normalizeTeamName(match.away_team_name) !== away) return false;
        return kickoff - eventKickoff <= MATCH_TIME_TOLERANCE_MS &&
            eventKickoff - kickoff <= MATCH_TIME_TOLERANCE_MS;
    });
    return candidates.length === 1 ? candidates[0] : null;
}

function normalizePick(odd) {
    return [odd.pick_key, odd.pick_label].filter(Boolean).map(value =>
        String(value).trim().toLowerCase().replace(/[\s_]+/g, '')
    );
}

function getWinnerSide(odd, match) {
    const values = normalizePick(odd);
    const homeName = normalizeTeamName(match.home_team_name);
    const awayName = normalizeTeamName(match.away_team_name);
    if (values.some(value => ['1', 'home', 'hometeam'].includes(value) || normalizeTeamName(value) === homeName)) {
        return 'home';
    }
    if (values.some(value => ['x', 'draw', 'tie'].includes(value))) return 'draw';
    if (values.some(value => ['2', 'away', 'awayteam'].includes(value) || normalizeTeamName(value) === awayName)) {
        return 'away';
    }
    return null;
}

function getGoalsPick(odd) {
    for (const value of normalizePick(odd)) {
        const match = value.match(/^(o|over|u|under)(\d+(?:\.\d+)?)$/);
        if (match) {
            return {
                direction: match[1] === 'o' || match[1] === 'over' ? 'over' : 'under',
                line: Number(match[2])
            };
        }
    }
    return null;
}

function getBttsPick(odd) {
    for (const value of normalizePick(odd)) {
        if (/^(yes|y|true)$/.test(value)) return 'yes';
        if (/^(no|n|false)$/.test(value)) return 'no';
    }
    return null;
}

function getCorrectScore(odd) {
    for (const value of normalizePick(odd)) {
        const match = value.match(/^(\d+)-(\d+)$/);
        if (match) return { home: Number(match[1]), away: Number(match[2]) };
    }
    return null;
}

function getDoubleChancePick(odd) {
    for (const value of normalizePick(odd)) {
        const compact = value.replace(/[^a-z0-9]/g, '');
        if (['1x', 'x1', 'homeordraw'].includes(compact)) return '1X';
        if (['12', 'homexaway', 'anywin'].includes(compact)) return '12';
        if (['x2', '2x', 'draworaway'].includes(compact)) return 'X2';
    }
    return null;
}

function resolveSingleWinner(odds, isWinner) {
    if (!odds.length || odds.some(odd => odd.pick_key == null)) return null;
    const winners = odds.filter(isWinner);
    if (winners.length > 1) return null;
    return winners.length === 1 ? String(winners[0].pick_key) : NO_WINNING_OUTCOME;
}

function getMarketOutcome(marketKey, odds, match, score) {
    const key = String(marketKey || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (key === 'winner' || key === '1x2') {
        const sides = odds.map(odd => getWinnerSide(odd, match));
        const distinctSides = new Set(sides);
        if (sides.some(side => !side) ||
            !distinctSides.has('home') ||
            !distinctSides.has('away') ||
            (distinctSides.size !== 2 && distinctSides.size !== 3)) return null;
        const actual = score.home > score.away ? 'home' : score.home < score.away ? 'away' : 'draw';
        if (actual === 'draw' && !distinctSides.has('draw')) return null;
        return resolveSingleWinner(odds, odd => getWinnerSide(odd, match) === actual);
    }
    if (key === 'chance' || key === 'double_chance') {
        const picks = odds.map(getDoubleChancePick);
        if (!picks.length || picks.some(pick => !pick)) return null;
        const actual = score.home > score.away ? '1X'
            : score.home < score.away ? 'X2'
            : '12';
        if (actual === '1X') {
            return resolveSingleWinner(odds, (_odd, index) => ['1X', '12'].includes(picks[index]));
        }
        if (actual === 'X2') {
            return resolveSingleWinner(odds, (_odd, index) => ['X2', '12'].includes(picks[index]));
        }
        return resolveSingleWinner(odds, (_odd, index) => ['1X', 'X2'].includes(picks[index]));
    }
    if (['goals', 'totals', 'total_goals', 'total_points', 'total_games', 'total_runs'].includes(key)) {
        const picks = odds.map(getGoalsPick);
        if (!picks.length || picks.some(pick => !pick || !Number.isInteger(pick.line * 2))) return null;
        const total = score.home + score.away;
        if (picks.some(pick => Number.isInteger(pick.line) && total === pick.line)) return null;
        return resolveSingleWinner(odds, (_odd, index) => {
            const pick = picks[index];
            return pick.direction === 'over' ? total > pick.line : total < pick.line;
        });
    }
    if (key === 'btts' || key === 'both_teams_to_score') {
        const picks = odds.map(getBttsPick);
        if (!picks.length || picks.some(pick => !pick)) return null;
        const actual = score.home > 0 && score.away > 0 ? 'yes' : 'no';
        return resolveSingleWinner(odds, (_odd, index) => picks[index] === actual);
    }
    if (key === 'score' || key === 'correct_score' || key === 'sets') {
        const picks = odds.map(getCorrectScore);
        if (!picks.length || picks.some(pick => !pick)) return null;
        return resolveSingleWinner(odds, (_odd, index) =>
            picks[index].home === score.home && picks[index].away === score.away
        );
    }
    return null;
}

function deriveMarketOutcomes(match, odds, score) {
    if (!match || !Array.isArray(odds) || !odds.length || !score) return null;
    const markets = new Map();
    odds.forEach(odd => {
        if (!markets.has(odd.market_key)) markets.set(odd.market_key, []);
        markets.get(odd.market_key).push(odd);
    });
    const outcomes = [];
    for (const [marketKey, marketOdds] of markets) {
        const pickKey = getMarketOutcome(marketKey, marketOdds, match, score);
        if (pickKey === null) return null;
        outcomes.push({ market_key: marketKey, pick_key: pickKey });
    }
    return outcomes;
}

module.exports = {
    NO_WINNING_OUTCOME,
    deriveMarketOutcomes,
    findUniqueMatch,
    getCompletedScore
};
