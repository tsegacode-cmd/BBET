// Admin Dashboard Controller
(function () {
    'use strict';

    // ==================== DOM HELPERS ====================
    function $(id) { return document.getElementById(id); }
    function $$(sel) { return document.querySelectorAll(sel); }

    function showToast(message, type = 'info') {
        const container = $('toastContainer');
        if (!container) return;
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `
            <span class="toast-message">${message}</span>
            <button class="toast-close">&times;</button>
        `;
        container.appendChild(toast);
        toast.querySelector('.toast-close').addEventListener('click', () => {
            toast.remove();
        });
        setTimeout(() => {
            if (toast.parentNode) toast.remove();
        }, 4000);
    }

    // ==================== API HELPERS ====================
    async function apiGet(path) {
        try {
            const res = await fetch(`/api${path}`);
            return await res.json();
        } catch (e) {
            console.error('API GET error:', e);
            return { success: false, error: e.message };
        }
    }

    async function apiPost(path, body) {
        try {
            const res = await fetch(`/api${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            return await res.json();
        } catch (e) {
            console.error('API POST error:', e);
            return { success: false, error: e.message };
        }
    }

    // ==================== TOGGLE SWITCHES ====================
    function initToggles() {
        $$('.toggle-switch-input').forEach(input => {
            input.addEventListener('change', function () {
                const label = this.closest('label');
                if (label) {
                    const toggleLabel = label.querySelector('.toggle-label');
                    if (toggleLabel) {
                        toggleLabel.textContent = toggleLabel.textContent.replace(/^(ON|OFF):\s*/, '') + (this.checked ? ' (ON)' : ' (OFF)');
                    }
                }
                handleToggleChange(this);
            });
        });
    }

    async function handleToggleChange(input) {
        // No toggle handlers needed - all tabs removed
    }

    // ==================== RULES MANAGEMENT ====================
    function initRules() {
        const addRuleBtn = $('addRuleBtn');
        if (addRuleBtn) {
            addRuleBtn.addEventListener('click', () => openRuleModal('auto-adjust'));
        }

        const addSettlementRuleBtn = $('addSettlementRuleBtn');
        if (addSettlementRuleBtn) {
            addSettlementRuleBtn.addEventListener('click', () => openRuleModal('sp-settlement'));
        }

        // Rule modal
        const closeRuleModal = $('closeRuleModal');
        if (closeRuleModal) {
            closeRuleModal.addEventListener('click', closeRuleModalFn);
        }

        const cancelRuleBtn = $('cancelRuleBtn');
        if (cancelRuleBtn) {
            cancelRuleBtn.addEventListener('click', closeRuleModalFn);
        }

        const ruleForm = $('ruleForm');
        if (ruleForm) {
            ruleForm.addEventListener('submit', handleRuleSubmit);
        }

        // Socket controls
        const connectSocketBtn = $('connectSocketBtn');
        if (connectSocketBtn) {
            connectSocketBtn.addEventListener('click', () => connectSocket('auto-socket'));
        }

        const disconnectSocketBtn = $('disconnectSocketBtn');
        if (disconnectSocketBtn) {
            disconnectSocketBtn.addEventListener('click', () => disconnectSocket('auto-socket'));
        }

        // Sport Prediction socket controls
        const spStartSettlementBtn = $('spStartSettlementBtn');
        if (spStartSettlementBtn) {
            spStartSettlementBtn.addEventListener('click', startAutoSettlement);
        }

        const spStopSettlementBtn = $('spStopSettlementBtn');
        if (spStopSettlementBtn) {
            spStopSettlementBtn.addEventListener('click', stopAutoSettlement);
        }

        const spManualSettleBtn = $('spManualSettleBtn');
        if (spManualSettleBtn) {
            spManualSettleBtn.addEventListener('click', manualSettleAll);
        }

        // Refresh buttons (no longer needed since tabs removed)
        // Kept for reference if elements exist in DOM
    }

    function openRuleModal(ruleType) {
        const modal = $('ruleModal');
        const title = $('ruleModalTitle');
        const typeInput = $('ruleType');

        if (!modal || !title || !typeInput) return;

        const typeLabels = {
            'auto-adjust': 'Add Auto Adjust Rule',
            'sp-settlement': 'Add Settlement Rule'
        };

        title.textContent = typeLabels[ruleType] || 'Add Rule';
        typeInput.value = ruleType;

        // Reset form
        $('ruleEditId').value = '';
        $('ruleForm').reset();

        modal.style.display = 'flex';
    }

    function closeRuleModalFn() {
        const modal = $('ruleModal');
        if (modal) modal.style.display = 'none';
    }

    function handleRuleSubmit(e) {
        e.preventDefault();
        const formData = new FormData(e.target);
        const rule = {
            name: formData.get('name'),
            condition: formData.get('condition'),
            value: parseFloat(formData.get('value')),
            action: formData.get('action'),
            actionValue: parseFloat(formData.get('actionValue')) || 0,
            enabled: formData.get('enabled') === 'on'
        };

        const ruleType = formData.get('ruleType');
        if (!state.rules[ruleType]) state.rules[ruleType] = [];
        state.rules[ruleType].push(rule);

        showToast(`Rule "${rule.name}" saved`, 'success');
        closeRuleModalFn();
        renderRules();
    }

    function renderRules() {
        Object.keys(state.rules).forEach(type => {
            const containerId = type === 'auto-adjust' ? 'autoAdjustRules'
                : type === 'sp-settlement' ? 'spSettlementRules'
                : null;

            const container = $(containerId);
            if (!container) return;

            const rules = state.rules[type];
            if (rules.length === 0) {
                container.innerHTML = '<div class="empty-state">No rules configured</div>';
                return;
            }

            container.innerHTML = rules.map((rule, idx) => `
                <div class="rule-item">
                    <div class="rule-info">
                        <div class="rule-name">${rule.name}</div>
                        <div class="rule-details">
                            When ${rule.condition} ${rule.value} → ${rule.action} (${rule.actionValue})
                            ${rule.enabled ? '' : ' [DISABLED]'}
                        </div>
                    </div>
                    <div class="rule-actions">
                        <button class="rule-btn edit" data-rule-type="${type}" data-rule-idx="${idx}">Edit</button>
                        <button class="rule-btn delete" data-rule-type="${type}" data-rule-idx="${idx}">Delete</button>
                    </div>
                </div>
            `).join('');

            container.querySelectorAll('.rule-btn.delete').forEach(btn => {
                btn.addEventListener('click', () => {
                    const ruleType = btn.dataset.ruleType;
                    const ruleIdx = parseInt(btn.dataset.ruleIdx);
                    if (state.rules[ruleType]) {
                        state.rules[ruleType].splice(ruleIdx, 1);
                        renderRules();
                        showToast('Rule deleted', 'info');
                    }
                });
            });
        });
    }

    // ==================== SOCKET MANAGEMENT ====================
    function connectSocket(type) {
        const statusId = type === 'auto-socket' ? 'socketStatus' : null;

        if (!statusId) return;

        const statusEl = $(statusId);
        if (statusEl) {
            statusEl.innerHTML = `
                <span class="status-indicator connecting"></span>
                <span class="status-text">Connecting...</span>
            `;
        }

        // Simulate connection
        setTimeout(() => {
            if (statusEl) {
                statusEl.innerHTML = `
                    <span class="status-indicator connected"></span>
                    <span class="status-text">Connected</span>
                `;
            }
            state.socketConnections[type] = true;
            showToast(`${type} socket connected`, 'success');
        }, 1500);
    }

    function disconnectSocket(type) {
        const statusId = type === 'auto-socket' ? 'socketStatus' : null;

        if (!statusId) return;

        const statusEl = $(statusId);
        if (statusEl) {
            statusEl.innerHTML = `
                <span class="status-indicator disconnected"></span>
                <span class="status-text">Disconnected</span>
            `;
        }
        state.socketConnections[type] = false;
        showToast(`${type} socket disconnected`, 'info');
    }

    // ==================== AUTO SETTLEMENT ====================
    function startAutoSettlement() {
        const interval = parseInt($('spSettlementInterval')?.value) || 5;
        const simulation = $('spSettlementSimulation')?.checked ?? true;

        if (state.settlementInterval) {
            clearInterval(state.settlementInterval);
        }

        const indicator = $('spSettlementIndicator');
        const text = $('spSettlementText');

        if (indicator) indicator.className = 'status-indicator connected';
        if (text) text.textContent = `Running (${interval}min)`;

        state.settlementInterval = setInterval(() => {
            if (simulation) {
                simulateSettlement();
            } else {
                fetchAndSettle();
            }
        }, interval * 60 * 1000);

        showToast(`Auto Settlement started (${interval}min interval)`, 'success');
    }

    function stopAutoSettlement() {
        if (state.settlementInterval) {
            clearInterval(state.settlementInterval);
            state.settlementInterval = null;
        }

        const indicator = $('spSettlementIndicator');
        const text = $('spSettlementText');
        if (indicator) indicator.className = 'status-indicator disconnected';
        if (text) text.textContent = 'Stopped';

        showToast('Auto Settlement stopped', 'info');
    }

    async function simulateSettlement() {
        try {
            const settled = Math.floor(Math.random() * 5) + 1;
            showToast(`Simulated settlement: ${settled} matches settled`, 'info');
            updateSettlementMetrics();
        } catch (e) {
            console.error('Settlement error:', e);
        }
    }

    async function fetchAndSettle() {
        try {
            showToast('Fetching results from API...', 'info');
            // Placeholder for real API integration
            await new Promise(resolve => setTimeout(resolve, 1000));
            showToast('Settlement complete', 'success');
            updateSettlementMetrics();
        } catch (e) {
            showToast(`Settlement error: ${e.message}`, 'error');
        }
    }

    async function manualSettleAll() {
        showToast('Manual settlement started...', 'info');
        await simulateSettlement();
        showToast('Manual settlement complete', 'success');
    }

    function updateSettlementMetrics() {
        // Metrics elements were in removed tabs
    }

    // ==================== INITIALIZATION ====================
    async function init() {
        initToggles();
        initRules();

        // Global action listeners
        const exportRtpBtn = $('exportRtpBtn');
        if (exportRtpBtn) {
            exportRtpBtn.addEventListener('click', () => {
                showToast('Exporting RTP report...', 'info');
                setTimeout(() => showToast('RTP report exported', 'success'), 1000);
            });
        }

        const openSportPredictionBtn = $('openSportPredictionBtn');
        if (openSportPredictionBtn) {
            openSportPredictionBtn.addEventListener('click', () => {
                window.router.navigate('/sport-prediction');
            });
        }

        const adminLogoutBtn = $('adminLogoutBtn');
        if (adminLogoutBtn) {
            adminLogoutBtn.addEventListener('click', () => {
                window.router.navigate('/');
                showToast('Logged out', 'info');
            });
        }

        // Initialize socket settings from localStorage or defaults
        loadSavedSettings();
    }

    function loadSavedSettings() {
        try {
            const saved = localStorage.getItem('adminDashboardSettings');
            if (saved) {
                const settings = JSON.parse(saved);
                Object.keys(settings).forEach(key => {
                    const el = $(key);
                    if (el) el.value = settings[key];
                });
            }
        } catch (e) {
            console.warn('Failed to load saved settings:', e);
        }
    }

    function saveSettings() {
        try {
            const settings = {};
            document.querySelectorAll('input[type="number"]').forEach(input => {
                if (input.id) settings[input.id] = input.value;
            });
            localStorage.setItem('adminDashboardSettings', JSON.stringify(settings));
        } catch (e) {
            console.warn('Failed to save settings:', e);
        }
    }

    // ==================== EXPOSE ====================
    window.adminDashboardInit = init;

    // Listen for router pageLoaded event
    window.addEventListener('pageLoaded', function (e) {
        if (e.detail && e.detail.page === 'admin-dashboard') {
            init();
        }
    });

    // Auto-init
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

// ==================== STATE ====================
const state = {
    socketConnections: {},
    settlementInterval: null,
    rules: {},
    settings: {}
};