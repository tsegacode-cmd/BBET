'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    NO_WINNING_OUTCOME,
    deriveMarketOutcomes,
    findUniqueMatch,
    getCompletedScore
} = require('../api-modules/sport-result-mapping');

const match = {
    id: 'match-1',
    external_id: null,
    home_team_name: 'Home FC',
    away_team_name: 'Away United',
    kickoff: '2026-11-13T19:00:00.000Z'
};

test('reads only complete, named provider scores', () => {
    const event = {
        completed: true,
        home_team: 'Home FC',
        away_team: 'Away United',
        scores: [
            { name: 'Away United', score: '1' },
            { name: 'Home FC', score: '2' }
        ]
    };
    assert.deepEqual(getCompletedScore(event), { home: 2, away: 1 });
    assert.equal(getCompletedScore({ ...event, completed: false }), null);
    assert.equal(getCompletedScore({ ...event, scores: [{ name: 'Home FC', score: '2' }] }), null);
    assert.equal(getCompletedScore({
        ...event,
        scores: [{ name: 'Home FC', score: '' }, { name: 'Away United', score: '1' }]
    }), null);
});

test('links a provider event only to one exact team and kickoff match', () => {
    const event = {
        id: 'provider-1',
        commence_time: '2026-11-13T19:01:00.000Z',
        home_team: 'Home FC',
        away_team: 'Away United'
    };
    assert.equal(findUniqueMatch(event, [match]), match);
    assert.equal(findUniqueMatch(event, [match, { ...match, id: 'match-2' }]), null);
    assert.equal(findUniqueMatch({ ...event, home_team: 'Other FC' }, [match]), null);
    assert.equal(findUniqueMatch({ ...event, commence_time: '2026-11-13T20:00:00.000Z' }, [match]), null);
});

test('derives supported market outcomes from a final score', () => {
    const odds = [
        { market_key: 'winner', pick_key: '1', pick_label: 'Home' },
        { market_key: 'winner', pick_key: 'X', pick_label: 'Draw' },
        { market_key: 'winner', pick_key: '2', pick_label: 'Away' },
        { market_key: 'goals', pick_key: 'O2.5', pick_label: 'Over 2.5' },
        { market_key: 'goals', pick_key: 'U2.5', pick_label: 'Under 2.5' },
        { market_key: 'btts', pick_key: 'yes', pick_label: 'Yes' },
        { market_key: 'btts', pick_key: 'no', pick_label: 'No' },
        { market_key: 'score', pick_key: '2-1', pick_label: '2-1' },
        { market_key: 'score', pick_key: '0-0', pick_label: '0-0' }
    ];
    assert.deepEqual(deriveMarketOutcomes(match, odds, { home: 2, away: 1 }), [
        { market_key: 'winner', pick_key: '1' },
        { market_key: 'goals', pick_key: 'O2.5' },
        { market_key: 'btts', pick_key: 'yes' },
        { market_key: 'score', pick_key: '2-1' }
    ]);
});

test('derives outcomes for two-way winners and sport-specific totals and sets', () => {
    const sportMatch = { ...match, sport: 'basketball' };
    const odds = [
        { market_key: 'winner', pick_key: '1', pick_label: 'Home' },
        { market_key: 'winner', pick_key: '2', pick_label: 'Away' },
        { market_key: 'totals', pick_key: 'O180.5', pick_label: 'Over 180.5' },
        { market_key: 'totals', pick_key: 'U180.5', pick_label: 'Under 180.5' }
    ];
    assert.deepEqual(deriveMarketOutcomes(sportMatch, odds, { home: 101, away: 90 }), [
        { market_key: 'winner', pick_key: '1' },
        { market_key: 'totals', pick_key: 'O180.5' }
    ]);
    assert.equal(deriveMarketOutcomes(sportMatch, odds, { home: 90, away: 90 }), null);
    assert.deepEqual(deriveMarketOutcomes({ ...sportMatch, sport: 'tennis' }, [
        { market_key: 'sets', pick_key: '2-0' },
        { market_key: 'sets', pick_key: '2-1' },
        { market_key: 'sets', pick_key: '0-2' },
        { market_key: 'sets', pick_key: '1-2' }
    ], { home: 2, away: 1 }), [
        { market_key: 'sets', pick_key: '2-1' }
    ]);
});

test('marks unlisted exact scores, rejects ambiguous markets and Asian pushes', () => {
    const scoreOdds = [
        { market_key: 'score', pick_key: '0-0' },
        { market_key: 'score', pick_key: '1-0' }
    ];
    assert.deepEqual(deriveMarketOutcomes(match, scoreOdds, { home: 2, away: 1 }), [
        { market_key: 'score', pick_key: NO_WINNING_OUTCOME }
    ]);
    assert.equal(deriveMarketOutcomes(match, [
        { market_key: 'chance', pick_key: '1X' },
        { market_key: 'chance', pick_key: '12' },
        { market_key: 'chance', pick_key: 'X2' }
    ], { home: 2, away: 1 }), null);
    assert.equal(deriveMarketOutcomes(match, [
        { market_key: 'goals', pick_key: 'O2.0' },
        { market_key: 'goals', pick_key: 'U2.0' }
    ], { home: 1, away: 1 }), null);
    assert.equal(deriveMarketOutcomes(match, [
        { market_key: 'goals', pick_key: 'O2.25' },
        { market_key: 'goals', pick_key: 'U2.25' }
    ], { home: 1, away: 0 }), null);
});
