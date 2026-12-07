// Spin Win VR - client for the European roulette spin wheel.
    //
    // The wheel, the pocket it lands on and every payout are decided by the server
    // (see api/spinwin-vr-api.js). This file only renders what the server commits
    // to and animates the spin; the number is locked to the seeds returned at bet
    // time, so the client cannot influence the outcome.
    (function () {
        'use strict';

        var API = '/api/spinwin-vr';
        var SOUND_KEY = 'sv_sound';
        var STAKE_KEY = 'sv_stake';
        var CLIENT_SEED_KEY = 'sv_client_seed';
        var SLIP_STATE_KEY = 'sv_slip_state';

    // The server owns the shared 25-second cycle; only booked rounds wager.
    var SPIN_INTERVAL = 25;
    // Rows shown per page in the DRAW_ID list.
    var DRAW_PAGE_SIZE = 5;

    // Zero stays separate; the six colored sectors cover 1-36 in order.
    var WHEEL_ORDER = [0].concat(Array.from({ length: 36 }, function (_, index) { return index + 1; }));
    var RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];

    var BLOCK_NAMES = ['Blue', 'Pink', 'Purple', 'Amber', 'Orange', 'Rose'];
    var BLOCK_POCKETS = [
        [1, 2, 3, 4, 5, 6],
        [7, 8, 9, 10, 11, 12],
        [13, 14, 15, 16, 17, 18],
        [19, 20, 21, 22, 23, 24],
        [25, 26, 27, 28, 29, 30],
        [31, 32, 33, 34, 35, 36]
    ];
    var MARKER_COLORS = [
        '#38bdf8', // blue
        '#f472b6', // pink
        '#a78bfa', // purple
        '#fbbf24', // amber
        '#fb923c', // orange
        '#fb7185'  // rose
    ];
    var BLOCK_KEYS = ['block0', 'block1', 'block2', 'block3', 'block4', 'block5'];

    // Custom sector colors are independent of roulette's standard red/black.
    function blockOfPocket(i) {
        var number = WHEEL_ORDER[i];
        for (var block = 0; block < BLOCK_POCKETS.length; block++) {
            if (BLOCK_POCKETS[block].indexOf(number) !== -1) return block;
        }
        return -1;
    }

    function isMarker(i) {
        return blockOfPocket(i) >= 0;
    }

    function markerColorFor(i) {
        var block = blockOfPocket(i);
        if (block < 0) return '#ffffff';
        return MARKER_COLORS[block % MARKER_COLORS.length];
    }

    function blockPockets(block) {
        return BLOCK_POCKETS[block] ? BLOCK_POCKETS[block].slice() : [];
    }

    function sectorColorOf(number) {
        if (number === 0) return 'green';
        for (var block = 0; block < BLOCK_POCKETS.length; block++) {
            if (BLOCK_POCKETS[block].indexOf(number) !== -1) {
                return BLOCK_NAMES[block].toLowerCase();
            }
        }
        return colorOf(number);
    }

    function colorOf(n) {
        if (n === 0) return 'green';
        return RED.indexOf(n) !== -1 ? 'red' : 'black';
    }

    // ---------- sound (Web Audio, synthesised) ----------

    var audioCtx = null;
    var lastCountdownSoundSecond = null;

    function soundOn() {
        try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch (e) { return true; }
    }

    function setSoundOn(on) {
        try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (e) { /* private mode */ }
        state.sound = !!on;
        if (el.soundBtn) el.soundBtn.textContent = on ? '🔊' : '🔇';
    }

    function ensureAudio() {
        if (!soundOn()) return null;
        var Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        if (!audioCtx) {
            try { audioCtx = new Ctor(); } catch (e) { return null; }
        }
        if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume();
        return audioCtx;
    }

    function playTone(freq, offset, duration, type, peak) {
        var ctx = ensureAudio();
        if (!ctx) return;
        var at = ctx.currentTime + offset;
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, at);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(at);
        osc.stop(at + duration + 0.02);
    }

    function playSpinSound() {
        // A short rising whoosh as the wheel spins up.
        var notes = [110, 147, 175, 220, 262, 330, 392];
        for (var i = 0; i < notes.length; i++) {
            playTone(notes[i], i * 0.1, 0.18, 'sine', 0.12);
        }
    }

    function playLandSound(winningNumber) {
        var ctx = ensureAudio();
        if (!ctx) return;
        // A click tick for every segment that passed, ending on a chime whose
        // pitch follows the winning number.
        var ticks = WHEEL_ORDER.length;
        for (var i = 0; i < ticks; i++) {
            playTone(180, i * 0.02, 0.04, 'square', 0.05);
        }
        var base = 300 + (winningNumber * 13);
        playTone(base, ticks * 0.02, 0.4, 'triangle', 0.18);
        playTone(base * 1.5, ticks * 0.02 + 0.15, 0.35, 'sine', 0.12);
    }

    function playWinSound() {
        var notes = [523.25, 659.25, 783.99, 1046.5];
        for (var i = 0; i < notes.length; i++) {
            playTone(notes[i], i * 0.085, 0.3, 'triangle', 0.15);
        }
    }

    function playCountdownSound(second) {
        playTone(second === 1 ? 1046 : 784, 0, 0.07, 'sine', 0.08);
    }

    // ---------- state / dom ----------

    var state = {
        config: null,
        roundId: null,
        lastSettledRoundId: null,
        stake: 5,
        betType: 'red',
        betValue: null,
        clientSeed: '',
        serverSeedHash: '',
        serverSeed: '',
        balance: 0,
        busy: false,
        spinning: false,
        sound: true,
        history: [],
        wheelRotation: 0,
        // Bets armed for the next spin. One spin settles the whole queue.
        pending: [],
        // Bets the last spin scored, shown until the next queue is armed.
        scored: [],
        countdown: SPIN_INTERVAL,
        timerId: null,
        timerEndTime: null, // Timestamp when current countdown ends
        drawPage: 0,
        balancePrimed: false,
        // Bet slip state
        slipTab: 'ticket', // 'ticket', 'drawid', 'paytable', 'won', 'lost'
        settledBets: [], // History of settled bets from server for WON/LOST tabs
        slipOpen: false
    };

    var el = {};

    function $(id) {
        return document.getElementById(id);
    }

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

    function slipStateStorageKey() {
        var user = getUser();
        return SLIP_STATE_KEY + ':' + (user ? user.id : 'guest');
    }

    function isValidBetType(betType) {
        return betType === 'straight' ||
            OUTSIDE_BETS.some(function (bet) { return bet[0] === betType; }) ||
            BLOCK_KEYS.indexOf(betType) !== -1;
    }

    function loadSlipState() {
        try {
            var raw = localStorage.getItem(slipStateStorageKey());
            if (!raw) return null;
            var saved = JSON.parse(raw);
            if (!saved || saved.version !== 1) return null;

            var selected = saved.selected || {};
            var betType = isValidBetType(selected.betType) ? selected.betType : 'red';
            var betValue = null;
            if (betType === 'straight') {
                if (Number.isInteger(selected.betValue) && selected.betValue >= 0 && selected.betValue <= 36) {
                    betValue = selected.betValue;
                } else {
                    betType = 'red';
                }
            }

            var pending = [];
            if (Array.isArray(saved.pending)) {
                saved.pending.forEach(function (bet) {
                    if (!bet || !isValidBetType(bet.betType)) return;
                    var stake = Number(bet.stake);
                    if (!Number.isFinite(stake) || stake <= 0) return;
                    var value = null;
                    if (bet.betType === 'straight') {
                        if (!Number.isInteger(bet.betValue) || bet.betValue < 0 || bet.betValue > 36) return;
                        value = bet.betValue;
                    }
                    pending.push({
                        betType: bet.betType,
                        betValue: value,
                        stake: clampStake(stake)
                    });
                });
            }

            var savedStake = Number(saved.stake);
            return {
                betType: betType,
                betValue: betValue,
                stake: Number.isFinite(savedStake) && savedStake > 0 ? clampStake(savedStake) : 5,
                pending: pending
            };
        } catch (error) {
            console.warn('Could not restore the Spin Win betslip:', error);
            return null;
        }
    }

    function saveSlipState(pendingOverride) {
        try {
            var pending = arguments.length ? pendingOverride : state.pending;
            localStorage.setItem(slipStateStorageKey(), JSON.stringify({
                version: 1,
                selected: { betType: state.betType, betValue: state.betValue },
                stake: state.stake,
                pending: pending
            }));
        } catch (error) {
            console.warn('Could not save the Spin Win betslip:', error);
        }
    }

    function isLoggedIn() {
        return sessionStorage.getItem('isLoggedIn') === 'true' || localStorage.getItem('isLoggedIn') === 'true';
    }

    function showBalance(value) {
        if (typeof value !== 'number' || !isFinite(value)) return;
        var previous = state.balance;
        state.balance = value;
        var user = getUser();
        if (user) {
            user.balance = value;
            try { sessionStorage.setItem('currentUser', JSON.stringify(user)); } catch (e) {}
        }
        if (window.universalWallet && typeof window.universalWallet.setBalance === 'function') {
            window.universalWallet.setBalance(value);
        }
        animateWallet(previous, value);
        window.dispatchEvent(new Event('walletUpdated'));
    }

    // Rolls the header balance from its old value to the new one, and flashes the
    // indicator so a stake leaving the wallet or a win landing in it is visible.
    function animateWallet(from, to) {
        if (el.balanceEl) {
            el.balanceEl.textContent = fmt(to) + ' ETB';
            // The first balance of the session is just a load, so it does not flash.
            if (state.balancePrimed) {
                el.balanceEl.classList.toggle('sv-wallet-up', to > from);
                el.balanceEl.classList.toggle('sv-wallet-down', to < from);
            }
        }
        state.balancePrimed = true;
        var fill = $('svWalletFill');
        if (!fill) return;
        var share = walletShare(to);
        fill.style.width = (share * 100).toFixed(1) + '%';
        if (from === to || !isFinite(from) || from <= 0) return;
        // Fast Keno's indicator empties as the balance is spent, so the bar tracks
        // the balance falling back to the top-up level rather than a fixed scale.
        var fromShare = walletShare(from);
        var start = performance.now();
        var duration = 420;
        function tick(now) {
            var t = Math.min(1, (now - start) / duration);
            var eased = 1 - Math.pow(1 - t, 3);
            fill.style.width = ((fromShare + (share - fromShare) * eased) * 100).toFixed(1) + '%';
            if (t < 1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
    }

    // Scales the bar against the table maximum, so a full bar means "enough to
    // cover the biggest single stake the table accepts".
    function walletShare(balance) {
        var cap = (state.config && state.config.maxBet) || 5000;
        if (!cap || cap <= 0) return 0;
        return Math.max(0, Math.min(1, balance / cap));
    }

    function showInsufficient(required, balance) {
        setNote('Not enough balance: this queue needs ' + fmt(required) + ' ETB and you have ' +
            fmt(balance == null ? state.balance : balance) + ' ETB.', 'bad');
    }

    function fmt(value) {
        return (Math.round((Number(value) || 0) * 100) / 100).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    function api(path, options) {
        return fetch(API + path, options).then(function (response) {
            return response.text().then(function (text) {
                try {
                    return JSON.parse(text);
                } catch (e) {
                    return { success: false, message: 'Unexpected reply from the server (HTTP ' + response.status + ')' };
                }
            });
        });
    }

    function post(path, payload) {
        return api(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
    }

    function setNote(text, kind) {
        if (!el.note) return;
        el.note.textContent = text || '';
        el.note.className = 'sv-note' + (kind ? ' ' + kind : '');
    }

    function setBusy(busy) {
        state.busy = busy;
        if (el.spinBtn) {
            el.spinBtn.disabled = busy;
            el.spinBtn.textContent = busy ? 'SPINNING...' : 'SPIN';
        }
        if (el.betInput) el.betInput.disabled = busy;
        renderTickets();
        if (el.betBoard) el.betBoard.style.opacity = busy ? '0.55' : '1';
        if (el.blockBoard) el.blockBoard.style.opacity = busy ? '0.55' : '1';
    }

    function cacheElements() {
        el.wheelCanvas = $('svWheel');
        el.wheelWrap = $('svWheelWrap');
        el.spinBtn = $('svSpinBtn');
        el.betInput = $('svBetInput');
        el.betPresets = $('svBetPresets');
        el.spinCost = $('svSpinCost');
        el.betBoard = $('svBetBoard');
        el.blockBoard = $('svBlockBoard');
        el.note = $('svNote');
        el.balanceEl = document.querySelector('[data-wallet-display]');
        el.roundIdEl = $('svRoundId');
        el.fair = $('svFair');
        el.historyList = $('svHistoryList');
        el.soundBtn = $('svSoundBtn');
        el.numberGrid = $('svNumberGrid');

        // Fast Keno panels (now in bet slip)
        el.ticketList = $('svTicketList');
        el.ticketCount = $('svTicketCount');
        el.ticketTotal = $('svTicketTotal');
        el.armBtn = $('svArmBtn');
        el.clearTicketBtn = $('svClearTicketBtn');
        el.drawCurrentId = $('svDrawCurrentId');
        el.drawCurrentNums = $('svDrawCurrentNums');
        el.drawList = $('svDrawList');
        el.drawPrev = $('svDrawPrev');
        el.drawNext = $('svDrawNext');
        el.drawPage = $('svDrawPage');
        el.payTable = $('svPayTable');
        el.payTag = $('svPayTag');
        el.countdownEl = $('svCountdown');
        el.clockPotential = $('svClockPotential');
        el.clock = $('svClock');
        el.clockFill = $('svClockFill');
        el.wheelRoundNote = $('svWheelRoundNote');
        el.historyToggle = $('svHistoryToggle');
        el.historyDrawer = $('svHistoryDrawer');
        el.historyDrawerList = $('svHistoryDrawerList');
        el.historyClose = $('svHistoryClose');
        el.historyBackdrop = $('svHistoryBackdrop');

// Bet slip popup
        el.slipCircle = $('svSlipCircle');
        el.slipCircleBadge = $('svCircleBadge');
        el.slipOverlay = $('svBetOverlay');
        el.slipTabs = $('svSlipTabs');
        el.slipPopList = $('svSlipPopList');
        el.slipCount = $('svSlipCount');
        el.slipStake = $('svOverlayStake');
        el.slipTotal = $('svOverlayTotal');
        el.slipPotential = $('svOverlayPotential');
        el.slipConfirm = $('svOverlayConfirm');
        el.slipCancel = $('svOverlayCancel');
        el.slipClear = $('svPopClear');
        el.slipPresets = $('svPopPresets');
        el.winCelebration = $('svWinCelebration');
    }

    // ---------- wheel rendering ----------

    function drawWheel() {
        var canvas = el.wheelCanvas;
        if (!canvas) return;
        var ctx = canvas.getContext('2d');
        var dpr = window.devicePixelRatio || 1;
        var size = Math.min(canvas.offsetWidth, canvas.offsetHeight);
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        ctx.scale(dpr, dpr);

        var cx = size / 2;
        var cy = size / 2;
        var R = cx - 4;          // outer radius
        var r = cx * 0.18;       // center hub radius
        var seg = (2 * Math.PI) / WHEEL_ORDER.length;
        var paletteAccent = getComputedStyle(canvas.closest('.sv-page')).getPropertyValue('--sv-accent').trim() || '#00ff66';

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Drop shadow under the whole wheel.
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = 12;

        for (var i = 0; i < WHEEL_ORDER.length; i++) {
            var number = WHEEL_ORDER[i];
            var col = colorOf(number);
            var isZero = number === 0;
            // Start half a segment past the top marker so the pointer sits on the centre
            // of pocket 0, not on the seam beside it. Segments advance with
            // increasing index, which on a y-down canvas is clockwise, so the rim
            // reads clockwise from 0 and the run ... 35, 3, 26 comes immediately
            // before 0.
            var start = -Math.PI / 2 - seg / 2 + i * seg;
            var end = start + seg;

            // Wedge.
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.arc(cx, cy, R, start, end, false);
            ctx.closePath();
            ctx.fillStyle = isZero ? '#198754' : (col === 'red' ? '#cf222e' : '#242424');
            ctx.fill();

            // Rim stroke so green/red/black pockets read clearly.
            ctx.strokeStyle = '#0d1117';
            ctx.lineWidth = 1.5;
            ctx.stroke();

            var midAngle = start + seg / 2;
            var marker = isMarker(i);
            var markerCol = markerColorFor(i);

            // Coloured rim band for the pockets of each colour block.
            if (marker) {
                ctx.beginPath();
                ctx.arc(cx, cy, R - 2, start, end, false);
                ctx.strokeStyle = markerCol;
                ctx.lineWidth = Math.max(4, R * 0.07);
                ctx.stroke();
            }

            // Number label, rotated to sit upright in its slice.
            ctx.save();
            ctx.translate(cx, cy);
            // Flip the label on the left half so no number renders upside down.
            var flipped = Math.cos(midAngle) < 0;
            ctx.rotate(flipped ? midAngle + Math.PI : midAngle);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold ' + Math.max(9, R * 0.11) + 'px "Poppins", Arial, sans-serif';
            ctx.fillStyle = marker ? markerCol : '#ffffff';
            if (marker) {
                ctx.shadowColor = markerCol;
                ctx.shadowBlur = 6;
            }
            ctx.fillText(number, flipped ? -R * 0.72 : R * 0.72, 0);
            ctx.restore();

            // Selected pocket or block gets a bright halo so the current bet is obvious.
            var selected = false;
            if (state.betType === 'straight' && state.betValue === number) {
                selected = true;
            } else if (state.betType && state.betType.indexOf('block') === 0) {
                selected = blockOfPocket(i) === parseInt(state.betType.replace('block', ''), 10);
            }
            if (selected) {
                // Highlight in the pocket's own block colour, falling back to the
                // accent for 0, which sits in no block.
                var haloCol = marker ? markerCol : paletteAccent;
                ctx.save();
                ctx.shadowColor = haloCol;
                ctx.shadowBlur = 14;
                ctx.beginPath();
                ctx.moveTo(cx, cy);
                ctx.arc(cx, cy, R, start, end, false);
                ctx.closePath();
                ctx.strokeStyle = haloCol;
                ctx.lineWidth = Math.max(3, R * 0.05);
                ctx.stroke();
                ctx.restore();
            }
        }

        // Center hub.
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#0d1117';
        ctx.fill();
        ctx.strokeStyle = '#57606a';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Brand mark in the hub.
        ctx.fillStyle = paletteAccent;
        ctx.font = 'bold ' + Math.max(11, R * 0.14) + 'px "Poppins", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('SPIN', cx, cy - 1);

        ctx.restore();
    }

    // ---------- wheel hit testing ----------

    // Maps a click on the canvas back to a pocket index. The canvas is CSS
    // rotated while spinning, so the click angle has the current rotation
    // removed before the pocket is resolved.
    function pocketAtPointer(event) {
        var canvas = el.wheelCanvas;
        if (!canvas) return -1;
        var rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return -1;

        var size = Math.min(canvas.offsetWidth, canvas.offsetHeight);
        var scale = size / rect.width;
        var px = (event.clientX - rect.left) * scale;
        var py = (event.clientY - rect.top) * scale;

        var cx = size / 2;
        var cy = size / 2;
        var R = cx - 4;
        var r = cx * 0.18;
        var dx = px - cx;
        var dy = py - cy;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > R || dist < r) return -1;

        var seg = (2 * Math.PI) / WHEEL_ORDER.length;
        // Segment i is centred at -PI/2 + i * seg (see drawWheel), and the canvas
        // CSS rotation adds to the on-screen angle, so remove it before resolving.
        var angle = Math.atan2(dy, dx) - state.wheelRotation * Math.PI / 180;
        var index = Math.round((angle + Math.PI / 2) / seg);
        index = ((index % WHEEL_ORDER.length) + WHEEL_ORDER.length) % WHEEL_ORDER.length;
        return index;
    }

    function handleWheelClick(event) {
        if (state.busy || state.spinning) return;
        var index = pocketAtPointer(event);
        if (index < 0) return;
        var number = WHEEL_ORDER[index];
        if (state.betType === 'straight' && state.betValue === number) return;
        selectBet('straight', number);
    }

    function handleWheelMove(event) {
        var canvas = el.wheelCanvas;
        if (!canvas) return;
        if (state.busy || state.spinning) {
            canvas.style.cursor = 'not-allowed';
            return;
        }
        canvas.style.cursor = pocketAtPointer(event) >= 0 ? 'pointer' : 'default';
    }

// ---------- spin animation ----------

    // The wheel spin runs on a CSS transition, and transitionend is the normal
    // signal that it landed. It does not always arrive: a hidden tab, a display
    // swap or reduced-motion can suppress the event, which would leave
    // state.spinning true and stall the auto-spin clock for good. A timer set
    // slightly past the transition length runs the same completion either way.
    var SPIN_DURATION_BASE = 5200;
    var SPIN_DURATION_VARIANCE = 800;

    function spinWheel(winningNumber, onComplete, isDemo) {
        var canvas = el.wheelCanvas;
        if (!canvas) {
            if (typeof onComplete === 'function') onComplete();
            return;
        }

        // Index of the winning pocket in the wheel order.
        var w = WHEEL_ORDER.indexOf(winningNumber);
        if (w === -1) w = 0;
        var segDeg = 360 / WHEEL_ORDER.length;

        // Segment w sits w * segDeg clockwise of the pointer, so rotating by
        // -w * segDeg (counter-clockwise) walks it back under the pointer.
        var base = ((-(w * segDeg)) % 360 + 360) % 360;

        // Variable spins: 4-10 full rotations for more variety round-to-round
        var spins = 4 + Math.floor(Math.random() * 7);
        
        // Add slight overshoot/undershoot for physics feel (0-0.5 segments)
        var overshoot = (Math.random() - 0.5) * segDeg * 0.5;
        
        // Variable duration for more natural feel
        var duration = SPIN_DURATION_BASE + Math.floor((Math.random() - 0.5) * SPIN_DURATION_VARIANCE * 2);
        var easing = 'cubic-bezier(0.22, 0.61, 0.36, 1)';
        
        var target = base + spins * 360 + overshoot;

        canvas.style.transition = 'transform ' + duration + 'ms ' + easing;
        canvas.style.transform = 'rotate(' + target + 'deg)';
        state.wheelRotation = target;

        state.spinning = true;
        state.isDemoSpin = isDemo || false;
        playSpinSound();

        var settled = false;
        var done = function () {
            if (settled) return;
            settled = true;
            canvas.removeEventListener('transitionend', done);
            clearTimeout(fallbackId);
            state.spinning = false;
            playLandSound(winningNumber);
            if (typeof onComplete === 'function') onComplete();
        };
        var fallbackId = setTimeout(done, duration + 500);
        canvas.addEventListener('transitionend', done);
    }

    function resetWheel() {
        var canvas = el.wheelCanvas;
        if (canvas) {
            canvas.style.transition = 'none';
            canvas.style.transform = 'rotate(0deg)';
        }
        state.wheelRotation = 0;
        state.spinning = false;
    }

    // ---------- bet board ----------

    var OUTSIDE_BETS = [
        ['red', '🔴 Red'],
        ['black', '⚫ Black'],
        ['odd', '🔹 Odd'],
        ['even', '🔸 Even'],
        ['low', '📉 1-18'],
        ['high', '📈 19-36'],
        ['dozen1', '◮ 1st 12'],
        ['dozen2', '▮ 2nd 12'],
        ['dozen3', '▮ 3rd 12'],
        ['col1', 'Col 1'],
        ['col2', 'Col 2'],
        ['col3', 'Col 3']
    ];

    function buildBetBoard() {
        var frag = document.createDocumentFragment();
        OUTSIDE_BETS.forEach(function (pair) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'sv-bet-btn';
            btn.dataset.bet = pair[0];
            btn.textContent = pair[1];
            frag.appendChild(btn);
        });
        if (el.betBoard) {
            el.betBoard.innerHTML = '';
            el.betBoard.appendChild(frag);
        }
    }

    // All six colour blocks are bettable. Pocket 0 belongs to no block and stays
    // reachable as a straight-up bet only.
    var BETTABLE_BLOCKS = [0, 1, 2, 3, 4, 5];

    // Only render blocks the server actually publishes in its payout table. The board
        // is first built before /config returns, so fall back to the full list
        // then and let the post-config rebuild drop anything unsupported - that
        // way a stale server never leaves an unbettable button on screen.
    function supportedBlocks() {
        var payouts = state.config && state.config.payouts;
        if (!payouts) return BETTABLE_BLOCKS;
        return BETTABLE_BLOCKS.filter(function (index) {
            return !!payouts[BLOCK_KEYS[index]];
        });
    }

    function buildBlockBoard() {
        var frag = document.createDocumentFragment();
        supportedBlocks().forEach(function (index) {
            var pockets = blockPockets(index);
            var payout = state.config && state.config.payouts &&
                state.config.payouts[BLOCK_KEYS[index]];
            var returnMultiplier = payout && Number(payout.returnMultiplier);
            var oddsLabel = (Number.isFinite(returnMultiplier) && returnMultiplier > 0
                ? returnMultiplier
                : 6) + 'x';
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'sv-block-btn';
            btn.dataset.bet = BLOCK_KEYS[index];
            btn.style.setProperty('--sv-block', MARKER_COLORS[index]);
            btn.setAttribute('aria-label', BLOCK_NAMES[index] + ' sector, ' + oddsFor(BLOCK_KEYS[index]));
            btn.title = BLOCK_NAMES[index] + ' sector - ' + oddsFor(BLOCK_KEYS[index]) +
                '. Covers pockets ' + pockets.join(', ');

            var swatch = document.createElement('span');
            swatch.className = 'sv-block-swatch';
            var name = document.createElement('span');
            name.className = 'sv-block-name';
            name.textContent = BLOCK_NAMES[index];
            var odds = document.createElement('span');
            odds.className = 'sv-block-odds';
            odds.textContent = oddsLabel;
            btn.appendChild(swatch);
            btn.appendChild(name);
            btn.appendChild(odds);
            frag.appendChild(btn);
        });
        if (el.blockBoard) {
            el.blockBoard.innerHTML = '';
            el.blockBoard.appendChild(frag);
        }
    }

    function buildNumberGrid() {
        var frag = document.createDocumentFragment();
        for (var n = 0; n <= 36; n++) {
            var col = colorOf(n);
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'sv-num-btn sv-num-' + col;
            btn.dataset.num = String(n);
            btn.textContent = n;
            frag.appendChild(btn);
        }
        if (el.numberGrid) {
            el.numberGrid.innerHTML = '';
            el.numberGrid.appendChild(frag);
        }
    }

    function selectBet(betType, betValue) {
        state.betType = betType;
        state.betValue = betValue == null ? null : parseInt(betValue, 10);
        renderBetSelection();
        renderPayTable();
        renderTickets();
        // If a straight number was picked, clear the outside button highlight.
        if (el.betBoard) {
            el.betBoard.querySelectorAll('.sv-bet-btn').forEach(function (b) {
                b.classList.toggle('sv-active', b.dataset.bet === betType);
            });
        }
        if (el.blockBoard) {
            el.blockBoard.querySelectorAll('.sv-block-btn').forEach(function (b) {
                b.classList.toggle('sv-active', b.dataset.bet === betType);
            });
        }
        if (el.numberGrid) {
            el.numberGrid.querySelectorAll('.sv-num-btn').forEach(function (b) {
                var active = b.dataset.num === String(betValue);
                b.classList.toggle('sv-active', active);
                // Tint the grid buttons with the same block colour as the wheel.
                var idx = WHEEL_ORDER.indexOf(parseInt(b.dataset.num, 10));
                if (idx >= 0 && colorOf(parseInt(b.dataset.num, 10)) !== 'green') {
                    b.style.borderColor = markerColorFor(idx);
                    b.style.boxShadow = '0 0 0 1px ' + markerColorFor(idx) + ' inset';
                } else {
                    b.style.borderColor = '';
                    b.style.boxShadow = '';
                }
            });
        }
        drawWheel();
        saveSlipState();
    }

    function renderBetSelection() {
        if (el.note) {
            var label = betLabel(state.betType, state.betValue);
            var swatch = '';
            if (state.betType === 'straight' && state.betValue != null) {
                var idx = WHEEL_ORDER.indexOf(state.betValue);
                if (idx >= 0 && state.betValue !== 0) {
                    swatch = ' <span style="color:' + markerColorFor(idx) + ';font-weight:800">●</span>';
                }
            } else if (state.betType && state.betType.indexOf('block') === 0) {
                var block = parseInt(state.betType.replace('block', ''), 10);
                swatch = ' <span style="color:' + MARKER_COLORS[block % MARKER_COLORS.length] + ';font-weight:800">●</span>';
            }
            el.note.innerHTML = 'Bet on: ' + swatch + label + ' (' + oddsFor(state.betType) + ')';
            el.note.className = 'sv-note';
        }
    }

    function betLabel(betType, betValue) {
        if (betType === 'straight' && betValue != null) return 'Straight ' + betValue;
        if (betType && betType.indexOf('block') === 0) {
            return BLOCK_NAMES[parseInt(betType.replace('block', ''), 10)] + ' Block';
        }
        var labels = {
            red: '🔴 Red', black: '⚫ Black', odd: '🔹 Odd', even: '🔸 Even',
            low: '📉 1-18', high: '📈 19-36',
            dozen1: '1st 12', dozen2: '2nd 12', dozen3: '3rd 12',
            col1: 'Column 1', col2: 'Column 2', col3: 'Column 3'
        };
        return labels[betType] || betType;
    }

    function oddsFor(betType) {
        var payouts = (state.config && state.config.payouts) || {};
        var p = payouts[betType] || payouts.straight;
        var toOne = p ? p.toOne : (betType === 'straight' ? 35 : 1);
        return p && p.odds ? p.odds : toOne + ':1';
    }

    // ---------- ticket queue ----------

// Bets armed for the next spin. ARM moves the current selection into the queue;
    // the spin itself submits everything queued at once.
    function armTicket() {
        if (state.busy || state.spinning) return;
        if (state.roundId) {
            setNote('A bet is already placed for this spin. Wait for it to finish.', 'warn');
            return;
        }
        // Use stake from bet slip if open, otherwise from main page
        var stakeInput = (state.slipOpen && el.slipStake) ? el.slipStake : el.betInput;
        var stake = clampStake(stakeInput ? parseFloat(stakeInput.value) : state.stake);
        if (state.betType === 'straight' && state.betValue == null) {
            setNote('Pick a pocket on the wheel first.', 'warn');
            return;
        }
        var user = getUser();
        var total = pendingTotal();
        if (user && state.balance && round(total + stake) > state.balance) {
            showInsufficient(total + stake, state.balance);
            return;
        }
        state.pending.push({
            betType: state.betType,
            betValue: state.betType === 'straight' ? state.betValue : null,
            stake: stake
        });
        saveSlipState();
        renderTickets();
        setNote(betLabel(state.betType, state.betValue) + ' added to betslip for ' + stake +
            ' ETB. Add more selections or press PLACE BET to book the total stake.', 'good');
    }

    function clearTickets() {
        if (state.spinning) return;
        state.pending = [];
        state.scored = [];
        state.roundId = null;
        state.serverSeedHash = '';
        state.clientSeed = '';
        saveSlipState();
        renderTickets();
        setNote('Queue cleared.', '');
    }

    function pendingTotal() {
        return state.pending.reduce(function (sum, t) { return sum + t.stake; }, 0);
    }

function renderTickets() {
        // Show all bets: pending (armed, not yet placed) + scored (placed on server)
        var rows = state.pending.concat(state.scored);
        updateSlipCount();

        // Update main page elements if they exist (for backwards compatibility)
        if (el.ticketCount) {
            el.ticketCount.textContent = rows.length + (rows.length === 1 ? ' BET' : ' BETS');
        }
        if (el.ticketTotal) {
            var total = rows.reduce(function (sum, t) { return sum + t.stake; }, 0);
            el.ticketTotal.textContent = fmt(total) + ' ETB';
        }
        if (el.armBtn) el.armBtn.disabled = state.spinning || state.busy;
        if (el.clearTicketBtn) el.clearTicketBtn.disabled = state.spinning || !rows.length;

        // Main page ticket list (may not exist if moved to bet slip)
        if (!el.ticketList) {
            // If bet slip is open and on ticket tab, update it
            if (state.slipOpen && state.slipTab === 'ticket') {
                renderSlipPop();
            }
            return;
        }
        if (!rows.length) {
            el.ticketList.innerHTML = '<div class="sv-panel-empty">no bet armed yet</div>';
            return;
}
        var html = '';
        rows.forEach(function (t) {
            var isPending = state.pending.some(function (p) { return p === t; });
            var status = t.status || (t.payout != null ? (t.won ? 'won' : 'lost') : 'armed');
            var cls = 'sv-ticket-row';
            var tail = '';
            if (isPending) {
                cls += ' sv-armed';
                tail = '<span class="sv-ticket-res sv-armed">ARMED</span>';
            } else if (status === 'won') {
                cls += ' sv-win';
                tail = '<span class="sv-ticket-res sv-win">+' + fmt(t.payout || 0) + '</span>';
            } else if (status === 'lost') {
                cls += ' sv-lose';
                tail = '<span class="sv-ticket-res sv-lose">-' + fmt(t.stake) + '</span>';
            } else {
                cls += ' sv-armed';
                // Show potential win for armed bets
                var potential = t.maxWin || 0;
                tail = '<span class="sv-ticket-res sv-armed">POT ' + fmt(potential) + '</span>';
            }
            html += '<div class="' + cls + '">' +
                '<span class="sv-ticket-bet">' + betLabel(t.betType, t.betValue) + '</span>' +
                '<span class="sv-ticket-odds">' + (t.odds || oddsFor(t.betType)) + '</span>' +
                '<span class="sv-ticket-stake">' + fmt(t.stake) + '</span>' +
                tail + '</div>';
        });
        el.ticketList.innerHTML = html;

        // Also update bet slip if open and on ticket tab
        if (state.slipOpen && state.slipTab === 'ticket') {
            renderSlipPop();
        }
    }

    // ---------- countdown ----------

    function formatClock(seconds) {
        var mins = Math.floor(seconds / 60);
        var secs = seconds % 60;
        return (mins < 10 ? '0' + mins : String(mins)) + ':' + (secs < 10 ? '0' + secs : String(secs));
    }

    function renderCountdown() {
        // Calculate remaining from timerEndTime if available
        var seconds;
        if (state.timerEndTime) {
            var now = Date.now();
            seconds = Math.max(0, Math.round((state.timerEndTime - now) / 1000));
        } else {
            seconds = Math.max(0, Math.round(state.countdown));
        }
        if (el.countdownEl) el.countdownEl.textContent = formatClock(seconds);
        if (seconds > 5) {
            lastCountdownSoundSecond = null;
        } else if (seconds > 0 && seconds <= 5 && seconds !== lastCountdownSoundSecond) {
            lastCountdownSoundSecond = seconds;
            playCountdownSound(seconds);
        }
        if (el.clock) {
            el.clock.classList.toggle('urgent', seconds <= 5);
            // A frozen clock reads as "spinning", not "out of time". Bet
            // requests do not pause the shared countdown.
            el.clock.classList.toggle('frozen', state.spinning);
        }
        if (el.clockFill) {
            el.clockFill.style.width = Math.round((seconds / SPIN_INTERVAL) * 100) + '%';
        }
        if (el.clockPotential) {
            var potential = state.scored.reduce(function (sum, bet) {
                return sum + (Number(bet.maxWin) || 0);
            }, 0);
            if (state.config && Number(state.config.maxPayout) > 0) {
                potential = Math.min(potential, Number(state.config.maxPayout));
            }
            el.clockPotential.hidden = !(state.roundId && potential > 0);
            el.clockPotential.textContent = potential > 0
                ? 'POTENTIAL WIN ' + fmt(potential) + ' ETB'
                : '';
        }
        if (el.clock) el.clock.classList.toggle('armed', state.pending.length > 0);
    }

    // Temporary local fallback; server sync replaces this with the shared round clock.
    function resetCountdown() {
        state.countdown = SPIN_INTERVAL;
        state.timerEndTime = Date.now() + SPIN_INTERVAL * 1000;
        renderCountdown();
    }

    function startTimer() {
        stopTimer();
        // Initialize timerEndTime if not set
        if (!state.timerEndTime) {
            if (state.countdown <= 0) {
                state.timerEndTime = Date.now() + SPIN_INTERVAL * 1000;
            } else {
                state.timerEndTime = Date.now() + state.countdown * 1000;
            }
        }
        renderCountdown();
        state.timerId = setInterval(function () {
            // The wheel animation owns the display. Bet placement does not stop
            // the clock, but must not trigger a spin before the request resolves.
            if (state.spinning) return;
            var now = Date.now();
            var seconds = Math.max(0, Math.round((state.timerEndTime - now) / 1000));
            if (seconds <= 0) {
                state.countdown = 0;
                renderCountdown();
                if (state.busy) return;
                spinArmedBets();
                return;
            }
            state.countdown = seconds;
            renderCountdown();
        }, 1000);
    }

    function stopTimer() {
        if (state.timerId) {
            clearInterval(state.timerId);
            state.timerId = null;
        }
    }

    // ---------- draw id ----------

    function formatRoundId(value) {
        var n = parseInt(value, 10);
        if (!isFinite(n) || n <= 0) return '#000000';
        var s = String(n);
        while (s.length < 6) s = '0' + s;
        return '#' + s;
    }

    function renderDrawId() {
        var last = state.history[0];
        if (el.roundIdEl) el.roundIdEl.textContent = last ? formatRoundId(last.id) : '#000000';
        if (el.wheelRoundNote) {
            el.wheelRoundNote.textContent = last
                ? 'last spin ' + formatRoundId(last.id) + ' landed on ' + last.winning_number
                : '';
        }
        // Also update bet slip if open and on drawid tab
        if (state.slipOpen && state.slipTab === 'drawid') {
            renderSlipPop();
        }
    }

    function renderCurrentDraw() {
        if (el.drawCurrentId) {
            var last = state.history[0];
            el.drawCurrentId.textContent = last ? formatRoundId(last.id) : 'NO SPIN YET';
        }
        if (!el.drawCurrentNums) return;
        var last = state.history[0];
        if (!last) {
            el.drawCurrentNums.innerHTML = '<span class="sv-draw-current-empty">spin not started</span>';
            return;
        }
        var col = colorOf(last.winning_number);
        el.drawCurrentNums.innerHTML =
            '<span class="sv-draw-ball sv-h-' + col + '">' + last.winning_number + '</span>' +
            '<span class="sv-draw-ball-meta">' + betLabel(last.bet_type, last.bet_value) + '</span>';
    }

    function renderDrawList() {
        // Main page draw list (may not exist if moved to bet slip)
        if (!el.drawList) {
            // If bet slip is open and on drawid tab, update it
            if (state.slipOpen && state.slipTab === 'drawid') {
                renderSlipPop();
            }
            return;
        }
        var rows = state.history;
        var pages = Math.max(1, Math.ceil(rows.length / DRAW_PAGE_SIZE));
        if (state.drawPage >= pages) state.drawPage = Math.max(0, pages - 1);
        var slice = rows.slice(state.drawPage * DRAW_PAGE_SIZE, state.drawPage * DRAW_PAGE_SIZE + DRAW_PAGE_SIZE);
        if (el.drawPage) el.drawPage.textContent = (state.drawPage + 1) + '/' + pages;
        if (el.drawPrev) el.drawPrev.disabled = state.drawPage === 0;
        if (el.drawNext) el.drawNext.disabled = state.drawPage >= pages - 1;

        if (!slice.length) {
            el.drawList.innerHTML = '<div class="sv-panel-empty">no spins yet</div>';
            return;
        }
        var html = '';
        slice.forEach(function (r) {
            html += '<div class="sv-draw-row">' +
                '<span class="sv-draw-id">' + formatRoundId(r.id) + '</span>' +
                '<span class="sv-draw-ball sv-h-' + colorOf(r.winning_number) + '">' + r.winning_number + '</span>' +
                '<span class="sv-draw-bet">' + betLabel(r.bet_type, r.bet_value) + '</span>' +
                '<span class="sv-draw-net ' + (r.won ? 'sv-win' : 'sv-lose') + '">' +
                (historyNet(r) > 0 ? '+' : historyNet(r) < 0 ? '-' : '') +
                fmt(Math.abs(historyNet(r))) + '</span>' +
                '</div>';
        });
        el.drawList.innerHTML = html;
    }

    // ---------- bet slip popup ----------

    function renderSlipTabs() {
        if (!el.slipTabs) return;
        var tabs = [
            { key: 'ticket', label: 'MY_TICKET' },
            { key: 'drawid', label: 'DRAW_ID' },
            { key: 'paytable', label: 'PAYTABLE' },
            { key: 'won', label: 'WON' },
            { key: 'lost', label: 'LOST' }
        ];
        el.slipTabs.innerHTML = '';
        tabs.forEach(function (t) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'sv-slip-tab' + (state.slipTab === t.key ? ' is-on ' + t.key : '');
            btn.textContent = t.label;
            btn.addEventListener('click', function () {
                state.slipTab = t.key;
                renderSlipPop();
            });
            el.slipTabs.appendChild(btn);
        });
    }

    function renderSlipPop() {
        if (!el.slipPopList) return;

        if (state.slipTab === 'ticket') {
            renderSlipTicket();
        } else if (state.slipTab === 'drawid') {
            renderSlipDrawId();
        } else if (state.slipTab === 'paytable') {
            renderSlipPayTable();
        } else if (state.slipTab === 'won' || state.slipTab === 'lost') {
renderSlipWonLost();
        }
        updateSlipTotal();
        updateSlipCount();
        updateSlipPotential();
        // Enable/disable PLACE BET button based on pending bets
        if (el.slipConfirm) {
            var hasPending = state.pending.length > 0;
            var hasRound = state.roundId && state.pending.length === 0;
            el.slipConfirm.disabled = !hasPending || state.busy || !!hasRound;
            el.slipConfirm.textContent = hasPending ? 'PLACE BET' : (hasRound ? 'BET PLACED' : 'PLACE BET');
        }
    }

function renderSlipTicket() {
        // Show all bets: pending (armed, not yet placed) + scored (placed on server)
        var rows = state.pending.concat(state.scored);

        if (!rows.length) {
            el.slipPopList.innerHTML = '<div class="sv-panel-empty">no bet armed yet</div>';
            return;
        }
        var html = '';
        rows.forEach(function (t) {
            var isPending = state.pending.some(function (p) { return p === t; });
            var status = t.status || (t.payout != null ? (t.won ? 'won' : 'lost') : 'armed');
            var cls = 'sv-ticket-row';
            var tail = '';
            if (isPending) {
                cls += ' sv-armed';
                tail = '<span class="sv-ticket-res sv-armed">ARMED</span>';
            } else if (status === 'won') {
                cls += ' sv-win';
                tail = '<span class="sv-ticket-res sv-win">+' + fmt(t.payout || 0) + '</span>';
            } else if (status === 'lost') {
                cls += ' sv-lose';
                tail = '<span class="sv-ticket-res sv-lose">-' + fmt(t.stake) + '</span>';
            } else {
                cls += ' sv-armed';
                // Show potential win for armed bets
                var potential = t.maxWin || 0;
                tail = '<span class="sv-ticket-res sv-armed">POT ' + fmt(potential) + '</span>';
            }
            html += '<div class="' + cls + '">' +
                '<span class="sv-ticket-bet">' + betLabel(t.betType, t.betValue) + '</span>' +
                '<span class="sv-ticket-odds">' + (t.odds || oddsFor(t.betType)) + '</span>' +
                '<span class="sv-ticket-stake">' + fmt(t.stake) + '</span>' +
                tail + '</div>';
        });
        el.slipPopList.innerHTML = html;
    }

    function renderSlipDrawId() {
        // Current draw
        var last = state.history[0];
        var currentHtml = '';
        if (last) {
            var col = colorOf(last.winning_number);
            currentHtml =
                '<div class="sv-draw-current">' +
                '<div class="sv-draw-current-head">' +
                '<span class="sv-draw-current-label">CURRENT SPIN</span>' +
                '<span class="sv-draw-current-id">' + formatRoundId(last.id) + '</span>' +
                '</div>' +
                '<div class="sv-draw-current-nums">' +
                '<span class="sv-draw-ball sv-h-' + col + '">' + last.winning_number + '</span>' +
                '<span class="sv-draw-ball-meta">' + betLabel(last.bet_type, last.bet_value) + '</span>' +
                '</div>' +
                '</div>';
        } else {
            currentHtml =
                '<div class="sv-draw-current">' +
                '<div class="sv-draw-current-head">' +
                '<span class="sv-draw-current-label">CURRENT SPIN</span>' +
                '<span class="sv-draw-current-id">NO SPIN YET</span>' +
                '</div>' +
                '<div class="sv-draw-current-nums">' +
                '<span class="sv-draw-current-empty">spin not started</span>' +
                '</div>' +
                '</div>';
        }

        // Draw list
        var rows = state.history;
        var pages = Math.max(1, Math.ceil(rows.length / DRAW_PAGE_SIZE));
        if (state.drawPage >= pages) state.drawPage = Math.max(0, pages - 1);
        var slice = rows.slice(state.drawPage * DRAW_PAGE_SIZE, state.drawPage * DRAW_PAGE_SIZE + DRAW_PAGE_SIZE);

        var listHtml = '';
        if (!slice.length) {
            listHtml = '<div class="sv-panel-empty">no spins yet</div>';
        } else {
            slice.forEach(function (r) {
                listHtml += '<div class="sv-draw-row">' +
                    '<span class="sv-draw-id">' + formatRoundId(r.id) + '</span>' +
                    '<span class="sv-draw-ball sv-h-' + colorOf(r.winning_number) + '">' + r.winning_number + '</span>' +
                    '<span class="sv-draw-bet">' + betLabel(r.bet_type, r.bet_value) + '</span>' +
                    '<span class="sv-draw-net ' + (r.won ? 'sv-win' : 'sv-lose') + '">' +
                    (historyNet(r) > 0 ? '+' : historyNet(r) < 0 ? '-' : '') +
                    fmt(Math.abs(historyNet(r))) + '</span>' +
                    '</div>';
            });
        }

        var pagingHtml =
            '<div class="sv-draw-actions">' +
            '<button class="sv-mini-btn" id="svDrawPrevSlip" type="button">PREV</button>' +
            '<span class="sv-draw-page" id="svDrawPageSlip">' + (state.drawPage + 1) + '/' + pages + '</span>' +
            '<button class="sv-mini-btn" id="svDrawNextSlip" type="button">NEXT</button>' +
            '</div>';

        el.slipPopList.innerHTML = currentHtml + listHtml + pagingHtml;

        // Bind paging buttons
        var prevBtn = $('svDrawPrevSlip');
        var nextBtn = $('svDrawNextSlip');
        if (prevBtn) prevBtn.addEventListener('click', function () {
            if (state.drawPage > 0) {
                state.drawPage -= 1;
                renderSlipPop();
            }
        });
        if (nextBtn) nextBtn.addEventListener('click', function () {
            state.drawPage += 1;
            renderSlipPop();
        });
    }

    function renderSlipPayTable() {
        var payouts = (state.config && state.config.payouts) || {};
        var keys = Object.keys(payouts).filter(function (k) { return k !== 'straight' || state.betValue != null; });
        keys.sort(function (a, b) { return betOddsRank(a) - betOddsRank(b); });

        if (!keys.length) {
            el.slipPopList.innerHTML = '<div class="sv-panel-empty">paytable unavailable</div>';
            return;
        }
        var html = '';
        keys.forEach(function (key) {
            var def = payouts[key];
            var active = key === state.betType;
            var covered = def && def.pockets ? def.pockets.length : null;
            html += '<div class="sv-pay-row' + (active ? ' sv-active' : '') + '">' +
                '<span class="sv-pay-name">' + betLabel(key, key === 'straight' ? state.betValue : null) + '</span>' +
                (covered ? '<span class="sv-pay-cover">' + covered + ' num</span>' : '') +
                '<span class="sv-pay-odds">' + (def.odds || def.toOne + ':1') + '</span>' +
                '</div>';
        });
        el.slipPopList.innerHTML = html;
    }

    function renderSlipWonLost() {
        var filterWon = state.slipTab === 'won';
        var rows = state.settledBets.filter(function (b) { return b.won === filterWon; });

        if (!rows.length) {
            el.slipPopList.innerHTML = '<div class="sv-panel-empty">no ' + state.slipTab + ' bets yet</div>';
            return;
        }
        var html = '';
        rows.forEach(function (r) {
            var net = Number(r.net) || 0;
            html += '<div class="sv-draw-row' + (r.won ? ' sv-win' : ' sv-lose') + '">' +
                '<span class="sv-draw-id">' + formatRoundId(r.id) + '</span>' +
                '<span class="sv-draw-ball sv-h-' + colorOf(r.winning_number) + '">' + r.winning_number + '</span>' +
                '<span class="sv-draw-bet">' + betLabel(r.bet_type, r.bet_value) + '</span>' +
                '<span class="sv-stake">' + fmt(r.stake) + '</span>' +
                '<span class="sv-draw-net ' + (r.won ? 'sv-win' : 'sv-lose') + '">' +
                (net > 0 ? '+' : net < 0 ? '-' : '') + fmt(Math.abs(net)) + '</span>' +
                '</div>';
        });
        el.slipPopList.innerHTML = html;
    }

function updateSlipTotal() {
        var stake = parseFloat(el.slipStake ? el.slipStake.value : state.stake) || 0;
        var total = 0;
        if (state.slipTab === 'ticket') {
            // Sum both pending and scored bets
            total = state.pending.concat(state.scored).reduce(function (sum, t) { return sum + t.stake; }, 0);
        }
        if (el.slipTotal) el.slipTotal.textContent = fmt(total) + ' ETB';
    }

    function updateSlipCount() {
        var count = 0;
        if (state.slipTab === 'ticket') {
            count = state.pending.length + state.scored.length;
        } else if (state.slipTab === 'drawid') {
            count = state.history.length;
        } else if (state.slipTab === 'paytable') {
            var payouts = (state.config && state.config.payouts) || {};
            count = Object.keys(payouts).length;
        } else if (state.slipTab === 'won' || state.slipTab === 'lost') {
            var filterWon = state.slipTab === 'won';
            count = state.settledBets.filter(function (b) { return b.won === filterWon; }).length;
        }
        if (el.slipCount) el.slipCount.textContent = count;
        // Always show total active bets (pending + scored) on the circle badge
        var totalBets = state.pending.length + state.scored.length;
        if (el.slipCircleBadge) {
            if (totalBets > 0) {
                el.slipCircleBadge.textContent = totalBets;
                el.slipCircleBadge.hidden = false;
            } else {
                el.slipCircleBadge.hidden = true;
            }
}
    }

    function updateSlipPotential() {
        if (!el.slipPotential) return;
        // Sum potential win for all scored (armed) bets
        var totalPotential = state.scored.reduce(function (sum, t) { return sum + (t.maxWin || 0); }, 0);
        if (state.config && Number(state.config.maxPayout) > 0) {
            totalPotential = Math.min(totalPotential, Number(state.config.maxPayout));
        }
        if (totalPotential > 0 && state.slipTab === 'ticket') {
            el.slipPotential.textContent = 'POT ' + fmt(totalPotential) + ' ETB';
            el.slipPotential.style.display = 'inline-block';
        } else {
            el.slipPotential.style.display = 'none';
        }
    }

    function loadSettledBets() {
        var user = getUser();
        if (!user) return;
        api('/history/' + user.id + '?limit=100').then(function (data) {
            if (!data || !data.success) return;
            // Compute net field for each round (payout - stake if won, -stake if lost)
            state.settledBets = (data.rounds || []).map(function (r) {
                var won = r.won === 1 || r.won === true;
                var payout = parseFloat(r.payout) || 0;
                var stake = parseFloat(r.stake) || 0;
                var net = won ? payout - stake : -stake;
                return {
                    id: r.id,
                    winning_number: r.winning_number,
                    bet_type: r.bet_type,
                    bet_value: r.bet_value,
                    stake: stake,
                    won: won,
                    net: net
                };
            });
            // Trigger re-render if on WON/LOST tab
            if (state.slipTab === 'won' || state.slipTab === 'lost') {
                renderSlipPop();
            }
        });
    }

    // ---------- server state sync ----------
    //
    // Polls /status twice a second while the clock runs so a bet armed on another
    // tab, a round settled by a cron job or a reloaded page all land on the same
    // state. The endpoint returns a flat `state` field: timing (no round),
    // booked (bet locked, wheel not yet spun), winning (round settled, won) or
    // losing (round settled, lost). The client only acts on a transition, so a
    // poll that returns the same state as before is a no-op.
    var SYNC_INTERVAL = 500;
    var syncTimerId = null;
    var hasSyncedServerState = false;

    function syncServerState() {
        var user = getUser();
        if (!user) return;
        api('/status/' + user.id).then(function (data) {
            if (!data || !data.success) return;
            var initialSync = !hasSyncedServerState;
            hasSyncedServerState = true;
            syncServerCountdown(data);
            var serverState = data.state;
            var previousRound = state.roundId;
            var newRound = data.roundId || null;

            // A new round appeared while this tab was away: the server already
            // knows the outcome, so finish the spin locally without animating.
            if (newRound && newRound !== previousRound) {
                state.roundId = newRound;
                state.serverSeedHash = data.serverSeedHash || '';
                state.clientSeed = data.clientSeed || '';
                if (data.winningNumber != null) {
                    if (initialSync && state.lastSettledRoundId == null) {
                        state.lastSettledRoundId = newRound;
                        state.roundId = null;
                        state.serverSeedHash = '';
                        state.clientSeed = '';
                        state.scored = [];
                        renderTickets();
                        setBusy(false);
                        resetWheel();
                        return;
                    }
                    if (String(newRound) === String(state.lastSettledRoundId)) {
                        state.roundId = null;
                        return;
                    }
                    // The wheel already landed on the server; reveal it silently.
                    state.serverSeed = '';
                    setBusy(false);
                    resetWheel();
                    finishSpinFromServer(data);
                } else if (serverState === 'booked') {
                    restoreBookedBets(data);
                }
                return;
            }

            if (newRound && previousRound === newRound && serverState === 'booked') {
                restoreBookedBets(data);
            }

            // Same round, but the server settled it while this tab was polling.
            if (newRound && previousRound === newRound &&
                (serverState === 'winning' || serverState === 'losing')) {
                if (String(newRound) === String(state.lastSettledRoundId)) {
                    state.roundId = null;
                    return;
                }
                if (!state.spinning) {
                    state.serverSeed = '';
                    setBusy(false);
                    resetWheel();
                    finishSpinFromServer(data);
                }
                return;
            }

            // No round at all: the server is between cycles, so the clock is
            // free to restart if this tab let it stall.
            if (!newRound && state.busy) {
                setBusy(false);
                resetWheel();
                resetCountdown();
            }
        }).catch(function () { /* poll failure is not fatal */ });
    }

    function syncServerCountdown(data) {
        var configuredInterval = Number(data.spinIntervalSeconds);
        if (Number.isInteger(configuredInterval) && configuredInterval >= 5 && configuredInterval <= 3600) {
            SPIN_INTERVAL = configuredInterval;
        }
        if (state.spinning ||
            !Number.isFinite(Number(data.countdownMs)) ||
            !Number.isFinite(Number(data.serverNow))) return;
        var receivedAt = Date.now();
        var elapsed = Math.max(0, receivedAt - Number(data.serverNow));
        var remaining = Math.max(0, Number(data.countdownMs) - elapsed);
        state.timerEndTime = receivedAt + remaining;
        state.countdown = Math.ceil(remaining / 1000);
        renderCountdown();
    }

    function syncInitialCountdown() {
        var user = getUser();
        if (!user) return Promise.resolve();
        return api('/status/' + user.id).then(function (data) {
            if (!data || !data.success) {
                console.error('Spin Win VR could not sync the countdown:', data && data.message);
                return;
            }
            syncServerCountdown(data);
        }).catch(function (error) {
            console.error('Spin Win VR could not sync the countdown:', error);
        });
    }

    function restoreBookedBets(data) {
        if (!Array.isArray(data.bets)) return;
        state.scored = data.bets.map(function (bet) {
            return {
                betType: bet.betType,
                betValue: bet.betValue,
                stake: Number(bet.stake) || 0,
                odds: bet.odds || oddsFor(bet.betType),
                maxWin: Number(bet.maxWin) || 0,
                won: false,
                payout: 0,
                status: 'armed'
            };
        });
        state.pending = [];
        saveSlipState();
        renderTickets();
        renderCountdown();
    }

    // Build a result object shaped like /spin returns so finishSpin and the
    // celebration helpers can consume it without a separate code path.
    function finishSpinFromServer(data) {
        // Trust the server's settled bet results; only recalculate for older
        // status responses that do not include per-bet win and payout fields.
        var results = (data.bets || []).map(function (b) {
            var won = typeof b.won === 'boolean'
                ? b.won
                : (data.winningNumber != null
                    ? pocketWinsServer(b.betType, b.betValue, data.winningNumber)
                    : false);
            return {
                betType: b.betType,
                betValue: b.betValue,
                stake: b.stake,
                odds: b.odds,
                won: won,
                payout: Number.isFinite(Number(b.payout)) ? Number(b.payout) : 0
            };
        });
        var spinData = {
            success: true,
            roundId: data.roundId,
            winningNumber: data.winningNumber,
            color: data.color,
            sectorColor: data.sectorColor || sectorColorOf(Number(data.winningNumber)),
            parity: data.parity,
            won: !!data.won,
            payout: parseFloat(data.payout) || 0,
            stake: parseFloat(data.stake) || 0,
            net: parseFloat(data.net) || 0,
            balance: state.balance,
            results: results,
            betType: results[0] ? results[0].betType : null,
            betValue: results[0] ? results[0].betValue : null,
            odds: results[0] ? results[0].odds : null,
            clientSeed: data.clientSeed || '',
            serverSeed: data.serverSeed || state.serverSeed || '',
            serverSeedHash: data.serverSeedHash || '',
            isFair: true
        };
        finishSpin(spinData);
    }

    // Server-side pocket test mirroring the API's own logic, so the client can
    // colour the scored rows without trusting the payout split alone.
    function pocketWinsServer(betType, betValue, winningNumber) {
        if (winningNumber == null) return false;
        if (betType === 'straight') return parseInt(betValue, 10) === winningNumber;
        var def = (state.config && state.config.payouts) ? state.config.payouts[betType] : null;
        if (!def || !def.pockets) return false;
        return def.pockets.indexOf(winningNumber) !== -1;
    }

    function startSync() {
        stopSync();
        syncTimerId = setInterval(syncServerState, SYNC_INTERVAL);
    }

    function stopSync() {
        if (syncTimerId) {
            clearInterval(syncTimerId);
            syncTimerId = null;
        }
    }

    // ---------- paytable ----------

    // Lists every bet the server offers with its odds and pocket count, and
    // marks the one currently selected.
    function renderPayTable() {
        // Main page paytable (may not exist if moved to bet slip)
        if (!el.payTable) {
            // If bet slip is open and on paytable tab, update it
            if (state.slipOpen && state.slipTab === 'paytable') {
                renderSlipPop();
            }
            // Still update payTag if it exists
            if (el.payTag) {
                el.payTag.textContent = betLabel(state.betType, state.betValue);
            }
            return;
        }
        var payouts = (state.config && state.config.payouts) || {};
        var keys = Object.keys(payouts).filter(function (k) { return k !== 'straight' || state.betValue != null; });
        keys.sort(function (a, b) { return betOddsRank(a) - betOddsRank(b); });

        if (el.payTag) {
            el.payTag.textContent = betLabel(state.betType, state.betValue);
        }
        if (!keys.length) {
            el.payTable.innerHTML = '<div class="sv-panel-empty">paytable unavailable</div>';
            return;
        }
        var html = '';
        keys.forEach(function (key) {
            var def = payouts[key];
            var active = key === state.betType;
            var covered = def && def.pockets ? def.pockets.length : null;
            html += '<div class="sv-pay-row' + (active ? ' sv-active' : '') + '">' +
                '<span class="sv-pay-name">' + betLabel(key, key === 'straight' ? state.betValue : null) + '</span>' +
                (covered ? '<span class="sv-pay-cover">' + covered + ' num</span>' : '') +
                '<span class="sv-pay-odds">' + (def.odds || def.toOne + ':1') + '</span>' +
                '</div>';
        });
        el.payTable.innerHTML = html;

        // Also update bet slip if open and on paytable tab
        if (state.slipOpen && state.slipTab === 'paytable') {
            renderSlipPop();
        }
    }

    // Outside bets pay least, straight bets most; ordering the table by odds
    // keeps the ladder readable.
    function betOddsRank(betType) {
        var payouts = (state.config && state.config.payouts) || {};
        var def = payouts[betType];
        var toOne = def ? def.toOne : 1;
        return toOne === 35 ? 1000 : toOne;
    }

    // ---------- history drawer ----------

    function renderHistoryDrawer() {
        if (!el.historyDrawerList) return;
        if (!state.history.length) {
            el.historyDrawerList.innerHTML = '<div class="sv-panel-empty">no spins played yet</div>';
            return;
        }
        var html = '';
        state.history.forEach(function (r) {
            var net = historyNet(r);
            html += '<div class="sv-draw-row">' +
                '<span class="sv-draw-id">' + formatRoundId(r.id) + '</span>' +
                '<span class="sv-draw-ball sv-h-' + colorOf(r.winning_number) + '">' + r.winning_number + '</span>' +
                '<span class="sv-draw-bet">' + betLabel(r.bet_type, r.bet_value) + '</span>' +
                '<span class="sv-stake">' + fmt(r.stake) + '</span>' +
                '<span class="sv-draw-net ' + (r.won ? 'sv-win' : 'sv-lose') + '">' +
                (net > 0 ? '+' : net < 0 ? '-' : '') + fmt(Math.abs(net)) + '</span>' +
                '</div>';
        });
        el.historyDrawerList.innerHTML = html;
    }

    function toggleHistoryDrawer(force) {
        if (!el.historyDrawer) return;
        var open = force != null ? force : el.historyDrawer.hasAttribute('hidden');
        if (open) {
            renderHistoryDrawer();
            el.historyDrawer.removeAttribute('hidden');
        } else {
            el.historyDrawer.setAttribute('hidden', '');
        }
    }

    // ---------- presets / stake ----------

    function minStake() {
        return (state.config && state.config.minBet) || 5;
    }

    function maxStake() {
        return (state.config && state.config.maxBet) || 5000;
    }

    function clampStake(value) {
        var v = parseFloat(value);
        if (!isFinite(v) || v < minStake()) v = minStake();
        if (v > maxStake()) v = maxStake();
        return round(v);
    }

    function round(value) {
        return Math.round((Number(value) || 0) * 100) / 100;
    }

    function setStake(value) {
        state.stake = clampStake(value);
        if (el.betInput) el.betInput.value = state.stake;
        if (el.slipStake) el.slipStake.value = state.stake;
        renderStats();
        saveSlipState();
    }

    function renderStats() {
        if (el.spinCost) el.spinCost.textContent = 'STAKE ' + fmt(state.stake) + ' ETB';
    }

    function buildPresets() {
        var presets = [minStake(), Math.round(minStake() * 2), Math.round(maxStake() / 100) * 25,
            Math.round(maxStake() / 2), maxStake()];
        // de-dup
        presets = presets.filter(function (v, i, a) { return a.indexOf(v) === i; });
        if (el.betPresets) {
            el.betPresets.innerHTML = '';
            presets.forEach(function (p) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'sv-preset-btn';
                btn.dataset.preset = String(p);
                btn.textContent = p;
                el.betPresets.appendChild(btn);
            });
        }
        // Also populate bet slip presets
        if (el.slipPresets) {
            el.slipPresets.innerHTML = '';
            presets.forEach(function (p) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'sv-preset-btn';
                btn.dataset.preset = String(p);
                btn.textContent = p;
                btn.addEventListener('click', function () {
                    setStake(p);
                    if (el.slipStake) el.slipStake.value = p;
                    renderSlipPop();
                });
                el.slipPresets.appendChild(btn);
            });
        }
    }

    // ---------- flow ----------

    function loadConfig() {
        return api('/config').then(function (data) {
            if (!data || !data.success) {
                setNote((data && data.message) || 'Could not load game config.', 'bad');
                return;
            }
            state.config = data;
            if (Number.isFinite(Number(data.spinIntervalSeconds)) && Number(data.spinIntervalSeconds) > 0) {
                SPIN_INTERVAL = Number(data.spinIntervalSeconds);
            }
            buildPresets();
            if (el.balanceEl) el.balanceEl.textContent = fmt(state.balance) + ' ETB';
            renderStats();
            if (data.enabled === false) {
                setNote('Spin Win VR is temporarily closed.', 'warn');
                if (el.spinBtn) el.spinBtn.disabled = true;
            }
        });
    }

    function checkActiveRound() {
        var user = getUser();
        if (!user) return;
        api('/active/' + user.id).then(function (data) {
            if (data && data.success && data.roundId) {
                state.roundId = data.roundId;
                state.serverSeedHash = data.serverSeedHash;
                state.clientSeed = data.clientSeed;
                setNote('Booked bet restored. The wheel spins when the server countdown ends.', 'good');
            }
        }).catch(function (error) {
            console.error('Spin Win VR could not check for an active round:', error);
            setNote('Could not check your active spin. Please try again.', 'bad');
        });
}

// The legacy PLACE BET button only adds the current selection to the slip.
    function placeSpin() {
        if (state.spinning || state.busy || (el.spinBtn && el.spinBtn.disabled)) return;
        if (!state.pending.length) {
            if (state.betType !== 'straight' || state.betValue != null) {
                armTicket();
                setNote('Selection added to betslip. Press PLACE BET to book the total stake.', 'good');
            } else {
                setNote('Pick a pocket on the wheel first.', 'warn');
            }
            return;
        }
        setNote('Selections are in betslip. Press PLACE BET to book the total stake.', 'good');
    }

// Bet slip PLACE BET: places the armed queue on the server, deducts its stake, and shows MY_TICKET
// The booked queue is settled together when the server countdown ends.
    function placeSpinAndSpin() {
        ensureAudio();
        if (state.spinning || state.busy) return Promise.resolve(false);
        if (!state.pending.length) {
            if (state.betType !== 'straight' || state.betValue != null) armTicket();
            else {
                setNote('Pick a pocket on the wheel first.', 'warn');
            }
            return Promise.resolve(false);
        }
        // If already have a roundId and no pending, bet is already on server waiting to spin
        if (state.roundId && state.pending.length === 0) {
            setNote('Bet already placed. The wheel spins when the server countdown ends.', 'good');
            return Promise.resolve(false);
        }
        // Place the pending queue on the server, returning a promise for callers that await completion
        return placeFirstBetOnServer();
    }

    // Places the pending queue as one round, deducts its combined stake and moves it to scored.
    function placeFirstBetOnServer() {
        if (state.spinning || state.busy) return Promise.resolve(false);
        var user = getUser();
        if (!user) {
            setNote('Log in to play.', 'warn');
            return Promise.resolve(false);
        }
        if (!state.pending.length) {
            setNote('Arm a bet first.', 'warn');
            return Promise.resolve(false);
        }
        if (state.config && state.config.enabled === false) {
            setNote('Game is closed.', 'warn');
            return Promise.resolve(false);
        }
        var queuedBets = state.pending.slice();
        var totalStake = queuedBets.reduce(function (total, bet) { return total + bet.stake; }, 0);
        var bets = queuedBets.map(function (bet) {
            var entry = { betType: bet.betType, stake: bet.stake };
            if (bet.betType === 'straight') entry.betValue = bet.betValue;
            return entry;
        });

        setBusy(true);
        setNote('Placing bet...', '');
        saveSlipState([]);

        return post('/bet', {
            userId: user.id,
            bets: bets,
            clientSeed: state.clientSeed || cleanClientSeed()
        }).then(function (data) {
            setBusy(false);
            if (!data || !data.success) {
                saveSlipState();
                if (data && data.error === 'INSUFFICIENT_BALANCE') {
                    showBalance(data.balance);
                    showInsufficient(totalStake, data.balance);
                } else if (data && data.message && data.message.indexOf('already have a round in play') !== -1) {
                    // There's already a spinning round on server - spin it instead
                    setNote('Completing previous round...', '');
                    state.roundId = null;
                    checkActiveRound();
                    return;
                } else if (data && data.message && data.message.indexOf('Could not start the round') !== -1) {
                    // Database transient error - silently retry after short delay
                    setTimeout(function () { placeFirstBetOnServer(); }, 500);
                    return false;
                } else {
                    setNote((data && data.message) || 'Could not place the bet.', 'bad');
                }
                return false;
            }
            // Bet placed successfully on server - move the submitted queue to scored.
            state.roundId = data.roundId;
            state.serverSeedHash = data.serverSeedHash || '';
            state.clientSeed = data.clientSeed || '';
            var serverBets = Array.isArray(data.bets) ? data.bets : [];
            queuedBets.forEach(function (placedBet, index) {
                var serverBet = serverBets[index] || {};
                state.scored.push({
                    betType: placedBet.betType,
                    betValue: placedBet.betValue,
                    stake: placedBet.stake,
                    odds: serverBet.odds || oddsFor(placedBet.betType),
                    won: false,
                    payout: 0,
                    maxWin: Number(serverBet.maxWin) || 0,
                    status: 'armed'
                });
            });
            state.pending.splice(0, queuedBets.length);
            saveSlipState();
            
            // Deduct stake from balance
            showBalance(data.balance);
            renderTickets();
            renderSlipPop();
            syncServerState();
            setNote('Bet placed! Total stake: ' + fmt(data.stake) + ' ETB. Potential return: ' + fmt(data.maxWin) +
                ' ETB across ' + queuedBets.length + ' bet(s). The wheel spins when the server countdown ends.', 'good');
            return true;
        }).catch(function (error) {
            console.error('Spin Win VR bet request failed:', error);
            setBusy(false);
            setNote('Could not confirm the bet request. Checking for an active round...', 'warn');
            checkActiveRound();
            return false;
        });
    }

// Submits the armed queue as one round, then spins. Used by both the clock and
    // the SPIN button, so the two paths cannot diverge.
    function spinArmedBets() {
        if (state.spinning || state.busy) return;
        // If there's a roundId, spin the queue already locked on the server.
        if (state.roundId) {
            var user = getUser();
            if (!user) {
                setNote('Log in to continue the booked round.', 'warn');
                return;
            }
            setBusy(true);
            setNote('Spinning the wheel...', 'good');
            doSpin(true);
            return;
        }
        // Pending selections are never submitted automatically. Without a
        // booked round, keep the wheel moving without staking or changing balance.
        doDemoSpin();
    }

    function doDemoSpin() {
        // Unbooked spins are visual only and never produce a betting result.
        var visualWinningNumber = Math.floor(Math.random() * 37);
        setNote(state.pending.length
            ? 'Unbooked selections remain in your betslip. No stake has been taken.'
            : 'No bet booked; no stake has been taken.', '');
        spinWheel(visualWinningNumber, function () {
            finishDemoSpin(visualWinningNumber);
        }, true);
    }

    function finishDemoSpin(winningNumber) {
        state.spinning = false;
        state.isDemoSpin = false;
        resetWheel();
        // Show both the custom sector and standard roulette color without
        // presenting an unbooked spin as a settled bet.
        var col = colorOf(winningNumber);
        var parity = winningNumber === 0 ? 'none' : (winningNumber % 2 === 0 ? 'even' : 'odd');
        setNote('Pocket ' + winningNumber + ' (' + colorWord(sectorColorOf(winningNumber)) +
            ', ' + colorWord(col) + ' ' + parity +
            '). No bet was booked, so no stake was taken.', 'warn');
        if (getUser()) syncServerState();
        else resetCountdown();
    }

    function cleanClientSeed() {
        var saved = localStorage.getItem(CLIENT_SEED_KEY);
        if (saved) return saved;
        var seed = (Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10)).slice(0, 16);
        try { localStorage.setItem(CLIENT_SEED_KEY, seed); } catch (e) {}
        return seed;
    }

    function doSpin(animate) {
        var user = getUser();
        if (!user || !state.roundId) {
            // Nothing to spin against, so do not leave the clock parked on zero.
            resetCountdown();
            return;
        }

        post('/spin', { userId: user.id, roundId: state.roundId }).then(function (data) {
            if (!data || !data.success) {
                setNote((data && data.message) || 'Could not spin the wheel.', 'bad');
                // The clock was held at zero for this spin, so release it or the
                // auto-spin cycle never restarts.
                setBusy(false);
                resetWheel();
                resetCountdown();
                return;
            }
            data = normalizeSpinResult(data);
            if (!Number.isInteger(data.winningNumber) || data.winningNumber < 0 || data.winningNumber > 36) {
                setNote('The server returned an invalid spin result. Please retry.', 'bad');
                setBusy(false);
                resetWheel();
                return;
            }
            if (data.serverSeed) state.serverSeed = data.serverSeed;

if (animate && !state.spinning) {
                showPayoutPreview(data);
                spinWheel(data.winningNumber, function () {
                    finishSpin(data);
                }, false);
            } else {
                resetWheel();
                finishSpin(data);
            }
        }).catch(function (error) {
            console.error('Spin Win VR spin request failed:', error);
            setBusy(false);
            resetWheel();
            resetCountdown();
            setNote('Could not confirm the spin result. Checking for an active round...', 'warn');
            checkActiveRound();
        });
    }

    function normalizeSpinResult(data) {
        var number = Number(data.winningNumber);
        var color = ['red', 'black', 'green'].indexOf(data.color) !== -1
            ? data.color
            : (Number.isInteger(number) && number >= 0 && number <= 36 ? colorOf(number) : '');
        var sectorColor = ['red', 'black', 'green', 'blue', 'pink', 'purple', 'amber', 'orange', 'rose']
            .indexOf(data.sectorColor) !== -1
            ? data.sectorColor
            : (Number.isInteger(number) && number >= 0 && number <= 36 ? sectorColorOf(number) : '');
        var parity = ['even', 'odd', 'none'].indexOf(data.parity) !== -1
            ? data.parity
            : (number === 0 ? 'none' : (Number.isInteger(number) ? (number % 2 === 0 ? 'even' : 'odd') : ''));
        return Object.assign({}, data, {
            winningNumber: number,
            color: color,
            sectorColor: sectorColor,
            parity: parity
        });
    }

function showPayoutPreview(data) {
        // Show potential win from the armed bet (maxWin), not the actual spin result
        var potentialWin = 0;
        if (state.scored && state.scored.length) {
            potentialWin = state.scored[0].maxWin || 0;
        }
        if (!potentialWin || potentialWin <= 0) {
            setNote('Wheel spinning...', '');
            return;
        }
        setNote('Potential win: ' + fmt(potentialWin) + ' ETB', 'good');
    }

    function finishSpin(data) {
        state.serverSeed = data.serverSeed || state.serverSeed;
        state.lastSpinResult = data;
        if (data.roundId != null) state.lastSettledRoundId = data.roundId;
        // The /status endpoint does not return a balance, so a sync-driven
        // finish leaves it null and the wallet keeps its last known value
        // instead of being clobbered by a stale figure.
        if (typeof data.balance === 'number' && isFinite(data.balance)) {
            showBalance(data.balance);
        }
loadHistory();

        // Update MY_TICKET with win/lose results for this spin (briefly shown before clearing)
        state.scored = (data.results || []).map(function (r) {
            return {
                betType: r.betType, betValue: r.betValue, stake: r.stake,
                odds: r.odds, won: r.won, payout: r.payout,
                status: r.won ? 'won' : 'lost'
            };
        });
        renderTickets();

        var stakeTotal = data.stake != null ? data.stake
            : state.scored.reduce(function (sum, t) { return sum + t.stake; }, 0);
        if (data.won) {
            playWinSound();
            setNote('Win ' + fmt(data.payout) + ' ETB - pocket ' + data.winningNumber +
                ' (' + colorWord(data.sectorColor || data.color) + ', ' + colorWord(data.color) +
                ' ' + data.parity + '). Net: ' +
                (data.net > 0 ? '+' : '') + fmt(data.net || 0) + ' ETB.', 'good');
        } else {
            setNote('Pocket ' + data.winningNumber + ' - ' + colorWord(data.sectorColor || data.color) +
                ', ' + colorWord(data.color) + ' ' + data.parity + '. No win on ' +
                fmt(stakeTotal) + ' ETB.', 'bad');
        }

        if (el.fair) {
            el.fair.innerHTML =
                'Hash: <span class="sv-fair-hash">' + shorten(state.serverSeedHash) + '</span> ' +
                'Seed: <span class="sv-fair-hash">' + shorten(state.serverSeed) + '</span> ' +
                '<a href="#" class="sv-verify-link" onclick="return false">verify</a>';
            var link = el.fair.querySelector('.sv-verify-link');
            if (link) link.onclick = function (e) {
                e.preventDefault();
                verifyFairness();
            };
        }
        renderDrawId();

        // Add settled bets to history for WON/LOST tabs
        if (data.results && data.results.length) {
            var roundId = data.roundId;
            var winningNumber = data.winningNumber;
            data.results.forEach(function (r) {
                state.settledBets.unshift({
                    id: roundId,
                    winning_number: winningNumber,
                    bet_type: r.betType,
                    bet_value: r.betValue,
                    stake: r.stake,
                    won: r.won,
                    net: r.won ? r.payout - r.stake : -r.stake
                });
            });
            // Keep only last 100 settled bets
            if (state.settledBets.length > 100) state.settledBets = state.settledBets.slice(0, 100);
            // Re-render bet slip if on WON/LOST tab
            if (state.slipOpen && (state.slipTab === 'won' || state.slipTab === 'lost')) {
                renderSlipPop();
}
        }

        // The dialog opens itself on a win and waits behind a CONTINUE button on
        // a loss, so a losing round never blocks the next spin.
        if (data.won) {
            showWinCelebration(data);
        }

        setBusy(false);
        resetWheel();
        // Clear roundId so next bet creates a new round
        state.roundId = null;
        state.serverSeedHash = '';
        state.clientSeed = '';
        // Clear pending bets so the next spin requires explicit user action
        state.pending = [];
        // Clear scored bets from MY_TICKET - results are now in settledBets (WON/LOST tabs)
        state.scored = [];
        renderTickets();
        saveSlipState();
        syncServerState();
    }

    function colorWord(c) {
        return {
            red: '🔴 Red',
            black: '⚫ Black',
            green: '🟢 Green',
            blue: '🔵 Blue',
            pink: '🌸 Pink',
            purple: '🟣 Purple',
            amber: '🟠 Amber',
            orange: '🟠 Orange',
            rose: '🌹 Rose'
        }[c] || 'Unknown color';
    }

    function shorten(s) {
        if (!s) return '-';
        return s.length > 10 ? s.slice(0, 10) + '…' : s;
    }

    function verifyFairness() {
        if (!state.serverSeed || !state.clientSeed) {
            setNote('Seed not yet revealed.', 'warn');
            return;
        }
        fetch(API + '/verify?serverSeed=' + encodeURIComponent(state.serverSeed) +
            '&clientSeed=' + encodeURIComponent(state.clientSeed) +
            '&serverSeedHash=' + encodeURIComponent(state.serverSeedHash))
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (data && data.success) {
                    alert('Verified: wheel would land on ' + data.winningNumber +
                        ' (' + colorWord(data.color) + '). Fairness proof: ' + (data.hashMatches ? 'OK' : 'HASH MISMATCH'));
                } else {
                    alert((data && data.message) || 'Verification failed.');
                }
            });
}

// Win celebration popup - decorated animated version
    function showWinCelebration(data) {
        if (!el.winCelebration || !data || !data.won) return;
        var results = data.results && data.results.length ? data.results : [{
            betType: data.betType, betValue: data.betValue,
            stake: data.stake || 0, odds: data.odds, won: data.won, payout: data.payout || 0
        }];
        var winBets = results.filter(function (r) { return r.won; });
        var betLabels = winBets.map(function (r) { return betLabel(r.betType, r.betValue); }).join(', ');
        var winBreakdown = winBets.map(function (r) {
            return '<div class="sv-win-breakdown-row"><span>' + betLabel(r.betType, r.betValue) +
                ' · ' + fmt(r.stake) + ' ETB stake</span><strong>+' + fmt(r.payout) + ' ETB</strong></div>';
        }).join('');

        el.winCelebration.innerHTML = 
            '<div class="sv-win-inner">' +
            '<div class="sv-win-sparkles" aria-hidden="true"></div>' +
            '<div class="sv-win-icon">🎉</div>' +
            '<div class="sv-win-title">YOU WON!</div>' +
            '<div class="sv-win-pocket">Pocket ' + data.winningNumber + ' (' +
            colorWord(data.sectorColor || data.color) + ' · ' + colorWord(data.color) + ')</div>' +
            '<div class="sv-win-bets">' + betLabels + '</div>' +
            '<div class="sv-win-breakdown">' + winBreakdown + '</div>' +
            '<div class="sv-win-amount">' + fmt(data.payout || 0) + ' ETB</div>' +
            '<div class="sv-win-net">Net ' + (data.net > 0 ? '+' : '') + fmt(data.net || 0) + ' ETB</div>' +
            '<button class="sv-win-close" type="button">CONTINUE</button>' +
            '</div>';
        el.winCelebration.hidden = false;
        var closeButton = el.winCelebration.querySelector('.sv-win-close');
        if (closeButton) {
            closeButton.addEventListener('click', function () {
                el.winCelebration.hidden = true;
            });
            closeButton.focus();
        }
        
        // Create animated sparkles
        var sparklesContainer = el.winCelebration.querySelector('.sv-win-sparkles');
        if (sparklesContainer) {
            for (var i = 0; i < 12; i++) {
                var sparkle = document.createElement('div');
                sparkle.className = 'sv-sparkle';
                sparkle.style.setProperty('--i', i);
                sparkle.style.setProperty('--delay', (i * 0.1) + 's');
                sparklesContainer.appendChild(sparkle);
            }
        }
        
}

    function loadHistory() {
        var user = getUser();
        if (!user) return;
        api('/history/' + user.id + '?limit=50').then(function (data) {
            if (!data || !data.success) return;
            state.history = data.rounds || [];
            renderHistory();
        });
    }

    function renderHistory() {
        renderDrawId();
        renderCurrentDraw();
        renderDrawList();
        if (el.historyDrawer && !el.historyDrawer.hasAttribute('hidden')) renderHistoryDrawer();
        if (!el.historyList) return;
        var html = '';
        (state.history || []).slice(0, 8).forEach(function (r) {
            var col = colorOf(r.winning_number);
            var net = historyNet(r);
            html += '<div class="sv-history-row">' +
                '<span class="sv-h-num sv-h-' + col + '">' + r.winning_number + '</span>' +
                '<span class="sv-h-bet">' + betLabel(r.bet_type, r.bet_value) + '</span>' +
                '<span class="sv-history-result ' + (r.won ? 'sv-win' : 'sv-lose') + '">' +
                (net > 0 ? '+' : '') + fmt(net) + '</span>' +
                '</div>';
        });
        el.historyList.innerHTML = html || '<div class="sv-h-empty">No spins yet</div>';
    }

    function historyNet(round) {
        var stake = parseFloat(round.stake) || 0;
        var payout = parseFloat(round.payout) || 0;
        return round.won === 1 || round.won === true ? payout - stake : -stake;
    }

    // ---------- init ----------

function handleVisibilityChange() {
        if (document.hidden) {
            stopTimer();
            stopSync();
        } else {
            startTimer();
            startSync();
            syncServerState();
        }
    }

    function handlePageUnload(event) {
        if (!event.detail || event.detail.page !== 'spinwin-vr') return;
        stopTimer();
        stopSync();
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('pageUnload', handlePageUnload);
        window.removeEventListener('resize', drawWheel);
        window.removeEventListener('themeChanged', drawWheel);
        window.removeEventListener('walletUpdated', loadHistory);
    }

function init() {
        var root = document.getElementById('page-spinwin-vr');
        if (!root) return;
        if (root.dataset.svReady === '1') return;
        root.dataset.svReady = '1';

        var roots = document.querySelectorAll('#page-spinwin-vr');
        for (var i = 1; i < roots.length; i++) roots[i].remove();

        cacheElements();
        var savedSlip = loadSlipState();
        if (savedSlip) {
            state.betType = savedSlip.betType;
            state.betValue = savedSlip.betValue;
            state.pending = savedSlip.pending;
        }
        buildBetBoard();
        buildBlockBoard();
        buildNumberGrid();
        var storedStake = 5;
        try {
            storedStake = localStorage.getItem(STAKE_KEY) || storedStake;
        } catch (error) {
            console.warn('Could not read the previous Spin Win stake:', error);
        }
        setStake(savedSlip ? savedSlip.stake : storedStake);
        if (el.slipStake) el.slipStake.value = state.stake;
        selectBet(state.betType, state.betValue);
        setSoundOn(soundOn());
        drawWheel();
        renderTickets();
        renderCountdown();
        renderPayTable();
        renderDrawId();
        renderCurrentDraw();
        renderDrawList();

        window.addEventListener('pageUnload', handlePageUnload);
        if (!isLoggedIn()) {
            setNote('Log in to play.', 'warn');
            if (el.spinBtn) el.spinBtn.disabled = true;
            startTimer();
            return;
        }

loadConfig().then(function () {
            // The server's payout table is the source of truth for which colour
            // blocks exist, so rebuild the board once the config has landed.
            buildBlockBoard();
            drawWheel();
            // A block that was selected before the config arrived may not be
            // supported by this server; fall back to the default bet rather than
            // letting /bet reject it.
            if (state.betType && state.betType.indexOf('block') === 0 &&
                supportedBlocks().indexOf(parseInt(state.betType.replace('block', ''), 10)) === -1) {
                selectBet('red', null);
            }
            var user = getUser();
            if (user) state.balance = parseFloat(user.balance) || 0;
            if (el.balanceEl) el.balanceEl.textContent = fmt(state.balance) + ' ETB';
            renderPayTable();
            checkActiveRound();
            // Start sync only after config is loaded so pocketWinsServer has payouts.
            startSync();
            syncServerState();
        });

        // Restore the shared server countdown before starting the local display.
        syncInitialCountdown().then(function () {
            if (document.getElementById('page-spinwin-vr') === root) startTimer();
        });
        document.addEventListener('visibilitychange', handleVisibilityChange);

        // ---- bindings ----

        if (el.wheelCanvas) {
            el.wheelCanvas.addEventListener('click', handleWheelClick);
            el.wheelCanvas.addEventListener('mousemove', handleWheelMove);
            el.wheelCanvas.addEventListener('mouseleave', function () {
                el.wheelCanvas.style.cursor = 'default';
            });
        }

        if (el.betInput) {
            el.betInput.addEventListener('input', function () {
                setStake(this.value);
            });
            el.betInput.addEventListener('blur', function () {
                setStake(this.value);
                try { localStorage.setItem(STAKE_KEY, String(state.stake)); } catch (e) {}
            });
        }

        if (el.betBoard) {
            el.betBoard.addEventListener('click', function (e) {
                var btn = e.target.closest('.sv-bet-btn');
                if (!btn) return;
                selectBet(btn.dataset.bet, null);
                armTicket();
            });
        }

        if (el.blockBoard) {
            el.blockBoard.addEventListener('click', function (e) {
                var btn = e.target.closest('.sv-block-btn');
                if (!btn) return;
                selectBet(btn.dataset.bet, null);
                armTicket();
            });
        }

        if (el.numberGrid) {
            el.numberGrid.addEventListener('click', function (e) {
                var btn = e.target.closest('.sv-num-btn');
                if (!btn) return;
                selectBet('straight', parseInt(btn.dataset.num, 10));
                armTicket();
            });
        }

        if (el.betPresets) {
            el.betPresets.addEventListener('click', function (e) {
                var btn = e.target.closest('.sv-preset-btn');
                if (!btn) return;
                setStake(btn.dataset.preset);
            });
        }

        if (el.balanceEl) {
            el.balanceEl.addEventListener('click', function () {
                if (window.openFundModal && typeof window.openFundModal === 'function') {
                    window.openFundModal();
                } else {
                    window.location.hash = '#/fund';
                }
            });
        }

        if (el.soundBtn) el.soundBtn.addEventListener('click', function () {
            var enabled = !soundOn();
            setSoundOn(enabled);
            if (enabled) ensureAudio();
        });

        // Ticket queue
        if (el.armBtn) el.armBtn.addEventListener('click', function () {
            armTicket();
            renderCountdown();
        });
        if (el.clearTicketBtn) el.clearTicketBtn.addEventListener('click', clearTickets);

        // DRAW_ID paging
        if (el.drawPrev) el.drawPrev.addEventListener('click', function () {
            if (state.drawPage > 0) {
                state.drawPage -= 1;
                renderDrawList();
            }
        });
        if (el.drawNext) el.drawNext.addEventListener('click', function () {
            state.drawPage += 1;
            renderDrawList();
        });

        // BET_HISTORY drawer
        if (el.historyToggle) el.historyToggle.addEventListener('click', function () {
            toggleHistoryDrawer();
        });
        if (el.historyClose) el.historyClose.addEventListener('click', function () {
            toggleHistoryDrawer(false);
        });
        if (el.historyBackdrop) el.historyBackdrop.addEventListener('click', function () {
            toggleHistoryDrawer(false);
        });

        // Bet slip popup
        if (el.slipCircle) el.slipCircle.addEventListener('click', function () {
            state.slipOpen = !state.slipOpen;
            if (el.slipOverlay) el.slipOverlay.hidden = !state.slipOpen;
            if (state.slipOpen) {
                renderSlipTabs();
                renderSlipPop();
                loadSettledBets();
            }
        });
        if (el.slipCancel) el.slipCancel.addEventListener('click', function () {
            state.slipOpen = false;
            if (el.slipOverlay) el.slipOverlay.hidden = true;
        });
        if (el.slipClear) el.slipClear.addEventListener('click', function () {
            clearTickets();
            renderSlipPop();
        });
if (el.slipConfirm) el.slipConfirm.addEventListener('click', function () {
    placeSpinAndSpin().then(function (placed) {
        if (placed) {
            state.slipOpen = false;
            if (el.slipOverlay) el.slipOverlay.hidden = true;
        }
    });
});
        if (el.slipStake) {
            el.slipStake.addEventListener('input', function () {
                setStake(this.value);
                renderSlipPop();
            });
            el.slipStake.addEventListener('blur', function () {
                setStake(this.value);
                try { localStorage.setItem(STAKE_KEY, String(state.stake)); } catch (e) {}
                renderSlipPop();
            });
        }

        // Close the win dialog on Escape, but never while the wheel is moving.
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            if (el.historyDrawer && !el.historyDrawer.hasAttribute('hidden')) {
                toggleHistoryDrawer(false);
                return;
            }
            if (el.winCelebration && !el.winCelebration.hidden) {
                el.winCelebration.hidden = true;
            }
        });

        // Re-draw on resize so the canvas stays sharp.
        window.addEventListener('resize', drawWheel);
        window.addEventListener('themeChanged', drawWheel);

        window.removeEventListener('walletUpdated', loadHistory);
        window.addEventListener('walletUpdated', loadHistory);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

// Auth watcher: reloads the page when the signed-in account changes so the
// previous player's state can't leak through. Pages that use GameSession handle
// this themselves; this block is the fallback for pages that don't.
if (typeof SessionAuth !== 'undefined' && SessionAuth.onChange) {
    SessionAuth.onChange(function (leaving, entering) {
        if (leaving === entering) return;
        window.location.reload();
    });
}
