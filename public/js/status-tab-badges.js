(function () {
    'use strict';

    const portal = window.location.pathname.includes('/root/portal/dashboard')
        ? 'root'
        : window.location.pathname.includes('/agent/dashboard')
            ? 'agent'
            : window.location.pathname.includes('/cashier/shop-dashboard')
                ? 'cashier'
                : '';
    if (!portal) return;

    const statePrefix = 'gobezStatusTabBadges:v1';
    const statusPattern = /^(pending|unclaimed|unredeemed|unpaid|open|processing|awaiting review|awaiting|under review|requested|new|accepted|approved|rejected|declined|active|inactive|suspended|banned|won|lost|paid|claimed|closed|completed|complete|failed|expired|booked|issue|healthy|online|offline)\b/i;
    const statusClassPattern = /(?:^|[-_])(pending|unclaimed|unredeemed|unpaid|open|processing|awaiting|requested|new|accepted|approved|rejected|declined|active|inactive|suspended|banned|won|lost|paid|claimed|closed|completed|complete|failed|expired|booked|issue|healthy|online|offline)(?:$|[-_])/i;
    const pendingPattern = /^(pending|unclaimed|unredeemed|unpaid|open|processing|awaiting review|awaiting|under review|requested|new)\b/i;
    const cashierViews = {
        overview: 'dashboard-overview',
        sales: 'sales-view',
        sportsbook: 'sportsbook-view',
        reports: 'reportsContent',
        staff: 'staff-view'
    };
    const tabStates = new Map();
    let activeStorageKey = '';
    let saveTimer = 0;

    function addStyles() {
        if (document.getElementById('status-tab-badges-style')) return;
        const style = document.createElement('style');
        style.id = 'status-tab-badges-style';
        style.textContent = [
            '.status-tab-badge{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;margin-left:auto;padding:3px 7px;border-radius:999px;background:#a33242;color:#fff;font-size:9px;font-weight:800;line-height:1.2;white-space:nowrap}',
            '.status-tab-badge.is-clear{background:#334254;color:#c5cfdd}',
            '.status-tab-badge[hidden]{display:none!important}',
            '[hidden]{display:none!important}',
            '.status-tab-mark-read{display:inline-flex;align-items:center;justify-content:center;min-height:32px;margin:6px 0 0 8px;padding:6px 10px;border:1px solid #a87e36;border-radius:7px;background:transparent;color:#e8c66c;font:inherit;font-size:11px;cursor:pointer}',
            '.status-tab-mark-read:hover{background:#a87e3622}',
            '.status-tab-mark-read:disabled{opacity:.55;cursor:not-allowed}',
            '.staff-role-subtab-list[hidden]{display:none!important}',
            '.staff-role-subtab-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 8px;border-top:1px solid #ffffff12}',
            '.staff-role-subtab-preview{border:0;background:transparent;color:#d7deec;text-align:left;cursor:pointer;font:inherit;font-size:12px}',
            '.staff-role-subtab-preview:hover{color:#ffd700;text-decoration:underline}',
            '.staff-role-permission-section{display:block;min-width:0;padding:8px 10px}',
            '.staff-role-permission-heading{display:flex;align-items:center;gap:10px}',
            '.staff-role-permission-heading .staff-role-permission-preview{flex:1;text-align:left}',
            '.staff-role-subtab-list{grid-column:1/-1;margin:0 0 8px 12px;border-left:1px solid #555;padding-left:9px}',
            '.staff-role-subtab-row input:disabled{opacity:.5}'
        ].join('');
        document.head.appendChild(style);
    }

    function getIdentity() {
        if (portal === 'root') {
            try {
                const raw = localStorage.getItem('rootSession') || sessionStorage.getItem('rootSession');
                const session = raw ? JSON.parse(raw) : null;
                return session && session.username ? String(session.username).toLowerCase() : '';
            } catch (error) {
                return '';
            }
        }
        if (portal === 'agent') {
            const name = document.getElementById('agent-name')?.textContent.trim() || '';
            return name && name !== 'Loading…' ? name.toLowerCase() : '';
        }
        const profile = document.getElementById('cashier-profile')?.textContent.trim() || '';
        return profile && !profile.toLowerCase().includes('loading') ? profile.toLowerCase() : '';
    }

    function readPersistedState() {
        if (!activeStorageKey) return;
        try {
            const parsed = JSON.parse(localStorage.getItem(activeStorageKey) || '{}');
            tabStates.clear();
            Object.entries(parsed).forEach(([key, value]) => {
                if (value && typeof value === 'object') tabStates.set(key, value);
            });
        } catch (error) {
            console.warn('Could not restore unread tab status:', error);
            tabStates.clear();
        }
    }

    function savePersistedState() {
        if (!activeStorageKey) return;
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
            try {
                localStorage.setItem(activeStorageKey, JSON.stringify(Object.fromEntries(tabStates)));
            } catch (error) {
                console.warn('Could not save unread tab status:', error);
            }
        }, 100);
    }

    function mainTabs() {
        if (portal === 'root') {
            return Array.from(document.querySelectorAll('.nav-menu .nav-item')).map(element => {
                const match = String(element.getAttribute('onclick') || '').match(/showSection\('([^']+)'\)/);
                return match ? { element, key: `main:${match[1]}`, panel: document.getElementById(`${match[1]}-section`) } : null;
            }).filter(Boolean);
        }
        if (portal === 'agent') {
            return Array.from(document.querySelectorAll('.sidebar .nav-link[data-section]')).map(element => {
                const section = element.dataset.section;
                return { element, key: `main:${section}`, panel: document.getElementById(section) };
            });
        }
        return Array.from(document.querySelectorAll('.side-nav a[href^="#"]')).map(element => {
            const view = element.getAttribute('href').slice(1);
            return { element, key: `main:${view}`, panel: document.getElementById(cashierViews[view] || '') };
        });
    }

    function isTabControl(element) {
        return element.getAttribute('role') === 'tab' ||
            Array.from(element.classList).some(name => /(^|-)tabs?($|-)/i.test(name));
    }

    function subTabs() {
        return Array.from(document.querySelectorAll('[role="tab"], button[class*="tab"], a[class*="tab"]')).filter(element =>
            isTabControl(element) &&
            !element.closest('#staffRolePermissionGrid') &&
            !element.classList.contains('status-tab-mark-read') &&
            !element.classList.contains('status-tab-badge') &&
            !element.classList.contains('tab-badge')
        ).map(element => {
            const section = element.closest('.section, .content, #reportsContent, #sportsbook-view, #sales-view, #staff-view');
            const sectionId = section?.id || 'dashboard';
            const controlledId = element.getAttribute('aria-controls');
            const inlineTarget = String(element.getAttribute('onclick') || '').match(/\(['"]([^'"]+)['"]/);
            const datasetKey = Object.entries(element.dataset)
                .filter(([key]) => !['statusTabBaseTitle', 'statusTabBaseTitleInitialized'].includes(key))
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([key, value]) => `${key}-${value}`)
                .join('-');
            const id = controlledId || element.id || datasetKey || inlineTarget?.[1] ||
                element.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
            const panelId = controlledId || inlineTarget?.[1];
            const parentSectionId = sectionId.endsWith('-section')
                ? sectionId.slice(0, -'-section'.length)
                : sectionId;
            const prefixedTabPanel = panelId
                ? Array.from(section?.querySelectorAll('[id$="-tab"]') || [])
                    .find(panel => panel.id.startsWith(`${panelId}-`))
                : null;
            return {
                element,
                key: `sub:${parentSectionId}:${id}`,
                panel: panelId
                    ? document.getElementById(panelId) ||
                        document.getElementById(`${panelId}-tab`) ||
                        document.getElementById(`${parentSectionId}-${panelId}-tab`) ||
                            prefixedTabPanel ||
                        section
                    : section
            };
        });
    }

    function stateText(element) {
        const value = (element.getAttribute('data-status') || element.textContent || '').trim().replace(/\s+/g, ' ');
        const match = value.match(statusPattern);
        if (match) return match[1].toLowerCase();
        const classMatch = Array.from(element.classList)
            .map(className => className.match(statusClassPattern))
            .find(Boolean);
        return classMatch ? classMatch[1].toLowerCase() : '';
    }

    function statusSnapshot(panel) {
        const result = {};
        if (!panel) return result;
        const selectors = [
            '[data-status]',
            '.badge:not(.tab-badge):not(.notification-badge):not(.status-tab-badge)',
            '.request-status',
            '.sportsbook-status',
            '.sportsbook-ticket-status',
            '[class*="status-badge"]'
        ].join(',');
        const seenKeys = new Map();
        const candidates = new Set(panel.querySelectorAll(selectors));
        panel.querySelectorAll('table').forEach(table => {
            const headers = Array.from(table.querySelectorAll('thead tr:last-child th'))
                .map(header => header.textContent.trim().toLowerCase());
            const statusColumns = headers
                .map((header, index) => /\b(status|claim)\b/.test(header) ? index : -1)
                .filter(index => index >= 0);
            table.querySelectorAll('tbody tr').forEach(row => {
                statusColumns.forEach(index => {
                    const cell = row.cells[index];
                    if (cell && !cell.querySelector(selectors)) candidates.add(cell);
                });
            });
        });
        candidates.forEach(element => {
            if (element.classList.contains('status-tab-badge') ||
                element.closest('[data-status-ignore="true"]')) return;
            const status = stateText(element);
            if (!status) return;

            const row = element.closest('tr');
            const record = element.closest('[data-status-record-id],[data-request-id],[data-ticket-id],[data-id],.finance-request-card,.sportsbook-ticket-card');
            const recordId = record && (
                record.dataset.statusRecordId || record.dataset.requestId ||
                record.dataset.ticketId || record.dataset.id
            );
            const rowIdentity = row ? Array.from(row.cells)
                .filter((cell, index) => {
                    const header = row.closest('table')?.querySelector(`thead tr:last-child th:nth-child(${index + 1})`);
                    return !header || !/\b(status|claim)\b/i.test(header.textContent);
                })
                .map(cell => cell.textContent.trim())
                .join('|') : '';
            let recordIdentity = '';
            if (record && !recordId) {
                const heading = record.querySelector('h2,h3,h4,strong');
                const headingId = heading?.textContent.match(/#\s*[\w-]+/)?.[0];
                if (headingId) recordIdentity = `heading:${headingId}`;
            }
            const baseKey = recordId
                ? `record:${recordId}`
                : row
                    ? `row:${rowIdentity || row.sectionRowIndex}`
                    : recordIdentity || `status:${status}`;
            const duplicateIndex = seenKeys.get(baseKey) || 0;
            seenKeys.set(baseKey, duplicateIndex + 1);
            result[`${baseKey}:${duplicateIndex}`] = status;
        });
        return result;
    }

    function getState(tab) {
        let state = tabStates.get(tab.key);
        if (!state) {
            state = { initialized: false, seen: {}, unread: {} };
            tabStates.set(tab.key, state);
        } else {
            if (!state.seen || typeof state.seen !== 'object') state.seen = {};
            if (!state.unread || typeof state.unread !== 'object') state.unread = {};
            state.initialized = state.initialized === true;
        }
        return state;
    }

    function updateTabState(tab, snapshots) {
        const state = getState(tab);
        let current = tab.panel && snapshots.get(tab.panel);
        if (!current) {
            current = statusSnapshot(tab.panel);
            if (tab.panel) snapshots.set(tab.panel, current);
        }
        if (!state.initialized) {
            if (Object.keys(current).length) {
                state.seen = current;
                state.initialized = true;
            }
        } else {
            const keys = new Set([...Object.keys(state.seen || {}), ...Object.keys(current)]);
            keys.forEach(key => {
                const previousStatus = state.seen[key];
                const currentStatus = current[key];
                if (previousStatus !== currentStatus) {
                    state.unread[key] = currentStatus || 'removed';
                }
            });
            state.seen = current;
        }

        const pending = new Set(Object.entries(current)
            .filter(([, status]) => pendingPattern.test(status))
            .map(([key]) => key));
        const unread = Object.keys(state.unread || {});
        const total = new Set([...pending, ...unread]).size;
        let badge = tab.element.querySelector(':scope > .status-tab-badge');
        if (!badge) {
            badge = document.createElement('span');
            badge.className = 'status-tab-badge';
            tab.element.appendChild(badge);
        }
        const label = `NEW ${total.toLocaleString()}`;
        badge.dataset.label = label;
        if (badge.textContent !== label) badge.textContent = label;
        badge.classList.toggle('is-clear', total === 0);
        badge.hidden = false;
        if (tab.element.dataset.statusTabBaseTitleInitialized !== 'true') {
            tab.element.dataset.statusTabBaseTitle = tab.element.title || '';
            tab.element.dataset.statusTabBaseTitleInitialized = 'true';
        }
        tab.element.title = total
            ? `${tab.element.dataset.statusTabBaseTitle ? `${tab.element.dataset.statusTabBaseTitle} · ` : ''}${pending.size} pending; ${unread.length} unread status update(s)`
            : tab.element.dataset.statusTabBaseTitle;
        return { state, current };
    }

    function currentTabs() {
        const selectedMain = mainTabs().find(tab => tab.element.classList.contains('active'));
        if (!selectedMain) return [];
        const selectedSub = subTabs().filter(tab =>
            tab.element.classList.contains('active') &&
            selectedMain.panel?.contains(tab.element)
        );
        return [selectedMain, ...selectedSub];
    }

    function markCurrentTabsRead() {
        currentTabs().forEach(tab => {
            const state = getState(tab);
            state.seen = statusSnapshot(tab.panel);
            state.initialized = true;
            state.unread = {};
        });
        savePersistedState();
        refreshBadges();
    }

    function addMarkReadButton() {
        const host = portal === 'root'
            ? document.querySelector('.header .header-right')
            : portal === 'agent'
                ? document.querySelector('.topbar > div:first-child')
                : document.querySelector('.topbar > div:first-child');
        if (!host || document.getElementById('status-tab-mark-read')) return;
        const button = document.createElement('button');
        button.id = 'status-tab-mark-read';
        button.type = 'button';
        button.className = 'status-tab-mark-read';
        button.textContent = 'Mark current tab read';
        button.setAttribute('aria-label', 'Mark status updates in the current tab as read');
        button.title = 'Clear unread status changes in the current tab; pending items will remain counted.';
        button.addEventListener('click', markCurrentTabsRead);
        host.appendChild(button);
    }

    function refreshBadges() {
        const identity = getIdentity();
        if (!identity) return;
        const nextStorageKey = `${statePrefix}:${portal}:${encodeURIComponent(identity)}`;
        if (nextStorageKey !== activeStorageKey) {
            activeStorageKey = nextStorageKey;
            readPersistedState();
        }

        addStyles();
        addMarkReadButton();
        const snapshots = new Map();
        [...mainTabs(), ...subTabs()].forEach(tab => updateTabState(tab, snapshots));
        savePersistedState();
    }

    function scheduleRefresh() {
        window.clearTimeout(window.__statusTabBadgeTimer);
        window.__statusTabBadgeTimer = window.setTimeout(refreshBadges, 250);
    }

    document.addEventListener('DOMContentLoaded', () => {
        refreshBadges();
        const observer = new MutationObserver(scheduleRefresh);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['class', 'data-status']
        });
        window.addEventListener('hashchange', scheduleRefresh);
        window.addEventListener('storage', event => {
            if (event.key === activeStorageKey) readPersistedState();
            scheduleRefresh();
        });
    });
})();
