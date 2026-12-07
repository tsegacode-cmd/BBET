(function () {
    const letters = ['B', 'I', 'N', 'G', 'O'];
    const BINGO_CALL_INTERVAL_SECONDS = 1;
    const bingoNumberAudioSpeed = Math.max(
        0.5,
        Math.min(2, Math.round((3.9 / BINGO_CALL_INTERVAL_SECONDS) * 10) / 10)
    );

    function showMessage(message, won, gameType, prizeAmount) {
        const existing = document.getElementById('sharedRoomGameMessage');
        if (existing) existing.remove();
        const overlay = document.createElement('div');
        overlay.id = 'sharedRoomGameMessage';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,.78);display:flex;align-items:center;justify-content:center;padding:20px;';
        const panel = document.createElement('div');
        panel.style.cssText = `max-width:420px;width:100%;padding:28px;border:2px solid ${won ? '#23d18b' : '#ff6464'};border-radius:16px;background:#10162b;color:#fff;text-align:center;box-shadow:0 12px 40px rgba(0,0,0,.5);`;
        const heading = document.createElement('h2');
        heading.textContent = won
            ? 'YOU ARE THE WINNER!'
            : gameType === 'spinwin' ? 'Spin finished' : 'Round finished';
        heading.style.color = won ? '#23d18b' : '#ff8585';
        const body = document.createElement('p');
        body.textContent = message;
        const amount = Number(prizeAmount);
        const prize = document.createElement('p');
        if (won && Number.isFinite(amount)) {
            prize.textContent = `You won ${amount.toLocaleString()} ETB`;
            prize.style.cssText = 'margin:12px 0;font-size:1.5rem;font-weight:800;color:#ffd43b;';
        }
        const close = document.createElement('button');
        close.textContent = 'Back to rooms (3s)';
        close.style.cssText = 'margin-top:12px;padding:10px 18px;border:0;border-radius:8px;background:#ffd43b;color:#101010;font-weight:700;cursor:pointer;';
        const roomRoutes = { bingo: '/bingo', speedBingo: '/speed-bingo', spinwin: '/spinwin' };
        const returnToRooms = () => {
            window.location.href = roomRoutes[gameType] || '/';
        };
        close.addEventListener('click', () => {
            returnToRooms();
        });
        panel.append(heading);
        if (prize.textContent) panel.append(prize);
        panel.append(body, close);
        overlay.appendChild(panel);
        document.body.appendChild(overlay);
        window.setTimeout(returnToRooms, 3000);
    }

    function showClaimMessage(message) {
        const notice = document.createElement('div');
        notice.textContent = message;
        notice.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:20001;padding:12px 18px;border-radius:9px;background:#a53131;color:#fff;font-weight:700;box-shadow:0 5px 18px rgba(0,0,0,.35);';
        document.body.appendChild(notice);
        setTimeout(() => notice.remove(), 3500);
    }

    function updateWalletBalance(balance) {
        const newBalance = Number(balance);
        if (!Number.isFinite(newBalance)) return;

        let currentUser = {};
        try {
            currentUser = JSON.parse(sessionStorage.getItem('currentUser')
                || localStorage.getItem('currentUser') || '{}');
        } catch (error) {
            console.error('Could not update the saved player balance:', error);
            return;
        }
        if (!currentUser.id) return;

        currentUser.balance = newBalance;
        sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
        localStorage.setItem('currentUser', JSON.stringify(currentUser));
        if (window.universalWallet) window.universalWallet.setBalance(newBalance);

        const walletAmount = document.getElementById('walletAmount');
        if (walletAmount) {
            if (typeof window.setWalletAmount === 'function') {
                window.setWalletAmount(walletAmount, newBalance);
            } else {
                const formattedBalance = window.formatWalletBalance
                    ? window.formatWalletBalance(newBalance)
                    : '****';
                walletAmount.textContent = formattedBalance.replace(/ ETB$/, '');
            }
        }
        document.querySelectorAll('[data-wallet-display], .balance-amount, .user-balance')
            .forEach(element => {
                element.textContent = window.formatWalletBalance
                    ? window.formatWalletBalance(newBalance)
                    : '**** ETB';
            });
        window.dispatchEvent(new Event('walletUpdated'));
    }

    window.startAuthoritativeRoomGameClient = function (socket, gameData, options) {
        const settings = options || {};
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        const gameType = settings.gameType;
        const roomId = Number(gameData && gameData.roomId);
        const roundNumber = Number(gameData && gameData.roundNumber) || null;
        const cardId = Number((gameData && gameData.selectedCards || [])[0]);
        window.authoritativeRoomGameEnabled = true;
        let isFinished = false;

        const bingoButton = document.querySelector('.bingo-button, .speed-bingo-button, .spinwin-button');
        if (bingoButton && bingoButton.dataset.authoritativeClaimBound !== 'true') {
            bingoButton.dataset.authoritativeClaimBound = 'true';
            bingoButton.addEventListener('click', event => {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (isFinished) return;
                if (!Number.isInteger(roomId) || roomId < 1) {
                    showClaimMessage('No active room booking was found for this game.');
                    return;
                }
                if (!socket || typeof socket.emit !== 'function') {
                    showClaimMessage('The game server is unavailable. Reconnect before claiming BINGO.');
                    return;
                }
                if (!token) {
                    showClaimMessage('Sign in again before claiming BINGO.');
                    return;
                }
                socket.emit('claim_room_bingo', { token, gameType, roomId, roundNumber, cardId });
            }, true);
        }

        if (gameType === 'spinwin') {
            const spinButton = document.getElementById('spinButton');
            if (spinButton && spinButton.dataset.authoritativeSpinBound !== 'true') {
                spinButton.dataset.authoritativeSpinBound = 'true';
                spinButton.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    showClaimMessage('The server starts the room spin when the booking timer ends.');
                }, true);
            }
        }

        if (!Number.isInteger(roomId) || roomId < 1) {
            showMessage('No active room booking was found for this game.', false);
            return false;
        }
        if (!socket || typeof socket.on !== 'function' || typeof socket.emit !== 'function') {
            showMessage('Could not connect to the game server. Please reconnect to continue.', false);
            return false;
        }
        if (!token) {
            showMessage('Sign in to reconnect to this room. Your round timer continues on the server.', false);
            return false;
        }

        let timerEndTime = null;
        let serverOffset = 0;
        let latestPhase = 'booking';
        const bingoSoundQueue = [];
        let currentBingoAudio = null;
        const bingoMuteButton = gameType === 'bingo' ? document.getElementById('muteButton') : null;
        const bingoSoundStorageKey = 'mainBingoSoundMuted';
        let bingoSoundMuted = true;

        try {
            const savedBingoSoundMuted = localStorage.getItem(bingoSoundStorageKey);
            bingoSoundMuted = savedBingoSoundMuted === null
                ? true
                : savedBingoSoundMuted === 'true';
            if (savedBingoSoundMuted === null) {
                localStorage.setItem(bingoSoundStorageKey, 'true');
            }
        } catch (error) {
            console.warn('Could not restore the main Bingo sound setting:', error);
        }

        function renderBingoSoundButton() {
            if (!bingoMuteButton) return;
            const icon = bingoMuteButton.querySelector('.mute-icon');
            if (icon) icon.textContent = bingoSoundMuted ? '🔇' : '🔊';
            bingoMuteButton.setAttribute('aria-pressed', String(bingoSoundMuted));
            bingoMuteButton.setAttribute('aria-label', bingoSoundMuted ? 'Unmute game sound' : 'Mute game sound');
            bingoMuteButton.title = bingoSoundMuted ? 'Unmute game sound' : 'Mute game sound';
        }

        if (bingoMuteButton) {
            renderBingoSoundButton();
            bingoMuteButton.addEventListener('click', () => {
                bingoSoundMuted = !bingoSoundMuted;
                try {
                    localStorage.setItem(bingoSoundStorageKey, String(bingoSoundMuted));
                } catch (error) {
                    console.warn('Could not save the main Bingo sound setting:', error);
                }
                if (currentBingoAudio) currentBingoAudio.muted = bingoSoundMuted;
                renderBingoSoundButton();
                if (!bingoSoundMuted) playNextBingoSound();
            });
        }

        function playNextBingoSound() {
            if (bingoSoundMuted || currentBingoAudio || !bingoSoundQueue.length) return;
            const sound = bingoSoundQueue.shift();
            const audio = new Audio(`/sound/ARADA/${encodeURIComponent(sound.filename)}`);
            if (sound.isNumber) audio.playbackRate = bingoNumberAudioSpeed;
            audio.muted = bingoSoundMuted;
            currentBingoAudio = audio;
            let finished = false;
            const finish = () => {
                if (finished) return;
                finished = true;
                if (currentBingoAudio === audio) currentBingoAudio = null;
                playNextBingoSound();
            };
            audio.addEventListener('ended', finish, { once: true });
            audio.addEventListener('error', () => {
                console.error(`Could not load online Bingo voice recording: ${sound.filename}`);
                finish();
            }, { once: true });
            audio.play().catch(error => {
                console.error(`Could not play online Bingo voice recording ${sound.filename}:`, error);
                finish();
            });
        }

        function queueBingoSound(filename, isNumber = false) {
            if (gameType !== 'bingo') return;
            bingoSoundQueue.push({ filename, isNumber });
            playNextBingoSound();
        }

        function queueBingoNumberSound(number) {
            const value = Number(number);
            if (!Number.isInteger(value) || value < 1 || value > 75) {
                console.error(`Cannot announce invalid online Bingo number: ${number}.`);
                return;
            }
            const letter = letters[Math.floor((value - 1) / 15)];
            const filename = value === 1 ? 'TSEGA-B1.mp3'
                : letter === 'B' ? `TSEGAB${value}.mp3`
                    : letter === 'O' && value >= 72 ? `TSEGA-O${value}.mp3`
                        : `TSEGA ${letter}${value}.mp3`;
            queueBingoSound(filename, true);
        }

        function queueBingoStartSound(state) {
            const called = Array.isArray(state.calledNumbers) ? state.calledNumbers : [];
            queueBingoSound(called.length
                ? 'TSEGA-CHEWATAW-KETLUAL.mp3'
                : 'ARADA chewataw jemrual.mp3');
        }

        function renderTimer() {
            const timer = document.getElementById('timerValue');
            if (!timer) return;
            if (latestPhase === 'playing' || latestPhase === 'result') {
                timer.textContent = '00:00';
                return;
            }
            if (!timerEndTime) return;
            const remaining = Math.max(0, Math.ceil((timerEndTime + serverOffset - Date.now()) / 1000));
            timer.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
        }

        function renderCall(number, announce = false) {
            if (!Number.isInteger(Number(number))) return;
            const n = Number(number);
            const label = `${letters[Math.floor((n - 1) / 15)]}-${n}`;
            if (typeof settings.renderNumber === 'function') settings.renderNumber(n, label);
            if (announce && gameType === 'bingo') queueBingoNumberSound(n);
        }

        function applyState(state) {
            serverOffset = Date.now() - Number(state.serverTime || Date.now());
            latestPhase = state.phase || 'booking';
            timerEndTime = state.timerEndTime;
            isFinished = latestPhase === 'result';
            renderTimer();
            if (Array.isArray(state.calledNumbers) && typeof settings.resetCalls === 'function') {
                settings.resetCalls();
                state.calledNumbers.forEach(number => renderCall(number));
            }
            if (gameType === 'spinwin' && Number.isInteger(state.winningNumber) && latestPhase === 'playing') {
                renderSpinResult(state.winningNumber);
            }
            if (state.result) {
                if (state.result.won && state.result.balance != null) updateWalletBalance(state.result.balance);
                const prize = Number(state.result.prize ?? state.result.prizePool ?? 0);
                const message = gameType === 'spinwin'
                    ? state.result.won
                        ? `The wheel landed on your cartela. ${prize.toLocaleString()} ETB was credited.`
                        : state.result.draw
                            ? `The wheel landed on ${state.winningNumber}. No player won this round.`
                            : 'Another player won this round.'
                    : state.result.won
                        ? `Your BINGO claim was verified. ${prize.toLocaleString()} ETB was credited.`
                        : state.result.draw ? 'All balls were called. This round ended without a winner.' : 'You lost this round.';
                showMessage(message, state.result.won, gameType, prize);
            }
        }

        function resume() {
            socket.emit('resume_room_game', { token, gameType, roomId, roundNumber });
        }

        function renderSpinResult(number) {
            const callText = `🎰 ${number}`;
            const currentCall = document.getElementById('currentCallValue');
            if (currentCall) currentCall.textContent = callText;
            const ballDisplay = document.querySelector('.ball-display');
            if (ballDisplay) ballDisplay.textContent = callText;
            if (typeof window.renderAuthoritativeSpin === 'function') {
                window.renderAuthoritativeSpin(number);
            }
        }

        socket.on('connect', resume);
        socket.on('room_game_state', state => {
            if (state.gameType !== gameType || Number(state.roomId) !== roomId) return;
            applyState(state);
        });
        socket.on('timer_update', update => {
            const state = update && update.rooms && update.rooms[roomId];
            if (!state || update.gameType !== gameType) return;
            serverOffset = Date.now() - Number(update.serverTime || state.serverTime || Date.now());
            latestPhase = state.phase || (state.status === 'PLAYING' ? 'playing' : 'booking');
            timerEndTime = state.timerEndTime;
            renderTimer();
        });
        socket.on('room_game_started', state => {
            if (state.gameType !== gameType || Number(state.roomId) !== roomId) return;
            serverOffset = Date.now() - Number(state.serverTime || Date.now());
            latestPhase = 'playing';
            renderTimer();
            queueBingoStartSound(state);
        });
        socket.on('room_game_ball', state => {
            if (state.gameType !== gameType || Number(state.roomId) !== roomId || isFinished) return;
            serverOffset = Date.now() - Number(state.serverTime || Date.now());
            latestPhase = 'playing';
            renderCall(Number(state.number), true);
        });
        socket.on('room_game_spin_started', state => {
            if (state.gameType !== gameType || Number(state.roomId) !== roomId || isFinished) return;
            serverOffset = Date.now() - Number(state.serverTime || Date.now());
            latestPhase = 'playing';
            renderTimer();
            renderSpinResult(Number(state.winningNumber));
        });
        socket.on('room_game_result', result => {
            if (result.gameType !== gameType || Number(result.roomId) !== roomId) return;
            isFinished = true;
            latestPhase = 'result';
            renderTimer();
            if (result.won && result.balance != null) updateWalletBalance(result.balance);
            const prize = Number(result.prize || result.prizePool || 0);
            const message = gameType === 'spinwin'
                ? result.draw
                    ? `The wheel landed on ${result.winningNumber}. No player won this round.`
                    : result.won
                        ? `The wheel landed on your cartela, and ${prize.toLocaleString()} ETB was credited to your wallet.`
                        : `The wheel landed on ${result.winningNumber}. ${result.winner || 'Another player'} won this round.`
                : result.draw
                    ? 'All balls were called without a valid BINGO claim.'
                    : result.won
                        ? `Your BINGO was verified. ${prize.toLocaleString()} ETB was credited to your wallet.`
                        : `${result.winner || 'Another player'} won this round.`;
            showMessage(message, result.won, gameType, prize);
        });
        socket.on('room_game_claim_result', result => {
            if (!result.won) {
                showClaimMessage(result.message || 'That BINGO claim was not valid.');
                if (result.message === 'Your BINGO claim was not valid.') {
                    isFinished = true;
                    showMessage('Your marked pattern was incomplete. This round is over for you.', false, gameType);
                }
            }
        });
        socket.on('room_game_error', result => {
            showClaimMessage(result.message || 'Could not restore your game session.');
        });

        setInterval(renderTimer, 250);
        if (socket.connected) resume();
        return true;
    };
})();
