// Boom Mines - compact minesweeper betting game.
//
// The board, the mine layout and every payout live on the server. This file only
// renders what the API reports: which tile held a gem, what the multiplier is now
// worth, and whether the round paid out. The multiplier ladder shown in the
// paytable is the one the server published in /api/boom-mines/config, so the
// client cannot be used to argue about a price.

(function () {
    'use strict';

var TILE_COUNT = 25;
    var MAX_MINES = 24;
    var DEFAULT_MINES = 3;
    var API = '/api/boom-mines';
    var BET_PRESETS = [5, 10, 25, 50, 100, 250, 500, 1000];
    // A round result card stays up long enough to read the loss or win line.
    var OVERLAY_DELAY = 3500;
    var SOUND_KEY = 'bm_sound';

    var gameRTP = 95;
    var gameProfitMargin = 5;
    var gameWinAdjustment = 'medium';

    function loadGameRTPSettings() {
        fetch('/api/game-rtp/boom-mines')
            .then(res => res.json())
            .then(data => {
                if (data.success && data.settings) {
                    gameRTP = data.settings.rtp || 95;
                    gameProfitMargin = 100 - gameRTP;
                    gameWinAdjustment = data.settings.win_adjustment || 'medium';
                    console.log(`💣 Loaded Boom Mines RTP: ${gameRTP}%, Margin: ${gameProfitMargin}%, Adjustment: ${gameWinAdjustment}`);
                }
            })
            .catch(err => console.warn('Could not load game RTP settings:', err));
    }

    function getRTPMultiplier() {
        return gameRTP / 100;
    }

    function getWinAdjustmentMultiplier() {
        switch (gameWinAdjustment) {
            case 'very-easy': return 1.5;
            case 'easy': return 1.2;
            case 'medium': return 1.0;
            case 'hard': return 0.7;
            case 'very-hard': return 0.3;
            default: return 1.0;
        }
    }

    function getEffectiveMultiplier() {
        return getRTPMultiplier() * getWinAdjustmentMultiplier();
    }

    // ---------- sound ----------
    //
    // Three cues for a round: picking a gem, hitting a mine, and cashing out.
    // They are synthesised with Web Audio instead of shipped as files, so there
    // is nothing to download before the first tile can be opened. The context is
    // created lazily on the first gesture because browsers refuse to start audio
    // before one.

    var audioCtx = null;

    function soundOn() {
        try {
            return localStorage.getItem(SOUND_KEY) !== 'off';
        } catch (e) {
            return true;
        }
    }

    function setSoundOn(on) {
        try {
            localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
        } catch (e) { /* private mode: the session just keeps the old setting */ }
        state.sound = !!on;
        if (el.soundBtn) {
            el.soundBtn.textContent = on ? 'SOUND ON' : 'SOUND OFF';
            el.soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
    }

    function ensureAudio() {
        if (!soundOn()) return null;
        var Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        if (!audioCtx) {
            try {
                audioCtx = new Ctor();
            } catch (e) {
                return null;
            }
        }
        // Autoplay policy leaves the context suspended until a real gesture.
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
        // A short fade in and out: a raw gate on the gain clicks audibly.
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(at);
        osc.stop(at + duration + 0.02);
    }

    // A gem: a bright two-note blip that rises slightly with each pick.
    function playPickSound(gemIndex) {
        var step = Math.min(gemIndex || 0, 12);
        var base = 720 * Math.pow(1.035, step);
        playTone(base, 0, 0.13, 'sine', 0.16);
        playTone(base * 1.5, 0.045, 0.11, 'sine', 0.09);
    }

    // A mine: a filtered noise burst over a falling low tone.
    function playBoomSound() {
        var ctx = ensureAudio();
        if (!ctx) return;
        var length = Math.floor(ctx.sampleRate * 0.38);
        var buffer = ctx.createBuffer(1, length, ctx.sampleRate);
        var samples = buffer.getChannelData(0);
        for (var i = 0; i < length; i++) {
            // Decaying white noise, which is what reads as an explosion.
            samples[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.2);
        }
        var src = ctx.createBufferSource();
        src.buffer = buffer;
        var filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 850;
        var gain = ctx.createGain();
        gain.gain.value = 0.32;
        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start();
        playTone(170, 0, 0.42, 'sawtooth', 0.2);
        playTone(70, 0.03, 0.5, 'sine', 0.26);
    }

    // Cashing out: a rising major arpeggio.
    function playWinSound() {
        var notes = [523.25, 659.25, 783.99, 1046.5];
        for (var i = 0; i < notes.length; i++) {
            playTone(notes[i], i * 0.085, 0.3, 'triangle', 0.15);
        }
    }

    var state = {
        config: null,
        mines: DEFAULT_MINES,
        roundId: null,
        betAmount: 0,
        revealed: {},
        active: false,
        busy: false,
        multiplier: 0,
        payout: 0,
        serverSeedHash: '',
        clientSeed: '',
        // Released by the server only once the round has ended.
        serverSeed: '',
        overlayTimer: null,
        sound: true
    };

    var el = {};

    function $(id) {
        return document.getElementById(id);
    }

    function cacheElements() {
        el.grid = $('bmGrid');
        el.minesRow = $('bmMinesRow');
        el.minesValue = $('bmMinesValue');
        el.betAmount = $('bmBetAmount');
        el.presets = $('bmPresets');
        el.playBtn = $('bmPlayBtn');
        el.playCost = $('bmPlayCost');
        el.cashBtn = $('bmCashBtn');
        el.cashValue = $('bmCashValue');
        el.note = $('bmNote');
        el.boardMsg = $('bmBoardMsg');
        el.payTable = $('bmPayTable');
        el.payPanel = el.payTable ? el.payTable.closest('.bm-panel') : null;
        el.payToggle = $('bmPayToggle');
        el.history = $('bmHistory');
        el.historyList = $('bmHistoryList');
        el.overlay = $('bmOverlay');
        el.overlayTitle = $('bmOverlayTitle');
        el.overlaySub = $('bmOverlaySub');
        el.overlayAmount = $('bmOverlayAmount');
        el.overlayStats = $('bmOverlayStats');
        el.statMines = $('bmStatMines');
        el.statGems = $('bmStatGems');
        el.statMult = $('bmStatMult');
        el.statStake = $('bmStatStake');
        el.statWin = $('bmStatWin');
        el.roundTag = $('bmRoundTag');
        el.status = $('bmStatus');
        el.fairHash = $('bmFairHash');
        el.fairSeed = $('bmFairSeed');
        el.soundBtn = $('bmSoundBtn');
        el.balanceDialog = $('bmBalanceDialog');
        el.balanceRows = $('bmBalanceRows');
        el.balanceClose = $('bmBalanceClose');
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

    // The header balance is painted by components/universal-wallet.js, but the
    // round body also needs the number it just got back from the API, so the
    // local mirror is updated here as well.
    function showBalance(value) {
        if (typeof value !== 'number' || !isFinite(value)) return;
        var user = getUser();
        if (user) {
            user.balance = value;
            sessionStorage.setItem('currentUser', JSON.stringify(user));
        }
        if (window.universalWallet && typeof window.universalWallet.setBalance === 'function') {
            window.universalWallet.setBalance(value);
        }
        window.dispatchEvent(new Event('walletUpdated'));
    }

    function fmt(value) {
        return (Math.round((Number(value) || 0) * 100) / 100).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    function setNote(text, kind) {
        if (!el.note) return;
        el.note.textContent = text || '';
        el.note.className = 'bm-note' + (kind ? ' ' + kind : '');
    }

    // ---------- api ----------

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

    // ---------- build ----------

    function buildGrid() {
        var frag = document.createDocumentFragment();
        for (var i = 0; i < TILE_COUNT; i++) {
            var tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'bm-tile';
            tile.dataset.tile = String(i);
            tile.textContent = '?';
            tile.setAttribute('aria-label', 'Tile ' + (i + 1));
            frag.appendChild(tile);
        }
        el.grid.innerHTML = '';
        el.grid.appendChild(frag);
    }

    function buildMineRow() {
        var frag = document.createDocumentFragment();
        for (var m = 1; m <= MAX_MINES; m++) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bm-mine-btn';
            btn.dataset.mines = String(m);
            btn.textContent = String(m);
            btn.setAttribute('aria-label', m + ' mines');
            frag.appendChild(btn);
        }
        el.minesRow.innerHTML = '';
        el.minesRow.appendChild(frag);
    }

    function buildPresets() {
        var frag = document.createDocumentFragment();
        for (var i = 0; i < BET_PRESETS.length; i++) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bm-preset-btn';
            btn.dataset.preset = String(BET_PRESETS[i]);
            btn.textContent = String(BET_PRESETS[i]);
            frag.appendChild(btn);
        }
        el.presets.innerHTML = '';
        el.presets.appendChild(frag);
    }

    // ---------- render ----------

    function safeTiles() {
        return TILE_COUNT - state.mines;
    }

    // state.revealed maps a tile index to 'gem' or 'mine', so anything that is
    // not a mine counts toward the payout.
    function gemsFound() {
        var count = 0;
        for (var key in state.revealed) {
            if (Object.prototype.hasOwnProperty.call(state.revealed, key) && state.revealed[key] !== 'mine') count++;
        }
        return count;
    }

    function renderMines() {
        el.minesRow.querySelectorAll('.bm-mine-btn').forEach(function (btn) {
            var selected = parseInt(btn.dataset.mines, 10) === state.mines;
            btn.classList.toggle('active', selected);
            btn.disabled = state.active;
        });
        if (el.minesValue) el.minesValue.textContent = String(state.mines);
        if (el.payToggle) el.payToggle.textContent = state.mines + ' MINES';
    }

    // Phones only: the paytable starts folded. Whether it is actually hidden is
    // decided in CSS, which keeps it open on desktop regardless of this state.
    function setPaytableOpen(open) {
        if (el.payPanel) el.payPanel.classList.toggle('expanded', !!open);
        if (el.payToggle) el.payToggle.classList.toggle('on', !!open);
    }

    // Single source of truth for the phone breakpoint, shared by the paytable
    // fold and the live-round button swap.
    function isPhoneLayout() {
        return window.matchMedia('(max-width: 700px)').matches;
    }

    function renderPaytable() {
        if (!el.payTable) return;
        var row = (state.config && state.config.payout && state.config.payout[state.mines]) || [];
        var picks = gemsFound();
        var frag = document.createDocumentFragment();
        for (var i = 0; i < row.length; i++) {
            var cell = document.createElement('div');
            // Picks are shown for the count the player is on and the count one
            // above it, because the next tap is the only one that pays.
            cell.className = 'bm-pay-cell' + ((i + 1 === picks || i + 1 === picks + 1) && state.active ? ' reached' : '');
            var picksEl = document.createElement('span');
            picksEl.className = 'bm-pay-picks';
            picksEl.textContent = (i + 1) + ' gem' + (i === 0 ? '' : 's');
            var multEl = document.createElement('span');
            multEl.className = 'bm-pay-mult';
            multEl.textContent = row[i] + 'x';
            cell.appendChild(picksEl);
            cell.appendChild(multEl);
            frag.appendChild(cell);
        }
        el.payTable.innerHTML = '';
        el.payTable.appendChild(frag);
    }

    function renderGrid() {
        el.grid.querySelectorAll('.bm-tile').forEach(function (tile) {
            var index = parseInt(tile.dataset.tile, 10);
            tile.classList.remove('bm-gem', 'bm-mine', 'bm-hit', 'bm-pop');
            var known = Object.prototype.hasOwnProperty.call(state.revealed, String(index));
            if (known) {
                if (state.revealed[String(index)] === 'mine') {
                    tile.classList.add('bm-mine');
                    tile.textContent = '\u{1F4A3}';
                } else {
                    tile.classList.add('bm-gem');
                    tile.textContent = '\u{1F48E}';
                }
            } else {
                tile.textContent = '?';
            }
            // A tile can be tapped only while a round is live, the tile has not
            // been opened yet, and no other reveal is in flight. The layout is
            // not public mid-round, so nothing can be shown as a mine until the
            // server has ended the round.
            if (state.busy) tile.disabled = true;
            else if (state.active) tile.disabled = known;
            else tile.disabled = true;
        });
    }

function renderStats() {
        var found = gemsFound();
        var safe = safeTiles();
        if (el.statMines) el.statMines.textContent = String(state.mines);
        if (el.statGems) el.statGems.textContent = found + '/' + safe;
        if (el.statMult) el.statMult.textContent = (state.multiplier || 0).toFixed(2) + 'x';
        if (el.statStake) el.statStake.textContent = state.betAmount ? fmt(state.betAmount) + ' ETB' : '0 ETB';
        if (el.statWin) {
            var baseWin = state.active && found > 0
                ? (parseFloat(el.betAmount.value) || 0) * (state.multiplier || 0)
                : 0;
            var effectiveWin = baseWin * getEffectiveMultiplier();
            el.statWin.textContent = fmt(effectiveWin) + ' ETB';
        }
    }

    // Single source of truth for the stake. The input, the PLACE BET label and the
    // bet request all read from here, so the advertised amount can never drift
    // from the amount actually sent. The floor is the 5 ETB minimum, and the
    // server's configured range wins when it is stricter.
    function minStake() {
        if (state.config && state.config.minBet > 5) return state.config.minBet;
        return 5;
    }

    function maxStake() {
        if (state.config && state.config.maxBet > 0) return state.config.maxBet;
        return Infinity;
    }

    function parseStake() {
        var value = parseFloat(el.betAmount.value);
        if (!isFinite(value) || value < 0) value = minStake();
        if (value < minStake()) value = minStake();
        if (value > maxStake()) value = maxStake();
        return value;
    }

    function setStake(value) {
        el.betAmount.value = String(value);
        renderStats();
        renderBetState();
    }

    function renderBetState() {
        if (el.playBtn) {
            var locked = state.active || state.busy;
            el.playBtn.disabled = locked || !isLoggedIn();
            // On phones the docked bar is height-constrained, so a live round
            // shows CASH OUT alone. Desktop keeps the disabled button in place,
            // where removing it would leave a gap before CASH OUT appears.
            el.playBtn.hidden = locked && isPhoneLayout();
        }
        // The button advertises the stake it will actually place. This used to
        // be hardcoded in the markup, so it kept reading "10 ETB" after the
        // player typed or tapped any other amount.
        if (el.playCost) el.playCost.textContent = fmt(parseStake()) + ' ETB';
        if (el.cashBtn) {
            // Cash out only exists once a gem is on the board: before the first
            // reveal the multiplier is 0 and there is nothing to collect.
            var canCash = state.active && gemsFound() > 0 && !state.busy;
            el.cashBtn.hidden = !canCash;
            el.cashBtn.disabled = !canCash;
if (canCash) {
                var baseWin = (parseFloat(el.betAmount.value) || 0) * (state.multiplier || 0);
                var effectiveWin = baseWin * getEffectiveMultiplier();
                el.cashValue.textContent = fmt(effectiveWin) + ' ETB';
            }
        }
        if (el.betAmount) el.betAmount.disabled = state.active || state.busy;
        if (el.minesRow) {
            el.minesRow.querySelectorAll('.bm-mine-btn').forEach(function (btn) {
                btn.disabled = state.active || state.busy;
            });
        }
    }

    function renderFair() {
        if (el.fairHash) el.fairHash.textContent = state.serverSeedHash || '-';
        if (el.fairSeed) {
            el.fairSeed.textContent = state.clientSeed
                ? 'seed ' + state.clientSeed + (state.serverSeed ? ' / ' + state.serverSeed.slice(0, 24) + '...' : '')
                : 'hidden until the round ends';
        }
    }

    function renderAll() {
        renderMines();
        renderPaytable();
        renderGrid();
        renderStats();
        renderBetState();
        renderFair();
        if (el.roundTag) el.roundTag.textContent = state.roundId ? 'ROUND ' + state.roundId : 'NO ROUND';
    }

    // ---------- round control ----------

    function resetRound() {
        state.roundId = null;
        state.betAmount = 0;
        state.revealed = {};
        state.active = false;
        state.multiplier = 0;
        state.payout = 0;
        state.serverSeedHash = '';
        state.clientSeed = '';
        state.serverSeed = '';
        if (el.status) el.status.textContent = 'ready — place your bet';
        if (el.boardMsg) el.boardMsg.textContent = 'Tap any tile to open it. Every gem raises the multiplier.';
    }

    // Hands the finished board back to the player: the server has already
    // settled the wallet, so this only restores what the round looked like.
    // The round id is cleared so the tag returns to NO ROUND and the bet form
    // becomes usable again, while the revealed tiles stay on the board.
    function finishRound(mines) {
        state.active = false;
        state.roundId = null;
        if (mines && mines.length) {
            for (var i = 0; i < mines.length; i++) {
                var key = String(mines[i]);
                // A mine the player never tapped is still marked, so the field
                // reads as a finished board rather than a half-revealed one.
                if (!Object.prototype.hasOwnProperty.call(state.revealed, key)) {
                    state.revealed[key] = 'mine';
                }
            }
        }
        renderAll();
    }

    function showOverlay(title, sub, amount, amountClass, stats) {
        if (!el.overlay) return;
        el.overlayTitle.textContent = title;
        el.overlayTitle.className = 'bm-overlay-head' + (amountClass ? ' ' + amountClass : '');
        el.overlaySub.textContent = sub;
        el.overlayAmount.textContent = amount;
        el.overlayStats.innerHTML = (stats || []).map(function (s) {
            return '<span>' + s + '</span>';
        }).join('');
        el.overlay.hidden = false;
        if (state.overlayTimer) clearTimeout(state.overlayTimer);
        state.overlayTimer = setTimeout(function () {
            if (el.overlay) el.overlay.hidden = true;
        }, OVERLAY_DELAY);
    }

    function closeOverlay() {
        if (el.overlay) el.overlay.hidden = true;
        if (state.overlayTimer) {
            clearTimeout(state.overlayTimer);
            state.overlayTimer = null;
        }
    }

    // Insufficient balance is shown as a dialog rather than a note line, and it
    // stays until dismissed: the player cannot bet, so auto-hiding it after a
    // few seconds would leave them staring at a dead PLACE BET button.
    function showBalanceDialog(stake, balance) {
        if (!el.balanceDialog) return;
        var short = Math.max(0, stake - (parseFloat(balance) || 0));
        var rows = [
            { label: 'STAKE', value: fmt(stake) + ' ETB' },
            { label: 'BALANCE', value: fmt(balance) + ' ETB' },
            { label: 'SHORT BY', value: fmt(short) + ' ETB', short: true }
        ];
        el.balanceRows.innerHTML = rows.map(function (r) {
            return '<div class="bm-balance-row' + (r.short ? ' short' : '') + '">' +
                '<span>' + r.label + '</span><span>' + r.value + '</span></div>';
        }).join('');
        setNote('Not enough balance for this bet.', 'bad');
        el.balanceDialog.hidden = false;
        playBoomSound();
        if (el.balanceClose) el.balanceClose.focus();
    }

    function closeBalanceDialog() {
        if (el.balanceDialog) el.balanceDialog.hidden = true;
    }

    // ---------- api actions ----------

    function loadConfig() {
        return api('/config').then(function (data) {
            if (!data || !data.success) {
                setNote('Could not reach the game server. Try again.', 'bad');
                return;
            }
            state.config = data;
            el.betAmount.min = String(minStake());
            el.betAmount.max = String(maxStake());
            // Normalise whatever the markup shipped with, and refresh the button
            // so its amount matches the field before the first tap.
            setStake(parseStake());
            // The published ladder only goes up to the last gem the board has.
            if (data.maxMines && data.maxMines < MAX_MINES) MAX_MINES = data.maxMines;
            renderMines();
            renderPaytable();
        }).catch(function () {
            setNote('Could not reach the game server. Try again.', 'bad');
        });
    }

    // A refresh must not cost the player their board, so an unfinished round is
    // looked up on load and drawn back.
    function restoreRound() {
        var user = getUser();
        if (!user) return Promise.resolve();
        return api('/active/' + user.id).then(function (data) {
            if (!data || !data.success || !data.roundId) return;
            return loadRound(data.roundId);
        }).catch(function () { /* nothing in play */ });
    }

    function loadRound(roundId) {
        var user = getUser();
        if (!user) return Promise.resolve();
        return api('/round/' + roundId + '?userId=' + user.id).then(function (data) {
            if (!data || !data.success) return;
            applyRoundState(data);
        }).catch(function () { /* nothing in play */ });
    }

    function applyRoundState(data) {
        state.roundId = data.roundId;
        state.mines = data.mineCount;
        state.betAmount = data.betAmount;
        state.active = data.status === 'active';
        state.revealed = {};
        (data.revealed || []).forEach(function (index) { state.revealed[String(index)] = 'gem'; });
        state.multiplier = state.active ? (data.gemsFound > 0 ? data.multiplier : 0) : (data.multiplier || 0);
        state.payout = data.payout || 0;
        state.serverSeedHash = data.serverSeedHash || '';
        state.clientSeed = data.clientSeed || '';
        state.serverSeed = data.serverSeed || '';
        if (data.balance !== undefined) showBalance(data.balance);
        if (!state.active && data.mines) {
            finishRound(data.mines);
        } else {
            renderAll();
        }
    }

    function placeBet() {
        if (state.busy || state.active) return;
        var user = getUser();
        if (!user) {
            setNote('Log in to play.', 'warn');
            return;
        }

        var amount = parseFloat(el.betAmount.value) || 0;
        if (!(amount > 0)) {
            setNote('Enter a valid stake.', 'bad');
            return;
        }
        if (state.config) {
            if (amount < minStake()) {
                setNote('Minimum bet is ' + fmt(minStake()) + ' ETB.', 'bad');
                return;
            }
            if (amount > maxStake()) {
                setNote('Maximum bet is ' + fmt(maxStake()) + ' ETB.', 'bad');
                return;
            }
        }

        state.busy = true;
        renderBetState();
        setNote('Placing bet...', '');

        post('/bet', { userId: user.id, betAmount: amount, mineCount: state.mines })
            .then(function (data) {
                state.busy = false;
                if (!data || !data.success) {
                    if (data && data.error === 'INSUFFICIENT_BALANCE') {
                        // A missing balance is the one bet failure that needs a
                        // dialog: the round cannot start at all, and the player
                        // has to see how much is short.
                        showBalanceDialog(amount, user.balance);
                    } else {
                        setNote((data && data.message) || 'Could not place the bet.', 'bad');
                    }
                    renderBetState();
                    return;
                }
                state.roundId = data.roundId;
                state.betAmount = data.betAmount;
                state.mines = data.mineCount;
                state.revealed = {};
                state.active = true;
                state.multiplier = 0;
                state.payout = 0;
                state.serverSeedHash = data.serverSeedHash;
                state.clientSeed = data.clientSeed;
                state.serverSeed = '';
                el.betAmount.value = String(data.betAmount);
                showBalance(data.balance);
                if (el.status) el.status.textContent = 'round ' + data.roundId + ' — open a tile';
                if (el.boardMsg) el.boardMsg.textContent = 'The field is set. ' + data.safeTiles + ' gems are hidden in 25 tiles.';
                setNote('Bet placed. Open a tile to start.', 'good');
                renderAll();
            })
            .catch(function () {
                state.busy = false;
                setNote('Server unreachable. Try again.', 'bad');
                renderBetState();
            });
    }

    function revealTile(index) {
        if (state.busy || !state.active) return;
        var user = getUser();
        if (!user) return;

        state.busy = true;
        renderGrid();
        renderBetState();

        post('/reveal', { userId: user.id, roundId: state.roundId, tile: index })
            .then(function (data) {
                state.busy = false;
                if (!data || !data.success) {
                    setNote((data && data.message) || 'Could not open that tile.', 'bad');
                    // A round that has ended underneath the client (expired tab,
                    // second device) must not stay clickable.
                    restoreRound();
                    return;
                }

                if (data.isMine) {
                    state.revealed[String(index)] = 'mine';
                    state.serverSeed = data.serverSeed || '';
                    var hitTile = el.grid.querySelector('[data-tile="' + index + '"]');
                    if (hitTile) hitTile.classList.add('bm-hit');
                    finishRound(data.mines);
                    showBalance(data.balance);
                    playBoomSound();
                    setNote('Boom. That tile was a mine.', 'bad');
                    showOverlay('BOOM', 'mine on tile ' + (index + 1), '-' + fmt(data.betAmount) + ' ETB', null, [
                        'gems: ' + data.gemsFound,
                        'multi: ' + fmt(data.multiplier) + 'x'
                    ]);
                    loadHistory();
                    return;
                }

                state.revealed[String(index)] = 'gem';
                var tile = el.grid.querySelector('[data-tile="' + index + '"]');
                if (tile) tile.classList.add('bm-pop');

                // Opening the last gem clears the board and pays out, so that is
                // the win cue rather than a pick.
                if (data.cashedOut) {
                    playWinSound();
                } else {
                    playPickSound(gemsFound());
                }

                // The server pays out on its own when the last gem is opened, so
                // that case arrives here as a cash-out result rather than a plain
                // reveal.
                if (data.cashedOut) {
                    state.serverSeed = data.serverSeed || '';
                    finishRound(data.mines);
                    showBalance(data.balance);
                    setNote('Board cleared. ' + fmt(data.payout) + ' ETB paid out.', 'good');
                    showOverlay('CLEARED', data.auto ? 'every gem found' : 'cashed out', '+' + fmt(data.payout) + ' ETB', 'win', [
                        'gems: ' + data.gemsFound,
                        'multi: ' + fmt(data.multiplier) + 'x'
                    ]);
                    loadHistory();
                    return;
                }

                state.multiplier = data.multiplier || 0;
                if (el.status) el.status.textContent = 'round ' + state.roundId + ' — ' + data.revealedCount + ' gems';
                setNote('Gem found. ' + fmt(data.multiplier) + 'x on the board.', 'good');
                renderAll();
            })
            .catch(function () {
                state.busy = false;
                setNote('Server unreachable. Try again.', 'bad');
                renderAll();
            });
    }

    function cashOut() {
        if (state.busy || !state.active) return;
        var user = getUser();
        if (!user) return;

        state.busy = true;
        renderBetState();
        setNote('Cashing out...', '');

        post('/cashout', { userId: user.id, roundId: state.roundId })
            .then(function (data) {
                state.busy = false;
                if (!data || !data.success) {
                    setNote((data && data.message) || 'Could not cash out.', 'bad');
                    restoreRound();
                    return;
                }
                state.serverSeed = data.serverSeed || '';
                finishRound(data.mines);
                showBalance(data.balance);
                if (data.empty) {
                    setNote('Round closed with no gems.', 'warn');
                    playBoomSound();
                    showOverlay('CLOSED', 'no gems opened', '0.00 ETB', null, ['stake: ' + fmt(data.betAmount) + ' ETB']);
                } else {
                    setNote('Cashed out ' + fmt(data.payout) + ' ETB.', 'good');
                    playWinSound();
                    showOverlay('CASHED OUT', data.gemsFound + ' gems found', '+' + fmt(data.payout) + ' ETB', 'win', [
                        'multi: ' + fmt(data.multiplier) + 'x',
                        'stake: ' + fmt(data.betAmount) + ' ETB'
                    ]);
                }
                loadHistory();
            })
            .catch(function () {
                state.busy = false;
                setNote('Server unreachable. Try again.', 'bad');
                renderBetState();
            });
    }

    function loadHistory() {
        var user = getUser();
        if (!user || !el.historyList) return;
        api('/history/' + user.id + '?limit=25').then(function (data) {
            if (!data || !data.success) return;
            var rows = data.rounds || [];
            if (!rows.length) {
                el.historyList.innerHTML = '<div class="bm-history-empty">no rounds played yet</div>';
                return;
            }
            var html = rows.map(function (r) {
                var won = parseFloat(r.payout) > 0;
                return '<div class="bm-history-row">' +
                    '<span>#' + r.id + '</span>' +
                    '<span>' + r.mine_count + ' mines</span>' +
                    '<span>' + fmt(r.bet_amount) + ' ETB</span>' +
                    '<span class="' + (won ? 'bm-history-win' : 'bm-history-loss') + '">' +
                    (won ? '+' + fmt(r.payout) : '-') + '</span>' +
                    '</div>';
            }).join('');
            el.historyList.innerHTML = html;
        }).catch(function () { /* history is not worth an error banner */ });
    }

    // ---------- events ----------

    // Named handler for the document-level listener below: the router reloads
    // this script on every visit to the route while document listeners survive,
    // so an anonymous handler would apply the stake buttons twice.
    function onStakeModeClick(e) {
        var btn = e.target.closest('[data-bet]');
        if (!btn) return;
        var current = parseFloat(el.betAmount.value) || 0;
        var mode = btn.dataset.bet;
        if (mode === 'half') current = Math.floor(current / 2);
        else if (mode === 'double') current = current * 2;
        else if (mode === 'max') {
            var user = getUser();
            current = Math.floor(user ? parseFloat(user.balance) || 0 : 0);
            if (state.config && current > state.config.maxBet) current = state.config.maxBet;
        }
        if (state.config && current < minStake()) current = minStake();
        if (current > maxStake()) current = maxStake();
        setStake(current);
    }

    function bindEvents() {
        el.grid.addEventListener('click', function (e) {
            var tile = e.target.closest('.bm-tile');
            if (!tile) return;
            revealTile(parseInt(tile.dataset.tile, 10));
        });

        el.minesRow.addEventListener('click', function (e) {
            var btn = e.target.closest('.bm-mine-btn');
            if (!btn || state.active || state.busy) return;
            state.mines = parseInt(btn.dataset.mines, 10);
            renderMines();
            // The status strip reads state.mines too, so it has to be redrawn
            // here as well or it keeps showing the previous mine count.
            renderStats();
            renderPaytable();
        });

        el.presets.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-preset]');
            if (!btn) return;
            setStake(btn.dataset.preset);
        });

        el.playBtn.addEventListener('click', placeBet);
        el.cashBtn.addEventListener('click', cashOut);

        // While typing, only the label is clamped: rewriting the field mid-keystroke
        // would fight the player, but PLACE BET still has to advertise a stake
        // the server will accept.
        el.betAmount.addEventListener('input', function () {
            renderStats();
            renderBetState();
        });
        // Leaving the field normalises it to the nearest allowed amount, so the
        // 5 ETB minimum is enforced rather than just reported.
        el.betAmount.addEventListener('blur', function () {
            setStake(parseStake());
        });

        document.removeEventListener('click', onStakeModeClick);
        document.addEventListener('click', onStakeModeClick);

        $('bmHistoryToggle').addEventListener('click', function () {
            el.history.hidden = !el.history.hidden;
            if (!el.history.hidden) loadHistory();
        });
        $('bmHistoryClose').addEventListener('click', function () {
            el.history.hidden = true;
        });
        $('bmOverlayClose').addEventListener('click', closeOverlay);

        if (el.balanceClose) el.balanceClose.addEventListener('click', closeBalanceDialog);

        if (el.soundBtn) {
            el.soundBtn.addEventListener('click', function () {
                setSoundOn(!soundOn());
            });
        }
        // Reflect the stored preference before anything can make a noise.
        setSoundOn(soundOn());
        $('bmFairToggle').addEventListener('click', function () {
            var fair = $('bmFair');
            if (fair) fair.hidden = !fair.hidden;
        });

        if (el.payToggle) {
            el.payToggle.addEventListener('click', function () {
                setPaytableOpen(!el.payPanel.classList.contains('expanded'));
            });
            // Phones only: start collapsed, since the status strip already shows
            // the live multiplier. Resize across the breakpoint re-applies this.
            if (isPhoneLayout()) setPaytableOpen(false);
        }

        window.removeEventListener('walletUpdated', onWalletUpdated);
        window.addEventListener('walletUpdated', onWalletUpdated);
    }

    function onWalletUpdated() {
        renderStats();
        renderBetState();
    }

    // ---------- init ----------

function init() {
        loadGameRTPSettings();
        var root = document.getElementById('page-boom-mines');
        if (!root) return;

        // The grid and the mine buttons are generated here, so a second init on
        // the same markup would build them twice.
        if (root.dataset.bmReady === '1') return;
        root.dataset.bmReady = '1';

        // A double injection can also leave more than one copy of the page in
        // the document; keep the first and drop the rest.
        var roots = document.querySelectorAll('#page-boom-mines');
        for (var i = 1; i < roots.length; i++) roots[i].remove();

        cacheElements();
        buildGrid();
        buildMineRow();
        buildPresets();
        resetRound();
        bindEvents();
        renderAll();

        if (!isLoggedIn()) {
            setNote('Log in to play.', 'warn');
            return;
        }

        loadConfig().then(restoreRound);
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
