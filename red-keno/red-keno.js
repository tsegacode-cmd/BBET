// Red Keno - shared 80-number draw with sequential ball reveals
// Draws 20 numbers from 1-80 every 60 seconds; the player picks 1-10 spots,
// presses PLACE BET, and the ticket is scored against the next automatic draw.

(function () {
    'use strict';

    var TOTAL_NUMBERS = 80;
    var DRAW_COUNT = 20;
    var MAX_SPOTS = 10;
    var DRAW_INTERVAL = 60;
    var DRAW_REVEAL_MS = 1500;
    var BET_PRESETS = [5, 10, 25, 50, 100, 200, 500, 1000];
    var HISTORY_KEY = 'redKenoHistory';
    var MAX_HISTORY = 20;

    // Red Keno reserves the payout budget for full-match jackpots. Spot 1 has
    // only one possible winning outcome, so its original tier remains unchanged.
    var PAYTABLE = {
        1: { 1: 8 },
        2: { 2: 1 },
        3: { 3: 1 },
        4: { 4: 1 },
        5: { 5: 1 },
        6: { 6: 1 },
        7: { 7: 1 },
        8: { 8: 1 },
        9: { 9: 1 },
        10: { 10: 1 }
    };

    var DEFAULT_SPOT = 10;
    var ROUND_KEY = 'redKenoRoundSeq';
    var DRAWS_KEY = 'redKenoDraws';
    var DRAWS_PER_PAGE = 8;
    var MAX_DRAWS = 40;
    // A scored ticket stays in MY_TICKET until the player books again. The timer is
    // only the fallback for a player who never bets again in that round, so it is
    // long enough to read the result and compare it with the board marks.
    var TICKET_CLEAR_DELAY = 20000;
    // How long the round result card stays on screen before it closes itself.
    var OVERLAY_DELAY = 4000;

    var state = {
        spot: DEFAULT_SPOT,
        picked: [],
        drawn: [],
        drawing: false,
        drawInProgress: false,
        placingBet: false,
        scheduleReady: false,
        round: 0,
        tickets: [],
        pending: [],
        drawHitCount: 0,
        lastDrawHitCount: null,
        // Numbers a placed bet is holding on the board. Until a bet exists the
        // picks stay unmarked, so the board only carries a mark once money is in.
        armed: [],
        ticketTimer: null,
        overlayTimer: null,
        retryTimer: null,
        countdown: DRAW_INTERVAL,
        nextDrawAt: null,
        drawInterval: DRAW_INTERVAL,
        serverDrawRound: null,
        serverDraw: null,
        timer: null,
        draws: [],
        drawPage: 0,
        history: [],
        soundEnabled: true
    };

    var el = {};
    var drawAudioContext = null;

    var gameRTP = 95;
    var gameRTPReady = false;
    var gameRTPSettingsPromise = Promise.resolve(false);

    function loadGameRTPSettings() {
        return fetch('/api/game-rtp/red-keno', { cache: 'no-store' })
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            })
            .then(data => {
                if (!data.success || !data.settings || !Number.isFinite(Number(data.settings.rtp)) ||
                    Number(data.settings.rtp) < 1 || Number(data.settings.rtp) > 100) {
                    throw new Error('Invalid Red Keno RTP settings response');
                }
                gameRTP = Number(data.settings.rtp);
                gameRTPReady = true;
                console.log('Loaded Red Keno RTP: ' + gameRTP + '%, margin: ' + (100 - gameRTP) + '%');
                renderSelection();
                return true;
            })
            .catch(function (err) {
                gameRTPReady = false;
                console.error('Could not load Red Keno RTP settings:', err);
                setNote('Payout settings unavailable. Red Keno is paused; refresh to try again.', 'error');
                renderStake();
                return false;
            });
    }

    function combination(n, r) {
        if (r < 0 || r > n) return 0;
        r = Math.min(r, n - r);
        var value = 1;
        for (var i = 1; i <= r; i++) value = value * (n - r + i) / i;
        return value;
    }

    function hitProbability(picks, hits) {
        // Hypergeometric probability: C(draws, hits) C(pool-draws, picks-hits) / C(pool, picks).
        return combination(DRAW_COUNT, hits) *
            combination(TOTAL_NUMBERS - DRAW_COUNT, picks - hits) /
            combination(TOTAL_NUMBERS, picks);
    }

    function theoreticalRTP(picks) {
        var payouts = PAYTABLE[picks] || {};
        var expectedReturn = 0;
        var minHits = Math.max(0, picks - (TOTAL_NUMBERS - DRAW_COUNT));
        var maxHits = Math.min(picks, DRAW_COUNT);
        for (var hits = minHits; hits <= maxHits; hits++) {
            expectedReturn += hitProbability(picks, hits) * (payouts[hits] || 0);
        }
        return expectedReturn;
    }

    function getAdjustedMultiplier(picks, hits, targetRTP) {
        var baseMultiplier = (PAYTABLE[picks] || {})[hits] || 0;
        var baseRTP = theoreticalRTP(picks);
        if (!baseMultiplier || !(baseRTP > 0)) return 0;
        return baseMultiplier * ((targetRTP === undefined ? gameRTP : targetRTP) / 100) / baseRTP;
    }

    function maxMultiplierForSpot(picks, targetRTP) {
        var payouts = PAYTABLE[picks] || {};
        return Object.keys(payouts).reduce(function (max, hits) {
            return Math.max(max, getAdjustedMultiplier(picks, Number(hits), targetRTP));
        }, 0);
    }

    function $(id) {
        return document.getElementById(id);
    }

    function cacheElements() {
        el.board = $('fkBoard');
        el.spotRow = $('fkSpotRow');
        el.balls = $('fkBalls');
        el.betAmount = $('fkBetAmount');
        el.playBtn = $('fkPlayBtn');
        el.playCost = $('fkPlayCost');
        el.note = $('fkNote');
        el.result = $('fkResultLine');
        el.presets = $('fkPresets');
        el.payTable = $('fkPayTable');
        el.paySpotTag = $('fkPaySpotTag');
        el.payRtp = $('fkPayRtp');
        el.standardOddsRows = $('fkStandardOddsRows');
        el.standardOddsRtp = $('fkStandardOddsRtp');
        el.standardOddsCurrentSpot = $('fkStandardOddsCurrentSpot');
        el.standardOddsCurrentMultiplier = $('fkStandardOddsCurrentMultiplier');
        el.history = $('fkHistory');
        el.historyList = $('fkHistoryList');
        el.fullscreenBtn = $('fkFullscreenBtn');
        el.page = document.querySelector('.fk-page');
        el.betPanel = document.querySelector('.fk-bet-panel');
        el.boardPanel = document.querySelector('.fk-board-panel');
        el.drawPanel = document.querySelector('.fk-draw-panel');
        el.ticketPanel = document.querySelector('.fk-ticket-panel:not(.fk-ticket-mirror-panel)');
        el.drawDrawer = $('fkDrawDrawer');
        el.betDrawer = $('fkBetDrawer');
        el.drawerBackdrop = $('fkDrawerBackdrop');
        el.drawToggle = $('fkDrawToggle');
        el.betToggle = $('fkBetToggle');
        el.tvBadge = $('fkTvBadge');
        el.betBadge = $('fkBetBadge');
        el.drawStatusBadge = $('fkDrawStatusBadge');
        el.overlay = $('fkOverlay');
        el.balanceModal = $('fkBalanceModal');
        el.balanceBackdrop = $('fkBalanceBackdrop');
        el.balanceNeed = $('fkBalanceNeed');
        el.balanceHave = $('fkBalanceHave');
        el.balanceFundBtn = $('fkBalanceFund');
        el.closeBalanceBtn = $('fkBalanceClose');
        el.statSpot = $('fkStatSpot');
        el.statPicked = $('fkStatPicked');
        el.statDraw = $('fkStatDraw');
        el.statHits = $('fkStatHits');
        el.statStake = $('fkStatStake');
        el.statMaxWin = $('fkStatMaxWin');
        el.overlayTitle = $('fkOverlayTitle');
        el.overlayHits = $('fkOverlayHits');
        el.overlayNums = $('fkOverlayNums');
        el.overlayAmount = $('fkOverlayAmount');
        el.overlayBall = $('fkOverlayBall');
        el.overlayBallNum = $('fkOverlayBallNum');
        el.overlaySparkles = $('fkOverlaySparkles');
        el.statusLine = $('fkStatusLine');
        el.ticketList = $('fkTicketList');
        el.ticketCount = $('fkTicketCount');
        el.ticketMirrorList = $('fkTicketMirrorList');
        el.ticketMirrorCount = $('fkTicketMirrorCount');
        el.roundId = $('fkRoundId');
        el.drawList = $('fkDrawList');
        el.drawCurrent = $('fkDrawCurrent');
        el.drawCurrentId = $('fkDrawCurrentId');
        el.drawCurrentNums = $('fkDrawCurrentNums');
        el.drawPrev = $('fkDrawPrev');
        el.drawNext = $('fkDrawNext');
        el.drawPage = $('fkDrawPage');
        el.countdown = $('fkCountdown');
        el.clock = $('fkClock');
        el.clockLabel = el.clock ? el.clock.querySelector('.fk-clock-label') : null;
        el.clockFill = $('fkClockFill');
        el.machineBallNum = $('fkMachineBallNum');
        el.machineStage = $('fkMachineStage');
        el.soundToggle = $('fkSoundToggle');
        el.machineProgress = $('fkMachineProgress');
        el.machineProgressFill = $('fkMachineProgressFill');

        // Keep the draw details and mirrored ticket together in the left drawer.
        if (el.drawDrawer) {
            el.drawDrawer.appendChild(document.querySelector('.fk-drawid-panel'));
            el.drawDrawer.appendChild(document.querySelector('.fk-ticket-mirror-panel'));
        }
    }

    // ---------- user / wallet ----------

    function getUser() {
        try {
            var raw = sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser');
            if (!raw) return null;
            var u = JSON.parse(raw);
            return u && u.id ? u : null;
        } catch (e) {
            return null;
        }
    }

    function isLoggedIn() {
        return sessionStorage.getItem('isLoggedIn') === 'true' || localStorage.getItem('isLoggedIn') === 'true';
    }

    function getBalance() {
        if (window.universalWallet && typeof window.universalWallet.getBalance === 'function') {
            return window.universalWallet.getBalance();
        }
        var u = getUser();
        return u ? parseFloat(u.balance) || 0 : 0;
    }

    function syncWalletBalance() {
        if (!window.walletSync || typeof window.walletSync.syncFromServer !== 'function') {
            return Promise.resolve({ success: false, message: 'Wallet service is unavailable.' });
        }
        return window.walletSync.syncFromServer();
    }

    function setNote(text, kind) {
        if (!el.note) return;
        el.note.textContent = text || '';
        el.note.className = 'fk-note' + (kind ? ' ' + kind : '');
    }

    function unlockDrawAudio() {
        if (!state.soundEnabled) return;
        var AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        if (!drawAudioContext) drawAudioContext = new AudioContextClass();
        if (drawAudioContext.state === 'suspended') {
            drawAudioContext.resume().catch(function (error) {
                console.error('Could not enable Red Keno draw sound:', error);
            });
        }
    }

    function playDrawSound(number) {
        if (!state.soundEnabled) return;
        unlockDrawAudio();
        if (!drawAudioContext || drawAudioContext.state !== 'running') return;
        var oscillator = drawAudioContext.createOscillator();
        var gain = drawAudioContext.createGain();
        var start = drawAudioContext.currentTime;
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(540 + (number % 8) * 35, start);
        oscillator.frequency.exponentialRampToValueAtTime(360, start + 0.12);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.12, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
        oscillator.connect(gain);
        gain.connect(drawAudioContext.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.15);
    }

    // Keep Red Keno wallet movements server-backed so the balance and bet record
    // cannot disagree with the account balance shown in the game.
    function walletDeduct(amount, description) {
        if (window.walletSync && typeof window.walletSync.deduct === 'function') {
            return window.walletSync.deduct(amount, description, 'Red Keno');
        }
        return Promise.resolve({ success: false, message: 'Wallet unavailable' });
    }

    function walletAdd(amount, description) {
        if (window.walletSync && typeof window.walletSync.add === 'function') {
            return window.walletSync.add(amount, description, 'Red Keno');
        }
        return Promise.resolve({ success: false, message: 'Wallet unavailable' });
    }

    // Opens the bet row on the server and returns its id so the same row is settled
    // later instead of creating a second bet for the same round. The result carries
    // the failure reason so the ticket can be flagged instead of pretending the bet
    // reached the server.
    function openBet(stake, potential, details) {
        var user = getUser();
        if (!user) return Promise.resolve({ betId: null, error: 'no session' });
        return fetch('/api/bets/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: user.id,
                username: user.username || '',
                gameType: 'red-keno',
                gameName: 'Red Keno',
                stakeAmount: stake,
                winAmount: potential,
                betDetails: details
            })
        })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (data && data.success && data.betId) return { betId: data.betId, error: null };
                return { betId: null, error: (data && data.message) || 'bet not saved' };
            })
            .catch(function () { return { betId: null, error: 'server unreachable' }; });
    }

    function settleBet(betId, status, actualWin) {
        if (!betId) return Promise.resolve(null);
        return fetch('/api/bets/' + betId + '/update', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                status: status,
                actualWin: actualWin || 0,
                settledAt: new Date().toISOString()
            })
        }).catch(function () { return null; });
    }

    // ---------- build ----------

    function buildBoard() {
        var frag = document.createDocumentFragment();
        for (var n = 1; n <= TOTAL_NUMBERS; n++) {
            var cell = document.createElement('button');
            cell.type = 'button';
            cell.className = 'fk-num';
            cell.textContent = String(n);
            cell.dataset.num = String(n);
            cell.setAttribute('aria-label', 'Number ' + n);
            frag.appendChild(cell);
        }
        el.board.innerHTML = '';
        el.board.appendChild(frag);
    }

    function buildSpotRow() {
        var frag = document.createDocumentFragment();
        for (var s = 1; s <= MAX_SPOTS; s++) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fk-spot';
            btn.textContent = String(s);
            btn.dataset.spot = String(s);
            frag.appendChild(btn);
        }
        el.spotRow.innerHTML = '';
        el.spotRow.appendChild(frag);
    }

    function buildPresets() {
        el.presets.innerHTML = '';
        BET_PRESETS.forEach(function (value) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fk-mini-btn';
            btn.textContent = String(value);
            btn.dataset.preset = String(value);
            el.presets.appendChild(btn);
        });
    }

    // ---------- tickets ----------

// MY TICKET holds real bets only. The board selection plus the stake field is
    // just the next bet being prepared, so nothing is listed until PLACE BET has
    // taken the stake, and every number of a settled ticket is marked against the
    // draw that scored it.
    function currentStake() {
        return parseFloat(el.betAmount.value) || 0;
    }

    function syncTicketBadges() {
        var bookedCount = state.pending.length + state.tickets.length;

        var liveDraw = state.drawing && state.drawInProgress && state.pending.length;
        var hitCount = liveDraw ? state.drawHitCount : state.lastDrawHitCount;
        var tvLabel = '';
        if (liveDraw) {
            tvLabel = hitCount
                ? hitCount + ' HIT' + (hitCount === 1 ? '' : 'S')
                : state.pending.length + ' BET' + (state.pending.length === 1 ? '' : 'S');
        } else if (bookedCount && hitCount !== null) {
            tvLabel = hitCount + ' HIT' + (hitCount === 1 ? '' : 'S');
        } else if (bookedCount) {
            tvLabel = String(bookedCount);
        }

        [el.tvBadge, el.drawStatusBadge].forEach(function (badge) {
            if (!badge) return;
            badge.textContent = tvLabel;
            badge.hidden = !tvLabel;
            badge.setAttribute('aria-label', tvLabel ? tvLabel + ' for booked tickets' : 'No booked tickets');
        });
    }

    function syncTicketMirror() {
        if (!el.ticketMirrorList || !el.ticketList) return;
        el.ticketMirrorList.innerHTML = '';
        Array.prototype.forEach.call(el.ticketList.children, function (ticket) {
            el.ticketMirrorList.appendChild(ticket.cloneNode(true));
        });
        if (el.ticketMirrorCount && el.ticketCount) {
            el.ticketMirrorCount.textContent = el.ticketCount.textContent;
        }
    }

    function renderTickets() {
        el.ticketList.innerHTML = '';
        var rows = [];

        // Bets armed for the next automatic draw
        state.pending.forEach(function (ticket, index) {
            rows.push({
                label: 'BET' + (index + 1),
                spot: ticket.spot,
                picks: ticket.picks,
                detail: ticket.betId ? ticket.stake.toFixed(2) + ' ETB' : ticket.stake.toFixed(2) + ' ETB *',
                pending: true,
                synced: !!ticket.betId
            });
        });

        // Scored tickets from the most recent draw
        state.tickets.forEach(function (ticket, index) {
            rows.push({
                label: 'T' + (index + 1),
                spot: ticket.spot,
                picks: ticket.picks,
                hits: ticket.hits || [],
                detail: ticket.hits && ticket.hits.length
                    ? ticket.hits.length + '/' + ticket.spot + ' HIT' +
                        (ticket.hits.length === 1 ? '' : 'S') + ' | +' + ticket.payout.toFixed(2)
                    : ticket.stake.toFixed(2) + ' ETB LOST'
            });
        });

        el.ticketCount.textContent = rows.length + (rows.length === 1 ? ' TICKET' : ' TICKETS');

        if (!rows.length) {
            var empty = document.createElement('div');
            empty.className = 'fk-ticket-empty';
            empty.textContent = 'no bet placed yet';
            el.ticketList.appendChild(empty);
            syncTicketMirror();
            syncTicketBadges();
            return;
        }

        rows.forEach(function (row) {
            var item = document.createElement('div');
            item.className = 'fk-ticket' + (row.pending ? ' pending' : ' settled');

            var id = document.createElement('span');
            id.className = 'fk-ticket-id';
            id.textContent = row.label;

            var body = document.createElement('div');
            body.className = 'fk-ticket-body';

            var spot = document.createElement('span');
            spot.className = 'fk-ticket-spot';
            spot.textContent = 'SPOT ' + row.spot;

            var nums = document.createElement('span');
            nums.className = 'fk-ticket-nums';
            row.picks.forEach(function (num) {
                var chip = document.createElement('span');
                // Scored tickets mark the numbers that landed on the draw, so a win
                // can be read straight off the ticket.
                if (row.hits && row.hits.length) {
                    chip.className = 'fk-tk-num ' + (row.hits.indexOf(num) !== -1 ? 'hit' : 'miss');
                } else {
                    chip.className = 'fk-tk-num';
                }
                chip.textContent = String(num);
                nums.appendChild(chip);
            });

            body.appendChild(spot);
            body.appendChild(nums);

            var meta = document.createElement('span');
            meta.className = 'fk-ticket-stake';
            meta.textContent = row.detail;

            item.appendChild(id);
            item.appendChild(body);
            item.appendChild(meta);
            el.ticketList.appendChild(item);
        });
        syncTicketMirror();
        syncTicketBadges();
    }

    // ---------- selection ----------

    // The SPOT row is the ceiling on how many numbers can be marked, 10 by default.
    // What is actually wagered is however many the player marked, from a single
    // number up to that ceiling, so the ticket, the paytable and MAX WIN all follow
    // the pick count instead of a fixed spot.
    function pickLimit() {
        return Math.min(state.spot, MAX_SPOTS);
    }

    function effectiveSpot() {
        return Math.max(1, Math.min(state.picked.length, MAX_SPOTS));
    }

    function toggleNumber(num) {
        if (state.drawing) return;
        var idx = state.picked.indexOf(num);
        if (idx !== -1) {
            state.picked.splice(idx, 1);
        } else {
            // Ten numbers is the hard ceiling; past that the oldest mark is dropped.
            if (state.picked.length >= pickLimit()) state.picked.shift();
            state.picked.push(num);
        }
        state.picked.sort(function (a, b) { return a - b; });
        renderSelection();
    }

    function clearSelection() {
        if (state.drawing) return;
        state.picked = [];
        renderSelection();
    }

    function quickPick() {
        if (state.drawing) return;
        var pool = [];
        for (var n = 1; n <= TOTAL_NUMBERS; n++) pool.push(n);
        for (var i = pool.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
        }
        // RANDOM fills the ticket to whatever ceiling the SPOT row is set to.
        state.picked = pool.slice(0, pickLimit()).sort(function (a, b) { return a - b; });
        renderSelection();
    }

    function setSpot(value) {
        if (state.drawing) return;
        var spot = Math.min(MAX_SPOTS, Math.max(1, parseInt(value, 10) || 1));
        state.spot = spot;
        if (state.picked.length > spot) state.picked = state.picked.slice(0, spot);
        renderSpots();
        renderSelection();
    }

    // ---------- draw ----------

    function makeDraw() {
        var pool = [];
        for (var n = 1; n <= TOTAL_NUMBERS; n++) pool.push(n);
        for (var i = pool.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
        }
        return pool.slice(0, DRAW_COUNT).sort(function (a, b) { return a - b; });
    }

    // PLACE BET takes the stake now and arms the ticket for the next automatic draw,
    // which is what actually happens every DRAW_INTERVAL seconds.
    // A shortfall the player cannot act on is worth a dialog rather than a line of
    // text: the note that would carry it is hidden in fullscreen, and fullscreen is
    // how this game is played, so the note is exactly the wrong place for it.
    function showInsufficientBalance(need, have) {
        if (!el.balanceModal) return;
        el.balanceNeed.textContent = need.toFixed(2) + ' ETB';
        el.balanceHave.textContent = have.toFixed(2) + ' ETB';
        el.balanceModal.hidden = false;
        // Kept off the board on purpose: the numbers that were marked are still
        // marked, and the player has not lost anything, so the dialog is the only
        // thing that changes and CLOSE is enough to get back to it.
        if (el.closeBalanceBtn) el.closeBalanceBtn.focus();
    }

    function hideInsufficientBalance() {
        if (!el.balanceModal) return;
        el.balanceModal.hidden = true;
    }

    function placeBet() {
        if (state.drawing || state.placingBet) return;
        if (!state.scheduleReady) {
            setNote('Waiting for the next draw schedule. Please try again shortly.', 'warn');
            return;
        }
        if (!isLoggedIn() || !getUser()) {
            setNote('Log in to play Red Keno.', 'error');
            return;
        }
        state.placingBet = true;
        renderStake();
        setNote('Checking game controls and payout settings...');
        fetch('/api/game-control/settings/red-keno', { cache: 'no-store' })
            .then(function (response) {
                if (!response.ok) throw new Error('game control request failed (' + response.status + ')');
                return response.json();
            })
            .then(function (control) {
                if (!control || !control.success || !control.settings) {
                    throw new Error('game control response is invalid');
                }
                if (control.settings.enabled === false) {
                    setNote('Red Keno is currently disabled by the game controller.', 'error');
                    return false;
                }
                return loadGameRTPSettings();
            })
            .then(function (settingsLoaded) {
                if (settingsLoaded) return placeBetWithCurrentSettings();
            })
            .catch(function (error) {
                console.error('Could not complete Red Keno booking:', error);
                setNote('Could not check game settings. No bet was booked; try again.', 'error');
            })
            .then(function () {
                state.placingBet = false;
                renderStake();
            });
    }

    function placeBetWithCurrentSettings() {
        if (state.drawing) return;
        if (!gameRTPReady) {
            setNote('Payout settings are unavailable. Please try again.', 'error');
            return;
        }
        // A single marked number is already a bet, so the button opens as soon as
        // there is one and never asks for the full ceiling.
        if (!state.picked.length) {
            setNote('Mark at least one number on the 1-80 board.', 'warn');
            return;
        }
        if (state.picked.length > MAX_SPOTS) {
            setNote('Ten numbers is the maximum for one ticket.', 'warn');
            return;
        }
        var spot = effectiveSpot();
        var stake = currentStake();
        if (!(stake > 0)) {
            setNote('Enter a valid stake.', 'warn');
            return;
        }
        var targetRTP = gameRTP;
        var potential = stake * maxMultiplierForSpot(spot, targetRTP);
        var entry = {
            spot: spot,
            picks: state.picked.slice(),
            stake: stake,
            rtp: targetRTP,
            betId: null
        };

        return syncWalletBalance().then(function (balanceResult) {
            if (!balanceResult || !balanceResult.success || !Number.isFinite(Number(balanceResult.balance))) {
                var balanceError = balanceResult && balanceResult.message
                    ? balanceResult.message
                    : 'Could not verify your balance. No bet was booked; try again.';
                setNote(balanceError, 'error');
                return;
            }
            var availableBalance = Number(balanceResult.balance);
            if (stake > availableBalance) {
                setNote('Insufficient balance for ' + stake.toFixed(2) + ' ETB.', 'error');
                showInsufficientBalance(stake, availableBalance);
                return;
            }

            return walletDeduct(stake, 'Red Keno stake - spot ' + spot).then(function (result) {
                if (!result || !result.success) {
                    var reason = (result && result.message) || 'Could not take the stake.';
                    if (/server not running|failed to fetch|networkerror/i.test(reason)) {
                        reason = 'Wallet unreachable - could not reach the server at ' +
                            (window.location.origin || 'this address') + '.';
                    }
                    setNote(reason, 'error');
                    if (/insufficient/i.test(reason)) {
                        return syncWalletBalance().then(function (latestBalance) {
                            var have = latestBalance && latestBalance.success
                                ? Number(latestBalance.balance)
                                : getBalance();
                            showInsufficientBalance(stake, Number.isFinite(have) ? have : getBalance());
                        });
                    }
                    return;
                }
                var pickList = entry.picks.join(',');
                return openBet(stake, potential, 'spot ' + entry.spot + ' [' + pickList + ']')
                    .then(function (saved) {
                        if (!saved.betId) {
                            return walletAdd(stake, 'Red Keno stake refund - bet record failed')
                                .then(function (refund) {
                                    renderStake();
                                    if (refund && refund.success) {
                                        setNote('Bet could not be recorded; the stake was refunded.', 'error');
                                    } else {
                                        console.error('Red Keno stake refund failed:', refund);
                                        setNote('Bet record and stake refund failed. Contact support with this time and stake.', 'error');
                                    }
                                })
                                .catch(function (error) {
                                    console.error('Red Keno stake refund could not be confirmed:', error);
                                    setNote('Bet record failed and the refund could not be confirmed. Check your balance and contact support.', 'error');
                                });
                        }
                        entry.betId = saved.betId;
                        state.pending.push(entry);
                        state.lastDrawHitCount = null;
                        state.drawHitCount = 0;
                        if (state.ticketTimer) {
                            clearTimeout(state.ticketTimer);
                            state.ticketTimer = null;
                        }
                        state.tickets = [];
                        entry.picks.forEach(function (num) {
                            if (state.armed.indexOf(num) === -1) state.armed.push(num);
                        });
                        state.armed.sort(function (a, b) { return a - b; });
                        renderSelection();
                        setNote('Bet placed - waiting ' + state.countdown + 's for draw ' +
                            formatRoundId(state.serverDrawRound || state.round + 1) + '.');
                    })
                    .catch(function (error) {
                        console.error('Could not record Red Keno bet:', error);
                        setNote('Could not record the bet. Check your balance before trying again.', 'error');
                    });
            }).catch(function (error) {
                console.error('Could not complete Red Keno wallet payment:', error);
                setNote('Could not confirm the stake. Check your balance before retrying.', 'error');
            });
        }).catch(function (error) {
            console.error('Could not refresh Red Keno wallet balance:', error);
            setNote('Could not verify your balance. No bet was booked; try again.', 'error');
        });
    }

    // ---------- auto draw timer ----------

    // LCD style countdown: MM:SS plus a rail that empties as the round approaches.
    function formatClock(seconds) {
        var mins = Math.floor(seconds / 60);
        var secs = seconds % 60;
        return (mins < 10 ? '0' + mins : String(mins)) + ':' + (secs < 10 ? '0' + secs : String(secs));
    }

    function renderCountdown() {
        if (!el.countdown) return;
        var seconds = Math.max(0, state.countdown);
        var clockState = state.drawing ? 'drawing' : state.scheduleReady ? 'ready' : 'sync';
        el.countdown.textContent = state.drawing ? 'LIVE' : state.scheduleReady ? formatClock(seconds) : '--:--';
        if (el.clockLabel) {
            el.clockLabel.textContent = state.drawing ? 'DRAWING' : state.scheduleReady ? 'NEXT DRAW' : 'SYNC';
        }
        if (el.clock) {
            el.clock.classList.toggle('drawing', clockState === 'drawing');
            el.clock.classList.toggle('sync', clockState === 'sync');
            el.clock.classList.toggle('urgent', clockState === 'ready' && seconds > 0 && seconds <= 10);
        }
        if (el.machineStage) {
            el.machineStage.classList.toggle(
                'shuffling',
                clockState === 'ready' && seconds > 0 && seconds <= 10
            );
        }
        if (el.clockFill) {
            el.clockFill.style.width = state.scheduleReady && !state.drawing
                ? Math.round((seconds / (state.drawInterval || DRAW_INTERVAL)) * 100) + '%'
                : '0%';
        }
        // The DRAW_ID block counts down to the same round, so it follows the clock.
        if (!state.drawing) renderDrawWait();
    }

    function startTimer() {
        stopTimer();
        if (!Number.isFinite(state.countdown) || state.countdown < 0) {
            state.countdown = DRAW_INTERVAL;
        }
        if (!Number.isFinite(state.nextDrawAt)) {
            state.nextDrawAt = Date.now() + state.countdown * 1000;
        }
        renderCountdown();
        state.timer = setInterval(function () {
            // The router swaps this page's markup on navigation; once the root is
            // gone the timer must stop instead of drawing in the background.
            if (!document.getElementById('page-red-keno')) {
                stopTimer();
                return;
            }
            if (state.drawing) return;

            state.countdown = Math.max(0, Math.ceil((state.nextDrawAt - Date.now()) / 1000));
            if (state.countdown <= 0) {
                state.countdown = 0;
                renderCountdown();
                stopTimer();
                runDraw().then(onReady).catch(function (error) {
                    console.error('Red Keno draw could not complete:', error);
                    setNote('Draw connection failed. Checking the shared schedule again...', 'error');
                    state.retryTimer = setTimeout(function () {
                        state.retryTimer = null;
                        onReady();
                    }, 3000);
                });
                return;
            }
            renderCountdown();
        }, 1000);
    }

    function stopTimer() {
        if (state.timer) {
            clearInterval(state.timer);
            state.timer = null;
        }
    }

    function sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    async function completeScheduledRound(round, interval) {
        var lastError;
        for (var attempt = 0; attempt < 3; attempt++) {
            try {
                var response = await fetch('/api/red-keno/complete', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ round: round, interval: interval })
                });
                var data = await response.json();
                if (!response.ok || !data || !data.success) {
                    throw new Error(data && data.message
                        ? data.message
                        : 'The next draw timer could not be restarted.');
                }
                return;
            } catch (error) {
                lastError = error;
                if (attempt < 2) await sleep(1000);
            }
        }
        throw lastError;
    }

    // Round ids are a monotonic counter kept in sessionStorage so the slip and the
    // bet history can be tied to one another within the session.
    function nextRoundId() {
        var seq = 0;
        try {
            seq = parseInt(sessionStorage.getItem(ROUND_KEY), 10) || 0;
        } catch (e) {
            seq = state.round;
        }
        seq += 1;
        try {
            sessionStorage.setItem(ROUND_KEY, String(seq));
        } catch (e) { /* storage unavailable, the in-memory round still advances */ }
        return seq;
    }

    function formatRoundId(seq) {
        var digits = String(Math.max(0, seq));
        while (digits.length < 6) digits = '0' + digits;
        return '#' + digits;
    }

    // The round sequence as it stands, without consuming it. Reading the stored
    // counter rather than calling nextRoundId() keeps a peek from burning a number.
    function peekRoundId() {
        var seq = 0;
        try {
            seq = parseInt(sessionStorage.getItem(ROUND_KEY), 10) || 0;
        } catch (e) {
            seq = state.round;
        }
        return seq + 1;
    }

    // Shows the id the next round will carry, so a slip can be referenced before
    // it is played. The status bar carries the same figure next to PICKED.
    function renderRoundId() {
        var next = formatRoundId(peekRoundId());
        if (el.roundId) el.roundId.textContent = next;
        if (el.statDraw) el.statDraw.textContent = next;
    }

// ---------- draw ids ----------

// The DRAW_ID panel has two parts: a fixed current-draw block, and a paged list
    // of the previous draws, 8 per page with PREV/NEXT to walk older history.
    function loadDraws() {
        try {
            var raw = sessionStorage.getItem(DRAWS_KEY);
            state.draws = raw ? JSON.parse(raw) : [];
        } catch (e) {
            state.draws = [];
        }
        if (!Array.isArray(state.draws)) state.draws = [];
        state.draws = state.draws.filter(function (d) {
            return d && typeof d.round === 'number' && Array.isArray(d.numbers) && d.numbers.length === DRAW_COUNT;
        });
        renderDraws();
    }

    function saveDraws() {
        try {
            sessionStorage.setItem(DRAWS_KEY, JSON.stringify(state.draws));
        } catch (e) { /* storage unavailable, draws stay in memory */ }
    }

    function pushDraw(round, numbers) {
        state.draws = state.draws.filter(function (draw) { return draw.round !== round; });
        state.draws.unshift({ round: round, numbers: numbers.slice(), time: Date.now() });
        if (state.draws.length > MAX_DRAWS) state.draws.length = MAX_DRAWS;
        state.drawPage = 0;
        saveDraws();
        renderDraws();
    }

    function pageCount() {
        return Math.max(1, Math.ceil(state.draws.length / DRAWS_PER_PAGE));
    }

    function changeDrawPage(delta) {
        var next = state.drawPage + delta;
        if (next < 0 || next >= pageCount()) return;
        state.drawPage = next;
        renderDraws();
    }

    // The current-draw block follows the round. Before the first draw it says so,
    // while a draw runs it names the round in progress, and once a round is scored
    // it hands over to the next draw and counts down to it. The numbers of the round
    // just played stay in the list underneath and in the balls above.
    function renderCurrentDraw() {
        if (!el.drawCurrentNums) return;
        el.drawCurrentNums.innerHTML = '';

        if (!state.draws.length) {
            el.drawCurrent.classList.remove('filled', 'waiting');
            el.drawCurrentId.textContent = 'NO DRAW YET';
            var placeholder = document.createElement('span');
            placeholder.className = 'fk-draw-current-empty';
            placeholder.textContent = 'round not started';
            el.drawCurrentNums.appendChild(placeholder);
            return;
        }

        el.drawCurrent.classList.add('filled');
        renderDrawWait();
    }

    // Writes the waiting line for the next round. Called on every countdown tick so
    // the seconds stay live while the round counts down.
    function renderDrawWait() {
        if (!el.drawCurrentNums) return;

        el.drawCurrent.classList.remove('filled');

        if (state.drawing) {
            // The first round has no stored draw yet, but the block still names the
            // round that is running.
            el.drawCurrent.classList.add('waiting');
            el.drawCurrentId.textContent = 'DRAWING ' + formatRoundId(state.round);
            el.drawCurrentNums.innerHTML = '';
            var running = document.createElement('span');
            running.className = 'fk-draw-current-empty';
            running.textContent = 'drawing ' + formatRoundId(state.round) + ' now...';
            el.drawCurrentNums.appendChild(running);
            return;
        }

        if (!state.draws.length) return;

        el.drawCurrent.classList.add('waiting');
        var next = formatRoundId(peekRoundId());
        el.drawCurrentId.textContent = 'NEXT ' + next;
        el.drawCurrentNums.innerHTML = '';
        var waiting = document.createElement('span');
        waiting.className = 'fk-draw-current-empty';
        waiting.textContent = 'waiting for draw ' + next + ' in ' + formatClock(state.countdown);
        el.drawCurrentNums.appendChild(waiting);
    }

    function renderDraws() {
        renderCurrentDraw();
        if (!el.drawList) return;
        el.drawList.innerHTML = '';

        var pages = pageCount();
        if (state.drawPage > pages - 1) state.drawPage = pages - 1;

        if (!state.draws.length) {
            var empty = document.createElement('div');
            empty.className = 'fk-draw-empty';
            empty.textContent = 'no draws yet';
            el.drawList.appendChild(empty);
        } else {
            var start = state.drawPage * DRAWS_PER_PAGE;
            var pageRows = state.draws.slice(start, start + DRAWS_PER_PAGE);

            pageRows.forEach(function (draw, index) {
                var row = document.createElement('div');
                row.className = 'fk-draw-row' + (start === 0 && index === 0 ? ' current' : '');

                var head = document.createElement('div');
                head.className = 'fk-draw-head';

                var id = document.createElement('span');
                id.className = 'fk-draw-id';
                id.textContent = formatRoundId(draw.round);

                var tag = document.createElement('span');
                tag.className = 'fk-draw-tag';
                // Rows are numbered 1-8 inside each page, so the position in the
                // page is always visible regardless of how deep the history goes.
                tag.textContent = 'ROW ' + (index + 1) + ' | ' +
                    new Date(draw.time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

                head.appendChild(id);
                head.appendChild(tag);

                var nums = document.createElement('div');
                nums.className = 'fk-draw-nums';
                draw.numbers.forEach(function (n) {
                    var chip = document.createElement('span');
                    chip.className = 'fk-draw-num';
                    chip.textContent = String(n);
                    nums.appendChild(chip);
                });

                row.appendChild(head);
                row.appendChild(nums);
                el.drawList.appendChild(row);
            });
        }

        el.drawPage.textContent = (state.drawPage + 1) + '/' + pages;
        el.drawPrev.disabled = state.drawPage <= 0;
        el.drawNext.disabled = state.drawPage >= pages - 1;
    }

    // The scheduled draw. Any bet armed by PLACE BET is scored here, because the
    // stake was already taken when the bet was placed.
    async function runDraw() {
        if (state.drawing) return;
        state.drawing = true;
        state.scheduleReady = false;
        state.nextDrawAt = null;
        renderCountdown();
        setControlsLocked(true);

        if (getUser()) {
            try {
                if (!Number.isInteger(state.serverDrawRound) || !Number.isInteger(state.drawInterval)) {
                    throw new Error('The scheduled Red Keno round is not ready');
                }
                var response = await fetch('/api/red-keno/draw?round=' +
                    encodeURIComponent(state.serverDrawRound) + '&interval=' +
                    encodeURIComponent(state.drawInterval));
                if (!response.ok) throw new Error('draw request failed (' + response.status + ')');
                var drawResponse = await response.json();
                var numbers = drawResponse && drawResponse.numbers;
                if (!drawResponse || !drawResponse.success ||
                    drawResponse.round !== state.serverDrawRound ||
                    !Array.isArray(numbers) || numbers.length !== DRAW_COUNT ||
                    numbers.some(function (number) {
                        return !Number.isInteger(number) || number < 1 || number > TOTAL_NUMBERS;
                    }) || new Set(numbers).size !== DRAW_COUNT) {
                    throw new Error('server draw response is invalid');
                }
                state.serverDraw = numbers;
            } catch (error) {
                state.drawing = false;
                renderCountdown();
                setControlsLocked(false);
                throw error;
            }
        }

        var pending = state.pending.slice();

        var roundSeq = getUser() ? state.serverDrawRound : nextRoundId();
        if (getUser()) {
            try { sessionStorage.setItem(ROUND_KEY, String(roundSeq)); } catch (e) { /* in-memory round is sufficient */ }
        }
        state.round = roundSeq;
        state.drawHitCount = 0;
        state.lastDrawHitCount = null;
        state.drawInProgress = true;
        renderRoundId();
        syncTicketBadges();
        // The DRAW_ID block names the round that is running right now.
        renderDrawWait();

        if (pending.length) setNote('Drawing round ' + formatRoundId(roundSeq) + '...');
        else setNote('Drawing round ' + formatRoundId(roundSeq) + '...');

        var drawn = (state.serverDraw && state.serverDraw.length === DRAW_COUNT)
            ? state.serverDraw.slice()
            : makeDraw();
        state.serverDraw = null;
        state.drawn = drawn;

        // Highlight whatever the armed tickets are waiting on, so a drawn number
        // that was picked reads as a hit while the balls come in.
        var highlight = [];
        pending.forEach(function (e) {
            highlight = highlight.concat(e.picks);
        });

        el.balls.innerHTML = '';
        if (el.machineStage) el.machineStage.classList.add('drawing');
        if (el.machineBallNum) el.machineBallNum.textContent = '--';
        if (el.machineProgress) el.machineProgress.textContent = 'DRAWING BALL 00 / ' + DRAW_COUNT;
        if (el.machineProgressFill) el.machineProgressFill.style.width = '0%';
        if (el.machineStage) el.machineStage.dataset.drawn = '0';
        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            cell.classList.remove('hit', 'miss', 'locked', 'chosen', 'selected');
        });

        for (var i = 0; i < drawn.length; i++) {
            var calledHits = pending.reduce(function (count, ticket) {
                return count + (ticket.picks.indexOf(drawn[i]) !== -1 ? 1 : 0);
            }, 0);
            if (calledHits) {
                state.drawHitCount += calledHits;
                syncTicketBadges();
            }
            var ball = document.createElement('span');
            var matchedBookedNumber = highlight.indexOf(drawn[i]) !== -1;
            ball.className = 'fk-ball' + (matchedBookedNumber ? ' hit' : '');
            ball.textContent = String(drawn[i]);
            ball.setAttribute('aria-label', 'Drawn number ' + drawn[i] +
                (matchedBookedNumber ? ', HIT on ' + calledHits + ' booked ticket' +
                    (calledHits === 1 ? '' : 's') : ''));
            if (matchedBookedNumber) ball.title = calledHits + ' HIT' +
                (calledHits === 1 ? '' : 'S') + ' on booked ticket' + (calledHits === 1 ? '' : 's');
            el.balls.appendChild(ball);
            if (el.machineBallNum) el.machineBallNum.textContent = String(drawn[i]);
            var calledCell = el.board.querySelector('.fk-num[data-num="' + drawn[i] + '"]');
            if (calledCell) {
                calledCell.classList.add('hit');
                if (highlight.indexOf(drawn[i]) !== -1) calledCell.classList.add('locked');
            }
            playDrawSound(drawn[i]);
            if (el.machineStage) el.machineStage.dataset.drawn = String(i + 1);
            if (el.machineProgress) {
                el.machineProgress.textContent = 'DRAWING BALL ' +
                    String(i + 1).padStart(2, '0') + ' / ' + DRAW_COUNT;
            }
            if (el.machineProgressFill) {
                el.machineProgressFill.style.width = Math.round(((i + 1) / DRAW_COUNT) * 100) + '%';
            }
            await sleep(DRAW_REVEAL_MS);
        }
        if (el.machineStage) el.machineStage.classList.remove('drawing');
        if (el.machineProgress) el.machineProgress.textContent = 'DRAW COMPLETE / ' + DRAW_COUNT;

        state.drawn = drawn;

        // Record the draw so the DRAW_ID panel can show it with its 20 numbers
        pushDraw(roundSeq, drawn);
        if (getUser()) {
            try {
                await completeScheduledRound(roundSeq, state.drawInterval);
            } catch (error) {
                console.error('Could not restart the Red Keno draw timer:', error);
                setNote('Draw finished, but the next timer could not restart: ' + error.message, 'error');
            }
        }

        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            var num = parseInt(cell.dataset.num, 10);
            if (drawn.indexOf(num) !== -1) cell.classList.add('hit');
            else if (highlight.indexOf(num) !== -1) cell.classList.add('miss');
            // Bet numbers that landed on the draw stay locked in the light blue
            // highlight until the next round clears the board.
            if (drawn.indexOf(num) !== -1 && highlight.indexOf(num) !== -1) {
                cell.classList.add('locked');
            }
        });

        if (!pending.length) {
            // Nothing was armed, so the previous draw's tickets no longer apply.
            state.tickets = [];
            state.pending = [];
            state.armed = [];
            state.lastDrawHitCount = null;
            state.drawInProgress = false;
            renderTickets();
            el.result.textContent = 'draw ' + formatRoundId(roundSeq) + ' complete - no bet';
            el.result.className = 'fk-result';
            el.statusLine.textContent = 'draw ' + formatRoundId(roundSeq) + ' - waiting for next bet';
            state.drawing = false;
            setControlsLocked(false);
            // The board is clear again, so the picks for the next bet come back.
            renderSelection();
            return;
        }

        // Each ticket is scored on its own spot count and the payouts are summed.
        var payout = 0;
        var totalHits = 0;
        var totalStake = 0;
        var results = pending.map(function (e) {
            var hits = drawn.filter(function (v) { return e.picks.indexOf(v) !== -1; });
            var targetRTP = Number.isFinite(Number(e.rtp)) ? Number(e.rtp) : gameRTP;
            var multiplier = hits.length ? getAdjustedMultiplier(e.spot, hits.length, targetRTP) : 0;
            var value = Math.round(e.stake * multiplier * 100) / 100;
            totalHits += hits.length;
            totalStake += e.stake;
            payout = Math.round((payout + value) * 100) / 100;
            return {
                spot: e.spot, picks: e.picks, hits: hits,
                multiplier: multiplier, payout: value, stake: e.stake, betId: e.betId, rtp: targetRTP
            };
        });

        if (payout > 0) {
            await walletAdd(payout, 'Red Keno win - draw ' + formatRoundId(roundSeq));
            el.result.textContent = 'WIN ' + totalHits + ' HIT' + (totalHits > 1 ? 'S' : '') +
                ' - ' + results.length + ' BET' + (results.length > 1 ? 'S' : '');
            el.result.className = 'fk-result win';
        } else {
            el.result.textContent = 'NO HIT - stake lost';
            el.result.className = 'fk-result lose';
        }

        el.statHits.textContent = String(totalHits);
        el.statusLine.textContent = 'draw ' + formatRoundId(roundSeq) + ' - ' +
            results.length + ' bet' + (results.length > 1 ? 's' : '') + ' - ' +
            totalHits + ' hit' + (totalHits === 1 ? '' : 's');

        for (var s = 0; s < results.length; s++) {
            await settleBet(results[s].betId, results[s].payout > 0 ? 'won' : 'lost', results[s].payout);
        }

        pushHistory({
            round: roundSeq,
            tickets: results,
            stake: totalStake,
            payout: payout,
            time: Date.now()
        });

        // The list now shows the bets this draw just scored.
        state.pending = [];
        state.armed = [];
        state.drawInProgress = false;
        state.tickets = results;
        state.lastDrawHitCount = totalHits;
        renderTickets();

        showOverlay(totalStake, totalHits, results.length, payout);
        setNote(payout > 0 ? 'Payout credited to your wallet.' : 'No hit on this draw.', payout > 0 ? '' : 'warn');

        state.drawing = false;
        setControlsLocked(false);
        // The bet that was just scored hands the board back: only the drawn numbers
        // stay marked, the booked ones are released for the next round.
        releaseBookedNumbers(results);

        scheduleTicketClear();
    }

    // A scored bet must not leave the 1-80 board locked on its numbers. The 20 drawn
    // numbers keep their light blue result mark, everything the ticket held is
    // cleared, and those picks are spent: what the player marked after booking stays
    // selected for the next round.
    function releaseBookedNumbers(results) {
        var booked = [];
        results.forEach(function (ticket) {
            booked = booked.concat(ticket.picks || []);
        });

        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            // The drawn numbers keep their result mark, but the bet marks go: a
            // scored ticket must not leave the board locked on its numbers.
            cell.classList.remove('locked', 'miss', 'chosen', 'selected');
        });

        state.picked = state.picked.filter(function (num) {
            return booked.indexOf(num) === -1;
        });

        renderSelection();
    }

    // The scored ticket stays in MY_TICKET until the player books a new bet, which
    // clears it immediately. This timer only covers the player who never bets again:
    // after 20 seconds the booked ticket leaves the panel, and the round is still
    // recorded in DRAW_ID and the history, so nothing is lost.
    function scheduleTicketClear() {
        var round = state.round;
        if (state.ticketTimer) clearTimeout(state.ticketTimer);
        state.ticketTimer = setTimeout(function () {
            state.ticketTimer = null;
            // A new round settled, or a bet is already waiting, so leave the panel
            // to whatever it is showing now.
            if (state.round !== round || state.drawing || state.pending.length) return;
            state.tickets = [];
            state.lastDrawHitCount = null;
            renderTickets();
        }, TICKET_CLEAR_DELAY);
    }

    // ---------- history ----------

    function loadHistory() {
        try {
            var raw = sessionStorage.getItem(HISTORY_KEY);
            state.history = raw ? JSON.parse(raw) : [];
        } catch (e) {
            state.history = [];
        }
        if (!Array.isArray(state.history)) state.history = [];
        renderHistory();
    }

    function saveHistory() {
        try {
            sessionStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
        } catch (e) { /* storage unavailable, history stays in memory */ }
    }

    function pushHistory(entry) {
        state.history = state.history.filter(function (item) { return item.round !== entry.round; });
        state.history.unshift(entry);
        if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
        saveHistory();
        renderHistory();
    }

    function renderHistory() {
        el.historyList.innerHTML = '';
        if (!state.history.length) {
            var empty = document.createElement('div');
            empty.className = 'fk-history-empty';
            empty.textContent = 'no rounds played yet';
            el.historyList.appendChild(empty);
            return;
        }
        state.history.forEach(function (item) {
            var row = document.createElement('div');
            row.className = 'fk-history-row ' + (item.payout > 0 ? 'win' : 'loss');

            var totalHits = item.tickets.reduce(function (sum, t) { return sum + t.hits.length; }, 0);

            var left = document.createElement('span');
            left.className = 'fk-history-meta';
            left.textContent = formatRoundId(item.round) + ' | ' + item.tickets.length +
                ' ticket' + (item.tickets.length > 1 ? 's' : '') + ' | ' + totalHits + ' hit' +
                (totalHits === 1 ? '' : 's') + ' | ' +
                new Date(item.time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

            var right = document.createElement('span');
            right.className = 'fk-history-amount';
            right.textContent = (item.payout > 0 ? '+' : '-') + item.stake.toFixed(2) + ' ETB';

            row.appendChild(left);
            row.appendChild(right);
            el.historyList.appendChild(row);
        });
    }

    // ---------- overlay ----------

    // The result popup is a win celebration only. A completed round that paid nothing
    // is reported on the note line and the ticket row, so it never interrupts the board.
    function showOverlay(stake, hits, ticketCount, payout) {
        var won = payout > 0;

        if (!won) {
            closeOverlay();
            return;
        }

        el.overlayTitle.textContent = 'WIN CONFIRMED';
        el.overlayHits.textContent = hits + ' HIT' + (hits === 1 ? '' : 'S') + ' | ' +
            ticketCount + ' TICKET' + (ticketCount > 1 ? 'S' : '');
        el.overlayNums.textContent = 'ROUND ' + formatRoundId(state.round);
        el.overlayAmount.textContent = '+' + payout.toFixed(2) + ' ETB';
        el.overlayBallNum.textContent = '+' + payout.toFixed(2);
        el.overlayBall.hidden = false;
        el.overlay.classList.add('is-win');
        renderSparkles();
        el.overlay.hidden = false;

        // The result card covers the whole page, so it closes itself. Left open it
        // swallowed every click on the board and on PLACE BET for the rest of the
        // round, which is a full 30 seconds of a dead screen.
        if (state.overlayTimer) clearTimeout(state.overlayTimer);
        state.overlayTimer = setTimeout(function () {
            state.overlayTimer = null;
            closeOverlay();
        }, OVERLAY_DELAY);
    }

    function renderSparkles() {
        if (!el.overlaySparkles) return;
        var frag = document.createDocumentFragment();
        for (var i = 0; i < 14; i++) {
            var dot = document.createElement('span');
            dot.style.left = (4 + Math.random() * 92).toFixed(1) + '%';
            dot.style.top = (6 + Math.random() * 88).toFixed(1) + '%';
            dot.style.animationDelay = (Math.random() * 1.5).toFixed(2) + 's';
            dot.style.animationDuration = (1.1 + Math.random() * 1.1).toFixed(2) + 's';
            if (i % 3 === 0) {
                dot.style.background = '#ffffff';
                dot.style.boxShadow = '0 0 8px rgba(255, 255, 255, 0.9)';
            }
            frag.appendChild(dot);
        }
        el.overlaySparkles.textContent = '';
        el.overlaySparkles.appendChild(frag);
    }

    function closeOverlay() {
        if (state.overlayTimer) {
            clearTimeout(state.overlayTimer);
            state.overlayTimer = null;
        }
        if (el.overlay) el.overlay.hidden = true;
        if (el.overlay) el.overlay.classList.remove('is-win');
        if (el.overlayBall) el.overlayBall.hidden = true;
    }

    // ---------- rendering ----------

    // Puts the last draw back on the board after a reload. Without this the grid
    // came back blank while DRAW_ID still listed those 20 numbers, so the panel and
    // the board disagreed. Only the drawn numbers are marked: a booked bet is not
    // left locked on the board, not even after a refresh.
    function restoreLastDraw() {
        if (!state.draws.length) return;

        var last = state.draws[0];
        state.drawn = last.numbers.slice();
        state.round = last.round;

        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            var num = parseInt(cell.dataset.num, 10);
            cell.classList.remove('chosen', 'selected', 'hit', 'miss', 'locked');
            if (state.drawn.indexOf(num) !== -1) cell.classList.add('hit');
        });
    }

    function renderSpots() {
        el.spotRow.querySelectorAll('.fk-spot').forEach(function (btn) {
            btn.classList.toggle('active', parseInt(btn.dataset.spot, 10) === state.spot);
        });
        el.statSpot.textContent = String(state.spot);
        renderPayTable();
    }
    function renderSelection() {
        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            var num = parseInt(cell.dataset.num, 10);
            // A drawn number can still be picked for the next bet, so the result mark
            // is never a reason to skip the cell. When both apply, the CSS shows the
            // blue fill with a green ring, and neither state hides the other.
            var armed = state.armed.indexOf(num) !== -1;
            // A placed bet owns the full mark. Numbers still being chosen carry only
            // a thin outline, so an unbet board never looks like a live ticket.
            cell.classList.toggle('selected', armed);
            cell.classList.toggle('chosen', !armed && state.picked.indexOf(num) !== -1);
        });
        // "n/10" against the ceiling the SPOT row sets, not the spot being wagered.
        el.statPicked.textContent = state.picked.length + '/' + pickLimit();
        renderStake();
        renderPayTable();
        renderTickets();
    }

    function renderStake() {
        // The figures always describe the live ticket, which is the board selection
        // plus the stake field. MAX WIN follows the number of marked numbers, so it
        // is recalculated on every click rather than sitting on the spot ceiling.
        var stake = currentStake();
        var spot = effectiveSpot();
        // Nothing marked, nothing can be won, so the figure stays at zero instead of
        // promising a payout for an empty ticket.
        var maxWin = state.picked.length && gameRTPReady
            ? stake * maxMultiplierForSpot(spot, gameRTP)
            : 0;

        el.statStake.textContent = stake.toFixed(2) + ' ETB';
        el.statMaxWin.textContent = maxWin.toFixed(2) + ' ETB';
        el.playCost.textContent = stake.toFixed(2) + ' ETB';
        var pickedCount = state.picked.length;
        if (el.betBadge) {
            el.betBadge.textContent = pickedCount ? String(pickedCount) : '';
            el.betBadge.hidden = !pickedCount;
            el.betBadge.setAttribute('aria-label',
                pickedCount + ' number' + (pickedCount === 1 ? '' : 's') + ' selected');
        }
        if (el.betToggle) {
            el.betToggle.setAttribute('aria-label', pickedCount
                ? 'Open Place Bet controls, ' + pickedCount + ' number' +
                    (pickedCount === 1 ? '' : 's') + ' selected'
                : 'Open Place Bet controls and tickets');
        }
        // One marked number is enough to open a bet.
        el.playBtn.disabled = state.drawing || !state.picked.length ||
            !(stake > 0) || !gameRTPReady ||
            !state.scheduleReady || state.placingBet;

        // The live ticket row mirrors the stake field, so it follows every edit.
        renderTickets();
    }

    function renderPayTable() {
        var table = PAYTABLE[effectiveSpot()] || {};
        var hitKeys = Object.keys(table).map(Number);
        var currentHits = state.drawn.length
            ? state.drawn.filter(function (v) { return state.picked.indexOf(v) !== -1; }).length
            : -1;

        // The table on screen is the one that pays the ticket as marked.
        el.paySpotTag.textContent = 'SPOT ' + effectiveSpot();
        if (el.payRtp) {
            el.payRtp.textContent = 'RTP ' + gameRTP.toFixed(1) + '% | EDGE ' + (100 - gameRTP).toFixed(1) + '%';
        }
        el.payTable.innerHTML = '';
        hitKeys.sort(function (a, b) { return a - b; }).forEach(function (hitCount) {
            var cell = document.createElement('div');
            cell.className = 'fk-pay-cell' + (currentHits === hitCount ? ' reached' : '');
            cell.innerHTML = '<span class="fk-pay-hits">' + hitCount + ' HIT' + (hitCount > 1 ? 'S' : '') +
                '</span><span class="fk-pay-mult">' +
                getAdjustedMultiplier(effectiveSpot(), hitCount).toFixed(2) + 'x</span>';
            el.payTable.appendChild(cell);
        });
        renderStandardOddsTable();
    }

    function renderStandardOddsTable() {
        if (!el.standardOddsRows) return;
        var currentSpot = state.picked.length || state.spot;
        var rows = [];
        for (var spot = 1; spot <= MAX_SPOTS; spot++) {
            var row = document.createElement('tr');
            if (spot === currentSpot) row.className = 'is-current';
            [String(spot), spot + '/' + spot, getAdjustedMultiplier(spot, spot).toFixed(2) + 'x'].forEach(function (value) {
                var cell = document.createElement('td');
                cell.textContent = value;
                row.appendChild(cell);
            });
            rows.push(row);
        }
        el.standardOddsRows.replaceChildren.apply(el.standardOddsRows, rows);
        el.standardOddsRtp.textContent = gameRTP.toFixed(1) + '%';
        el.standardOddsCurrentSpot.textContent = String(currentSpot);
        el.standardOddsCurrentMultiplier.textContent = getAdjustedMultiplier(currentSpot, currentSpot).toFixed(2) + 'x';
    }

    function setControlsLocked(locked) {
        el.playBtn.disabled = locked;
        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            cell.classList.toggle('disabled', locked);
        });
        el.spotRow.querySelectorAll('.fk-spot').forEach(function (btn) {
            btn.disabled = locked;
        });
        el.betAmount.disabled = locked;

        // Unlocking must recompute the disabled state from scratch, otherwise the
        // play button would stay disabled after a round because it was locked.
        if (!locked) renderStake();
    }

    // ---------- events ----------

    // Named handlers for the two listeners bound outside the fragment. The router
    // reloads this script on every visit to the route while document-level
    // listeners survive, so anonymous handlers would stack up and apply the stake
    // buttons twice.
    function onBetModeClick(e) {
        var btn = e.target.closest('[data-bet]');
        // Stake controls stay live during a draw so the amount never feels dead;
        // only PLACE BET waits for the round to finish.
        if (!btn) return;
        var current = parseFloat(el.betAmount.value) || 0;
        var mode = btn.dataset.bet;
        if (mode === 'half') current = Math.floor(current / 2);
        else if (mode === 'double') current = current * 2;
        else if (mode === 'max') current = Math.floor(getBalance());
        if (current < 1) current = 1;
        el.betAmount.value = String(current);
        renderStake();
    }

    // ---------- fullscreen ----------

    function fullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement;
    }

    // The games menu asks for full screen on the click that opens this game, because a
    // browser accepts that request only while the click is still being handled. The
    // page is not in the document at that point, so the grant lands on the body rather
    // than on this element, and :fullscreen never matches .fk-page. The grant is
    // therefore mirrored onto a class, which the stylesheet carries the same layout
    // under, and onto the body, which is what collapses the shell around the game.
    // The class is redundant when full screen was granted on the page itself, and the
    // body class is only read while the body is the fullscreen element, so the two
    // ways in cannot fight each other.
    function syncFullscreenLayout() {
        if (!el.page) return;
        var on = !!fullscreenElement();
        el.page.classList.toggle('fk-fs', on);
        // Only the body's own grant has the shell sitting inside the fullscreen
        // element; when the page element is fullscreen the shell is already gone.
        document.body.classList.toggle('site-fs', on && fullscreenElement() !== el.page);
    }

    function syncFullscreenButton() {
        var on = !!fullscreenElement();
        el.fullscreenBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
        el.fullscreenBtn.title = on ? 'Exit fullscreen' : 'Fullscreen game';
        el.fullscreenBtn.innerHTML = on ? '&#10005;' : '&#9974;';
    }

    function toggleFullscreen() {
        if (fullscreenElement()) {
            if (document.exitFullscreen) document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
            return;
        }
        var target = el.page;
        var request = target.requestFullscreen || target.webkitRequestFullscreen;
        if (!request) {
            setNote('Fullscreen is not available in this browser.', 'warn');
            return;
        }
        var result = request.call(target);
        // Older WebKit returns undefined, newer browsers return a promise that can
        // reject when the gesture is not trusted, so both are swallowed here and the
        // button simply stays in its normal state.
        if (result && typeof result.catch === 'function') {
            result.catch(function () {
                setNote('Fullscreen was blocked by the browser.', 'warn');
            });
        }
    }

    // PLACE BET becomes a fixed bottom bar on a phone, so the page has to reserve
    // exactly its height or the bar covers whatever sits at the bottom. The bar is
    // built from an input, quick stake buttons and the play button, so its height
    // depends on the text size and the breakpoint: it is measured and published as
    // --fk-betbar-h instead of being guessed in CSS.
    function syncBetBarHeight() {
        if (!el.betPanel || !el.page) return;
        var fixed = getComputedStyle(el.betPanel).position === 'fixed';
        var h = fixed ? Math.ceil(el.betPanel.getBoundingClientRect().height) : 0;
        var next = h + 'px';
        // Guarded so the ResizeObserver callback cannot loop on its own write.
        if (el.page.style.getPropertyValue('--fk-betbar-h') !== next) {
            el.page.style.setProperty('--fk-betbar-h', next);
        }
    }

    // In fullscreen the 1-80 matrix has to keep its proportions: ten square columns by
    // eight square rows (80 numbers), with the SPOT row exactly as wide as the board.
    // The correct cell size depends on how much height is left after the header, the
    // status strip and the pinned bar, and on which of the panel's width or height
    // binds first, so it is measured and published as --fk-fs-cell, not fixed in CSS.
    var FS_COLS = 10;
    var FS_ROWS = 8;

    function syncFullscreenBoard() {
        if (!el.page || !el.boardPanel) return;
        if (!fullscreenElement()) {
            el.page.style.removeProperty('--fk-fs-cell');
            return;
        }
        var gap = parseFloat(getComputedStyle(el.board).getPropertyValue('gap')) || 5;
        var panel = el.boardPanel.getBoundingClientRect();
        var pcs = getComputedStyle(el.boardPanel);
        var panelPad = (parseFloat(pcs.paddingTop) || 0) + (parseFloat(pcs.paddingBottom) || 0);
        var head = el.boardPanel.querySelector('.fk-panel-head');
        var headH = head ? head.getBoundingClientRect().height : 0;
        var spotH = el.spotRow.getBoundingClientRect().height;

        // What the board gets once the title bar, the SPOT row and the panel padding
        // have taken their share, against what the column width allows.
        var byHeight = (panel.height - panelPad - headH - spotH - gap - (FS_ROWS - 1) * gap) / FS_ROWS;
        var byWidth = (panel.width - (FS_COLS - 1) * gap) / FS_COLS;
        var cell = Math.floor(Math.min(byHeight, byWidth));
        if (!isFinite(cell) || cell < 8) return;

        var next = cell + 'px';
        if (el.page.style.getPropertyValue('--fk-fs-cell') !== next) {
            el.page.style.setProperty('--fk-fs-cell', next);
        }
    }

    // Entering and leaving fullscreen changes the layout completely, including the
    // height of the pinned bet bar and the size of the matrix, and neither fires a
    // resize event.
    function onFullscreenToggled() {
        // The layout class has to be in place before the board is measured, because
        // the cell size is read off the panel that the class resizes.
        syncFullscreenLayout();
        syncFullscreenButton();
        syncBetBarHeight();
        syncFullscreenBoard();
    }

    function bindEvents() {
        function closeDrawers(returnFocus) {
            [el.drawDrawer, el.betDrawer].forEach(function (drawer) {
                if (!drawer) return;
                drawer.classList.remove('is-open');
                drawer.setAttribute('aria-hidden', window.matchMedia('(max-width: 768px)').matches ? 'true' : 'false');
            });
            [el.drawToggle, el.betToggle].forEach(function (button) {
                if (button) button.setAttribute('aria-expanded', 'false');
            });
            if (el.drawerBackdrop) el.drawerBackdrop.hidden = true;
            document.body.classList.remove('fk-drawer-open');
            if (returnFocus && returnFocus.focus) returnFocus.focus();
        }

        function openDrawer(drawer, button) {
            if (!drawer || !button) return;
            closeDrawers();
            drawer.classList.add('is-open');
            drawer.setAttribute('aria-hidden', 'false');
            button.setAttribute('aria-expanded', 'true');
            if (el.drawerBackdrop) el.drawerBackdrop.hidden = false;
            document.body.classList.add('fk-drawer-open');
            var closeButton = drawer.querySelector('[data-drawer-close]');
            if (closeButton) closeButton.focus();
        }

        if (el.drawToggle) {
            el.drawToggle.addEventListener('click', function () {
                if (el.drawDrawer.classList.contains('is-open')) closeDrawers(el.drawToggle);
                else openDrawer(el.drawDrawer, el.drawToggle);
            });
        }
        if (el.betToggle) {
            el.betToggle.addEventListener('click', function () {
                if (el.betDrawer.classList.contains('is-open')) closeDrawers(el.betToggle);
                else openDrawer(el.betDrawer, el.betToggle);
            });
        }
        if (el.drawerBackdrop) el.drawerBackdrop.addEventListener('click', function () {
            closeDrawers();
        });
        el.page.addEventListener('click', function (event) {
            if (event.target.closest('[data-drawer-close]')) closeDrawers();
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && (el.drawDrawer.classList.contains('is-open') ||
                el.betDrawer.classList.contains('is-open'))) {
                closeDrawers();
            }
        });
        window.addEventListener('resize', function () {
            if (!window.matchMedia('(max-width: 768px)').matches) {
                closeDrawers();
            } else {
                [el.drawDrawer, el.betDrawer].forEach(function (drawer) {
                    if (drawer && !drawer.classList.contains('is-open')) {
                        drawer.setAttribute('aria-hidden', 'true');
                    }
                });
            }
        });
        [el.drawDrawer, el.betDrawer].forEach(function (drawer) {
            if (drawer) drawer.setAttribute('aria-hidden',
                window.matchMedia('(max-width: 768px)').matches ? 'true' : 'false');
        });

        if (el.soundToggle) {
            el.soundToggle.addEventListener('click', function () {
                state.soundEnabled = !state.soundEnabled;
                el.soundToggle.classList.toggle('muted', !state.soundEnabled);
                el.soundToggle.setAttribute('aria-pressed', String(state.soundEnabled));
                el.soundToggle.setAttribute('aria-label', state.soundEnabled ? 'Mute sound' : 'Enable sound');
                if (state.soundEnabled) unlockDrawAudio();
            });
        }
        el.page.addEventListener('pointerdown', unlockDrawAudio, { passive: true });
        el.board.addEventListener('click', function (e) {
            var cell = e.target.closest('.fk-num');
            if (!cell) return;
            toggleNumber(parseInt(cell.dataset.num, 10));
        });

        el.spotRow.addEventListener('click', function (e) {
            var btn = e.target.closest('.fk-spot');
            if (!btn) return;
            setSpot(btn.dataset.spot);
        });

        $('fkQuickClear').addEventListener('click', clearSelection);
        $('fkQuickPick').addEventListener('click', quickPick);
        el.playBtn.addEventListener('click', placeBet);

        // The insufficient balance dialog. The backdrop and both buttons close it, and
        // Escape does too, because a dialog the player cannot dismiss with the
        // keyboard is a dialog they are stuck in.
        if (el.closeBalanceBtn) el.closeBalanceBtn.addEventListener('click', hideInsufficientBalance);
        if (el.balanceBackdrop) el.balanceBackdrop.addEventListener('click', hideInsufficientBalance);
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape' || !el.balanceModal || el.balanceModal.hidden) return;
            hideInsufficientBalance();
        });
        if (el.balanceFundBtn) {
            el.balanceFundBtn.addEventListener('click', function () {
                // The deposit modal is a fixed child of the body, so it is still
                // inside the fullscreen element and stays reachable from here.
                if (typeof window.openDepositModal === 'function') {
                    hideInsufficientBalance();
                    window.openDepositModal();
                } else {
                    // No shell to open it, so the route is the way to add funds.
                    if (window.router) window.router.navigate('/fund', true);
                    else window.location.hash = '/fund';
                }
            });
        }

        // Fullscreen runs on the game panel rather than the whole document, so the
        // site shell, its topbar and its bottom nav drop out and the board gets the
        // entire screen. requestFullscreen is rejected in some embedded browsers, and
        // Escape leaves fullscreen without the button ever being pressed, so both
        // paths resync the icon through syncFullscreenButton.
        el.fullscreenBtn.addEventListener('click', toggleFullscreen);
        document.addEventListener('fullscreenchange', onFullscreenToggled);
        document.addEventListener('webkitfullscreenchange', onFullscreenToggled);
        // A grant made from the games menu lands on the body while this page is still
        // being fetched and parsed, so it arrives before these listeners exist and the
        // page has to pick up the state that is already true rather than wait for the
        // change that has already happened.
        onFullscreenToggled();

        el.drawPrev.addEventListener('click', function () { changeDrawPage(-1); });
        el.drawNext.addEventListener('click', function () { changeDrawPage(1); });

        el.betAmount.addEventListener('input', renderStake);
        el.betAmount.addEventListener('blur', function () {
            var value = parseFloat(el.betAmount.value) || 0;
            if (value < 1) {
                value = 1;
                el.betAmount.value = '1';
            }
            renderStake();
        });

        el.presets.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-preset]');
            if (!btn) return;
            el.betAmount.value = btn.dataset.preset;
            renderStake();
        });

        document.removeEventListener('click', onBetModeClick);
        document.addEventListener('click', onBetModeClick);

        $('fkHistoryToggle').addEventListener('click', function () {
            el.history.hidden = !el.history.hidden;
        });
        $('fkHistoryClose').addEventListener('click', function () {
            el.history.hidden = true;
        });
        $('fkOverlayClose').addEventListener('click', closeOverlay);
        window.removeEventListener('walletUpdated', renderStake);
        window.addEventListener('walletUpdated', renderStake);

        window.removeEventListener('resize', onFullscreenToggled);
        window.addEventListener('resize', onFullscreenToggled);
        if (window.ResizeObserver) {
            var barObserver = new ResizeObserver(onFullscreenToggled);
            barObserver.observe(el.betPanel);
        }
        syncBetBarHeight();
    }

    // ---------- init ----------

    // Builds the DOM once; state restoration runs on top of the same markup on
    // every subsequent visit so a reload or account switch never rebuilds the page.
    var fkBooted = false;

    function buildUI() {
        if (fkBooted) return;
        fkBooted = true;
        buildBoard();
        buildSpotRow();
        buildPresets();
        bindEvents();
    }

    function newRound() {
        state.spot = DEFAULT_SPOT;
        state.picked = [];
        state.drawn = [];
        state.drawing = false;
        state.drawInProgress = false;
        state.scheduleReady = false;
        state.nextDrawAt = null;
        state.round = 0;
        state.tickets = [];
        state.pending = [];
        state.drawHitCount = 0;
        state.lastDrawHitCount = null;
        state.armed = [];
        state.countdown = DRAW_INTERVAL;
        state.drawInterval = DRAW_INTERVAL;
        state.serverDrawRound = null;
        state.draws = [];
        state.drawPage = 0;
        state.history = [];
        state.serverDraw = null;

        el.balls.innerHTML = '';
        el.board.querySelectorAll('.fk-num').forEach(function (cell) {
            cell.classList.remove('hit', 'miss', 'locked', 'chosen', 'selected');
        });
        renderRoundId();
        renderSelection();
        renderStake();
        renderTickets();
        renderDraws();
        renderCountdown();
        setNote('');
    }

    function applyState(data) {
        state.spot = data.spot || DEFAULT_SPOT;
        state.picked = data.picked || [];
        state.drawn = data.drawn || [];
        state.round = data.round || 0;
        state.tickets = data.tickets || [];
        state.drawHitCount = 0;
        state.lastDrawHitCount = state.tickets.length
            ? state.tickets.reduce(function (count, ticket) {
                return count + (Array.isArray(ticket.hits) ? ticket.hits.length : 0);
            }, 0)
            : null;
        state.pending = (data.pending || []).map(function (e) {
            return { spot: e.spot, picks: e.picks, stake: e.stake, rtp: e.rtp, betId: e.betId };
        });
        state.armed = data.armed || [];
        state.countdown = typeof data.countdown === 'number' ? data.countdown : DRAW_INTERVAL;
        state.drawInterval = Number(data.drawInterval) || DRAW_INTERVAL;
        state.serverDrawRound = Number.isInteger(data.serverDrawRound) ? data.serverDrawRound : null;
        state.drawInProgress = data.drawInProgress === true;
        state.draws = data.draws || [];
        state.drawPage = data.drawPage || 0;
        state.history = data.history || [];
        state.serverDraw = data.serverDraw || null;

        restoreLastDraw();
        renderRoundId();
        renderSelection();
        renderStake();
        renderTickets();
        renderDraws();
        renderCountdown();
    }

    function getState() {
        return {
            spot: state.spot,
            picked: state.picked,
            drawn: state.drawn,
            round: state.round,
            tickets: state.tickets,
            pending: state.pending.map(function (e) {
                return { spot: e.spot, picks: e.picks, stake: e.stake, rtp: e.rtp, betId: e.betId };
            }),
            armed: state.armed,
            countdown: state.countdown,
            drawInterval: state.drawInterval,
            serverDrawRound: state.serverDrawRound,
            drawInProgress: state.drawInProgress,
            draws: state.draws,
            drawPage: state.drawPage,
            history: state.history,
            serverDraw: state.serverDraw
        };
    }

    function resetLocal() {
        stopTimer();
        if (state.ticketTimer) { clearTimeout(state.ticketTimer); state.ticketTimer = null; }
        if (state.overlayTimer) { clearTimeout(state.overlayTimer); state.overlayTimer = null; }
        if (state.retryTimer) { clearTimeout(state.retryTimer); state.retryTimer = null; }
    }

    // Load only the schedule before the round starts; the result remains private
    // until the scheduled draw request, then the shared balls are revealed slowly.
    function onReady() {
        stopTimer();
        state.scheduleReady = false;
        state.nextDrawAt = null;
        renderCountdown();
        renderStake();
        if (state.retryTimer) { clearTimeout(state.retryTimer); state.retryTimer = null; }
        if (!document.getElementById('page-red-keno')) return;
        if (!getUser()) {
            state.serverDraw = null;
            state.countdown = DRAW_INTERVAL;
            state.drawInterval = DRAW_INTERVAL;
            state.nextDrawAt = Date.now() + DRAW_INTERVAL * 1000;
            state.scheduleReady = true;
            renderStake();
            startTimer();
            return;
        }

        fetch('/api/red-keno/schedule', { cache: 'no-store' })
            .then(function (r) {
                if (!r.ok) throw new Error('schedule request failed (' + r.status + ')');
                return r.json();
            })
            .then(function (schedule) {
                if (!schedule || !schedule.success ||
                    !Number.isInteger(schedule.round) ||
                    !Number.isInteger(schedule.nextRound) ||
                    schedule.nextRound !== schedule.round + 1 ||
                    !Number.isFinite(Number(schedule.startedAt)) ||
                    !Number.isFinite(Number(schedule.serverNow)) ||
                    !Number.isFinite(Number(schedule.countdown)) ||
                    Number(schedule.countdown) < 0 ||
                    !Number.isFinite(Number(schedule.interval)) ||
                    Number(schedule.interval) < 31 || Number(schedule.interval) > 3600) {
                    throw new Error('schedule response is invalid');
                }
                state.round = schedule.round;
                state.drawInterval = Number(schedule.interval);
                state.serverDraw = null;
                var resumeCurrentDraw = state.pending.length > 0 &&
                    Number.isInteger(state.serverDrawRound) &&
                    state.serverDrawRound === schedule.round;
                state.serverDrawRound = resumeCurrentDraw ? schedule.round : schedule.nextRound;
                state.drawInProgress = resumeCurrentDraw;
                state.countdown = resumeCurrentDraw
                    ? 1
                    : Math.max(1, Number(schedule.countdown) || 1);
                state.nextDrawAt = Date.now() + state.countdown * 1000;
                state.scheduleReady = true;
                renderStake();
                startTimer();
            })
            .catch(function (error) {
                if (!document.getElementById('page-red-keno')) return;
                state.serverDraw = null;
                console.error('Could not prepare the next Red Keno draw:', error);
                setNote('Could not load the next draw. Retrying shortly.', 'error');
                state.retryTimer = setTimeout(function () {
                    state.retryTimer = null;
                    onReady();
                });
            });
    }

    function init() {
        var root = document.getElementById('page-red-keno');
        if (!root) return;

        if (root.dataset.fkReady === '1') return;
        root.dataset.fkReady = '1';

        var roots = document.querySelectorAll('#page-red-keno');
        for (var i = 1; i < roots.length; i++) roots[i].remove();

        cacheElements();
        buildUI();
        syncWalletBalance().then(function (balanceResult) {
            if (!balanceResult || !balanceResult.success) {
                console.error('Could not load Red Keno wallet balance:', balanceResult && balanceResult.message);
            }
        }).catch(function (error) {
            console.error('Could not load Red Keno wallet balance:', error);
        });
        loadHistory();
        loadDraws();
        gameRTPSettingsPromise = loadGameRTPSettings();

        GameSession.boot({
            game: 'red-keno',
            apiBase: '/api/red-keno/state',
            getState: getState,
            applyState: applyState,
            newRound: newRound,
            resetLocal: resetLocal,
            onReady: onReady
        });

        if (!isLoggedIn()) setNote('Log in to play.', 'warn');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();