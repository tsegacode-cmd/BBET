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

let cashbackNotificationTimer = null;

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

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('cashbackBonusPage')) {
        loadCashbackCampaigns();
        startCashbackNotificationPolling();
    }
});

window.addEventListener('pageLoaded', event => {
    if (event.detail.page === 'cashback-bonus') {
        loadCashbackCampaigns();
        startCashbackNotificationPolling();
    }
});

window.addEventListener('pageUnload', event => {
    if (event.detail.page === 'cashback-bonus' && cashbackNotificationTimer) {
        clearInterval(cashbackNotificationTimer);
        cashbackNotificationTimer = null;
    }
});
