const test = require('node:test');
const assert = require('node:assert/strict');
const {
    fairValue,
    calculateQuote,
    normalizeSettings
} = require('../api-modules/sport-cashout-engine');

test('Cash Out quote uses stake and current odds rather than raw payout', () => {
    const fair = fairValue(100, [
        { current_odds: 2 },
        { current_odds: 2 }
    ]);
    assert.equal(fair, 400);
    const quote = calculateQuote({
        stake: 100,
        selections: [{ current_odds: 2 }, { current_odds: 2 }],
        settings: normalizeSettings({ enabled: true, margin_percent: 5 }),
        remainingPotentialWin: 1000
    });
    assert.equal(quote, 380);
});

test('No-goal Cash Out caps profit below stake unless explicitly overridden', () => {
    const capped = calculateQuote({
        stake: 100,
        selections: [{ current_odds: 2 }],
        settings: normalizeSettings({ enabled: true, margin_percent: 5, no_goal_cap_percent: 90 }),
        remainingPotentialWin: 300,
        noGoalsScored: true
    });
    assert.equal(capped, 90);

    const overridden = calculateQuote({
        stake: 100,
        selections: [{ current_odds: 2 }],
        settings: normalizeSettings({
            enabled: true,
            margin_percent: 5,
            no_goal_cap_percent: 90,
            no_goal_profit_override: true
        }),
        remainingPotentialWin: 300,
        noGoalsScored: true
    });
    assert.equal(overridden, 190);
});

test('Disabled Cash Out and invalid odds do not produce quotes', () => {
    assert.equal(calculateQuote({
        stake: 100,
        selections: [{ current_odds: 2 }],
        settings: normalizeSettings({ enabled: false }),
        remainingPotentialWin: 300
    }), null);
    assert.equal(fairValue(100, [{ current_odds: 1 }]), 0);
});
