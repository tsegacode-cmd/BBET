// Free Gift Page Logic
let freeGiftsData = [];
let freeGiftFilter = 'all';
let selectedGift = null;
let pendingClaimGift = null;
let freeGiftLastFocusRefresh = 0;

function getCurrentFreeGiftUserId() {
    for (const storage of [sessionStorage, localStorage]) {
        for (const key of ['currentUser', 'kasaGamesUser']) {
            try {
                const user = JSON.parse(storage.getItem(key) || '{}');
                const userId = Number(user.id);
                if (Number.isSafeInteger(userId) && userId > 0) return userId;
            } catch (error) {
                console.warn(`Could not read ${key} for Free Gift claims:`, error);
            }
        }
    }
    return null;
}

function getFreeGiftSessionToken() {
    return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
}

function formatRewardAmount(amount, rewardType) {
    const value = Number(amount);
    if (!Number.isFinite(value)) return '0';
    return value.toLocaleString(undefined, {
        minimumFractionDigits: ['balance', 'cash', 'money', 'etb', 'bonus'].includes(String(rewardType || '').toLowerCase()) ? 2 : 0,
        maximumFractionDigits: 2
    });
}

function getRewardUnit(rewardType) {
    const type = String(rewardType || '').toLowerCase();
    if (type === 'try_again') return 'Try again';
    const units = {
        balance: 'ETB',
        cash: 'ETB',
        money: 'ETB',
        etb: 'ETB',
        bonus: 'ETB bonus',
        coins: 'coins'
    };
    return units[type] || rewardType;
}

function formatRewardDisplay(amount, rewardType) {
    if (String(rewardType || '').toLowerCase() === 'try_again') return 'Try again';
    return `${formatRewardAmount(amount, rewardType)} ${getRewardUnit(rewardType)}`;
}

function formatRewardPrize(amount, rewardType) {
    return String(rewardType || '').toLowerCase() === 'try_again'
        ? 'Try again'
        : `+${formatRewardDisplay(amount, rewardType)}`;
}

function applyFreeGiftBalances(balances) {
    if (!balances) return;
    for (const storage of [sessionStorage, localStorage]) {
        for (const key of ['currentUser', 'kasaGamesUser']) {
            try {
                const user = JSON.parse(storage.getItem(key) || 'null');
                if (!user) continue;
                Object.assign(user, balances);
                storage.setItem(key, JSON.stringify(user));
            } catch (error) {
                console.warn(`Could not refresh ${key} after Free Gift claim:`, error);
            }
        }
    }
    if (balances.balance !== undefined) {
        window.actualBalance = Number(balances.balance) || 0;
        if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
        window.dispatchEvent(new Event('walletUpdated'));
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('page-free-gift')) {
        initFreeGiftPage();
    }
});

window.addEventListener('pageLoaded', (e) => {
    if (e.detail.page === 'free-gift') {
        initFreeGiftPage();
    }
});

window.addEventListener('focus', refreshFreeGiftsOnReturn);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshFreeGiftsOnReturn();
});
if (!window.freeGiftStatusRefreshTimer) {
    window.freeGiftStatusRefreshTimer = window.setInterval(() => {
        if (!document.hidden && document.getElementById('freeGiftCardsContainer')) {
            loadFreeGifts();
        }
    }, 15000);
}

function refreshFreeGiftsOnReturn() {
    if (!document.getElementById('freeGiftCardsContainer')) return;
    const now = Date.now();
    if (now - freeGiftLastFocusRefresh < 1500) return;
    freeGiftLastFocusRefresh = now;
    loadFreeGifts();
}

async function initFreeGiftPage() {
    console.log('🎁 Initializing Free Gift page');
    await loadFreeGifts();
    updateFilterTabs();
    updateStats();
}

async function loadFreeGifts() {
    const container = document.getElementById('freeGiftCardsContainer');
    if (!container) return;

    if (!freeGiftsData.length) {
        container.innerHTML = '<div class="free-gift-empty" role="status"><div class="free-gift-empty-icon">🎁</div><p>Loading free gifts...</p></div>';
    }
    try {
        const token = getFreeGiftSessionToken();
        const response = await fetch('/api/free-gifts', {
            credentials: 'same-origin',
            headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        let result;
        try {
            result = await response.json();
        } catch (error) {
            throw new Error(`Could not read Free Gift response (HTTP ${response.status})`);
        }
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.message || `Could not load Free Gifts (HTTP ${response.status})`);
        }

        const seededTitles = new Set([
            'Welcome Bonus',
            'Daily Login Reward',
            'Weekend Special',
            'Birthday Gift',
            'Loyalty Reward',
            'New Game Bonus'
        ]);
        const latestSeedByTitle = new Map();
        for (const gift of result.data) {
            if (!seededTitles.has(gift.title)) continue;
            const previous = latestSeedByTitle.get(gift.title);
            if (!previous || Number(gift.id) > Number(previous.id)) {
                latestSeedByTitle.set(gift.title, gift);
            }
        }
        freeGiftsData = result.data
            .filter(gift => !seededTitles.has(gift.title) || latestSeedByTitle.get(gift.title) === gift)
        .filter(gift => ![gift.setting_status, gift.status, gift.display_status]
            .some(status => ['inactive', 'deactivated', 'disabled'].includes(String(status || '').trim().toLowerCase())))
        .map(gift => ({
            ...gift,
            status: gift.display_status || gift.status,
            claimed_at: gift.user_claimed_at || gift.claimed_at
        })).filter(gift => !['inactive', 'deactivated', 'disabled'].includes(
            String(gift.status).trim().toLowerCase()
        ));
        selectedGift = selectedGift
            ? freeGiftsData.find(gift => String(gift.id) === String(selectedGift.id)) || null
            : null;
        renderFreeGiftCards();
        updateFilterTabs();
        updateStats();
    } catch (error) {
        console.error('Error loading free gifts:', error);
        if (!freeGiftsData.length) {
            container.innerHTML = `<div class="free-gift-empty" role="alert"><div class="free-gift-empty-icon">⚠️</div><p>${escapeHtml(error.message)}. Please refresh.</p></div>`;
        }
    }
}

function renderFreeGiftCards() {
    const container = document.getElementById('freeGiftCardsContainer');
    const titleEl = document.getElementById('freeGiftSectionTitle');
    const countEl = document.getElementById('freeGiftCardsCount');
    if (!container) return;

    let filtered = freeGiftsData;
    if (freeGiftFilter === 'all') {
        filtered = freeGiftsData.filter(g => g.status === 'available');
    } else {
        filtered = freeGiftsData.filter(g => g.status === freeGiftFilter);
    }

    if (titleEl) {
        const filterLabels = {
            'all': 'All Free Gifts',
            'available': 'Available Gifts',
            'claimed': 'Claimed Gifts',
            'expired': 'Expired Gifts'
        };
        titleEl.textContent = filterLabels[freeGiftFilter] || 'All Free Gifts';
    }

    if (countEl) {
        countEl.textContent = `${filtered.length} item${filtered.length !== 1 ? 's' : ''}`;
    }

    if (filtered.length === 0) {
        const emptyMessages = {
            'all': 'No free gifts available',
            'available': 'No available gifts at the moment',
            'claimed': 'You haven\'t claimed any gifts yet',
            'expired': 'No expired gifts'
        };
        container.innerHTML = `<div class="free-gift-empty" style="grid-column: 1 / -1; text-align: center; padding: 60px 20px; color: rgba(255, 255, 255, 0.4);"><div class="free-gift-empty-icon">🎁</div><p>${emptyMessages[freeGiftFilter] || 'No gifts found'}</p></div>`;
        return;
    }

    container.innerHTML = filtered.map(gift => {
        const imageUrl = getFreeGiftImageUrl(gift.image_url);
        const icon = escapeHtml(getGiftIcon(gift));
        const rewardDisplay = formatRewardDisplay(gift.reward_amount, gift.reward_type);
        const claimAriaLabel = `Claim gift worth ${rewardDisplay}`;
        return `
        <div class="free-gift-card ${gift.status} ${selectedGift && selectedGift.id === gift.id ? 'selected' : ''}" 
             onclick="selectFreeGift(${gift.id})"
             data-gift-id="${gift.id}">
            <div class="free-gift-card-header">
                <span class="free-gift-card-status ${gift.status}">${gift.status.toUpperCase()}</span>
            </div>
            <div class="free-gift-card-art">
                <span class="free-gift-card-art-icon" aria-hidden="true">${icon}</span>
                ${imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="" loading="lazy">` : ''}
            </div>
            <div class="free-gift-card-title">${escapeHtml(gift.title)}</div>
            ${gift.description ? `<div class="free-gift-card-desc">${escapeHtml(gift.description)}</div>` : ''}
            <div class="free-gift-card-footer">
                <span class="free-gift-card-expires">Expires: ${formatDate(gift.expires_at)}</span>
                <button type="button" class="free-gift-claim-btn ${gift.status}" 
                        aria-label="${gift.status === 'available' ? escapeHtml(claimAriaLabel) : gift.status.toUpperCase()}"
                        onclick="event.stopPropagation(); ${gift.status === 'available' ? `openClaimConfirm(${gift.id})` : ''}"
                        ${gift.status !== 'available' ? 'disabled' : ''}>
                    ${gift.status === 'available'
                    ? `<span class="free-gift-claim-content"><span class="free-gift-claim-label">Claim</span><span class="free-gift-claim-amount">${getRewardIcon(gift.reward_type)} ${escapeHtml(formatRewardDisplay(gift.reward_amount, gift.reward_type))}</span></span>`
                        : gift.status === 'claimed' ? 'Claimed' : 'Expired'}
                </button>
            </div>
        </div>
    `}).join('');
}

function getFreeGiftImageUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const url = new URL(value, window.location.origin);
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.origin === window.location.origin)) return '';
        return url.href;
    } catch (error) {
        return '';
    }
}

function selectFreeGift(giftId) {
    selectedGift = freeGiftsData.find(g => g.id === giftId);
    renderFreeGiftCards();
    updateInfoPanel();
}

function updateInfoPanel() {
    const contentEl = document.getElementById('freeGiftInfoContent');
    if (!contentEl) return;

    if (!selectedGift) {
        contentEl.classList.remove('has-selection');
        contentEl.innerHTML = `
            <div style="font-size: 2.5rem; margin-bottom: 10px;">🎁</div>
            <p style="font-size: 0.8rem; margin-bottom: 8px;">Select a gift to see details</p>
        `;
        return;
    }

    const gift = selectedGift;
    const imageUrl = getFreeGiftImageUrl(gift.image_url);
    contentEl.classList.add('has-selection');
    contentEl.innerHTML = `
        <div class="free-gift-info-art">
            <span class="info-icon">${escapeHtml(getGiftIcon(gift))}</span>
            ${imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="" loading="lazy">` : ''}
        </div>
        <div class="info-title">${escapeHtml(gift.title)}</div>
        ${gift.description ? `<div class="info-desc">${escapeHtml(gift.description)}</div>` : ''}
        <div class="info-reward">
            <span class="info-reward-icon">${getRewardIcon(gift.reward_type)}</span>
            <span class="info-reward-amount">${escapeHtml(formatRewardDisplay(gift.reward_amount, gift.reward_type))}</span>
        </div>
        <div class="info-meta">
            <div class="info-meta-item">
                <span class="info-meta-label">Status</span>
                <span class="info-meta-value">${gift.status.toUpperCase()}</span>
            </div>
            <div class="info-meta-item">
                <span class="info-meta-label">Expires</span>
                <span class="info-meta-value">${formatDate(gift.expires_at)}</span>
            </div>
            ${gift.claimed_at ? `
            <div class="info-meta-item">
                <span class="info-meta-label">Claimed</span>
                <span class="info-meta-value">${formatDate(gift.claimed_at)}</span>
            </div>
            ` : ''}
            <div class="info-meta-item">
                <span class="info-meta-label">Type</span>
                <span class="info-meta-value">${escapeHtml(getRewardUnit(gift.reward_type).toUpperCase())}</span>
            </div>
        </div>
    `;
}

function setFreeGiftFilter(filter) {
    freeGiftFilter = filter;
    selectedGift = null;
    
    document.querySelectorAll('.free-gift-filter-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.borderColor = '';
        btn.style.color = '';
    });
    
    const activeBtn = document.getElementById(`fg-filter-${filter}`);
    if (activeBtn) {
        activeBtn.classList.add('active');
        activeBtn.style.background = 'rgba(255, 215, 0, 0.3)';
        activeBtn.style.borderColor = '#FFD700';
        activeBtn.style.color = '#FFD700';
    }
    
    renderFreeGiftCards();
    updateInfoPanel();
}

function updateFilterTabs() {
    setFreeGiftFilter(freeGiftFilter);
}

function updateStats() {
    const available = freeGiftsData.filter(g => g.status === 'available').length;
    const claimed = freeGiftsData.filter(g => g.status === 'claimed').length;
    const expired = freeGiftsData.filter(g => g.status === 'expired').length;

    const availEl = document.getElementById('statAvailableCount');
    const claimedEl = document.getElementById('statClaimedCount');
    const expiredEl = document.getElementById('statExpiredCount');
    const filterCounts = {
        all: freeGiftsData.length,
        available,
        claimed,
        expired
    };

    if (availEl) availEl.textContent = available;
    if (claimedEl) claimedEl.textContent = claimed;
    if (expiredEl) expiredEl.textContent = expired;
    for (const [filter, count] of Object.entries(filterCounts)) {
        const countEl = document.getElementById(`fg-count-${filter}`);
        if (countEl) countEl.textContent = count;
    }
}

function openClaimConfirm(giftId) {
    if (!getCurrentFreeGiftUserId()) {
        showToast('Please sign in to claim a free gift.', 'error');
        return;
    }
    pendingClaimGift = freeGiftsData.find(g => g.id === giftId);
    if (!pendingClaimGift) return;

    const contentEl = document.getElementById('claimPopupContent');
    const titleEl = document.getElementById('claimPopupTitle');
    
    if (contentEl) {
        contentEl.innerHTML = `
            <div style="font-size: 3rem; margin-bottom: 12px;">${escapeHtml(getGiftIcon(pendingClaimGift))}</div>
            <p style="font-size: 1rem; font-weight: 600; color: #FFD700; margin-bottom: 8px;">${escapeHtml(pendingClaimGift.title)}</p>
            <p style="font-size: 0.85rem; color: rgba(255, 255, 255, 0.8); margin-bottom: 16px;">${escapeHtml(pendingClaimGift.description)}</p>
            <div style="display: inline-flex; align-items: center; gap: 8px; padding: 12px; background: rgba(255, 215, 0, 0.1); border: 1px solid rgba(255, 215, 0, 0.3); border-radius: 8px;">
                <span style="font-size: 1.5rem;">${getRewardIcon(pendingClaimGift.reward_type)}</span>
                <span style="color: #FFD700; font-size: 1.2rem; font-weight: 700;">${escapeHtml(formatRewardPrize(pendingClaimGift.reward_amount, pendingClaimGift.reward_type))}</span>
            </div>
        `;
    }
    if (titleEl) titleEl.textContent = 'Confirm Claim';

    const popup = document.getElementById('claimConfirmPopup');
    if (popup) {
        popup.style.display = 'flex';
    }
}

function closeClaimConfirmPopup() {
    const popup = document.getElementById('claimConfirmPopup');
    if (popup) {
        popup.style.display = 'none';
    }
    pendingClaimGift = null;
}

async function confirmClaimGift() {
    if (!pendingClaimGift) return;
    const userId = getCurrentFreeGiftUserId();
    if (!userId) {
        showToast('Please sign in to claim a free gift.', 'error');
        closeClaimConfirmPopup();
        return;
    }

    const btn = document.getElementById('confirmClaimBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Claiming...';
    }

    try {
        // Try API call
        let success = false;
        try {
            const token = getFreeGiftSessionToken();
            if (!token) throw new Error('Your sign-in session is missing. Please sign in again.');
            const response = await fetch('/api/free-gifts/claim', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ gift_id: pendingClaimGift.id })
            });
            const data = await response.json();
            if (!response.ok || !data.success) throw new Error(data.message || `Claim failed (HTTP ${response.status})`);
            applyFreeGiftBalances(data.balances);
            success = true;
        } catch (error) {
            console.error('Free Gift claim failed:', error);
            showToast(error.message || 'Failed to claim gift. Please try again.', 'error');
        }

        if (success) {
            const claimedTitle = pendingClaimGift.title;
            await loadFreeGifts();
            selectedGift = freeGiftsData.find(gift => String(gift.id) === String(pendingClaimGift.id)) || null;
            renderFreeGiftCards();
            updateStats();
            updateInfoPanel();
            closeClaimConfirmPopup();
            
            // Show success toast
            showToast(`Successfully claimed ${claimedTitle}!`, 'success');
        }
    } catch (error) {
        console.error('Claim error:', error);
        showToast('Error claiming gift. Please try again.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Claim Now';
        }
    }
}

function openFreeGiftHistoryPopup() {
    const popup = document.getElementById('freeGiftHistoryPopup');
    const listEl = document.getElementById('freeGiftHistoryList');
    if (!popup || !listEl) return;

    const claimedGifts = freeGiftsData.filter(g => g.status === 'claimed' || g.status === 'expired');
    
    if (claimedGifts.length === 0) {
        listEl.innerHTML = '<div style="text-align: center; color: rgba(255, 255, 255, 0.5); padding: 40px;">No gift history yet</div>';
    } else {
        listEl.innerHTML = claimedGifts.map(gift => `
            <div class="free-gift-history-item">
                <div class="free-gift-history-header">
                    <span class="free-gift-history-title">${escapeHtml(getGiftIcon(gift))} ${escapeHtml(gift.title)}</span>
                    <span class="free-gift-history-date">${formatDate(gift.claimed_at || gift.expires_at)}</span>
                </div>
                <div class="free-gift-history-reward">
                    ${getRewardIcon(gift.reward_type)} ${escapeHtml(formatRewardPrize(gift.reward_amount, gift.reward_type))}
                </div>
                <span class="free-gift-history-status ${gift.status}">${gift.status.toUpperCase()}</span>
            </div>
        `).join('');
    }

    popup.style.display = 'flex';
}

function closeFreeGiftHistoryPopup() {
    const popup = document.getElementById('freeGiftHistoryPopup');
    if (popup) {
        popup.style.display = 'none';
    }
}

// Utility functions
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatNumber(num) {
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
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

function getGiftIcon(gift) {
    const rewardType = String(gift && gift.reward_type || '').toLowerCase();
    const icon = gift && gift.icon;
    return ['balance', 'cash', 'money', 'etb'].includes(rewardType) ||
        ['💰', '💸', '💵', '💲', '💶', '🤑'].includes(icon)
        ? '🎁'
        : (icon || '🎁');
}

function showToast(message, type = 'info') {
    // Use existing toast system if available
    if (window.showToast) {
        window.showToast(message, type);
        return;
    }
    
    // Simple fallback toast
    const toast = document.createElement('div');
    toast.style.cssText = `
        position: fixed;
        bottom: 80px;
        left: 50%;
        transform: translateX(-50%);
        padding: 12px 24px;
        border-radius: 8px;
        font-weight: 600;
        font-size: 0.85rem;
        z-index: 99999;
        animation: slideUp 0.3s ease;
        ${type === 'success' ? 'background: linear-gradient(135deg, #00FF88, #00CC6A); color: #003311;' : ''}
        ${type === 'error' ? 'background: linear-gradient(135deg, #FF4444, #CC0000); color: white;' : ''}
        ${type === 'info' ? 'background: linear-gradient(135deg, #00E5FF, #0099CC); color: white;' : ''}
    `;
    toast.textContent = message;
    document.body.appendChild(toast);
    
    setTimeout(() => {
        toast.style.animation = 'slideUp 0.3s ease reverse';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// Add keyframe animation if not exists
if (!document.getElementById('toast-keyframes')) {
    const style = document.createElement('style');
    style.id = 'toast-keyframes';
    style.textContent = `
        @keyframes slideUp {
            from { opacity: 0; transform: translateX(-50%) translateY(20px); }
            to { opacity: 1; transform: translateX(-50%) translateY(0); }
        }
    `;
    document.head.appendChild(style);
}