(function () {
  'use strict';

  const isAgentPortal = window.location.pathname.toLowerCase().startsWith('/agent/');
  const isAdminAgentPortal = isAgentPortal &&
    new URLSearchParams(window.location.search).get('portal') === 'admin';
  const portalScope = isAdminAgentPortal
    ? 'admin-agent-portal'
    : isAgentPortal ? 'agent-portal' : 'cashier-portal';
  const themeStorageKey = `gobezTheme:${portalScope}`;
  const schemeStorageKey = `gobezColorScheme:${portalScope}`;
  const legacyStorageKey = 'cashierColorTheme';

  if (!document.querySelector('script[data-site-settings-loader]')) {
    const siteSettingsScript = document.createElement('script');
    siteSettingsScript.src = '/public/js/site-settings.js?v=20261115143430';
    siteSettingsScript.dataset.siteSettingsLoader = 'true';
    siteSettingsScript.onerror = () => console.error('Could not load global website branding.');
    document.head.appendChild(siteSettingsScript);
  }

  function readTheme() {
    try {
      const savedTheme = localStorage.getItem(schemeStorageKey) || localStorage.getItem(legacyStorageKey);
      if (savedTheme === 'dark' || savedTheme === 'light') return savedTheme;
      return document.documentElement.dataset.defaultTheme === 'dark' ? 'dark' : 'light';
    } catch (error) {
      console.warn('Could not read the cashier theme preference:', error);
      return 'light';
    }
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    if (document.body) document.body.dataset.theme = theme;
    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      const nextTheme = theme === 'light' ? 'dark' : 'light';
      button.textContent = `Use ${nextTheme} theme`;
      button.setAttribute('aria-label', `Switch to ${nextTheme} theme`);
      button.setAttribute('aria-pressed', String(theme === 'light'));
    });
  }

  applyTheme(readTheme());

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-theme-toggle]');
    if (!button) return;
    const nextTheme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(nextTheme);
    try {
      localStorage.setItem(themeStorageKey, nextTheme === 'light' ? 'pure-white' : 'dark-blue');
      localStorage.setItem(schemeStorageKey, nextTheme);
    } catch (error) {
      console.warn('Could not save the cashier theme preference:', error);
    }
  });

  window.addEventListener('storage', event => {
    if (event.key === themeStorageKey || event.key === schemeStorageKey) {
      applyTheme(readTheme());
    }
  });
})();
