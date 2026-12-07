(function () {
    'use strict';

    const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
    const usesSeparateLocalApi = ['3100', '4175'].includes(window.location.port);
    const apiOrigin = localHosts.has(window.location.hostname) && usesSeparateLocalApi
        ? window.location.protocol + '//' + window.location.hostname + ':3000'
        : window.location.origin;
    const API_URL = apiOrigin + '/api/sport-prediction';
    const state = {
        systems: [],
        pendingBet: null,
        loading: false
    };
    const panels = document.getElementById('sportHighlightPanels');
    const refreshButton = document.getElementById('sportHighlightRefresh');
    const backdrop = document.getElementById('sportBetBackdrop');
    const closeButton = document.getElementById('sportBetClose');
    const cancelButton = document.getElementById('sportBetCancel');
    const placeButton = document.getElementById('sportBetPlace');
    const stakeInput = document.getElementById('sportBetStake');
    const selectionLabel = document.getElementById('sportBetSelectionLabel');
    const oddValue = document.getElementById('sportBetOddValue');
    const potentialReturn = document.getElementById('sportBetPotentialReturn');
    const toast = document.getElementById('sportBookingToast');
    const shareBackdrop = document.getElementById('sportShareBackdrop');
    const shareCloseButton = document.getElementById('sportShareClose');
    const shareDescription = document.getElementById('sportShareDescription');
    const shareLinkInput = document.getElementById('sportShareLink');
    const shareStatus = document.getElementById('sportShareStatus');
    const shareCopyButton = document.getElementById('sportShareCopy');
    const shareNativeButton = document.getElementById('sportShareNative');
    const sharePlatformLinks = Array.from(shareBackdrop.querySelectorAll('[data-share-platform]'));
    const sharePlatformCopyButtons = Array.from(shareBackdrop.querySelectorAll('[data-copy-platform]'));
    let activeShareSystem = null;

    function showMessage(message, isError) {
        const notice = document.createElement('p');
        notice.className = isError ? 'sport-highlight-message is-error' : 'sport-highlight-message';
        notice.textContent = message;
        panels.replaceChildren(notice);
    }

    function showToast(message, isError) {
        toast.textContent = message;
        toast.classList.toggle('is-error', Boolean(isError));
        toast.hidden = false;
        clearTimeout(showToast.timer);
        showToast.timer = setTimeout(function () {
            toast.hidden = true;
        }, 4000);
    }

    function formatOdd(value) {
        return Number(value).toFixed(2);
    }

    function formatKickoff(value) {
        const kickoff = new Date(value);
        if (Number.isNaN(kickoff.getTime())) return 'Time TBC';
        return kickoff.toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function createElement(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text != null) element.textContent = text;
        return element;
    }

    function getPlayerToken() {
        try {
            return sessionStorage.getItem('appSessionToken') ||
                localStorage.getItem('appSessionToken') || '';
        } catch (error) {
            console.warn('[HOME SPORT] Could not read player session:', error);
            return '';
        }
    }

    function normalizeCard(card) {
        const selections = Array.isArray(card.selections) ? card.selections : [];
        return {
            id: String(card.id),
            title: card.title || 'Multiple of the Day',
            selections: selections.map(function (selection) {
                const match = selection.match || {};
                const quotedOdds = Number(selection.quoted_odds);
                const currentOdds = selection.current_odds == null ? null : Number(selection.current_odds);
                const active = selection.is_active === true && Number.isFinite(currentOdds) && currentOdds > 1;
                return {
                    match: match,
                    market: selection.market_key,
                    odd: {
                        key: selection.pick_key,
                        label: selection.pick_label || selection.pick_key,
                        value: active ? currentOdds : quotedOdds,
                        quotedValue: quotedOdds,
                        active: active,
                        changed: !active || Math.abs(currentOdds - quotedOdds) >= 0.005 ||
                            selection.is_auto_adjusted === true
                    }
                };
            })
        };
    }

    function calculateTotalOdds(system) {
        if (!system.selections.length || system.selections.some(function (selection) {
            return !selection.odd.active;
        })) return 0;
        return system.selections.reduce(function (total, selection) {
            return total * selection.odd.value;
        }, 1);
    }

    async function fetchCards() {
        const response = await fetch(API_URL + '/multiple-cards', { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.success || !Array.isArray(payload.data)) {
            throw new Error(payload.message || 'Could not load published multiple cards.');
        }
        return payload.data.map(normalizeCard);
    }

    function selectionText(selection) {
        return {
            matchName: (selection.match.home_team_name || 'Home') + ' - ' +
                (selection.match.away_team_name || 'Away'),
            pickName: selection.odd.label || selection.odd.key
        };
    }

    function createSelectionRow(selection) {
        const names = selectionText(selection);
        const row = createElement('div', 'sport-multiple-selection');
        const details = createElement('div', 'sport-multiple-details');
        details.append(
            createElement('strong', 'sport-multiple-match', names.matchName),
            createElement('span', 'sport-multiple-pick', names.pickName),
            createElement('time', 'sport-multiple-time', formatKickoff(selection.match.kickoff))
        );
        const odd = createElement('strong', 'sport-multiple-odd' +
            (selection.odd.changed ? ' is-changed' : ''), selection.odd.active
                ? formatOdd(selection.odd.value)
                : 'Suspended');
        if (selection.odd.changed && selection.odd.active) {
            odd.title = 'Price changed from ' + formatOdd(selection.odd.quotedValue);
            odd.setAttribute('aria-label', 'Changed odds: ' + formatOdd(selection.odd.value) +
                ', previously ' + formatOdd(selection.odd.quotedValue));
        } else if (!selection.odd.active) {
            odd.title = 'This price is temporarily unavailable';
        }
        row.append(details, odd);
        return row;
    }

    function updateCardReturn(card, totalOdds) {
        const stake = Number(card.querySelector('.sport-multiple-stake').value);
        const returnValue = card.querySelector('.sport-multiple-return');
        returnValue.textContent = Number.isFinite(stake) && stake > 0 && totalOdds > 0
            ? (stake * totalOdds).toFixed(2) + ' ETB'
            : '0.00 ETB';
    }

    function createAccumulatorCard(system) {
        const totalOdds = calculateTotalOdds(system);
        const available = system.selections.length === 5 &&
            system.selections.every(function (selection) { return selection.odd.active; });
        const card = createElement('article', 'sport-accumulator-card');
        card.dataset.cardId = system.id;
        const header = createElement('div', 'sport-accumulator-header');
        header.append(
            createElement('h3', 'sport-accumulator-title', system.title),
            createElement('span', 'sport-accumulator-auto', 'PUBLISHED')
        );

        const list = createElement('div', 'sport-multiple-selections');
        if (system.selections.length) {
            system.selections.forEach(function (selection) {
                list.append(createSelectionRow(selection));
            });
        } else {
            list.append(createElement('p', 'sport-multiple-empty', 'This card has no available selections.'));
        }

        const oddsSummary = createElement('div', 'sport-multiple-summary');
        oddsSummary.append(
            createElement('span', '', system.selections.length + ' Events'),
            createElement('span', '', 'Total Odds: ' + (totalOdds > 0 ? formatOdd(totalOdds) : '—'))
        );

        const stakeLabel = createElement('label', 'sport-multiple-stake-label', 'Enter stake (ETB)');
        const stakeInputCard = createElement('input', 'sport-multiple-stake');
        stakeInputCard.type = 'number';
        stakeInputCard.min = '1';
        stakeInputCard.step = '1';
        stakeInputCard.value = '50';
        stakeInputCard.setAttribute('aria-label', 'Stake in Ethiopian birr for ' + system.title);
        stakeLabel.append(stakeInputCard);

        const returnSummary = createElement('div', 'sport-multiple-return-summary');
        returnSummary.append(
            createElement('span', '', 'Possible win'),
            createElement('strong', 'sport-multiple-return', '0.00 ETB')
        );
        const actions = createElement('div', 'sport-multiple-actions');
        const shareButton = createElement('button', 'sport-multiple-share', 'Share Bet');
        shareButton.type = 'button';
        shareButton.disabled = !available;
        shareButton.addEventListener('click', function () { shareSystem(system); });
        const betButton = createElement('button', 'sport-multiple-bet', 'Bet Now');
        betButton.type = 'button';
        betButton.disabled = !available;
        betButton.addEventListener('click', function () {
            openBetDialog(system, stakeInputCard.value);
        });
        actions.append(shareButton, betButton);

        stakeInputCard.addEventListener('input', function () {
            updateCardReturn(card, totalOdds);
        });
        card.append(header, list, oddsSummary, stakeLabel, returnSummary, actions);
        updateCardReturn(card, totalOdds);
        return card;
    }

    function renderHighlights() {
        if (!state.systems.length) {
            showMessage('No published five-match cards are available right now.', false);
            return;
        }
        const fragment = document.createDocumentFragment();
        state.systems.forEach(function (system) {
            fragment.append(createAccumulatorCard(system));
        });
        panels.replaceChildren(fragment);
        const sharedCardId = new URLSearchParams(window.location.search).get('multiple');
        if (sharedCardId) {
            const sharedCard = Array.from(panels.querySelectorAll('[data-card-id]')).find(function (card) {
                return card.dataset.cardId === sharedCardId;
            });
            if (sharedCard) {
                sharedCard.classList.add('is-shared');
                sharedCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }
    }

    async function loadCards() {
        if (state.loading) return;
        state.loading = true;
        showMessage('Loading published multiples…', false);
        try {
            state.systems = await fetchCards();
            renderHighlights();
        } catch (error) {
            console.error('[HOME SPORT] Could not load published multiple cards:', error);
            showMessage(error.message || 'Could not load published multiple cards. Please try again.', true);
        } finally {
            state.loading = false;
        }
    }

    function openBetDialog(system, stake) {
        state.pendingBet = system;
        selectionLabel.textContent = system.title + ' · ' + system.selections.length + ' selections';
        oddValue.textContent = formatOdd(calculateTotalOdds(system));
        stakeInput.value = stake || '50';
        updatePotentialReturn();
        placeButton.disabled = false;
        placeButton.textContent = 'Place Bet';
        backdrop.hidden = false;
        stakeInput.focus();
    }

    function closeBetDialog() {
        backdrop.hidden = true;
        state.pendingBet = null;
        placeButton.disabled = false;
        placeButton.textContent = 'Place Bet';
    }

    function updatePotentialReturn() {
        const stake = Number(stakeInput.value);
        const odds = state.pendingBet ? calculateTotalOdds(state.pendingBet) : 0;
        potentialReturn.textContent = Number.isFinite(stake) && stake > 0 && odds > 0
            ? (stake * odds).toFixed(2) + ' ETB'
            : '0.00 ETB';
    }

    function syncPendingFromCard(card) {
        const pending = state.pendingBet;
        if (!pending || pending.id !== card.id || card.selections.length !== 5) return [];
        const changed = [];
        pending.selections.forEach(function (selection) {
            const latest = card.selections.find(function (item) {
                return String(item.match.id) === String(selection.match.id) &&
                    item.market === selection.market && item.odd.key === selection.odd.key;
            });
            if (!latest || !latest.odd.active) {
                changed.push({
                    selection: selection,
                    latest: latest || null,
                    previousValue: selection.odd.value
                });
                if (latest) {
                    selection.match = latest.match;
                    selection.odd = latest.odd;
                } else {
                    selection.odd.active = false;
                }
                return;
            }
            if (Math.abs(latest.odd.value - selection.odd.value) >= 0.005) {
                changed.push({
                    selection: selection,
                    latest: latest,
                    previousValue: selection.odd.value
                });
            }
            selection.match = latest.match;
            selection.odd = latest.odd;
        });
        return changed;
    }

    function changedOddsPrompt(changed, system, stake) {
        const details = changed.map(function (item) {
            const names = selectionText(item.selection);
            return item.latest && item.latest.odd.active
                ? names.matchName + ' · ' + names.pickName + ': ' +
                    formatOdd(item.previousValue) + ' → ' + formatOdd(item.latest.odd.value)
                : names.matchName + ' · ' + names.pickName + ': suspended';
        });
        const totalOdds = calculateTotalOdds(system);
        const possibleWin = totalOdds > 0 ? (stake * totalOdds).toFixed(2) : '0.00';
        oddValue.textContent = totalOdds > 0 ? formatOdd(totalOdds) : 'Unavailable';
        updatePotentialReturn();
        return window.confirm('Odds changed for this multiple:\n\n' + details.join('\n') +
            '\n\nNew total odds: ' + (totalOdds > 0 ? formatOdd(totalOdds) : 'Unavailable') +
            '\nNew possible win: ' + possibleWin + ' ETB\n\nAccept the changed odds and place the bet?');
    }

    async function shareLink(cardId) {
        const link = new URL('/home/index.html', window.location.origin);
        link.searchParams.set('multiple', cardId);
        const token = getPlayerToken();
        if (!token) {
            const params = new URLSearchParams(window.location.search);
            const referralCode = params.get('ref') || params.get('referral');
            if (referralCode) link.searchParams.set('ref', referralCode);
            return { url: link.toString(), hasReferral: Boolean(referralCode) };
        }
        try {
            const response = await fetch(apiOrigin + '/api/referrals/me', {
                headers: { Authorization: 'Bearer ' + token }
            });
            const payload = await response.json();
            if (!response.ok || !payload.success || !payload.code) {
                throw new Error(payload.message || 'Could not generate your referral link.');
            }
            link.searchParams.set('ref', payload.code);
            return { url: link.toString(), hasReferral: true };
        } catch (error) {
            console.warn('[HOME SPORT] Could not load referral code for sharing:', error);
            throw error;
        }
    }

    async function shareSystem(system) {
        activeShareSystem = system;
        shareBackdrop.hidden = false;
        shareDescription.textContent = system.title + ' · ' + system.selections.length +
            ' selections · Total odds ' + formatOdd(calculateTotalOdds(system));
        shareLinkInput.value = '';
        shareStatus.classList.remove('is-error');
        shareStatus.textContent = 'Preparing your unique link…';
        shareCopyButton.disabled = true;
        shareNativeButton.disabled = true;
        sharePlatformCopyButtons.forEach(function (button) { button.disabled = true; });
        sharePlatformLinks.forEach(function (link) {
            link.removeAttribute('href');
            link.setAttribute('aria-disabled', 'true');
            link.setAttribute('tabindex', '-1');
        });
        try {
            const result = await shareLink(system.id);
            shareLinkInput.value = result.url;
            shareStatus.textContent = result.hasReferral
                ? 'This unique multiple link includes a referral code.'
                : 'Sign in to include your referral code. The unique multiple link is ready.';
            shareCopyButton.disabled = false;
            shareNativeButton.disabled = false;
            enableSharePlatforms(system, result.url);
        } catch (error) {
            const link = new URL('/home/index.html', window.location.origin);
            link.searchParams.set('multiple', system.id);
            const params = new URLSearchParams(window.location.search);
            const referralCode = params.get('ref') || params.get('referral');
            if (referralCode) link.searchParams.set('ref', referralCode);
            shareLinkInput.value = link.toString();
            shareStatus.classList.add('is-error');
            shareStatus.textContent = (error.message || 'Could not generate your referral link.') +
                ' You can still share this multiple link.';
            shareCopyButton.disabled = false;
            shareNativeButton.disabled = false;
            enableSharePlatforms(system, link.toString());
        }
    }

    function closeShareDialog() {
        shareBackdrop.hidden = true;
        activeShareSystem = null;
    }

    async function copyShareLink(successMessage) {
        if (!shareLinkInput.value) return;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                try {
                    await navigator.clipboard.writeText(shareLinkInput.value);
                } catch (clipboardError) {
                    shareLinkInput.focus();
                    shareLinkInput.select();
                    if (typeof document.execCommand !== 'function' || !document.execCommand('copy')) {
                        throw clipboardError;
                    }
                }
            } else {
                shareLinkInput.focus();
                shareLinkInput.select();
                if (typeof document.execCommand !== 'function' || !document.execCommand('copy')) {
                    throw new Error('Clipboard access is unavailable in this browser.');
                }
            }
            shareStatus.classList.remove('is-error');
            shareStatus.textContent = successMessage || 'Link copied to clipboard.';
            return true;
        } catch (error) {
            console.error('[HOME SPORT] Could not copy multiple link:', error);
            shareStatus.classList.add('is-error');
            shareStatus.textContent = 'Could not copy automatically. Select and copy the link above.';
            shareLinkInput.focus();
            shareLinkInput.select();
            return false;
        }
    }

    function getShareText(system) {
        return system.title + ' · ' + system.selections.length + ' selections · Total odds ' +
            formatOdd(calculateTotalOdds(system));
    }

    function enableSharePlatforms(system, url) {
        const text = getShareText(system);
        const encodedUrl = encodeURIComponent(url);
        const encodedText = encodeURIComponent(text);
        const platformUrls = {
            whatsapp: 'https://wa.me/?text=' + encodeURIComponent(text + '\n' + url),
            telegram: 'https://t.me/share/url?url=' + encodedUrl + '&text=' + encodedText,
            facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + encodedUrl,
            x: 'https://twitter.com/intent/tweet?text=' + encodedText + '&url=' + encodedUrl,
            linkedin: 'https://www.linkedin.com/sharing/share-offsite/?url=' + encodedUrl,
            reddit: 'https://www.reddit.com/submit?url=' + encodedUrl + '&title=' + encodedText,
            email: 'mailto:?subject=' + encodeURIComponent('Sport Prediction multiple') +
                '&body=' + encodeURIComponent(text + '\n' + url)
        };
        sharePlatformLinks.forEach(function (link) {
            link.href = platformUrls[link.dataset.sharePlatform];
            link.setAttribute('aria-disabled', 'false');
            link.setAttribute('tabindex', '0');
        });
        sharePlatformCopyButtons.forEach(function (button) { button.disabled = false; });
    }

    function setPlatformStatus(platform) {
        shareStatus.classList.remove('is-error');
        shareStatus.textContent = 'Opening ' + platform + ' to share your multiple.';
    }

    async function shareNative() {
        if (!activeShareSystem || !shareLinkInput.value) return;
        const system = activeShareSystem;
        if (typeof navigator.share !== 'function') {
            shareStatus.textContent = 'Choose a platform below, or copy the link for another app.';
            return;
        }
        try {
            await navigator.share({
                title: 'Sport Prediction multiple',
                text: getShareText(system),
                url: shareLinkInput.value
            });
        } catch (error) {
            if (error.name === 'AbortError') return;
            console.error('[HOME SPORT] Could not share multiple:', error);
            shareStatus.classList.add('is-error');
            shareStatus.textContent = error.message || 'Could not open the device share menu.';
        }
    }

    sharePlatformLinks.forEach(function (link) {
        link.addEventListener('click', function (event) {
            if (link.getAttribute('aria-disabled') === 'true') {
                event.preventDefault();
                return;
            }
            setPlatformStatus(link.textContent.trim());
        });
    });
    sharePlatformCopyButtons.forEach(function (button) {
        button.addEventListener('click', async function () {
            const copied = await copyShareLink();
            if (copied) {
                shareStatus.textContent = 'Link copied. Paste it into ' + button.dataset.copyPlatform + '.';
            }
        });
    });

    shareCloseButton.addEventListener('click', closeShareDialog);
    shareBackdrop.addEventListener('click', function (event) {
        if (event.target === shareBackdrop) closeShareDialog();
    });
    shareCopyButton.addEventListener('click', function () {
        copyShareLink();
    });
    shareNativeButton.addEventListener('click', shareNative);

    async function handlePlaceBet() {
        if (!state.pendingBet) return;
        const stake = Number(stakeInput.value);
        if (!Number.isFinite(stake) || stake <= 0) {
            stakeInput.focus();
            showToast('Enter a valid stake greater than zero.', true);
            return;
        }
        const token = getPlayerToken();
        if (!token) {
            showToast('Sign in to your player account before placing a bet.', true);
            return;
        }

        const pending = state.pendingBet;
        placeButton.disabled = true;
        placeButton.textContent = 'Checking odds…';
        try {
            let acceptedChanges = false;
            let payload;
            for (let attempt = 0; attempt < 2; attempt++) {
                const latestCards = await fetchCards();
                const latestCard = latestCards.find(function (card) { return card.id === pending.id; });
                if (!latestCard) throw new Error('This multiple is no longer published or available.');
                let changed = syncPendingFromCard(latestCard);
                const changedKeys = new Set(changed.map(function (item) {
                    return String(item.selection.match.id) + ':' + item.selection.market + ':' + item.selection.odd.key;
                }));
                pending.selections.forEach(function (selection) {
                    const key = String(selection.match.id) + ':' + selection.market + ':' + selection.odd.key;
                    if (selection.odd.changed && !changedKeys.has(key)) {
                        changed.push({
                            selection: selection,
                            latest: selection,
                            previousValue: selection.odd.quotedValue
                        });
                    }
                });
                const unavailable = pending.selections.some(function (selection) {
                    return !selection.odd.active;
                });
                if (unavailable) throw new Error('A selection is suspended or no longer available.');
                if (changed.length && !changedOddsPrompt(changed, pending, stake)) {
                    closeBetDialog();
                    await loadCards();
                    showToast('No bet was placed because the changed odds were not accepted.', true);
                    return;
                }
                if (changed.length) acceptedChanges = true;
                updatePotentialReturn();
                placeButton.textContent = acceptedChanges ? 'Accept changes and place bet' : 'Placing bet…';
                const response = await fetch(API_URL + '/bookings', {
                    method: 'POST',
                    headers: {
                        'Authorization': 'Bearer ' + token,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        slip_id: 'SPORT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10),
                        stake: stake,
                        selections: pending.selections.map(function (selection) {
                            return {
                                match_id: selection.match.id,
                                market_key: selection.market,
                                pick_key: selection.odd.key,
                                expected_odds: selection.odd.value
                            };
                        })
                    })
                });
                payload = await response.json();
                if (response.ok && payload.success) break;
                if (payload.code !== 'ODDS_CHANGED' || attempt === 1) {
                    throw new Error(payload.message || 'Could not place this bet.');
                }
                const refreshedCards = await fetchCards();
                const refreshedCard = refreshedCards.find(function (card) { return card.id === pending.id; });
                if (!refreshedCard) throw new Error('This multiple is no longer published or available.');
                const raceChanges = syncPendingFromCard(refreshedCard);
                if (!raceChanges.length || !changedOddsPrompt(raceChanges, pending, stake)) {
                    closeBetDialog();
                    await loadCards();
                    showToast('No bet was placed because the changed odds were not accepted.', true);
                    return;
                }
                acceptedChanges = true;
            }
            if (!payload || !payload.data ||
                !Array.isArray(payload.data.selections) ||
                payload.data.selections.length !== pending.selections.length) {
                throw new Error('The booking service returned an incomplete bet confirmation.');
            }
            const bookedOdds = Number(payload.data.total_odds);
            const bookedReturn = Number(payload.data.potential_win);
            if (!Number.isFinite(bookedOdds) || !Number.isFinite(bookedReturn)) {
                throw new Error('The booking service returned invalid bet details.');
            }
            closeBetDialog();
            showToast(payload.data.selections.length + '-selection bet booked at ' +
                formatOdd(bookedOdds) + '. Potential return: ' + bookedReturn.toFixed(2) + ' ETB.', false);
        } catch (error) {
            console.error('[HOME SPORT] Could not place bet:', error);
            placeButton.disabled = false;
            placeButton.textContent = 'Place Bet';
            showToast(error.message || 'Could not place this bet. Please try again.', true);
        }
    }

    closeButton.addEventListener('click', closeBetDialog);
    cancelButton.addEventListener('click', closeBetDialog);
    stakeInput.addEventListener('input', updatePotentialReturn);
    placeButton.addEventListener('click', handlePlaceBet);
    backdrop.addEventListener('click', function (event) {
        if (event.target === backdrop) closeBetDialog();
    });

    if (refreshButton) refreshButton.addEventListener('click', loadCards);

    if (typeof window.io === 'function') {
        const socket = window.io(apiOrigin);
        socket.on('sport_multiple_cards_changed', function () {
            if (!state.pendingBet) loadCards();
        });
    } else {
        console.warn('[HOME SPORT] Live multiple-card updates are unavailable; periodic refresh remains enabled.');
    }

    window.addEventListener('focus', function () {
        if (!state.pendingBet) loadCards();
    });

    loadCards();
    window.setInterval(function () {
        if (!state.pendingBet && document.visibilityState === 'visible') loadCards();
    }, 10000);
})();
