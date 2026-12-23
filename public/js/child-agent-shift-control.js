(function (global) {
    'use strict';

    let active = false;
    let loading = false;
    let schedule = null;
    let requestInProgress = false;
    let presenceInProgress = false;
    let role = '';

    const panel = document.getElementById('childAgentShiftPanel');
    const title = document.getElementById('childAgentShiftTitle');
    const toggle = document.getElementById('childAgentShiftToggle');
    const toggleLabel = document.getElementById('childAgentShiftToggleLabel');
    const scheduleText = document.getElementById('childAgentShiftSchedule');
    const status = document.getElementById('childAgentShiftStatus');

    if (!panel || !toggle || !toggleLabel || !scheduleText || !status) return;

    function render() {
        const hasSchedule = Boolean(schedule);
        const isMasterAgent = role === 'master_agent';
        if (title) title.textContent = isMasterAgent ? 'COREPAY availability' : 'COREPAY working shift';
        const shiftIsEnabled = hasSchedule && schedule.shift_enabled_today === true;
        const shiftIsOpen = hasSchedule && schedule.shift_window_open === true;
        const accountIsReady = hasSchedule && schedule.corepay_account_ready === true;
        const shiftIsEligible = hasSchedule && schedule.shift_account_eligible !== false;
        const isOn = isMasterAgent
            ? hasSchedule && schedule.manual_enabled === true && accountIsReady
            : shiftIsEnabled && shiftIsOpen && accountIsReady && shiftIsEligible;

        toggle.disabled = !hasSchedule || loading || requestInProgress ||
            (!isMasterAgent && (!accountIsReady || !shiftIsEligible));
        toggle.setAttribute('aria-checked', String(isOn));
        toggleLabel.textContent = isOn ? 'ON' : 'OFF';

        if (!hasSchedule) {
            scheduleText.textContent = isMasterAgent
                ? 'Manual COREPAY availability.'
                : 'Your Master Agent has not assigned a work shift yet.';
            status.textContent = isMasterAgent
                ? 'COREPAY availability is unavailable right now.'
                : 'COREPAY is unavailable until your team and shift are configured.';
            return;
        }

        if (isMasterAgent) {
            scheduleText.textContent = 'Manual COREPAY availability. Turn it on when you are ready to accept requests.';
            if (!accountIsReady) {
                status.textContent = 'Add a COREPAY bank or wallet account in Tracking Live before turning availability on.';
            } else if (isOn && schedule.presence_online !== true) {
                status.textContent = 'COREPAY availability is ON; reconnecting your live presence...';
            } else if (isOn) {
                status.textContent = 'Your COREPAY availability is ON and visible to players.';
            } else {
                status.textContent = 'Your COREPAY availability is OFF. Turn it ON to receive new assignments.';
            }
            return;
        }

        if (schedule.corepay_account_ready === false) {
            scheduleText.textContent = 'A saved COREPAY bank or wallet account is required for your work shift.';
            status.textContent = 'Add your COREPAY bank or wallet account in Tracking Live before turning your shift on.';
            return;
        }
        if (!shiftIsEligible) {
            scheduleText.textContent = 'Waiting for your Master Agent to balance eligible shift hours.';
            status.textContent = 'Your Master Agent must balance shifts after your COREPAY account is saved.';
            return;
        }

        const shiftWindow = global.ChildAgentShiftTimeFormat.formatShiftWindow(
            schedule.shift_start,
            schedule.shift_end
        );
        scheduleText.textContent =
            `Scheduled daily: ${shiftWindow} Ethiopia time (${schedule.shift_duration_hours} hour${Number(schedule.shift_duration_hours) === 1 ? '' : 's'}).`;

        if (!shiftIsOpen) {
            status.textContent = `Please wait for your scheduled shift: ${shiftWindow} Ethiopia time.`;
        } else if (isOn && schedule.presence_online === false) {
            status.textContent = 'Your shift is ON. Reconnecting your COREPAY availability...';
        } else if (isOn) {
            status.textContent = 'Your shift is ON and you are available for COREPAY requests.';
        } else {
            status.textContent = 'Your scheduled shift is open. Turn it ON to appear on COREPAY.';
        }
    }

    async function refresh() {
        if (loading) return;
        loading = true;
        let loaded = false;
        toggle.disabled = true;
        status.textContent = role === 'master_agent'
            ? 'Checking your COREPAY availability...'
            : 'Checking your COREPAY shift...';
        try {
            const response = await fetch(
                role === 'master_agent'
                    ? '/api/agent-portal/corepay/presence'
                    : '/api/agent-portal/corepay/shift',
                {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: {
                        Accept: 'application/json',
                        ...(role === 'agent' ? { 'X-Agent-Portal': 'admin' } : {})
                    }
                }
            );
            const result = await response.json();
            const availability = role === 'master_agent' ? result.availability : result.shift;
            if (!response.ok || !result.success) {
                throw new Error(result.message || `Shift request failed (${response.status})`);
            }
            if (!availability && role === 'agent') {
                schedule = null;
                loaded = true;
                render();
                return;
            }
            if (!availability) throw new Error(result.message || `Shift request failed (${response.status})`);
            schedule = availability;
            loaded = true;
            render();
        } catch (error) {
            console.error('Could not load COREPAY availability:', error);
            status.textContent = `Could not load your COREPAY status: ${error.message}`;
            toggle.disabled = true;
        } finally {
            loading = false;
            if (loaded) render();
        }
    }

    async function renewPresence() {
        const shouldRenewMaster = role === 'master_agent' && schedule &&
            schedule.manual_enabled === true && schedule.corepay_account_ready === true;
        const shouldRenewChild = role === 'agent' && schedule &&
            schedule.shift_account_eligible !== false &&
            schedule.shift_enabled_today === true &&
            schedule.shift_window_open === true &&
            schedule.corepay_account_ready === true;
        if (presenceInProgress || (!shouldRenewMaster && !shouldRenewChild)) return;
        presenceInProgress = true;
        try {
            const response = await fetch('/api/agent-portal/corepay/presence', {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    ...(role === 'agent' ? { 'X-Agent-Portal': 'admin' } : {})
                },
                body: JSON.stringify(role === 'master_agent'
                    ? { online: true, heartbeat: true }
                    : { online: true })
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || `Availability update failed (${response.status})`);
            }
            if (role === 'master_agent' && result.availability) {
                schedule = result.availability;
                render();
            }
        } catch (error) {
            console.error('Could not renew child-agent COREPAY availability:', error);
            status.textContent = `COREPAY availability could not be renewed: ${error.message}`;
        } finally {
            presenceInProgress = false;
        }
    }

    async function toggleShift() {
        if (!schedule || requestInProgress || loading) return;
        const isMasterAgent = role === 'master_agent';
        const enabled = isMasterAgent
            ? schedule.manual_enabled !== true
            : schedule.shift_enabled_today !== true;
        let updateError = '';
        requestInProgress = true;
        toggle.disabled = true;
        status.textContent = enabled
            ? (isMasterAgent ? 'Turning COREPAY availability on...' : 'Turning your COREPAY shift on...')
            : (isMasterAgent ? 'Turning COREPAY availability off...' : 'Turning your COREPAY shift off...');
        try {
            const response = await fetch(
                isMasterAgent
                    ? '/api/agent-portal/corepay/presence'
                    : '/api/agent-portal/corepay/shift',
                {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        ...(role === 'agent' ? { 'X-Agent-Portal': 'admin' } : {})
                    },
                    body: JSON.stringify(isMasterAgent ? { online: enabled } : { enabled })
                }
            );
            const result = await response.json();
            const availability = isMasterAgent ? result.availability : result.shift;
            if (!response.ok || !result.success || !availability) {
                throw new Error(result.message || `Shift update failed (${response.status})`);
            }
            schedule = availability;
            render();
            status.textContent = result.message || 'COREPAY availability updated.';
            if (typeof global.showNotification === 'function') {
                global.showNotification(status.textContent, 'success');
            }
        } catch (error) {
            console.error('Could not update COREPAY availability:', error);
            updateError = error.message;
            await refresh();
            if (typeof global.showNotification === 'function') {
                global.showNotification(updateError, 'error');
            } else if (typeof global.alert === 'function') {
                global.alert(updateError);
            }
        } finally {
            requestInProgress = false;
            render();
            if (updateError) status.textContent = updateError;
        }
    }

    function init(agentRole) {
        const shouldShow = agentRole === 'agent' || agentRole === 'master_agent';
        panel.hidden = !shouldShow;
        if (!shouldShow || active) return;
        role = agentRole;
        active = true;
        toggle.addEventListener('click', toggleShift);
        const initialRefresh = refresh();
        if (role === 'master_agent') initialRefresh.then(renewPresence);
        global.setInterval(() => {
            refresh().then(renewPresence);
        }, 20000);
    }

    global.ChildAgentShiftControl = { init };
})(window);
