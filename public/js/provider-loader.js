// Provider Loader - Loads game cards for Sportbet and Virtual Casino menus
// from external providers. Falls back to local cached data when the provider
// endpoint is unreachable, so the menus still render offline.

(function () {
  'use strict';

  // ---- Provider endpoints -------------------------------------------------
  // Swap these URLs for the real provider hosts. The loader calls them with
  // a short timeout and falls back to the embedded catalogue below.
  var PROVIDER_ENDPOINTS = {
    'sport-prematch': {
      url: '/api/sport-prediction.php?action=getPublishedMatches&limit=12',
      fallbackUrl: 'https://example.com/api/sport-prematch',
      timeout: 5000
    },
    'virtual-casino': {
      url: '/api/virtual-football-api/games',
      fallbackUrl: 'https://example.com/api/virtual-casino-games',
      timeout: 5000
    }
  };

  // ---- Embedded fallback catalogues ---------------------------------------
  // Used when the provider endpoint cannot be reached. Each entry carries the
  // CSS class, icon, title and provider name the card renderer needs.
  var FALLBACK_CATALOGUES = {
    'sport-prematch': [
      { cls: 'sport-prematch', icon: '⚽', title: 'FOOTBALL', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🏀', title: 'BASKETBALL', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🎾', title: 'TENNIS', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🏐', title: 'VOLLEYBALL', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🏒', title: 'HOCKEY', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🏉', title: 'RUGBY', provider: 'Prematch' },
      { cls: 'sport-live', icon: '⚡', title: 'LIVE BET', provider: 'Inplay' },
      { cls: 'sport-virtual', icon: '🥅', title: 'VIRTUAL', provider: 'Virtual' },
      { cls: 'sport-prematch', icon: '🏆', title: 'TOURNAMENT', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🥊', title: 'BOXING', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🏎️', title: 'RACING', provider: 'Prematch' },
      { cls: 'sport-prematch', icon: '🏏', title: 'CRICKET', provider: 'Prematch' }
    ],
    'virtual-casino': [
      { cls: 'casino-jetx', icon: '🚀', title: 'JETX', provider: 'Smartsoft' },
      { cls: 'casino-plinko', icon: '🎯', title: 'PLINKO', provider: 'Spribe' },
      { cls: 'casino-goal', icon: '⚽', title: 'GOAL', provider: 'Spribe' },
      { cls: 'casino-aviatrix', icon: '✈️', title: 'AVIATRIX', provider: 'Aviatrix' },
      { cls: 'casino-dice', icon: '🎲', title: 'DICE', provider: 'Spribe' },
      { cls: 'casino-mines', icon: '💎', title: 'MINES', provider: 'Spribe' },
      { cls: 'casino-hi-lo', icon: '📈', title: 'HI-LO', provider: 'Spribe' },
      { cls: 'casino-roulette', icon: '🎰', title: 'ROULETTE', provider: 'Vplay' },
      { cls: 'casino-keno', icon: '🎱', title: 'KENO', provider: 'Vplay' },
      { cls: 'casino-bingo', icon: '🎰', title: 'BINGO', provider: 'Vplay' },
      { cls: 'casino-roulette', icon: '👑', title: 'SHAXTIMAN', provider: 'Vplay' },
      { cls: 'casino-keno', icon: 'ETB', title: 'LOSSBOSS', provider: 'Vplay' }
    ]
  };

  // ---- Helpers ------------------------------------------------------------

  function $(id) {
    return document.getElementById(id);
  }

  function showSkeletons(container, count) {
    var html = '';
    for (var i = 0; i < count; i++) {
      html += '<div class="site-provider-skeleton"></div>';
    }
    container.innerHTML = html;
  }

  function setStatus(statusEl, state, text) {
    if (!statusEl) return;
    statusEl.classList.remove('loading', 'error');
    if (state) statusEl.classList.add(state);
    var textEl = statusEl.querySelector('.status-text');
    if (textEl) textEl.textContent = text;
  }

  function renderError(container, statusEl, message) {
    setStatus(statusEl, 'error', 'ERROR');
    container.innerHTML =
      '<div class="site-provider-error">' +
        '<span class="error-icon">⚠️</span>' +
        '<div>' + (message || 'Provider unavailable') + '</div>' +
        '<button class="site-provider-retry" type="button">RETRY</button>' +
      '</div>';
    var retry = container.querySelector('.site-provider-retry');
    if (retry) {
      retry.addEventListener('click', function () {
        loadProvider(container, statusEl, container.getAttribute('data-provider'), true);
      });
    }
  }

  function renderCards(container, statusEl, games, providerKey) {
    if (!games || !games.length) {
      renderError(container, statusEl, 'No games found');
      return;
    }
    var html = '';
    games.forEach(function (game) {
      var cls = game.cls || game.class || '';
      var icon = game.icon || '🎮';
      var title = game.title || game.name || 'GAME';
      var provider = game.provider || 'Provider';
      var route = game.route || game.href || '#/spin-win';
      html +=
        '<a class="site-provider-card ' + cls + '" href="' + route + '" data-route="' + route + '" title="' + title + '">' +
          '<span class="site-provider-card-icon">' + icon + '</span>' +
          '<h4 class="site-provider-card-title">' + title + '</h4>' +
          '<span class="site-provider-card-provider">' + provider + '</span>' +
        '</a>';
    });
    container.innerHTML = html;
    setStatus(statusEl, null, games.length + ' GAMES');
  }

  function mapSportMatches(matches) {
    if (!Array.isArray(matches) || !matches.length) return null;
    var seen = {};
    var games = [];
    matches.forEach(function (m) {
      var sport = (m.sport || 'FOOTBALL').toUpperCase();
      var league = m.league_name || m.league || '';
      var key = sport + '|' + league;
      if (seen[key]) return;
      seen[key] = true;
      var cls = 'sport-prematch';
      if (m.status === 'live') cls = 'sport-live';
      else if (/virtual/i.test(sport)) cls = 'sport-virtual';
      games.push({
        cls: cls,
        icon: sportIcon(sport),
        title: sport,
        provider: league || 'Prematch',
        route: '#/sportbook'
      });
    });
    return games.length ? games : null;
  }

  function sportIcon(sport) {
    var s = String(sport || '').toLowerCase();
    if (s.indexOf('foot') >= 0) return '⚽';
    if (s.indexOf('basket') >= 0) return '🏀';
    if (s.indexOf('tennis') >= 0) return '🎾';
    if (s.indexOf('volley') >= 0) return '🏐';
    if (s.indexOf('hockey') >= 0) return '🏒';
    if (s.indexOf('rugby') >= 0) return '🏉';
    if (s.indexOf('virtual') >= 0) return '🥅';
    if (s.indexOf('box') >= 0) return '🥊';
    if (s.indexOf('race') >= 0) return '🏎️';
    if (s.indexOf('cricket') >= 0) return '🏏';
    return '⚽';
  }

  function mapCasinoGames(games) {
    if (!Array.isArray(games) || !games.length) return null;
    return games.map(function (g, i) {
      var fallback = FALLBACK_CATALOGUES['virtual-casino'][i % FALLBACK_CATALOGUES['virtual-casino'].length];
      return {
        cls: g.cls || g.class || fallback.cls,
        icon: g.icon || fallback.icon,
        title: g.title || g.name || fallback.title,
        provider: g.provider || fallback.provider,
        route: g.route || g.href || '#/spin-win'
      };
    });
  }

  // ---- Provider fetch with timeout ----------------------------------------

  function fetchProvider(endpoint, callback) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      callback(new Error('timeout'));
    }, endpoint.timeout);

    fetch(endpoint.url, { method: 'GET', credentials: 'same-origin' })
      .then(function (res) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!res.ok) throw new Error('http ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        callback(null, data);
      })
      .catch(function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        callback(err);
      });
  }

  // ---- Main loader --------------------------------------------------------

  function loadProvider(container, statusEl, providerKey, forceFallback) {
    if (!container) return;
    var endpoint = PROVIDER_ENDPOINTS[providerKey];
    showSkeletons(container, 8);
    setStatus(statusEl, 'loading', 'LOADING');

    if (forceFallback) {
      renderCards(container, statusEl, FALLBACK_CATALOGUES[providerKey], providerKey);
      return;
    }

    fetchProvider(endpoint, function (err, data) {
      var games = null;
      if (!err && data) {
        if (providerKey === 'sport-prematch') {
          games = mapSportMatches(Array.isArray(data) ? data : data.data);
        } else if (providerKey === 'virtual-casino') {
          games = mapCasinoGames(Array.isArray(data) ? data : data.data);
        }
      }
      if (games) {
        renderCards(container, statusEl, games, providerKey);
      } else {
        // Provider unreachable or shape unknown — fall back to the catalogue
        renderCards(container, statusEl, FALLBACK_CATALOGUES[providerKey], providerKey);
      }
    });
  }

  // ---- Menu open/close wiring ---------------------------------------------

  function setupMenu(menuId, btnId, panelId, cardsId, statusId, providerKey) {
    var menu = $(menuId);
    var btn = $(btnId);
    var panel = $(panelId);
    var cards = $(cardsId);
    var status = $(statusId);
    if (!menu || !btn || !panel) return;

    var loaded = false;

    function open() {
      closeAll();
      panel.classList.add('show');
      btn.classList.add('active');
      btn.setAttribute('aria-expanded', 'true');
      if (!loaded) {
        loaded = true;
        loadProvider(cards, status, providerKey, false);
      }
    }

    function toggle() {
      if (panel.classList.contains('show')) {
        close();
      } else {
        open();
      }
    }

    function close() {
      panel.classList.remove('show');
      btn.classList.remove('active');
      btn.setAttribute('aria-expanded', 'false');
    }

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggle();
    });

    panel.addEventListener('click', function (e) {
      e.stopPropagation();
    });

    menu._close = close;
  }

  function closeAll() {
    document.querySelectorAll('.site-provider-panel.show').forEach(function (p) {
      p.classList.remove('show');
    });
    document.querySelectorAll('.site-provider-btn.active').forEach(function (b) {
      b.classList.remove('active');
      b.setAttribute('aria-expanded', 'false');
    });
  }

  function init() {
    setupMenu('sportbetMenu', 'sportbetBtn', 'sportbetPanel', 'sportbetCards', 'sportbetStatus', 'sport-prematch');
    setupMenu('virtualcasinoMenu', 'virtualcasinoBtn', 'virtualcasinoPanel', 'virtualcasinoCards', 'virtualcasinoStatus', 'virtual-casino');

    document.addEventListener('click', function () {
      closeAll();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeAll();
    });

    // Preload both catalogues shortly after page load so the first open is instant
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', preload);
    } else {
      preload();
    }
  }

  function preload() {
    setTimeout(function () {
      var sportCards = $('sportbetCards');
      var sportStatus = $('sportbetStatus');
      var casinoCards = $('virtualcasinoCards');
      var casinoStatus = $('virtualcasinoStatus');
      if (sportCards) loadProvider(sportCards, sportStatus, 'sport-prematch', false);
      if (casinoCards) loadProvider(casinoCards, casinoStatus, 'virtual-casino', false);
    }, 300);
  }

  init();

  // Public API for the standalone loader page (provider-loader.html)
  window.ProviderLoader = {
    load: function (providerKey, onSuccess, onError) {
      var endpoint = PROVIDER_ENDPOINTS[providerKey];
      if (!endpoint) {
        if (onError) onError(new Error('unknown provider'));
        return;
      }
      fetchProvider(endpoint, function (err, data) {
        var games = null;
        if (!err && data) {
          if (providerKey === 'sport-prematch') {
            games = mapSportMatches(Array.isArray(data) ? data : data.data);
          } else if (providerKey === 'virtual-casino') {
            games = mapCasinoGames(Array.isArray(data) ? data : data.data);
          }
        }
        if (games) {
          if (onSuccess) onSuccess(games);
        } else {
          if (onError) onError(err || new Error('no games'));
        }
      });
    }
  };
})();
