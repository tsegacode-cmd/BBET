(function (global) {
    'use strict';

    const pageSize = 10;
    let agents = [];
    let page = 1;
    let loading = false;
    let balanceInProgress = false;
    let lastLoadFailed = false;
    let refreshTimer = null;
    let balanceHandlerAttached = false;
    let accountCategoryHandlerAttached = false;

    function renderPagination() {
        const container = document.getElementById('child-agent-pagination');
        if (!container) return;
        container.replaceChildren();
        const totalPages = Math.max(1, Math.ceil(getVisibleAgents().length / pageSize));
        page = Math.min(page, totalPages);
        if (totalPages <= 1) return;

        const previous = document.createElement('button');
        previous.type = 'button';
        previous.textContent = 'Previous';
        previous.disabled = page <= 1;
        previous.addEventListener('click', () => {
            page -= 1;
            render();
        });
        const info = document.createElement('span');
        info.textContent = `Page ${page} of ${totalPages}`;
        const next = document.createElement('button');
        next.type = 'button';
        next.textContent = 'Next';
        next.disabled = page >= totalPages;
        next.addEventListener('click', () => {
            page += 1;
            render();
        });
        container.append(previous, info, next);
    }

    function addCell(row, value) {
        const cell = row.insertCell();
        cell.textContent = value == null || value === '' ? '—' : String(value);
        return cell;
    }

    function formatCreatedAt(value) {
        if (!value) return '—';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return String(value);
        return `${new Intl.DateTimeFormat('en-ET', {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: 'Africa/Addis_Ababa'
        }).format(date)} EAT`;
    }

    function getPaymentAccounts(child) {
        if (Array.isArray(child.corepay_accounts)) return child.corepay_accounts.filter(Boolean);
        return child.corepay_account ? [child.corepay_account] : [];
    }

    function getAccountCategory(account) {
        const provider = String(account.provider || '').trim().toLowerCase();
        if (provider === 'bank') {
            const bankName = String(account.bank_name || 'Other bank').trim() || 'Other bank';
            return { value: `bank:${bankName.toLocaleLowerCase()}`, label: bankName };
        }
        const labels = {
            telebirr: 'Telebirr',
            cbe: 'CBE Birr',
            ebirr: 'KAAFIEBIRR',
            kaafiebirr: 'KAAFIEBIRR',
            coopayebirr: 'COOPAYEBIRR',
            mpesa: 'MPESA',
            boa: 'BOA',
            zemen: 'ZEMEN',
            siinqee: 'SIINQEE'
        };
        return {
            value: `wallet:${provider || 'other'}`,
            label: labels[provider] || account.bank_name || provider || 'Other payment account'
        };
    }

    function getAccountCategories() {
        const categories = new Map();
        agents.forEach(child => {
            const accounts = getPaymentAccounts(child);
            if (!accounts.length) {
                categories.set('missing', { value: 'missing', label: 'No COREPAY account' });
                return;
            }
            accounts.forEach(account => {
                const category = getAccountCategory(account);
                categories.set(category.value, category);
            });
        });
        return [...categories.values()].sort((left, right) =>
            left.label.localeCompare(right.label, undefined, { sensitivity: 'base' })
        );
    }

    function refreshAccountCategoryFilter() {
        const select = document.getElementById('child-agent-account-category');
        if (!select) return;
        const previousValue = select.value || 'all';
        const categories = getAccountCategories();
        select.replaceChildren();
        const allOption = document.createElement('option');
        allOption.value = 'all';
        allOption.textContent = 'All bank and wallet categories';
        select.appendChild(allOption);
        categories.forEach(category => {
            const option = document.createElement('option');
            option.value = category.value;
            option.textContent = category.label;
            select.appendChild(option);
        });
        select.value = previousValue === 'all' ||
            categories.some(category => category.value === previousValue)
            ? previousValue
            : 'all';
    }

    function getSelectedAccountCategory() {
        const select = document.getElementById('child-agent-account-category');
        return select ? select.value || 'all' : 'all';
    }

    function getVisibleAgents() {
        const category = getSelectedAccountCategory();
        if (category === 'all') return agents;
        return agents.filter(child => category === 'missing'
            ? getPaymentAccounts(child).length === 0
            : getPaymentAccounts(child).some(account =>
                getAccountCategory(account).value === category
            ));
    }

    function getVisiblePaymentAccounts(child) {
        const accounts = getPaymentAccounts(child);
        const category = getSelectedAccountCategory();
        return category === 'all'
            ? accounts
            : accounts.filter(account => getAccountCategory(account).value === category);
    }

    function hasCorepayAccount(child) {
        return child.corepay_account_ready === true ||
            getPaymentAccounts(child).length > 0 ||
            Boolean(child.corepay_account);
    }

    function attachAccountCategoryHandler() {
        if (accountCategoryHandlerAttached) return;
        const select = document.getElementById('child-agent-account-category');
        if (!select) return;
        accountCategoryHandlerAttached = true;
        select.addEventListener('change', () => {
            page = 1;
            render();
        });
    }

    function renderShiftStatus(child) {
        if (!hasCorepayAccount(child)) {
            return 'DISABLED · add a COREPAY bank or wallet account; excluded from shift balance';
        }
        if (child.shift_account_eligible !== true) {
            return 'Needs shift balance · balance shifts or assign hours';
        }
        const shift = child.shift;
        if (!shift) return 'Shift not configured · balance shifts or assign hours';
        const shiftWindow = `${global.ChildAgentShiftTimeFormat.formatShiftWindow(shift.shift_start, shift.shift_end)} EAT`;
        if (!shift.corepay_account_ready) return `Add a COREPAY bank/wallet account in Tracking Live · ${shiftWindow}`;
        if (!shift.shift_window_open) {
            return shift.shift_completed
                ? `Working hours completed · OFF · ${shiftWindow}`
                : `Waiting for scheduled hours · OFF · ${shiftWindow}`;
        }
        if (!shift.shift_enabled_today) return `Waiting for child agent to turn shift ON · ${shiftWindow}`;
        if (shift.presence_online === false) return `Shift ON · reconnecting COREPAY availability · ${shiftWindow}`;
        return `ON · visible on COREPAY · ${shiftWindow}`;
    }

    function render() {
        const body = document.getElementById('child-agent-list');
        if (!body) return;
        body.replaceChildren();
        const visibleAgents = getVisibleAgents();
        if (!visibleAgents.length) {
            const row = body.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 13;
            cell.textContent = agents.length
                ? 'No Child Agents have a payment account in this category.'
                : 'No Agent accounts have been created under your account yet.';
            renderPagination();
            return;
        }

        const start = (page - 1) * pageSize;
        visibleAgents.slice(start, start + pageSize).forEach((child, index) => {
            const row = body.insertRow();
            addCell(row, child.fullname);

            const teamCell = row.insertCell();
            const teamInput = document.createElement('input');
            teamInput.className = 'child-team-name-input';
            teamInput.type = 'text';
            teamInput.maxLength = 40;
            teamInput.required = true;
            teamInput.value = child.team_name || `Team ${start + index + 1}`;
            teamInput.disabled = !hasCorepayAccount(child);
            teamInput.setAttribute('aria-label', `Team name for ${child.fullname || child.username}`);
            teamCell.appendChild(teamInput);
            const groupLabel = document.createElement('small');
            groupLabel.className = 'child-team-group-label';
            groupLabel.textContent = Number(child.shift_group_number) > 0
                ? `24-hour Shift Group ${Number(child.shift_group_number)}`
                : hasCorepayAccount(child) ? 'Individual shift schedule' : 'Not assigned to a shift group';
            teamCell.appendChild(groupLabel);

            addCell(row, child.username);
            addCell(row, child.phone);
            addCell(row, child.merchant_id);

            const accountCell = row.insertCell();
            const paymentAccounts = getVisiblePaymentAccounts(child);
            if (paymentAccounts.length) {
                const accountList = document.createElement('div');
                accountList.className = 'child-team-payment-accounts';
                paymentAccounts.forEach(account => {
                    const accountCard = document.createElement('div');
                    accountCard.className = 'child-team-payment-card';
                    const brand = document.createElement('div');
                    brand.className = 'child-team-payment-brand';
                    EthiopianPaymentProviders.renderBrand(brand, account);
                    const number = document.createElement('small');
                    number.textContent = `${account.account_holder} · ${account.account_number}`;
                    accountCard.append(brand, number);
                    accountList.appendChild(accountCard);
                });
                accountCell.appendChild(accountList);
            } else {
                accountCell.textContent = 'Not eligible · add a COREPAY bank or wallet';
            }

            const startCell = row.insertCell();
            const startInput = document.createElement('input');
            startInput.className = 'child-team-shift-start';
            startInput.type = 'time';
            startInput.required = true;
            startInput.value = child.shift ? child.shift.shift_start : '';
            startInput.disabled = !hasCorepayAccount(child);
            startInput.setAttribute('aria-label', `Ethiopia-time shift start for ${child.fullname || child.username}`);
            startCell.appendChild(startInput);
            const startTimeDisplay = document.createElement('small');
            startTimeDisplay.className = 'child-team-shift-time-display';
            const updateStartTimeDisplay = () => {
                startTimeDisplay.textContent = startInput.value
                    ? `${global.ChildAgentShiftTimeFormat.formatShiftTime(startInput.value)} EAT`
                    : 'Select a start time';
            };
            startInput.addEventListener('input', updateStartTimeDisplay);
            startCell.appendChild(startTimeDisplay);
            updateStartTimeDisplay();

            const durationCell = row.insertCell();
            const durationInput = document.createElement('input');
            durationInput.className = 'child-team-shift-duration';
            durationInput.type = 'number';
            durationInput.min = '1';
            durationInput.max = '24';
            durationInput.step = 'any';
            durationInput.required = true;
            durationInput.value = child.shift
                ? (Number(child.shift.shift_duration_minutes) / 60).toFixed(2)
                : hasCorepayAccount(child) ? '4.00' : '';
            durationInput.disabled = !hasCorepayAccount(child);
            durationInput.setAttribute('aria-label', `Shift hours for ${child.fullname || child.username}`);
            durationCell.appendChild(durationInput);

            const scheduleCell = row.insertCell();
            const scheduleStatus = document.createElement('small');
            scheduleStatus.className = 'child-team-shift-status';
            scheduleStatus.textContent = renderShiftStatus(child);
            scheduleCell.appendChild(scheduleStatus);

            addCell(row, `${Number(child.balance || 0).toLocaleString()} ETB`);
            addCell(row, child.status || 'active');
            addCell(row, formatCreatedAt(child.created_at));

            const actionCell = row.insertCell();
            actionCell.className = 'child-team-shift-action';
            const save = document.createElement('button');
            save.className = 'accept-button';
            save.type = 'button';
            save.textContent = hasCorepayAccount(child)
                ? 'Save team and shift'
                : 'COREPAY account required';
            save.disabled = !hasCorepayAccount(child);
            save.addEventListener('click', async () => {
                if (!teamInput.value.trim() || !startInput.value) {
                    scheduleStatus.textContent = 'Enter a team name and shift start time.';
                    return;
                }
                const durationHours = Number(durationInput.value);
                const durationMinutes = Math.round(durationHours * 60);
                if (!Number.isFinite(durationHours) || durationHours < 1 || durationHours > 24 ||
                    Math.abs(durationHours * 60 - durationMinutes) > 0.001) {
                    scheduleStatus.textContent = 'Enter a duration from 1 to 24 hours in whole-minute increments.';
                    return;
                }
                const startParts = startInput.value.split(':').map(Number);
                const startMinute = startParts[0] * 60 + startParts[1];
                if (startMinute + durationMinutes > 1440) {
                    scheduleStatus.textContent = 'The shift must end by midnight Ethiopia time.';
                    return;
                }
                save.disabled = true;
                scheduleStatus.textContent = 'Saving shift settings...';
                try {
                    const response = await fetch(`/api/agent-portal/children/agents/${encodeURIComponent(child.id)}/shift`, {
                        method: 'PUT',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                        body: JSON.stringify({
                            teamName: teamInput.value.trim(),
                            shiftStart: startInput.value,
                            durationMinutes: Math.round(Number(durationInput.value) * 60)
                        })
                    });
                    const result = await response.json();
                    if (!response.ok || !result.success || !result.shift) {
                        throw new Error(result.message || `Shift save failed (${response.status})`);
                    }
                    child.team_name = teamInput.value.trim();
                    child.shift = result.shift;
                    child.shift_account_eligible = true;
                    scheduleStatus.textContent = result.message;
                } catch (error) {
                    console.error('Could not save child-agent team and shift:', error);
                    scheduleStatus.textContent = `Could not save shift: ${error.message}`;
                } finally {
                    save.disabled = !hasCorepayAccount(child);
                }
            });
            actionCell.appendChild(save);
        });
        renderPagination();
    }

    function attachBalanceHandler() {
        if (balanceHandlerAttached) return;
        const button = document.getElementById('balance-child-agent-shifts');
        const status = document.getElementById('child-agent-list-status');
        if (!button || !status) return;
        balanceHandlerAttached = true;
        button.addEventListener('click', async () => {
            if (loading || balanceInProgress) return;
            if (!global.confirm(
                'This balances only Child Agents with saved COREPAY bank or wallet accounts. Agents without an account remain listed but disabled and are excluded. Every group of up to six receives its own full 24-hour schedule, divided evenly among that group. Groups can be online at the same time. Balancing turns shifts OFF, so eligible agents must turn them on again. Continue?'
            )) return;

            const refreshButton = document.getElementById('refresh-child-agent-teams');
            balanceInProgress = true;
            button.disabled = true;
            if (refreshButton) refreshButton.disabled = true;
            status.textContent = 'Balancing child-agent shifts...';
            try {
                const response = await fetch('/api/agent-portal/children/agents/balance-shifts', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { Accept: 'application/json' }
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `Shift balance failed (${response.status})`);
                }
                await load(true, true);
                status.textContent = lastLoadFailed
                    ? `${result.message} The team list could not be refreshed: ${status.textContent}`
                    : result.message;
            } catch (error) {
                console.error('Could not balance child-agent shifts:', error);
                status.textContent = `Could not balance shifts: ${error.message}`;
            } finally {
                balanceInProgress = false;
                button.disabled = false;
                if (refreshButton) refreshButton.disabled = false;
            }
        });
    }

    async function load(silent, force) {
        const status = document.getElementById('child-agent-list-status');
        const body = document.getElementById('child-agent-list');
        if (!status || !body) return [];
        if (loading || (balanceInProgress && !force)) return agents;
        loading = true;
        const balanceButton = document.getElementById('balance-child-agent-shifts');
        if (balanceButton && !balanceInProgress) balanceButton.disabled = true;
        lastLoadFailed = false;
        attachBalanceHandler();
        attachAccountCategoryHandler();
        if (!silent) status.textContent = 'Loading team accounts and shift settings...';
        if (!refreshTimer && typeof global.setInterval === 'function') {
            refreshTimer = global.setInterval(() => {
                if (!balanceInProgress && !body.contains(document.activeElement)) load(true);
            }, 20000);
        }
        try {
            const response = await fetch('/api/agent-portal/children/agents', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.agents)) {
                throw new Error(result.message || `Request failed (${response.status})`);
            }
            agents = result.agents;
            refreshAccountCategoryFilter();
            page = Math.min(page, Math.max(1, Math.ceil(getVisibleAgents().length / pageSize)));
            render();
            const eligibleCount = agents.filter(hasCorepayAccount).length;
            status.textContent =
                `${agents.length} child agent(s); ${eligibleCount} eligible for shift balancing. Each group of up to six has an independent 24-hour rotation, so groups may overlap. Filter by wallet or bank; agents with multiple accounts appear in each matching category. Live status refreshes every 20 seconds.`;
            return agents;
        } catch (error) {
            lastLoadFailed = true;
            console.error('Could not load child-agent team settings:', error);
            status.textContent = `Could not load team accounts: ${error.message}`;
            body.replaceChildren();
            const row = body.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 13;
            cell.textContent = error.message;
            renderPagination();
            return [];
        } finally {
            loading = false;
            if (balanceButton && !balanceInProgress) balanceButton.disabled = false;
        }
    }

    global.ChildAgentTeamManager = { load };
})(window);
