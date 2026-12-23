(() => {
  'use strict';

  const game = document.body.dataset.raceGame;
  const API = `/api/cashier/racing/${game}`;
  const BET_MS = 60_000;
  const RACE_MS = 20_000;
  const colors = ['#55d8ff', '#ffd166', '#ff6b8a', '#b69cff', '#83ee9d', '#ff9d55'];
  const $ = id => document.getElementById(id);
  const state = {
    cashier: null,
    round: null,
    serverOffset: 0,
    selectedRunner: '',
    busy: false,
    printing: false,
    checkedTicket: null,
    redeeming: false,
    timer: null
  };
  const canvas = $('race-canvas');
  const ctx = canvas.getContext('2d');

  function money(value) {
    return `${(Number(value) || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} ETB`;
  }

  async function request(path, options) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options && options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options && options.headers ? options.headers : {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.assign('/cashier/');
      throw new Error('Sign in to continue.');
    }
    if (!response.ok || data.success !== true) {
      throw new Error(data.message || `Request failed (${response.status}).`);
    }
    return data;
  }

  function notify(message, error = false) {
    const alert = $('race-alert');
    alert.textContent = message;
    alert.className = `race-alert is-visible${error ? ' is-error' : ''}`;
    window.clearTimeout(notify.timeout);
    notify.timeout = window.setTimeout(() => { alert.className = 'race-alert'; }, 6000);
  }

  function updateBalance(value) {
    if (!Number.isFinite(Number(value))) return;
    state.cashier.float_balance = Number(value);
    $('race-balance').textContent = `Cash float · ${money(value)}`;
  }

  function countdown() {
    if (!state.round) return 0;
    const now = Date.now() + state.serverOffset;
    return Math.max(0, Math.ceil((state.round.phaseEndsAt - now) / 1000));
  }

  function formatClock(seconds) {
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function updateClock() {
    if (!state.round) return;
    const seconds = countdown();
    $('race-clock').textContent = formatClock(seconds);
    $('race-phase').textContent = state.round.phase === 'betting'
      ? 'BETTING OPEN'
      : state.round.phase === 'racing' ? 'RACE IN PROGRESS' : 'OFFICIAL RESULT';
    $('race-phase').className = `race-phase phase-${state.round.phase}`;
    $('race-countdown-caption').textContent = state.round.phase === 'betting'
      ? 'BETTING CLOSES IN'
      : state.round.phase === 'racing' ? 'FINISHING IN' : 'NEXT RACE IN';
    $('race-round').textContent = `RACE ${window.formatCashierRoundId(state.round.round)}`;
    $('race-place').disabled = state.busy || state.round.phase !== 'betting' || !state.selectedRunner;
  }

  function renderRunners() {
    if (!state.round) return;
    const host = $('race-runners');
    const fragment = document.createDocumentFragment();
    state.round.racers.forEach((runner, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `runner-card${runner.key === state.selectedRunner ? ' is-selected' : ''}`;
      card.disabled = state.round.phase !== 'betting' || state.busy;
      card.style.setProperty('--runner-color', colors[index % colors.length]);
      card.innerHTML = `<span class="runner-lane">LANE ${runner.lane}</span><strong></strong><span class="runner-odds"></span>`;
      card.querySelector('strong').textContent = runner.name;
      card.querySelector('.runner-odds').textContent = `${Number(runner.odds).toFixed(2)}×`;
      card.addEventListener('click', () => {
        state.selectedRunner = runner.key;
        $('race-selected-runner').textContent = `${runner.name} · ${Number(runner.odds).toFixed(2)}×`;
        $('race-stake').dispatchEvent(new Event('input'));
        renderRunners();
        updateClock();
      });
      fragment.append(card);
    });
    host.replaceChildren(fragment);
    const selected = state.round.racers.find(runner => runner.key === state.selectedRunner);
    if (selected) {
      $('race-selected-runner').textContent = `${selected.name} · ${Number(selected.odds).toFixed(2)}×`;
    } else {
      $('race-selected-runner').textContent = 'Choose a racer';
    }
  }

  function updatePotential() {
    const runner = state.round && state.round.racers.find(item => item.key === state.selectedRunner);
    const stake = Number($('race-stake').value);
    const amount = runner && Number.isFinite(stake) && stake > 0
      ? Math.round(stake * runner.odds * 100) / 100 : 0;
    $('race-potential').textContent = money(amount);
  }

  function renderResult() {
    const winner = state.round && state.round.racers.find(item => item.key === state.round.winner);
    const result = $('race-result');
    if (state.round && state.round.phase === 'result' && winner) {
      result.hidden = false;
      result.querySelector('strong').textContent = `${winner.name} WINS`;
      result.querySelector('span').textContent = `Official result · ${Number(winner.odds).toFixed(2)}×`;
    } else {
      result.hidden = true;
    }
  }

  async function loadRound() {
    const data = await request(`${API}/round`);
    state.serverOffset = data.now - Date.now();
    const previousPhase = state.round && state.round.phase;
    const changed = !state.round || state.round.round !== data.round || state.round.phase !== data.phase;
    state.round = data;
    if (!data.racers.some(runner => runner.key === state.selectedRunner)) {
      state.selectedRunner = '';
    }
    $('race-game-title').textContent = data.gameLabel;
    if (changed) renderRunners();
    renderResult();
    updateClock();
    if (data.phase === 'result' && previousPhase !== 'result') {
      loadHistory().catch(error => notify(error.message, true));
    }
  }

  async function loadHistory() {
    const data = await request(`${API}/tickets`);
    const host = $('race-history');
    const fragment = document.createDocumentFragment();
    data.tickets.forEach(ticket => {
      const row = document.createElement('tr');
      [
        window.formatCashierRoundId(ticket.round),
        ticket.ticketCode,
        ticket.runner,
        money(ticket.stake),
        money(ticket.possibleWin),
        ticket.status.toUpperCase()
      ].forEach((value, index) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (index === 5) cell.className = `ticket-${ticket.status}`;
        row.append(cell);
      });
      const actions = document.createElement('td');
      const print = document.createElement('button');
      print.type = 'button';
      print.textContent = 'Print';
      print.addEventListener('click', () => printTicket(ticket));
      actions.append(print);
      const check = document.createElement('button');
      check.type = 'button';
      check.textContent = 'Check result';
      check.addEventListener('click', () => {
        openTicketDialog('check', ticket.ticketCode);
      });
      actions.append(check);
      if (ticket.status === 'won') {
        const redeem = document.createElement('button');
        redeem.type = 'button';
        redeem.textContent = 'Redeem';
        redeem.addEventListener('click', () => openTicketDialog('redeem', ticket.ticketCode));
        actions.append(redeem);
      }
      row.append(actions);
      fragment.append(row);
    });
    if (!data.tickets.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 7;
      cell.className = 'history-empty';
      cell.textContent = 'No tickets for this game yet.';
      row.append(cell);
      fragment.append(row);
    }
    host.replaceChildren(fragment);
  }

  function renderReceipt(ticket) {
    const receipt = $('race-receipt');
    receipt.replaceChildren();
    const header = document.createElement('header');
    header.className = 'race-receipt-header';
    const logo = document.createElement('img');
    logo.src = document.documentElement.dataset.siteBrandLogo || '/media/logo22.png';
    logo.alt = document.documentElement.dataset.siteBrandName || 'Games';
    const heading = document.createElement('h1');
    heading.textContent = document.documentElement.dataset.siteBrandName || 'SELAM GAMES';
    const qr = document.createElement('img');
    qr.className = 'race-receipt-qr';
    qr.src = `/api/cashier/ticket-qr/${encodeURIComponent(ticket.ticketCode)}`;
    qr.alt = 'Scan ticket number';
    header.append(logo, heading, qr);
    const gameName = document.createElement('h2');
    gameName.textContent = state.round ? state.round.gameLabel.toUpperCase() : game.toUpperCase();
    receipt.append(header, gameName);
    const rows = [
      ['TICKET', ticket.ticketCode],
      ['RACE', window.formatCashierRoundId(ticket.round)],
      ['RUNNER', ticket.runner],
      ['ODDS', `${Number(ticket.odds).toFixed(2)}×`],
      ['STAKE', money(ticket.stake)],
      ['POSSIBLE WIN', money(ticket.possibleWin)],
      ['STATUS', ticket.status.toUpperCase()],
      ['CUSTOMER', ticket.customerName || 'Walk-in'],
      ['CASHIER', state.cashier && (state.cashier.full_name || state.cashier.username) || 'Cashier'],
      ['SHOP', state.cashier && state.cashier.shop_name || ''],
      ['LOCATION', state.cashier && state.cashier.location || '']
    ];
    rows.forEach(([label, value]) => {
      const line = document.createElement('p');
      const key = document.createElement('span');
      key.textContent = label;
      const content = document.createElement('strong');
      content.textContent = value;
      line.append(key, content);
      receipt.append(line);
      if (label === 'TICKET' && ticket.ticketCode) {
        const barcodeWrap = document.createElement('div');
        barcodeWrap.className = 'race-receipt-barcode';
        const barcodeLabel = document.createElement('span');
        barcodeLabel.textContent = 'SCAN BARCODE FOR TICKET NUMBER';
        const barcode = createCode128Barcode(ticket.ticketCode);
        const readableCode = document.createElement('strong');
        readableCode.textContent = ticket.ticketCode;
        barcodeWrap.append(barcodeLabel, barcode, readableCode);
        receipt.append(barcodeWrap);
      }
    });
    const footer = document.createElement('footer');
    footer.textContent = 'Keep this ticket safe. Check the official result after the race.';
    const poweredByName = document.documentElement.dataset.sitePoweredByName || '';
    if (poweredByName) {
      const poweredBy = document.createElement('small');
      poweredBy.textContent = `Powered by ${poweredByName}`;
      footer.appendChild(poweredBy);
    }
    receipt.append(footer);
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
    const code = String(value || '');
    if (!/^(DOG|HORSE|CAR)-[A-F0-9]{12}$/.test(code)) {
      throw new Error('Ticket number is invalid; cannot create its barcode.');
    }

    const symbols = [104, ...Array.from(code, character => character.charCodeAt(0) - 32)];
    const checksum = symbols.reduce((sum, symbol, index) => sum + symbol * (index || 1), 0) % 103;
    symbols.push(checksum, 106);

    const svgNamespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNamespace, 'svg');
    let position = 10;
    symbols.forEach(symbol => {
      const pattern = patterns[symbol];
      for (let index = 0; index < pattern.length; index += 1) {
        const width = Number(pattern[index]);
        if (index % 2 === 0) {
          const bar = document.createElementNS(svgNamespace, 'rect');
          bar.setAttribute('x', String(position));
          bar.setAttribute('y', '0');
          bar.setAttribute('width', String(width));
          bar.setAttribute('height', '60');
          svg.appendChild(bar);
        }
        position += width;
      }
    });
    svg.setAttribute('class', 'race-ticket-barcode');
    svg.setAttribute('viewBox', `0 0 ${position + 10} 60`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Code 128 barcode for ticket number ${code}`);
    return svg;
  }

  async function printTicket(ticket) {
    renderReceipt(ticket);
    try {
      await Promise.all(Array.from($('race-receipt').querySelectorAll('img')).map(image => {
        if (image.complete) return Promise.resolve();
        return new Promise(resolve => {
          const timeout = window.setTimeout(() => finish(false), 5000);
          const finish = loaded => {
            window.clearTimeout(timeout);
            image.removeEventListener('load', onLoad);
            image.removeEventListener('error', onError);
            if (!loaded) image.remove();
            resolve();
          };
          const onLoad = () => finish(true);
          const onError = () => finish(false);
          image.addEventListener('load', onLoad, { once: true });
          image.addEventListener('error', onError, { once: true });
        });
      }));
      window.print();
    } catch (error) {
      notify(`Ticket ${ticket.ticketCode} was booked, but printing failed: ${error.message}. Use Print in Recent tickets.`, true);
    }
  }

  async function placeTicket() {
    if (state.busy || !state.round || state.round.phase !== 'betting') return;
    const stake = Number($('race-stake').value);
    if (!Number.isFinite(stake) || stake <= 0 || stake > 1_000_000 ||
        Math.round(stake * 100) !== stake * 100) {
      notify('Enter a stake from 0.01 to 1,000,000 ETB.', true);
      return;
    }
    if (!state.selectedRunner) {
      notify('Select a runner first.', true);
      return;
    }
    state.busy = true;
    updateClock();
    try {
      const data = await request(`${API}/tickets`, {
        method: 'POST',
        body: JSON.stringify({
          requestId: window.crypto && typeof window.crypto.randomUUID === 'function'
            ? window.crypto.randomUUID() : `race-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          runnerKey: state.selectedRunner,
          stake,
          customerName: $('race-customer').value.trim()
        })
      });
      updateBalance(data.floatBalance);
      notify(`Ticket ${data.ticket.ticketCode} booked. Possible win: ${money(data.ticket.possibleWin)}.`);
      printTicket(data.ticket);
      $('race-customer').value = '';
      await loadHistory();
    } catch (error) {
      notify(error.message, true);
    } finally {
      state.busy = false;
      updateClock();
    }
  }

  function normalizeScannedTicketCode(value) {
    return String(value || '').trim()
      .replace(/^\](?:A0?|C[012])/i, '')
      .trim()
      .toUpperCase();
  }

  function openTicketDialog(mode, code = '') {
    state.checkedTicket = null;
    state.redeeming = false;
    $('race-ticket-dialog-title').textContent = mode === 'redeem'
      ? 'Redeem racing ticket'
      : 'Check racing ticket result';
    $('race-ticket-code').value = code;
    $('race-ticket-result').replaceChildren();
    $('race-ticket-redeem').hidden = true;
    $('race-ticket-check').disabled = false;
    const dialog = $('race-ticket-dialog');
    if (!dialog.open) dialog.showModal();
    if (code) {
      checkTicket(code).catch(error => showTicketError(error.message));
    } else {
      $('race-ticket-code').focus();
    }
  }

  function showTicketError(message) {
    const result = $('race-ticket-result');
    result.replaceChildren();
    const error = document.createElement('p');
    error.className = 'race-ticket-message is-error';
    error.textContent = message;
    result.append(error);
  }

  function renderCheckedTicket(ticket) {
    state.checkedTicket = ticket;
    const result = $('race-ticket-result');
    result.replaceChildren();
    const fields = document.createElement('div');
    fields.className = 'race-ticket-fields';
    [
      ['Ticket', ticket.ticketCode],
      ['Race', window.formatCashierRoundId(ticket.round)],
      ['Runner', ticket.runner],
      ['Odds', `${Number(ticket.odds).toFixed(2)}×`],
      ['Stake', money(ticket.stake)],
      ['Possible win', money(ticket.possibleWin)],
      ['Status', String(ticket.status).toUpperCase()],
      ['Payout', money(ticket.payout)]
    ].forEach(([label, value]) => {
      const field = document.createElement('div');
      field.className = 'race-ticket-field';
      const name = document.createElement('span');
      name.textContent = label;
      const content = document.createElement('strong');
      content.textContent = value;
      field.append(name, content);
      fields.append(field);
    });
    result.append(fields);
    const message = document.createElement('p');
    message.className = 'race-ticket-message';
    message.textContent = ticket.status === 'open'
      ? 'The race result is not available yet.'
      : ticket.status === 'won'
        ? 'Winning ticket. Redeem it with the issuing cashier.'
        : ticket.status === 'paid'
          ? 'This ticket has already been redeemed.'
          : 'This ticket did not win.';
    result.append(message);
    $('race-ticket-redeem').hidden = ticket.status !== 'won';
  }

  async function checkTicket(value) {
    const code = normalizeScannedTicketCode(value);
    const expectedCode = new RegExp(`^${game.toUpperCase()}-[A-F0-9]{12}$`);
    if (!expectedCode.test(code)) {
      throw new Error(`Enter or scan a valid ${game} racing ticket number.`);
    }
    $('race-ticket-code').value = code;
    $('race-ticket-check').disabled = true;
    try {
      const data = await request(`${API}/tickets/${encodeURIComponent(code)}`);
      renderCheckedTicket(data.ticket);
      loadHistory().catch(error => notify(error.message, true));
      return data.ticket;
    } finally {
      $('race-ticket-check').disabled = false;
    }
  }

  async function redeemCheckedTicket() {
    const ticket = state.checkedTicket;
    if (!ticket || ticket.status !== 'won' || state.redeeming) return;
    state.redeeming = true;
    $('race-ticket-redeem').disabled = true;
    try {
      const data = await request(`${API}/tickets/${encodeURIComponent(ticket.ticketCode)}/payout`, {
        method: 'POST',
        body: '{}'
      });
      updateBalance(data.floatBalance);
      renderCheckedTicket(data.ticket);
      notify(data.alreadyPaid
        ? 'This ticket was already redeemed.'
        : `Redeemed ${money(data.ticket.payout)} for ${data.ticket.ticketCode}.`);
      await loadHistory();
    } catch (error) {
      showTicketError(error.message);
      notify(error.message, true);
    } finally {
      state.redeeming = false;
      $('race-ticket-redeem').disabled = false;
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(error => notify(error.message, true));
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(error => notify(error.message, true));
    }
  }

  function pathRoundRect(context, x, y, width, height, radius) {
    context.beginPath();
    context.roundRect(x, y, width, height, radius);
    context.fill();
  }

  function drawRunner(runner, index, x, y, scale, moving) {
    const color = colors[index % colors.length];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    if (moving) {
      ctx.strokeStyle = `${color}66`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-44, 2);
      ctx.lineTo(-72 - (index % 3) * 10, 2);
      ctx.stroke();
    }
    ctx.shadowColor = `${color}88`;
    ctx.shadowBlur = 12;
    if (game === 'car') {
      ctx.fillStyle = '#141a25';
      ctx.beginPath();
      ctx.arc(-13, 9, 6, 0, Math.PI * 2);
      ctx.arc(18, 9, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-32, 1);
      ctx.lineTo(-22, -9);
      ctx.lineTo(9, -9);
      ctx.lineTo(26, -1);
      ctx.lineTo(31, 5);
      ctx.lineTo(30, 8);
      ctx.lineTo(-31, 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#b7edff';
      ctx.beginPath();
      ctx.moveTo(-15, -7);
      ctx.lineTo(-7, -15);
      ctx.lineTo(8, -15);
      ctx.lineTo(18, -7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(25, 0, 3, 3);
    } else {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(-4, 0, 22, game === 'horse' ? 8 : 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      if (game === 'horse') {
        ctx.moveTo(6, -4);
        ctx.lineTo(14, -17);
        ctx.lineTo(23, -22);
        ctx.lineTo(31, -17);
        ctx.lineTo(25, -10);
        ctx.lineTo(19, -6);
      } else {
        ctx.moveTo(8, -5);
        ctx.lineTo(19, -12);
        ctx.lineTo(29, -9);
        ctx.lineTo(25, -3);
        ctx.lineTo(18, 1);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      const stride = moving ? Math.sin(Date.now() / 70 + index) * 4 : 0;
      [-17, -4, 10, 19].forEach((leg, legIndex) => {
        ctx.beginPath();
        ctx.moveTo(leg, 4);
        ctx.lineTo(leg + (legIndex % 2 ? stride : -stride), 14);
        ctx.stroke();
      });
      ctx.beginPath();
      ctx.moveTo(-23, -1);
      ctx.quadraticCurveTo(-34, -9, -32, -15);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRace() {
    if (!ctx || !canvas.width || !state.round) return;
    const width = canvas.width;
    const height = canvas.height;
    const scale = width / 1200;
    ctx.clearRect(0, 0, width, height);
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#071526');
    sky.addColorStop(.52, '#172c3c');
    sky.addColorStop(1, '#1b493d');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    for (let index = 0; index < 10; index += 1) {
      const x = index * width / 9;
      const beam = ctx.createRadialGradient(x, height * .12, 0, x, height * .12, width * .13);
      beam.addColorStop(0, 'rgba(255,255,255,.17)');
      beam.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = beam;
      ctx.fillRect(x - width * .13, 0, width * .26, height * .56);
    }
    ctx.fillStyle = '#122a2a';
    for (let index = 0; index < 42; index += 1) {
      const x = index * width / 40;
      const tower = 20 + ((index * 37) % 46) * scale;
      ctx.fillRect(x, height * .18 - tower, width / 70, tower);
      ctx.fillStyle = index % 2 ? '#f5ce70' : '#93dcff';
      ctx.fillRect(x + 2, height * .18 - tower + 7, 3 * scale, 3 * scale);
      ctx.fillStyle = '#122a2a';
    }
    const top = height * .2;
    const laneHeight = height * .105;
    const trackBottom = top + laneHeight * 6;
    ctx.fillStyle = '#26323a';
    ctx.beginPath();
    ctx.moveTo(0, top - 8 * scale);
    ctx.lineTo(width, top + 56 * scale);
    ctx.lineTo(width, trackBottom + 10 * scale);
    ctx.lineTo(0, trackBottom + 8 * scale);
    ctx.closePath();
    ctx.fill();
    for (let lane = 0; lane < 6; lane += 1) {
      const y = top + lane * laneHeight;
      ctx.fillStyle = lane % 2 ? '#303d45' : '#37434a';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y + 56 * scale);
      ctx.lineTo(width, y + laneHeight + 56 * scale);
      ctx.lineTo(0, y + laneHeight);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.25)';
      ctx.setLineDash([12 * scale, 14 * scale]);
      ctx.lineWidth = Math.max(1, scale);
      ctx.beginPath();
      ctx.moveTo(0, y + laneHeight);
      ctx.lineTo(width, y + laneHeight + 56 * scale);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      ctx.font = `700 ${Math.max(12 * scale, 9)}px Arial`;
      ctx.fillText(String(lane + 1), 18 * scale, y + laneHeight * .67);
    }
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 5 * scale;
    ctx.beginPath();
    ctx.moveTo(width * .86, top + 25 * scale);
    ctx.lineTo(width * .86, trackBottom + 25 * scale);
    ctx.stroke();
    for (let row = 0; row < 8; row += 1) {
      ctx.fillStyle = row % 2 ? '#121820' : '#fff';
      ctx.fillRect(width * .856, top + 25 * scale + row * 9 * scale,
        12 * scale, 9 * scale);
    }
    ctx.fillStyle = 'rgba(4,12,20,.75)';
    pathRoundRect(ctx, width * .045, height * .035, width * .91, height * .105, 12 * scale);
    ctx.fillStyle = '#c9d8e6';
    ctx.font = `700 ${Math.max(13 * scale, 10)}px Arial`;
    ctx.fillText(state.round.gameLabel.toUpperCase(), width * .07, height * .075);
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${Math.max(20 * scale, 13)}px Arial`;
    ctx.fillText(`RACE ${window.formatCashierRoundId(state.round.round)}`, width * .07, height * .12);

    const elapsed = Math.max(0, Math.min(RACE_MS,
      Date.now() + state.serverOffset - (state.round.startedAt + BET_MS)));
    const raceProgress = state.round.phase === 'betting' ? 0
      : state.round.phase === 'result' ? 1 : elapsed / RACE_MS;
    const order = state.round.finishOrder || state.round.racers.map(runner => runner.key);
    state.round.racers.forEach((runner, index) => {
      const rank = Math.max(0, order.indexOf(runner.key));
      const progress = state.round.phase === 'betting' ? 0
        : state.round.phase === 'result' ? Math.max(.58, 1 - rank * .065)
          : Math.min(.98, raceProgress * (1 - rank * .055));
      const x = (58 + progress * 900) * scale;
      const y = (top + index * laneHeight + laneHeight * .58 + progress * 56) * scale;
      const runnerScale = Math.max(scale, .55);
      drawRunner(runner, index, x, y, runnerScale, state.round.phase === 'racing');
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.max(11 * scale, 9)}px Arial`;
      ctx.fillText(runner.name.toUpperCase(), Math.min(width - 80 * scale, x + 36 * runnerScale), y + 4 * scale);
    });
    if (state.round.phase === 'betting') {
      ctx.fillStyle = 'rgba(4,10,19,.58)';
      ctx.fillRect(0, height * .79, width, height * .15);
      ctx.fillStyle = '#d6e7f2';
      ctx.font = `700 ${Math.max(15 * scale, 11)}px Arial`;
      ctx.textAlign = 'center';
      ctx.fillText('PLACE YOUR BET BEFORE THE GATES OPEN', width / 2, height * .88);
      ctx.textAlign = 'left';
    }
    if (state.round.phase === 'result') {
      const winner = state.round.racers.find(runner => runner.key === state.round.winner);
      if (winner) {
        ctx.fillStyle = 'rgba(6,17,25,.86)';
        pathRoundRect(ctx, width * .32, height * .34, width * .36, height * .18, 18 * scale);
        ctx.fillStyle = '#ffe08a';
        ctx.textAlign = 'center';
        ctx.font = `900 ${Math.max(28 * scale, 16)}px Arial`;
        ctx.fillText(`${winner.name.toUpperCase()} WINS`, width / 2, height * .45);
        ctx.font = `700 ${Math.max(12 * scale, 10)}px Arial`;
        ctx.fillStyle = '#d6e7f2';
        ctx.fillText('OFFICIAL RACE RESULT', width / 2, height * .49);
        ctx.textAlign = 'left';
      }
    }
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(rect.width * ratio));
    canvas.height = Math.max(1, Math.floor(rect.height * ratio));
    drawRace();
  }

  async function boot() {
    try {
      const [session] = await Promise.all([
        request('/api/cashier/racing/session'),
        loadRound(),
        loadHistory()
      ]);
      state.cashier = session.cashier;
      $('race-profile').textContent = `${session.cashier.full_name} · ${session.cashier.shop_name}`;
      updateBalance(session.cashier.float_balance);
      renderReceipt({
        ticketCode: '', round: '', runner: '', odds: 0, stake: 0, possibleWin: 0,
        status: 'open', customerName: ''
      });
      resizeCanvas();
      state.timer = window.setInterval(() => {
        updateClock();
        loadRound().catch(error => notify(error.message, true));
      }, 1000);
    } catch (error) {
      notify(error.message, true);
    }
  }

  $('race-place').addEventListener('click', placeTicket);
  $('race-stake').addEventListener('input', updatePotential);
  $('race-fullscreen').addEventListener('click', toggleFullscreen);
  $('race-launch-display').addEventListener('click', () => {
    const opened = window.open(`/cashier/${game}-racing/display.html?fullscreen=1`, `cashier-${game}-race-display`,
      'popup=yes,fullscreen=yes,width=1440,height=900');
    if (!opened) notify('Allow pop-ups to open the race display.', true);
  });
  $('race-refresh').addEventListener('click', () => {
    Promise.all([loadRound(), loadHistory()]).catch(error => notify(error.message, true));
  });
  const historyRefresh = $('race-history-refresh');
  if (historyRefresh) {
    historyRefresh.addEventListener('click', () => {
      loadHistory().catch(error => notify(error.message, true));
    });
  }
  $('race-check-ticket').addEventListener('click', () => openTicketDialog('check'));
  $('race-redeem-ticket').addEventListener('click', () => openTicketDialog('redeem'));
  $('race-ticket-form').addEventListener('submit', event => {
    event.preventDefault();
    checkTicket($('race-ticket-code').value).catch(error => showTicketError(error.message));
  });
  $('race-ticket-redeem').addEventListener('click', redeemCheckedTicket);
  $('race-ticket-close').addEventListener('click', () => $('race-ticket-dialog').close());
  $('race-menu').addEventListener('click', () => {
    document.body.classList.toggle('race-nav-open');
  });
  $('race-signout').addEventListener('click', async () => {
    try {
      await fetch('/api/cashier/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      window.location.assign('/cashier/');
    }
  });
  window.addEventListener('resize', resizeCanvas);
  document.addEventListener('fullscreenchange', () => {
    $('race-fullscreen').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
    resizeCanvas();
  });
  window.addEventListener('beforeprint', () => { state.printing = true; });
  window.addEventListener('afterprint', () => { state.printing = false; });
  function animateRace() {
    if (!state.printing && state.round) drawRace();
    window.requestAnimationFrame(animateRace);
  }
  window.requestAnimationFrame(animateRace);
  boot();
})();
