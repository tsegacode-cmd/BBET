function cashbackAuthHeaders() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
}

function cashbackEscape(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

function cashbackMoney(value) {
    return `${(Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
}

async function loadCashbackCampaigns() {
    const container = document.getElementById('cashbackCampaignList');
    if (!container) return;
    container.innerHTML = '<p class="cashback-message">Loading Cashback Bonus campaigns…</p>';
    try {
        const response = await fetch('/api/cashback-bonuses', {
            cache: 'no-store',
            headers: cashbackAuthHeaders()
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
        renderCashbackCampaigns(container, result.campaigns || []);
    } catch (error) {
        console.error('Could not load Cashback Bonus campaigns:', error);
        container.innerHTML = `<p class="cashback-message" role="alert">${cashbackEscape(error.message || 'Could not load Cashback Bonus.')}</p>`;
    }

}

function renderCashbackCampaigns(container, campaigns) {
    if (!campaigns.length) {
        container.innerHTML = '<p class="cashback-message">No Cashback Bonus campaigns are available right now.</p>';
        return;
    }

    container.innerHTML = campaigns.map(campaign => {
        const periods = (campaign.periods || []).slice().reverse();
        const periodMarkup = periods.map(period => {
            const state = period.claimed
                ? `Paid ${cashbackMoney(period.claimed_amount)}`
                : period.upcoming
                    ? 'Upcoming period'
                : !period.closed
                    ? 'Period in progress · paid automatically at period close'
                    : period.cashback_amount <= 0
                        ? !period.deposit_qualified ? 'Deposit target not met' : campaign.reward_mode === 'loss_cashback' ? 'No eligible loss' : 'No reward due'
                        : 'Eligible · being credited automatically';
            return `<div class="cashback-period">
                <div class="cashback-period-top">
                    <strong>${cashbackEscape(period.start_date)} – ${cashbackEscape(period.end_date)}</strong>
                    <span class="cashback-amount">${cashbackMoney(period.cashback_amount)}</span>
                </div>
                ${campaign.reward_mode === 'loss_cashback' ? `<div class="cashback-period-dates">Eligible settled loss: ${cashbackMoney(period.eligible_loss)}</div>` : ''}
                ${Number(campaign.min_deposit) > 0 ? `<div class="cashback-period-dates">Deposits this period: ${cashbackMoney(period.deposit_amount)} / ${cashbackMoney(campaign.min_deposit)} target</div>` : ''}
                <div class="cashback-period-dates">${cashbackEscape(state)}</div>
            </div>`;
        }).join('');

        const frequency = campaign.period_frequency === 'daily'
            ? 'Daily'
            : campaign.period_frequency === 'weekly'
                ? 'Weekly'
                : 'Custom date range';
        const scopeLabels = {
            standard: 'Standard games',
            virtual_football: 'Virtual Football',
            sport_prediction: 'Sport Prediction'
        };
        const gameScope = (campaign.game_scope || []).map(scope => scopeLabels[scope]).filter(Boolean).join(', ');
        return `<article class="cashback-card">
            <h2>${cashbackEscape(campaign.title)}</h2>
            ${campaign.description ? `<p class="cashback-description">${cashbackEscape(campaign.description)}</p>` : ''}
            <p class="cashback-description">${cashbackEscape(frequency)} · ${cashbackEscape(gameScope || 'Configured game categories')}</p>
            ${Number(campaign.min_deposit) > 0 ? `<p class="cashback-description">Deposit target per period: ${cashbackMoney(campaign.min_deposit)}</p>` : ''}
            ${campaign.reward_mode === 'fixed_deposit_bonus'
                ? `<div class="cashback-rate">${cashbackMoney(campaign.bonus_amount)} <small>full bonus when the period deposit target is met</small></div>`
                : campaign.reward_mode === 'percent_deposit_bonus'
                    ? `<div class="cashback-rate">${Number(campaign.cashback_percent)}% <small>of period deposits · up to ${cashbackMoney(campaign.max_cashback)}</small></div>`
                    : `<div class="cashback-rate">${Number(campaign.cashback_percent)}% <small>of net settled losses · up to ${cashbackMoney(campaign.max_cashback)} per period</small></div>`}
            <div>${periodMarkup || '<p class="cashback-period-dates">The campaign has not started yet.</p>'}</div>
        </article>`;
    }).join('');

}

async function loadEtbCashbackAdjusterStatus() {
    const panel = document.getElementById('cashbackEtbAdjusterPanel');
    if (!panel) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch('/api/sport-own-manage/cashback-adjuster', {
            cache: 'no-store',
            signal: controller.signal,
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        const settings = response.ok && result.success ? result.settings : null;
        if (!settings || settings.enabled !== true) {
            panel.innerHTML = '<article class="cashback-card"><h2>ETB Cashback Adjuster: OFF</h2><p class="cashback-description">Cashback is currently OFF. Qualifying indicators and cashback amounts are hidden on Sport Prediction and Sport Bet.</p></article>';
            return;
        }

        const tiers = Array.isArray(settings.tiers) ? settings.tiers : [];
        const tierMarkup = tiers.length
            ? tiers.slice().sort((left, right) => Number(left.lose_count) - Number(right.lose_count)).map(tier =>
                '<div class="cashback-period-dates"><strong>Losing selections: ' + Number(tier.lose_count) +
                '</strong> · Cashback: ' + Number(tier.cashback_percent).toFixed(2) +
                '% · Max Stake: ' + Number(tier.max_stake_percent).toFixed(2) + '%</div>'
            ).join('')
            : '<div class="cashback-period-dates">No cashback tiers configured.</div>';

        panel.innerHTML =
            '<article class="cashback-card"><h2>ETB Cashback Adjuster: ON</h2>' +
            '<p class="cashback-description"><strong>Min Selections to Qualify:</strong> ' + Number(settings.minSelections || 1) + '</p>' +
            '<p class="cashback-description"><strong>Min Odd per Selection:</strong> ' + Number(settings.minOdd || 1.01).toFixed(2) + '</p>' +
            '<p class="cashback-description"><strong>Max Cashback Cap:</strong> ' + cashbackMoney(settings.maxCap) + '</p>' +
            '<p class="cashback-description"><strong>Apply Cashback To:</strong> ' + cashbackEscape(settings.applyTo || 'stake') +
            ' · <strong>Cashback Type:</strong> ' + cashbackEscape(settings.type || 'bonus') + '</p>' +
            '<p class="cashback-description"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#22c55e;margin-right:6px;"></span><strong>Key color:</strong> qualifying selections meeting the minimum odd are highlighted on BET_SLIP.</p>' +
            '<div>' + tierMarkup + '</div>' +
            '<div id="cashbackEtbQualifiedMatches" style="margin-top:10px;"></div></article>';
        await loadEtbQualifiedMatches(settings);
    } catch (error) {
        panel.innerHTML = error.name === 'AbortError'
            ? '<article class="cashback-card"><h2>ETB Cashback Adjuster: Status unavailable</h2><p class="cashback-description">The status request timed out. Cashback is not assumed to be ON; refresh to retry.</p></article>'
            : '<article class="cashback-card"><h2>ETB Cashback Adjuster: OFF</h2><p class="cashback-description">Could not load the current settings. Cash qualifying indicators are hidden until status is available.</p></article>';
    } finally {
        window.clearTimeout(timeout);
    }
}

async function loadEtbQualifiedMatches(settings) {
    const container = document.getElementById('cashbackEtbQualifiedMatches');
    if (!container) return;
    const authHeaders = cashbackAuthHeaders();
    if (!authHeaders.Authorization) {
        container.innerHTML = '<p class="cashback-period-dates">Sign in to see qualifying selections from your slips.</p>';
        return;
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch('/api/sport-prediction/bets?limit=100', {
            cache: 'no-store',
            signal: controller.signal,
            headers: { Accept: 'application/json', ...authHeaders }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || 'Could not load slips.');
        const minSelections = Number(settings.minSelections) || 1;
        const minOdd = Number(settings.minOdd) || 1.01;
        const qualifying = [];
        result.data.forEach(slip => {
            const selections = Array.isArray(slip.selections) ? slip.selections : [];
            if (selections.length < minSelections) return;
            selections.forEach(selection => {
                if (Number(selection.odds_value) >= minOdd) {
                    qualifying.push({
                        match: [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ') || 'Match',
                        market: selection.market_key || 'Market',
                        pick: selection.pick_label || selection.pick_key || 'Selection',
                        odds: Number(selection.odds_value) || 0,
                        slipId: slip.id
                    });
                }
            });
        });
        container.innerHTML = qualifying.length
            ? '<div class="cashback-qualifying-heading"><strong>Qualifying selections</strong><span>' +
                qualifying.length + ' match' + (qualifying.length === 1 ? '' : 'es') + '</span></div>' +
                '<div class="cashback-qualifying-list" role="list">' +
                qualifying.slice(0, 20).map(selection =>
                    '<article class="cashback-qualifying-item" role="listitem">' +
                    '<div class="cashback-qualifying-match"><span class="cashback-key-dot" aria-hidden="true"></span>' +
                    '<strong>' + cashbackEscape(selection.match) + '</strong></div>' +
                    '<div class="cashback-qualifying-meta">' +
                    '<span>' + cashbackEscape(selection.market) + ' · ' + cashbackEscape(selection.pick) + '</span>' +
                    '<span>Odd <strong>' + selection.odds.toFixed(2) + '</strong></span>' +
                    '<span>Slip <strong>' + cashbackEscape(selection.slipId) + '</strong></span>' +
                    '</div></article>'
                ).join('') +
                (qualifying.length > 20
                    ? '<p class="cashback-qualifying-more">Showing 20 of ' + qualifying.length + ' qualifying selections.</p>'
                    : '') +
                '</div>'
            : '<p class="cashback-period-dates">No current selections meet the configured minimum odd and slip rule.</p>';
    } catch (error) {
        container.innerHTML = '<p class="cashback-period-dates">' +
            (error.name === 'AbortError'
                ? 'Qualifying selections could not be loaded because the request timed out.'
                : 'Qualifying selections could not be loaded.') + '</p>';
    } finally {
        window.clearTimeout(timeout);
    }
}

let cashbackNotificationTimer = null;
let cashbackEtbStatusTimer = null;

async function checkCashbackNotifications() {
    try {
        const response = await fetch('/api/cashback-bonuses/notifications', {
            cache: 'no-store',
            headers: cashbackAuthHeaders()
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
        if (!Array.isArray(result.notifications) || !result.notifications.length) return;

        const dialog = document.getElementById('cashbackPayoutDialog');
        const list = document.getElementById('cashbackPayoutList');
        if (!dialog || !list || dialog.open) return;
        if (result.balance != null) syncCashbackBalance(result.balance);
        const notifications = result.notifications;
        list.innerHTML = notifications.map(item => `<li><strong>${cashbackEscape(item.title)}</strong>
            — ${cashbackMoney(item.cashback_amount)} (${cashbackEscape(item.period_start)}–${cashbackEscape(item.period_end)})</li>`).join('');
        dialog.showModal();
        dialog.addEventListener('close', () => {
            acknowledgeCashbackNotifications(notifications.map(item => Number(item.id)));
        }, { once: true });
        await loadCashbackCampaigns();
    } catch (error) {
        console.error('Could not check Cashback Bonus notifications:', error);
    }
}

function syncCashbackBalance(balance) {
    window.actualBalance = Number(balance) || 0;
    for (const storage of [sessionStorage, localStorage]) {
        for (const key of ['currentUser', 'kasaGamesUser']) {
            try {
                const user = JSON.parse(storage.getItem(key) || 'null');
                if (user) {
                    user.balance = window.actualBalance;
                    storage.setItem(key, JSON.stringify(user));
                }
            } catch (error) {
                console.warn(`Could not sync ${key} after Cashback Bonus payout:`, error);
            }
        }
    }
    if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
    window.dispatchEvent(new Event('walletUpdated'));
}

async function acknowledgeCashbackNotifications(ids) {
    try {
        const response = await fetch('/api/cashback-bonuses/notifications/acknowledge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...cashbackAuthHeaders() },
            body: JSON.stringify({ ids })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
    } catch (error) {
        console.error('Could not acknowledge Cashback Bonus notifications:', error);
    }
}

function startCashbackNotificationPolling() {
    if (cashbackNotificationTimer) clearInterval(cashbackNotificationTimer);
    checkCashbackNotifications();
    cashbackNotificationTimer = setInterval(checkCashbackNotifications, 60 * 1000);
}

function startCashbackEtbStatusPolling() {
    if (cashbackEtbStatusTimer) clearInterval(cashbackEtbStatusTimer);
    loadEtbCashbackAdjusterStatus();
    cashbackEtbStatusTimer = setInterval(loadEtbCashbackAdjusterStatus, 30000);
}

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('cashbackBonusPage')) {
        loadCashbackCampaigns();
        startCashbackEtbStatusPolling();
        startCashbackNotificationPolling();
    }
});

window.addEventListener('pageLoaded', event => {
    if (event.detail.page === 'cashback-bonus') {
        loadCashbackCampaigns();
        startCashbackEtbStatusPolling();
        startCashbackNotificationPolling();
    }
});

window.addEventListener('pageUnload', event => {
    if (event.detail.page === 'cashback-bonus') {
        if (cashbackNotificationTimer) {
            clearInterval(cashbackNotificationTimer);
            cashbackNotificationTimer = null;
        }
        if (cashbackEtbStatusTimer) {
            clearInterval(cashbackEtbStatusTimer);
            cashbackEtbStatusTimer = null;
        }
    }
});
