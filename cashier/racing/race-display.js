(() => {
  'use strict';

  const game = document.body.dataset.raceGame;
  const canvas = document.getElementById('race-display-canvas');
  const status = document.getElementById('race-display-status');
  const clock = document.getElementById('race-display-clock');
  const result = document.getElementById('race-display-result');
  const runnersList = document.getElementById('race-display-runners');
  let round = null;
  let serverOffset = 0;
  let errorMessage = '';
  let renderedEntriesRound = '';

  async function loadRound() {
    try {
      const response = await fetch(`/api/cashier/racing/${game}/round`, {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      const data = await response.json();
      if (!response.ok || data.success !== true) {
        throw new Error(data.message || `Could not load race (${response.status}).`);
      }
      round = data;
      serverOffset = data.now - Date.now();
      errorMessage = '';
      renderStatus();
    } catch (error) {
      errorMessage = error.message;
      status.textContent = `DISPLAY CONNECTION ERROR · ${errorMessage}`;
    }
  }

  function renderStatus() {
    if (!round) return;
    const remaining = Math.max(0, Math.ceil((round.phaseEndsAt - Date.now() - serverOffset) / 1000));
    clock.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    status.textContent = round.phase === 'betting'
      ? `RACE ${window.formatCashierRoundId(round.round)} · BETTING OPEN`
      : round.phase === 'racing'
        ? `RACE ${window.formatCashierRoundId(round.round)} · LIVE RACE`
        : `RACE ${window.formatCashierRoundId(round.round)} · OFFICIAL RESULT · NEXT START IN ${remaining}s`;
    document.getElementById('race-display-title').textContent = round.gameLabel.toUpperCase();
    const winner = round.racers.find(runner => runner.key === round.winner);
    result.hidden = round.phase !== 'result' || !winner;
    if (winner) {
      result.querySelector('strong').textContent = `${winner.name.toUpperCase()} WINS`;
      result.querySelector('small').textContent = `Official race result · ${Number(winner.odds).toFixed(2)}×`;
    }
    document.getElementById('race-display-round-caption').textContent =
      `ROUND ${window.formatCashierRoundId(round.round)} · ${round.phase.toUpperCase()}`;
    renderRunners();
  }

  function renderRunners() {
    const roundKey = `${round.game}:${round.round}`;
    if (roundKey === renderedEntriesRound) return;
    const fragment = document.createDocumentFragment();
    round.racers.forEach(runner => {
      const item = document.createElement('div');
      item.className = 'race-display-runner';
      const lane = document.createElement('span');
      lane.textContent = `LANE ${runner.lane}`;
      const name = document.createElement('strong');
      name.textContent = runner.name;
      const odds = document.createElement('b');
      odds.textContent = `${Number(runner.odds).toFixed(2)}×`;
      item.append(lane, name, odds);
      fragment.append(item);
    });
    runnersList.replaceChildren(fragment);
    renderedEntriesRound = roundKey;
  }

  function resize() {
    RaceCanvas.resize(canvas);
    draw();
  }

  function draw() {
    if (round) RaceCanvas.draw(canvas, game, round, serverOffset);
  }

  document.getElementById('race-display-fullscreen').addEventListener('click', () => {
    const task = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    if (task && typeof task.catch === 'function') {
      task.catch(error => { status.textContent = `FULLSCREEN ERROR · ${error.message}`; });
    }
  });
  document.addEventListener('fullscreenchange', () => {
    document.getElementById('race-display-fullscreen').textContent =
      document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
    resize();
  });
  window.addEventListener('resize', resize);
  if (new URLSearchParams(location.search).has('fullscreen')) {
    window.addEventListener('load', () => {
      document.documentElement.requestFullscreen().catch(() => {});
    }, { once: true });
  }
  resize();
  loadRound();
  window.setInterval(renderStatus, 250);
  function animateRace() {
    draw();
    window.requestAnimationFrame(animateRace);
  }
  window.requestAnimationFrame(animateRace);
  window.setInterval(loadRound, 1000);
})();
