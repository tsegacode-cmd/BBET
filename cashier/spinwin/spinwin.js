(function () {
  'use strict';

  const API = '/api/cashier/spinwin-vr';
  const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const $ = id => document.getElementById(id);
  const state = {
    config: null, queue: [], selections: [], pendingTicket: null, selectedTicket: null,
    actionMode: null, busy: false, printing: false, round: null, roundDeadline: 0,
    lastCompletedRoundId: null, roundErrorShown: false, historyPage: 0, historyTotal: 0,
    scanTimer: null, checkingAction: false, scannedCode: null
  };
  const HISTORY_PAGE_SIZE = 5;

  function numberColor(number) {
    return number === 0 ? '#158b5b' : RED.has(number) ? '#c93646' : '#202630';
  }

  function api(path, options) {
    return fetch(API + path, Object.assign({
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }
    }, options || {})).then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) {
        if (response.status === 401) window.location.assign('/cashier/');
        throw new Error(data.message || 'The request could not be completed.');
      }
      return data;
    });
  }

  function showAlert(message, isError) {
    const alert = $('cashier-spin-alert');
    alert.textContent = message;
    alert.className = `cashier-spin-alert show${isError ? ' error' : ''}`;
    window.clearTimeout(showAlert.timer);
    showAlert.timer = window.setTimeout(() => { alert.className = 'cashier-spin-alert'; }, 5200);
  }

  function formatMoney(amount) {
    return `${(Number(amount) || 0).toFixed(2)} ETB`;
  }

  function normalizeTicketCode(value) {
    return String(value || '').trim().replace(/^\](?:A0?|C[012])/i, '').toUpperCase();
  }

  function isValidStake(stake) {
    return Number.isFinite(stake) && stake >= state.config.minBet &&
      stake <= state.config.maxBet && Math.round(stake * 100) === stake * 100;
  }

  function isRoundOpen() {
    return Boolean(state.config && state.config.enabled && state.round &&
      state.round.status === 'open' && state.roundDeadline > Date.now());
  }

  function updateBalance(balance) {
    $('cashier-spin-balance').textContent = `Float: ${formatMoney(balance)}`;
  }

  function makeButton(label, type, value, extraClass) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `spin-choice${extraClass ? ` ${extraClass}` : ''}`;
    if (state.selections.some(item => item.betType === type && item.betValue === value)) {
      button.classList.add('selected');
    }
    button.textContent = label;
    button.dataset.betType = type;
    if (value !== undefined) button.dataset.betValue = String(value);
    button.addEventListener('click', () => selectBet(button, label, type, value));
    return button;
  }

  function selectBet(button, label, type, value) {
    const selection = { betType: type, betValue: value, label };
    const index = state.selections.findIndex(item =>
      item.betType === type && item.betValue === value
    );
    if (index >= 0) {
      state.selections.splice(index, 1);
      button.classList.remove('selected');
    } else {
      state.selections.push(selection);
      button.classList.add('selected');
    }
    $('spin-selected').textContent = state.selections.length
      ? `${state.selections.length} selected: ${state.selections.map(item => item.label).join(', ')}`
      : 'Choose one or more bets';
    $('spin-add-bet').disabled = !state.selections.length || state.busy || !isRoundOpen();
  }

  function renderBetControls() {
    const host = $('spin-bet-groups');
    host.replaceChildren();
    const groups = [
      ['COLOR', ['red', 'black']],
      ['OUTSIDE BETS', ['odd', 'even', 'low', 'high']],
      ['DOZENS & COLUMNS', ['dozen1', 'dozen2', 'dozen3', 'col1', 'col2', 'col3']],
      ['COLOR BLOCKS', Object.keys(state.config.payouts).filter(key => key.indexOf('block') === 0)]
    ];
    groups.forEach(([title, keys]) => {
      const group = document.createElement('section');
      group.className = 'spin-group';
      const heading = document.createElement('h3');
      heading.textContent = title;
      const choices = document.createElement('div');
      choices.className = `spin-choice-list${title === 'COLOR BLOCKS' ? ' spin-block-choices' : ''}`;
      keys.forEach(key => {
        const payout = state.config.payouts[key];
        if (!payout) return;
        const block = key.match(/^block([0-5])$/);
        const style = block ? `color-block color-block-${block[1]}` :
          key === 'red' ? 'color-red' : key === 'black' ? 'color-black' : '';
        const odds = block ? `${payout.returnMultiplier}x` : payout.odds;
        const label = block ? payout.label.replace(/ Block$/, '') : payout.label;
        choices.append(makeButton(`${label} · ${odds}`, key, undefined, style));
      });
      group.append(heading, choices);
      host.append(group);
    });

    const numbers = $('spin-number-grid');
    numbers.replaceChildren();
    for (let number = 0; number <= 36; number += 1) {
      const button = makeButton(String(number), 'straight', number,
        `number-${number === 0 ? 'green' : RED.has(number) ? 'red' : 'black'}`);
      button.setAttribute('aria-label', `Straight bet on ${number}`);
      numbers.append(button);
    }
    $('spin-stake').min = String(state.config.minBet);
    $('spin-stake').max = String(state.config.maxBet);
    $('spin-stake').value = String(state.config.minBet);
    $('spin-limits').textContent = `Each selection: ${formatMoney(state.config.minBet)} minimum · ${formatMoney(state.config.maxBet)} maximum · max round payout ${formatMoney(state.config.maxPayout)}.`;
    $('spin-game-state').textContent = state.config.enabled ? 'Ready' : 'Closed';
    $('spin-place').disabled = !state.config.enabled || !isRoundOpen();
  }

  function renderSlip() {
    const host = $('spin-slip');
    host.replaceChildren();
    const total = state.queue.reduce((sum, bet) => sum + bet.stake, 0);
    $('spin-total').textContent = formatMoney(total);
    $('spin-popup-total').textContent = formatMoney(total);
    $('spin-slip-badge').textContent = String(state.queue.length);
    $('spin-slip-popup-count').textContent = `${state.queue.length} selection${state.queue.length === 1 ? '' : 's'}`;
    if (!state.queue.length) {
      const empty = document.createElement('p');
      empty.className = 'spin-empty';
      empty.textContent = 'No selections added.';
      host.append(empty);
    }
    state.queue.forEach((bet, index) => {
      const row = document.createElement('div');
      row.className = 'spin-slip-row';
      const label = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = bet.label;
      const odds = document.createElement('small');
      odds.textContent = state.config.payouts[bet.betType].odds;
      label.append(name, odds);
      const stake = document.createElement('input');
      stake.type = 'number';
      stake.className = 'spin-slip-stake';
      stake.min = String(state.config.minBet);
      stake.max = String(state.config.maxBet);
      stake.step = '0.01';
      stake.inputMode = 'decimal';
      stake.value = bet.stakeDraft ?? String(bet.stake);
      stake.setAttribute('aria-label', `Stake for ${bet.label}`);
      stake.addEventListener('input', () => {
        bet.stakeDraft = stake.value;
        const amount = Number(stake.value);
        const valid = stake.value !== '' && isValidStake(amount) && stake.validity.valid;
        stake.setAttribute('aria-invalid', String(!valid));
        if (valid) {
          bet.stake = amount;
          delete bet.stakeDraft;
        }
        const total = state.queue.reduce((sum, item) => sum + item.stake, 0);
        $('spin-total').textContent = formatMoney(total);
        $('spin-popup-total').textContent = formatMoney(total);
        $('spin-place').disabled = !state.config.enabled || !state.queue.length ||
          state.busy || state.queue.some(item => item.stakeDraft !== undefined);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${bet.label}`);
      remove.addEventListener('click', () => {
        state.queue.splice(index, 1);
        renderSlip();
      });
      row.append(label, stake, remove);
      host.append(row);
    });
    $('spin-queue-count').textContent = `${state.queue.length} bet${state.queue.length === 1 ? '' : 's'}`;
    $('spin-add-bet').disabled = !state.selections.length || state.busy || !isRoundOpen();
    $('spin-place').disabled = !state.config.enabled || !state.queue.length || state.busy || !isRoundOpen() ||
      state.queue.some(bet => bet.stakeDraft !== undefined);
  }

  function setResult(ticket) {
    if (!ticket || ticket.winningNumber == null) return;
    const number = Number(ticket.winningNumber);
    const result = $('spin-result');
    const ball = result.querySelector('strong');
    ball.className = numberColor(number) === '#158b5b' ? 'green' : numberColor(number) === '#c93646' ? 'red' : '';
    ball.textContent = String(number);
    result.querySelector('small').textContent = `${ticket.outcome === 'won' ? `Won ${formatMoney(ticket.payout)}` : 'No winning bet'} · ${ticket.ticketCode}`;
    $('spin-proof').textContent = `Fairness commitment: ${ticket.serverSeedHash}`;
  }

  function renderTicket(ticket, target) {
    state.selectedTicket = ticket;
    const detail = target || $('spin-ticket-detail');
    detail.replaceChildren();
    const summary = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent =
      `Round ${window.formatCashierRoundId(ticket.roundId)} · ${ticket.ticketCode} · ${ticket.status.toUpperCase()}`;
    const bets = document.createElement('p');
    bets.textContent = ticket.bets.map(bet =>
      `${bet.label} (${formatMoney(bet.stake)})${bet.won == null ? '' : bet.won ? ` → ${formatMoney(bet.payout)}` : ' → lost'}`
    ).join(' | ');
    const amount = document.createElement('p');
    amount.textContent = `Stake ${formatMoney(ticket.stake)} · Possible win ${ticket.possibleWin == null ? 'unavailable' : formatMoney(ticket.possibleWin)} · Result ${ticket.winningNumber == null ? 'pending' : ticket.winningNumber} · Payout ${formatMoney(ticket.payout)}${ticket.customerName ? ` · ${ticket.customerName}` : ''}`;
    const proof = document.createElement('p');
    proof.textContent = ticket.serverSeed
      ? `Seed: ${ticket.serverSeed} · Commitment: ${ticket.serverSeedHash}`
      : `Seed commitment: ${ticket.serverSeedHash}`;
    summary.append(title, bets, amount, proof);
    detail.append(summary);
    const inActionDialog = detail.id === 'spin-action-result';
    $('spin-action-pay').hidden = !inActionDialog || state.actionMode !== 'redeem' || ticket.status !== 'won';
    $('spin-action-print').hidden = !inActionDialog;
    updateReceipt(ticket);
  }

  function updateReceipt(ticket) {
    const receipt = $('spin-receipt');
    receipt.replaceChildren();
    const cashier = state.config && state.config.cashier || {};
    const header = document.createElement('header');
    header.className = 'spin-print-header';
    const logo = document.createElement('img');
    logo.className = 'spin-print-logo';
    logo.src = document.documentElement.dataset.siteBrandLogo || '/media/logo22.png';
    logo.alt = document.documentElement.dataset.siteBrandName || 'Games';
    const heading = document.createElement('h1');
    heading.textContent = 'SPIN WIN VR';
    const brand = document.createElement('div');
    brand.className = 'spin-print-brand';
    brand.append(logo, heading);
    const qrImage = document.createElement('img');
    qrImage.className = 'spin-print-qr';
    qrImage.src = `/api/cashier/ticket-qr/${encodeURIComponent(ticket.ticketCode)}`;
    qrImage.alt = 'Scan ticket number';
    header.append(brand, qrImage);
    receipt.append(header);

    const details = document.createElement('div');
    details.className = 'spin-print-details';
    const detailLines = [
      ['TICKET NUMBER', ticket.ticketCode],
      ['ROUND ID', window.formatCashierRoundId(ticket.bettingRoundId || ticket.roundId)],
      ['SHOP', cashier.shop_name || '—'],
      ['CASHIER', cashier.full_name || cashier.username || '—'],
      ['LOCATION', cashier.location || '—'],
      ['CUSTOMER', ticket.customerName || 'Walk-in'],
      ['PRINTED', new Date().toLocaleString()],
      ['TOTAL STAKE', formatMoney(ticket.stake)],
      ['POSSIBLE WIN', ticket.possibleWin == null ? 'Unavailable' : formatMoney(ticket.possibleWin)]
    ];
    detailLines.forEach(([label, value]) => {
      const line = document.createElement('div');
      line.className = 'spin-print-meta-item';
      const name = document.createElement('span');
      name.textContent = label;
      const content = document.createElement('strong');
      content.textContent = value;
      line.append(name, content);
      details.append(line);
    });
    receipt.append(details);

    const separator = document.createElement('hr');
    receipt.append(separator);
    const betsHeading = document.createElement('h2');
    betsHeading.textContent = 'BET SELECTIONS';
    receipt.append(betsHeading);
    ticket.bets.forEach(bet => {
      const paragraph = document.createElement('p');
      paragraph.className = 'spin-print-bet';
      paragraph.textContent = `${bet.label} · ${formatMoney(bet.stake)} · ${bet.odds}`;
      receipt.append(paragraph);
    });
    const resultHeading = document.createElement('h2');
    resultHeading.textContent = 'TICKET RESULT';
    receipt.append(resultHeading);
    const resultLines = [
      `RESULT: ${ticket.winningNumber == null ? 'PENDING ROUND SPIN' : ticket.winningNumber}`,
      `STATUS: ${ticket.status.toUpperCase()}`,
      `POSSIBLE WIN: ${ticket.possibleWin == null ? 'Unavailable' : formatMoney(ticket.possibleWin)}`,
      ...(ticket.winningNumber == null ? [] : [`PAYOUT: ${formatMoney(ticket.payout)}`])
    ];
    resultLines.forEach(line => {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      receipt.append(paragraph);
    });
    receipt.append(createSpinTicketBarcode(ticket.ticketCode));
    const footer = document.createElement('footer');
    footer.textContent = 'Keep this ticket safe. Check the result after the round spin is complete. Winning tickets must be presented to the issuing cashier for redemption.';
    const poweredByName = document.documentElement.dataset.sitePoweredByName || '';
    if (poweredByName) {
      const poweredBy = document.createElement('small');
      poweredBy.textContent = `Powered by ${poweredByName}`;
      footer.appendChild(poweredBy);
    }
    receipt.append(footer);
  }

  function createSpinTicketBarcode(value) {
    const patterns = [
      '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212',
      '112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131',
      '311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321',
      '112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121',
      '313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
      '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114',
      '122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212',
      '124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113',
      '114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'
    ];
    const ticketCode = String(value || '').trim().toUpperCase();
    if (!/^SW-[A-F0-9]{12}$/.test(ticketCode)) {
      throw new Error('Cannot print a barcode for an invalid Spin Win ticket number.');
    }
    const symbols = [104, ...Array.from(ticketCode, character => character.charCodeAt(0) - 32)];
    const checksum = symbols.reduce((sum, symbol, index) => sum + symbol * (index || 1), 0) % 103;
    symbols.push(checksum, 106);
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    let position = 10;
    symbols.forEach(symbol => {
      const pattern = patterns[symbol];
      for (let index = 0; index < pattern.length; index += 1) {
        const width = Number(pattern[index]);
        if (index % 2 === 0) {
          const bar = document.createElementNS(namespace, 'rect');
          bar.setAttribute('x', String(position));
          bar.setAttribute('y', '0');
          bar.setAttribute('width', String(width));
          bar.setAttribute('height', '50');
          svg.append(bar);
        }
        position += width;
      }
    });
    svg.setAttribute('class', 'spin-print-barcode');
    svg.setAttribute('viewBox', `0 0 ${position + 10} 50`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Code 128 barcode for ticket ${ticketCode}`);

    const barcode = document.createElement('div');
    barcode.className = 'spin-print-barcode-wrap';
    const readableCode = document.createElement('strong');
    readableCode.textContent = ticketCode;
    barcode.append(svg, readableCode);
    return barcode;
  }

  async function printTicket(ticket) {
    if (state.printing) return;
    if (typeof window.print !== 'function') throw new Error('This browser does not support printing.');
    state.printing = true;
    try {
      updateReceipt(ticket);
      const images = Array.from($('spin-receipt').querySelectorAll('img'));
      await Promise.all(images.map(image => {
        if (image.complete) return Promise.resolve();
        return new Promise(resolve => {
          let timeoutId;
          const finish = loaded => {
            window.clearTimeout(timeoutId);
            image.removeEventListener('load', onLoad);
            image.removeEventListener('error', onError);
            if (!loaded) {
              console.warn('A Spin Win receipt image could not be loaded.');
              image.remove();
            }
            resolve();
          };
          const onLoad = () => finish(true);
          const onError = () => finish(false);
          image.addEventListener('load', onLoad);
          image.addEventListener('error', onError);
          timeoutId = window.setTimeout(() => finish(false), 5000);
        });
      }));
      await new Promise((resolve, reject) => {
        const finish = () => {
          window.clearTimeout(timeoutId);
          window.removeEventListener('afterprint', onAfterPrint);
          resolve();
        };
        const onAfterPrint = () => finish();
        const timeoutId = window.setTimeout(finish, 300000);
        window.addEventListener('afterprint', onAfterPrint);
        try {
          window.print();
        } catch (error) {
          window.clearTimeout(timeoutId);
          window.removeEventListener('afterprint', onAfterPrint);
          reject(error);
        }
      });
    } finally {
      state.printing = false;
    }
  }

  async function spinTicket(ticketCode) {
    if (state.busy) return;
    state.busy = true;
    $('spin-game-state').textContent = 'Spinning';
    $('spin-resume').hidden = true;
    renderSlip();
    try {
      const data = await api(`/tickets/${encodeURIComponent(ticketCode)}/spin`, { method: 'POST', body: '{}' });
      setResult(data.ticket);
      renderTicket(data.ticket);
      showAlert(data.ticket.outcome === 'won'
        ? `Winning spin. Ticket ${data.ticket.ticketCode} has ${formatMoney(data.ticket.payout)} ready for payout.`
        : `Spin complete. Ticket ${data.ticket.ticketCode} did not win.`);
      await loadHistory();
    } finally {
      state.busy = false;
      $('spin-game-state').textContent = state.config && state.config.enabled ? 'Ready' : 'Closed';
      renderSlip();
    }
  }

  function createHistoryRow(ticket) {
    const row = document.createElement('tr');
    const values = [
      ticket.roundId,
      ticket.ticketCode,
      ticket.customerName || 'Walk-in',
      formatMoney(ticket.stake),
      ticket.winningNumber == null ? 'Pending' : String(ticket.winningNumber),
      formatMoney(ticket.payout),
      ticket.status.toUpperCase()
    ];
    values.forEach((value, index) => {
      const cell = document.createElement('td');
      cell.textContent = value;
      if (index === 5 && ticket.outcome) cell.className = ticket.outcome === 'won' ? 'status-won' : 'status-lost';
      row.append(cell);
    });
    const action = document.createElement('td');
    const check = document.createElement('button');
    check.type = 'button';
    const waitsForRound = ticket.status === 'spinning' && ticket.bettingRoundId != null;
    check.textContent = waitsForRound ? 'Waiting' : ticket.status === 'spinning' ? 'Resume' : 'Check';
    check.disabled = waitsForRound;
    check.addEventListener('click', () => {
      if (ticket.status === 'spinning') {
        spinTicket(ticket.ticketCode).catch(error => showAlert(error.message, true));
      } else {
        renderTicket(ticket);
        if (ticket.winningNumber != null) setResult(ticket);
      }
    });
    action.append(check);
    const print = document.createElement('button');
    print.type = 'button';
    print.textContent = 'Print';
    print.setAttribute('aria-label', `Print ticket ${ticket.ticketCode}`);
    print.addEventListener('click', () => {
      printTicket(ticket).catch(error => {
        console.error('Could not print Spin Win ticket:', error);
        showAlert(`Could not print ticket ${ticket.ticketCode}: ${error.message}`, true);
      });
    });
    action.append(print);
    row.append(action);
    return row;
  }

  async function loadHistory() {
    const offset = state.historyPage * HISTORY_PAGE_SIZE;
    const data = await api(`/tickets?limit=${HISTORY_PAGE_SIZE}&offset=${offset}`);
    const host = $('spin-history');
    host.replaceChildren();
    state.historyTotal = data.total;
    const pageCount = Math.ceil(state.historyTotal / HISTORY_PAGE_SIZE);
    if (state.historyPage >= pageCount && state.historyPage > 0) {
      state.historyPage = Math.max(0, pageCount - 1);
      return loadHistory();
    }
    data.tickets.forEach(ticket => host.append(createHistoryRow(ticket)));
    if (!data.tickets.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 8;
      cell.textContent = 'No tickets have been placed yet.';
      row.append(cell);
      host.append(row);
    }
    $('spin-history-page').textContent = pageCount
      ? `Page ${state.historyPage + 1} of ${pageCount} · ${state.historyTotal} tickets`
      : 'No tickets';
    $('spin-history-previous').disabled = state.historyPage === 0;
    $('spin-history-next').disabled = state.historyPage + 1 >= pageCount;
    if (state.historyPage === 0) {
      const pending = data.tickets.find(ticket =>
        ticket.status === 'spinning' && ticket.bettingRoundId == null
      );
      state.pendingTicket = pending || null;
      $('spin-resume').hidden = !pending || state.busy;
      if (pending) $('spin-resume').textContent = `Resume pending spin · ${pending.ticketCode}`;
      if (!state.selectedTicket && data.tickets.length && data.tickets[0].winningNumber != null) {
        setResult(data.tickets[0]);
      }
    }
  }

  async function checkTicket(code) {
    code = normalizeTicketCode(code);
    if (!code) throw new Error('Enter a Spin Win ticket number.');
    const data = await api(`/tickets/check/${encodeURIComponent(code)}`);
    renderTicket(data.ticket, $('spin-action-result'));
    if (data.ticket.winningNumber != null) setResult(data.ticket);
    return data.ticket;
  }

  function openAction(mode) {
    window.clearTimeout(state.scanTimer);
    state.scanTimer = null;
    state.checkingAction = false;
    state.scannedCode = null;
    state.actionMode = mode;
    state.selectedTicket = null;
    $('spin-action-title').textContent = {
      redeem: 'Redeem winning ticket',
      check: 'Check ticket result',
      round: 'View result by round ID'
    }[mode];
    $('spin-action-label').textContent = mode === 'round' ? 'Round ID' : 'Ticket number';
    const input = $('spin-action-input');
    input.type = mode === 'round' ? 'number' : 'text';
    input.min = mode === 'round' ? '1' : '';
    input.maxLength = mode === 'round' ? 15 : 18;
    input.placeholder = mode === 'round' ? 'Enter round ID' : 'SW-XXXXXXXXXXXX';
    input.value = '';
    $('spin-action-submit').textContent = mode === 'round' ? 'View result' : 'Check ticket';
    $('spin-action-result').textContent = '';
    $('spin-action-result').classList.remove('error');
    $('spin-action-pay').hidden = true;
    $('spin-action-print').hidden = true;
    $('spin-action-dialog').showModal();
    input.focus();
  }

  async function runAction() {
    $('spin-action-result').classList.remove('error');
    const value = $('spin-action-input').value.trim();
    if (!value) throw new Error(state.actionMode === 'round' ? 'Enter a round ID.' : 'Enter a ticket number.');
    if (state.actionMode !== 'round') return checkTicket(value);
    if (!/^[1-9]\d{0,14}$/.test(value)) throw new Error('Enter a valid Spin Win round ID.');
    const data = await api(`/rounds/${encodeURIComponent(value)}`);
    renderTicket(data.ticket, $('spin-action-result'));
    if (data.ticket.winningNumber != null) setResult(data.ticket);
    return data.ticket;
  }

  function makeRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return `spin-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
  }

  async function placeTicket() {
    if (state.busy || !state.queue.length || !isRoundOpen()) return;
    state.busy = true;
    renderSlip();
    $('spin-game-state').textContent = 'Accepting bets';
    try {
      const data = await api('/tickets', {
        method: 'POST',
        body: JSON.stringify({
          requestId: makeRequestId(),
          clientSeed: makeRequestId(),
          customerName: $('spin-customer').value.trim(),
          bets: state.queue.map(({ betType, betValue, stake }) => ({ betType, betValue, stake }))
        })
      });
      updateBalance(data.floatBalance);
      state.queue = [];
      state.selections = [];
      $('spin-selected').textContent = 'Choose one or more bets';
      $('spin-customer').value = '';
      document.querySelectorAll('.spin-choice.selected').forEach(button => button.classList.remove('selected'));
      if (data.round) applyRound(data.round);
      renderSlip();
      renderTicket(data.ticket);
      showAlert(`Ticket ${data.ticket.ticketCode} accepted for round ${window.formatCashierRoundId(data.ticket.bettingRoundId)}. It will spin when the countdown ends.`);
      try {
        await printTicket(data.ticket);
      } catch (printError) {
        console.error('Spin Win ticket was booked but could not be printed:', printError);
        showAlert(`Ticket ${data.ticket.ticketCode} was booked, but printing failed: ${printError.message}. Reprint it from Recent Activity.`, true);
      }
      state.historyPage = 0;
      await loadHistory().catch(historyError => {
        console.error('Could not refresh Spin Win tickets after booking:', historyError);
        showAlert(`Ticket ${data.ticket.ticketCode} was accepted, but recent activity could not refresh: ${historyError.message}`, true);
      });
      state.busy = false;
      $('spin-game-state').textContent = state.config && state.config.enabled ? 'Ready' : 'Closed';
      renderSlip();
    } catch (error) {
      state.busy = false;
      renderSlip();
      $('spin-game-state').textContent = state.config && state.config.enabled ? 'Ready' : 'Closed';
      showAlert(error.message, true);
      await loadHistory().catch(historyError => showAlert(historyError.message, true));
    }
  }

  async function payTicket() {
    const ticket = state.selectedTicket || await checkTicket($('spin-action-input').value);
    if (ticket.status !== 'won') throw new Error('This ticket is not a winning ticket ready for payout.');
    const data = await api(`/tickets/${encodeURIComponent(ticket.ticketCode)}/payout`, { method: 'POST', body: '{}' });
    if (data.floatBalance != null) updateBalance(data.floatBalance);
    renderTicket(data.ticket, $('spin-action-result'));
    await loadHistory();
    showAlert(data.alreadyPaid ? 'This ticket was already paid.' : `Paid ${formatMoney(data.ticket.payout)} for ticket ${data.ticket.ticketCode}.`);
  }

  async function refreshSession() {
    const data = await api('/session');
    state.config = data;
    $('cashier-spin-profile').textContent = `${data.cashier.full_name} · ${data.cashier.shop_name}`;
    updateBalance(data.cashier.float_balance);
    renderBetControls();
    renderSlip();
  }

  function applyRound(round) {
    state.round = round;
    state.roundDeadline = Date.now() + Math.max(0, Number(round.remainingMs) || 0);
    $('spin-round-status').textContent = !state.config.enabled
      ? 'Spin Win is closed'
      : round.status === 'open' && state.roundDeadline > Date.now()
        ? `Round ${window.formatCashierRoundId(round.id)} · bets are open`
        : round.status === 'spinning'
          ? `Round ${window.formatCashierRoundId(round.id)} · live spin, next round starts shortly`
          : 'Closing bets and spinning accepted tickets…';
    renderRoundClock();
  }

  function renderRoundClock() {
    const remaining = Math.max(0, state.roundDeadline - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    $('spin-round-countdown').textContent = state.round && state.round.status === 'spinning'
      ? '00:00'
      : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    if (state.round && remaining === 0) {
      $('spin-round-status').textContent = state.round.status === 'spinning'
        ? `Round ${window.formatCashierRoundId(state.round.id)} · live spin, next round starts shortly`
        : 'Closing bets and spinning accepted tickets…';
    }
    if (state.config) {
      $('spin-add-bet').disabled = !state.selections.length || state.busy || !isRoundOpen();
      $('spin-place').disabled = !state.queue.length || state.busy || !isRoundOpen() ||
        state.queue.some(bet => bet.stakeDraft !== undefined);
      $('spin-game-state').textContent = !state.config.enabled
        ? 'Closed'
        : isRoundOpen() ? 'Betting open'
          : state.round && state.round.status === 'spinning' ? 'Live spin'
            : 'Round closing';
    }
  }

  async function pollRound() {
    try {
      const data = await api('/round');
      const completedId = data.lastCompletedRoundId == null ? null : Number(data.lastCompletedRoundId);
      const newResult = state.round !== null && completedId !== state.lastCompletedRoundId;
      state.lastCompletedRoundId = completedId;
      state.roundErrorShown = false;
      applyRound(data.round);
      if (newResult) {
        state.historyPage = 0;
        await loadHistory();
        const tickets = data.settledTickets || [];
        const latestTicket = tickets[tickets.length - 1];
        if (latestTicket) {
          setResult(latestTicket);
          renderTicket(latestTicket);
        }
        const winners = tickets.filter(ticket => ticket.outcome === 'won');
        showAlert(winners.length
          ? `Round complete: ${winners.map(ticket => `${ticket.customerName || ticket.ticketCode} won ${formatMoney(ticket.payout)}`).join('; ')}.`
          : 'Round complete. No winning tickets this round.');
      }
    } catch (error) {
      $('spin-round-status').textContent = 'Round timer reconnecting…';
      if (!state.roundErrorShown) showAlert(error.message, true);
      state.roundErrorShown = true;
    }
  }

  function events() {
    $('spin-add-bet').addEventListener('click', () => {
      if (!state.selections.length || !isRoundOpen()) return;
      const stake = Number($('spin-stake').value);
      if (!isValidStake(stake)) {
        showAlert(`Stake must be ${formatMoney(state.config.minBet)} to ${formatMoney(state.config.maxBet)} with up to two decimals.`, true);
        return;
      }
      state.selections.forEach(selection => state.queue.push({ ...selection, stake }));
      state.selections = [];
      $('spin-selected').textContent = 'Choose one or more bets';
      document.querySelectorAll('.spin-choice.selected').forEach(button => button.classList.remove('selected'));
      renderSlip();
    });
    $('spin-clear-slip').addEventListener('click', () => {
      state.queue = [];
      renderSlip();
    });
    const slipPopup = $('spin-slip-popup');
    const slipToggle = $('spin-slip-toggle');
    function closeSlipPopup() {
      slipPopup.hidden = true;
      slipToggle.setAttribute('aria-expanded', 'false');
    }
    slipToggle.addEventListener('click', () => {
      slipPopup.hidden = false;
      slipToggle.setAttribute('aria-expanded', 'true');
      $('spin-slip-close').focus();
    });
    $('spin-slip-close').addEventListener('click', closeSlipPopup);
    slipPopup.addEventListener('click', event => {
      if (event.target === slipPopup) closeSlipPopup();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !slipPopup.hidden) closeSlipPopup();
    });
    $('spin-place').addEventListener('click', () => placeTicket());
    $('spin-resume').addEventListener('click', () => {
      if (state.pendingTicket) spinTicket(state.pendingTicket.ticketCode).catch(error => showAlert(error.message, true));
    });
    $('spin-open-redeem').addEventListener('click', () => openAction('redeem'));
    $('spin-open-check').addEventListener('click', () => openAction('check'));
    $('spin-open-round').addEventListener('click', () => openAction('round'));
    const actionInput = $('spin-action-input');
    function submitAction(fromScanner) {
      window.clearTimeout(state.scanTimer);
      state.scanTimer = null;
      const code = normalizeTicketCode(actionInput.value);
      if (state.checkingAction || (fromScanner && state.scannedCode === code)) return;
      state.checkingAction = true;
      if (fromScanner) state.scannedCode = code;
      runAction().catch(error => {
        $('spin-action-result').textContent = error.message;
        $('spin-action-result').classList.add('error');
      }).finally(() => {
        state.checkingAction = false;
      });
    }
    $('spin-action-submit').addEventListener('click', () => {
      state.scannedCode = null;
      submitAction(false);
    });
    actionInput.addEventListener('input', () => {
      window.clearTimeout(state.scanTimer);
      state.scannedCode = null;
      if (state.actionMode === 'round') return;
      const rawValue = actionInput.value.trim();
      const code = normalizeTicketCode(rawValue);
      if (code !== rawValue && /^\]C0/i.test(rawValue)) actionInput.value = code;
      if (!/^SW-[A-F0-9]{12}$/.test(code)) return;
      state.scanTimer = window.setTimeout(() => submitAction(true), 120);
    });
    actionInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        window.clearTimeout(state.scanTimer);
        state.scanTimer = null;
        submitAction(true);
      }
    });
    $('spin-action-close').addEventListener('click', () => $('spin-action-dialog').close());
    $('spin-action-pay').addEventListener('click', () => payTicket().catch(error => showAlert(error.message, true)));
    $('spin-action-print').addEventListener('click', () => {
      if (state.selectedTicket) {
        printTicket(state.selectedTicket).catch(error => showAlert(error.message, true));
      }
    });
    $('spin-refresh').addEventListener('click', () => {
      refreshSession().then(loadHistory).catch(error => showAlert(error.message, true));
    });
    $('spin-history-previous').addEventListener('click', () => {
      if (state.historyPage === 0) return;
      state.historyPage -= 1;
      loadHistory().catch(error => showAlert(error.message, true));
    });
    $('spin-history-next').addEventListener('click', () => {
      if ((state.historyPage + 1) * HISTORY_PAGE_SIZE >= state.historyTotal) return;
      state.historyPage += 1;
      loadHistory().catch(error => showAlert(error.message, true));
    });
    $('cashier-spin-display').addEventListener('click', () => {
      let screensPromise = null;
      if (typeof window.getScreenDetails === 'function') {
        try {
          screensPromise = window.getScreenDetails();
        } catch (error) {
          console.info('Secondary display detection is unavailable:', error);
        }
      }

      const currentScreen = window.screen;
      const fallbackPosition = {
        left: Number(currentScreen.availLeft) || Number(window.screenLeft) || 0,
        top: Number(currentScreen.availTop) || Number(window.screenTop) || 0,
        width: Number(currentScreen.availWidth) || 1440,
        height: Number(currentScreen.availHeight) || 900
      };
      const displayWindow = window.open(
        '/cashier/spinwin/display.html?fullscreen=1',
        'cashierSpinWinDisplay',
        `popup=yes,fullscreen=yes,width=${fallbackPosition.width},height=${fallbackPosition.height},left=${fallbackPosition.left},top=${fallbackPosition.top}`
      );
      if (!displayWindow) {
        showAlert('The display window was blocked. Allow pop-ups for this site and try again.', true);
        return;
      }

      const placeDisplay = screen => {
        const width = Number(screen.availWidth) || Number(screen.width) || fallbackPosition.width;
        const height = Number(screen.availHeight) || Number(screen.height) || fallbackPosition.height;
        const left = Number.isFinite(Number(screen.availLeft))
          ? Number(screen.availLeft)
          : Number(screen.left) || 0;
        const top = Number.isFinite(Number(screen.availTop))
          ? Number(screen.availTop)
          : Number(screen.top) || 0;
        try {
          displayWindow.moveTo(left, top);
          displayWindow.resizeTo(width, height);
          displayWindow.focus();
        } catch (error) {
          console.info('Could not position the Spin Win display window:', error);
          showAlert('Display opened. Move it to the second screen and maximize it there.', false);
        }
      };

      if (screensPromise) {
        screensPromise.then(details => {
          const secondaryScreen = details.screens.find(screen =>
            screen !== details.currentScreen && (
              screen.left !== details.currentScreen.left ||
              screen.top !== details.currentScreen.top ||
              screen.width !== details.currentScreen.width ||
              screen.height !== details.currentScreen.height
            )
          ) || details.screens.find(screen => !screen.isPrimary);
          if (secondaryScreen) {
            placeDisplay(secondaryScreen);
          } else {
            showAlert('No second display was detected. The display window is open on this screen.', false);
          }
        }).catch(error => {
          console.info('Could not access connected displays:', error);
          showAlert('Display opened. Allow multi-screen access or move it to the second screen manually.', false);
        });
      } else {
        showAlert('Display opened. Move the window to the second screen and maximize it there.', false);
      }
    });
    $('cashier-spin-signout').addEventListener('click', async () => {
      try {
        await fetch('/api/cashier/logout', { method: 'POST', credentials: 'same-origin' });
      } finally {
        window.location.assign('/cashier/');
      }
    });
    $('cashier-spin-menu').addEventListener('click', () => {
      $('cashier-spin-sidebar').classList.toggle('open');
    });
  }

  async function boot() {
    events();
    try {
      await refreshSession();
      await loadHistory();
      await pollRound();
      window.setInterval(renderRoundClock, 250);
      window.setInterval(() => pollRound(), 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') pollRound();
      });
    } catch (error) {
      showAlert(error.message, true);
    }
  }

  boot();
})();
