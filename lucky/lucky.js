// Lucky Page JavaScript
console.log('🍀 Lucky page loaded');

// Current active filter (all / equipment / prize / history)
let currentLuckyFilter = 'all';
let luckyHistoryPage = 1;
const luckyHistoryPageSize = 10;
let luckyHistoryItemType = '';
let lastLuckyHistoryRefreshAt = 0;
let luckyHistoryTotal = 0;
let luckyHistoryTotalPages = 1;
let luckyHistoryRequestId = 0;

let gameRTP = 95;
let gameProfitMargin = 5;

function loadGameRTPSettings() {
    fetch('/api/game-rtp/lucky')
        .then(res => res.json())
        .then(data => {
            if (data.success && data.settings) {
                gameRTP = data.settings.rtp || 95;
                gameProfitMargin = 100 - gameRTP;
                console.log(`🍀 Loaded Lucky Draw RTP: ${gameRTP}%, Margin: ${gameProfitMargin}%`);
            }
        })
        .catch(err => console.warn('Could not load game RTP settings:', err));
}

function getRTPMultiplier() {
    return gameRTP / 100;
}

// ===== DRAW DATE & TIME =====
// SQLite's CURRENT_TIMESTAMP stores UTC as "YYYY-MM-DD HH:MM:SS" with no timezone
// marker, so a plain Date parse would read it as local time and drift by the
// browser's offset. Parse it explicitly as UTC, then render in local time.
function parseDrawDate(value) {
    if (!value) return null;

    if (value instanceof Date) {
        return isNaN(value.getTime()) ? null : value;
    }

    const str = String(value).trim();
    if (!str) return null;

    // "YYYY-MM-DD HH:MM:SS" (SQLite) - treat as UTC
    let m = str.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (m) {
        return new Date(Date.UTC(
            +m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0
        ));
    }

    // ISO 8601 with an explicit Z or +hh:mm offset - Date handles these natively
    if (/[Zz]|[+-]\d{2}:?\d{2}$/.test(str)) {
        const parsed = new Date(str);
        return isNaN(parsed.getTime()) ? null : parsed;
    }

    // Anything else - last resort
    const fallback = new Date(str);
    return isNaN(fallback.getTime()) ? null : fallback;
}

// Full date and time, e.g. "25 Sep 2026, 7:59 PM"
function formatDrawDateTime(value) {
    const d = parseDrawDate(value);
    if (!d) return '-';
    return d.toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
}

// Date only, e.g. "25 Sep 2026"
function formatDrawDate(value) {
    const d = parseDrawDate(value);
    if (!d) return '-';
    return d.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });
}

// Time only, e.g. "7:59 PM"
function formatDrawTime(value) {
    const d = parseDrawDate(value);
    if (!d) return '-';
    return d.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
}

// Short relative label used on the TV, e.g. "just now", "5m ago", "3h ago", "2d ago"
function formatDrawRelative(value) {
    const d = parseDrawDate(value);
    if (!d) return '';
    const seconds = Math.floor((Date.now() - d.getTime()) / 1000);
    if (seconds < 0) return 'just now';
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return formatDrawDate(d);
}

// ===== LOGGED-IN USER =====
// The lucky server derives ticket prices from the database and deducts them from
// the wallet, so we must always send the real user id when one is available.
function getLuckyUser() {
    try {
        const raw = localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser');
        if (!raw) return null;
        const u = JSON.parse(raw);
        if (!u || !u.id) return null;
        return { id: u.id, name: u.fullname || u.username || '', phone: u.phone || '' };
    } catch (e) {
        console.warn('Could not read currentUser:', e);
        return null;
    }
}

function getLuckyAuthHeaders() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    return token ? { Authorization: 'Bearer ' + token } : null;
}

// Live balance, refreshed from the server so booking never shows a stale amount.
async function fetchLuckyBalance() {
    const user = getLuckyUser();
    const headers = getLuckyAuthHeaders();
    if (!user || !headers) return null;
    try {
        const res = await fetch(`/api/lucky/balance/${user.id}`, { headers });
        const data = await res.json();
        if (res.ok && data.success) {
            try {
                const raw = localStorage.getItem('currentUser');
                if (raw) {
                    const u = JSON.parse(raw);
                    u.balance = data.data.balance;
                    localStorage.setItem('currentUser', JSON.stringify(u));
                }
            } catch (e) { /* cache update is best effort */ }
            return data.data.balance;
        }
    } catch (e) {
        console.warn('Balance fetch failed:', e);
    }
    return null;
}

// ===== FILTER TABS =====
window.setLuckyFilter = function(filter) {
    console.log(`🎯 Filter set to: ${filter}`);
    currentLuckyFilter = filter;
    
    // Update active button states
    document.querySelectorAll('.lucky-filter-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    const activeBtn = document.getElementById(`filter-${filter}`);
    if (activeBtn) activeBtn.classList.add('active');
    
    // Update section title
    const titleEl = document.getElementById('luckySectionTitle');
    if (titleEl) {
        titleEl.textContent = filter === 'equipment' ? 'Support Lucky' :
                               filter === 'prize' ? 'Support Lucky Prize' :
                               filter === 'other' ? 'Other Drink Lucky' :
                               filter === 'winning-equipment' ? 'Winning Equipment' :
                               filter === 'history' ? 'Lucky Draw History' : 'All';
    }
    
    // History is a different view - swap the grid for the history list
    if (filter === 'history' || filter === 'winning-equipment') {
        luckyHistoryPage = 1;
        luckyHistoryItemType = filter === 'winning-equipment' ? 'equipment' : '';
        showLuckyHistoryView();
        return;
    }
    
    // Otherwise show the product card grid again
    showLuckyCardsView();
    renderLuckyProductCards();
};

// Switch between the cards grid and the history list
function showLuckyCardsView() {
    const cards = document.getElementById('luckyCardsContainer');
    const history = document.getElementById('luckyHistoryContainer');
    if (cards) cards.style.display = 'grid';
    if (history) history.style.display = 'none';
}

function showLuckyHistoryView() {
    const cards = document.getElementById('luckyCardsContainer');
    const history = document.getElementById('luckyHistoryContainer');
    if (cards) cards.style.display = 'none';
    if (history) history.style.display = 'flex';
    renderLuckyHistory();
}

// ===== NAVIGATION =====
window.selectLuckyGame = function(game) {
    console.log(`🍀 Navigating to lucky game: ${game}`);
    
    // Hide the product card view
    const filterTabs = document.getElementById('luckyFilterTabs');
    const mainContent = document.getElementById('luckyMainContent');
    if (filterTabs) filterTabs.style.display = 'none';
    if (mainContent) mainContent.style.display = 'none';
    
    // Show game content
    const gameContent = document.getElementById('luckyGameContent');
    if (gameContent) {
        gameContent.style.display = 'block';
        
        switch(game) {
            case 'equipment-lucky':
                setLuckyFilter('equipment');
                loadEquipmentLuckyPage();
                break;
            case 'prize-lucky':
                setLuckyFilter('prize');
                loadPrizeLuckyPage();
                break;
            default:
                gameContent.innerHTML = '<div style="text-align: center; padding: 50px;"><h2 style="color: #FFD700;">Game Coming Soon!</h2></div>';
        }
    }
};

// Return to the product card grid view
window.refreshLuckyMainView = function() {
    console.log('🔄 Returning to lucky product grid');
    
    setLuckyFilter('all');
    
    const filterTabs = document.getElementById('luckyFilterTabs');
    const mainContent = document.getElementById('luckyMainContent');
    if (filterTabs) filterTabs.style.display = 'flex';
    if (mainContent) mainContent.style.display = 'flex';
    
    const gameContent = document.getElementById('luckyGameContent');
    if (gameContent) gameContent.style.display = 'none';
    
    stopTVScreen();
    startTVScreen();
};

// ===== MY BOOKED TICKETS (from filter bar) =====
let allBookedTickets = [];

window.openMyBookedTicketsPopup = function() {
    const popup = document.getElementById('myBookedTicketsPopup');
    const list = document.getElementById('myBookedTicketsList');
    if (!popup || !list) return;
    
    popup.style.display = 'flex';
    list.innerHTML = '<div style="text-align: center; padding: 30px; color: #FFD700;">⏳ Loading your tickets...</div>';

    const headers = getLuckyAuthHeaders();
    if (!getLuckyUser() || !headers) {
        allBookedTickets = [];
        renderMyBookedTickets();
        return;
    }

    fetch('/api/lucky/booked-tickets', { headers })
        .then(async response => {
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not load booked tickets');
            return data;
        })
        .then(data => {
            if (data.success && data.data) {
                allBookedTickets = data.data;
                renderMyBookedTickets();
            } else {
                throw new Error(data.message || 'Could not load booked tickets');
            }
        })
        .catch(error => {
            console.error('❌ Error loading booked tickets:', error);
            allBookedTickets = [];
            list.innerHTML = '<div style="padding: 24px; text-align: center; color: #ff8a8a; font-size: 0.85rem;">Could not load your tickets. Please sign in again and retry.</div>';
        });
};

window.closeMyBookedTicketsPopup = function() {
    const popup = document.getElementById('myBookedTicketsPopup');
    if (popup) popup.style.display = 'none';
};

// ===== CHECK TICKET =====
window.openCheckTicketPopup = function() {
    const popup = document.getElementById('checkTicketPopup');
    if (!popup) return;
    popup.style.display = 'flex';
    const result = document.getElementById('checkTicketResult');
    if (result) result.innerHTML = '';
    const input = document.getElementById('checkTicketInput');
    if (input) {
        input.value = '';
        setTimeout(() => input.focus(), 50);
    }
};

window.closeCheckTicketPopup = function() {
    const popup = document.getElementById('checkTicketPopup');
    if (popup) popup.style.display = 'none';
};

// Runs the draw check. A win celebrates immediately and offers an equipment claim;
// a loss shows the real winning number for that same draw.
window.runCheckTicket = async function() {
    const input = document.getElementById('checkTicketInput');
    const result = document.getElementById('checkTicketResult');
    const submitBtn = document.getElementById('checkTicketSubmit');
    if (!input || !result) return;

    const ticket = input.value.trim();
    if (!ticket) {
        result.innerHTML = '<div style="padding: 12px; background: rgba(255, 68, 68, 0.15); border: 1px solid #ff4444; border-radius: 10px; color: #ff8a8a; font-size: 0.85rem; text-align: center;">Please enter a ticket number.</div>';
        return;
    }

    const headers = getLuckyAuthHeaders();
    if (!getLuckyUser() || !headers) {
        result.innerHTML = '<div style="padding: 12px; background: rgba(255, 68, 68, 0.15); border: 1px solid #ff4444; border-radius: 10px; color: #ff8a8a; font-size: 0.85rem; text-align: center;">Please log in to check your tickets.</div>';
        return;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Checking...';
    }
    result.innerHTML = '<div style="padding: 16px; text-align: center; color: #00E5FF; font-size: 0.85rem;">Checking ticket...</div>';

    try {
        const res = await fetch('/api/lucky/check-ticket', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ ticket_number: ticket })
        });
        const data = await res.json();

        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Check Result';
        }

        if (!data.success) {
            result.innerHTML = `<div style="padding: 12px; background: rgba(255, 68, 68, 0.15); border: 1px solid #ff4444; border-radius: 10px; color: #ff8a8a; font-size: 0.85rem; text-align: center;">${data.message || 'Could not check that ticket.'}</div>`;
            return;
        }

        if (!data.found) {
            result.innerHTML = `
                <div style="padding: 20px; text-align: center; background: rgba(255, 165, 0, 0.12); border: 1px solid #FF8C00; border-radius: 12px;">
                    <div style="font-size: 2.5rem; margin-bottom: 8px;">❓</div>
                    <h3 style="color: #FF8C00; font-size: 1rem; margin-bottom: 6px;">Ticket not found</h3>
                    <p style="color: rgba(255,255,255,0.7); font-size: 0.8rem; margin: 0;">${data.message || ''}</p>
                </div>`;
            return;
        }

        if (data.result === 'pending') {
            result.innerHTML = `
                <div style="padding: 20px; text-align: center; background: rgba(255, 215, 0, 0.12); border: 1px solid #FFD700; border-radius: 12px;">
                    <div style="font-size: 2.5rem; margin-bottom: 8px;">⏳</div>
                    <h3 style="color: #FFD700; font-size: 1rem; margin-bottom: 6px;">Draw not finished yet</h3>
                    <p style="color: rgba(255,255,255,0.7); font-size: 0.8rem; margin: 0 0 6px 0;">${data.message || ''}</p>
                    <p style="color: rgba(255,255,255,0.5); font-size: 0.75rem; margin: 0 0 6px 0;">Ticket <strong>${formatTicketNumber(data.ticket_number)}</strong> on ${escapeHtmlText(data.item_name || '')}</p>
                    <p style="color: rgba(33, 150, 243, 0.8); font-size: 0.72rem; margin: 0;">🗓 Booked ${formatDrawDateTime(data.booked_date)}</p>
                </div>`;
            return;
        }

        if (data.result === 'lost') {
            const winLine = data.winning_ticket
                ? `<p style="color: #FFD700; font-size: 0.95rem; margin: 0 0 6px 0;">Winning number: <strong>${formatTicketNumber(data.winning_ticket)}</strong></p>`
                : '';
            result.innerHTML = `
                <div style="padding: 20px; text-align: center; background: rgba(255, 68, 68, 0.12); border: 1px solid #ff4444; border-radius: 12px;">
                    <div style="font-size: 2.5rem; margin-bottom: 8px;">😔</div>
                    <h3 style="color: #ff8a8a; font-size: 1rem; margin-bottom: 6px;">Not a winner</h3>
                    ${winLine}
                    <p style="color: rgba(255,255,255,0.7); font-size: 0.8rem; margin: 0 0 4px 0;">Your ticket: <strong>${formatTicketNumber(data.ticket_number)}</strong></p>
                    <p style="color: rgba(255,255,255,0.5); font-size: 0.75rem; margin: 0 0 4px 0;">${escapeHtmlText(data.item_name || '')}</p>
                    <p style="color: rgba(33, 150, 243, 0.8); font-size: 0.72rem; margin: 0;">🗓 Drawn ${formatDrawDateTime(data.win_date)}</p>
                </div>`;            return;
        }

        // Won - show the wallet payout or equipment claim status.
        const claimStatus = data.claim ? data.claim.status : null;
        const cashPaid = data.item_type === 'prize' && data.wallet_credited;
        const winValue = cashPaid ? data.payout_amount : data.prize_value;
        const winValueLabel = cashPaid
            ? 'Credited to Bag and Drinking Money'
            : data.item_type === 'equipment' ? 'Equipment value' : 'Prize payout pending';
        let claimBlock = '';
        if (cashPaid) {
            claimBlock = `<p style="color: #00FF88; font-size: 0.8rem; margin: 10px 0 0 0;">✅ ${formatEtbNumber(data.payout_amount)} ETB has been credited to your Bag and Drinking Money.</p>`;
        } else if (claimStatus === 'pending') {
            claimBlock = '<p style="color: #FFD700; font-size: 0.8rem; margin: 10px 0 0 0;">⏳ Claim submitted - waiting for admin approval.</p>';
        } else if (claimStatus === 'approved') {
            claimBlock = '<p style="color: #00FF88; font-size: 0.8rem; margin: 10px 0 0 0;">✅ Equipment receipt confirmed.</p>';
        } else if (claimStatus === 'rejected') {
            claimBlock = `<p style="color: #ff8a8a; font-size: 0.8rem; margin: 10px 0 0 0;">❌ Claim rejected${data.claim.admin_note ? ': ' + escapeHtmlText(data.claim.admin_note) : '.'}</p>`;
        } else if (data.item_type === 'equipment' || !data.wallet_credited) {
            claimBlock = `<button onclick="submitLuckyClaim(${data.participant_id})" style="margin-top: 12px; padding: 10px 22px; background: linear-gradient(135deg, #00FF88, #00CC6A); border: none; border-radius: 10px; color: #002614; font-weight: 700; font-size: 0.85rem; cursor: pointer;" onmouseover="this.style.filter='brightness(1.1)'" onmouseout="this.style.filter='none'">🎁 Claim My Prize</button>`;
        }

        const user = getLuckyUser();
        queueLuckyWinAlert({
            sourceId: user && data.participant_id ? `${user.id}:${data.participant_id}` : '',
            userId: user ? user.id : '',
            expiresAt: getLuckyWinTimestamp(data.win_date) + 24 * 60 * 60 * 1000,
            title: cashPaid ? '🏆 Prize credited to Bag and Drinking Money' : '🎉 Lucky winner',
            message: cashPaid
                ? `${formatEtbNumber(data.payout_amount)} ETB was credited for ${data.item_name || 'your Lucky prize'}.`
                : (data.item_type === 'equipment'
                    ? `You won ${data.item_name || 'an equipment prize'}. Claim it to arrange delivery.`
                    : `You won ${formatEtbNumber(data.prize_value)} ETB on ${data.item_name || 'Lucky draw'}.`),
            amount: cashPaid ? data.payout_amount : data.prize_value,
            item: data.item_name || 'Lucky draw',
            ticket: data.ticket_number
        });

        result.innerHTML = `
            <div style="padding: 22px; text-align: center; background: linear-gradient(135deg, rgba(255, 215, 0, 0.22), rgba(0, 255, 136, 0.14)); border: 2px solid #FFD700; border-radius: 14px; position: relative; overflow: hidden;">
                <div id="luckyWinConfetti" style="position: absolute; inset: 0; pointer-events: none;"></div>
                <div style="font-size: 3.2rem; margin-bottom: 6px; animation: luckyWinPop 0.6s ease;">🎉</div>
                <h3 style="color: #FFD700; font-size: 1.15rem; font-weight: 800; margin-bottom: 4px;">CONGRATULATIONS! 🎊</h3>
                <p style="color: #00FF88; font-size: 1.4rem; font-weight: 800; margin: 6px 0;">${formatEtbNumber(winValue)} ETB</p>
                <p style="color: rgba(255,255,255,0.65); font-size: 0.72rem; margin: 0 0 6px 0;">${winValueLabel}</p>
                <p style="color: rgba(255,255,255,0.85); font-size: 0.85rem; margin: 0 0 4px 0;">You won <strong>${escapeHtmlText(data.item_name || '')}</strong></p>
                <p style="color: rgba(255,255,255,0.6); font-size: 0.75rem; margin: 0;">Ticket <strong>${formatTicketNumber(data.ticket_number)}</strong></p>
                <div style="display: inline-block; margin-top: 10px; padding: 6px 12px; background: rgba(33, 150, 243, 0.15); border: 1px solid rgba(33, 150, 243, 0.5); border-radius: 14px;">
                    <div style="color: rgba(255,255,255,0.6); font-size: 0.62rem; text-transform: uppercase; letter-spacing: 0.5px;">Draw Date &amp; Time</div>
                    <div style="color: #2196F3; font-size: 0.8rem; font-weight: 700; margin-top: 1px;">${formatDrawDateTime(data.win_date)}</div>
                </div>
                ${claimBlock}
            </div>`;

        celebrateWin();
    } catch (err) {
        console.error('Check ticket failed:', err);
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Check Result';
        }
        result.innerHTML = '<div style="padding: 12px; background: rgba(255, 68, 68, 0.15); border: 1px solid #ff4444; border-radius: 10px; color: #ff8a8a; font-size: 0.85rem; text-align: center;">Could not reach the server. Please try again.</div>';
    }
};

function escapeHtmlText(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatEtbNumber(value) {
    const n = parseFloat(value) || 0;
    return n.toLocaleString('en-US');
}

// Confetti burst inside the check result card, purely decorative.
function celebrateWin() {
    const host = document.getElementById('luckyWinConfetti');
    if (!host) return;
    const colors = ['#FFD700', '#00FF88', '#FF1493', '#00E5FF', '#FF8C00', '#FFFFFF'];
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < 40; i++) {
        const piece = document.createElement('div');
        piece.style.cssText = `position:absolute;top:-10px;left:${Math.random() * 100}%;width:${6 + Math.random() * 6}px;height:${10 + Math.random() * 8}px;background:${colors[i % colors.length]};border-radius:2px;opacity:0;pointer-events:none;`;
        fragment.appendChild(piece);

        const x = (Math.random() - 0.5) * 260;
        const delay = Math.random() * 350;
        const duration = 1400 + Math.random() * 900;
        piece.animate([
            { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
            { transform: `translate(${x}px, ${220 + Math.random() * 160}px) rotate(${(Math.random() - 0.5) * 720}deg)`, opacity: 0 }
        ], { duration, delay, easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)', fill: 'forwards' });
    }
    host.appendChild(fragment);
}

// Submit a prize claim for admin approval
window.submitLuckyClaim = async function(participantId) {
    const user = getLuckyUser();
    const headers = getLuckyAuthHeaders();
    if (!user || !headers) {
        showNotification('⚠️ Please log in to claim your prize', 'error');
        return;
    }
    try {
        const res = await fetch('/api/lucky/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ participant_id: participantId })
        });
        const data = await res.json();
        if (data.success) {
            showNotification('🎉 Claim submitted! An admin will review it shortly.', 'success');
            const result = document.getElementById('checkTicketResult');
            if (result) {
                const btn = result.querySelector('button[onclick^="submitLuckyClaim"]');
                if (btn) {
                    btn.outerHTML = '<p style="color: #FFD700; font-size: 0.8rem; margin: 10px 0 0 0;">⏳ Claim submitted - waiting for admin approval.</p>';
                }
            }
            refreshLuckyAmountBadge();
        } else {
            showNotification(`⚠️ ${data.message || 'Could not submit claim'}`, 'error');
        }
    } catch (e) {
        console.error('Claim failed:', e);
        showNotification('⚠️ Could not submit claim. Please try again.', 'error');
    }
};

// ===== YOUR LUCKY AMOUNT (winnings) =====
let luckyBalanceVisible = false;
let luckyBalanceForSummary = null;

function formatLuckyBalanceDisplay(balance) {
    if (balance === null || balance === undefined) return 'Unavailable';
    const formatted = formatEtbNumber(balance);
    const digitsToMask = Math.ceil((formatted.match(/\d/g) || []).length / 2);
    let masked = 0;
    return luckyBalanceVisible
        ? formatted
        : formatted.replace(/\d/g, digit => masked++ < digitsToMask ? '•' : digit);
}

window.toggleLuckyBalanceVisibility = function() {
    luckyBalanceVisible = !luckyBalanceVisible;
    const value = document.getElementById('luckyBalanceValue');
    const toggle = document.getElementById('luckyBalanceToggle');
    if (value) value.textContent = `${formatLuckyBalanceDisplay(luckyBalanceForSummary)} ETB`;
    if (toggle) {
        toggle.textContent = luckyBalanceVisible ? 'Hide' : 'Show';
        toggle.setAttribute('aria-label', luckyBalanceVisible ? 'Hide wallet balance' : 'Show full wallet balance');
        toggle.setAttribute('aria-pressed', String(luckyBalanceVisible));
    }
};

window.openMyLuckyAmountPopup = function() {
    const popup = document.getElementById('myLuckyAmountPopup');
    if (!popup) return;
    luckyBalanceVisible = false;
    popup.style.display = 'flex';
    renderMyLuckyAmount();
};

window.closeMyLuckyAmountPopup = function() {
    const popup = document.getElementById('myLuckyAmountPopup');
    if (popup) popup.style.display = 'none';
    luckyBalanceVisible = false;
};

async function refreshLuckyAmountBadge() {
    const badge = document.getElementById('luckyAmountBadge');
    if (!badge) return;
    const user = getLuckyUser();
    const headers = getLuckyAuthHeaders();
    if (!user || !headers) { badge.textContent = ''; return; }
    try {
        const res = await fetch(`/api/lucky/my-winnings/${user.id}`, { headers });
        const data = await res.json();
        if (data.success && data.data && data.data.total > 0) {
            badge.textContent = `(${formatEtbNumber(data.data.total)})`;
        } else {
            badge.textContent = '';
        }
    } catch (e) {
        badge.textContent = '';
    }
}

async function renderMyLuckyAmount() {
    const list = document.getElementById('myLuckyAmountList');
    const summary = document.getElementById('myLuckyAmountSummary');
    if (!list) return;

    const user = getLuckyUser();
    const headers = getLuckyAuthHeaders();
    if (!user || !headers) {
        if (summary) summary.innerHTML = '';
        list.innerHTML = `
            <div style="text-align: center; padding: 40px 20px; color: rgba(255, 255, 255, 0.45);">
                <div style="font-size: 3rem; margin-bottom: 12px;">🔒</div>
                <h3 style="color: #FFD700; font-size: 1rem; margin-bottom: 8px;">Please log in</h3>
                <p style="font-size: 0.8rem;">Log in to see your winnings and claim your prizes.</p>
            </div>`;
        return;
    }

    list.innerHTML = '<div style="padding: 24px; text-align: center; color: #00FF88; font-size: 0.85rem;">Loading your winnings...</div>';

    try {
        const res = await fetch(`/api/lucky/my-winnings/${user.id}`, { headers });
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'Failed to load');

        const winnings = (data.data && data.data.winnings) || [];
        const total = (data.data && data.data.total) || 0;

        if (summary) {
            const balance = await fetchLuckyBalance();
            luckyBalanceForSummary = balance;
            summary.innerHTML = `
                <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                    <div style="flex: 1; min-width: 130px; padding: 11px; background: rgba(0, 255, 136, 0.12); border: 1px solid #00FF88; border-radius: 10px; text-align: center;">
                        <div style="color: rgba(255,255,255,0.6); font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.5px;">Total Won</div>
                        <div style="color: #00FF88; font-size: 1.1rem; font-weight: 800; margin-top: 2px;">${formatEtbNumber(total)} ETB</div>
                    </div>
                    <div style="flex: 1; min-width: 130px; padding: 11px; background: rgba(255, 215, 0, 0.12); border: 1px solid #FFD700; border-radius: 10px; text-align: center;">
                        <div style="color: rgba(255,255,255,0.6); font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.5px;">Wallet Balance</div>
                        <div id="luckyBalanceValue" style="color: #FFD700; font-size: 1.1rem; font-weight: 800; margin-top: 2px;">${formatLuckyBalanceDisplay(balance)} ETB</div>
                        <button id="luckyBalanceToggle" type="button" onclick="toggleLuckyBalanceVisibility()" aria-label="Show full wallet balance" aria-pressed="false" ${balance === null ? 'disabled' : ''} style="margin-top: 4px; padding: 3px 8px; background: rgba(255,215,0,0.12); border: 1px solid rgba(255,215,0,0.4); border-radius: 10px; color: #FFD700; font-size: 0.7rem; cursor: pointer;">Show</button>
                    </div>
                </div>`;
        }

        refreshLuckyAmountBadge();

        if (winnings.length === 0) {
            list.innerHTML = `
                <div style="text-align: center; padding: 40px 20px; color: rgba(255, 255, 255, 0.45);">
                    <div style="font-size: 3rem; margin-bottom: 12px;">🍀</div>
                    <h3 style="color: #FFD700; font-size: 1rem; margin-bottom: 8px;">No winnings yet</h3>
                    <p style="font-size: 0.8rem;">Book a ticket to win equipment or cash prizes.</p>
                </div>`;
            return;
        }

        list.innerHTML = winnings.map(w => {
            const status = w.claim_status;
            let statusHtml = '<span style="padding: 3px 8px; border-radius: 10px; font-size: 0.65rem; font-weight: 700; background: rgba(255, 215, 0, 0.2); color: #FFD700;">Awaiting claim</span>';
            if (w.item_type === 'prize' && w.wallet_credited) {
                statusHtml = `<span style="padding: 3px 8px; border-radius: 10px; font-size: 0.65rem; font-weight: 700; background: rgba(0, 255, 136, 0.2); color: #00FF88;">Paid to Bag and Drinking Money: ${formatEtbNumber(w.payout_amount)} ETB</span>`;
            } else if (status === 'pending') {
                statusHtml = '<span style="padding: 3px 8px; border-radius: 10px; font-size: 0.65rem; font-weight: 700; background: rgba(0, 229, 255, 0.2); color: #00E5FF;">Under review</span>';
            } else if (status === 'approved') {
                statusHtml = '<span style="padding: 3px 8px; border-radius: 10px; font-size: 0.65rem; font-weight: 700; background: rgba(0, 255, 136, 0.2); color: #00FF88;">Equipment receipt confirmed</span>';
            } else if (status === 'rejected') {
                statusHtml = '<span style="padding: 3px 8px; border-radius: 10px; font-size: 0.65rem; font-weight: 700; background: rgba(255, 68, 68, 0.2); color: #ff8a8a;">Rejected</span>';
            }
            const note = (status === 'rejected' && w.admin_note)
                ? `<div style="color: rgba(255,138,138,0.8); font-size: 0.7rem; margin-top: 4px;">${escapeHtmlText(w.admin_note)}</div>` : '';
            const claimBtn = (!status && !(w.item_type === 'prize' && w.wallet_credited))
                ? `<button onclick="submitLuckyClaim(${w.participant_id})" style="margin-top: 8px; padding: 7px 14px; background: linear-gradient(135deg, #00FF88, #00CC6A); border: none; border-radius: 8px; color: #002614; font-weight: 700; font-size: 0.72rem; cursor: pointer;" onmouseover="this.style.filter='brightness(1.1)'" onmouseout="this.style.filter='none'">Claim</button>` : '';

            return `
                <div style="display: flex; align-items: center; gap: 10px; padding: 10px; margin-bottom: 8px; background: rgba(0, 255, 136, 0.07); border: 1px solid rgba(0, 255, 136, 0.3); border-radius: 10px;">
                    ${w.item_image ? `<img src="${w.item_image}" alt="" style="width: 44px; height: 44px; object-fit: cover; border-radius: 8px; flex-shrink: 0; background: rgba(0,0,0,0.3);" />` : ''}
                    <div style="flex: 1; min-width: 0;">
                        <div style="color: #FFD700; font-weight: 700; font-size: 0.85rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtmlText(w.item_name || '')}</div>
                        <div style="color: rgba(255,255,255,0.55); font-size: 0.7rem; margin-top: 2px;">Ticket ${formatTicketNumber(w.ticket_number)} &bull; ${formatEtbNumber(w.prize_value)} ETB</div>
                        <div style="color: rgba(33, 150, 243, 0.75); font-size: 0.68rem; margin-top: 2px;">🗓 ${formatDrawDateTime(w.win_date)}</div>
                        <div style="margin-top: 4px;">${statusHtml}</div>
                        ${note}
                    </div>
                    ${claimBtn}
                </div>`;
        }).join('');
    } catch (err) {
        console.error('Load winnings failed:', err);
        list.innerHTML = '<div style="padding: 24px; text-align: center; color: #ff8a8a; font-size: 0.85rem;">Could not load your winnings. Please try again.</div>';
    }
}

function renderMyBookedTickets() {
    const list = document.getElementById('myBookedTicketsList');
    const summary = document.getElementById('myTicketsSummary');
    const countBadge = document.getElementById('luckyMyTicketsCount');
    if (!list) return;

    if (!getLuckyUser() || !getLuckyAuthHeaders()) {
        if (countBadge) countBadge.textContent = '';
        if (summary) summary.textContent = '';
        list.innerHTML = `
            <div style="text-align: center; padding: 40px 20px; color: rgba(255, 255, 255, 0.55);">
                <div style="font-size: 3rem; margin-bottom: 12px;">🔒</div>
                <h3 style="color: #FFD700; font-size: 1rem; margin-bottom: 8px;">Please log in</h3>
                <p style="font-size: 0.8rem;">Log in to see tickets booked with your account.</p>
            </div>`;
        return;
    }
    
    const tickets = Array.isArray(allBookedTickets) ? allBookedTickets : [];
    
    // Update filter bar badge + popup summary
    if (countBadge) countBadge.textContent = tickets.length ? `(${tickets.length})` : '';
    if (summary) {
        summary.textContent = tickets.length
            ? `${tickets.length} ticket${tickets.length === 1 ? '' : 's'}`
            : '';
    }
    
    if (tickets.length === 0) {
        list.innerHTML = `
            <div style="text-align: center; padding: 40px 20px; color: rgba(255, 255, 255, 0.45);">
                <div style="font-size: 3rem; margin-bottom: 12px;">🎫</div>
                <h3 style="color: #FFD700; font-size: 1rem; margin-bottom: 8px;">No booked tickets yet</h3>
                <p style="font-size: 0.8rem;">Pick a lucky game and book a ticket to see it here.</p>
            </div>
        `;
        return;
    }
    
    const statusMeta = {
        pending: { label: '⏳ PENDING', color: '#ffc107', text: '#000' },
        won:     { label: '🏆 WON',     color: '#28a745', text: '#fff' },
        lost:    { label: '❌ LOST',    color: '#dc3545', text: '#fff' }
    };
    
    list.innerHTML = tickets.map(t => {
        const st = (t.status || 'pending').toLowerCase();
        const meta = statusMeta[st] || statusMeta.pending;
        const icon = t.item_type === 'prize' ? '🎁' : '⚙️';
        const typeLabel = t.item_type === 'prize' ? 'Prize' : 'Equipment';
        const date = formatDrawDateTime(t.entry_date);
        
        return `
            <div class="my-ticket-row ${st}">
                <span class="my-ticket-badge" style="background: ${meta.color}; color: ${meta.text};">${meta.label}</span>
                <span class="my-ticket-num">${formatTicketNumberTV(parseInt(t.ticket_number) || 0)}</span>
                <div class="my-ticket-info">
                    <div class="my-ticket-name">${icon} ${escapeHtmlText(t.item_name || 'Lucky Game')}</div>
                    <div class="my-ticket-meta">${typeLabel} · Booked ${date}</div>
                </div>
                <span class="my-ticket-fee">${t.entry_fee || 0} ETB</span>
            </div>
        `;
    }).join('');
}

// Refresh the ticket count badge in the filter bar
async function refreshMyTicketCount() {
    const badge = document.getElementById('luckyMyTicketsCount');
    const headers = getLuckyAuthHeaders();
    if (!getLuckyUser() || !headers) {
        allBookedTickets = [];
        if (badge) badge.textContent = '';
        return;
    }

    try {
        const response = await fetch('/api/lucky/booked-tickets', { headers });
        const data = await response.json();
        if (response.ok && data.success && data.data) {
            allBookedTickets = data.data;
            if (badge) badge.textContent = allBookedTickets.length ? `(${allBookedTickets.length})` : '';
        } else {
            throw new Error(data.message || 'Could not load booked tickets');
        }
    } catch (error) {
        console.warn('Could not refresh Lucky ticket count:', error);
        if (badge) badge.textContent = '';
    }
}

// Close the popup with ESC
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
        const popup = document.getElementById('myBookedTicketsPopup');
        if (popup && popup.style.display === 'flex') {
            window.closeMyBookedTicketsPopup();
        }
    }
});

// ===== PRODUCT CARD GRID RENDERING =====
async function renderLuckyProductCards() {
    const container = document.getElementById('luckyCardsContainer');
    if (!container) return;
    
    console.log('🎴 Rendering lucky product cards, filter:', currentLuckyFilter);
    
    // Load both datasets once
    const equipment = await loadLuckyEquipmentData();
    const prizes = await loadLuckyPrizeData();
    
    // Update quick stats
    const statEquip = document.getElementById('statEquipmentCount');
    const statPrize = document.getElementById('statPrizeCount');
    if (statEquip) statEquip.textContent = equipment.length;
    if (statPrize) statPrize.textContent = prizes.length;
    
    // Apply filter
    let cards = [];
    if (currentLuckyFilter === 'equipment') {
        cards = equipment.map(item => ({ item, type: 'equipment' }));
    } else if (currentLuckyFilter === 'prize') {
        cards = prizes.map(item => ({ item, type: 'prize' }));
    } else {
        // All: show equipment and prizes together
        cards = [
            ...equipment.map(item => ({ item, type: 'equipment' })),
            ...prizes.map(item => ({ item, type: 'prize' }))
        ];
    }
    
    // Update count display
    const countEl = document.getElementById('luckyCardsCount');
    if (countEl) {
        countEl.textContent = cards.length === 1 ? '1 lucky game' : `${cards.length} lucky games`;
    }
    
    if (cards.length === 0) {
        container.innerHTML = `
            <div class="lucky-empty-state">
                <div class="icon">🍀</div>
                <p>No lucky games available right now</p>
                <p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Check back later!</p>
            </div>
        `;
        return;
    }
    
    // Render cards
    const cardsHTML = cards.map(c => createProductCard(c.item, c.type)).join('');
    container.innerHTML = cardsHTML;
    
    console.log(`✅ Rendered ${cards.length} lucky cards`);
}

// Create a single product-style card
function createProductCard(item, type) {
    const progress = item.max_target > 0 
        ? Math.min(100, Math.round((item.current_participants / item.max_target) * 100)) 
        : 0;
    
    const icon = type === 'equipment' 
        ? getCategoryIconForDisplay(item.category) 
        : getTypeIconForDisplay(item.type);
    
    const tag = type === 'equipment' ? 'EQUIPMENT' : 'PRIZE';
    // Clicking a card opens the booking modal directly (no navigation)
    const bookFn = type === 'equipment' ? 'openTicketPopup' : 'openPrizeTicketPopup';
    const itemId = item.id;
    
    // Price display - both types show the ticket cost you pay.
    // Prize cards additionally show the prize value they can win.
    const ticketCost = item.entry_fee || 0;
    const prizeValueLine = (type === 'prize' && item.value)
        ? `<div class="lucky-card-prize-value">🏆 Win ${parseInt(item.value).toLocaleString()} ETB</div>`
        : '';
    
    // Image or icon
    let mediaHTML;
    const hasImage = item.image && item.image.length > 30 && 
                     (item.image.startsWith('data:image') || item.image.startsWith('http'));
    if (hasImage) {
        mediaHTML = `<img src="${item.image}" alt="${item.name}" class="lucky-card-image" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex'">
                     <div class="lucky-card-icon" style="display: none;">${icon}</div>`;
    } else {
        mediaHTML = `<div class="lucky-card-icon">${icon}</div>`;
    }
    
    return `
        <div class="lucky-card ${type}" onclick="${bookFn}('${itemId}')" title="Click to book a ticket">
            <div class="lucky-card-tag">${tag}</div>
            <span class="verified-check-badge lucky-card-verified" role="img" aria-label="Verified Lucky listing" title="Verified Lucky listing">✓</span>
            ${mediaHTML}
            <h3 class="lucky-card-title">${item.name}</h3>
            <p class="lucky-card-desc">${item.description || (type === 'equipment' ? 'Win this amazing equipment!' : 'Win this amazing prize!')}</p>
            <div class="lucky-card-progress">
                <div class="lucky-card-progress-row">
                    <span class="lucky-card-progress-label">Booked</span>
                    <span class="lucky-card-progress-value">${progress}%</span>
                </div>
                <div class="lucky-card-progress-bar">
                    <div class="lucky-card-progress-fill" style="width: ${progress}%;"></div>
                </div>
            </div>
            <div class="lucky-card-entry">
                <div class="lucky-card-entry-label">Ticket Cost</div>
                <div class="lucky-card-entry-value">${ticketCost} ETB</div>
                ${prizeValueLine}
            </div>
            <button class="lucky-card-btn" onclick="event.stopPropagation(); ${bookFn}('${itemId}');">
                📋 BOOK
            </button>
        </div>
    `;
}

// Refresh after a booking without navigating away from the product grid
// ===== BOOKING DETAILS MODAL (name + phone) =====
// Replaces the old browser prompt() dialogs. Resolves with {name, phone, userId}
// or null when the user cancels.
let bookingDetailsResolver = null;
let bookingDetailsContext = null;

window.openBookingDetails = function(ticketLabel, itemName, accentColor) {
    const popup = document.getElementById('bookingDetailsPopup');
    if (!popup) return Promise.resolve(null);

    const user = getLuckyUser();

    // Remember what is being booked so the confirm button can act on it
    bookingDetailsContext = { ticketLabel: ticketLabel, itemName: itemName || '' };

    // Header copy
    const ticketEl = document.getElementById('bookingDetailsTicket');
    if (ticketEl) ticketEl.textContent = `Ticket: ${ticketLabel}`;
    const itemEl = document.getElementById('bookingDetailsItem');
    if (itemEl) itemEl.textContent = itemName || '';

    // Theme the modal border to match equipment or prize
    popup.querySelector('div').style.borderColor = accentColor || '#FF8C00';

    // Pre-fill from the logged-in account so the user rarely has to type
    const nameInput = document.getElementById('bookingNameInput');
    const phoneInput = document.getElementById('bookingPhoneInput');
    const lockedNote = document.getElementById('bookingDetailsLockedNote');
    const nameError = document.getElementById('bookingNameError');
    const phoneError = document.getElementById('bookingPhoneError');

    if (user && user.name) {
        nameInput.value = user.name;
        nameInput.readOnly = true;
        nameInput.style.opacity = '0.75';
        nameInput.style.cursor = 'not-allowed';
    } else {
        nameInput.value = '';
        nameInput.readOnly = false;
        nameInput.style.opacity = '1';
        nameInput.style.cursor = 'text';
    }

    if (user && user.phone) {
        phoneInput.value = user.phone;
        phoneInput.readOnly = true;
        phoneInput.style.opacity = '0.75';
        phoneInput.style.cursor = 'not-allowed';
    } else {
        phoneInput.value = '';
        phoneInput.readOnly = false;
        phoneInput.style.opacity = '1';
        phoneInput.style.cursor = 'text';
    }

    if (lockedNote) lockedNote.style.display = (user && (user.name || user.phone)) ? 'block' : 'none';
    if (nameError) nameError.style.display = 'none';
    if (phoneError) phoneError.style.display = 'none';

    popup.style.display = 'flex';

    setTimeout(() => {
        const firstEditable = !nameInput.readOnly ? nameInput : (!phoneInput.readOnly ? phoneInput : null);
        if (firstEditable) firstEditable.focus();
    }, 60);

    return new Promise((resolve) => {
        bookingDetailsResolver = resolve;
    });
};

window.cancelBookingDetails = function() {
    const popup = document.getElementById('bookingDetailsPopup');
    if (popup) popup.style.display = 'none';
    const nameError = document.getElementById('bookingNameError');
    const phoneError = document.getElementById('bookingPhoneError');
    if (nameError) nameError.style.display = 'none';
    if (phoneError) phoneError.style.display = 'none';

    if (bookingDetailsResolver) {
        const resolve = bookingDetailsResolver;
        bookingDetailsResolver = null;
        bookingDetailsContext = null;
        resolve(null);
    }
};

window.submitBookingDetails = function() {
    const nameInput = document.getElementById('bookingNameInput');
    const phoneInput = document.getElementById('bookingPhoneInput');
    const nameError = document.getElementById('bookingNameError');
    const phoneError = document.getElementById('bookingPhoneError');

    const name = nameInput.value.trim().replace(/\s+/g, ' ');
    const phoneDigits = phoneInput.value.replace(/\D/g, '');

    let valid = true;
    if (nameError) nameError.style.display = 'none';
    if (phoneError) phoneError.style.display = 'none';

    if (!name) {
        if (nameError) nameError.style.display = 'block';
        nameInput.focus();
        valid = false;
    }
    if (!phoneDigits || phoneDigits.length < 9 || phoneDigits.length > 15) {
        if (phoneError) phoneError.style.display = 'block';
        if (valid) phoneInput.focus();
        valid = false;
    }
    if (!valid) return;

    const popup = document.getElementById('bookingDetailsPopup');
    if (popup) popup.style.display = 'none';

    const user = getLuckyUser();
    const result = {
        name: name,
        phone: phoneDigits,
        userId: user ? user.id : 0,
        itemType: bookingDetailsContext ? bookingDetailsContext.type : null,
        itemId: bookingDetailsContext ? bookingDetailsContext.itemId : null,
        ticketNumber: bookingDetailsContext ? bookingDetailsContext.ticketNumber : null
    };

    if (bookingDetailsResolver) {
        const resolve = bookingDetailsResolver;
        bookingDetailsResolver = null;
        bookingDetailsContext = null;
        resolve(result);
    }
};

// Fire the modal with the booking context attached.
function requestBookingDetails(ticketNumber, ticketLabel, itemName, type, itemId, accentColor) {
    const promise = window.openBookingDetails(ticketLabel, itemName, accentColor);
    // openBookingDetails resets context on cancel, so re-attach after it resolves setup
    if (bookingDetailsContext) {
        bookingDetailsContext.type = type;
        bookingDetailsContext.itemId = itemId;
        bookingDetailsContext.ticketNumber = ticketNumber;
    }
    return promise;
}

function refreshAfterBooking(type) {
    const gameContent = document.getElementById('luckyGameContent');
    const subPageOpen = gameContent && gameContent.style.display !== 'none';
    
    if (subPageOpen) {
        // User is on the equipment/prize sub-page - refresh it in place
        if (type === 'equipment') loadEquipmentLuckyPage();
        else loadPrizeLuckyPage();
    } else {
        // User is on the product grid - just refresh the cards
        renderLuckyProductCards();
    }
    
    // Always refresh the "My Booked Tickets" badge
    refreshMyTicketCount();
    
    // Pull the freshly deducted balance from the server
    fetchLuckyBalance();
}

// ===== DRAW HISTORY (from database) =====
let luckyHistoryData = [];
async function renderLuckyHistory() {
    const container = document.getElementById('luckyHistoryContainer');
    const countEl = document.getElementById('luckyCardsCount');
    const pagination = document.getElementById('luckyHistoryPagination');
    if (!container) return;

    const requestId = ++luckyHistoryRequestId;
    lastLuckyHistoryRefreshAt = Date.now();
    container.innerHTML = '<div style="text-align: center; padding: 30px; color: #00E5FF;">⏳ Loading draw history...</div>';

    try {
        const typeQuery = luckyHistoryItemType ? `&item_type=${encodeURIComponent(luckyHistoryItemType)}` : '';
        const response = await fetch(`/api/lucky/winner-history?page=${luckyHistoryPage}&limit=${luckyHistoryPageSize}${typeQuery}`);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();

        if (!data.success || !Array.isArray(data.data) || !data.pagination) {
            throw new Error(data.message || 'Winner history response is invalid');
        }
        if (requestId !== luckyHistoryRequestId) return;
        luckyHistoryData = data.data;
        luckyHistoryPage = data.pagination.page;
        luckyHistoryTotal = data.pagination.total;
        luckyHistoryTotalPages = data.pagination.totalPages;
    } catch (error) {
        if (requestId !== luckyHistoryRequestId) return;
        console.error('❌ Error loading draw history:', error);
        if (pagination) pagination.innerHTML = '';
        container.innerHTML = `
            <div style="text-align: center; padding: 40px 20px; color: rgba(255, 255, 255, 0.65);">
                <h3 style="color: #ff8a8a; font-size: 1rem; margin-bottom: 8px;">Could not load winner history</h3>
                <button type="button" onclick="renderLuckyHistory()" style="padding: 8px 14px; border: 1px solid #00E5FF; border-radius: 8px; background: rgba(0,229,255,0.12); color: #00E5FF; font-weight: 700; cursor: pointer;">Retry</button>
            </div>`;
        return;
    }

    if (countEl) {
        countEl.textContent = luckyHistoryTotal
            ? `${luckyHistoryTotal} winner${luckyHistoryTotal === 1 ? '' : 's'}`
            : '';
    }

    if (luckyHistoryData.length === 0) {
        if (pagination) pagination.innerHTML = '';
        container.innerHTML = `
            <div style="text-align: center; padding: 50px 20px; color: rgba(255, 255, 255, 0.45);">
                <div style="font-size: 3rem; margin-bottom: 12px;">🕐</div>
                <h3 style="color: #FFD700; font-size: 1rem; margin-bottom: 8px;">No winning draws yet</h3>
                <p style="font-size: 0.8rem;">Confirmed winners will appear here after a draw is completed.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = luckyHistoryData.map((row, index) => {
        const isPrize = row.item_type === 'prize';
        const icon = isPrize ? '🎁' : '⚙️';
        const typeLabel = isPrize ? 'Prize' : 'Equipment';
        const ticketDigits = String(row.ticket_number || '');
        const formatted = isPrize ? ticketDigits.padStart(14, '0') : ticketDigits.padStart(8, '0');
        const itemValue = Number(row.item_value);
        const prizeValue = Number.isFinite(itemValue) && itemValue > 0 ? `${itemValue.toLocaleString()} ETB` : '—';
        // SQLite stores UTC, so render the draw date and time in the viewer's local zone
        const date = formatDrawDateTime(row.win_date || row.entry_date);
        const phoneSuffix = row.phone_last4 ? ` · 📞 ••••${escapeHtmlText(row.phone_last4)}` : '';
        const result = isPrize
            ? (row.wallet_credited
                ? `Paid to Bag and Drinking Money: ${Number(row.payout_amount || 0).toLocaleString()} ETB`
                : 'Wallet payout pending')
            : (row.claim_status === 'approved'
                ? 'Equipment receipt confirmed'
                : row.claim_status === 'pending'
                    ? 'Equipment claim submitted'
                    : row.claim_status === 'rejected'
                        ? 'Equipment claim rejected'
                        : 'Equipment receipt not confirmed');

        return `
            <div class="history-row ${isPrize ? 'prize' : 'equipment'}">
                <span class="history-rank">${((luckyHistoryPage - 1) * luckyHistoryPageSize) + index + 1}</span>
                <span class="history-icon">${icon}</span>
                <div class="history-info">
                    <div class="history-winner">${escapeHtmlText(row.user_name || 'Lucky Winner')}</div>
                    <div class="history-game">${typeLabel} · ${escapeHtmlText(row.item_name || 'Lucky Game')}${phoneSuffix}</div>
                </div>
                <span class="history-ticket">🎫 ${formatted}</span>
                <span class="history-prize">🏆 ${prizeValue}</span>
                <span class="history-date">${escapeHtmlText(date)}</span>
                <span class="history-result">${escapeHtmlText(result)}</span>
            </div>
        `;
    }).join('');

    if (pagination) {
        const end = (luckyHistoryPage - 1) * luckyHistoryPageSize + luckyHistoryData.length;
        pagination.innerHTML = `
            <button type="button" onclick="changeLuckyHistoryPage(${luckyHistoryPage - 1})" ${luckyHistoryPage <= 1 ? 'disabled' : ''}>‹ Previous</button>
            <span>Showing ${((luckyHistoryPage - 1) * luckyHistoryPageSize) + 1}–${end} of ${luckyHistoryTotal} · Page ${luckyHistoryPage} of ${luckyHistoryTotalPages}</span>
            <button type="button" onclick="changeLuckyHistoryPage(${luckyHistoryPage + 1})" ${luckyHistoryPage >= luckyHistoryTotalPages ? 'disabled' : ''}>Next ›</button>
        `;
    }

    console.log(`✅ Rendered ${luckyHistoryData.length} winner history rows`);
}

window.changeLuckyHistoryPage = function(page) {
    if (!Number.isInteger(page) || page < 1 || page > luckyHistoryTotalPages) return;
    luckyHistoryPage = page;
    renderLuckyHistory();
};

// Load and filter equipment data
async function loadLuckyEquipmentData() {
    try {
        const response = await fetch('/api/lucky/equipment');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        
        if (data.success && data.data) {
            equipmentLuckyItems = data.data;
            return data.data.filter(item => {
                const isVisible = item.visible == 1;
                const isEnabled = item.enabled == 1;
                const isScheduled = item.scheduled_date && new Date(item.scheduled_date) > new Date();
                return isVisible && isEnabled && !isScheduled;
            });
        }
        return [];
    } catch (error) {
        console.error('❌ Error loading equipment:', error);
        return [];
    }
}

// Load and filter prize data
async function loadLuckyPrizeData() {
    try {
        const response = await fetch('/api/lucky/prizes');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        
        if (data.success && data.data) {
            prizeLuckyItems = data.data;
            return data.data.filter(item => {
                const isVisible = item.visible == 1;
                const isEnabled = item.enabled == 1;
                const isScheduled = item.scheduled_date && new Date(item.scheduled_date) > new Date();
                return isVisible && isEnabled && !isScheduled;
            });
        }
        return [];
    } catch (error) {
        console.error('❌ Error loading prizes:', error);
        return [];
    }
}


// Equipment Lucky Photo Slider
let equipmentSlideIndex = 0;

function startEquipmentSlider() {
    const slides = document.querySelectorAll('.equipment-slide');
    if (slides.length === 0) return;
    
    slides.forEach((slide, index) => {
        slide.style.display = index === equipmentSlideIndex ? 'block' : 'none';
    });
    
    equipmentSlideIndex = (equipmentSlideIndex + 1) % slides.length;
    setTimeout(startEquipmentSlider, 3000);
}

// Ticket popup functionality
let selectedEquipment = null;
let selectedTicketNumber = null;
let bookedTickets = []; // Store user's booked tickets
let takenTickets = []; // Taken tickets from database
let equipmentLuckyItems = []; // Store equipment data from database
let prizeLuckyItems = []; // Store prize data from database

// Show notification
window.showNotification = function(message, type = 'success') {
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        background: ${type === 'success' ? 'rgba(40, 167, 69, 0.95)' : 'rgba(220, 53, 69, 0.95)'};
        color: white;
        padding: 12px 20px;
        border-radius: 8px;
        font-size: 0.85rem;
        font-weight: 600;
        z-index: 20000;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        animation: fadeInOut 3s ease-in-out;
    `;
    notification.textContent = message;
    document.body.appendChild(notification);
    
    setTimeout(() => {
        notification.remove();
    }, 3000);
};

const luckyWinAlertLocalKey = 'lucky-win-alerts';

function getLuckyWinAlertQueue() {
    try {
        const raw = localStorage.getItem(luckyWinAlertLocalKey);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        console.warn('Failed to read lucky win alerts:', error);
        return [];
    }
}

function saveLuckyWinAlertQueue(alerts) {
    try {
        localStorage.setItem(luckyWinAlertLocalKey, JSON.stringify(alerts));
    } catch (error) {
        console.warn('Failed to save lucky win alerts:', error);
    }
}

function pruneLuckyWinAlerts(alerts, now = Date.now()) {
    return (alerts || []).filter(alert => {
        const expiresAt = Number(alert && alert.expiresAt) || 0;
        return expiresAt > now;
    });
}

function removeLuckyWinAlert(id) {
    const alerts = pruneLuckyWinAlerts(getLuckyWinAlertQueue());
    const filtered = alerts.filter(alert => alert.id !== id);
    saveLuckyWinAlertQueue(filtered);
}

function dismissLuckyWinAlert(id) {
    const alerts = pruneLuckyWinAlerts(getLuckyWinAlertQueue());
    const alert = alerts.find(item => item.id === id);
    if (alert) alert.dismissed = true;
    saveLuckyWinAlertQueue(alerts);
}

function showLuckyWinPopup(alert) {
    if (!alert || !alert.id || alert.dismissed) return;
    if (document.querySelector(`[data-lucky-win-alert-id="${alert.id}"]`)) return;

    const popup = document.createElement('div');
    popup.setAttribute('role', 'status');
    popup.dataset.luckyWinAlertId = String(alert.id);
    popup.style.cssText = `
        position: fixed;
        top: 18px;
        right: 18px;
        width: min(340px, calc(100vw - 24px));
        background: linear-gradient(135deg, rgba(18, 22, 36, 0.96), rgba(24, 34, 44, 0.96));
        color: #fff;
        border: 1px solid rgba(255, 215, 0, 0.9);
        border-radius: 16px;
        box-shadow: 0 18px 32px rgba(0, 0, 0, 0.34);
        padding: 14px 16px 12px;
        z-index: 20001;
        backdrop-filter: blur(8px);
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        animation: luckyCornerSlideIn 0.28s ease;
    `;

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:12px;';

    const iconWrap = document.createElement('div');
    iconWrap.textContent = '🎉';
    iconWrap.style.cssText = 'font-size: 1.5rem; line-height: 1;';

    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'flex:1; min-width:0;';
    const title = document.createElement('div');
    title.textContent = alert.title || 'Lucky win';
    title.style.cssText = 'font-size:0.85rem; font-weight:800; letter-spacing:0.04em; text-transform:uppercase; color:#FFD700;';

    const message = document.createElement('div');
    message.textContent = alert.message || 'Your prize has been added to your wallet.';
    message.style.cssText = 'font-size:0.8rem; color:rgba(255,255,255,0.8); margin-top:4px; line-height:1.45;';

    const prize = document.createElement('div');
    const prizeValue = Number(alert.amount) || 0;
    prize.textContent = `${formatEtbNumber(prizeValue)} ETB`;
    prize.style.cssText = 'font-size:1.05rem; font-weight:800; color:#00FF88; margin-top:8px;';

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.style.cssText = 'appearance:none;border:none;background:rgba(255,255,255,0.08);color:#fff;border-radius:999px;width:28px;height:28px;cursor:pointer;font-size:1.1rem;line-height:1;';
    close.addEventListener('click', () => {
        popup.remove();
        dismissLuckyWinAlert(alert.id);
    });

    titleWrap.appendChild(title);
    titleWrap.appendChild(message);
    titleWrap.appendChild(prize);
    header.appendChild(iconWrap);
    header.appendChild(titleWrap);
    header.appendChild(close);
    popup.appendChild(header);
    document.body.appendChild(popup);

    const expiresIn = Math.max(1000, Number(alert.expiresAt) - Date.now());
    setTimeout(() => {
        if (popup.parentNode) popup.remove();
        removeLuckyWinAlert(alert.id);
    }, expiresIn);
}

function queueLuckyWinAlert(details) {
    const now = Date.now();
    const queue = pruneLuckyWinAlerts(getLuckyWinAlertQueue(), now);
    const itemLabel = details && details.item ? details.item : 'Lucky prize';
    const ticketNumber = details && details.ticket ? String(details.ticket) : '';
    const alreadyExists = queue.some(alert => {
        if (details && details.sourceId && alert.sourceId === String(details.sourceId)) return true;
        if (alert.item !== itemLabel) return false;
        if (ticketNumber && alert.ticket !== ticketNumber) return false;
        return Math.abs((Number(alert.amount) || 0) - (Number(details.amount) || 0)) < 0.01;
    });
    if (alreadyExists) return;

    const expiresAt = Number(details && details.expiresAt) || (now + 24 * 60 * 60 * 1000);
    if (expiresAt <= now) return;
    const alert = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        sourceId: details && details.sourceId ? String(details.sourceId) : '',
        userId: details && details.userId ? String(details.userId) : '',
        title: details && details.title ? details.title : 'Lucky winner',
        message: details && details.message ? details.message : `You won ${itemLabel}.`,
        amount: Number(details && details.amount) || 0,
        item: itemLabel,
        ticket: ticketNumber,
        expiresAt
    };

    queue.push(alert);
    saveLuckyWinAlertQueue(queue);
    showLuckyWinPopup(alert);
}

function getLuckyWinTimestamp(value) {
    const raw = String(value || '');
    if (!raw) return NaN;
    const normalized = /Z$|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z';
    return Date.parse(normalized);
}

async function refreshMyLuckyWinAlerts() {
    const user = getLuckyUser();
    const headers = getLuckyAuthHeaders();
    if (!user || !headers) return;

    try {
        const response = await fetch(`/api/lucky/my-winnings/${user.id}`, { headers });
        if (!response.ok) throw new Error('Could not load Lucky winner notifications');
        const data = await response.json();
        if (!data.success || !data.data || !Array.isArray(data.data.winnings)) {
            throw new Error(data.message || 'Lucky winner notification response is invalid');
        }

        const queue = pruneLuckyWinAlerts(getLuckyWinAlertQueue());
        saveLuckyWinAlertQueue(queue);
        const now = Date.now();
        data.data.winnings.forEach(winning => {
            const participantId = Number(winning.participant_id);
            const winTime = getLuckyWinTimestamp(winning.win_date);
            const expiresAt = winTime + 24 * 60 * 60 * 1000;
            if (!Number.isInteger(participantId) || !Number.isFinite(winTime) ||
                expiresAt <= now) return;

            const cashPaid = winning.item_type === 'prize' && winning.wallet_credited;
            queueLuckyWinAlert({
                sourceId: `${user.id}:${participantId}`,
                userId: user.id,
                expiresAt,
                title: cashPaid ? '🏆 Prize credited to Bag and Drinking Money' : '🏆 You won a Lucky draw!',
                message: cashPaid
                    ? `${winning.item_name || 'Lucky prize'} · Ticket ${formatTicketNumber(winning.ticket_number)} · ${formatEtbNumber(winning.payout_amount)} ETB credited.`
                    : `${winning.item_name || 'Lucky prize'} · Ticket ${formatTicketNumber(winning.ticket_number)} · ${winning.item_type === 'equipment' ? 'Contact support to confirm equipment delivery.' : 'Your prize is awaiting payout confirmation.'}`,
                amount: cashPaid ? winning.payout_amount : winning.prize_value,
                item: winning.item_name || 'Lucky prize',
                ticket: winning.ticket_number
            });
        });
    } catch (error) {
        console.error('Could not refresh Lucky winner notifications:', error);
    }
}

function showStoredLuckyWinAlerts() {
    const user = getLuckyUser();
    const queue = pruneLuckyWinAlerts(getLuckyWinAlertQueue());
    saveLuckyWinAlertQueue(queue);
    queue.filter(alert => !alert.dismissed &&
        (!alert.userId || (user && String(alert.userId) === String(user.id))))
        .forEach(showLuckyWinPopup);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', showStoredLuckyWinAlerts);
} else {
    showStoredLuckyWinAlerts();
}

// Format ticket number to 8 digits
function formatTicketNumber(num) {
    return String(num).padStart(8, '0');
}

window.openTicketPopup = function(equipmentId) {
    selectedEquipment = equipmentId;
    const popup = document.getElementById('ticketPopup');
    if (popup) {
        popup.style.display = 'flex';

        // Find equipment details to get the database ID
        const equipment = equipmentLuckyItems.find(item => item.id == equipmentId || item.name === equipmentId);

        // Show which item is being booked
        const nameEl = document.getElementById('ticketPopupItemName');
        if (nameEl) {
            nameEl.textContent = equipment
                ? `${equipment.name} · ${equipment.entry_fee || 0} ETB per ticket`
                : 'Loading...';
        }

        // Reset the list while taken tickets load
        const listEl = document.getElementById('ticketListContainer');
        if (listEl) listEl.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 20px; color: #FFD700;">⏳ Loading tickets...</div>';

        if (equipment && equipment.id) {
            // Load booked tickets from database
            console.log('📥 Loading booked tickets for equipment ID:', equipment.id);
            fetch(`/api/lucky/booked-tickets/equipment/${equipment.id}`)
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        // API returns ticket numbers as strings - normalise to numbers for comparison
                        takenTickets = (data.data || []).map(t => parseInt(t, 10)).filter(n => !isNaN(n));
                        console.log('✅ Loaded booked tickets:', takenTickets);
                        generateTicketList();
                    } else {
                        console.error('Failed to load booked tickets:', data.message);
                        takenTickets = [];
                        generateTicketList();
                    }
                })
                .catch(error => {
                    console.error('❌ Error loading booked tickets:', error);
                    takenTickets = [];
                    generateTicketList();
                });
        } else {
            takenTickets = [];
            generateTicketList();
        }
    }
};

window.closeTicketPopup = function() {
    const popup = document.getElementById('ticketPopup');
    if (popup) {
        popup.style.display = 'none';
    }
};

window.openBookedTicketsPopup = function() {
    const popup = document.getElementById('bookedTicketsPopup');
    if (popup) {
        popup.style.display = 'flex';
        displayBookedTickets();
    }
};

window.closeBookedTicketsPopup = function() {
    const popup = document.getElementById('bookedTicketsPopup');
    if (popup) {
        popup.style.display = 'none';
    }
};

// Add keyboard support for closing popups with ESC key
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
        // Close any open popup
        const ticketPopup = document.getElementById('ticketPopup');
        const bookedTicketsPopup = document.getElementById('bookedTicketsPopup');
        const prizeTicketPopup = document.getElementById('prizeTicketPopup');
        const prizeBookedTicketsPopup = document.getElementById('prizeBookedTicketsPopup');
        
        if (ticketPopup && ticketPopup.style.display === 'flex') {
            window.closeTicketPopup();
        } else if (bookedTicketsPopup && bookedTicketsPopup.style.display === 'flex') {
            window.closeBookedTicketsPopup();
        } else if (prizeTicketPopup && prizeTicketPopup.style.display === 'flex') {
            window.closePrizeTicketPopup();
        } else if (prizeBookedTicketsPopup && prizeBookedTicketsPopup.style.display === 'flex') {
            window.closePrizeBookedTicketsPopup();
        }
    }
});

function generateTicketList() {
    const container = document.getElementById('ticketListContainer');
    if (!container) return;
    
    let ticketsHTML = '';
    // Generate initial 500 tickets
    for (let i = 1; i <= 500; i++) {
        if (!takenTickets.includes(i)) {
            ticketsHTML += `
                <button onclick="selectAndBookTicket(${i})" class="ticket-number-btn" data-ticket="${i}" style="background: rgba(255, 140, 0, 0.2); color: white; border: 2px solid #FF8C00; padding: 5px 3px; border-radius: 4px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.7rem; font-family: 'Times New Roman', Times, serif; line-height: 1;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">${formatTicketNumber(i)}</button>
            `;
        }
    }
    container.innerHTML = ticketsHTML;
    
    // Reset infinite-scroll state for this open
    container.dataset.ticketMax = '500';
    
    // Bind the infinite-scroll handler only once per container element,
    // otherwise reopening the popup stacks duplicate listeners.
    if (!container.dataset.scrollBound) {
        container.dataset.scrollBound = '1';
        container.addEventListener('scroll', function() {
            if (container.scrollTop + container.clientHeight < container.scrollHeight - 100) return;
            
            const currentMax = parseInt(container.dataset.ticketMax, 10) || 500;
            const nextMax = currentMax + 200;
            
            let moreTicketsHTML = '';
            for (let i = currentMax + 1; i <= nextMax; i++) {
                if (!takenTickets.includes(i)) {
                    moreTicketsHTML += `
                        <button onclick="selectAndBookTicket(${i})" class="ticket-number-btn" data-ticket="${i}" style="background: rgba(255, 140, 0, 0.2); color: white; border: 2px solid #FF8C00; padding: 5px 3px; border-radius: 4px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.7rem; font-family: 'Times New Roman', Times, serif; line-height: 1;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">${formatTicketNumber(i)}</button>
                    `;
                }
            }
            
            // Append via insertAdjacentHTML so existing nodes are not re-parsed
            container.insertAdjacentHTML('beforeend', moreTicketsHTML);
            container.dataset.ticketMax = String(nextMax);
        });
    }
}

function displayBookedTickets() {
    const container = document.getElementById('bookedTicketsContainer');
    if (!container) return;
    
    // Last Campaign - Winning Number Result
    const lastCampaign = {
        equipment: 'iPhone 15 Pro',
        winningNumber: '00000234',
        drawDate: 'Jan 10, 2026',
        totalTickets: 1000,
        soldTickets: 1000
    };
    
    let campaignHTML = `
        <div style="margin-bottom: 15px; padding: 12px; background: linear-gradient(135deg, rgba(255, 215, 0, 0.2), rgba(255, 140, 0, 0.15)); border: 2px solid #FFD700; border-radius: 8px;">
            <h3 style="color: #FFD700; font-size: 1rem; font-weight: 700; margin-bottom: 8px; text-align: center;">🏆 Last Campaign - Winning Result</h3>
            <div style="background: rgba(0, 0, 0, 0.3); border-radius: 6px; padding: 10px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.75rem; font-weight: 600; margin-bottom: 5px;">${lastCampaign.equipment}</div>
                <div style="background: linear-gradient(135deg, #28a745, #20c997); color: white; padding: 8px 15px; border-radius: 8px; margin: 8px auto; max-width: 200px;">
                    <div style="font-size: 0.6rem; font-weight: 600; margin-bottom: 3px;">WINNING NUMBER</div>
                    <div style="font-size: 1.2rem; font-weight: 700; font-family: 'Times New Roman', Times, serif; letter-spacing: 2px;">${lastCampaign.winningNumber}</div>
                </div>
                <div style="display: flex; justify-content: space-around; margin-top: 8px;">
                    <div>
                        <div style="color: #FF8C00; font-size: 0.6rem; font-weight: 600;">Draw Date</div>
                        <div style="color: white; font-size: 0.7rem;">${lastCampaign.drawDate}</div>
                    </div>
                    <div>
                        <div style="color: #FF8C00; font-size: 0.6rem; font-weight: 600;">Tickets Sold</div>
                        <div style="color: white; font-size: 0.7rem;">${lastCampaign.soldTickets}/${lastCampaign.totalTickets}</div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    // Last History Section - Recent draws
    const lastHistory = [
        { equipment: 'iPhone 15 Pro', status: 'win', winningTicket: '00000234', date: 'Jan 10, 2026' },
        { equipment: 'Samsung Galaxy', status: 'lose', winningTicket: '00000567', date: 'Jan 9, 2026' },
        { equipment: 'MacBook Pro', status: 'open', winningTicket: 'TBA', date: 'Pending' },
        { equipment: 'Toyota Camry', status: 'win', winningTicket: '00000891', date: 'Jan 8, 2026' }
    ];
    
    let historyHTML = '<div style="margin-bottom: 15px; padding: 10px; background: rgba(0, 0, 0, 0.3); border-radius: 8px;"><h3 style="color: #FFD700; font-size: 0.9rem; font-weight: 700; margin-bottom: 8px;">📊 Last History</h3><div style="display: flex; gap: 8px; overflow-x: auto; padding-bottom: 5px;">';
    
    lastHistory.forEach(item => {
        let statusBadge = '';
        let statusColor = '';
        if (item.status === 'win') {
            statusBadge = '🏆 WIN';
            statusColor = '#28a745';
        } else if (item.status === 'lose') {
            statusBadge = '❌ LOSE';
            statusColor = '#dc3545';
        } else {
            statusBadge = '⏳ OPEN';
            statusColor = '#ffc107';
        }
        
        historyHTML += `
            <div style="min-width: 140px; background: rgba(255, 140, 0, 0.15); border: 2px solid #FF8C00; border-radius: 6px; padding: 8px; text-align: center;">
                <div style="background: ${statusColor}; color: white; font-weight: 700; font-size: 0.55rem; padding: 2px 4px; border-radius: 3px; margin-bottom: 4px;">${statusBadge}</div>
                <div style="color: #FFD700; font-size: 0.65rem; font-weight: 600; margin-bottom: 3px;">${item.equipment}</div>
                <div style="color: white; font-size: 0.6rem; font-family: 'Times New Roman', Times, serif; margin-bottom: 3px;">🎫 ${item.winningTicket}</div>
                <div style="color: #e0e0e0; font-size: 0.5rem;">${item.date}</div>
            </div>
        `;
    });
    
    historyHTML += '</div></div>';
    
    if (bookedTickets.length === 0) {
        container.innerHTML = campaignHTML + historyHTML + '<div style="text-align: center; padding: 40px; color: #888;"><div style="font-size: 3rem; margin-bottom: 10px;">🎫</div><p>No booked tickets yet</p></div>';
    } else {
        let ticketsHTML = '<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px;">';
        bookedTickets.forEach(ticket => {
            // Determine status (randomly for demo - in real app this would come from server)
            const statusOptions = ['pending', 'win', 'lose'];
            const status = ticket.status || statusOptions[Math.floor(Math.random() * statusOptions.length)];
            
            let statusBadge = '';
            let statusColor = '';
            if (status === 'win') {
                statusBadge = '🏆 WIN';
                statusColor = '#28a745';
            } else if (status === 'lose') {
                statusBadge = '❌ LOSE';
                statusColor = '#dc3545';
            } else {
                statusBadge = '⏳ PENDING';
                statusColor = '#ffc107';
            }
            
            // Calculate draw date based on target (when 100% full)
            const drawDateText = ticket.targetFull ? ticket.drawDate : 'When 100% Full';
            
            ticketsHTML += `
                <div style="background: rgba(255, 140, 0, 0.2); border: 2px solid #FF8C00; border-radius: 8px; padding: 10px; text-align: center;">
                    <div style="background: ${statusColor}; color: white; font-weight: 700; font-size: 0.6rem; padding: 3px 6px; border-radius: 4px; margin-bottom: 6px;">${statusBadge}</div>
                    <div style="color: #FFD700; font-weight: 700; font-size: 0.85rem; font-family: 'Times New Roman', Times, serif; margin-bottom: 5px;">${formatTicketNumber(ticket.ticketNum)}</div>
                    <div style="color: #e0e0e0; font-size: 0.65rem; margin-bottom: 6px; font-weight: 600;">${ticket.equipment}</div>
                    <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 4px; margin-bottom: 4px;">
                        <div style="color: #FF8C00; font-size: 0.55rem; font-weight: 600;">Registered</div>
                        <div style="color: white; font-size: 0.6rem;">${ticket.date}</div>
                    </div>
                    <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 4px;">
                        <div style="color: #FF8C00; font-size: 0.55rem; font-weight: 600;">Draw Date</div>
                        <div style="color: white; font-size: 0.6rem;">${drawDateText}</div>
                    </div>
                </div>
            `;
        });
        ticketsHTML += '</div>';
        container.innerHTML = campaignHTML + historyHTML + ticketsHTML;
    }
}

window.selectAndBookTicket = async function(ticketNum) {
    if (!selectedEquipment) {
        showNotification('⚠️ Equipment not selected!', 'error');
        return;
    }
    
    console.log('🔍 Looking for equipment with ID:', selectedEquipment);
    console.log('📋 Available equipment:', equipmentLuckyItems);
    
    // Find equipment details from equipmentLuckyItems
    // selectedEquipment is the ID (number or string)
    const equipment = equipmentLuckyItems.find(item => item.id == selectedEquipment);
    
    if (!equipment) {
        console.error('❌ Equipment not found! selectedEquipment:', selectedEquipment, 'equipmentLuckyItems:', equipmentLuckyItems);
        showNotification('⚠️ Equipment not found! Please refresh the page and try again.', 'error');
        return;
    }
    console.log('✅ Found equipment:', equipment);
    
    // Ask for name and phone in a proper popup instead of a browser prompt
    const details = await requestBookingDetails(
        ticketNum, formatTicketNumber(ticketNum), equipment.name, 'equipment', equipment.id, '#FF8C00'
    );
    if (!details) {
        console.log('🚫 Booking cancelled by user');
        return;
    }
    
    // Prepare booking data
    const bookingData = {
        user_id: details.userId,
        user_name: details.name,
        phone_number: details.phone,
        item_type: 'equipment',
        item_id: equipment.id,
        ticket_number: ticketNum.toString(),
        entry_fee: equipment.entry_fee || equipment.entryFee || 0
    };
    
    console.log('📤 Booking ticket:', bookingData);
    
    // Save to database
    fetch('/api/lucky/book-ticket', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(getLuckyAuthHeaders() || {})
        },
        body: JSON.stringify(bookingData)
    })
    .then(response => response.json())
    .then(data => {
        console.log('Booking response:', data);
        if (data.success) {
            // Add to local arrays for immediate UI update
            bookedTickets.push({
                ticketNum: ticketNum,
                equipment: selectedEquipment,
                date: new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
                drawDate: 'When 100% Full',
                targetFull: false,
                status: 'pending'
            });
            takenTickets.push(ticketNum);
            
            // Surface the real charged price and remaining balance from the server
            const charged = (typeof data.entry_fee === 'number') ? data.entry_fee : bookingData.entry_fee;
            const balanceNote = (typeof data.new_balance === 'number')
                ? ` &bull; Balance: ${formatEtbNumber(data.new_balance)} ETB`
                : '';
            showNotification(`🎉 Booked! Ticket: ${formatTicketNumber(ticketNum)} for ${equipment.name} &bull; Paid ${formatEtbNumber(charged)} ETB${balanceNote}`, 'success');
            
            // Close popup
            window.closeTicketPopup();
             
            // Refresh to update booked count (stays on current view)
            refreshAfterBooking('equipment');
             
            selectedTicketNumber = null;
            selectedEquipment = null;
        } else {
            showNotification(`❌ Booking failed: ${data.message}`, 'error');
        }
    })
    .catch(error => {
        console.error('❌ Booking error:', error);
        showNotification('❌ Failed to book ticket. Please try again.', 'error');
    });
};

window.selectTicketNumber = function(ticketNum) {
    selectedTicketNumber = ticketNum;
    // Highlight selected ticket
    const allTickets = document.querySelectorAll('.ticket-number-btn');
    allTickets.forEach(btn => {
        btn.style.background = 'rgba(255, 140, 0, 0.2)';
        btn.style.borderColor = '#FF8C00';
    });
    const selectedBtn = document.querySelector(`[data-ticket="${ticketNum}"]`);
    if (selectedBtn) {
        selectedBtn.style.background = 'linear-gradient(135deg, #FF8C00, #FFD700)';
        selectedBtn.style.borderColor = '#FFD700';
    }
};

window.confirmTicketSelection = function() {
    if (!selectedTicketNumber) {
        showNotification('⚠️ Please select a ticket number first!', 'error');
        return;
    }
    showNotification(`✅ Ticket ${formatTicketNumber(selectedTicketNumber)} selected!`, 'success');
    window.closeTicketPopup();
};

window.bookEquipment = async function(equipmentId) {
    if (!selectedTicketNumber) {
        showNotification('⚠️ Please select a ticket first!', 'error');
        return;
    }
    
    console.log('🔍 Looking for equipment with ID:', equipmentId);
    console.log('📋 Available equipment:', equipmentLuckyItems);
    
    // Find equipment details
    const equipment = equipmentLuckyItems.find(item => item.id == equipmentId);
    
    if (!equipment) {
        console.error('❌ Equipment not found! equipmentId:', equipmentId, 'equipmentLuckyItems:', equipmentLuckyItems);
        showNotification('⚠️ Equipment not found! Please refresh the page and try again.', 'error');
        return;
    }
    console.log('✅ Found equipment:', equipment);
    
    // Ask for name and phone in a proper popup instead of a browser prompt
    const details = await requestBookingDetails(
        selectedTicketNumber, formatTicketNumber(selectedTicketNumber), equipment.name, 'equipment', equipment.id, '#FF8C00'
    );
    if (!details) {
        console.log('🚫 Booking cancelled by user');
        return;
    }
    
    // Prepare booking data
    const bookingData = {
        user_id: details.userId,
        user_name: details.name,
        phone_number: details.phone,
        item_type: 'equipment',
        item_id: equipment.id,
        ticket_number: selectedTicketNumber.toString(),
        entry_fee: equipment.entry_fee || equipment.entryFee || 0
    };
    
    console.log('📤 Booking ticket:', bookingData);
    
    // Save to database
    fetch('/api/lucky/book-ticket', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(getLuckyAuthHeaders() || {})
        },
        body: JSON.stringify(bookingData)
    })
    .then(response => response.json())
    .then(data => {
        console.log('Booking response:', data);
        if (data.success) {
            // Add to local arrays for immediate UI update
            bookedTickets.push({
                ticketNum: selectedTicketNumber,
                equipment: equipmentId,
                date: new Date().toLocaleString()
            });
            takenTickets.push(selectedTicketNumber);
            
            const confirmBalanceNote = (typeof data.new_balance === 'number')
                ? ` &bull; Balance: ${formatEtbNumber(data.new_balance)} ETB` : '';
            showNotification(`🎉 Booking confirmed! Ticket: ${formatTicketNumber(selectedTicketNumber)}${confirmBalanceNote}`, 'success');
             
            // Refresh to update booked count (stays on current view)
            refreshAfterBooking('equipment');
            
            selectedTicketNumber = null;
            selectedEquipment = null;
        } else {
            showNotification(`❌ Booking failed: ${data.message}`, 'error');
        }
    })
    .catch(error => {
        console.error('❌ Booking error:', error);
        showNotification('❌ Failed to book ticket. Please try again.', 'error');
    });
};

// Create small equipment card HTML
function createSmallEquipmentCard(icon, title, subtitle, bookedPercent, equipmentId, ticketCost, imageUrl = '') {
    // Ensure values are defined
    const safeTicketCost = ticketCost !== undefined && ticketCost !== null ? ticketCost : 0;
    const safeBookedPercent = bookedPercent !== undefined && bookedPercent !== null ? bookedPercent : 0;
    
    // Use uploaded image if available, otherwise use icon
    let imageHTML;
    if (imageUrl && imageUrl.length > 50 && (imageUrl.startsWith('data:image') || imageUrl.startsWith('http'))) {
        imageHTML = `
            <img src="${imageUrl}" alt="${title}" style="width: 90px; height: 90px; border-radius: 8px; object-fit: cover; border: 2px solid rgba(255, 215, 0, 0.3); transition: all 0.3s ease; background: rgba(255, 215, 0, 0.1);" 
                 onmouseover="this.style.borderColor='#FFD700'; this.style.transform='scale(1.05)'" 
                 onmouseout="this.style.borderColor='rgba(255, 215, 0, 0.3)'; this.style.transform='scale(1)'"
                 onerror="this.style.display='none'; this.nextElementSibling.style.display='flex'">
            <div style="display: none; width: 90px; height: 90px; border-radius: 8px; border: 2px solid rgba(255, 215, 0, 0.3); background: linear-gradient(135deg, rgba(255, 140, 0, 0.2), rgba(255, 215, 0, 0.1)); align-items: center; justify-content: center; font-size: 36px;">${icon}</div>
        `;
    } else {
        imageHTML = `
            <div style="width: 90px; height: 90px; border-radius: 8px; border: 2px solid rgba(255, 215, 0, 0.3); background: linear-gradient(135deg, rgba(255, 140, 0, 0.2), rgba(255, 215, 0, 0.1)); display: flex; align-items: center; justify-content: center; font-size: 36px;">${icon}</div>
        `;
    }
    
    return `
        <div class="equipment-card" style="background: linear-gradient(135deg, rgba(255, 140, 0, 0.15), rgba(255, 165, 0, 0.1)); border: 2px solid rgba(255, 140, 0, 0.4); border-radius: 6px; padding: 6px; transition: all 0.3s ease;" onmouseover="this.style.transform='translateY(-2px)'; this.style.borderColor='#FF8C00'" onmouseout="this.style.transform='translateY(0)'; this.style.borderColor='rgba(255, 140, 0, 0.4)'">
            <div style="margin-bottom: 4px;">
                <h3 style="color: #FFD700; font-size: 0.7rem; font-weight: 700; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${title}</h3>
                <p style="color: #e0e0e0; font-size: 0.55rem; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${subtitle}</p>
            </div>
            
            <!-- Image -->
            <div style="display: flex; justify-content: center; margin-bottom: 6px;">
                ${imageHTML}
            </div>
            
            <div style="margin-bottom: 4px;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                    <span style="color: #FF8C00; font-size: 0.5rem; font-weight: 600;">Booked: ${safeBookedPercent}%</span>
                    <span style="color: #FFD700; font-size: 0.5rem; font-weight: 600;">Target: 100%</span>
                </div>
                <div style="background: rgba(0, 0, 0, 0.3); border-radius: 4px; height: 4px; overflow: hidden;">
                    <div style="background: linear-gradient(90deg, #FF8C00, #FFD700); width: ${safeBookedPercent}%; height: 100%; border-radius: 4px;"></div>
                </div>
            </div>
            <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 3px; margin-bottom: 4px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.55rem; font-weight: 600;">Ticket Cost</div>
                <div style="color: white; font-size: 0.7rem; font-weight: 700;">${safeTicketCost} ETB</div>
            </div>
            <div style="display: flex; gap: 4px;">
                <button onclick="openTicketPopup('${equipmentId}')" style="flex: 1; background: linear-gradient(135deg, #FF8C00, #FFD700); color: #0B1020; border: none; padding: 4px; border-radius: 4px; font-weight: 700; font-size: 0.55rem; cursor: pointer;">📋 Book</button>
            </div>
        </div>
    `;
}

// Load Equipment Lucky Page
async function loadEquipmentLuckyPage() {
    const gameContent = document.getElementById('luckyGameContent');
    if (!gameContent) return;
    
    // Show loading state
    gameContent.innerHTML = '<div style="text-align: center; padding: 50px; color: #FFD700;"><h2>⏳ Loading equipment...</h2></div>';
    
    // Load equipment from database
    let equipmentData = [];
    try {
        console.log('🔄 Fetching equipment from database...');
        const response = await fetch('/api/lucky/equipment');
        
        if (!response.ok) {
            throw new Error('Network response was not ok: ' + response.status);
        }
        
        const data = await response.json();
        console.log('📦 Equipment data received:', data);
        
        if (data.success && data.data) {
            // Store ALL equipment data in global variable for booking
            equipmentLuckyItems = data.data;
            
            // Filter only visible and enabled items for display
            equipmentData = data.data.filter(item => {
                const isVisible = item.visible == 1;
                const isEnabled = item.enabled == 1;
                const isScheduled = item.scheduled_date && new Date(item.scheduled_date) > new Date();
                
                // Show if visible, enabled, and either not scheduled or schedule date has passed
                return isVisible && isEnabled && !isScheduled;
            });
            
            console.log('✅ Loaded equipment from database:', equipmentData.length);
        } else {
            throw new Error('Invalid data format');
        }
    } catch (error) {
        console.error('❌ Database error:', error);
        showNotification('❌ Failed to load equipment from database. Please check your connection.', 'error');
        equipmentData = [];
        equipmentLuckyItems = [];
    }
    
    // If no equipment found, show empty message
    if (equipmentData.length === 0) {
        console.log('ℹ️ No equipment found in database');
    }
    
    // Generate cards HTML from database data
    let cardsHTML = '';
    equipmentData.forEach(item => {
        const progress = item.max_target > 0 ? Math.round((item.current_participants / item.max_target) * 100) : 0;
        const icon = getCategoryIconForDisplay(item.category);
        
        console.log('🎴 Creating card for:', item.name, {
            entry_fee: item.entry_fee,
            current_participants: item.current_participants,
            max_target: item.max_target,
            progress: progress
        });
        
        cardsHTML += createSmallEquipmentCard(
            icon,
            item.name,
            item.description || 'Win this amazing prize!',
            progress,
            item.id,
            item.entry_fee || 0,
            item.image || ''
        );
    });
    
    gameContent.innerHTML = `
        <div style="display: flex; gap: 0; height: calc(100vh - 200px); overflow: hidden;">
            <!-- Center Content Area -->
            <div style="flex: 1; display: flex; flex-direction: column; overflow: hidden;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 15px 20px; border-bottom: 2px solid rgba(255, 140, 0, 0.3); flex-wrap: wrap;">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <button onclick="refreshLuckyMainView()" style="background: rgba(255, 215, 0, 0.15); color: #FFD700; border: 2px solid #FFD700; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.85rem;" onmouseover="this.style.background='rgba(255, 215, 0, 0.3)'" onmouseout="this.style.background='rgba(255, 215, 0, 0.15)'">← Back to All Lucky</button>
                        <h1 style="color: #FFD700; font-size: 1.8rem; font-weight: 700; margin: 0;">Equipment Lucky</h1>
                    </div>
                    <button onclick="openBookedTicketsPopup()" style="background: rgba(255, 20, 147, 0.3); color: #FF1493; border: 2px solid #FF1493; padding: 10px 20px; border-radius: 8px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.9rem;" onmouseover="this.style.background='rgba(255, 20, 147, 0.5)'" onmouseout="this.style.background='rgba(255, 20, 147, 0.3)'">🎫 Your Booked Tickets</button>
                </div>
                
                <div style="flex: 1; overflow-y: auto; padding: 20px;">
                    ${equipmentData.length > 0 ? `
                        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px;">
                            ${cardsHTML}
                        </div>
                    ` : `
                        <div style="text-align: center; padding: 100px 20px; color: rgba(255, 255, 255, 0.5);">
                            <div style="font-size: 4rem; margin-bottom: 20px;">📦</div>
                            <h3 style="font-size: 1.2rem; margin-bottom: 10px;">No equipment available</h3>
                            <p style="font-size: 0.9rem;">Check back later for new equipment!</p>
                        </div>
                    `}
                </div>
            </div>
            
            <!-- Right Sidebar - TV Screen Winner Display -->
            <div style="width: 280px; background: rgba(30, 20, 50, 0.8); border-left: 2px solid rgba(255, 140, 0, 0.3); padding: 15px; overflow-y: auto;">
                <div id="luckyTVScreen" style="position: sticky; top: 0; background: linear-gradient(135deg, #1a1a2e, #0f0f1e); border: 2px solid #FFD700; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(255, 215, 0, 0.3);">
                    <div style="background: rgba(255, 140, 0, 0.3); padding: 8px; text-align: center; border-bottom: 2px solid rgba(255, 140, 0, 0.5); position: relative;">
                        <span class="verified-check-badge lucky-tv-verified" role="img" aria-label="Verified live drawing" title="Verified live drawing" style="position: absolute; top: 5px; left: 8px; z-index: 1; margin: 0;">✓</span>
                        <div style="position: absolute; top: 5px; right: 5px; background: rgba(255, 0, 0, 0.8); color: white; padding: 2px 8px; border-radius: 10px; font-weight: 700; font-size: 0.6rem; animation: pulse 2s infinite;">
                            🔴 LIVE
                        </div>
                        <h3 style="color: #FFD700; font-size: 0.85rem; font-weight: 700; margin: 0;">🏆 WINNERS TV</h3>
                    </div>
                    <div id="tvScreenContent" style="background: rgba(0, 0, 0, 0.5); padding: 15px; min-height: 250px; display: flex; align-items: center; justify-content: center;">
                        <div style="text-align: center; color: #888;">
                            <div style="font-size: 2rem; margin-bottom: 8px;">📺</div>
                            <p style="font-size: 0.75rem;">Loading...</p>
                        </div>
                    </div>
                    <div style="background: rgba(255, 140, 0, 0.2); padding: 6px; text-align: center;">
                        <p style="color: #FFD700; font-size: 0.65rem; margin: 0; font-weight: 600;">🎊 Live Drawings 24/7</p>
                    </div>
                </div>
            </div>
        </div>
        
        <!-- Booked Tickets Popup -->
        <div id="bookedTicketsPopup" style="display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.8); z-index: 10000; align-items: center; justify-content: center; padding: 16px;" onclick="if(event.target === this) closeBookedTicketsPopup()">
            <div style="background: linear-gradient(135deg, #1a1a2e, #16213e); border: 2px solid #FF8C00; border-radius: 15px; padding: 25px; max-width: 600px; width: 90%; max-height: 80vh; display: flex; flex-direction: column; position: relative;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                    <h2 style="color: #FFD700; font-size: 1.3rem; font-weight: 700; margin: 0;">🎫 Your Booked Tickets</h2>
                    <button onclick="closeBookedTicketsPopup()" style="background: rgba(255, 0, 0, 0.8); color: white; border: 2px solid #ff4444; border-radius: 50%; width: 36px; height: 36px; font-size: 1.4rem; cursor: pointer; font-weight: 700; display: flex; align-items: center; justify-content: center; transition: all 0.3s ease; position: absolute; top: 15px; right: 15px;" onmouseover="this.style.background='rgba(255, 0, 0, 1)'; this.style.transform='scale(1.1)'" onmouseout="this.style.background='rgba(255, 0, 0, 0.8)'; this.style.transform='scale(1)'">×</button>
                </div>
                <div id="bookedTicketsContainer" style="overflow-y: auto; max-height: 500px; padding: 10px;">
                    <!-- Booked tickets will be displayed here -->
                </div>
            </div>
        </div>
        
        <style>
            @media (max-width: 768px) {
                /* Stack layout vertically on mobile */
                #luckyGameContent > div:first-child {
                    flex-direction: column !important;
                    height: auto !important;
                }
                
                /* Center content full width */
                #luckyGameContent > div:first-child > div:first-child {
                    width: 100% !important;
                }
                
                /* Equipment cards grid - 2 per row */
                #luckyGameContent > div:first-child > div:first-child > div:nth-child(2) > div {
                    grid-template-columns: repeat(2, 1fr) !important;
                    gap: 8px !important;
                }
                
                /* Hide right sidebar on mobile */
                #luckyGameContent > div:first-child > div:last-child {
                    display: none !important;
                }
            }
            
            @keyframes fadeInOut {
                0% { opacity: 0; transform: translate(-50%, -60%); }
                10% { opacity: 1; transform: translate(-50%, -50%); }
                90% { opacity: 1; transform: translate(-50%, -50%); }
                100% { opacity: 0; transform: translate(-50%, -40%); }
            }
        </style>
    `;
    
    setTimeout(startEquipmentSlider, 100);
    
    // Start TV Screen display
    setTimeout(startTVScreen, 500);
}

// Load Prize Lucky Page
async function loadPrizeLuckyPage() {
    const gameContent = document.getElementById('luckyGameContent');
    if (!gameContent) return;
    
    // Show loading state
    gameContent.innerHTML = '<div style="text-align: center; padding: 50px; color: #FF1493;"><h2>⏳ Loading prizes...</h2></div>';
    
    // Load prizes from database
    let prizeData = [];
    try {
        console.log('🔄 Fetching prizes from database...');
        const response = await fetch('/api/lucky/prizes');
        
        if (!response.ok) {
            throw new Error('Network response was not ok: ' + response.status);
        }
        
        const data = await response.json();
        console.log('📦 Prize data received:', data);
        
        if (data.success && data.data) {
            // Store ALL prize data in global variable for booking
            prizeLuckyItems = data.data;
            
            // Filter only visible and enabled items for display
            prizeData = data.data.filter(item => {
                const isVisible = item.visible == 1;
                const isEnabled = item.enabled == 1;
                const isScheduled = item.scheduled_date && new Date(item.scheduled_date) > new Date();
                
                // Show if visible, enabled, and either not scheduled or schedule date has passed
                return isVisible && isEnabled && !isScheduled;
            });
            
            console.log('✅ Loaded prizes from database:', prizeData.length);
        } else {
            throw new Error('Invalid data format');
        }
    } catch (error) {
        console.error('❌ Database error:', error);
        showNotification('❌ Failed to load prizes from database. Please check your connection.', 'error');
        prizeData = [];
        prizeLuckyItems = [];
    }
    
    // If no prizes found, show empty message
    if (prizeData.length === 0) {
        console.log('ℹ️ No prizes found in database');
    }
    
    // Generate cards HTML from database data
    let cardsHTML = '';
    prizeData.forEach(item => {
        const progress = item.max_target > 0 ? Math.round((item.current_participants / item.max_target) * 100) : 0;
        const icon = getTypeIconForDisplay(item.type);
        
        console.log('🎴 Creating prize card for:', item.name, {
            entry_fee: item.entry_fee,
            current_participants: item.current_participants,
            max_target: item.max_target,
            progress: progress
        });
        
        cardsHTML += createSmallPrizeCard(
            icon,
            item.name,
            item.description || 'Win this amazing prize!',
            progress,
            item.id,
            item.entry_fee || 0,
            item.type || 'cash',
            item.value || 0,
            item.image || ''
        );
    });
    
    gameContent.innerHTML = `
        <style>
            @media (max-width: 768px) {
                /* Allow scrolling on mobile */
                #luckyGameContent {
                    height: auto !important;
                    overflow-y: auto !important;
                    overflow-x: hidden !important;
                }
                
                /* Header section - make button smaller on mobile */
                #luckyGameContent > div:first-of-type {
                    flex-wrap: wrap !important;
                    gap: 8px !important;
                    padding-left: 8px !important;
                    padding-right: 8px !important;
                }
                
                #luckyGameContent > div:first-of-type h1 {
                    font-size: 1.1rem !important;
                }
                
                #luckyGameContent > div:first-of-type button {
                    font-size: 0.75rem !important;
                    padding: 6px 12px !important;
                }
                
                /* Stack layout vertically on mobile - main content container */
                #luckyGameContent > div:nth-of-type(2) {
                    flex-direction: column !important;
                    padding: 0 8px !important;
                }
                
                /* Prize cards grid - 2 per row */
                #luckyGameContent > div:nth-of-type(2) > div:first-child {
                    width: 100% !important;
                    grid-template-columns: repeat(2, 1fr) !important;
                    gap: 6px !important;
                    margin-bottom: 15px !important;
                }
                
                /* TV slider - full width after cards */
                #luckyGameContent > div:nth-of-type(2) > div:last-child {
                    width: 100% !important;
                    max-width: 400px !important;
                    margin: 0 auto 15px auto !important;
                }
                
                /* How to Play section */
                #luckyGameContent > div:nth-of-type(5) {
                    padding: 0 8px 20px 8px !important;
                }
                
                #luckyGameContent > div:nth-of-type(5) h2 {
                    font-size: 1.2rem !important;
                }
                
                #luckyGameContent > div:nth-of-type(5) > div {
                    grid-template-columns: repeat(2, 1fr) !important;
                    gap: 8px !important;
                }
                
                /* Prize cards - adjust font sizes for mobile */
                .prize-card h3 {
                    font-size: 0.75rem !important;
                }
                
                .prize-card p {
                    font-size: 0.6rem !important;
                }
            }
        </style>
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; padding-top: 8px; padding-left: 15px; padding-right: 15px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                <button onclick="refreshLuckyMainView()" style="background: rgba(255, 215, 0, 0.15); color: #FFD700; border: 2px solid #FFD700; padding: 8px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.85rem;" onmouseover="this.style.background='rgba(255, 215, 0, 0.3)'" onmouseout="this.style.background='rgba(255, 215, 0, 0.15)'">← Back to All Lucky</button>
                <h1 style="color: #FF1493; font-size: 1.3rem; font-weight: 700; margin: 0;">Work Prize Lucky</h1>
                <span style="color: #FFD700; font-size: 0.75rem; font-weight: 600; background: rgba(255, 215, 0, 0.15); padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(255, 215, 0, 0.3);">Prize amount for work purpose!</span>
            </div>
            <button onclick="openPrizeBookedTicketsPopup()" style="background: rgba(255, 20, 147, 0.2); color: #FF1493; border: 2px solid #FF1493; padding: 8px 15px; border-radius: 8px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.85rem;" onmouseover="this.style.background='rgba(255, 20, 147, 0.3)'" onmouseout="this.style.background='rgba(255, 20, 147, 0.2)'">🎫 Your Booked Tickets</button>
        </div>
        
        <div style="display: flex; gap: 15px; max-width: 1400px; margin: 0 auto; padding: 0 15px;">
            <div style="flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px;">
                ${cardsHTML}
            </div>
            
            <div style="width: 280px; flex-shrink: 0;">
                <div id="luckyTVScreen" style="position: sticky; top: 10px; background: linear-gradient(135deg, #1a1a2e, #0f0f1e); border: 2px solid #FFD700; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(255, 215, 0, 0.3);">
                    <div style="background: rgba(255, 140, 0, 0.3); padding: 8px; text-align: center; border-bottom: 2px solid rgba(255, 140, 0, 0.5); position: relative;">
                        <span class="verified-check-badge lucky-tv-verified" role="img" aria-label="Verified live drawing" title="Verified live drawing" style="position: absolute; top: 5px; left: 8px; z-index: 1; margin: 0;">✓</span>
                        <div style="position: absolute; top: 5px; right: 5px; background: rgba(255, 0, 0, 0.8); color: white; padding: 2px 8px; border-radius: 10px; font-weight: 700; font-size: 0.6rem; animation: pulse 2s infinite;">
                            🔴 LIVE
                        </div>
                        <h3 style="color: #FFD700; font-size: 0.85rem; font-weight: 700; margin: 0;">🏆 WINNERS TV</h3>
                    </div>
                    <div id="tvScreenContent" style="background: rgba(0, 0, 0, 0.5); padding: 15px; min-height: 250px; display: flex; align-items: center; justify-content: center;">
                        <div style="text-align: center; color: #888;">
                            <div style="font-size: 2rem; margin-bottom: 8px;">📺</div>
                            <p style="font-size: 0.75rem;">Loading...</p>
                        </div>
                    </div>
                    <div style="background: rgba(255, 140, 0, 0.2); padding: 6px; text-align: center;">
                        <p style="color: #FFD700; font-size: 0.65rem; margin: 0; font-weight: 600;">🎊 Live Drawings 24/7</p>
                    </div>
                </div>
            </div>
        </div>
        
        <!-- Prize Booked Tickets Popup -->
        <div id="prizeBookedTicketsPopup" style="display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0, 0, 0, 0.8); z-index: 10000; align-items: center; justify-content: center; padding: 16px;" onclick="if(event.target === this) closePrizeBookedTicketsPopup()">
            <div style="background: linear-gradient(135deg, #1a1a2e, #16213e); border: 2px solid #FF1493; border-radius: 15px; padding: 25px; max-width: 600px; width: 90%; max-height: 80vh; display: flex; flex-direction: column; position: relative;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                    <h2 style="color: #FFD700; font-size: 1.3rem; font-weight: 700; margin: 0;">🎫 Your Booked Tickets</h2>
                    <button onclick="closePrizeBookedTicketsPopup()" style="background: rgba(255, 0, 0, 0.8); color: white; border: 2px solid #ff4444; border-radius: 50%; width: 36px; height: 36px; font-size: 1.4rem; cursor: pointer; font-weight: 700; display: flex; align-items: center; justify-content: center; transition: all 0.3s ease; position: absolute; top: 15px; right: 15px;" onmouseover="this.style.background='rgba(255, 0, 0, 1)'; this.style.transform='scale(1.1)'" onmouseout="this.style.background='rgba(255, 0, 0, 0.8)'; this.style.transform='scale(1)'">×</button>
                </div>
                <div id="prizeBookedTicketsContainer" style="overflow-y: auto; max-height: 500px; padding: 10px;">
                    <!-- Booked tickets will be displayed here -->
                </div>
            </div>
        </div>
        
        <div style="margin-top: 25px; text-align: center; max-width: 900px; margin-left: auto; margin-right: auto; padding: 0 15px 30px;">
            <h2 style="color: #FF1493; font-size: 1.4rem; font-weight: 700; margin-bottom: 15px;">🎯 How to Play</h2>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px;">
                <div style="background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 20, 147, 0.3); border-radius: 8px; padding: 12px;">
                    <div style="font-size: 1.5rem; margin-bottom: 6px;">🎫</div>
                    <div style="color: #FF1493; font-weight: 600; margin-bottom: 4px; font-size: 0.85rem;">1. Choose Prize</div>
                    <div style="color: #b0b0b0; font-size: 0.75rem;">Select Fast or Common</div>
                </div>
                <div style="background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 20, 147, 0.3); border-radius: 8px; padding: 12px;">
                    <div style="font-size: 1.5rem; margin-bottom: 6px;">📋</div>
                    <div style="color: #FF1493; font-weight: 600; margin-bottom: 4px; font-size: 0.85rem;">2. Book Ticket</div>
                    <div style="color: #b0b0b0; font-size: 0.75rem;">Select your ticket</div>
                </div>
                <div style="background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 20, 147, 0.3); border-radius: 8px; padding: 12px;">
                    <div style="font-size: 1.5rem; margin-bottom: 6px;">⏰</div>
                    <div style="color: #FF1493; font-weight: 600; margin-bottom: 4px; font-size: 0.85rem;">3. Wait for Draw</div>
                    <div style="color: #b0b0b0; font-size: 0.75rem;">Results announced</div>
                </div>
                <div style="background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 20, 147, 0.3); border-radius: 8px; padding: 12px;">
                    <div style="font-size: 1.5rem; margin-bottom: 6px;">🎉</div>
                    <div style="color: #FF1493; font-weight: 600; margin-bottom: 4px; font-size: 0.85rem;">4. Win Cash Prize</div>
                    <div style="color: #b0b0b0; font-size: 0.75rem;">Collect your winnings</div>
                </div>
            </div>
        </div>
    `;
    
    setTimeout(startPrizeSlider, 100);
    
    // Start TV Screen display
    setTimeout(startTVScreen, 500);
}

// Create prize card HTML
function createPrizeCard(icon, title, subtitle, bookedPercent, prizeId, ticketCost, type, prizeAmount) {
    const borderColor = type === 'fast' ? '#FF1493' : '#9370DB';
    const bgColor = type === 'fast' ? 'rgba(255, 20, 147, 0.15)' : 'rgba(147, 112, 219, 0.15)';
    
    return `
        <div class="prize-card" style="background: linear-gradient(135deg, ${bgColor}, rgba(199, 21, 133, 0.1)); border: 2px solid ${borderColor}; border-radius: 8px; padding: 10px; transition: all 0.3s ease;" onmouseover="this.style.transform='translateY(-2px)'; this.style.borderColor='#FFD700'" onmouseout="this.style.transform='translateY(0)'; this.style.borderColor='${borderColor}'">
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
                <span style="font-size: 1.5rem;">${icon}</span>
                <div style="flex: 1; min-width: 0;">
                    <h3 style="color: #FFD700; font-size: 0.85rem; font-weight: 700; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${title}</h3>
                    <p style="color: #e0e0e0; font-size: 0.65rem; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${subtitle}</p>
                </div>
            </div>
            
            <div style="background: linear-gradient(135deg, rgba(255, 215, 0, 0.2), rgba(255, 165, 0, 0.15)); border: 2px solid #FFD700; border-radius: 8px; padding: 8px; margin-bottom: 8px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.7rem; font-weight: 600; margin-bottom: 3px;">Prize Amount (ETB)</div>
                <div style="color: white; font-size: 1rem; font-weight: 700; text-shadow: 0 2px 4px rgba(0,0,0,0.3);">${prizeAmount} ETB</div>
            </div>
            
            <div style="margin-bottom: 8px;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                    <span style="color: ${borderColor}; font-size: 0.6rem; font-weight: 600;">Booked: ${bookedPercent}%</span>
                    <span style="color: #FFD700; font-size: 0.6rem; font-weight: 600;">Target: 100%</span>
                </div>
                <div style="background: rgba(0, 0, 0, 0.3); border-radius: 6px; height: 5px; overflow: hidden;">
                    <div style="background: linear-gradient(90deg, ${borderColor}, #FFD700); width: ${bookedPercent}%; height: 100%; border-radius: 6px;"></div>
                </div>
            </div>
            <div style="background: rgba(0, 0, 0, 0.2); border-radius: 6px; padding: 6px; margin-bottom: 8px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.65rem; font-weight: 600;">Ticket Cost</div>
                <div style="color: white; font-size: 0.85rem; font-weight: 700;">${ticketCost} ETB</div>
            </div>
            <div style="display: flex; gap: 4px;">
                <button onclick="openPrizeTicketPopup('${prizeId}')" style="flex: 1; background: linear-gradient(135deg, ${borderColor}, #FFD700); color: #0B1020; border: none; padding: 5px; border-radius: 5px; font-weight: 700; font-size: 0.65rem; cursor: pointer;">📋 Book Ticket</button>
            </div>
        </div>
    `;
}

// Initialize page
console.log('✅ Lucky page JavaScript initialized');

// Lucky main view slider
let luckyMainSlideIndex = 0;
let luckyMainSliderInterval = null;

function startLuckyMainSlider() {
    const slides = document.querySelectorAll('.lucky-main-slide');
    if (slides.length === 0) return;
    
    // Clear any existing interval
    if (luckyMainSliderInterval) {
        clearInterval(luckyMainSliderInterval);
    }
    
    // Show first slide immediately
    slides.forEach((slide, index) => {
        slide.style.opacity = index === 0 ? '1' : '0';
    });
    luckyMainSlideIndex = 0;
    
    // Start interval
    luckyMainSliderInterval = setInterval(() => {
        slides.forEach(slide => {
            slide.style.opacity = '0';
        });
        
        luckyMainSlideIndex = (luckyMainSlideIndex + 1) % slides.length;
        slides[luckyMainSlideIndex].style.opacity = '1';
    }, 3000);
}

// Start slider when page loads
setTimeout(() => {
    startLuckyMainSlider();
}, 100);

// Prize Lucky specific variables and functions
let selectedPrize = null;
let selectedPrizeTicketNumber = null;
let bookedPrizeTickets = [];
let takenPrizeTickets = []; // Taken tickets from database

// Prize slider
let prizeSlideIndex = 0;

function startPrizeSlider() {
    const slides = document.querySelectorAll('.prize-slide');
    if (slides.length === 0) return;
    
    slides.forEach((slide, index) => {
        slide.style.display = index === prizeSlideIndex ? 'block' : 'none';
    });
    
    prizeSlideIndex = (prizeSlideIndex + 1) % slides.length;
    setTimeout(startPrizeSlider, 3000);
}

// Format prize ticket number to 14 digits
function formatPrizeTicketNumber(num) {
    return String(num).padStart(14, '0');
}

window.openPrizeTicketPopup = function(prizeId) {
    selectedPrize = prizeId;
    const popup = document.getElementById('prizeTicketPopup');
    if (popup) {
        popup.style.display = 'flex';

        // Find prize details to get the database ID
        const prize = prizeLuckyItems.find(item => item.id == prizeId || item.name === prizeId);

        // Show which prize is being booked
        const nameEl = document.getElementById('prizeTicketPopupItemName');
        if (nameEl) {
            nameEl.textContent = prize
                ? `${prize.name} · ${prize.entry_fee || 0} ETB per ticket`
                : 'Loading...';
        }

        // Reset the list while taken tickets load
        const listEl = document.getElementById('prizeTicketListContainer');
        if (listEl) listEl.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 20px; color: #FF1493;">⏳ Loading tickets...</div>';

        if (prize && prize.id) {
            // Load booked tickets from database
            console.log('📥 Loading booked prize tickets for prize ID:', prize.id);
            fetch(`/api/lucky/booked-tickets/prize/${prize.id}`)
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        // API returns ticket numbers as strings - normalise to numbers for comparison
                        takenPrizeTickets = (data.data || []).map(t => parseInt(t, 10)).filter(n => !isNaN(n));
                        console.log('✅ Loaded booked prize tickets:', takenPrizeTickets);
                        generatePrizeTicketList();
                    } else {
                        console.error('Failed to load booked prize tickets:', data.message);
                        takenPrizeTickets = [];
                        generatePrizeTicketList();
                    }
                })
                .catch(error => {
                    console.error('❌ Error loading booked prize tickets:', error);
                    takenPrizeTickets = [];
                    generatePrizeTicketList();
                });
        } else {
            takenPrizeTickets = [];
            generatePrizeTicketList();
        }
    }
};

window.closePrizeTicketPopup = function() {
    const popup = document.getElementById('prizeTicketPopup');
    if (popup) {
        popup.style.display = 'none';
    }
};

window.openPrizeBookedTicketsPopup = function() {
    const popup = document.getElementById('prizeBookedTicketsPopup');
    if (popup) {
        popup.style.display = 'flex';
        displayPrizeBookedTickets();
    }
};

window.closePrizeBookedTicketsPopup = function() {
    const popup = document.getElementById('prizeBookedTicketsPopup');
    if (popup) {
        popup.style.display = 'none';
    }
};

function generatePrizeTicketList() {
    const container = document.getElementById('prizeTicketListContainer');
    if (!container) return;
    
    let ticketsHTML = '';
    const startNum = 10000000000001;
    // Generate initial 400 tickets
    for (let i = 0; i < 400; i++) {
        const ticketNum = startNum + i;
        // Convert takenPrizeTickets to numbers for comparison
        const takenNumbers = takenPrizeTickets.map(t => typeof t === 'string' ? parseInt(t) : t);
        if (!takenNumbers.includes(ticketNum)) {
            ticketsHTML += `
                <button onclick="selectAndBookPrizeTicket(${ticketNum})" class="prize-ticket-number-btn" data-ticket="${ticketNum}" style="background: rgba(255, 20, 147, 0.2); color: white; border: 2px solid #FF1493; padding: 5px 3px; border-radius: 4px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.65rem; font-family: 'Times New Roman', Times, serif; line-height: 1;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">${formatPrizeTicketNumber(ticketNum)}</button>
            `;
        }
    }
    container.innerHTML = ticketsHTML;
    
    // Reset infinite-scroll state for this open
    container.dataset.prizeMax = '400';
    
    // Bind the infinite-scroll handler only once per container element,
    // otherwise reopening the popup stacks duplicate listeners.
    if (!container.dataset.scrollBound) {
        container.dataset.scrollBound = '1';
        container.addEventListener('scroll', function() {
            if (container.scrollTop + container.clientHeight < container.scrollHeight - 100) return;
            
            const currentMax = parseInt(container.dataset.prizeMax, 10) || 400;
            const takenNumbers = takenPrizeTickets.map(t => typeof t === 'string' ? parseInt(t, 10) : t);
            
            let moreTicketsHTML = '';
            for (let i = 0; i < 200; i++) {
                const ticketNum = startNum + currentMax + i;
                if (!takenNumbers.includes(ticketNum)) {
                    moreTicketsHTML += `
                        <button onclick="selectAndBookPrizeTicket(${ticketNum})" class="prize-ticket-number-btn" data-ticket="${ticketNum}" style="background: rgba(255, 20, 147, 0.2); color: white; border: 2px solid #FF1493; padding: 5px 3px; border-radius: 4px; font-weight: 700; cursor: pointer; transition: all 0.3s ease; font-size: 0.65rem; font-family: 'Times New Roman', Times, serif; line-height: 1;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">${formatPrizeTicketNumber(ticketNum)}</button>
                    `;
                }
            }
            
            // Append via insertAdjacentHTML so existing nodes are not re-parsed
            container.insertAdjacentHTML('beforeend', moreTicketsHTML);
            container.dataset.prizeMax = String(currentMax + 200);
        });
    }
}

function displayPrizeBookedTickets() {
    const container = document.getElementById('prizeBookedTicketsContainer');
    if (!container) return;
    
    // Last Campaign - Winning Number Result
    const lastCampaign = {
        prize: 'Common Prize 5M',
        winningNumber: '10000000000456',
        drawDate: 'Jan 10, 2026',
        totalTickets: 5000,
        soldTickets: 5000
    };
    
    let campaignHTML = `
        <div style="margin-bottom: 15px; padding: 12px; background: linear-gradient(135deg, rgba(255, 215, 0, 0.2), rgba(255, 20, 147, 0.15)); border: 2px solid #FFD700; border-radius: 8px;">
            <h3 style="color: #FFD700; font-size: 1rem; font-weight: 700; margin-bottom: 8px; text-align: center;">🏆 Last Campaign - Winning Result</h3>
            <div style="background: rgba(0, 0, 0, 0.3); border-radius: 6px; padding: 10px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.75rem; font-weight: 600; margin-bottom: 5px;">${lastCampaign.prize}</div>
                <div style="background: linear-gradient(135deg, #28a745, #20c997); color: white; padding: 8px 15px; border-radius: 8px; margin: 8px auto; max-width: 250px;">
                    <div style="font-size: 0.6rem; font-weight: 600; margin-bottom: 3px;">WINNING NUMBER</div>
                    <div style="font-size: 1rem; font-weight: 700; font-family: 'Times New Roman', Times, serif; letter-spacing: 1px;">${lastCampaign.winningNumber}</div>
                </div>
                <div style="display: flex; justify-content: space-around; margin-top: 8px;">
                    <div>
                        <div style="color: #FF1493; font-size: 0.6rem; font-weight: 600;">Draw Date</div>
                        <div style="color: white; font-size: 0.7rem;">${lastCampaign.drawDate}</div>
                    </div>
                    <div>
                        <div style="color: #FF1493; font-size: 0.6rem; font-weight: 600;">Tickets Sold</div>
                        <div style="color: white; font-size: 0.7rem;">${lastCampaign.soldTickets}/${lastCampaign.totalTickets}</div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    // Last History Section - Recent draws
    const lastHistory = [
        { prize: 'Fast Prize 50K', status: 'win', winningTicket: '10000000000123', date: 'Jan 10, 2026' },
        { prize: 'Common Prize 1M', status: 'lose', winningTicket: '10000000000456', date: 'Jan 9, 2026' },
        { prize: 'Fast Prize 100K', status: 'open', winningTicket: 'TBA', date: 'Pending' },
        { prize: 'Common Prize 5M', status: 'win', winningTicket: '10000000000789', date: 'Jan 8, 2026' }
    ];
    
    let historyHTML = '<div style="margin-bottom: 15px; padding: 10px; background: rgba(0, 0, 0, 0.3); border-radius: 8px;"><h3 style="color: #FFD700; font-size: 0.9rem; font-weight: 700; margin-bottom: 8px;">📊 Last History</h3><div style="display: flex; gap: 8px; overflow-x: auto; padding-bottom: 5px;">';
    
    lastHistory.forEach(item => {
        let statusBadge = '';
        let statusColor = '';
        if (item.status === 'win') {
            statusBadge = '🏆 WIN';
            statusColor = '#28a745';
        } else if (item.status === 'lose') {
            statusBadge = '❌ LOSE';
            statusColor = '#dc3545';
        } else {
            statusBadge = '⏳ OPEN';
            statusColor = '#ffc107';
        }
        
        historyHTML += `
            <div style="min-width: 150px; background: rgba(255, 20, 147, 0.15); border: 2px solid #FF1493; border-radius: 6px; padding: 8px; text-align: center;">
                <div style="background: ${statusColor}; color: white; font-weight: 700; font-size: 0.55rem; padding: 2px 4px; border-radius: 3px; margin-bottom: 4px;">${statusBadge}</div>
                <div style="color: #FFD700; font-size: 0.65rem; font-weight: 600; margin-bottom: 3px;">${item.prize}</div>
                <div style="color: white; font-size: 0.55rem; font-family: 'Times New Roman', Times, serif; margin-bottom: 3px;">🎫 ${item.winningTicket}</div>
                <div style="color: #e0e0e0; font-size: 0.5rem;">${item.date}</div>
            </div>
        `;
    });
    
    historyHTML += '</div></div>';
    
    if (bookedPrizeTickets.length === 0) {
        container.innerHTML = campaignHTML + historyHTML + '<div style="text-align: center; padding: 40px; color: #888;"><div style="font-size: 3rem; margin-bottom: 10px;">🎫</div><p>No booked tickets yet</p></div>';
    } else {
        let ticketsHTML = '<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px;">';
        bookedPrizeTickets.forEach(ticket => {
            // Determine status (randomly for demo - in real app this would come from server)
            const statusOptions = ['pending', 'win', 'lose'];
            const status = ticket.status || statusOptions[Math.floor(Math.random() * statusOptions.length)];
            
            let statusBadge = '';
            let statusColor = '';
            if (status === 'win') {
                statusBadge = '🏆 WIN';
                statusColor = '#28a745';
            } else if (status === 'lose') {
                statusBadge = '❌ LOSE';
                statusColor = '#dc3545';
            } else {
                statusBadge = '⏳ PENDING';
                statusColor = '#ffc107';
            }
            
            // Calculate draw date based on target (when 100% full)
            const drawDateText = ticket.targetFull ? ticket.drawDate : 'When 100% Full';
            
            ticketsHTML += `
                <div style="background: rgba(255, 20, 147, 0.2); border: 2px solid #FF1493; border-radius: 8px; padding: 10px; text-align: center;">
                    <div style="background: ${statusColor}; color: white; font-weight: 700; font-size: 0.6rem; padding: 3px 6px; border-radius: 4px; margin-bottom: 6px;">${statusBadge}</div>
                    <div style="color: #FFD700; font-weight: 700; font-size: 0.75rem; font-family: 'Times New Roman', Times, serif; margin-bottom: 5px;">${formatPrizeTicketNumber(ticket.ticketNum)}</div>
                    <div style="color: #e0e0e0; font-size: 0.65rem; margin-bottom: 6px; font-weight: 600;">${ticket.prize}</div>
                    <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 4px; margin-bottom: 4px;">
                        <div style="color: #FF1493; font-size: 0.55rem; font-weight: 600;">Registered</div>
                        <div style="color: white; font-size: 0.6rem;">${ticket.date}</div>
                    </div>
                    <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 4px;">
                        <div style="color: #FF1493; font-size: 0.55rem; font-weight: 600;">Draw Date</div>
                        <div style="color: white; font-size: 0.6rem;">${drawDateText}</div>
                    </div>
                </div>
            `;
        });
        ticketsHTML += '</div>';
        container.innerHTML = campaignHTML + historyHTML + ticketsHTML;
    }
}

window.selectAndBookPrizeTicket = async function(ticketNum) {
    if (!selectedPrize) {
        showNotification('⚠️ Prize not selected!', 'error');
        return;
    }
    
    console.log('🔍 Looking for prize with ID:', selectedPrize);
    console.log('📋 Available prizes:', prizeLuckyItems);
    
    // Find prize details from prizeLuckyItems
    // selectedPrize is the ID (number or string)
    const prize = prizeLuckyItems.find(item => item.id == selectedPrize);
    
    if (!prize) {
        console.error('❌ Prize not found! selectedPrize:', selectedPrize, 'prizeLuckyItems:', prizeLuckyItems);
        showNotification('⚠️ Prize not found! Please refresh the page and try again.', 'error');
        return;
    }
    console.log('✅ Found prize:', prize);
    
    // Ask for name and phone in a proper popup instead of a browser prompt
    const details = await requestBookingDetails(
        ticketNum, formatPrizeTicketNumber(ticketNum), prize.name, 'prize', prize.id, '#FF1493'
    );
    if (!details) {
        console.log('🚫 Booking cancelled by user');
        return;
    }
    
    // Prepare booking data
    const bookingData = {
        user_id: details.userId,
        user_name: details.name,
        phone_number: details.phone,
        item_type: 'prize',
        item_id: prize.id,
        ticket_number: ticketNum.toString(),
        entry_fee: prize.entry_fee || prize.entryFee || 0
    };
    
    console.log('📤 Booking prize ticket:', bookingData);
    
    // Save to database
    fetch('/api/lucky/book-ticket', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(getLuckyAuthHeaders() || {})
        },
        body: JSON.stringify(bookingData)
    })
    .then(response => response.json())
    .then(data => {
        console.log('Prize booking response:', data);
        if (data.success) {
            // Add to local arrays for immediate UI update
            bookedPrizeTickets.push({
                ticketNum: ticketNum,
                prize: selectedPrize,
                date: new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
                drawDate: 'When 100% Full',
                targetFull: false,
                status: 'pending'
            });
            takenPrizeTickets.push(ticketNum);
            
            // Surface the real charged price and remaining balance from the server
            const chargedPrize = (typeof data.entry_fee === 'number') ? data.entry_fee : bookingData.entry_fee;
            const prizeBalanceNote = (typeof data.new_balance === 'number')
                ? ` &bull; Balance: ${formatEtbNumber(data.new_balance)} ETB`
                : '';
            showNotification(`🎉 Booked! Ticket: ${formatPrizeTicketNumber(ticketNum)} for ${prize.name} &bull; Paid ${formatEtbNumber(chargedPrize)} ETB${prizeBalanceNote}`, 'success');
            
            // Close popup
            window.closePrizeTicketPopup();
             
            // Refresh to update booked count (stays on current view)
            refreshAfterBooking('prize');
            
            selectedPrizeTicketNumber = null;
            selectedPrize = null;
        } else {
            showNotification(`❌ Booking failed: ${data.message}`, 'error');
        }
    })
    .catch(error => {
        console.error('❌ Prize booking error:', error);
        showNotification('❌ Failed to book prize ticket. Please try again.', 'error');
    });
};


// Helper function to get category icon for display
function getCategoryIconForDisplay(category) {
    const icons = {
        'electronics': '📱',
        'vehicles': '🚗',
        'home': '🏠',
        'luxury': '💎'
    };
    return icons[category] || '🎁';
}

// Generate featured slides from equipment data
function generateFeaturedSlides(equipmentData) {
    if (!equipmentData || equipmentData.length === 0) {
        return '<div style="display: flex; align-items: center; justify-content: center; height: 100%; color: #888;">No equipment available</div>';
    }
    
    // Take first 5 items for featured slides
    const featured = equipmentData.slice(0, 5);
    
    let slidesHTML = '';
    featured.forEach(item => {
        const progress = item.max_target > 0 ? Math.round((item.current_participants / item.max_target) * 100) : 0;
        const icon = getCategoryIconForDisplay(item.category);
        
        slidesHTML += `
            <div class="equipment-slide" style="display: none; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 20px; text-align: center;">
                <div style="font-size: 4rem; margin-bottom: 15px;">${icon}</div>
                <h3 style="color: #FFD700; font-size: 1.2rem; font-weight: 700; margin-bottom: 8px;">${item.name}</h3>
                <p style="color: #e0e0e0; font-size: 0.85rem; margin-bottom: 12px;">${item.description || 'Win this amazing prize!'}</p>
                <div style="background: rgba(255, 140, 0, 0.3); padding: 8px 15px; border-radius: 20px;">
                    <span style="color: #FFD700; font-weight: 700;">${progress}% Booked</span>
                </div>
            </div>
        `;
    });
    
    return slidesHTML;
}

// Auto-refresh equipment data every 30 seconds
setInterval(() => {
    const currentSection = document.getElementById('luckyGameContent');
    if (currentSection && currentSection.style.display !== 'none') {
        // Check if we're on equipment lucky page
        const equipmentTab = document.querySelector('.equipment-lucky-content');
        if (equipmentTab) {
            console.log('🔄 Auto-refreshing equipment data...');
            loadEquipmentLuckyPage();
        }
    }
}, 30000);

console.log('✅ Lucky equipment database integration loaded');

// Helper function to get type icon for display
function getTypeIconForDisplay(type) {
    const icons = {
        'cash': 'ETB',
        'cards': '🎫',
        'gaming': '🎮',
        'special': '🌟'
    };
    return icons[type] || '🎁';
}

// Create small prize card HTML with image support
function createSmallPrizeCard(icon, title, subtitle, bookedPercent, prizeId, ticketCost, type, prizeValue, imageUrl = '') {
    // Ensure values are defined
    const safeTicketCost = ticketCost !== undefined && ticketCost !== null ? ticketCost : 0;
    const safeBookedPercent = bookedPercent !== undefined && bookedPercent !== null ? bookedPercent : 0;
    const safePrizeValue = prizeValue !== undefined && prizeValue !== null ? prizeValue : 0;
    const safeType = type || 'cash';
    
    const borderColor = safeType === 'cash' ? '#FF1493' : '#9370DB';
    const bgColor = safeType === 'cash' ? 'rgba(255, 20, 147, 0.15)' : 'rgba(147, 112, 219, 0.15)';
    
    // Use uploaded image if available, otherwise use icon
    let imageHTML;
    if (imageUrl && imageUrl.length > 50 && (imageUrl.startsWith('data:image') || imageUrl.startsWith('http'))) {
        imageHTML = `
            <img src="${imageUrl}" alt="${title}" style="width: 90px; height: 90px; border-radius: 8px; object-fit: cover; border: 2px solid rgba(255, 20, 147, 0.3); transition: all 0.3s ease; background: rgba(255, 20, 147, 0.1);" 
                 onmouseover="this.style.borderColor='#FF1493'; this.style.transform='scale(1.05)'" 
                 onmouseout="this.style.borderColor='rgba(255, 20, 147, 0.3)'; this.style.transform='scale(1)'"
                 onerror="this.style.display='none'; this.nextElementSibling.style.display='flex'">
            <div style="display: none; width: 90px; height: 90px; border-radius: 8px; border: 2px solid rgba(255, 20, 147, 0.3); background: linear-gradient(135deg, rgba(255, 20, 147, 0.2), rgba(199, 21, 133, 0.1)); align-items: center; justify-content: center; font-size: 36px;">${icon}</div>
        `;
    } else {
        imageHTML = `
            <div style="width: 90px; height: 90px; border-radius: 8px; border: 2px solid rgba(255, 20, 147, 0.3); background: linear-gradient(135deg, rgba(255, 20, 147, 0.2), rgba(199, 21, 133, 0.1)); display: flex; align-items: center; justify-content: center; font-size: 36px;">${icon}</div>
        `;
    }
    
    return `
        <div class="prize-card" style="background: linear-gradient(135deg, ${bgColor}, rgba(199, 21, 133, 0.1)); border: 2px solid ${borderColor}; border-radius: 6px; padding: 6px; transition: all 0.3s ease;" onmouseover="this.style.transform='translateY(-2px)'; this.style.borderColor='#FF1493'" onmouseout="this.style.transform='translateY(0)'; this.style.borderColor='${borderColor}'">
            <div style="margin-bottom: 4px;">
                <h3 style="color: #FFD700; font-size: 0.7rem; font-weight: 700; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${title}</h3>
                <p style="color: #e0e0e0; font-size: 0.55rem; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${subtitle}</p>
            </div>
            
            <!-- Image -->
            <div style="display: flex; justify-content: center; margin-bottom: 6px;">
                ${imageHTML}
            </div>
            
            <div style="margin-bottom: 4px;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                    <span style="color: #FF1493; font-size: 0.5rem; font-weight: 600;">Booked: ${safeBookedPercent}%</span>
                    <span style="color: #FFD700; font-size: 0.5rem; font-weight: 600;">Target: 100%</span>
                </div>
                <div style="background: rgba(0, 0, 0, 0.3); border-radius: 4px; height: 4px; overflow: hidden;">
                    <div style="background: linear-gradient(90deg, #FF1493, #FF69B4); width: ${safeBookedPercent}%; height: 100%; border-radius: 4px;"></div>
                </div>
            </div>
            <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 3px; margin-bottom: 4px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.55rem; font-weight: 600;">Prize Value</div>
                <div style="color: white; font-size: 0.7rem; font-weight: 700;">${parseInt(safePrizeValue).toLocaleString()} ETB</div>
            </div>
            <div style="background: rgba(0, 0, 0, 0.2); border-radius: 4px; padding: 3px; margin-bottom: 4px; text-align: center;">
                <div style="color: #FFD700; font-size: 0.55rem; font-weight: 600;">Ticket Cost</div>
                <div style="color: white; font-size: 0.7rem; font-weight: 700;">${safeTicketCost} ETB</div>
            </div>
            <div style="display: flex; gap: 4px;">
                <button onclick="openPrizeTicketPopup('${prizeId}')" style="flex: 1; background: linear-gradient(135deg, #FF1493, #FF69B4); color: white; border: none; padding: 4px; border-radius: 4px; font-weight: 700; font-size: 0.55rem; cursor: pointer;">📋 Book</button>
            </div>
        </div>
    `;
}

// Generate featured slides for prizes
function generatePrizeFeaturedSlides(prizeData) {
    if (!prizeData || prizeData.length === 0) {
        return '<div style="display: flex; align-items: center; justify-content: center; height: 100%; color: #888;">No prizes available</div>';
    }
    
    // Take first 3 items for featured slider
    const featured = prizeData.slice(0, 3);
    let slidesHTML = '';
    
    featured.forEach(item => {
        const progress = item.max_target > 0 ? Math.round((item.current_participants / item.max_target) * 100) : 0;
        const icon = getTypeIconForDisplay(item.type);
        
        slidesHTML += `
            <div class="prize-slide" style="display: none; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 20px; text-align: center;">
                <div style="font-size: 4rem; margin-bottom: 15px;">${icon}</div>
                <h3 style="color: #FFD700; font-size: 1.2rem; font-weight: 700; margin-bottom: 8px;">${item.name}</h3>
                <p style="color: #e0e0e0; font-size: 0.85rem; margin-bottom: 12px;">${item.description || 'Win this amazing prize!'}</p>
                <div style="background: rgba(255, 20, 147, 0.3); padding: 8px 15px; border-radius: 20px;">
                    <span style="color: #FFD700; font-weight: 700;">${progress}% Booked</span>
                </div>
            </div>
        `;
    });
    
    return slidesHTML;
}

console.log('✅ Lucky page helper functions loaded');


// ==================== TV SCREEN - DRAWING ANIMATION LOOP ====================

let tvScreenInterval = null;
let drawingAnimationInterval = null;
let currentWinnerIndex = 0;
let recentWinnersList = [];
let isShowingDrawing = false;
let drawingTickets = [];
let currentTicketIndex = 0;
let currentLuckyTVStatusKey = '';

function setLuckyTVBadge(label, mode) {
    const badge = document.getElementById('luckyTVLiveLabel');
    const text = document.getElementById('luckyTVLiveText');
    if (text) text.textContent = label;
    if (!badge) return;
    badge.classList.toggle('is-countdown', mode === 'countdown');
    badge.classList.toggle('is-live', mode === 'live');
    badge.style.background = mode === 'live'
        ? 'rgba(255, 0, 0, 0.9)'
        : mode === 'countdown'
            ? 'rgba(255, 140, 0, 0.9)'
            : 'rgba(0, 128, 72, 0.9)';
}

function updateLuckyTVStatus(status) {
    const tvElement = document.getElementById('luckyTVScreen');
    const tvContent = document.getElementById('tvScreenContent');
    if (!tvElement || !tvContent) return;

    const activeDraw = status && status.activeDraw;
    if (activeDraw && (activeDraw.phase === 'countdown' || activeDraw.phase === 'ready')) {
        const key = `${activeDraw.item_type}:${activeDraw.item_id}:countdown`;
        if (currentLuckyTVStatusKey !== key) {
            if (drawingAnimationInterval) clearInterval(drawingAnimationInterval);
            drawingAnimationInterval = null;
            currentLuckyTVStatusKey = key;
            tvElement.classList.add('lucky-tv-countdown-glow');
            tvElement.classList.remove('lucky-tv-live-glow');
            tvContent.innerHTML = `
                <div class="lucky-tv-countdown-content">
                    <strong>CARD COMPLETE</strong>
                    <span class="lucky-tv-item-name">${escapeHtmlText(activeDraw.item_name || 'Lucky game')}</span>
                    <span>PLEASE WAIT TO DRAW LUCKY</span>
                    <b id="luckyTVCountdownNumber"></b>
                    <small id="luckyTVCountdownMessage">The Root draw will be enabled when the countdown ends.</small>
                </div>
            `;
        }

        const seconds = activeDraw.phase === 'ready'
            ? 0
            : Math.max(0, Math.ceil((Number(activeDraw.countdown_ends_at) - Date.now()) / 1000));
        const countdown = document.getElementById('luckyTVCountdownNumber');
        const message = document.getElementById('luckyTVCountdownMessage');
        if (countdown) countdown.textContent = seconds > 0 ? `${seconds}` : 'READY';
        if (message) {
            message.textContent = seconds > 0
                ? 'Draw starts when the countdown ends.'
                : 'Countdown complete — waiting for the Root draw.';
        }
        setLuckyTVBadge(seconds > 0 ? `DRAW IN ${seconds}s` : 'READY TO DRAW', 'countdown');
        return;
    }

    if (activeDraw && activeDraw.phase === 'drawing') {
        const key = `${activeDraw.item_type}:${activeDraw.item_id}:drawing`;
        tvElement.classList.remove('lucky-tv-countdown-glow');
        tvElement.classList.add('lucky-tv-live-glow');
        setLuckyTVBadge('LIVE DRAWING', 'live');
        if (currentLuckyTVStatusKey !== key) {
            if (drawingAnimationInterval) clearInterval(drawingAnimationInterval);
            drawingAnimationInterval = null;
            currentLuckyTVStatusKey = key;
            isShowingDrawing = true;
            tvContent.innerHTML = `
                <div class="lucky-tv-live-content">
                    <strong><span class="lucky-broadcast-dot" aria-hidden="true"></span> LIVE DRAWING</strong>
                    <span class="lucky-tv-item-name">${escapeHtmlText(activeDraw.item_name || 'Lucky game')}</span>
                    <b id="luckyLiveTicket">••••••••</b>
                    <small>Root draw in progress — winner will appear here after confirmation.</small>
                </div>
            `;
            fetch(`/api/lucky/booked-tickets/${activeDraw.item_type}/${activeDraw.item_id}`)
                .then(response => response.json())
                .then(data => {
                    if (currentLuckyTVStatusKey !== key || !data.success || !Array.isArray(data.data)) return;
                    drawingTickets = data.data;
                    if (!drawingTickets.length) return;
                    currentTicketIndex = 0;
                    const ticket = document.getElementById('luckyLiveTicket');
                    if (ticket) ticket.textContent = formatTicketNumberTV(drawingTickets[0]);
                    drawingAnimationInterval = setInterval(() => {
                        if (currentLuckyTVStatusKey !== key || !drawingTickets.length) return;
                        currentTicketIndex = (currentTicketIndex + 1) % drawingTickets.length;
                        const liveTicket = document.getElementById('luckyLiveTicket');
                        if (liveTicket) liveTicket.textContent = formatTicketNumberTV(drawingTickets[currentTicketIndex]);
                    }, 320);
                })
                .catch(error => console.error('Could not load live Lucky draw tickets:', error));
        }
        return;
    }

    tvElement.classList.remove('lucky-tv-countdown-glow', 'lucky-tv-live-glow');
    isShowingDrawing = false;
    const winner = status && status.latestResult || recentWinnersList[0];
    if (winner) {
        const key = `winner:${winner.completed_at || winner.win_date || winner.id || winner.ticket_number}`;
        setLuckyTVBadge('LATEST DRAW', 'latest');
        if (currentLuckyTVStatusKey !== key) {
            if (drawingAnimationInterval) clearInterval(drawingAnimationInterval);
            drawingAnimationInterval = null;
            currentLuckyTVStatusKey = key;
            showWinnerResult(winner);
        }
        return;
    }

    setLuckyTVBadge('LIVE', 'latest');
    if (currentLuckyTVStatusKey !== 'empty') {
        if (drawingAnimationInterval) clearInterval(drawingAnimationInterval);
        drawingAnimationInterval = null;
        currentLuckyTVStatusKey = 'empty';
        showNoWinnersYet();
    }
}

// Start TV Screen display with continuous drawing loop
function startTVScreen() {
    console.log('📺 Starting Lucky TV status display...');
    
    const tvElement = document.getElementById('luckyTVScreen');
    const tvContent = document.getElementById('tvScreenContent');
    
    if (!tvElement) {
        console.error('❌ luckyTVScreen element not found!');
        return;
    }
    
    if (!tvContent) {
        console.error('❌ tvScreenContent element not found!');
        return;
    }
    
    console.log('✅ TV Screen elements found, loading current draw state...');
    if (window.luckyDrawStatus) updateLuckyTVStatus(window.luckyDrawStatus);

    fetch('/api/lucky/draw-status', { cache: 'no-store' })
        .then(response => response.json())
        .then(data => {
            if (!data.success) throw new Error(data.message || 'Could not load Lucky draw state');
            window.luckyDrawStatus = data.data;
            updateLuckyTVStatus(data.data);
            if (data.data.activeDraw || data.data.latestResult) return null;
            return fetch('/api/lucky/recent-winners')
                .then(response => response.json())
                .then(winners => {
                    if (winners.success && Array.isArray(winners.data)) {
                        recentWinnersList = winners.data;
                        updateLuckyTVStatus(data.data);
                    }
                });
        })
        .catch(error => {
            console.error('❌ Error loading Lucky TV status:', error);
            showNoWinnersYet();
        });
}

// Keep the most recent confirmed winner on the Lucky TV until a new draw starts.
function startDrawingLoop() {
    if (recentWinnersList.length) showWinnerResult(recentWinnersList[0]);
    else showNoWinnersYet();
}

// Show drawing animation (scrolling tickets)
function showDrawingAnimation() {
    if (currentWinnerIndex >= recentWinnersList.length) {
        currentWinnerIndex = 0;
    }
    
    const winner = recentWinnersList[currentWinnerIndex];
    const tvContent = document.getElementById('tvScreenContent');
    if (!tvContent) return;
    
    isShowingDrawing = true;
    
    console.log('🎰 Starting drawing animation for winner:', winner);
    
    // Load all booked tickets for this item to show scrolling
    fetch(`/api/lucky/booked-tickets/${winner.item_type}/${winner.item_id}`)
        .then(response => response.json())
        .then(data => {
            if (data.success && data.data) {
                drawingTickets = data.data;
                
                // Start scrolling animation with visible rotating numbers
                tvContent.innerHTML = `
                    <div style="text-align: center; padding: 15px;">
                        <div style="font-size: 0.85rem; color: #FFD700; font-weight: 700; margin-bottom: 10px; animation: pulse 1s infinite;">🎰 DRAWING...</div>
                        <div style="background: linear-gradient(135deg, rgba(255,20,147,0.3), rgba(255,140,0,0.3)); border: 3px solid #FFD700; border-radius: 12px; padding: 20px; margin-bottom: 10px; box-shadow: 0 0 20px rgba(255,215,0,0.5);">
                            <div id="scrollingTicket" style="font-size: 2.5rem; font-weight: 900; color: #FFD700; font-family: monospace; letter-spacing: 4px; text-shadow: 0 0 10px rgba(255,215,0,0.8), 0 0 20px rgba(255,215,0,0.5); transition: all 0.1s ease;">
                                ${formatTicketNumberTV(drawingTickets[0])}
                            </div>
                        </div>
                        <div style="font-size: 0.8rem; color: #FF1493; font-weight: 600;">${escapeHtmlText(winner.item_name || 'Lucky Game')}</div>
                        <div style="display: inline-block; margin-top: 8px; padding: 5px 11px; background: rgba(33, 150, 243, 0.15); border: 1px solid rgba(33, 150, 243, 0.5); border-radius: 14px;">
                            <div style="color: rgba(255,255,255,0.6); font-size: 0.6rem; text-transform: uppercase; letter-spacing: 0.5px;">Draw Date &amp; Time</div>
                            <div style="color: #2196F3; font-size: 0.78rem; font-weight: 700; margin-top: 1px;">${formatDrawDateTime(winner.entry_date)}</div>
                        </div>
                    </div>
                `;
                
                // Scroll through tickets with visible cycling animation
                currentTicketIndex = 0;
                let scrollCount = 0;
                
                if (drawingAnimationInterval) clearInterval(drawingAnimationInterval);
                
                drawingAnimationInterval = setInterval(() => {
                    const scrollingTicket = document.getElementById('scrollingTicket');
                    if (scrollingTicket && drawingTickets.length > 0) {
                        // Cycle through tickets
                        currentTicketIndex = (currentTicketIndex + 1) % drawingTickets.length;
                        
                        // Animate the number change with visible rotation effect
                        scrollingTicket.style.opacity = '0.3';
                        scrollingTicket.style.transform = 'scale(0.8) rotateX(90deg)';
                        
                        setTimeout(() => {
                            if (scrollingTicket) {
                                scrollingTicket.textContent = formatTicketNumberTV(drawingTickets[currentTicketIndex]);
                                scrollingTicket.style.opacity = '1';
                                scrollingTicket.style.transform = 'scale(1.1) rotateX(0deg)';
                                
                                setTimeout(() => {
                                    if (scrollingTicket) {
                                        scrollingTicket.style.transform = 'scale(1) rotateX(0deg)';
                                    }
                                }, 50);
                            }
                        }, 50);
                    }
                    
                    scrollCount++;
                    
                    // Auto-stop after 6 seconds (100ms * 60 = 6 seconds)
                    if (scrollCount >= 60) {
                        clearInterval(drawingAnimationInterval);
                        // Show the winning ticket (use the actual winner's ticket)
                        const scrollingTicket = document.getElementById('scrollingTicket');
                        if (scrollingTicket) {
                            scrollingTicket.textContent = formatTicketNumberTV(parseInt(winner.ticket_number));
                            scrollingTicket.style.transform = 'scale(1.2)';
                            scrollingTicket.style.color = '#00FF00';
                        }
                        setTimeout(() => {
                            showWinnerResult(winner);
                        }, 1000);
                    }
                }, 100); // 100ms per ticket = visible cycling
            }
        })
        .catch(error => {
            console.error('Error loading tickets:', error);
            showWinnerResult(winner);
        });
}

// Show winner result after drawing
function showWinnerResult(winner) {
    const tvContent = document.getElementById('tvScreenContent');
    if (!tvContent) {
        console.error('❌ tvScreenContent element not found!');
        return;
    }
    
    console.log('🏆 Showing winner:', winner);
    
    const icon = winner.item_type === 'equipment' ? '⚙️' : '🎁';
    const prizeValue = formatEtbNumber(winner.item_value || 0);
    const winnerName = winner.user_name || winner.winner_name || 'Lucky Winner';
    const payoutInfo = winner.item_type === 'prize'
        ? (winner.wallet_credited
            ? `Wallet payout: ${formatEtbNumber(winner.payout_amount || 0)} ETB`
            : 'Wallet payout pending')
        : 'Physical equipment prize';
    const drawDate = winner.win_date || winner.entry_date ||
        (Number(winner.completed_at) ? new Date(Number(winner.completed_at)) : null);
    
    tvContent.innerHTML = `
        <div style="text-align: center; padding: 10px; animation: tvSlideIn 0.5s ease-out;">
            <div style="font-size: 2rem; margin-bottom: 8px; animation: bounce 1s infinite;">${icon}</div>
            <h3 style="color: #FFD700; font-size: 1rem; font-weight: 700; margin-bottom: 8px; animation: glow 2s ease-in-out infinite;">
                🏆 WINNER!
            </h3>
            <div style="background: linear-gradient(135deg, rgba(255, 215, 0, 0.3), rgba(255, 140, 0, 0.3)); border: 2px solid #FFD700; border-radius: 8px; padding: 10px; margin: 8px 0;">
                <p style="color: white; font-size: 0.9rem; font-weight: 700; margin-bottom: 6px;">${escapeHtmlText(winnerName)}</p>
                <p style="color: #FF1493; font-size: 0.85rem; font-weight: 700; margin-bottom: 6px;">${escapeHtmlText(winner.item_name || 'Prize')}</p>
                <p style="color: #FFD700; font-size: 0.76rem; font-weight: 700; margin-bottom: 6px;">Prize value: ${prizeValue} ETB</p>
                <p style="color: #00E5FF; font-size: 0.7rem; font-weight: 600; margin-bottom: 6px;">${escapeHtmlText(payoutInfo)}</p>
                <div style="background: rgba(0, 0, 0, 0.3); border-radius: 5px; padding: 8px; margin-top: 6px;">
                    <p style="color: #2196F3; font-size: 0.7rem; margin-bottom: 3px;">Ticket Number</p>
                    <p style="color: white; font-size: 1rem; font-weight: 700; font-family: monospace; letter-spacing: 2px;">${formatTicketNumberTV(parseInt(winner.ticket_number))}</p>
                </div>
                <div style="background: rgba(0, 0, 0, 0.3); border-radius: 5px; padding: 8px; margin-top: 6px;">
                    <p style="color: #2196F3; font-size: 0.7rem; margin-bottom: 3px;">Draw Date &amp; Time</p>
                    <p style="color: white; font-size: 0.8rem; font-weight: 700;">${formatDrawDateTime(drawDate)}</p>
                    <p style="color: rgba(255,255,255,0.45); font-size: 0.65rem; margin-top: 2px;">${drawDate ? formatDrawRelative(drawDate) : ''}</p>
                </div>
            </div>
            <p style="color: #FFD700; font-size: 0.75rem; font-weight: 700; margin-top: 6px; animation: pulse 2s infinite;">
                🎊 CONGRATULATIONS! 🎊
            </p>
        </div>
    `;
    
}

// Show message when no winners yet
function showNoWinnersYet() {
    const tvContent = document.getElementById('tvScreenContent');
    if (!tvContent) {
        console.error('❌ tvScreenContent element not found!');
        return;
    }
    
    console.log('ℹ️ No winners yet, showing placeholder');
    
    tvContent.innerHTML = `
        <div style="text-align: center; padding: 15px;">
            <div style="font-size: 3rem; margin-bottom: 10px; animation: pulse 2s infinite;">🎰</div>
            <h3 style="color: #FFD700; font-size: 1.1rem; font-weight: 700; margin-bottom: 10px;">
                First Winner Soon!
            </h3>
            <p style="color: #888; font-size: 0.85rem; margin-bottom: 15px;">
                Be the first to win!
            </p>
            <div style="background: rgba(255, 215, 0, 0.1); border: 2px solid #FFD700; border-radius: 8px; padding: 12px;">
                <p style="color: #FFD700; font-size: 0.85rem; margin-bottom: 8px; font-weight: 600;">📋 How to play:</p>
                <p style="color: white; font-size: 0.8rem; line-height: 1.6;">
                    1. Choose item<br>
                    2. Book ticket<br>
                    3. Wait for draw<br>
                    4. Win prizes!
                </p>
            </div>
        </div>
    `;
}

// Format ticket number for TV display
function formatTicketNumberTV(num) {
    return num.toString().padStart(8, '0');
}

// Get time ago for TV display
function getTimeAgoTV(date) {
    const seconds = Math.floor((new Date() - date) / 1000);
    
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} hours ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;
    return date.toLocaleDateString();
}

// Stop TV Screen
function stopTVScreen() {
    if (tvScreenInterval) {
        clearInterval(tvScreenInterval);
        tvScreenInterval = null;
    }
    if (drawingAnimationInterval) {
        clearInterval(drawingAnimationInterval);
        drawingAnimationInterval = null;
    }
    currentLuckyTVStatusKey = '';
    isShowingDrawing = false;
}

// Auto-start TV Screen and render product cards when Lucky page loads
function initLuckyPage() {
    loadGameRTPSettings();
    console.log('🍀 Initializing lucky product page...');
    
    // Render the product cards
    renderLuckyProductCards();
    
    // Load the "My Booked Tickets" count badge
    refreshMyTicketCount();
    
    // Load the Bag and Drinking Money badge and keep the cached balance fresh
    refreshLuckyAmountBadge();
    fetchLuckyBalance();
    refreshMyLuckyWinAlerts();
    if (!window.luckyWinAlertRefreshTimer) {
        window.luckyWinAlertRefreshTimer = setInterval(refreshMyLuckyWinAlerts, 30000);
    }
    
    // Start the TV screen
    if (document.getElementById('luckyTVScreen')) {
        startTVScreen();
        
        // Keep legacy winners visible when no draw-status record exists yet.
        if (!window.luckyTVRefreshTimer) {
            window.luckyTVRefreshTimer = setInterval(() => {
                fetch('/api/lucky/recent-winners')
                    .then(response => response.json())
                    .then(data => {
                        if (data.success && data.data) {
                            recentWinnersList = data.data;
                            const status = window.luckyDrawStatus || {};
                            if (!status.activeDraw && !status.latestResult) updateLuckyTVStatus(status);
                        }
                    })
                    .catch(error => console.error('Error refreshing winners:', error));
            }, 10000);
        }
    }
    
    // Auto-refresh cards every 500 milliseconds
    if (!window.luckyCardsRefreshTimer) {
        window.luckyCardsRefreshTimer = setInterval(() => {
            refreshMyTicketCount();
            refreshLuckyAmountBadge();
            fetchLuckyBalance();
            if (document.getElementById('luckyGameContent')?.style.display === 'none') {
                if (currentLuckyFilter === 'history' || currentLuckyFilter === 'winning-equipment') {
                    if (Date.now() - lastLuckyHistoryRefreshAt >= 15000) renderLuckyHistory();
                } else {
                    renderLuckyProductCards();
                }
            }
        }, 500);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLuckyPage);
} else {
    initLuckyPage();
}

// Also handle SPA navigation - when the router loads this page dynamically
window.addEventListener('luckyDrawStatus', function(event) {
    updateLuckyTVStatus(event.detail);
});

window.addEventListener('pageLoaded', function(event) {
    if (event.detail && event.detail.page === 'lucky') {
        console.log('🍀 Lucky page loaded via router');
        setTimeout(initLuckyPage, 100);
        return;
    }

    stopTVScreen();
    ['luckyTVRefreshTimer', 'luckyCardsRefreshTimer'].forEach(timerName => {
        if (window[timerName]) {
            clearInterval(window[timerName]);
            window[timerName] = null;
        }
    });
});

window.addEventListener('load', initLuckyPage);

// Auth watcher: reloads the page when the signed-in account changes so the
// previous player's state can't leak through. Pages that use GameSession handle
// this themselves; this block is the fallback for pages that don't.
if (typeof SessionAuth !== 'undefined' && SessionAuth.onChange) {
    SessionAuth.onChange(function (leaving, entering) {
        if (leaving === entering) return;
        window.location.reload();
    });
}
