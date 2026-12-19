// Sport Bet syncs configured provider events into the shared booking API.
(function () {
  'use strict';

  var FIXTURES_URL = '/api/sportbet/fixtures';
  var UI_STATE_KEY = 'sportbet_ui_v1';
  var matches = [];
  var oddsAnimationTimers = Object.create(null);
  var providerInfo = null;
  var betSlip = [];
  var bookingRequestId = null;
  var bookingRequestFingerprint = '';
  var bookingPaperId = null;
  var bookingInProgress = false;
  var betHistory = [];
  var expandedMatchId = null;
  var activeMarketFilter = 'ALL';
  var historyFilter = 'open';
  var activeSport = 'ALL';
  var activeLeague = 'ALL';
  var activeFeed = 'all';
  var activeDate = 'all';
  var stakeLimiter = null;
  var cashbackAdjuster = null;

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  function setStatus(state, text) {
    var status = $('sbStatus');
    var providerStatus = $('sbProviderStatus');
    if (status) status.textContent = text;
    if (providerStatus) {
      providerStatus.classList.remove('ok', 'error');
      if (state) providerStatus.classList.add(state);
      providerStatus.textContent = text.toUpperCase();
    }
  }

  function matchIsLive(match) {
    var status = String(match.status || '').toLowerCase();
    if (['live', 'in-play', 'playing'].indexOf(status) >= 0) return true;
    var kickoff = new Date(match.kickoff).getTime();
    return ['scheduled', 'published'].indexOf(status) >= 0 &&
      Number.isFinite(kickoff) && kickoff <= Date.now();
  }

  function oddsMovementKey(matchId, odd) {
    return String(matchId) + ':' + String(odd.market_key) + ':' + String(odd.pick_key);
  }

  function markLiveOddsChanges(previousMatches, nextMatches) {
    var previousOdds = Object.create(null);
    previousMatches.forEach(function (match) {
      (match.odds || []).forEach(function (odd) {
        previousOdds[oddsMovementKey(match.id, odd)] = Number(odd.odds_value);
      });
    });
    nextMatches.forEach(function (match) {
      if (Number(match.live_betting_enabled) !== 1 || !matchIsLive(match)) return;
      (match.odds || []).forEach(function (odd) {
        var key = oddsMovementKey(match.id, odd);
        var oldValue = previousOdds[key];
        var newValue = Number(odd.odds_value);
        odd.odds_direction = Number.isFinite(oldValue) && Number.isFinite(newValue) &&
          Math.abs(newValue - oldValue) >= 0.005
          ? (newValue > oldValue ? 'up' : 'down')
          : '';
        if (!odd.odds_direction) return;
        if (oddsAnimationTimers[key]) window.clearTimeout(oddsAnimationTimers[key]);
        oddsAnimationTimers[key] = window.setTimeout(function () {
          delete oddsAnimationTimers[key];
          matches.forEach(function (currentMatch) {
            if (String(currentMatch.id) !== String(match.id)) return;
            (currentMatch.odds || []).forEach(function (currentOdd) {
              if (oddsMovementKey(currentMatch.id, currentOdd) === key) {
                currentOdd.odds_direction = '';
              }
            });
          });
          applyFilters();
        }, 3000);
      });
    });
  }

  function getMatchName(match) {
    return (match.home_team_name || 'Home') + ' vs ' + (match.away_team_name || 'Away');
  }

  function getTeamHue(teamName) {
    var value = String(teamName || '');
    var hash = 0;
    for (var index = 0; index < value.length; index += 1) {
      hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    }
    return hash % 360;
  }

  function getTeamSide(odd, match) {
    var values = [normalizePick(odd.pick_key), normalizePick(odd.pick_label)];
    var home = normalizePick(match.home_team_name);
    var away = normalizePick(match.away_team_name);
    if (values.some(function (value) {
      return value === '1' || value === 'HOME' || value === 'HOMETEAM' || value === home;
    })) return 'home';
    if (values.some(function (value) { return value === 'X' || value === 'DRAW' || value === 'TIE'; })) {
      return 'draw';
    }
    if (values.some(function (value) {
      return value === '2' || value === 'AWAY' || value === 'AWAYTEAM' || value === away;
    })) return 'away';
    return '';
  }

  function formatKickoff(value) {
    var date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Time TBC' : date.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function getMatchMarkets(match) {
    var markets = {};
    (match.odds || []).forEach(function (odd) {
      var value = Number(odd.odds_value);
      if (Number(odd.is_active) !== 1 || !Number.isFinite(value) || value <= 1) return;
      var key = String(odd.market_key || 'other');
      if (!markets[key]) markets[key] = [];
      markets[key].push(odd);
    });
    var priority = { winner: 0, goals: 1, btts: 2, score: 3 };
    return Object.keys(markets).sort(function (a, b) {
      var aPriority = priority[a] == null ? 4 : priority[a];
      var bPriority = priority[b] == null ? 4 : priority[b];
      return aPriority - bPriority || a.localeCompare(b);
    }).map(function (key) {
      return { key: key, odds: markets[key] };
    });
  }

  function marketTitle(key) {
    var titles = { winner: '1X2', goals: 'Goals', btts: 'Both Teams to Score', score: 'Correct Score' };
    return titles[key] || key.replace(/[_-]+/g, ' ').replace(/\b\w/g, function (letter) {
      return letter.toUpperCase();
    });
  }

  function normalizePick(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function findMatchOdd(match, marketKeys, pickKeys, pickLabels) {
    var validMarkets = marketKeys.map(normalizePick);
    var validPicks = pickKeys.map(normalizePick);
    var validLabels = pickLabels.map(normalizePick);
    return (match.odds || []).find(function (odd) {
      var value = Number(odd.odds_value);
      if (Number(odd.is_active) !== 1 || !Number.isFinite(value) || value <= 1 ||
          validMarkets.indexOf(normalizePick(odd.market_key)) < 0) return false;
      return validPicks.indexOf(normalizePick(odd.pick_key)) >= 0 ||
        validLabels.indexOf(normalizePick(odd.pick_label)) >= 0;
    }) || null;
  }

  function renderOddButton(match, marketKey, odd, label, locked, extraClass) {
    var hasOdd = !!odd && odd.pick_key != null && Number.isFinite(Number(odd.odds_value)) &&
      Number(odd.odds_value) > 1;
    var actualMarketKey = hasOdd ? String(odd.market_key || marketKey) : marketKey;
    var pick = hasOdd ? String(odd.pick_key) : '';
    var selected = hasOdd && betSlip.some(function (bet) {
      return String(bet.matchId) === String(match.id) &&
        bet.market === actualMarketKey && bet.pick === pick;
    });
    var attrs = hasOdd
      ? ' data-match-id="' + escapeHtml(match.id) + '"' +
        ' data-market="' + escapeHtml(actualMarketKey) + '"' +
        ' data-pick="' + escapeHtml(pick) + '"' +
        ' data-label="' + escapeHtml(odd.pick_label || label) + '"' +
        ' data-odds="' + escapeHtml(odd.odds_value) + '"'
      : '';
    return '<button class="sb-odd' + (extraClass ? ' ' + extraClass : '') +
      (selected ? ' selected' : '') + '" type="button"' + attrs +
      (!hasOdd || locked ? ' disabled' : '') + '>' +
      '<span class="sb-odd-key">' + escapeHtml(label) + '</span>' +
      '<b class="sb-odd-val">' + (hasOdd ? Number(odd.odds_value).toFixed(2) : '—') +
      (hasOdd && (odd.odds_direction === 'up' || odd.odds_direction === 'down')
        ? '<i class="sb-odds-direction ' + odd.odds_direction + '" aria-label="Odds ' +
          (odd.odds_direction === 'up' ? 'increased' : 'decreased') + '">' +
          (odd.odds_direction === 'up' ? '↑' : '↓') + '</i>'
        : '') + '</b></button>';
  }

  function renderFixtures(container, list) {
    if (!container) return;
    if (!list.length) {
      container.innerHTML =
        '<div class="sb-empty"><span class="empty-icon">⚽</span>' +
        '<div>No fixtures match these filters.</div></div>';
      return;
    }

    container.innerHTML = list.map(function (match) {
      var isLive = matchIsLive(match);
      var markets = getMatchMarkets(match);
      var expanded = String(expandedMatchId) === String(match.id);
      var isTerminal = ['finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full-time',
        'cancelled', 'canceled', 'abandoned', 'postponed'].indexOf(String(match.status || '').toLowerCase()) >= 0;
      var isSuspended = Number(match.market_suspended) === 1;
      var locked = isTerminal || isSuspended ||
        ((isLive || new Date(match.kickoff).getTime() <= Date.now()) &&
          Number(match.live_betting_enabled) !== 1);
      var visibleMarkets = activeMarketFilter === 'ALL'
        ? markets
        : markets.filter(function (market) { return market.key === activeMarketFilter; });
      var marketFiltersMarkup = '<div class="sb-market-filters" role="group" aria-label="Filter markets">' +
        '<button class="sb-market-filter' + (activeMarketFilter === 'ALL' ? ' active' : '') +
          '" type="button" data-market-filter="ALL" aria-pressed="' +
          String(activeMarketFilter === 'ALL') + '">All <span>' + markets.length + '</span></button>' +
        markets.map(function (market) {
          var active = activeMarketFilter === market.key;
          return '<button class="sb-market-filter' + (active ? ' active' : '') +
            '" type="button" data-market-filter="' + escapeHtml(market.key) +
            '" aria-pressed="' + String(active) + '">' + escapeHtml(marketTitle(market.key)) +
            ' <span>' + market.odds.length + '</span></button>';
        }).join('') + '</div>';
      var marketsMarkup = visibleMarkets.map(function (market) {
        var oddsMarkup = market.odds.map(function (odd) {
          var teamSide = market.key === 'winner' ? getTeamSide(odd, match) : '';
          return renderOddButton(
            match,
            market.key,
            odd,
            odd.pick_label || odd.pick_key,
            locked,
            teamSide ? 'sb-team-odd-' + teamSide : ''
          );
        });
        return '<section class="sb-market-group">' +
          '<h3 class="sb-market-title">' + escapeHtml(marketTitle(market.key)) + '</h3>' +
          '<div class="sb-market-options"><div class="sb-odds">' + oddsMarkup + '</div></div></section>';
      }).join('');
      var quickOddsMarkup =
        '<div class="sb-quick-market"><span class="sb-quick-market-title">1X2</span>' +
          '<div class="sb-quick-market-options">' +
            renderOddButton(match, 'winner', findMatchOdd(match, ['winner'], ['1', 'home'], ['home']), 'HOME', locked, 'sb-quick-odd sb-team-odd-home') +
            renderOddButton(match, 'winner', findMatchOdd(match, ['winner'], ['x', 'draw'], ['draw']), 'DRAW', locked, 'sb-quick-odd sb-team-odd-draw') +
            renderOddButton(match, 'winner', findMatchOdd(match, ['winner'], ['2', 'away'], ['away']), 'AWAY', locked, 'sb-quick-odd sb-team-odd-away') +
          '</div></div>' +
        '<div class="sb-quick-market"><span class="sb-quick-market-title">DOUBLE CHANCE</span>' +
          '<div class="sb-quick-market-options">' +
            renderOddButton(match, 'chance', findMatchOdd(match, ['chance', 'double_chance', 'double chance'], ['1x'], ['home draw', 'home or draw']), '1X', locked, 'sb-quick-odd') +
            renderOddButton(match, 'chance', findMatchOdd(match, ['chance', 'double_chance', 'double chance'], ['x2'], ['draw away', 'draw or away']), 'X2', locked, 'sb-quick-odd') +
          '</div></div>';

      return '<article class="sb-fixture' + (isLive ? ' is-live' : '') + (expanded ? ' is-expanded' : '') +
        '" style="--sb-home-team-color:hsl(' + getTeamHue(match.home_team_name) +
        ' 76% 68%);--sb-away-team-color:hsl(' + getTeamHue(match.away_team_name) + ' 76% 68%)">' +
        '<div class="sb-fixture-bar">' +
        '<button class="sb-fixture-toggle" type="button" data-match-toggle="' + escapeHtml(match.id) +
          '" aria-expanded="' + String(expanded) + '" aria-controls="sb-markets-' + escapeHtml(match.id) + '">' +
        '<span class="sb-fixture-info">' +
          '<span class="sb-fixture-league">' + escapeHtml(match.league_name || match.league_code || match.sport || 'Sport') + '</span>' +
          '<strong class="sb-fixture-teams"><span class="sb-fixture-team sb-fixture-team-home">' +
            escapeHtml(match.home_team_name || 'Home') + '</span> <span class="sb-fixture-vs">vs</span> ' +
            '<span class="sb-fixture-team sb-fixture-team-away">' +
            escapeHtml(match.away_team_name || 'Away') + '</span></strong>' +
          '<span class="sb-fixture-time">' + escapeHtml(formatKickoff(match.kickoff)) +
            (isLive ? ' <b class="sb-fixture-live-score">' + (Number(match.home_score) || 0) + ' - ' + (Number(match.away_score) || 0) + '</b>' : '') +
            ' <b class="sb-fixture-status">' + (isSuspended ? 'SUSPENDED' : isLive ? 'LIVE' : 'UPCOMING') + '</b></span>' +
        '</span><span class="sb-fixture-expand-label">' +
          (expanded ? 'Markets open' : 'View ' + markets.length + ' markets') +
          '<span class="sb-fixture-chevron" aria-hidden="true"></span></span></button>' +
        '<div class="sb-fixture-quick-odds" role="group" aria-label="Home, draw, away and double-chance odds">' +
          quickOddsMarkup + '</div></div>' +
        '<div class="sb-markets-panel" id="sb-markets-' + escapeHtml(match.id) + '"' +
          (expanded ? '' : ' hidden') + '>' +
          (markets.length
            ? marketFiltersMarkup + '<div class="sb-market-columns">' + marketsMarkup + '</div>'
            : '<div class="sb-no-markets">No active odds for this match.</div>') +
          '<button class="sb-markets-close" type="button" data-close-match="' + escapeHtml(match.id) +
            '" aria-label="Close markets for ' + escapeHtml(getMatchName(match)) + '">Close markets</button>' +
        '</div></article>';
    }).join('');
  }

  function buildLeagues() {
    var container = $('sbLeagues');
    if (!container) return;
    var sports = {};
    matches.forEach(function (match) {
      var sport = String(match.sport || 'football');
      if (!sports[sport]) sports[sport] = {};
      sports[sport][String(match.league_code || match.league_name || 'Other')] =
        match.league_name || match.league_code || 'Other';
    });
    var html = '<button class="sb-league-tab' + (activeSport === 'ALL' && activeLeague === 'ALL' ? ' active' : '') +
      '" type="button" data-sport="ALL" data-league="ALL">All sports</button>';
    Object.keys(sports).sort().forEach(function (sport) {
      html += '<div class="sb-sport-label">' + escapeHtml(sport) + '</div>' +
        '<button class="sb-league-tab' + (activeSport === sport && activeLeague === 'ALL' ? ' active' : '') +
        '" type="button" data-sport="' + escapeHtml(sport) + '" data-league="ALL">All ' +
        escapeHtml(sport) + '</button>';
      Object.keys(sports[sport]).sort(function (a, b) {
        return sports[sport][a].localeCompare(sports[sport][b]);
      }).forEach(function (leagueCode) {
        var league = sports[sport][leagueCode];
        html += '<button class="sb-league-tab sb-league-child' +
          (activeSport === sport && activeLeague === leagueCode ? ' active' : '') +
          '" type="button" data-sport="' + escapeHtml(sport) + '" data-league="' +
          escapeHtml(leagueCode) + '">' + escapeHtml(league) + '</button>';
      });
    });
    container.innerHTML = html;
  }

  function isTodayOrTomorrow(value, offset) {
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return false;
    var target = new Date();
    target.setDate(target.getDate() + offset);
    return date.getFullYear() === target.getFullYear() &&
      date.getMonth() === target.getMonth() &&
      date.getDate() === target.getDate();
  }

  function getFilteredMatches() {
    return matches.filter(function (match) {
      if (activeSport !== 'ALL' && String(match.sport || 'football') !== activeSport) return false;
      if (activeLeague !== 'ALL' &&
          String(match.league_code || match.league_name || 'Other') !== activeLeague) return false;
      if (activeFeed === 'live' && !matchIsLive(match)) return false;
      if (activeFeed === 'upcoming' && matchIsLive(match)) return false;
      if (activeDate === 'today' && !isTodayOrTomorrow(match.kickoff, 0)) return false;
      if (activeDate === 'tomorrow' && !isTodayOrTomorrow(match.kickoff, 1)) return false;
      return true;
    }).sort(function (a, b) {
      return new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime();
    });
  }

  function applyFilters() {
    var filtered = getFilteredMatches();
    renderFixtures($('sbCards'), filtered);
    if ($('sbCount')) $('sbCount').textContent = String(filtered.length);
    var providerName = providerInfo && providerInfo.name;
    if ($('sbProviderName')) {
      $('sbProviderName').textContent = providerInfo && providerInfo.configured
        ? (providerName || 'The Odds API')
        : 'Published fixtures';
    }
    var providerErrors = providerInfo && Array.isArray(providerInfo.errors)
      ? providerInfo.errors : [];
    var statusText = filtered.length + ' fixtures';
    var statusState = 'ok';
    if (!providerInfo || !providerInfo.configured) {
      statusState = 'error';
      statusText += ' · ' + (providerErrors[0] || 'Provider not configured');
    } else if (providerErrors.length) {
      statusState = 'error';
      statusText += ' · ' + providerErrors[0];
    } else {
      statusText += ' · ' + Number(providerInfo.syncedCount || 0) + ' provider fixtures';
    }
    setStatus(statusState, statusText);
    syncOddButtons();
    persistPageState();
  }

  function showError(container, error) {
    if (container) {
      container.innerHTML = '<div class="sb-empty"><span class="empty-icon">⚠️</span>' +
        '<div>' + escapeHtml(error.message || 'Could not load fixtures.') + '</div>' +
        '<button class="sb-retry" type="button" id="sbRetry">Retry</button></div>';
      var retry = $('sbRetry');
      if (retry) retry.addEventListener('click', loadAll);
    }
    setStatus('error', 'Unavailable');
  }

  function loadAll() {
    var container = $('sbCards');
    if (!container) return;
    setStatus(null, 'Loading fixtures');
    container.replaceChildren();
    fetch(FIXTURES_URL, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    })
      .then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok || !data.success || !Array.isArray(data.data)) {
            throw new Error(data.message || 'Could not load fixtures.');
          }
          return data;
        });
      })
      .then(function (payload) {
        providerInfo = payload.provider || null;
        var nextMatches = payload.data.filter(function (match) {
          return match && match.id != null && Number(match.is_published) === 1 &&
            Array.isArray(match.odds);
        });
        markLiveOddsChanges(matches, nextMatches);
        matches = nextMatches;
        buildLeagues();
        applyFilters();
      })
      .catch(function (error) {
        console.error('[SPORT BET] Could not load fixtures:', error);
        showError(container, error);
      });
  }

  function loadSportBetSettings() {
    Promise.all([
      fetch('/api/sport-own-manage/stake-limiter', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.json(); }).catch(function () { return { success: false }; }),
      fetch('/api/sport-own-manage/cashback-adjuster', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.json(); }).catch(function () { return { success: false }; })
    ]).then(function (results) {
      stakeLimiter = results[0].success && results[0].settings && results[0].settings.enabled ? results[0].settings : null;
      cashbackAdjuster = results[1].success && results[1].settings && results[1].settings.enabled ? results[1].settings : null;
      renderBetSlip();
    });
  }

  function validateSportBetStake(stake) {
    if (!stakeLimiter) return null;
    if (betSlip.length > (Number(stakeLimiter.maxSelections) || 20)) {
      return 'Maximum ' + (Number(stakeLimiter.maxSelections) || 20) + ' selections allowed per slip';
    }
    if (stake < (Number(stakeLimiter.minTotal) || 1)) {
      return 'Minimum total stake is ' + (Number(stakeLimiter.minTotal) || 1) + ' ETB';
    }
    if (stake > (Number(stakeLimiter.maxTotal) || 10000)) {
      return 'Maximum total stake is ' + (Number(stakeLimiter.maxTotal) || 10000) + ' ETB';
    }
    var selectionStake = betSlip.length ? stake / betSlip.length : 0;
    if (selectionStake < (Number(stakeLimiter.minPerSelection) || 0.1)) {
      return 'Minimum stake per selection is ' + (Number(stakeLimiter.minPerSelection) || 0.1) + ' ETB';
    }
    if (selectionStake > (Number(stakeLimiter.maxPerSelection) || 5000)) {
      return 'Maximum stake per selection is ' + (Number(stakeLimiter.maxPerSelection) || 5000) + ' ETB';
    }
    return null;
  }

  function toggleBet(button) {
    var matchId = button.getAttribute('data-match-id');
    var market = button.getAttribute('data-market');
    var pick = button.getAttribute('data-pick');
    var index = betSlip.findIndex(function (bet) {
      return String(bet.matchId) === String(matchId) && bet.market === market;
    });
    if (index >= 0 && betSlip[index].pick === pick) {
      betSlip.splice(index, 1);
    } else {
      if (index >= 0) betSlip.splice(index, 1);
      var maxSelections = stakeLimiter && stakeLimiter.enabled
        ? (Number(stakeLimiter.maxSelections) || 20)
        : 20;
      if (betSlip.length >= maxSelections) {
        showToast('Maximum ' + maxSelections + ' selections allowed per slip', true);
        return;
      }
      betSlip.push({
        matchId: matchId,
        market: market,
        pick: pick,
        label: button.getAttribute('data-label'),
        match: button.closest('.sb-fixture').querySelector('.sb-fixture-teams').textContent,
        odds: Number(button.getAttribute('data-odds'))
      });
    }
    renderBetSlip();
    applyFilters();
  }

  function syncOddButtons() {
    document.querySelectorAll('.sb-odd[data-match-id]').forEach(function (button) {
      var active = betSlip.some(function (bet) {
        return String(bet.matchId) === button.getAttribute('data-match-id') &&
          bet.market === button.getAttribute('data-market') &&
          bet.pick === button.getAttribute('data-pick');
      });
      button.classList.toggle('selected', active);
    });
  }

  function renderBetSlip() {
    var slip = $('sbBetSlip');
    if (!slip) return;
    var totalOdds = betSlip.reduce(function (total, bet) { return total * bet.odds; }, 1);
    var stakeInput = $('sbStake');
    var stake = stakeInput ? Number(stakeInput.value) || 0 : 0;
    if (!betSlip.length) {
      slip.innerHTML = '<div class="sb-empty"><span class="empty-icon">🎟️</span>' +
        '<div>No bets selected<br>Click odds to add</div></div>';
    } else {
      slip.innerHTML = betSlip.map(function (bet, index) {
        var slipQualifies = !!(cashbackAdjuster && cashbackAdjuster.enabled &&
          betSlip.length >= (Number(cashbackAdjuster.minSelections) || 1) &&
          betSlip.every(function (selection) {
            return Number(selection.odds) >= (Number(cashbackAdjuster.minOdd) || 1.01);
          }));
        var qualifyingSelection = !!(slipQualifies &&
          bet.odds >= (Number(cashbackAdjuster.minOdd) || 1.01));
        return '<div class="sb-bet' + (qualifyingSelection ? ' sb-cashback-key-selection' : '') + '" style="' + (qualifyingSelection ? 'border-left:4px solid #22c55e;' : '') + '">' +
          '<div class="sb-bet-match">' + escapeHtml(bet.match) + '</div>' +
          '<div class="sb-bet-selection"><span>' + escapeHtml(bet.label) + '</span>' +
          '<span class="sb-bet-odd">@ ' + bet.odds.toFixed(2) + '</span>' +
          '<button class="sb-bet-remove" type="button" data-remove="' + index +
          '" aria-label="Remove selection">×</button></div></div>';
      }).join('');
    }
    if ($('sbBetCount')) $('sbBetCount').textContent = String(betSlip.length);
    var dockCount = $('sbSlipDockCount');
    if (dockCount) {
      dockCount.textContent = String(betSlip.length);
      dockCount.hidden = betSlip.length === 0;
    }
    if ($('sbTotalOdds')) $('sbTotalOdds').textContent = totalOdds.toFixed(2);
    if ($('sbPotentialWin')) $('sbPotentialWin').textContent = (stake * totalOdds).toFixed(2) + ' ETB';
    var cashbackIndicator = $('sbCashbackIndicator');
    if (cashbackIndicator) {
      var eligible = !!(cashbackAdjuster && cashbackAdjuster.enabled &&
        betSlip.length >= (Number(cashbackAdjuster.minSelections) || 1) &&
        betSlip.every(function (bet) {
          return Number(bet.odds) >= (Number(cashbackAdjuster.minOdd) || 1.01);
        }));
      cashbackIndicator.textContent = eligible ? '◆ Cash back available for qualifying selections' : '';
      cashbackIndicator.hidden = !eligible;
      slip.classList.toggle('sb-cashback-eligible', eligible);
    }
    if ($('sbPlaceBet')) $('sbPlaceBet').disabled = !betSlip.length;
    if ($('sbClearBet')) $('sbClearBet').disabled = !betSlip.length;
    persistPageState();
  }

  function getCurrentUser() {
    try {
      return JSON.parse(sessionStorage.getItem('currentUser') ||
        localStorage.getItem('currentUser') || '{}');
    } catch (error) {
      console.warn('[SPORT BET] Could not read the cached player profile:', error);
      return {};
    }
  }

  function getPageStateKey() {
    var user = getCurrentUser();
    return UI_STATE_KEY + ':' + (user && user.id ? String(user.id) : 'guest');
  }

  function persistPageState() {
    var stakeInput = $('sbStake');
    var saved = {
      betSlip: betSlip.map(function (bet) {
        return {
          matchId: String(bet.matchId),
          market: bet.market,
          pick: String(bet.pick),
          label: bet.label,
          match: bet.match,
          odds: bet.odds
        };
      }),
      stake: stakeInput ? stakeInput.value : null,
      activeSport: activeSport,
      activeLeague: activeLeague,
      activeFeed: activeFeed,
      activeDate: activeDate,
      activeMarketFilter: activeMarketFilter,
      expandedMatchId: expandedMatchId == null ? null : String(expandedMatchId)
    };
    try {
      localStorage.setItem(getPageStateKey(), JSON.stringify(saved));
    } catch (error) {
      console.warn('[SPORT BET] Could not save page state:', error);
    }
  }

  function restorePageState() {
    try {
      var raw = localStorage.getItem(getPageStateKey());
      var saved = raw ? JSON.parse(raw) : null;
      if (!saved || typeof saved !== 'object') return;

      if (Array.isArray(saved.betSlip)) {
        betSlip = saved.betSlip.filter(function (bet) {
          return bet && bet.matchId != null && String(bet.matchId) !== '' &&
            typeof bet.market === 'string' && bet.market !== '' &&
            bet.pick != null && Number.isFinite(Number(bet.odds)) && Number(bet.odds) > 1;
        }).map(function (bet) {
          return {
            matchId: String(bet.matchId),
            market: bet.market,
            pick: String(bet.pick),
            label: String(bet.label || bet.pick),
            match: String(bet.match || 'Match'),
            odds: Number(bet.odds)
          };
        });
      }

      if (typeof saved.activeSport === 'string') activeSport = saved.activeSport;
      if (typeof saved.activeLeague === 'string') activeLeague = saved.activeLeague;
      if (['all', 'upcoming', 'live'].indexOf(saved.activeFeed) >= 0) {
        activeFeed = saved.activeFeed;
      }
      if (['all', 'today', 'tomorrow'].indexOf(saved.activeDate) >= 0) {
        activeDate = saved.activeDate;
      }
      if (typeof saved.activeMarketFilter === 'string') {
        activeMarketFilter = saved.activeMarketFilter;
      }
      expandedMatchId = saved.expandedMatchId == null ? null : String(saved.expandedMatchId);

      var stakeInput = $('sbStake');
      var stake = Number(saved.stake);
      if (stakeInput && Number.isFinite(stake) && stake >= 1) {
        stakeInput.value = String(saved.stake);
      }

      var quickFilters = $('sbQuickFilters');
      if (quickFilters) {
        quickFilters.querySelectorAll('[data-feed]').forEach(function (button) {
          button.classList.toggle('active', button.getAttribute('data-feed') === activeFeed);
        });
      }
      var dateFilters = $('sbDateFilters');
      if (dateFilters) {
        dateFilters.querySelectorAll('[data-date]').forEach(function (button) {
          button.classList.toggle('active', button.getAttribute('data-date') === activeDate);
        });
      }
    } catch (error) {
      console.warn('[SPORT BET] Could not restore saved page state:', error);
    }
  }

  function getSessionToken() {
    try {
      return sessionStorage.getItem('appSessionToken') ||
        localStorage.getItem('appSessionToken') || '';
    } catch (error) {
      console.warn('[SPORT BET] Could not read the player session:', error);
      return '';
    }
  }

  function showToast(message, isError) {
    var toast = $('sbToast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle('error', Boolean(isError));
    toast.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () { toast.hidden = true; }, 3000);
  }

  function getBookingSelections() {
    return betSlip.map(function (bet) {
      return {
        match_id: bet.matchId,
        market_key: bet.market,
        pick_key: bet.pick,
        expected_odds: bet.odds
      };
    });
  }

  function generateShopBetId() {
    var value;
    if (window.crypto && window.crypto.getRandomValues) {
      var random = new Uint32Array(1);
      window.crypto.getRandomValues(random);
      value = random[0] % 100000000;
    } else {
      value = Math.floor(Math.random() * 100000000);
    }
    return 'SHOPBETID' + String(value).padStart(8, '0');
  }

  function ensureBookingIds(stake) {
    var fingerprint = JSON.stringify({ stake: stake, selections: getBookingSelections() });
    if (!bookingRequestId || bookingRequestFingerprint !== fingerprint) {
      bookingRequestId = 'SPORT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
      bookingRequestFingerprint = fingerprint;
      bookingPaperId = generateShopBetId();
    }
  }

  function appendSummary(container, items) {
    if (!container) return;
    container.innerHTML = '';
    items.forEach(function (item) {
      var metric = document.createElement('div');
      var label = document.createElement('span');
      var value = document.createElement('strong');
      label.textContent = item[0];
      value.textContent = item[1];
      metric.appendChild(label);
      metric.appendChild(value);
      container.appendChild(metric);
    });
  }

  function appendReviewSelections(container) {
    if (!container) return;
    container.innerHTML = '';
    betSlip.forEach(function (bet, index) {
      var row = document.createElement('div');
      row.className = 'sb-bet-review-selection';
      var title = document.createElement('strong');
      title.textContent = (index + 1) + '. ' + bet.match;
      var detail = document.createElement('span');
      detail.textContent = marketTitle(bet.market) + ' · ' + bet.label + ' @ ' + bet.odds.toFixed(2);
      row.appendChild(title);
      row.appendChild(detail);
      container.appendChild(row);
    });
  }

  function openBetReview(stake) {
    var modal = $('sbBetReviewModal');
    if (!modal) {
      showToast('Could not open the bet confirmation. Please try again.', true);
      return;
    }
    ensureBookingIds(stake);
    var totalOdds = betSlip.reduce(function (total, bet) { return total * bet.odds; }, 1);
    if ($('sbBetReviewPaperId')) $('sbBetReviewPaperId').textContent = bookingPaperId;
    if ($('sbBetReviewCopyStatus')) $('sbBetReviewCopyStatus').textContent = '';
    appendSummary($('sbBetReviewSummary'), [
      ['Selections', String(betSlip.length)],
      ['Stake', stake.toFixed(2) + ' ETB'],
      ['Total odds', totalOdds.toFixed(2)],
      ['Possible win', (stake * totalOdds).toFixed(2) + ' ETB']
    ]);
    appendReviewSelections($('sbBetReviewSelections'));
    if ($('sbBetReviewMessage')) $('sbBetReviewMessage').textContent = '';
    modal.hidden = false;
  }

  function placeBet() {
    var user = getCurrentUser();
    var token = getSessionToken();
    var stake = $('sbStake') ? Number($('sbStake').value) : 0;
    if (!user.id || !token) {
      showToast('Sign in to place a bet.', true);
      return;
    }
    if (!betSlip.length || !Number.isFinite(stake) || stake < 1) {
      showToast('Select odds and enter a stake of at least 1 ETB.', true);
      return;
    }
    var limitError = validateSportBetStake(stake);
    if (limitError) {
      showToast(limitError, true);
      return;
    }
    openBetReview(stake);
  }

  function closeBetReview() {
    if (bookingInProgress) return;
    var modal = $('sbBetReviewModal');
    if (modal) modal.hidden = true;
  }

  function closeBetResult() {
    var modal = $('sbBetResultModal');
    if (modal) modal.hidden = true;
  }

  function copyTextToClipboard(value) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(value).then(function () {
        return true;
      }).catch(function (error) {
        console.warn('[SPORT BET] Could not copy Bet ID:', error);
        return false;
      });
    }
    var field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    var copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (error) {
      console.warn('[SPORT BET] Could not copy Bet ID:', error);
    }
    field.remove();
    return Promise.resolve(copied);
  }

  function copyBetId(idElement, statusElement) {
    var id = $(idElement);
    var status = $(statusElement);
    if (!id || !id.textContent) return;
    copyTextToClipboard(id.textContent).then(function (copied) {
      if (status) status.textContent = copied ? 'Bet ID copied.' : 'Copy failed. Select and copy the ID.';
    });
  }

  function showBetResult(type, data, fallbackId, stake, selections) {
    var modal = $('sbBetResultModal');
    if (!modal) {
      showToast(type === 'online' ? 'Bet placed successfully.' : 'Paper Bet ID created successfully.', false);
      return;
    }
    var totalOdds = Number(data.total_odds);
    if (!Number.isFinite(totalOdds) || totalOdds <= 0) {
      totalOdds = selections.reduce(function (total, selection) {
        return total * Number(selection.expected_odds || 1);
      }, 1);
    }
    var id = type === 'online' ? (data.id || fallbackId) : (data.paper_slip_id || data.id);
    $('sbBetResultTitle').textContent = type === 'online' ? 'Bet placed successfully' : 'Paper Bet ID created';
    $('sbBetResultNote').textContent = type === 'online'
      ? 'Your online bet has been booked and the stake deducted from your balance.'
      : 'Take this ID and your stake to a cashier to complete the bet.';
    $('sbBetResultIdLabel').textContent = type === 'online' ? 'Booking ID' : 'Paper Bet ID';
    $('sbBetResultId').textContent = String(id);
    $('sbBetResultCopyStatus').textContent = '';
    appendSummary($('sbBetResultSummary'), [
      ['Selections', String(selections.length)],
      ['Stake', Number(data.stake || stake).toFixed(2) + ' ETB'],
      ['Total odds', totalOdds.toFixed(2)],
      ['Possible win', Number(data.potential_win || data.possible_win || (stake * totalOdds)).toFixed(2) + ' ETB']
    ]);
    var list = $('sbBetResultSelections');
    if (list) {
      list.innerHTML = '';
      var resultSelections = Array.isArray(data.selections) && data.selections.length
        ? data.selections : selections;
      resultSelections.forEach(function (selection, index) {
        var row = document.createElement('div');
        row.className = 'sb-bet-review-selection';
        var title = document.createElement('strong');
        title.textContent = (index + 1) + '. ' + (selection.home_team_name && selection.away_team_name
          ? selection.home_team_name + ' vs ' + selection.away_team_name
          : selection.match || 'Selection');
        var detail = document.createElement('span');
        detail.textContent = (selection.market_key || selection.market || '') + ' · ' +
          (selection.pick_label || selection.pick_key || selection.pick || '') + ' @ ' +
          Number(selection.odds_value || selection.expected_odds || selection.odds || 0).toFixed(2);
        row.appendChild(title);
        row.appendChild(detail);
        list.appendChild(row);
      });
    }
    modal.hidden = false;
  }

  function submitReviewedBet(type, copyPaperId) {
    if (bookingInProgress || !betSlip.length) return;
    var user = getCurrentUser();
    var token = getSessionToken();
    var stake = $('sbStake') ? Number($('sbStake').value) : 0;
    if (!user.id || !token) {
      $('sbBetReviewMessage').textContent = 'Sign in to place a bet.';
      if (copyPaperId) $('sbBetReviewCopyStatus').textContent = 'Sign in to save a Bet ID.';
      return;
    }
    if (!betSlip.length || !Number.isFinite(stake) || stake < 1) {
      $('sbBetReviewMessage').textContent = 'Enter a stake of at least 1 ETB.';
      if (copyPaperId) $('sbBetReviewCopyStatus').textContent = 'Enter a valid stake first.';
      return;
    }
    var limitError = validateSportBetStake(stake);
    if (limitError) {
      $('sbBetReviewMessage').textContent = limitError;
      if (copyPaperId) $('sbBetReviewCopyStatus').textContent = limitError;
      return;
    }
    if (type === 'online' && stake > (Number(user.balance) || 0)) {
      $('sbBetReviewMessage').textContent = 'Insufficient balance for this online bet.';
      return;
    }
    ensureBookingIds(stake);
    bookingInProgress = true;
    var selections = getBookingSelections();
    var endpoint = type === 'online' ? '/api/sport-prediction/bookings' : '/api/sport-prediction/paper-slips';
    var requestBody = type === 'online'
      ? { slip_id: bookingRequestId + '_ONLINE', stake: stake, selections: selections }
      : {
        request_id: bookingRequestId + '_PAPER',
        paper_slip_id: bookingPaperId,
        stake: stake,
        selections: selections
      };
    $('sbBetReviewMessage').textContent = type === 'online' ? 'Placing online bet…' : 'Creating Paper Bet ID…';
    if (copyPaperId) $('sbBetReviewCopyStatus').textContent = 'Saving Bet ID…';
    $('sbBetReviewOnline').disabled = true;
    $('sbBetReviewPaper').disabled = true;
    fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify(requestBody)
    })
      .then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok || !data.success) {
            var requestError = new Error(data.message || 'Could not complete the bet.');
            requestError.payload = data;
            throw requestError;
          }
          return data;
        });
      })
      .then(function (result) {
        var data = result.data || {};
        if (type === 'paper' && !(data.paper_slip_id || data.id)) {
          throw new Error('The server did not return a Paper Bet ID. Please check bet history before retrying.');
        }
        if (type === 'online' && Number.isFinite(Number(data.balance))) {
          user.balance = Number(data.balance);
          try {
            localStorage.setItem('currentUser', JSON.stringify(user));
            sessionStorage.setItem('currentUser', JSON.stringify(user));
          } catch (error) {
            console.warn('[SPORT BET] Could not update the cached player profile:', error);
          }
          document.querySelectorAll('[data-wallet-display]').forEach(function (display) {
            display.textContent = user.balance.toFixed(2) + ' ETB';
          });
        }
        var id = type === 'online' ? (data.id || requestBody.slip_id) : (data.paper_slip_id || data.id);
        betSlip = [];
        bookingRequestId = null;
        bookingRequestFingerprint = '';
        bookingPaperId = null;
        renderBetSlip();
        applyFilters();
        loadAll();
        $('sbBetReviewModal').hidden = true;
        showBetResult(type, data, id, stake, selections);
        if (type === 'paper' && copyPaperId) {
          copyTextToClipboard(String(id)).then(function (copied) {
            $('sbBetResultCopyStatus').textContent = copied
              ? 'Bet ID saved and copied. Take it to a cashier to book and print.'
              : 'Bet ID saved. Use the copy button or select the ID below.';
          });
        }
      })
      .catch(function (error) {
        console.error('[SPORT BET] Could not complete bet:', error);
        if (type === 'paper' && error.payload && error.payload.code === 'PAPER_BET_ID_TAKEN') {
          bookingPaperId = generateShopBetId();
          $('sbBetReviewPaperId').textContent = bookingPaperId;
        }
        $('sbBetReviewMessage').textContent = error.message || 'Could not complete the bet. Please try again.';
        if (copyPaperId) $('sbBetReviewCopyStatus').textContent = 'Could not save ID.';
      })
      .finally(function () {
        bookingInProgress = false;
        $('sbBetReviewOnline').disabled = false;
        $('sbBetReviewPaper').disabled = false;
      });
  }

  function saveAndCopyPaperBetId() {
    submitReviewedBet('paper', true);
  }

  function renderBetHistory() {
    var list = $('sbHistoryList');
    var tabs = $('sbHistoryTabs');
    if (!list || !tabs) return;
    tabs.querySelectorAll('[data-history-filter]').forEach(function (tab) {
      var selected = tab.getAttribute('data-history-filter') === historyFilter;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', String(selected));
    });

    var filtered = betHistory.filter(function (slip) {
      return historyFilter === 'history' || String(slip.status || 'open') === historyFilter;
    });
    if (!filtered.length) {
      list.innerHTML = '<div class="sb-history-empty">No ' + escapeHtml(historyFilter) + ' bets yet.</div>';
      return;
    }

    list.innerHTML = filtered.map(function (slip) {
      var status = String(slip.status || 'open').toLowerCase();
      var selections = Array.isArray(slip.selections) ? slip.selections : [];
      var potential = Number(slip.potential_win) || 0;
      var payout = Number(slip.payout) || 0;
      var amountLabel = status === 'open' ? 'POSSIBLE WIN' : 'PAYOUT';
      var amount = status === 'open' ? potential : payout;
      var created = new Date(slip.created_at);
      var createdText = Number.isNaN(created.getTime()) ? '' : created.toLocaleString();
      var cashback = Number(slip.cashback) || 0;
      var cashbackMarkup = cashbackAdjuster && cashbackAdjuster.enabled && cashback > 0
        ? '<span style="color:#22c55e;font-weight:800;">Cashback: ' + cashback.toFixed(2) + ' ETB</span>'
        : '<span>Unavailable</span>';
      var selectionMarkup = selections.map(function (selection) {
        var resultPick = selection.result_pick_key;
        var pickStatus = resultPick == null || resultPick === ''
          ? (status === 'open' ? 'open' : status)
          : String(selection.pick_key) === String(resultPick) ? 'won' : 'lost';
        var matchName = [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs ');
        var pickLabel = selection.pick_label || selection.pick_key || 'Selection';
        return '<div class="sb-history-selection">' +
          '<div><strong>' + escapeHtml(matchName || 'Match') + '</strong>' +
          '<span>' + escapeHtml(marketTitle(selection.market_key || '')) + ' · ' +
            escapeHtml(pickLabel) + ' @ ' + (Number(selection.odds_value) || 0).toFixed(2) + '</span></div>' +
          '<b class="sb-history-selection-status is-' + escapeHtml(pickStatus) + '">' +
            escapeHtml(pickStatus.toUpperCase()) + '</b></div>';
      }).join('');
      return '<article class="sb-history-card">' +
        '<header class="sb-history-card-header"><strong>Bet ' + escapeHtml(slip.id) +
          '</strong><span class="sb-history-status is-' + escapeHtml(status) + '">' +
          escapeHtml(status.replace(/_/g, ' ').toUpperCase()) + '</span></header>' +
        '<div class="sb-history-summary"><span>Stake <b>' +
          (Number(slip.stake) || 0).toFixed(2) + ' ETB</b></span><span>Odds <b>' +
          (Number(slip.total_odds) || 1).toFixed(2) + '</b></span><span>' +
          amountLabel + ' <b>' + amount.toFixed(2) + ' ETB</b></span>' +
          cashbackMarkup +
          (createdText ? '<time>' + escapeHtml(createdText) + '</time>' : '') + '</div>' +
        '<div class="sb-history-selections">' + selectionMarkup + '</div>' +
        (status === 'open'
          ? '<button class="sb-history-cashout" type="button" data-sb-cashout-slip="' + escapeHtml(slip.id) + '" disabled>Checking Cash Out…</button>'
          : '') + '</article>';
    }).join('');
    loadSportBetCashoutQuotes();
  }

  function getSportBetSessionToken() {
    return getSessionToken();
  }

  function loadSportBetCashoutQuotes() {
    var token = getSportBetSessionToken();
    if (!token) return;
    document.querySelectorAll('[data-sb-cashout-slip]').forEach(function (button) {
      var slipId = button.getAttribute('data-sb-cashout-slip');
      fetch('/api/sport-prediction/bets/' + encodeURIComponent(slipId) + '/cashout-quote', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + token }
      }).then(function (response) { return response.json().then(function (data) { return { response: response, data: data }; }); })
        .then(function (result) {
          if (!result.response.ok || !result.data.success) {
            button.textContent = 'Cash Out unavailable';
            button.disabled = true;
            return;
          }
          button.textContent = 'Cash Out ' + Number(result.data.data.amount).toFixed(2) + ' ETB';
          button.disabled = false;
        })
        .catch(function () {
          button.textContent = 'Cash Out unavailable';
          button.disabled = true;
        });
    });
  }

  async function sportBetConfirmCashout(button) {
    var slipId = button.getAttribute('data-sb-cashout-slip');
    var token = getSportBetSessionToken();
    if (!slipId || !token) return;
    button.disabled = true;
    try {
      var quoteResponse = await fetch('/api/sport-prediction/bets/' + encodeURIComponent(slipId) + '/cashout-quote', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + token }
      });
      var quote = await quoteResponse.json();
      if (!quoteResponse.ok || !quote.success) throw new Error(quote.message || 'Cash Out is unavailable.');
      if (!window.confirm('Cash out this bet for ' + Number(quote.data.amount).toFixed(2) + ' ETB?')) {
        button.disabled = false;
        return;
      }
      var cashoutResponse = await fetch('/api/sport-prediction/bets/' + encodeURIComponent(slipId) + '/cashout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          amount: Number(quote.data.amount),
          request_id: 'sbco_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10)
        })
      });
      var cashout = await cashoutResponse.json();
      if (!cashoutResponse.ok || !cashout.success) throw new Error(cashout.message || 'Could not cash out.');
      showToast('Cash Out completed: ' + Number(cashout.data.amount).toFixed(2) + ' ETB', false);
      loadBetHistory();
    } catch (error) {
      showToast(error.message || 'Could not cash out.', true);
      button.disabled = false;
    }
  }

  function loadBetHistory() {
    var status = $('sbHistoryStatus');
    var list = $('sbHistoryList');
    var token = getSessionToken();
    if (!token) {
      if (status) status.textContent = 'Sign in to view your bet history.';
      if (list) list.innerHTML = '<div class="sb-history-empty">Your private bet history appears here after you sign in.</div>';
      betHistory = [];
      return Promise.resolve();
    }
    if (status) status.textContent = 'Loading your bets…';
    if (list) list.innerHTML = '<div class="sb-history-empty">Loading bet history…</div>';
    return fetch('/api/sport-prediction/bets?limit=100', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token }
    })
      .then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok || !data.success || !Array.isArray(data.data)) {
            throw new Error(data.message || 'Could not load your bet history.');
          }
          return data.data;
        });
      })
      .then(function (data) {
        betHistory = data;
        if (status) status.textContent = data.length + ' bet slip' + (data.length === 1 ? '' : 's');
        renderBetHistory();
      })
      .catch(function (error) {
        console.error('[SPORT BET] Could not load bet history:', error);
        if (status) status.textContent = error.message || 'Could not load your bet history.';
        if (list) list.innerHTML = '<div class="sb-history-empty">Could not load bets. Use Refresh to try again.</div>';
      });
  }

  function openBetHistory(filter) {
    var modal = $('sbBetHistoryModal');
    if (!modal) return;
    historyFilter = filter || 'open';
    modal.hidden = false;
    renderBetHistory();
    loadBetHistory();
  }

  function closeBetHistory() {
    var modal = $('sbBetHistoryModal');
    if (modal) modal.hidden = true;
  }

  function init() {
    ['sbBetReviewModal', 'sbBetResultModal', 'sbBetHistoryModal'].forEach(function (id) {
      var modal = $(id);
      if (modal && modal.parentNode !== document.body) document.body.appendChild(modal);
    });
    restorePageState();
    loadAll();
    loadSportBetSettings();
    renderBetSlip();

    var quickFilters = $('sbQuickFilters');
    if (quickFilters) {
      quickFilters.addEventListener('click', function (event) {
        var button = event.target.closest('[data-feed]');
        if (!button) return;
        activeFeed = button.getAttribute('data-feed');
        quickFilters.querySelectorAll('[data-feed]').forEach(function (tab) {
          tab.classList.toggle('active', tab === button);
        });
        applyFilters();
        if (leaguesToggle && leftbar) {
          setMobilePanel(leftbar, leaguesToggle, null, null, false);
        }
      });
    }

    var leagueNav = $('sbLeagues');
    if (leagueNav) {
      leagueNav.addEventListener('click', function (event) {
        var button = event.target.closest('[data-league]');
        if (!button) return;
        activeSport = button.getAttribute('data-sport') || 'ALL';
        activeLeague = button.getAttribute('data-league') || 'ALL';
        buildLeagues();
        applyFilters();
      });
    }

    var dateFilters = $('sbDateFilters');
    if (dateFilters) {
      dateFilters.addEventListener('click', function (event) {
        var button = event.target.closest('[data-date]');
        if (!button) return;
        activeDate = button.getAttribute('data-date');
        dateFilters.querySelectorAll('[data-date]').forEach(function (tab) {
          tab.classList.toggle('active', tab === button);
        });
        applyFilters();
      });
    }

    var cards = $('sbCards');
    if (cards) {
      cards.addEventListener('click', function (event) {
        var odd = event.target.closest('.sb-odd[data-match-id]');
        if (odd) {
          if (!odd.disabled) {
            expandedMatchId = null;
            toggleBet(odd);
          }
          return;
        }
        var marketFilter = event.target.closest('[data-market-filter]');
        if (marketFilter) {
          activeMarketFilter = marketFilter.getAttribute('data-market-filter') || 'ALL';
          applyFilters();
          return;
        }
        var closeMarkets = event.target.closest('[data-close-match]');
        if (closeMarkets) {
          expandedMatchId = null;
          applyFilters();
          return;
        }
        var matchToggle = event.target.closest('[data-match-toggle]');
        if (!matchToggle) return;
        var matchId = matchToggle.getAttribute('data-match-toggle');
        expandedMatchId = String(expandedMatchId) === String(matchId) ? null : matchId;
        activeMarketFilter = 'ALL';
        applyFilters();
      });
    }

    var slip = $('sbBetSlip');
    if (slip) {
      slip.addEventListener('click', function (event) {
        var remove = event.target.closest('[data-remove]');
        if (!remove) return;
        betSlip.splice(Number(remove.getAttribute('data-remove')), 1);
        renderBetSlip();
        applyFilters();
      });
    }

    var stake = $('sbStake');
    if (stake) stake.addEventListener('input', renderBetSlip);
    if ($('sbPlaceBet')) $('sbPlaceBet').addEventListener('click', placeBet);
    if ($('sbBetReviewClose')) $('sbBetReviewClose').addEventListener('click', closeBetReview);
    if ($('sbBetReviewCancel')) $('sbBetReviewCancel').addEventListener('click', closeBetReview);
    if ($('sbBetReviewBackdrop')) $('sbBetReviewBackdrop').addEventListener('click', closeBetReview);
    if ($('sbBetReviewOnline')) $('sbBetReviewOnline').addEventListener('click', function () {
      submitReviewedBet('online');
    });
    if ($('sbBetReviewPaper')) $('sbBetReviewPaper').addEventListener('click', function () {
      submitReviewedBet('paper');
    });
    if ($('sbBetReviewCopy')) $('sbBetReviewCopy').addEventListener('click', function () {
      saveAndCopyPaperBetId();
    });
    if ($('sbBetResultClose')) $('sbBetResultClose').addEventListener('click', closeBetResult);
    if ($('sbBetResultDone')) $('sbBetResultDone').addEventListener('click', closeBetResult);
    if ($('sbBetResultBackdrop')) $('sbBetResultBackdrop').addEventListener('click', closeBetResult);
    if ($('sbBetResultCopy')) $('sbBetResultCopy').addEventListener('click', function () {
      copyBetId('sbBetResultId', 'sbBetResultCopyStatus');
    });
    if ($('sbBetResultHistory')) $('sbBetResultHistory').addEventListener('click', function () {
      closeBetResult();
      openBetHistory('history');
    });
    if ($('sbClearBet')) $('sbClearBet').addEventListener('click', function () {
      betSlip = [];
      renderBetSlip();
      applyFilters();
    });
    if ($('sbMyBets')) $('sbMyBets').addEventListener('click', function () {
      openBetHistory('open');
    });
    var historyTabs = $('sbHistoryTabs');
    if (historyTabs) {
      historyTabs.addEventListener('click', function (event) {
        var tab = event.target.closest('[data-history-filter]');
        if (!tab) return;
        historyFilter = tab.getAttribute('data-history-filter');
        renderBetHistory();
      });
    }
    var historyModal = $('sbBetHistoryModal');
    if (historyModal) {
      historyModal.addEventListener('click', function (event) {
        if (event.target.closest('[data-history-close]')) closeBetHistory();
        var cashoutButton = event.target.closest('[data-sb-cashout-slip]');
        if (cashoutButton) sportBetConfirmCashout(cashoutButton);
      });
    }
    if ($('sbHistoryRefresh')) $('sbHistoryRefresh').addEventListener('click', loadBetHistory);

    var leaguesToggle = $('sbLeaguesToggle');
    var slipToggle = $('sbSlipToggle');
    var slipDock = $('sbSlipDock');
    var slipClose = $('sbSlipClose');
    var leftbar = document.querySelector('.sb-leftbar');
    var rightbar = document.querySelector('.sb-rightbar');
    var slipBackdrop = $('sbSlipBackdrop');
    function setMobilePanel(panel, button, otherPanel, otherButton, open) {
      if (!panel || !button) return;
      panel.classList.toggle('is-mobile-open', open);
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (panel === rightbar && slipBackdrop) {
        slipBackdrop.hidden = !open;
        document.body.classList.toggle('sb-slip-popup-open', open);
        if (slipDock) slipDock.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      if (otherPanel && otherButton) {
        otherPanel.classList.remove('is-mobile-open');
        otherButton.setAttribute('aria-expanded', 'false');
        if (otherPanel === rightbar && slipBackdrop) {
          slipBackdrop.hidden = true;
          document.body.classList.remove('sb-slip-popup-open');
          if (slipDock) slipDock.setAttribute('aria-expanded', 'false');
        }
      }
    }
    if (leaguesToggle && leftbar) {
      leaguesToggle.addEventListener('click', function () {
        setMobilePanel(leftbar, leaguesToggle, rightbar, slipToggle,
          !leftbar.classList.contains('is-mobile-open'));
      });
    }
    if (slipToggle && rightbar) {
      slipToggle.addEventListener('click', function () {
        setMobilePanel(rightbar, slipToggle, leftbar, leaguesToggle,
          !rightbar.classList.contains('is-mobile-open'));
      });
    }
    if (slipDock && slipToggle && rightbar) {
      slipDock.addEventListener('click', function () {
        setMobilePanel(rightbar, slipToggle, leftbar, leaguesToggle,
          !rightbar.classList.contains('is-mobile-open'));
      });
    }
    if (slipClose && slipToggle && rightbar) {
      slipClose.addEventListener('click', function () {
        setMobilePanel(rightbar, slipToggle, null, null, false);
      });
    }
    if (slipBackdrop && slipToggle && rightbar) {
      slipBackdrop.addEventListener('click', function () {
        setMobilePanel(rightbar, slipToggle, null, null, false);
      });
    }
    if (leaguesToggle && leftbar && leagueNav) {
      leagueNav.addEventListener('click', function (event) {
        if (event.target.closest('.sb-league-tab')) {
          setMobilePanel(leftbar, leaguesToggle, null, null, false);
        }
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      closeBetResult();
      closeBetReview();
      closeBetHistory();
      if (leftbar) leftbar.classList.remove('is-mobile-open');
      if (rightbar) rightbar.classList.remove('is-mobile-open');
      if (slipBackdrop) slipBackdrop.hidden = true;
      document.body.classList.remove('sb-slip-popup-open');
      if (leaguesToggle) leaguesToggle.setAttribute('aria-expanded', 'false');
      if (slipToggle) slipToggle.setAttribute('aria-expanded', 'false');
      if (slipDock) slipDock.setAttribute('aria-expanded', 'false');
    });
    window.addEventListener('pageLoaded', function (event) {
      if (event.detail && event.detail.page === 'sportbet') {
        loadAll();
      } else {
        ['sbBetReviewModal', 'sbBetResultModal', 'sbBetHistoryModal'].forEach(function (id) {
          var modal = $(id);
          if (modal && modal.parentNode === document.body) modal.remove();
        });
        if (rightbar) rightbar.classList.remove('is-mobile-open');
        if (slipToggle) slipToggle.setAttribute('aria-expanded', 'false');
        if (slipDock) slipDock.setAttribute('aria-expanded', 'false');
        if (slipBackdrop) slipBackdrop.hidden = true;
        document.body.classList.remove('sb-slip-popup-open');
      }
    });
    window.setInterval(function () {
      loadAll();
      var historyModal = $('sbBetHistoryModal');
      if (historyModal && !historyModal.hidden && getSessionToken()) loadBetHistory();
    }, 10000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
