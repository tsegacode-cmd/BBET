'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mapTheOddsApiEvent } = require('../api-modules/sport-own-odds');

const match = {
    home_team_name: 'Chelsea',
    away_team_name: 'Liverpool'
};

function bookmaker(key, markets) {
    return { key, markets };
}

function market(key, outcomes) {
    return { key, outcomes };
}

test('maps core football markets and keeps the best decimal price per selection', () => {
    const event = {
        home_team: 'Chelsea',
        away_team: 'Liverpool',
        bookmakers: [
            bookmaker('book-a', [
                market('h2h', [
                    { name: 'Chelsea', price: 2.4 },
                    { name: 'Draw', price: 3.2 },
                    { name: 'Liverpool', price: 3.1 }
                ]),
                market('totals', [
                    { name: 'Over', point: 2.5, price: 1.8 },
                    { name: 'Under', point: 2.5, price: 2.0 }
                ]),
                market('btts', [
                    { name: 'Yes', price: 1.9 },
                    { name: 'No', price: 1.95 }
                ]),
                market('spreads', [
                    { name: 'Chelsea', point: -1.5, price: 2.2 },
                    { name: 'Liverpool', point: 1.5, price: 1.7 }
                ]),
                market('draw_no_bet', [
                    { name: 'Chelsea', price: 1.7 },
                    { name: 'Liverpool', price: 2.1 }
                ]),
                market('correct_score', [
                    { name: '1-0', price: 7.5 }
                ])
            ]),
            bookmaker('book-b', [
                market('h2h', [{ name: 'Chelsea', price: 2.6 }]),
                market('totals', [{ name: 'Over', point: 2.5, price: 1.91 }])
            ])
        ]
    };

    const odds = mapTheOddsApiEvent(event, match);
    const bySelection = new Map(odds.map(odd => [
        odd.market_key + ':' + odd.pick_key,
        odd
    ]));

    assert.equal(odds.length, 11);
    assert.equal(bySelection.get('winner:1').odds_value, 2.6);
    assert.equal(bySelection.get('goals:O2.5').odds_value, 1.91);
    assert.equal(bySelection.get('goals:U2.5').pick_label, 'UNDER 2.5');
    assert.equal(bySelection.get('btts:Y').pick_label, 'YES both score');
    assert.equal(bySelection.get('more:H-1.5').odds_value, 2.2);
    assert.equal(bySelection.get('more:A+1.5').odds_value, 1.7);
    assert.equal(bySelection.get('more:DNB1').odds_value, 1.7);
    assert.equal(bySelection.has('correct_score:1-0'), false);
});

test('does not import invalid prices or odds for a different fixture', () => {
    const event = {
        home_team: 'Chelsea',
        away_team: 'Liverpool',
        bookmakers: [
            bookmaker('book-a', [
                market('h2h', [
                    { name: 'Chelsea', price: 1 },
                    { name: 'Liverpool', price: 'not-a-price' }
                ])
            ])
        ]
    };

    assert.deepEqual(mapTheOddsApiEvent(event, {
        ...match,
        away_team_name: 'Arsenal'
    }), []);
    assert.deepEqual(mapTheOddsApiEvent(event, match), []);
});
