(() => {
  'use strict';

  const API = '/api/cashier/redkeno';
  const DRAW_API = '/api/red-keno';
  const DRAW_COUNT = 20;
  const NUMBER_COUNT = 80;
  const CASHIER_ROUND_OFFSET = 1_000_000_000;
  const CASHIER_ROUND_SUFFIX = 'ETHWOLDBMWSTKH';
  const MAX_PICKS = 10;
  const DRAW_REVEAL_MS = 1500;
  const DRAWS_PER_PAGE = 8;
  const gameHost = document.getElementById('cashier-redkeno-game');
  const shell = document.querySelector('.cashier-redkeno-shell');
  let printout = null;
  const state = {
    cashier: null,
    schedule: null,
    serverTimeOffsetMs: 0,
    redKenoRtp: 95,
    selected: [],
    drafts: [],
    activeSlipTab: 1,
    pendingBets: [],
    recentTickets: [],
    draws: [],
    liveDraw: null,
    displayCallRound: null,
    displayCalledNumbers: [],
    drawnRounds: new Set(),
    completedRounds: new Set(),
    dueRounds: new Set(),
    countdownWarningRound: null,
    drawPage: 0,
    activeSpot: MAX_PICKS,
    displayWindow: null,
    isPrinting: false,
    pendingPrintConfirmation: null,
    processingPrintConfirmation: false,
    printCooldownUntil: 0,
    displaySyncReady: false,
    displaySoundEnabled: false,
    processingRounds: new Set(),
    retryAt: new Map(),
    saving: false,
    savePending: false,
    drawCycleRunning: false,
    drawingRound: null,
    machineShuffling: false,
    soundEnabled: true,
    saveTimer: null,
    scrollSlipPanelOnNextRender: false
  };
  let elements = null;
  let scheduleRequest = null;
  let observedScheduleRound = null;
  let statusTimer = null;
  let drawTimer = null;
  let printCooldownTimer = null;
  let countdownWarningPlayback = Promise.resolve();

  function byId(id) {
    return document.getElementById(id);
  }

  function displayAudioIsAvailable() {
    if (state.displaySoundEnabled && state.displayWindow && !state.displayWindow.closed) return true;
    state.displaySoundEnabled = false;
    return false;
  }

  function cashierRoundPrefix(yearIndex) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let remaining = Math.max(0, yearIndex);
    let prefix = '';
    do {
      prefix = alphabet[remaining % alphabet.length] + prefix;
      remaining = Math.floor(remaining / alphabet.length);
    } while (remaining > 0);
    return prefix.padStart(3, 'A');
  }

  function formatRound(round) {
    const value = Number(round);
    const schedule = state.schedule;
    if (!Number.isSafeInteger(value) || value < CASHIER_ROUND_OFFSET ||
        !schedule || !Number.isFinite(Number(schedule.roundResetStartedAt)) ||
        !Number.isFinite(Number(schedule.startedAt)) || !Number.isFinite(Number(schedule.interval))) {
      return `#${String(value).padStart(6, '0')}${CASHIER_ROUND_SUFFIX}`;
    }

    const intervalMs = Number(schedule.interval) * 1000;
    const localRound = value - CASHIER_ROUND_OFFSET;
    const currentLocalRound = Number(schedule.round) >= CASHIER_ROUND_OFFSET
      ? Number(schedule.round) - CASHIER_ROUND_OFFSET
      : 0;
    const roundStartedAt = Number(schedule.startedAt) +
      ((localRound - currentLocalRound - 1) * intervalMs);
    const seriesDate = new Date(Number(schedule.roundResetStartedAt));
    const roundDate = new Date(roundStartedAt);
    let yearIndex = roundDate.getUTCFullYear() - seriesDate.getUTCFullYear();
    const anniversaryAt = index => {
      const anniversary = new Date(seriesDate);
      anniversary.setUTCFullYear(seriesDate.getUTCFullYear() + index);
      return anniversary.getTime();
    };
    while (yearIndex > 0 && roundStartedAt < anniversaryAt(yearIndex)) yearIndex -= 1;
    while (roundStartedAt >= anniversaryAt(yearIndex + 1)) yearIndex += 1;
    const roundsInYear = Math.floor(
      Math.max(0, roundStartedAt - anniversaryAt(yearIndex)) / intervalMs
    ) + 1;
    return `${cashierRoundPrefix(yearIndex)}${roundsInYear}${CASHIER_ROUND_SUFFIX}`;
  }

  async function requestJSON(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new Error(`The server returned an invalid response (${response.status}).`);
    }
    if (!response.ok || !data || data.success === false) {
      throw new Error(data && data.message ? data.message : `Request failed (${response.status}).`);
    }
    return data;
  }

  function setNote(message, kind = '') {
    if (!elements || !elements.note) return;
    elements.note.textContent = message;
    elements.note.className = `fk-note${kind ? ` ${kind}` : ''}`;
  }

  function showNotice(message, isError = false) {
    const notice = byId('fkPrintNotice');
    if (!notice) return;
    notice.textContent = message;
    notice.classList.toggle('error', isError);
    notice.hidden = false;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      notice.hidden = true;
    }, 5000);
  }

  function formatMoney(value) {
    return `${(Number(value) || 0).toFixed(2)} ETB`;
  }

  function formatOdds(potentialWin, stake) {
    const odds = Number(stake) > 0 ? Number(potentialWin) / Number(stake) : 0;
    return `${odds.toFixed(2)}x`;
  }

  function makeRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
  }

  function validNumbers(numbers) {
    return Array.isArray(numbers) &&
      numbers.length > 0 &&
      numbers.length <= MAX_PICKS &&
      numbers.every(number => Number.isInteger(number) && number >= 1 && number <= NUMBER_COUNT) &&
      new Set(numbers).size === numbers.length;
  }

  async function loadGameMarkup() {
    const response = await fetch('/cashier/redkeno/game.html', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load the Red Keno page (${response.status}).`);
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    const game = template.content.querySelector('#page-red-keno');
    if (!game) throw new Error('The Red Keno page markup is incomplete.');
    const nodes = Array.from(template.content.childNodes)
      .filter(node => node.nodeType !== Node.ELEMENT_NODE || node.tagName !== 'SCRIPT');
    gameHost.replaceChildren(...nodes);
    printout = byId('fkSlipPrintout');
    elements = {
      board: byId('fkBoard'),
      spotRow: byId('fkSpotRow'),
      selected: byId('fkSelectionNumbers'),
      selectionSend: byId('fkSelectionSend'),
      selectionClear: byId('fkSelectionClear'),
      quickPick: byId('fkQuickPick'),
      quickClear: byId('fkQuickClear'),
      betAmount: byId('fkBetAmount'),
      playButton: byId('fkPlayBtn'),
      playCost: byId('fkPlayCost'),
      note: byId('fkNote'),
      standardOddsRows: byId('fkStandardOddsRows'),
      standardOddsRtp: byId('fkStandardOddsRtp'),
      standardOddsCurrentSpot: byId('fkStandardOddsCurrentSpot'),
      standardOddsCurrentMultiplier: byId('fkStandardOddsCurrentMultiplier'),
      slipPicks: byId('fkSlipPicks'),
      slipSummary: byId('fkSlipSummary'),
      slipPrint: byId('fkSlipPrint'),
      slipPrintAll: byId('fkSlipPrintAll'),
      slipClear: byId('fkSlipClear'),
      statSpot: byId('fkStatSpot'),
      statPicked: byId('fkStatPicked'),
      statDraw: byId('fkStatDraw'),
      statHits: byId('fkStatHits'),
      statStake: byId('fkStatStake'),
      statMaxWin: byId('fkStatMaxWin'),
      statusLine: byId('fkStatusLine'),
      fullscreenButton: byId('fkFullscreenBtn'),
      page: byId('page-red-keno'),
      betPanel: byId('fkBetAmount').closest('.fk-bet-panel'),
      drawCurrent: byId('fkDrawCurrent'),
      drawList: byId('fkDrawList'),
      drawPrev: byId('fkDrawPrev'),
      drawNext: byId('fkDrawNext'),
      drawPage: byId('fkDrawPage'),
      history: byId('fkHistory'),
      historyToggle: byId('fkHistoryToggle'),
      historyClose: byId('fkHistoryClose'),
      slipTabs: byId('fkSlipTabs'),
      slipDetailDialog: byId('fkSlipDetailDialog'),
      slipDetailTitle: byId('fkSlipDetailTitle'),
      slipDetailNumbers: byId('fkSlipDetailNumbers'),
      slipDetailStake: byId('fkSlipDetailStake'),
      slipDetailSummary: byId('fkSlipDetailSummary'),
      slipDetailClose: byId('fkSlipDetailClose'),
      slipDetailCloseAction: byId('fkSlipDetailCloseAction'),
      slipDetailCancel: byId('fkSlipDetailCancel'),
      countdown: byId('fkCountdown'),
      clock: byId('fkClock'),
      clockLabel: byId('fkClock') && byId('fkClock').querySelector('.fk-clock-label'),
      clockFill: byId('fkClockFill'),
      roundId: byId('fkRoundId'),
      soundToggle: byId('fkSoundToggle'),
      drawCurrentId: byId('fkDrawCurrentId'),
      drawCurrentNums: byId('fkDrawCurrentNums'),
      balls: byId('fkBalls'),
      machineStage: byId('fkMachineStage'),
      machineBallNum: byId('fkMachineBallNum'),
      machineProgress: byId('fkMachineProgress'),
      machineProgressFill: byId('fkMachineProgressFill'),
      result: byId('fkResultLine'),
      historyList: byId('fkHistoryList')
    };
    const missing = Object.entries(elements).filter(([, element]) => !element).map(([name]) => name);
    if (!printout) missing.push('fkSlipPrintout');
    if (missing.length) throw new Error(`Red Keno page is missing required controls: ${missing.join(', ')}.`);
  }

  function buildBoard() {
    const fragment = document.createDocumentFragment();
    for (let number = 1; number <= NUMBER_COUNT; number += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fk-num';
      button.dataset.num = String(number);
      button.setAttribute('aria-label', `Number ${number}`);
      button.textContent = String(number);
      fragment.appendChild(button);
    }
    elements.board.replaceChildren(fragment);

    const spots = document.createDocumentFragment();
    for (let count = 1; count <= MAX_PICKS; count += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fk-spot';
      button.dataset.spot = String(count);
      button.textContent = String(count);
      button.setAttribute('aria-label', `Pick up to ${count} numbers`);
      spots.appendChild(button);
    }
    elements.spotRow.replaceChildren(spots);
    buildMachineShuffle();
  }

  function buildMachineShuffle() {
    const glass = elements.machineStage.querySelector('.fk-machine-glass');
    if (!glass) throw new Error('Red Keno draw machine is missing its ball chamber.');
    const shuffle = document.createElement('div');
    shuffle.className = 'fk-cashier-shuffle';
    shuffle.setAttribute('aria-hidden', 'true');
    for (let number = 1; number <= NUMBER_COUNT; number += 1) {
      const ball = document.createElement('span');
      const position = (number - 1) % 40;
      ball.className = 'fk-cashier-shuffle-ball';
      ball.style.setProperty('--ball-position', String(position));
      ball.style.setProperty('--ball-ring', String(number > 40 ? 1 : 0));
      ball.textContent = String(number);
      shuffle.appendChild(ball);
    }
    glass.appendChild(shuffle);

    const presets = document.createDocumentFragment();
    [5, 10, 25, 50, 100, 200, 500, 1000].forEach(amount => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fk-mini-btn';
      button.dataset.stake = String(amount);
      button.textContent = String(amount);
      presets.appendChild(button);
    });
    byId('fkPresets').replaceChildren(presets);
  }

  function renderSelection() {
    elements.board.querySelectorAll('.fk-num').forEach(button => {
      const number = Number(button.dataset.num);
      button.classList.toggle('selected', state.selected.includes(number));
      button.classList.toggle('chosen', state.selected.includes(number));
      button.disabled = state.selected.length >= state.activeSpot && !state.selected.includes(number);
    });

    const chips = state.selected.map(number => {
      const chip = document.createElement('span');
      chip.className = 'fk-tk-num';
      chip.textContent = String(number);
      return chip;
    });
    if (!chips.length) {
      const empty = document.createElement('span');
      empty.className = 'fk-ticket-empty';
      empty.textContent = 'select numbers on the board';
      chips.push(empty);
    }
    elements.selected.replaceChildren(...chips);
    elements.selectionSend.disabled = !state.selected.length;
    elements.statSpot.textContent = String(state.selected.length || state.activeSpot);
    elements.statPicked.textContent = `${state.selected.length}/${state.activeSpot}`;
    elements.spotRow.querySelectorAll('[data-spot]').forEach(button => {
      button.classList.toggle('active', Number(button.dataset.spot) === state.activeSpot);
      button.setAttribute('aria-pressed', Number(button.dataset.spot) === state.activeSpot ? 'true' : 'false');
    });
    updateStakeSummary();
    broadcastDisplay();
  }

  function updateStakeSummary() {
    const stake = Number(elements.betAmount.value);
    const validStake = Number.isFinite(stake) && stake > 0 ? stake : 0;
    const draftStake = state.drafts.reduce((sum, draft) => sum + Number(draft.stake || 0), 0);
    const bookedStake = state.pendingBets.reduce((sum, bet) => sum + Number(bet.stake || 0), 0);
    const selectedWin = state.selected.length
      ? potentialWinFor(validStake, state.selected.length)
      : 0;
    const totalWin = state.drafts.reduce((sum, draft) =>
      sum + potentialWinFor(Number(draft.stake), draft.picks.length), 0) +
      state.pendingBets.reduce((sum, bet) => sum + Number(bet.potentialWin || 0), 0) +
      selectedWin;
    elements.playCost.textContent = formatMoney(draftStake + (state.selected.length ? validStake : 0));
    elements.statStake.textContent = formatMoney(
      bookedStake + draftStake + (state.selected.length ? validStake : 0)
    );
    elements.statMaxWin.textContent = formatMoney(totalWin);
    renderStandardOddsTable();
  }

  function renderStandardOddsTable() {
    if (!elements.standardOddsRows) return;
    const currentSpot = state.selected.length || state.activeSpot;
    const payouts = getPayoutRows();
    elements.standardOddsRows.replaceChildren(...payouts.map(payout => {
      const row = document.createElement('tr');
      if (payout.spot === currentSpot) row.className = 'is-current';
      [String(payout.spot), String(payout.hits) + '/' + String(payout.spot), payout.multiplier.toFixed(2) + 'x'].forEach(value => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
      return row;
    }));
    elements.standardOddsRtp.textContent = state.redKenoRtp.toFixed(1) + '%';
    elements.standardOddsCurrentSpot.textContent = String(currentSpot);
    const current = payouts.find(payout => payout.spot === currentSpot);
    elements.standardOddsCurrentMultiplier.textContent = current ? current.multiplier.toFixed(2) + 'x' : '-';
  }

  function potentialWinFor(stake, spot) {
    const probability = combination(DRAW_COUNT, spot) / combination(NUMBER_COUNT, spot);
    if (!(probability > 0) || !(stake > 0)) return 0;
    return Math.round((stake * (state.redKenoRtp / 100) / probability) * 100) / 100;
  }

  function getActiveSlipGroupKey() {
    const groupsByKey = new Map();
    const pending = state.pendingBets.slice().sort((first, second) =>
      (Number(first.slipNumber) || 0) - (Number(second.slipNumber) || 0) ||
      first.betId - second.betId
    );
    pending.forEach(bet => {
      const key = `paper:${bet.paperCode || bet.ticketCode || bet.betId}`;
      if (!groupsByKey.has(key)) groupsByKey.set(key, { key, pending: [], drafts: [] });
      groupsByKey.get(key).pending.push(bet);
    });
    state.drafts.forEach(draft => {
      const key = draft.paperGroup || `draft:${draft.id}`;
      if (!groupsByKey.has(key)) groupsByKey.set(key, { key, pending: [], drafts: [] });
      groupsByKey.get(key).drafts.push(draft);
    });

    const orderedGroups = [...groupsByKey.values()];
    if (!orderedGroups.length) return null;
    const index = Math.max(0, Math.min(state.activeSlipTab - 1, orderedGroups.length - 1));
    return orderedGroups[index].key;
  }

  function getGroupStakeValueForActiveSlip() {
    if (!state.drafts.length) return Number(elements.betAmount.value) || 0;
    const values = state.drafts.map(draft => Number(draft.stake) || 0);
    const unique = [...new Set(values)];
    return unique.length === 1 ? unique[0] : values[0];
  }

  function syncGrandStakeValue() {
    const value = getGroupStakeValueForActiveSlip();
    if (Number.isFinite(value) && value > 0) {
      elements.betAmount.value = String(Math.round(value * 100) / 100);
    }
    updateStakeSummary();
  }

  function applyStakeToActiveSlip(stake) {
    const safeStake = Number(stake);
    if (!Number.isFinite(safeStake) || safeStake <= 0 || safeStake > 1000000) return;

    const roundedStake = Math.round(safeStake * 100) / 100;
    elements.betAmount.value = String(roundedStake);

    if (!state.drafts.length) {
      updateStakeSummary();
      return;
    }

    state.drafts.forEach(draft => {
      draft.stake = roundedStake;
    });

    renderSlips();
    updateStakeSummary();
    saveStateSoon();
  }

  function renderSlips() {
    const groupsByKey = new Map();
    const groupFor = key => {
      if (!groupsByKey.has(key)) groupsByKey.set(key, { key, pending: [], drafts: [] });
      return groupsByKey.get(key);
    };
    const pending = state.pendingBets.slice().sort((first, second) =>
      (Number(first.slipNumber) || 0) - (Number(second.slipNumber) || 0) ||
      first.betId - second.betId
    );
    state.drafts.forEach((draft, index) => {
      const key = draft.paperGroup || `draft:${draft.id}`;
      groupFor(key).drafts.push({ draft, index });
    });
    const groups = [...groupsByKey.values()];
    const openSlipCount = state.drafts.length;
    const awaitingPrintConfirmation = Boolean(state.pendingPrintConfirmation);
    const tabCount = groups.length + 1;
    state.activeSlipTab = Math.min(
      Math.max(1, state.activeSlipTab),
      tabCount
    );
    const tabs = Array.from({ length: tabCount }, (_, index) => {
      const slipNumber = index + 1;
      const button = document.createElement('button');
      const group = groups[index];
      button.className = `fk-slip-tab${slipNumber === state.activeSlipTab ? ' active' : ''}${group ? ' filled' : ''}`;
      button.type = 'button';
      button.id = `fkSlipTab${slipNumber}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', slipNumber === state.activeSlipTab ? 'true' : 'false');
      button.setAttribute('aria-controls', 'fkSlipPicks');
      button.disabled = awaitingPrintConfirmation || slipNumber > groups.length + 1;
      button.dataset.slipTab = String(slipNumber);
      button.textContent = `SLIP ${slipNumber}`;
      const rowCount = group ? group.drafts.length : 0;
      button.setAttribute('aria-label', group
        ? `Slip ${slipNumber}, ${rowCount} sub-slip${rowCount === 1 ? '' : 's'}`
        : `Add slip ${slipNumber}`);
      if (group) {
        const count = document.createElement('span');
        count.className = 'fk-slip-tab-count';
        count.setAttribute('aria-hidden', 'true');
        count.textContent = String(rowCount);
        button.appendChild(count);
      }
      return button;
    });
    elements.slipTabs.replaceChildren(...tabs);
    elements.slipPicks.setAttribute('aria-labelledby', `fkSlipTab${state.activeSlipTab}`);

    const rows = [];
    const addSlipRow = ({ slipNumber, subSlipNumber, picks, stake, potentialWin, draftIndex, ticketCode, round }) => {
      const row = document.createElement('div');
      row.className = `fk-sub-slip-row${draftIndex === undefined ? ' booked' : ''}`;
      row.dataset.slipNumber = String(slipNumber);
      const head = document.createElement('div');
      head.className = 'fk-sub-slip-head';
      const label = document.createElement('strong');
      label.textContent = `SUB-SLIP ${subSlipNumber} · ${picks.length} NUMBERS`;
      head.appendChild(label);

      if (draftIndex !== undefined) {
        const detailButton = document.createElement('button');
        detailButton.className = 'fk-mini-btn fk-sub-slip-detail';
        detailButton.type = 'button';
        detailButton.dataset.detailDraft = String(draftIndex);
        detailButton.dataset.subSlipNumber = String(subSlipNumber);
        detailButton.disabled = awaitingPrintConfirmation;
        detailButton.setAttribute('aria-label', `View details for slip ${slipNumber}, sub-slip ${subSlipNumber}`);
        detailButton.textContent = 'DETAILS';
        head.appendChild(detailButton);
      }

      const details = document.createElement('span');
      details.className = 'fk-sub-slip-details';
      if (draftIndex !== undefined) details.dataset.draftDetails = String(draftIndex);
      details.textContent =
        `STAKE ${formatMoney(stake)} · ODDS ${formatOdds(potentialWin, stake)} · POSSIBLE WIN ${formatMoney(potentialWin)}`;

      row.append(head, details);
      if (ticketCode) {
        const ticket = document.createElement('span');
        ticket.className = 'fk-sub-slip-ticket';
        ticket.textContent = `BOOKED · DRAW ${formatRound(round)} · TICKET ${ticketCode}`;
        row.appendChild(ticket);
      }
      rows.push(row);
    };

    const activeGroup = groups[state.activeSlipTab - 1];
    if (activeGroup) {
      activeGroup.drafts.forEach(({ draft, index }, subSlipIndex) => addSlipRow({
        slipNumber: subSlipIndex + 1,
        subSlipNumber: subSlipIndex + 1,
        picks: draft.picks,
        stake: draft.stake,
        potentialWin: potentialWinFor(Number(draft.stake), draft.picks.length),
        draftIndex: index
      }));
    } else {
      const empty = document.createElement('div');
      empty.className = 'fk-ticket-empty';
      empty.textContent = `Slip ${state.activeSlipTab} is ready. Select numbers and add this slip.`;
      rows.push(empty);
    }
    elements.slipPicks.replaceChildren(...rows);
    syncGrandStakeValue();
    if (state.scrollSlipPanelOnNextRender) {
      window.requestAnimationFrame(() => {
        const container = elements.slipPicks;
        container.scrollTop = container.scrollHeight;
        state.scrollSlipPanelOnNextRender = false;
      });
    }
    const totalOpenStake = state.drafts.reduce((sum, draft) => sum + Number(draft.stake || 0), 0);
    elements.slipSummary.textContent = `${openSlipCount} OPEN SLIPS · ${formatMoney(totalOpenStake)}`;
    syncPrintCooldownControls();
    elements.slipClear.disabled = awaitingPrintConfirmation || (!state.drafts.length && !state.selected.length);
    elements.betAmount.disabled = awaitingPrintConfirmation;
    elements.slipDetailCancel.disabled = awaitingPrintConfirmation;
    updateStakeSummary();
    saveStateSoon();
  }

  function openSlipDetails(draftIndex, subSlipNumber) {
    const draft = state.drafts[draftIndex];
    if (!draft) return;
    elements.slipDetailDialog.dataset.draftIndex = String(draftIndex);
    elements.slipDetailTitle.textContent = `SLIP ${state.activeSlipTab} · SUB-SLIP ${subSlipNumber}`;
    elements.slipDetailNumbers.replaceChildren(...draft.picks.map(number => {
      const chip = document.createElement('span');
      chip.className = 'fk-tk-num';
      chip.textContent = String(number);
      return chip;
    }));
    elements.slipDetailStake.value = String(draft.stake);
    elements.slipDetailStake.disabled = Boolean(state.pendingPrintConfirmation);
    elements.slipDetailCancel.disabled = Boolean(state.pendingPrintConfirmation);
    updateSlipDetailSummary(draft);
    elements.slipDetailDialog.showModal();
    elements.slipDetailStake.focus();
  }

  function updateSlipDetailSummary(draft) {
    const potentialWin = potentialWinFor(Number(draft.stake), draft.picks.length);
    elements.slipDetailSummary.textContent =
      `${draft.picks.length} NUMBERS · STAKE ${formatMoney(draft.stake)} · ODDS ${formatOdds(potentialWin, draft.stake)} · POSSIBLE WIN ${formatMoney(potentialWin)}`;
  }

  function updateSlipDetailStake(event) {
    const draftIndex = Number(elements.slipDetailDialog.dataset.draftIndex);
    const draft = state.drafts[draftIndex];
    const stake = Number(elements.slipDetailStake.value);
    if (!draft || !Number.isFinite(stake) || stake <= 0 || stake > 1000000) return;

    draft.stake = Math.round(stake * 100) / 100;
    if (event.type === 'change') elements.slipDetailStake.value = String(draft.stake);
    updateSlipDetailSummary(draft);
    const rowSummary = elements.slipPicks.querySelector(`[data-draft-details="${draftIndex}"]`);
    if (rowSummary) {
      const potentialWin = potentialWinFor(draft.stake, draft.picks.length);
      rowSummary.textContent =
        `STAKE ${formatMoney(draft.stake)} · ODDS ${formatOdds(potentialWin, draft.stake)} · POSSIBLE WIN ${formatMoney(potentialWin)}`;
    }
    syncGrandStakeValue();
    const totalDraftStake = state.drafts.reduce((sum, item) => sum + Number(item.stake || 0), 0);
    elements.slipSummary.textContent = `${state.drafts.length} OPEN SLIPS · ${formatMoney(totalDraftStake)}`;
    updateStakeSummary();
    saveStateSoon();
  }

  function cancelSlipDetail() {
    const draftIndex = Number(elements.slipDetailDialog.dataset.draftIndex);
    if (!state.drafts[draftIndex]) return;
    state.drafts.splice(draftIndex, 1);
    elements.slipDetailDialog.close();
    renderSlips();
  }

  function syncPrintCooldownControls() {
    if (!elements) return;
    const remaining = Math.max(0, Math.ceil((state.printCooldownUntil - Date.now()) / 1000));
    const awaitingPrintConfirmation = Boolean(state.pendingPrintConfirmation);
    const bookingWindow = getBookingWindowStatus();
    const draftStake = state.drafts.reduce((total, draft) => total + Number(draft.stake || 0), 0);
    const packageInsufficient = state.cashier && state.cashier.walletMode === 'package' &&
      draftStake > Number(state.cashier.packageBalance || 0);
    const newBetsLocked = awaitingPrintConfirmation || remaining > 0 || !bookingWindow.open ||
      Boolean(packageInsufficient);
    const printLabel = elements.playButton.querySelector('.fk-play-label');
    const waitLabel = packageInsufficient ? 'PACKAGE BALANCE LOW'
      : remaining ? `WAIT ${remaining}s` : bookingWindow.label;
    elements.slipPrint.textContent = newBetsLocked ? waitLabel : 'PRINT TICKET';
    if (printLabel) printLabel.textContent = newBetsLocked ? waitLabel : 'PRINT';
    elements.slipPrint.disabled = !state.drafts.length || newBetsLocked;
    elements.slipPrintAll.disabled = !state.pendingBets.length || awaitingPrintConfirmation;
    elements.playButton.disabled = newBetsLocked;
    if (awaitingPrintConfirmation && !state.processingPrintConfirmation) {
      byId('cashier-redkeno-print-confirmed').disabled = !bookingWindow.open;
      byId('cashier-redkeno-print-not-printed').disabled = false;
    }
  }

  function getBookingWindowStatus(schedule = state.schedule) {
    if (!schedule) return { open: false, label: 'SYNC DRAW' };
    const seconds = Number(schedule.countdown);
    if (!Number.isFinite(seconds)) return { open: false, label: 'SYNC DRAW' };
    if (seconds <= 0) return { open: false, label: 'NEXT ROUND' };
    if (seconds <= 8) return { open: false, label: `DRAW IN ${seconds}s` };
    return { open: true, label: '' };
  }

  function startPrintCooldown() {
    window.clearInterval(printCooldownTimer);
    const update = () => {
      syncPrintCooldownControls();
      if (Date.now() >= state.printCooldownUntil) {
        window.clearInterval(printCooldownTimer);
        printCooldownTimer = null;
        state.printCooldownUntil = 0;
        renderSlips();
      }
    };
    update();
    printCooldownTimer = window.setInterval(update, 250);
  }

  function addSelectionToSlip() {
    if (!validNumbers(state.selected)) {
      setNote('Select between 1 and 10 unique numbers before adding a slip.', 'warn');
      return false;
    }
    const stake = Number(elements.betAmount.value);
    if (!Number.isFinite(stake) || stake <= 0 || stake > 1000000) {
      setNote('Enter a valid stake between 0.01 and 1,000,000 ETB.', 'warn');
      return false;
    }
    const groups = new Map();
    state.drafts.forEach(draft => {
      const key = draft.paperGroup || `draft:${draft.id}`;
      if (!groups.has(key)) groups.set(key, true);
    });
    const currentGroup = [...groups.keys()][state.activeSlipTab - 1];
    const paperGroup = currentGroup || `draft:${makeRequestId()}`;
    state.drafts.push({
      id: makeRequestId(),
      paperGroup,
      picks: state.selected.slice().sort((a, b) => a - b),
      stake: Math.round(stake * 100) / 100
    });
    state.selected = [];
    state.scrollSlipPanelOnNextRender = true;
    renderSelection();
    renderSlips();
    setNote(`Selection added as a sub-slip on open Slip ${state.activeSlipTab}. You can add another selection to this slip.`);
    return true;
  }

  async function loadCashier() {
    const data = await requestJSON(`${API}/session`);
    state.cashier = data.cashier;
    const shop = [state.cashier.shop_name, state.cashier.location].filter(Boolean).join(' · ');
    byId('cashier-redkeno-profile').textContent =
      [state.cashier.full_name || state.cashier.username, shop].filter(Boolean).join(' · ');
    updateBalance(state.cashier.red_keno_balance);
  }

  function combination(n, r) {
    if (r < 0 || r > n) return 0;
    r = Math.min(r, n - r);
    let value = 1;
    for (let index = 1; index <= r; index += 1) value = value * (n - r + index) / index;
    return value;
  }

  function getPayoutRows() {
    return Array.from({ length: MAX_PICKS }, (_, index) => {
      const spot = index + 1;
      const baseMultiplier = spot === 1 ? 8 : 1;
      const probability = combination(DRAW_COUNT, spot) /
        combination(NUMBER_COUNT, spot);
      return {
        spot,
        hits: spot,
        multiplier: probability > 0
          ? baseMultiplier * (state.redKenoRtp / 100) / (probability * baseMultiplier)
          : 0
      };
    });
  }

  function updateBalance(balance) {
    const amount = Number(balance);
    if (!Number.isFinite(amount)) return;
    if (state.cashier) state.cashier.red_keno_balance = amount;
    const balanceDisplay = byId('cashier-redkeno-balance');
    if (balanceDisplay) balanceDisplay.textContent = `Balance: ${formatMoney(amount)}`;
  }

  async function loadSavedState() {
    const data = await requestJSON(`${API}/state`);
    state.pendingBets = (data.pendingBets || []).map(normalizeBet);
    state.recentTickets = (data.recentTickets || []).map(normalizeBet);
    const saved = data.state;
    if (saved && typeof saved === 'object') {
      if (Array.isArray(saved.drafts)) {
        state.drafts = saved.drafts.filter(draft =>
          draft && typeof draft.id === 'string' &&
          validNumbers(draft.picks) &&
          Number.isFinite(Number(draft.stake)) &&
          Number(draft.stake) > 0
        ).map(draft => ({
          ...draft,
          paperGroup: typeof draft.paperGroup === 'string' ? draft.paperGroup : draft.id
        }));
      }
      if (Number.isInteger(saved.activeSlipTab) && saved.activeSlipTab > 0) {
        state.activeSlipTab = saved.activeSlipTab;
      }
      if (Array.isArray(saved.selected)) {
        state.selected = [...new Set(saved.selected)]
          .filter(number => Number.isInteger(number) && number >= 1 && number <= NUMBER_COUNT)
          .slice(0, MAX_PICKS);
      }
      if (Array.isArray(saved.draws)) {
        state.draws = saved.draws.filter(draw =>
          draw && typeof draw.id === 'string' &&
          Array.isArray(draw.numbers) && draw.numbers.length === DRAW_COUNT &&
          draw.numbers.every(number => Number.isInteger(number) && number >= 1 && number <= NUMBER_COUNT)
        ).slice(0, 40);
      }
      if (saved.liveDraw && Number.isInteger(Number(saved.liveDraw.round)) &&
          Number(saved.liveDraw.round) >= 1 && Array.isArray(saved.liveDraw.calledNumbers) &&
          saved.liveDraw.calledNumbers.length <= DRAW_COUNT &&
          saved.liveDraw.calledNumbers.every(number => Number.isInteger(number) && number >= 1 && number <= NUMBER_COUNT) &&
          new Set(saved.liveDraw.calledNumbers).size === saved.liveDraw.calledNumbers.length) {
        state.liveDraw = {
          round: Number(saved.liveDraw.round),
          calledNumbers: saved.liveDraw.calledNumbers.slice()
        };
      }
      if (Number.isInteger(saved.drawPage) && saved.drawPage >= 0) state.drawPage = saved.drawPage;
    }
    state.drawnRounds = new Set(state.draws.map(draw => Number(draw.id)).filter(Number.isInteger));
    const latestDraw = state.draws[0];
    if (latestDraw) {
      state.displayCallRound = Number(latestDraw.id);
      state.displayCalledNumbers = latestDraw.numbers.slice();
    }
    if (state.liveDraw) {
      state.displayCallRound = state.liveDraw.round;
      state.displayCalledNumbers = state.liveDraw.calledNumbers.slice();
    }
    renderSelection();
    renderSlips();
    renderDraws();
    renderHistory();
  }

  function normalizeBet(bet) {
    return {
      ...bet,
      betId: Number(bet.betId),
      round: Number(bet.round),
      interval: Number(bet.interval),
      stake: Number(bet.stake),
      spot: Number(bet.spot),
      picks: Array.isArray(bet.picks) ? bet.picks : [],
      payout: Number(bet.payout || 0),
      potentialWin: Number(bet.potentialWin || 0),
      paperCode: typeof bet.paperCode === 'string'
        ? bet.paperCode
        : typeof bet.ticketCode === 'string' ? bet.ticketCode : ''
    };
  }

  function saveStateSoon() {
    if (!state.cashier) return;
    window.clearTimeout(state.saveTimer);
    state.saveTimer = window.setTimeout(() => {
      if (state.saving) {
        state.savePending = true;
        return;
      }
      state.saving = true;
      requestJSON(`${API}/state`, {
        method: 'POST',
        body: JSON.stringify({
          state: {
            selected: state.selected,
            drafts: state.drafts,
            activeSlipTab: state.activeSlipTab,
            draws: state.draws.slice(0, 40),
            drawPage: state.drawPage,
            liveDraw: state.liveDraw
              ? { round: state.liveDraw.round, calledNumbers: state.liveDraw.calledNumbers.slice() }
              : null
          }
        })
      }).catch(error => {
        console.error('Could not save cashier Red Keno state:', error);
        setNote(`Could not save the current slip: ${error.message}`, 'error');
      }).finally(() => {
        state.saving = false;
        if (state.savePending) {
          state.savePending = false;
          saveStateSoon();
        }
      });
    }, 300);
  }

  async function refreshSchedule(force = false) {
    if (scheduleRequest && !force) return scheduleRequest;
    if (scheduleRequest) await scheduleRequest;
    scheduleRequest = requestJSON(`${DRAW_API}/schedule?source=cashier`).then(data => {
      const currentRound = Number(data.round);
      if (Number.isInteger(currentRound)) {
        if (observedScheduleRound !== null && currentRound > observedScheduleRound) {
          queueCurrentRound(data);
        }
        observedScheduleRound = currentRound;
      }
      state.schedule = data;
      state.serverTimeOffsetMs = Number(data.serverNow) - Date.now();
      updateCountdown();
      renderDraws();
      broadcastDisplay();
      return data;
    }).finally(() => {
      scheduleRequest = null;
    });
    return scheduleRequest;
  }

  function updateCountdown() {
    if (!state.schedule || !elements) return;
    const interval = Number(state.schedule.interval) || 60;
    const nextDrawAt = Number(state.schedule.startedAt) + (interval * 1000);
    const serverNow = Date.now() + (Number(state.serverTimeOffsetMs) || 0);
    const left = Math.max(0, Number.isFinite(nextDrawAt)
      ? Math.ceil((nextDrawAt - serverNow) / 1000)
      : Number(state.schedule.countdown) || 0);
    state.schedule.countdown = left;
    const drawing = state.drawingRound !== null;
    elements.countdown.textContent = drawing
      ? 'LIVE'
      : `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
    if (elements.clockLabel) elements.clockLabel.textContent = drawing ? 'DRAWING' : 'NEXT DRAW';
    elements.clock.classList.toggle('drawing', drawing);
    elements.clock.classList.toggle('urgent', !drawing && left > 0 && left <= 5);
    elements.clockFill.style.width =
      `${drawing ? 0 : Math.min(100, Math.round((left / interval) * 100))}%`;
    const nextRoundLabel = state.schedule.nextRoundLabel ||
      `#${String(state.schedule.nextRound).padStart(6, '0')}${CASHIER_ROUND_SUFFIX}`;
    elements.roundId.textContent = nextRoundLabel;
    elements.statDraw.textContent = nextRoundLabel;
    const shouldShuffle = !drawing && left > 0 && left <= 6;
    const warningRound = Number(state.schedule.nextRound) || Number(state.schedule.round);
    if (shouldShuffle && state.soundEnabled && state.countdownWarningRound !== warningRound) {
      state.countdownWarningRound = warningRound;
      playCountdownWarning();
    }
    elements.machineStage.classList.toggle('shuffling', shouldShuffle);
    syncPrintCooldownControls();
    if (state.machineShuffling !== shouldShuffle) {
      state.machineShuffling = shouldShuffle;
      broadcastDisplay();
    }
  }

  function queueCurrentRound(schedule) {
    const round = Number(schedule && schedule.round);
    if (Number.isInteger(round) && round >= 1) state.dueRounds.add(round);
  }

  async function processDueRounds() {
    if (!state.schedule || state.drawCycleRunning || !Number.isInteger(Number(state.schedule.round))) return;
    const currentRound = Number(state.schedule.round);
    if (currentRound < 1) return;
    const roundsToProcess = new Set(state.pendingBets
      .filter(bet => bet.round <= currentRound)
      .map(bet => bet.round));
    state.dueRounds.forEach(round => {
      if (round <= currentRound) roundsToProcess.add(round);
    });
    const rounds = [...roundsToProcess].sort((a, b) => a - b);
    if (!rounds.length) return;

    state.drawCycleRunning = true;
    try {
      for (const round of rounds) {
        const retryAt = state.retryAt.get(round) || 0;
        if (state.processingRounds.has(round) || Date.now() < retryAt) continue;
        state.processingRounds.add(round);
        state.drawingRound = round;
        updateCountdown();
        const calledNumbers = state.liveDraw && state.liveDraw.round === round
          ? state.liveDraw.calledNumbers
          : [];
        broadcastDisplay(true, round, calledNumbers);
        try {
          await runRound(round);
          state.dueRounds.delete(round);
          state.retryAt.delete(round);
        } catch (error) {
          console.error(`Could not process Red Keno round ${round}:`, error);
          setNote(`Draw ${formatRound(round)} could not be completed: ${error.message}. Retrying shortly.`, 'error');
          state.retryAt.set(round, Date.now() + 5000);
        } finally {
          state.processingRounds.delete(round);
          if (state.drawingRound === round) {
            state.drawingRound = null;
            updateCountdown();
            broadcastDisplay();
          }
        }
      }
    } finally {
      state.drawCycleRunning = false;
    }
  }

  async function runRound(round) {
    const roundBets = state.pendingBets.filter(bet => bet.round === round);
    const interval = roundBets.length
      ? roundBets[0].interval
      : Number(state.schedule.interval);
    const data = await requestJSON(
      `${DRAW_API}/draw?round=${encodeURIComponent(round)}&interval=${encodeURIComponent(interval)}&source=cashier`
    );
    if (!Array.isArray(data.numbers) || data.numbers.length !== DRAW_COUNT ||
        new Set(data.numbers).size !== DRAW_COUNT ||
        data.numbers.some(number => !Number.isInteger(number) || number < 1 || number > NUMBER_COUNT)) {
      throw new Error('The draw returned invalid numbers.');
    }
    if (!state.drawnRounds.has(round)) {
      const drawStartedAt = Number(data.startedAt) ||
        Number(state.schedule && state.schedule.startedAt);
      await revealDraw(round, data.numbers, roundBets, drawStartedAt);
      state.drawnRounds.add(round);
      state.draws.unshift({ id: String(round), numbers: data.numbers.slice() });
      state.draws = state.draws.slice(0, 40);
      state.liveDraw = null;
      state.drawPage = 0;
      renderDraws();
      saveStateSoon();
    }
    const scheduledRound = Number(state.schedule.round);
    if (round <= scheduledRound && round >= scheduledRound - 1 && !state.completedRounds.has(round)) {
      await requestJSON(`${DRAW_API}/complete`, {
        method: 'POST',
        body: JSON.stringify({ round, interval, source: 'cashier' })
      });
      state.completedRounds.add(round);
      await refreshSchedule(true);
    }
    for (const bet of roundBets) {
      const result = await requestJSON(`${API}/bets/${encodeURIComponent(bet.betId)}/settle`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      updateBalance(result.balance);
      state.pendingBets = state.pendingBets.filter(item => item.betId !== bet.betId);
      const settled = {
        ...bet,
        status: result.status,
        hits: Array.isArray(result.hits) ? result.hits : [],
        payout: Number(result.payout) || 0,
        redeemedAt: result.redeemedAt || null,
        expiresAt: result.expiresAt || null
      };
      state.recentTickets = [settled, ...state.recentTickets.filter(item => item.betId !== bet.betId)].slice(0, 25);
    }
    renderHistory();
    renderSlips();
    const hits = roundBets.reduce((count, bet) =>
      count + data.numbers.filter(number => bet.picks.includes(number)).length, 0);
    elements.result.textContent = hits
      ? `DRAW ${formatRound(round)} COMPLETE · ${hits} HIT${hits === 1 ? '' : 'S'}`
      : roundBets.length
        ? `DRAW ${formatRound(round)} COMPLETE · NO HITS`
        : `DRAW ${formatRound(round)} COMPLETE`;
    elements.result.className = `fk-result${hits ? ' win' : ' lose'}`;
    elements.statDraw.textContent = formatRound(round);
    elements.statHits.textContent = String(hits);
    elements.statusLine.textContent = roundBets.length
      ? `DRAW ${formatRound(round)} COMPLETE · ${hits} HIT${hits === 1 ? '' : 'S'} · ${roundBets.length} TICKET${roundBets.length === 1 ? '' : 'S'}`
      : `DRAW ${formatRound(round)} COMPLETE · WAITING FOR NEXT DRAW`;
    setNote(roundBets.length
      ? `Draw ${formatRound(round)} is complete. Ticket results are ready to check or redeem.`
      : `Draw ${formatRound(round)} is complete. The next draw is scheduled.`);
    broadcastDisplay();
  }

  async function revealDraw(round, numbers, roundBets, startedAt) {
    const marked = new Set(roundBets.flatMap(bet => bet.picks));
    const savedCalls = state.liveDraw && state.liveDraw.round === round
      ? state.liveDraw.calledNumbers
      : [];
    const resumeCount = savedCalls.length <= numbers.length &&
      savedCalls.every((number, index) => number === numbers[index])
      ? savedCalls.length
      : 0;
    state.liveDraw = { round, calledNumbers: numbers.slice(0, resumeCount) };
    elements.balls.replaceChildren();
    elements.machineStage.classList.add('drawing');
    elements.drawCurrentId.textContent = `DRAW ${formatRound(round)}`;
    elements.drawCurrentNums.replaceChildren();
    elements.machineStage.classList.add('drawing');
    elements.drawCurrent.classList.add('waiting');
    elements.drawCurrent.classList.remove('filled');
    elements.drawCurrentId.textContent = `DRAW ${formatRound(round)} · CALLING`;
    elements.statDraw.textContent = formatRound(round);
    elements.statHits.textContent = '—';
    elements.statusLine.textContent = `CALLING NUMBERS · DRAW ${formatRound(round)}`;
    for (let index = 0; index < resumeCount; index += 1) {
      const number = numbers[index];
      const ball = document.createElement('span');
      ball.className = `fk-ball${marked.has(number) ? ' hit' : ''}`;
      ball.textContent = String(number);
      elements.balls.appendChild(ball);
      elements.machineBallNum.textContent = String(number);
      const currentNumber = document.createElement('span');
      currentNumber.className = 'fk-draw-current-num';
      currentNumber.textContent = String(number);
      elements.drawCurrentNums.appendChild(currentNumber);
      elements.board.querySelectorAll('.fk-num').forEach(button => {
        const value = Number(button.dataset.num);
        button.classList.toggle('hit', numbers.slice(0, index + 1).includes(value));
        button.classList.toggle('locked', numbers.slice(0, index + 1).includes(value) && marked.has(value));
      });
    }
    elements.machineProgress.textContent = resumeCount
      ? `DRAWING BALL ${String(resumeCount).padStart(2, '0')} / ${DRAW_COUNT}`
      : `DRAWING BALL 00 / ${DRAW_COUNT}`;
    elements.machineProgressFill.style.width = `${Math.round((resumeCount / DRAW_COUNT) * 100)}%`;
    if (resumeCount > 0) saveStateSoon();

    const revealStartedAt = Number(startedAt) || (Date.now() + state.serverTimeOffsetMs);
    let revealedCount = resumeCount;
    while (revealedCount < numbers.length) {
      const serverNow = Date.now() + state.serverTimeOffsetMs;
      const scheduledCount = Math.min(
        numbers.length,
        Math.max(1, 1 + Math.floor(Math.max(0, serverNow - revealStartedAt) / DRAW_REVEAL_MS))
      );
      const nextCount = Math.max(revealedCount + 1, scheduledCount);
      for (let index = revealedCount; index < nextCount; index += 1) {
        const number = numbers[index];
        const ball = document.createElement('span');
        ball.className = `fk-ball${marked.has(number) ? ' hit' : ''}`;
        ball.textContent = String(number);
        elements.balls.appendChild(ball);
        const currentNumber = document.createElement('span');
        currentNumber.className = 'fk-draw-current-num';
        currentNumber.textContent = String(number);
        elements.drawCurrentNums.appendChild(currentNumber);
      }
      const currentNumber = numbers[nextCount - 1];
      elements.machineBallNum.textContent = String(currentNumber);
      elements.machineProgress.textContent =
        `DRAWING BALL ${String(nextCount).padStart(2, '0')} / ${DRAW_COUNT}`;
      elements.machineProgressFill.style.width = `${Math.round((nextCount / DRAW_COUNT) * 100)}%`;
      const calledNumbers = numbers.slice(0, nextCount);
      elements.board.querySelectorAll('.fk-num').forEach(button => {
        const value = Number(button.dataset.num);
        const called = calledNumbers.includes(value);
        button.classList.toggle('hit', called);
        button.classList.toggle('locked', called && marked.has(value));
      });
      state.liveDraw.calledNumbers = calledNumbers;
      saveStateSoon();
      broadcastDisplay(true, round, calledNumbers);
      if (!displayAudioIsAvailable()) await playDrawSound(currentNumber);
      revealedCount = nextCount;
      const nextCallAt = revealStartedAt + (revealedCount * DRAW_REVEAL_MS);
      const waitMs = nextCallAt - (Date.now() + state.serverTimeOffsetMs);
      if (waitMs > 0) await new Promise(resolve => window.setTimeout(resolve, waitMs));
    }
    const finishAt = revealStartedAt + (numbers.length * DRAW_REVEAL_MS);
    const finishDelay = finishAt - (Date.now() + state.serverTimeOffsetMs);
    if (finishDelay > 0) await new Promise(resolve => window.setTimeout(resolve, finishDelay));
    elements.machineStage.classList.remove('drawing');
    elements.machineProgress.textContent = `DRAW COMPLETE / ${DRAW_COUNT}`;
    elements.drawCurrent.classList.remove('waiting');
    elements.drawCurrent.classList.add('filled');
    elements.drawCurrentId.textContent = `DRAW ${formatRound(round)}`;
    renderDraws();
    broadcastDisplay(false, round, numbers);
  }

  async function bookAndPrint() {
    if (state.isPrinting) {
      setNote('A ticket is already being printed. Please wait for the print dialog to close.', 'warn');
      return;
    }
    if (state.pendingPrintConfirmation) {
      setNote('Confirm or dismiss the previous print first.', 'warn');
      return;
    }
    if (Date.now() < state.printCooldownUntil) {
      setNote('Printing is temporarily disabled after booking. Wait a few seconds.', 'warn');
      return;
    }
    if (!getBookingWindowStatus().open) {
      setNote('New ticket booking closes during the final 8 seconds before a draw. It will reopen for the next round.', 'warn');
      syncPrintCooldownControls();
      return;
    }
    if (state.selected.length && !addSelectionToSlip()) return;
    if (!state.drafts.length) {
      setNote('Select numbers, add them to the slip, then press PRINT.', 'warn');
      return;
    }
    const draftStake = state.drafts.reduce((total, draft) => total + Number(draft.stake || 0), 0);
    if (state.cashier && state.cashier.walletMode === 'package' &&
        draftStake > Number(state.cashier.packageBalance || 0)) {
      setNote(`Insufficient Red Keno package balance. Required: ${formatMoney(draftStake)}.`, 'warn');
      syncPrintCooldownControls();
      return;
    }
    const printButton = elements.slipPrint;
    printButton.disabled = true;
    elements.playButton.disabled = true;
    try {
      const schedule = await refreshSchedule();
      if (!getBookingWindowStatus(schedule).open) {
        setNote('The booking window has closed for this draw. Your slips remain unbooked for the next round.', 'warn');
        return;
      }
      const drafts = state.drafts.map(draft => ({ ...draft, picks: draft.picks.slice() }));
      const paperCodes = new Map();
      const subSlipCounts = new Map();
      state.pendingBets.forEach(bet => {
        const code = bet.paperCode || bet.ticketCode;
        if (!code) return;
        const groupKey = `paper:${code}`;
        paperCodes.set(groupKey, code);
      });
      const previewTickets = createPrintPreviewTickets(drafts, schedule, paperCodes);

      setNote('Preparing tickets for printing…');
      await printTickets(previewTickets, true);
      state.pendingPrintConfirmation = { drafts, schedule, paperCodes, previewTickets };
      const printDecisionDialog = byId('cashier-redkeno-print-pending');
      byId('cashier-redkeno-print-confirmed').disabled = false;
      byId('cashier-redkeno-print-not-printed').disabled = false;
      if (!printDecisionDialog.open) printDecisionDialog.showModal();
      setNote('Print dialog closed. Confirm only if the ticket paper printed.');
    } catch (error) {
      console.error('Could not book or print cashier Red Keno slips:', error);
      setNote(`Ticket printing failed: ${error.message}. No tickets were booked or cash collected.`, 'error');
      showNotice(`Red Keno print failed: ${error.message}`, true);
      renderSlips();
    } finally {
      elements.playButton.disabled = false;
      renderSlips();
    }
  }

  function createPrintPreviewTickets(drafts, schedule, paperCodes) {
    const subSlipCounts = new Map();
    state.pendingBets.forEach(bet => {
      const groupKey = `paper:${bet.paperCode || bet.ticketCode}`;
      subSlipCounts.set(groupKey, (subSlipCounts.get(groupKey) || 0) + 1);
    });

    return drafts.map(draft => {
      const groupKey = draft.paperGroup || `draft:${draft.id}`;
      let paperCode = paperCodes.get(groupKey);
      if (!paperCode) {
        paperCode = makeTicketPaperCode();
        paperCodes.set(groupKey, paperCode);
      }
      const slipNumber = (subSlipCounts.get(groupKey) || 0) + 1;
      subSlipCounts.set(groupKey, slipNumber);
      return {
        betId: draft.id,
        round: Number(schedule.nextRound),
        interval: Number(schedule.interval),
        spot: draft.picks.length,
        picks: draft.picks,
        stake: Number(draft.stake),
        ticketCode: paperCode,
        paperCode,
        potentialWin: potentialWinFor(Number(draft.stake), draft.picks.length),
        slipNumber,
        createdAt: new Date().toISOString()
      };
    });
  }

  async function confirmPendingPrint() {
    const pending = state.pendingPrintConfirmation;
    if (!pending) return;
    const confirmButton = byId('cashier-redkeno-print-confirmed');
    const notPrintedButton = byId('cashier-redkeno-print-not-printed');
    state.processingPrintConfirmation = true;
    confirmButton.disabled = true;
    notPrintedButton.disabled = true;

    let bookedCount = 0;
    let bookedStake = 0;
    try {
      const currentSchedule = await refreshSchedule(true);
      if (Number(currentSchedule.nextRound) !== Number(pending.schedule.nextRound) ||
          Number(currentSchedule.interval) !== Number(pending.schedule.interval)) {
        pending.schedule = currentSchedule;
        pending.previewTickets = createPrintPreviewTickets(
          pending.drafts,
          currentSchedule,
          pending.paperCodes
        );
        const printDialog = byId('cashier-redkeno-print-pending');
        printDialog.close('round-changed');
        setNote('The draw changed during printing. Printing updated tickets for the current draw…', 'warn');
        try {
          await printTickets(pending.previewTickets, true);
        } catch (printError) {
          state.pendingPrintConfirmation = null;
          setNote(`Updated print failed: ${printError.message}. Slips remain unbooked; print them again.`, 'error');
          showNotice('Updated print failed. No cash was collected.', true);
          return;
        }
        byId('cashier-redkeno-print-confirmed').disabled = false;
        byId('cashier-redkeno-print-not-printed').disabled = false;
        printDialog.showModal();
        setNote('Updated tickets are ready. Confirm only if the current-draw tickets printed.');
        return;
      }

      if (!getBookingWindowStatus(currentSchedule).open) {
        setNote('The booking window closed before confirmation. Wait for the next round, then confirm to reprint current tickets.', 'warn');
        return;
      }
      const pendingStake = pending.drafts.reduce((total, draft) => total + Number(draft.stake || 0), 0);
      if (state.cashier && state.cashier.walletMode === 'package' &&
          pendingStake > Number(state.cashier.packageBalance || 0)) {
        setNote(`Insufficient Red Keno package balance. Required: ${formatMoney(pendingStake)}.`, 'warn');
        return;
      }

      const subSlipCounts = new Map();
      state.pendingBets.forEach(bet => {
        const groupKey = `paper:${bet.paperCode || bet.ticketCode}`;
        subSlipCounts.set(groupKey, (subSlipCounts.get(groupKey) || 0) + 1);
      });
      while (pending.drafts.length) {
        const draft = pending.drafts[0];
        const groupKey = draft.paperGroup || `draft:${draft.id}`;
        const result = await requestJSON(`${API}/bets`, {
          method: 'POST',
          body: JSON.stringify({
            requestId: draft.id,
            paperCode: pending.paperCodes.get(groupKey) ||
              (groupKey.startsWith('paper:') ? groupKey.slice('paper:'.length) : undefined),
            round: Number(pending.schedule.nextRound),
            interval: Number(pending.schedule.interval),
            spot: draft.picks.length,
            picks: draft.picks,
            stake: Number(draft.stake),
            slipNumber: (subSlipCounts.get(groupKey) || 0) + 1
          })
        });
        if (state.cashier && result.walletMode) {
          state.cashier.walletMode = result.walletMode;
          state.cashier.packageBalance = Number(result.packageBalance) || 0;
        }
        const paperCode = result.paperCode || result.ticketCode;
        const nextSubSlipCount = (subSlipCounts.get(groupKey) || 0) + 1;
        pending.paperCodes.set(groupKey, paperCode);
        pending.paperCodes.set(`paper:${paperCode}`, paperCode);
        subSlipCounts.set(groupKey, nextSubSlipCount);
        subSlipCounts.set(`paper:${paperCode}`, nextSubSlipCount);
        state.drafts.forEach(item => {
          if ((item.paperGroup || `draft:${item.id}`) === groupKey) {
            item.paperGroup = `paper:${paperCode}`;
          }
        });
        const ticket = normalizeBet({
          betId: result.betId,
          round: result.round,
          interval: result.interval,
          spot: result.spot,
          picks: result.picks,
          stake: result.stake,
          ticketCode: result.ticketCode,
          paperCode,
          potentialWin: result.potentialWin,
          slipNumber: result.slipNumber,
          createdAt: result.createdAt,
          expiresAt: result.expiresAt
        });
        state.pendingBets = [ticket, ...state.pendingBets.filter(item => item.betId !== ticket.betId)];
        state.drafts = state.drafts.filter(item => item.id !== draft.id);
        updateBalance(result.balance);
        pending.drafts.shift();
        bookedCount += 1;
        bookedStake += Number(result.stake) || Number(draft.stake);
      }

      state.pendingPrintConfirmation = null;
      byId('cashier-redkeno-print-pending').close('printed');
      try {
        const session = await requestJSON(`${API}/session`);
        state.cashier = session.cashier;
        updateBalance(session.cashier.red_keno_balance);
      } catch (error) {
        console.warn('Could not refresh the cashier balance after booking:', error);
      }
      state.printCooldownUntil = Date.now() + 9000;
      startPrintCooldown();
      const successMessage = `${bookedCount} ticket${bookedCount === 1 ? '' : 's'} booked. ${formatMoney(bookedStake)} stake collected. Print is paused for 9 seconds.`;
      setNote(`${successMessage} Balance: ${formatMoney(state.cashier && state.cashier.red_keno_balance)}.`);
      showNotice(successMessage);
    } catch (error) {
      console.error('Could not book confirmed Red Keno tickets:', error);
      setNote(`Booking failed: ${error.message}. Confirm again to retry the remaining slips.`, 'error');
      showNotice(`Ticket booking failed: ${error.message}`, true);
    } finally {
      state.processingPrintConfirmation = false;
      const stillPending = Boolean(state.pendingPrintConfirmation);
      confirmButton.disabled = !stillPending || !getBookingWindowStatus().open;
      notPrintedButton.disabled = !stillPending;
      syncPrintCooldownControls();
      renderSlips();
    }
  }

  function dismissPendingPrint() {
    if (!state.pendingPrintConfirmation) return;
    state.pendingPrintConfirmation = null;
    byId('cashier-redkeno-print-pending').close('not-printed');
    byId('cashier-redkeno-print-confirmed').disabled = true;
    byId('cashier-redkeno-print-not-printed').disabled = true;
    setNote('Print not confirmed. Remaining slips stay unbooked; no additional cash was collected.', 'warn');
    renderSlips();
  }

  async function printTickets(tickets, isPreview = false) {
    if (state.isPrinting) throw new Error('A ticket is already being printed. Please wait for the print dialog to close.');
    if (!tickets.length) throw new Error('No booked tickets are available to print.');
    if (typeof window.print !== 'function') throw new Error('This browser does not support printing.');
    state.isPrinting = true;
    try {
      printout.replaceChildren();
      const papers = new Map();
      tickets.forEach(ticket => {
        const paperCode = ticket.paperCode || ticket.ticketCode;
        const group = papers.get(paperCode) || [];
        group.push(ticket);
        papers.set(paperCode, group);
      });
      papers.forEach((slips, paperCode) => {
      const article = document.createElement('article');
      article.className = 'fk-print-ticket';
      const header = document.createElement('header');
      header.className = 'fk-print-header';
      const brand = document.createElement('div');
      brand.className = 'fk-print-brand-block';
      const logo = document.createElement('img');
      logo.className = 'fk-print-logo';
      logo.dataset.siteBrandLogo = 'true';
      logo.src = document.documentElement.dataset.siteBrandLogo || '/media/logo22.png';
      logo.alt = document.documentElement.dataset.siteBrandName || '';
      const siteName = document.createElement('small');
      siteName.className = 'fk-print-site-name';
      siteName.textContent = document.documentElement.dataset.siteBrandName || '';
      const title = document.createElement('h1');
      title.textContent = 'RED KENO';
      brand.append(logo, siteName, title);
      const qr = document.createElement('img');
      qr.className = 'fk-ticket-qr';
      qr.alt = 'Scan to check ticket results';
      qr.src = `${API}/tickets/qr/${encodeURIComponent(paperCode)}${isPreview ? '?preview=1' : ''}`;
      header.append(brand, qr);

      const details = document.createElement('div');
      details.className = 'fk-print-details';
      const printedAt = new Date().toLocaleString();
      const detailLines = [
        ['TICKET NUMBER', paperCode],
        ['DRAW ID', formatRound(slips[0].round)],
        ['SHOP NAME', state.cashier.shop_name || '—'],
        ['CASHIER NAME', state.cashier.full_name || state.cashier.username || '—'],
        ['PRINTED', printedAt],
        ['LOCATION', state.cashier.location || '—']
      ];
      detailLines.forEach(([label, value]) => {
        const line = document.createElement('div');
        line.className = 'fk-print-meta-item';
        const name = document.createElement('span');
        name.textContent = label;
        const content = document.createElement('strong');
        content.textContent = value;
        line.append(name, content);
        details.appendChild(line);
      });

      const slipList = document.createElement('div');
      slipList.className = 'fk-print-slip-list';
      slips.forEach((ticket, index) => {
        const slip = document.createElement('section');
        slip.className = 'fk-print-sub-slip';
        const label = document.createElement('strong');
        label.textContent = `#${ticket.picks.length}`;
        const numbers = document.createElement('span');
        numbers.className = 'fk-print-sub-slip-numbers';
        numbers.textContent = ticket.picks.slice().sort((a, b) => a - b).join(', ');
        const metrics = document.createElement('span');
        metrics.className = 'fk-print-sub-slip-metrics';
        metrics.textContent =
          `ODDS ${formatOdds(ticket.potentialWin, ticket.stake)}  ·  STAKE ${formatMoney(ticket.stake)}  ·  POSSIBLE WIN ${formatMoney(ticket.potentialWin)}`;
        const slipNumber = document.createElement('span');
        slipNumber.className = 'fk-print-sub-slip-index';
        slipNumber.textContent = `SLIP ${Number(ticket.slipNumber) || index + 1}`;
        slip.append(label, numbers, metrics, slipNumber);
        slipList.appendChild(slip);
      });
      const totalStake = slips.reduce((sum, ticket) => sum + Number(ticket.stake || 0), 0);
      const totalPotentialWin = slips.reduce((sum, ticket) => sum + Number(ticket.potentialWin || 0), 0);
      const totals = document.createElement('div');
      totals.className = 'fk-print-total-summary';
      [
        ['TOTAL ODDS', formatOdds(totalPotentialWin, totalStake)],
        ['TOTAL STAKE', formatMoney(totalStake)],
        ['TOTAL POSSIBLE WIN', formatMoney(totalPotentialWin)]
      ].forEach(([label, value]) => {
        const total = document.createElement('div');
        total.className = 'fk-print-total-item';
        const name = document.createElement('span');
        name.textContent = label;
        const amount = document.createElement('strong');
        amount.textContent = value;
        total.append(name, amount);
        totals.appendChild(total);
      });

      const barcodeWrap = document.createElement('div');
      barcodeWrap.className = 'fk-print-barcode-wrap';
      barcodeWrap.appendChild(createCode128Barcode(paperCode));
      const scanLabel = document.createElement('span');
      scanLabel.className = 'fk-print-barcode-label';
      scanLabel.textContent = 'SCAN BARCODE FOR TICKET NUMBER';
      const code = document.createElement('strong');
      code.className = 'fk-slip-print-code';
      code.textContent = paperCode;
      barcodeWrap.append(scanLabel, code);

      const footer = document.createElement('footer');
      footer.className = 'fk-print-terms';
      footer.textContent =
        '18+ ONLY. Please play responsibly. Terms: This ticket is valid for the draw shown. Keep it safe. Results are subject to official draw records. Winning tickets must be checked and redeemed within 14 days after settlement at the issuing cashier.';
      const poweredByName = document.documentElement.dataset.sitePoweredByName || '';
      if (poweredByName) {
        const poweredBy = document.createElement('small');
        poweredBy.textContent = `Powered by ${poweredByName}`;
        footer.appendChild(poweredBy);
      }
      article.append(header, details, slipList, totals, footer, barcodeWrap);
        printout.appendChild(article);
      });
      await Promise.all(Array.from(printout.querySelectorAll('img')).map(image => new Promise(resolve => {
        const finish = () => {
          if (!image.naturalWidth) image.remove();
          resolve();
        };
        if (image.complete) {
          finish();
          return;
        }
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', finish, { once: true });
      })));
    } catch (error) {
      state.isPrinting = false;
      printout.replaceChildren();
      throw error;
    }

    return new Promise((resolve, reject) => {
      const onAfterPrint = () => {
        finishPrint();
        resolve();
      };
      window.addEventListener('afterprint', onAfterPrint, { once: true });
      try {
        window.print();
      } catch (error) {
        window.removeEventListener('afterprint', onAfterPrint);
        finishPrint();
        reject(error);
      }
    });
  }

  function makeTicketPaperCode() {
    const values = new Uint8Array(19);
    window.crypto.getRandomValues(values);
    return Array.from(values, (value, index) => String(index === 0
      ? (value % 9) + 1
      : value % 10)).join('');
  }

  function createCode128Barcode(value) {
    const patterns = [
      '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
      '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
      '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
      '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
      '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
      '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
      '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
      '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
      '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
      '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
      '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
      '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
      '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
      '211214', '211232', '2331112'
    ];
    if (!/^[0-9]{19}$/.test(String(value))) {
      throw new Error('Ticket number must contain exactly 19 digits to print a barcode.');
    }

    const symbols = [105];
    for (let index = 0; index < value.length - 1; index += 2) {
      symbols.push(Number(value.slice(index, index + 2)));
    }
    symbols.push(100, Number(value.slice(-1)) + 16);
    const checksum = symbols.reduce((sum, symbol, index) => sum + symbol * (index || 1), 0) % 103;
    symbols.push(checksum, 106);

    const svgNamespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNamespace, 'svg');
    let position = 10;
    const rects = [];
    symbols.forEach(symbol => {
      const pattern = patterns[symbol];
      for (let index = 0; index < pattern.length; index += 1) {
        const width = Number(pattern[index]);
        if (index % 2 === 0) {
          const rect = document.createElementNS(svgNamespace, 'rect');
          rect.setAttribute('x', String(position));
          rect.setAttribute('y', '0');
          rect.setAttribute('width', String(width));
          rect.setAttribute('height', '60');
          rects.push(rect);
        }
        position += width;
      }
    });
    svg.setAttribute('class', 'fk-ticket-barcode');
    svg.setAttribute('viewBox', `0 0 ${position + 10} 60`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Code 128 barcode for ticket number ${value}`);
    rects.forEach(rect => svg.appendChild(rect));
    return svg;
  }

  function finishPrint() {
    state.isPrinting = false;
    printout.replaceChildren();
    renderSelection();
    renderSlips();
  }

  function renderHistory() {
    if (!elements || !elements.historyList) return;
    const tickets = state.recentTickets.slice(0, 12);
    elements.historyList.replaceChildren();
    if (!tickets.length) {
      const empty = document.createElement('div');
      empty.className = 'fk-history-empty';
      empty.textContent = 'No recent tickets.';
      elements.historyList.appendChild(empty);
      return;
    }
    tickets.forEach(ticket => {
      const row = document.createElement('div');
      row.className = 'fk-ticket';
      const code = document.createElement('strong');
      code.className = 'fk-ticket-id';
      code.textContent = ticket.ticketCode;
      const meta = document.createElement('span');
      meta.className = 'fk-ticket-stake';
      const result = ticket.status === 'open' ? 'PENDING' :
        `${ticket.hits.length}/${ticket.spot} HITS · ${formatMoney(ticket.payout)}`;
      meta.textContent = `DRAW ${formatRound(ticket.round)} · ${result}`;
      row.append(code, meta);
      elements.historyList.appendChild(row);
    });
  }

  function renderDraws() {
    if (!elements || !elements.drawList) return;
    const pageCount = Math.max(1, Math.ceil(state.draws.length / DRAWS_PER_PAGE));
    state.drawPage = Math.min(state.drawPage, pageCount - 1);
    const start = state.drawPage * DRAWS_PER_PAGE;
    const pageDraws = state.draws.slice(start, start + DRAWS_PER_PAGE);
    elements.drawList.replaceChildren();

    if (!state.draws.length) {
      const empty = document.createElement('div');
      empty.className = 'fk-draw-empty';
      empty.textContent = 'waiting for the first scheduled draw';
      elements.drawList.appendChild(empty);
    } else {
      pageDraws.forEach((draw, index) => {
        const row = document.createElement('div');
        row.className = `fk-draw-row${start + index === 0 ? ' current' : ''}`;
        const head = document.createElement('div');
        head.className = 'fk-draw-head';
        const drawId = document.createElement('span');
        drawId.className = 'fk-draw-id';
        drawId.textContent = `DRAW ${formatRound(draw.id)}`;
        const tag = document.createElement('span');
        tag.className = 'fk-draw-tag';
        tag.textContent = start + index === 0 ? 'LATEST' : 'CALLED';
        head.append(drawId, tag);
        const numbers = document.createElement('div');
        numbers.className = 'fk-draw-nums';
        draw.numbers.forEach(number => {
          const chip = document.createElement('span');
          chip.className = 'fk-draw-num';
          chip.textContent = String(number);
          numbers.appendChild(chip);
        });
        row.append(head, numbers);
        elements.drawList.appendChild(row);
      });

      const latest = state.draws[0];
      if (!elements.machineStage.classList.contains('drawing')) {
        elements.drawCurrent.classList.remove('waiting');
        elements.drawCurrent.classList.add('filled');
        elements.drawCurrentId.textContent = `DRAW ${formatRound(latest.id)}`;
        const latestNumbers = latest.numbers.map(number => {
          const chip = document.createElement('span');
          chip.className = 'fk-draw-current-num';
          chip.textContent = String(number);
          return chip;
        });
        elements.drawCurrentNums.replaceChildren(...latestNumbers);
        elements.board.querySelectorAll('.fk-num').forEach(button => {
          const number = Number(button.dataset.num);
          button.classList.toggle('hit', latest.numbers.includes(number));
          button.classList.remove('locked');
        });
        elements.statDraw.textContent = formatRound(latest.id);
      }
    }

    elements.drawPage.textContent = `${state.drawPage + 1}/${pageCount}`;
    elements.drawPrev.disabled = state.drawPage === 0;
    elements.drawNext.disabled = state.drawPage >= pageCount - 1;
    broadcastDisplay();
  }

  function broadcastDisplay(drawing = false, round = null, revealed = null) {
    if (!state.displaySyncReady || !state.displayWindow || state.displayWindow.closed || !elements) return;
    if (Array.isArray(revealed)) {
      state.displayCallRound = Number(round) || state.displayCallRound;
      state.displayCalledNumbers = revealed.slice(0, DRAW_COUNT);
    }
    const board = elements.board.cloneNode(true);
    board.removeAttribute('id');
    const drawPanel = document.querySelector('#cashier-redkeno-game .fk-draw-panel');
    const displayDrawPanel = drawPanel ? drawPanel.cloneNode(true) : null;
    displayDrawPanel?.querySelector('.fk-cashier-shuffle')?.remove();
    const called = state.displayCalledNumbers;
    const displayRoundNumber = Number(round || state.displayCallRound ||
      (state.schedule && state.schedule.nextRound));
    const displayRound = state.schedule && displayRoundNumber === Number(state.schedule.round)
      ? state.schedule.roundLabel || displayRoundNumber
      : state.schedule && displayRoundNumber === Number(state.schedule.nextRound)
        ? state.schedule.nextRoundLabel || displayRoundNumber
        : displayRoundNumber || '';
    const isDrawing = drawing || state.drawingRound !== null;
    const interval = Number(state.schedule && state.schedule.interval) || 60;
    const nextDrawAt = state.schedule
      ? Number(state.schedule.startedAt) + (interval * 1000) -
        (Number(state.serverTimeOffsetMs) || 0)
      : null;
    const draws = state.draws.slice(0, 10);
    state.displayWindow.postMessage({
      type: 'cashier-redkeno-display-state',
      state: {
        board: board.outerHTML,
        drawPanel: displayDrawPanel ? displayDrawPanel.outerHTML : '',
        drawing: isDrawing,
        shuffling: state.machineShuffling && !isDrawing,
        scheduleReady: Boolean(state.schedule),
        countdownDeadline: Number.isFinite(nextDrawAt) ? nextDrawAt : null,
        roundId: String(displayRound),
        roundKey: String(displayRoundNumber),
        newRoundStarting: drawing && called.length === 1,
        called: called.length,
        remaining: DRAW_COUNT - called.length,
        currentCall: called.length ? called[called.length - 1] : null,
        calledNumbers: called.slice(),
        draws: draws.map(draw => ({ id: formatRound(draw.id), numbers: draw.numbers })),
        payouts: getPayoutRows()
      }
    }, window.location.origin);
  }

  function bindGameEvents() {
    elements.soundToggle.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      elements.soundToggle.classList.toggle('muted', !state.soundEnabled);
      elements.soundToggle.setAttribute('aria-pressed', String(state.soundEnabled));
      elements.soundToggle.setAttribute('aria-label', state.soundEnabled ? 'Mute sound' : 'Enable sound');
    });
    elements.board.addEventListener('click', event => {
      const button = event.target.closest('.fk-num');
      if (!button || button.disabled) return;
      const number = Number(button.dataset.num);
      if (state.selected.includes(number)) {
        state.selected = state.selected.filter(value => value !== number);
      } else if (state.selected.length < state.activeSpot) {
        state.selected.push(number);
        state.selected.sort((a, b) => a - b);
      }

      renderSelection();
      saveStateSoon();
    });
    elements.spotRow.addEventListener('click', event => {
      const button = event.target.closest('[data-spot]');
      if (!button) return;
      state.activeSpot = Number(button.dataset.spot);
      state.selected = state.selected.slice(0, state.activeSpot);
      renderSelection();
      saveStateSoon();
    });
    elements.quickPick.addEventListener('click', () => {
      const pool = Array.from({ length: NUMBER_COUNT }, (_, index) => index + 1);
      for (let index = pool.length - 1; index > 0; index -= 1) {
        const other = Math.floor(Math.random() * (index + 1));
        [pool[index], pool[other]] = [pool[other], pool[index]];
      }
      state.selected = pool.slice(0, state.activeSpot).sort((a, b) => a - b);
      renderSelection();
      saveStateSoon();
    });
    elements.quickClear.addEventListener('click', clearSelection);
    elements.selectionClear.addEventListener('click', clearSelection);
    elements.selectionSend.addEventListener('click', addSelectionToSlip);
    elements.slipTabs.addEventListener('click', event => {
      const tab = event.target.closest('[data-slip-tab]');
      if (!tab || tab.disabled) return;
      state.activeSlipTab = Number(tab.dataset.slipTab);
      renderSlips();
    });
    elements.betAmount.addEventListener('input', () => {
      const value = Number(elements.betAmount.value);
      if (Number.isFinite(value) && value > 0 && value <= 1000000) {
        applyStakeToActiveSlip(value);
      } else {
        updateStakeSummary();
      }
    });
    elements.betAmount.addEventListener('change', () => {
      const value = Number(elements.betAmount.value);
      if (Number.isFinite(value) && value > 0 && value <= 1000000) {
        applyStakeToActiveSlip(value);
      } else {
        updateStakeSummary();
      }
    });
    elements.betPanel.addEventListener('click', event => {
      const adjustment = event.target.closest('[data-bet]');
      if (!adjustment) return;
      const current = Number(elements.betAmount.value) || 0;
      const operation = adjustment.dataset.bet;
      const amount = operation === 'half' ? current / 2
        : operation === 'double' ? current * 2
          : operation === 'max' ? 1000000 : current;
      const nextValue = Math.max(0.01, Math.min(1000000, Math.round(amount * 100) / 100));
      elements.betAmount.value = String(nextValue);
      applyStakeToActiveSlip(nextValue);
    });
    byId('fkPresets').addEventListener('click', event => {
      const preset = event.target.closest('[data-stake]');
      if (!preset) return;
      const value = Number(preset.dataset.stake);
      if (Number.isFinite(value) && value > 0) {
        applyStakeToActiveSlip(value);
      }
    });
    elements.drawPrev.addEventListener('click', () => {
      state.drawPage = Math.max(0, state.drawPage - 1);
      renderDraws();
      saveStateSoon();
    });
    elements.drawNext.addEventListener('click', () => {
      const pages = Math.max(1, Math.ceil(state.draws.length / DRAWS_PER_PAGE));
      state.drawPage = Math.min(pages - 1, state.drawPage + 1);
      renderDraws();
      saveStateSoon();
    });
    elements.historyToggle.addEventListener('click', () => {
      elements.history.hidden = false;
    });
    elements.historyClose.addEventListener('click', () => {
      elements.history.hidden = true;
    });
    elements.fullscreenButton.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await elements.page?.requestFullscreen?.();
        }
      } catch (error) {
        setNote(`Could not change fullscreen mode: ${error.message}`, 'warn');
      }
    });
    elements.playButton.addEventListener('click', bookAndPrint);
    elements.slipPrint.addEventListener('click', bookAndPrint);
    byId('cashier-redkeno-print-confirmed').addEventListener('click', confirmPendingPrint);
    byId('cashier-redkeno-print-not-printed').addEventListener('click', dismissPendingPrint);
    byId('cashier-redkeno-print-pending').addEventListener('cancel', event => {
      event.preventDefault();
    });
    elements.slipPrintAll.addEventListener('click', async () => {
      try {
        await printTickets(state.pendingBets);
        setNote('Print dialog closed. Check the paper output.');
      } catch (error) {
        setNote(`Could not reprint tickets: ${error.message}`, 'error');
        showNotice(error.message, true);
      }
    });
    elements.slipClear.addEventListener('click', () => {
      state.drafts = [];
      clearSelection();
      renderSlips();
      setNote('Unbooked slips removed.');
    });
    elements.slipPicks.addEventListener('click', event => {
      const detailButton = event.target.closest('[data-detail-draft]');
      if (!detailButton) return;
      openSlipDetails(Number(detailButton.dataset.detailDraft), Number(detailButton.dataset.subSlipNumber));
    });
    elements.slipDetailStake.addEventListener('input', updateSlipDetailStake);
    elements.slipDetailStake.addEventListener('change', updateSlipDetailStake);
    elements.slipDetailClose.addEventListener('click', () => elements.slipDetailDialog.close());
    elements.slipDetailCloseAction.addEventListener('click', () => elements.slipDetailDialog.close());
    elements.slipDetailCancel.addEventListener('click', cancelSlipDetail);
  }

  function playAudioFile(path) {
    return new Promise(resolve => {
      const audio = new Audio(path);
      let settled = false;
      const finish = played => {
        if (settled) return;
        settled = true;
        resolve(played);
      };
      audio.addEventListener('ended', () => finish(true), { once: true });
      audio.addEventListener('error', () => {
        console.error(`Could not load Red Keno sound: ${path}`);
        finish(false);
      }, { once: true });
      const playback = audio.play();
      if (playback && typeof playback.catch === 'function') {
        playback.catch(error => {
          console.error(`Could not play Red Keno sound ${path}:`, error);
          finish(false);
        });
      }
    });
  }

  function playCountdownWarning() {
    if (state.soundEnabled) {
      countdownWarningPlayback = playAudioFile('/sound/bg/kenomelkamedil.mp3');
    }
  }

  function speakKenoNumber(number) {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
      console.error('English voice calling is unavailable in this browser.');
      return Promise.resolve();
    }
    return new Promise(resolve => {
      const utterance = new SpeechSynthesisUtterance(String(number));
      const englishVoices = window.speechSynthesis.getVoices().filter(voice =>
        /^en([_-]|$)/i.test(voice.lang)
      );
      const femaleVoice = englishVoices.find(voice =>
        /female|zira|samantha|victoria|susan|hazel|jenny|aria|libby|sonia|ava|emma|joanna|kendra|kimberly|salli|ivy/i.test(voice.name)
      );
      utterance.lang = 'en-US';
      utterance.rate = 0.9;
      utterance.pitch = 1.15;
      utterance.volume = 1;
      utterance.voice = femaleVoice || englishVoices[0] || null;
      utterance.onend = resolve;
      utterance.onerror = event => {
        console.error('Could not speak Red Keno number:', event.error);
        resolve();
      };
      window.speechSynthesis.speak(utterance);
    });
  }

  async function playDrawSound(number) {
    if (!state.soundEnabled) return;
    await countdownWarningPlayback;
    if (!(Number.isInteger(number) && number >= 1 && number <= NUMBER_COUNT) ||
        !(await playAudioFile(`/sound/bg/keno${number}.mp3`))) {
      await speakKenoNumber(number);
    }
  }

  function clearSelection() {
    state.selected = [];
    renderSelection();
    saveStateSoon();
  }

  function bindShellEvents() {
    byId('cashier-redkeno-sidebar-toggle').addEventListener('click', () => {
      shell.classList.toggle('sidebar-collapsed');
      byId('cashier-redkeno-sidebar-toggle').setAttribute(
        'aria-expanded',
        shell.classList.contains('sidebar-collapsed') ? 'false' : 'true'
      );
    });

    function getDisplayPopupPosition(targetScreen) {
      const availableWidth = Number(targetScreen.availWidth) || Number(targetScreen.width) || 1440;
      const availableHeight = Number(targetScreen.availHeight) || Number(targetScreen.height) || 900;
      const width = availableWidth;
      const height = availableHeight;
      const leftEdge = Number.isFinite(Number(targetScreen.availLeft))
        ? Number(targetScreen.availLeft)
        : Number(targetScreen.left) || 0;
      const topEdge = Number.isFinite(Number(targetScreen.availTop))
        ? Number(targetScreen.availTop)
        : Number(targetScreen.top) || 0;

      return {
        left: Math.round(leftEdge + (availableWidth - width) / 2),
        top: Math.round(topEdge + (availableHeight - height) / 2),
        width,
        height
      };
    }

    function getFallbackDisplayPosition() {
      const width = Number(window.screen.availWidth) || 1440;
      const height = Number(window.screen.availHeight) || 900;
      return {
        left: (Number(window.screenLeft) || 0) + (Number(window.screen.availWidth) || 1920) + 32,
        top: Math.max(0, (Number(window.screenTop) || 0) +
          Math.max(0, ((Number(window.screen.availHeight) || 900) - height) / 2)),
        width,
        height
      };
    }

    byId('cashier-redkeno-open-display').addEventListener('click', () => {
      let screensPromise = null;
      if (typeof window.getScreenDetails === 'function') {
        try {
          screensPromise = window.getScreenDetails();
        } catch (error) {
          console.info('Secondary display detection is unavailable:', error);
        }
      }

      const initialPosition = getFallbackDisplayPosition();
      const displayFeatures = [
        'popup=yes',
        'fullscreen=yes',
        `width=${initialPosition.width}`,
        `height=${initialPosition.height}`,
        `left=${initialPosition.left}`,
        `top=${initialPosition.top}`
      ].join(',');
      const displayWindow = window.open(
        '/cashier/redkeno/display.html?fullscreen=1',
        'cashierRedKenoDisplay',
        displayFeatures
      );
      if (!displayWindow) {
        setNote('The display window was blocked. Allow pop-ups for this site and try again.', 'warn');
        return;
      }
      state.displayWindow = displayWindow;
      window.setTimeout(() => broadcastDisplay(), 300);

      const placeDisplay = position => {
        try {
          displayWindow.moveTo(position.left, position.top);
          displayWindow.resizeTo(position.width, position.height);
          window.setTimeout(() => {
            if (displayWindow.closed) return;
            displayWindow.postMessage({ type: 'cashier-redkeno-enter-fullscreen' }, window.location.origin);
          }, 350);
        } catch (error) {
          console.info('The browser could not move the Red Keno display window:', error);
          setNote('Move the display window to the TV screen manually.', 'warn');
        }
      };

      if (!screensPromise) {
        setNote('This browser cannot detect monitors automatically. Move the display window to the TV screen.', 'warn');
        placeDisplay(initialPosition);
        return;
      }

      screensPromise.then(details => {
        const currentScreen = details.currentScreen;
        const secondaryScreen = details.screens.find(screen =>
          screen.left !== currentScreen.left || screen.top !== currentScreen.top ||
          screen.width !== currentScreen.width || screen.height !== currentScreen.height
        ) ||
          details.screens.find(screen => !screen.isPrimary);
        if (!secondaryScreen) {
          setNote('No second display was detected. Connect the TV or monitor and launch again.', 'warn');
          placeDisplay(initialPosition);
          return;
        }
        placeDisplay(getDisplayPopupPosition(secondaryScreen));
      }).catch(error => {
        console.info('Could not access connected displays:', error);
        setNote('Allow multi-screen access for this site to launch on the TV automatically.', 'warn');
        placeDisplay(initialPosition);
      });
    });
    byId('cashier-redkeno-open-results').addEventListener('click', () => {
      const drawIdInput = byId('cashier-redkeno-draw-id');
      const ticketInput = byId('cashier-redkeno-result-ticket');
      drawIdInput.value = '';
      ticketInput.value = '';
      const drawBody = byId('cashier-redkeno-result-body');
      drawBody.innerHTML = '<div class="cashier-redkeno-result-empty">Enter a draw ID or ticket number to check the result.</div>';
      byId('cashier-redkeno-results-dialog').showModal();
      ticketInput.focus();
    });
    byId('cashier-redkeno-results-close').addEventListener('click', () => {
      byId('cashier-redkeno-results-dialog').close();
    });
    byId('cashier-redkeno-result-load-draw').addEventListener('click', checkDrawResult);
    const checkTicketResult = async () => {
      const ticketInput = byId('cashier-redkeno-result-ticket');
      const ticketCode = normalizeScannedTicketCode(ticketInput.value);
      if (!/^[0-9]{19}$/.test(ticketCode)) {
        byId('cashier-redkeno-result-body').innerHTML = '<div class="cashier-redkeno-result-empty">Enter a valid 19-digit ticket number.</div>';
        return;
      }
      ticketInput.value = ticketCode;
      try {
        const ticketData = await requestJSON(`${API}/tickets/check/${encodeURIComponent(ticketCode)}`);
        const drawData = await requestJSON(`${API}/draws/${ticketData.ticket.round}`);
        renderTicketResult(ticketData.ticket, drawData.numbers || []);
      } catch (error) {
        byId('cashier-redkeno-result-body').innerHTML = `<div class="cashier-redkeno-result-empty">${error.message}</div>`;
      }
    };
    byId('cashier-redkeno-result-check-ticket').addEventListener('click', checkTicketResult);
    byId('cashier-redkeno-result-ticket').addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      checkTicketResult();
    });
    byId('cashier-redkeno-open-redeem').addEventListener('click', () => {
      byId('cashier-redkeno-redeem-result').textContent = '';
      byId('cashier-redkeno-redeem-dialog').showModal();
      byId('cashier-redkeno-ticket-code').focus();
    });
    byId('cashier-redkeno-redeem-close').addEventListener('click', () => {
      byId('cashier-redkeno-redeem-dialog').close();
    });
    byId('cashier-redkeno-redeem-form').addEventListener('submit', redeemTicket);
    byId('cashier-redkeno-signout').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await requestJSON('/api/cashier/logout', { method: 'POST' });
        window.location.replace('/cashier/');
      } catch (error) {
        button.disabled = false;
        setNote(`Sign out failed: ${error.message}`, 'error');
      }
    });
    window.addEventListener('message', event => {
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === 'cashier-redkeno-display-ready') {
        let isRedKenoDisplay = false;
        try {
          isRedKenoDisplay = new URL(event.source.location.href).pathname === '/cashier/redkeno/display.html';
        } catch (error) {
          return;
        }
        if (!isRedKenoDisplay) return;
        if (state.displayWindow !== event.source) {
          state.displayWindow = event.source;
          broadcastDisplay();
        }
        return;
      }
      if (event.source !== state.displayWindow) return;
      if (event.data && event.data.type === 'cashier-redkeno-display-sound-state') {
        state.displaySoundEnabled = event.data.enabled === true;
        return;
      }
      if (event.data && event.data.type === 'cashier-redkeno-draw-due') {
        refreshSchedule(true).then(schedule => {
          queueCurrentRound(schedule);
          return processDueRounds();
        }).catch(error => {
          console.error('Could not sync Red Keno schedule:', error);
        });
      }
    });
  }

  async function redeemTicket(event) {
    event.preventDefault();
    const input = byId('cashier-redkeno-ticket-code');
    const result = byId('cashier-redkeno-redeem-result');
    const button = byId('cashier-redkeno-redeem-submit');
    const ticketCode = normalizeScannedTicketCode(input.value);
    input.value = ticketCode;
    if (!/^[0-9]{19}$/.test(ticketCode)) {
      result.className = 'cashier-redkeno-redeem-result error';
      result.textContent = 'Enter a valid 19-digit ticket number.';
      return;
    }
    button.disabled = true;
    result.textContent = 'Checking ticket…';
    try {
      const data = await requestJSON(`${API}/tickets/redeem`, {
        method: 'POST',
        body: JSON.stringify({ ticketCode })
      });
      updateBalance(data.balance);
      result.className = `cashier-redkeno-redeem-result ${data.alreadyRedeemed ? 'warning' : 'success'}`;
      result.textContent = data.alreadyRedeemed
        ? `Already redeemed: ${formatMoney(data.prize)}.`
        : `Redeemed ${formatMoney(data.prize)} successfully.`;
      input.value = '';
      const ticketData = await requestJSON(`${API}/tickets/check/${encodeURIComponent(ticketCode)}`);
      const drawData = await requestJSON(`${API}/draws/${ticketData.ticket.round}`);
      renderTicketResult(ticketData.ticket, drawData.numbers || []);
      byId('cashier-redkeno-results-dialog').showModal();
      const drawInput = byId('cashier-redkeno-draw-id');
      drawInput.value = String(ticketData.ticket.round);
      byId('cashier-redkeno-result-ticket').value = ticketCode;
      const recent = state.recentTickets.find(ticket => ticket.ticketCode === ticketCode);
      if (recent) recent.redeemedAt = data.redeemedAt;
    } catch (error) {
      result.className = 'cashier-redkeno-redeem-result error';
      result.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  function normalizeScannedTicketCode(value) {
    let code = String(value || '').trim().replace(/^\](?:A0?|C[012])/, '').replace(/^\*+|\*+$/g, '');
    if (code.length === 20 && code39CheckCharacter(code.slice(0, -1)) === code.slice(-1)) {
      code = code.slice(0, -1);
    }
    return code;
  }

  function code39CheckCharacter(value) {
    const characters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
    const total = [...value].reduce((sum, character) => {
      const characterValue = characters.indexOf(character);
      return characterValue < 0 ? NaN : sum + characterValue;
    }, 0);
    return Number.isFinite(total) ? characters[total % characters.length] : '';
  }

  function renderDrawResult(data) {
    const body = byId('cashier-redkeno-result-body');
    body.innerHTML = '';
    if (!data || !Array.isArray(data.numbers) || !data.numbers.length) {
      body.innerHTML = '<div class="cashier-redkeno-result-empty">No draw result is available yet.</div>';
      return;
    }
    const summary = document.createElement('div');
    summary.className = 'cashier-redkeno-result-draw-summary';
    const summaryTop = document.createElement('div');
    summaryTop.className = 'cashier-redkeno-result-draw-summary-top';
    const drawTitle = document.createElement('strong');
    drawTitle.textContent = `Draw ${formatRound(data.drawId)}`;
    const drawStatus = document.createElement('span');
    drawStatus.textContent = `${data.tickets ? data.tickets.length : 0} tickets`;
    summaryTop.append(drawTitle, drawStatus);
    const numberWrap = document.createElement('div');
    numberWrap.className = 'cashier-redkeno-result-draw-numbers';
    data.numbers.forEach(number => {
      const chip = document.createElement('span');
      chip.className = 'cashier-redkeno-result-number called';
      chip.textContent = String(number);
      numberWrap.appendChild(chip);
    });
    summary.append(summaryTop, numberWrap);
    body.appendChild(summary);

    const list = document.createElement('div');
    list.className = 'cashier-redkeno-result-slip-list';
    const tickets = Array.isArray(data.tickets) ? data.tickets : [];
    if (!tickets.length) {
      const empty = document.createElement('div');
      empty.className = 'cashier-redkeno-result-empty';
      empty.textContent = 'No booked tickets for this draw.';
      list.appendChild(empty);
      body.appendChild(list);
      return;
    }

    tickets.forEach(ticket => {
      const item = document.createElement('div');
      item.className = `cashier-redkeno-result-slip ${ticket.status === 'won' ? 'win' : 'lose'}`;
      const head = document.createElement('div');
      head.className = 'cashier-redkeno-result-slip-head';
      const label = document.createElement('strong');
      label.textContent = `Slip ${ticket.slipNumber || 1} · ${ticket.ticketCode || 'Ticket'}`;
      const status = document.createElement('span');
      status.className = 'cashier-redkeno-result-slip-status';
      status.textContent = ticket.status === 'won' ? 'Win' : ticket.status === 'pending' ? 'Pending' : 'Lose';
      head.append(label, status);
      const meta = document.createElement('div');
      meta.className = 'cashier-redkeno-result-slip-meta';
      const stake = document.createElement('span');
      stake.textContent = `Stake ${formatMoney(ticket.stake || 0)}`;
      const win = document.createElement('span');
      win.textContent = `Possible win ${formatMoney(ticket.potentialWin || 0)}`;
      const hits = document.createElement('span');
      hits.textContent = `Hits ${Array.isArray(ticket.hits) && ticket.hits.length ? ticket.hits.join(', ') : '0'}`;
      meta.append(stake, win, hits);
      const picks = document.createElement('div');
      picks.className = 'cashier-redkeno-result-slip-numbers';
      (Array.isArray(ticket.picks) ? ticket.picks : []).forEach(number => {
        const chip = document.createElement('span');
        chip.className = `cashier-redkeno-result-slip-number ${data.numbers.includes(number) ? 'hit' : 'miss'}`;
        chip.textContent = String(number);
        picks.appendChild(chip);
      });
      item.append(head, meta, picks);
      list.appendChild(item);
    });
    body.appendChild(list);
  }

  function renderTicketResult(ticket, drawNumbers) {
    const body = byId('cashier-redkeno-result-body');
    body.innerHTML = '';
    if (!ticket || !ticket.round) {
      body.innerHTML = '<div class="cashier-redkeno-result-empty">Unable to load this ticket result.</div>';
      return;
    }
    const summary = document.createElement('div');
    summary.className = 'cashier-redkeno-result-draw-summary';
    const summaryTop = document.createElement('div');
    summaryTop.className = 'cashier-redkeno-result-draw-summary-top';
    const drawTitle = document.createElement('strong');
    drawTitle.textContent = `Draw ${formatRound(ticket.round)}`;
    const drawStatus = document.createElement('span');
    drawStatus.textContent = ticket.status || 'Result';
    summaryTop.append(drawTitle, drawStatus);
    const numberWrap = document.createElement('div');
    numberWrap.className = 'cashier-redkeno-result-draw-numbers';
    (Array.isArray(drawNumbers) ? drawNumbers : []).forEach(number => {
      const chip = document.createElement('span');
      chip.className = 'cashier-redkeno-result-number called';
      chip.textContent = String(number);
      numberWrap.appendChild(chip);
    });
    summary.append(summaryTop, numberWrap);
    body.appendChild(summary);

    const list = document.createElement('div');
    list.className = 'cashier-redkeno-result-slip-list';
    const slips = Array.isArray(ticket.slips) ? ticket.slips : [];
    if (!slips.length) {
      list.innerHTML = '<div class="cashier-redkeno-result-empty">No booked sub-slip data is available for this ticket.</div>';
      body.appendChild(list);
      return;
    }

    slips.forEach(slip => {
      const item = document.createElement('div');
      const status = Number(slip.payout) > 0 ? 'win' : 'lose';
      item.className = `cashier-redkeno-result-slip ${status}`;
      const head = document.createElement('div');
      head.className = 'cashier-redkeno-result-slip-head';
      const label = document.createElement('strong');
      label.textContent = `Slip ${slip.slipNumber || 1}`;
      const badge = document.createElement('span');
      badge.className = 'cashier-redkeno-result-slip-status';
      badge.textContent = status === 'win' ? 'Win' : 'Lose';
      head.append(label, badge);
      const meta = document.createElement('div');
      meta.className = 'cashier-redkeno-result-slip-meta';
      meta.innerHTML = `
        <span>Stake ${formatMoney(Number(slip.stake) || 0)}</span>
        <span>Possible win ${formatMoney(Number(slip.potentialWin) || 0)}</span>
        <span>Hits ${Array.isArray(slip.hits) && slip.hits.length ? slip.hits.join(', ') : '0'}</span>
      `;
      const picks = document.createElement('div');
      picks.className = 'cashier-redkeno-result-slip-numbers';
      (Array.isArray(slip.picks) ? slip.picks : []).forEach(number => {
        const chip = document.createElement('span');
        chip.className = `cashier-redkeno-result-slip-number ${drawNumbers.includes(number) ? 'hit' : 'miss'}`;
        chip.textContent = String(number);
        picks.appendChild(chip);
      });
      item.append(head, meta, picks);
      list.appendChild(item);
    });
    body.appendChild(list);
  }

  async function checkDrawResult() {
    const input = byId('cashier-redkeno-draw-id');
    const value = Number(input.value);
    if (!Number.isSafeInteger(value) || value < 1) {
      byId('cashier-redkeno-result-body').innerHTML = '<div class="cashier-redkeno-result-empty">Enter a valid draw ID to load the result.</div>';
      return;
    }
    try {
      const data = await requestJSON(`${API}/draws/${value}`);
      renderDrawResult(data);
    } catch (error) {
      byId('cashier-redkeno-result-body').innerHTML = `<div class="cashier-redkeno-result-empty">${error.message}</div>`;
    }
  }

  async function start() {
    try {
      await loadGameMarkup();
      buildBoard();
      bindGameEvents();
      bindShellEvents();
      await loadCashier();
      const rtpResponse = await requestJSON('/api/game-rtp/red-keno');
      const rtp = Number(rtpResponse.settings && rtpResponse.settings.rtp);
      if (!Number.isFinite(rtp) || rtp < 1 || rtp > 100) {
        throw new Error('Red Keno payout settings are invalid.');
      }
      state.redKenoRtp = rtp;
      await loadSavedState();
      await refreshSchedule();
      state.displaySyncReady = true;
      broadcastDisplay();
      const initialRound = Number(state.schedule && state.schedule.round);
      if (state.liveDraw && !state.drawnRounds.has(state.liveDraw.round)) {
        state.dueRounds.add(state.liveDraw.round);
      }
      if (initialRound >= 1 && !state.drawnRounds.has(initialRound)) {
        queueCurrentRound(state.schedule);
      }
      processDueRounds();
      let schedulePollTicks = 0;
      let dueRoundRefreshPending = false;
      drawTimer = window.setInterval(() => {
        if (state.schedule) updateCountdown();
        schedulePollTicks += 1;
        const countdownRemaining = state.schedule ? Number(state.schedule.countdown) : null;
        const countdownExpired = Number.isFinite(countdownRemaining) && countdownRemaining <= 0;
        const nearExpiry = Number.isFinite(countdownRemaining) && countdownRemaining <= 2;

        const shouldRefreshSchedule = countdownExpired || nearExpiry || schedulePollTicks % 5 === 0;
        if (countdownExpired && !dueRoundRefreshPending) {
          dueRoundRefreshPending = true;
          schedulePollTicks = 0;
          refreshSchedule(true).then(schedule => {
            queueCurrentRound(schedule);
            return processDueRounds();
          }).catch(error => {
            console.error('Could not refresh Red Keno schedule:', error);
            setNote(`Could not sync the draw schedule: ${error.message}`, 'error');
          }).finally(() => {
            dueRoundRefreshPending = false;
          });
        } else if (!countdownExpired && shouldRefreshSchedule && !scheduleRequest) {
          schedulePollTicks = 0;
          refreshSchedule(true).then(processDueRounds).catch(error => {
            console.error('Could not refresh Red Keno schedule:', error);
            setNote(`Could not sync the draw schedule: ${error.message}`, 'error');
          });
        }
        processDueRounds();
      }, 500);
      setNote('Choose numbers, add a slip, then print to book and send the ticket.');
      renderSelection();
      renderSlips();
    } catch (error) {
      console.error('Could not start cashier Red Keno:', error);
      gameHost.innerHTML = '';
      const message = document.createElement('p');
      message.className = 'cashier-redkeno-error';
      message.textContent = `Could not load cashier Red Keno: ${error.message}`;
      gameHost.appendChild(message);
    }
  }

  window.addEventListener('beforeunload', () => {
    window.clearTimeout(state.saveTimer);
    window.clearTimeout(statusTimer);
    window.clearInterval(drawTimer);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    refreshSchedule(true).then(schedule => {
      queueCurrentRound(schedule);
      return processDueRounds();
    }).catch(error => {
      console.error('Could not resume cashier Red Keno after returning to the tab:', error);
      setNote(`Could not sync the draw schedule: ${error.message}`, 'error');
    });
  });
  start();
})();
