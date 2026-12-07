// Loads the catalog of in-app games that have working play routes.
(function () {
  'use strict';

  var GAMES_URL = '/api/virtual-casino/games';
  var games = [];
  var activeCategory = 'ALL';

  function $(id) { return document.getElementById(id); }

  function setStatus(state, text) {
    var status = $('vcStatus');
    var providerStatus = $('vcProviderStatus');
    if (status) status.textContent = text;
    if (providerStatus) {
      providerStatus.classList.remove('ok', 'error');
      if (state) providerStatus.classList.add(state);
      providerStatus.textContent = text.toUpperCase();
    }
  }

  function showEmpty(container, message, retry) {
    if (!container) return;
    container.replaceChildren();
    var empty = document.createElement('div');
    empty.className = 'vc-empty';
    empty.textContent = message;
    container.appendChild(empty);
    if (retry) {
      var button = document.createElement('button');
      button.className = 'vc-retry';
      button.type = 'button';
      button.textContent = 'RETRY';
      button.addEventListener('click', loadGames);
      container.appendChild(button);
    }
  }

  function renderCards(container, list) {
    if (!container) return;
    container.replaceChildren();
    list.forEach(function (game) {
      var route = String(game.route || '');
      if (!/^\/[a-z0-9/-]+$/i.test(route)) return;
      var card = document.createElement('a');
      card.className = 'vc-card';
      card.href = '#' + route;
      card.setAttribute('data-route', route);
      card.title = game.title;

      var icon = document.createElement('span');
      icon.className = 'vc-card-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = game.icon || '🎮';
      var title = document.createElement('h4');
      title.className = 'vc-card-title';
      title.textContent = game.title;
      var category = document.createElement('span');
      category.className = 'vc-card-category';
      category.textContent = game.category || 'Games';
      var provider = document.createElement('span');
      provider.className = 'vc-card-provider';
      provider.textContent = game.provider || 'Kasa Games';
      var play = document.createElement('span');
      play.className = 'vc-card-play';
      play.textContent = 'PLAY NOW';
      card.append(icon, title, category, provider, play);
      container.appendChild(card);
    });
    if (!container.children.length) showEmpty(container, 'No games in this category yet.');
  }

  function renderCategories() {
    var container = $('vcProviders');
    if (!container) return;
    var categories = Array.from(new Set(games.map(function (game) {
      return String(game.category || 'Games');
    }))).sort();
    container.replaceChildren();
    var all = [{ key: 'ALL', label: 'ALL GAMES' }].concat(categories.map(function (category) {
      return { key: category, label: category };
    }));
    all.forEach(function (category) {
      var tab = document.createElement('button');
      tab.className = 'vc-provider-tab' +
        (activeCategory === category.key ? ' active' : '');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(activeCategory === category.key));
      tab.setAttribute('data-category', category.key);
      tab.textContent = category.label;
      container.appendChild(tab);
    });
  }

  function renderGames() {
    var filtered = activeCategory === 'ALL' ? games : games.filter(function (game) {
      return String(game.category || 'Games') === activeCategory;
    });
    renderCards($('vcCards'), filtered);
    var featured = filtered.filter(function (game) { return game.featured === true; });
    var featuredSection = $('vcFeaturedSection');
    if (featuredSection) featuredSection.hidden = !featured.length;
    if ($('vcFeaturedCount')) $('vcFeaturedCount').textContent = String(featured.length);
    renderCards($('vcFeaturedCards'), featured);
    if ($('vcCount')) $('vcCount').textContent = String(filtered.length);
    if ($('vcProviderName')) $('vcProviderName').textContent = 'Playable in-app games';
    setStatus('ok', games.length + ' games ready');
  }

  function loadGames() {
    var cards = $('vcCards');
    if (!cards) return;
    setStatus(null, 'Loading games');
    cards.replaceChildren();
    fetch(GAMES_URL, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    })
      .then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok || !data.success || !Array.isArray(data.data)) {
            throw new Error(data.message || 'Could not load the game catalog.');
          }
          return data.data;
        });
      })
      .then(function (data) {
        games = data.filter(function (game) {
          return game && typeof game.title === 'string' &&
            typeof game.route === 'string';
        });
        if (!games.length) {
          showEmpty(cards, 'No playable games are available right now.');
          setStatus('error', 'No games available');
          return;
        }
        activeCategory = 'ALL';
        renderCategories();
        renderGames();
      })
      .catch(function (error) {
        console.error('[VIRTUAL CASINO] Could not load playable games:', error);
        showEmpty(cards, error.message || 'Could not load the game catalog.', true);
        setStatus('error', 'Catalog unavailable');
      });
  }

  function init() {
    loadGames();
    var providers = $('vcProviders');
    if (providers) {
      providers.addEventListener('click', function (event) {
        var tab = event.target.closest('[data-category]');
        if (!tab) return;
        activeCategory = tab.getAttribute('data-category');
        renderCategories();
        renderGames();
        var page = $('page-virtual-casino');
        var toggle = $('vcProvidersToggle');
        if (page && toggle && window.matchMedia('(max-width: 768px)').matches) {
          page.classList.remove('vc-providers-open');
          toggle.setAttribute('aria-expanded', 'false');
        }
      });
    }
    var providerToggle = $('vcProvidersToggle');
    var page = $('page-virtual-casino');
    if (providerToggle && page) {
      providerToggle.addEventListener('click', function () {
        var open = !page.classList.contains('vc-providers-open');
        page.classList.toggle('vc-providers-open', open);
        providerToggle.setAttribute('aria-expanded', String(open));
      });
    }
    var cards = $('vcCards');
    var featuredCards = $('vcFeaturedCards');
    [cards, featuredCards].forEach(function (container) {
      if (!container) return;
      container.addEventListener('click', function (event) {
        var card = event.target.closest('.vc-card');
        if (!card || !window.router) return;
        event.preventDefault();
        window.router.navigate(card.getAttribute('data-route'), true);
      });
    });
    window.addEventListener('pageLoaded', function (event) {
      if (event.detail && event.detail.page === 'virtual-casino') loadGames();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
