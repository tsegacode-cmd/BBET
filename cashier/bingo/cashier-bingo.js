(() => {
  'use strict';

  const API = '/api/cashier/bingo';
  const state = {
    cashier: null,
    catalog: [],
    round: null,
    selectionRoundNumber: null,
    settingsKey: '',
    selectedCardIds: new Set(),
    selectionSyncTimer: null,
    selectionSyncPromise: Promise.resolve(),
    bookingInProgress: false,
    bookingAttempt: null,
    pollBusy: false,
    savedDefaultStake: 10,
    savingDefaultStake: false,
    soundQueue: [],
    currentAudio: null,
    currentAudioIsNumber: false,
    numberAudioSpeed: 1,
    audioRoundNumber: null,
    announcedCallCount: 0,
    displayWindow: null,
    displaySoundEnabled: false
  };
  const $ = id => document.getElementById(id);
  const money = value => `${Number(value || 0).toFixed(2)} ETB`;
  const byId = new Map();

  function makeBookingRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random()}`.replace(/[^a-zA-Z0-9._:-]/g, '');
  }

  async function request(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new Error('The server returned an unreadable response.');
    }
    if (response.status === 401) {
      window.location.assign('/cashier/');
      throw new Error('Your cashier session has expired.');
    }
    if (!response.ok || !data.success) {
      const error = new Error(data.message || `Request failed (${response.status}).`);
      error.data = data;
      throw error;
    }
    return data;
  }

  function notice(message, error = false) {
    const element = $('bingo-notice');
    element.textContent = message || '';
    element.classList.toggle('error', Boolean(error));
  }

  function playNextSound() {
    if (state.currentAudio || !state.soundQueue.length) return;
    const sound = state.soundQueue.shift();
    const filename = sound.filename;
    const audio = new Audio(`/sound/ARADA/${encodeURIComponent(filename)}`);
    audio.playbackRate = sound.isNumber ? state.numberAudioSpeed : 1;
    state.currentAudio = audio;
    state.currentAudioIsNumber = sound.isNumber;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (state.currentAudio === audio) {
        state.currentAudio = null;
        state.currentAudioIsNumber = false;
      }
      playNextSound();
    };
    audio.addEventListener('ended', finish, { once: true });
    audio.addEventListener('error', () => {
      console.error(`Could not load Bingo voice recording: ${filename}`);
      finish();
    }, { once: true });
    audio.play().catch(error => {
      console.error(`Could not play Bingo voice recording ${filename}:`, error);
      finish();
    });
  }

  function queueSound(filename, isNumber = false) {
    state.soundQueue.push({ filename, isNumber });
    playNextSound();
  }

  function playShuffleMachineSound() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      console.error('This browser does not support the Bingo shuffle machine sound.');
      return;
    }

    try {
      const context = new AudioContextClass();
      const duration = 2.4;
      const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let index = 0; index < samples.length; index += 1) {
        samples[index] = Math.random() * 2 - 1;
      }

      const noise = context.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 480;
      filter.Q.value = 0.7;
      const rattle = context.createGain();
      rattle.gain.value = 0.12;
      noise.connect(filter);
      filter.connect(rattle);

      const rumble = context.createOscillator();
      rumble.type = 'triangle';
      rumble.frequency.setValueAtTime(48, context.currentTime);
      rumble.frequency.exponentialRampToValueAtTime(82, context.currentTime + 1.8);
      const rumbleGain = context.createGain();
      rumbleGain.gain.value = 0.035;
      rumble.connect(rumbleGain);

      const master = context.createGain();
      master.gain.setValueAtTime(0.001, context.currentTime);
      master.gain.exponentialRampToValueAtTime(0.45, context.currentTime + 0.15);
      master.gain.setValueAtTime(0.45, context.currentTime + 1.55);
      master.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration);
      rattle.connect(master);
      rumbleGain.connect(master);
      master.connect(context.destination);

      noise.start();
      rumble.start();
      noise.stop(context.currentTime + duration);
      rumble.stop(context.currentTime + duration);
      window.setTimeout(() => {
        context.close().catch(error => console.error('Could not close the Bingo shuffle sound:', error));
      }, duration * 1000 + 100);
      context.resume().catch(error => console.error('Could not play the Bingo shuffle machine sound:', error));
    } catch (error) {
      console.error('Could not create the Bingo shuffle machine sound:', error);
    }
  }

  function updateNumberAudioSpeed(callIntervalSeconds) {
    const interval = Number(callIntervalSeconds);
    if (!Number.isFinite(interval) || interval <= 0) return;
    state.numberAudioSpeed = Math.max(0.5, Math.min(2, Math.round((3.9 / interval) * 10) / 10));
    $('bingo-number-audio-speed-value').textContent = `${state.numberAudioSpeed.toFixed(1)}×`;
    if (state.currentAudio && state.currentAudioIsNumber) {
      state.currentAudio.playbackRate = state.numberAudioSpeed;
    }
  }

  function numberSoundFile(number) {
    const value = Number(number);
    if (!Number.isInteger(value) || value < 1 || value > 75) {
      throw new Error(`Cannot announce invalid Bingo number: ${number}.`);
    }
    const letter = value <= 15 ? 'B' : value <= 30 ? 'I' : value <= 45 ? 'N' : value <= 60 ? 'G' : 'O';
    if (value === 1) return 'TSEGA-B1.mp3';
    if (letter === 'B') return `TSEGAB${value}.mp3`;
    if (letter === 'O' && value >= 72) return `TSEGA-O${value}.mp3`;
    return `TSEGA ${letter}${value}.mp3`;
  }

  function syncRoundAudio(round) {
    const roundNumber = Number(round.round);
    const calledNumbers = Array.isArray(round.calledNumbers) ? round.calledNumbers : [];
    if (state.audioRoundNumber !== roundNumber) {
      state.audioRoundNumber = roundNumber;
      state.announcedCallCount = calledNumbers.length;
      return;
    }

    if (calledNumbers.length <= state.announcedCallCount) return;
    const previousCount = state.announcedCallCount;
    state.announcedCallCount = calledNumbers.length;
    const displayAudioIsAvailable = state.displaySoundEnabled &&
      state.displayWindow && !state.displayWindow.closed;
    if (!displayAudioIsAvailable) state.displaySoundEnabled = false;
    if (!state.displaySoundEnabled &&
        (round.phase === 'playing' || (state.round && state.round.phase === 'playing'))) {
      calledNumbers.slice(previousCount).forEach(number => {
        try {
          queueSound(numberSoundFile(number), true);
        } catch (error) {
          console.error('Could not queue a Bingo number announcement:', error);
          notice(error.message, true);
        }
      });
    }
  }

  function persistSelectedCards() {
    const cardIds = [...state.selectedCardIds].sort((left, right) => left - right);
    state.selectionSyncPromise = state.selectionSyncPromise.catch(() => {}).then(async () => {
      const result = await request('/round/selection', {
        method: 'POST',
        body: JSON.stringify({ cardIds })
      });
      if (state.round) state.round.preselectedCardIds = result.preselectedCardIds;
    });
    return state.selectionSyncPromise;
  }

  function scheduleSelectedCardsSync() {
    window.clearTimeout(state.selectionSyncTimer);
    state.selectionSyncTimer = window.setTimeout(() => {
      persistSelectedCards().catch(error => notice(error.message, true));
      state.selectionSyncTimer = null;
    }, 120);
  }

  function patternMask(pattern) {
    const mask = Array.from({ length: 5 }, () => Array(5).fill(false));
    const groups = patternLineGroups(pattern);
    if (groups.length) {
      groups[0].forEach(([row, column]) => { mask[row][column] = true; });
      return mask;
    }
    if (pattern === 'four-corners') {
      [[0, 0], [0, 4], [4, 0], [4, 4]].forEach(([row, column]) => { mask[row][column] = true; });
      return mask;
    }
    if (pattern === 't') {
      for (let column = 0; column < 5; column += 1) mask[0][column] = true;
      for (let row = 1; row < 5; row += 1) mask[row][2] = true;
      return mask;
    }
    if (pattern === 'l') {
      for (let row = 0; row < 5; row += 1) mask[row][0] = true;
      for (let column = 1; column < 5; column += 1) mask[4][column] = true;
      return mask;
    }
    if (pattern === 'h') {
      for (let row = 0; row < 5; row += 1) {
        mask[row][0] = true;
        mask[row][4] = true;
      }
      for (let column = 1; column < 4; column += 1) mask[2][column] = true;
      return mask;
    }
    if (pattern === 'plus') {
      for (let index = 0; index < 5; index += 1) {
        mask[2][index] = true;
        mask[index][2] = true;
      }
      return mask;
    }
    if (pattern === 'diamond') {
      [[0, 2], [1, 1], [1, 3], [2, 0], [2, 4], [3, 1], [3, 3], [4, 2]]
        .forEach(([row, column]) => { mask[row][column] = true; });
      return mask;
    }
    if (pattern === 'x') {
      for (let index = 0; index < 5; index += 1) {
        mask[index][index] = true;
        mask[index][4 - index] = true;
      }
      return mask;
    }
    for (let row = 0; row < 5; row += 1) {
      for (let column = 0; column < 5; column += 1) {
        mask[row][column] = row !== 2 || column !== 2;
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

  function winningMask(card, winner) {
    const mask = Array.from({ length: 5 }, () => Array(5).fill(false));
    const pattern = state.round ? state.round.pattern : 'line';
    const called = new Set((state.round ? state.round.calledNumbers : []).slice(0, Number(winner.calledAt)).map(Number));
    const groups = patternLineGroups(pattern);
    if (!groups.length) return patternMask(pattern);
    const winningLine = groups.find(cells => cells.every(([row, column]) => {
      const number = card.numbers[row][column];
      return number == null || called.has(Number(number));
    }));
    (winningLine || []).forEach(([row, column]) => { mask[row][column] = true; });
    return mask;
  }

  function cardMarkup(card, winner = null) {
    const headers = ['B', 'I', 'N', 'G', 'O'].map(letter => `<span class="bingo-cell header">${letter}</span>`).join('');
    const mask = winner ? winningMask(card, winner) : patternMask(state.round ? state.round.pattern : 'line');
    const cells = card.numbers.map((row, rowIndex) => row.map((number, columnIndex) => {
      const free = number == null;
      const winning = Boolean(winner) && mask[rowIndex][columnIndex];
      return `<span class="bingo-cell${free ? ' free' : ''}${winning ? ' winning' : ''}">${free ? 'FREE' : number}</span>`;
    }).join('')).join('');
    return headers + cells;
  }

  function renderCatalog(filterText = '') {
    const container = $('bingo-card-selector');
    const booked = new Set((state.round ? state.round.bookings : []).map(item => Number(item.cardId)));
    state.selectedCardIds.forEach(cardId => {
      if (booked.has(cardId)) state.selectedCardIds.delete(cardId);
    });
    const query = filterText.trim();
    const cards = state.catalog.filter(card => !query || String(card.cardId).includes(query));
    container.innerHTML = cards.map(card => {
      const isBooked = booked.has(Number(card.cardId));
      const selected = state.selectedCardIds.has(Number(card.cardId));
      return `<button type="button" class="card-option${selected ? ' selected' : ''}${isBooked ? ' booked' : ''}" data-card-id="${card.cardId}" role="option" aria-selected="${selected}" ${isBooked ? 'disabled' : ''}>${card.cardId}</button>`;
    }).join('') || '<p class="empty-state">No card number matches your search.</p>';
    $('cards-availability').textContent = `${state.round ? state.round.availableCards : 0} available`;
    container.querySelectorAll('[data-card-id]').forEach(button => button.addEventListener('click', () => {
      const cardId = Number(button.dataset.cardId);
      if (state.selectedCardIds.has(cardId)) state.selectedCardIds.delete(cardId);
      else state.selectedCardIds.add(cardId);
      renderCatalog($('bingo-card-search').value);
      renderSelectedCard();
      updatePotential();
      scheduleSelectedCardsSync();
    }));
  }

  function renderSelectedCard() {
    const selectedIds = [...state.selectedCardIds].sort((left, right) => left - right);
    const card = byId.get(selectedIds[0]);
    $('selected-card-title').textContent = selectedIds.length
      ? `${selectedIds.length} card${selectedIds.length === 1 ? '' : 's'} selected · preview ${card ? `#${card.cardId}` : ''}`
      : 'Select one or more cards';
    $('bingo-selected-card').innerHTML = card ? cardMarkup(card) : '';
    $('bingo-book-card').textContent = selectedIds.length
      ? `Book ${selectedIds.length} card${selectedIds.length === 1 ? '' : 's'}`
      : 'Book selected card';
    $('bingo-book-card').disabled = !selectedIds.length || !state.round ||
      state.round.phase !== 'booking' || state.bookingInProgress;
    $('bingo-clear-selection').disabled = selectedIds.length === 0 || !state.round ||
      state.round.phase !== 'booking';
  }

  function updatePotential() {
    const stake = Number($('bingo-card-stake').value);
    const valid = Number.isFinite(stake) && stake > 0;
    const selectedCount = state.selectedCardIds.size;
    $('bingo-card-potential').textContent = !selectedCount
      ? '0 selected · choose cards'
      : valid && state.round
      ? `${selectedCount} selected · ${money(stake)} each · total ${money(stake * selectedCount)} · pool +${money(stake * selectedCount * state.round.payoutPercent / 100)}`
      : 'Enter a valid card stake';
  }

  function splitPrizePool(pool, shares) {
    const cents = Math.round(Number(pool) * 100);
    const exact = shares.map(share => cents * Number(share) / 100);
    const allocated = exact.map(Math.floor);
    let remaining = cents - allocated.reduce((sum, amount) => sum + amount, 0);
    const order = exact.map((amount, index) => ({ index, fraction: amount - allocated[index] }))
      .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
    for (let index = 0; remaining > 0; index += 1, remaining -= 1) allocated[order[index % order.length].index] += 1;
    return allocated.map(amount => amount / 100);
  }

  function allocateWinnerPrizes(pool, shares, winnerCount) {
    const activeShares = shares.slice(0, winnerCount);
    const shareTotal = activeShares.reduce((total, share) => total + Number(share), 0);
    const normalizedShares = shareTotal > 0
      ? activeShares.map(share => Number(share) * 100 / shareTotal)
      : activeShares.map(() => 100 / winnerCount);
    return splitPrizePool(pool, [...normalizedShares, ...Array(3 - winnerCount).fill(0)])
      .slice(0, winnerCount);
  }

  function renderBookings() {
    const bookings = state.round ? state.round.bookings : [];
    $('booked-card-count').textContent = String(bookings.length);
    $('booked-subtitle').textContent =
      `${bookings.length} card${bookings.length === 1 ? '' : 's'} in round ${state.round ? window.formatCashierRoundId(state.round.round) : '—'}`;
    $('bingo-booked-list').innerHTML = bookings.length ? bookings.map(booking => {
      const owned = state.cashier && Number(booking.cashierId) === Number(state.cashier.id);
      const won = booking.winnerRank ? ` · BINGO ${booking.winnerRank}` : '';
      const disqualified = Boolean(booking.isDisqualified);
      return `<div class="booked-item${disqualified ? ' disqualified' : ''}"><div><strong>BINGO-${Number(booking.id)} · Card ${booking.cardId} · ${escapeHtml(booking.playerName || 'Walk-in player')}${won}</strong><small>${disqualified ? 'DISQUALIFIED · Ineligible for the rest of this round' : escapeHtml(booking.createdAt || '')}${owned ? ' · Yours' : ''}</small></div><span class="booked-stake">${money(booking.stake)}</span>${owned && state.round.phase === 'booking' ? `<button type="button" class="remove-booking" data-booking-id="${booking.id}" aria-label="Refund card ${booking.cardId}">×</button>` : '<span></span>'}</div>`;
    }).join('') : '<p class="empty-state">No cards booked in this round yet.</p>';
    $('bingo-booked-list').querySelectorAll('[data-booking-id]').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const result = await request(`/bookings/${button.dataset.bookingId}`, { method: 'DELETE' });
        setBalance(result.balance);
        notice('Card booking removed and stake refunded.');
        await refreshRound();
      } catch (error) {
        notice(error.message, true);
        button.disabled = false;
      }
    }));
  }

  function renderWinners() {
    const winners = state.round ? state.round.winners : [];
    $('bingo-winners').innerHTML = winners.length ? winners.map(winner => `
      <article class="winner-item">
        <span class="winner-rank">${winner.rank}</span>
        <div><strong>BINGO ${winner.rank} · Card ${winner.cardId}</strong><small>${escapeHtml(winner.playerName || 'Walk-in player')} · verified after ${winner.calledAt} balls</small></div>
        <b>${money(winner.payout)}</b>
        <div class="bingo-card winner-card">${cardMarkup(winner.card, winner)}</div>
      </article>`).join('') : '<p class="empty-state">No verified Bingo winners yet.</p>';
    winners.forEach(winner => {
      const input = $(`bingo-check-card-${winner.rank}`);
      const form = input.closest('form');
      input.value = winner.cardId;
      input.disabled = true;
      form.querySelector('button').disabled = true;
      form.querySelector('p').textContent = `Verified · paid ${money(winner.payout)}`;
      form.querySelector('p').className = 'success';
    });
  }

  function renderRound() {
    if (!state.round) return;
    const round = state.round;
    if (state.selectionRoundNumber !== Number(round.round)) {
      state.selectionRoundNumber = Number(round.round);
      state.selectedCardIds = new Set((round.preselectedCardIds || []).map(Number));
    }
    $('bingo-round-number').textContent = window.formatCashierRoundId(round.round);
    $('bingo-round-phase').textContent = round.phase.toUpperCase();
    $('bingo-booked-count').textContent = `${round.bookings.length} / 400`;
    $('bingo-player-count').textContent = String(round.players);
    $('bingo-stake-total').textContent = money(round.stakeTotal);
    $('bingo-prize-pool').textContent = money(round.prizePool);
    const settingsOpen = round.phase === 'booking' && round.bookings.length === 0;
    $('settings-lock').textContent = settingsOpen ? 'OPEN' : 'LOCKED';
    $('settings-lock').classList.toggle('is-locked', !settingsOpen);
    $('bingo-settings-save').disabled = round.phase !== 'booking' || round.bookings.length > 0;
    $('bingo-pattern').disabled = $('bingo-settings-save').disabled;
    $('bingo-payout-percent').disabled = $('bingo-settings-save').disabled;
    $('bingo-call-interval').disabled = $('bingo-settings-save').disabled;
    document.querySelectorAll('[data-interval-step]').forEach(button => {
      button.disabled = $('bingo-settings-save').disabled;
    });
    const canChooseWinnerCount = ['paused', 'completed'].includes(round.phase) && round.winners.length === 0;
    document.querySelectorAll('[data-winner-count]').forEach(button => {
      const count = Number(button.dataset.winnerCount);
      button.disabled = !canChooseWinnerCount;
      button.setAttribute('aria-pressed', String(round.winnerTarget === count));
    });
    const winnerCountStatus = $('winner-count-status');
    if (round.winnerTarget) {
      const count = Number(round.winnerTarget);
      const targetPrizes = allocateWinnerPrizes(round.prizePool, round.shares, count);
      winnerCountStatus.textContent = round.winners.length >= count
        ? `Round complete · ${count} winner${count === 1 ? '' : 's'} paid. Start a new round.`
        : `${round.winners.length} of ${count} winner${count === 1 ? '' : 's'} paid · full pool split using saved jackpot shares.`;
      winnerCountStatus.className = round.winners.length >= count ? 'success' : '';
      for (let rank = 1; rank <= 3; rank += 1) {
        $(`bingo-check-prize-${rank}`).textContent = rank <= count ? money(targetPrizes[rank - 1]) : '—';
      }
    } else {
      winnerCountStatus.textContent = canChooseWinnerCount
        ? `Choose 1, 2, or 3 winners before checking a claim. Prize pool: ${money(round.prizePool)}.`
        : 'Pause the draw before choosing the winner count.';
      winnerCountStatus.className = '';
      for (let rank = 1; rank <= 3; rank += 1) $(`bingo-check-prize-${rank}`).textContent = '—';
    }
    for (let rank = 1; rank <= 3; rank += 1) {
      $(`bingo-share-${rank}`).disabled = $('bingo-settings-save').disabled;
      const form = document.querySelector(`.checker-card[data-rank="${rank}"]`);
      const alreadyWon = round.winners.some(winner => Number(winner.rank) === rank);
      const canCheck = ['paused', 'completed'].includes(round.phase) &&
        Number.isInteger(round.winnerTarget) && rank <= round.winnerTarget &&
        !alreadyWon && rank === round.winners.length + 1 && round.winners.length < round.winnerTarget;
      form.querySelector('input').disabled = !canCheck || alreadyWon;
      form.querySelector('button').disabled = !canCheck || alreadyWon;
      if (!alreadyWon && form.querySelector('p').className !== 'error') {
        form.querySelector('p').textContent = !round.winnerTarget
          ? 'Choose the winner count above.'
          : rank > round.winnerTarget
          ? 'Not included in this round.'
          : rank < round.winners.length + 1
          ? 'Already completed.'
          : canCheck ? 'Ready to verify and pay.' : 'Pause the draw to check a claim.';
        form.querySelector('p').className = '';
      }
    }
    $('checker-order').textContent = !round.winnerTarget
      ? 'SELECT WINNER COUNT'
      : round.winners.length >= round.winnerTarget
      ? 'ROUND COMPLETE'
      : `BINGO ${round.winners.length + 1} OF ${round.winnerTarget} NEXT`;
    $('checker-launcher-status').textContent = round.winnerTarget
      ? round.winners.length >= round.winnerTarget ? 'DONE' : `${round.winners.length}/${round.winnerTarget}`
      : 'SELECT';
    $('bingo-shuffle').disabled = round.phase !== 'booking';
    $('bingo-ready').disabled = round.phase !== 'booking' || round.bookings.length === 0;
    $('bingo-play').disabled = !['ready', 'paused'].includes(round.phase);
    $('bingo-pause').disabled = round.phase !== 'playing';
    $('bingo-finish-round').disabled = round.phase !== 'paused';
    const winnerTargetReached = Number.isInteger(round.winnerTarget) &&
      round.winners.length >= round.winnerTarget;
    const roundCanStartNext = round.phase === 'completed' &&
      (!Number.isInteger(round.winnerTarget) || winnerTargetReached || round.completionReason === 'cashier-finished');
    $('bingo-new-round').disabled = !roundCanStartNext;
    $('bingo-next-call').textContent = round.phase === 'playing'
      ? `NEXT BALL IN ${Math.max(0, Math.ceil(Number(round.remainingMs || 0) / 1000))}s`
      : round.currentNumber ? `LAST: ${ballLabel(round.currentNumber)}` : round.phase.toUpperCase();
    renderCatalog($('bingo-card-search').value);
    renderSelectedCard();
    renderBookings();
    renderWinners();
    renderSettings(round);
    updatePotential();
  }

  function renderSettings(round) {
    const settings = {
      pattern: round.pattern,
      payoutPercent: round.payoutPercent,
      shares: round.shares,
      callIntervalSeconds: round.callIntervalSeconds
    };
    const settingsKey = JSON.stringify(settings);
    if (state.settingsKey !== settingsKey) {
      $('bingo-pattern').value = settings.pattern;
      $('bingo-payout-percent').value = settings.payoutPercent;
      $('bingo-call-interval').value = settings.callIntervalSeconds;
      updateNumberAudioSpeed(settings.callIntervalSeconds);
      settings.shares.forEach((share, index) => { $(`bingo-share-${index + 1}`).value = share; });
      state.settingsKey = settingsKey;
    }
    const pool = Number(round.prizePool);
    const prizes = splitPrizePool(pool, round.shares);
    $('bingo-jackpot-estimates').innerHTML = round.shares.map((share, index) =>
      `<span><strong>BINGO ${index + 1} (${Number(share)}%):</strong> ${money(prizes[index])}</span>`).join('');
  }

  function setBalance(value) {
    if (state.cashier && Number.isFinite(Number(value))) state.cashier.float_balance = Number(value);
    if (state.cashier) $('cashier-bingo-balance').textContent = `Balance: ${money(state.cashier.float_balance)}`;
  }

  function updateStakeSaveButton() {
    const stake = Number($('bingo-card-stake').value);
    const valid = Number.isFinite(stake) && stake >= 0.01 && stake <= 1000000;
    $('bingo-save-stake').disabled = !valid || state.savingDefaultStake ||
      Math.round(stake * 100) === Math.round(state.savedDefaultStake * 100);
  }

  async function refreshRound() {
    const result = await request('/round');
    syncRoundAudio(result);
    state.round = result;
    renderRound();
  }

  async function refreshSession() {
    const result = await request('/session');
    state.cashier = result.cashier;
    $('cashier-bingo-profile').textContent = `${result.cashier.full_name} · ${result.cashier.shop_name}`;
    setBalance(result.cashier.float_balance);
  }

  async function setWinnerCount(count) {
    try {
      await request('/round/winner-count', {
        method: 'POST',
        body: JSON.stringify({ winnerCount: count })
      });
      notice(`Round set to pay ${count} winner${count === 1 ? '' : 's'} from the full prize pool.`);
      await refreshRound();
    } catch (error) {
      $('winner-count-status').textContent = error.message;
      $('winner-count-status').className = 'error';
      notice(error.message, true);
    }
  }

  async function postRoundAction(action) {
    const previousPhase = state.round ? state.round.phase : null;
    const result = await request(`/round/${action}`, { method: 'POST', body: '{}' });
    if (action === 'ready') queueSound('ARADA chewataw jemrual.mp3');
    else if (action === 'pause') queueSound('TSEGA-CHEWATAW-KOMUAL.mp3');
    else if (action === 'play' && previousPhase === 'paused') {
      queueSound('TSEGA-CHEWATAW-KETLUAL.mp3');
    }
    notice(result.message || 'Round updated.');
    await refreshRound();
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  function pdfText(value, x, y, size, color = '0.12 0.20 0.26') {
    const text = String(value).replace(/[\\()]/g, character => `\\${character}`);
    return `BT /F1 ${size} Tf ${color} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${text}) Tj ET\n`;
  }

  function cardPdfPage(cards, pageNumber, pageCount) {
    const commands = [];
    const marginX = 28;
    const marginY = 32;
    const cardWidth = 262.5;
    const cardHeight = 244;
    const gapX = 14;
    const gapY = 12;
    const cellWidth = 46;
    const cellHeight = 32;

    const siteName = document.documentElement.dataset.siteBrandName || 'Website';
    commands.push(pdfText(`${siteName} - PERMANENT BINGO CARDS`, 28, 812, 15, '0.04 0.38 0.27'));
    commands.push(pdfText(`400 CARD CATALOG  |  PAGE ${pageNumber} OF ${pageCount}`, 28, 796, 8, '0.32 0.39 0.45'));
    cards.forEach((card, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = marginX + column * (cardWidth + gapX);
      const y = 842 - marginY - cardHeight - row * (cardHeight + gapY);
      const gridX = x + (cardWidth - cellWidth * 5) / 2;
      const gridTop = y + cardHeight - 43;
      commands.push(`0.83 0.88 0.91 RG 0.8 w ${x.toFixed(2)} ${y.toFixed(2)} ${cardWidth.toFixed(2)} ${cardHeight.toFixed(2)} re S\n`);
      commands.push(pdfText(`CARD ${card.cardId}`, x + 12, y + cardHeight - 24, 11, '0.04 0.38 0.27'));
      for (let gridRow = 0; gridRow < 6; gridRow += 1) {
        const cellY = gridTop - (gridRow + 1) * cellHeight;
        for (let gridColumn = 0; gridColumn < 5; gridColumn += 1) {
          const cellX = gridX + gridColumn * cellWidth;
          const isHeader = gridRow === 0;
          const isFree = gridRow === 3 && gridColumn === 2;
          const fill = isHeader ? '0.04 0.52 0.37' : isFree ? '0.83 0.96 0.89' : '0.97 0.98 0.99';
          const textColor = isHeader ? '1 1 1' : isFree ? '0.04 0.38 0.27' : '0.12 0.20 0.26';
          commands.push(`${fill} rg 0.78 0.83 0.87 RG 0.55 w ${cellX.toFixed(2)} ${cellY.toFixed(2)} ${cellWidth} ${cellHeight} re B\n`);
          const value = isHeader ? ['B', 'I', 'N', 'G', 'O'][gridColumn]
            : isFree ? 'FREE'
              : card.numbers[gridRow - 1][gridColumn];
          const size = isFree ? 8 : isHeader ? 11 : 10;
          const textWidth = String(value).length * size * 0.52;
          commands.push(pdfText(value, cellX + (cellWidth - textWidth) / 2, cellY + 11, size, textColor));
        }
      }
    });
    commands.push(pdfText('Official permanent card catalog', 28, 15, 7, '0.42 0.48 0.53'));
    return commands.join('');
  }

  function createCardsPdf(cards) {
    const cardsPerPage = 6;
    const pageCount = Math.ceil(cards.length / cardsPerPage);
    const objects = [];
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
    const pageReferences = [];
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      const pageObjectId = 4 + pageIndex * 2;
      const contentObjectId = pageObjectId + 1;
      const pageCards = cards.slice(pageIndex * cardsPerPage, (pageIndex + 1) * cardsPerPage);
      const content = cardPdfPage(pageCards, pageIndex + 1, pageCount);
      objects[pageObjectId] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjectId} 0 R >>`;
      objects[contentObjectId] =
        `<< /Length ${new TextEncoder().encode(content).length} >>\nstream\n${content}endstream`;
      pageReferences.push(`${pageObjectId} 0 R`);
    }
    objects[2] = `<< /Type /Pages /Kids [${pageReferences.join(' ')}] /Count ${pageCount} >>`;

    let document = '%PDF-1.4\n';
    const offsets = [0];
    for (let objectId = 1; objectId < objects.length; objectId += 1) {
      offsets[objectId] = new TextEncoder().encode(document).length;
      document += `${objectId} 0 obj\n${objects[objectId]}\nendobj\n`;
    }
    const xrefOffset = new TextEncoder().encode(document).length;
    document += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let objectId = 1; objectId < objects.length; objectId += 1) {
      document += `${String(offsets[objectId]).padStart(10, '0')} 00000 n \n`;
    }
    document += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    return new Blob([document], { type: 'application/pdf' });
  }

  function downloadCardCatalog() {
    const button = $('bingo-download-cards');
    if (state.catalog.length !== 400) {
      notice(`The complete card catalog is not available (${state.catalog.length} of 400 cards loaded). Reload the page and try again.`, true);
      return;
    }
    const cardIds = new Set(state.catalog.map(card => Number(card.cardId)));
    if (cardIds.size !== 400 || Array.from({ length: 400 }, (_, index) => index + 1)
      .some(cardId => !cardIds.has(cardId)) ||
      state.catalog.some(card => !Number.isInteger(Number(card.cardId)) ||
      !Array.isArray(card.numbers) || card.numbers.length !== 5 ||
      card.numbers.some(row => !Array.isArray(row) || row.length !== 5))) {
      notice('The card catalog contains incomplete data; the PDF was not created.', true);
      return;
    }

    button.disabled = true;
    try {
      const blob = createCardsPdf(state.catalog);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'selam-games-bingo-cards-1-400.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice('Downloaded the PDF catalog of all 400 permanent Bingo cards.');
    } catch (error) {
      notice(`Could not create the Bingo card PDF: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  function ballLabel(number) {
    const value = Number(number);
    const letter = value <= 15 ? 'B' : value <= 30 ? 'I' : value <= 45 ? 'N' : value <= 60 ? 'G' : 'O';
    return `${letter}-${value}`;
  }

  async function initialize() {
    try {
      const [session, catalog, round] = await Promise.all([
        request('/session'),
        request('/cards'),
        request('/round')
      ]);
      state.cashier = session.cashier;
      state.catalog = catalog.cards;
      state.savedDefaultStake = Number(session.cashier.default_stake) || 10;
      catalog.cards.forEach(card => byId.set(Number(card.cardId), card));
      state.round = round;
      $('cashier-bingo-profile').textContent = `${session.cashier.full_name} · ${session.cashier.shop_name}`;
      setBalance(session.cashier.float_balance);
      $('bingo-card-stake').value = state.savedDefaultStake.toFixed(2);
      renderRound();
      updateStakeSaveButton();
    } catch (error) {
      notice(error.message, true);
    }
  }

  $('bingo-card-search').addEventListener('input', event => renderCatalog(event.target.value));
  $('bingo-call-interval').addEventListener('input', event => updateNumberAudioSpeed(event.currentTarget.value));
  $('bingo-download-cards').addEventListener('click', downloadCardCatalog);
  $('bingo-card-stake').addEventListener('input', () => {
    updatePotential();
    updateStakeSaveButton();
  });
  $('bingo-save-stake').addEventListener('click', async () => {
    const stake = Number($('bingo-card-stake').value);
    if (!Number.isFinite(stake) || stake < 0.01 || stake > 1000000) {
      return notice('Enter a stake between 0.01 and 1,000,000 ETB before saving.', true);
    }
    state.savingDefaultStake = true;
    updateStakeSaveButton();
    try {
      const result = await request('/stake-setting', {
        method: 'PUT',
        body: JSON.stringify({ defaultStake: stake })
      });
      state.savedDefaultStake = Number(result.defaultStake);
      $('bingo-card-stake').value = state.savedDefaultStake.toFixed(2);
      notice(`Default stake saved: ${money(state.savedDefaultStake)}.`);
    } catch (error) {
      notice(error.message, true);
    } finally {
      state.savingDefaultStake = false;
      updateStakeSaveButton();
    }
  });
  $('bingo-booking-form').addEventListener('submit', async event => {
    event.preventDefault();
    const cardIds = [...state.selectedCardIds].sort((left, right) => left - right);
    if (!cardIds.length) return notice('Select one or more available cards first.', true);
    const button = $('bingo-book-card');
    state.bookingInProgress = true;
    renderSelectedCard();
    try {
      window.clearTimeout(state.selectionSyncTimer);
      state.selectionSyncTimer = null;
      await state.selectionSyncPromise.catch(() => {});
      await persistSelectedCards();
      const booking = {
        cardIds,
        stake: Number($('bingo-card-stake').value),
        playerName: $('bingo-player-name').value,
        round: state.round ? Number(state.round.round) : null
      };
      const bookingKey = JSON.stringify(booking);
      if (!state.bookingAttempt || state.bookingAttempt.key !== bookingKey) {
        state.bookingAttempt = { key: bookingKey, requestId: makeBookingRequestId() };
      }
      const result = await request('/cards/book', {
        method: 'POST',
        body: JSON.stringify({
          ...booking,
          requestId: state.bookingAttempt.requestId
        })
      });
      state.bookingAttempt = null;
      setBalance(result.balance);
      state.selectedCardIds.clear();
      $('bingo-player-name').value = '';
      notice(`${result.bookings.length} card${result.bookings.length === 1 ? '' : 's'} booked for ${money(result.totalStake)} total stake.`);
      await refreshRound();
    } catch (error) {
      notice(error.message, true);
    } finally {
      state.bookingInProgress = false;
      renderCatalog($('bingo-card-search').value);
      renderSelectedCard();
      updatePotential();
    }
  });

  $('bingo-settings-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const result = await request('/settings', {
        method: 'PUT',
        body: JSON.stringify({
          pattern: $('bingo-pattern').value,
          payoutPercent: Number($('bingo-payout-percent').value),
          callIntervalSeconds: Number($('bingo-call-interval').value),
          shares: [1, 2, 3].map(rank => Number($(`bingo-share-${rank}`).value))
        })
      });
      notice('Round settings saved.');
      await refreshRound();
      $('bingo-settings-dialog').close();
    } catch (error) {
      notice(error.message, true);
    }
  });

  document.querySelectorAll('[data-interval-step]').forEach(button => button.addEventListener('click', () => {
    const input = $('bingo-call-interval');
    const min = Number(input.min);
    const max = Number(input.max);
    const current = Number(input.value);
    const value = Number.isFinite(current) ? current : min;
    input.value = String(Math.max(min, Math.min(max, value + Number(button.dataset.intervalStep))));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }));
  $('bingo-call-interval').addEventListener('change', event => {
    const input = event.currentTarget;
    const min = Number(input.min);
    const max = Number(input.max);
    const value = Number(input.value);
    if (Number.isFinite(value)) input.value = String(Math.max(min, Math.min(max, Math.round(value))));
    updateNumberAudioSpeed(input.value);
  });

  $('bingo-shuffle').addEventListener('click', () => {
    playShuffleMachineSound();
    postRoundAction('shuffle').catch(error => notice(error.message, true));
  });
  $('bingo-ready').addEventListener('click', () => postRoundAction('ready').catch(error => notice(error.message, true)));
  $('bingo-play').addEventListener('click', () => postRoundAction('play').catch(error => notice(error.message, true)));
  $('bingo-pause').addEventListener('click', () => postRoundAction('pause').catch(error => notice(error.message, true)));
  $('bingo-finish-round').addEventListener('click', () => postRoundAction('finish').catch(error => notice(error.message, true)));
  $('bingo-clear-selection').addEventListener('click', async () => {
    const button = $('bingo-clear-selection');
    button.disabled = true;
    try {
      window.clearTimeout(state.selectionSyncTimer);
      state.selectionSyncTimer = null;
      await state.selectionSyncPromise.catch(() => {});
      const result = await request('/round/selection/clear', { method: 'POST', body: '{}' });
      state.selectedCardIds.clear();
      notice(result.message || 'Selected cards cleared.');
      renderCatalog($('bingo-card-search').value);
      renderSelectedCard();
      updatePotential();
      await refreshRound();
    } catch (error) {
      notice(error.message, true);
      button.disabled = false;
    }
  });
  document.querySelectorAll('[data-winner-count]').forEach(button => button.addEventListener('click', () => {
    setWinnerCount(Number(button.dataset.winnerCount));
  }));
  $('bingo-new-round').addEventListener('click', async () => {
    try {
      const result = await request('/round/new', { method: 'POST', body: '{}' });
      document.querySelectorAll('.checker-card').forEach(form => {
        form.reset();
        form.querySelector('p').textContent = '';
        form.querySelector('p').className = '';
      });
      notice(`Round ${result.round} is open for bookings.`);
      await refreshRound();
    } catch (error) {
      notice(error.message, true);
    }
  });
  document.querySelectorAll('.checker-card').forEach(form => form.addEventListener('submit', async event => {
    event.preventDefault();
    const rank = Number(form.dataset.rank);
    const input = form.querySelector('input');
    const message = form.querySelector('p');
    try {
      const result = await request('/round/check', {
        method: 'POST',
        body: JSON.stringify({ rank, cardId: Number(input.value) })
      });
      queueSound('TSEGA-ASHENFUAL.mp3');
      setBalance(result.balance);
      notice(result.roundComplete
        ? `Round complete. The full prize pool has been paid to ${state.round.winnerTarget} winner${state.round.winnerTarget === 1 ? '' : 's'}. Start the new round when ready.`
        : `BINGO ${rank} verified and paid for card ${result.winner.cardId}.`);
      await refreshRound();
    } catch (error) {
      if (error.data && error.data.disqualified) {
        queueSound('TSEGA-CARTELA-ALASHENEFEM.mp3');
        await refreshRound();
        message.textContent = error.message;
        message.className = 'error';
        notice(error.message, true);
        return;
      }
      message.textContent = error.message;
      message.className = 'error';
      notice(error.message, true);
    }
  }));
  document.querySelectorAll('.checker-card input').forEach(input => input.addEventListener('input', () => {
    const message = input.closest('form').querySelector('p');
    message.textContent = '';
    message.className = '';
  }));
  function openBingoDisplay() {
    const displayWindow = window.open('/cashier/bingo/display.html', 'cashierBingoDisplay', 'popup,width=1280,height=900');
    if (displayWindow) {
      state.displayWindow = displayWindow;
      state.displaySoundEnabled = false;
    } else {
      notice('The caller display was blocked. Allow pop-ups for this site and try again.', true);
    }
  }
  $('cashier-bingo-launch-display').addEventListener('click', openBingoDisplay);
  $('cashier-bingo-open-display-footer').addEventListener('click', openBingoDisplay);
  window.addEventListener('message', event => {
    if (event.origin !== window.location.origin || !event.data) return;
    if (event.data.type === 'cashier-bingo-display-ready') {
      if (state.displayWindow && event.source !== state.displayWindow) return;
      state.displayWindow = event.source;
      return;
    }
    if (event.source === state.displayWindow &&
        event.data.type === 'cashier-bingo-display-sound-state') {
      const displaySoundEnabled = event.data.enabled === true;
      const newlyEnabled = displaySoundEnabled && !state.displaySoundEnabled;
      state.displaySoundEnabled = displaySoundEnabled;
      if (newlyEnabled && state.currentAudioIsNumber && state.currentAudio) {
        state.currentAudio.pause();
        state.currentAudio = null;
        state.currentAudioIsNumber = false;
        state.soundQueue = state.soundQueue.filter(sound => !sound.isNumber);
        playNextSound();
      }
    }
  });
  $('cashier-bingo-signout').addEventListener('click', async () => {
    try {
      await fetch('/api/cashier/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      window.location.assign('/cashier/');
    }
  });
  $('cashier-bingo-sidebar-toggle').addEventListener('click', () => {
    const collapsed = document.body.classList.toggle('cashier-bingo-sidebar-collapsed');
    $('cashier-bingo-sidebar-toggle').setAttribute('aria-expanded', String(!collapsed));
    $('cashier-bingo-sidebar-toggle').setAttribute('aria-label', collapsed ? 'Show navigation' : 'Hide navigation');
  });
  $('bingo-settings-launcher').addEventListener('click', () => {
    const dialog = $('bingo-settings-dialog');
    if (!dialog.open) dialog.showModal();
  });
  $('bingo-settings-close').addEventListener('click', () => $('bingo-settings-dialog').close());
  $('bingo-settings-dialog').addEventListener('click', event => {
    if (event.target === $('bingo-settings-dialog')) $('bingo-settings-dialog').close();
  });
  $('bingo-checker-launcher').addEventListener('click', () => {
    const dialog = $('bingo-checker-dialog');
    if (!dialog.open) dialog.showModal();
  });
  $('bingo-checker-close').addEventListener('click', () => $('bingo-checker-dialog').close());
  $('bingo-checker-dialog').addEventListener('click', event => {
    if (event.target === $('bingo-checker-dialog')) $('bingo-checker-dialog').close();
  });

  initialize();
  window.setInterval(async () => {
    if (state.pollBusy || !state.cashier) return;
    state.pollBusy = true;
    try {
      await refreshRound();
    } catch (error) {
      notice(error.message, true);
    } finally {
      state.pollBusy = false;
    }
  }, 1000);
  window.setInterval(() => {
    if (state.cashier) refreshSession().catch(error => notice(error.message, true));
  }, 15000);
})();
