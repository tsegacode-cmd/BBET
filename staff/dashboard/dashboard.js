const SECTION_LABELS = {
    analytics: 'Dashboard',
    home: 'Home',
    'staff-control': 'Staff Control',
    'user-control': 'User Control',
    'agent-management': 'Agent Management',
    credentials: 'Credentials & OTP',
    'game-rtp-profit': 'Game & RTP Profit',
    'activity-sessions': 'Activity & Sessions',
    'sport-own-match': 'Sport Own Match',
    'sport-prediction-settings': 'Sport Prediction Settings',
    'betting-api-settings': 'API & Betting Settings',
    'provider-api': 'Game Provider API',
    finance: 'Finance',
    'wallet-settings': 'Wallet Settings',
    leaderboard: 'Leaderboard',
    marketing: 'Marketing',
    bonus: 'Bonus Management',
    'lucky-management': 'Lucky Management',
    'fund-management': 'Fund Management',
    'page-content': 'Page Content',
    'website-control': 'Website Control',
    'live-chat': 'Live Chat'
};

const SECTION_ICONS = {
    analytics: '▦',
    home: '⌂',
    'staff-control': '♟',
    'user-control': '♙',
    'agent-management': '◇',
    credentials: '🔑',
    'game-rtp-profit': '🎮',
    'activity-sessions': '◷',
    'sport-own-match': '⚽',
    'sport-prediction-settings': '🏀',
    'betting-api-settings': '▣',
    'provider-api': '🌐',
    finance: '↗',
    'wallet-settings': '▣',
    leaderboard: '♛',
    marketing: '📢',
    bonus: '🎁',
    'lucky-management': '🍀',
    'fund-management': '◉',
    'page-content': '✎',
    'website-control': '⚙',
    'live-chat': '💬'
};

const ADMIN_DASHBOARD_LINK_ROLES = new Set([
    'admin',
    'marketer',
    'finance',
    'finisher',
    'it',
    'auditor',
    'support',
    'viewer',
    'sportsbook',
    'moderator'
]);

let staffPermissions = [];
let staffIdentity = null;
let activeSection = 'home';

function roleLabel(role) {
    const labels = {
        superroot: 'Superroot',
        admin: 'Admin',
        marketer: 'Marketing Staff',
        finance: 'Finance',
        finisher: 'Finisher',
        it: 'IT Staff',
        auditor: 'Auditor',
        support: 'Support',
        viewer: 'Viewer',
        sportsbook: 'Sportsbook Staff',
        moderator: 'Moderator',
        owner: 'Owner'
    };
    return labels[String(role || '').toLowerCase()] || String(role || 'Staff');
}

function applyStaffTheme(themeId, persist = false) {
    if (!window.siteThemePresets) return;
    const preset = window.siteThemePresets.resolve(themeId);
    window.siteThemePresets.apply(preset.id);
    if (persist) window.siteThemePresets.saveTheme(preset.id);
    document.documentElement.style.setProperty('--staff-bg', preset.page);
    document.documentElement.style.setProperty('--staff-shell', preset.shellDeep);
    document.documentElement.style.setProperty('--staff-surface', preset.surface);
    document.documentElement.style.setProperty('--staff-text', preset.text);
    document.documentElement.style.setProperty('--staff-muted', preset.pageMuted);
    document.documentElement.style.setProperty('--staff-accent', preset.accent);
    document.documentElement.style.setProperty('--staff-border', preset.shellBorder);
    document.documentElement.style.setProperty('--staff-hover', preset.shellHover);
    document.documentElement.style.colorScheme = preset.scheme;
    const swatch = document.getElementById('staffThemeSwatch');
    if (swatch) {
        swatch.style.background = preset.accent;
        swatch.style.borderColor = preset.shellText;
    }
    document.querySelectorAll('.staff-theme-option').forEach(button => {
        button.setAttribute('aria-checked', String(button.dataset.themeId === preset.id));
        const color = button.querySelector('span');
        if (color) color.style.background = window.siteThemePresets.resolve(button.dataset.themeId).accent;
    });
}

function buildThemeMenu() {
    const menu = document.getElementById('staffThemeMenu');
    if (!menu || !window.siteThemePresets) return;
    menu.textContent = '';
    window.siteThemePresets.all.forEach(preset => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'staff-theme-option';
        button.dataset.themeId = preset.id;
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', 'false');
        const swatch = document.createElement('span');
        swatch.style.background = preset.accent;
        swatch.style.borderColor = preset.shellDeep;
        const label = document.createElement('span');
        label.textContent = preset.name;
        button.append(swatch, label);
        button.addEventListener('click', () => {
            applyStaffTheme(preset.id, true);
            document.getElementById('staffThemePicker').open = false;
        });
        menu.appendChild(button);
    });
}

function buildNavigation() {
    const navigation = document.getElementById('staffNavigation');
    navigation.querySelectorAll('[data-section]:not([data-section="home"])').forEach(link => link.remove());
    const allowed = new Set(staffPermissions);
    Object.entries(SECTION_LABELS).forEach(([sectionId, label]) => {
        if (sectionId === 'home') return;
        if (!allowed.has(sectionId)) return;
        const link = document.createElement('a');
        link.className = 'staff-nav-link';
        link.href = `#${sectionId}`;
        link.dataset.section = sectionId;
        link.title = label;
        link.setAttribute('aria-label', label);
        link.innerHTML = `<span aria-hidden="true">${SECTION_ICONS[sectionId] || '◇'}</span><b>${label}</b>`;
        navigation.appendChild(link);
    });

    const hashSection = window.location.hash.slice(1);
    if (hashSection && allowed.has(hashSection)) openSection(hashSection);
}

document.getElementById('staffNavigation').addEventListener('click', event => {
    const link = event.target.closest('[data-section]');
    if (!link || !event.currentTarget.contains(link)) return;
    event.preventDefault();
    openSection(link.dataset.section);
});

function openSection(sectionId) {
    if (!staffPermissions.includes(sectionId)) return;
    activeSection = sectionId;
    document.querySelectorAll('.staff-nav-link').forEach(link => {
        link.classList.toggle('active', link.dataset.section === sectionId);
        if (link.dataset.section === sectionId) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
    document.getElementById('staffPageTitle').textContent = SECTION_LABELS[sectionId] || sectionId;
    const frame = document.getElementById('staffDashboardFrame');
    frame.hidden = false;
    if (!showEmbeddedSection(sectionId)) {
        frame.src = `/root/portal/dashboard/index.html?embedded=1#${encodeURIComponent(sectionId)}`;
    }
    window.history.replaceState(null, '', `#${sectionId}`);
    closeStaffSidebar();
}

function showEmbeddedSection(sectionId) {
    const frame = document.getElementById('staffDashboardFrame');
    try {
        const document = frame.contentDocument;
        const showSection = frame.contentWindow && frame.contentWindow.showSection;
        if (!document || document.readyState !== 'complete' ||
            !document.getElementById(`${sectionId}-section`) ||
            typeof showSection !== 'function') return false;
        showSection(sectionId);
        return document.getElementById(`${sectionId}-section`).classList.contains('active');
    } catch (error) {
        console.warn('Could not switch the embedded staff dashboard section:', error);
        return false;
    }
}

function closeStaffSidebar() {
    const sidebar = document.getElementById('staffSidebar');
    const shell = document.querySelector('.staff-shell');
    const toggle = document.getElementById('staffSidebarToggle');
    sidebar.classList.remove('is-open');
    document.getElementById('staffSidebarBackdrop').hidden = true;
    const expanded = window.matchMedia('(max-width: 900px)').matches
        ? false
        : !shell.classList.contains('is-sidebar-collapsed');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', expanded ? 'Hide sidebar' : 'Show sidebar');
    toggle.textContent = expanded ? '×' : '☰';
}

function removeEmbeddedRootChrome() {
    const frame = document.getElementById('staffDashboardFrame');
    try {
        if (!frame.contentDocument) return;
        let style = frame.contentDocument.getElementById('staffEmbeddedDashboardChrome');
        if (!style) {
            style = frame.contentDocument.createElement('style');
            style.id = 'staffEmbeddedDashboardChrome';
            style.textContent = `
                #adminSidebar, .sidebar { display: none !important; }
                .main-content { margin-left: 0 !important; width: 100% !important; }
                .header { min-height: 58px !important; }
                .menu-toggle { display: none !important; }
                .main-content .content { max-width: none !important; }
            `;
            frame.contentDocument.head.appendChild(style);
        }
    } catch (error) {
        console.warn('Could not adapt embedded staff dashboard:', error);
    }
}

document.getElementById('staffDashboardFrame').addEventListener('load', () => {
    removeEmbeddedRootChrome();
    showEmbeddedSection(activeSection);
});

async function loadStaffSession() {
    const loading = document.getElementById('staffLoading');
    try {
        const response = await fetch('/api/admin/root-session?portal=staff', {
            credentials: 'include',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.user) {
            throw new Error(result.message || 'Staff session is not valid.');
        }
        staffIdentity = result.user;
        staffPermissions = Array.isArray(result.user.sections)
            ? result.user.sections
            : [];
        if (!staffPermissions.includes('home')) staffPermissions.unshift('home');

        document.getElementById('staffName').textContent = staffIdentity.username;
        document.getElementById('staffRole').textContent = roleLabel(staffIdentity.role);
        document.getElementById('staffAvatar').textContent =
            staffIdentity.username.trim().charAt(0).toUpperCase();
        document.getElementById('staffAdminDashboard').hidden =
            !ADMIN_DASHBOARD_LINK_ROLES.has(String(staffIdentity.role || '').toLowerCase());

        loading.hidden = true;
        buildNavigation();
        openSection(staffPermissions.includes(window.location.hash.slice(1))
            ? window.location.hash.slice(1)
            : 'home');
    } catch (error) {
        loading.textContent = error.message || 'Could not load staff dashboard.';
        window.location.replace('/staff/index.html');
    }
}

function clearStaffDashboardClientSession() {
    try {
        localStorage.removeItem('staffSession');
    } catch (error) {
        console.warn('Could not clear Staff session data from local storage:', error);
    }
    try {
        sessionStorage.removeItem('staffSession');
    } catch (error) {
        console.warn('Could not clear Staff session data from session storage:', error);
    }
    try {
        localStorage.setItem('staffAdminLogoutAt', `${Date.now()}-${Math.random()}`);
    } catch (error) {
        console.warn('Could not notify other Staff Dashboard tabs about sign-out:', error);
    }
}

document.getElementById('staffLogout').addEventListener('click', async () => {
    try {
        const response = await fetch('/api/admin/root-logout?portal=staff', {
            method: 'POST',
            credentials: 'include'
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || 'Could not sign out.');
        }
        clearStaffDashboardClientSession();
        window.location.replace('/staff/index.html');
    } catch (error) {
        console.error('Could not complete staff logout:', error);
        alertAction(error.message || 'Could not sign out. Please try again.', {
            title: 'Sign-out failed',
            cancelLabel: 'Stay signed in'
        });
    }
});

document.getElementById('staffRefresh').addEventListener('click', () => {
    document.getElementById('staffDashboardFrame').src =
        `/root/portal/dashboard/index.html?embedded=1#${encodeURIComponent(activeSection)}`;
});

document.getElementById('staffAdminDashboard').addEventListener('click', () => {
    const landingSection = staffPermissions.includes('analytics') ? 'analytics' : 'home';
    const dashboardUrl =
        `/root/portal/dashboard/index.html?embedded=1#${encodeURIComponent(landingSection)}`;
    window.open(dashboardUrl, '_blank', 'noopener');
});

document.getElementById('staffSidebarToggle').addEventListener('click', () => {
    const sidebar = document.getElementById('staffSidebar');
    const shell = document.querySelector('.staff-shell');
    const toggle = document.getElementById('staffSidebarToggle');
    if (window.matchMedia('(max-width: 900px)').matches) {
        const open = !sidebar.classList.contains('is-open');
        sidebar.classList.toggle('is-open', open);
        document.getElementById('staffSidebarBackdrop').hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Hide sidebar' : 'Show sidebar');
        toggle.textContent = open ? '×' : '☰';
        return;
    }

    const collapsed = shell.classList.toggle('is-sidebar-collapsed');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Show sidebar' : 'Hide sidebar');
    toggle.textContent = collapsed ? '☰' : '×';
});
document.getElementById('staffSidebarBackdrop').addEventListener('click', closeStaffSidebar);
window.addEventListener('resize', closeStaffSidebar);

window.addEventListener('storage', event => {
    if (event.key === 'staffAdminLogoutAt') {
        window.location.replace('/staff/index.html');
    }
    if (window.siteThemePresets && window.siteThemePresets.isThemeStorageEvent(event)) {
        applyStaffTheme(window.siteThemePresets.getSavedTheme());
    }
});

function start() {
    buildThemeMenu();
    const saved = window.siteThemePresets.getSavedTheme();
    applyStaffTheme(saved);
    closeStaffSidebar();
    loadStaffSession();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
} else {
    start();
}
