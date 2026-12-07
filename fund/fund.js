// Fund Page JavaScript
// Layout mirrors the Lucky page: a filter tab bar, a 6-column card grid, and a
// sticky "Top Causes TV" panel on the right.
//
// Money movement is server-authoritative via /api/fund:
//   POST /donate        - deducts the amount from the player wallet, credits the pool
//   POST /route-win     - each active cause's configured win/stake shares
//   POST /auto-setting  - which cause a player has auto-funding on
// Donations use the signed-in session; auto-funding changes require credentials.
//
// Wrapped in an IIFE (like lucky.js) because the router injects this file more
// than once per session. Top-level let/const would leak into the global lexical
// scope and a second load would throw "already been declared", breaking the page.
(function () {
'use strict';

console.log('💰 Fund page script loaded');

// ===== CATEGORY CONFIG =====
const FUND_CATEGORIES = {
    healthy:   { id: 'healthy',   label: 'Fund by Healthy',              short: 'HEALTHY',   icon: '🏥', color: '#00E5FF', fill: 'linear-gradient(90deg, #00E5FF, #FFD700)' },
    economy:   { id: 'economy',   label: 'Fund by Economical Shortage', short: 'ECONOMY',   icon: '📉', color: '#FF9800', fill: 'linear-gradient(90deg, #FF9800, #FFD700)' },
    education: { id: 'education', label: 'Fund to Education',            short: 'EDUCATION', icon: '🎓', color: '#4CAF50', fill: 'linear-gradient(90deg, #4CAF50, #FFD700)' },
    work:      { id: 'work',      label: 'Fund to Work Support',         short: 'WORK',      icon: '🛠️', color: '#2196F3', fill: 'linear-gradient(90deg, #2196F3, #FFD700)' },
    religion:  { id: 'religion',  label: 'Fund to Religion',            short: 'RELIGION',  icon: '🕌', color: '#CE93D8', fill: 'linear-gradient(90deg, #CE93D8, #FFD700)' }
};

const FUND_FILTER_LABELS = Object.assign(
    { all: 'All Causes' },
    Object.keys(FUND_CATEGORIES).reduce((acc, key) => {
        acc[key] = FUND_CATEGORIES[key].label;
        return acc;
    }, {})
);

// Split rules. Keep in sync with api/fund-api.js
const FUND_AUTO_WIN_RATE = 0.5;   // Fallback when no per-cause rate is configured
const FUND_AUTO_STAKE_RATE = 0.1; // Fallback when no per-cause rate is configured
const FUND_MIN_DONATION = 10;

const FUND_AUTO_STORAGE_KEY = 'fundAutoCauseIds';
const FUND_FAVORITES_STORAGE_KEY = 'fundFavoriteCauseIds';
const RTP_CONTROL_STORAGE_KEY = 'rtpControlSettings'; // Dashboard RTP Control tab settings
const DEFAULT_FUND_TELEGRAM_URL = 'https://t.me/selamgames_admin';
let fundAdminTelegramUrl = DEFAULT_FUND_TELEGRAM_URL;
let fundAdminTelegramLoaded = false;

// Dashboard-published posts are stored here so the client fund page can
// render them as cause cards without a dedicated server endpoint.
const FUND_PUBLISHED_KEY = 'fundPublishedPosts';

// Also fetch published posts from the server as a complement to local storage
// so posts persist across browsers / devices that share the same account.
let fundPublishedPostsCache = [];

// Load global RTP settings from dashboard (localStorage key: rtpControlSettings)
// Returns { win_rate, stake_rate } as decimals, or null if not set
function loadGlobalRtpSettings() {
    try {
        const raw = localStorage.getItem(RTP_CONTROL_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed) return null;
        const winPercent = parsed.winDonationPercent === undefined || parsed.winDonationPercent === null || parsed.winDonationPercent === ''
            ? 50 : Number(parsed.winDonationPercent);
        const stakePercent = parsed.stakeDonationPercent === undefined || parsed.stakeDonationPercent === null || parsed.stakeDonationPercent === ''
            ? 10 : Number(parsed.stakeDonationPercent);
        return {
            win_rate: parsed.winDonationEnabled !== false && Number.isFinite(winPercent)
                ? Math.max(0, Math.min(100, winPercent)) / 100 : 0,
            stake_rate: parsed.stakeDonationEnabled !== false && Number.isFinite(stakePercent)
                ? Math.max(0, Math.min(100, stakePercent)) / 100 : 0
        };
    } catch (e) {
        return null;
    }
}

function getFundAutoRate(cause, key, fallback) {
    const value = cause && cause[key];
    if (value !== undefined && value !== null && value !== '') {
        const rate = Number(value);
        if (Number.isFinite(rate)) return Math.max(0, Math.min(1, rate));
    }
    return fallback;
}

function getFundAutoRates(cause) {
    const globalRtp = loadGlobalRtpSettings();
    return {
        win: getFundAutoRate(cause, 'win_rate', globalRtp ? globalRtp.win_rate : FUND_AUTO_WIN_RATE),
        stake: getFundAutoRate(cause, 'stake_rate', globalRtp ? globalRtp.stake_rate : FUND_AUTO_STAKE_RATE)
    };
}

function formatFundAutoPercent(rate) {
    return Number((rate * 100).toFixed(2)).toString() + '%';
}

function loadPublishedFundPosts() {
    try {
        const raw = localStorage.getItem(FUND_PUBLISHED_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
}

function mergePublishedCauses() {
    const local = loadPublishedFundPosts();
    // Start from localStorage published posts
    let published = local;

    // Also incorporate any posts fetched from the server, avoiding duplicates
    // by id (server takes precedence for existing ids).
    fundPublishedPostsCache.forEach(p => {
        if (!published.find(p2 => String(p2.id) === String(p.id))) {
            published = published.concat([p]);
        }
    });

    if (!published.length) return fundCauseCache;

    // Merge server/local posts into fundCauseCache, updating existing ones
    // and adding new ones (so image and RTP changes are reflected)
    const updated = [];
    published.forEach(p => {
        const existingIdx = fundCauseCache.findIndex(c => String(c.id) === String(p.id));
        if (existingIdx >= 0) {
            // Update existing post with fresh data
            fundCauseCache[existingIdx] = Object.assign({}, fundCauseCache[existingIdx], p);
            updated.push(fundCauseCache[existingIdx]);
        } else {
            // Add new post
            fundCauseCache = fundCauseCache.concat([p]);
            updated.push(p);
        }
    });

    // Only rebuild from updated posts if we have matching cache entries
    if (updated.length) {
        fundCauseCache = updated.concat(fundCauseCache.filter(c => !updated.includes(c)));
    }
    return fundCauseCache;
}

// Fetch published fund posts from the server API (main server on port 3000).
// Falls back gracefully if the endpoint or server is unavailable.
async function fetchPublishedFundPosts() {
    try {
        const res = await fetch('/api/fund/posts?status=active');
        const data = await res.json();
        if (data.success && Array.isArray(data.posts)) {
            // Map dashboard posts to client cause format
            const mapped = data.posts.map(p => {
                const clientCategory = DASHBOARD_TO_CLIENT_CATEGORY[p.category] || 'healthy';
                return {
                    id: p.id,
                    category: clientCategory,
                    icon: p.icon || '💝',
                    name: p.title,
                    description: p.description || '',
                    goal: p.goal || 0,
                    raised: p.raised || 0,
                    raised_direct: p.raised_direct || 0,
                    raised_gaming: p.raised_gaming || 0,
                    donors: p.donors || 0,
                    method: p.method || 'both',
                    image: p.image || null,
                    win_rate: getFundAutoRate(p, 'win_rate', FUND_AUTO_WIN_RATE),
                    stake_rate: getFundAutoRate(p, 'stake_rate', FUND_AUTO_STAKE_RATE),
                    platform_fee_percent: p.platform_fee_percent || 2,
                    platform_fee_target: p.platform_fee_target || 'completed',
                    status: p.status || 'active',
                    causer: p.causer || null,
                    created_at: p.created_at
                };
            });
            fundPublishedPostsCache = mapped;
            // Persist to localStorage so the page works offline / on next load
            try { localStorage.setItem(FUND_PUBLISHED_KEY, JSON.stringify(mapped)); } catch (e) { /* ignore */ }
        }
    } catch (e) {
        console.warn('Could not fetch published fund posts from server:', e.message);
    }
}

// Maps dashboard categories to the client-side fund page FUND_CATEGORIES keys.
const DASHBOARD_TO_CLIENT_CATEGORY = {
    health: 'healthy',
    economy: 'economy',
    education: 'education',
    emergency: 'healthy',
    community: 'work',
    work: 'work',
    religion: 'religion',
    animals: 'religion',
    other: 'economy'
};

// ===== STATE =====
let currentFundFilter = 'all';
let fundDonateCause = null;
let fundDonations = [];
let fundCompletedCauses = [];
let fundTVInterval = null;
let fundTVIndex = 0;
let fundAutoCauseIds = [];
let fundAutoConfirmState = null;
let fundCredentialState = null;
let fundPoolBalance = 0;

// Unread chat messages per cause, so a message that arrives while another
// cause is open is not silently missed.
let fundUnread = {};
let fundChatTabActive = false;

// The API owns the catalogue and totals; this is the working copy.
// Starts empty - only dashboard-published causes appear (no fallback).
let fundCauseCache = [];

function getFundCauses() { return fundCauseCache; }

function applyFundCauses(list) {
    if (Array.isArray(list) && list.length) fundCauseCache = list;
    return fundCauseCache;
}

function findFundCause(id) {
    return getFundCauses().find(c => String(c.id) === String(id)) || null;
}

function getFundFavoritesStorageKey() {
    const user = getFundUser();
    return FUND_FAVORITES_STORAGE_KEY + (user ? ':' + String(user.id) : ':guest');
}

function getFundFavoriteIds() {
    try {
        const saved = localStorage.getItem(getFundFavoritesStorageKey());
        if (!saved) return [];
        const ids = JSON.parse(saved);
        if (!Array.isArray(ids)) throw new Error('Stored favorites are not a list');
        return ids.map(String);
    } catch (error) {
        console.warn('Could not read saved fund favorites:', error);
        return [];
    }
}

// ===== HELPERS =====
function escapeFundText(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatFundAmount(value) {
    const n = Number(value) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'K';
    return n.toLocaleString();
}

function formatFundMoney(value) {
    return (Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getFundPercent(cause) {
    const goal = Number(cause.goal) || 0;
    if (goal <= 0) return 0;
    return Math.min(100, Math.round(((Number(cause.raised) || 0) / goal) * 100));
}

function formatFundDate(value) {
    const date = value ? new Date(String(value).replace(' ', 'T') + 'Z') : new Date();
    if (isNaN(date.getTime())) return '';
    return date.toLocaleString();
}

// ===== API =====
const FUND_API = '/api/fund';

function postFund(path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const token = getAppSessionToken() || getFundToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(FUND_API + path, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body)
    }).then(r => r.json().catch(() => ({ success: false, message: 'Server error' })));
}

function getFund(path) {
    const headers = {};
    const token = getAppSessionToken() || getFundToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(FUND_API + path, { headers: headers }).then(r => r.json().catch(() => ({ success: false, message: 'Server error' })));
}

function getFundUser() {
    try {
        const raw = sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser');
        if (!raw) return null;
        const user = JSON.parse(raw);
        return user && user.id ? user : null;
    } catch (e) {
        return null;
    }
}

function setFundUserBalance(balance) {
    try {
        const raw = sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser');
        if (!raw) return;
        const user = JSON.parse(raw);
        user.balance = balance;
        const next = JSON.stringify(user);
        localStorage.setItem('currentUser', next);
        sessionStorage.setItem('currentUser', next);
    } catch (e) { /* ignore */ }
}

// The credential popup needs a password to prefill, and the signed-in user
// object deliberately does not carry one. The login handler calls
// rememberFundCredentials() so the Fund popups can prefill both fields.
// sessionStorage is scoped to the tab and is dropped when it closes.
const FUND_CRED_KEY = 'fundCachedCredentials';

function rememberFundCredentials(username, password) {
    if (!username || !password) return;
    try {
        sessionStorage.setItem(FUND_CRED_KEY, JSON.stringify({
            username: String(username),
            password: String(password),
            at: Date.now()
        }));
    } catch (e) { /* storage unavailable - the user can still type it */ }
}

function getCachedFundCredentials() {
    try {
        const raw = sessionStorage.getItem(FUND_CRED_KEY);
        if (!raw) return {};
        const creds = JSON.parse(raw);
        if (!creds || !creds.username) return {};
        return creds;
    } catch (e) {
        return {};
    }
}

function clearCachedFundCredentials() {
    try { sessionStorage.removeItem(FUND_CRED_KEY); } catch (e) { /* ignore */ }
}

// A signed session token replaces the username/password pair after the first
// exchange, so chat and receipts never re-send the password. Tab-scoped, same
// as the cached credentials, and discarded whenever those are cleared.
const FUND_TOKEN_KEY = 'fundSessionToken';

function getFundToken() {
    try {
        return sessionStorage.getItem(FUND_TOKEN_KEY) || null;
    } catch (e) {
        return null;
    }
}

function setFundToken(token) {
    try {
        if (token) sessionStorage.setItem(FUND_TOKEN_KEY, token);
        else sessionStorage.removeItem(FUND_TOKEN_KEY);
    } catch (e) { /* ignore */ }
}

function clearFundToken() {
    setFundToken(null);
}

// Returns a usable token, or null. The sign-in session is used first because
// it needs no password at all, which is what keeps chat working for a signed-in
// player whose password is no longer in storage. The cached password is only a
// fallback for a page that somehow has neither.
function ensureFundToken() {
    const existing = getFundToken();
    if (existing) return Promise.resolve(existing);

    const session = getAppSessionToken();
    const creds = getCachedFundCredentials();
    if (!session && !creds.username) return Promise.resolve(null);

    const body = { session: session || undefined };
    if (!session && creds.username) {
        body.username = creds.username;
        body.password = creds.password || '';
    }

    return postFund('/chat/token', body).then(function(res) {
        if (res && res.success && res.token) {
            setFundToken(res.token);
            return res.token;
        }
        return null;
    }).catch(function() { return null; });
}

// The signed session handed out at sign-in. It is what lets chat work without
// a password; the Fund token above is a narrower, shorter-lived version of it.
function getAppSessionToken() {
    try {
        return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || null;
    } catch (e) {
        return null;
    }
}

// The body every authenticated Fund call sends. A Fund token is used when there
// is one, then the sign-in session, and only then the password.
function fundAuthBody(extra) {
    const body = extra || {};
    const token = getFundToken();
    if (token) {
        body.token = token;
        return body;
    }
    const session = getAppSessionToken();
    if (session) {
        body.session = session;
        return body;
    }
    const creds = getCachedFundCredentials();
    if (creds.username) {
        body.username = creds.username;
        if (creds.password) body.password = creds.password;
    }
    return body;
}



function refreshFundPool() {
    return getFund('/balance')
        .then(res => {
            if (res && res.success) fundPoolBalance = res.pool_balance || 0;
            return fundPoolBalance;
        })
        .catch(() => fundPoolBalance);
}

// ===== AUTO-FUNDING STATE =====
// Any number of causes can be on at once, so state is a set of ids, not one id.
// Start empty (OFF by default). User must explicitly turn on.
function loadFundAutoState() {
    // Don't load from localStorage - auto-funding is OFF by default
    fundAutoCauseIds = [];

    // Server is NOT authoritative for default state - user must opt-in
    // We still check server but only if user previously enabled something
    const user = getFundUser();
    if (!user) return Promise.resolve(fundAutoCauseIds);

    return getFund('/auto-setting/' + user.id)
        .then(res => {
            if (res && res.success) {
                const ids = Array.isArray(res.auto_cause_ids)
                    ? res.auto_cause_ids
                    : (res.auto_cause_id ? [res.auto_cause_id] : []);
                // Only apply server state if user has explicitly enabled something before
                if (ids && ids.length) {
                    fundAutoCauseIds = ids.map(String).filter(id => findFundCause(id));
                    saveFundAutoState();
                }
            }
            return fundAutoCauseIds;
        })
        .catch(() => fundAutoCauseIds);
}

function saveFundAutoState() {
    try {
        if (fundAutoCauseIds && fundAutoCauseIds.length) {
            localStorage.setItem(FUND_AUTO_STORAGE_KEY, JSON.stringify(fundAutoCauseIds));
        } else {
            localStorage.removeItem(FUND_AUTO_STORAGE_KEY);
        }
    } catch (e) { /* storage unavailable - keep in memory only */ }
}

function isFundAutoOn(causeId) {
    return fundAutoCauseIds.indexOf(String(causeId)) !== -1;
}

// The cause a game's win/stake split is previewed against
window.getFundAutoCause = function() {
    if (!fundAutoCauseIds || !fundAutoCauseIds.length) return null;
    return findFundCause(fundAutoCauseIds[fundAutoCauseIds.length - 1]);
};

window.getFundAutoCauses = function() {
    return (fundAutoCauseIds || []).map(findFundCause).filter(Boolean);
};

// Exposed so the admin side (and debugging) can reach the live chat socket
window.getFundChatSocket = function() { return fundChatSocket; };

// ===== MAIN TABS (like Lucky Management) =====
window.showFundTab = function(tab) {
    console.log('Fund tab set to:', tab);

    // Hide all tab panels
    const panels = ['cause-cards', 'completed-funds', 'request-cause'];
    panels.forEach(panelId => {
        const panel = document.getElementById('fundTabPanel-' + panelId);
        if (panel) panel.style.display = 'none';
    });

    // The category filter bar only belongs to the Cause Fund Cards tab.
    const filterTabs = document.getElementById('fundFilterTabs');
    if (filterTabs) filterTabs.style.display = (tab === 'cause-cards') ? 'flex' : 'none';

    // Remove active class from all main tab buttons
    document.querySelectorAll('.fund-main-tab-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = 'rgba(255, 255, 255, 0.05)';
        btn.style.borderColor = 'rgba(255, 255, 255, 0.2)';
        btn.style.color = 'white';
    });

    // Show selected panel
    const targetPanel = document.getElementById('fundTabPanel-' + tab);
    if (targetPanel) {
        targetPanel.style.display = 'flex';
    }

    // Activate the clicked tab button
    const tabBtn = document.getElementById('fundTab-' + tab);
    if (tabBtn) {
        tabBtn.classList.add('active');
        if (tab === 'cause-cards') {
            tabBtn.style.background = 'linear-gradient(135deg, #FFD700, #FF8C00)';
            tabBtn.style.color = '#2a1500';
        } else if (tab === 'donation-history') {
            tabBtn.style.background = 'linear-gradient(135deg, #FFD700, #FF8C00)';
            tabBtn.style.color = '#2a1500';
        } else if (tab === 'complete-requests') {
            tabBtn.style.background = 'linear-gradient(135deg, #4CAF50, #FFD700)';
            tabBtn.style.color = '#2a1500';
        } else if (tab === 'completed-funds') {
            tabBtn.style.background = 'linear-gradient(135deg, #4CAF50, #FFD700)';
            tabBtn.style.color = '#2a1500';
        } else if (tab === 'request-cause') {
            tabBtn.style.background = 'linear-gradient(135deg, #00E5FF, #0099cc)';
            tabBtn.style.color = '#00232e';
        }
    }

    // Load data for the selected tab
    if (tab === 'cause-cards') {
        renderFundCauseCards();
        renderFundTV();
    } else if (tab === 'completed-funds') {
        loadCompletedFunds();
    } else if (tab === 'request-cause') {
        loadMyFundRequests();
    }
};

// ===== FILTER TABS =====
window.setFundFilter = function(filter) {
    console.log('Fund filter set to:', filter);
    currentFundFilter = filter;

    document.querySelectorAll('.fund-filter-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = document.getElementById('filter-' + filter);
    if (activeBtn) activeBtn.classList.add('active');

    const titleEl = document.getElementById('fundSectionTitle');
    if (titleEl) titleEl.textContent = FUND_FILTER_LABELS[filter] || 'All Causes';

    renderFundCauseCards();
    renderFundTV();
};

// ===== CARD GRID =====
function renderFundCauseCards() {
    const container = document.getElementById('fundCardsContainer');
    if (!container) return;

    const all = getFundCauses();
    // Only show active posts (status === 'active' or no status field)
    const activePosts = all.filter(c => c.status === 'active' || !c.status);
    const cards = currentFundFilter === 'all'
        ? activePosts
        : activePosts.filter(c => c.category === currentFundFilter);

    const statCount = document.getElementById('statCauseCount');
    if (statCount) statCount.textContent = activePosts.length;
    const statRaised = document.getElementById('statTotalRaised');
    if (statRaised) {
        const total = activePosts.reduce((sum, c) => sum + (Number(c.raised) || 0), 0);
        statRaised.textContent = formatFundAmount(total) + ' ETB';
    }

    const countEl = document.getElementById('fundCardsCount');
    if (countEl) countEl.textContent = cards.length === 1 ? '1 cause' : cards.length + ' causes';

    if (cards.length === 0) {
        container.innerHTML =
            '<div class="fund-empty-state"><div class="icon">&#128149;</div>' +
            '<p>No active causes in this category</p>' +
            '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Check back later!</p></div>';
        return;
    }

    container.innerHTML = cards.map(createFundCauseCard).join('');
    console.log('Rendered ' + cards.length + ' cause cards');
}

function createFundCauseCard(cause) {
    const meta = FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy;
    const percent = getFundPercent(cause);
    const goal = Number(cause.goal) || 0;
    // Only money that was actually donated counts: the direct donations plus
    // the ones made while playing.
    const direct = Number(cause.raised_direct) || 0;
    const gaming = Number(cause.raised_gaming) || 0;
    const raised = Number(cause.raised) || 0;
    const completed = goal > 0 && raised >= goal;
    const remaining = Math.max(0, Math.round((goal - raised) * 100) / 100);
    const isActive = isFundAutoOn(cause.id);
    const icon = cause.icon || meta.icon;

    // The "method" field controls which funding mechanisms are available.
    // Published posts from the dashboard set this; legacy causes default to "both".
    const method = cause.method || 'both';
    const allowDirect = method === 'direct' || method === 'both';
    const allowGaming = method === 'gaming' || method === 'both';
    const methodLabels = { direct: 'Direct', gaming: 'Gaming Auto', both: 'Both' };
    const methodIcons = { direct: '&#128149;', gaming: '&#127918;', both: '&#128194;' };

    let mediaHTML;
    const hasImage = cause.image && cause.image.length > 30 &&
                     (cause.image.startsWith('data:image') || cause.image.startsWith('http'));
    if (hasImage) {
        mediaHTML = '<img src="' + cause.image + '" alt="' + escapeFundText(cause.name) + '" class="fund-cause-image" onerror="this.style.display=\'none\'; this.nextElementSibling.style.display=\'flex\'">' +
                    '<div class="fund-cause-icon" style="display: none;">' + icon + '</div>';
    } else {
        mediaHTML = '<div class="fund-cause-icon">' + icon + '</div>';
    }

    // The causer's account is shown so a donor can see who they are
    // supporting. Clicking it opens the causer profile popup. The username goes
    // inside an HTML attribute, so it is JSON quoted and then HTML escaped - a
    // username can never break out into markup.
    const ownerKey = cause.owner_username || cause.owner_fullname || cause.causer || '';
    const causeIdArg = escapeFundText(JSON.stringify(String(cause.id)));
    const isFavorite = getFundFavoriteIds().indexOf(String(cause.id)) !== -1;
    const ownerKeyHTML = ownerKey
        ? '<div class="fund-cause-owner" onclick="event.stopPropagation(); openCauserProfile(' +
            escapeFundText(JSON.stringify(String(ownerKey))) + ')" ' +
            'style="cursor: pointer; font-size: 0.72rem; color: rgba(0, 229, 255, 0.75); margin: 2px 0 6px 0;" ' +
            'title="The account that owns this cause">' +
            '&#128273; ' + escapeFundText(ownerKey) +
        '</div>'
        : '';

    // The card click opens the detail popup for all causes
    const cardOnClick = 'openCauseDetailPopup(' + causeIdArg + ')';
    const cardTitle = 'Click to view cause details';
    const cardToolsHTML =
        '<div class="fund-card-tools">' +
            '<button type="button" class="fund-card-tool fund-card-tool-favorite' + (isFavorite ? ' is-favorite' : '') + '"' +
                ' aria-label="' + (isFavorite ? 'Remove from favorites' : 'Add to favorites') + '"' +
                ' aria-pressed="' + (isFavorite ? 'true' : 'false') + '"' +
                ' onclick="event.stopPropagation(); toggleFundFavorite(' + causeIdArg + ', this)">' +
                '<span aria-hidden="true">' + (isFavorite ? '&#9829;' : '&#9825;') + '</span>' +
            '</button>' +
            '<button type="button" class="fund-card-tool fund-card-tool-details" aria-label="View cause details"' +
                ' onclick="event.stopPropagation(); openCauseDetailPopup(' + causeIdArg + ')">&#8599;</button>' +
        '</div>';

    const autoRowHTML = (function() {
        if (allowGaming) {
            const rates = getFundAutoRates(cause);
            const winRatePct = formatFundAutoPercent(rates.win);
            const stakeRatePct = formatFundAutoPercent(rates.stake);
            return '<div class="fund-auto-row" onclick="event.stopPropagation();">' +
                '<span class="fund-auto-label">Auto Fund' +
                    '<span class="fund-auto-rate">' + winRatePct + ' win &middot; ' + stakeRatePct + ' stake</span>' +
                '</span>' +
                '<label class="fund-switch" title="Send ' + winRatePct + ' of each win and ' + stakeRatePct + ' of each stake here">' +
                    '<input type="checkbox" ' + (isActive ? 'checked' : '') +
                    ' onchange="requestFundAutoToggle(' + causeIdArg + ', this.checked)"' +
                        ' aria-label="Auto fund ' + escapeFundText(cause.name) + '">' +
                    '<span class="fund-slider"></span>' +
                '</label>' +
            '</div>';
        } else {
            return '<div class="fund-auto-row" onclick="event.stopPropagation();">' +
            '<span class="fund-auto-label">Auto Fund' +
                '<span class="fund-auto-rate">Direct donations only</span>' +
            '</span>' +
        '</div>';
        }
    })();

    let donateBtnHTML;
    if (completed) {
        donateBtnHTML =         '<button class="fund-cause-btn" onclick="event.stopPropagation(); openDonatePopup(' + causeIdArg + ');">' +
            '&#127881; VIEW RECEIPTS' +
            '</button>';
    } else if (allowDirect) {
        donateBtnHTML = '<button class="fund-cause-btn" onclick="event.stopPropagation(); openDonatePopup(' + causeIdArg + ');">' +
            '&#128149; DONATE NOW' +
            '</button>';
    } else {
        donateBtnHTML = '<button class="fund-cause-btn" onclick="event.stopPropagation(); showFundToast(\'This cause only accepts gaming auto-funding. Turn on auto-fund to contribute while you play.\');" style="background: linear-gradient(135deg, #667eea, #764ba2);">' +
            '⚡ Auto-Fund Only' +
            '</button>';
    }

    return '' +
        '<div class="fund-cause-card ' + meta.id + (isActive ? ' auto-active' : '') + (completed ? ' goal-done' : '') + '" onclick="' + cardOnClick + '" title="' + cardTitle + '">' +
            '<div class="fund-card-badges">' +
                '<div class="fund-cause-tag">' + meta.short + '</div>' +
                '<div class="fund-cause-method-badge" title="Funding: ' + methodLabels[method] + '">' + (methodIcons[method] || '&#128194;') + ' ' + methodLabels[method] + '</div>' +
            '</div>' +
            cardToolsHTML +
            '<span class="verified-check-badge fund-card-verified" role="img" aria-label="Verified Fund cause" title="Verified Fund cause">✓</span>' +
            '<div class="fund-auto-flag">&#9889; AUTO ON</div>' +
            (completed ? '<div class="fund-goal-done-flag">&#10003; GOAL COMPLETE</div>' : '') +
            mediaHTML +
            '<h3 class="fund-cause-title">' + escapeFundText(cause.name) + '</h3>' +
            ownerKeyHTML +
            '<p class="fund-cause-desc">' + escapeFundText(cause.description || '') + '</p>' +
            autoRowHTML +
            '<div class="fund-cause-progress">' +
                '<div class="fund-cause-progress-row">' +
                    '<span class="fund-cause-progress-label">Funded</span>' +
                    '<span class="fund-cause-progress-value">' + percent + '%</span>' +
                '</div>' +
                '<div class="fund-cause-progress-bar">' +
                    '<div class="fund-cause-progress-fill" style="width: ' + percent + '%;"></div>' +
                '</div>' +
            '</div>' +
            '<div class="fund-cause-stats">' +
                '<div class="fund-cause-stats-label">' + (completed ? 'Completed' : 'Raised') + '</div>' +
                '<div class="fund-cause-stats-value">' + formatFundAmount(raised) + ' ETB</div>' +
                '<div class="fund-cause-goal">' + (completed
                    ? 'Goal ' + formatFundAmount(goal) + ' &middot; reached'
                    : 'Goal ' + formatFundAmount(goal) + ' &middot; ' + formatFundAmount(remaining) + ' to go') + '</div>' +
                '<div class="fund-cause-split">' +
                    '<span title="Donated directly">&#128149; Direct ' + formatFundAmount(direct) + '</span>' +
                    '<span title="Donated while playing">&#127918; Gaming ' + formatFundAmount(gaming) + '</span>' +
                '</div>' +
            '</div>' +
            donateBtnHTML +
        '</div>';
}

window.toggleFundFavorite = function(causeId, button) {
    const id = String(causeId);
    const favorites = getFundFavoriteIds();
    const isFavorite = favorites.indexOf(id) !== -1;
    const nextFavorites = isFavorite
        ? favorites.filter(favoriteId => favoriteId !== id)
        : favorites.concat(id);

    try {
        localStorage.setItem(getFundFavoritesStorageKey(), JSON.stringify(nextFavorites));
    } catch (error) {
        console.error('Could not save fund favorite:', error);
        showFundToast('Could not save this favorite. Check your browser storage settings and try again.');
        return;
    }

    if (button) {
        const nowFavorite = !isFavorite;
        button.classList.toggle('is-favorite', nowFavorite);
        button.setAttribute('aria-pressed', nowFavorite ? 'true' : 'false');
        button.setAttribute('aria-label', nowFavorite ? 'Remove from favorites' : 'Add to favorites');
        const icon = button.querySelector('span');
        if (icon) icon.innerHTML = nowFavorite ? '&#9829;' : '&#9825;';
    }
};

// ===== TOP CAUSES TV =====
function renderFundTV() {
    const content = document.getElementById('fundTVContent');
    if (!content) return;

    const all = getFundCauses();
    const pool = currentFundFilter === 'all'
        ? all
        : all.filter(c => c.category === currentFundFilter);

    if (pool.length === 0) {
        content.innerHTML =
            '<div style="text-align: center; color: #888;"><div style="font-size: 2.5rem; margin-bottom: 10px;">&#128250;</div>' +
            '<p style="font-size: 0.8rem;">No active causes here yet</p></div>';
        return;
    }

    const ranked = pool.slice().sort((a, b) => getFundPercent(b) - getFundPercent(a));
    fundTVIndex = 0;
    showFundTVSlide(ranked);

    if (fundTVInterval) clearInterval(fundTVInterval);
    fundTVInterval = setInterval(() => {
        fundTVIndex = (fundTVIndex + 1) % ranked.length;
        showFundTVSlide(ranked);
    }, 4000);
}

function showFundTVSlide(ranked) {
    const content = document.getElementById('fundTVContent');
    if (!content) return;

    const visible = 3;
    const slice = [];
    for (let i = 0; i < Math.min(visible, ranked.length); i++) {
        slice.push(ranked[(fundTVIndex + i) % ranked.length]);
    }

    content.innerHTML = slice.map(cause => {
        const meta = FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy;
        const percent = getFundPercent(cause);
        return '<div class="fund-tv-item">' +
            '<div class="fund-tv-header">' +
                '<span class="fund-tv-name">' + meta.icon + ' ' + escapeFundText(cause.name) + '</span>' +
                '<span class="fund-tv-pct">' + percent + '%</span>' +
            '</div>' +
            '<div class="fund-tv-bar"><div class="fund-tv-fill" style="width: ' + percent + '%; background: ' + meta.fill + ';"></div></div>' +
            '<div class="fund-tv-meta">' + formatFundAmount(cause.raised) + ' of ' + formatFundAmount(cause.goal) +
            ' ETB &middot; ' + (cause.donors || 0) + ' donors</div>' +
        '</div>';
    }).join('');
}

// ===== DONATE POPUP (amount entry) =====
window.openDonatePopup = function(causeId) {
    const cause = findFundCause(causeId);
    if (!cause) return;

    fundDonateCause = cause;
    const meta = FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy;

    const popup = document.getElementById('donatePopup');
    const card = document.getElementById('donatePopupCard');
    if (!popup) return;

    popup.style.display = 'flex';
    if (card) card.style.borderColor = meta.color;

    const iconEl = document.getElementById('donatePopupIcon');
    if (iconEl) iconEl.textContent = cause.icon || meta.icon;

    const causeEl = document.getElementById('donatePopupCause');
    if (causeEl) causeEl.textContent = cause.name + ' \u00B7 ' + meta.label;

    const user = getFundUser();
    const walletLine = document.getElementById('donateWalletLine');
    if (walletLine) {
        walletLine.textContent = user
            ? 'Wallet balance: ' + formatFundMoney(user.balance) + ' ETB'
            : 'Sign in to donate from your wallet.';
    }

    const percent = getFundPercent(cause);
    const progressEl = document.getElementById('donatePopupProgress');
    if (progressEl) {
        progressEl.innerHTML =
            '<div class="fund-cause-progress-row" style="font-size: 0.6rem;">' +
                '<span class="fund-cause-progress-label">' + formatFundAmount(cause.raised) + ' ETB raised</span>' +
                '<span class="fund-cause-progress-value" style="color: ' + meta.color + ';">' + percent + '%</span>' +
            '</div>' +
            '<div class="fund-cause-progress-bar">' +
                '<div class="fund-cause-progress-fill" style="width: ' + percent + '%; background: ' + meta.fill + ';"></div>' +
            '</div>';
    }

    renderFundQuickAmounts();

    const amountInput = document.getElementById('donateAmountInput');
    const noteInput = document.getElementById('donateNoteInput');
    const errorEl = document.getElementById('donateAmountError');
    if (amountInput) { amountInput.value = ''; amountInput.focus(); }
    if (noteInput) noteInput.value = '';
    if (errorEl) errorEl.style.display = 'none';
};

window.closeDonatePopup = function() {
    const popup = document.getElementById('donatePopup');
    if (popup) popup.style.display = 'none';
    fundDonateCause = null;
};

// ===== CAUSE DETAIL POPUP (zoom modal with image, details, copy link, share) =====
let fundDetailCause = null;
let causeDetailCauser = null;

window.openCauseDetailPopup = function(causeId) {
    const cause = findFundCause(causeId);
    if (!cause) return;

    fundDetailCause = cause;
    causeDetailCauser = cause.causer || cause.causer_username || cause.owner_username || cause.owner_fullname || null;
    const meta = FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy;

    const popup = document.getElementById('causeDetailPopup');
    const card = document.getElementById('causeDetailCard');
    if (!popup) return;

    popup.classList.add('fund-modal-portal');
    if (popup.parentElement !== document.body) document.body.appendChild(popup);
    popup.style.display = 'flex';
    if (card) card.style.borderColor = meta.color;

    // Media (image or icon)
    const imageEl = document.getElementById('causeDetailImage');
    const iconEl = document.getElementById('causeDetailIcon');
    const badgeEl = document.getElementById('causeDetailCategoryBadge');
    const autoFlagEl = document.getElementById('causeDetailAutoFlag');

    const hasImage = cause.image && cause.image.length > 30 &&
                     (cause.image.startsWith('data:image') || cause.image.startsWith('http'));
    if (hasImage) {
        if (imageEl) { imageEl.src = cause.image; imageEl.alt = cause.name; imageEl.style.display = 'block'; }
        if (iconEl) iconEl.style.display = 'none';
    } else {
        if (imageEl) imageEl.style.display = 'none';
        if (iconEl) { iconEl.textContent = cause.icon || meta.icon; iconEl.style.display = 'flex'; }
    }
    if (badgeEl) badgeEl.textContent = meta.label;
    if (autoFlagEl) {
        autoFlagEl.style.display = isFundAutoOn(cause.id) ? 'inline-block' : 'none';
    }

    // Title & Category
    const titleEl = document.getElementById('causeDetailTitle');
    const catEl = document.getElementById('causeDetailCategory');
    if (titleEl) titleEl.textContent = cause.name;
    if (catEl) catEl.textContent = meta.icon + ' ' + meta.label;

    // Description
    const descEl = document.getElementById('causeDetailDescription');
    if (descEl) descEl.textContent = cause.description || 'No description available.';

    // Progress
    const percent = getFundPercent(cause);
    const goal = Number(cause.goal) || 0;
    const raised = Number(cause.raised) || 0;
    const direct = Number(cause.raised_direct) || 0;
    const gaming = Number(cause.raised_gaming) || 0;
    const donors = Number(cause.donors) || 0;

    const pctEl = document.getElementById('causeDetailPercent');
    const fillEl = document.getElementById('causeDetailProgressFill');
    const raisedEl = document.getElementById('causeDetailRaised');
    const goalEl = document.getElementById('causeDetailGoal');
    if (pctEl) pctEl.textContent = percent + '%';
    if (fillEl) { fillEl.style.width = percent + '%'; fillEl.style.background = meta.fill; }
    if (raisedEl) raisedEl.textContent = formatFundAmount(raised) + ' ETB raised';
    if (goalEl) goalEl.textContent = 'Goal ' + formatFundAmount(goal) + ' ETB' + (percent >= 100 ? ' · Completed' : ' · ' + formatFundAmount(Math.max(0, goal - raised)) + ' to go');

    // Stats
    const donorsEl = document.getElementById('causeDetailDonors');
    const directEl = document.getElementById('causeDetailDirect');
    const gamingEl = document.getElementById('causeDetailGaming');
    if (donorsEl) donorsEl.textContent = donors;
    if (directEl) directEl.textContent = formatFundAmount(direct) + ' ETB';
    if (gamingEl) gamingEl.textContent = formatFundAmount(gaming) + ' ETB';

    // Share link with referral
    const shareLink = buildCauseShareLink(cause.id);
    const linkInput = document.getElementById('causeDetailShareLink');
    if (linkInput) linkInput.value = shareLink;
    const shareStatus = document.getElementById('causeDetailShareStatus');
    if (shareStatus) shareStatus.textContent = '';
    const copyBtn = document.getElementById('causeDetailCopyBtn');
    if (copyBtn) copyBtn.textContent = '📋 Copy';

    // Auto-fund toggle setup
    const autoRow = document.getElementById('causeDetailAutoRow');
    const autoToggle = document.getElementById('causeDetailAutoToggle');
    const autoRates = document.getElementById('causeDetailAutoRates');
    const allowGaming = (cause.method || 'both') === 'gaming' || (cause.method || 'both') === 'both';
    if (autoRow) {
        if (allowGaming) {
            autoRow.style.display = 'flex';
            const rates = getFundAutoRates(cause);
            if (autoRates) autoRates.textContent = formatFundAutoPercent(rates.win) + ' win + ' + formatFundAutoPercent(rates.stake) + ' stake';
            if (autoToggle) autoToggle.checked = isFundAutoOn(cause.id);
        } else {
            autoRow.style.display = 'none';
        }
    }

    // Donate button visibility
    const donateBtn = document.getElementById('causeDetailDonateBtn');
    const causerBtn = document.getElementById('causeDetailCauserBtn');
    const method = cause.method || 'both';
    const allowDirect = method === 'direct' || method === 'both';
    if (causerBtn) {
        causerBtn.style.display = causeDetailCauser ? '' : 'none';
        causerBtn.textContent = cause.owner_fullname
            ? '🎯 View ' + cause.owner_fullname
            : '🎯 View Causer';
    }
    if (donateBtn) {
        donateBtn.style.background = 'linear-gradient(135deg, #FFD700, #FF8C00)';
        donateBtn.style.color = '#2a1500';
        if (percent >= 100) {
            donateBtn.textContent = '🏆 View Receipts';
            donateBtn.onclick = function() { closeCauseDetailPopup(); openDonatePopup(cause.id); };
        } else if (allowDirect) {
            donateBtn.textContent = '💝 Donate Now';
            donateBtn.onclick = function() { closeCauseDetailPopup(); openDonatePopup(cause.id); };
        } else {
            donateBtn.textContent = '⚡ Gaming Auto-Fund Only';
            donateBtn.style.background = 'linear-gradient(135deg, #667eea, #764ba2)';
            donateBtn.onclick = function() { showFundToast('This cause only accepts gaming auto-funding. Turn on auto-fund to contribute while you play.'); };
        }
    }
};

window.closeCauseDetailPopup = function() {
    const popup = document.getElementById('causeDetailPopup');
    if (popup) popup.style.display = 'none';
    fundDetailCause = null;
};

window.toggleCauseDetailAutoFund = function(checked) {
    if (!fundDetailCause) return;

    // Open the auto-confirm popup (which handles the credential step)
    requestFundAutoToggle(fundDetailCause.id, checked);
};

function buildCauseShareLink(causeId) {
    const user = getFundUser();
    const baseUrl = window.location.origin + window.location.pathname.replace(/\/[^\/]*$/, '/fund.html');
    const ref = user ? (user.referral_code || user.username || user.id) : '';
    return baseUrl + '?cause=' + causeId + (ref ? '&ref=' + encodeURIComponent(ref) : '');
}

window.copyCauseShareLink = function() {
    const linkInput = document.getElementById('causeDetailShareLink');
    const statusEl = document.getElementById('causeDetailShareStatus');
    const copyBtn = document.getElementById('causeDetailCopyBtn');

    if (!linkInput || !linkInput.value) return;

    navigator.clipboard.writeText(linkInput.value).then(function() {
        if (statusEl) { statusEl.textContent = '✅ Link copied to clipboard!'; statusEl.style.color = '#00FF88'; }
        if (copyBtn) { copyBtn.textContent = '✅ Copied!'; setTimeout(function() { copyBtn.textContent = '📋 Copy'; }, 2000); }
    }).catch(function() {
        // Fallback for older browsers
        linkInput.select();
        document.execCommand('copy');
        if (statusEl) { statusEl.textContent = '✅ Link copied!'; statusEl.style.color = '#00FF88'; }
        if (copyBtn) { copyBtn.textContent = '✅ Copied!'; setTimeout(function() { copyBtn.textContent = '📋 Copy'; }, 2000); }
    });
};

window.shareCauseToTelegram = function() {
    const linkInput = document.getElementById('causeDetailShareLink');
    const statusEl = document.getElementById('causeDetailShareStatus');
    if (!linkInput || !linkInput.value) return;

    const cause = fundDetailCause;
    const meta = cause ? (FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy) : null;
    const text = encodeURIComponent(
        '💝 Support this cause: ' + (cause ? cause.name : '') + '\n\n' +
        (cause ? cause.description : '') + '\n\n' +
        '🎯 Goal: ' + formatFundAmount(cause ? cause.goal : 0) + ' ETB\n' +
        'Raised: ' + formatFundAmount(cause ? cause.raised : 0) + ' ETB\n\n' +
        'Join me in making a difference! 👇\n' + linkInput.value
    );
    const url = 'https://t.me/share/url?url=' + encodeURIComponent(linkInput.value) + '&text=' + text;
    window.open(url, '_blank', 'noopener,noreferrer');
    if (statusEl) { statusEl.textContent = '📱 Opening Telegram...'; statusEl.style.color = '#0088cc'; }
};

window.shareCauseToWhatsApp = function() {
    const linkInput = document.getElementById('causeDetailShareLink');
    const statusEl = document.getElementById('causeDetailShareStatus');
    if (!linkInput || !linkInput.value) return;

    const cause = fundDetailCause;
    const text = encodeURIComponent(
        '💝 Support this cause: ' + (cause ? cause.name : '') + '\n\n' +
        (cause ? cause.description : '') + '\n\n' +
        '🎯 Goal: ' + formatFundAmount(cause ? cause.goal : 0) + ' ETB\n' +
        'Raised: ' + formatFundAmount(cause ? cause.raised : 0) + ' ETB\n\n' +
        'Join me in making a difference! 👇\n' + linkInput.value
    );
    const url = 'https://wa.me/?text=' + text;
    window.open(url, '_blank', 'noopener,noreferrer');
    if (statusEl) { statusEl.textContent = '💬 Opening WhatsApp...'; statusEl.style.color = '#25D366'; }
};

window.shareCauseToSocial = function() {
    const linkInput = document.getElementById('causeDetailShareLink');
    const statusEl = document.getElementById('causeDetailShareStatus');
    if (!linkInput || !linkInput.value) return;

    if (navigator.share) {
        navigator.share({
            title: fundDetailCause ? fundDetailCause.name : 'Fund Cause',
            text: fundDetailCause ? fundDetailCause.description : '',
            url: linkInput.value
        }).then(function() {
            if (statusEl) { statusEl.textContent = '✅ Shared successfully!'; statusEl.style.color = '#00FF88'; }
        }).catch(function(err) {
            if (err.name !== 'AbortError') {
                if (statusEl) { statusEl.textContent = 'Share cancelled'; statusEl.style.color = '#FF9800'; }
            }
        });
    } else {
        // Fallback: copy to clipboard
        copyCauseShareLink();
        if (statusEl) { statusEl.textContent = '📋 Link copied (native share not available)'; statusEl.style.color = '#FF9800'; }
    }
};

window.openDonatePopupFromDetail = function() {
    if (fundDetailCause) {
        closeCauseDetailPopup();
        openDonatePopup(fundDetailCause.id);
    }
};

function renderFundQuickAmounts() {
    const wrap = document.getElementById('donateQuickAmounts');
    if (!wrap) return;
    wrap.innerHTML = [50, 100, 250, 500, 1000]
        .map(a => '<button type="button" class="fund-quick-amount" onclick="pickFundQuickAmount(' + a + ')">' + a.toLocaleString() + '</button>')
        .join('');
}

window.pickFundQuickAmount = function(amount) {
    const input = document.getElementById('donateAmountInput');
    const errorEl = document.getElementById('donateAmountError');
    if (input) input.value = amount;
    if (errorEl) errorEl.style.display = 'none';
    document.querySelectorAll('.fund-quick-amount').forEach(btn => {
        btn.classList.toggle('selected', btn.textContent.replace(/,/g, '') === String(amount));
    });
};

// Amount entered -> do NOT move money yet, ask for confirmation first
window.submitDonation = function() {
    if (!fundDonateCause) return;

    const input = document.getElementById('donateAmountInput');
    const noteInput = document.getElementById('donateNoteInput');
    const errorEl = document.getElementById('donateAmountError');
    const amount = Math.round((parseFloat(input ? input.value : '') || 0) * 100) / 100;

    if (!amount || amount < FUND_MIN_DONATION) {
        if (errorEl) errorEl.textContent = 'Enter an amount of at least ' + FUND_MIN_DONATION + ' ETB.';
        if (errorEl) errorEl.style.display = 'block';
        if (input) input.focus();
        return;
    }

    const user = getFundUser();
    if (!user) {
        showFundToast('Please sign in before donating.');
        return;
    }
    if (!getAppSessionToken() && !getFundToken() && !getCachedFundCredentials().username) {
        showFundToast('Your session expired. Please sign in again before donating.');
        return;
    }

    if ((Number(user.balance) || 0) < amount) {
        if (errorEl) errorEl.textContent = 'Insufficient balance. You have ' + formatFundMoney(user.balance) + ' ETB.';
        if (errorEl) errorEl.style.display = 'block';
        return;
    }

    // Hand off to the donation review and confirmation step
    openFundCredential({
        action: 'donate',
        cause: fundDonateCause,
        amount: amount,
        note: noteInput ? noteInput.value.trim() : ''
    });
};

// ===== AUTO-FUNDING SWITCHER =====
window.requestFundAutoToggle = function(causeId, wantOn) {
    const cause = findFundCause(causeId);
    if (!cause) return;

    // Turning a card off only affects that card, even when several are on.
    fundAutoConfirmState = { causeId: String(cause.id), action: wantOn ? 'on' : 'off' };
    openFundAutoConfirm();
};

function openFundAutoConfirm() {
    const popup = document.getElementById('fundAutoConfirmPopup');
    if (!popup || !fundAutoConfirmState) return;

    const cause = fundAutoConfirmState.causeId ? findFundCause(fundAutoConfirmState.causeId) : null;
    const meta = cause ? (FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy) : null;
    const turningOff = fundAutoConfirmState.action === 'off';

    // Get per-cause RTP rates (from fund post settings), fallback to global RTP Control settings,
    // then to hardcoded defaults
    const rates = getFundAutoRates(cause);
    const winRatePct = formatFundAutoPercent(rates.win);
    const stakeRatePct = formatFundAutoPercent(rates.stake);

    const card = document.getElementById('fundAutoConfirmCard');
    const iconEl = document.getElementById('fundAutoConfirmIcon');
    const causeEl = document.getElementById('fundAutoConfirmCause');
    const checkEl = document.getElementById('fundAutoConfirmCheck');
    const okBtn = document.getElementById('fundAutoConfirmOk');
    const heading = card ? card.querySelector('h2') : null;
    const winRule = document.getElementById('fundAutoConfirmWinRule');
    const stakeRule = document.getElementById('fundAutoConfirmStakeRule');
    const stopRule = document.getElementById('fundAutoConfirmStopRule');
    const winPctEl = document.getElementById('fundAutoConfirmWinPct');
    const stakePctEl = document.getElementById('fundAutoConfirmStakePct');
    const rulesEl = document.getElementById('fundAutoConfirmRules');

    if (turningOff) {
        if (card) card.style.borderColor = '#ff6b6b';
        if (iconEl) iconEl.textContent = '⏸';
        if (causeEl) causeEl.textContent = cause ? cause.name : '';
        if (checkEl) { checkEl.checked = false; checkEl.parentElement.style.display = 'none'; }
        if (okBtn) {
            okBtn.textContent = 'Continue';
            okBtn.style.background = 'linear-gradient(135deg, #ff6b6b, #e53935)';
            okBtn.style.color = '#fff';
            okBtn.disabled = false;
            okBtn.style.opacity = '1';
        }
        if (heading) heading.textContent = 'Turn Off Auto-Funding?';
        if (winRule) winRule.textContent = 'Turning this off stops win contributions to this cause.';
        if (stakeRule) stakeRule.textContent = 'Turning this off stops stake contributions to this cause.';
        if (rulesEl) rulesEl.textContent = 'Other causes with auto-funding enabled are not changed.';
        if (stopRule) stopRule.textContent = 'No further contributions go to this cause after you confirm.';
    } else {
        // This card joins the ones already on, so the share gets divided
        const others = fundAutoCauseIds.filter(id => id !== String(cause.id));
        const splitCount = others.length + 1;

        if (card) card.style.borderColor = meta ? meta.color : '#FFD700';
        if (iconEl) iconEl.textContent = cause ? (cause.icon || meta.icon) : '⚡';
        if (causeEl) {
            causeEl.textContent = cause
                ? cause.name + ' \u00B7 ' + meta.label +
                  (splitCount > 1 ? '  (1 of ' + splitCount + ' causes on)' : '')
                : '';
        }
        if (checkEl) { checkEl.checked = true; checkEl.parentElement.style.display = 'flex'; }
        if (okBtn) {
            okBtn.textContent = '⚡ Yes, Turn On';
            okBtn.style.background = 'linear-gradient(135deg, #FFD700, #FF8C00)';
            okBtn.style.color = '#2a1500';
            // The acknowledgement starts ticked, so the button is live already
            okBtn.disabled = false;
            okBtn.style.opacity = '1';
        }
        if (heading) heading.textContent = 'Turn On Auto-Funding?';

        const effectiveWinRate = rates.win / splitCount;
        const effectiveStakeRate = rates.stake / splitCount;
        if (winPctEl) winPctEl.textContent = winRatePct;
        if (stakePctEl) stakePctEl.textContent = stakeRatePct;
        if (winRule) {
            winRule.innerHTML = splitCount > 1
                ? 'Fund Management sets this cause to <b>' + winRatePct + '</b> of each win. With ' +
                  splitCount + ' causes enabled, this cause receives about <b>' +
                  formatFundAutoPercent(effectiveWinRate) + '</b> per win; only the win contribution is deducted from your wallet.'
                : 'When you win, <b>' + winRatePct + '</b> is donated from your wallet to this cause. The remaining <b>' +
                  formatFundAutoPercent(1 - rates.win) + '</b> stays in your wallet.';
        }
        if (stakeRule) {
            stakeRule.innerHTML = splitCount > 1
                ? 'Fund Management sets this cause to <b>' + stakeRatePct + '</b> of each stake. With ' +
                  splitCount + ' causes enabled, this cause receives about <b>' +
                  formatFundAutoPercent(effectiveStakeRate) + '</b> per stake. It comes from the stake already paid, not a second wallet charge.'
                : '<b>' + stakeRatePct + '</b> of each stake is donated to this cause. It comes from the stake already paid, not a second wallet charge.';
        }
        if (rulesEl) {
            rulesEl.innerHTML = splitCount > 1
                ? 'Each enabled cause uses its own Fund Management win and stake rates; the rates are divided across ' + splitCount + ' enabled causes.'
                : 'The exact win and stake rates configured for this cause in Fund Management are applied.';
        }
        if (stopRule) stopRule.textContent = 'Auto-funding continues until you turn this switch off.';
    }

    popup.style.display = 'flex';
}

window.closeFundAutoConfirm = function(confirmed) {
    const popup = document.getElementById('fundAutoConfirmPopup');
    const state = fundAutoConfirmState;
    if (!state) {
        if (popup) popup.style.display = 'none';
        return;
    }

    if (confirmed && state.action === 'on') {
        const checkEl = document.getElementById('fundAutoConfirmCheck');
        if (!checkEl || !checkEl.checked) {
            // Refuse, but keep the modal open so the user can tick and retry
            showFundToast('Please tick the acknowledgement box to turn auto-funding on.');
            const okBtn = document.getElementById('fundAutoConfirmOk');
            if (okBtn) {
                okBtn.style.transform = 'translateX(-4px)';
                setTimeout(function() { okBtn.style.transform = ''; }, 220);
            }
            return;
        }
    }

    fundAutoConfirmState = null;
    if (popup) popup.style.display = 'none';

    if (!confirmed) {
        renderFundCauseCards();
        return;
    }

    // Both directions go through the username/password step
    openFundCredential({ action: state.action === 'on' ? 'auto-on' : 'auto-off', cause: causeFromId(state.causeId) });
};

function causeFromId(id) {
    return id ? findFundCause(id) : window.getFundAutoCause();
}

// Keep the confirm button disabled until the acknowledgement box is ticked
document.addEventListener('change', function(e) {
    if (e.target && e.target.id === 'fundAutoConfirmCheck') {
        const okBtn = document.getElementById('fundAutoConfirmOk');
        if (okBtn) {
            okBtn.disabled = !e.target.checked;
            okBtn.style.opacity = e.target.checked ? '1' : '0.5';
        }
    }
});

// ===== CREDENTIAL CONFIRMATION (final step) =====
function openFundCredential(pending) {
    const popup = document.getElementById('fundCredentialPopup');
    if (!popup || !pending) return;

    fundCredentialState = pending;
    const cause = pending.cause;
    const meta = cause ? (FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy) : null;
    const user = getFundUser();
    const balance = Number(user && user.balance) || 0;

    const titleEl = document.getElementById('fundCredentialTitle');
    if (titleEl) {
        titleEl.textContent = pending.action === 'donate' ? 'Confirm Your Donation'
            : pending.action === 'auto-on' ? 'Confirm Auto-Funding'
            : 'Confirm Turn Off';
    }
    const isDonation = pending.action === 'donate';
    const hasSessionAuth = !!(getAppSessionToken() || getFundToken());
    const iconEl = document.getElementById('fundCredentialIcon');
    const subtitleEl = document.getElementById('fundCredentialSubtitle');
    const fieldsEl = document.getElementById('fundCredentialFields');
    const submitBtn = document.getElementById('fundCredSubmit');
    if (iconEl) iconEl.textContent = isDonation ? '💝' : '🔐';
    if (subtitleEl) subtitleEl.textContent = isDonation
        ? 'Review the amount and confirm to donate from your signed-in wallet.'
        : hasSessionAuth
            ? 'Review the auto-funding change and confirm it using your signed-in account.'
            : 'Review the auto-funding change and confirm it.';
    if (fieldsEl) fieldsEl.style.display = (isDonation || hasSessionAuth) ? 'none' : 'block';
    if (submitBtn) submitBtn.textContent = isDonation ? '💝 Confirm Donation' : '✅ Confirm & Continue';

    const set = function(id, value) {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    };

    set('fundSumAction', pending.action === 'donate' ? 'Donate from wallet'
        : pending.action === 'auto-on' ? 'Turn on auto-funding'
        : 'Turn off auto-funding');
    set('fundSumCause', cause ? cause.name : '-');

    if (pending.action === 'donate') {
        set('fundSumAmount', formatFundMoney(pending.amount) + ' ETB');
        set('fundSumBalance', formatFundMoney(balance) + ' ETB');
        set('fundSumAfter', formatFundMoney(Math.max(0, balance - pending.amount)) + ' ETB');
    } else {
        // Get per-cause RTP rates for the summary
        const rates = getFundAutoRates(cause);
        const winRatePct = formatFundAutoPercent(rates.win);
        const stakeRatePct = formatFundAutoPercent(rates.stake);
        
        set('fundSumAmount', pending.action === 'auto-on' 
            ? winRatePct + ' of each win + ' + stakeRatePct + ' of each stake' 
            : 'No further deductions');
        set('fundSumBalance', formatFundMoney(balance) + ' ETB');
        set('fundSumAfter', 'No change');
    }

    const card = document.getElementById('fundCredentialCard');
    if (card) card.style.borderColor = meta ? meta.color : '#FFD700';

    // Prefill credentials for auto-funding changes; donations use the signed-in session.
    const userInput = document.getElementById('fundCredUser');
    const passInput = document.getElementById('fundCredPass');
    const errorEl = document.getElementById('fundCredError');
    const cached = getCachedFundCredentials();
    if (userInput) userInput.value = cached.username || (user ? (user.username || '') : '');
    if (passInput) passInput.value = cached.password || '';
    if (errorEl) { errorEl.style.display = 'none'; errorEl.textContent = ''; }

    popup.style.display = 'flex';
    if (!isDonation) {
        const firstEmpty = !userInput || !userInput.value ? userInput : (!passInput || !passInput.value ? passInput : userInput);
        if (firstEmpty) setTimeout(function() { firstEmpty.focus(); }, 50);
        else if (passInput) setTimeout(function() { passInput.focus(); }, 50);
    }
}

window.closeFundCredential = function(cancelled) {
    const popup = document.getElementById('fundCredentialPopup');
    if (popup) popup.style.display = 'none';

    if (cancelled) {
        fundCredentialState = null;
        // Put the switches and the donate form back in sync
        renderFundCauseCards();
        closeDonatePopup();
    }
};

window.confirmFundCredentials = function() {
    if (!fundCredentialState) return;

    const userInput = document.getElementById('fundCredUser');
    const passInput = document.getElementById('fundCredPass');
    const errorEl = document.getElementById('fundCredError');
    const submitBtn = document.getElementById('fundCredSubmit');

    const username = userInput ? userInput.value.trim() : '';
    const password = passInput ? passInput.value : '';
    const pending = fundCredentialState;
    const isDonation = pending.action === 'donate';
    const signedInUser = getFundUser();
    const hasSessionAuth = !!(getAppSessionToken() || getFundToken());

    const fail = function(message) {
        if (errorEl) { errorEl.textContent = message; errorEl.style.display = 'block'; }
        if (!isDonation && passInput) { passInput.value = ''; passInput.focus(); }
    };

    if (!isDonation && !hasSessionAuth && (!username || !password)) return fail('Enter both your username and password.');

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = isDonation ? 'Submitting donation...' : 'Updating...';
    }

    const identityCheck = isDonation
        ? Promise.resolve({ success: true, user: signedInUser || getFundUser() })
        : (!hasSessionAuth
            ? postFund('/verify-credentials', { username: username, password: password })
            : Promise.resolve({ success: true, user: signedInUser || getFundUser() }));

    identityCheck
        .then(function(res) {
            if (!res || !res.success) throw new Error((res && res.message) || 'Invalid username or password');

            const verifiedUser = res.user || signedInUser || getFundUser();

            if (isDonation) {
                return postFund('/donate', fundAuthBody({
                    cause_id: pending.cause.id,
                    amount: pending.amount,
                    note: pending.note,
                    referral_code: fundReferralCode || '',
                    confirm: true,
                    user_id: verifiedUser && verifiedUser.id ? verifiedUser.id : null,
                    username: verifiedUser && verifiedUser.username ? verifiedUser.username : username
                })).then(function(d) {
                    if (!d || !d.success) throw new Error((d && d.message) || 'Donation failed');
                    return { kind: 'donate', result: d, user: verifiedUser };
                });
            }

            const turningOn = pending.action === 'auto-on';
            return postFund('/auto-setting', fundAuthBody({
                user_id: verifiedUser && verifiedUser.id ? verifiedUser.id : null,
                username: verifiedUser && verifiedUser.username ? verifiedUser.username : username,
                cause_id: pending.cause ? pending.cause.id : null,
                enabled: turningOn,
                confirm: true
            })).then(function(a) {
                if (!a || !a.success) throw new Error((a && a.message) || 'Could not save setting');
                return { kind: pending.action, result: a, user: verifiedUser };
            });
        })
        .then(function(outcome) {
            fundCredentialState = null;
            const popup = document.getElementById('fundCredentialPopup');
            if (popup) popup.style.display = 'none';

            // /donate returns the authoritative post-debit balance in new_balance;
            // fall back to the balance captured during verification otherwise.
            if (outcome.kind === 'donate' && typeof outcome.result.new_balance === 'number') {
                setFundUserBalance(outcome.result.new_balance);
            } else if (outcome.user && typeof outcome.user.balance === 'number') {
                setFundUserBalance(outcome.user.balance);
            }

            // The server returns the full active set after every toggle
            if (outcome.kind !== 'donate' && Array.isArray(outcome.result.auto_cause_ids)) {
                fundAutoCauseIds = outcome.result.auto_cause_ids.map(String).filter(id => findFundCause(id));
            }
            saveFundAutoState();

            if (outcome.kind === 'donate') {
                closeDonatePopup();
                refreshAfterFundChange();
                showFundToast(outcome.result.message);
                // Clear referral code after successful donation (single-use)
                fundReferralCode = null;
                try { sessionStorage.removeItem('fundReferralCode'); } catch (e) { /* ignore */ }
            } else if (outcome.kind === 'auto-on') {
                refreshAfterFundChange();
                const cause = pending.cause;
                const count = fundAutoCauseIds.length;
                const rates = getFundAutoRates(cause);
                const winRatePct = Number.parseFloat(formatFundAutoPercent(rates.win));
                const stakeRatePct = Number.parseFloat(formatFundAutoPercent(rates.stake));
                showFundToast('Auto-funding ON for ' + (cause ? cause.name : 'your cause') +
                    (count > 1
                        ? '. ' + winRatePct + '% of each win and ' + stakeRatePct + '% of each stake are now split ' + count + ' ways.'
                        : '. ' + winRatePct + '% of each win and ' + stakeRatePct + '% of each stake now go here.'));
            } else {
                refreshAfterFundChange();
                showFundToast('Auto-funding off for ' + (pending.cause ? pending.cause.name : 'this cause') + '.');
            }
        })
        .catch(function(err) {
            fail(err && err.message ? err.message : 'Something went wrong');
        })
        .then(function() {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = isDonation ? '💝 Confirm Donation' : '✅ Confirm & Continue';
            }
        });
};

// Reload the authoritative cause totals and pool after any money movement
function refreshAfterFundChange() {
    return refreshFundPool()
        .then(function() {
            renderFundCauseCards();
            renderFundTV();
            renderFundAutoBanner();
            updateFundBadges();
        });
}

function renderFundAutoBanner() {
    const banner = document.getElementById('fundAutoBanner');
    const text = document.getElementById('fundAutoBannerText');
    if (!banner || !text) return;

    const causes = window.getFundAutoCauses();
    if (!causes.length) {
        banner.style.display = 'none';
        return;
    }

    if (causes.length === 1) {
        const meta = FUND_CATEGORIES[causes[0].category] || FUND_CATEGORIES.healthy;
        const rates = getFundAutoRates(causes[0]);
        const winRatePct = Number.parseFloat(formatFundAutoPercent(rates.win));
        const stakeRatePct = Number.parseFloat(formatFundAutoPercent(rates.stake));
        const keepsPct = 100 - winRatePct;
        text.innerHTML = 'Auto-funding <strong>' + escapeFundText(causes[0].name) + '</strong> — ' +
            '<strong>' + winRatePct + '%</strong> of every win goes here (<strong>' + keepsPct + '%</strong> stays in your wallet), plus a platform contribution of ' +
            '<strong>' + stakeRatePct + '%</strong> of <strong>each paid stake</strong>.';
        banner.style.display = 'flex';
        banner.style.borderBottomColor = meta.color;
        return;
    }

    // Several cards on: the share is divided evenly between them
    const names = causes.map(c => '<strong>' + escapeFundText(c.name) + '</strong>').join(' · ');
    const n = causes.length;
    // Use per-cause rates for the last cause (or average rate if multiple)
    const lastCause = causes[n - 1];
    const rates = getFundAutoRates(lastCause);
    const winRatePct = Number.parseFloat(formatFundAutoPercent(rates.win));
    const stakeRatePct = Number.parseFloat(formatFundAutoPercent(rates.stake));
    text.innerHTML = 'Auto-funding <strong>' + n + ' causes</strong> — ' + names + '. ' +
        '<strong>' + winRatePct + '%</strong> of every win is split ' + n + ' ways, plus a platform contribution of <strong>' + stakeRatePct + '%</strong> of <strong>each paid stake</strong>.';
    banner.style.display = 'flex';
    banner.style.borderBottomColor = '#FFD700';
}

// ===== COMPLETED FUNDS TAB =====
// Loads every fund post whose status is 'completed' and renders them in the
// Completed Funds panel. Platform fees have already been deducted at the time
// of each donation/route-win, so the numbers shown here are final.
window.loadCompletedFunds = function() {
    const list = document.getElementById('completedFundsList');
    if (!list) return;

    list.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">🔄</div><p>Loading completed funds...</p></div>';

    getFund('/dashboard/causer-balances?status=completed')
        .then(function(res) {
            if (!res || !res.success) {
                list.innerHTML = '<div class="fund-empty-state"><div class="icon">❌</div><p>Could not load completed funds.</p></div>';
                return;
            }

            const funds = res.data || [];
            if (!funds.length) {
                list.innerHTML = '<div class="fund-empty-state"><div class="icon">✅</div><p>No completed funds yet</p>' +
                    '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Causes appear here once they reach their goal.</p></div>';
                return;
            }

            list.innerHTML = funds.map(function(f) {
                const meta = FUND_CATEGORIES[f.category] || FUND_CATEGORIES.healthy;
                const goal = Number(f.goal) || 0;
                const funded = Number(f.totalFunded) || 0;
                const direct = Number(f.donatedDirect) || 0;
                const gaming = Number(f.donatedGaming) || 0;
                const donors = Number(f.uniqueDonors) || 0;
                const count = Number(f.donationCount) || 0;
                const wallet = Number(f.completedBalance) || 0;

                return '<div class="fund-donation-row completed" style="border-left: 3px solid #4CAF50;">' +
                    '<div class="fund-donation-icon" style="background: rgba(76, 175, 80, 0.2);">' + (meta.icon || '🎯') + '</div>' +
                    '<div class="fund-donation-info">' +
                        '<div class="fund-donation-name" style="color: #4CAF50;">' + escapeFundText(f.name) + '</div>' +
                        '<div class="fund-donation-date">By ' + escapeFundText(f.fullname || f.username || 'Unknown') +
                        ' · Goal ' + formatFundAmount(goal) + ' ETB reached</div>' +
                        '<div class="fund-donation-date">' +
                            'Direct ' + formatFundAmount(direct) + ' ETB · ' +
                            'Gaming ' + formatFundAmount(gaming) + ' ETB · ' +
                            donors + ' donor' + (donors === 1 ? '' : 's') +
                        '</div>' +
                        (wallet ? '<div class="fund-donation-date">Causer wallet: ' + formatFundAmount(wallet) + ' ETB</div>' : '') +
                    '</div>' +
                    '<div class="fund-donation-right">' +
                        '<div class="fund-donation-amount" style="color: #4CAF50;">' + formatFundAmount(funded) + ' ETB</div>' +
                        '<div style="color: rgba(255,255,255,0.4); font-size: 0.55rem;">' + count + ' donation' + (count === 1 ? '' : 's') + '</div>' +
                    '</div>' +
                '</div>';
            }).join('');
        })
        .catch(function() {
            list.innerHTML = '<div class="fund-empty-state"><div class="icon">❌</div><p>Could not load completed funds.</p></div>';
        });
};

// ===== CAUSER PROFILE POPUP =====
// Clicking a causer's name anywhere on the fund page opens this popup, which
// shows their completed funds and current wallet balance.
window.openCauserProfile = function(causerUsername) {
    const popup = document.getElementById('causerProfilePopup');
    if (!popup) return;

    popup.style.display = 'flex';
    document.getElementById('causerProfileName').textContent = 'Loading...';
    document.getElementById('causerProfileUsername').textContent = '';
    document.getElementById('causerTotalFunded').textContent = '0 ETB';
    document.getElementById('causerWalletBalance').textContent = '0 ETB';
    document.getElementById('causerCompletedCount').textContent = '0';
    document.getElementById('causerCompletedList').innerHTML =
        '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">🔄</div><p>Loading completed funds...</p></div>';

    if (!causerUsername) return;

    // Fetch every post by this causer (active + completed) so we can show the
    // total they have raised and their current wallet balance.
    getFund('/dashboard/causer-balances?causer=' + encodeURIComponent(causerUsername))
        .then(function(res) {
            if (!res || !res.success) {
                document.getElementById('causerProfileName').textContent = 'Causer not found';
                return;
            }

            const all = res.data || [];
            const completed = all.filter(function(f) { return String(f.status) === 'completed'; });
            const totalFunded = all.reduce(function(s, f) { return s + (Number(f.totalFunded) || 0); }, 0);
            const wallet = all.reduce(function(s, f) { return s + (Number(f.completedBalance) || 0); }, 0);

            const nameEl = document.getElementById('causerProfileName');
            const userEl = document.getElementById('causerProfileUsername');
            const avatarEl = document.getElementById('causerProfileAvatar');
            if (nameEl) nameEl.textContent = (all[0] && all[0].fullname) ? all[0].fullname : causerUsername;
            if (userEl) userEl.textContent = '@' + causerUsername;
            if (avatarEl && all[0] && all[0].fullname) {
                avatarEl.textContent = all[0].fullname.charAt(0).toUpperCase();
            }

            document.getElementById('causerTotalFunded').textContent = formatFundAmount(totalFunded) + ' ETB';
            document.getElementById('causerWalletBalance').textContent = formatFundAmount(wallet) + ' ETB';
            document.getElementById('causerCompletedCount').textContent = completed.length;

            renderCauserCompletedFunds(completed);
        })
        .catch(function() {
            document.getElementById('causerProfileName').textContent = 'Could not load profile';
        });
};

function renderCauserCompletedFunds(funds) {
    const list = document.getElementById('causerCompletedList');
    if (!list) return;

    if (!funds.length) {
        list.innerHTML = '<div class="fund-empty-state"><div class="icon">✅</div><p>No completed funds yet</p>' +
            '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">This causer has not reached any goals yet.</p></div>';
        return;
    }

    list.innerHTML = funds.map(function(f) {
        const meta = FUND_CATEGORIES[f.category] || FUND_CATEGORIES.healthy;
        const goal = Number(f.goal) || 0;
        const funded = Number(f.totalFunded) || 0;
        const direct = Number(f.donatedDirect) || 0;
        const gaming = Number(f.donatedGaming) || 0;
        const donors = Number(f.uniqueDonors) || 0;
        const count = Number(f.donationCount) || 0;
        const wallet = Number(f.completedBalance) || 0;

        return '<div class="fund-donation-row completed" style="border-left: 3px solid #4CAF50;">' +
            '<div class="fund-donation-icon" style="background: rgba(76, 175, 80, 0.2);">' + (meta.icon || '🎯') + '</div>' +
            '<div class="fund-donation-info">' +
                '<div class="fund-donation-name" style="color: #4CAF50;">' + escapeFundText(f.name) + '</div>' +
                '<div class="fund-donation-date">Goal ' + formatFundAmount(goal) + ' ETB reached</div>' +
                '<div class="fund-donation-date">' +
                    'Direct ' + formatFundAmount(direct) + ' ETB · ' +
                    'Gaming ' + formatFundAmount(gaming) + ' ETB · ' +
                    donors + ' donor' + (donors === 1 ? '' : 's') +
                '</div>' +
                (wallet ? '<div class="fund-donation-date">Causer wallet: ' + formatFundAmount(wallet) + ' ETB</div>' : '') +
            '</div>' +
            '<div class="fund-donation-right">' +
                '<div class="fund-donation-amount" style="color: #4CAF50;">' + formatFundAmount(funded) + ' ETB</div>' +
                '<div style="color: rgba(255,255,255,0.4); font-size: 0.55rem;">' + count + ' donation' + (count === 1 ? '' : 's') + '</div>' +
            '</div>' +
        '</div>';
    }).join('');
}

window.closeCauserProfile = function() {
    const popup = document.getElementById('causerProfilePopup');
    if (popup) popup.style.display = 'none';
};

// The markup calls closeCauserProfilePopup(); keep both names working.
window.closeCauserProfilePopup = window.closeCauserProfile;

// ===== WIN ROUTING (called by the games) =====
// winAmount   - the prize the player just won
// stakeAmount - the stake already paid for that play
// The server applies the win/stake rates configured for each active cause.
window.routeFundWin = function(winAmount, stakeAmount) {
    const user = getFundUser();
    if (!user) return null;

    const win = Math.max(0, Number(winAmount) || 0);
    const stake = Math.max(0, Number(stakeAmount) || 0);
    if (win <= 0 && stake <= 0) return null;

    return postFund('/route-win', {
        user_id: user.id,
        win_amount: win,
        stake_amount: stake
    }).then(function(res) {
        if (!res || !res.success || res.skipped) return null;

        // The server debited the wallet share, so keep local balance in step
        if (typeof res.new_balance === 'number') setFundUserBalance(res.new_balance);

        refreshAfterFundChange();

        const splits = res.splits || [];
        showFundToast(splits.length > 1
            ? res.total_to_cause.toLocaleString() + ' ETB auto-donated, split ' + splits.length + ' ways.'
            : res.total_to_cause.toLocaleString() + ' ETB auto-donated to ' + (res.splits[0] ? res.splits[0].cause_name : 'your cause') + '.');

        return {
            splits: splits,
            causeCount: splits.length,
            winAmount: res.win_amount,
            winShare: res.win_share,
            stakeAmount: res.stake_amount,
            stakeShare: res.stake_share,
            totalToCause: res.total_to_cause,
            walletDebited: res.wallet_debited,
            keptByPlayer: res.kept_by_player
        };
    }).catch(function(err) {
        console.error('Fund win routing failed:', err);
        return null;
    });
};

// ===== MY DONATIONS (4 tabs) =====
let fundActiveTab = 'direct';
let fundPersonList = [];
let fundSelectedCauseId = null;
let fundChatSocket = null;
let fundChatMessages = [];
let fundMessagesTabActive = false;

// Person-to-person messaging state
let fundUserConversations = [];
let fundSelectedUserId = null;
let fundUserChatSocket = null;
let fundUserChatMessages = [];
let fundUserUnread = {};

window.openMyDonationsPopup = function() {
    const popup = document.getElementById('myDonationsPopup');
    const summary = document.getElementById('myDonationsSummary');
    const list = document.getElementById('myDonationsList');
    if (!popup || !list) return;

    popup.style.display = 'flex';
    summary.textContent = 'Loading...';
    list.innerHTML = '';

    switchFundTab(fundActiveTab);

    const user = getFundUser();
    if (!user) {
        summary.textContent = 'Sign in to see your donations.';
        return;
    }

    // Both donation tabs, the completed list and the person list come from the
    // server, so the numbers always agree with the pool.
    ensureFundToken().then(function(token) {
        if (!token && !getAppSessionToken()) {
            throw new Error('Sign in again to view your donation history.');
        }
        return Promise.all([
            getFund('/donations/' + user.id + '?source=manual'),
            getFund('/donations/' + user.id + '?source=auto'),
            getFund('/persons?user_id=' + user.id),
            getFund('/completed?userId=' + user.id)
        ]);
    }).then(function(res) {
        if (!res[0].success || !res[1].success || !res[3].success) {
            throw new Error(res.find(function(item, index) {
                return (index === 0 || index === 1 || index === 3) && !item.success;
            }).message || 'Could not load your donations.');
        }
        const direct = (res[0] && res[0].success && res[0].data) || [];
        const gaming = (res[1] && res[1].success && res[1].data) || [];
        fundPersonList = (res[2] && res[2].success && res[2].data) || [];
        fundCompletedCauses = (res[3] && res[3].success && res[3].data) || [];
        // Kept so the Completed tab can offer this player's own receipts
        fundDonations = direct.concat(gaming);

        renderDonationRows(list, direct, 'direct');
        renderDonationRows(document.getElementById('myGamingDonationsList'), gaming, 'gaming');
        renderPersonList();
        renderCompletedCauses();

        const directTotal = direct.reduce(function(s, d) { return s + d.amount; }, 0);
        const gamingTotal = gaming.reduce(function(s, d) { return s + d.amount; }, 0);
        summary.innerHTML =
            '<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">' +
                '<div style="background: rgba(255,20,147,0.12); border: 1px solid rgba(255,20,147,0.3); border-radius: 10px; padding: 10px; text-align: center;">' +
                    '<div style="color: #FF69B4; font-size: 0.58rem; font-weight: 600;">DIRECT</div>' +
                    '<div style="color: #FFD700; font-size: 1rem; font-weight: 700;">' + directTotal.toLocaleString() + ' ETB</div>' +
                '</div>' +
                '<div style="background: rgba(0,229,255,0.12); border: 1px solid rgba(0,229,255,0.3); border-radius: 10px; padding: 10px; text-align: center;">' +
                    '<div style="color: #00E5FF; font-size: 0.58rem; font-weight: 600;">BY GAMING</div>' +
                    '<div style="color: #FFD700; font-size: 1rem; font-weight: 700;">' + gamingTotal.toLocaleString() + ' ETB</div>' +
                '</div>' +
            '</div>';
}).catch(function(err) {
        summary.textContent = err && err.message ? err.message : 'Could not load your donations.';
    });

    // Initialize user chat socket for real-time messages
    if (user) {
        ensureUserChatSocket(user.id).catch(function() {
            // Socket unavailable, will fall back to polling
        });
    }
};

window.closeMyDonationsPopup = function() {
    const popup = document.getElementById('myDonationsPopup');
    if (popup) popup.style.display = 'none';
    // Leaving the chat room stops live messages arriving while the popup is shut
    if (fundChatSocket && fundSelectedCauseId) {
        fundChatSocket.emit('leaveFundChat', { causeId: fundSelectedCauseId });
    }
    // Also leave user chat
    if (fundUserChatSocket && fundUserChatSocket.__userId) {
        fundUserChatSocket.emit('leaveFundUserChat', { userId: fundUserChatSocket.__userId });
    }
    // Close user chat if open
    closeMessagesChat();
};

// ===== COMPLETED CAUSES =====
// The Completed tab lists every cause that has reached its goal, so a donor can
// see what their money finished and pull the receipts for it.
function renderCompletedCauses() {
    const container = document.getElementById('fundCompletedList');
    if (!container) return;

    if (!fundCompletedCauses.length) {
        renderDonationRows(container, [], 'completed');
        return;
    }

    container.innerHTML = fundCompletedCauses.map(function(c) {
        const meta = FUND_CATEGORIES[c.category] || FUND_CATEGORIES.healthy;
        const mine = Number(c.my_total) || 0;
        const count = Number(c.my_count) || 0;

        // Receipts are per donation, so offer them from this player's own
        // contributions to this cause.
        const receipts = fundDonations
            .filter(function(d) { return String(d.cause_id) === String(c.cause_id); })
            .map(function(d) {
                return '<button class="fund-receipt-btn" onclick="downloadFundReceipt(' + d.id + ', this)" ' +
                    'title="Download PDF receipt">PDF</button>';
            }).join('');

        return '<div class="fund-donation-row completed">' +
            '<div class="fund-donation-icon">' + (c.icon || meta.icon || '&#127881;') + '</div>' +
            '<div class="fund-donation-info">' +
                '<div class="fund-donation-name">' + escapeFundText(c.cause_name) + '</div>' +
                '<div class="fund-donation-done">&#10003; Goal completed \u00B7 ' +
                    formatFundMoney(c.raised) + ' of ' + formatFundMoney(c.goal) + ' ETB</div>' +
                '<div class="fund-donation-date">You gave ' + formatFundMoney(mine) + ' ETB here' +
                    (count ? ' across ' + count + ' donation' + (count === 1 ? '' : 's') : '') + '</div>' +
                (receipts ? '<div class="fund-donation-receipts">' + receipts + '</div>' : '') +
            '</div>' +
            '<div class="fund-donation-right">' +
                '<div class="fund-donation-amount">' + formatFundMoney(c.goal) + ' ETB</div>' +
            '</div>' +
        '</div>';
    }).join('');
}

window.switchFundTab = function(tab) {
    fundActiveTab = tab;
    fundChatTabActive = (tab === 'chat');
    fundMessagesTabActive = (tab === 'messages');

    ['direct', 'gaming', 'completed', 'person', 'messages', 'chat', 'notifications'].forEach(function(name) {
        const panel = document.getElementById('fundTabPanel-' + name);
        const btn = document.getElementById('fundTab-' + name);
        const on = name === tab;
        if (panel) panel.style.display = on ? (name === 'direct' || name === 'gaming' || name === 'completed' ? 'block' : 'flex') : 'none';
        if (btn) {
            btn.style.background = on
                ? 'linear-gradient(135deg, #FFD700, #FF8C00)'
                : 'rgba(255,255,255,0.07)';
            btn.style.color = on ? '#2a1500' : 'rgba(255,255,255,0.7)';
        }
    });

    if (tab === 'person') renderPersonList();
    if (tab === 'messages') loadUserConversations();
    if (tab === 'chat') {
        if (fundSelectedCauseId) openFundChat(fundSelectedCauseId);
        else renderChatPlaceholder('Pick a person in the Persons tab first.');
    }
    if (tab === 'completed') renderCompletedCauses();
    if (tab === 'notifications') loadFundNotifications();
    renderFundUnread();
};

function renderDonationRows(container, rows, kind) {
    if (!container) return;

    if (!rows || rows.length === 0) {
        container.innerHTML = kind === 'gaming'
            ? '<div class="fund-empty-state"><div class="icon">&#127918;</div><p>No donations from playing yet</p>' +
              '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Turn on auto-funding to start giving while you play.</p></div>'
            : kind === 'completed'
            ? '<div class="fund-empty-state"><div class="icon">&#127881;</div><p>No completed goals yet</p>' +
              '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Causes appear here once they reach their goal.</p></div>'
            : '<div class="fund-empty-state"><div class="icon">&#128149;</div><p>No direct donations yet</p>' +
              '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Open a cause card and donate.</p></div>';
        return;
    }

    container.innerHTML = rows.map(function(d) {
        const meta = FUND_CATEGORIES[d.category] || FUND_CATEGORIES.healthy;
        // A gaming donation is split across causes, so show what it was made of
        let detail = escapeFundText(formatFundDate(d.created_at));
        if (kind === 'gaming') {
            const parts = [];
            if (d.win_share) parts.push('Win share: ' + formatFundMoney(d.win_share));
            if (d.stake_share) parts.push('Stake share: ' + formatFundMoney(d.stake_share));
            if (parts.length) detail = parts.join(' \u00B7 ');
        }

        // Once a cause has hit its goal the gaming row says so and offers the
        // same receipt as a direct donation.
        const done = !!d.cause_completed;
        const doneFlag = done
            ? '<div class="fund-donation-done">&#10003; Goal completed</div>'
            : '';

        return '<div class="fund-donation-row' + (done ? ' completed' : '') + '">' +
            '<div class="fund-donation-icon">' + (meta.icon || '&#128149;') + '</div>' +
            '<div class="fund-donation-info">' +
                '<div class="fund-donation-name">' + escapeFundText(d.cause_name) + '</div>' +
                '<div class="fund-donation-date">' + detail + '</div>' +
                doneFlag +
                (d.note ? '<div class="fund-donation-note">"' + escapeFundText(d.note) + '"</div>' : '') +
            '</div>' +
            '<div class="fund-donation-right">' +
                '<div class="fund-donation-amount">' + formatFundMoney(d.amount) + ' ETB</div>' +
                '<button class="fund-receipt-btn" onclick="downloadFundReceipt(' + d.id + ', this)" ' +
                    'title="Download PDF receipt">PDF</button>' +
            '</div>' +
        '</div>';
    }).join('');
}

// Receipts are PDF only, built by the server from the stored donation, so the
// document can never disagree with the ledger.
window.downloadFundReceipt = function(donationId, btn) {
    if (btn) { btn.disabled = true; btn.textContent = '...'; }

    ensureFundToken().then(function() {
        const token = getFundToken();
        const session = getAppSessionToken();
        if (!token && !session) throw new Error('Please sign in again to download a receipt');

        const auth = token ? 'token=' + encodeURIComponent(token)
                           : 'session=' + encodeURIComponent(session);
        const url = FUND_API + '/receipt/' + donationId + '?' + auth;

        // A plain navigation would unload the page, so pull the file down and
        // hand it to the browser as a download instead.
        return fetch(url).then(function(r) {
            if (!r.ok) {
                return r.json().catch(function() { return {}; }).then(function(j) {
                    throw new Error(j.message || 'Could not download the receipt');
                });
            }
            return r.blob();
        }).then(function(blob) {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'fund-receipt-' + donationId + '.pdf';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(function() { URL.revokeObjectURL(link.href); }, 2000);
        });
    }).catch(function(err) {
        showFundToast((err && err.message) || 'Could not download the receipt');
    }).then(function() {
        if (btn) { btn.disabled = false; btn.textContent = 'PDF'; }
    });
};

// ===== PERSON SWITCHER =====
function renderPersonList() {
    const wrap = document.getElementById('fundPersonList');
    if (!wrap) return;

    if (!fundPersonList.length) {
        wrap.innerHTML = '<div class="fund-empty-state"><p>Loading people...</p></div>';
        return;
    }

    const statusColor = { active: '#00FF88', busy: '#FFD700', pending: '#FF9800' };

    wrap.innerHTML = fundPersonList.map(function(p) {
        const meta = FUND_CATEGORIES[p.category] || FUND_CATEGORIES.healthy;
        const pct = getFundPercent({ goal: p.goal, raised: p.raised });
        const selected = String(p.cause_id) === String(fundSelectedCauseId);
        const unread = getFundUnread(p.cause_id);
        return '<div data-fund-person="' + p.cause_id + '" onclick="selectFundPerson(' + p.cause_id + ')" ' +
            'style="position: relative; display: flex; align-items: center; gap: 10px; padding: 10px; margin-bottom: 6px; border-radius: 10px; cursor: pointer; border: 1px solid ' +
            (selected ? 'rgba(255,215,0,0.6)' : 'rgba(255,255,255,0.08)') + '; background: ' +
            (selected ? 'rgba(255,215,0,0.1)' : 'rgba(255,255,255,0.03)') + ';">' +
            '<div style="font-size: 1.4rem;">' + (meta.icon || '&#128100;') + '</div>' +
            '<div style="flex: 1; min-width: 0;">' +
                '<div style="color: #FFD700; font-size: 0.78rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' +
                    escapeFundText(p.contact_name || 'Unassigned') + '</div>' +
                '<div style="color: rgba(255,255,255,0.45); font-size: 0.62rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' +
                    escapeFundText(p.cause_name) + '</div>' +
            '</div>' +
            '<div style="text-align: right;">' +
                '<div style="color: ' + (statusColor[p.contact_status] || '#888') + '; font-size: 0.6rem; font-weight: 700; text-transform: uppercase;">' +
                    escapeFundText(p.contact_status || 'unknown') + '</div>' +
                '<div style="color: rgba(255,255,255,0.4); font-size: 0.6rem;">' + pct + '%</div>' +
            '</div>' +
        '</div>';
    }).join('');
}

window.selectFundPerson = function(causeId) {
    fundSelectedCauseId = causeId;
    renderPersonList();
    renderPersonDetail();
    // Opening a person from the switcher drops you straight into the chat
    switchFundTab('chat');
};

function renderPersonDetail() {
    const wrap = document.getElementById('fundPersonDetail');
    if (!wrap) return;

    const p = fundPersonList.find(function(x) { return String(x.cause_id) === String(fundSelectedCauseId); });
    if (!p) {
        wrap.innerHTML = '<p style="color: rgba(255,255,255,0.4); font-size: 0.72rem; text-align: center; padding: 10px;">Select a person to see their status and history.</p>';
        return;
    }

    const percent = getFundPercent({ goal: p.goal, raised: p.raised });
    const remaining = Math.max(0, (p.goal || 0) - (p.raised || 0));

    wrap.innerHTML =
        '<div style="color: #FFD700; font-size: 0.85rem; font-weight: 700; margin-bottom: 4px;">' + escapeFundText(p.contact_name || 'Unassigned') + '</div>' +
        '<div style="color: rgba(255,255,255,0.5); font-size: 0.68rem; margin-bottom: 8px;">' +
            escapeFundText(p.contact_phone || 'No phone') +
            (p.contact_note ? ' \u00B7 ' + escapeFundText(p.contact_note) : '') +
        '</div>' +
        '<div style="color: rgba(255,255,255,0.7); font-size: 0.7rem; margin-bottom: 6px;">' +
            'Status: <b style="color: #00FF88;">' + escapeFundText(p.contact_status || 'unknown') + '</b> \u00B7 ' +
            formatFundAmount(p.raised) + ' of ' + formatFundAmount(p.goal) + ' ETB (' + percent + '%)' +
        '</div>' +
        '<div class="fund-cause-progress-bar" style="margin-bottom: 8px;">' +
            '<div class="fund-cause-progress-fill" style="width: ' + percent + '%; background: linear-gradient(90deg, #FFD700, #FF8C00);"></div>' +
        '</div>' +
        '<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; font-size: 0.62rem; text-align: center;">' +
            '<div style="background: rgba(255,255,255,0.05); border-radius: 8px; padding: 6px;">' +
                '<div style="color: rgba(255,255,255,0.45);">Direct</div>' +
                '<div style="color: #FF69B4; font-weight: 700;">' + formatFundAmount(p.direct_total) + '</div></div>' +
            '<div style="background: rgba(255,255,255,0.05); border-radius: 8px; padding: 6px;">' +
                '<div style="color: rgba(255,255,255,0.45);">Gaming</div>' +
                '<div style="color: #00E5FF; font-weight: 700;">' + formatFundAmount(p.gaming_total) + '</div></div>' +
            '<div style="background: rgba(255,255,255,0.05); border-radius: 8px; padding: 6px;">' +
                '<div style="color: rgba(255,255,255,0.45);">Yours</div>' +
                '<div style="color: #FFD700; font-weight: 700;">' + formatFundAmount(p.my_total) + '</div></div>' +
        '</div>';
}

// ===== CHAT =====
function getFundUnread(causeId) {
    return fundUnread[String(causeId)] || 0;
}

function getFundTotalUnread() {
    return Object.keys(fundUnread).reduce(function(sum, id) {
        return sum + (fundUnread[id] || 0);
    }, 0);
}

function bumpFundUnread(causeId) {
    const key = String(causeId);
    fundUnread[key] = (fundUnread[key] || 0) + 1;
    renderFundUnread();
}

// Only the chat that is actually on screen counts as read.
function markFundChatRead() {
    if (!fundSelectedCauseId) return;
    const key = String(fundSelectedCauseId);
    if (fundUnread[key]) {
        delete fundUnread[key];
        renderFundUnread();
    }
    if (fundChatTabActive) renderPersonList();
}

function resetFundUnread() {
    fundUnread = {};
    renderFundUnread();
}

// A message only goes to the badge when its chat is not the one being watched.
function fundChatIsVisible(causeId) {
    return fundChatTabActive && String(fundSelectedCauseId) === String(causeId);
}

function renderFundUnread() {
    const total = getFundTotalUnread();

    // The My Donations button, so unread mail is visible from anywhere
    const btn = document.getElementById('fundMyDonationsBtn');
    if (btn) {
        let badge = btn.querySelector('.fund-unread-total');
        if (!badge && total > 0) {
            badge = document.createElement('span');
            badge.className = 'fund-unread-total';
            btn.appendChild(badge);
        }
        if (badge) {
            badge.textContent = total > 99 ? '99+' : String(total);
            badge.style.display = total > 0 ? 'inline-flex' : 'none';
        }
    }

    // The chat tab, next to its label
    const chatTab = document.getElementById('fundTab-chat');
    if (chatTab) {
        let badge = chatTab.querySelector('.fund-unread-badge');
        if (!badge && total > 0) {
            badge = document.createElement('span');
            badge.className = 'fund-unread-badge';
            chatTab.appendChild(badge);
        }
        if (badge) {
            badge.textContent = total > 99 ? '99+' : String(total);
            badge.style.display = total > 0 ? 'inline-flex' : 'none';
        }
    }

    // One badge per person in the switcher
    document.querySelectorAll('#fundPersonList [data-fund-person]').forEach(function(row) {
        const n = getFundUnread(row.getAttribute('data-fund-person'));
        let badge = row.querySelector('.fund-unread-dot');
        if (!badge && n > 0) {
            badge = document.createElement('span');
            badge.className = 'fund-unread-dot';
            row.appendChild(badge);
        }
        if (badge) {
            badge.textContent = n > 99 ? '99+' : String(n);
            badge.style.display = n > 0 ? 'inline-flex' : 'none';
        }
    });

    // Badge on Messages tab for person-to-person messages
    renderUserUnreadBadges();
}

function renderChatPlaceholder(text) {
    const log = document.getElementById('fundChatLog');
    const header = document.getElementById('fundChatHeader');
    if (header) header.textContent = '';
    if (log) {
        log.innerHTML = '<div class="fund-empty-state"><div class="icon">&#128172;</div>' +
            '<p style="font-size: 0.75rem; color: rgba(255,255,255,0.4);">' + escapeFundText(text) + '</p></div>';
    }
}

window.openFundChat = function(causeId) {
    const p = fundPersonList.find(function(x) { return String(x.cause_id) === String(causeId); });
    const header = document.getElementById('fundChatHeader');
    const log = document.getElementById('fundChatLog');
    const errorEl = document.getElementById('fundChatError');
    if (!header || !log) return;

    if (errorEl) { errorEl.style.display = 'none'; errorEl.textContent = ''; }

    header.innerHTML = '<b style="color: #FFD700;">' + escapeFundText(p ? (p.contact_name || 'Unassigned') : 'Contact') + '</b>' +
        (p ? ' \u00B7 ' + escapeFundText(p.cause_name) : '') +
        ' \u00B7 <span style="color: #00FF88;" id="fundChatLiveDot">live</span>';

    // Leave the previous room before joining the new one
    if (fundChatSocket && fundChatSocket.__causeId && String(fundChatSocket.__causeId) !== String(causeId)) {
        fundChatSocket.emit('leaveFundChat', { causeId: fundChatSocket.__causeId });
    }
    fundSelectedCauseId = causeId;

    // Anything already waiting for this cause is now on screen
    markFundChatRead();

     getFund('/chat/' + causeId + '?user_id=' + (getFundUser() ? getFundUser().id : 0)).then(function(res) {
        fundChatMessages = (res && res.success && res.data) || [];
        renderChatLog();
    }).catch(function() {
        fundChatMessages = [];
        renderChatLog();
    });

    ensureFundChatSocket(causeId);
};

// The SPA injects this page with innerHTML, so a <script> tag inside it would
// never run. Load the Socket.IO client on demand instead.
let fundSocketLoading = null;
function loadFundSocketClient() {
    if (typeof io !== 'undefined') return Promise.resolve(true);
    if (fundSocketLoading) return fundSocketLoading;

    fundSocketLoading = new Promise(function(resolve) {
        var script = document.createElement('script');
        script.src = '/socket.io/socket.io.js';
        script.onload = function() { resolve(typeof io !== 'undefined'); };
        script.onerror = function() {
            console.warn('Fund chat: Socket.IO client unavailable, live messages off');
            resolve(false);
        };
        document.head.appendChild(script);
    });
    return fundSocketLoading;
}

function ensureFundChatSocket(causeId) {
    return loadFundSocketClient().then(function(ok) {
        // Without the client the chat still works over plain HTTP requests,
        // it just will not receive replies live.
        if (!ok) return;

        if (!fundChatSocket) {
            fundChatSocket = io();

            fundChatSocket.on('fundChatMessage', function(msg) {
                // Anything for a cause we are not watching is unread mail
                if (!fundChatIsVisible(msg.cause_id)) {
                    bumpFundUnread(msg.cause_id);
                    return;
                }
                // Skip a message we already have from the stored history
                const known = fundChatMessages.some(function(m) {
                    return m.body === msg.body && m.direction === msg.direction && String(m.sender_name) === String(msg.sender_name);
                });
                if (known) return;
                fundChatMessages.push(msg);
                renderChatLog();
            });

            fundChatSocket.on('disconnect', function() {
                const dot = document.getElementById('fundChatLiveDot');
                if (dot) { dot.textContent = 'offline'; dot.style.color = '#ff6b6b'; }
            });

            fundChatSocket.on('connect', function() {
                const dot = document.getElementById('fundChatLiveDot');
                if (dot) { dot.textContent = 'live'; dot.style.color = '#00FF88'; }
            });

            // Set up fund completion and notification handlers
            setupFundCompletedHandler();
        }

        if (String(fundChatSocket.__causeId) !== String(causeId)) {
            fundChatSocket.emit('joinFundChat', { causeId: causeId });
            fundChatSocket.__causeId = causeId;
        }
    });
}
function setupFundCompletedHandler() {
    if (!fundChatSocket) return;
    
    fundChatSocket.on('fundCompleted', function(data) {
        console.log('🎉 [FUND] Received fundCompleted event:', data);
        
        // Add system message to chat if we're in that cause's chat
        if (fundSelectedCauseId && String(fundSelectedCauseId) === String(data.causeId)) {
            const sysMsg = {
                id: Date.now(),
                cause_id: data.causeId,
                body: data.message,
                sender_name: 'System',
                sender_id: 0,
                direction: 'system',
                created_at: new Date().toISOString()
            };
            fundChatMessages.push(sysMsg);
            renderChatLog();
        }
        
        // Show toast notification
        showFundToast(data.message);
        
        // Refresh notifications tab if open
        if (fundActiveTab === 'notifications') {
            loadFundNotifications();
        }
        
        // Refresh cause cards to show completed status
        refreshAfterFundChange();
    });
    
    // Handle fundNotification events (personal notifications)
    fundChatSocket.on('fundNotification', function(notification) {
        console.log('📬 [FUND] Received notification:', notification);
        
        // Show toast
        showFundToast(notification.message);
        
        // Refresh notifications tab if open
        if (fundActiveTab === 'notifications') {
            loadFundNotifications();
        }
        
        // Update unread badge
        renderFundUnread();
    });
}

// Load and render fund notifications
function loadFundNotifications() {
    const user = getFundUser();
    const list = document.getElementById('fundNotificationsList');
    if (!user || !list) return;
    
    list.innerHTML = '<div style="text-align: center; padding: 20px; color: rgba(255,255,255,0.4);">Loading notifications...</div>';
    
    getFund('/notifications/' + user.id).then(function(res) {
        if (!res || !res.success) {
            list.innerHTML = '<div class="fund-empty-state"><p>Failed to load notifications</p></div>';
            return;
        }
        
        const notifications = res.data || [];
        
        if (notifications.length === 0) {
            list.innerHTML = '<div class="fund-empty-state"><div class="icon">🔔</div><p>No notifications yet</p><p style="font-size: 0.72rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Completion alerts will appear here</p></div>';
            return;
        }
        
        list.innerHTML = notifications.map(function(n) {
            const isRead = n.read;
            const roleIcon = n.role === 'causer' ? '🎯' : '💝';
            const roleColor = n.role === 'causer' ? '#FFD700' : '#FF1493';
            
            return '<div class="fund-notification-row' + (isRead ? ' read' : ' unread') + '" data-notification-id="' + n.id + '" style="display: flex; gap: 10px; padding: 12px; background: ' + (isRead ? 'rgba(255,255,255,0.03)' : 'rgba(255, 215, 0, 0.08)') + '; border: 1px solid ' + (isRead ? 'rgba(255,255,255,0.08)' : 'rgba(255,215,0,0.3)') + '; border-radius: 10px;">' +
                '<div style="font-size: 1.5rem; flex-shrink: 0;">' + roleIcon + '</div>' +
                '<div style="flex: 1; min-width: 0;">' +
                    '<div style="color: ' + roleColor + '; font-weight: 700; font-size: 0.8rem; margin-bottom: 4px;">' + escapeFundText(n.cause_name) + '</div>' +
                    '<div style="color: rgba(255,255,255,0.7); font-size: 0.72rem; margin-bottom: 4px;">' + escapeFundText(n.message) + '</div>' +
                    '<div style="color: rgba(255,255,255,0.4); font-size: 0.6rem;">' + formatFundDate(n.created_at) + '</div>' +
                '</div>' +
                (!isRead ? '<button onclick="markNotificationRead(' + n.id + ', this)" style="padding: 4px 10px; background: #00FF88; border: none; border-radius: 5px; color: #000; font-size: 0.65rem; font-weight: 700; cursor: pointer;">Mark Read</button>' : '<span style="color: #00FF88; font-size: 0.65rem; font-weight: 600; align-self: center;">✓ Read</span>') +
            '</div>';
        }).join('');
    }).catch(function() {
        list.innerHTML = '<div class="fund-empty-state"><p>Error loading notifications</p></div>';
    });
}

// Mark notification as read
window.markNotificationRead = function(notificationId, btn) {
    const user = getFundUser();
    if (!user) return;
    
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    
    postFund('/notifications/' + notificationId + '/read', {})
        .then(function(res) {
            if (res && res.success) {
                loadFundNotifications();
                renderFundUnread();
            } else {
                showFundToast('Failed to mark as read');
            }
        })
        .catch(function() {
            showFundToast('Error marking as read');
        })
        .then(function() {
            if (btn) { btn.disabled = false; btn.textContent = 'Mark Read'; }
        });
};

// Mark all notifications as read
window.markAllNotificationsRead = function() {
    const user = getFundUser();
    if (!user) return;
    
    // For now, just reload - in a full implementation, we'd call a bulk endpoint
    showFundToast('Use "Mark Read" on each notification');
};

function renderChatLog() {
    const log = document.getElementById('fundChatLog');
    if (!log) return;

    if (!fundChatMessages.length) {
        log.innerHTML = '<div class="fund-empty-state"><div class="icon">&#128172;</div>' +
            '<p>No messages yet</p>' +
            '<p style="font-size: 0.72rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Say hello to the person behind this cause.</p></div>';
        return;
    }

    log.innerHTML = fundChatMessages.map(function(m) {
        const mine = m.direction === 'to_contact';
        return '<div style="max-width: 80%; align-self: ' + (mine ? 'flex-end' : 'flex-start') + '; background: ' +
            (mine ? 'linear-gradient(135deg, #FFD700, #FF8C00); color: #2a1500' : 'rgba(255,255,255,0.1); color: #fff') +
            '; padding: 8px 11px; border-radius: 12px; font-size: 0.76rem;">' +
            '<div style="font-size: 0.6rem; font-weight: 700; opacity: 0.7; margin-bottom: 2px;">' +
                escapeFundText(mine ? 'You' : (m.sender_name || 'Contact')) + '</div>' +
            escapeFundText(m.body) +
            '<div style="font-size: 0.55rem; opacity: 0.6; margin-top: 3px; text-align: right;">' +
                escapeFundText(formatFundDate(m.created_at)) + '</div>' +
        '</div>';
    }).join('');

    log.scrollTop = log.scrollHeight;
}

window.sendFundChat = function() {
    const input = document.getElementById('fundChatInput');
    const errorEl = document.getElementById('fundChatError');
    const btn = document.getElementById('fundChatSend');
    if (!input || !fundSelectedCauseId) return;

    const body = input.value.trim();
    if (!body) return;

    const user = getFundUser();

    const fail = function(msg) {
        if (errorEl) { errorEl.textContent = msg; errorEl.style.display = 'block'; }
    };

    if (!user) return fail('Sign in to send a message.');

    // The password is only needed once, at sign-in. If this browser has no
    // session to send, say so plainly instead of letting the server answer
    // with a request for a username and password.
    if (!getFundToken() && !getAppSessionToken() && !getCachedFundCredentials().username) {
        return fail('Your session has ended. Please sign in again to send a message.');
    }

    if (btn) btn.disabled = true;
    input.value = '';

    // The first message of a session trades the cached password for a signed
    // token; every message after that carries only the token.
    ensureFundToken().then(function() {
        return postFund('/chat/' + fundSelectedCauseId, fundAuthBody({ body: body }));
    }).then(function(res) {
        if (!res || !res.success) throw new Error((res && res.message) || 'Could not send message');
        // The socket pushes it to us too, but add it here so the message shows
        // even if the socket is unavailable.
        const already = fundChatMessages.some(function(m) { return m.id === res.message.id; });
        if (!already) {
            fundChatMessages.push(res.message);
            renderChatLog();
        }
        markFundChatRead();
    }).catch(function(err) {
        input.value = body;   // give the text back so it is not lost
        fail(err && err.message ? err.message : 'Could not send message');
}).then(function() {
        if (btn) btn.disabled = false;
    });
};

// ===== PERSON-TO-PERSON MESSAGING =====

function loadUserConversations() {
    const user = getFundUser();
    const list = document.getElementById('fundMessagesList');
    const chat = document.getElementById('fundMessagesChat');
    if (!list) return;

    // Hide chat, show conversation list
    if (chat) chat.style.display = 'none';
    list.style.display = 'flex';
    list.innerHTML = '<div style="text-align: center; padding: 20px; color: rgba(255,255,255,0.4);">Loading messages...</div>';

    if (!user) {
        list.innerHTML = '<div class="fund-empty-state"><p>Sign in to see your messages.</p></div>';
        return;
    }

    getFund('/user-messages/conversations/' + user.id).then(function(res) {
        if (!res || !res.success) {
            list.innerHTML = '<div class="fund-empty-state"><p>Failed to load conversations.</p></div>';
            return;
        }
        fundUserConversations = res.data || [];
        renderUserConversations();
    }).catch(function() {
        list.innerHTML = '<div class="fund-empty-state"><p>Failed to load conversations.</p></div>';
    });
}

function renderUserConversations() {
    const list = document.getElementById('fundMessagesList');
    if (!list) return;

    if (!fundUserConversations.length) {
        list.innerHTML = '<div class="fund-empty-state"><div class="icon">💬</div><p>No messages yet</p><p style="font-size: 0.72rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Your conversations will appear here</p></div>';
        return;
    }

    list.innerHTML = fundUserConversations.map(function(conv) {
        const unread = conv.unread_count || 0;
        const time = conv.last_message_time ? formatFundDate(conv.last_message_time) : '';
        return '<div data-fund-user="' + conv.user_id + '" onclick="openUserChat(' + conv.user_id + ')" ' +
            'style="position: relative; display: flex; align-items: center; gap: 10px; padding: 12px; margin-bottom: 4px; border-radius: 10px; cursor: pointer; border: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.03); transition: all 0.2s ease;" ' +
            'onmouseover="this.style.background=\'rgba(255,215,0,0.08)\'; this.style.borderColor=\'rgba(255,215,0,0.3)\'" ' +
            'onmouseout="this.style.background=\'rgba(255,255,255,0.03)\'; this.style.borderColor=\'rgba(255,255,255,0.08)\'">' +
            '<div style="width: 40px; height: 40px; border-radius: 50%; background: linear-gradient(135deg, #FFD700, #FF8C00); display: flex; align-items: center; justify-content: center; color: #2a1500; font-weight: 700; font-size: 1.1rem; flex-shrink: 0;">' +
                (conv.fullname ? conv.fullname.charAt(0).toUpperCase() : '?') +
            '</div>' +
            '<div style="flex: 1; min-width: 0;">' +
                '<div style="display: flex; align-items: center; gap: 8px;">' +
                    '<span style="color: #FFD700; font-size: 0.8rem; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' + escapeFundText(conv.fullname || 'Unknown') + '</span>' +
                    (unread > 0 ? '<span style="background: #ff4444; color: white; border-radius: 10px; padding: 2px 8px; font-size: 0.6rem; font-weight: 700; flex-shrink: 0;">' + (unread > 99 ? '99+' : unread) + '</span>' : '') +
                '</div>' +
                '<div style="color: rgba(255,255,255,0.45); font-size: 0.65rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' + time + '</div>' +
            '</div>' +
        '</div>';
    }).join('');
}

window.openUserChat = function(userId) {
    const user = getFundUser();
    const conv = fundUserConversations.find(function(c) { return String(c.user_id) === String(userId); });
    const list = document.getElementById('fundMessagesList');
    const chat = document.getElementById('fundMessagesChat');
    const header = document.getElementById('fundMessagesChatHeader');
    const log = document.getElementById('fundMessagesChatLog');
    const errorEl = document.getElementById('fundMessagesChatError');
    if (!chat || !header || !log) return;

    if (errorEl) { errorEl.style.display = 'none'; errorEl.textContent = ''; }

    // Hide list, show chat
    if (list) list.style.display = 'none';
    chat.style.display = 'flex';

    fundSelectedUserId = userId;

    header.querySelector('span').textContent = conv ? escapeFundText(conv.fullname || 'Unknown') : 'Chat';
    header.querySelector('span').dataset.userId = userId;

    // Load messages
    if (user) {
        getFund('/user-messages/' + user.id + '/' + userId + '?limit=100').then(function(res) {
            fundUserChatMessages = (res && res.success && res.data) || [];
            renderUserChatLog();
            // Mark as read
            markUserChatRead(userId);
        }).catch(function() {
            fundUserChatMessages = [];
            renderUserChatLog();
        });
    }

    // Connect socket
    ensureUserChatSocket(userId);
};

window.closeMessagesChat = function() {
    const list = document.getElementById('fundMessagesList');
    const chat = document.getElementById('fundMessagesChat');
    if (chat) chat.style.display = 'none';
    if (list) list.style.display = 'flex';
    fundSelectedUserId = null;
    if (fundUserChatSocket) {
        fundUserChatSocket.emit('leaveFundUserChat', { userId: fundUserChatSocket.__userId });
    }
};

function renderUserChatLog() {
    const log = document.getElementById('fundMessagesChatLog');
    if (!log) return;

    const user = getFundUser();
    const myId = user ? user.id : 0;

    log.innerHTML = fundUserChatMessages.map(function(m) {
        const mine = Number(m.from_user_id) === myId;
        return '<div style="max-width: 80%; align-self: ' + (mine ? 'flex-end' : 'flex-start') + '; background: ' +
            (mine ? 'linear-gradient(135deg, #FFD700, #FF8C00); color: #2a1500' : 'rgba(255,255,255,0.1); color: #fff') +
            '; padding: 8px 11px; border-radius: 12px; font-size: 0.76rem;">' +
            '<div style="font-size: 0.6rem; font-weight: 700; opacity: 0.7; margin-bottom: 2px;">' +
                escapeFundText(mine ? 'You' : (m.sender_name || 'Unknown')) + '</div>' +
            escapeFundText(m.body) +
            '<div style="font-size: 0.55rem; opacity: 0.6; margin-top: 3px; text-align: right;">' +
                escapeFundText(formatFundDate(m.created_at)) + '</div>' +
            '</div>';
    }).join('');

    log.scrollTop = log.scrollHeight;
}

window.sendUserMessage = function() {
    const input = document.getElementById('fundMessagesChatInput');
    const errorEl = document.getElementById('fundMessagesChatError');
    const btn = document.getElementById('fundMessagesChatSend');
    if (!input || !fundSelectedUserId) return;

    const body = input.value.trim();
    if (!body) return;

    const user = getFundUser();

    const fail = function(msg) {
        if (errorEl) { errorEl.textContent = msg; errorEl.style.display = 'block'; }
    };

    if (!user) return fail('Sign in to send a message.');

    if (btn) btn.disabled = true;
    input.value = '';

    // Use the same auth as fund chat (token/session/credentials)
    ensureFundToken().then(function() {
        return postFund('/user-messages', fundAuthBody({ from_user_id: user.id, to_user_id: fundSelectedUserId, body: body }));
    }).then(function(res) {
        if (!res || !res.success) throw new Error((res && res.message) || 'Could not send message');
        const already = fundUserChatMessages.some(function(msg) { return msg.id === res.message.id; });
        if (!already) {
            fundUserChatMessages.push(res.message);
            renderUserChatLog();
        }
        markUserChatRead(fundSelectedUserId);
    }).catch(function(err) {
        input.value = body;
        fail(err && err.message ? err.message : 'Could not send message');
    }).then(function() {
        if (btn) btn.disabled = false;
    });
};

function markUserChatRead(userId) {
    const user = getFundUser();
    if (!user) return;

    // Clear unread for this conversation
    delete fundUserUnread[String(userId)];
    renderUserUnreadBadges();

    // Tell server to mark as read
    postFund('/user-messages/read', fundAuthBody({ user_id: user.id, other_user_id: userId })).catch(function() {
        // Ignore errors
    });
}

function bumpUserUnread(userId) {
    const key = String(userId);
    fundUserUnread[key] = (fundUserUnread[key] || 0) + 1;
    renderUserUnreadBadges();
}

function renderUserUnreadBadges() {
    // Badge on Messages tab
    const badge = document.getElementById('fundMessagesUnreadBadge');
    const total = Object.keys(fundUserUnread).reduce(function(sum, id) {
        return sum + (fundUserUnread[id] || 0);
    }, 0);

    if (badge) {
        badge.textContent = total > 99 ? '99+' : String(total);
        badge.style.display = total > 0 ? 'inline-flex' : 'none';
    }

    // Badge on conversation list items
    document.querySelectorAll('#fundMessagesList [data-fund-user]').forEach(function(row) {
        const n = fundUserUnread[row.getAttribute('data-fund-user')] || 0;
        let badgeEl = row.querySelector('.fund-user-unread');
        if (!badgeEl && n > 0) {
            badgeEl = document.createElement('span');
            badgeEl.className = 'fund-user-unread';
            badgeEl.style.cssText = 'background: #ff4444; color: white; border-radius: 10px; padding: 2px 8px; font-size: 0.6rem; font-weight: 700; flex-shrink: 0;';
            row.querySelector('div[style*="flex: 1"]').appendChild(badgeEl);
        }
        if (badgeEl) {
            badgeEl.textContent = n > 99 ? '99+' : String(n);
            badgeEl.style.display = n > 0 ? 'inline-flex' : 'none';
        }
    });
}

let fundUserSocketLoading = null;
function loadFundSocketClient() {
    if (typeof io !== 'undefined') return Promise.resolve(true);
    if (fundUserSocketLoading) return fundUserSocketLoading;

    fundUserSocketLoading = new Promise(function(resolve) {
        var script = document.createElement('script');
        script.src = '/socket.io/socket.io.js';
        script.onload = function() { resolve(typeof io !== 'undefined'); };
        script.onerror = function() {
            console.warn('Fund user chat: Socket.IO client unavailable, live messages off');
            resolve(false);
        };
        document.head.appendChild(script);
    });
    return fundUserSocketLoading;
}

function ensureUserChatSocket(userId) {
    return loadFundSocketClient().then(function(ok) {
        if (!ok) return;

        if (!fundUserChatSocket) {
            fundUserChatSocket = io();

            fundUserChatSocket.on('fundUserMessage', function(msg) {
                // If this message is for the currently open chat, show it
                if (String(msg.to_user_id) === String(fundSelectedUserId) || String(msg.from_user_id) === String(fundSelectedUserId)) {
                    const known = fundUserChatMessages.some(function(m) {
                        return m.id === msg.id;
                    });
                    if (!known) {
                        fundUserChatMessages.push(msg);
                        renderUserChatLog();
                    }
                    // Mark as read if we're viewing this chat
                    if (fundMessagesTabActive && fundSelectedUserId) {
                        markUserChatRead(fundSelectedUserId);
                    }
                } else {
                    // Not the current chat - bump unread
                    const otherId = String(msg.from_user_id) === String(getFundUser() ? getFundUser().id : 0) ? msg.to_user_id : msg.from_user_id;
                    bumpUserUnread(otherId);
                }
            });

            fundUserChatSocket.on('disconnect', function() {
                console.log('Fund user chat socket disconnected');
            });

            fundUserChatSocket.on('connect', function() {
                console.log('Fund user chat socket connected');
            });
        }

        const user = getFundUser();
        if (user && String(fundUserChatSocket.__userId) !== String(user.id)) {
            fundUserChatSocket.emit('joinFundUserChat', { userId: user.id });
            fundUserChatSocket.__userId = user.id;
        }

        // Join the specific conversation room
        if (userId && String(fundUserChatSocket.__chatUserId) !== String(userId)) {
            // We don't need a separate room for 1:1 chat, messages go to user rooms
        }
    });
}

// Also add a refresh function for the messages tab
window.refreshMessagesTab = function() {
    loadUserConversations();
};

// Load unread count on popup open
function loadUserUnreadCount() {
    const user = getFundUser();
    if (!user) return;
    getFund('/user-messages/unread/' + user.id).then(function(res) {
        if (res && res.success) {
            // We could show total unread somewhere
            console.log('Total unread messages:', res.unread);
        }
    }).catch(function() {});
}

window.openMyFundAmountPopup = function() {
    const popup = document.getElementById('myFundAmountPopup');
    const summary = document.getElementById('myFundAmountSummary');
    const list = document.getElementById('myFundAmountList');
    if (!popup || !list) return;

    popup.style.display = 'flex';
    const user = getFundUser();
    if (!user) {
        summary.innerHTML = '<p style="color: rgba(255,255,255,0.6); font-size: 0.8rem;">Sign in to see your totals.</p>';
        list.innerHTML = '';
        return;
    }

    ensureFundToken().then(function(token) {
        if (!token && !getAppSessionToken()) {
            throw new Error('Sign in again to view your donation totals.');
        }
        return getFund('/donations/' + user.id);
    }).then(function(res) {
        if (!res || !res.success) throw new Error(res && res.message || 'Could not load your donation totals.');
        fundDonations = res.data || [];

        const total = fundDonations.reduce(function(s, d) { return s + d.amount; }, 0);
        const causes = {};
        fundDonations.forEach(function(d) {
            if (!causes[d.cause_id]) causes[d.cause_id] = { name: d.cause_name, category: d.category, total: 0, count: 0 };
            causes[d.cause_id].total += d.amount;
            causes[d.cause_id].count += 1;
        });
        const causeCount = Object.keys(causes).length;

        summary.innerHTML =
            '<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">' +
                '<div style="background: rgba(0, 255, 136, 0.12); border: 1px solid rgba(0, 255, 136, 0.3); border-radius: 10px; padding: 12px; text-align: center;">' +
                    '<div style="color: #00FF88; font-size: 0.6rem; font-weight: 600; margin-bottom: 4px;">Total Donated</div>' +
                    '<div style="color: #FFD700; font-size: 1.15rem; font-weight: 700;">' + total.toLocaleString() + ' ETB</div>' +
                '</div>' +
                '<div style="background: rgba(255, 215, 0, 0.12); border: 1px solid rgba(255, 215, 0, 0.3); border-radius: 10px; padding: 12px; text-align: center;">' +
                    '<div style="color: #FFD700; font-size: 0.6rem; font-weight: 600; margin-bottom: 4px;">Causes Supported</div>' +
                    '<div style="color: #FFD700; font-size: 1.15rem; font-weight: 700;">' + causeCount + '</div>' +
                '</div>' +
            '</div>';

        if (fundDonations.length === 0) {
            list.innerHTML =
                '<div class="fund-empty-state"><div class="icon">&#128176;</div><p>Nothing funded yet</p>' +
                '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Your totals will appear here.</p></div>';
            return;
        }

        const sorted = Object.keys(causes).map(function(k) { return causes[k]; })
            .sort(function(a, b) { return b.total - a.total; });

        list.innerHTML = sorted.map(function(item) {
            const meta = FUND_CATEGORIES[item.category] || FUND_CATEGORIES.healthy;
            return '<div class="fund-donation-row">' +
                '<div class="fund-donation-icon">' + meta.icon + '</div>' +
                '<div class="fund-donation-info">' +
                    '<div class="fund-donation-name">' + escapeFundText(item.name) + '</div>' +
                    '<div class="fund-donation-date">' + item.count + ' donation' + (item.count === 1 ? '' : 's') + ' \u00B7 ' + meta.label + '</div>' +
                '</div>' +
                '<div class="fund-donation-amount">' + formatFundMoney(item.total) + ' ETB</div>' +
            '</div>';
        }).join('');
    }).catch(function(err) {
        summary.textContent = err && err.message ? err.message : 'Could not load your donation totals.';
        list.innerHTML = '';
    });
};

window.closeMyFundAmountPopup = function() {
    const popup = document.getElementById('myFundAmountPopup');
    if (popup) popup.style.display = 'none';
};

function updateFundBadges() {
    const user = getFundUser();
    const countBadge = document.getElementById('fundMyDonationsCount');
    if (countBadge && user) {
        getFund('/donations/' + user.id).then(function(res) {
            countBadge.textContent = (res && res.success && res.data && res.data.length)
                ? '(' + res.data.length + ')' : '';
        }).catch(function() {});
    }

    const amountBadge = document.getElementById('fundAmountBadge');
    if (amountBadge) amountBadge.textContent = user && Number(user.balance) ? formatFundAmount(user.balance) + ' ETB' : '';
}

// ===== TOAST =====
function showFundToast(message) {
    const toast = document.createElement('div');
    toast.setAttribute('style', [
        'position: fixed', 'left: 50%', 'top: 18px', 'transform: translateX(-50%)',
        'background: linear-gradient(135deg, #FFD700, #FF8C00)',
        'color: #2a1500', 'font-weight: 700', 'font-size: 0.85rem',
        'padding: 12px 20px', 'border-radius: 12px',
        'box-shadow: 0 8px 24px rgba(0,0,0,0.4)',
        'z-index: 100100', 'max-width: 90vw', 'text-align: center'
    ].join('; '));
    toast.textContent = message;
    document.body.appendChild(toast);

    setTimeout(function() {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 3400);
}

// ===== REFERRAL HANDLING =====
let fundReferralCode = null;

function handleFundPageReferral() {
    var urlParams = new URLSearchParams(window.location.search);
    var causeId = urlParams.get('cause');
    var ref = urlParams.get('ref');
    var autoFundAction = urlParams.get('autofund');

    if (ref) {
        fundReferralCode = ref;
        try {
            sessionStorage.setItem('fundReferralCode', ref);
        } catch (e) { /* ignore */ }
        console.log('Fund page loaded with referral code:', ref);
    } else {
        try {
            fundReferralCode = sessionStorage.getItem('fundReferralCode');
        } catch (e) { /* ignore */ }
    }

    // If cause ID is in URL, try to open its detail popup
    // Uses retry in case causes haven't finished loading yet
    if (causeId && !autoFundAction) {
        var attempts = 0;
        var maxAttempts = 10;
        var waitInterval = 200;
        function tryOpenDetail() {
            var cause = findFundCause(causeId);
            if (cause) {
                openCauseDetailPopup(causeId);
            } else {
                attempts++;
                if (attempts < maxAttempts) {
                    setTimeout(tryOpenDetail, waitInterval);
                }
            }
        }
        tryOpenDetail();
    }
}

function consumeFundAutoAction() {
    var url = new URL(window.location.href);
    var action = url.searchParams.get('autofund');
    var causeId = url.searchParams.get('cause');
    if (!causeId || (action !== 'on' && action !== 'off')) return;

    url.searchParams.delete('autofund');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);

    var shouldEnable = action === 'on';
    if (isFundAutoOn(causeId) === shouldEnable) return;

    if (!findFundCause(causeId)) {
        showFundToast('That cause is no longer available for auto-funding.');
        return;
    }
    requestFundAutoToggle(causeId, shouldEnable);
}

// ===== PAGE LIFECYCLE =====
function initializeFundPage() {
    console.log('Initializing Fund page');
    loadFundAdminTelegramUrl();

    // Handle referral link parameters
    handleFundPageReferral();

    // Auto-open fund request popup if URL has #request hash (from profile popup)
    if (window.location.hash === '#request') {
        setTimeout(function() {
            window.openFundRequestPopup();
        }, 500);
    }

    // Draw immediately from localStorage cache (if any)
    mergePublishedCauses();
    window.setFundFilter('all');
    updateFundBadges();

    // Fetch published fund posts from main server (port 3000).
    // This returns admin-created posts with image, RTP rates, platform fee settings.
    // Do NOT fetch from /api/fund/causes to avoid showing seeded causes.
    fetchPublishedFundPosts()
        .then(function() {
            // Merge published posts into cause cache
            mergePublishedCauses();
            return loadFundAutoState();
        })
        .then(function() {
            renderFundCauseCards();
            renderFundTV();
            renderFundAutoBanner();
            consumeFundAutoAction();
        })
        .catch(function(err) {
            console.error('Fund page init error:', err);
            renderFundCauseCards();
            renderFundTV();
            renderFundAutoBanner();
            consumeFundAutoAction();
        });

    refreshFundPool();

    // Connect the chat socket as soon as the page opens, not only once the
    // chat tab is visited, otherwise a message that arrives while the popup is
    // shut would never raise its badge.
    ensureFundChatSocket();

    // Setup file input handlers for fund request popup
    setupFundRequestFileInputs();

    // Periodically refresh posts to pick up dashboard changes.
    window._fundAutoRefreshInterval = setInterval(function() {
        fetchPublishedFundPosts()
            .then(function() {
                mergePublishedCauses();
                renderFundCauseCards();
            })
            .catch(function(err) {
                console.warn('Auto-refresh failed:', err);
            });
    }, 5000);
}

function cleanupFundPage() {
    if (fundTVInterval) {
        clearInterval(fundTVInterval);
        fundTVInterval = null;
    }
    if (window._fundAutoRefreshInterval) {
        clearInterval(window._fundAutoRefreshInterval);
        window._fundAutoRefreshInterval = null;
    }
    fundDonateCause = null;
    fundCredentialState = null;
    fundAutoConfirmState = null;
    ['fundRequestPopup', 'causeDetailPopup'].forEach(id => {
        const popup = document.getElementById(id);
        if (popup && popup.parentElement === document.body && popup.classList.contains('fund-modal-portal')) {
            popup.remove();
        }
    });
}

// The router can append this file more than once in a session. A second copy
// must not start its own timers or register a second set of listeners, so only
// the first copy wires itself up.
if (window.__fundPageWired) {
    console.log('Fund page script already wired; skipping duplicate setup');
} else {
    window.__fundPageWired = true;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeFundPage);
    } else {
        initializeFundPage();
    }

    // SPA navigation
    window.addEventListener('pageLoaded', function(event) {
        if (event.detail && event.detail.page === 'fund') {
            console.log('Fund page loaded via router');
            setTimeout(initializeFundPage, 100);
        }
    });

    window.addEventListener('pageUnload', function(event) {
        if (event.detail && event.detail.page === 'fund') {
            cleanupFundPage();
        }
    });
}

// ===== FUND REQUEST POPUP =====
let fundRequestState = null;

window.openFundRequestPopup = function() {
    const popup = document.getElementById('fundRequestPopup');
    const form = document.getElementById('fundRequestForm');
    if (!popup || !form) return;

    popup.classList.add('fund-modal-portal');
    if (popup.parentElement !== document.body) document.body.appendChild(popup);

    // Reset form
    form.reset();
    document.getElementById('reqError').style.display = 'none';
    document.getElementById('reqSuccess').style.display = 'none';
    
    // Clear file name displays
    ['reqIdPdfName', 'reqPhotoPdfName', 'reqOptionalPdf1Name', 'reqOptionalPdf2Name', 'reqOptionalPdf3Name'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.style.display = 'none'; el.textContent = ''; }
    });

    // Pre-fill user info if available
    const user = getFundUser();
    if (user) {
        const nameParts = (user.fullname || user.username || '').split(' ');
        if (nameParts.length > 0) document.getElementById('reqFirstName').value = nameParts[0];
        if (nameParts.length > 1) document.getElementById('reqLastName').value = nameParts.slice(1).join(' ');
    }

    // The request is filed under the signed-in username and phone, so detect
    // both from the session and show them read-only. Set after form.reset().
    const usernameField = document.getElementById('reqUsername');
    const phoneField = document.getElementById('reqUserPhone');
    if (usernameField) {
        usernameField.value = (user && user.username) || '';
        usernameField.placeholder = user ? '' : 'Sign in to file a request';
    }
    if (phoneField) {
        phoneField.value = (user && user.phone) || '';
        phoneField.placeholder = user ? 'No phone on this account' : 'Sign in to file a request';
    }

    popup.style.display = 'flex';
    document.getElementById('reqFirstName').focus();
};

window.closeFundRequestPopup = function() {
    const popup = document.getElementById('fundRequestPopup');
    if (popup) popup.style.display = 'none';
    fundRequestState = null;
};

// File input handlers to show selected file names
function setupFundRequestFileInputs() {
    const fileInputs = [
        { id: 'reqIdPdf', nameId: 'reqIdPdfName' },
        { id: 'reqPhotoPdf', nameId: 'reqPhotoPdfName' },
        { id: 'reqOptionalPdf1', nameId: 'reqOptionalPdf1Name' },
        { id: 'reqOptionalPdf2', nameId: 'reqOptionalPdf2Name' },
        { id: 'reqOptionalPdf3', nameId: 'reqOptionalPdf3Name' }
    ];

    fileInputs.forEach(input => {
        const el = document.getElementById(input.id);
        const nameEl = document.getElementById(input.nameId);
        if (el && nameEl) {
            el.addEventListener('change', function() {
                if (this.files && this.files[0]) {
                    nameEl.textContent = 'Selected: ' + this.files[0].name;
                    nameEl.style.display = 'block';
                } else {
                    nameEl.style.display = 'none';
                    nameEl.textContent = '';
                }
            });
        }
    });
}

// Convert file to base64
function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// Submit fund request
window.submitFundRequest = async function() {
    const form = document.getElementById('fundRequestForm');
    const errorEl = document.getElementById('reqError');
    const successEl = document.getElementById('reqSuccess');
    const submitBtn = document.getElementById('reqSubmitBtn');

    // Validate required fields
    const firstName = document.getElementById('reqFirstName').value.trim();
    const lastName = document.getElementById('reqLastName').value.trim();
    const age = document.getElementById('reqAge').value;
    const sex = document.getElementById('reqSex').value;
    const city = document.getElementById('reqCity').value.trim();
    const nationality = document.getElementById('reqNationality').value.trim();
    const nationalId = document.getElementById('reqNationalId').value.trim();
    const category = document.getElementById('reqCategory').value;
    const reason = document.getElementById('reqReason').value.trim();
    const goalRaw = (document.getElementById('reqGoalAmount') || {}).value;
    const goal = parseFloat(goalRaw);

    // How the requester wants to receive the approved money once an admin
    // approves. Both are optional and default to 0.
    const gamingRaw = (document.getElementById('reqGamingAmount') || {}).value;
    const directRaw = (document.getElementById('reqDirectAmount') || {}).value;
    const gaming = !gamingRaw ? 0 : parseFloat(gamingRaw);
    const direct = !directRaw ? 0 : parseFloat(directRaw);
    const idPdfFile = document.getElementById('reqIdPdf').files[0];
    const photoPdfFile = document.getElementById('reqPhotoPdf').files[0];

    const fail = (msg) => {
        errorEl.textContent = msg;
        errorEl.style.display = 'block';
        successEl.style.display = 'none';
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '📋 Submit Request'; }
    };

    if (!firstName || !lastName) return fail('First name and last name are required');
    if (!age || age < 1 || age > 120) return fail('Valid age is required');
    if (!sex) return fail('Sex is required');
    if (!city) return fail('City is required');
    if (!nationality) return fail('Nationality is required');
    if (!nationalId) return fail('National ID number is required');
    if (!category) return fail('Fund category is required');
    if (!goalRaw || !isFinite(goal) || goal <= 0) return fail('A goal amount greater than 0 is required');
    if (!isFinite(gaming) || gaming < 0) return fail('Gaming amount must be 0 or more');
    if (!isFinite(direct) || direct < 0) return fail('Direct amount must be 0 or more');
    if (gaming > goal || direct > goal) return fail('Gaming and direct amounts cannot be more than the goal amount');
    if (gaming + direct > goal) return fail('Gaming plus direct cannot be more than the goal amount');
    if (!reason || reason.length < 20) return fail('Reason must be at least 20 characters');
    if (!idPdfFile) return fail('National ID PDF is required');
    if (!photoPdfFile) return fail('Photo PDF is required');
    if (idPdfFile.type !== 'application/pdf') return fail('National ID must be a PDF file');
    if (photoPdfFile.type !== 'application/pdf') return fail('Photo must be a PDF file');
    if (idPdfFile.size > 5 * 1024 * 1024) return fail('National ID PDF must be less than 5MB');
    if (photoPdfFile.size > 5 * 1024 * 1024) return fail('Photo PDF must be less than 5MB');

    // Check optional PDFs
    const optionalPdfs = [];
    for (let i = 1; i <= 3; i++) {
        const file = document.getElementById('reqOptionalPdf' + i).files[0];
        if (file) {
            if (file.type !== 'application/pdf') return fail('Optional document ' + i + ' must be a PDF file');
            if (file.size > 5 * 1024 * 1024) return fail('Optional document ' + i + ' must be less than 5MB');
            optionalPdfs.push(file);
        }
    }

    const user = getFundUser();
    if (!user) return fail('Please sign in to submit a request');

    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Submitting...'; }

    try {
        // Convert files to base64
        const [idPdfBase64, photoPdfBase64, ...optionalPdfsBase64] = await Promise.all([
            fileToBase64(idPdfFile),
            fileToBase64(photoPdfFile),
            ...optionalPdfs.map(fileToBase64)
        ]);

        // Submit to server
        const res = await fetch('/api/fund/requests/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: user.id,
                username: user.username,
                firstName: firstName,
                lastName: lastName,
                age: parseInt(age),
                sex: sex,
                city: city,
                nationality: nationality,
                nationalId: nationalId,
                category: category,
                reason: reason,
                goalAmount: goal,
                gamingAmount: gaming,
                directAmount: direct,
                userPhone: (document.getElementById('reqUserPhone') || {}).value || '',
                idPdfBase64: idPdfBase64,
                photoPdfBase64: photoPdfBase64,
                optionalPdfsBase64: optionalPdfsBase64
            })
        });

        const data = await res.json();

        if (!data.success) throw new Error(data.message || 'Failed to submit request');

        successEl.textContent = 'Request submitted successfully! Admin will review and contact you via Telegram if needed.';
        successEl.style.display = 'block';
        errorEl.style.display = 'none';
        form.reset();
        
        // Clear file name displays
        ['reqIdPdfName', 'reqPhotoPdfName', 'reqOptionalPdf1Name', 'reqOptionalPdf2Name', 'reqOptionalPdf3Name'].forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.style.display = 'none'; el.textContent = ''; }
        });

        setTimeout(() => closeFundRequestPopup(), 3000);
    } catch (err) {
        fail(err.message || 'Something went wrong');
    }
};

// Open admin Telegram chat
window.openAdminTelegram = function() {
    if (!fundAdminTelegramLoaded) {
        showFundToast('The Fund Telegram contact is still loading. Please try again.');
        return;
    }
    const url = fundAdminTelegramUrl;
    if (!url) {
        showFundToast('The Fund Telegram contact has not been configured.');
        return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
};

async function loadFundAdminTelegramUrl() {
    try {
        const response = await fetch('/api/fund/settings/telegram-contact', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || typeof result.telegramUrl !== 'string') {
            throw new Error(result.message || `Could not load Fund Telegram contact (HTTP ${response.status}).`);
        }
        const url = result.telegramUrl.trim();
        if (url) {
            const parsedUrl = new URL(url);
            if (parsedUrl.protocol !== 'https:' ||
                !['t.me', 'telegram.me'].includes(parsedUrl.hostname.toLowerCase()) ||
                parsedUrl.username || parsedUrl.password ||
                !parsedUrl.pathname.split('/').filter(Boolean).length) {
                throw new Error('The saved Fund Telegram contact is not a valid Telegram link.');
            }
        }
        fundAdminTelegramUrl = url;
    } catch (error) {
        console.error('Could not load Fund Telegram contact:', error);
    } finally {
        fundAdminTelegramLoaded = true;
    }
}

// Load user's fund requests for profile
window.loadUserFundRequests = async function(userId) {
    try {
        const res = await fetch('/api/fund/requests/' + userId);
        const data = await res.json();
        if (data.success) return data.requests;
        return [];
    } catch (err) {
        console.error('Failed to load user fund requests:', err);
        return [];
    }
};

// ===== DONATION HISTORY (Main Tab 2) =====
let allDonationHistory = [];

function loadDonationHistory() {
    const user = getFundUser();
    const list = document.getElementById('donationHistoryList');
    if (!list) return;
    
    if (!user) {
        list.innerHTML = '<div class="fund-empty-state"><p>Sign in to see your donation history.</p></div>';
        return;
    }
    
    list.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">📋</div><p>Loading donation history...</p></div>';
    
    ensureFundToken().then(function(token) {
        if (!token && !getAppSessionToken()) {
            throw new Error('Sign in again to view your donation history.');
        }
        return Promise.all([
            getFund('/donations/' + user.id + '?source=manual'),
            getFund('/donations/' + user.id + '?source=auto'),
            getFund('/completed?userId=' + user.id)
        ]);
    }).then(function(res) {
        if (!res[0].success || !res[1].success || !res[2].success) {
            throw new Error(res.find(function(item) { return !item.success; }).message || 'Could not load donation history.');
        }
        const direct = (res[0] && res[0].success && res[0].data) || [];
        const gaming = (res[1] && res[1].success && res[1].data) || [];
        const completed = (res[2] && res[2].success && res[2].data) || [];
        
        // Add type to each donation
        direct.forEach(d => d._type = 'direct');
        gaming.forEach(d => d._type = 'gaming');
        completed.forEach(c => { c._type = 'completed'; c.amount = c.my_total || 0; c.cause_name = c.cause_name || 'Unknown Cause'; c.category = c.category || 'healthy'; c.created_at = c.created_at || new Date().toISOString(); });
        
        allDonationHistory = [...direct, ...gaming, ...completed];
        allDonationHistory.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        
        renderDonationHistory(allDonationHistory);
    }).catch(function(err) {
        list.innerHTML = '<div class="fund-empty-state"><p>' +
            escapeFundText(err && err.message ? err.message : 'Could not load donation history.') +
            '</p></div>';
    });
}

function renderDonationHistory(donations) {
    const list = document.getElementById('donationHistoryList');
    if (!list) return;
    
    if (!donations || donations.length === 0) {
        list.innerHTML = '<div class="fund-empty-state"><div class="icon">📋</div><p>No donations found</p></div>';
        return;
    }
    
    list.innerHTML = donations.map(function(d) {
        const meta = FUND_CATEGORIES[d.category] || FUND_CATEGORIES.healthy;
        const typeLabels = { direct: '💝 Direct', gaming: '🎮 Gaming', completed: '🏆 Completed' };
        const typeColors = { direct: '#FF1493', gaming: '#00E5FF', completed: '#4CAF50' };
        const typeColor = typeColors[d._type] || '#FFD700';
        const typeLabel = typeLabels[d._type] || 'Donation';
        const date = formatFundDate(d.created_at);
        const note = d.note ? '<div class="fund-donation-note">"' + escapeFundText(d.note) + '"</div>' : '';
        const receiptBtn = '<button class="fund-receipt-btn" onclick="downloadFundReceipt(' + d.id + ', this)" title="Download PDF receipt">PDF</button>';
        const completedFlag = d.cause_completed ? '<div class="fund-donation-done">✓ Goal completed</div>' : '';
        
        return '<div class="fund-donation-row' + (d.cause_completed ? ' completed' : '') + '" data-type="' + d._type + '">' +
            '<div class="fund-donation-icon" style="background: ' + typeColor + '20;">' + (meta.icon || '💝') + '</div>' +
            '<div class="fund-donation-info" style="flex: 1; min-width: 0;">' +
                '<div class="fund-donation-name" style="color: ' + typeColor + ';">' + escapeFundText(d.cause_name) + '</div>' +
                '<div class="fund-donation-date">' + date + ' &middot; <span style="color: ' + typeColor + ';">' + typeLabel + '</span></div>' +
                completedFlag +
                note +
            '</div>' +
            '<div class="fund-donation-right">' +
                '<div class="fund-donation-amount" style="color: ' + typeColor + ';">' + formatFundMoney(d.amount) + ' ETB</div>' +
                receiptBtn +
            '</div>' +
        '</div>';
    }).join('');
}

function filterDonationHistory() {
    const searchInput = document.getElementById('donationHistorySearch');
    const filterSelect = document.getElementById('donationHistoryFilter');
    if (!searchInput || !filterSelect) return;
    
    const searchText = searchInput.value.toLowerCase().trim();
    const typeFilter = filterSelect.value;
    
    let filtered = allDonationHistory;
    
    if (typeFilter !== 'all') {
        filtered = filtered.filter(d => d._type === typeFilter);
    }
    
    if (searchText) {
        filtered = filtered.filter(d => {
            const causeName = (d.cause_name || '').toLowerCase();
            const amount = String(d.amount || '');
            const date = formatFundDate(d.created_at).toLowerCase();
            const note = (d.note || '').toLowerCase();
            const type = (d._type || '').toLowerCase();
            
            return causeName.includes(searchText) || 
                   amount.includes(searchText) || 
                   date.includes(searchText) || 
                   note.includes(searchText) ||
                   type.includes(searchText);
        });
    }
    
    renderDonationHistory(filtered);
}

function clearDonationHistorySearch() {
    const searchInput = document.getElementById('donationHistorySearch');
    const filterSelect = document.getElementById('donationHistoryFilter');
    if (searchInput) searchInput.value = '';
    if (filterSelect) filterSelect.value = 'all';
    renderDonationHistory(allDonationHistory);
}

// ===== COMPLETE AMOUNT REQUESTS (Main Tab 3) =====
function loadCompleteRequests() {
    const user = getFundUser();
    const list = document.getElementById('completeRequestsList');
    if (!list) return;
    
    if (!user) {
        list.innerHTML = '<div class="fund-empty-state"><p>Sign in to see your complete requests.</p></div>';
        return;
    }
    
    list.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255, 255, 255, 0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">✅</div><p>Loading complete requests...</p></div>';
    
    // Load user's approved fund requests
    getFund('/requests/' + user.id + '?status=approved')
        .then(function(res) {
            if (res && res.success && res.requests) {
                renderCompleteRequests(res.requests);
            } else {
                list.innerHTML = '<div class="fund-empty-state"><div class="icon">✅</div><p>No approved requests pending completion</p></div>';
            }
        })
        .catch(function() {
            list.innerHTML = '<div class="fund-empty-state"><p>Could not load complete requests.</p></div>';
        });
}

function renderCompleteRequests(requests) {
    const list = document.getElementById('completeRequestsList');
    if (!list) return;
    
    if (!requests || requests.length === 0) {
        list.innerHTML = '<div class="fund-empty-state"><div class="icon">✅</div><p>No approved requests pending completion</p><p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">When admin approves your request, it will appear here waiting for fund creation.</p></div>';
        return;
    }
    
    list.innerHTML = requests.map(function(req) {
        const meta = FUND_CATEGORIES[req.category] || FUND_CATEGORIES.healthy;
        const createdDate = formatFundDate(req.created_at);
        const updatedDate = formatFundDate(req.updated_at);
        const fullName = (req.firstName || '') + ' ' + (req.lastName || '');
        const approvedAmount = req.approvedAmount || 0;
        const adminNote = req.adminNote ? '<div style="color: rgba(255,255,255,0.5); font-size: 0.7rem; margin-top: 6px; font-style: italic;">Admin Note: ' + escapeFundText(req.adminNote) + '</div>' : '';
        
        return '<div class="fund-donation-row completed" style="border-left: 3px solid #4CAF50;">' +
            '<div class="fund-donation-icon" style="background: rgba(76, 175, 80, 0.2);">' + (meta.icon || '💝') + '</div>' +
            '<div class="fund-donation-info" style="flex: 1; min-width: 0;">' +
                '<div class="fund-donation-name" style="color: #4CAF50;">' + escapeFundText(fullName) + ' &middot; ' + escapeFundText(req.reason || 'No reason') + '</div>' +
                '<div class="fund-donation-date">Requested: ' + createdDate + ' &middot; Approved: ' + updatedDate + '</div>' +
                ((req.username || req.userPhone) ? '<div class="fund-donation-date">&#128273; ' + escapeFundText(req.username || '—') + (req.userPhone ? ' &middot; ' + escapeFundText(req.userPhone) : '') + '</div>' : '') +
                '<div class="fund-donation-date">Category: ' + meta.label + (Number(req.goalAmount) > 0 ? ' &middot; 🎯 Goal: <span style="color: #00E5FF; font-weight: 700;">' + formatFundMoney(req.goalAmount) + ' ETB</span>' : '') + ' &middot; Approved Amount: <span style="color: #4CAF50; font-weight: 700;">' + formatFundMoney(approvedAmount) + ' ETB</span>' + ((Number(req.gamingAmount) > 0 || Number(req.directAmount) > 0) ? ' &middot; 🎮 Gaming: ' + formatFundMoney(req.gamingAmount || 0) + ' ETB &middot; Direct: ' + formatFundMoney(req.directAmount || 0) + ' ETB' : '') + '</div>' +
                adminNote +
            '</div>' +
            '<div class="fund-donation-right">' +
                '<div class="fund-donation-amount" style="color: #4CAF50;">✅ Approved</div>' +
                '<button class="fund-receipt-btn" onclick="viewRequestDetails(' + req.id + ', this)" style="background: linear-gradient(135deg, #2196F3, #FFD700);">View</button>' +
            '</div>' +
        '</div>';
    }).join('');
}

window.viewRequestDetails = function(requestId, btn) {
    const req = allDonationHistory.find(r => r.id == requestId); // This won't work, need to fetch from requests
    // For now just show an alert
    alert('Request #' + requestId + ' details - approved amount will be used to create a fund cause. Admin needs to complete the fund creation.');
};

// Expose filter functions
window.filterDonationHistory = filterDonationHistory;
window.clearDonationHistorySearch = clearDonationHistorySearch;

// ===== MY CAUSE REQUESTS TAB (inline panel) =====
function renderFundRequestStatusBadge(status) {
    var st = String(status || 'pending').toLowerCase();
    var color = st === 'approved' ? '#4CAF50' : (st === 'rejected' ? '#FF6347' : '#FFA500');
    return '<div style="font-size: 0.7rem; font-weight: 700; text-transform: uppercase; color: ' + color + ';">' + escapeFundText(st) + '</div>';
}

window.loadMyFundRequests = function() {
    var list = document.getElementById('myFundRequestsList');
    if (!list) return;

    var user = getFundUser();
    if (!user || !user.id) {
        list.innerHTML = '<div class="fund-empty-state"><p>Sign in to see your cause requests.</p></div>';
        return;
    }

    list.innerHTML = '<div style="text-align: center; padding: 40px; color: rgba(255,255,255,0.4);"><div style="font-size: 3rem; margin-bottom: 12px;">\u{1F504}</div><p>Loading your requests...</p></div>';

    getFund('/requests/' + user.id).then(function(res) {
        var requests = (res && res.success && res.requests) || [];

        var pending = requests.filter(function(r) { return r.status === 'pending'; });
        var approved = requests.filter(function(r) { return r.status === 'approved'; });
        var approvedAmount = approved.reduce(function(s, r) { return s + (Number(r.approvedAmount) || 0); }, 0);

        var pEl = document.getElementById('fundReqPendingCount');
        var aEl = document.getElementById('fundReqApprovedCount');
        var amtEl = document.getElementById('fundReqApprovedAmount');
        if (pEl) pEl.textContent = pending.length;
        if (aEl) aEl.textContent = approved.length;
        if (amtEl) amtEl.textContent = formatFundMoney(approvedAmount) + ' ETB';

        var filter = document.getElementById('fundReqStatusFilter');
        var want = filter ? filter.value : 'all';
        var rows = want === 'all' ? requests : requests.filter(function(r) { return r.status === want; });

        if (!rows.length) {
            list.innerHTML = '<div class="fund-empty-state"><p>' +
                (requests.length ? 'No ' + escapeFundText(want) + ' requests' : 'No cause requests yet') + '</p>' +
                (requests.length ? '' : '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Use the button above to submit one.</p>') +
                '</div>';
            return;
        }

        list.innerHTML = rows.map(function(r) {
            var st = String(r.status || 'pending').toLowerCase();
            var color = st === 'approved' ? '#4CAF50' : (st === 'rejected' ? '#FF6347' : '#FFA500');
            var meta = FUND_CATEGORIES[r.category] || FUND_CATEGORIES.healthy;
            var fullName = ((r.firstName || '') + ' ' + (r.lastName || '')).trim();
            var adminNote = r.adminNote
                ? '<div style="color: rgba(255,255,255,0.5); font-size: 0.7rem; margin-top: 6px; font-style: italic;">Admin: ' + escapeFundText(r.adminNote) + '</div>'
                : '';

            return '<div class="fund-donation-row" style="border-left: 3px solid ' + color + ';">' +
                '<div class="fund-donation-icon">' + (meta.icon || '&#128149;') + '</div>' +
                '<div class="fund-donation-info">' +
                    '<div class="fund-donation-name">' + escapeFundText(fullName || 'Cause Request') + '</div>' +
                    '<div class="fund-donation-date">' + escapeFundText(r.reason || 'No reason given') + '</div>' +
                    '<div class="fund-donation-date">Requested: ' + formatFundDate(r.created_at) +
                        (r.category ? ' &middot; ' + escapeFundText(meta.label || r.category) : '') + '</div>' +
                    adminNote +
                '</div>' +
                '<div class="fund-donation-right">' +
                    renderFundRequestStatusBadge(r.status) +
                    (r.approvedAmount ? '<div style="color: #4CAF50; font-weight: 700; margin-top: 4px;">' + formatFundMoney(r.approvedAmount) + ' ETB</div>' : '') +
                '</div>' +
            '</div>';
        }).join('');
    }).catch(function() {
        list.innerHTML = '<div class="fund-empty-state"><p>Could not load your cause requests.</p></div>';
    });
};

console.log('Fund page ready');

// Exposed so any login path can feed the Fund credential prefill, even on
// pages where fund.js itself is not loaded.
window.rememberFundCredentials = rememberFundCredentials;
window.clearFundCredentials = clearCachedFundCredentials;

window.fundPage = {
    initialize: initializeFundPage,
    cleanup: cleanupFundPage
};

})();


// Auth watcher: reloads the page when the signed-in account changes so the
// previous player's state can't leak through. Pages that use GameSession handle
// this themselves; this block is the fallback for pages that don't.
if (typeof SessionAuth !== 'undefined' && SessionAuth.onChange) {
    SessionAuth.onChange(function (leaving, entering) {
        if (leaving === entering) return;
        window.location.reload();
    });
}
