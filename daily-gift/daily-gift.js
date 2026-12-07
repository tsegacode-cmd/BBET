// Daily Gift Page Logic
let dailyGiftData = {
    streak: 0,
    last_claimed: null,
    next_claim_at: null,
    weekly_progress: 0,
    claimed_days: []
};

let dailyRewards = [];
let timerInterval = null;
let isClaimAvailable = false;
let dailyGiftSettingsLoaded = false;

function getDailyGiftAuthHeaders() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
}

function formatDailyReward(reward) {
    return String(reward.type || '').toLowerCase() === 'try_again'
        ? 'Try again'
        : `+${formatNumber(reward.amount)}`;
}

function getCurrentGiftDay() {
    const weekday = new Date().getUTCDay();
    return weekday === 0 ? 7 : weekday;
}

function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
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
                console.warn(`Could not sync ${key} after daily gift claim:`, error);
            }
        }
    }
    if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
    window.dispatchEvent(new Event('walletUpdated'));
}

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('page-daily-gift')) {
        initDailyGiftPage();
    }
});

window.addEventListener('pageLoaded', (e) => {
    if (e.detail.page === 'daily-gift') {
        initDailyGiftPage();
    }
});

async function initDailyGiftPage() {
    console.log('📅 Initializing Daily Gift page');
    await loadDailyGiftData();
    renderUpcomingRewards();
    renderFullSchedule();
    startTimer();
    updateWeeklyProgress();
}

async function loadDailyGiftData() {
    try {
        const response = await fetch('/api/daily-gifts', {
            cache: 'no-store',
            headers: getDailyGiftAuthHeaders()
        });
        const data = await response.json();
        if (!response.ok || !data.success || !data.data) {
            throw new Error(data.message || `Daily gift request failed (${response.status})`);
        }

        dailyGiftData = { ...dailyGiftData, ...data.data };
        dailyGiftSettingsLoaded = true;
        dailyRewards = (Array.isArray(data.data.rewards) ? data.data.rewards : [])
            .filter(reward => String(reward.status || 'active').toLowerCase() === 'active')
            .map(reward => ({
                ...reward,
                day: Number(reward.day_number),
                amount: Number(reward.reward_amount),
                type: reward.reward_type
            }));
        updateDailyGiftDisplay();
        renderUpcomingRewards();
        renderFullSchedule();
        updateWeeklyProgress();
    } catch (error) {
        console.error('Could not load Daily Gift settings:', error);
        dailyGiftSettingsLoaded = false;
        isClaimAvailable = false;
        const claimButton = document.getElementById('dailyClaimBtn');
        if (claimButton) {
            claimButton.disabled = true;
            claimButton.textContent = 'Sign in to load rewards';
        }
        const nextRewardText = document.getElementById('nextRewardText');
        if (nextRewardText) nextRewardText.textContent = 'Unable to load rewards';
        const rewardAmount = document.getElementById('dailyRewardAmount');
        if (rewardAmount) rewardAmount.textContent = '—';
        const schedule = document.getElementById('fullScheduleList');
        if (schedule) schedule.innerHTML = `<p role="alert">${escapeHtml(error.message)}</p>`;
    }
}

function updateDailyGiftDisplay() {
    const today = new Date();
    const currentDay = getCurrentGiftDay();
    const reward = dailyRewards.find(item => Number(item.day) === currentDay);
    
    if (!reward) return;

    // Update card elements
    const iconEl = document.getElementById('dailyGiftIcon');
    const dayLabel = document.getElementById('dailyDayLabel');
    const amountEl = document.getElementById('dailyRewardAmount');
    const typeEl = document.getElementById('dailyRewardType');
    const claimedState = document.getElementById('dailyClaimedState');
    const claimSection = document.getElementById('dailyClaimBtn').parentElement;

    if (iconEl) iconEl.textContent = getDailyRewardIcon(reward);
    if (dayLabel) dayLabel.textContent = `Day ${currentDay} - ${getDayName(currentDay)}`;
    if (amountEl) {
        amountEl.textContent = formatDailyReward(reward);
        amountEl.style.color = '#FFD700';
    }
    if (typeEl) typeEl.textContent = reward.type === 'try_again' ? '' : getDailyRewardTypeLabel(reward.type).toUpperCase();

    // Check if already claimed today
    if (dailyGiftData.already_claimed_today) {
        // Already claimed today
        isClaimAvailable = false;
        if (claimedState) claimedState.style.display = 'block';
        if (claimSection) claimSection.style.display = 'none';
    } else {
        // Not claimed yet
        isClaimAvailable = true;
        if (claimedState) claimedState.style.display = 'none';
        if (claimSection) claimSection.style.display = 'block';
    }

    // Update streak display
    const streakEl = document.getElementById('streakCount');
    if (streakEl) streakEl.textContent = dailyGiftData.streak || 0;

    // Update next reward preview
    const nextDay = currentDay >= 7 ? 1 : currentDay + 1;
    const nextReward = dailyRewards[nextDay - 1];
    const nextRewardText = document.getElementById('nextRewardText');
    if (nextReward && nextRewardText) {
        nextRewardText.textContent = `${getDailyRewardIcon(nextReward)} ${formatDailyReward(nextReward)}`;
    }
}

function renderUpcomingRewards() {
    const container = document.getElementById('upcomingRewardsGrid');
    if (!container) return;

    const today = new Date();
    const currentDay = getCurrentGiftDay();

    const claimedDays = new Set((dailyGiftData.claimed_days || []).map(day => Number(day)));

    let html = '';
    dailyRewards
        .filter(reward => Number(reward.day) >= currentDay)
        .filter(reward => !claimedDays.has(Number(reward.day)))
        .forEach(reward => {
            const dayNum = Number(reward.day);
            let statusClass = '';
            let label = 'UPCOMING';
            
            if (dayNum === currentDay) {
                statusClass = 'today';
                label = 'TODAY';
            }

            html += `
                <div class="upcoming-reward-item ${statusClass}" onclick="showRewardDetail(${dayNum})">
                    <div class="reward-day">Day ${dayNum}</div>
                    <div class="reward-icon">${getDailyRewardIcon(reward)}</div>
                    <div class="reward-amount">${formatDailyReward(reward)}</div>
                    <div class="reward-type">${reward.type === 'try_again' ? '' : getDailyRewardTypeLabel(reward.type)}</div>
                </div>
            `;
        });

    container.innerHTML = html;
}

function renderFullSchedule() {
    const container = document.getElementById('fullScheduleList');
    if (!container) return;

    const claimedDays = dailyGiftData.claimed_days || [];
    const currentDayNum = getCurrentGiftDay();

    let html = '';
    dailyRewards.forEach(reward => {
        const dayNum = Number(reward.day);
        let statusClass = 'upcoming';
        let statusLabel = 'UPCOMING';
        
        if (claimedDays.includes(dayNum)) {
            statusClass = 'claimed';
            statusLabel = 'CLAIMED';
        } else if (dayNum === currentDayNum) {
            statusClass = 'current';
            statusLabel = 'TODAY';
        }

        const isSpecial = dayNum === 7;
        const specialClass = isSpecial ? 'special-bonus' : '';

        html += `
            <div class="schedule-item ${specialClass}">
                <div class="schedule-day">${getDayName(dayNum).substring(0, 3)} <span style="display: block; font-size: 0.7rem; color: rgba(255,255,255,0.3);">Day ${dayNum}</span></div>
                <div class="schedule-reward">
                    <span class="schedule-icon">${getDailyRewardIcon(reward)}</span>
                    <div>
                        <div class="schedule-reward-amount">${formatDailyReward(reward)}${reward.type === 'try_again' ? '' : ` ${getDailyRewardTypeLabel(reward.type)}`}</div>
                        <div class="schedule-reward-type">${reward.description}</div>
                    </div>
                </div>
                <span class="schedule-status ${statusClass}">${statusLabel}</span>
            </div>
        `;
    });

    container.innerHTML = html;
}

function showRewardDetail(dayNum) {
    const reward = dailyRewards.find(item => Number(item.day) === Number(dayNum));
    if (!reward) return;

    const msg = `Day ${dayNum} - ${getDayName(dayNum)}\n${getDailyRewardIcon(reward)} Reward: ${formatDailyReward(reward)}${reward.type === 'try_again' ? '' : ` ${getDailyRewardTypeLabel(reward.type)}`}\n${reward.description}`;
    if (window.showToast) {
        window.showToast(msg, 'info');
    } else {
        alert(msg);
    }
}

function getDayName(dayNum) {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    return days[dayNum - 1] || 'Unknown';
}

function getDailyRewardTypeLabel(type) {
    const normalized = String(type || '').toLowerCase();
    if (normalized === 'try_again') return 'Try again';
    if (['balance', 'cash', 'money', 'etb'].includes(normalized)) return 'ETB';
    if (normalized === 'bonus') return 'ETB bonus';
    return String(type || '');
}

function getDailyRewardIcon(reward) {
    const type = String(reward && reward.type || '').toLowerCase();
    const icon = reward && reward.icon;
    if (['balance', 'cash', 'money', 'etb'].includes(type) || ['💰', '💸', '💵', '💲', '💶', '🤑'].includes(icon)) return '🎁';
    return icon || '🎁';
}

function updateWeeklyProgress() {
    const progress = dailyGiftData.weekly_progress || 0;
    const progressPercent = Math.max(0, Math.min(100, (progress / 7) * 100));
    
    const progressBar = document.getElementById('weeklyProgressBar');
    const progressText = document.getElementById('weeklyProgressText');
    
    if (progressBar) progressBar.style.width = `${progressPercent}%`;
    if (progressText) progressText.textContent = `Day ${progress} of 7`;
}

function startTimer() {
    if (timerInterval) clearInterval(timerInterval);
    
    timerInterval = setInterval(() => {
        const now = new Date();
        
        // Calculate time until next midnight (next claim)
        const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
        const diff = tomorrow - now;
        
        if (diff <= 0) {
            // It's past midnight, reload the gift state
            loadDailyGiftData();
            return;
        }

        const hours = Math.floor(diff / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);

        const hoursEl = document.getElementById('timerHours');
        const minutesEl = document.getElementById('timerMinutes');
        const secondsEl = document.getElementById('timerSeconds');

        if (hoursEl) hoursEl.textContent = String(hours).padStart(2, '0');
        if (minutesEl) minutesEl.textContent = String(minutes).padStart(2, '0');
        if (secondsEl) secondsEl.textContent = String(seconds).padStart(2, '0');
        
        // Enable/disable claim button based on availability
        updateClaimButtonState();
    }, 1000);
}

function updateClaimButtonState() {
    const claimBtn = document.getElementById('dailyClaimBtn');
    if (!claimBtn) return;

    if (!dailyGiftSettingsLoaded) {
        isClaimAvailable = false;
        claimBtn.disabled = true;
        return;
    }

    if (dailyGiftData.already_claimed_today) {
        isClaimAvailable = false;
        claimBtn.disabled = true;
        claimBtn.textContent = 'Claimed';
        claimBtn.style.background = 'linear-gradient(135deg, #00FF88, #00CC6A)';
        claimBtn.style.color = '#003311';
    } else {
        isClaimAvailable = true;
        claimBtn.disabled = false;
        claimBtn.textContent = 'CLAIM DAILY GIFT';
        claimBtn.style.background = 'linear-gradient(135deg, #FFD700, #FFA500)';
        claimBtn.style.color = '#2a1500';
    }
}

async function claimDailyGift() {
    if (!isClaimAvailable) {
        showToast('You have already claimed today\'s gift!', 'error');
        return;
    }

    const claimBtn = document.getElementById('dailyClaimBtn');
    if (claimBtn) {
        claimBtn.disabled = true;
        claimBtn.textContent = 'Claiming...';
    }

    try {
        const currentDay = getCurrentGiftDay();
        const response = await fetch('/api/daily-gifts/claim', {
            method: 'POST',
            headers: { ...getDailyGiftAuthHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ day: currentDay })
        });
        const data = await response.json();
        if (!response.ok || !data.success || !data.reward) {
            throw new Error(data.message || `Claim failed (${response.status})`);
        }

        syncRewardWalletBalances(data.balances);
        dailyGiftData.already_claimed_today = true;
        dailyGiftData.last_claimed = data.claimed_at || new Date().toISOString();
        isClaimAvailable = false;
        showClaimSuccess({
            icon: data.reward.icon || '🎁',
            amount: Number(data.reward.reward_amount),
            type: data.reward.reward_type
        }, currentDay);
        await loadDailyGiftData();
    } catch (error) {
        console.error('Could not claim daily gift:', error);
        showToast(error.message || 'Could not claim the daily gift.', 'error');
        if (claimBtn) {
            claimBtn.disabled = false;
            claimBtn.textContent = 'CLAIM DAILY GIFT';
        }
    }
}

function showClaimSuccess(reward, dayNum) {
    const iconEl = document.getElementById('claimRewardIcon');
    const amountEl = document.getElementById('claimRewardDisplay');
    const dayEl = document.getElementById('claimDayNumber');

    const rewardIcon = getDailyRewardIcon(reward);
    if (iconEl) iconEl.textContent = rewardIcon;
    if (amountEl) {
        amountEl.innerHTML = `
            <span style="font-size: 2.5rem;">${escapeHtml(rewardIcon)}</span>
            <div>
                <div style="color: #00FF88; font-size: 1.8rem; font-weight: 700;">${formatDailyReward(reward)}</div>
                ${reward.type === 'try_again' ? '' : `<div style="color: rgba(255, 255, 255, 0.7); font-size: 0.75rem; text-transform: uppercase;">${escapeHtml(getDailyRewardTypeLabel(reward.type))}</div>`}
            </div>
        `;
    }
    if (dayEl) dayEl.textContent = dayNum;

    const popup = document.getElementById('claimSuccessPopup');
    if (popup) popup.style.display = 'flex';

    // Auto close after 5 seconds
    setTimeout(() => {
        closeClaimSuccessPopup();
    }, 5000);
}

function closeClaimSuccessPopup() {
    const popup = document.getElementById('claimSuccessPopup');
    if (popup) {
        popup.style.display = 'none';
        popup.style.animation = '';
    }
}

function openFullSchedulePopup() {
    const popup = document.getElementById('fullSchedulePopup');
    if (popup) {
        popup.style.display = 'flex';
    }
}

function closeFullSchedulePopup() {
    const popup = document.getElementById('fullSchedulePopup');
    if (popup) {
        popup.style.display = 'none';
    }
}

function formatNumber(num) {
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return num.toString();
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

// Page cleanup
window.addEventListener('pageUnload', (e) => {
    if (e.detail.page === 'daily-gift') {
        if (timerInterval) clearInterval(timerInterval);
    }
});