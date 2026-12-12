(() => {
  'use strict';

  const API = '/api/cashier/virtual-football';
  const gameHost = document.getElementById('cashier-virtual-football-game');
  const profile = document.getElementById('cashier-virtual-football-profile');
  const balance = document.getElementById('cashier-vf-balance');
  const ticketDialog = document.getElementById('cashier-vf-ticket-dialog');
  const ticketForm = document.getElementById('cashier-vf-ticket-form');
  const ticketCode = document.getElementById('cashier-vf-ticket-code');
  const ticketResult = document.getElementById('cashier-vf-ticket-result');
  const ticketSubmit = document.getElementById('cashier-vf-ticket-submit');
  const ticketPrint = document.getElementById('cashier-vf-ticket-print');
  const roundResultsChecker = document.getElementById('cashier-vf-round-results-checker');
  const roundNumberInput = document.getElementById('cashier-vf-round-number');
  const checkRoundButton = document.getElementById('cashier-vf-check-round');
  const latestRoundButton = document.getElementById('cashier-vf-latest-round');

  const state = {
    cashier: null,
    round: null,
    league: '',
    matchId: '',
    market: 'winner',
    selections: [],
    savedUi: null,
    serverOffset: 0,
    dialogMode: 'check',
    walletMode: 'package',
    packageBalance: 0
  };

  const MARKETS = ['winner', 'chance', 'goals', 'btts', 'homeGoals', 'awayGoals', 'correctScore'];
  const DISPLAY_LEAGUE_KEY = 'cashierVirtualFootballDisplayLeague';

  function readDisplayLeague() {
    try {
      return localStorage.getItem(DISPLAY_LEAGUE_KEY) || '';
    } catch (error) {
      console.warn('Could not restore the Virtual Football display league:', error);
      return '';
    }
  }

  function uiStorageKey() {
    return state.cashier ? `cashierVirtualFootballUi:${state.cashier.id}` : '';
  }

  function readSavedUi() {
    try {
      const saved = localStorage.getItem(uiStorageKey());
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Saved Virtual Football page state is invalid.');
      }
      return parsed;
    } catch (error) {
      console.warn('Could not restore the cashier Virtual Football page state:', error);
      return null;
    }
  }

  function persistUi() {
    if (!state.cashier || !state.round) return;
    const key = uiStorageKey();
    const stakeInput = gameHost.querySelector('#cashier-vf-stake');
    const saved = {
      round: state.round.round,
      league: state.league,
      matchId: state.matchId,
      market: state.market,
      stake: stakeInput ? stakeInput.value : '10',
      selections: state.selections.map(selection => ({
        matchId: selection.matchId,
        marketKey: selection.marketKey,
        pickKey: selection.pickKey
      })),
      sidebarCollapsed: document.body.classList.contains('cashier-vf-sidebar-collapsed')
    };
    try {
      localStorage.setItem(key, JSON.stringify(saved));
      localStorage.setItem(DISPLAY_LEAGUE_KEY, state.league);
    } catch (error) {
      console.warn('Could not save the cashier Virtual Football page state:', error);
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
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
    const data = await response.json();
    if (!response.ok || !data || data.success !== true) {
      throw new Error(data && data.message ? data.message : `Request failed (${response.status}).`);
    }
    return data;
  }

  function updateBalance(value) {
    const amount = Number(value);
    if (Number.isFinite(amount)) {
      state.cashier.float_balance = amount;
      balance.textContent = `Balance: ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
    }
  }

  function getMatches() {
    return state.round ? state.round.matches.filter(match => match.leagueCode === state.league) : [];
  }

  function getSelectedMatch() {
    const matches = getMatches();
    return matches.find(match => match.id === state.matchId) || matches[0] || null;
  }

  function appendMatches(list) {
    const fragment = document.createDocumentFragment();
    getMatches().forEach(match => {
      const row = element('button', `cashier-vf-match${match.id === state.matchId ? ' active' : ''}`);
      row.type = 'button';
      row.dataset.action = 'select-match';
      row.dataset.matchId = match.id;
      const names = element('span', '', `${match.home.name} vs ${match.away.name}`);
      const meta = element('small', '', `${match.homeGoals == null ? 'BET' : `${match.homeGoals} : ${match.awayGoals}`} · ${state.round.phase === 'bet' ? `${Math.max(0, Math.ceil((state.round.betClosesAt - (Date.now() + state.serverOffset)) / 1000))}s` : state.round.phase.toUpperCase()}`);
      row.append(names, meta);
      fragment.appendChild(row);
    });
    list.replaceChildren(fragment);
  }

  function renderLeagues(tabs) {
    const leagues = [];
    const seen = new Set();
    state.round.matches.forEach(match => {
      if (seen.has(match.leagueCode)) return;
      seen.add(match.leagueCode);
      leagues.push({ code: match.leagueCode, name: match.leagueName });
    });
    const fragment = document.createDocumentFragment();
    leagues.forEach(league => {
      const button = element('button', league.code === state.league ? 'active' : '', league.name);
      button.type = 'button';
      button.dataset.action = 'select-league';
      button.dataset.league = league.code;
      fragment.appendChild(button);
    });
    tabs.replaceChildren(fragment);
  }

  function renderMarkets(tabs, oddsPanel, featured) {
    const marketNames = [
      ['winner', 'MATCH WINNER'],
      ['chance', 'DOUBLE CHANCE'],
      ['goals', 'TOTAL GOALS 0.5–7.5'],
      ['btts', 'BOTH TEAMS TO SCORE'],
      ['homeGoals', 'HOME TEAM GOALS'],
      ['awayGoals', 'AWAY TEAM GOALS'],
      ['correctScore', 'CORRECT SCORE']
    ];
    const marketFragment = document.createDocumentFragment();
    marketNames.forEach(([key, label]) => {
      const button = element('button', key === state.market ? 'active' : '', label);
      button.type = 'button';
      button.dataset.action = 'select-market';
      button.dataset.market = key;
      marketFragment.appendChild(button);
    });
    tabs.replaceChildren(marketFragment);
    oddsPanel.classList.toggle('is-goals', state.market === 'goals');
    oddsPanel.classList.toggle('is-correct-score', state.market === 'correctScore');

    const oddsFragment = document.createDocumentFragment();
    const options = featured.odds[state.market] || [];
    options.forEach(option => {
      const button = element('button');
      button.type = 'button';
      button.dataset.action = 'select-odd';
      button.dataset.matchId = featured.id;
      button.dataset.market = state.market;
      button.dataset.pick = option.key;
      if (state.selections.some(selection =>
        selection.matchId === featured.id && selection.marketKey === state.market && selection.pickKey === option.key)) {
        button.classList.add('selected');
      }
      button.append(element('span', '', option.label), element('strong', '', Number(option.odds).toFixed(2)));
      oddsFragment.appendChild(button);
    });
    oddsPanel.replaceChildren(oddsFragment);
  }

  function renderSlip(list, summary, placeButton) {
    const fragment = document.createDocumentFragment();
    state.selections.forEach((selection, index) => {
      const row = element('div', 'cashier-vf-slip-row');
      row.append(
        element('span', '', `${selection.home} vs ${selection.away} · ${selection.label}`),
        element('strong', '', `${selection.odds.toFixed(2)}`),
        element('button', '', '×')
      );
      row.lastChild.type = 'button';
      row.lastChild.dataset.action = 'remove-selection';
      row.lastChild.dataset.index = String(index);
      fragment.appendChild(row);
    });
    if (!state.selections.length) fragment.append(element('p', 'cashier-vf-panel-heading', 'Select odds to build a ticket.'));
    list.replaceChildren(fragment);
    const combinedOdds = state.selections.reduce((total, selection) => total * selection.odds, 1);
    const stake = Number(gameHost.querySelector('#cashier-vf-stake').value) || 0;
    const remaining = Math.max(0, Math.ceil((state.round.betClosesAt - (Date.now() + state.serverOffset)) / 1000));
    const packageInsufficient = state.walletMode === 'package' && stake > state.packageBalance;
    summary.textContent = `${state.selections.length} selection${state.selections.length === 1 ? '' : 's'} · ${combinedOdds.toFixed(2)} odds · Potential win ${(stake * combinedOdds).toFixed(2)} ETB`;
    placeButton.disabled = state.selections.length < 1 || state.selections.length > 8 ||
      state.round.phase !== 'bet' || remaining <= 8 || !Number.isFinite(stake) || stake < 1 ||
      packageInsufficient;
    placeButton.textContent = packageInsufficient ? 'Package balance low'
      : remaining <= 8 && state.round.phase === 'bet' ? `Booking closes in ${remaining}s`
        : state.round.phase === 'bet' ? 'Place ticket' : 'Booking closed';
  }

  function render() {
    if (!state.round) return;
    const previousLeague = state.league;
    if (!state.round.matches.some(match => match.leagueCode === state.league)) {
      state.league = state.round.matches[0] && state.round.matches[0].leagueCode;
    }
    let matches = getMatches();
    if (!matches.some(match => match.id === state.matchId)) state.matchId = matches[0] ? matches[0].id : '';
    const featured = getSelectedMatch();
    if (!featured) return;

    const remaining = Math.max(0, Math.ceil((state.round.betClosesAt - (Date.now() + state.serverOffset)) / 1000));
    const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
    const ss = String(remaining % 60).padStart(2, '0');
    const gameHeader = gameHost.querySelector('#cashier-vf-round-header');
    gameHeader.querySelector('strong').textContent = `VIRTUAL FOOTBALL · ${featured.leagueName}`;
    gameHeader.querySelector('small').textContent =
      `ROUND ${window.formatCashierRoundId(state.round.round)} · ${state.round.phase === 'bet' ? `BOOKING CLOSES IN ${mm}:${ss}` : state.round.phase === 'live' ? 'MATCHES LIVE' : 'ROUND RESULTS'}`;
    gameHeader.querySelector('.cashier-vf-live').textContent = state.round.phase.toUpperCase();
    renderLeagues(gameHost.querySelector('#cashier-vf-leagues'));
    appendMatches(gameHost.querySelector('#cashier-vf-match-list'));
    const title = gameHost.querySelector('#cashier-vf-feature-league');
    title.textContent = `${featured.leagueCode} · ${featured.leagueName}`;
    gameHost.querySelector('#cashier-vf-feature-home').textContent = featured.home.name;
    gameHost.querySelector('#cashier-vf-feature-away').textContent = featured.away.name;
    gameHost.querySelector('#cashier-vf-feature-score').textContent =
      featured.homeGoals == null ? (state.round.phase === 'live' ? 'LIVE' : 'VS') : `${featured.homeGoals} : ${featured.awayGoals}`;
    renderMarkets(gameHost.querySelector('#cashier-vf-market-tabs'), gameHost.querySelector('#cashier-vf-odds'), featured);
    renderSlip(gameHost.querySelector('#cashier-vf-slip-list'), gameHost.querySelector('#cashier-vf-slip-summary'),
      gameHost.querySelector('#cashier-vf-place-ticket'));
    gameHost.querySelector('#cashier-vf-round-header').dataset.lastLeague = previousLeague;
  }

  function buildGame() {
    const layout = element('div', 'cashier-vf-game-app');
    const header = element('section', 'cashier-vf-game-header');
    header.id = 'cashier-vf-round-header';
    const heading = element('div');
    heading.append(element('strong', '', 'VIRTUAL FOOTBALL'), element('small', '', 'Loading current round…'));
    header.append(heading, element('span', 'cashier-vf-live', 'CONNECTING'));

    const leagueTabs = element('nav', 'cashier-vf-leagues');
    leagueTabs.id = 'cashier-vf-leagues';
    leagueTabs.setAttribute('aria-label', 'Virtual Football leagues');
    const columns = element('div', 'cashier-vf-columns');

    const featurePanel = element('section', 'cashier-vf-panel');
    const featureHeading = element('div', 'cashier-vf-panel-heading');
    featureHeading.append(element('span', '', 'FEATURED MATCH'), element('small', '', ''));
    featureHeading.lastChild.id = 'cashier-vf-feature-league';
    const feature = element('div', 'cashier-vf-featured');
    feature.append(element('strong', '', ''), element('span', 'score', 'VS'), element('strong', '', ''));
    feature.children[0].id = 'cashier-vf-feature-home';
    feature.children[1].id = 'cashier-vf-feature-score';
    feature.children[2].id = 'cashier-vf-feature-away';
    const marketTabs = element('div', 'cashier-vf-market-tabs');
    marketTabs.id = 'cashier-vf-market-tabs';
    const odds = element('div', 'cashier-vf-odds');
    odds.id = 'cashier-vf-odds';
    featurePanel.append(featureHeading, feature, marketTabs, odds);

    const listPanel = element('section', 'cashier-vf-panel');
    const listHeading = element('div', 'cashier-vf-panel-heading', 'MATCHES · 7');
    const matchList = element('div', 'cashier-vf-match-list');
    matchList.id = 'cashier-vf-match-list';
    listPanel.append(listHeading, matchList);

    const slipPanel = element('section', 'cashier-vf-panel');
    slipPanel.append(element('div', 'cashier-vf-panel-heading', 'TICKET SLIP'));
    const slipList = element('div', 'cashier-vf-ticket-list');
    slipList.id = 'cashier-vf-slip-list';
    const stakeLabel = element('label', '', 'Stake (ETB) ');
    stakeLabel.htmlFor = 'cashier-vf-stake';
    const stake = element('input');
    stake.id = 'cashier-vf-stake';
    stake.type = 'number';
    stake.min = '1';
    stake.max = '1000000';
    stake.step = '0.01';
    stake.value = '10';
    stakeLabel.appendChild(stake);
    const controls = element('div', 'cashier-vf-slip-controls');
    const place = element('button', 'primary', 'Place ticket');
    place.type = 'button';
    place.id = 'cashier-vf-place-ticket';
    place.disabled = true;
    controls.append(stakeLabel, place);
    const summary = element('p', 'cashier-vf-notice', 'Select odds to build a ticket.');
    summary.id = 'cashier-vf-slip-summary';
    const notice = element('p', 'cashier-vf-notice');
    notice.id = 'cashier-vf-notice';
    slipPanel.append(slipList, controls, summary, notice);
    columns.append(featurePanel, listPanel, slipPanel);
    layout.append(header, leagueTabs, columns);
    gameHost.replaceChildren(layout);
    gameHost.addEventListener('click', handleGameClick);
    gameHost.addEventListener('input', event => {
      if (event.target.id === 'cashier-vf-stake' && state.round) {
        render();
        persistUi();
      }
    });
    place.addEventListener('click', placeTicket);
  }

  function showNotice(message, isError = false) {
    const notice = gameHost.querySelector('#cashier-vf-notice');
    notice.textContent = message;
    notice.style.color = isError ? '#f87171' : '#facc15';
  }

  function handleGameClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'select-league') {
      state.league = button.dataset.league;
      const firstMatch = getMatches()[0];
      state.matchId = firstMatch ? firstMatch.id : '';
    } else if (action === 'select-match') {
      state.matchId = button.dataset.matchId;
    } else if (action === 'select-market') {
      state.market = button.dataset.market;
    } else if (action === 'select-odd') {
      const match = state.round.matches.find(item => item.id === button.dataset.matchId);
      const option = match && match.odds[button.dataset.market].find(item => item.key === button.dataset.pick);
      if (!match || !option) return;
      const duplicate = state.selections.some(selection =>
        selection.matchId === match.id && selection.marketKey === button.dataset.market &&
        selection.pickKey === button.dataset.pick);
      if (duplicate) {
        state.selections = state.selections.filter(selection =>
          !(selection.matchId === match.id && selection.marketKey === button.dataset.market &&
            selection.pickKey === button.dataset.pick));
      } else if (state.selections.length < 8) {
        state.selections.push({
          matchId: match.id,
          marketKey: button.dataset.market,
          pickKey: button.dataset.pick,
          label: option.label,
          odds: Number(option.odds),
          home: match.home.name,
          away: match.away.name
        });
      } else {
        showNotice('A ticket can contain up to eight selections.', true);
      }
    } else if (action === 'remove-selection') {
      state.selections.splice(Number(button.dataset.index), 1);
    }
    render();
    persistUi();
  }

  async function placeTicket() {
    const button = gameHost.querySelector('#cashier-vf-place-ticket');
    const stake = Number(gameHost.querySelector('#cashier-vf-stake').value);
    const remaining = state.round
      ? Math.max(0, Math.ceil((state.round.betClosesAt - (Date.now() + state.serverOffset)) / 1000))
      : 0;
    if (!state.round || state.round.phase !== 'bet' || remaining <= 8) {
      showNotice('Booking closes when 8 seconds or less remain. Wait for the next round.', true);
      render();
      return;
    }
    if (!state.selections.length || !Number.isFinite(stake) || stake < 1 || stake > 1_000_000) {
      showNotice('Enter a valid stake and select at least one odd.', true);
      return;
    }
    if (state.walletMode === 'package' && stake > state.packageBalance) {
      showNotice(`Insufficient Virtual Football package balance. Required: ${stake.toFixed(2)} ETB.`, true);
      render();
      return;
    }
    button.disabled = true;
    try {
      const data = await requestJSON(`${API}/tickets`, {
        method: 'POST',
        body: JSON.stringify({
          requestId: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          stake,
          selections: state.selections.map(selection => ({
            matchId: selection.matchId,
            marketKey: selection.marketKey,
            pickKey: selection.pickKey
          }))
        })
      });
      updateBalance(data.balance);
      if (data.walletMode) state.walletMode = data.walletMode;
      if (Number.isFinite(Number(data.packageBalance))) state.packageBalance = Number(data.packageBalance);
      state.selections = [];
      persistUi();
      showNotice(`Ticket booked: ${data.ticket.ticketCode} · ${data.ticket.odds.toFixed(2)} odds.`);
      openTicketDialog('check', data.ticket.ticketCode);
      const checked = await requestJSON(`${API}/tickets/check/${encodeURIComponent(data.ticket.ticketCode)}`);
      renderTicketResult(checked.ticket);
      await refreshRound();
    } catch (error) {
      showNotice(error.message, true);
    } finally {
      if (state.round) render();
    }
  }

  async function refreshRound() {
    const data = await requestJSON(`${API}/round`);
    state.serverOffset = data.serverNow - Date.now();
    const isInitialRound = !state.round;
    const roundChanged = state.round && state.round.round !== data.round;
    if (roundChanged) {
      state.selections = [];
      state.matchId = '';
      state.league = '';
    }
    state.round = data;
    if (isInitialRound) {
      const saved = state.savedUi;
      const leagues = data.matches.map(match => match.leagueCode);
      const savedLeague = saved && leagues.includes(saved.league) ? saved.league : '';
      const requestedLeague = new URLSearchParams(location.search).get('league');
      const displayLeague = readDisplayLeague();
      state.league = savedLeague || (leagues.includes(requestedLeague) ? requestedLeague : '') ||
        (leagues.includes(displayLeague) ? displayLeague : '') || data.matches[0].leagueCode;
      if (saved && MARKETS.includes(saved.market)) state.market = saved.market;
      const leagueMatches = data.matches.filter(match => match.leagueCode === state.league);
      const savedMatchId = saved && saved.matchId;
      state.matchId = leagueMatches.some(match => match.id === savedMatchId)
        ? savedMatchId
        : leagueMatches[0] && leagueMatches[0].id;
      const savedStake = Number(saved && saved.stake);
      if (Number.isFinite(savedStake) && savedStake >= 1 && savedStake <= 1_000_000) {
        gameHost.querySelector('#cashier-vf-stake').value = String(savedStake);
      }
      if (saved && saved.round === data.round && Array.isArray(saved.selections)) {
        state.selections = saved.selections.slice(0, 8).flatMap(savedSelection => {
          if (!savedSelection || typeof savedSelection !== 'object') return [];
          const match = data.matches.find(item => item.id === savedSelection.matchId);
          const marketKey = savedSelection.marketKey;
          if (!match || !MARKETS.includes(marketKey) || !Array.isArray(match.odds[marketKey])) return [];
          const option = match.odds[marketKey].find(item => item.key === savedSelection.pickKey);
          return option ? [{
            matchId: match.id,
            marketKey,
            pickKey: option.key,
            label: option.label,
            odds: Number(option.odds),
            home: match.home.name,
            away: match.away.name
          }] : [];
        });
      }
      if (saved && saved.sidebarCollapsed) {
        document.body.classList.add('cashier-vf-sidebar-collapsed');
        const toggle = document.getElementById('cashier-vf-sidebar-toggle');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', 'Show navigation');
      }
    }
    render();
    if (isInitialRound || roundChanged) persistUi();
  }

  async function loadCashierSession() {
    const data = await requestJSON(`${API}/session`);
    state.cashier = data.cashier;
    state.walletMode = data.cashier.walletMode || 'package';
    state.packageBalance = Number(data.cashier.packageBalance) || 0;
    state.savedUi = readSavedUi();
    profile.textContent = [data.cashier.full_name || data.cashier.username,
      data.cashier.shop_name, data.cashier.location].filter(Boolean).join(' · ');
    updateBalance(data.cashier.float_balance);
  }

  function openTicketDialog(mode, value = '') {
    state.dialogMode = mode;
    ticketForm.reset();
    ticketCode.value = value;
    ticketResult.replaceChildren();
    ticketPrint.hidden = true;
    ticketSubmit.hidden = false;
    roundResultsChecker.hidden = mode === 'redeem';
    document.getElementById('cashier-vf-ticket-title').textContent =
      mode === 'redeem' ? 'Redeem Virtual Football ticket' : 'Virtual Football result checker';
    ticketSubmit.textContent = mode === 'redeem' ? 'Check & redeem' : 'Check ticket';
    ticketDialog.showModal();
    ticketCode.focus();
  }

  function normalizeTicketCode(value) {
    return String(value || '').trim().replace(/^\](?:A0?|C[012])/i, '').toUpperCase();
  }

  function renderTicketResult(ticket) {
    state.currentTicket = ticket;
    const summary = element('div', 'cashier-vf-ticket-summary');
    [
      ['Ticket', ticket.ticketCode],
      ['Round', window.formatCashierRoundId(ticket.round)],
      ['Stake', `${Number(ticket.stake).toFixed(2)} ETB`],
      ['Odds', Number(ticket.odds).toFixed(2)],
      ['Status', String(ticket.status).toUpperCase()],
      ['Potential / paid win', `${Number(ticket.payout || 0).toFixed(2)} ETB`]
    ].forEach(([label, value]) => summary.append(element('span', '', label), element('strong', '', value)));
    ticketResult.replaceChildren(summary);
    const selections = element('div', 'cashier-vf-ticket-list');
    ticket.selections.forEach(selection => {
      const row = element('div', 'cashier-vf-ticket-row');
      row.append(
        element('span', '', `${selection.home} vs ${selection.away} · ${selection.label}`),
        element('strong', '', selection.score || selection.result || 'PENDING'),
        element('span', '', `${Number(selection.odds).toFixed(2)}x`)
      );
      selections.appendChild(row);
    });
    ticketResult.appendChild(selections);
    ticketSubmit.hidden = state.dialogMode !== 'redeem' || ticket.status === 'lost' || ticket.status === 'paid';
    ticketPrint.hidden = false;
  }

  function renderRoundResults(data) {
    const heading = element(
      'h3',
      'cashier-vf-round-results-heading',
      `ROUND ${window.formatCashierRoundId(data.round)} · FINAL RESULTS`
    );
    const results = element('div', 'cashier-vf-round-results-list');
    let activeLeague = '';
    data.matches.forEach((match, index) => {
      if (match.leagueCode !== activeLeague) {
        activeLeague = match.leagueCode;
        results.appendChild(element('h4', 'cashier-vf-round-results-league', match.leagueName));
      }
      const row = element('div', 'cashier-vf-round-result-row');
      row.append(
        element('span', 'cashier-vf-round-result-number', `MATCH ${(index % 7) + 1}`),
        element('span', 'cashier-vf-round-result-team', match.home),
        element('strong', 'cashier-vf-round-result-score', `${match.homeGoals} : ${match.awayGoals}`),
        element('span', 'cashier-vf-round-result-team', match.away)
      );
      results.appendChild(row);
    });
    ticketResult.replaceChildren(heading, results);
    ticketPrint.hidden = true;
  }

  async function loadRoundResults(roundId) {
    const buttons = [checkRoundButton, latestRoundButton];
    buttons.forEach(button => { button.disabled = true; });
    ticketPrint.hidden = true;
    ticketResult.textContent = 'Loading round results…';
    try {
      const endpoint = roundId
        ? `${API}/round-results/${encodeURIComponent(roundId)}`
        : `${API}/round-results/latest`;
      const data = await requestJSON(endpoint);
      roundNumberInput.value = String(data.round);
      if (state.dialogMode === 'check') ticketSubmit.hidden = false;
      renderRoundResults(data);
    } catch (error) {
      ticketResult.replaceChildren(element('p', 'cashier-vf-notice', error.message));
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }

  roundNumberInput.addEventListener('input', () => {
    roundNumberInput.value = roundNumberInput.value.replace(/\D/g, '').slice(0, 15);
  });
  roundNumberInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      checkRoundButton.click();
    }
  });
  checkRoundButton.addEventListener('click', () => {
    const roundId = roundNumberInput.value.trim();
    if (!roundId) {
      ticketResult.replaceChildren(element('p', 'cashier-vf-notice', 'Enter a round number to check its results.'));
      roundNumberInput.focus();
      return;
    }
    loadRoundResults(roundId);
  });
  latestRoundButton.addEventListener('click', () => loadRoundResults(''));

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  }

  function printTicket() {
    const ticket = state.currentTicket;
    if (!ticket) return;
    const printWindow = window.open('', 'cashierVirtualFootballTicket', 'popup=yes,width=420,height=720');
    if (!printWindow) {
      ticketResult.prepend(element('p', 'cashier-vf-notice', 'Allow pop-ups to print this ticket.'));
      return;
    }
    const cashier = state.cashier || {};
    const money = value => (Number(value) || 0).toFixed(2);
    const marketNames = {
      winner: 'Match Result',
      chance: 'Double Chance',
      goals: 'Total Goals',
      btts: 'Both Teams to Score',
      homeGoals: 'Home Team Goals',
      awayGoals: 'Away Team Goals',
      correctScore: 'Correct Score'
    };
    const possibleWin = Number(ticket.stake) * Number(ticket.odds);
    const printedAt = new Date().toLocaleString();
    const siteName = document.documentElement.dataset.siteBrandName || '';
    const poweredByName = document.documentElement.dataset.sitePoweredByName || '';
    const logoPath = document.documentElement.dataset.siteBrandLogo || '/media/logo22.png';
    const rows = ticket.selections.map((selection, index) => `
      <article class="selection">
        <div class="selection-heading"><strong>SELECTION ${String(index + 1).padStart(2, '0')}</strong><span>${escapeHtml(selection.leagueCode || '')}</span></div>
        <div class="fixture"><span>${escapeHtml(selection.home || '')}</span><b>VS</b><span>${escapeHtml(selection.away || '')}</span></div>
        <div class="selection-pick"><span>${escapeHtml(marketNames[selection.marketKey] || selection.marketKey || 'Market')}</span><strong>${escapeHtml(selection.label || '')}</strong><b>${money(selection.odds)}x</b></div>
      </article>`).join('');
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Virtual Football Ticket</title><style>
      *{box-sizing:border-box}
      @page{size:80mm auto;margin:0}
      html,body{width:80mm;min-width:80mm;margin:0;background:#fff;color:#111;font:8pt/1.3 Arial,Helvetica,sans-serif}
      main{width:72mm;margin:0 auto;padding:3mm 0 4mm}
      header{display:flex;align-items:center;justify-content:center;min-height:17mm;margin-bottom:2mm}
      .brand{display:flex;flex-direction:column;align-items:center;gap:1mm}
      .logo{display:block;width:24mm;height:9mm;object-fit:contain}
      h1{margin:0;font-size:13pt;letter-spacing:.5mm}
      .product{margin-top:1mm;font-size:7pt;font-weight:700;letter-spacing:.5mm}
      .ticket-code{display:flex;align-items:center;justify-content:space-between;gap:2mm;padding:2mm 1mm;border-top:1px dashed #555;border-bottom:1px dashed #555;text-align:left}
      .ticket-code-copy{min-width:0;text-align:left}
      .ticket-qr{width:13mm;height:13mm;object-fit:contain}
      .ticket-code span,.meta-item span{display:block;color:#444;font-size:6pt;font-weight:700}
      .ticket-code strong{display:block;margin-top:.7mm;font:700 12pt/1.2 monospace;letter-spacing:.5mm;overflow-wrap:anywhere}
      .details{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.3mm 2mm;padding:2mm 0;border-bottom:1px dashed #555}
      .meta-item{display:flex;min-width:0;flex-direction:column;overflow-wrap:anywhere}
      .meta-item strong{font-size:7pt}
      .section-title{margin:2mm 0 1mm;font-size:7pt;letter-spacing:.3mm}
      .selections{display:grid;gap:1mm}
      .selection{padding:1.5mm 0;border-bottom:1px dashed #777;break-inside:avoid}
      .selection-heading,.selection-pick{display:flex;align-items:baseline;justify-content:space-between;gap:1mm}
      .selection-heading{color:#444;font-size:6pt}
      .selection-heading strong{letter-spacing:.2mm}
      .fixture{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:1mm;margin:1mm 0;font-size:7pt;font-weight:700}
      .fixture span:last-child{text-align:right}
      .fixture b{font-size:6pt;color:#555}
      .selection-pick{font-size:6pt}
      .selection-pick span{color:#444}
      .selection-pick strong{flex:1;text-align:center}
      .selection-pick b{white-space:nowrap}
      .totals{display:grid;gap:1mm;margin-top:2mm;padding:2mm 0;border-top:1px solid #222;border-bottom:1px dashed #555}
      .total{display:flex;align-items:baseline;justify-content:space-between;gap:2mm}
      .total span{font-size:7pt;font-weight:700}
      .total strong{font-size:8pt;text-align:right}
      .possible-win{padding:1.5mm 2mm;background:#f0f0f0;font-size:8pt}
      .possible-win strong{font-size:10pt}
      .barcode-wrap{margin-top:2.5mm;text-align:center}
      .barcode{display:block;width:100%;height:10mm;fill:#000;shape-rendering:crispEdges}
      .barcode-label{display:block;margin-top:1mm;font-size:6pt;font-weight:700;letter-spacing:.3mm}
      footer{margin-top:2mm;padding-top:1.5mm;border-top:1px dashed #555;font-size:6pt;text-align:center}
      footer small{display:block;margin-top:1mm}
      @media screen{body{margin:12px auto;box-shadow:0 2px 18px #999}main{padding-top:5mm}}
    </style></head><body><main>
      <header><div class="brand"><img class="logo" src="${escapeHtml(logoPath)}" alt="${escapeHtml(siteName)}"><h1>${escapeHtml(siteName)}</h1><span class="product">VIRTUAL FOOTBALL</span></div></header>
      <div class="ticket-code"><div class="ticket-code-copy"><span>TICKET NUMBER</span><strong>${escapeHtml(ticket.ticketCode)}</strong></div>
        <img class="ticket-qr" src="/api/cashier/ticket-qr/${encodeURIComponent(ticket.ticketCode)}" alt="Scan ticket number"></div>
      <section class="details">
        <div class="meta-item"><span>ROUND ID</span><strong>${escapeHtml(window.formatCashierRoundId(ticket.round))}</strong></div>
        <div class="meta-item"><span>PRINTED</span><strong>${escapeHtml(printedAt)}</strong></div>
        <div class="meta-item"><span>SHOP NAME</span><strong>${escapeHtml(cashier.shop_name || '—')}</strong></div>
        <div class="meta-item"><span>CASHIER NAME</span><strong>${escapeHtml(cashier.full_name || cashier.username || '—')}</strong></div>
        <div class="meta-item"><span>LOCATION</span><strong>${escapeHtml(cashier.location || '—')}</strong></div>
        <div class="meta-item"><span>STATUS</span><strong>${escapeHtml(String(ticket.status || 'open').toUpperCase())}</strong></div>
      </section>
      <h2 class="section-title">MATCH SELECTIONS (${ticket.selections.length})</h2>
      <section class="selections">${rows}</section>
      <section class="totals">
        <div class="total"><span>TOTAL STAKE</span><strong>${money(ticket.stake)} ETB</strong></div>
        <div class="total"><span>TOTAL ODDS</span><strong>${money(ticket.odds)}x</strong></div>
        <div class="total possible-win"><span>POSSIBLE WIN</span><strong>${money(possibleWin)} ETB</strong></div>
      </section>
      <div class="barcode-wrap"><div id="ticket-barcode"></div><span class="barcode-label">SCAN BARCODE FOR TICKET NUMBER</span></div>
      <footer>18+ ONLY. Please play responsibly. Keep this ticket safe. Check results and redeem winning tickets at the issuing cashier.
        ${poweredByName ? `<small>Powered by ${escapeHtml(poweredByName)}</small>` : ''}
      </footer>
    </main><script>
      window.addEventListener('load',()=>{
        const patterns=['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'];
        const value=${JSON.stringify(String(ticket.ticketCode))};
        if(/^[0-9]{19}$/.test(value)){
          const symbols=[105];
          for(let index=0;index<value.length-1;index+=2)symbols.push(Number(value.slice(index,index+2)));
          symbols.push(100,Number(value.slice(-1))+16);
          symbols.push(symbols.reduce((sum,symbol,index)=>sum+symbol*(index||1),0)%103,106);
          let position=10;
          const bars=symbols.map(symbol=>patterns[symbol]).map(pattern=>{
            let markup='';
            for(let index=0;index<pattern.length;index++){
              const width=Number(pattern[index]);
              if(index%2===0)markup+='<rect x="'+position+'" y="0" width="'+width+'" height="60"></rect>';
              position+=width;
            }
            return markup;
          }).join('');
          document.getElementById('ticket-barcode').innerHTML='<svg class="barcode" viewBox="0 0 '+(position+10)+' 60" preserveAspectRatio="none" role="img" aria-label="Ticket barcode">'+bars+'</svg>';
        }
        window.print();
      });
    </script></body></html>`);
    printWindow.document.close();
  }

  ticketForm.addEventListener('submit', async event => {
    event.preventDefault();
    const code = normalizeTicketCode(ticketCode.value);
    ticketCode.value = code;
    if (!/^[0-9]{19}$/.test(code)) {
      ticketResult.textContent = 'Enter a valid 19-digit ticket number.';
      return;
    }
    ticketSubmit.disabled = true;
    ticketResult.textContent = state.dialogMode === 'redeem' ? 'Checking and paying ticket…' : 'Checking ticket…';
    try {
      if (state.dialogMode === 'redeem') {
        const redeemed = await requestJSON(`${API}/tickets/redeem`, {
          method: 'POST',
          body: JSON.stringify({ ticketCode: code })
        });
        updateBalance(redeemed.balance);
        const checked = await requestJSON(`${API}/tickets/check/${encodeURIComponent(code)}`);
        renderTicketResult(checked.ticket);
        ticketResult.prepend(element('p', '', redeemed.alreadyRedeemed
          ? `This ticket was already paid (${Number(redeemed.payout).toFixed(2)} ETB).`
          : `Paid ${Number(redeemed.payout).toFixed(2)} ETB successfully.`));
      } else {
        const checked = await requestJSON(`${API}/tickets/check/${encodeURIComponent(code)}`);
        renderTicketResult(checked.ticket);
      }
    } catch (error) {
      ticketResult.replaceChildren(element('p', 'cashier-vf-notice', error.message));
      ticketSubmit.hidden = true;
    } finally {
      ticketSubmit.disabled = false;
    }
  });

  ticketPrint.addEventListener('click', printTicket);
  document.getElementById('cashier-vf-ticket-close').addEventListener('click', () => ticketDialog.close());
  document.getElementById('cashier-vf-open-results').addEventListener('click', () => {
    openTicketDialog('check');
    loadRoundResults('');
  });
  document.getElementById('cashier-vf-open-redeem').addEventListener('click', () => openTicketDialog('redeem'));
  document.getElementById('cashier-vf-open-display').addEventListener('click', () => {
    const league = encodeURIComponent(state.league || 'EPL');
    const width = Number(window.screen.availWidth) || 1440;
    const height = Number(window.screen.availHeight) || 900;
    const display = window.open(`/cashier/virtual%20football/display.html?league=${league}&fullscreen=1`,
      'cashierVirtualFootballDisplay',
      `popup=yes,fullscreen=yes,width=${width},height=${height},left=0,top=0`);
    if (!display) showNotice('The display window was blocked. Allow pop-ups for this site and try again.', true);
  });
  document.getElementById('cashier-vf-sidebar-toggle').addEventListener('click', event => {
    const collapsed = document.body.classList.toggle('cashier-vf-sidebar-collapsed');
    event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
    event.currentTarget.setAttribute('aria-label', collapsed ? 'Show navigation' : 'Hide navigation');
    persistUi();
  });
  window.addEventListener('storage', event => {
    if (event.key !== DISPLAY_LEAGUE_KEY || !state.round ||
        !state.round.matches.some(match => match.leagueCode === event.newValue) ||
        state.league === event.newValue) return;
    state.league = event.newValue;
    const matches = getMatches();
    if (!matches.some(match => match.id === state.matchId)) state.matchId = matches[0] && matches[0].id;
    render();
    persistUi();
  });
  document.getElementById('cashier-vf-signout').addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    try {
      const response = await fetch('/api/cashier/logout', { method: 'POST', credentials: 'same-origin' });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Could not sign out.');
      window.location.replace('/cashier/');
    } catch (error) {
      event.currentTarget.disabled = false;
      profile.textContent = `Sign-out failed: ${error.message}`;
      console.error('Cashier sign-out failed:', error);
    }
  });

  async function start() {
    buildGame();
    await loadCashierSession();
    await refreshRound();
    window.setInterval(() => {
      refreshRound().catch(error => showNotice(error.message, true));
    }, 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      refreshRound().catch(error => showNotice(error.message, true));
    });
  }

  start().catch(error => {
    gameHost.replaceChildren(element('p', 'cashier-vf-notice', error.message));
    console.error('Could not start cashier Virtual Football:', error);
    if (error.message.includes('Sign in')) window.location.replace('/cashier/');
  });
})();
