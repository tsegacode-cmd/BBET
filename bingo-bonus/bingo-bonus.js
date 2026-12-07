// Bingo Bonus Page Logic
let bingoBonusesData = [];
let bingoBonusFilter = 'all';
let selectedBonus = null;
let pendingBonusClaim = null;

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('page-bingo-bonus')) {
        initBingoBonusPage();
    }
});

window.addEventListener('pageLoaded', (e) => {
    if (e.detail.page === 'bingo-bonus') {
        initBingoBonusPage();
    }
});

window.addEventListener('pageUnload', event => {
    if (event.detail.page === 'bingo-bonus' && window.bingoBonusRefreshTimer) {
        window.clearInterval(window.bingoBonusRefreshTimer);
        window.bingoBonusRefreshTimer = null;
    }
});

async function initBingoBonusPage() {
    console.log('🎱 Initializing Bingo Bonus page');
    await loadBingoBonusLayout();
    await loadBingoBonuses();
    updateFilterTabs();
    updateStats();
    if (!window.bingoBonusRefreshTimer) {
        window.bingoBonusRefreshTimer = window.setInterval(() => {
            const page = document.getElementById('page-bingo-bonus');
            if (page && page.isConnected && getComputedStyle(page).display !== 'none') {
                loadBingoBonusLayout();
                loadBingoBonuses();
            }
        }, 15000);
    }
}

async function loadBingoBonusLayout() {
    try {
        const response = await fetch('/api/bingo-bonuses/layout');
        const result = await response.json();
        if (!response.ok || !result.success || !result.settings) {
            throw new Error(result.message || `Layout request failed (HTTP ${response.status})`);
        }
        const settings = result.settings;
        const page = document.getElementById('page-bingo-bonus');
        if (!page) return;
        page.style.setProperty('--bb-card-min-width', `${Number(settings.card_min_width)}px`);
        page.style.setProperty('--bb-card-min-height', `${Number(settings.card_min_height)}px`);
        page.style.setProperty('--bb-tv-width', `${Number(settings.tv_width)}px`);
        page.style.setProperty('--bb-tv-height', `${Number(settings.tv_height)}px`);
    } catch (error) {
        console.error('Could not load Bingo Bonus page layout:', error);
    }
}

async function loadBingoBonuses() {
    const container = document.getElementById('bingoBonusCardsContainer');
    if (!container) return;

    container.innerHTML = '<div class="bingo-bonus-empty" style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">🎱</div><p>Loading bingo bonuses...</p></div>';

    try {
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        const response = await fetch('/api/bingo-bonuses', {
            headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.message || `Bonus request failed (HTTP ${response.status})`);
        }
        bingoBonusesData = result.data;
        selectedBonus = bingoBonusesData.find(bonus => bonus.id === selectedBonus?.id) ||
            bingoBonusesData.find(bonus => bonus.status === 'available') ||
            bingoBonusesData[0] || null;
        renderBingoBonusCards();
        updateInfoPanel();
        updateStats();
    } catch (error) {
        console.error('Error loading bingo bonuses:', error);
        container.innerHTML = `<div class="bingo-bonus-empty" role="alert" style="grid-column: 1 / -1; text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.7);"><div style="font-size: 3rem; margin-bottom: 12px;">⚠️</div><p>${escapeHtml(error.message || 'Could not load Bingo Bonuses. Please refresh.')}</p></div>`;
    }
}

function renderBingoBonusCards() {
    const container = document.getElementById('bingoBonusCardsContainer');
    const titleEl = document.getElementById('bingoBonusSectionTitle');
    const countEl = document.getElementById('bingoBonusCardsCount');
    if (!container) return;

    let filtered = bingoBonusesData.filter(b => b.status === 'available');
    if (bingoBonusFilter !== 'all') {
        filtered = filtered.filter(b => {
            if (bingoBonusFilter === 'bingo') return b.game_type === 'bingo' || b.game_type === 'all';
            if (bingoBonusFilter === 'speed-bingo') return b.game_type === 'speed-bingo' || b.game_type === 'all';
            if (bingoBonusFilter === 'level-bingo') return b.game_type === 'level-bingo' || b.game_type === 'all';
            return true;
        });
    }
    if (!filtered.some(bonus => bonus.id === selectedBonus?.id)) {
        selectedBonus = filtered.find(bonus => bonus.status === 'available') || filtered[0] || null;
    }

    const filterLabels = {
        'all': 'All Bingo Bonuses',
        'bingo': 'Bingo Bonuses',
        'speed-bingo': 'Speed Bingo Bonuses',
        'level-bingo': 'Level Bingo Bonuses'
    };

    if (titleEl) {
        titleEl.textContent = filterLabels[bingoBonusFilter] || 'All Bingo Bonuses';
    }

    if (countEl) {
        countEl.textContent = `${filtered.length} item${filtered.length !== 1 ? 's' : ''}`;
    }

    if (filtered.length === 0) {
        container.innerHTML = '<div class="bingo-bonus-empty" style="grid-column: 1 / -1; text-align: center; padding: 60px 20px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">🎱</div><p>No bonuses match your filter</p></div>';
        return;
    }

    container.innerHTML = filtered.map(bonus => `
        <div class="bingo-bonus-card ${bonus.status} ${selectedBonus && selectedBonus.id === bonus.id ? 'selected' : ''}" 
             onclick="selectBingoBonus(${bonus.id})"
             data-bonus-id="${bonus.id}">
            <div class="bingo-bonus-card-game-type">${bonus.game_type.replace('-', ' ')}</div>
            <div class="bingo-bonus-card-header">
                <span class="bingo-bonus-card-icon">${getBingoBonusIcon(bonus)}</span>
                <span class="bingo-bonus-card-badge ${bonus.status}">${bonus.status.toUpperCase()}</span>
            </div>
            <div class="bingo-bonus-card-title">${escapeHtml(bonus.title)}</div>
            <div class="bingo-bonus-card-desc">${escapeHtml(bonus.description)}</div>
            <div class="bingo-bonus-card-reward">
                <span class="bingo-bonus-reward-icon">${getRewardIcon(bonus.reward_type)}</span>
                <span class="bingo-bonus-reward-amount">${bonus.reward_type === 'try_again' ? 'Try again' : `+${formatNumber(bonus.reward_amount)}`}</span>
                ${bonus.reward_type === 'try_again' ? '' : `<span class="bingo-bonus-reward-type">${escapeHtml(getRewardUnit(bonus.reward_type))}</span>`}
            </div>
            <div style="margin-top: 8px; font-size: 0.6rem; color: rgba(255, 255, 255, 0.5);">Min: ${formatNumber(bonus.min_stake)} ETB</div>
            <button class="bingo-bonus-claim-btn ${bonus.status}" 
                    onclick="event.stopPropagation(); ${bonus.status === 'available' ? `openBonusClaim(${bonus.id})` : ''}"
                    ${bonus.status !== 'available' ? 'disabled' : ''}>
                ${bonus.status === 'available' ? 'Claim' : bonus.status === 'claimed' ? 'Claimed' : 'Expired'}
            </button>
        </div>
    `).join('');
}

function selectBingoBonus(bonusId) {
    selectedBonus = bingoBonusesData.find(b => b.id === bonusId);
    renderBingoBonusCards();
    updateInfoPanel();
}

function updateInfoPanel() {
    const contentEl = document.getElementById('bingoBonusTVContent');
    const tvStatus = document.getElementById('bingoBonusTVStatus');
    if (!contentEl) return;

    if (!selectedBonus) {
        if (tvStatus) tvStatus.textContent = '⚪ NO BONUS';
        contentEl.innerHTML = `
            <div style="text-align: center; color: #888;">
                <div style="font-size: 2.5rem; margin-bottom: 10px;">🎱</div>
                <p style="font-size: 0.8rem; margin-bottom: 8px;">Select a bonus to see details</p>
            </div>
        `;
        return;
    }

    const bonus = selectedBonus;
    if (tvStatus) {
        const status = String(bonus.status || 'available').toUpperCase();
        tvStatus.textContent = status === 'AVAILABLE' ? '🟢 AVAILABLE' : `${status === 'CLAIMED' ? '✅' : '⏰'} ${status}`;
    }
    contentEl.innerHTML = `
        <div style="text-align: center; color: #fff;">
            <div style="font-size: 3rem; margin-bottom: 16px;">${getBingoBonusIcon(bonus)}</div>
            <div style="color: #FFD700; font-size: 1rem; font-weight: 700; margin-bottom: 8px;">${escapeHtml(bonus.title)}</div>
            <div style="color: rgba(255, 255, 255, 0.7); font-size: 0.8rem; line-height: 1.5; margin-bottom: 16px;">${escapeHtml(bonus.description)}</div>
            <div style="display: inline-flex; align-items: center; gap: 10px; padding: 14px; background: rgba(255, 215, 0, 0.1); border: 1px solid rgba(255, 215, 0, 0.3); border-radius: 12px; margin-bottom: 12px;">
                <span style="font-size: 2rem;">${getRewardIcon(bonus.reward_type)}</span>
                <div>
                    <div style="color: #00FF88; font-size: 1.3rem; font-weight: 700;">${escapeHtml(formatBingoReward(bonus))}</div>
                    <div style="color: rgba(255, 255, 255, 0.5); font-size: 0.6rem;">Minimum stake: ${formatNumber(bonus.min_stake)} ETB</div>
                </div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 0.7rem; color: rgba(255, 255, 255, 0.6);">
                <div><span style="color: #FFD700; font-weight: 600;">Status:</span> ${escapeHtml(bonus.status)}</div>
                <div><span style="color: #FFD700; font-weight: 600;">Game:</span> ${bonus.game_type.replace('-', ' ')}</div>
                <div><span style="color: #FFD700; font-weight: 600;">Expires:</span> ${formatDate(bonus.expires_at)}</div>
                ${bonus.claimed_at ? `<div style="grid-column: 1 / -1;"><span style="color: #00FF88; font-weight: 600;">Claimed:</span> ${formatDate(bonus.claimed_at)}</div>` : ''}
            </div>
        </div>
    `;
}

function setBingoBonusFilter(filter) {
    bingoBonusFilter = filter;
    selectedBonus = null;
    
    document.querySelectorAll('.bingo-bonus-filter-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.borderColor = '';
        btn.style.color = '';
    });
    
    const activeBtn = document.getElementById(`bb-filter-${filter.replace('bingo-', '').replace('level', 'level').replace('speed', 'speed')}`);
    if (activeBtn) {
        activeBtn.classList.add('active');
        activeBtn.style.background = 'rgba(255, 215, 0, 0.3)';
        activeBtn.style.borderColor = '#FFD700';
        activeBtn.style.color = '#FFD700';
    }
    
    // Also handle 'all' button id
    if (filter === 'all') {
        const allBtn = document.getElementById('bb-filter-all');
        if (allBtn) {
            allBtn.classList.add('active');
            allBtn.style.background = 'rgba(255, 215, 0, 0.3)';
            allBtn.style.borderColor = '#FFD700';
            allBtn.style.color = '#FFD700';
        }
    }
    
    renderBingoBonusCards();
    updateInfoPanel();
}

function updateFilterTabs() {
    document.querySelectorAll('.bingo-bonus-filter-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.borderColor = '';
        btn.style.color = '';
    });
    
    const filterMap = {
        'all': 'bb-filter-all',
        'bingo': 'bb-filter-bingo',
        'speed-bingo': 'bb-filter-speed',
        'level-bingo': 'bb-filter-level'
    };
    
    const activeBtn = document.getElementById(filterMap[bingoBonusFilter]);
    if (activeBtn) {
        activeBtn.classList.add('active');
        activeBtn.style.background = 'rgba(255, 215, 0, 0.3)';
        activeBtn.style.borderColor = '#FFD700';
        activeBtn.style.color = '#FFD700';
    }
}

function updateStats() {
    const active = bingoBonusesData.filter(b => b.status === 'available').length;
    const claimed = bingoBonusesData.filter(b => b.status === 'claimed').length;
    
    const activeEl = document.getElementById('statActiveCount');
    const claimedEl = document.getElementById('statClaimedCount');
    
    if (activeEl) activeEl.textContent = active;
    if (claimedEl) claimedEl.textContent = claimed;
}

function openBonusClaim(bonusId) {
    pendingBonusClaim = bingoBonusesData.find(b => b.id === bonusId);
    if (!pendingBonusClaim) return;

    const titleEl = document.getElementById('bonusPopupTitle');
    const contentEl = document.getElementById('bonusPopupContent');
    const iconEl = document.getElementById('bonusPopupIcon');
    const rewardEl = document.getElementById('bonusPopupReward');
    
    if (titleEl) titleEl.textContent = `Claim ${pendingBonusClaim.title}?`;
    if (contentEl) {
        contentEl.innerHTML = `<p style="font-size: 0.85rem;">${escapeHtml(pendingBonusClaim.description)}</p><p style="color: #FFD700; font-size: 0.8rem; margin-top: 8px;">Game: ${pendingBonusClaim.game_type.replace('-', ' ')} | Min: ${formatNumber(pendingBonusClaim.min_stake)} ETB</p>`;
    }
    if (iconEl) iconEl.textContent = pendingBonusClaim.icon;
    if (rewardEl) {
        rewardEl.textContent = formatBingoReward(pendingBonusClaim);
        rewardEl.style.color = '#00FF88';
    }

    const popup = document.getElementById('bonusClaimPopup');
    if (popup) popup.style.display = 'flex';
}

function cancelBonusClaim() {
    const popup = document.getElementById('bonusClaimPopup');
    if (popup) popup.style.display = 'none';
    pendingBonusClaim = null;
}

async function confirmBonusClaim() {
    if (!pendingBonusClaim) return;

    const btn = document.getElementById('confirmBonusBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Claiming...';
    }

    try {
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        if (!token) throw new Error('Sign in to claim this Bingo Bonus.');

        const response = await fetch('/api/bingo-bonuses/claim', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ bonus_id: pendingBonusClaim.id })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || `Claim failed (HTTP ${response.status})`);
        }

        Object.assign(pendingBonusClaim, result.bonus);
        const claimedAmount = result.credited.type === 'try_again'
            ? 'Try again'
            : `+${formatNumber(result.credited.amount)} ${getRewardUnit(result.credited.type)}`;
        const claimedAmountEl = document.getElementById('bonusClaimedAmount');
        if (claimedAmountEl) claimedAmountEl.textContent = claimedAmount;
        const claimedTypeEl = claimedAmountEl?.nextElementSibling;
        if (claimedTypeEl) claimedTypeEl.textContent = getRewardUnit(result.credited.type);

        if (result.balances) {
            window.actualBalance = Number(result.balances.balance) || 0;
            for (const storage of [sessionStorage, localStorage]) {
                for (const key of ['currentUser', 'kasaGamesUser']) {
                    try {
                        const user = JSON.parse(storage.getItem(key) || 'null');
                        if (!user) continue;
                        Object.assign(user, result.balances);
                        storage.setItem(key, JSON.stringify(user));
                    } catch (storageError) {
                        console.warn(`Could not synchronize ${key} after Bingo Bonus claim:`, storageError);
                    }
                }
            }
            if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
            window.dispatchEvent(new Event('walletUpdated'));
        }

        renderBingoBonusCards();
        updateInfoPanel();
        updateStats();
        const popup = document.getElementById('bonusClaimPopup');
        if (popup) popup.style.display = 'none';
        setTimeout(() => {
            const claimedPopup = document.getElementById('bonusClaimedPopup');
            if (claimedPopup) claimedPopup.style.display = 'flex';
        }, 100);
        showToast(`Claimed ${pendingBonusClaim.title}! ${claimedAmount}`, 'success');
    } catch (error) {
        console.error('Claim error:', error);
        showToast(error.message || 'Could not claim Bingo Bonus.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Claim Now';
        }
    }
}

function openBingoBonusHistoryPopup() {
    const popup = document.getElementById('bingoBonusHistoryPopup');
    const listEl = document.getElementById('bingoBonusHistoryList');
    if (!popup || !listEl) return;

    const historyItems = bingoBonusesData.filter(b => b.status === 'claimed' || b.status === 'expired');
    
    if (historyItems.length === 0) {
        listEl.innerHTML = '<div style="text-align: center; color: rgba(255, 255, 255, 0.5); padding: 40px;">No bonus history yet</div>';
    } else {
        listEl.innerHTML = historyItems.map(bonus => `
            <div class="bingo-bonus-history-item">
                <div class="bingo-bonus-history-header">
                    <span class="bingo-bonus-history-title">${getBingoBonusIcon(bonus)} ${escapeHtml(bonus.title)}</span>
                    <span class="bingo-bonus-history-date">${formatDate(bonus.claimed_at || bonus.expires_at)}</span>
                </div>
                <div class="bingo-bonus-history-reward">
                    ${getRewardIcon(bonus.reward_type)} ${formatBingoReward(bonus)}
                </div>
                <div class="bingo-bonus-history-game">${bonus.game_type.replace('-', ' ')}</div>
                <span class="bingo-bonus-card-badge ${bonus.status}" style="margin-top: 6px; display: inline-block;">${bonus.status.toUpperCase()}</span>
            </div>
        `).join('');
    }

    popup.style.display = 'flex';
}

function closeBingoBonusHistoryPopup() {
    const popup = document.getElementById('bingoBonusHistoryPopup');
    if (popup) popup.style.display = 'none';
}

function openBingoBonusClaimedPopup() {
    const popup = document.getElementById('bingoBonusClaimedPopup');
    const listEl = document.getElementById('bingoBonusClaimedList');
    if (!popup || !listEl) return;

    const claimedItems = bingoBonusesData.filter(b => b.status === 'claimed');
    
    if (claimedItems.length === 0) {
        listEl.innerHTML = '<div style="text-align: center; color: rgba(255, 255, 255, 0.5); padding: 40px;">No claimed bonuses yet</div>';
    } else {
        listEl.innerHTML = claimedItems.map(bonus => `
            <div class="bingo-bonus-history-item">
                <div class="bingo-bonus-history-header">
                    <span class="bingo-bonus-history-title">${getBingoBonusIcon(bonus)} ${escapeHtml(bonus.title)}</span>
                    <span class="bingo-bonus-history-date">${formatDate(bonus.claimed_at)}</span>
                </div>
                <div class="bingo-bonus-history-reward">
                    ${getRewardIcon(bonus.reward_type)} ${formatBingoReward(bonus)}
                </div>
                <div class="bingo-bonus-history-game">${bonus.game_type.replace('-', ' ')}</div>
            </div>
        `).join('');
    }

    popup.style.display = 'flex';
}

function closeBingoBonusClaimedPopup() {
    const popup = document.getElementById('bingoBonusClaimedPopup');
    if (popup) popup.style.display = 'none';
}

// Utility functions
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatNumber(num) {
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return num.toString();
}

function formatDate(isoString) {
    if (!isoString) return 'N/A';
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getRewardIcon(type) {
    if (['balance', 'cash', 'money', 'etb'].includes(String(type || '').toLowerCase())) return '🎁';
    const icons = {
        'coins': '🪙',
        'bonus': '⭐',
        'try_again': '🔄'
    };
    return icons[String(type || '').toLowerCase()] || '🎁';
}

function getBingoBonusIcon(bonus) {
    const icon = bonus && bonus.icon;
    return ['💰', '💸', '💵', '💲', '💶', '🤑'].includes(icon) ? '🎁' : (icon || '🎁');
}

function getRewardUnit(type) {
    const normalized = String(type || '').toLowerCase();
    if (normalized === 'try_again') return 'Try again';
    if (['balance', 'cash', 'money', 'etb'].includes(normalized)) return 'ETB';
    if (normalized === 'bonus') return 'ETB bonus';
    return String(type || '');
}

function formatBingoReward(bonus) {
    return String(bonus.reward_type || '').toLowerCase() === 'try_again'
        ? 'Try again'
        : `+${formatNumber(bonus.reward_amount)} ${getRewardUnit(bonus.reward_type)}`;
}

function showToast(message, type = 'info') {
    if (window.showToast) {
        window.showToast(message, type);
        return;
    }
    const toast = document.createElement('div');
    toast.style.cssText = `
        position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%);
        padding: 12px 24px; border-radius: 8px; font-weight: 600; font-size: 0.85rem;
        z-index: 99999; animation: slideUp 0.3s ease;
        ${type === 'success' ? 'background: linear-gradient(135deg, #00FF88, #00CC6A); color: #003311;' : ''}
        ${type === 'error' ? 'background: linear-gradient(135deg, #FF4444, #CC0000); color: white;' : ''}
    `;
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'slideUp 0.3s ease reverse';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}