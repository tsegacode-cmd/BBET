(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const apiOrigin = window.location.port === '3100'
        ? `${window.location.protocol}//${window.location.hostname}:3000`
        : '';
    const API = `${apiOrigin}/api/slot-machine-casino`;
    const REEL_COUNT = 5;
    const ROW_COUNT = 3;
    const SPIN_DURATION_MS = 6000;
    const RESULT_DIALOG_DELAY_MS = 2000;
    const AUTOPLAY_RESULT_DISPLAY_MS = 1800;
    const REEL_STOP_INTERVAL_MS = 300;
    const SPIN_SYMBOLS = ['🍋', '🍇', '🍊', '🍒', '🔔', '⭐', '🍉', '🍀', '👑', '💎', '7️⃣'];
    const token = () => {
        try {
            return sessionStorage.getItem('appSessionToken') ||
                localStorage.getItem('appSessionToken') || '';
        } catch (error) {
            console.error('Could not access the sign-in session:', error);
            return '';
        }
    };

    let settings = { minBet: 1, maxBet: 5000, enabled: true };
    let spins = 0;
    let pendingSpin = null;
    let autoSession = null;
    let dialogCloseTimer = null;
    let dialogIsModal = false;
    let spinInProgress = false;

    async function applyResponsibleSettings() {
        try {
            const response = await fetch('/api/site-settings', { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok || !data.success || !data.settings) return;
            const settings = data.settings;
            const element = document.querySelector('.smc-responsible');
            if (element) element.textContent =
                `${settings.responsiblePlayAge}+ · ${settings.responsiblePlayText || 'Play responsibly.'}`;
        } catch (error) {
            console.warn('Could not load responsible-play settings:', error);
        }
    }

    async function request(path, options) {
        const headers = Object.assign({}, options && options.headers, {
            Authorization: `Bearer ${token()}`
        });
        const response = await fetch(`${API}${path}`, Object.assign({}, options, { headers }));
        const data = await response.json();
        if (!response.ok || !data.success) {
            const error = new Error(data.message || `Request failed (${response.status})`);
            error.code = data.error || null;
            error.details = data;
            error.status = response.status;
            throw error;
        }
        return data;
    }

    function setBalance(amount) {
        const balance = Number(amount || 0);
        $('smcBalance').textContent = `${balance.toFixed(2)} ETB`;
        try {
            ['currentUser', 'kasaGamesUser'].forEach(key => {
                [sessionStorage, localStorage].forEach(storage => {
                    const rawUser = storage.getItem(key);
                    if (!rawUser) return;
                    const user = JSON.parse(rawUser);
                    user.balance = balance;
                    storage.setItem(key, JSON.stringify(user));
                });
            });
            window.dispatchEvent(new Event('walletUpdated'));
        } catch (error) {
            console.warn('Could not update the cached wallet display:', error);
        }
    }

    function setMessage(message, won) {
        const result = $('smcResult');
        result.textContent = message;
        result.classList.toggle('is-win', Boolean(won));
    }

    function showDialog(title, message, options = {}) {
        const dialog = $('smcMessageDialog');
        if (dialogCloseTimer !== null) {
            window.clearTimeout(dialogCloseTimer);
            dialogCloseTimer = null;
        }
        $('smcDialogTitle').textContent = title;
        $('smcDialogMessage').textContent = message;
        $('smcDialogIcon').textContent = options.icon || '!';
        dialog.dataset.variant = options.variant || 'info';
        const modal = options.modal !== false;
        dialog.dataset.modal = String(modal);
        const balance = $('smcDialogBalance');
        if (Number.isFinite(options.balance)) {
            balance.textContent = `Available balance: ${Number(options.balance).toFixed(2)} ETB`;
            balance.hidden = false;
        } else {
            balance.textContent = '';
            balance.hidden = true;
        }
        if (dialog.open && dialogIsModal !== modal) dialog.close();
        if (!dialog.open) {
            if (modal) dialog.showModal();
            else dialog.show();
            dialogIsModal = modal;
        }
        if (modal) $('smcDialogClose').focus();
        if (!modal && Number(options.autoCloseMs) > 0) {
            dialogCloseTimer = window.setTimeout(() => {
                dialogCloseTimer = null;
                if (dialog.open && dialog.dataset.modal === 'false') {
                    dialog.close();
                    dialogIsModal = false;
                }
            }, Number(options.autoCloseMs));
        }
    }

    function closeDialog() {
        if (dialogCloseTimer !== null) {
            window.clearTimeout(dialogCloseTimer);
            dialogCloseTimer = null;
        }
        const dialog = $('smcMessageDialog');
        if (dialog.open) dialog.close();
        dialogIsModal = false;
    }

    function updateSpinAmounts(stake, payout) {
        const net = payout - stake;
        $('smcLastStake').textContent = `−${stake.toFixed(2)} ETB`;
        $('smcWinAmount').textContent = `${payout.toFixed(2)} ETB`;
        const netAmount = $('smcNetAmount');
        netAmount.textContent = `${net > 0 ? '+' : net < 0 ? '−' : ''}${Math.abs(net).toFixed(2)} ETB`;
        netAmount.classList.toggle('is-win', net > 0);
        netAmount.classList.toggle('is-loss', net < 0);
    }

    function setStakeControlsDisabled(disabled) {
        $('smcStake').disabled = disabled;
        document.querySelectorAll('.smc-step, .smc-presets button')
            .forEach(button => { button.disabled = disabled; });
    }

    function showSpinOutcome(amount, payout, net, autoPlay) {
        const dialogOptions = autoPlay
            ? { modal: false, autoCloseMs: AUTOPLAY_RESULT_DISPLAY_MS }
            : {};
        if (net > 0) {
            showDialog(
                'You won!',
                `Net win: ${net.toFixed(2)} ETB. Total payout: ${payout.toFixed(2)} ETB.`,
                Object.assign({ icon: '★', variant: 'win' }, dialogOptions)
            );
        } else if (payout === amount) {
            showDialog(
                'Stake returned',
                `Your ${amount.toFixed(2)} ETB stake was returned in full. No net win this spin.`,
                Object.assign({ icon: '↩', variant: 'info' }, dialogOptions)
            );
        } else if (payout > 0) {
            showDialog(
                'Partial return',
                `Paid ${payout.toFixed(2)} ETB from your ${amount.toFixed(2)} ETB stake. Net loss: ${(amount - payout).toFixed(2)} ETB.`,
                Object.assign({ icon: '↘', variant: 'loss' }, dialogOptions)
            );
        } else {
            showDialog(
                'No win this time',
                `No payout on this spin. Net loss: ${amount.toFixed(2)} ETB.`,
                Object.assign({ icon: '×', variant: 'loss' }, dialogOptions)
            );
        }
    }

    function centerLine(symbols) {
        return Array.isArray(symbols) && symbols.length === 15 ? symbols.slice(5, 10) : [];
    }

    function renderReels(result) {
        const reels = $('smcReels');
        if (!Array.isArray(result.symbols) || result.symbols.length !== 15) {
            throw new Error('The server returned an invalid reel result.');
        }
        Array.from(reels.children).forEach((cell, index) => {
            cell.textContent = result.symbols[index];
            cell.classList.toggle(
                'is-winning',
                index >= 5 && index < 10 && index - 5 < Number(result.winningCount || 0)
            );
        });
    }

    function renderHistory(items) {
        const host = $('smcHistory');
        $('smcSpinCount').textContent = `${spins} ${spins === 1 ? 'spin' : 'spins'}`;
        if (!items.length) {
            host.innerHTML = '<p class="smc-empty">Your spins will appear here.</p>';
            return;
        }
        host.innerHTML = items.map(spin => {
            const payout = Number(spin.payout) || 0;
            const bet = Number(spin.bet_amount) || 0;
            const net = payout - bet;
            const won = net > 0;
            const line = centerLine(spin.symbols).join(' ');
            const date = new Date(spin.created_at.replace(' ', 'T') + 'Z');
            const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
            const label = won
                ? `Net win ${net.toFixed(2)} ETB`
                : payout > 0
                    ? `Partial return ${payout.toFixed(2)} ETB`
                    : 'No win';
            return `<article class="smc-history-item">
                <span class="smc-history-symbols">${escapeHtml(line)}</span>
                <span class="smc-history-detail"><strong>${label}</strong><span>${bet.toFixed(2)} ETB stake · ${escapeHtml(time)}</span></span>
                <span class="smc-history-payout${won ? ' is-win' : ''}">${payout.toFixed(2)} ETB paid</span>
            </article>`;
        }).join('');
    }

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    async function refreshHistory() {
        const data = await request('/history');
        spins = Number(data.totalSpins) || 0;
        renderHistory(data.history || []);
    }

    async function load() {
        if (!token()) {
            setMessage('Sign in to play and view your balance.');
            $('smcSpin').disabled = true;
            $('smcAutoRounds').disabled = true;
            $('smcAutoToggle').disabled = true;
            return;
        }
        try {
            const data = await request('/config');
            settings = data.settings;
            $('smcRtp').textContent = `RTP ${Number(settings.rtp).toFixed(1)}%`;
            $('smcLimits').textContent = `${Number(settings.minBet).toFixed(2)}–${Number(settings.maxBet).toFixed(2)} ETB`;
            $('smcStake').min = settings.minBet;
            $('smcStake').max = settings.maxBet;
            $('smcSpin').disabled = !settings.enabled;
            $('smcAutoRounds').disabled = !settings.enabled;
            $('smcAutoToggle').disabled = !settings.enabled;
            $('smcAutoStatus').textContent = settings.enabled
                ? 'Auto-play is off. Each spin deducts your selected stake.'
                : 'Auto-play is unavailable while this game is closed.';
            if (!settings.enabled) setMessage('This game is temporarily unavailable.');
            const wallet = await request('/wallet');
            setBalance(wallet.balance);
            await refreshHistory();
        } catch (error) {
            setMessage(error.message);
            $('smcSpin').disabled = true;
            $('smcAutoRounds').disabled = true;
            $('smcAutoToggle').disabled = true;
            showDialog('Unable to load the game', error.message);
        }
    }

    function requestKey() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }

    function prepareSpinAudio() {
        const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextConstructor) return null;
        try {
            const context = new AudioContextConstructor();
            const ready = Promise.resolve(context.resume()).then(() => context.state === 'running').catch(error => {
                console.warn('Slot spin audio could not start:', error);
                return false;
            });
            return { context, ready };
        } catch (error) {
            console.warn('Slot spin audio is unavailable:', error);
            return null;
        }
    }

    async function startSpinSound(audio) {
        if (!audio || !await audio.ready || audio.context.state !== 'running') return;
        try {
            const context = audio.context;
            const startAt = context.currentTime;
            const stopAt = startAt + SPIN_DURATION_MS / 1000;
            const motor = context.createOscillator();
            const filter = context.createBiquadFilter();
            const motorGain = context.createGain();
            motor.type = 'sawtooth';
            motor.frequency.setValueAtTime(220, startAt);
            motor.frequency.exponentialRampToValueAtTime(470, startAt + 1.2);
            motor.frequency.exponentialRampToValueAtTime(280, startAt + 4.5);
            motor.frequency.exponentialRampToValueAtTime(120, stopAt);
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(1500, startAt);
            filter.frequency.exponentialRampToValueAtTime(320, stopAt);
            motorGain.gain.setValueAtTime(0.0001, startAt);
            motorGain.gain.exponentialRampToValueAtTime(0.028, startAt + 0.12);
            motorGain.gain.setValueAtTime(0.028, startAt + 5.65);
            motorGain.gain.exponentialRampToValueAtTime(0.0001, stopAt);
            motor.connect(filter).connect(motorGain).connect(context.destination);
            motor.start(startAt);
            motor.stop(stopAt + 0.02);

            const tick = context.createOscillator();
            const tickGain = context.createGain();
            tick.type = 'square';
            tickGain.gain.setValueAtTime(0.0001, startAt);
            for (let offset = 0.05; offset < 5.85; offset += 0.12) {
                const tickAt = startAt + offset;
                tick.frequency.setValueAtTime(820 - offset * 55, tickAt);
                tickGain.gain.setValueAtTime(0.0001, tickAt);
                tickGain.gain.exponentialRampToValueAtTime(0.009, tickAt + 0.003);
                tickGain.gain.exponentialRampToValueAtTime(0.0001, tickAt + 0.035);
            }
            tick.connect(tickGain).connect(context.destination);
            tick.start(startAt);
            tick.stop(stopAt + 0.02);
        } catch (error) {
            console.warn('Slot spin sound could not be played:', error);
        }
    }

    async function closeSpinAudio(audio) {
        if (!audio || audio.context.state === 'closed') return;
        try {
            await audio.context.close();
        } catch (error) {
            console.warn('Slot spin audio could not be stopped cleanly:', error);
        }
    }

    async function animateReels(result, audio) {
        if (!Array.isArray(result.symbols) || result.symbols.length !== REEL_COUNT * ROW_COUNT) {
            throw new Error('The server returned an invalid reel result.');
        }

        const reels = $('smcReels');
        const cells = Array.from(reels.children);
        if (cells.length !== REEL_COUNT * ROW_COUNT) {
            throw new Error('The slot machine reel layout is unavailable.');
        }

        await startSpinSound(audio);
        const startAt = performance.now();
        const stoppedColumns = new Set();
        cells.forEach(cell => cell.classList.remove('is-winning', 'is-stopping'));
        reels.classList.add('is-spinning');

        const reduceMotion = window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const roller = reduceMotion ? null : window.setInterval(() => {
            cells.forEach((cell, index) => {
                if (!stoppedColumns.has(index % REEL_COUNT)) {
                    cell.textContent = SPIN_SYMBOLS[Math.floor(Math.random() * SPIN_SYMBOLS.length)];
                }
            });
        }, 70);

        try {
            const stopStart = SPIN_DURATION_MS - REEL_COUNT * REEL_STOP_INTERVAL_MS;
            await new Promise(resolve => window.setTimeout(resolve, stopStart));
            for (let column = 0; column < REEL_COUNT; column += 1) {
                stoppedColumns.add(column);
                for (let row = 0; row < ROW_COUNT; row += 1) {
                    const index = row * REEL_COUNT + column;
                    const cell = cells[index];
                    cell.textContent = result.symbols[index];
                    cell.classList.toggle(
                        'is-winning',
                        row === 1 && column < Number(result.winningCount || 0)
                    );
                    cell.classList.add('is-stopping');
                }
                await new Promise(resolve => window.setTimeout(resolve, REEL_STOP_INTERVAL_MS));
                for (let row = 0; row < ROW_COUNT; row += 1) {
                    cells[row * REEL_COUNT + column].classList.remove('is-stopping');
                }
            }

            const remaining = SPIN_DURATION_MS - (performance.now() - startAt);
            if (remaining > 0) await new Promise(resolve => window.setTimeout(resolve, remaining));
        } finally {
            if (roller !== null) window.clearInterval(roller);
            reels.classList.remove('is-spinning');
            await closeSpinAudio(audio);
        }
    }

    async function spin(event, autoPlay = false) {
        if (event) event.preventDefault();
        if (spinInProgress || (!autoPlay && autoSession)) return null;
        if (autoPlay && (!autoSession || autoSession.stopRequested)) return null;
        if (!token()) {
            setMessage('Sign in to play.');
            if (autoPlay && autoSession) autoSession.stopReason = 'Your sign-in session is unavailable.';
            showDialog('Sign in required', 'Sign in to your account before placing a stake.');
            return null;
        }
        if (!settings.enabled) {
            setMessage('This game is temporarily unavailable.');
            if (autoPlay && autoSession) autoSession.stopReason = 'The game is temporarily unavailable.';
            showDialog('Game unavailable', 'This game is temporarily unavailable. Please try again later.');
            return null;
        }

        const input = $('smcStake');
        const amount = Math.round(Number(input.value) * 100) / 100;
        if (pendingSpin && amount !== pendingSpin.amount) {
            input.value = pendingSpin.amount.toFixed(2);
            showDialog('Confirm previous spin', 'A previous spin request has not been confirmed. Retry it with the same stake before starting another spin.');
            return null;
        }
        if (!Number.isFinite(amount) || amount < settings.minBet || amount > settings.maxBet) {
            const message = `Stake must be between ${settings.minBet} and ${settings.maxBet} ETB.`;
            if (autoPlay && autoSession) autoSession.stopReason = message;
            input.focus();
            setMessage(message);
            showDialog('Check your stake', message);
            return null;
        }

        const button = $('smcSpin');
        const reels = $('smcReels');
        if (!pendingSpin) pendingSpin = { amount, requestKey: requestKey() };
        const audio = prepareSpinAudio();
        spinInProgress = true;
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        if (!autoPlay) $('smcAutoToggle').disabled = true;
        setMessage('Submitting your spin…');
        let settledResultReceived = false;
        let acceptedResult = null;
        try {
            const result = await request('/spin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ betAmount: pendingSpin.amount, requestKey: pendingSpin.requestKey })
            });
            settledResultReceived = true;
            acceptedResult = result;
            pendingSpin = null;
            $('smcSpinLabel').textContent = 'SPIN';
            setMessage('Reels are spinning…');
            await animateReels(result, audio);
            renderReels(result);
            setBalance(result.balance);

            const payout = Number(result.payout) || 0;
            const net = payout - amount;
            updateSpinAmounts(amount, payout);
            if (net > 0) {
                setMessage(`Net win ${net.toFixed(2)} ETB · ${payout.toFixed(2)} ETB paid (${Number(result.multiplier).toFixed(1)}×).`, true);
            } else if (payout > 0) {
                setMessage(payout === amount
                    ? 'Your stake was returned in full. No net win this spin.'
                    : `Partial return ${payout.toFixed(2)} ETB · net loss ${(amount - payout).toFixed(2)} ETB.`);
            } else {
                setMessage(`No win this time · net loss ${amount.toFixed(2)} ETB.`);
            }

            await new Promise(resolve => window.setTimeout(resolve, RESULT_DIALOG_DELAY_MS));
            showSpinOutcome(amount, payout, net, autoPlay);
            if (autoPlay) {
                $('smcAutoStatus').textContent =
                    `Spin ${autoSession.completed + 1} of ${autoSession.limit} settled. Auto-play continues unless stopped.`;
                await new Promise(resolve => window.setTimeout(resolve, AUTOPLAY_RESULT_DISPLAY_MS));
            }
            try {
                await refreshHistory();
            } catch (error) {
                setMessage(`Spin settled, but recent history could not be refreshed: ${error.message}`, net > 0);
                console.error('Could not refresh slot-machine history after spin:', error);
            }
            return { amount, payout, net };
        } catch (error) {
            reels.classList.remove('is-spinning');
            await closeSpinAudio(audio);
            if (autoPlay && autoSession) {
                autoSession.stopReason = error.message;
                if (error.code === 'INSUFFICIENT_BALANCE' && error.details &&
                    Number.isFinite(error.details.balance)) {
                    autoSession.availableBalance = error.details.balance;
                }
            }
            setMessage(error.message);
            if (settledResultReceived) {
                if (acceptedResult && Number.isFinite(Number(acceptedResult.balance))) {
                    setBalance(acceptedResult.balance);
                }
                const acceptedPayout = Number(acceptedResult && acceptedResult.payout);
                if (Number.isFinite(acceptedPayout)) {
                    updateSpinAmounts(amount, acceptedPayout);
                    if (autoPlay && autoSession) {
                        autoSession.completed += 1;
                        autoSession.totalStake =
                            Math.round((autoSession.totalStake + amount) * 100) / 100;
                        autoSession.totalPayout =
                            Math.round((autoSession.totalPayout + acceptedPayout) * 100) / 100;
                    }
                }
                showDialog('Spin was settled', 'The server accepted your spin, but its result could not be displayed. Refresh to see the latest game and wallet state.');
            } else if (error.code === 'INSUFFICIENT_BALANCE') {
                pendingSpin = null;
                $('smcSpinLabel').textContent = 'SPIN';
                showDialog('Insufficient balance', error.message, { balance: error.details.balance });
                if (Number.isFinite(error.details.balance)) setBalance(error.details.balance);
            } else if (error.status) {
                pendingSpin = null;
                $('smcSpinLabel').textContent = 'SPIN';
                showDialog('Spin could not be completed', error.message);
            } else {
                $('smcSpinLabel').textContent = 'RETRY SAME SPIN';
                showDialog('Spin status not confirmed', 'Your connection was interrupted. Retry with the same stake to safely confirm this spin, without charging twice.', { icon: '↻' });
            }
            if (/sign in|session|unauthorized/i.test(error.message)) button.disabled = true;
            return null;
        } finally {
            spinInProgress = false;
            button.removeAttribute('aria-busy');
            button.disabled = !settings.enabled || !token() || Boolean(autoSession);
            $('smcAutoToggle').disabled = !settings.enabled || !token() ||
                Boolean(autoSession && autoSession.stopRequested);
        }
    }

    async function startAutoPlay() {
        if (spinInProgress || autoSession) {
            showDialog('Spin already in progress', 'Wait for the current spin to finish before starting auto-play.');
            return;
        }
        if (!token() || !settings.enabled) {
            showDialog('Auto-play unavailable', 'Sign in and make sure Slot Machine Casino is open before starting auto-play.');
            return;
        }

        const limit = Number($('smcAutoRounds').value);
        if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
            showDialog('Check auto-play limit', 'Choose a whole number from 1 to 50 spins.');
            $('smcAutoRounds').focus();
            return;
        }

        const session = {
            limit,
            completed: 0,
            totalStake: 0,
            totalPayout: 0,
            stopRequested: false,
            failed: false,
            stopReason: '',
            availableBalance: null
        };
        autoSession = session;
        $('smcSpin').disabled = true;
        $('smcAutoRounds').disabled = true;
        $('smcAutoToggle').disabled = false;
        $('smcAutoToggle').textContent = 'Stop auto-play';
        $('smcAutoToggle').setAttribute('aria-pressed', 'true');
        setStakeControlsDisabled(true);
        $('smcAutoStatus').textContent =
            `Auto-play started: up to ${limit} spins at ${Number($('smcStake').value).toFixed(2)} ETB each.`;

        try {
            while (session.completed < session.limit && !session.stopRequested) {
                $('smcAutoStatus').textContent =
                    `Auto-play spin ${session.completed + 1} of ${session.limit}…`;
                const spinResult = await spin(null, true);
                if (!spinResult) {
                    session.failed = true;
                    if (!session.stopReason) session.stopReason = 'The spin could not be completed.';
                    break;
                }
                session.completed += 1;
                session.totalStake = Math.round((session.totalStake + spinResult.amount) * 100) / 100;
                session.totalPayout = Math.round((session.totalPayout + spinResult.payout) * 100) / 100;
            }
        } catch (error) {
            session.failed = true;
            session.stopReason = error.message;
            showDialog('Auto-play stopped', error.message);
            console.error('Auto-play stopped unexpectedly:', error);
        } finally {
            autoSession = null;
            $('smcSpin').disabled = !settings.enabled || !token();
            $('smcAutoRounds').disabled = !settings.enabled || !token();
            $('smcAutoToggle').disabled = !settings.enabled || !token();
            $('smcAutoToggle').textContent = 'Start auto-play';
            $('smcAutoToggle').setAttribute('aria-pressed', 'false');
            setStakeControlsDisabled(false);
        }

        if (session.failed) {
            $('smcAutoStatus').textContent =
                `Auto-play stopped after ${session.completed} of ${session.limit} spins.`;
            const net = Math.round((session.totalPayout - session.totalStake) * 100) / 100;
            const reason = session.stopReason ? `Reason: ${session.stopReason} ` : '';
            showDialog(
                'Auto-play stopped',
                `${reason}Completed ${session.completed} of ${session.limit} spins. Total stake deducted: ${session.totalStake.toFixed(2)} ETB. Total payout: ${session.totalPayout.toFixed(2)} ETB. ${net > 0 ? 'Net win' : net < 0 ? 'Net loss' : 'Net result'}: ${Math.abs(net).toFixed(2)} ETB.`,
                {
                    icon: net > 0 ? '★' : net < 0 ? '×' : '↩',
                    variant: net > 0 ? 'win' : net < 0 ? 'loss' : 'info',
                    balance: session.availableBalance
                }
            );
            return;
        }

        const net = Math.round((session.totalPayout - session.totalStake) * 100) / 100;
        $('smcAutoStatus').textContent = session.stopRequested
            ? `Auto-play stopped after ${session.completed} of ${session.limit} spins.`
            : `Auto-play completed ${session.completed} spins.`;
        showDialog(
            session.stopRequested ? 'Auto-play stopped' : 'Auto-play complete',
            `Completed ${session.completed} of ${session.limit} spins. Total stake deducted: ${session.totalStake.toFixed(2)} ETB. Total payout: ${session.totalPayout.toFixed(2)} ETB. ${net > 0 ? 'Net win' : net < 0 ? 'Net loss' : 'Net result'}: ${Math.abs(net).toFixed(2)} ETB.`,
            { icon: net > 0 ? '★' : net < 0 ? '×' : '↩', variant: net > 0 ? 'win' : net < 0 ? 'loss' : 'info' }
        );
    }

    function toggleAutoPlay() {
        if (!autoSession) {
            void startAutoPlay();
            return;
        }
        autoSession.stopRequested = true;
        $('smcAutoToggle').disabled = true;
        $('smcAutoToggle').textContent = 'Stopping…';
        $('smcAutoStatus').textContent =
            'Stopping after the current accepted spin finishes. No additional spins will start.';
    }

    document.addEventListener('click', event => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const preset = target.closest('[data-stake]');
        if (preset) $('smcStake').value = preset.dataset.stake;
        const adjust = target.closest('[data-adjust]');
        if (adjust) {
            const step = Math.max(0.01, Number(settings.minBet) < 1 ? 0.01 : 1);
            const next = Number($('smcStake').value || 0) + Number(adjust.dataset.adjust) * step;
            $('smcStake').value = Math.min(settings.maxBet, Math.max(settings.minBet, next)).toFixed(2);
        }
    });

    $('smcDialogClose').addEventListener('click', closeDialog);
    $('smcMessageDialog').addEventListener('click', event => {
        if (event.target === $('smcMessageDialog')) closeDialog();
    });
    $('smcBetForm').addEventListener('submit', spin);
    $('smcAutoToggle').addEventListener('click', toggleAutoPlay);
    window.addEventListener('authStateChanged', () => window.location.reload());
    applyResponsibleSettings();
    load();
})();
