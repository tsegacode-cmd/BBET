// Support Lucky Page JavaScript
console.log('🍀 Support Lucky page loaded');

function getSupportLuckyHeaders() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    return token ? { Authorization: 'Bearer ' + token } : null;
}

const LUCKY_STEPS = [
    {
        title: 'Log in to your account',
        text: 'Bookings are tied to your account so your balance and winnings stay in one place. Guests can still book, but they cannot claim prizes.'
    },
    {
        title: 'Pick a Lucky game and book a ticket',
        text: 'Choose Equipment or Prize, open a game, and tap any available ticket number. The entry fee is taken from your wallet automatically.'
    },
    {
        title: 'Confirm your name and phone',
        text: 'Your account details are filled in for you. Phone numbers are only ever shown masked - last four digits - in public lists.'
    },
    {
        title: 'Watch the draw on the Winners TV',
        text: 'When the draw runs, the Winners TV cycles through tickets and reveals the winning number along with the draw date and time.'
    },
    {
        title: 'Check your result',
        text: 'Use the Check Ticket button with your ticket number. You will see Won, Lost with the real winning number, or Pending if the draw has not finished.'
    },
    {
        title: 'Claim your prize',
        text: 'From Your Lucky Amount, submit a claim. An admin reviews it, and approved cash prizes are credited straight to your wallet.'
    }
];

const LUCKY_FAQ = [
    {
        q: 'How do I know if my ticket won?',
        a: 'Open Check Ticket and enter your ticket number. A win shows the prize value and a Claim My Prize button. If you lost, we show the actual winning number for that draw so you can confirm the result is real.'
    },
    {
        q: 'Why is the time different from when I booked?',
        a: 'Draw times are stored in UTC on the server and converted to your device timezone when displayed, so the date and time you see are your local time.'
    },
    {
        q: 'Where did my money go when I booked?',
        a: 'The entry fee is deducted from your wallet at the moment of booking and recorded in your transaction history. If you cancel before booking, nothing is charged.'
    },
    {
        q: 'I do not have enough balance to book.',
        a: 'Booking is declined with an "Insufficient balance" message and no money is taken. Top up your wallet first, then try again.'
    },
    {
        q: 'What is the difference between a Pending and Lost ticket?',
        a: 'Pending means the ticket is valid but its draw has not happened yet. Lost means the draw completed and another ticket won that round.'
    },
    {
        q: 'How long does a claim take?',
        a: 'Claims are reviewed by an admin. You can track the status under Your Lucky Amount: Under review, Approved, or Rejected with a reason.'
    },
    {
        q: 'What happens after a claim is approved?',
        a: 'Cash prizes are credited directly to your wallet balance. Equipment prizes are fulfilled manually, and the admin will contact you using the phone number on your booking.'
    },
    {
        q: 'Is my phone number visible to other players?',
        a: 'No. Phone numbers are always masked to the last four digits in tickets, history, and winner lists.'
    },
    {
        q: 'A game disappeared from the page.',
        a: 'An admin can hide a game or set it inactive while it is being prepared. Hidden games stop accepting bookings but existing tickets stay valid.'
    }
];

function renderSupportSteps() {
    const host = document.getElementById('supportSteps');
    if (!host) return;

    host.innerHTML = LUCKY_STEPS.map((step, i) => `
        <div class="support-step">
            <div class="support-step-num">${i + 1}</div>
            <div style="min-width: 0;">
                <p class="support-step-title">${step.title}</p>
                <p class="support-step-text">${step.text}</p>
            </div>
        </div>
    `).join('');
}

function renderSupportFaq() {
    const host = document.getElementById('supportFaq');
    if (!host) return;

    host.innerHTML = LUCKY_FAQ.map((item, i) => `
        <div class="support-faq-item" data-faq-index="${i}">
            <button class="support-faq-q" onclick="toggleSupportFaq(${i})">
                <span>${item.q}</span>
                <span class="support-faq-arrow">▶</span>
            </button>
            <div class="support-faq-a">${item.a}</div>
        </div>
    `).join('');
}

window.toggleSupportFaq = function(index) {
    const item = document.querySelector(`.support-faq-item[data-faq-index="${index}"]`);
    if (item) item.classList.toggle('open');
};

// Reuse the logged-in user helper from the lucky page when it is available
function getSupportUser() {
    try {
        const raw = localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser');
        if (!raw) return null;
        const u = JSON.parse(raw);
        return u && u.id ? { id: u.id, name: u.fullname || u.username || '' } : null;
    } catch (e) {
        return null;
    }
}

function supportStatCard(label, value, accent) {
    return `
        <div style="padding: 12px; background: rgba(0, 0, 0, 0.25); border: 1px solid ${accent}; border-radius: 10px; text-align: center;">
            <div style="color: rgba(255, 255, 255, 0.55); font-size: 0.66rem; text-transform: uppercase; letter-spacing: 0.5px;">${label}</div>
            <div style="color: ${accent}; font-size: 1.05rem; font-weight: 800; margin-top: 3px;">${value}</div>
        </div>`;
}

function formatNumber(n) {
    return (parseFloat(n) || 0).toLocaleString('en-US');
}

async function loadSupportSummary() {
    const host = document.getElementById('supportSummary');
    if (!host) return;

    const user = getSupportUser();
    if (!user) {
        host.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 22px; color: rgba(255,255,255,0.45); font-size: 0.82rem;">🔒 Log in to see your Lucky balance and winnings.</div>';
        return;
    }

    host.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 18px; color: #00FF88; font-size: 0.82rem;">Loading your summary...</div>';

    let balance = 0;
    let total = 0;
    let wins = 0;
    let claims = 0;

    try {
        const headers = getSupportLuckyHeaders();
        if (!headers) throw new Error('Sign in to view your Lucky balance');
        const bRes = await fetch(`/api/lucky/balance/${user.id}`, { headers });
        const bData = await bRes.json();
        if (!bRes.ok || !bData.success) throw new Error(bData.message || 'Could not load Lucky balance');
        balance = bData.data.balance;
    } catch (e) { console.warn('Could not load Lucky balance:', e); }

    try {
        const headers = getSupportLuckyHeaders();
        if (!headers) throw new Error('Sign in to view your Lucky winnings');
        const wRes = await fetch(`/api/lucky/my-winnings/${user.id}`, { headers });
        const wData = await wRes.json();
        if (!wRes.ok || !wData.success) throw new Error(wData.message || 'Could not load Lucky winnings');
        if (wData.data) {
            total = wData.data.total || 0;
            wins = (wData.data.winnings || []).length;
            claims = (wData.data.winnings || []).filter(w => w.claim_status).length;
        }
    } catch (e) { console.warn('Could not load Lucky winnings:', e); }

    host.innerHTML = [
        supportStatCard('Balance', `${formatNumber(balance)} ETB`, '#FFD700'),
        supportStatCard('Total Won', `${formatNumber(total)} ETB`, '#00FF88'),
        supportStatCard('Winning Tickets', wins, '#00E5FF'),
        supportStatCard('Claims Submitted', claims, '#FF1493')
    ].join('');
}

// Copies the logged-in user's booked ticket numbers so they can paste them
// into a support request.
window.copyTicketPrompt = async function() {
    try {
        const headers = getSupportLuckyHeaders();
        if (!headers) throw new Error('Sign in to view your Lucky tickets');
        const res = await fetch('/api/lucky/booked-tickets', { headers });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.message || 'Could not load your tickets');
        const tickets = (data.data || []).map(t => t.ticket_number).filter(Boolean);

        if (!tickets.length) {
            if (typeof showNotification === 'function') {
                showNotification('⚠️ You have no booked tickets yet', 'error');
            }
            return;
        }

        const text = tickets.join('\n');

        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
        } else {
            const area = document.createElement('textarea');
            area.value = text;
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            document.execCommand('copy');
            document.body.removeChild(area);
        }

        if (typeof showNotification === 'function') {
            showNotification(`📋 Copied ${tickets.length} ticket number${tickets.length === 1 ? '' : 's'}`, 'success');
        }
    } catch (e) {
        console.error('Copy tickets failed:', e);
        if (typeof showNotification === 'function') {
            showNotification('⚠️ Could not copy tickets. Please open My Booked Tickets instead.', 'error');
        }
    }
};

function initSupportLuckyPage() {
    renderSupportSteps();
    renderSupportFaq();
    loadSupportSummary();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSupportLuckyPage);
} else {
    initSupportLuckyPage();
}

window.addEventListener('pageLoaded', function(event) {
    if (event.detail && event.detail.page === 'support-lucky') {
        setTimeout(initSupportLuckyPage, 100);
    }
});
