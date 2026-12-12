document.addEventListener('DOMContentLoaded', () => {
  const board = document.getElementById('cashier-redkeno-display-board');
  const drawPanel = document.getElementById('cashier-redkeno-display-draw-panel');
  const slides = document.getElementById('cashier-redkeno-display-slides');
  const pageIndicator = document.getElementById('cashier-redkeno-display-page');
  const soundButton = document.getElementById('cashier-redkeno-display-sound');
  const fullscreenButton = document.getElementById('cashier-redkeno-display-fullscreen');
  const closeButton = document.getElementById('cashier-redkeno-display-close');
  const calledDisplay = document.getElementById('cashier-redkeno-display-called');
  const roundDisplay = document.getElementById('cashier-redkeno-display-round');
  const currentDisplay = document.getElementById('cashier-redkeno-display-current');
  const remainingDisplay = document.getElementById('cashier-redkeno-display-remaining');
  const timerDisplay = document.getElementById('cashier-redkeno-display-timer');
  const countdownDisplay = document.getElementById('cashier-redkeno-display-countdown');
  const contentTrack = document.getElementById('cashier-redkeno-display-content-track');
  const contentTitle = document.getElementById('cashier-redkeno-display-content-title');
  const contentSubtitle = document.getElementById('cashier-redkeno-display-content-subtitle');
  const historyView = document.getElementById('cashier-redkeno-display-history');
  let slideIndex = 0;
  let payoutSlideTimer = null;
  let payoutSignature = '';
  let historySignature = '';
  let completedRound = '';
  let showHistoryAfter = 0;
  let showHistoryUntil = 0;
  let historyVisible = false;
  let presentationTimer = null;
  let historyDraws = [];
  let liveRoundId = null;
  let liveCountdownDeadline = null;
  let liveServerOffsetMs = 0;
  let liveDrawing = false;
  let liveScheduleReady = false;
  let dueSignalDeadline = null;
  let parentReadyTimer = null;
  let lastParentUpdateAt = 0;
  let standaloneSyncTimer = null;
  let standaloneSyncRunning = false;
  let callerAudioEnabled = true;
  let callerAudioRound = null;
  let callerAudioCount = 0;
  let callerAudioQueue = [];
  let currentCallerAudio = null;
  let callerAudioUnlocked = false;
  let countdownWarningRound = null;
  let countdownWarningAudio = null;

  function notifyParentSoundState() {
    if (!window.opener || window.opener.closed) return;
    window.opener.postMessage({
      type: 'cashier-redkeno-display-sound-state',
      enabled: callerAudioEnabled
    }, window.location.origin);
  }

  function disableCallerAudio(error) {
    if (error) console.error('Could not play Red Keno caller audio:', error);
    callerAudioEnabled = false;
    callerAudioQueue = [];
    soundButton.textContent = 'Enable call audio';
    soundButton.setAttribute('aria-pressed', 'false');
    if (currentCallerAudio instanceof HTMLAudioElement) {
      currentCallerAudio.pause();
    }
    if (countdownWarningAudio instanceof HTMLAudioElement) {
      countdownWarningAudio.pause();
    }
    currentCallerAudio = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    notifyParentSoundState();
  }

  function selectFemaleEnglishVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    const englishVoices = voices.filter(voice => /^en([_-]|$)/i.test(voice.lang));
    return englishVoices.find(voice =>
      /female|zira|samantha|victoria|susan|hazel|jenny|aria|libby|sonia|ava|emma|joanna|kendra|kimberly|salli|ivy/i.test(voice.name)
    ) || englishVoices.find(voice => /google.*(female|us)/i.test(voice.name)) ||
      englishVoices[0] || voices[0] || null;
  }

  function unlockCallerAudio() {
    if (callerAudioUnlocked) return;
    callerAudioUnlocked = true;
    if ('speechSynthesis' in window) {
      const probe = new SpeechSynthesisUtterance('');
      probe.volume = 0;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(probe);
    }
  }

  function playNextCallerNumber() {
    if (!callerAudioEnabled || currentCallerAudio || !callerAudioQueue.length) return;
    const number = callerAudioQueue.shift();
    let fallbackStarted = false;
    let callSettled = false;
    const finish = () => {
      if (callSettled) return;
      callSettled = true;
      currentCallerAudio = null;
      playNextCallerNumber();
    };
    const startFemaleFallback = () => {
      if (fallbackStarted || callSettled) return;
      fallbackStarted = true;
      console.info(`Using female computer voice for Red Keno number ${number}.`);
      currentCallerAudio = null;
      speakCallerNumber(number, finish);
    };
    if (Number.isInteger(number) && number >= 1 && number <= 80) {
      const audio = new Audio(`/sound/bg/keno${number}.mp3`);
      currentCallerAudio = audio;
      audio.addEventListener('ended', finish, { once: true });
      audio.addEventListener('error', () => {
        startFemaleFallback();
      }, { once: true });
      audio.play().catch(error => {
        if (!fallbackStarted) {
          console.error(`Could not play Red Keno caller recording for ${number}.`, error);
        }
        startFemaleFallback();
      });
      return;
    }
    speakCallerNumber(number, finish);
  }

  function speakCallerNumber(number, finish) {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
      disableCallerAudio(new Error('Number speech is not supported by this browser.'));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(String(number));
    utterance.lang = 'en-US';
    utterance.rate = 0.9;
    utterance.pitch = 1.12;
    utterance.volume = 1;
    utterance.voice = selectFemaleEnglishVoice();
    utterance.onend = finish;
    utterance.onerror = event => {
      console.error(`Red Keno number speech failed: ${event.error}`);
      finish();
    };
    currentCallerAudio = utterance;
    window.speechSynthesis.speak(utterance);
  }

  function syncCallerAudio(roundId, numbers, calledCount) {
    const count = Math.max(0, Math.min(20, Number(calledCount) || 0));
    if (callerAudioRound !== String(roundId)) {
      callerAudioRound = String(roundId);
      callerAudioCount = count;
      if (callerAudioEnabled && count > 0 && count < 20 &&
          Array.isArray(numbers) && Number.isInteger(Number(numbers[count - 1]))) {
        callerAudioQueue.push(Number(numbers[count - 1]));
        playNextCallerNumber();
      }
      return;
    }
    if (count <= callerAudioCount) return;
    const newNumbers = Array.isArray(numbers) ? numbers.slice(callerAudioCount, count) : [];
    callerAudioCount = count;
    if (!callerAudioEnabled) return;
    callerAudioQueue.push(...newNumbers.map(Number).filter(Number.isInteger));
    playNextCallerNumber();
  }

  function renderStandaloneDraw(numbers, calledCount) {
    const calledNumbers = numbers.slice(0, calledCount);
    const ballList = drawPanel.querySelector('.fk-balls');
    const machineNumber = drawPanel.querySelector('.fk-machine-ball span');
    const progress = drawPanel.querySelector('.fk-machine-progress');
    const stage = drawPanel.querySelector('.fk-red-stage');
    const title = drawPanel.querySelector('.fk-panel-head .fk-panel-title');
    if (ballList) {
      const balls = document.createDocumentFragment();
      calledNumbers.forEach(number => {
        const ball = document.createElement('span');
        ball.className = 'fk-ball';
        ball.textContent = String(number);
        balls.appendChild(ball);
      });
      if (!calledNumbers.length) {
        const empty = document.createElement('span');
        empty.className = 'fk-balls-empty';
        empty.textContent = 'awaiting draw...';
        balls.appendChild(empty);
      }
      ballList.replaceChildren(balls);
    }
    if (machineNumber) {
      machineNumber.textContent = calledNumbers.length
        ? String(calledNumbers[calledNumbers.length - 1])
        : '--';
    }
    if (progress) {
      progress.textContent = calledNumbers.length === 0
        ? 'WAITING FOR NEXT DRAW'
        : calledCount === 20
          ? 'DRAW COMPLETE / 20'
          : `DRAWING BALL ${String(calledCount).padStart(2, '0')} / 20`;
    }
    if (stage) stage.classList.toggle('drawing', calledCount > 0 && calledCount < 20);
    if (title) {
      title.textContent = calledCount === 0
        ? 'WAITING FOR DRAW'
        : calledCount === 20 ? 'DRAW COMPLETE' : 'CALLING NUMBERS';
    }
  }

  async function refreshStandaloneDisplay() {
    if (Date.now() - lastParentUpdateAt <= 3000 || standaloneSyncRunning) return;
    standaloneSyncRunning = true;
    try {
      const scheduleResponse = await fetch('/api/red-keno/schedule?source=cashier', { cache: 'no-store' });
      const scheduleData = await scheduleResponse.json();
      if (!scheduleData || !scheduleData.success || !Number.isFinite(Number(scheduleData.interval))) return;
      const interval = Number(scheduleData.interval) || 60;
      const round = Number(scheduleData.round) || 0;
      const deadline = Number(scheduleData.startedAt) + (interval * 1000);
      const serverNow = Number(scheduleData.serverNow);
      liveServerOffsetMs = Number.isFinite(serverNow) ? serverNow - Date.now() : 0;
      liveScheduleReady = true;
      liveCountdownDeadline = deadline;
      if (round > 0) {
        const drawResponse = await fetch(`/api/red-keno/draw?round=${round}&interval=${interval}&source=cashier`, { cache: 'no-store' });
        const drawData = await drawResponse.json();
        if (drawData && drawData.success && Array.isArray(drawData.numbers)) {
          const numbers = drawData.numbers.slice();
          const drawStartedAt = Number(drawData.startedAt) || Number(scheduleData.startedAt);
          const displayServerNow = Number.isFinite(serverNow) ? serverNow : Date.now();
          const calledCount = Number.isFinite(drawStartedAt)
            ? Math.min(20, Math.max(0, 1 + Math.floor(Math.max(0, displayServerNow - drawStartedAt) / 1500)))
            : 0;
          syncCallerAudio(
            round,
            numbers,
            calledCount
          );
          const calledNumbers = new Set(numbers.slice(0, calledCount));
          renderStandaloneDraw(numbers, calledCount);
          const activeBoard = board.querySelector('.fk-board');
          if (activeBoard) {
            const cells = document.createDocumentFragment();
            for (let number = 1; number <= 80; number += 1) {
              const cell = document.createElement('span');
              cell.className = `fk-num${calledNumbers.has(number) ? ' hit' : ''}`;
              cell.textContent = String(number);
              cells.appendChild(cell);
            }
            activeBoard.replaceChildren(cells);
          }
          calledDisplay.textContent = `${calledCount} / 20`;
          remainingDisplay.textContent = String(Math.max(0, 20 - calledCount));
          currentDisplay.textContent = calledCount ? String(numbers[calledCount - 1]) : '—';
          roundDisplay.textContent = window.formatCashierRoundId(scheduleData.roundLabel || round);
          liveDrawing = calledCount > 0 && calledCount < 20;
          return;
        }
      }
      const activeBoard = board.querySelector('.fk-board');
      syncCallerAudio(round || scheduleData.nextRound || '—', [], 0);
      renderStandaloneDraw([], 0);
      if (activeBoard) {
        const numbers = document.createDocumentFragment();
        for (let number = 1; number <= 80; number += 1) {
          const cell = document.createElement('span');
          cell.className = 'fk-num';
          cell.textContent = String(number);
          numbers.appendChild(cell);
        }
        activeBoard.replaceChildren(numbers);
      }
      calledDisplay.textContent = '0 / 20';
      currentDisplay.textContent = '—';
      remainingDisplay.textContent = '20';
      roundDisplay.textContent =
        window.formatCashierRoundId(scheduleData.nextRoundLabel || scheduleData.roundLabel || '—');
    } catch (error) {
      console.info('Could not refresh standby Red Keno display state:', error);
    } finally {
      standaloneSyncRunning = false;
    }
  }

  function notifyParentReady() {
    if (!window.opener || window.opener.closed) {
      window.clearInterval(parentReadyTimer);
      parentReadyTimer = null;
      return;
    }
    window.opener.postMessage({ type: 'cashier-redkeno-display-ready' }, window.location.origin);
    notifyParentSoundState();
  }

  notifyParentReady();
  parentReadyTimer = window.setInterval(notifyParentReady, 1500);

  const defaultBoard = board.querySelector('.fk-board');
  if (defaultBoard) {
    const numbers = document.createDocumentFragment();
    for (let number = 1; number <= 80; number += 1) {
      const cell = document.createElement('span');
      cell.className = 'fk-num';
      cell.textContent = String(number);
      numbers.appendChild(cell);
    }
    defaultBoard.replaceChildren(numbers);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.opener || event.origin !== window.location.origin) return;
    if (!event.data) return;
    lastParentUpdateAt = Date.now();
    if (event.data.type === 'cashier-redkeno-enter-fullscreen') {
      enterDisplayFullscreen();
      return;
    }
    if (event.data.type !== 'cashier-redkeno-display-state') return;

    const state = event.data.state;
    if (!state || typeof state.board !== 'string' || typeof state.drawPanel !== 'string') return;
    liveDrawing = state.drawing === true;
    liveScheduleReady = state.scheduleReady === true;
    liveCountdownDeadline = typeof state.countdownDeadline === 'number' &&
      Number.isFinite(state.countdownDeadline)
      ? state.countdownDeadline
      : null;
    if (liveDrawing || !liveScheduleReady || liveCountdownDeadline !== dueSignalDeadline) {
      dueSignalDeadline = null;
    }
    if (typeof state.roundId === 'string') {
      roundDisplay.textContent = window.formatCashierRoundId(state.roundId);
    }
    if (Array.isArray(state.calledNumbers)) {
      syncCallerAudio(state.roundKey || state.roundId, state.calledNumbers, state.called);
    }
    if (typeof state.roundId === 'string') {
      if (state.newRoundStarting === true && state.roundId !== liveRoundId) {
        liveRoundId = state.roundId;
        calledDisplay.textContent = '0 / 20';
        currentDisplay.textContent = '—';
        remainingDisplay.textContent = '20';
      } else if (state.roundId !== liveRoundId) {
        liveRoundId = state.roundId;
      }
    }
    board.innerHTML = state.board;
    drawPanel.innerHTML = state.drawPanel;
    const called = Number.isInteger(state.called) ? Math.min(20, Math.max(0, state.called)) : 0;
    const remaining = Number.isInteger(state.remaining) ? Math.min(20, Math.max(0, state.remaining)) : 20 - called;
    calledDisplay.textContent = `${called} / 20`;
    currentDisplay.textContent = Number.isInteger(state.currentCall) ? String(state.currentCall) : '—';
    remainingDisplay.textContent = String(remaining);
    updateLiveCountdown();
    updateMachineShuffle(state.shuffling === true);
    if (Array.isArray(state.draws)) {
      updateDrawHistory(state.draws, state.drawing === true);
    }

    if (Array.isArray(state.payouts)) {
      const signature = JSON.stringify(state.payouts);
      if (signature !== payoutSignature) {
        payoutSignature = signature;
        renderPayoutSlides(state.payouts);
      }
    }
  });

  fullscreenButton.addEventListener('click', async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      fullscreenButton.textContent = 'Fullscreen';
      return;
    }
    enterDisplayFullscreen();
  });

  soundButton.addEventListener('click', () => {
    callerAudioEnabled = !callerAudioEnabled;
    callerAudioQueue = [];
    if (!callerAudioEnabled) {
      if (currentCallerAudio instanceof HTMLAudioElement) currentCallerAudio.pause();
      if (countdownWarningAudio instanceof HTMLAudioElement) countdownWarningAudio.pause();
      currentCallerAudio = null;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    } else {
      unlockCallerAudio();
      playNextCallerNumber();
    }
    soundButton.textContent = callerAudioEnabled ? 'Mute call audio' : 'Enable call audio';
    soundButton.setAttribute('aria-pressed', String(callerAudioEnabled));
    notifyParentSoundState();
  });
  soundButton.textContent = 'Mute call audio';

  document.addEventListener('pointerdown', unlockCallerAudio, { once: true });
  document.addEventListener('keydown', unlockCallerAudio, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshStandaloneDisplay();
  });

  if (new URLSearchParams(window.location.search).has('fullscreen')) {
    window.requestAnimationFrame(enterDisplayFullscreen);
  }

  document.addEventListener('fullscreenchange', () => {
    fullscreenButton.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  });

  closeButton.addEventListener('click', () => window.close());
  const liveCountdownTimer = window.setInterval(updateLiveCountdown, 250);
  standaloneSyncTimer = window.setInterval(() => {
    if (Date.now() - lastParentUpdateAt > 3000) refreshStandaloneDisplay();
  }, 1000);
  updateLiveCountdown();
  refreshStandaloneDisplay();

  function updateMachineShuffle(shuffling) {
    const glass = drawPanel.querySelector('.fk-machine-glass');
    if (!glass) return;

    drawPanel.querySelector('.fk-red-stage')?.classList.toggle('cashier-redkeno-shuffling', shuffling);
    let shuffle = glass.querySelector('.cashier-redkeno-shuffle');
    if (shuffling && !shuffle) {
      shuffle = document.createElement('div');
      shuffle.className = 'cashier-redkeno-shuffle';
      shuffle.setAttribute('aria-label', 'Shuffling 80 numbered balls');
      for (let number = 1; number <= 80; number += 1) {
        const ball = document.createElement('span');
        const ring = number <= 40 ? 0 : 1;
        const position = (number - 1) % 40;
        ball.className = 'cashier-redkeno-shuffle-ball';
        ball.style.setProperty('--ball-position', String(position));
        ball.style.setProperty('--ball-ring', String(ring));
        ball.textContent = String(number);
        shuffle.appendChild(ball);
      }
      glass.appendChild(shuffle);
    } else if (!shuffling && shuffle) {
      shuffle.remove();
    }
  }

  function renderPayoutSlides(payouts) {
    slides.replaceChildren();
    const validPayouts = payouts.filter((payout) =>
      Number.isInteger(payout.spot) &&
      Number.isInteger(payout.hits) &&
      Number.isFinite(Number(payout.multiplier))
    );
    const pages = [];

    for (let index = 0; index < validPayouts.length; index += 5) {
      const page = document.createElement('div');
      page.className = 'cashier-redkeno-display-pay-slide';

      validPayouts.slice(index, index + 5).forEach((payout) => {
        const row = document.createElement('div');
        row.className = 'cashier-redkeno-display-payout';

        const label = document.createElement('span');
        label.className = 'cashier-redkeno-display-payout-label';
        label.textContent = `SPOT ${payout.spot} · ${payout.hits} HIT${payout.hits === 1 ? '' : 'S'}`;

        const multiplier = document.createElement('strong');
        multiplier.className = 'cashier-redkeno-display-payout-value';
        multiplier.textContent = `${Number(payout.multiplier).toFixed(2)}x`;

        row.append(label, multiplier);
        page.appendChild(row);
      });

      pages.push(page);
      slides.appendChild(page);
    }

    slideIndex = 0;
    updateSlide();
    window.clearInterval(payoutSlideTimer);
    payoutSlideTimer = null;
    if (pages.length < 2) return;
    payoutSlideTimer = window.setInterval(() => {
      if (pages.length < 2) return;
      slideIndex = (slideIndex + 1) % pages.length;
      updateSlide();
    }, 6000);
  }

  function updateSlide() {
    const pageCount = slides.children.length;
    slides.style.transform = `translateY(-${slideIndex * 100}%)`;
    pageIndicator.textContent = pageCount ? `${slideIndex + 1}/${pageCount}` : '—';
  }

  function updateDrawHistory(draws, drawing) {
    const validDraws = draws.filter((draw) =>
      draw &&
      typeof draw.id === 'string' &&
      Array.isArray(draw.numbers) &&
      draw.numbers.length === 20 &&
      draw.numbers.every((number) => Number.isInteger(number) && number >= 1 && number <= 80)
    ).slice(0, 10);
    const signature = JSON.stringify(validDraws);

    if (signature !== historySignature) {
      historySignature = signature;
      historyDraws = validDraws;
      renderDrawHistory();
    }

    if (drawing) {
      showHistoryAfter = 0;
      showHistoryUntil = 0;
      updatePresentation();
      return;
    }

    const latestRound = validDraws.length ? validDraws[0].id : '';
    if (!latestRound || latestRound === completedRound) return;

    completedRound = latestRound;
    showHistoryAfter = Date.now() + 10000;
    showHistoryUntil = showHistoryAfter + 30000;
    updatePresentation();
  }

  function renderDrawHistory() {
    historyView.replaceChildren();
    historyDraws.forEach((draw) => {
      const row = document.createElement('div');
      row.className = 'cashier-redkeno-display-draw-row';

      const title = document.createElement('div');
      title.className = 'cashier-redkeno-display-draw-row-title';
      title.textContent = `DRAW ${window.formatCashierRoundId(draw.id)}`;

      const numbers = document.createElement('div');
      numbers.className = 'cashier-redkeno-display-draw-row-numbers';
      draw.numbers.forEach((number) => {
        const ball = document.createElement('span');
        ball.className = 'cashier-redkeno-display-history-ball';
        ball.textContent = String(number);
        numbers.appendChild(ball);
      });

      row.append(title, numbers);
      historyView.appendChild(row);
    });
  }

  function updatePresentation() {
    if (presentationTimer) {
      window.clearTimeout(presentationTimer);
      presentationTimer = null;
    }
    const now = Date.now();
    const shouldShowHistory = historyDraws.length > 0 &&
      now >= showHistoryAfter &&
      now < showHistoryUntil;

    if (shouldShowHistory !== historyVisible) {
      historyVisible = shouldShowHistory;
      contentTrack.classList.toggle('show-history', historyVisible);
      contentTitle.textContent = historyVisible ? 'LAST 10 DRAW RESULTS' : 'NUMBER MATRIX [1-80]';
      contentSubtitle.textContent = historyVisible
        ? `${historyDraws.length} DRAW${historyDraws.length === 1 ? '' : 'S'}`
        : 'RED KENO';
    }

    const nextTransition = !shouldShowHistory && now < showHistoryAfter
      ? showHistoryAfter
      : shouldShowHistory
        ? showHistoryUntil
        : 0;
    if (nextTransition) {
      presentationTimer = window.setTimeout(updatePresentation, Math.max(0, nextTransition - now));
    }
  }

  async function enterDisplayFullscreen() {
    if (document.fullscreenElement || typeof document.documentElement.requestFullscreen !== 'function') return;
    try {
      await document.documentElement.requestFullscreen();
    } catch (error) {
      console.info('Browser fullscreen was not allowed. The display window remains maximized.', error);
    }
  }

  function updateLiveCountdown() {
    if (liveDrawing) {
      dueSignalDeadline = null;
      countdownWarningRound = null;
      countdownDisplay.textContent = 'LIVE';
      timerDisplay.querySelector('small').textContent = 'DRAWING';
      timerDisplay.classList.remove('urgent');
      return;
    }

    if (!liveScheduleReady || !Number.isFinite(liveCountdownDeadline)) {
      countdownDisplay.textContent = '--:--';
      timerDisplay.querySelector('small').textContent = 'SYNC';
      timerDisplay.classList.remove('urgent');
      return;
    }

    const remaining = Math.max(0, Math.ceil(
      (liveCountdownDeadline - (Date.now() + liveServerOffsetMs)) / 1000
    ));
    const warningKey = String(liveCountdownDeadline);
    if (remaining > 0 && remaining <= 6) {
      if (callerAudioEnabled && countdownWarningRound !== warningKey) {
        countdownWarningRound = warningKey;
        if (countdownWarningAudio instanceof HTMLAudioElement) {
          countdownWarningAudio.pause();
        }
        countdownWarningAudio = new Audio('/sound/bg/kenomelkamedil.mp3');
        countdownWarningAudio.volume = 1;
        countdownWarningAudio.play().catch(error => {
          console.error('Could not play Red Keno countdown warning:', error);
        });
      }
    } else if (remaining > 6) {
      countdownWarningRound = null;
    }
    if (remaining === 0 && dueSignalDeadline !== liveCountdownDeadline) {
      dueSignalDeadline = liveCountdownDeadline;
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: 'cashier-redkeno-draw-due' }, window.location.origin);
      }
    }
    countdownDisplay.textContent =
      `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    timerDisplay.querySelector('small').textContent = remaining === 0 ? 'STARTING' : 'NEXT DRAW';
    timerDisplay.classList.toggle('urgent', remaining > 0 && remaining <= 5);
  }

  window.addEventListener('beforeunload', () => {
    window.clearInterval(payoutSlideTimer);
    window.clearTimeout(presentationTimer);
    window.clearInterval(liveCountdownTimer);
    window.clearInterval(parentReadyTimer);
    window.clearInterval(standaloneSyncTimer);
  });
});
