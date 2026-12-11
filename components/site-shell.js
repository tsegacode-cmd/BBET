(function() {
  'use strict';

  let merchantRequestsAvailable = false;
  let walletBalanceSyncInFlight = false;

  const NAV_ROUTE_KEYS = {
    '/': 'home',
    '/home': 'home',
    '/bingo': 'bingo',
    '/speed-bingo': 'speed-bingo',
    '/spinwin': 'spin-win',
    '/spin-win': 'spin-win',
    '/spin-win-vr': 'spin-win-vr',
    '/leaderboard': 'leaderboard',
    '/sport-prediction': 'sport-prediction',
    '/sportbet': 'sportbet',
    '/virtual-casino': 'virtual-casino',
    '/slot-machine-casino': 'slot-machine-casino',
    '/lucky': 'lucky',
    '/fund': 'fund',
    '/keshkesh': 'keshkesh',
    '/fast-keno': 'fast-keno',
    '/red-keno': 'red-keno',
    '/redkeno': 'red-keno',
    '/boom-mines': 'boom-mines',
    '/virtual-football': 'virtual-football',
    '/virtual-sports': 'virtual-sports',
    '/virtuals': 'virtuals',
    '/plinko': 'plinko',
    '/plinko-cup': 'plinko-cup',
    '/ptop-game': 'ptop-game',
    '/minesweeper': 'minesweeper',
    '/referral': 'referral',
    '/referral-income': 'referral',
    '/family-earn': 'family-earn',
    '/how-to-play': 'how-to-play',
    '/promotions': 'promotions',
    '/free-gift': 'free-gift',
    '/free-spin': 'free-spin',
    '/bingo-bonus': 'bingo-bonus',
    '/daily-gift': 'daily-gift',
    '/cashback-bonus': 'cashback-bonus',
    '/promo-code': 'promo-code',
    '/levelbingo': 'level-bingo',
    '/level-bingo': 'level-bingo'
  };

  function getNavVisibility() {
    try {
      const saved = JSON.parse(localStorage.getItem('navVisibility') || '{}');
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
      if (!Object.prototype.hasOwnProperty.call(saved, 'virtual-football') &&
          Object.prototype.hasOwnProperty.call(saved, 'virtual-sports')) {
        saved['virtual-football'] = saved['virtual-sports'];
      }
      return saved;
    } catch (error) {
      console.error('[NAVIGATION] Could not read visibility settings:', error);
      return {};
    }
  }

  function getNavigationKey(element) {
    if (element.dataset.tab === 'family-earn' || element.dataset.content === 'family-earn') return 'family-earn';
    if (element.matches('.site-promotion-link, .site-promotion-menu-btn') ||
        element.dataset.action === 'promotions') return 'promotions';
    if (element.dataset.mobileAction === 'how-to-play' || element.id === 'helpBtn') return 'how-to-play';
    if (element.dataset.nav === 'profile') return 'profile';

    let route = element.dataset.route;
    if (!route && element.dataset.directPath) {
      const hashRoute = element.dataset.directPath.split('#')[1];
      route = hashRoute ? `/${hashRoute.replace(/^\/+/, '')}` : '';
    }
    if (!route) return '';
    route = route.split('?')[0].replace(/\/+$/, '') || '/';
    return NAV_ROUTE_KEYS[route] || '';
  }

  function setNavigationVisibility(element, visible) {
    const item = element.closest('li') || element;
    item.hidden = !visible;
    item.style.display = visible ? '' : 'none';
  }

  function applyNavigationVisibility() {
    const settings = getNavVisibility();
    document.querySelectorAll(
      '.site-nav-link, .site-secondary-link, .site-bottom-nav-item, .site-games-dropdown-item, .site-bonus-dropdown-item, .site-promotion-link, .site-promotion-menu-btn, .profile-tab[data-tab="family-earn"], .profile-tab-content[data-content="family-earn"], #helpBtn'
    ).forEach(element => {
      const key = getNavigationKey(element);
      if (key) setNavigationVisibility(element, settings[key] !== false);
    });

    const menuGroups = [
      ['#gamesMenu', 'games-menu'],
      ['#bonusMenu', 'bonus-menu'],
      ['#siteMobileMenuPanel [data-nav-group="games"]', 'games-menu'],
      ['#siteMobileMenuPanel [data-nav-group="bonus"]', 'bonus-menu']
    ];
    menuGroups.forEach(([selector, key]) => {
      document.querySelectorAll(selector).forEach(element => {
        const visible = settings[key] !== false;
        element.hidden = !visible;
        element.style.display = visible ? '' : 'none';
      });
    });
  }

  function removeDuplicateRouletteMenuItems() {
    const selectors = [
      '#gamesDropdown .site-games-dropdown-item[data-route="/spin-win-vr"]',
      '#siteMobileMenuPanel [data-nav-group="games"] .site-mobile-menu-link[data-route="/spin-win-vr"]'
    ];

    selectors.forEach(selector => {
      const items = document.querySelectorAll(selector);
      items.forEach((item, index) => {
        if (index > 0) item.remove();
      });
    });
  }

  function normalizeLevelBingoMenuItems() {
    const selectors = [
      '#bonusDropdown .site-bonus-dropdown-item[data-route="/levelbingo"]',
      '#siteMobileMenuPanel [data-nav-group="bonus"] .site-mobile-menu-link[data-route="/levelbingo"]',
      '.site-nav-link[data-route="/levelbingo"]'
    ];

    selectors.forEach(selector => {
      document.querySelectorAll(selector).forEach(item => {
        const label = item.querySelector('span');
        if (label && label.textContent && label.textContent.includes('Bingo')) {
          label.innerHTML = '🏆 <span data-translate="level_bingo">Level Bingo</span>';
        }
        const badge = item.querySelector('.site-new-badge');
        if (badge) {
          badge.textContent = 'NEW';
          badge.setAttribute('aria-label', 'New');
          syncNewBadge(item);
        }
      });
    });
  }

  function initSiteShell() {
    removeDuplicateRouletteMenuItems();
    normalizeLevelBingoMenuItems();
    applyNavigationVisibility();
    window.addEventListener('navVisibilityChanged', applyNavigationVisibility);
    window.addEventListener('storage', event => {
      if (event.key === 'navVisibility') applyNavigationVisibility();
    });
    listenForWalletVisibilityChanges();
    startPlayerActivityTracking();
    ensureUniversalTheme();
    updateActiveNavigation();
    updateSpPageBar();
    initThemeToggle();
    initGameThemeToggle();
    initLanguageSelect();
    initDepositButton();
    initMerchantIdFeature();
    initProfileButton();
    initRefreshButton();
    initHelpButton();
    initPromotionMenu();
    initBonusMenu();
    initGamesMenu();
    initMobileMenu();
    initSupportMenus();
    initMobileBetSlipButton();
    initBottomNav();
    initWalletProfileLinks();
    initNavLinks();
    listenForAuthChanges();
    listenForRouteChanges();
    initWalletBalanceSync();
    initWalletPrivacyObserver();
    initPlayerNotifications();
    initPromotionBadge();
    initGamePromotionCard();
    initWinnerNotifications();
    initReferralUpdateBadge();
    initMobileMenuUpdateCount();
    updateAuthButtons();
    positionMobileAuthButtons();
    
    // Handle window resize for mobile balance bar
    window.addEventListener('resize', handleMobileBalanceBar);
    handleMobileBalanceBar(); // Initial check
    window.setTimeout(positionMobileAuthButtons, 100);
  }

  function showWalletInsufficientDialog(message) {
    const dialog = document.getElementById('walletInsufficientDialog');
    const messageElement = document.getElementById('walletInsufficientMessage');
    if (!dialog || typeof dialog.showModal !== 'function') {
      window.alert(message);
      return;
    }
    messageElement.textContent = message;
    if (!dialog.open) dialog.showModal();
  }

  function initWalletBalanceSync() {
    if (document.documentElement.dataset.walletBalanceSyncInitialized === 'true') return;
    document.documentElement.dataset.walletBalanceSyncInitialized = 'true';
    const refresh = () => {
      if (!document.hidden) refreshWalletBalanceFromServer();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('authStateChanged', refresh);
    document.addEventListener('visibilitychange', refresh);
    window.setInterval(refresh, 15000);
    refresh();
  }

  async function refreshWalletBalanceFromServer() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    if (!token || walletBalanceSyncInFlight) return;
    walletBalanceSyncInFlight = true;
    try {
      const response = await fetch('/api/corepay/wallet/balance', {
        method: 'GET',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        if (response.status === 401) return;
        throw new Error(result.message || `Wallet refresh failed (${response.status})`);
      }
      const balance = Number(result.balance);
      if (!Number.isFinite(balance)) throw new Error('The server returned an invalid wallet balance.');
      const userId = String(result.userId);
      const sessionUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
      const localUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
      const currentUser = String(sessionUser.id || '') === userId ? sessionUser : localUser;
      if (String(currentUser.id || '') !== userId) return;
      currentUser.balance = balance;
      sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
      localStorage.setItem('currentUser', JSON.stringify(currentUser));
      if (window.universalWallet) window.universalWallet.setBalance(balance);
      else syncWalletDisplays();
      window.dispatchEvent(new Event('walletUpdated'));
    } catch (error) {
      console.error('Could not refresh customer wallet balance:', error.message);
    } finally {
      walletBalanceSyncInFlight = false;
    }
  }

  let playerActivityTimer = null;
  function stopPlayerActivityTracking() {
    if (playerActivityTimer) {
      window.clearInterval(playerActivityTimer);
      playerActivityTimer = null;
    }
  }

  function getActivityLocation() {
    const path = window.location.pathname.toLowerCase();
    const gameNames = [
      ['fast-keno', 'Fast Keno'],
      ['red-keno', 'Red Keno'],
      ['speed-bingo', 'Speed Bingo'],
      ['virtual football', 'Virtual Football'],
      ['virtual-football', 'Virtual Football'],
      ['spinwin', 'Spin Win'],
      ['bingo', 'Bingo'],
      ['keshkesh', 'Kesh Kesh'],
      ['keno', 'Keno'],
      ['lottery', 'Lottery'],
      ['lucky', 'Lucky Draw']
    ];
    const match = gameNames.find(([slug]) => path.includes(slug));
    return match ? match[1] : 'Lobby';
  }

  function startPlayerActivityTracking() {
    const user = readCurrentUser();
    const loggedIn = localStorage.getItem('isLoggedIn') === 'true' ||
      sessionStorage.getItem('isLoggedIn') === 'true';
    if (!loggedIn || !user || user.id == null) {
      stopPlayerActivityTracking();
      return;
    }

    const userId = String(user.id);
    const ping = async function() {
      const currentUser = readCurrentUser();
      const stillLoggedIn = localStorage.getItem('isLoggedIn') === 'true' ||
        sessionStorage.getItem('isLoggedIn') === 'true';
      if (!stillLoggedIn || !currentUser || String(currentUser.id) !== userId) {
        stopPlayerActivityTracking();
        return;
      }
      const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
      if (!token) return;
      try {
        const response = await fetch('/api/activity/ping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ game: getActivityLocation() })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.message || `Activity ping failed (HTTP ${response.status}).`);
        }
      } catch (error) {
        console.error('Could not update the player activity session:', error.message);
      }
    };

    if (playerActivityTimer) return;
    ping();
    playerActivityTimer = window.setInterval(ping, 20000);
  }

  function readCurrentUser() {
    for (const storage of [sessionStorage, localStorage]) {
      try {
        const raw = storage.getItem('currentUser') || storage.getItem('kasaGamesUser');
        if (raw) {
          const user = JSON.parse(raw);
          if (user && user.id != null) return user;
        }
      } catch (error) {
        console.warn('Could not read the signed-in player for activity tracking:', error);
      }
    }
    return null;
  }

  function ensureUniversalTheme() {
    if (window.applyUniversalTheme || document.querySelector('script[src*="universal-theme.js"]')) return;

    const script = document.createElement('script');
    script.src = '/public/js/universal-theme.js?v=20261112180000';
    script.addEventListener('error', function() {
      console.error('Unable to load the shared theme controller.');
    });
    document.head.appendChild(script);
  }

  function readSavedWalletVisibility() {
    const candidates = [
      sessionStorage.getItem('walletBalanceVisible'),
      localStorage.getItem('walletBalanceVisible')
    ];
    for (const value of candidates) {
      if (value === 'true' || value === 'false') return value === 'true';
    }
    return null;
  }

  function persistWalletVisibility(visible) {
    const value = String(Boolean(visible));
    try { sessionStorage.setItem('walletBalanceVisible', value); } catch (error) {}
    try { localStorage.setItem('walletBalanceVisible', value); } catch (error) {}
  }

  function formatNavBalance(balance, visible) {
    if (window.universalWallet) {
      return window.universalWallet.formatBalance(balance, visible);
    }
    const formatted = Number(balance).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return 'ETB ' + (visible ? formatted : formatted.replace(/\d/g, '•'));
  }

  function getWalletVisibility() {
    const storedVisible = readSavedWalletVisibility();
    const walletVisibility = storedVisible !== null
      ? storedVisible
      : window.universalWallet && typeof window.universalWallet.visible === 'boolean'
        ? window.universalWallet.visible
        : Boolean(window.navBalanceVisible || window.balanceVisible);
    const resolved = Boolean(walletVisibility);
    window.navBalanceVisible = resolved;
    window.balanceVisible = resolved;
    if (window.universalWallet) {
      window.universalWallet.visible = resolved;
    }
    persistWalletVisibility(resolved);
    return resolved;
  }

  function setWalletVisibility(nextVisible, options = {}) {
    const visible = Boolean(nextVisible);
    const shouldDispatch = options.dispatch !== false;
    const shouldSync = options.sync !== false;

    window.navBalanceVisible = visible;
    window.balanceVisible = visible;
    if (window.universalWallet) {
      window.universalWallet.visible = visible;
    }
    persistWalletVisibility(visible);

    if (shouldSync) {
      syncWalletDisplays();
    }

    if (shouldDispatch) {
      window.dispatchEvent(new CustomEvent('wallet-visibility-changed', {
        detail: { visible }
      }));
    }

    return visible;
  }

  window.setWalletVisibility = function(visible) {
    return setWalletVisibility(visible);
  };

  function applyWalletToggleButtonState(button, visible) {
    if (!button) return;

    const isTextToggle = button.id === 'balanceToggleBtn' || button.id === 'mobileBalanceToggleBtn';
    const eyeIcon = visible
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.8M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 3.1-.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
    const labelText = visible ? 'Hide balance' : 'Show balance';

    if (isTextToggle) {
      button.textContent = visible ? '👁 Hide' : '👁 Show';
    } else {
      button.innerHTML = eyeIcon;
    }
    button.setAttribute('aria-pressed', String(visible));
    button.setAttribute('aria-label', labelText);
    button.title = labelText;
  }

  function handleWalletVisibilityClick(event) {
    const target = event.target;
    const toggle = target instanceof Element ? target.closest('#navBalanceToggle, [data-wallet-visibility], #balanceToggleBtn, #mobileBalanceToggleBtn') : null;
    if (!toggle) return;

    event.preventDefault();
    event.stopPropagation();
    setWalletVisibility(!getWalletVisibility());
  }

  function listenForWalletVisibilityChanges() {
    if (document.documentElement.dataset.walletVisibilityHandlerAttached === 'true') return;
    document.documentElement.dataset.walletVisibilityHandlerAttached = 'true';
    document.addEventListener('click', handleWalletVisibilityClick);
    window.addEventListener('wallet-visibility-changed', event => {
      if (event.detail && typeof event.detail.visible === 'boolean') {
        setWalletVisibility(event.detail.visible, { dispatch: false });
      }
    });
  }

  function syncNewBadge(item) {
    const badge = item.querySelector('.site-new-badge');
    if (!badge) return;

    const id = item.getAttribute('data-new-id');
    const version = item.getAttribute('data-new-version') || '1';
    try {
      badge.hidden = !item.hasAttribute('data-always-show-new') &&
        localStorage.getItem(`gobezMenuSeen:${id}`) === version;
      item.classList.toggle('has-new-update', !badge.hidden);
    } catch (error) {
      console.warn('Could not read the saved new-menu badge state:', error);
    }
  }

  function markNewBadgeSeen(item) {
    if (item.hasAttribute('data-always-show-new')) return;
    const id = item.getAttribute('data-new-id');
    const badge = item.querySelector('.site-new-badge');
    if (!id || !badge || badge.hidden) return;

    const version = item.getAttribute('data-new-version') || '1';
    try {
      localStorage.setItem(`gobezMenuSeen:${id}`, version);
      document.querySelectorAll('[data-new-id]').forEach(candidate => {
        if (candidate.getAttribute('data-new-id') === id) {
          const candidateBadge = candidate.querySelector('.site-new-badge');
          if (candidateBadge) {
            candidateBadge.hidden = true;
            candidate.classList.remove('has-new-update');
          }
        }
      });
    } catch (error) {
      console.error('Could not save the new-menu badge state:', error);
    }
  }

  window.formatWalletBalance = function(balance, visible) {
    return formatNavBalance(balance, typeof visible === 'boolean' ? visible : getWalletVisibility());
  };

  function syncWalletDisplays() {
    const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
    const balance = isLoggedIn ? Number(currentUser.balance) || 0 : 0;
    const visible = getWalletVisibility();
    window.balanceVisible = visible;
    if (window.universalWallet) {
      window.universalWallet.visible = visible;
    }
    document.querySelectorAll('[data-wallet-display], #universalWalletDisplay, #navBalanceAmount, #walletBalance, #walletAmount, .balance-amount, .user-balance')
      .forEach(element => {
        const formatted = formatNavBalance(balance, visible);
        const displayValue = ['walletBalance', 'walletAmount'].includes(element.id) ? formatted.replace(/^ETB\s+/, '') : formatted;
        if (element.textContent !== displayValue) element.textContent = displayValue;
      });
    document.querySelectorAll('#navBalanceToggle, [data-wallet-visibility]').forEach(toggle => {
      applyWalletToggleButtonState(toggle, visible);
      toggle.setAttribute('aria-pressed', String(visible));
      toggle.setAttribute('aria-label', visible ? 'Hide balance' : 'Show balance');
      toggle.title = visible ? 'Hide balance' : 'Show balance';
      toggle.style.background = visible ? '#ffffff' : '#fff3a6';
    });
    ['balanceToggleBtn', 'mobileBalanceToggleBtn'].forEach(id => {
      const toggle = document.getElementById(id);
      if (toggle) applyWalletToggleButtonState(toggle, visible);
    });
  }

  function initWalletPrivacyObserver() {
    const walletSelector = '[data-wallet-display], #universalWalletDisplay, #navBalanceAmount, #walletBalance, #walletAmount, .balance-amount, .user-balance';
    let syncScheduled = false;
    const observer = new MutationObserver(records => {
      const walletChanged = records.some(record => {
        const target = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
        return (target && target.nodeType === Node.ELEMENT_NODE &&
          (target.matches(walletSelector) || target.closest(walletSelector))) ||
          Array.from(record.addedNodes).some(node =>
            node.nodeType === Node.ELEMENT_NODE &&
            (node.matches(walletSelector) || node.querySelector(walletSelector))
          );
      });

      if (!walletChanged || syncScheduled) return;
      syncScheduled = true;
      requestAnimationFrame(() => {
        syncScheduled = false;
        syncWalletDisplays();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    syncWalletDisplays();
  }

  function handleMobileBalanceBar() {
    positionMobileAuthButtons();
    const mobileBalanceBar = document.querySelector('.mobile-balance-bar');
    if (mobileBalanceBar) {
      mobileBalanceBar.style.display = window.innerWidth <= 768 ? 'block' : 'none';
    }
    // Also update balance-actions visibility (hide on mobile, show on desktop)
    updateBalanceActionsVisibility();
  }

  function positionMobileAuthButtons() {
    const container = document.getElementById('authButtonsContainer');
    const topbarActions = document.querySelector('.site-topbar-actions');
    const desktopActions = document.querySelector('.site-nav-right');
    if (!container || !topbarActions || !desktopActions) return;

    const mobileMenu = document.querySelector('.site-mobile-menu');
    if (window.innerWidth <= 768) {
      const secondaryRight = document.querySelector('.site-secondary-right');
      const languageSelect = secondaryRight && secondaryRight.querySelector('#langSelect');
      const menuControls = document.getElementById('siteMobileMenuControls');
      const mobileActions = document.getElementById('siteMobileMenuActions');
      const themePicker = document.getElementById('themeBtn')?.closest('.site-theme-picker');
      const depositButton = topbarActions.querySelector('#depositBtn');
      if (mobileMenu && mobileMenu.parentElement !== topbarActions) {
        topbarActions.appendChild(mobileMenu);
      }
      if (themePicker && themePicker.parentElement !== topbarActions) {
        topbarActions.insertBefore(themePicker, topbarActions.querySelector('.site-wallet') || mobileMenu || null);
      } else if (themePicker) {
        const wallet = topbarActions.querySelector('.site-wallet');
        if (wallet && themePicker.nextElementSibling !== wallet) {
          topbarActions.insertBefore(themePicker, wallet);
        }
      }
      if (menuControls) {
        if (depositButton && depositButton.parentElement !== menuControls) {
          menuControls.insertBefore(depositButton, document.getElementById('siteMobileBetSlipBtn'));
        }
        const betSlipButton = document.getElementById('siteMobileBetSlipBtn');
        if (betSlipButton && betSlipButton.parentElement !== menuControls) {
          menuControls.appendChild(betSlipButton);
        }
        if (languageSelect && languageSelect.parentElement !== menuControls) {
          menuControls.appendChild(languageSelect);
        }
        if (container.parentElement !== menuControls) {
          menuControls.appendChild(container);
        }
      }
      const notificationButton = container.querySelector('#siteNotificationButton');
      if (mobileActions && notificationButton && notificationButton.parentElement !== mobileActions) {
        mobileActions.appendChild(notificationButton);
      }
    } else {
      const desktopNav = document.querySelector('.site-primary-nav');
      const secondaryRight = document.querySelector('.site-secondary-right');
      const themePicker = document.getElementById('themeBtn')?.closest('.site-theme-picker');
      const languageAnchor = secondaryRight && secondaryRight.querySelector('[data-referral-updates]');
      const notificationButton = container.querySelector('#siteNotificationButton') ||
        document.getElementById('siteNotificationButton');
      if (mobileMenu && secondaryRight && mobileMenu.parentElement !== secondaryRight) {
        secondaryRight.appendChild(mobileMenu);
      }
      if (notificationButton && notificationButton.parentElement !== container) {
        container.insertBefore(notificationButton, container.querySelector('.site-wallet') || container.querySelector('#profileBtn') || null);
      }
      if (themePicker && themePicker.parentElement !== topbarActions) {
        topbarActions.insertBefore(themePicker, topbarActions.querySelector('#depositBtn') || null);
      }
      const depositButton = document.getElementById('depositBtn');
      if (depositButton && depositButton.parentElement !== topbarActions) {
        if (themePicker) themePicker.after(depositButton);
        else topbarActions.appendChild(depositButton);
      }
      const languageSelect = document.getElementById('langSelect');
      if (languageSelect && secondaryRight && languageSelect.parentElement !== secondaryRight) {
        secondaryRight.insertBefore(languageSelect, languageAnchor || null);
      }
      if (desktopNav && container.parentElement !== desktopNav) {
        desktopNav.append(container);
      }
    }

    positionMobileWallet(container);
  }

  function positionMobileWallet(container) {
    const wallet = document.querySelector('.site-wallet');
    const secondaryBar = document.querySelector('.site-secondary-bar');
    const isMobile = window.innerWidth <= 768;

    if (secondaryBar) {
      const secondaryRight = secondaryBar.querySelector('.site-secondary-right');
      secondaryBar.classList.toggle('has-site-wallet', Boolean(
        wallet && isMobile && wallet.parentElement === secondaryRight
      ));
    }
    document.documentElement.style.removeProperty('--shell-secondary-h');
    if (wallet && isMobile) {
      document.documentElement.style.setProperty('--shell-secondary-h', '34px');
    }

    if (!wallet || !secondaryBar) return;

    if (isMobile) {
      const topbarActions = document.querySelector('.site-topbar-actions');
      const mobileMenu = document.querySelector('.site-mobile-menu');
      if (topbarActions && mobileMenu && mobileMenu.parentElement === topbarActions) {
        topbarActions.insertBefore(wallet, mobileMenu);
      } else if (topbarActions && wallet.parentElement !== topbarActions) {
        topbarActions.appendChild(wallet);
      }
    } else if (container && wallet.parentElement !== container) {
      container.insertBefore(wallet, container.querySelector('#profileBtn') || null);
    }
  }

  function updateSpPageBar() {
    const route = window.location.hash.slice(1) || '/';
    const bar = document.getElementById('spPageBar');
    if (bar) {
      bar.hidden = route !== '/sport-prediction';
    }
  }

  function updateBalanceActionsVisibility() {
    const balanceActions = document.querySelector('.balance-actions');
    if (balanceActions) {
      balanceActions.style.display = window.innerWidth <= 768 ? 'none' : 'flex';
    }
  }

  let notificationCountRequest = false;
  let notificationCountTimer = null;
  const promotionSeenStorageKey = 'gobezSeenPromotionIds';
  let promotionBadgeRequest = false;

  function getPromotionId(promotion) {
    if (promotion && promotion.id != null) return String(promotion.id);
    return JSON.stringify([
      String(promotion && promotion.title || ''),
      String(promotion && promotion.created_at || ''),
      String(promotion && promotion.start_date || '')
    ]);
  }

  function readSeenPromotionIds() {
    try {
      const saved = localStorage.getItem(promotionSeenStorageKey);
      if (!saved) return [];
      const ids = JSON.parse(saved);
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
        throw new Error('Stored promotion IDs are invalid.');
      }
      return ids;
    } catch (error) {
      console.warn('Unable to read seen promotions:', error);
      return [];
    }
  }

  function updatePromotionBadge(count) {
    const newCount = Math.max(0, Number(count) || 0);
    const promotionButton = document.getElementById('sitePromotionBtn');
    if (promotionButton) {
      promotionButton.classList.toggle('site-promotion-has-new', newCount > 0);
    }
    document.querySelectorAll('.site-promotion-new-badge').forEach(badge => {
      badge.hidden = newCount === 0;
      badge.textContent = badge.classList.contains('site-mobile-update-count')
        ? (newCount > 99 ? '99+' : String(newCount))
        : 'NEW';
      badge.title = newCount ? `${newCount} new promotion${newCount === 1 ? '' : 's'}` : '';
      const link = badge.closest('.site-promotion-link');
      if (link) {
        link.setAttribute('aria-label', newCount
          ? `Promotions, ${newCount} new`
          : 'Promotions');
      }
    });
  }

  async function refreshPromotionBadge() {
    if (promotionBadgeRequest || !document.querySelector('.site-promotion-new-badge')) return;
    promotionBadgeRequest = true;
    try {
      const response = await fetch('/api/promotions', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success || !Array.isArray(result.data)) {
        throw new Error(result.error || `Promotions request failed (${response.status}).`);
      }
      const seenIds = new Set(readSeenPromotionIds());
      const newCount = result.data
        .filter(promotion => promotion.type !== 'scrolling')
        .filter(promotion => !seenIds.has(getPromotionId(promotion)))
        .length;
      updatePromotionBadge(newCount);
    } catch (error) {
      console.error('Unable to refresh the new-promotion badge:', error);
    } finally {
      promotionBadgeRequest = false;
    }
  }

  function markPromotionsSeen(promotions) {
    const seenIds = Array.from(new Set(promotions.map(getPromotionId)));
    try {
      localStorage.setItem(promotionSeenStorageKey, JSON.stringify(seenIds));
    } catch (error) {
      console.error('Unable to save seen promotions:', error);
    }
    updatePromotionBadge(0);
  }

  function initReferralUpdateBadge() {
      const referralLinks = document.querySelectorAll('[data-referral-updates]');
      if (!referralLinks.length) return;
      const badges = Array.from(referralLinks, link => link.querySelector('.site-new-badge')).filter(Boolean);
      let requestInProgress = false;
      const refresh = async () => {
        if (requestInProgress) return;
        let currentUser;
        let token;
        try {
          currentUser = readCurrentUser();
          token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        } catch (error) {
          console.error('Could not read the signed-in user for referral updates:', error);
          return;
        }
        if (!currentUser || !token) {
          badges.forEach(badge => { badge.hidden = true; });
          return;
        }

        requestInProgress = true;
        try {
          const response = await fetch('/api/referrals/me', {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
          });
          const result = await response.json();
          if (!response.ok || !result.success || !result.summary) {
            throw new Error(result.message || `Referral update check failed (HTTP ${response.status}).`);
          }

          const snapshot = {
            invited: Number(result.summary.invited) || 0,
            earned: Number(result.summary.earned) || 0
          };
          const userKey = String(currentUser.id);
          const snapshotKey = `gobezReferralSeen:${userKey}`;
          const pendingKey = `gobezReferralPending:${userKey}`;
          const latestKey = `gobezReferralLatest:${userKey}`;
          let lastSeen = null;
          try {
            const savedSnapshot = localStorage.getItem(snapshotKey);
            lastSeen = savedSnapshot ? JSON.parse(savedSnapshot) : null;
            localStorage.setItem(latestKey, JSON.stringify(snapshot));
            if (lastSeen === null) {
              localStorage.setItem(snapshotKey, JSON.stringify(snapshot));
            } else if (lastSeen.invited !== snapshot.invited || lastSeen.earned !== snapshot.earned) {
              localStorage.setItem(pendingKey, 'true');
            }
            badges.forEach(badge => { badge.hidden = localStorage.getItem(pendingKey) !== 'true'; });
          } catch (error) {
            console.error('Could not update the referral activity badge:', error);
          }
        } catch (error) {
          console.error('Could not check for new referral activity:', error);
        } finally {
          requestInProgress = false;
        }
      };

      referralLinks.forEach(referralLink => {
        referralLink.addEventListener('click', () => {
          const currentUser = readCurrentUser();
          if (!currentUser) return;
          const userKey = String(currentUser.id);
          try {
            const latest = localStorage.getItem(`gobezReferralLatest:${userKey}`);
            if (latest) localStorage.setItem(`gobezReferralSeen:${userKey}`, latest);
            localStorage.removeItem(`gobezReferralPending:${userKey}`);
            badges.forEach(badge => { badge.hidden = true; });
          } catch (error) {
            console.error('Could not mark referral activity as seen:', error);
          }
        });
      });

      refresh();
      window.addEventListener('focus', refresh);
      window.addEventListener('storage', event => {
        if (event.key === 'isLoggedIn' || event.key === 'currentUser' || event.key === 'appSessionToken') refresh();
      });
      window.setInterval(refresh, 60000);
  }

  function initPromotionBadge() {
    if (document.documentElement.dataset.promotionBadgeInitialized === 'true') return;
    document.documentElement.dataset.promotionBadgeInitialized = 'true';
    refreshPromotionBadge();
    window.addEventListener('focus', refreshPromotionBadge);
    window.addEventListener('promotionPublished', refreshPromotionBadge);
    window.addEventListener('storage', event => {
      if (event.key === 'promotionPublishedAt' || event.key === promotionSeenStorageKey) {
        refreshPromotionBadge();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshPromotionBadge();
    });
    window.setInterval(refreshPromotionBadge, 60000);
  }

  function initGamePromotionCard() {
    const popupKinds = [
      { style: 'fullscreen', id: 'siteGamePromotionCard' },
      { style: 'corner', id: 'siteCampaignPromotionCard' }
    ];
    const dismissed = {
      home: { fullscreen: false, corner: false },
      login: { fullscreen: false, corner: false }
    };
    const activeTriggers = { fullscreen: [], corner: [] };
    const activePromotions = { fullscreen: [], corner: [] };
    const activeIndexes = { fullscreen: 0, corner: 0 };
    const audioPlayers = { fullscreen: null, corner: null };
    const popupTimers = { fullscreen: null, corner: null };
    let cachedPromotions = null;
    let promotionsRequest = null;
    let wasHome = isHomeRoute();

    function isHomeRoute(route) {
      const pathname = window.location.pathname.toLowerCase();
      const isHomeDocument = ['/', '/index.html', '/home', '/home/', '/home/index.html'].includes(pathname);
      if (!isHomeDocument) return false;
      const currentRoute = String(route || window.location.hash.slice(1) || '/').replace(/^#/, '').toLowerCase();
      return ['', '/', '/home', 'home'].includes(currentRoute);
    }

    function loadPromotions() {
      if (cachedPromotions) return Promise.resolve(cachedPromotions);
      if (!promotionsRequest) {
        promotionsRequest = fetch('/api/promotions', { cache: 'no-store' })
          .then(async response => {
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.data)) {
              throw new Error(result.error || `Campaign request failed (HTTP ${response.status}).`);
            }
            cachedPromotions = result.data;
            return cachedPromotions;
          })
          .catch(error => {
            promotionsRequest = null;
            throw error;
          });
      }
      return promotionsRequest;
    }

    function refreshPromotions() {
      cachedPromotions = null;
      promotionsRequest = null;
      if (isHomeRoute()) showPopups(['home']);
    }

    function stopPopupMedia(style) {
      const audio = audioPlayers[style];
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audioPlayers[style] = null;
      }
    }

    function removePopup(kind, markDismissed) {
      const popup = document.getElementById(kind.id);
      if (popupTimers[kind.style]) {
        window.clearTimeout(popupTimers[kind.style]);
        popupTimers[kind.style] = null;
      }
      stopPopupMedia(kind.style);
      if (popup) popup.remove();
      if (markDismissed) {
        activeTriggers[kind.style].forEach(trigger => {
          dismissed[trigger][kind.style] = true;
        });
      }
      activeTriggers[kind.style] = [];
      activePromotions[kind.style] = [];
      activeIndexes[kind.style] = 0;
    }

    function safePopupImage(value) {
      if (typeof value !== 'string' || !value.trim()) return '';
      const source = value.trim();
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(source)) return source;
      try {
        const url = new URL(source, window.location.origin);
        return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
      } catch (error) {
        return '';
      }
    }

    function safePopupSound(value) {
      if (typeof value !== 'string' || !value.trim()) return '';
      const source = value.trim();
      if (/^data:audio\/[a-z0-9.+-]+;base64,/i.test(source)) return source;
      try {
        const url = new URL(source, window.location.origin);
        return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
      } catch (error) {
        return '';
      }
    }

    function popupColor(value, fallback) {
      return /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
    }

    function themeColor(names, fallback) {
      const styles = getComputedStyle(document.documentElement);
      for (const name of names) {
        const value = styles.getPropertyValue(name).trim();
        if (value && window.CSS && CSS.supports('color', value)) return value;
      }
      return fallback;
    }

    function applyPopupColors(popup, slide) {
      const background = popupColor(slide.popup_background_color, themeColor(['--theme-surface', '--shell-card'], '#851e2d'));
      const text = popupColor(slide.popup_text_color, themeColor(['--theme-text', '--shell-text'], '#ffffff'));
      const border = popupColor(slide.scrolling_background_color, themeColor(['--theme-accent', '--shell-accent'], '#ffb4bc'));
      popup.style.setProperty('--campaign-popup-bg', background);
      popup.style.setProperty('--campaign-popup-text', text);
      popup.style.setProperty('--campaign-popup-border', border);
      popup.style.setProperty('background-color', background, 'important');
      popup.style.setProperty('background-image', 'none', 'important');
      popup.style.setProperty('color', text, 'important');
      const content = popup.querySelector('.site-game-promotion-content');
      if (content) content.style.setProperty('background-color', background, 'important');
    }

    function safePopupMessageLink(value) {
      const link = String(value || '').trim();
      if (!link || /\s/.test(link)) return null;
      if (!/^https?:\/\/[^\s]+$/i.test(link) &&
          !/^\/(?!\/)[^\s]*$/.test(link) &&
          !/^#[^\s]*$/.test(link)) return null;
      try {
        const destination = new URL(link, window.location.origin);
        return ['http:', 'https:'].includes(destination.protocol) ? destination : null;
      } catch (error) {
        return null;
      }
    }

    function setPopupMessage(messageElement, slide) {
      const message = String(slide.message || '');
      const linkText = String(slide.message_link_text || '').trim();
      const destination = safePopupMessageLink(slide.message_link_url);
      messageElement.replaceChildren();
      if (!linkText || !destination) {
        messageElement.textContent = message.split('{{link}}').join('');
        return;
      }
      const appendLink = () => {
        const link = document.createElement('a');
        link.className = 'site-game-promotion-message-link';
        link.href = destination.href;
        link.textContent = linkText;
        if (destination.origin !== window.location.origin) {
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        messageElement.appendChild(link);
      };
      const parts = message.split('{{link}}');
      if (parts.length === 1) {
        messageElement.appendChild(document.createTextNode(message));
        if (message.trim() && !/\s$/.test(message)) messageElement.appendChild(document.createTextNode(' '));
        appendLink();
        return;
      }
      parts.forEach((part, index) => {
        if (part) messageElement.appendChild(document.createTextNode(part));
        if (index < parts.length - 1) appendLink();
      });
    }

    function renderPopupSlide(kind, popup, slide, index) {
      if (popupTimers[kind.style]) {
        window.clearTimeout(popupTimers[kind.style]);
        popupTimers[kind.style] = null;
      }
      const title = popup.querySelector('.site-game-promotion-title');
      const headerTitle = popup.querySelector('.site-game-promotion-header-title');
      const message = popup.querySelector('.site-game-promotion-message');
      const image = popup.querySelector('.site-game-promotion-image');
      const play = popup.querySelector('.site-game-promotion-play');
      const counter = popup.querySelector('.site-game-promotion-counter');
      const previous = popup.querySelector('.site-game-promotion-previous');
      const next = popup.querySelector('.site-game-promotion-next');
      const soundButton = popup.querySelector('.site-game-promotion-sound');
      const promotions = activePromotions[kind.style];
      applyPopupColors(popup, slide);
      const fallbackTitle = kind.style === 'corner' ? 'Campaign update' : 'Special promotion';
      const publishedTitle = String(slide.title || '').trim() || fallbackTitle;
      title.textContent = publishedTitle;
      headerTitle.textContent = publishedTitle;
      setPopupMessage(message, slide);
      const imageSource = safePopupImage(slide.image);
      image.hidden = !imageSource;
      if (imageSource) image.src = imageSource;
      else image.removeAttribute('src');

      let destination = null;
      if (typeof slide.button_link === 'string' && slide.button_link.trim() && slide.button_link.trim() !== '#') {
        try {
          destination = new URL(slide.button_link.trim(), window.location.origin);
          if (!['http:', 'https:'].includes(destination.protocol)) destination = null;
        } catch (error) {
          console.error('Skipping an invalid campaign popup destination:', error);
        }
      }
      play.hidden = !destination;
      if (destination) {
        play.href = destination.href;
        play.textContent = slide.button_text || 'View Promotion';
        play.target = destination.origin === window.location.origin ? '' : '_blank';
        play.rel = destination.origin === window.location.origin ? '' : 'noopener noreferrer';
      }
      counter.textContent = `${index + 1} / ${promotions.length}`;
      previous.hidden = promotions.length < 2;
      next.hidden = promotions.length < 2;
      soundButton.hidden = !safePopupSound(slide.sound);
      soundButton.textContent = '🔊 Mute sound';

      stopPopupMedia(kind.style);
      const soundSource = safePopupSound(slide.sound);
      if (soundSource) {
        const slideAudio = new Audio(soundSource);
        audioPlayers[kind.style] = slideAudio;
        slideAudio.autoplay = true;
        slideAudio.preload = 'auto';
        slideAudio.volume = 1;
        slideAudio.muted = false;
        slideAudio.play().then(() => {
          if (audioPlayers[kind.style] === slideAudio && popup.isConnected) {
            popup.querySelector('.site-game-promotion-sound').textContent = '🔊 Mute sound';
          }
        }).catch(error => {
          if (!['NotAllowedError', 'AbortError'].includes(error.name)) {
            console.warn('Campaign sound could not autoplay:', error);
          }
          if (audioPlayers[kind.style] === slideAudio && popup.isConnected) {
            popup.querySelector('.site-game-promotion-sound').textContent = '🔊 Mute sound';
          }
        });
      }

      if (kind.style === 'fullscreen' && promotions.length > 1 && isEnabled(slide.popup_auto_slide)) {
        const configuredInterval = Number(slide.popup_slide_interval);
        const intervalSeconds = Number.isInteger(configuredInterval) && configuredInterval >= 3 && configuredInterval <= 120
          ? configuredInterval
          : 12;
        popupTimers[kind.style] = window.setTimeout(() => {
          if (!popup.isConnected || activePromotions[kind.style].length < 2) return;
          activeIndexes[kind.style] = (activeIndexes[kind.style] + 1) % activePromotions[kind.style].length;
          renderPopupSlide(kind, popup, activePromotions[kind.style][activeIndexes[kind.style]], activeIndexes[kind.style]);
        }, intervalSeconds * 1000);
      }
    }

    function updateOpenPromotionThemeColors() {
      popupKinds.forEach(kind => {
        const popup = document.getElementById(kind.id);
        const promotions = activePromotions[kind.style];
        const slide = promotions && promotions[activeIndexes[kind.style]];
        if (!popup || !slide) return;
        applyPopupColors(popup, slide);
      });
    }

    window.addEventListener('themeChanged', updateOpenPromotionThemeColors);

    function isEnabled(value) {
      return value == null || value === true || value === 1 || value === '1';
    }

    function isEligible(item, kind, triggers) {
      if (!item || (item.type !== 'popup' && item.type !== 'both')) return false;
      const style = item.popup_style === 'corner' ? 'corner' : 'fullscreen';
      if (style !== kind.style) return false;
      return triggers.some(trigger =>
        !dismissed[trigger][kind.style] &&
        (trigger === 'home' ? isEnabled(item.popup_on_homepage) : isEnabled(item.popup_on_login))
      );
    }

    function createPopup(kind) {
      const popup = document.createElement('aside');
      popup.id = kind.id;
      popup.className = `site-game-promotion-card ${kind.style === 'corner' ? 'site-game-promotion-campaign' : 'site-game-promotion-fullscreen'}`;
      popup.setAttribute('role', 'dialog');
      popup.setAttribute('aria-label', kind.style === 'corner' ? 'Campaign notification' : 'Promotion');
      popup.innerHTML = `
            <header class="site-game-promotion-header">
              <span class="site-game-promotion-header-title">${kind.style === 'corner' ? 'Campaign update' : 'Special promotion'}</span>
              <button type="button" class="site-game-promotion-close" aria-label="Close promotion">×</button>
            </header>
            <div class="site-game-promotion-content" aria-live="polite">
              <button type="button" class="site-game-promotion-arrow site-game-promotion-previous" aria-label="Previous promotion">‹</button>
              <img class="site-game-promotion-image" alt="" hidden>
              <div class="site-game-promotion-copy">
                <h2 class="site-game-promotion-title"></h2>
                <p class="site-game-promotion-message"></p>
              </div>
              <button type="button" class="site-game-promotion-arrow site-game-promotion-next" aria-label="Next promotion">›</button>
            </div>
            <footer class="site-game-promotion-footer">
              <span class="site-game-promotion-counter"></span>
              <div class="site-game-promotion-actions">
                <button type="button" class="site-game-promotion-sound" hidden>🔊 Mute sound</button>
                <a class="site-game-promotion-play" hidden></a>
                <button type="button" class="site-game-promotion-dismiss">Close promotion</button>
              </div>
            </footer>
          `;
        const close = () => removePopup(kind, true);
        popup.querySelector('.site-game-promotion-close').addEventListener('click', close);
        popup.querySelector('.site-game-promotion-dismiss').addEventListener('click', close);
        const setSlide = offset => {
          const promotions = activePromotions[kind.style];
          if (promotions.length < 2) return;
          activeIndexes[kind.style] = (activeIndexes[kind.style] + offset + promotions.length) % promotions.length;
          renderPopupSlide(kind, popup, promotions[activeIndexes[kind.style]], activeIndexes[kind.style]);
        };
        popup.querySelector('.site-game-promotion-previous').addEventListener('click', () => setSlide(-1));
        popup.querySelector('.site-game-promotion-next').addEventListener('click', () => setSlide(1));
        const content = popup.querySelector('.site-game-promotion-content');
        let touchStart = null;
        content.addEventListener('touchstart', event => {
          if (event.touches.length !== 1 || event.target.closest('.site-game-promotion-arrow')) {
            touchStart = null;
            return;
          }
          const touch = event.changedTouches[0];
          touchStart = { x: touch.clientX, y: touch.clientY };
        }, { passive: true });
        content.addEventListener('touchend', event => {
          if (!touchStart) return;
          const touch = event.changedTouches[0];
          const deltaX = touch.clientX - touchStart.x;
          const deltaY = touch.clientY - touchStart.y;
          touchStart = null;
          if (Math.abs(deltaX) >= 45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) {
            setSlide(deltaX < 0 ? 1 : -1);
          }
        }, { passive: true });
        content.addEventListener('touchcancel', () => {
          touchStart = null;
        }, { passive: true });
        popup.querySelector('.site-game-promotion-sound').addEventListener('click', async event => {
          const soundButton = event.currentTarget;
          const audio = audioPlayers[kind.style];
          if (!audio) return;
          if (audio.paused) {
            audio.muted = false;
            try {
              await audio.play();
              soundButton.textContent = '🔊 Mute sound';
            } catch (error) {
              if (!['NotAllowedError', 'AbortError'].includes(error.name)) {
                console.warn('Campaign sound could not start after user interaction:', error);
              }
              soundButton.textContent = '🔊 Mute sound';
            }
          } else {
            audio.muted = !audio.muted;
          }
          soundButton.textContent = audio.paused
            ? '🔊 Mute sound'
            : audio.muted ? '🔇 Unmute sound' : '🔊 Mute sound';
        });
        popup.addEventListener('click', event => event.stopPropagation());
        return popup;
      }

      async function showPopups(triggers) {
        if (!isHomeRoute()) return;
        let items;
        try {
          items = await loadPromotions();
        } catch (error) {
          console.error('Could not load the campaign popup:', error);
          return;
        }
        if (!isHomeRoute()) return;

        popupKinds.forEach(kind => {
          const mergedTriggers = Array.from(new Set([...activeTriggers[kind.style], ...triggers]));
          const promotions = items.filter(item => isEligible(item, kind, mergedTriggers));
          if (!promotions.length) return;

          const previousId = activePromotions[kind.style][activeIndexes[kind.style]]?.id;
          activePromotions[kind.style] = promotions;
          activeTriggers[kind.style] = mergedTriggers;
          const matchingIndex = promotions.findIndex(item => String(item.id) === String(previousId));
          activeIndexes[kind.style] = matchingIndex >= 0 ? matchingIndex : 0;

          let popup = document.getElementById(kind.id);
          if (!popup) {
            popup = createPopup(kind);
            document.body.appendChild(popup);
          }
          renderPopupSlide(kind, popup, promotions[activeIndexes[kind.style]], activeIndexes[kind.style]);
        });
      }

      function handleRouteChange(route) {
        const onHome = isHomeRoute(route);
        if (onHome && !wasHome) {
          dismissed.home.fullscreen = false;
          dismissed.home.corner = false;
          const pendingLogin = sessionStorage.getItem('sitePromotionLoginPending') === '1';
          if (pendingLogin) sessionStorage.removeItem('sitePromotionLoginPending');
          showPopups(pendingLogin ? ['home', 'login'] : ['home']);
        } else if (!onHome && wasHome) {
          popupKinds.forEach(kind => removePopup(kind, false));
        }
        wasHome = onHome;
      }

      window.addEventListener('hashchange', () => handleRouteChange());
      window.addEventListener('routeChanged', event => {
        handleRouteChange(event.detail && event.detail.route);
      });
      window.addEventListener('authStateChanged', event => {
        if (event.detail && event.detail.isLoggedIn) {
          dismissed.login.fullscreen = false;
          dismissed.login.corner = false;
          if (isHomeRoute()) showPopups(['login']);
          else sessionStorage.setItem('sitePromotionLoginPending', '1');
        } else {
          sessionStorage.removeItem('sitePromotionLoginPending');
        }
      });
      window.addEventListener('promotionPublished', refreshPromotions);
      window.addEventListener('storage', event => {
        if (event.key === 'promotionPublishedAt') refreshPromotions();
      });

      const pendingLogin = sessionStorage.getItem('sitePromotionLoginPending') === '1';
      if (pendingLogin) sessionStorage.removeItem('sitePromotionLoginPending');
      if (wasHome) showPopups(pendingLogin ? ['home', 'login'] : ['home']);
      else loadPromotions().catch(error => console.error('Could not preload homepage promotions:', error));
    }

  function initWinnerNotifications() {
    const cursorKey = 'siteWinnerNotificationCursor';
    const isLoggedIn = () => Boolean(getAppSessionToken());
    const isHomepage = () => ['/', '/index.html', '/home', '/home/', '/home/index.html']
      .includes(window.location.pathname.toLowerCase()) &&
      ['', '/', '/home', 'home'].includes(String(window.location.hash.slice(1) || '/').replace(/^#/, '').toLowerCase());
    let timer = null;
    let requestInProgress = false;
    let noticeTimeout = null;
    let notices = [];

    function closeNotice() {
      if (noticeTimeout) {
        window.clearTimeout(noticeTimeout);
        noticeTimeout = null;
      }
      const notice = document.getElementById('siteWinnerNotification');
      if (notice) notice.remove();
    }

    function displayNextNotice() {
      if (!notices.length || !document.body) return;
      closeNotice();
      const winner = notices.shift();
      const notice = document.createElement('aside');
      notice.id = 'siteWinnerNotification';
      notice.className = 'site-winner-notification';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');

      const header = document.createElement('div');
      header.className = 'site-winner-notification-header';
      const title = document.createElement('strong');
      title.textContent = '🏆 Recent winner';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'site-winner-notification-close';
      close.setAttribute('aria-label', 'Close winner notification');
      close.textContent = '×';
      close.addEventListener('click', () => {
        notices = [];
        closeNotice();
      });
      header.append(title, close);

      const details = document.createElement('p');
      const username = String(winner.username || 'A player');
      const game = String(winner.game || 'game');
      const amount = Number(winner.amount);
      details.textContent = `${username} won ${Number.isFinite(amount) ? amount.toLocaleString() : '0'} ETB playing ${game}.`;
      notice.append(header, details);
      document.body.appendChild(notice);
      noticeTimeout = window.setTimeout(() => {
        closeNotice();
        if (notices.length) window.setTimeout(displayNextNotice, 450);
      }, 6500);
    }

    async function pollWinnerNotifications() {
      if (requestInProgress || !isLoggedIn()) return;
      const token = getAppSessionToken();
      if (!token) return;
      requestInProgress = true;
      try {
        const params = new URLSearchParams({ page: isHomepage() ? 'home' : 'all' });
        const savedCursor = localStorage.getItem(cursorKey);
        if (savedCursor && /^\d+$/.test(savedCursor)) params.set('cursor', savedCursor);
        const response = await fetch(`/api/player/winner-notifications?${params.toString()}`, {
          headers: { Authorization: 'Bearer ' + token },
          credentials: 'same-origin',
          cache: 'no-store'
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
          throw new Error(result.error || `Winner notification request failed (HTTP ${response.status}).`);
        }
        if (!isLoggedIn() || token !== getAppSessionToken()) return;
        const pageIsHome = isHomepage();
        const homepageOnlyOutsideHome = result.scope === 'homepage' && !pageIsHome;
        if (!homepageOnlyOutsideHome && Number.isSafeInteger(Number(result.cursor))) {
          localStorage.setItem(cursorKey, String(Number(result.cursor)));
        }
        if (result.enabled && result.data.length) {
          notices.push(...result.data.slice(0, 5));
          if (!document.getElementById('siteWinnerNotification')) displayNextNotice();
        }
      } catch (error) {
        console.error('Could not load live winner notifications:', error);
      } finally {
        requestInProgress = false;
      }
    }

    function stopPolling() {
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
      requestInProgress = false;
      notices = [];
      closeNotice();
    }

    function startPolling() {
      if (!isLoggedIn() || timer) return;
      pollWinnerNotifications();
      timer = window.setInterval(pollWinnerNotifications, 15000);
    }

    window.addEventListener('authStateChanged', event => {
      if (event.detail && event.detail.isLoggedIn) startPolling();
      else stopPolling();
    });
    window.addEventListener('storage', event => {
      if (event.key === 'appSessionToken' || event.key === 'isLoggedIn') {
        if (isLoggedIn()) startPolling();
        else stopPolling();
      }
    });
    window.addEventListener('hashchange', pollWinnerNotifications);
    startPolling();
  }

  function getAppSessionToken() {
    return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
  }

  function updateNotificationBadge(count) {
    const badge = document.getElementById('siteNotificationCount');
    const button = document.getElementById('siteNotificationButton');
    const profileBadge = document.getElementById('siteProfileNotificationCount');
    const profileButton = document.getElementById('profileBtn');
    if (!badge && !button && !profileBadge) return;

    const unreadCount = Math.max(0, Number(count) || 0);
    const label = unreadCount > 99 ? '99+' : String(unreadCount);
    if (badge) {
      badge.hidden = unreadCount === 0;
      badge.textContent = label;
    }
    if (button) {
      button.setAttribute('aria-label', unreadCount
        ? `Notifications, ${unreadCount} new`
        : 'Notifications');
    }
    if (profileBadge) {
      profileBadge.hidden = unreadCount === 0;
      profileBadge.textContent = label;
    }
    if (profileButton) {
      profileButton.setAttribute('aria-label', unreadCount
        ? `Open profile, ${unreadCount} new notifications`
        : 'Open profile');
    }
  }

  async function refreshPlayerNotificationCount() {
    const button = document.getElementById('siteNotificationButton');
    const token = getAppSessionToken();
    if (!button || !token || notificationCountRequest) return;

    notificationCountRequest = true;
    try {
      const response = await fetch('/api/player/notifications', {
        headers: { Authorization: 'Bearer ' + token },
        credentials: 'same-origin'
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || `Notifications request failed (${response.status}).`);
      }
      updateNotificationBadge(result.unreadCount);
    } catch (error) {
      console.error('Unable to refresh notification count:', error);
    } finally {
      notificationCountRequest = false;
    }
  }

  function closePlayerNotifications() {
    const panel = document.getElementById('siteNotificationPanel');
    const button = document.getElementById('siteNotificationButton');
    if (panel) panel.remove();
    if (button) {
      button.setAttribute('aria-expanded', 'false');
    }
  }

  function positionPlayerNotifications(panel, button) {
    const rect = button.getBoundingClientRect();
    const margin = 10;
    const width = Math.min(360, window.innerWidth - margin * 2);
    panel.style.width = width + 'px';
    panel.style.left = Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin)) + 'px';
    const panelHeight = panel.getBoundingClientRect().height;
    const below = rect.bottom + 8;
    panel.style.top = below + panelHeight <= window.innerHeight - margin
      ? below + 'px'
      : Math.max(margin, rect.top - panelHeight - 8) + 'px';
  }

  function formatNotificationDate(value) {
    if (!value) return '';
    const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  }

  async function appendLeaderboardUpdates(list) {
    try {
      const endpoints = [
        '/api/leaderboard/settings',
        '/api/leaderboard/announcements',
        '/api/leaderboard/winners'
      ];
      const responses = await Promise.all(endpoints.map(url => fetch(url, { cache: 'no-store' })));
      const results = await Promise.all(responses.map(response => response.json()));
      const [settingsResponse, announcementsResponse, winnersResponse] = responses;
      const [settingsResult, announcementsResult, winnersResult] = results;
      const updates = [];

      if (settingsResponse.ok && settingsResult.success && settingsResult.data) {
        const settings = settingsResult.data;
        const enabled = Number(settings.leaderboard_enabled) === 1 || settings.leaderboard_enabled === true;
        const pool = (Array.isArray(settings.stakes) ? settings.stakes : [])
          .filter(stake => stake.enabled)
          .reduce((sum, stake) => sum + (Number(stake.current_prize_pool ?? stake.prize_pool) || 0), 0);
        updates.push({
          title: `Leaderboard ${enabled ? 'LIVE' : 'PAUSED'}`,
          message: enabled ? `Current prize pool: ${pool.toLocaleString()} ETB` : 'Leaderboard is currently paused.'
        });
      } else {
        console.error('Unable to load leaderboard status for player notifications:', settingsResult.error || settingsResponse.status);
      }

      const announcements = announcementsResponse.ok && announcementsResult.success && Array.isArray(announcementsResult.data)
        ? announcementsResult.data
        : [];
      const settlements = winnersResponse.ok && winnersResult.success && Array.isArray(winnersResult.data)
        ? winnersResult.data
        : [];
      const recentWinner = announcements
        .flatMap(item => item.winners || [])
        .sort((left, right) => (Number(right.amount) || 0) - (Number(left.amount) || 0))[0];
      const settledWinner = settlements
        .flatMap(item => item.winners || [])
        .sort((left, right) => (Number(right.amount) || 0) - (Number(left.amount) || 0))[0];
      const biggestWinner = [recentWinner, settledWinner]
        .filter(Boolean)
        .sort((left, right) => (Number(right.amount) || 0) - (Number(left.amount) || 0))[0];
      if (announcements.length) {
        updates.push({
          title: 'Latest leaderboard result',
          message: `${announcements[0].message}${biggestWinner ? ` · Highest recent prize: ${Number(biggestWinner.amount).toLocaleString()} ETB${biggestWinner.username ? ` to ${biggestWinner.username}` : ''}` : ''}`
        });
      } else if (biggestWinner) {
        updates.push({
          title: 'Highest recent leaderboard prize',
          message: `${Number(biggestWinner.amount).toLocaleString()} ETB${biggestWinner.username ? ` won by ${biggestWinner.username}` : ''}`
        });
      }
      if (!announcementsResponse.ok) {
        console.error('Unable to load leaderboard announcements for player notifications:', announcementsResult.error || announcementsResponse.status);
      }
      if (!winnersResponse.ok) {
        console.error('Unable to load settled leaderboard prizes for player notifications:', winnersResult.error || winnersResponse.status);
      }
      if (!updates.length) return;

      const section = document.createElement('section');
      section.className = 'site-leaderboard-updates';
      const heading = document.createElement('h3');
      heading.textContent = 'Leaderboard updates';
      section.appendChild(heading);
      updates.forEach(update => {
        const item = document.createElement('a');
        item.className = 'site-leaderboard-update';
        item.href = '/index.html#/leaderboard';
        const title = document.createElement('strong');
        title.textContent = update.title;
        const message = document.createElement('span');
        message.textContent = update.message;
        item.append(title, message);
        section.appendChild(item);
      });
      list.appendChild(section);
    } catch (error) {
      console.error('Unable to load leaderboard updates in player notifications:', error);
    }
  }

  async function openPlayerNotifications(button) {
    closePlayerNotifications();
    const token = getAppSessionToken();
    const panel = document.createElement('section');
    panel.id = 'siteNotificationPanel';
    panel.className = 'site-notification-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notifications');
    panel.innerHTML = `
      <header class="site-notification-header">
        <h2>Notifications</h2>
        <button type="button" class="site-notification-close" aria-label="Close notifications">×</button>
      </header>
      <div class="site-notification-list" aria-live="polite">Loading notifications…</div>
    `;
    document.body.appendChild(panel);
    button.setAttribute('aria-expanded', 'true');
    positionPlayerNotifications(panel, button);

    const closeButton = panel.querySelector('.site-notification-close');
    closeButton.addEventListener('click', closePlayerNotifications);
    panel.addEventListener('click', event => event.stopPropagation());

    if (!token) {
      const list = panel.querySelector('.site-notification-list');
      list.replaceChildren();
      const message = document.createElement('p');
      message.className = 'site-notification-empty';
      message.textContent = 'Log in to view your notifications.';
      const loginButton = document.createElement('button');
      loginButton.type = 'button';
      loginButton.className = 'site-notification-login';
      loginButton.textContent = 'Log in';
      loginButton.addEventListener('click', handleLogin);
      list.append(message, loginButton);
      await appendLeaderboardUpdates(list);
      positionPlayerNotifications(panel, button);
      return;
    }

    try {
      const response = await fetch('/api/player/notifications', {
        headers: { Authorization: 'Bearer ' + token },
        credentials: 'same-origin'
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || `Notifications request failed (${response.status}).`);
      }

      const list = panel.querySelector('.site-notification-list');
      list.replaceChildren();
      const notifications = Array.isArray(result.data) ? result.data : [];
      const unreadPromotionIds = notifications
        .filter(notification => !Number(notification.is_read))
        .map(notification => Number(notification.id))
        .filter(id => Number.isSafeInteger(id) && id > 0);
      if (!notifications.length) {
        list.textContent = 'No active notifications right now.';
      } else {
        notifications.forEach(notification => {
          const item = document.createElement('article');
          item.className = 'site-notification-item' + (Number(notification.is_read) ? '' : ' is-new');
          const title = document.createElement('h3');
          title.textContent = String(notification.title || 'Promotion');
          const message = document.createElement('p');
          message.textContent = String(notification.message || '')
            .split('{{link}}').join(String(notification.message_link_text || ''));
          const time = document.createElement('time');
          time.textContent = formatNotificationDate(notification.created_at);
          item.append(title, message, time);
          if (notification.button_link && notification.button_link !== '#') {
            const action = document.createElement('a');
            action.className = 'site-game-promotion-play';
            action.href = notification.button_link;
            action.textContent = notification.button_text || 'View Promotion';
            item.appendChild(action);
          }
          list.appendChild(item);
        });
      }

      await appendLeaderboardUpdates(list);

      if (unreadPromotionIds.length) {
        const readResponse = await fetch('/api/player/notifications/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
          },
          credentials: 'same-origin',
          body: JSON.stringify({ promotionIds: unreadPromotionIds })
        });
        const readResult = await readResponse.json();
        if (!readResponse.ok || !readResult.success) {
          throw new Error(readResult.message || `Unable to mark notifications as read (${readResponse.status}).`);
        }
        updateNotificationBadge(Math.max(0, Number(result.unreadCount) - Number(readResult.markedRead || 0)));
        list.querySelectorAll('.site-notification-item.is-new').forEach(item => item.classList.remove('is-new'));
      }
    } catch (error) {
      console.error('Unable to load player notifications:', error);
      const list = panel.querySelector('.site-notification-list');
      list.textContent = error.message || 'Unable to load notifications. Please try again.';
    }
    positionPlayerNotifications(panel, button);
  }

  function initPlayerNotifications() {
    if (document.documentElement.dataset.notificationHandlerAttached === 'true') return;
    document.documentElement.dataset.notificationHandlerAttached = 'true';
    document.addEventListener('click', event => {
      const button = event.target instanceof Element
        ? event.target.closest('#siteNotificationButton')
        : null;
      if (button) {
        event.preventDefault();
        event.stopPropagation();
        if (document.getElementById('siteNotificationPanel')) {
          closePlayerNotifications();
        } else {
          openPlayerNotifications(button);
        }
        return;
      }
      if (document.getElementById('siteNotificationPanel')) {
        closePlayerNotifications();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closePlayerNotifications();
    });
    window.addEventListener('resize', closePlayerNotifications);
    window.addEventListener('focus', refreshPlayerNotificationCount);
    window.addEventListener('storage', event => {
      if (event.key === 'promotionPublishedAt') refreshPlayerNotificationCount();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshPlayerNotificationCount();
    });
    if (!notificationCountTimer) {
      notificationCountTimer = window.setInterval(refreshPlayerNotificationCount, 60000);
    }
  }

  function updateAuthButtons() {
    const container = document.getElementById('authButtonsContainer');
    if (!container) return;

    const detachedNotification = document.querySelector('#siteMobileMenuActions > #siteNotificationButton');
    if (detachedNotification) container.appendChild(detachedNotification);
    const detachedWallet = document.querySelector('.site-secondary-right > .site-wallet');
    if (detachedWallet) container.appendChild(detachedWallet);

    const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
    let currentUser = {};
    try {
      const savedUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
      if (savedUser && typeof savedUser === 'object' && !Array.isArray(savedUser)) {
        currentUser = savedUser;
      }
    } catch (error) {
      console.error('Could not read the signed-in player for the header:', error);
    }
    document.querySelectorAll('[data-merchant-id-open]').forEach(button => {
      button.hidden = !(isLoggedIn && currentUser.id != null && merchantRequestsAvailable);
    });

    if (isLoggedIn && typeof currentUser.username === 'string' && currentUser.username) {
      const balance = currentUser.balance || 0;

      container.innerHTML = `
        <button id="siteNotificationButton" type="button" class="site-notification-button" aria-label="Notifications" aria-haspopup="dialog" aria-expanded="false" title="Notifications">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
          <span id="siteNotificationCount" class="site-notification-badge" hidden></span>
        </button>
        <div class="site-wallet" aria-live="polite" aria-label="Current balance">
          <span id="navBalanceAmount" class="site-wallet-amount">${formatNavBalance(balance, true)}</span>
          <button id="navBalanceToggle" type="button" class="site-wallet-toggle" aria-label="Hide balance" aria-pressed="true" title="Hide balance">🙈</button>
        </div>
        <button id="profileBtn" data-action="profile" class="site-profile-button" aria-label="Open profile" title="Open profile" data-translate-aria-label="open_profile" data-translate-title="open_profile"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.5-3.5 3.2-5.5 7-5.5s6.5 2 7 5.5"/></svg><span class="site-profile-name"></span><span id="siteProfileNotificationCount" class="site-profile-notification-badge" aria-hidden="true" hidden></span></button>
      `;
      document.querySelector('#profileBtn .site-profile-name').textContent = currentUser.username;

      window.navActualBalance = balance;
      const savedVisibility = readSavedWalletVisibility();
      setWalletVisibility(savedVisibility === null ? true : savedVisibility, { sync: false, dispatch: false });

    } else {
      container.innerHTML = `
        <button id="createAccountBtn" class="site-btn" data-translate="sign_up" style="padding:4px 10px;font-size:0.55rem;">Sign Up</button>
        <button id="loginBtn" class="site-btn site-btn-secondary" data-translate="login" style="padding:4px 10px;font-size:0.55rem;">Login</button>
      `;

      const createBtn = document.getElementById('createAccountBtn');
      const loginBtn = document.getElementById('loginBtn');
      if (createBtn) createBtn.addEventListener('click', handleCreateAccount);
      if (loginBtn) loginBtn.addEventListener('click', handleLogin);
    }

    syncWalletDisplays();
    refreshPlayerNotificationCount();
    positionMobileAuthButtons();
  }

  async function refreshMerchantRequestAvailability() {
    try {
      const response = await fetch('/api/corepay/merchant/availability', {
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || `Availability check failed (${response.status})`);
      }
      merchantRequestsAvailable = result.available === true;
    } catch (error) {
      merchantRequestsAvailable = false;
      console.error('Could not load Merchant ID button availability:', error);
    }
    updateAuthButtons();
  }

  function updateActiveNavigation() {
    const currentHash = window.location.hash.slice(1) || '/';
    const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';

    document.querySelectorAll('.site-nav-link').forEach(link => {
      link.classList.remove('active');
      const directPath = link.getAttribute('data-direct-path');
      if ((directPath && directPath.replace(/\/+$/, '') === currentPath) ||
          (!directPath && link.getAttribute('data-route') === currentHash)) {
        link.classList.add('active');
      }
    });

    syncBottomNavigation(currentHash);
  }

  function syncBottomNavigation(route) {
    const items = document.querySelectorAll('.site-bottom-nav-item');
    items.forEach(item => {
      item.classList.remove('active');
      const itemRoute = item.getAttribute('data-route');
      const itemAction = item.getAttribute('data-action');
      if (itemRoute === route) {
        item.classList.add('active');
      } else if (itemAction === 'profile' && (route === '/profile' || route.includes('profile'))) {
        item.classList.add('active');
      }
    });
  }

  function navigateToRoute(route) {
    if (window.router) {
      window.router.navigate(route, true);
      return;
    }

    const normalizedRoute = route.startsWith('/') ? route : `/${route}`;
    window.location.assign(`/index.html#${normalizedRoute}`);
  }

  function initThemeToggle() {
    const themeBtn = document.getElementById('themeBtn');
    const themeMenu = document.getElementById('themeMenu');
    if (!themeBtn) return;

    const renderThemeMenu = () => {
      if (!window.siteThemePresets) return;
      const selectedTheme = window.themeChanger
        ? window.themeChanger.getCurrentTheme()
        : document.documentElement.dataset.themePalette || window.siteThemePresets.getSavedTheme();
      const currentPreset = window.siteThemePresets.resolve(selectedTheme);
      const currentIcon = document.getElementById('themeIcon');
      const currentName = document.getElementById('themeName');
      if (currentIcon) {
        currentIcon.innerHTML = window.siteThemePresets.iconMarkup(currentPreset.id);
        currentIcon.style.setProperty('--theme-icon-accent', currentPreset.accent);
      }
      if (currentName) currentName.textContent = currentPreset.name;
      if (themeMenu) {
        themeMenu.innerHTML = `
          <div class="site-theme-menu-heading">Choose a color theme</div>
          <div class="site-theme-options" role="group" aria-label="Available themes">
            ${window.siteThemePresets.all.map(preset => `
              <button type="button" class="site-theme-option" data-theme-palette="${preset.id}" aria-pressed="${preset.id === currentPreset.id}">
                <span class="site-theme-icon" style="--theme-icon-accent:${preset.accent}" aria-hidden="true">${window.siteThemePresets.iconMarkup(preset.id)}</span>
                <span class="site-theme-option-name">${preset.name}</span>
                <span class="site-theme-check" aria-hidden="true">${preset.id === currentPreset.id ? '✓' : ''}</span>
              </button>
            `).join('')}
          </div>
        `;
      }

      if (!themeMenu) return;
      themeMenu.querySelectorAll('[data-theme-palette]').forEach(option => {
        option.addEventListener('click', function() {
          const palette = this.dataset.themePalette;
          if (window.themeChanger && typeof window.themeChanger.setTheme === 'function') {
            window.themeChanger.setTheme(palette);
          } else {
            const preset = window.siteThemePresets.saveTheme(palette);
            window.siteThemePresets.apply(preset.id);
            window.dispatchEvent(new CustomEvent('themeChanged', {
              detail: { theme: preset.id, palette: preset.id }
            }));
          }
          themeMenu.hidden = true;
          themeBtn.setAttribute('aria-expanded', 'false');
          themeBtn.focus();
        });
      });
    };

    themeBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      renderThemeMenu();
      if (!themeMenu) return;
      themeMenu.hidden = !themeMenu.hidden;
      themeBtn.setAttribute('aria-expanded', String(!themeMenu.hidden));
    });

    document.addEventListener('click', function(event) {
      if (!themeMenu || themeMenu.hidden) return;
      if (themeMenu.contains(event.target) || themeBtn.contains(event.target)) return;
      themeMenu.hidden = true;
      themeBtn.setAttribute('aria-expanded', 'false');
    });

    document.addEventListener('keydown', function(event) {
      if (event.key === 'Escape' && themeMenu && !themeMenu.hidden) {
        themeMenu.hidden = true;
        themeBtn.setAttribute('aria-expanded', 'false');
        themeBtn.focus();
      }
    });

    window.addEventListener('themeChanged', renderThemeMenu);
    window.addEventListener('themeChanged', function(event) {
      const palette = event.detail && (event.detail.palette || event.detail.theme);
      document.querySelectorAll('.spa-game-play-frame').forEach(function(gameFrame) {
        if (palette && gameFrame.contentWindow) {
          gameFrame.contentWindow.postMessage({ type: 'site-theme-change', palette }, window.location.origin);
        }
      });
      const frame = document.querySelector('#userProfilePagePopup iframe, #profileOverlay iframe');
      if (palette && frame && frame.contentWindow) {
        frame.contentWindow.postMessage({ type: 'site-theme-change', palette }, window.location.origin);
      }
    });
    window.addEventListener('themePresetsReady', renderThemeMenu);
    window.addEventListener('storage', function(event) {
      if (window.siteThemePresets && window.siteThemePresets.isThemeStorageEvent(event)) renderThemeMenu();
    });
    renderThemeMenu();
  }

  function initGameThemeToggle() {
    const attachButton = () => {
      if (document.getElementById('gameThemeBtn')) return true;
      const actions = document.querySelector('#gameQuickHeader .game-quick-header-actions');
      if (!actions) return false;

      const themeBtn = document.createElement('button');
      themeBtn.type = 'button';
      themeBtn.id = 'gameThemeBtn';
      themeBtn.className = 'game-quick-header-button game-theme-toggle';
      themeBtn.setAttribute('aria-label', 'Choose color theme');
      themeBtn.setAttribute('title', 'Choose color theme');
      themeBtn.setAttribute('aria-haspopup', 'dialog');
      themeBtn.setAttribute('aria-expanded', 'false');
      themeBtn.textContent = '🎨 Theme';
      const themeMenu = document.createElement('div');
      themeMenu.className = 'game-theme-menu';
      themeMenu.hidden = true;
      themeMenu.setAttribute('role', 'dialog');
      themeMenu.setAttribute('aria-label', 'Choose a color theme');
      const themePicker = document.createElement('div');
      themePicker.className = 'game-theme-picker';
      themePicker.append(themeBtn, themeMenu);
      actions.appendChild(themePicker);

      const renderThemeMenu = () => {
        if (!window.siteThemePresets) return;
        const selectedTheme = window.themeChanger
          ? window.themeChanger.getCurrentTheme()
          : document.documentElement.dataset.themePalette || window.siteThemePresets.getSavedTheme();
        themeMenu.innerHTML = window.siteThemePresets.all.map(preset => `
          <button type="button" class="site-theme-option" data-theme-palette="${preset.id}" aria-pressed="${preset.id === selectedTheme}">
            <span class="site-theme-icon" style="--theme-icon-accent:${preset.accent}" aria-hidden="true">${window.siteThemePresets.iconMarkup(preset.id)}</span>
            <span class="site-theme-option-name">${preset.name}</span>
            <span class="site-theme-check" aria-hidden="true">${preset.id === selectedTheme ? '✓' : ''}</span>
          </button>
        `).join('');
        themeMenu.querySelectorAll('[data-theme-palette]').forEach(option => {
          option.addEventListener('click', function() {
            const palette = this.dataset.themePalette;
            if (window.themeChanger && typeof window.themeChanger.setTheme === 'function') {
              window.themeChanger.setTheme(palette);
            } else {
              const preset = window.siteThemePresets.saveTheme(palette);
              window.siteThemePresets.apply(preset.id);
              window.dispatchEvent(new CustomEvent('themeChanged', {
                detail: { theme: preset.id, palette: preset.id }
              }));
            }
            themeMenu.hidden = true;
            themeBtn.setAttribute('aria-expanded', 'false');
          });
        });
      };

      themeBtn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        renderThemeMenu();
        themeMenu.hidden = !themeMenu.hidden;
        themeBtn.setAttribute('aria-expanded', String(!themeMenu.hidden));
      });
      document.addEventListener('click', event => {
        if (themeMenu.hidden || themeMenu.contains(event.target) || themeBtn.contains(event.target)) return;
        themeMenu.hidden = true;
        themeBtn.setAttribute('aria-expanded', 'false');
      });
      document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || themeMenu.hidden) return;
        themeMenu.hidden = true;
        themeBtn.setAttribute('aria-expanded', 'false');
        themeBtn.focus();
      });
      window.addEventListener('themeChanged', renderThemeMenu);
      window.addEventListener('themePresetsReady', renderThemeMenu);
      renderThemeMenu();
      return true;
    };

    if (!attachButton()) {
      let timeoutId;
      const observer = new MutationObserver(() => {
        if (attachButton()) {
          observer.disconnect();
          window.clearTimeout(timeoutId);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timeoutId = window.setTimeout(() => observer.disconnect(), 5000);
    }
  }

  function initLanguageSelect() {
    const langSelect = document.getElementById('langSelect');
    if (!langSelect) return;

    const storedLang = localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage') || 'en';
    const savedLang = Array.from(langSelect.options).some(option => option.value === storedLang)
      ? storedLang
      : 'en';
    langSelect.value = savedLang;
    if (window.changeLanguage) {
      window.changeLanguage(savedLang);
    }

    langSelect.addEventListener('change', function() {
      if (window.changeLanguage) {
        window.changeLanguage(this.value);
      } else {
        console.error('The language controller is unavailable; the selected language was not applied.');
      }
    });
  }

  function initDepositButton() {
    const depositBtn = document.getElementById('depositBtn');
    if (!depositBtn) return;

    depositBtn.addEventListener('click', function() {
      if (typeof window.requireSignIn === 'function' && !window.requireSignIn()) return;
      if (window.openDepositModal) {
        window.openDepositModal();
      } else if (window.router) {
        window.router.navigate('/fund');
      } else {
        window.location.hash = '#/fund';
      }
    });
  }

  function initMerchantIdFeature() {
    const modal = document.getElementById('merchantIdModal');
    const lookupForm = document.getElementById('merchantLookupForm');
    const amountForm = document.getElementById('merchantAmountForm');
    if (!modal || !lookupForm || !amountForm) return;

    const lookupInput = document.getElementById('merchantLookupInput');
    const details = document.getElementById('merchantDetails');
    const choices = document.getElementById('merchantTransferChoices');
    const conditions = document.getElementById('merchantRequestConditions');
    const status = document.getElementById('merchantModalStatus');
    const amountInput = document.getElementById('merchantAmountInput');
    const submitButton = document.getElementById('merchantRequestSubmit');
    const insufficientDialog = document.getElementById('walletInsufficientDialog');
    const resultDialog = document.getElementById('merchantRequestResultDialog');
    const resultTitle = document.getElementById('merchantRequestResultTitle');
    const resultMessage = document.getElementById('merchantRequestResultMessage');
    let selectedMerchant = null;
    let selectedType = '';

    const appToken = () => sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    const setStatus = (message, isError = false) => {
      status.textContent = message;
      status.classList.toggle('is-error', isError);
    };
    const resetModal = () => {
      lookupForm.reset();
      amountForm.reset();
      lookupForm.hidden = false;
      details.hidden = true;
      choices.hidden = true;
      choices.style.gridTemplateColumns = '';
      amountForm.hidden = true;
      conditions.replaceChildren();
      choices.querySelector('[data-merchant-type="deposit"]').textContent = '↓ Deposit';
      choices.querySelector('[data-merchant-type="withdraw"]').textContent = '↑ Withdraw';
      amountInput.min = '0.01';
      amountInput.removeAttribute('max');
      selectedMerchant = null;
      selectedType = '';
      setStatus('');
    };
    const openModal = () => {
      if (typeof window.requireSignIn === 'function' && !window.requireSignIn()) return;
      resetModal();
      const mobilePanel = document.getElementById('siteMobileMenuPanel');
      const mobileMenuButton = document.getElementById('siteMobileMenuBtn');
      if (mobilePanel && !mobilePanel.hidden) {
        mobilePanel.hidden = true;
        if (mobileMenuButton) {
          mobileMenuButton.setAttribute('aria-expanded', 'false');
          mobileMenuButton.setAttribute('aria-label', 'Open navigation menu');
        }
      }
      if (!appToken()) {
        setStatus('Sign in to use Merchant ID requests.', true);
      }
      modal.hidden = false;
      document.body.classList.add('site-merchant-modal-open');
      window.setTimeout(() => lookupInput.focus(), 0);
    };
    const closeModal = () => {
      modal.hidden = true;
      document.body.classList.remove('site-merchant-modal-open');
    };
    const showRequestResult = (title, message) => {
      resultTitle.textContent = title;
      resultMessage.textContent = message;
      if (resultDialog && typeof resultDialog.showModal === 'function') resultDialog.showModal();
      else window.alert(message);
    };
    const formatMerchantAmount = value => Number(value).toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });
    const addRequestCondition = (label, enabled, minimum, maximum) => {
      const row = document.createElement('p');
      const description = document.createElement('span');
      const state = document.createElement('strong');
      description.textContent = `${label}:`;
      state.textContent = enabled
        ? `Enabled · ${formatMerchantAmount(minimum)}–${formatMerchantAmount(maximum)} ETB`
        : 'Unavailable';
      row.append(description, state);
      conditions.appendChild(row);
    };

    document.querySelectorAll('[data-merchant-id-open]').forEach(button => {
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        openModal();
      });
    });
    document.querySelectorAll('[data-merchant-close]').forEach(button => {
      button.addEventListener('click', closeModal);
    });
    document.querySelectorAll('[data-wallet-insufficient-close]').forEach(button => {
      button.addEventListener('click', () => insufficientDialog.close());
    });
    document.querySelectorAll('[data-merchant-result-close]').forEach(button => {
      button.addEventListener('click', () => resultDialog.close());
    });
    document.querySelectorAll('[data-wallet-insufficient-fund]').forEach(button => {
      button.addEventListener('click', () => {
        insufficientDialog.close();
        closeModal();
        if (typeof window.closeProfilePopup === 'function') window.closeProfilePopup();
        if (window.router) window.router.navigate('/fund');
        else window.location.hash = '#/fund';
      });
    });
    modal.addEventListener('click', event => {
      if (event.target === modal) closeModal();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !modal.hidden) closeModal();
    });
    lookupInput.addEventListener('input', () => {
      lookupInput.value = lookupInput.value.replace(/\D/g, '').slice(0, 6);
    });
    refreshMerchantRequestAvailability();
    lookupForm.addEventListener('submit', async event => {
      event.preventDefault();
      const merchantId = lookupInput.value.trim();
      if (!/^\d{6}$/.test(merchantId)) {
        setStatus('Enter a six-digit Merchant ID.', true);
        lookupInput.focus();
        return;
      }
      const token = appToken();
      if (!token) {
        setStatus('Your session expired. Sign in again and retry.', true);
        return;
      }
      const button = lookupForm.querySelector('button[type="submit"]');
      button.disabled = true;
      setStatus('Checking Merchant ID…');
      try {
        const response = await fetch(`/api/corepay/merchant/lookup/${encodeURIComponent(merchantId)}`, {
          method: 'GET',
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.merchant) {
          throw new Error(result.message || `Merchant lookup failed (${response.status})`);
        }
        selectedMerchant = result.merchant;
        document.getElementById('merchantDetailName').textContent = selectedMerchant.fullname || '—';
        document.getElementById('merchantDetailUsername').textContent = selectedMerchant.username || '—';
        document.getElementById('merchantDetailPhone').textContent = selectedMerchant.phone || 'Phone unavailable';
        document.getElementById('merchantDetailRole').textContent =
          selectedMerchant.role === 'own_shop' ? 'Own Shop' : 'Master Agent';
        const depositButton = choices.querySelector('[data-merchant-type="deposit"]');
        const withdrawButton = choices.querySelector('[data-merchant-type="withdraw"]');
        depositButton.hidden = selectedMerchant.depositEnabled !== true;
        withdrawButton.hidden = selectedMerchant.withdrawEnabled !== true;
        depositButton.textContent = `↓ Deposit · ${formatMerchantAmount(selectedMerchant.depositMinimum)}–${formatMerchantAmount(selectedMerchant.depositMaximum)} ETB`;
        withdrawButton.textContent = `↑ Withdraw · ${formatMerchantAmount(selectedMerchant.withdrawalMinimum)}–${formatMerchantAmount(selectedMerchant.withdrawalMaximum)} ETB`;
        conditions.replaceChildren();
        addRequestCondition(
          'Deposit',
          selectedMerchant.depositEnabled === true,
          selectedMerchant.depositMinimum,
          selectedMerchant.depositMaximum
        );
        addRequestCondition(
          'Withdrawal',
          selectedMerchant.withdrawEnabled === true,
          selectedMerchant.withdrawalMinimum,
          selectedMerchant.withdrawalMaximum
        );
        choices.style.gridTemplateColumns =
          Number(selectedMerchant.depositEnabled === true) + Number(selectedMerchant.withdrawEnabled === true) === 1
            ? 'minmax(0, 1fr)'
            : '';
        details.hidden = false;
        setStatus('Review the merchant details, then confirm to continue.');
      } catch (error) {
        selectedMerchant = null;
        details.hidden = true;
        setStatus(error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById('merchantConfirmButton').addEventListener('click', () => {
      if (!selectedMerchant) return;
      lookupForm.hidden = true;
      choices.hidden = false;
      setStatus('Choose a deposit or withdrawal request.');
    });
    choices.querySelectorAll('[data-merchant-type]').forEach(button => {
      button.addEventListener('click', () => {
        selectedType = button.dataset.merchantType;
        const depositRequest = selectedType === 'deposit';
        const minimum = depositRequest
          ? selectedMerchant.depositMinimum
          : selectedMerchant.withdrawalMinimum;
        const maximum = depositRequest
          ? selectedMerchant.depositMaximum
          : selectedMerchant.withdrawalMaximum;
        document.getElementById('merchantAmountDescription').textContent = selectedType === 'deposit'
          ? `Request a deposit from this merchant. Approval will debit the merchant wallet and credit your balance. Allowed amount: ${formatMerchantAmount(minimum)}–${formatMerchantAmount(maximum)} ETB.`
          : `Request a withdrawal from this merchant. Approval will debit your balance and credit the merchant wallet. Allowed amount: ${formatMerchantAmount(minimum)}–${formatMerchantAmount(maximum)} ETB.`;
        amountInput.min = String(minimum);
        amountInput.max = String(maximum);
        choices.hidden = true;
        amountForm.hidden = false;
        setStatus('');
        amountInput.focus();
      });
    });
    document.getElementById('merchantBackButton').addEventListener('click', () => {
      amountForm.hidden = true;
      choices.hidden = false;
      setStatus('');
    });
    amountForm.addEventListener('submit', async event => {
      event.preventDefault();
      const amount = Number(amountInput.value);
      if (!selectedMerchant || !selectedType || !Number.isFinite(amount) ||
          amount <= 0 || Number(amount.toFixed(2)) !== amount) {
        setStatus('Enter a valid amount with up to two decimal places.', true);
        return;
      }
      const minimum = selectedType === 'deposit'
        ? selectedMerchant.depositMinimum
        : selectedMerchant.withdrawalMinimum;
      const maximum = selectedType === 'deposit'
        ? selectedMerchant.depositMaximum
        : selectedMerchant.withdrawalMaximum;
      if (amount < minimum || amount > maximum) {
        setStatus(`Enter an amount between ${formatMerchantAmount(minimum)} and ${formatMerchantAmount(maximum)} ETB.`, true);
        return;
      }
      const token = appToken();
      if (!token) {
        setStatus('Your session expired. Sign in again and retry.', true);
        return;
      }
      submitButton.disabled = true;
      setStatus('Sending your request…');
      try {
        const response = await fetch('/api/corepay/merchant/requests', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            Accept: 'application/json'
          },
          body: JSON.stringify({
            merchantId: selectedMerchant.merchantId,
            type: selectedType,
            amount
          })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
          const error = new Error(result.message || `Merchant request failed (${response.status})`);
          error.code = result.code;
          throw error;
        }
        closeModal();
        showRequestResult(
          'Request sent',
          `Your ${selectedType} request for ${amount.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })} ETB (#${result.requestId}) was sent to ${selectedMerchant.fullname || 'the merchant'} for review.`
        );
      } catch (error) {
        if (error.code === 'INSUFFICIENT_USER_BALANCE') {
          closeModal();
          showWalletInsufficientDialog(error.message);
        } else {
          closeModal();
          showRequestResult(
            error.code === 'INSUFFICIENT_MERCHANT_BALANCE' ? 'Merchant cannot complete this deposit' : 'Request not sent',
            error.message
          );
        }
      } finally {
        submitButton.disabled = false;
      }
    });
  }

  function initProfileButton() {
    if (document.documentElement.dataset.profileClickHandlerAttached === 'true') return;
    document.documentElement.dataset.profileClickHandlerAttached = 'true';
    document.addEventListener('click', function(event) {
      const target = event.target;
      const profileButton = target instanceof Element
        ? target.closest('#profileBtn, [data-action="profile"]')
        : null;
      if (!profileButton) return;
      handleProfileClick(event, profileButton);
    });
  }

  function handleProfileClick(e, profileButton) {
    e.preventDefault();
    e.stopPropagation();
    if (typeof window.requireSignIn === 'function' && !window.requireSignIn()) return;
    openUserProfilePagePopup(profileButton);
  }

  function openUserProfilePagePopup(anchor) {
    const existingPopup = document.getElementById('userProfilePagePopup');
    if (existingPopup) {
      existingPopup.remove();
      document.removeEventListener('click', window.__gobezProfilePopupOutsideHandler || noopHandler, true);
      window.__gobezProfilePopupOutsideHandler = null;
      return;
    }

    const profileButton = anchor instanceof Element ? anchor : document.querySelector('#profileBtn, [data-action="profile"]');
    const popup = document.createElement('div');
    popup.id = 'userProfilePagePopup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'false');
    popup.setAttribute('aria-label', 'User profile');
    popup.style.cssText = 'position:fixed;z-index:10005;display:flex;flex-direction:column;width:min(760px,calc(100vw - 24px));height:min(620px,calc(100vh - 24px));overflow:hidden;border:1px solid var(--theme-border,#cfd4d9);border-radius:14px;background:var(--theme-page,#e3e6ea);box-shadow:0 18px 48px rgba(0,0,0,.28);';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;flex:none;height:44px;min-height:44px;padding:4px 10px 4px 14px;position:relative;z-index:1;background:var(--shell-bg,#191f36);border-bottom:1px solid var(--theme-border,#cfd4d9);color:var(--shell-text,#fff);';

    const headerTitle = document.createElement('strong');
    headerTitle.textContent = 'My Profile';
    headerTitle.style.cssText = 'font:600 14px/1.2 Inter,Arial,sans-serif;';

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close profile');
    closeButton.title = 'Close profile';
    closeButton.textContent = '\u00d7';
    closeButton.style.cssText = 'box-sizing:border-box;flex:0 0 34px;width:34px;height:34px;min-height:0;max-height:34px;padding:0;border:0;border-radius:50%;background:#c62828;color:#fff;font:700 24px/1 Arial,sans-serif;cursor:pointer;display:grid;place-items:center;box-shadow:0 2px 8px rgba(0,0,0,.28);';

    const frame = document.createElement('iframe');
    const profileFrameUrl = '/user-profile.html?tab=profile&popup=1&v=20261208-profile-payments-2';
    frame.src = profileFrameUrl;
    frame.title = 'User profile';
    frame.style.cssText = 'display:block;width:100%;height:0;min-height:0;flex:1 1 0;border:0;background:var(--theme-page,#f4f6f8);';

    const previouslyFocusedElement = document.activeElement;
    const closePopup = function() {
      restoreCorepayFullscreen();
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', window.__gobezProfilePopupOutsideHandler || noopHandler, true);
      window.removeEventListener('message', onFrameMessage);
      window.__gobezProfilePopupOutsideHandler = null;
      popup.remove();
      if (previouslyFocusedElement instanceof HTMLElement) previouslyFocusedElement.focus();
    };
    const onKeyDown = function(event) {
      if (event.key === 'Escape' && !returnToProfileView()) closePopup();
    };
    const onFrameMessage = function(event) {
      if (event.origin !== window.location.origin || event.source !== frame.contentWindow) return;
      if (!event.data) return;
      if (event.data.type === 'profile-logout-complete') {
        closePopup();
        window.location.replace('/');
        return;
      }
      if (event.data.type === 'profile-navigate-corepay') {
        const flow = event.data.flow;
        if (flow !== 'deposit' && flow !== 'withdraw') {
          console.error('The profile requested an invalid COREPAY flow.');
          return;
        }
        openCorepayFullscreen();
        headerTitle.textContent = 'COREPAY';
        closeButton.setAttribute('aria-label', 'Close COREPAY');
        closeButton.title = 'Close COREPAY';
        frame.title = 'COREPAY payment';
        frame.src = `/corepay/?flow=${encodeURIComponent(flow)}&profilePopup=1`;
        return;
      }
      if (event.data.type === 'profile-return-from-corepay') {
        returnToProfileView();
        return;
      }
      if (event.data.type === 'profile-navigate-manual') {
        const flow = event.data.flow;
        const provider = event.data.provider;
        if (flow !== 'deposit' && flow !== 'withdraw') {
          console.error('The profile requested an invalid manual payment flow.');
          return;
        }
        closePopup();
        window.location.assign(`/manualpay/?provider=${encodeURIComponent(provider || 'telebirr')}&flow=${encodeURIComponent(flow)}`);
      }
    };

    const outsideHandler = function(event) {
      const clickTarget = event.target;
      if (!(clickTarget instanceof Node)) return;
      if (popup.contains(clickTarget)) return;
      if (profileButton && profileButton.contains(clickTarget)) return;
      closePopup();
    };
    window.__gobezProfilePopupOutsideHandler = outsideHandler;

    closeButton.addEventListener('click', function() {
      if (!returnToProfileView()) closePopup();
    });
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', outsideHandler, true);
    window.addEventListener('message', onFrameMessage);

    const rect = profileButton ? profileButton.getBoundingClientRect() : null;
    const isMobile = window.innerWidth <= 600;
    const popupWidth = Math.max(1, Math.min(isMobile ? 420 : 760, window.innerWidth - (isMobile ? 16 : 24)));
    const popupHeight = Math.max(1, Math.min(isMobile ? Math.min(560, window.innerHeight * 0.72) : 620, window.innerHeight - 24));
    const edge = isMobile ? 8 : 12;
    const left = Math.max(edge, window.innerWidth - popupWidth - edge);
    const preferredTop = rect ? rect.bottom + 8 : edge;
    const top = Math.max(edge, Math.min(window.innerHeight - popupHeight - edge, preferredTop + popupHeight <= window.innerHeight - edge ? preferredTop : rect ? rect.top - popupHeight - 8 : edge));
    popup.style.boxSizing = 'border-box';
    popup.style.width = popupWidth + 'px';
    popup.style.height = popupHeight + 'px';
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';
    popup.style.right = 'auto';
    popup.style.bottom = 'auto';

    const profilePopupStyle = popup.style.cssText;
    const profileFrameStyle = frame.style.cssText;
    const bodyOverflow = document.body.style.overflow;
    const documentOverflow = document.documentElement.style.overflow;
    let corepayFullscreen = false;
    function openCorepayFullscreen() {
      if (corepayFullscreen) return;
      corepayFullscreen = true;
      popup.style.position = 'fixed';
      popup.style.inset = '0';
      popup.style.left = '0';
      popup.style.top = '0';
      popup.style.right = '0';
      popup.style.bottom = '0';
      popup.style.width = '100vw';
      popup.style.height = '100vh';
      popup.style.maxWidth = '100vw';
      popup.style.maxHeight = '100vh';
      popup.style.zIndex = '10005';
      popup.style.borderRadius = '0';
      popup.style.overflowY = 'auto';
      popup.style.overflowX = 'hidden';
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    }
    function restoreCorepayFullscreen() {
      if (!corepayFullscreen) return;
      corepayFullscreen = false;
      popup.style.cssText = profilePopupStyle;
      frame.style.cssText = profileFrameStyle;
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = documentOverflow;
    }
    function returnToProfileView() {
      if (!corepayFullscreen) return false;
      restoreCorepayFullscreen();
      headerTitle.textContent = 'My Profile';
      closeButton.setAttribute('aria-label', 'Close profile');
      closeButton.title = 'Close profile';
      frame.title = 'User profile';
      frame.src = profileFrameUrl;
      return true;
    }

    header.append(headerTitle, closeButton);
    popup.append(header, frame);
    document.body.append(popup);
    closeButton.focus();
  }

  function noopHandler() {}

  function createProfileOverlay() {
    // Check if full profile overlay already exists (from index.html)
    const existingOverlay = document.getElementById('profileOverlay');
    if (existingOverlay) {
      // Already have the full overlay, just ensure handlers are attached
      attachProfileOverlayHandlers(existingOverlay);
      return existingOverlay;
    }
    
    // Fallback: create minimal overlay if not present
    const overlay = document.createElement('div');
    overlay.id = 'profileOverlay';
    overlay.className = 'profile-overlay site-shell-profile-fallback';
    overlay.style.display = 'none';
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.left = '0';
    overlay.style.width = '100%';
    overlay.style.height = '100%';
    overlay.style.zIndex = '10001';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.background = 'rgba(0, 0, 0, 0.85)';
    overlay.innerHTML = `
      <div class="profile-popup" style="background: var(--shell-card); border: 2px solid var(--shell-border); border-radius: 12px; padding: 24px; max-width: 860px; width: 94%; max-height: 90vh; overflow-y: auto; position: relative; z-index: 10002; box-shadow: 0 8px 32px rgba(0,0,0,0.5);">
        <div class="profile-popup-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
          <h2 style="color: var(--shell-accent); margin: 0; font-size: 1.3rem; font-weight: 700;">Profile</h2>
          <button onclick="closeProfilePopup()" style="background: none; border: none; color: var(--shell-accent); font-size: 1.8rem; cursor: pointer; line-height: 1; padding: 0;">&times;</button>
        </div>
        <div class="profile-tabs" style="display:flex;gap:8px;margin-bottom:14px;">
          <button class="profile-tab" data-tab="profile" style="flex:1;padding:9px 6px;border:1px solid var(--shell-accent-border);border-radius:7px;background:transparent;color:var(--shell-text);font-weight:700;cursor:pointer;">Profile</button>
          <button class="profile-tab active" data-tab="deposit-withdraw" style="flex:1;padding:9px 6px;border:1px solid var(--shell-accent);border-radius:7px;background:var(--shell-accent);color:var(--shell-on-accent);font-weight:700;cursor:pointer;">Deposit/Withdraw</button>
          <button class="profile-tab" data-tab="family-earn" data-translate="family_earn_title" style="flex:1;padding:9px 6px;border:1px solid var(--shell-accent-border);border-radius:7px;background:transparent;color:var(--shell-text);font-weight:700;cursor:pointer;">Family Earn</button>
          <button class="profile-tab" data-tab="transactions" style="flex:1;padding:9px 6px;border:1px solid var(--shell-accent-border);border-radius:7px;background:transparent;color:var(--shell-text);font-weight:700;cursor:pointer;">Transactions</button>
          <button class="profile-tab" data-tab="my-cause" style="flex:1;padding:9px 6px;border:1px solid var(--shell-accent-border);border-radius:7px;background:transparent;color:var(--shell-text);font-weight:700;cursor:pointer;">My Cause</button>
        </div>
        <div class="profile-popup-content">
          <div class="profile-tab-content" data-content="profile" style="display:none;">
            <div style="text-align: center; margin-bottom: 20px;">
              <div id="profileAvatarLetter" style="width: 60px; height: 60px; border-radius: 50%; background: var(--shell-accent); color: var(--shell-on-accent); display: flex; align-items: center; justify-content: center; font-size: 2rem; font-weight: 700; margin: 0 auto 10px;">U</div>
              <div id="profileUsername" style="color: var(--shell-text); font-size: 1.2rem; font-weight: 700; margin-bottom: 4px;">Username</div>
              <div id="profileEmail" style="color: var(--shell-text-muted); font-size: 0.9rem;">email@example.com</div>
            </div>
            <div id="profileContent">
              <form class="profile-popup-details-form" data-profile-save-form>
                <label>City<input id="profileCity" name="city" type="text" autocomplete="address-level2"></label>
                <label>Address<input id="profileAddress" name="address" type="text" autocomplete="street-address"></label>
                <label>Bank account<input id="profileBankAccount" name="bank_account" type="text" autocomplete="off"></label>
                <label>Mobile wallet number<input id="profileWalletAccount" name="wallet_account" type="text" autocomplete="off"></label>
                <p data-profile-save-status role="status" aria-live="polite"></p>
                <button type="submit">Save Profile Details</button>
              </form>
            </div>
            <button class="profile-logout-btn" style="width:100%;margin-top:16px;background:rgba(220,53,69,.2);border:1px solid rgba(220,53,69,.5);color:#FF6347;padding:12px;border-radius:8px;cursor:pointer;font-weight:600;">
              <i class="fas fa-sign-out-alt"></i> Logout
            </button>
          </div>
          <div class="profile-tab-content" data-content="transactions" style="display:none;">
            <h3 class="profile-transactions-heading">Transaction history</h3>
            <div class="profile-transactions-list" role="status" aria-live="polite">
              <p class="profile-transactions-message">Loading your transactions…</p>
            </div>
          </div>
          <div class="profile-tab-content" data-content="family-earn" style="display:none;">
            <h3 data-translate="family_earn_title" style="margin:0 0 10px;color:var(--shell-text);">Family Earn</h3>
            <p data-translate="family_profile_help" style="margin:0 0 12px;color:var(--shell-text-muted);line-height:1.5;">Create child accounts, unlock game earning cards, and track family earnings.</p>
            <button type="button" onclick="closeProfilePopup(); window.location.hash='#/family-earn';" data-translate="open_family_earn" style="width:100%;padding:12px;border:1px solid var(--shell-accent);border-radius:8px;background:var(--shell-accent);color:var(--shell-on-accent);font-weight:800;cursor:pointer;">Open Family Earn</button>
          </div>
          <div class="profile-tab-content" data-content="my-cause" style="display:none;">
            <div class="profile-my-cause">
              <div class="profile-my-cause-heading">
                <div><h3>My Cause</h3><p>Requests, your fund cards, donations received, donor activity, and claim status.</p></div>
                <div class="profile-my-cause-actions">
                  <button type="button" data-profile-cause-refresh>Refresh</button>
                  <button type="button" data-profile-cause-request>Request a Cause</button>
                </div>
              </div>
              <div class="profile-my-cause-tabs" role="tablist" aria-label="My cause sections">
                <button type="button" class="active" data-profile-cause-view="requests">My Requests</button>
                <button type="button" data-profile-cause-view="causes">My Fund Cards</button>
                <button type="button" data-profile-cause-view="donors">Donors &amp; activity</button>
                <button type="button" data-profile-cause-view="donations">My Donations</button>
              </div>
              <p class="profile-my-cause-status" data-profile-cause-status role="status" aria-live="polite"></p>
              <div data-profile-cause-panel="requests"></div>
              <div data-profile-cause-panel="causes" hidden></div>
              <div data-profile-cause-panel="donors" hidden></div>
              <div data-profile-cause-panel="donations" hidden></div>
            </div>
          </div>
          <div class="profile-tab-content active" data-content="deposit-withdraw" style="display:block;">
            <h3 style="margin:0 0 12px;color:var(--shell-text);font-size:1rem;">Deposit &amp; Withdraw</h3>
            <div class="profile-current-phone">
              <span class="profile-current-phone-label">Current mobile number</span>
              <strong id="depositCurrentPhone">Phone number unavailable</strong>
            </div>
            <div class="sub-tabs wallet-sub-tabs" style="display:flex;gap:8px;margin-bottom:12px;">
              <button type="button" class="sub-tab active" data-subtab="deposit">↓ Deposit</button>
              <button type="button" class="sub-tab" data-subtab="withdraw">↑ Withdraw</button>
            </div>
            <div class="sub-tab-content active" data-subcontent="deposit">
              <div class="profile-payment-mode-tabs" data-payment-mode-switcher="deposit" role="tablist" aria-label="Deposit method type">
                <button type="button" class="profile-payment-mode-tab active" data-payment-mode="manual" role="tab" aria-selected="true">Manual</button>
                <button type="button" class="profile-payment-mode-tab" data-payment-mode="automatic" role="tab" aria-selected="false" hidden>Automatic</button>
                <button type="button" class="profile-payment-mode-tab" data-payment-mode="corpay" role="tab" aria-selected="false" hidden>COREPAY</button>
              </div>
              <div data-payment-flow="deposit">
              <div class="profile-payment-mode-panel" data-payment-mode-panel="manual">
              <button type="button" class="wallet-corpay-contact profile-corepay-card" data-corepay-flow="deposit" data-profile-corepay-card data-profile-corepay-card-mode="manual" hidden>
                <span class="profile-corepay-card-title">በCOREPAY ይክፈሉ : ይቀበሉ</span>
                <span>Agent-assisted deposits and withdrawals</span>
                <span class="profile-corepay-card-arrow" aria-hidden="true">→</span>
              </button>
              <div class="profile-wallet-summary">
                <div class="profile-wallet-summary-card">
                  <div class="profile-wallet-summary-label">Main Wallet</div>
                  <strong id="depositMainBalance">0.00 ETB</strong>
                </div>
                <div class="profile-wallet-summary-card">
                  <div class="profile-wallet-summary-label">Bonus Balance</div>
                  <strong id="depositBonusBalance">0.00 ETB</strong>
                </div>
              </div>
              <p style="margin:0 0 10px;color:var(--shell-text-muted);font-size:.8rem;">Choose a payment method to add funds to your wallet.</p>
              <div class="profile-manual-provider-grid" aria-label="Manual deposit providers">
                <a class="profile-manual-provider" href="/manualpay/?provider=telebirr" data-manual-method="manual_deposit_telebirr_enabled"><span aria-hidden="true">📱</span><strong>Telebirr</strong><span>Manual deposit</span></a>
                <a class="profile-manual-provider" href="/manualpay/?provider=ebirr" data-manual-method="manual_deposit_ebirr_enabled"><span aria-hidden="true">📲</span><strong>KAAFIEBIRR</strong><span>Manual deposit</span></a>
                <a class="profile-manual-provider" href="/manualpay/?provider=cbe" data-manual-method="manual_deposit_cbe_enabled"><span aria-hidden="true">🏦</span><strong>CBE BIRR</strong><span>Manual deposit</span></a>
                <a class="profile-manual-provider" href="/manualpay/?provider=bank-transfer" data-manual-method="manual_deposit_bank_enabled"><span aria-hidden="true">🏛️</span><strong>Bank transfer</strong><span>Manual deposit</span></a>
              </div>
              <p class="profile-manual-empty" data-manual-empty="deposit" hidden>No manual deposit methods are currently available.</p>
              <div id="depositOrderHistory" style="margin-top:12px;padding:10px;border:1px solid var(--shell-accent-border);border-radius:8px;color:var(--shell-text-muted);font-size:.78rem;">Deposit order history is available in your wallet.</div>
              </div>
              <div class="profile-payment-mode-panel" data-payment-mode-panel="automatic" hidden>
                <button type="button" class="wallet-corpay-contact profile-corepay-card" data-corepay-flow="deposit" data-profile-corepay-card data-profile-corepay-card-mode="automatic" hidden>
                  <span class="profile-corepay-card-title">በCOREPAY ይክፈሉ : ይቀበሉ</span>
                  <span>Agent-assisted deposits and withdrawals</span>
                  <span class="profile-corepay-card-arrow" aria-hidden="true">→</span>
                </button>
                <h4>Automatic Deposit</h4>
                <p>Choose an available secure payment provider.</p>
                <div id="profileAutomaticDepositProviders" class="profile-automatic-providers" role="status">Loading automatic payment providers…</div>
              </div>
              <div class="profile-payment-mode-panel" data-payment-mode-panel="corpay" hidden>
                <h4>COREPAY agent-assisted deposit</h4>
                <p>Choose an online agent, follow the payment instructions, then submit your amount and optional receipt for review.</p>
                <button type="button" class="wallet-corpay-contact profile-corepay-card" data-corepay-flow="deposit">
                  <span class="profile-corepay-card-title">በCOREPAY ይክፈሉ : ይቀበሉ</span>
                  <span>Agent-assisted deposits and withdrawals</span>
                  <span class="profile-corepay-card-arrow" aria-hidden="true">→</span>
                </button>
              </div>
              </div>
            </div>
            <div class="sub-tab-content" data-subcontent="withdraw" style="display:none;">
              <div class="profile-payment-mode-tabs" data-payment-mode-switcher="withdraw" role="tablist" aria-label="Withdrawal method type">
                <button type="button" class="profile-payment-mode-tab active" data-payment-mode="manual" role="tab" aria-selected="true">Manual</button>
                <button type="button" class="profile-payment-mode-tab" data-payment-mode="automatic" role="tab" aria-selected="false" hidden>Automatic</button>
                <button type="button" class="profile-payment-mode-tab" data-payment-mode="corpay" role="tab" aria-selected="false" hidden>COREPAY</button>
              </div>
              <div data-payment-flow="withdraw">
              <div class="profile-payment-mode-panel" data-payment-mode-panel="manual">
              <button type="button" class="wallet-corpay-contact profile-corepay-card" data-corepay-flow="withdraw" data-profile-corepay-card data-profile-corepay-card-mode="manual" hidden>
                <span class="profile-corepay-card-title">በCOREPAY ይክፈሉ : ይቀበሉ</span>
                <span>Agent-assisted deposits and withdrawals</span>
                <span class="profile-corepay-card-arrow" aria-hidden="true">→</span>
              </button>
              <div class="profile-wallet-summary">
                <div class="profile-wallet-summary-card">
                  <div class="profile-wallet-summary-label">Main Wallet</div>
                  <strong id="withdrawMainBalance">0.00 ETB</strong>
                </div>
                <div class="profile-wallet-summary-card">
                  <div class="profile-wallet-summary-label">Bonus Balance</div>
                  <strong id="withdrawBonusBalance">0.00 ETB</strong>
                </div>
              </div>
              <div class="profile-wallet-summary-card profile-wallet-available">
                Available balance: <strong id="withdrawAvailableBalance">0.00 ETB</strong> <small>(Min: 50 ETB)</small>
              </div>
              <label for="withdrawMethod" style="display:block;margin:8px 0 4px;font-size:.8rem;">Withdrawal Method</label>
              <select id="withdrawMethod" style="box-sizing:border-box;width:100%;padding:9px;border-radius:6px;">
                <option value="telebirr" data-manual-method="manual_withdraw_telebirr_enabled">Telebirr</option>
                <option value="ebirr" data-manual-method="manual_withdraw_ebirr_enabled">KAAFIEBIRR</option>
                <option value="cbe" data-manual-method="manual_withdraw_cbe_enabled">CBE BIRR</option>
                <option value="cbe-bank" data-manual-method="manual_withdraw_cbe_bank_enabled">CBE Bank</option>
                <option value="awash-bank" data-manual-method="manual_withdraw_awash_bank_enabled">Awash Bank</option>
                <option value="dashen-bank" data-manual-method="manual_withdraw_dashen_bank_enabled">Dashen Bank</option>
                <option value="abyssinia-bank" data-manual-method="manual_withdraw_abyssinia_bank_enabled">Abyssinia Bank</option>
              </select>
              <p class="profile-manual-empty" data-manual-empty="withdraw" hidden>No manual withdrawal methods are currently available.</p>
              <label for="withdrawAmount" style="display:block;margin:8px 0 4px;font-size:.8rem;">Amount (ETB)</label>
              <input id="withdrawAmount" type="number" min="50" placeholder="Enter amount" style="box-sizing:border-box;width:100%;padding:9px;border-radius:6px;">
              <label for="withdrawAccount" style="display:block;margin:8px 0 4px;font-size:.8rem;">Account Number</label>
              <input id="withdrawAccount" type="text" placeholder="Enter account number" style="box-sizing:border-box;width:100%;padding:9px;border-radius:6px;">
              <button type="button" id="submitWithdrawRequest" style="width:100%;margin-top:12px;padding:11px;border:0;border-radius:8px;background:var(--shell-accent);color:var(--shell-on-accent);font-weight:700;cursor:pointer;">Request Withdrawal</button>
              <p id="walletRequestFeedback" role="status" style="margin:8px 0 0;font-size:.78rem;"></p>
              <div id="withdrawOrderHistory" style="margin-top:12px;padding:10px;border:1px solid var(--shell-accent-border);border-radius:8px;color:var(--shell-text-muted);font-size:.78rem;">Withdrawal order history is available in your wallet.</div>
              </div>
              <div class="profile-payment-mode-panel" data-payment-mode-panel="automatic" hidden>
                <button type="button" class="wallet-corpay-contact profile-corepay-card" data-corepay-flow="withdraw" data-profile-corepay-card data-profile-corepay-card-mode="automatic" hidden>
                  <span class="profile-corepay-card-title">በCOREPAY ይክፈሉ : ይቀበሉ</span>
                  <span>Agent-assisted deposits and withdrawals</span>
                  <span class="profile-corepay-card-arrow" aria-hidden="true">→</span>
                </button>
                <h4>Automatic Withdrawal</h4>
                <p id="profileAutomaticWithdrawProviders" class="empty-state" role="status">Loading automatic withdrawal providers…</p>
              </div>
              <div class="profile-payment-mode-panel" data-payment-mode-panel="corpay" hidden>
                <h4>COREPAY withdrawal assistance</h4>
                <p>Choose an online agent and submit your withdrawal request for review. If accepted, the requested amount is deducted from your wallet and transferred to the assigned agent for payout.</p>
                <button type="button" class="wallet-corpay-contact profile-corepay-card" data-corepay-flow="withdraw">
                  <span class="profile-corepay-card-title">በCOREPAY ይክፈሉ : ይቀበሉ</span>
                  <span>Agent-assisted deposits and withdrawals</span>
                  <span class="profile-corepay-card-arrow" aria-hidden="true">→</span>
                </button>
              </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    attachProfileOverlayHandlers(overlay);
    return overlay;
  }

  function attachProfileOverlayHandlers(overlay) {
    // Attach logout button handler
    const logoutBtn = overlay.querySelector('.profile-logout-btn');
    if (logoutBtn) {
      logoutBtn.onclick = function() {
        logoutWithConfirmation();
      };
    }
    
    // Attach mobile logout button handler
    const mobileLogoutBtn = overlay.querySelector('.profile-logout-btn-mobile');
    if (mobileLogoutBtn) {
      mobileLogoutBtn.onclick = function() {
        logoutWithConfirmation();
      };
    }
    
    // Balance visibility is handled once by the delegated wallet handler.
    // Profile popup and navigation buttons share this handler.
    
    // Attach deposit/withdraw buttons (both desktop and mobile)
    const depositBtn = overlay.querySelector('#depositBtn');
    const withdrawBtn = overlay.querySelector('#withdrawBtn');
    const mobileDepositBtn = overlay.querySelector('.balance-btn.deposit');
    const mobileWithdrawBtn = overlay.querySelector('.balance-btn.withdraw');
    
    // Use index.html's switchToDepositTab/switchToWithdrawTab if available, else fallback to hash nav
    const depositHandler = function() {
      if (window.switchToDepositTab) {
        window.switchToDepositTab();
      } else if (window.router) {
        window.router.navigate('/fund');
      } else {
        window.location.hash = '#/fund';
      }
      closeProfilePopup();
    };
    const withdrawHandler = function() {
      if (window.switchToWithdrawTab) {
        window.switchToWithdrawTab();
      } else if (window.router) {
        window.router.navigate('/withdraw');
      } else {
        window.location.hash = '#/withdraw';
      }
      closeProfilePopup();
    };
    
    if (depositBtn) depositBtn.onclick = depositHandler;
    if (withdrawBtn) withdrawBtn.onclick = withdrawHandler;
    if (mobileDepositBtn) mobileDepositBtn.onclick = depositHandler;
    if (mobileWithdrawBtn) mobileWithdrawBtn.onclick = withdrawHandler;

    if (typeof window.refreshProfilePaymentSettings === 'function') {
      window.refreshProfilePaymentSettings();
    }

    const walletSubTabs = overlay.querySelectorAll('.wallet-sub-tabs [data-subtab]');
    walletSubTabs.forEach(tab => {
      tab.onclick = function() {
        const subtab = this.getAttribute('data-subtab');
        walletSubTabs.forEach(item => item.classList.toggle('active', item === this));
        overlay.querySelectorAll('.profile-tab-content[data-content="deposit-withdraw"] [data-subcontent]').forEach(content => {
          const active = content.getAttribute('data-subcontent') === subtab;
          content.classList.toggle('active', active);
          content.style.display = active ? 'block' : 'none';
        });
      };
    });

    const withdrawSubmit = overlay.querySelector('#submitWithdrawRequest');
    if (withdrawSubmit) {
      withdrawSubmit.onclick = async function() {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
        const methodSelect = overlay.querySelector('#withdrawMethod');
        const method = methodSelect.value;
        const methodLabel = methodSelect.selectedOptions[0]?.textContent || method;
        const amount = Number(overlay.querySelector('#withdrawAmount').value);
        const account = overlay.querySelector('#withdrawAccount').value.trim();
        const feedback = overlay.querySelector('#walletRequestFeedback');

        if (!currentUser.id) {
          feedback.textContent = 'Please sign in to request a withdrawal.';
          return;
        }
        if (!Number.isFinite(amount) || amount < 50 || !account) {
          feedback.textContent = 'Enter an amount of at least 50 ETB and your account number.';
          return;
        }
        if (amount > (Number(currentUser.balance) || 0)) {
          showWalletInsufficientDialog(
            'Your wallet balance is not enough for this withdrawal. Add funds or choose a smaller amount.'
          );
          feedback.textContent = 'Your wallet balance is not enough for this withdrawal.';
          return;
        }

        withdrawSubmit.disabled = true;
        feedback.textContent = 'Submitting withdrawal request…';
        try {
          const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
          if (!token) throw new Error('Please sign in again before submitting your withdrawal request.');
          const response = await fetch('/api/requests/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              userId: currentUser.id,
              username: currentUser.username || currentUser.name || '',
              type: 'Withdrawal',
              amount,
              description: methodLabel,
              message: account
            })
          });
          const result = await response.json();
          if (!response.ok || !result.success) {
            throw new Error(result.message || `Request failed (${response.status})`);
          }
          overlay.querySelector('#withdrawAmount').value = '';
          overlay.querySelector('#withdrawAccount').value = '';
          feedback.textContent = `Withdrawal request #${result.requestId} submitted for ${amount.toLocaleString()} ETB.`;
        } catch (error) {
          console.error('Could not submit the wallet withdrawal request:', error);
          feedback.textContent = `Could not submit the request: ${error.message}`;
          if (/insufficient|not enough|cannot exceed.*wallet balance/i.test(error.message)) {
            showWalletInsufficientDialog(error.message);
          }
        } finally {
          withdrawSubmit.disabled = false;
        }
      };
    }
    
    // Attach tab handlers for full overlay
    const tabs = overlay.querySelectorAll('.profile-tab, .profile-sidebar-tab');
    tabs.forEach(tab => {
      tab.onclick = function() {
        const tabName = this.getAttribute('data-tab');
        if (window.switchProfileTab) {
          window.switchProfileTab(tabName);
          return;
        }

        overlay.querySelectorAll('.profile-tab').forEach(item => {
          item.classList.toggle('active', item.getAttribute('data-tab') === tabName);
        });
        overlay.querySelectorAll('.profile-sidebar-tab').forEach(item => {
          const isActive = item.getAttribute('data-tab') === tabName;
          item.classList.toggle('active', isActive);
          item.style.background = isActive ? 'var(--shell-accent-soft)' : 'transparent';
          item.style.borderLeftColor = isActive ? 'var(--shell-accent)' : 'transparent';
          item.style.color = isActive ? 'var(--shell-accent)' : 'var(--shell-text-muted)';
        });
        overlay.querySelectorAll('.profile-tab-content').forEach(content => {
          const isActive = content.getAttribute('data-content') === tabName;
          content.classList.toggle('active', isActive);
          content.style.display = isActive ? '' : 'none';
        });
      };
    });
  }

  function openProfilePopup() {
    let profileOverlay = document.getElementById('profileOverlay');
    if (!profileOverlay) {
      profileOverlay = createProfileOverlay();
    } else {
      // Overlay exists (from index.html), ensure handlers are attached
      attachProfileOverlayHandlers(profileOverlay);
    }

    applyNavigationVisibility();
    profileOverlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    // Populate with user data if available
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser') || '{}');
    const currentPhone = currentUser.phone || currentUser.phoneNumber || currentUser.mobile ||
      currentUser.mobile_number || currentUser.phone_number || 'Phone number unavailable';
    const depositCurrentPhone = profileOverlay.querySelector('#depositCurrentPhone');
    if (depositCurrentPhone) depositCurrentPhone.textContent = currentPhone;
    if (currentUser.username) {
      const avatarLetter = document.getElementById('profileAvatarLetter');
      const username = document.getElementById('profileUsername');
      const email = document.getElementById('profileEmail');

      if (avatarLetter) avatarLetter.textContent = currentUser.username.charAt(0).toUpperCase();
      if (username) username.textContent = currentUser.username;
      if (email) email.textContent = currentUser.email || 'No email';
    }

    // Initialize balance display for both desktop and mobile elements
    const balanceElement = document.getElementById('profileBalance');
    const mobileBalanceElement = document.getElementById('mobileProfileBalance');
    const toggleBtn = document.getElementById('balanceToggleBtn');
    const mobileToggleBtn = document.getElementById('mobileBalanceToggleBtn');
    
    if (balanceElement && toggleBtn) {
      window.actualBalance = parseFloat(currentUser.balance) || 0;
      setWalletVisibility(false, { sync: false, dispatch: false });
      balanceElement.textContent = '••••• ETB';
      applyWalletToggleButtonState(toggleBtn, false);
      toggleBtn.style.background = 'var(--shell-accent-soft)';
      toggleBtn.style.borderColor = 'var(--shell-accent-border)';
      toggleBtn.style.color = 'var(--shell-accent)';
    }
    const currentBalance = parseFloat(currentUser.balance) || 0;
    const formattedBalance = formatNavBalance(currentBalance, false);
    ['depositMainBalance', 'withdrawMainBalance', 'withdrawAvailableBalance'].forEach(id => {
      const balanceDisplay = document.getElementById(id);
      if (balanceDisplay) balanceDisplay.textContent = formattedBalance;
    });
    ['depositBonusBalance', 'withdrawBonusBalance'].forEach(id => {
      const balanceDisplay = document.getElementById(id);
      if (balanceDisplay) balanceDisplay.textContent = formatNavBalance(0, false);
    });
    if (mobileBalanceElement && mobileToggleBtn) {
      mobileBalanceElement.textContent = '••••• ETB';
      mobileToggleBtn.innerHTML = '👁️ Show';
    }

    // Show/hide mobile balance bar based on screen size
    const mobileBalanceBar = document.querySelector('.mobile-balance-bar');
    if (mobileBalanceBar) {
      mobileBalanceBar.style.display = window.innerWidth <= 768 ? 'block' : 'none';
    }
    
    // Hide desktop balance-actions on mobile
    updateBalanceActionsVisibility();

    // Auto-switch to deposit/withdraw tab on both mobile and desktop
    setTimeout(() => {
      const depositTab = document.querySelector('.profile-tab[data-tab="deposit-withdraw"]');
      const sidebarTab = document.querySelector('.profile-sidebar-tab[data-tab="deposit-withdraw"]');
      if (depositTab) {
        depositTab.click();
      }
      if (sidebarTab) {
        sidebarTab.click();
      }
    }, 100);

    // Load fund data if fund tab is somehow active (e.g., from previous session)
    const fundTab = document.querySelector('.profile-tab[data-tab="fund"]');
    const fundSidebarTab = document.querySelector('.profile-sidebar-tab[data-tab="fund"]');
    if (fundTab && fundTab.classList.contains('active')) {
      if (window.loadProfileFundData) window.loadProfileFundData();
    }
    if (fundSidebarTab && fundSidebarTab.classList.contains('active')) {
      if (window.loadProfileFundData) window.loadProfileFundData();
    }

    if (window.profileManager && typeof window.profileManager.populateProfilePopup === 'function') {
      window.profileManager.populateProfilePopup();
    }
  }

  // Balance toggle visibility function
  window.toggleBalanceVisibility = function() {
    const balanceElement = document.getElementById('profileBalance');
    const mobileBalanceElement = document.getElementById('mobileProfileBalance');
    const toggleBtn = document.getElementById('balanceToggleBtn');
    const mobileToggleBtn = document.getElementById('mobileBalanceToggleBtn');

    if (!balanceElement || !toggleBtn) return;

    const nextVisible = !getWalletVisibility();
    setWalletVisibility(nextVisible, { sync: false, dispatch: false });

    if (nextVisible) {
      const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
      const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
      const showUnavailableBalance = () => {
        if (balanceElement) balanceElement.textContent = 'Unavailable';
        if (mobileBalanceElement) mobileBalanceElement.textContent = 'Unavailable';
      };
      if (currentUser.id && token) {
        fetch(`${window.location.origin}/api/profile/me`, {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
        })
          .then(res => res.json())
          .then(data => {
            if (data.success && data.user && Number(data.user.id) === Number(currentUser.id)) {
              window.actualBalance = parseFloat(data.user.balance) || 0;
              currentUser.balance = data.user.balance;
              sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
              updateBalanceDisplay();
            } else {
              console.error('Could not load the PostgreSQL profile balance:', data.message || 'Invalid profile response.');
              showUnavailableBalance();
            }
          })
          .catch(error => {
            console.error('Could not load the PostgreSQL profile balance:', error);
            showUnavailableBalance();
          });
      } else {
        showUnavailableBalance();
      }
    } else {
      updateBalanceDisplay();
      toggleBtn.innerHTML = '👁️ Show';
      toggleBtn.style.background = 'var(--shell-accent-soft)';
      toggleBtn.style.borderColor = 'var(--shell-accent-border)';
      toggleBtn.style.color = 'var(--shell-accent)';
      if (mobileToggleBtn) {
        mobileToggleBtn.innerHTML = '👁️ Show';
      }
    }

    function updateBalanceDisplay() {
      const visible = getWalletVisibility();
      const main = formatNavBalance(window.actualBalance, visible);
      const bonus = formatNavBalance(0, visible);
      if (balanceElement) balanceElement.textContent = main;
      if (mobileBalanceElement) mobileBalanceElement.textContent = main;
      ['depositMainBalance', 'withdrawMainBalance', 'withdrawAvailableBalance'].forEach(id => {
        const element = document.getElementById(id);
        if (element) element.textContent = main;
      });
      ['depositBonusBalance', 'withdrawBonusBalance'].forEach(id => {
        const element = document.getElementById(id);
        if (element) element.textContent = bonus;
      });
      const buttonText = visible ? '👁️‍🗨️ Hide' : '👁️ Show';
      if (toggleBtn) toggleBtn.innerHTML = buttonText;
      if (mobileToggleBtn) mobileToggleBtn.innerHTML = buttonText;
      if (window.universalWallet) {
        window.universalWallet.visible = visible;
        window.universalWallet.updateAllDisplays();
      }
      const navBalance = document.getElementById('navBalanceAmount');
      const navToggle = document.getElementById('navBalanceToggle');
      if (navBalance) navBalance.textContent = formatNavBalance(window.actualBalance, visible);
      if (navToggle) {
        navToggle.textContent = visible ? '🙈' : '👁';
        navToggle.setAttribute('aria-pressed', String(visible));
        navToggle.setAttribute('aria-label', visible ? 'Hide balance' : 'Show balance');
        navToggle.title = visible ? 'Hide balance' : 'Show balance';
      }
      window.dispatchEvent(new CustomEvent('wallet-visibility-changed', {
        detail: { visible }
      }));
    }
  };

  function showLogoutConfirmation(message) {
      if (window.authSystem && typeof window.authSystem.showConfirmDialog === 'function') {
          window.authSystem.showConfirmDialog('Logout Confirmation', message, performLogout);
      } else if (confirm(message)) {
          performLogout();
      }
  }

  // Logout with server confirmation
  function logoutWithConfirmation() {
      console.log('🔘 logoutWithConfirmation called from site-shell');
      const currentUser = JSON.parse(localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser') || '{}');
      
      if (currentUser.id) {
          // Show loading state
          if (window.showToast) {
              window.showToast('Checking server status...', 'info');
          }
          
          // Use the Node.js server port 3000
          fetch('/api/auth/logout-confirm', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userId: currentUser.id })
          })
          .then(res => res.json())
          .then(data => {
              console.log('📥 Logout confirm response:', data);
              if (data.success) {
                  // Show server warnings if any
                  let confirmMessage = 'Are you sure you want to logout?';
                  
                  if (data.warnings && data.warnings.length > 0) {
                      confirmMessage = 'Server warnings:\n\n' + data.warnings.join('\n\n') + '\n\nAre you sure you want to logout anyway?';
                  }
                  
                  showLogoutConfirmation(confirmMessage);
              } else {
                  // Server error - fall back to local confirmation
                  console.log('❌ Server error, falling back to local confirm');
                  showLogoutConfirmation('Are you sure you want to logout?');
              }
          })
          .catch(err => {
              console.error('❌ Logout confirm error:', err);
              // Network error - fall back to local confirmation
              showLogoutConfirmation('Are you sure you want to logout?');
          });
      } else {
          // No user ID - fall back to local confirmation
          console.log('⚠️ No user ID, falling back to local confirm');
          showLogoutConfirmation('Are you sure you want to logout?');
      }
  }

  // Actual logout logic
  function performLogout() {
      console.log('🚪 Logging out user...');
      const appToken = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
      if (appToken) {
          fetch('/api/activity/logout', {
              method: 'POST',
              keepalive: true,
              headers: { Authorization: 'Bearer ' + appToken }
          }).catch(function(error) {
              console.error('Could not close the player activity session:', error);
          });
      }
      
      // Clear all login-related data
      localStorage.removeItem('isLoggedIn');
      localStorage.removeItem('currentUser');
      localStorage.removeItem('kasaGamesUser');
      localStorage.removeItem('appSessionToken');
      localStorage.removeItem('fundCachedCredentials');
      sessionStorage.removeItem('isLoggedIn');
      sessionStorage.removeItem('currentUser');
      sessionStorage.removeItem('appSessionToken');
      sessionStorage.removeItem('fundCachedCredentials');

      [localStorage, sessionStorage].forEach(function(storage) {
          for (let index = storage.length - 1; index >= 0; index -= 1) {
              const key = storage.key(index);
              if (key && /telegram.*(auth|session|user|login|qr|contact)|(?:auth|session|user|login|qr|contact).*telegram|^tg(?:[_-])?(?:auth|session|user|login|qr)/i.test(key)) {
                  storage.removeItem(key);
              }
          }
      });
      
      // Clear any game-related session data
      localStorage.removeItem('bingoGameData');
      localStorage.removeItem('speedBingoGameData');
      localStorage.removeItem('spinwinGameData');
      
      closeProfilePopup();
      window.location.replace('/');
  }

  function closeProfilePopup() {
    const profileOverlay = document.getElementById('profileOverlay');
    if (profileOverlay) {
      profileOverlay.style.display = 'none';
      document.body.style.overflow = '';
    }
  }

  // Close popup when clicking outside (on overlay)
  document.addEventListener('click', function(e) {
    const profileOverlay = document.getElementById('profileOverlay');
    if (profileOverlay && e.target === profileOverlay) {
      closeProfilePopup();
    }
  });

  // Close popup with ESC key
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' || e.key === 'Esc') {
      const profileOverlay = document.getElementById('profileOverlay');
      if (profileOverlay && profileOverlay.style.display === 'flex') {
        closeProfilePopup();
      }
    }
  });

  
  // Expose to window for global access (only if not already defined by page)
  if (!window.openProfilePopup) {
    window.openProfilePopup = openProfilePopup;
  }
  if (!window.closeProfilePopup) {
    window.closeProfilePopup = closeProfilePopup;
  }

  function handleCreateAccount(e) {
    e.preventDefault();
    window.location.assign('/auth.html?mode=signup');
  }

  function handleLogin(e) {
    e.preventDefault();
    window.location.assign('/auth.html?mode=login');
  }

  function initRefreshButton() {
    const refreshBtn = document.getElementById('refreshBtn');
    if (!refreshBtn) return;

    refreshBtn.addEventListener('click', function() {
      window.location.reload();
    });
  }

  function initMobileMenu() {
    const button = document.getElementById('siteMobileMenuBtn');
    const panel = document.getElementById('siteMobileMenuPanel');
    if (!button || !panel) return;

    const setOpen = isOpen => {
      panel.hidden = !isOpen;
      button.setAttribute('aria-expanded', String(isOpen));
      button.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
    };

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      positionMobileAuthButtons();
      setOpen(panel.hidden);
    });

    const controls = panel.querySelector('#siteMobileMenuControls');
    if (controls) {
      controls.addEventListener('click', event => {
        if (event.target.closest('.site-theme-picker, .site-support-menu, #langSelect')) return;
        setOpen(false);
      });
      controls.addEventListener('change', event => {
        if (event.target && event.target.id === 'langSelect') setOpen(false);
      });
    }

    const actions = panel.querySelector('#siteMobileMenuActions');
    if (actions) {
      actions.addEventListener('click', event => {
        if (event.target.closest('#siteNotificationButton')) setOpen(false);
      });
    }

    panel.querySelectorAll('.site-mobile-menu-link').forEach(menuItem => {
      menuItem.addEventListener('click', event => {
        const mobileAction = menuItem.getAttribute('data-mobile-action');
        if (menuItem.getAttribute('data-action') === 'promotions') {
          event.preventDefault();
          event.stopImmediatePropagation();
          openSharedPromotionsPopup(menuItem);
          setOpen(false);
          return;
        }

        setOpen(false);
        if (mobileAction === 'refresh') {
          event.preventDefault();
          event.stopImmediatePropagation();
          window.location.reload();
        } else if (mobileAction === 'how-to-play') {
          event.preventDefault();
          event.stopImmediatePropagation();
          showHowToPlayPopup();
        } else if (mobileAction === 'scan-ticket') {
          event.preventDefault();
          event.stopImmediatePropagation();
          openTicketScanner();
        }
      });
    });

    document.addEventListener('click', event => {
      if (!panel.hidden && !button.contains(event.target) && !panel.contains(event.target)) {
        setOpen(false);
      }
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.hidden) {
        setOpen(false);
        button.focus();
      }
    });
  }

  function initSupportMenus() {
    const menus = Array.from(document.querySelectorAll('.site-support-menu'));
    if (!menus.length) return;

    const closeMenu = menu => {
      const button = menu.querySelector('.site-support-btn');
      const dropdown = menu.querySelector('.site-support-dropdown');
      if (dropdown) dropdown.hidden = true;
      if (button) button.setAttribute('aria-expanded', 'false');
    };

    menus.forEach(menu => {
      const button = menu.querySelector('.site-support-btn');
      const dropdown = menu.querySelector('.site-support-dropdown');
      const chatButton = menu.querySelector('[data-support-chat]');
      if (!button || !dropdown || button.dataset.bound === 'true') return;
      button.dataset.bound = 'true';
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        const isOpen = !dropdown.hidden;
        menus.forEach(closeMenu);
        dropdown.hidden = isOpen;
        button.setAttribute('aria-expanded', String(!isOpen));
      });
      if (chatButton) {
        chatButton.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          menus.forEach(closeMenu);
          const mobilePanel = document.getElementById('siteMobileMenuPanel');
          const mobileButton = document.getElementById('siteMobileMenuBtn');
          if (mobilePanel && menu.closest('#siteMobileMenuPanel')) {
            mobilePanel.hidden = true;
            if (mobileButton) mobileButton.setAttribute('aria-expanded', 'false');
          }
          if (typeof window.openLiveChat === 'function') window.openLiveChat();
          else console.error('Live chat is not available on this page.');
        });
      }
    });

    document.addEventListener('click', event => {
      menus.forEach(menu => {
        if (!menu.contains(event.target)) closeMenu(menu);
      });
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') menus.forEach(closeMenu);
    });
  }

  function initMobileBetSlipButton() {
    const button = document.getElementById('siteMobileBetSlipBtn');
    const menu = document.getElementById('siteBetslipGameMenu');
    const quizButton = document.getElementById('quizBetslipButton');
    if (!button || !menu) return;

    const syncKenoVisibility = () => {
      const route = String(window.location.hash || '')
        .replace(/^#/, '')
        .split(/[?#]/)[0]
        .replace(/\/+$/, '')
        .toLowerCase();
      const isKenoRoute = ['/red-keno', '/redkeno', '/fast-keno'].includes(route) ||
        Boolean(document.getElementById('page-red-keno') ||
          document.getElementById('page-fast-keno'));
      const hideBottomBars = isKenoRoute && window.matchMedia('(max-width: 768px)').matches;
      document.body.classList.toggle('keno-mobile-bottom-bars-hidden', hideBottomBars);
      button.hidden = hideBottomBars;
      if (hideBottomBars) {
        button.style.setProperty('display', 'none', 'important');
        menu.hidden = true;
        menu.style.setProperty('display', 'none', 'important');
      } else {
        button.style.removeProperty('display');
        menu.style.removeProperty('display');
      }
    };
    syncKenoVisibility();
    window.addEventListener('hashchange', syncKenoVisibility);
    window.addEventListener('routeChanged', syncKenoVisibility);
    window.addEventListener('pageLoaded', syncKenoVisibility);
    window.addEventListener('resize', syncKenoVisibility);

    const setOpen = isOpen => {
      menu.hidden = !isOpen;
      button.setAttribute('aria-expanded', String(isOpen));
    };
    const openPredictionBetslip = () => Boolean(
      window.sportPredictionApp &&
      typeof window.sportPredictionApp.openSlip === 'function' &&
      window.sportPredictionApp.openSlip('open')
    );

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      setOpen(menu.hidden);
    });

    if (quizButton) {
      quizButton.addEventListener('click', () => {
        if (!menu.hidden) setOpen(false);
      });
    }

    menu.addEventListener('click', event => {
      const closeButton = event.target.closest('[data-close-betslip-menu]');
      if (closeButton) {
        setOpen(false);
        button.focus();
        return;
      }

      const gameButton = event.target.closest('[data-betslip-route]');
      if (!gameButton) return;

      const route = gameButton.getAttribute('data-betslip-route');
      setOpen(false);
      if (route === '/sport-prediction') {
        if (openPredictionBetslip()) return;
        const onPageLoaded = pageEvent => {
          if (!pageEvent.detail || pageEvent.detail.page !== 'sport-prediction') return;
          window.removeEventListener('pageLoaded', onPageLoaded);
          window.clearTimeout(timeout);
          if (!openPredictionBetslip()) {
            console.error('The Sport Prediction betslip could not be opened after navigation.');
          }
        };
        const timeout = window.setTimeout(() => {
          window.removeEventListener('pageLoaded', onPageLoaded);
          console.error('Timed out while opening the Sport Prediction betslip.');
        }, 10000);
        window.addEventListener('pageLoaded', onPageLoaded);
      }
      navigateToRoute(route);
    });

    document.addEventListener('click', event => {
      if (!menu.hidden && !menu.contains(event.target) &&
          !button.contains(event.target)) {
        setOpen(false);
      }
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        setOpen(false);
        button.focus();
      }
    });
  }

  function openTicketScanner() {
    const existing = document.getElementById('siteTicketScanner');
    if (existing) {
      if (typeof existing.closeScanner === 'function') existing.closeScanner();
      else existing.remove();
    }

    const overlay = document.createElement('div');
    overlay.id = 'siteTicketScanner';
    overlay.className = 'site-ticket-scanner-overlay';
    overlay.innerHTML = `
      <button class="site-ticket-scanner-backdrop" type="button" aria-label="Close ticket scanner"></button>
      <section class="site-ticket-scanner-dialog" role="dialog" aria-modal="true" aria-labelledby="siteTicketScannerTitle">
        <header class="site-ticket-scanner-header">
          <div>
            <p>GOBEZ GAMES</p>
            <h2 id="siteTicketScannerTitle">Scan / check ticket</h2>
          </div>
          <button class="site-ticket-scanner-close" type="button" aria-label="Close scanner">×</button>
        </header>
        <div class="site-ticket-scanner-camera">
          <video class="site-ticket-scanner-video" playsinline muted></video>
          <div class="site-ticket-scanner-frame" aria-hidden="true"></div>
          <p class="site-ticket-scanner-status" role="status" aria-live="polite">Starting camera…</p>
        </div>
        <div class="site-ticket-scanner-manual">
          <label for="siteTicketScannerCode">Or enter/scan the ticket number</label>
          <div>
            <input id="siteTicketScannerCode" type="text" inputmode="text" autocomplete="off"
              maxlength="64" placeholder="Enter or scan a ticket number">
            <button class="site-ticket-scanner-check" type="button">Check</button>
          </div>
        </div>
        <section class="site-ticket-result" aria-live="polite" hidden>
          <h3 class="site-ticket-result-status"></h3>
          <dl class="site-ticket-result-details"></dl>
        </section>
      </section>
    `;
    document.body.appendChild(overlay);

    const video = overlay.querySelector('.site-ticket-scanner-video');
    const status = overlay.querySelector('.site-ticket-scanner-status');
    const input = overlay.querySelector('#siteTicketScannerCode');
    const result = overlay.querySelector('.site-ticket-result');
    const resultStatus = overlay.querySelector('.site-ticket-result-status');
    const resultDetails = overlay.querySelector('.site-ticket-result-details');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    let stream = null;
    let scanTimer = null;
    let closed = false;
    let checking = false;

    const stopCamera = () => {
      if (scanTimer !== null) {
        window.clearTimeout(scanTimer);
        scanTimer = null;
      }
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
        stream = null;
      }
      video.srcObject = null;
    };
    const close = () => {
      if (closed) return;
      closed = true;
      stopCamera();
      overlay.remove();
      document.removeEventListener('keydown', onKeydown);
    };
    const onKeydown = event => {
      if (event.key === 'Escape') close();
    };
    overlay.closeScanner = close;
    const setStatus = (message, isError = false) => {
      status.textContent = message;
      status.classList.toggle('is-error', isError);
    };
    const ticketCodeFromValue = value => {
      const text = String(value || '').trim();
      try {
        const url = new URL(text, window.location.origin);
        const code = url.searchParams.get('code') ||
          url.searchParams.get('ticketCode') ||
          url.searchParams.get('ticket_code');
        if (code) return code.replace(/[\s*]/g, '');
      } catch (error) {
        if (/^https?:/i.test(text)) {
          throw new Error('The scanned QR code contains an invalid ticket link.');
        }
      }
      return text.replace(/[\s*]/g, '');
    };
    const checkTicket = async rawValue => {
      if (checking) return;
      let code;
      try {
        code = ticketCodeFromValue(rawValue);
      } catch (error) {
        setStatus(error.message, true);
        return;
      }
      input.value = code;
      if (!/^(?:[0-9]{19}|SW-[A-F0-9]{12}|BINGO-[1-9][0-9]*|(?:DOG|HORSE|CAR)-[A-F0-9]{12})$/i.test(code)) {
        setStatus('Enter a valid ticket number or scan a supported game ticket QR code.', true);
        return;
      }

      checking = true;
      stopCamera();
      result.hidden = true;
      setStatus('Checking ticket…');
      try {
        const urls = /^[0-9]{19}$/.test(code)
          ? [
            `/api/cashier/redkeno/tickets/check/${encodeURIComponent(code)}`,
            `/api/cashier/tickets/check/${encodeURIComponent(code)}`
          ]
          : [`/api/cashier/tickets/check/${encodeURIComponent(code)}`];
        let ticket = null;
        for (const url of urls) {
          const response = await fetch(url, {
            cache: 'no-store',
            headers: { Accept: 'application/json' }
          });
          const payload = await response.json();
          if (response.status === 404) continue;
          if (!response.ok || !payload.success || !payload.ticket) {
            throw new Error(payload.message || 'Could not check this ticket.');
          }
          ticket = payload.ticket;
          break;
        }
        if (!ticket) throw new Error('Ticket not found.');

        const statusLabel = ticket.expired
          ? 'EXPIRED'
          : String(ticket.status || 'unknown').toUpperCase();
        resultStatus.textContent = statusLabel;
        resultStatus.className = `site-ticket-result-status is-${String(ticket.status || 'unknown').toLowerCase()}`;
        resultDetails.replaceChildren();
        const addDetail = (label, value) => {
          const term = document.createElement('dt');
          const description = document.createElement('dd');
          term.textContent = label;
          description.textContent = String(value);
          resultDetails.append(term, description);
        };
        const details = [
          ['Ticket', ticket.ticketCode || ticket.ticket_code || code],
          ['Game', ticket.gameName || ticket.game || '—'],
          ['Round', ticket.round == null ? '—' : `#${String(ticket.round).padStart(6, '0')}`],
          ['Status', statusLabel]
        ];
        if (Array.isArray(ticket.picks) && ticket.picks.length) {
          details.push(['Numbers', ticket.picks.join(' · ')]);
        }
        if (ticket.hits && ticket.hits.length) {
          details.push(['Hits', ticket.status === 'open' ? 'Pending' : ticket.hits.join(' · ')]);
        }
        if (ticket.selection) details.push(['Selection', ticket.selection]);
        if (ticket.card != null) details.push(['Card', ticket.card]);
        const selections = Array.isArray(ticket.selections) ? ticket.selections : [];
        if (selections.length) {
          details.push(['Selections', selections.map(selection => {
            const teams = [selection.home_team_name || selection.home, selection.away_team_name || selection.away]
              .filter(Boolean).join(' vs ');
            const pick = selection.pick_label || selection.label || selection.pickLabel || '';
            const market = selection.market_key || selection.marketKey || '';
            const item = [teams, market, pick].filter(Boolean).join(' · ');
            return selection.result ? `${item} (${selection.result})` : item;
          }).filter(Boolean).join(' | ')]);
        }
        if (Array.isArray(ticket.bets) && ticket.bets.length) {
          details.push(['Bets', ticket.bets.map(bet => bet.label || bet.betType).filter(Boolean).join(' · ')]);
        }
        if (ticket.winningNumber != null) details.push(['Winning number', ticket.winningNumber]);
        if (ticket.stake != null) details.push(['Stake', `${(Number(ticket.stake) || 0).toFixed(2)} ETB`]);
        if (ticket.odds != null) details.push(['Odds', `${(Number(ticket.odds) || 0).toFixed(2)}x`]);
        if (ticket.payout != null) details.push(['Win amount', `${(Number(ticket.payout) || 0).toFixed(2)} ETB`]);
        if (ticket.potentialWin != null) details.push(['Possible win', `${(Number(ticket.potentialWin) || 0).toFixed(2)} ETB`]);
        const shop = [ticket.shopName, ticket.location].filter(Boolean).join(' · ');
        if (shop) details.push(['Shop', shop]);
        if (ticket.issuedAt || ticket.createdAt) {
          const issuedAt = new Date(ticket.issuedAt || ticket.createdAt);
          details.push(['Issued', Number.isFinite(issuedAt.getTime()) ? issuedAt.toLocaleString() : ticket.issuedAt || ticket.createdAt]);
        }
        details.forEach(([label, value]) => {
          addDetail(label, value);
        });
        result.hidden = false;
        setStatus('Ticket information loaded.');
      } catch (error) {
        console.error('Unable to check scanned ticket:', error);
        if (error.message === 'Ticket not found.') {
          resultStatus.textContent = 'TICKET NOT FOUND';
          resultStatus.className = 'site-ticket-result-status is-not-found';
          resultDetails.replaceChildren();
          const term = document.createElement('dt');
          const description = document.createElement('dd');
          term.textContent = 'Ticket';
          description.textContent = code;
          resultDetails.append(term, description);
          result.hidden = false;
        }
        setStatus(error.message || 'Unable to check this ticket.', true);
      } finally {
        checking = false;
      }
    };
    const scanFrame = () => {
      if (closed || !stream) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && context) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = typeof window.jsQR === 'function'
          ? window.jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' })
          : null;
        if (decoded && decoded.data) {
          checkTicket(decoded.data);
          return;
        }
      }
      scanTimer = window.setTimeout(scanFrame, 180);
    };
    const startCamera = async () => {
      if (typeof window.jsQR !== 'function') {
        setStatus('The QR scanner did not load. Enter the ticket number below.', true);
        return;
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setStatus('Camera scanning is unavailable in this browser. Enter the ticket number below.', true);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' } }
        });
        if (closed) {
          stream.getTracks().forEach(track => track.stop());
          stream = null;
          return;
        }
        video.srcObject = stream;
        await video.play();
        setStatus('Point the camera at the ticket QR code.');
        scanFrame();
      } catch (error) {
        stopCamera();
        console.warn('Ticket scanner camera could not start:', error);
        setStatus('Allow camera access to scan, or enter the ticket number below.', true);
      }
    };

    overlay.querySelector('.site-ticket-scanner-close').addEventListener('click', close);
    overlay.querySelector('.site-ticket-scanner-backdrop').addEventListener('click', close);
    overlay.querySelector('.site-ticket-scanner-check').addEventListener('click', () => checkTicket(input.value));
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') checkTicket(input.value);
    });
    document.addEventListener('keydown', onKeydown);
    startCamera();
  }

  function initMobileMenuUpdateCount() {
    const button = document.getElementById('siteMobileMenuBtn');
    const panel = document.getElementById('siteMobileMenuPanel');
    const badge = document.getElementById('siteMobileMenuNewCount');
    if (!button || !panel || !badge) return;

    const updateCount = () => {
      const updateIds = new Set();
      panel.querySelectorAll('.site-new-badge:not([hidden])').forEach(itemBadge => {
        const item = itemBadge.closest('[data-new-id]');
        if (item) {
          updateIds.add(item.getAttribute('data-new-id'));
        } else if (itemBadge.closest('[data-referral-updates]')) {
          updateIds.add('referral-updates');
        }
      });

      const promotionCount = Array.from(
        panel.querySelectorAll('.site-promotion-new-badge:not([hidden])')
      ).reduce((total, promotionBadge) => {
        const countMatch = (promotionBadge.title || '').match(/^(\d+)/);
        return Math.max(total, countMatch ? Number(countMatch[1]) : 1);
      }, 0);
      const count = updateIds.size + promotionCount;
      badge.hidden = count === 0;
      badge.textContent = `NEW ${count > 99 ? '99+' : count}`;
      const label = count
        ? `Open navigation menu, ${count} new update${count === 1 ? '' : 's'}`
        : 'Open navigation menu';
      button.setAttribute('aria-label', label);
      button.title = count ? `${count} new menu update${count === 1 ? '' : 's'}` : '';
    };

    updateCount();
    const observer = new MutationObserver(updateCount);
    observer.observe(panel, {
      attributes: true,
      attributeFilter: ['hidden', 'title'],
      childList: true,
      subtree: true
    });
  }

  function initHelpButton() {
    const helpBtn = document.getElementById('helpBtn');
    if (!helpBtn) return;

    helpBtn.addEventListener('click', function(e) {
      e.preventDefault();
      showHowToPlayPopup();
    });
  }

  function initPromotionMenu() {
    const button = document.getElementById('sitePromotionBtn');
    if (!button) return;

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      openSharedPromotionsPopup(button);
    });
  }

  function initBonusMenu() {
    const bonusBtn = document.getElementById('bonusBtn');
    const bonusDropdown = document.getElementById('bonusDropdown');
    if (!bonusBtn || !bonusDropdown) return;
    initDropdownNewCount(bonusBtn, bonusDropdown, 'bonusNewCount', 'Bonus');
    const gamesBtn = document.getElementById('gamesBtn');
    const gamesDropdown = document.getElementById('gamesDropdown');

    bonusBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      if (gamesBtn && gamesDropdown) {
        gamesDropdown.classList.remove('show');
        gamesBtn.classList.remove('active');
        gamesBtn.setAttribute('aria-expanded', 'false');
      }
      const isOpen = bonusDropdown.classList.toggle('show');
      bonusBtn.classList.toggle('active', isOpen);
      bonusBtn.setAttribute('aria-expanded', isOpen);
    });

    // Close on click outside
    document.addEventListener('click', function(e) {
      if (!bonusBtn.contains(e.target) && !bonusDropdown.contains(e.target)) {
        bonusDropdown.classList.remove('show');
        bonusBtn.classList.remove('active');
        bonusBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Handle dropdown item clicks (navigation)
    bonusDropdown.querySelectorAll('.site-bonus-dropdown-item').forEach(item => {
      item.addEventListener('click', function(e) {
        const route = this.getAttribute('data-route');
        if (route) {
          e.preventDefault();
          navigateToRoute(route);
          bonusDropdown.classList.remove('show');
          bonusBtn.classList.remove('active');
          bonusBtn.setAttribute('aria-expanded', 'false');
        }
      });
    });
  }

  function initGamesMenu() {
    const gamesBtn = document.getElementById('gamesBtn');
    const gamesDropdown = document.getElementById('gamesDropdown');
    if (!gamesBtn || !gamesDropdown) return;
    initDropdownNewCount(gamesBtn, gamesDropdown, 'gamesNewCount', 'Games');
    const bonusBtn = document.getElementById('bonusBtn');
    const bonusDropdown = document.getElementById('bonusDropdown');

    gamesBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      if (bonusBtn && bonusDropdown) {
        bonusDropdown.classList.remove('show');
        bonusBtn.classList.remove('active');
        bonusBtn.setAttribute('aria-expanded', 'false');
      }
      const isOpen = gamesDropdown.classList.toggle('show');
      gamesBtn.classList.toggle('active', isOpen);
      gamesBtn.setAttribute('aria-expanded', isOpen);
      document.body.classList.toggle('site-games-menu-open', isOpen);
    });

    // Close on click outside
    document.addEventListener('click', function(e) {
      if (!gamesBtn.contains(e.target) && !gamesDropdown.contains(e.target)) {
        gamesDropdown.classList.remove('show');
        gamesBtn.classList.remove('active');
        gamesBtn.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('site-games-menu-open');
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && gamesDropdown.classList.contains('show')) {
        gamesDropdown.classList.remove('show');
        gamesBtn.classList.remove('active');
        gamesBtn.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('site-games-menu-open');
        gamesBtn.focus();
      }
    });

    // Handle dropdown item clicks (navigation)
    gamesDropdown.querySelectorAll('.site-games-dropdown-item').forEach(item => {
      item.addEventListener('click', function(e) {
        const directPath = this.getAttribute('data-direct-path');
        if (directPath) {
          e.preventDefault();
          window.location.assign(directPath);
          return;
        }

        const route = this.getAttribute('data-route');
        if (route) {
          e.preventDefault();
          navigateToRoute(route);
          gamesDropdown.classList.remove('show');
          gamesBtn.classList.remove('active');
          gamesBtn.setAttribute('aria-expanded', 'false');
          document.body.classList.remove('site-games-menu-open');
        }
      });
    });
  }

  function initDropdownNewCount(button, dropdown, badgeId, menuName) {
    const badge = document.getElementById(badgeId);
    if (!badge) return;

    dropdown.querySelectorAll('[data-new-id]').forEach(item => {
      syncNewBadge(item);
      item.addEventListener('click', () => markNewBadgeSeen(item), { once: true });
    });

    const updateCount = () => {
      const newCount = Array.from(dropdown.querySelectorAll('.site-new-badge'))
        .filter(itemBadge => !itemBadge.hidden && !itemBadge.closest('[hidden]')).length;
      badge.hidden = newCount === 0;
      badge.textContent = `NEW ${newCount > 99 ? '99+' : newCount}`;
      button.setAttribute('aria-label', newCount
        ? `${menuName} Menu, ${newCount} new`
        : `${menuName} Menu`);
    };

    updateCount();
    const observer = new MutationObserver(updateCount);
    observer.observe(dropdown, {
      attributes: true,
      attributeFilter: ['hidden'],
      childList: true,
      subtree: true
    });
  }

  function showHowToPlayPopup() {
    const existing = document.getElementById('howToPlayPopup');
    if (existing) {
      existing.remove();
      return;
    }

    const popup = document.createElement('div');
    popup.id = 'howToPlayPopup';
    popup.className = 'site-guide-overlay';
    popup.setAttribute('role', 'presentation');
    popup.innerHTML = `
      <button class="site-guide-backdrop" type="button" aria-label="Close How to Play guide" data-translate-aria-label="guide_close"></button>
      <section class="site-guide-dialog" role="dialog" aria-modal="true" aria-labelledby="siteGuideTitle">
        <div class="site-guide-responsible" data-translate="guide_responsible_banner">21+ PLAY RESPONSIBLY</div>
        <header class="site-guide-header">
          <div>
            <p class="site-guide-eyebrow">GOBEZ GAMES</p>
            <h2 id="siteGuideTitle" data-translate="guide_title">How to Play</h2>
          </div>
          <button class="site-guide-close" type="button" aria-label="Close guide" data-translate-aria-label="close">×</button>
        </header>
        <div class="site-guide-viewport">
          <div class="site-guide-track">
            <article class="site-guide-slide" aria-hidden="false">
              <span class="site-guide-slide-icon" aria-hidden="true">🎮</span>
              <h3 data-translate="guide_welcome_title">Welcome to Gobez Games</h3>
              <p data-translate="guide_welcome_choose_game">Choose a game from the Games menu or home page. Open a game to see its rooms, rules, and available ways to play.</p>
              <p data-translate="guide_welcome_menu">Use the top menu to find your profile, notifications, promotions, language, and display settings.</p>
            </article>
            <article class="site-guide-slide" aria-hidden="true">
              <span class="site-guide-slide-icon" aria-hidden="true">🎱</span>
              <h3 data-translate="guide_bingo_title">Bingo, Speed Bingo &amp; Spin &amp; Win</h3>
              <p data-translate="guide_bingo_rooms">Select an available room and review its entry cost and rules before joining. Confirm your selection, then follow the round on screen.</p>
              <p data-translate="guide_bingo_numbers">For number games, watch the called numbers and the displayed win conditions. Game controls and results appear in each game.</p>
            </article>
            <article class="site-guide-slide" aria-hidden="true">
              <span class="site-guide-slide-icon" aria-hidden="true">🎰</span>
              <h3 data-translate="guide_casino_title">Casino, Keno &amp; Virtual Games</h3>
              <p data-translate="guide_casino_instructions">Open a game to view its instructions first. Choose your play options, check the stake, and confirm only when you are ready.</p>
              <p data-translate="guide_casino_rules">Each game has its own rules and results. Play within your limits; outcomes are not guaranteed.</p>
            </article>
            <article class="site-guide-slide" aria-hidden="true">
              <span class="site-guide-slide-icon" aria-hidden="true">⚽</span>
              <h3 data-translate="guide_sports_title">Sports, bonuses &amp; your wallet</h3>
              <p data-translate="guide_sports_explore">Explore Sport Bet, Sport Prediction, Leaderboard, and current Promotions from the navigation menu. Read terms and deadlines before joining offers.</p>
              <p data-translate="guide_sports_fund">Use Fund to review deposit and withdrawal options. Check your balance and transaction details in your profile.</p>
            </article>
            <article class="site-guide-slide" aria-hidden="true">
              <span class="site-guide-slide-icon" aria-hidden="true">💛</span>
              <h3 data-translate="guide_responsible_title">Keep play responsible</h3>
              <p data-translate="guide_responsible_age">For adults aged 21 and over. Set a budget and time limit, never chase losses, and take a break whenever play stops being fun.</p>
              <p data-translate="guide_responsible_support">Do not play with money needed for essentials. If gambling is causing harm, stop and seek support from someone you trust.</p>
              <a class="site-guide-full-link" href="#/how-to-play" data-route="/how-to-play" data-translate="guide_open_full">Open the full guide →</a>
            </article>
          </div>
        </div>
        <footer class="site-guide-footer">
          <div class="site-guide-pagination" aria-label="Guide page" data-translate-aria-label="guide_page_label"></div>
          <div class="site-guide-controls">
            <button class="site-guide-prev" type="button" data-translate="back">Back</button>
            <span class="site-guide-counter" aria-live="polite"></span>
            <button class="site-guide-next" type="button" data-translate="next">Next</button>
          </div>
        </footer>
      </section>
    `;

    document.body.appendChild(popup);
    const dialog = popup.querySelector('.site-guide-dialog');
    const track = popup.querySelector('.site-guide-track');
    const slides = Array.from(popup.querySelectorAll('.site-guide-slide'));
    const dots = popup.querySelector('.site-guide-pagination');
    const previous = popup.querySelector('.site-guide-prev');
    const next = popup.querySelector('.site-guide-next');
    const counter = popup.querySelector('.site-guide-counter');
    let activeSlide = 0;
    let touchStartX = null;
    let touchStartY = null;

    slides.forEach((slide, index) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'site-guide-dot';
      dot.setAttribute('aria-label', `${window.t ? window.t('guide_page_label') : 'Guide page'} ${index + 1}`);
      dot.addEventListener('click', () => showSlide(index));
      dots.appendChild(dot);
    });

    const close = () => {
      popup.remove();
      document.removeEventListener('keydown', onKeydown);
      window.removeEventListener('languageChanged', onGuideLanguageChanged);
    };
    const showSlide = index => {
      activeSlide = Math.max(0, Math.min(slides.length - 1, index));
      track.style.transform = `translateX(-${activeSlide * 100}%)`;
      slides.forEach((slide, slideIndex) => {
        slide.setAttribute('aria-hidden', String(slideIndex !== activeSlide));
      });
      dots.querySelectorAll('.site-guide-dot').forEach((dot, dotIndex) => {
        dot.classList.toggle('is-active', dotIndex === activeSlide);
        dot.setAttribute('aria-current', dotIndex === activeSlide ? 'step' : 'false');
      });
      previous.disabled = activeSlide === 0;
      next.textContent = window.t
        ? window.t(activeSlide === slides.length - 1 ? 'guide_done' : 'next')
        : (activeSlide === slides.length - 1 ? 'Done' : 'Next');
      counter.textContent = `${activeSlide + 1} / ${slides.length}`;
    };
    const onGuideLanguageChanged = () => {
      showSlide(activeSlide);
      dots.querySelectorAll('.site-guide-dot').forEach((dot, index) => {
        dot.setAttribute('aria-label', `${window.t ? window.t('guide_page_label') : 'Guide page'} ${index + 1}`);
      });
    };
    const onKeydown = event => {
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowRight') showSlide(activeSlide + 1);
      if (event.key === 'ArrowLeft') showSlide(activeSlide - 1);
    };

    popup.querySelector('.site-guide-close').addEventListener('click', close);
    popup.querySelector('.site-guide-backdrop').addEventListener('click', close);
    previous.addEventListener('click', () => showSlide(activeSlide - 1));
    next.addEventListener('click', () => {
      if (activeSlide === slides.length - 1) close();
      else showSlide(activeSlide + 1);
    });
    const guideLink = popup.querySelector('[data-route]');
    guideLink.addEventListener('click', event => {
      event.preventDefault();
      close();
      navigateToRoute(guideLink.getAttribute('data-route'));
    });
    dialog.addEventListener('touchstart', event => {
      const touch = event.changedTouches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
    }, { passive: true });
    dialog.addEventListener('touchend', event => {
      if (touchStartX === null || touchStartY === null) return;
      const touch = event.changedTouches[0];
      const deltaX = touch.clientX - touchStartX;
      const deltaY = touch.clientY - touchStartY;
      if (Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY)) {
        showSlide(activeSlide + (deltaX < 0 ? 1 : -1));
      }
      touchStartX = null;
      touchStartY = null;
    }, { passive: true });
    document.addEventListener('keydown', onKeydown);
    window.addEventListener('languageChanged', onGuideLanguageChanged);
    showSlide(0);
    popup.querySelector('.site-guide-close').focus();
  }

  function initBottomNav() {
    const bottomNav = document.getElementById('siteBottomNav');
    if (!bottomNav) return;

    bottomNav.addEventListener('click', function(e) {
      const item = e.target.closest('.site-bottom-nav-item');
      if (!item) return;

      const route = item.getAttribute('data-route');
      if (route && !window.router) {
        e.preventDefault();
        navigateToRoute(route);
      }
    });
  }

  function initWalletProfileLinks() {
    document.addEventListener('click', function(e) {
      const item = e.target.closest('[data-action="wallet-profile"]');
      if (!item) return;

      e.preventDefault();
      handleProfileClick(e);
    });
  }

  function initNavLinks() {
    document.querySelectorAll('.site-nav-link, .site-secondary-link, .site-provider-card, .site-provider-view-all, .site-provider-btn').forEach(link => {
      if (link.dataset.navHandlerAttached) return;
      link.dataset.navHandlerAttached = 'true';
      syncNewBadge(link);
      if (link.hasAttribute('data-new-id')) {
        link.addEventListener('click', () => markNewBadgeSeen(link));
      }

      link.addEventListener('click', function(e) {
        const directPath = this.getAttribute('data-direct-path');
        if (directPath) {
          e.preventDefault();
          window.location.assign(directPath);
          return;
        }

        const route = this.getAttribute('data-route');
        const action = this.getAttribute('data-action');

        if (action) {
          e.preventDefault();
          if (action === 'profile') {
            handleProfileClick(e);
          } else if (action === 'promotions') {
            openSharedPromotionsPopup(this);
          }
          return;
        }

        if (route) {
          e.preventDefault();
          e.stopPropagation();

          navigateToRoute(route);

          // Close any open provider panels after navigating
          document.querySelectorAll('.site-provider-panel.show').forEach(panel => {
            panel.classList.remove('show');
          });
          document.querySelectorAll('.site-provider-btn.active').forEach(btn => {
            btn.classList.remove('active');
            btn.setAttribute('aria-expanded', 'false');
          });

          updateActiveNavigation();
        }
      });
    });
  }

  async function openSharedPromotionsPopup(trigger) {
    const existing = document.getElementById('sitePromotionsDialog');
    if (existing) {
      if (typeof existing.closeDialog === 'function') existing.closeDialog();
      else existing.remove();
      return;
    }

    const overlay = document.createElement('div');
    overlay.id = 'sitePromotionsDialog';
    overlay.className = 'site-promotion-overlay';
    overlay.setAttribute('role', 'presentation');
    const dialog = document.createElement('section');
    dialog.className = 'site-promotion-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'false');
    dialog.setAttribute('aria-labelledby', 'sitePromotionsTitle');

    const header = document.createElement('div');
    header.className = 'site-promotion-header';
    const heading = document.createElement('div');
    const title = document.createElement('h2');
    title.id = 'sitePromotionsTitle';
    title.textContent = 'Active Promotions';
    const subtitle = document.createElement('p');
    subtitle.textContent = 'Explore current offers and events.';
    heading.append(title, subtitle);
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'site-promotion-close';
    closeButton.setAttribute('aria-label', 'Close promotions');
    closeButton.textContent = '×';
    header.append(heading, closeButton);

    const list = document.createElement('div');
    list.className = 'site-promotion-list';
    list.setAttribute('aria-live', 'polite');
    list.textContent = 'Loading active promotions…';
    dialog.append(header, list);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    const triggerRect = trigger && trigger.getBoundingClientRect();

    const close = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onOutsideClick);
      window.removeEventListener('resize', positionDialog);
      window.removeEventListener('scroll', positionDialog, true);
      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        trigger.focus();
      }
    };
    overlay.closeDialog = close;
    const positionDialog = () => {
      if (!trigger || !trigger.isConnected) return;
      const rect = triggerRect || trigger.getBoundingClientRect();
      const margin = 10;
      const width = Math.min(440, window.innerWidth - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
      dialog.style.width = width + 'px';
      dialog.style.left = left + 'px';
      const dialogHeight = dialog.getBoundingClientRect().height;
      const below = rect.bottom + 8;
      const top = below + dialogHeight <= window.innerHeight - margin
        ? below
        : Math.max(margin, rect.top - dialogHeight - 8);
      dialog.style.top = top + 'px';
    };
    const onOutsideClick = event => {
      if (event.target === trigger || overlay.contains(event.target)) return;
      close();
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') close();
    };
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    closeButton.addEventListener('click', close);
    document.addEventListener('click', onOutsideClick);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', positionDialog);
    window.addEventListener('scroll', positionDialog, true);
    positionDialog();
    closeButton.focus();

    try {
      const response = await fetch('/api/promotions', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Unable to load promotions right now.');
      }
      const promotions = Array.isArray(result.data)
        ? result.data.filter(promo => promo.type !== 'scrolling')
        : [];
      list.replaceChildren();
      if (!promotions.length) {
        list.textContent = 'No active promotions are available right now. Please check back soon.';
        markPromotionsSeen([]);
        return;
      }
      promotions.forEach(promo => {
        const card = document.createElement('article');
        card.className = 'site-promotion-card';
        if (typeof promo.popup_background_color === 'string' && /^#[0-9a-f]{6}$/i.test(promo.popup_background_color)) {
          card.style.setProperty('--promo-card-bg', promo.popup_background_color);
        }
        if (typeof promo.popup_text_color === 'string' && /^#[0-9a-f]{6}$/i.test(promo.popup_text_color)) {
          card.style.setProperty('--promo-card-text', promo.popup_text_color);
        }
        const imageUrl = safePromotionMediaUrl(promo.image);
        if (imageUrl) {
          const image = document.createElement('img');
          image.src = imageUrl;
          image.alt = String(promo.title || '');
          image.loading = 'lazy';
          card.appendChild(image);
        }
        const copy = document.createElement('div');
        copy.className = 'site-promotion-copy';
        const cardTitle = document.createElement('h3');
        cardTitle.textContent = String(promo.title || 'Promotion');
        const message = document.createElement('p');
        message.textContent = String(promo.message || '')
          .split('{{link}}').join(String(promo.message_link_text || ''));
        copy.append(cardTitle, message);
        const soundUrl = safePromotionMediaUrl(promo.sound);
        if (soundUrl) {
          const audio = document.createElement('audio');
          audio.controls = true;
          audio.preload = 'none';
          audio.src = soundUrl;
          audio.setAttribute('aria-label', 'Promotion audio');
          copy.appendChild(audio);
        }
        card.appendChild(copy);
        list.appendChild(card);
      });
      markPromotionsSeen(promotions);
      positionDialog();
    } catch (error) {
      console.error('Unable to load promotions:', error);
      list.textContent = error.message || 'Unable to load promotions right now.';
      positionDialog();
    }
  }

  function safePromotionMediaUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value.trim(), window.location.origin);
      return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  function listenForAuthChanges() {
    window.addEventListener('walletUpdated', updateAuthButtons);
    window.addEventListener('authStateChanged', function(event) {
      if (event.detail && event.detail.isLoggedIn) startPlayerActivityTracking();
      else stopPlayerActivityTracking();
      updateAuthButtons();
      refreshPlayerNotificationCount();
    });
    window.addEventListener('storage', function(e) {
      if (e.key === 'isLoggedIn' || e.key === 'currentUser') {
        updateAuthButtons();
        startPlayerActivityTracking();
      }
    });
  }

  // The games that ask for the whole screen from a click, keyed by route. Fast Keno is
  // the only one at the moment.
  const FULLSCREEN_GAME_ROUTES = ['/fast-keno', '/red-keno'];

  // Gives the screen back when the game that took it is navigated away from. Without
  // this the player is left full screen on whatever page they landed on, with no
  // button to get out of it, and the shell stays collapsed because the class the game
  // put on the body outlives the game element that put it there. Doing it here rather
  // than in the game is the point: the shell outlives every page.
  function releaseGameFullscreen() {
    document.body.classList.remove('site-fs');
    const current = document.fullscreenElement || document.webkitFullscreenElement;
    if (!current) return;
    if (document.exitFullscreen) document.exitFullscreen();
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
  }

  function syncGameFullscreen(route) {
    if (FULLSCREEN_GAME_ROUTES.indexOf(route) === -1) releaseGameFullscreen();
  }

  function listenForRouteChanges() {
    window.addEventListener('hashchange', function() {
      updateActiveNavigation();
      syncGameFullscreen(window.location.hash.slice(1) || '/');
      updateSpPageBar();
    });
    window.addEventListener('routeChanged', function(e) {
      const route = e.detail?.route || window.location.hash.slice(1) || '/';
      updateActiveNavigation();
      syncGameFullscreen(route);
      updateSpPageBar();
    });
  }

  // ============ DEPOSIT POPUP FUNCTIONS ============
  window.openDepositModal = function() {
    if (typeof window.openProfilePopup !== 'function') {
      window.location.assign('/index.html#/fund');
      return;
    }

    window.openProfilePopup();
    window.setTimeout(function() {
      const overlay = document.getElementById('profileOverlay');
      const depositTab = overlay && overlay.querySelector('.profile-tab[data-tab="deposit-withdraw"]');
      const depositSubTab = overlay && overlay.querySelector('.wallet-sub-tabs [data-subtab="deposit"]');
      if (depositTab) depositTab.click();
      if (depositSubTab) depositSubTab.click();
      if (typeof window.refreshProfilePaymentSettings === 'function') {
        window.refreshProfilePaymentSettings();
      }
    }, 0);
  };

  window.closeDepositModal = function() {
    if (typeof window.closeProfilePopup === 'function') window.closeProfilePopup();
  };

  window.selectDepositMethod = function(method) {
    const legacyProviderFunctions = {
      telebirr: 'openTelebirrPopup',
      ebirr: 'openEBirrPopup',
      cbebirr: 'openCBEBirrPopup',
      cbe: 'openCBEBirrPopup',
      bank: 'openBankPopup',
      'bank-transfer': 'openBankPopup',
      crypto: 'openCryptoPopup'
    };
    const legacyFunction = legacyProviderFunctions[method];
    if (legacyFunction && typeof window[legacyFunction] === 'function') {
      window[legacyFunction]();
      return;
    }

    const manualProviders = {
      telebirr: 'telebirr',
      ebirr: 'ebirr',
      cbebirr: 'cbe',
      cbe: 'cbe',
      bank: 'bank-transfer',
      'bank-transfer': 'bank-transfer'
    };
    const provider = manualProviders[method];
    if (!provider) {
      console.error('Unsupported manual deposit provider:', method);
      return;
    }
    window.location.assign(`/manualpay/?provider=${encodeURIComponent(provider)}`);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSiteShell);
  } else {
    initSiteShell();
  }

  window.SiteShell = {
    updateAuthButtons,
    updateActiveNavigation,
    syncBottomNavigation,
    openProfilePopup,
    closeProfilePopup
  };
})();
