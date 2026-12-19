'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateLiveOdds } = require('../api-modules/live-sport-odds');

const prematchOdds = [
    { id: 'home', market_key: 'winner', pick_key: '1', pick_label: 'Home', odds_value: 2.2 },
    { id: 'draw', market_key: 'winner', pick_key: 'X', pick_label: 'Draw', odds_value: 3.2 },
    { id: 'away', market_key: 'winner', pick_key: '2', pick_label: 'Away', odds_value: 3.1 },
    { id: 'over', market_key: 'goals', pick_key: 'O2.5', pick_label: 'Over 2.5', odds_value: 1.9 }
];

test('live odds shorten the leading side more as time runs down', () => {
    const early = calculateLiveOdds({
        odds: prematchOdds, homeScore: 1, awayScore: 0, minute: 10
    });
    const late = calculateLiveOdds({
        odds: prematchOdds, homeScore: 1, awayScore: 0, minute: 80
    });
    assert.ok(early[0].odds_value < prematchOdds[0].odds_value);
    assert.ok(late[0].odds_value < early[0].odds_value);
    assert.equal(early[3].odds_value, prematchOdds[3].odds_value);
});

test('red cards and team ratings affect live odds and odds stay within configured bounds', () => {
    const baseline = calculateLiveOdds({
        odds: prematchOdds, minute: 55, homeScore: 0, awayScore: 0,
        homeRating: 1700, awayRating: 1500,
        marginPercent: 8, minOdds: 1.5, maxOdds: 2.5
    });
    const homeRedCard = calculateLiveOdds({
        odds: prematchOdds, minute: 55, homeScore: 0, awayScore: 0,
        homeRedCards: 1, homeRating: 1700, awayRating: 1500,
        marginPercent: 8, minOdds: 1.5, maxOdds: 2.5
    });
    assert.ok(homeRedCard[0].odds_value > baseline[0].odds_value);
    assert.ok(homeRedCard.every(odd => odd.odds_value >= 1.5 && odd.odds_value <= 2.5));
    const equalRatings = calculateLiveOdds({
        odds: prematchOdds, minute: 55, homeScore: 0, awayScore: 0,
        marginPercent: 8, minOdds: 1.5, maxOdds: 2.5
    });
    assert.ok(baseline[0].odds_value < equalRatings[0].odds_value);
});
