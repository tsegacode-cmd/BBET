'use strict';

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function getOutcomeSide(odd, homeTeamName, awayTeamName) {
    const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const key = normalize(odd.pick_key);
    const label = normalize(odd.pick_label);
    const home = normalize(homeTeamName);
    const away = normalize(awayTeamName);
    if (['1', 'home', 'hometeam', 'h'].includes(key) ||
        key === home || label === 'home' || label === 'hometeam' ||
        (home && label.includes(home))) return 'home';
    if (['x', 'draw', 'tie'].includes(key) ||
        ['x', 'draw', 'tie'].includes(label)) return 'draw';
    if (['2', 'away', 'awayteam', 'a'].includes(key) ||
        key === away || label === 'away' || label === 'awayteam' ||
        (away && label.includes(away))) return 'away';
    return null;
}

function calculateLiveOdds({
    odds,
    homeTeamName,
    awayTeamName,
    homeRating = 1500,
    awayRating = 1500,
    homeScore = 0,
    awayScore = 0,
    minute = 0,
    homeRedCards = 0,
    awayRedCards = 0,
    marginPercent = 5,
    minOdds = 1.01,
    maxOdds = 100
}) {
    if (!Array.isArray(odds)) throw new TypeError('Live odds must be an array.');
    const minimum = Number.isFinite(Number(minOdds)) ? Math.max(1.01, Number(minOdds)) : 1.01;
    const maximum = Number.isFinite(Number(maxOdds)) ? Math.max(minimum, Number(maxOdds)) : 100;
    const margin = clamp(Number.isFinite(Number(marginPercent)) ? Number(marginPercent) : 5, 0, 100) / 100;
    const elapsed = clamp((Number(minute) || 0) / 90, 0, 1.3);
    const scoreDifference = (Number(homeScore) || 0) - (Number(awayScore) || 0);
    const ratingDifference = clamp(
        ((Number(homeRating) || 1500) - (Number(awayRating) || 1500)) / 1000,
        -0.5,
        0.5
    );
    const redCardDifference = (Number(awayRedCards) || 0) - (Number(homeRedCards) || 0);
    const edge = clamp(
        ratingDifference + scoreDifference * (0.2 + elapsed) + redCardDifference * 0.2 * elapsed,
        -3,
        3
    );
    const groups = new Map();
    odds.forEach(odd => {
        const key = String(odd.market_key || '').toLowerCase();
        if (key !== 'winner' && key !== '1x2') return;
        const side = getOutcomeSide(odd, homeTeamName, awayTeamName);
        const value = Number(odd.odds_value);
        if (!side || !Number.isFinite(value) || value <= 1) return;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ odd, side, implied: 1 / value });
    });

    const adjusted = new Map();
    groups.forEach(selections => {
        const impliedTotal = selections.reduce((sum, item) => sum + item.implied, 0);
        if (!impliedTotal) return;
        const weighted = selections.map(item => {
            const sideBias = item.side === 'home' ? edge : item.side === 'away' ? -edge :
                -Math.abs(edge) * 0.5 + (scoreDifference === 0 ? elapsed * 0.15 : 0);
            return { item, probability: (item.implied / impliedTotal) * Math.exp(sideBias) };
        });
        const probabilityTotal = weighted.reduce((sum, item) => sum + item.probability, 0);
        weighted.forEach(({ item, probability }) => {
            const decimalOdds = 1 / (probability / probabilityTotal * (1 + margin));
            adjusted.set(item.odd, clamp(Math.round(decimalOdds * 100) / 100, minimum, maximum));
        });
    });

    return odds.map(odd => ({
        ...odd,
        odds_value: adjusted.has(odd) ? adjusted.get(odd) :
            clamp(Number(odd.odds_value), minimum, maximum)
    }));
}

module.exports = { calculateLiveOdds };
