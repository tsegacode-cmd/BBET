(() => {
  'use strict';

  const API = '/api/cashier/virtual-football/round';
  const query = new URLSearchParams(location.search);
  const DISPLAY_LEAGUE_KEY = 'cashierVirtualFootballDisplayLeague';
  function readDisplayLeague() {
    try {
      return localStorage.getItem(DISPLAY_LEAGUE_KEY) || '';
    } catch (error) {
      console.warn('Could not restore the Virtual Football display league:', error);
      return '';
    }
  }
  function saveDisplayLeague(code) {
    try {
      localStorage.setItem(DISPLAY_LEAGUE_KEY, code);
    } catch (error) {
      console.warn('Could not save the Virtual Football display league:', error);
    }
  }
  let leagueCode = readDisplayLeague() || query.get('league') || '';
  let serverOffset = 0;
  let currentRound = null;
  let activeMatchId = '';
  let marketsRenderKey = '';
  let simulatorMatchKey = '';
  let simulatorListKey = '';
  let simulatorActivityKey = '';
  let simulatorSeenEvents = new Set();
  let marketCarouselTimer = null;
  const fullscreenButton = document.getElementById('cashier-vf-display-fullscreen');

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch (error) {
      console.info('Virtual Football fullscreen requires a browser-approved user action:', error);
    }
  }

  fullscreenButton.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', () => {
    fullscreenButton.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  });

  if (query.has('fullscreen')) {
    window.requestAnimationFrame(() => {
      toggleFullscreen();
    });
  }

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text != null) result.textContent = text;
    return result;
  }

  async function loadRound() {
    const response = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data || !data.success) {
      throw new Error(data && data.message ? data.message : `Could not load live display (${response.status}).`);
    }
    serverOffset = data.serverNow - Date.now();
    currentRound = data;
    if (!data.matches.some(match => match.leagueCode === leagueCode)) {
      leagueCode = data.matches[0] && data.matches[0].leagueCode;
    }
    render();
  }

  function render() {
    if (!currentRound) return;
    const matches = currentRound.matches.filter(match => match.leagueCode === leagueCode);
    if (!matches.length) return;
    const serverNow = Date.now() + serverOffset;
    const matchDuration = 30000;
    const roundElapsed = Math.max(0, serverNow - currentRound.startedAt);
    const bettingDuration = currentRound.betClosesAt - currentRound.startedAt;
    const carouselIndex = currentRound.phase === 'bet'
      ? Math.min(matches.length - 1, Math.floor(roundElapsed / bettingDuration * matches.length))
      : currentRound.phase === 'live'
        ? Math.floor((roundElapsed - bettingDuration) / matchDuration) % matches.length
        : 0;
    const featured = matches[carouselIndex];
    activeMatchId = featured.id;
    const remaining = Math.max(0, Math.ceil((currentRound.betClosesAt - (Date.now() + serverOffset)) / 1000));
    const phaseRemaining = Math.max(0, Math.ceil((currentRound.phaseEndsAt - serverNow) / 1000));
    const clockSeconds = currentRound.phase === 'bet' ? remaining : phaseRemaining;
    const timer = `${String(Math.floor(clockSeconds / 60)).padStart(2, '0')}:${String(clockSeconds % 60).padStart(2, '0')}`;
    document.getElementById('cashier-vf-display-title').textContent =
      `VIRTUAL FOOTBALL · ${featured.leagueName} · ALL MATCH ODDS`;
    document.getElementById('cashier-vf-display-status').textContent =
      currentRound.phase === 'bet'
        ? `ROUND ${window.formatCashierRoundId(currentRound.round)} · BETTING OPEN`
        : currentRound.phase === 'live'
          ? `ROUND ${window.formatCashierRoundId(currentRound.round)} · LIVE · ${phaseRemaining}s`
          : `ROUND ${window.formatCashierRoundId(currentRound.round)} · RESULTS · NEXT ROUND IN ${phaseRemaining}s`;
    document.getElementById('cashier-vf-display-clock').textContent = timer;

    const leagueNav = document.getElementById('cashier-vf-display-leagues');
    const leagues = [];
    const seen = new Set();
    currentRound.matches.forEach(match => {
      if (!seen.has(match.leagueCode)) {
        leagues.push({ code: match.leagueCode, name: match.leagueName });
        seen.add(match.leagueCode);
      }
    });
    const leagueButtons = document.createDocumentFragment();
    leagues.forEach(league => {
      const button = node('button', league.code === leagueCode ? 'active' : '', league.name);
      button.type = 'button';
      button.addEventListener('click', () => {
        leagueCode = league.code;
        saveDisplayLeague(leagueCode);
        render();
      });
      leagueButtons.appendChild(button);
    });
    leagueNav.replaceChildren(leagueButtons);

    renderSimulator(featured, matches, currentRound.phase, remaining, phaseRemaining);

    const correctScoreKey = matches.map(match => match.odds.correctScore
      ? match.odds.correctScore.map(option => option.odds).join(',')
      : '').join('|');
    const marketRenderKey = `${currentRound.round}:${leagueCode}:${currentRound.phase}:${correctScoreKey}`;
    if (marketsRenderKey !== marketRenderKey) {
      renderAllMatchMarkets(matches, currentRound.phase);
      marketsRenderKey = marketRenderKey;
    }
    document.querySelectorAll('.cashier-vf-market-fixture').forEach((row, index) => {
      const match = matches[index];
      row.classList.toggle('is-active', match.id === activeMatchId);
      const score = currentRound.phase === 'live' && match.live
        ? `${match.live.homeGoals} : ${match.live.awayGoals}`
        : match.homeGoals == null ? 'VS' : `${match.homeGoals} : ${match.awayGoals}`;
      row.querySelector('.cashier-vf-display-fixture-score').textContent = score;
    });
  }

  function renderSimulator(featured, matches, phase, remaining, phaseRemaining) {
    const simulator = document.getElementById('cashier-vf-simulator');
    const live = phase === 'live' ? featured.live : null;
    const matchKey = `${currentRound.round}:${featured.id}:${phase}`;
    if (simulatorMatchKey !== matchKey) {
      simulatorMatchKey = matchKey;
      simulatorSeenEvents = new Set((live && live.events || []).map(event => event.id));
      document.getElementById('cashier-vf-simulator-overlay').replaceChildren();
    }

    const homeGoals = live ? live.homeGoals : phase === 'result' ? featured.homeGoals || 0 : 0;
    const awayGoals = live ? live.awayGoals : phase === 'result' ? featured.awayGoals || 0 : 0;
    const awayAttacking = phase === 'live' && Math.floor((Date.now() + serverOffset) / 4500) % 2 === 1;
    document.getElementById('cashier-vf-simulator-match').textContent =
      `${featured.home.name} vs ${featured.away.name}`;
    document.getElementById('cashier-vf-simulator-home').textContent = featured.home.name;
    document.getElementById('cashier-vf-simulator-away').textContent = featured.away.name;
    const homeTeam = document.getElementById('cashier-vf-simulator-home').parentElement;
    const awayTeam = document.getElementById('cashier-vf-simulator-away').parentElement;
    homeTeam.classList.toggle('is-attacking', phase === 'live' && !awayAttacking);
    homeTeam.classList.toggle('is-defending', phase === 'live' && awayAttacking);
    awayTeam.classList.toggle('is-attacking', phase === 'live' && awayAttacking);
    awayTeam.classList.toggle('is-defending', phase === 'live' && !awayAttacking);
    homeTeam.setAttribute('aria-label', `${featured.home.name}${phase === 'live' && !awayAttacking ? ', attacking' : ''}`);
    awayTeam.setAttribute('aria-label', `${featured.away.name}${phase === 'live' && awayAttacking ? ', attacking' : ''}`);
    document.getElementById('cashier-vf-simulator-score').textContent = `${homeGoals} : ${awayGoals}`;
    document.getElementById('cashier-vf-simulator-time').textContent =
      phase === 'live' ? `${live ? live.half : 'FIRST HALF'} · ${live ? live.halfMinute : 1}' / 15`
        : phase === 'result' ? `FULL TIME · NEXT ROUND IN ${phaseRemaining}s`
          : `KICKOFF IN ${remaining}s`;
    simulator.classList.toggle('is-playing', phase === 'live');
    simulator.classList.toggle('is-away-attack', awayAttacking);
    simulator.classList.toggle('is-results', phase === 'result');

    const homeCards = document.getElementById('cashier-vf-simulator-home-cards');
    const awayCards = document.getElementById('cashier-vf-simulator-away-cards');
    renderCardCount(homeCards, live ? live.homeYellowCards : 0, live ? live.homeRedCards : 0);
    renderCardCount(awayCards, live ? live.awayYellowCards : 0, live ? live.awayRedCards : 0);

    const events = live ? live.events || [] : [];
    const eventKey = events.map(event => event.id).join('|');
    if (simulatorActivityKey !== `${featured.id}:${eventKey}`) {
      simulatorActivityKey = `${featured.id}:${eventKey}`;
      const activity = document.getElementById('cashier-vf-simulator-activity');
      const items = events.slice(-8).reverse().map(event => {
        const typeClass = event.type === 'goal' ? 'is-goal'
          : event.type === 'yellow_card' || event.type === 'red_card' ? 'is-card'
            : event.type === 'penalty' ? 'is-penalty' : '';
        const sideClass = event.side === 'away' ? 'is-away' : 'is-home';
        const activityClass = event.type === 'attack' ? 'is-attack' : '';
        return node('span', `cashier-vf-display-activity-item ${sideClass} ${typeClass} ${activityClass}`,
          `${event.minute}' · ${event.label}`);
      });
      activity.replaceChildren(...items);
    }

    if (live) {
      events.forEach(event => {
        if (simulatorSeenEvents.has(event.id)) return;
        simulatorSeenEvents.add(event.id);
        showPitchEvent(event);
        if (event.type === 'yellow_card' || event.type === 'red_card') {
          simulator.classList.remove('card-flash');
          void simulator.offsetWidth;
          simulator.classList.add('card-flash');
          window.setTimeout(() => simulator.classList.remove('card-flash'), 1100);
        }
        if (event.type === 'goal') {
          simulator.classList.remove('goal-flash');
          void simulator.offsetWidth;
          simulator.classList.add('goal-flash');
          const score = document.getElementById('cashier-vf-simulator-score');
          score.classList.remove('score-goal-pop');
          void score.offsetWidth;
          score.classList.add('score-goal-pop');
          window.setTimeout(() => {
            simulator.classList.remove('goal-flash');
            score.classList.remove('score-goal-pop');
          }, 2600);
        }
      });
    }

    const listKey = `${currentRound.round}:${phase}:${featured.id}:` + matches.map(match => {
      const score = phase === 'live' && match.live
        ? `${match.live.homeGoals}-${match.live.awayGoals}-${match.live.minute}`
        : phase === 'result' ? `${match.homeGoals}-${match.awayGoals}` : '';
      return `${match.id}:${score}`;
    }).join('|');
    if (simulatorListKey !== listKey) {
      simulatorListKey = listKey;
      const list = document.getElementById('cashier-vf-simulator-matches');
      const rows = matches.map((match, index) => {
        const matchLive = phase === 'live' ? match.live : null;
        const score = matchLive
          ? `${matchLive.homeGoals} : ${matchLive.awayGoals}`
          : phase === 'result' ? `${match.homeGoals || 0} : ${match.awayGoals || 0}` : 'VS';
        const isCurrentMatch = match.id === featured.id;
        const row = node('article', `cashier-vf-display-match${isCurrentMatch ? ' is-current' : ''}${matchLive ? ' is-playing' : ''}${isCurrentMatch && matchLive ? awayAttacking ? ' is-attacking-away' : ' is-attacking-home' : ''}`);
        row.append(
          node('span', 'cashier-vf-display-match-number', `MATCH ${index + 1}`),
          node('span', 'cashier-vf-display-match-home', match.home.name),
          node('b', '', score),
          node('span', 'cashier-vf-display-match-away', match.away.name)
        );
        if (matchLive) {
          const activities = matchLive.events.slice(-3).map(event => `${event.minute}' ${event.label}`).join(' · ');
          row.appendChild(node('small', 'cashier-vf-display-row-details',
            activities || `${matchLive.half} · ${matchLive.halfMinute}' / 15`));
        }
        return row;
      });
      list.replaceChildren(...rows);
    }
  }

  function renderCardCount(container, yellowCards, redCards) {
    const cards = [
      ...Array.from({ length: yellowCards }, () => node('i', 'cashier-vf-card yellow')),
      ...Array.from({ length: redCards }, () => node('i', 'cashier-vf-card red'))
    ];
    container.replaceChildren(...cards);
    container.setAttribute('aria-label', `${yellowCards} yellow cards, ${redCards} red cards`);
  }

  function showPitchEvent(event) {
    const overlay = document.getElementById('cashier-vf-simulator-overlay');
    const eventNode = node('span', `cashier-vf-display-pitch-event is-${event.type}`, `${event.minute}' · ${event.label}`);
    eventNode.style.top = `${22 + (event.minute % 5) * 13}%`;
    eventNode.classList.toggle('is-away', event.side === 'away');
    overlay.appendChild(eventNode);
    while (overlay.children.length > 4) overlay.removeChild(overlay.firstChild);
    window.setTimeout(() => eventNode.remove(), 2800);
  }

  function renderAllMatchMarkets(matches, phase) {
    const oddsContainer = document.getElementById('cashier-vf-display-odds');
    const table = node('div', 'cashier-vf-market-table');
    table.setAttribute('role', 'table');
    table.setAttribute('aria-label', 'All matches and market odds');

    const columns = [
      ['MATCH', 'match'],
      ['HOME', 'home'],
      ['DRAW', 'draw'],
      ['AWAY', 'away'],
      ['DOUBLE', 'chance'],
      ['TOTAL GOALS', 'goals'],
      ['BTTS', 'btts'],
      ['HOME GOALS', 'homeGoals'],
      ['AWAY GOALS', 'awayGoals'],
      ['CORRECT SCORE', 'correctScore']
    ];
    const header = node('div', 'cashier-vf-market-row cashier-vf-market-header');
    header.setAttribute('role', 'row');
    columns.forEach(([label, key]) => {
      const cell = node('div', `cashier-vf-market-cell market-column-${key}`, label);
      cell.setAttribute('role', 'columnheader');
      header.appendChild(cell);
    });
    table.appendChild(header);

    function optionByKey(options, key) {
      return options.find(option => option.key === key);
    }

    function addPrice(cell, option, shortLabel) {
      if (!option) return;
      const price = node('span', 'cashier-vf-market-price');
      price.title = option.label;
      price.setAttribute('aria-label', `${option.label}: ${Number(option.odds).toFixed(2)}`);
      if (shortLabel) price.appendChild(node('small', '', shortLabel));
      price.appendChild(node('b', '', Number(option.odds).toFixed(2)));
      cell.appendChild(price);
    }

    function addCarousel(cell, items, ariaLabel, goalLines = false, correctScores = false) {
      if (!items.length) return;
      const carousel = node('div', 'cashier-vf-market-carousel');
      carousel.setAttribute('aria-label', ariaLabel);
      carousel.dataset.activeSlide = '0';
      const track = node('div', 'cashier-vf-market-carousel-track');
      items.forEach(item => {
        const slide = node('div', `cashier-vf-market-carousel-slide${goalLines ? ' is-goal-line' : ''}${correctScores ? ' is-correct-score' : ''}`);
        slide.appendChild(node('small', 'cashier-vf-market-slide-label', item.label));
        item.options.forEach(entry => addPrice(slide, entry.option, entry.label));
        track.appendChild(slide);
      });
      carousel.appendChild(track);
      cell.appendChild(carousel);
    }

    function makeGoalLineItems(options, lines) {
      const items = [];
      lines.forEach(halfGoals => {
        const key = String(halfGoals * 10).padStart(2, '0');
        const over = optionByKey(options, `O${key}`);
        const under = optionByKey(options, `U${key}`);
        if (over || under) {
          items.push({
            label: `${halfGoals.toFixed(1)} GOALS`,
            options: [
              ...(over ? [{ option: over, label: 'O' }] : []),
              ...(under ? [{ option: under, label: 'U' }] : [])
            ]
          });
        }
      });
      return items;
    }

    function makeTotalGoalItems(options) {
      const items = [];
      for (let halfGoals = 1; halfGoals <= 15; halfGoals += 2) {
        const line = halfGoals / 2;
        const key = String(halfGoals * 5).padStart(2, '0');
        const over = optionByKey(options, `O${key}`);
        const under = optionByKey(options, `U${key}`);
        if (over || under) {
          items.push({
            label: `${line.toFixed(1)} GOALS`,
            options: [
              ...(over ? [{ option: over, label: 'O' }] : []),
              ...(under ? [{ option: under, label: 'U' }] : [])
            ]
          });
        }
      }
      return items;
    }

    function makeCorrectScoreSlides(options) {
      const slides = [];
      for (let start = 0; start < options.length; start += 6) {
        const selections = options.slice(start, start + 6);
        slides.push({
          label: `SCORES ${start + 1}–${start + selections.length} / ${options.length}`,
          options: selections.map(option => ({ option, label: option.key }))
        });
      }
      return slides;
    }

    function addOptions(cell, options, labelFormatter) {
      const list = node('div', 'cashier-vf-market-options');
      options.forEach(option => addPrice(list, option, labelFormatter(option)));
      cell.appendChild(list);
    }

    matches.forEach((match, index) => {
      const row = node('div', `cashier-vf-market-row cashier-vf-market-fixture${match.id === activeMatchId ? ' is-active' : ''}`);
      row.setAttribute('role', 'row');
      const score = phase === 'live' && match.live
        ? `${match.live.homeGoals} : ${match.live.awayGoals}`
        : match.homeGoals == null ? 'VS' : `${match.homeGoals} : ${match.awayGoals}`;
      const fixtureCell = node('div', 'cashier-vf-market-cell market-column-match');
      fixtureCell.setAttribute('role', 'cell');
      fixtureCell.append(
        node('small', 'cashier-vf-display-match-number', `MATCH ${index + 1}`),
        node('strong', 'cashier-vf-market-fixture-names', `${match.home.name} vs ${match.away.name}`),
        node('b', 'cashier-vf-display-fixture-score', score)
      );
      row.appendChild(fixtureCell);

      const winnerOptions = match.odds.winner || [];
      [
        ['home', '1'],
        ['draw', 'X'],
        ['away', '2']
      ].forEach(([column, key]) => {
        const cell = node('div', `cashier-vf-market-cell market-column-${column}`);
        cell.setAttribute('role', 'cell');
        addPrice(cell, optionByKey(winnerOptions, key));
        row.appendChild(cell);
      });

      const marketDefinitions = [
        ['chance', 'chance'],
        ['goals', 'goals'],
        ['btts', 'btts'],
        ['homeGoals', 'homeGoals'],
        ['awayGoals', 'awayGoals'],
        ['correctScore', 'correctScore']
      ];
      marketDefinitions.forEach(([marketKey, column]) => {
        const cell = node('div', `cashier-vf-market-cell market-column-${column}`);
        cell.setAttribute('role', 'cell');
        const options = match.odds[marketKey] || [];
        if (marketKey === 'chance') {
          addCarousel(cell, options.map(option => ({
            label: option.key,
            options: [{ option, label: '' }]
          })), 'Double chance selections');
        } else if (marketKey === 'goals') {
          addCarousel(cell, makeTotalGoalItems(options), 'Total goals over and under lines', true);
        } else if (marketKey === 'homeGoals' || marketKey === 'awayGoals') {
          addCarousel(cell, makeGoalLineItems(options, [0.5, 1.5, 2.5]), `${marketKey === 'homeGoals' ? 'Home' : 'Away'} team goal over and under lines`, true);
        } else if (marketKey === 'correctScore') {
          addCarousel(cell, makeCorrectScoreSlides(options), 'Correct score odds', false, true);
        } else {
          addOptions(cell, options, option => option.key);
        }
        row.appendChild(cell);
      });
      table.appendChild(row);
    });

    document.getElementById('cashier-vf-display-odds-title').textContent =
      `ALL ${matches.length} MATCHES · ${phase === 'bet' ? 'STARTING ODDS' : phase === 'live' ? 'LIVE SCORES · ODDS' : 'FINAL SCORES · ODDS'}`;
    oddsContainer.replaceChildren(table);
    if (!marketCarouselTimer) {
      marketCarouselTimer = window.setInterval(() => {
        oddsContainer.querySelectorAll('.cashier-vf-market-carousel').forEach(carousel => {
          const slides = carousel.querySelector('.cashier-vf-market-carousel-track').children;
          if (slides.length < 2) return;
          const activeSlide = Number(carousel.dataset.activeSlide || 0);
          carousel.dataset.activeSlide = String((activeSlide + 1) % slides.length);
        });
      }, 2600);
    }
  }

  loadRound().catch(error => {
    document.getElementById('cashier-vf-display-status').textContent = error.message;
    console.error('Virtual Football display error:', error);
  });
  window.addEventListener('storage', event => {
    if (event.key !== DISPLAY_LEAGUE_KEY || !event.newValue || !currentRound) return;
    if (currentRound.matches.some(match => match.leagueCode === event.newValue)) {
      leagueCode = event.newValue;
      render();
    }
  });
  window.setInterval(() => {
    if (currentRound) render();
  }, 250);
  window.setInterval(() => {
    loadRound().catch(error => {
      document.getElementById('cashier-vf-display-status').textContent = error.message;
      console.error('Virtual Football display refresh error:', error);
    });
  }, 1500);
})();
