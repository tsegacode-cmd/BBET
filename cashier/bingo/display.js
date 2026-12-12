(() => {
  'use strict';
  const API = '/api/cashier/bingo';
  const letters = ['B', 'I', 'N', 'G', 'O'];
  const patternLabels = {
    line: 'Any row, column, or diagonal',
    horizontal: 'One horizontal line',
    vertical: 'One vertical line',
    'two-horizontal': 'Two horizontal lines',
    'two-vertical': 'Two vertical lines',
    b: 'B column',
    i: 'I column',
    n: 'N column',
    g: 'G column',
    o: 'O column',
    'four-corners': 'Four corners',
    x: 'X pattern',
    t: 'T pattern',
    l: 'L pattern',
    h: 'H pattern',
    plus: 'Plus pattern',
    diamond: 'Diamond pattern',
    blackout: 'Full card'
  };
  let busy = false;
  let lastBall = null;
  let errorTimer = null;
  let winnerNotificationTimer = null;
  let shuffleAnimationTimer = null;
  let winnerBaselineReady = false;
  let patternAnimationIndex = 0;
  let activePatternKey = '';
  let lastRoundNumber = null;
  let lastShuffleRevision = null;
  let audioRoundNumber = null;
  let audioCallCount = 0;
  let soundEnabled = true;
  let currentAudio = null;
  let openerHeartbeatTimer = null;
  const soundQueue = [];
  const knownWinnerIds = new Set();
  const $ = id => document.getElementById(id);
  const money = value => `${Number(value || 0).toFixed(2)} ETB`;

  function notifyOpenerSoundState() {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage({
        type: 'cashier-bingo-display-sound-state',
        enabled: soundEnabled
      }, window.location.origin);
    }
  }

  function notifyOpenerReady() {
    if (!window.opener || window.opener.closed) return;
    window.opener.postMessage({ type: 'cashier-bingo-display-ready' }, window.location.origin);
    notifyOpenerSoundState();
  }

  function playNextNumberSound() {
    if (!soundEnabled || currentAudio || !soundQueue.length) return;
    const filename = soundQueue.shift();
    const audio = new Audio(`/sound/ARADA/${encodeURIComponent(filename)}`);
    currentAudio = audio;
    const finish = () => {
      if (currentAudio === audio) currentAudio = null;
      playNextNumberSound();
    };
    audio.addEventListener('ended', finish, { once: true });
    audio.addEventListener('error', () => {
      console.error(`Could not load Bingo caller audio: ${filename}`);
      finish();
    }, { once: true });
    audio.play().catch(error => {
      console.error(`Could not play Bingo caller audio ${filename}:`, error);
      soundEnabled = false;
      soundQueue.length = 0;
      $('display-sound-toggle').textContent = 'Enable call audio';
      $('display-sound-toggle').setAttribute('aria-pressed', 'false');
      notifyOpenerSoundState();
      currentAudio = null;
    });
  }

  function queueNumberSound(number) {
    const value = Number(number);
    if (!Number.isInteger(value) || value < 1 || value > 75) return;
    const letter = value <= 15 ? 'B' : value <= 30 ? 'I' : value <= 45 ? 'N' : value <= 60 ? 'G' : 'O';
    const filename = value === 1 ? 'TSEGA-B1.mp3'
      : letter === 'B' ? `TSEGAB${value}.mp3`
        : letter === 'O' && value >= 72 ? `TSEGA-O${value}.mp3`
          : `TSEGA ${letter}${value}.mp3`;
    soundQueue.push(filename);
    playNextNumberSound();
  }

  function syncCallerAudio(round) {
    const roundNumber = Number(round.round);
    const calledNumbers = Array.isArray(round.calledNumbers) ? round.calledNumbers : [];
    if (audioRoundNumber !== roundNumber) {
      audioRoundNumber = roundNumber;
      audioCallCount = calledNumbers.length;
      if (soundEnabled && round.phase === 'playing' && calledNumbers.length) {
        queueNumberSound(calledNumbers[calledNumbers.length - 1]);
      }
      return;
    }
    if (calledNumbers.length <= audioCallCount) return;
    const newNumbers = calledNumbers.slice(audioCallCount);
    audioCallCount = calledNumbers.length;
    if (soundEnabled && round.phase === 'playing') {
      newNumbers.forEach(queueNumberSound);
    }
  }

  function ballInfo(number) {
    const value = Number(number);
    const index = Math.min(4, Math.floor((value - 1) / 15));
    return { value, letter: letters[index], index };
  }

  function patternMask(pattern) {
    const mask = Array.from({ length: 5 }, () => Array(5).fill(false));
    const groups = patternLineGroups(pattern);
    if (groups.length) {
      groups[0].forEach(([row, column]) => { mask[row][column] = true; });
    } else if (pattern === 'four-corners') {
      [[0, 0], [0, 4], [4, 0], [4, 4]].forEach(([row, column]) => { mask[row][column] = true; });
    } else if (pattern === 'x') {
      for (let index = 0; index < 5; index += 1) {
        mask[index][index] = true;
        mask[index][4 - index] = true;
      }
    } else if (pattern === 't') {
      for (let column = 0; column < 5; column += 1) mask[0][column] = true;
      for (let row = 1; row < 5; row += 1) mask[row][2] = true;
    } else if (pattern === 'l') {
      for (let row = 0; row < 5; row += 1) mask[row][0] = true;
      for (let column = 1; column < 5; column += 1) mask[4][column] = true;
    } else if (pattern === 'h') {
      for (let row = 0; row < 5; row += 1) {
        mask[row][0] = true;
        mask[row][4] = true;
      }
      for (let column = 1; column < 4; column += 1) mask[2][column] = true;
    } else if (pattern === 'plus') {
      for (let index = 0; index < 5; index += 1) {
        mask[2][index] = true;
        mask[index][2] = true;
      }
    } else if (pattern === 'diamond') {
      [[0, 2], [1, 1], [1, 3], [2, 0], [2, 4], [3, 1], [3, 3], [4, 2]]
        .forEach(([row, column]) => { mask[row][column] = true; });
    } else {
      for (let row = 0; row < 5; row += 1) {
        for (let column = 0; column < 5; column += 1) mask[row][column] = row !== 2 || column !== 2;
      }
    }
    return mask;
  }

  function patternLineGroups(pattern) {
    const rows = Array.from({ length: 5 }, (_, row) =>
      Array.from({ length: 5 }, (_, column) => [row, column]));
    const columns = Array.from({ length: 5 }, (_, column) =>
      Array.from({ length: 5 }, (_, row) => [row, column]));
    const pairs = lines => lines.flatMap((first, index) =>
      lines.slice(index + 1).map(second => [...first, ...second]));
    if (pattern === 'line') {
      return [
        ...rows,
        ...columns,
        Array.from({ length: 5 }, (_, index) => [index, index]),
        Array.from({ length: 5 }, (_, index) => [index, 4 - index])
      ];
    }
    if (pattern === 'horizontal') return rows;
    if (pattern === 'vertical') return columns;
    if (pattern === 'two-horizontal') return pairs(rows);
    if (pattern === 'two-vertical') return pairs(columns);
    if (['b', 'i', 'n', 'g', 'o'].includes(pattern)) {
      return [columns[['b', 'i', 'n', 'g', 'o'].indexOf(pattern)]];
    }
    return [];
  }

  function buildBoard() {
    $('display-bingo-columns').innerHTML = letters.map((letter, row) => {
      const start = row * 15 + 1;
      return `<div class="bingo-row"><span class="bingo-row-title">${letter}</span><div class="bingo-row-numbers">${Array.from({ length: 15 }, (_, index) =>
        `<span class="caller-number" data-number="${start + index}" style="--shuffle-index:${row * 15 + index}">${start + index}</span>`).join('')}</div></div>`;
    }).join('');
  }

  function buildCardAvailability() {
    $('display-card-availability').innerHTML = Array.from({ length: 400 }, (_, index) =>
      `<span class="display-card-number available" data-card-id="${index + 1}" role="listitem">${index + 1}</span>`
    ).join('');
  }

  function renderCardAvailability(round) {
    const bookedIds = new Set((round.bookings || []).map(booking => Number(booking.cardId)));
    const selectedIds = new Set((round.preselectedCardIds || []).map(Number));
    let selectedCount = 0;
    document.querySelectorAll('.display-card-number[data-card-id]').forEach(element => {
      const cardId = Number(element.dataset.cardId);
      const booked = bookedIds.has(cardId);
      const selected = !booked && selectedIds.has(cardId);
      element.className = `display-card-number ${booked ? 'booked' : selected ? 'selected' : 'available'}`;
      if (selected) selectedCount += 1;
    });
    const availableCount = Math.max(0, 400 - bookedIds.size - selectedCount);
    $('display-booking-counts').textContent =
      `${bookedIds.size} booked · ${selectedCount} selected · ${availableCount} available`;
  }

  function renderWinnerCard(card, pattern, calledNumbers) {
    if (!card || !Array.isArray(card.numbers)) return '';
    const mask = winningMask(card, pattern, calledNumbers);
    const headers = letters.map(letter => `<span class="display-card-cell header">${letter}</span>`).join('');
    const cells = card.numbers.map((row, rowIndex) => row.map((number, columnIndex) => {
      const free = number == null;
      return `<span class="display-card-cell${free || mask[rowIndex][columnIndex] ? ' winning' : ''}${free ? ' free' : ''}">${free ? 'FREE' : number}</span>`;
    }).join('')).join('');
    return `<div class="display-winner-card">${headers}${cells}</div>`;
  }

  function winningMask(card, pattern, calledNumbers) {
    const mask = Array.from({ length: 5 }, () => Array(5).fill(false));
    const called = new Set(calledNumbers.map(Number));
    const groups = patternLineGroups(pattern);
    if (!groups.length) return patternMask(pattern);
    const winningLine = groups.find(cells => cells.every(([row, column]) => {
      const number = card.numbers[row][column];
      return number == null || called.has(Number(number));
    }));
    (winningLine || []).forEach(([row, column]) => { mask[row][column] = true; });
    return mask;
  }

  function renderPattern(pattern) {
    if (activePatternKey !== pattern) {
      activePatternKey = pattern;
      patternAnimationIndex = 0;
      $('display-pattern-grid').innerHTML = Array.from({ length: 25 }, () =>
        '<span class="pattern-grid-cell"></span>').join('');
    }
    const groups = patternLineGroups(pattern);
    const masks = groups.length
      ? groups.map(cells => {
        const mask = Array.from({ length: 5 }, () => Array(5).fill(false));
        cells.forEach(([row, column]) => { mask[row][column] = true; });
        return mask;
      })
      : [patternMask(pattern)];
    const mask = masks[patternAnimationIndex % masks.length];
    $('display-pattern-grid').querySelectorAll('.pattern-grid-cell').forEach((cell, index) => {
      const row = Math.floor(index / 5);
      const column = index % 5;
      cell.classList.toggle('active', Boolean(mask[row][column]));
    });
  }

  function showWinnerNotification(round, winner) {
    $('notification-winner-title').textContent = `BINGO ${winner.rank} · CARD ${winner.cardId}`;
    $('notification-winner-player').textContent = winner.playerName || 'Walk-in player';
    $('notification-winner-payout').textContent = `Prize: ${money(winner.payout)}`;
    $('notification-winner-round').textContent =
      `Round ${window.formatCashierRoundId(round.round)} · ${winner.calledAt} balls called`;
    $('notification-winner-card').innerHTML =
      renderWinnerCard(winner.card, round.pattern, round.calledNumbers.slice(0, Number(winner.calledAt)));
    const notification = $('display-winner-notification');
    notification.hidden = false;
    notification.classList.remove('winner-notification-in');
    void notification.offsetWidth;
    notification.classList.add('winner-notification-in');
    window.clearTimeout(winnerNotificationTimer);
    winnerNotificationTimer = window.setTimeout(dismissWinnerNotification, 6000);
  }

  function dismissWinnerNotification() {
    window.clearTimeout(winnerNotificationTimer);
    winnerNotificationTimer = null;
    $('display-winner-notification').hidden = true;
  }

  function animateShuffle() {
    const board = $('display-bingo-columns');
    board.classList.remove('is-shuffling');
    void board.offsetWidth;
    board.classList.add('is-shuffling');
    window.clearTimeout(shuffleAnimationTimer);
    shuffleAnimationTimer = window.setTimeout(() => {
      board.classList.remove('is-shuffling');
      shuffleAnimationTimer = null;
    }, 1500);
  }

  function render(round) {
    syncCallerAudio(round);
    const roundChanged = lastRoundNumber !== null && Number(round.round) !== lastRoundNumber;
    const shuffleRevision = Number(round.shuffleRevision || 0);
    const shuffleChanged = lastShuffleRevision !== null && shuffleRevision !== lastShuffleRevision;
    if (roundChanged || shuffleChanged) dismissWinnerNotification();
    if (shuffleChanged) animateShuffle();
    lastRoundNumber = Number(round.round);
    lastShuffleRevision = shuffleRevision;

    $('display-round').textContent = window.formatCashierRoundId(round.round);
    $('display-status').textContent = round.phase.toUpperCase();
    $('display-status-dot').className = round.phase === 'playing' ? 'playing' : round.phase === 'paused' ? 'paused' : '';
    const bookingPhase = round.phase === 'booking';
    $('display-booking-panel').hidden = !bookingPhase;
    $('display-live-row').hidden = bookingPhase;
    $('display-winners').hidden = bookingPhase;
    const bookings = Array.isArray(round.bookings) ? round.bookings : [];
    renderCardAvailability({ ...round, bookings });
    const stakeAmounts = Array.isArray(round.stakePerCard)
      ? round.stakePerCard.map(Number).filter(Number.isFinite)
      : [...new Set(bookings.map(booking => Number(booking.stake)).filter(Number.isFinite))].sort((a, b) => a - b);
    $('display-card-stake').textContent = stakeAmounts.length === 0
      ? '—'
      : stakeAmounts.length === 1
      ? money(stakeAmounts[0])
      : `${money(stakeAmounts[0])}–${money(stakeAmounts[stakeAmounts.length - 1])}`;
    $('display-jackpot').textContent = money(round.prizePool);
    $('display-pattern').textContent = String(round.pattern || '').replace('-', ' ').toUpperCase();
    $('display-pattern-label').textContent = patternLabels[round.pattern] || 'Winning pattern';
    renderPattern(round.pattern);
    $('display-called-count').textContent = `${round.calledNumbers.length} / 75`;
    $('display-timer-label').textContent = round.phase === 'playing' ? 'NEXT BALL' : 'DRAW STATUS';
    $('display-timer').textContent = round.phase === 'playing'
      ? `${Math.max(0, Math.ceil(Number(round.remainingMs || 0) / 1000))}s`
      : round.phase.toUpperCase();

    const current = round.currentNumber ? ballInfo(round.currentNumber) : null;
    const currentBall = $('display-current-ball');
    currentBall.className = `current-ball${current ? '' : ' empty'}`;
    currentBall.innerHTML = `<span>${current ? `${current.letter}-${current.value}` : '—'}</span>`;
    if (current && current.value !== lastBall) {
      currentBall.classList.remove('empty');
      void currentBall.offsetWidth;
      currentBall.style.animation = 'none';
      void currentBall.offsetWidth;
      currentBall.style.animation = '';
    }
    lastBall = current ? current.value : null;
    $('display-recent-balls').innerHTML = round.recentNumbers.length
      ? round.recentNumbers.map((number, index) => {
        const ball = ballInfo(number);
        return `<span class="recent-ball${index === 0 ? ' latest' : ''}">${ball.letter}-${ball.value}</span>`;
      }).join('')
      : '<span class="recent-ball">Awaiting first ball</span>';

    const called = new Set(round.calledNumbers.map(Number));
    document.querySelectorAll('.caller-number[data-number]').forEach(element => {
      const value = Number(element.dataset.number);
      element.classList.toggle('called', called.has(value));
      element.classList.toggle('current', Boolean(current && current.value === value));
    });

    $('display-winner-count').textContent = `${round.winners.length} / 3 CHECKS`;
    round.winners.forEach(winner => {
      const winnerId = `${round.round}:${winner.bookingId}`;
      if (knownWinnerIds.has(winnerId)) return;
      knownWinnerIds.add(winnerId);
      if (winnerBaselineReady) showWinnerNotification(round, winner);
    });
    if (!winnerBaselineReady && round.winners.length) {
      showWinnerNotification(round, round.winners[round.winners.length - 1]);
    }
    winnerBaselineReady = true;
    $('display-winner-cards').innerHTML = round.winners.length ? round.winners.map(winner => `
      <article class="display-winner">
        <div class="display-winner-title"><strong>BINGO ${winner.rank} · CARD ${winner.cardId}</strong><small>${escapeHtml(winner.playerName || 'Walk-in player')} · ${winner.calledAt} balls</small></div>
        <b>${money(winner.payout)}</b>
        ${renderWinnerCard(winner.card, round.pattern, round.calledNumbers.slice(0, Number(winner.calledAt)))}
      </article>`).join('') : '<p class="display-empty">Winners will appear here after the caller verifies each card.</p>';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  async function poll() {
    if (busy) return;
    busy = true;
    try {
      const response = await fetch(`${API}/round`, { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 401) {
        window.location.assign('/cashier/');
        return;
      }
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not load the Bingo caller.');
      render(result);
      $('display-error').classList.remove('show');
    } catch (error) {
      $('display-error').textContent = error.message || 'Could not connect to the Bingo caller.';
      $('display-error').classList.add('show');
      window.clearTimeout(errorTimer);
      errorTimer = window.setTimeout(() => $('display-error').classList.remove('show'), 5000);
    } finally {
      busy = false;
    }
  }

  $('display-fullscreen').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch (error) {
      $('display-error').textContent = `Fullscreen unavailable: ${error.message}`;
      $('display-error').classList.add('show');
    }
  });
  $('display-sound-toggle').addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    soundQueue.length = 0;
    if (!soundEnabled && currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
    $('display-sound-toggle').textContent = soundEnabled ? 'Mute call audio' : 'Enable call audio';
    $('display-sound-toggle').setAttribute('aria-pressed', String(soundEnabled));
    notifyOpenerSoundState();
  });
  document.addEventListener('fullscreenchange', () => {
    $('display-fullscreen').textContent = document.fullscreenElement ? '⛶ Exit fullscreen' : '⛶ Fullscreen';
  });
  $('notification-dismiss').addEventListener('click', () => {
    dismissWinnerNotification();
  });
  buildBoard();
  buildCardAvailability();
  $('display-sound-toggle').textContent = 'Mute call audio';
  notifyOpenerReady();
  openerHeartbeatTimer = window.setInterval(notifyOpenerReady, 1500);
  window.addEventListener('beforeunload', () => window.clearInterval(openerHeartbeatTimer));
  poll();
  window.setInterval(poll, 500);
  window.setInterval(() => {
    if (activePatternKey) {
      patternAnimationIndex += 1;
      renderPattern(activePatternKey);
    }
  }, 900);
})();
