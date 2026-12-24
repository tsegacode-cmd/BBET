(function () {
  'use strict';
  const API = '/api/cashier/spinwin-vr/display/latest';
  const SPIN_DURATION_MS = 8000;
  const RESULT_HOLD_MS = 8000;
  const FAST_SPIN_DURATION_MS = 3000;
  const FAST_SPIN_PROGRESS = 6 / 11;
  const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const COLOR_BLOCKS = [
    { color: '#38bdf8', pockets: [1, 2, 3, 4, 5, 6] },
    { color: '#f472b6', pockets: [7, 8, 9, 10, 11, 12] },
    { color: '#a78bfa', pockets: [13, 14, 15, 16, 17, 18] },
    { color: '#fbbf24', pockets: [19, 20, 21, 22, 23, 24] },
    { color: '#fb923c', pockets: [25, 26, 27, 28, 29, 30] },
    { color: '#fb7185', pockets: [31, 32, 33, 34, 35, 36] }
  ];
  const ORDER = [0, ...COLOR_BLOCKS.flatMap(block => block.pockets)];
  const BLOCK_POCKET_COLORS = new Map(
    COLOR_BLOCKS.flatMap(block => block.pockets.map(number => [number, block.color]))
  );
  const CLASSIC_POCKET_COLORS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const canvas = document.getElementById('display-wheel');
  const ctx = canvas.getContext('2d');
  const fullscreenButton = document.getElementById('display-fullscreen');
  let angle = 0;
  let currentRoundId = null;
  let currentCompletedRoundId = null;
  let hasInitializedRound = false;
  let spinningRoundId = null;
  let roundStatus = 'open';
  let roundStartsAt = 0;
  let roundDeadline = 0;
  let polling = false;
  let winnersSlideTimer = null;
  let winnersSlidePaused = false;
  const winnersHost = document.getElementById('display-winners');

  function stopWinnersSlider() {
    if (winnersSlideTimer !== null) {
      window.clearInterval(winnersSlideTimer);
      winnersSlideTimer = null;
    }
    winnersHost.scrollTop = 0;
    winnersHost.classList.remove('is-sliding');
  }

  function startWinnersSlider(winnerCount) {
    stopWinnersSlider();
    if (winnerCount <= 1) return;
    winnersHost.classList.add('is-sliding');
    winnersSlideTimer = window.setInterval(() => {
      if (winnersSlidePaused) return;
      const row = winnersHost.querySelector('.display-winner');
      if (!row) return;
      const rowStep = row.getBoundingClientRect().height + 6;
      const maxScroll = winnersHost.scrollHeight - winnersHost.clientHeight;
      if (winnersHost.scrollTop >= maxScroll - 2) {
        winnersHost.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        winnersHost.scrollTo({ top: Math.min(winnersHost.scrollTop + rowStep, maxScroll), behavior: 'smooth' });
      }
    }, 3500);
  }

  winnersHost.addEventListener('mouseenter', () => { winnersSlidePaused = true; });
  winnersHost.addEventListener('mouseleave', () => { winnersSlidePaused = false; });
  winnersHost.addEventListener('focusin', () => { winnersSlidePaused = true; });
  winnersHost.addEventListener('focusout', event => {
    if (!winnersHost.contains(event.relatedTarget)) winnersSlidePaused = false;
  });

  function color(number) {
    return number === 0 ? '#158b5b' :
      (CLASSIC_POCKET_COLORS.has(number) ? '#c93646' : '#202630');
  }

  function segmentBorderColor(number) {
    return BLOCK_POCKET_COLORS.get(number) || '#c5d0ca';
  }

  function numberTextColor(number) {
    return '#fff';
  }

  function draw() {
    const center = canvas.width / 2;
    const outerRadius = center - 22;
    const innerRadius = center * .285;
    const slice = Math.PI * 2 / ORDER.length;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(center, center);
    ctx.rotate(angle);
    const rim = ctx.createRadialGradient(0, -outerRadius * .72, 10, 0, 0, outerRadius + 18);
    rim.addColorStop(0, '#d7e5df');
    rim.addColorStop(.12, '#5c7270');
    rim.addColorStop(.19, '#18282c');
    rim.addColorStop(.84, '#0b151a');
    rim.addColorStop(.94, '#879993');
    rim.addColorStop(1, '#17282c');
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius + 18, 0, Math.PI * 2);
    ctx.fillStyle = rim;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius + 8, 0, Math.PI * 2);
    ctx.strokeStyle = '#f2ce75';
    ctx.lineWidth = 3;
    ctx.stroke();
    ORDER.forEach((number, index) => {
      const start = -Math.PI / 2 + index * slice;
      const end = start + slice;
      const mid = start + slice / 2;
      const blockColor = BLOCK_POCKET_COLORS.get(number);
      ctx.beginPath();
      ctx.arc(0, 0, outerRadius, start, end);
      ctx.lineTo(Math.cos(end) * innerRadius, Math.sin(end) * innerRadius);
      ctx.arc(0, 0, innerRadius, end, start, true);
      ctx.closePath();
      ctx.fillStyle = color(number);
      ctx.fill();
      ctx.strokeStyle = segmentBorderColor(number);
      ctx.lineWidth = blockColor ? 4 : 2;
      ctx.stroke();
      ctx.save();
      const numberRadius = innerRadius + (outerRadius - innerRadius) * (blockColor ? .36 : .63);
      ctx.translate(Math.cos(mid) * numberRadius, Math.sin(mid) * numberRadius);
      ctx.rotate(mid + Math.PI / 2);
      ctx.fillStyle = numberTextColor(number);
      ctx.font = '900 17px "Segoe UI", Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#0009';
      ctx.shadowBlur = 3;
      ctx.fillText(String(number), 0, 0);
      ctx.restore();
      if (blockColor) {
        ctx.beginPath();
        ctx.arc(0, 0, outerRadius - 16, start + .025, end - .025);
        ctx.strokeStyle = blockColor;
        ctx.lineWidth = 9;
        ctx.shadowColor = blockColor;
        ctx.shadowBlur = 7;
        ctx.stroke();
        ctx.save();
        const labelRadius = innerRadius + (outerRadius - innerRadius) * .76;
        ctx.translate(Math.cos(mid) * labelRadius, Math.sin(mid) * labelRadius);
        ctx.rotate(mid + Math.PI / 2);
        ctx.fillStyle = '#fff';
        ctx.font = '900 12px "Segoe UI", Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = '#000';
        ctx.shadowBlur = 4;
        ctx.fillText('6×', 0, 0);
        ctx.restore();
        ctx.shadowBlur = 0;
      }
    });

    ctx.beginPath();
    ctx.arc(0, 0, outerRadius - 3, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff8';
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let index = 0; index < 37; index += 1) {
      const markerAngle = -Math.PI / 2 + index * slice;
      const markerRadius = outerRadius + 1;
      ctx.beginPath();
      ctx.arc(Math.cos(markerAngle) * markerRadius, Math.sin(markerAngle) * markerRadius, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = index % 3 === 0 ? '#fff1b1' : '#a9bab5';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(0, 0, innerRadius + 3, 0, Math.PI * 2);
    ctx.fillStyle = '#111d21';
    ctx.fill();
    ctx.strokeStyle = '#e8c66c';
    ctx.lineWidth = 5;
    ctx.stroke();
    const hub = ctx.createRadialGradient(-innerRadius * .35, -innerRadius * .5, 2, 0, 0, innerRadius * .88);
    hub.addColorStop(0, '#526b70');
    hub.addColorStop(.42, '#1b353b');
    hub.addColorStop(1, '#091418');
    ctx.beginPath();
    ctx.arc(0, 0, innerRadius * .82, 0, Math.PI * 2);
    ctx.fillStyle = hub;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#85d8bc';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, innerRadius * .66, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff30';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#eaf8f1';
    ctx.font = '900 23px "Segoe UI", Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SPIN', 0, -10);
    ctx.fillStyle = '#73e0b7';
    ctx.font = '900 17px "Segoe UI", Arial';
    ctx.fillText('WIN', 0, 17);
    ctx.restore();
  }

  function spinTo(number) {
    const index = ORDER.indexOf(Number(number));
    if (index < 0) return Promise.resolve();
    const turn = Math.PI * 2;
    const desired = ((-((index + .5) * turn / ORDER.length) % turn) + turn) % turn;
    const current = ((angle % turn) + turn) % turn;
    const start = angle;
    const destination = start + 5 * turn + ((desired - current + turn) % turn);
    const began = performance.now();
    return new Promise(resolve => {
      function frame(now) {
        const elapsed = Math.min(SPIN_DURATION_MS, Math.max(0, now - began));
        const progress = spinProgress(elapsed);
        angle = start + (destination - start) * progress;
        draw();
        if (elapsed < SPIN_DURATION_MS) requestAnimationFrame(frame);
        else {
          angle = destination;
          draw();
          resolve();
        }
      }
      requestAnimationFrame(frame);
    });
  }

  function spinProgress(elapsed) {
    if (elapsed <= FAST_SPIN_DURATION_MS) {
      return FAST_SPIN_PROGRESS * elapsed / FAST_SPIN_DURATION_MS;
    }
    const slowProgress = (elapsed - FAST_SPIN_DURATION_MS) /
      (SPIN_DURATION_MS - FAST_SPIN_DURATION_MS);
    return FAST_SPIN_PROGRESS + (1 - FAST_SPIN_PROGRESS) * (1 - Math.pow(1 - slowProgress, 2));
  }

  function updateFullscreenButton() {
    const active = document.fullscreenElement === document.documentElement;
    fullscreenButton.textContent = active ? 'Exit fullscreen' : 'Enter fullscreen';
    fullscreenButton.setAttribute('aria-pressed', String(active));
  }

  fullscreenButton.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch (error) {
      console.error('Could not change Spin Win display fullscreen mode:', error);
      document.getElementById('display-status').textContent =
        'Fullscreen is unavailable in this browser. Use its fullscreen control instead.';
    }
  });
  document.addEventListener('fullscreenchange', updateFullscreenButton);
  updateFullscreenButton();

  function render(ticket) {
    const result = document.getElementById('display-result');
    result.classList.add('is-revealed');
    const ball = result.querySelector('.result-orb strong');
    const winningNumber = Number(ticket.winningNumber);
    result.querySelector('.result-orb').style.setProperty(
      '--winner-glow',
      BLOCK_POCKET_COLORS.get(winningNumber) || (winningNumber === 0 ? '#34d399' : '#f5c55c')
    );
    ball.className = '';
    ball.style.backgroundColor = color(winningNumber);
    ball.style.color = numberTextColor(winningNumber);
    ball.textContent = String(winningNumber);
    const title = result.querySelector('.result-copy > strong');
    title.textContent = ticket.outcome === 'won'
      ? `${ticket.customerName || ticket.ticketCode} won ${Number(ticket.payout).toFixed(2)} ETB`
      : `No winning selection · ${Number(ticket.stake).toFixed(2)} ETB staked`;
    const bets = document.getElementById('display-bets');
    bets.replaceChildren();
    ticket.bets.forEach(bet => {
      const item = document.createElement('span');
      item.textContent = `${bet.label} · ${Number(bet.stake).toFixed(2)} ETB`;
      if (bet.won) item.className = 'won';
      bets.append(item);
    });
    document.getElementById('display-status').textContent = `Ticket ${ticket.ticketCode} · ${ticket.status.toUpperCase()}`;
  }

  function renderRoundResult(number, roundId) {
    const displayRoundId = window.formatCashierRoundId(roundId);
    const result = document.getElementById('display-result');
    result.classList.add('is-revealed');
    const ball = result.querySelector('.result-orb strong');
    result.querySelector('.result-orb').style.setProperty(
      '--winner-glow',
      BLOCK_POCKET_COLORS.get(number) || (number === 0 ? '#34d399' : '#f5c55c')
    );
    ball.className = '';
    ball.style.backgroundColor = color(number);
    ball.style.color = numberTextColor(number);
    ball.textContent = String(number);
    result.querySelector('.result-copy > strong').textContent = `Round ${displayRoundId} · winning number`;
    document.getElementById('display-bets').replaceChildren();
    document.getElementById('display-status').textContent = `Round ${displayRoundId} complete`;
  }

  function renderPaytable(paytable) {
    if (!paytable) return;
    const colors = document.getElementById('display-color-paytable');
    colors.replaceChildren();
    paytable.colors.forEach(block => {
      const chip = document.createElement('div');
      chip.className = 'display-color-chip';
      chip.style.setProperty('--chip', block.color);
      const label = document.createElement('strong');
      label.textContent = block.label;
      const multiplier = document.createElement('small');
      multiplier.textContent = `${block.returnMultiplier}×`;
      chip.append(label, multiplier);
      colors.append(chip);
    });

    const odds = document.getElementById('display-odds-table');
    odds.replaceChildren();
    paytable.bets.forEach(bet => {
      const item = document.createElement('div');
      item.className = 'display-odds-item';
      const label = document.createElement('span');
      label.textContent = bet.label;
      const multiplier = document.createElement('strong');
      multiplier.textContent = `${bet.returnMultiplier}×`;
      item.append(label, multiplier);
      odds.append(item);
    });
  }

  function renderHistory(results) {
    const host = document.getElementById('display-history');
    host.replaceChildren();
    if (!results || !results.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Completed results will appear here.';
      host.append(empty);
      return;
    }
    results.slice(0, 5).forEach(item => {
      const row = document.createElement('div');
      row.className = 'history-result';
      if (Number(item.totalPayout) > 0) row.classList.add('is-winning-round');
      const number = document.createElement('strong');
      number.textContent = String(item.winningNumber);
      number.style.backgroundColor = color(Number(item.winningNumber));
      number.style.color = numberTextColor(Number(item.winningNumber));
      const round = document.createElement('small');
      round.textContent = `ROUND ${window.formatCashierRoundId(item.roundId)}`;
      const tickets = document.createElement('span');
      tickets.textContent = `${item.ticketCount} ticket${item.ticketCount === 1 ? '' : 's'}`;
      row.append(number, round, tickets);
      host.append(row);
    });
  }

  function updateRound(round) {
    if (!round) return;
    currentRoundId = Number(round.id);
    const displayRoundId = window.formatCashierRoundId(currentRoundId);
    roundStatus = round.status;
    roundStartsAt = Date.parse(round.startsAt) || 0;
    roundDeadline = Date.now() + Math.max(0, Number(round.remainingMs) || 0);
    document.getElementById('display-round-label').textContent = roundStatus === 'spinning'
      ? `ROUND ${displayRoundId} · STARTING`
      : `ROUND ${displayRoundId} · BETS OPEN`;
    document.getElementById('display-round-proof').textContent = round.serverSeedHash || 'Commitment pending';
    renderRoundClock();
  }

  function renderRoundClock() {
    if (roundStatus === 'spinning' && roundStartsAt <= Date.now()) {
      roundStatus = 'open';
      document.getElementById('display-round-label').textContent =
        `ROUND ${window.formatCashierRoundId(currentRoundId)} · BETS OPEN`;
    }
    const remaining = Math.max(0, roundDeadline - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    const countdown = document.getElementById('display-round-countdown');
    countdown.classList.toggle('is-live', spinningRoundId != null);
    countdown.textContent = spinningRoundId != null
      ? 'LIVE'
      : roundStatus === 'spinning' ? '00:00'
      : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    document.getElementById('display-round-status').textContent = spinningRoundId != null
      ? `SPINNING · ROUND ${window.formatCashierRoundId(spinningRoundId)}`
      : roundStatus === 'spinning' ? 'NEW ROUND STARTING'
      : remaining > 0 ? 'BETTING OPEN' : 'BETTING CLOSED · SPINNING';
  }

  function renderWinners(tickets, roundId) {
    const host = winnersHost;
    host.replaceChildren();
    const winners = (tickets || []).filter(ticket => ticket.outcome === 'won');
    const panel = document.querySelector('.winners-panel');
    panel.classList.toggle('has-winners', winners.length > 0);
    document.getElementById('display-winner-count').textContent =
      `${winners.length} WINNER${winners.length === 1 ? '' : 'S'}${winners.length > 1 ? ' · SLIDING' : ''}`;
    if (!winners.length) {
      const empty = document.createElement('p');
      empty.textContent = `No winning tickets in round ${window.formatCashierRoundId(roundId)}.`;
      host.append(empty);
      stopWinnersSlider();
      return;
    }
    winners.forEach(ticket => {
      const row = document.createElement('div');
      row.className = 'display-winner';
      const customer = document.createElement('span');
      customer.textContent = `${ticket.customerName || 'Walk-in customer'} · ${ticket.ticketCode} · Number ${ticket.winningNumber}`;
      const prize = document.createElement('strong');
      prize.textContent = `WON ${Number(ticket.payout).toFixed(2)} ETB`;
      row.append(customer, prize);
      host.append(row);
    });
    startWinnersSlider(winners.length);
  }

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const response = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      if (response.status === 401) {
        window.location.assign('/cashier/');
        return;
      }
      if (!response.ok || data.success === false) throw new Error(data.message || 'Display data is unavailable.');
      updateRound(data.round);
      renderPaytable(data.paytable);
      const firstUpdate = !hasInitializedRound;
      hasInitializedRound = true;
      const completedRoundId = data.lastCompletedRoundId == null
        ? null
        : Number(data.lastCompletedRoundId);
      let historyUpdated = false;
      if (completedRoundId != null && completedRoundId !== currentCompletedRoundId) {
        const tickets = data.tickets || [];
        const latestTicket = tickets[tickets.length - 1] || data.ticket;
        const winningNumber = Number(data.lastCompletedRound && data.lastCompletedRound.winningNumber);
        if (Number.isInteger(winningNumber) && winningNumber >= 0 && winningNumber <= 36) {
          currentCompletedRoundId = completedRoundId;
          const shouldAnimate = !firstUpdate || roundStatus === 'spinning';
          if (shouldAnimate) {
            spinningRoundId = completedRoundId;
            const result = document.getElementById('display-result');
            result.classList.remove('is-revealed');
            result.classList.add('is-spinning');
            document.getElementById('display-bets').replaceChildren();
            document.getElementById('display-status').dataset.error = '';
            renderRoundClock();
            await spinTo(winningNumber);
            result.classList.remove('is-spinning');
          }
          renderWinners(tickets, completedRoundId);
          if (latestTicket) render(latestTicket);
          else renderRoundResult(winningNumber, completedRoundId);
          renderHistory(data.recentResults);
          historyUpdated = true;
          if (shouldAnimate) {
            await new Promise(resolve => window.setTimeout(resolve, RESULT_HOLD_MS));
            angle = 0;
            draw();
            spinningRoundId = null;
            renderRoundClock();
          }
        }
        const proof = document.getElementById('display-round-proof');
        if (data.lastCompletedRound) {
          proof.textContent = `${data.lastCompletedRound.serverSeedHash} · REVEALED ${data.lastCompletedRound.serverSeed}`;
        }
      }
      if (!historyUpdated) renderHistory(data.recentResults);
      document.getElementById('display-status').dataset.error = '';
    } catch (error) {
      spinningRoundId = null;
      document.getElementById('display-result').classList.remove('is-spinning');
      renderRoundClock();
      const status = document.getElementById('display-status');
      status.textContent = error.message;
      status.dataset.error = 'true';
    } finally {
      polling = false;
    }
  }

  draw();
  poll();
  window.setInterval(poll, 1000);
  window.setInterval(renderRoundClock, 250);
})();
