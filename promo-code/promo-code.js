// Promo Code Page Logic
let promoCodesData = [];
let myPromoCodes = [];
let promoHistory = [];
let promoFilter = 'available';
let selectedPromoCode = null;

function getPromoAuthHeaders() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
}

async function readPromoResponse(response) {
    let data;
    try {
        data = await response.json();
    } catch (error) {
        throw new Error(`Could not read the promo-code response (HTTP ${response.status})`);
    }
    if (!response.ok || !data.success) {
        throw new Error(data.message || `Promo-code request failed (${response.status})`);
    }
    return data;
}

function syncRewardWalletBalances(balances) {
    if (!balances) return;
    window.actualBalance = Number(balances.balance) || 0;
    for (const storage of [sessionStorage, localStorage]) {
        for (const key of ['currentUser', 'kasaGamesUser']) {
            try {
                const user = JSON.parse(storage.getItem(key) || 'null');
                if (!user) continue;
                Object.assign(user, balances);
                storage.setItem(key, JSON.stringify(user));
            } catch (error) {
                console.warn(`Could not sync ${key} after promo-code redemption:`, error);
            }
        }
    }
    if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
    window.dispatchEvent(new Event('walletUpdated'));
}

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('page-promo-code')) {
        initPromoCodePage();
    }
});

window.addEventListener('pageLoaded', (e) => {
    if (e.detail.page === 'promo-code') {
        initPromoCodePage();
    }
});

async function initPromoCodePage() {
    console.log('🔑 Initializing Promo Code page');
    await loadMyPromoCodes();
    await loadPromoCodes();
    updateStats();
}

async function loadPromoCodes() {
    const container = document.getElementById('promoAvailableList');
    if (!container) return;

    container.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 2.5rem; margin-bottom: 12px;">🔑</div><p>Loading promo codes...</p></div>';

    try {
        const response = await fetch('/api/promo-codes', { cache: 'no-store' });
        const data = await readPromoResponse(response);
        const claimedCodes = new Set(myPromoCodes.map(code => String(code.code).toUpperCase()));
        promoCodesData = (Array.isArray(data.data) ? data.data : []).map(code => ({
            ...code,
            status: claimedCodes.has(String(code.code).toUpperCase()) ? 'claimed' : 'available'
        })).filter(code => code.status !== 'claimed');
        renderPromoCodeList();
        updateStats();
    } catch (error) {
        console.error('Error loading promo codes:', error);
        container.innerHTML = `<div role="alert" style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.7);"><div style="font-size: 2.5rem; margin-bottom: 12px;">⚠️</div><p>${escapeHtml(error.message)}</p></div>`;
    }
}

function renderPromoCodeList() {
    const container = document.getElementById('promoAvailableList');
    const countEl = document.getElementById('promoAvailableCount');
    if (!container) return;

    let filtered = promoCodesData.filter(c => c.status === 'available');

    if (countEl) {
        countEl.textContent = `${filtered.length} available`;
    }

    if (filtered.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 2.5rem; margin-bottom: 12px;">🔑</div><p>No available promo codes. Check back later!</p></div>';
        return;
    }

    container.innerHTML = filtered.map(code => `
        <div class="promo-code-item ${code.status} ${selectedPromoCode && selectedPromoCode.id === code.id ? 'selected' : ''}" onclick="selectPromoCode(${code.id})">
            <div class="promo-code-item-header">
                <div>
                    <div class="promo-code-item-title">${escapeHtml(code.title)}</div>
                    <div class="promo-code-item-code">${escapeHtml(code.code)}</div>
                </div>
                <span class="promo-code-status-badge ${code.status}">${code.status}</span>
            </div>
            <div class="promo-code-item-desc">${escapeHtml(code.description)}</div>
            <div class="promo-code-item-reward">
                <div class="promo-code-item-reward-details">
                    <span class="promo-code-reward-icon">${getRewardIcon(code.reward_type)}</span>
                    <span class="promo-code-reward-amount">${formatPromoReward(code)}</span>
                    ${code.reward_type === 'try_again' ? '' : `<span class="promo-code-reward-type">${escapeHtml(getRewardUnit(code.reward_type))}</span>`}
                </div>
                <span class="promo-code-item-expires">Expires: ${formatDate(code.expires_at)}</span>
            </div>
        </div>
    `).join('');
}

function selectPromoCode(codeId) {
    selectedPromoCode = promoCodesData.find(c => c.id === codeId);
    renderPromoCodeList();
    updateResultCard();
    
    // Auto-fill the input
    const input = document.getElementById('promoCodeInput');
    if (input && selectedPromoCode) {
        input.value = selectedPromoCode.code;
    }
}

function updateResultCard() {
    const card = document.getElementById('promoResultCard');
    const iconEl = document.getElementById('promoResultIcon');
    const titleEl = document.getElementById('promoResultTitle');
    const descEl = document.getElementById('promoResultDesc');
    const rewardEl = document.getElementById('promoResultReward');
    const rewardAmountEl = document.getElementById('promoResultRewardAmount');
    const rewardTypeEl = document.getElementById('promoResultRewardType');
    
    if (!selectedPromoCode) {
        card.className = 'promo-tab-panel';
        card.style.border = '2px dashed rgba(255, 255, 255, 0.1)';
        card.style.boxShadow = 'none';
        iconEl.style.opacity = '0.5';
        iconEl.textContent = '🔑';
        titleEl.textContent = 'Enter a code';
        titleEl.style.color = 'rgba(255, 255, 255, 0.7)';
        descEl.textContent = 'Enter or select a promo code to see reward details';
        descEl.style.color = 'rgba(255, 255, 255, 0.45)';
        if (rewardEl) rewardEl.style.display = 'none';
        return;
    }

    const code = selectedPromoCode;
    card.style.border = '2px solid';
    card.style.boxShadow = '0 0 20px rgba(0, 229, 255, 0.3)';
    
    iconEl.style.opacity = '1';
    iconEl.textContent = getRewardIcon(code.reward_type);
    titleEl.textContent = code.title;
    titleEl.style.color = '#00E5FF';
    descEl.textContent = code.description;
    descEl.style.color = 'rgba(255, 255, 255, 0.8)';
    
    if (rewardEl) {
        rewardEl.style.display = 'block';
        if (rewardAmountEl) rewardAmountEl.textContent = formatPromoReward(code);
        if (rewardTypeEl) rewardTypeEl.textContent = code.reward_type === 'try_again' ? '' : getRewardUnit(code.reward_type);
    }
}

async function applyPromoCode() {
    const input = document.getElementById('promoCodeInput');
    const code = input?.value?.trim().toUpperCase();
    
    if (!code || code.length < 3) {
        showToast('Please enter a valid promo code', 'error');
        return;
    }

    // Visual feedback
    input.classList.add('valid');
    setTimeout(() => input.classList.remove('valid'), 300);

    if (!getPromoAuthHeaders().Authorization) {
        showToast('Sign in before redeeming a promo code.', 'error');
        return;
    }

    const applyButton = document.getElementById('promoApplyBtn');
    if (applyButton) applyButton.disabled = true;
    try {
        const response = await fetch('/api/promo-codes/claim', {
            method: 'POST',
            headers: { ...getPromoAuthHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: code })
        });
        const data = await readPromoResponse(response);
        const foundCode = data.promo;
        if (!foundCode) throw new Error('The server did not return the redeemed promo code');

        syncRewardWalletBalances(data.balances);
        selectedPromoCode = null;
        await Promise.all([loadPromoCodes(), loadMyPromoCodes()]);
        renderHistory();
        updateStats();
        updateResultCard();
        input.value = '';
        showApplyResult(true, foundCode);
    } catch (error) {
        console.error('Could not redeem promo code:', error);
        showToast(error.message || 'Could not redeem the promo code.', 'error');
        showApplyResult(false, null);
        input.classList.add('invalid');
        setTimeout(() => input.classList.remove('invalid'), 500);
    } finally {
        if (applyButton) applyButton.disabled = false;
    }
}

function showApplyResult(success, code) {
    const popup = document.getElementById('promoApplyResultPopup');
    if (!popup) return;

    const iconEl = document.getElementById('promoApplyResultIcon');
    const titleEl = document.getElementById('promoApplyResultTitle');
    const descEl = document.getElementById('promoApplyResultDesc');
    const rewardEl = document.getElementById('promoApplyResultReward');
    const amountEl = document.getElementById('promoApplyResultAmount');
    const typeEl = document.getElementById('promoApplyResultType');

    if (success && code) {
        popup.style.border = '2px solid #00FF88';
        iconEl.textContent = '🎉';
        titleEl.textContent = 'Code Applied!';
        titleEl.style.color = '#FFD700';
        descEl.textContent = `Your code ${code.code} has been successfully redeemed`;
        descEl.style.color = 'rgba(255, 255, 255, 0.8)';
        if (rewardEl) {
            rewardEl.style.display = 'block';
            amountEl.textContent = formatPromoReward(code);
            typeEl.textContent = code.reward_type === 'try_again' ? '' : getRewardUnit(code.reward_type).toUpperCase();
        }
    } else {
        popup.style.border = '2px solid #FF4444';
        iconEl.textContent = '❌';
        titleEl.textContent = 'Invalid Code';
        titleEl.style.color = '#FF4444';
        descEl.textContent = 'The promo code you entered is invalid or has expired';
        descEl.style.color = 'rgba(255, 255, 255, 0.8)';
        if (rewardEl) rewardEl.style.display = 'none';
    }

    // Reset border on close
    popup.addEventListener('transitionend', () => {
        popup.style.border = '';
    }, { once: true });

    popup.style.display = 'flex';

    setTimeout(() => {
        popup.style.display = 'none';
    }, 5000);
}

async function loadMyPromoCodes() {
    const container = document.getElementById('promoMyCodesList');
    if (container) container.innerHTML = '<p role="status">Loading your redeemed codes…</p>';
    try {
        const response = await fetch('/api/promo-codes/claims', {
            cache: 'no-store',
            headers: getPromoAuthHeaders()
        });
        const data = await readPromoResponse(response);
        myPromoCodes = Array.isArray(data.data) ? data.data : [];
        myPromoCodes = myPromoCodes.map(code => ({ ...code, status: 'claimed' }));
        const claimedCodes = new Set(myPromoCodes.map(code => String(code.code).toUpperCase()));
        promoCodesData = promoCodesData.map(code => ({
            ...code,
            status: claimedCodes.has(String(code.code).toUpperCase()) ? 'claimed' : 'available'
        }));
        promoHistory = [...myPromoCodes];
        renderPromoCodeList();
        renderMyPromoCodes();
        renderHistory();
        updateStats();
    } catch (error) {
        console.error('Could not load promo-code history:', error);
        myPromoCodes = [];
        promoHistory = [];
        if (container) container.innerHTML = `<p role="alert">${escapeHtml(error.message)}</p>`;
        renderHistory();
    }
}

function renderMyPromoCodes() {
    const container = document.getElementById('promoMyCodesList');
    const countEl = document.getElementById('promoMyCodesCount');
    if (!container) return;

    if (countEl) {
        countEl.textContent = `${myPromoCodes.length} codes`;
    }

    if (myPromoCodes.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 2.5rem; margin-bottom: 12px;">📜</div><p>You have no saved promo codes</p><p style="font-size: 0.8rem; margin-top: 8px; color: rgba(255, 255, 255, 0.4);">Claim promo codes from promotions and bonuses</p></div>';
        return;
    }

    container.innerHTML = myPromoCodes.map(code => `
        <div class="promo-code-item claimed">
            <div class="promo-code-item-header">
                <div>
                    <div class="promo-code-item-title">${escapeHtml(code.title)}</div>
                    <div class="promo-code-item-code">${escapeHtml(code.code)}</div>
                </div>
                <span class="promo-code-status-badge claimed">CLAIMED</span>
            </div>
            <div class="promo-code-item-desc">${escapeHtml(code.description)}</div>
            <div class="promo-code-item-reward">
                <div class="promo-code-item-reward-details">
                    <span class="promo-code-reward-icon">${getRewardIcon(code.reward_type)}</span>
                    <span class="promo-code-reward-amount">+${formatNumber(code.reward_amount)}</span>
                    <span class="promo-code-reward-type">${escapeHtml(getRewardUnit(code.reward_type))}</span>
                </div>
                <span class="promo-code-item-expires">Claimed: ${formatDate(code.claimed_at)}</span>
            </div>
        </div>
    `).join('');
}

function renderHistory() {
    const container = document.getElementById('promoHistoryList');
    const countEl = document.getElementById('promoHistoryCount');
    if (!container) return;

    if (countEl) {
        countEl.textContent = `${promoHistory.length} redemptions`;
    }

    if (promoHistory.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 2.5rem; margin-bottom: 12px;">📋</div><p>No redemption history yet</p></div>';
        return;
    }

    container.innerHTML = promoHistory.map(entry => `
        <div class="promo-history-item">
            <div class="promo-history-header">
                <span class="promo-history-code">${escapeHtml(entry.code)}</span>
                <span class="promo-history-date">${formatDate(entry.claimed_at)}</span>
            </div>
            <div class="promo-history-details">
                <span>${getRewardIcon(entry.reward_type)} ${formatPromoReward(entry)}</span>
                ${entry.reward_type === 'try_again' ? '' : `<span class="promo-history-type">${escapeHtml(getRewardUnit(entry.reward_type))}</span>`}
            </div>
            <div style="margin-top: 8px; color: #FFD700; font-size: 0.75rem; font-weight: 600;">${escapeHtml(entry.title)}</div>
        </div>
    `).join('');
}

function showPromoTab(tab) {
    promoFilter = tab;
    
    // Update tab buttons
    document.querySelectorAll('.promo-tab-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.color = '';
    });
    
    let activeBtn;
    if (tab === 'available') activeBtn = document.getElementById('promoTabAvailable');
    else if (tab === 'my-codes') activeBtn = document.getElementById('promoTabMyCodes');
    else if (tab === 'history') activeBtn = document.getElementById('promoTabHistory');
    
    if (activeBtn) {
        activeBtn.classList.add('active');
    }
    
    // Update tab panels
    document.querySelectorAll('.promo-tab-panel').forEach(panel => {
        panel.classList.remove('active');
        panel.style.display = 'none';
    });
    
    const activePanel = document.getElementById(`promoTabPanel${tab === 'available' ? 'Available' : tab === 'my-codes' ? 'MyCodes' : 'History'}`);
    if (activePanel) {
        activePanel.classList.add('active');
        activePanel.style.display = 'flex';
        activePanel.style.flexDirection = 'column';
    }
    
    // Reload content based on tab
    if (tab === 'my-codes') {
        loadMyPromoCodes();
    } else if (tab === 'history') {
        renderHistory();
    } else {
        renderPromoCodeList();
    }
}

function openPromoDetailPopup(codeId) {
    const code = promoCodesData.find(c => c.id === codeId) || myPromoCodes.find(c => c.id === codeId);
    if (!code) return;

    const contentEl = document.getElementById('promoDetailContent');
    if (!contentEl) return;

    contentEl.innerHTML = `
        <div style="text-align: center; margin-bottom: 24px;">
            <div style="font-size: 3.5rem; margin-bottom: 12px;">${getPromoCodeIcon(code)}</div>
            <h2 style="color: #FFD700; font-size: 1.4rem; font-weight: 700; margin: 0;">${escapeHtml(code.title)}</h2>
        </div>
        
        <div class="promo-detail-code-display">${escapeHtml(code.code)}</div>
        
        <p style="color: rgba(255, 255, 255, 0.7); font-size: 0.85rem; line-height: 1.5; margin: 16px 0;">
            ${escapeHtml(code.description)}
        </p>
        
        <div class="promo-detail-reward-display">
            <div style="text-align: center;">
                <div style="font-size: 1.5rem;">${getRewardIcon(code.reward_type)}</div>
                <div style="color: rgba(255, 255, 255, 0.6); font-size: 0.6rem; text-transform: uppercase;">Reward</div>
            </div>
            <div class="promo-detail-reward-amount">+${formatNumber(code.reward_amount)}</div>
            <div style="display: flex; flex-direction: column;">
            <div style="color: #fff; font-size: 0.9rem; font-weight: 700;">${escapeHtml(getRewardUnit(code.reward_type).toUpperCase())}</div>
            <div style="color: rgba(255, 255, 255, 0.5); font-size: 0.65rem;">Min stake: ${formatNumber(code.min_bet)} ETB</div>
            </div>
        </div>
        
        <div style="background: rgba(0, 0, 0, 0.3); border-radius: 10px; padding: 12px; margin: 16px 0;">
            <div class="promo-detail-row">
                <span class="promo-detail-label">Status</span>
                <span class="promo-detail-value" style="color: ${code.status === 'available' ? '#00FF88' : code.status === 'claimed' ? '#FF9800' : '#FF4444'};">${code.status.toUpperCase()}</span>
            </div>
            <div class="promo-detail-row">
                <span class="promo-detail-label">Expires</span>
                <span class="promo-detail-value">${formatDate(code.expires_at)}</span>
            </div>
            ${code.claimed_at ? `
            <div class="promo-detail-row">
                <span class="promo-detail-label">Claimed At</span>
                <span class="promo-detail-value">${formatDate(code.claimed_at)}</span>
            </div>
            ` : ''}
        </div>
    `;

    const popup = document.getElementById('promoDetailPopup');
    if (popup) popup.style.display = 'flex';
}

function closePromoDetailPopup() {
    const popup = document.getElementById('promoDetailPopup');
    if (popup) popup.style.display = 'none';
}

function updateStats() {
    const totalUsed = (myPromoCodes || []).length;
    const available = promoCodesData.filter(c => c.status === 'available').length;
    
    const totalEl = document.getElementById('promoTotalUsed');
    const availEl = document.getElementById('promoTotalAvailable');
    
    if (totalEl) totalEl.textContent = totalUsed;
    if (availEl) availEl.textContent = available;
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

function getRewardUnit(type) {
    const normalized = String(type || '').toLowerCase();
    if (normalized === 'try_again') return 'Try again';
    if (['balance', 'cash', 'money', 'etb'].includes(normalized)) return 'ETB';
    if (normalized === 'bonus') return 'ETB bonus';
    return String(type || '');
}

function formatPromoReward(promo) {
    return String(promo.reward_type || '').toLowerCase() === 'try_again'
        ? 'Try again'
        : `+${formatNumber(promo.reward_amount)}`;
}

function getPromoCodeIcon(code) {
    const icon = code && code.icon;
    return getRewardUnit(code.reward_type) === 'ETB' || ['💰', '💸', '💵', '💲', '💶', '🤑'].includes(icon)
        ? '🎁'
        : (icon || getRewardIcon(code.reward_type));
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