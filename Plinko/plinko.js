(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const apiOrigin = window.location.port === '3100'
        ? `${window.location.protocol}//${window.location.hostname}:3000`
        : '';
    const API = `${apiOrigin}/api/plinko`;
    const ROWS = 12;
    const BIN_COUNT = 13;
    const token = () => {
        try {
            return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        } catch (error) {
            console.error('Could not access the sign-in session:', error);
            return '';
        }
    };
    let settings = { minBet: 1, maxBet: 5000, enabled: true };
    let dropping = false;
    let historyCount = 0;
    let historyPage = 1;
    let historyTotalPages = 1;
    let autoPlayActive = false;
    let resultDialogTimer = null;

    async function applyResponsibleSettings() {
        try {
            const response = await fetch('/api/site-settings', { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok || !data.success || !data.settings) return;
            const settings = data.settings;
            document.querySelector('.plinko-responsible').textContent =
                `${settings.responsiblePlayAge}+ · ${settings.responsiblePlayText || 'Play responsibly.'}`;
        } catch (error) {
            console.warn('Could not load responsible-play settings:', error);
        }
    }

    async function request(path, options = {}) {
        const headers = Object.assign({}, options.headers, { Authorization: `Bearer ${token()}` });
        const response = await fetch(`${API}${path}`, Object.assign({}, options, { headers }));
        const data = await response.json();
        if (!response.ok || !data.success) {
            const error = new Error(data.message || `Request failed (${response.status})`);
            error.code = data.error || null;
            error.status = response.status;
            error.details = data;
            throw error;
        }
        return data;
    }

    function setBalance(balance) {
        const amount = Number(balance) || 0;
        $('plinkoBalance').textContent = `${amount.toFixed(2)} ETB`;
        try {
            ['currentUser', 'kasaGamesUser'].forEach(key => {
                [sessionStorage, localStorage].forEach(storage => {
                    const raw = storage.getItem(key);
                    if (!raw) return;
                    const user = JSON.parse(raw);
                    user.balance = amount;
                    storage.setItem(key, JSON.stringify(user));
                });
            });
            window.dispatchEvent(new Event('walletUpdated'));
        } catch (error) {
            console.warn('Could not update cached wallet:', error);
        }
    }

    function showDialog(title, message, variant = 'info', icon = '!') {
        if (resultDialogTimer !== null) {
            window.clearTimeout(resultDialogTimer);
            resultDialogTimer = null;
        }
        $('plinkoDialogTitle').textContent = title;
        $('plinkoDialogMessage').textContent = message;
        $('plinkoDialogIcon').textContent = icon;
        $('plinkoDialog').dataset.variant = variant;
        $('plinkoDialog').dataset.result = 'false';
        if (!$('plinkoDialog').open) $('plinkoDialog').showModal();
    }

    function showResultDialog(title, message, variant, icon) {
        const dialog = $('plinkoDialog');
        showDialog(title, message, variant, icon);
        dialog.dataset.result = 'true';
        resultDialogTimer = window.setTimeout(() => {
            resultDialogTimer = null;
            if (dialog.open) dialog.close();
        }, 2000);
    }

    function createRequestKey() {
        const randomPart = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
            ? crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '')
            : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
        return `plinko-${randomPart}`;
    }

    function renderBoard(multipliers) {
        const pins = $('plinkoPins');
        pins.innerHTML = '';
        const usableWidth = 88;
        for (let row = 0; row < ROWS; row += 1) {
            const count = row === ROWS - 1 ? BIN_COUNT : row + 1;
            for (let column = 0; column < count; column += 1) {
                const pin = document.createElement('span');
                pin.className = 'plinko-pin';
                const x = 6 + (usableWidth - 12) * ((column + 0.5) / count);
                const y = 6 + row * (88 / (ROWS - 1));
                pin.style.left = `${x}%`;
                pin.style.top = `${y}%`;
                pins.appendChild(pin);
            }
        }

        const bins = $('plinkoBins');
        bins.innerHTML = multipliers.map(value =>
            `<div class="plinko-bin" data-bin="${value}">${Number(value) >= 100 ? `${value}×` : `${value}×`}</div>`
        ).join('');
    }

    function renderHistory(items) {
        const host = $('plinkoHistory');
        $('plinkoHistoryCount').textContent = `${historyCount} ${historyCount === 1 ? 'drop' : 'drops'}`;
        if (!items.length) {
            host.innerHTML = '<p class="plinko-empty">Your drops will appear here.</p>';
            return;
        }
        host.innerHTML = items.map(item => {
            const payout = Number(item.payout) || 0;
            const bet = Number(item.betAmount) || 0;
            const net = payout - bet;
            const date = new Date(String(item.createdAt).replace(' ', 'T') + 'Z');
            const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
            return `<article class="plinko-history-item">
                <strong>${Number(item.multiplier).toFixed(Number(item.multiplier) % 1 ? 1 : 0)}×</strong>
                <span>${bet.toFixed(2)} ETB stake<br>${time}</span>
                <span>${net >= 0 ? '+' : ''}${net.toFixed(2)} ETB</span>
            </article>`;
        }).join('');
    }

    function renderHistoryPagination(pagination) {
        historyPage = Number(pagination.page) || 1;
        historyTotalPages = Math.max(1, Number(pagination.totalPages) || 1);
        const host = $('plinkoHistoryPagination');
        host.hidden = Number(pagination.total || 0) === 0;
        host.innerHTML = '';
        if (host.hidden) return;

        const previous = document.createElement('button');
        previous.type = 'button';
        previous.textContent = '‹';
        previous.disabled = historyPage <= 1;
        previous.addEventListener('click', () => refreshHistory(historyPage - 1));
        host.appendChild(previous);

        for (let page = 1; page <= historyTotalPages; page += 1) {
            if (historyTotalPages > 7 && page > 2 && page < historyTotalPages - 1 &&
                Math.abs(page - historyPage) > 1) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = String(page);
            button.classList.toggle('active', page === historyPage);
            button.disabled = page === historyPage;
            button.addEventListener('click', () => refreshHistory(page));
            host.appendChild(button);
        }

        const next = document.createElement('button');
        next.type = 'button';
        next.textContent = '›';
        next.disabled = historyPage >= historyTotalPages;
        next.addEventListener('click', () => refreshHistory(historyPage + 1));
        host.appendChild(next);
    }

    function wait(milliseconds) {
        return new Promise(resolve => window.setTimeout(resolve, milliseconds));
    }

    async function animateDrop(path, binIndex, multiplier) {
        const board = $('plinkoBoard');
        const ball = $('plinkoBall');
        const rect = board.getBoundingClientRect();
        const left = rect.width / 2;
        const top = rect.height * 0.105;
        ball.hidden = false;
        ball.style.left = `${left}px`;
        ball.style.top = `${top}px`;
        ball.style.transition = 'none';
        let rights = 0;

        await wait(120);
        for (let row = 0; row < ROWS; row += 1) {
            const direction = path[row];
            if (direction === 'R') rights += 1;
            const boardWidth = rect.width;
            const xStep = boardWidth * 0.038;
            const yStep = rect.height * 0.083;
            ball.style.transition = 'left 95ms ease-in-out, top 95ms ease-in';
            ball.style.left = `${left + (rights - row / 2) * xStep}px`;
            ball.style.top = `${top + row * yStep}px`;
            await wait(180);
        }

        const bin = board.querySelectorAll('.plinko-bin')[binIndex];
        if (bin) {
            const boardRect = board.getBoundingClientRect();
            const binRect = bin.getBoundingClientRect();
            ball.style.left = `${binRect.left - boardRect.left + binRect.width / 2}px`;
            ball.style.top = `${binRect.top - boardRect.top + binRect.height / 2}px`;
            bin.classList.add('is-hit');
        }
        await wait(800);
        ball.hidden = true;
        if (bin) bin.classList.remove('is-hit');
    }

    function setControlsDisabled(disabled) {
        const locked = disabled || autoPlayActive;
        $('plinkoDrop').disabled = locked || !settings.enabled;
        $('plinkoStake').disabled = locked;
        document.querySelectorAll('.plinko-stake-row button,.plinko-presets button')
            .forEach(button => { button.disabled = locked; });
        $('plinkoAutoRounds').disabled = locked;
        $('plinkoAutoToggle').disabled = (!autoPlayActive && dropping) || !settings.enabled;
    }

    async function load() {
        if (!token()) {
            $('plinkoStatus').textContent = 'Sign in to play and view your balance.';
            $('plinkoDrop').disabled = true;
            $('plinkoAutoToggle').disabled = true;
            return;
        }
        try {
            const [config, wallet, history] = await Promise.all([
                request('/config'),
                request('/wallet'),
                request('/history')
            ]);
            settings = config.settings;
            $('plinkoLimit').textContent = `${Number(settings.minBet).toFixed(2)}–${Number(settings.maxBet).toFixed(2)} ETB`;
            $('plinkoStake').min = settings.minBet;
            $('plinkoStake').max = settings.maxBet;
            $('plinkoDrop').disabled = !settings.enabled;
            $('plinkoAutoToggle').disabled = !settings.enabled;
            if (!settings.enabled) $('plinkoStatus').textContent = 'This game is temporarily unavailable.';
            setBalance(wallet.balance);
            renderBoard(config.multipliers);
            historyCount = Number(history.totalDrops) || 0;
            renderHistory(history.history || []);
            renderHistoryPagination(history.pagination || { page: 1, totalPages: 1, total: historyCount });
            await applyResponsibleSettings();
        } catch (error) {
            $('plinkoStatus').textContent = error.message;
            $('plinkoDrop').disabled = true;
            showDialog('Unable to load Plinko', error.message);
        }
    }

    async function drop(isAutoPlay = false) {
        if (dropping) return null;
        const stake = Math.round((Number($('plinkoStake').value) + Number.EPSILON) * 100) / 100;
        if (!Number.isFinite(stake) || stake < settings.minBet || stake > settings.maxBet) {
            const message = `Enter a stake between ${Number(settings.minBet).toFixed(2)} and ${Number(settings.maxBet).toFixed(2)} ETB.`;
            $('plinkoStatus').textContent = message;
            if (!isAutoPlay) showDialog('Invalid stake', message);
            return null;
        }
        dropping = true;
        setControlsDisabled(true);
        $('plinkoDropLabel').textContent = 'DROPPING';
        $('plinkoStatus').textContent = 'The ball is in motion...';
        const requestKey = createRequestKey();
        let result;
        try {
            result = await request('/drop', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ betAmount: stake, requestKey })
            });
        } catch (error) {
            $('plinkoStatus').textContent = error.message;
            if (error.details && Number.isFinite(error.details.balance)) setBalance(error.details.balance);
            if (!isAutoPlay) showDialog('Drop rejected', error.message);
            return null;
        } finally {
            if (!result) {
                dropping = false;
                setControlsDisabled(false);
                $('plinkoDropLabel').textContent = 'DROP BALL';
            }
        }

        try {
            setBalance(result.balance);
            const net = Number(result.payout) - Number(result.betAmount);

            try {
                await animateDrop(result.path, result.binIndex, result.multiplier);
            } catch (error) {
                console.error('Plinko result animation failed after the drop settled:', error);
            }

            const resultMessage = net > 0
                ? `+${net.toFixed(2)} ETB`
                : net < 0 ? 'No win' : 'Break even';
            $('plinkoLastPayout').textContent = resultMessage;
            $('plinkoStatus').textContent = net > 0 ? `You won ${resultMessage}` : resultMessage;
            $('plinkoStatus').classList.toggle('is-win', net > 0);
            $('plinkoStatus').classList.toggle('is-loss', net < 0);

            if (!isAutoPlay) {
                if (net > 0) {
                    showResultDialog(
                        'You won!',
                        resultMessage,
                        'win',
                        '★'
                    );
                } else if (net < 0) {
                    showResultDialog(
                        'No win this drop',
                        resultMessage,
                        'loss',
                        '×'
                    );
                } else {
                    showResultDialog(
                        'Stake returned',
                        resultMessage,
                        'info',
                        '↩'
                    );
                }
            }

            try {
                await refreshHistory(historyPage);
            } catch (error) {
                console.error('Could not refresh Plinko history after a settled drop:', error);
                $('plinkoStatus').textContent = `Drop settled and wallet updated. History could not refresh: ${error.message}`;
            }
            return result;
        } finally {
            dropping = false;
            setControlsDisabled(false);
            $('plinkoDropLabel').textContent = 'DROP BALL';
        }
    }

    async function toggleAutoPlay() {
        if (autoPlayActive) {
            autoPlayActive = false;
            $('plinkoAutoToggle').textContent = dropping ? 'Stopping after this drop…' : 'Start auto-drop';
            $('plinkoAutoToggle').setAttribute('aria-pressed', 'false');
            $('plinkoAutoToggle').classList.remove('is-running');
            $('plinkoAutoStatus').textContent = 'Stopping after the current drop settles.';
            setControlsDisabled(dropping);
            return;
        }
        if (dropping || !settings.enabled) return;
        const rounds = Number($('plinkoAutoRounds').value);
        if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50) {
            showDialog('Invalid auto-drop limit', 'Choose between 1 and 50 drops.');
            return;
        }

        autoPlayActive = true;
        $('plinkoAutoToggle').textContent = 'Stop auto-drop';
        $('plinkoAutoToggle').setAttribute('aria-pressed', 'true');
        $('plinkoAutoToggle').classList.add('is-running');
        $('plinkoAutoStatus').textContent = `Auto-dropping ${rounds} times at ${Number($('plinkoStake').value).toFixed(2)} ETB per drop.`;
        setControlsDisabled(true);

        let completed = 0;
        let netTotal = 0;
        try {
            while (autoPlayActive && completed < rounds) {
                const result = await drop(true);
                if (!result) break;
                completed += 1;
                netTotal += Number(result.payout) - Number(result.betAmount);
                $('plinkoAutoStatus').textContent =
                    `Drop ${completed} of ${rounds} settled · net ${netTotal >= 0 ? '+' : '−'}${Math.abs(netTotal).toFixed(2)} ETB`;
                if (autoPlayActive && completed < rounds) await wait(350);
            }
        } finally {
            autoPlayActive = false;
            $('plinkoAutoToggle').textContent = 'Start auto-drop';
            $('plinkoAutoToggle').setAttribute('aria-pressed', 'false');
            $('plinkoAutoToggle').classList.remove('is-running');
            $('plinkoAutoRounds').disabled = false;
            setControlsDisabled(false);
            $('plinkoAutoStatus').textContent =
                `Auto-drop ${completed === rounds ? 'complete' : 'stopped'} · ${completed} drop${completed === 1 ? '' : 's'} · net ${netTotal >= 0 ? '+' : '−'}${Math.abs(netTotal).toFixed(2)} ETB`;
        }
    }

    async function refreshHistory(page = 1) {
        const history = await request(`/history?page=${page}`);
        historyCount = Number(history.totalDrops) || 0;
        renderHistory(history.history || []);
        renderHistoryPagination(history.pagination || { page: 1, totalPages: 1, total: historyCount });
    }

    $('plinkoDrop').addEventListener('click', drop);
    $('plinkoAutoToggle').addEventListener('click', toggleAutoPlay);
    document.querySelectorAll('.plinko-stake-row button').forEach(button => {
        button.addEventListener('click', () => {
            const input = $('plinkoStake');
            input.value = Math.max(settings.minBet, Number(input.value || 0) + Number(button.dataset.adjust));
        });
    });
    document.querySelectorAll('.plinko-presets button').forEach(button => {
        button.addEventListener('click', () => { $('plinkoStake').value = button.dataset.stake; });
    });
    $('plinkoDialogClose').addEventListener('click', () => $('plinkoDialog').close());
    $('plinkoDialog').addEventListener('close', () => {
        if (resultDialogTimer !== null) {
            window.clearTimeout(resultDialogTimer);
            resultDialogTimer = null;
        }
        $('plinkoDialog').dataset.result = 'false';
    });
    load();
})();
