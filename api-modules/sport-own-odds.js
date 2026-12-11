'use strict';

const CORE_ODDS_API_MARKETS = Object.freeze([
    'h2h',
    'totals',
    'btts',
    'spreads',
    'draw_no_bet'
]);

function normalizeTeamName(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
}

function formatLine(value) {
    if (value === undefined || value === null || value === '') return '';
    const line = Number(value);
    if (!Number.isFinite(line)) return '';
    return String(Number(line.toFixed(2)));
}

function formatSignedLine(value) {
    const line = Number(value);
    if (!Number.isFinite(line)) return '';
    const formatted = formatLine(line);
    return line > 0 ? '+' + formatted : formatted;
}

function getSelection(marketKey, outcome, event, match) {
    const name = String(outcome.name || '').trim();
    const normalizedName = normalizeTeamName(name);
    const home = normalizeTeamName(event.home_team);
    const away = normalizeTeamName(event.away_team);
    const line = formatLine(outcome.point);

    if (marketKey === 'h2h') {
        if (normalizedName === home) {
            return { market_key: 'winner', pick_key: '1', pick_label: '1 - ' + match.home_team_name };
        }
        if (normalizedName === away) {
            return { market_key: 'winner', pick_key: '2', pick_label: '2 - ' + match.away_team_name };
        }
        if (normalizedName === 'draw') {
            return { market_key: 'winner', pick_key: 'X', pick_label: 'X - Draw' };
        }
    } else if (marketKey === 'totals' && line) {
        const direction = name.toLowerCase();
        if (direction === 'over' || direction === 'under') {
            const pickPrefix = direction === 'over' ? 'O' : 'U';
            return {
                market_key: 'goals',
                pick_key: pickPrefix + line,
                pick_label: direction.toUpperCase() + ' ' + line
            };
        }
    } else if (marketKey === 'btts') {
        const yesNo = name.toLowerCase();
        if (yesNo === 'yes' || yesNo === 'no') {
            return {
                market_key: 'btts',
                pick_key: yesNo === 'yes' ? 'Y' : 'N',
                pick_label: yesNo === 'yes' ? 'YES both score' : 'NO one blank'
            };
        }
    } else if (marketKey === 'spreads' && line) {
        if (normalizedName === home || normalizedName === away) {
            const side = normalizedName === home ? 'H' : 'A';
            const labelSide = normalizedName === home ? 'HOME' : 'AWAY';
            const signedLine = formatSignedLine(outcome.point);
            return {
                market_key: 'more',
                pick_key: side + signedLine,
                pick_label: labelSide + ' ' + signedLine
            };
        }
    } else if (marketKey === 'draw_no_bet') {
        if (normalizedName === home) {
            return { market_key: 'more', pick_key: 'DNB1', pick_label: 'DRAW NO BET - Home' };
        }
        if (normalizedName === away) {
            return { market_key: 'more', pick_key: 'DNB2', pick_label: 'DRAW NO BET - Away' };
        }
    }

    return null;
}

function mapTheOddsApiEvent(event, match) {
    if (!event || !match ||
        normalizeTeamName(event.home_team) !== normalizeTeamName(match.home_team_name) ||
        normalizeTeamName(event.away_team) !== normalizeTeamName(match.away_team_name) ||
        !Array.isArray(event.bookmakers)) {
        return [];
    }

    const bestPrices = new Map();
    event.bookmakers.forEach(bookmaker => {
        if (!bookmaker || !Array.isArray(bookmaker.markets)) return;
        bookmaker.markets.forEach(market => {
            if (!market || !CORE_ODDS_API_MARKETS.includes(market.key) ||
                !Array.isArray(market.outcomes)) return;
            (market.outcomes || []).forEach(outcome => {
                if (!outcome) return;
                const price = Number(outcome.price);
                if (!Number.isFinite(price) || price < 1.01 || price > 10000) return;
                const selection = getSelection(market.key, outcome, event, match);
                if (!selection) return;

                const key = selection.market_key + '\0' + selection.pick_key;
                const current = bestPrices.get(key);
                if (!current || price > current.odds_value) {
                    bestPrices.set(key, { ...selection, odds_value: price });
                }
            });
        });
    });

    return Array.from(bestPrices.values());
}

module.exports = {
    CORE_ODDS_API_MARKETS,
    mapTheOddsApiEvent
};
