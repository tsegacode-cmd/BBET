'use strict';

const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    margin_percent: 5,
    no_goal_cap_percent: 90,
    lock_rules: 'live',
    no_goal_profit_override: false
});

function clampNumber(value, fallback, min, max) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function normalizeSettings(input = {}) {
    return {
        enabled: input.enabled === undefined ? DEFAULT_SETTINGS.enabled : input.enabled === true || input.enabled === 1 || input.enabled === '1',
        margin_percent: clampNumber(input.margin_percent, DEFAULT_SETTINGS.margin_percent, 0, 50),
        no_goal_cap_percent: clampNumber(input.no_goal_cap_percent, DEFAULT_SETTINGS.no_goal_cap_percent, 1, 100),
        lock_rules: ['live', 'kickoff', 'none'].includes(String(input.lock_rules || '').toLowerCase())
            ? String(input.lock_rules).toLowerCase()
            : DEFAULT_SETTINGS.lock_rules,
        no_goal_profit_override: input.no_goal_profit_override === true || input.no_goal_profit_override === 1 || input.no_goal_profit_override === '1'
    };
}

function applyMatchOverrides(globalSettings, matches) {
    const settings = normalizeSettings(globalSettings);
    const selections = matches || [];
    const overrides = selections
        .map(match => String(match.cashout_override || '').toLowerCase())
        .filter(value => value === 'on' || value === 'off');
    if (overrides.includes('off')) settings.enabled = false;
    else if (overrides.includes('on')) settings.enabled = true;

    const readOverride = key => selections
        .map(match => match[key])
        .find(value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)));
    const marginOverride = readOverride('cashout_margin_override');
    const capOverride = readOverride('cashout_no_goal_cap_override');
    if (marginOverride !== undefined) {
        settings.margin_percent = clampNumber(marginOverride, settings.margin_percent, 0, 50);
    }
    if (capOverride !== undefined) {
        settings.no_goal_cap_percent = clampNumber(capOverride, settings.no_goal_cap_percent, 1, 100);
    }
    return normalizeSettings(settings);
}

function fairValue(stake, selections) {
    const normalizedStake = Number(stake);
    if (!Number.isFinite(normalizedStake) || normalizedStake <= 0) return 0;
    let combinedImpliedProbability = 1;
    for (const selection of selections || []) {
        const odds = Number(selection.current_odds == null ? selection.odds_value : selection.current_odds);
        if (!Number.isFinite(odds) || odds <= 1) return 0;
        combinedImpliedProbability *= 1 / odds;
    }
    return normalizedStake / combinedImpliedProbability;
}

function calculateQuote({ stake, selections, settings, remainingPotentialWin, noGoalsScored = false }) {
    const normalized = normalizeSettings(settings);
    const remaining = Number(remainingPotentialWin);
    if (!normalized.enabled || !Number.isFinite(remaining) || remaining <= 0) return null;

    const combined = fairValue(stake, selections);
    if (!Number.isFinite(combined) || combined <= 0) return null;

    // Fair value is based on probability, not a raw accumulator payout.
    let quote = combined * (1 - normalized.margin_percent / 100);
    if (noGoalsScored && !normalized.no_goal_profit_override) {
        quote = Math.min(quote, Number(stake) * normalized.no_goal_cap_percent / 100);
    }
    quote = Math.min(quote, remaining);
    quote = Math.round(quote * 100) / 100;
    return quote >= 0.01 ? quote : null;
}

module.exports = {
    DEFAULT_SETTINGS,
    normalizeSettings,
    applyMatchOverrides,
    fairValue,
    calculateQuote
};
