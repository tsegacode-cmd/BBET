(function() {
    if (window.profileCausesInitialized) return;
    window.profileCausesInitialized = true;

    const state = {
        requests: [],
        causes: [],
        completedCauses: [],
        donors: { direct: [], gaming: [] },
        receivedDonations: [],
        donations: { direct: [], gaming: [] },
        pages: Object.create(null),
        donorScope: 'direct',
        loadedUserId: null
    };

    const style = document.createElement('style');
    style.textContent = `
        .profile-popup-details-form { display:grid; gap:10px; }
        .profile-popup-details-form label { display:grid; gap:5px; color:var(--shell-text-muted); font-size:.8rem; }
        .profile-popup-details-form input { box-sizing:border-box; width:100%; padding:9px; border:1px solid var(--shell-border); border-radius:6px; background:var(--shell-bg); color:var(--shell-text); }
        .profile-popup-details-form button, .profile-my-cause button, .profile-my-cause a { border:1px solid var(--shell-accent-border); border-radius:7px; padding:8px 11px; background:var(--shell-accent-soft); color:var(--shell-text); cursor:pointer; font:inherit; }
        .profile-my-cause h3, .profile-my-cause h4 { margin:0; color:var(--shell-text); }
        .profile-my-cause p { color:var(--shell-text-muted); }
        .profile-my-cause-heading, .profile-my-cause-actions, .profile-my-cause-tabs, .profile-cause-pagination { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
        .profile-my-cause-heading { justify-content:space-between; margin-bottom:12px; }
        .profile-my-cause-heading p { margin:4px 0 0; font-size:.8rem; }
        .profile-my-cause-tabs { margin:12px 0; border-bottom:1px solid var(--shell-border); padding-bottom:10px; }
        .profile-my-cause-tabs button.active { background:var(--shell-accent); color:var(--shell-on-accent); }
        .profile-my-cause-status { min-height:1em; font-size:.8rem; }
        .profile-cause-list { display:grid; gap:9px; }
        .profile-cause-card { border:1px solid var(--shell-border); border-radius:9px; padding:12px; background:var(--shell-bg); color:var(--shell-text); }
        .profile-cause-card-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
        .profile-cause-card p { margin:6px 0; font-size:.78rem; }
        .profile-cause-status { font-weight:700; font-size:.75rem; text-transform:uppercase; }
        .profile-cause-pagination { justify-content:center; margin:12px 0; font-size:.78rem; color:var(--shell-text-muted); }
        .profile-cause-claim { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:10px; }
        .profile-cause-claim input { width:130px; padding:8px; border:1px solid var(--shell-border); border-radius:6px; background:var(--shell-card); color:var(--shell-text); }
        .profile-cause-receipts { display:flex; gap:7px; margin-top:8px; }
    `;
    document.head.appendChild(style);

    function getUser() {
        try {
            return JSON.parse(sessionStorage.getItem('currentUser') ||
                localStorage.getItem('currentUser') || 'null');
        } catch (error) {
            console.error('Could not read the signed-in profile for cause data:', error);
            return null;
        }
    }

    function getSessionToken() {
        return sessionStorage.getItem('appSessionToken') ||
            localStorage.getItem('appSessionToken') || '';
    }

    async function requestJson(path, options) {
        const response = await fetch('/api/fund' + path, Object.assign({
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        }, options || {}));
        const result = await response.json();
        if (!response.ok || !result || !result.success) {
            throw new Error(result && result.message || `Fund request failed (${response.status})`);
        }
        return result;
    }

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text !== undefined && text !== null) node.textContent = String(text);
        if (className) node.className = className;
        return node;
    }

    function money(value) {
        return (Number(value) || 0).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }) + ' ETB';
    }

    function date(value) {
        if (!value) return 'Date unavailable';
        const parsed = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
        return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
    }

    function makeCard(title, status) {
        const card = element('article', null, 'profile-cause-card');
        const header = element('div', null, 'profile-cause-card-head');
        header.append(element('h4', title || 'Fund cause'));
        const badge = element('span', status || '', 'profile-cause-status');
        header.append(badge);
        card.append(header);
        return card;
    }

    function appendPagination(container, key, total, pageSize, renderPage) {
        const pages = Math.max(1, Math.ceil(total / pageSize));
        const page = Math.min(state.pages[key] || 0, pages - 1);
        state.pages[key] = page;
        const start = page * pageSize;
        renderPage(start, pageSize);
        if (pages <= 1) return;

        const nav = element('div', null, 'profile-cause-pagination');
        const previous = element('button', 'Previous');
        previous.type = 'button';
        previous.dataset.profileCausePage = key;
        previous.dataset.direction = '-1';
        previous.disabled = page === 0;
        const label = element('span', `Page ${page + 1} of ${pages}`);
        const next = element('button', 'Next');
        next.type = 'button';
        next.dataset.profileCausePage = key;
        next.dataset.direction = '1';
        next.disabled = page >= pages - 1;
        nav.append(previous, label, next);
        container.append(nav);
    }

    function renderRequests(panel) {
        panel.replaceChildren();
        const requests = state.requests;
        if (!requests.length) {
            panel.append(element('p', 'No cause requests yet.'));
            return;
        }
        const list = element('div', null, 'profile-cause-list');
        requests.forEach(request => {
            const completed = Number(request.completed) === 1 ||
                String(request.status).toLowerCase() === 'completed';
            const card = makeCard(
                `${request.firstName || ''} ${request.lastName || ''}`.trim() || 'Cause request',
                completed ? 'Complete' : request.status
            );
            card.append(
                element('p', request.reason || 'No request details'),
                element('p', `Category: ${request.category || '—'} · Submitted: ${date(request.created_at)}`)
            );
            if (Number(request.approvedAmount) > 0) {
                card.append(element('p', `Approved: ${money(request.approvedAmount)}`));
            }
            if (request.adminNote) card.append(element('p', `Root note: ${request.adminNote}`));
            list.append(card);
        });
        panel.append(list);
    }

    function renderCauseCards(panel) {
        panel.replaceChildren();
        if (!state.causes.length && !state.completedCauses.length) {
            panel.append(element('p', 'No fund cards are linked to your account yet.'));
            return;
        }
        const activeTitle = element('h4', 'Active and awaiting Root review');
        panel.append(activeTitle);
        const activeList = element('div', null, 'profile-cause-list');
        appendPagination(activeList, 'causes', state.causes.length, 5, (start, count) => {
            const causes = state.causes.slice(start, start + count);
            if (!causes.length) activeList.append(element('p', 'No active fund cards.'));
            causes.forEach(cause => {
                const payout = cause.payout_request || {};
                const ownerCompleted = Boolean(cause.owner_completed_at);
                const card = makeCard(
                    cause.title,
                    payout.status || (ownerCompleted ? 'Ready for Root' : (cause.goal_met ? 'Goal complete' : cause.status))
                );
                card.append(
                    element('p', `Raised ${money(cause.raised)} of ${money(cause.goal)} · ${cause.percent || 0}%`),
                    element('p', `Direct: ${money(cause.raised_direct)} · Gaming: ${money(cause.raised_gaming)} · Fees: ${money(cause.platform_fee_total)}`),
                    element('p', `Available to claim: ${money(cause.causer_net)} · Donors: ${cause.donors || 0}`)
                );
                if (payout.status === 'pending') {
                    card.append(element('p', `Claim ${money(payout.requested_amount)} sent to Root. Waiting for confirmation.`));
                } else if (payout.status === 'rejected') {
                    card.append(element('p', 'Root rejected the previous claim. You can submit it again.'));
                }
                if (cause.goal_met && !ownerCompleted && payout.status !== 'pending' && payout.status !== 'approved') {
                    const form = element('form', null, 'profile-cause-claim');
                    form.dataset.profileCompleteForm = String(cause.post_id);
                    const submit = element('button', 'Mark cause complete');
                    submit.type = 'submit';
                    form.append(submit);
                    card.append(form);
                } else if (ownerCompleted && cause.goal_met && payout.status !== 'pending' && payout.status !== 'approved') {
                    card.append(element('p', 'Cause marked complete. Send the payout request to Root for review.'));
                    const form = element('form', null, 'profile-cause-claim');
                    form.dataset.profileClaimForm = String(cause.post_id);
                    const amount = document.createElement('input');
                    amount.type = 'number';
                    amount.name = 'amount';
                    amount.min = '0.01';
                    amount.max = String(Number(cause.causer_net) || Number(cause.raised) || 0);
                    amount.step = '0.01';
                    amount.placeholder = 'Claim amount (optional)';
                    const submit = element('button', 'Send claim to Root');
                    submit.type = 'submit';
                    form.append(amount, submit);
                    card.append(form);
                }
                activeList.append(card);
            });
        });
        panel.append(activeList);

        if (state.completedCauses.length) {
            panel.append(element('h4', 'Completed and paid'));
            const completedList = element('div', null, 'profile-cause-list');
            appendPagination(completedList, 'completed-causes', state.completedCauses.length, 5, (start, count) => {
                state.completedCauses.slice(start, start + count).forEach(cause => {
                    const card = makeCard(cause.title || cause.cause_name, 'Complete');
                    card.append(
                        element('p', `Goal ${money(cause.goal)} · Raised ${money(cause.raised)}`),
                        element('p', `Direct: ${money(cause.raised_direct)} · Gaming: ${money(cause.raised_gaming)}`),
                        element('p', `Paid to wallet: ${money(cause.approved_amount)} · Confirmed: ${date(cause.paid_at)}`)
                    );
                    completedList.append(card);
                });
            });
            panel.append(completedList);
        }
    }

    function renderDonors(panel) {
        panel.replaceChildren();
        const controls = element('div', null, 'profile-my-cause-tabs');
        ['direct', 'gaming'].forEach(scope => {
            const button = element('button', scope === 'direct' ? 'Direct donors' : 'Gaming donors');
            button.type = 'button';
            button.dataset.profileDonorScope = scope;
            button.classList.toggle('active', state.donorScope === scope);
            controls.append(button);
        });
        panel.append(controls);
        const donors = state.donors[state.donorScope] || [];
        if (!donors.length) {
            panel.append(element('p', `No ${state.donorScope} donors found for your fund cards.`));
        } else {
            const list = element('div', null, 'profile-cause-list');
            appendPagination(list, `donors-${state.donorScope}`, donors.length, 10, (start, count) => {
                donors.slice(start, start + count).forEach(donor => {
                    const card = makeCard(donor.name || donor.username, money(donor.total));
                    card.append(
                        element('p', `Player: ${donor.username || '—'} · Donations: ${donor.donations || 0} · Cards supported: ${donor.posts_supported || 0}`),
                        element('p', `Direct: ${money(donor.direct_total)} · Gaming: ${money(donor.gaming_total)} · Last donation: ${date(donor.last_donation_at)}`)
                    );
                    list.append(card);
                });
            });
            panel.append(list);
        }

        const receivedTotal = state.receivedDonations.reduce((total, donation) => total + (Number(donation.amount) || 0), 0);
        panel.append(element('h4', `Individual donation activity · ${money(receivedTotal)} received`));
        const activity = element('div', null, 'profile-cause-list');
        appendPagination(activity, 'donor-activity', state.receivedDonations.length, 10, (start, count) => {
            const rows = state.receivedDonations.slice(start, start + count);
            if (!rows.length) activity.append(element('p', 'No individual donations have been recorded for your causes yet.'));
            rows.forEach(donation => {
                const source = String(donation.source || '').toLowerCase() === 'auto' ? 'Gaming contribution' : 'Direct donation';
                const donorName = donation.donor_username || donation.donor_name || 'Player';
                const card = makeCard(donation.cause_name || 'Fund cause', money(donation.amount));
                card.append(
                    element('p', `From: ${donorName} · ${source} · ${date(donation.created_at)}`)
                );
                activity.append(card);
            });
        });
        panel.append(activity);
    }

    function receiptLinks(donation) {
        const token = getSessionToken();
        if (!token) return null;
        const base = `/api/fund/receipt/${encodeURIComponent(donation.id)}?session=${encodeURIComponent(token)}`;
        const links = element('div', null, 'profile-cause-receipts');
        const view = element('a', 'View PDF');
        view.href = base + '&view=1';
        view.target = '_blank';
        view.rel = 'noopener';
        const download = element('a', 'Download PDF');
        download.href = base;
        download.download = `fund-receipt-${donation.id}.pdf`;
        links.append(view, download);
        return links;
    }

    function renderDonations(panel) {
        panel.replaceChildren();
        [['direct', 'Direct donations'], ['gaming', 'Gaming donations']].forEach(([key, title]) => {
            panel.append(element('h4', title));
            const donations = state.donations[key] || [];
            const list = element('div', null, 'profile-cause-list');
            appendPagination(list, `donations-${key}`, donations.length, 10, (start, count) => {
                const rows = donations.slice(start, start + count);
                if (!rows.length) list.append(element('p', `No ${key} donations yet.`));
                rows.forEach(donation => {
                    const card = makeCard(donation.cause_name, money(donation.amount));
                    card.append(element('p', `${date(donation.created_at)} · ${key === 'gaming' ? 'Donated while playing' : 'Direct donation'}`));
                    if (donation.cause_completed) card.append(element('p', 'Goal complete. Thank you for supporting this cause.'));
                    const links = receiptLinks(donation);
                    if (links) card.append(links);
                    list.append(card);
                });
            });
            panel.append(list);
        });
    }

    async function loadRequests(user) {
        const panel = document.querySelector('[data-profile-cause-panel="requests"]');
        try {
            const result = await requestJson(`/requests/${encodeURIComponent(user.id)}`);
            state.requests = Array.isArray(result.requests) ? result.requests : [];
            renderRequests(panel);
        } catch (error) {
            panel.replaceChildren(element('p', error.message || 'Could not load cause requests.'));
            throw error;
        }
    }

    async function loadCauses(user) {
        const panel = document.querySelector('[data-profile-cause-panel="causes"]');
        try {
            const username = encodeURIComponent(user.username || '');
            const [earnings, completed] = await Promise.all([
                requestJson(`/earnings?username=${username}`),
                requestJson(`/completed-posts?username=${username}`)
            ]);
            state.causes = Array.isArray(earnings.earnings) ? earnings.earnings : [];
            state.completedCauses = Array.isArray(completed.data) ? completed.data : [];
            renderCauseCards(panel);
        } catch (error) {
            panel.replaceChildren(element('p', error.message || 'Could not load your fund cards.'));
            throw error;
        }
    }

    async function loadDonors(user) {
        const panel = document.querySelector('[data-profile-cause-panel="donors"]');
        try {
            const username = encodeURIComponent(user.username || '');
            const token = getSessionToken();
            if (!token) throw new Error('Sign in again to view cause donor activity.');
            const options = { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } };
            const [direct, gaming, received] = await Promise.all([
                requestJson(`/donors?username=${username}&scope=direct`),
                requestJson(`/donors?username=${username}&scope=gaming`),
                requestJson('/my-cause-donations', options)
            ]);
            state.donors.direct = Array.isArray(direct.donors) ? direct.donors : [];
            state.donors.gaming = Array.isArray(gaming.donors) ? gaming.donors : [];
            state.receivedDonations = Array.isArray(received.donations) ? received.donations : [];
            renderDonors(panel);
        } catch (error) {
            panel.replaceChildren(element('p', error.message || 'Could not load donor lists.'));
            throw error;
        }
    }

    async function loadDonations(user) {
        const panel = document.querySelector('[data-profile-cause-panel="donations"]');
        const token = getSessionToken();
        if (!token) {
            panel.replaceChildren(element('p', 'Sign in again to view your donations and receipts.'));
            return;
        }
        try {
            const options = { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } };
            const [direct, gaming] = await Promise.all([
                requestJson(`/donations/${encodeURIComponent(user.id)}?source=manual`, options),
                requestJson(`/donations/${encodeURIComponent(user.id)}?source=auto`, options)
            ]);
            state.donations.direct = Array.isArray(direct.data) ? direct.data : [];
            state.donations.gaming = Array.isArray(gaming.data) ? gaming.data : [];
            renderDonations(panel);
        } catch (error) {
            panel.replaceChildren(element('p', error.message || 'Could not load your donations.'));
            throw error;
        }
    }

    async function loadDashboard() {
        const user = getUser();
        const status = document.querySelector('[data-profile-cause-status]');
        if (!user || !user.id) {
            if (status) status.textContent = 'Sign in to view your requests, causes, and donations.';
            return;
        }
        if (status) status.textContent = 'Loading your cause information…';
        const tasks = [loadRequests(user), loadCauses(user), loadDonors(user), loadDonations(user)];
        const results = await Promise.allSettled(tasks);
        if (status) {
            const failures = results.filter(result => result.status === 'rejected').length;
            status.textContent = failures
                ? 'Some cause information could not be loaded. Use Refresh to try again.'
                : `Updated ${new Date().toLocaleTimeString()}`;
        }
        state.loadedUserId = user.id;
    }

    async function submitClaim(form) {
        const user = getUser();
        const status = document.querySelector('[data-profile-cause-status]');
        const completePostId = form.dataset.profileCompleteForm;
        const postId = completePostId || form.dataset.profileClaimForm;
        if (!user || !user.id || !user.username) {
            throw new Error('Sign in again before completing a cause or requesting its payout.');
        }
        const token = getSessionToken();
        if (!token) throw new Error('Sign in again before completing a cause or requesting its payout.');

        const submit = form.querySelector('button[type="submit"]');
        submit.disabled = true;
        if (status) status.textContent = completePostId
            ? 'Marking the cause complete…'
            : 'Sending claim to Root for review…';
        try {
            const result = await requestJson(completePostId
                ? `/posts/${encodeURIComponent(postId)}/complete`
                : `/posts/${encodeURIComponent(postId)}/request-amount`, {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify(completePostId
                    ? {}
                    : { requestedAmount: form.elements.amount.value.trim() || undefined })
            });
            if (status) status.textContent = result.message || 'Claim sent to Root.';
            await loadCauses(user);
        } finally {
            submit.disabled = false;
        }
    }

    document.addEventListener('click', event => {
        const tab = event.target.closest('.profile-tab[data-tab="my-cause"]');
        if (tab) loadDashboard();

        const refresh = event.target.closest('[data-profile-cause-refresh]');
        if (refresh) loadDashboard();

        const request = event.target.closest('[data-profile-cause-request]');
        if (request) {
            if (typeof window.closeProfilePopup === 'function') window.closeProfilePopup();
            window.location.assign('/fund/index.html#request');
        }

        const viewButton = event.target.closest('[data-profile-cause-view]');
        if (viewButton) {
            const root = viewButton.closest('.profile-my-cause');
            const view = viewButton.dataset.profileCauseView;
            root.querySelectorAll('[data-profile-cause-view]').forEach(button =>
                button.classList.toggle('active', button === viewButton));
            root.querySelectorAll('[data-profile-cause-panel]').forEach(panel =>
                panel.hidden = panel.dataset.profileCausePanel !== view);
        }

        const scopeButton = event.target.closest('[data-profile-donor-scope]');
        if (scopeButton) {
            state.donorScope = scopeButton.dataset.profileDonorScope;
            renderDonors(document.querySelector('[data-profile-cause-panel="donors"]'));
        }

        const pageButton = event.target.closest('[data-profile-cause-page]');
        if (pageButton && !pageButton.disabled) {
            const key = pageButton.dataset.profileCausePage;
            state.pages[key] = Math.max(0, (state.pages[key] || 0) + Number(pageButton.dataset.direction));
            const panels = {
                causes: 'causes',
                'completed-causes': 'causes',
                'donors-direct': 'donors',
                'donors-gaming': 'donors',
                'donor-activity': 'donors',
                'donations-direct': 'donations',
                'donations-gaming': 'donations'
            };
            const panelName = panels[key];
            if (panelName === 'causes') renderCauseCards(document.querySelector('[data-profile-cause-panel="causes"]'));
            if (panelName === 'donors') renderDonors(document.querySelector('[data-profile-cause-panel="donors"]'));
            if (panelName === 'donations') renderDonations(document.querySelector('[data-profile-cause-panel="donations"]'));
        }
    });

    document.addEventListener('submit', event => {
        const profileForm = event.target.closest('[data-profile-save-form]');
        if (profileForm) {
            event.preventDefault();
            saveProfile(profileForm);
            return;
        }
        const claimForm = event.target.closest('[data-profile-claim-form], [data-profile-complete-form]');
        if (claimForm) {
            event.preventDefault();
            submitClaim(claimForm).catch(error => {
                console.error('Could not send cause payout claim:', error);
                const status = document.querySelector('[data-profile-cause-status]');
                if (status) status.textContent = error.message || 'Could not send the claim.';
            });
        }
    });

    async function saveProfile(form) {
        const user = getUser();
        const status = form.querySelector('[data-profile-save-status]');
        const submit = form.querySelector('button[type="submit"]');
        if (!user || user.id == null) {
            status.textContent = 'Please sign in again before saving profile details.';
            return;
        }
        submit.disabled = true;
        status.textContent = 'Saving profile details…';
        const fields = {
            city: form.elements.city.value.trim(),
            address: form.elements.address.value.trim(),
            bank_account: form.elements.bank_account.value.trim(),
            wallet_account: form.elements.wallet_account.value.trim()
        };
        try {
            const response = await fetch('/api/auth/update-profile', {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: `Bearer ${getSessionToken()}`
                },
                body: JSON.stringify(Object.assign({ userId: user.id }, fields))
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || `Profile save failed (${response.status})`);
            }
            Object.assign(user, result.user || fields);
            [localStorage, sessionStorage].forEach(storage => {
                if (storage === localStorage || storage.getItem('currentUser')) {
                    storage.setItem('currentUser', JSON.stringify(user));
                }
            });
            status.textContent = 'Profile details saved.';
        } catch (error) {
            console.error('Could not save profile details:', error);
            status.textContent = error.message || 'Could not save profile details.';
        } finally {
            submit.disabled = false;
        }
    }
})();
