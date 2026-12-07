(function() {
  'use strict';

  const palettes = [
    { id: 'chatki-green', name: 'Betki Green', scheme: 'dark', accent: '#20c77a', shellDeep: '#063522', shellText: '#f1fff7', pageBg: '#062b21', pageText: '#e8f5ed' },
    { id: 'light', name: 'Light', scheme: 'light', accent: '#9b6b18', shellDeep: '#856126', shellText: '#fffaf0', pageBg: '#fff8e9', pageText: '#282317' },
    { id: 'carnival', name: 'Carnival', scheme: 'light', accent: '#a9162c', shellDeep: '#741326', shellText: '#fff5f2', pageBg: '#fff8f4', pageText: '#271719', siteTheme: 'shamo' },
    { id: 'safari', name: 'Safari', scheme: 'light', accent: '#ed741d', shellDeep: '#a94308', shellText: '#fffaf5', pageBg: '#ffffff', pageText: '#191919' },
    { id: 'facebook', name: 'Facebook', scheme: 'light', accent: '#1877f2', shellDeep: '#123b70', shellText: '#f4f8ff', pageBg: '#ffffff', pageText: '#17212f' },
    { id: 'telegram', name: 'Telegram', scheme: 'light', accent: '#229ed9', shellDeep: '#124462', shellText: '#f2fbff', pageBg: '#ffffff', pageText: '#17232b' },
    { id: 'tiktok', name: 'TikTok', scheme: 'dark', accent: '#fe2c55', shellDeep: '#080808', shellText: '#f7f7f7', pageBg: '#080808', pageText: '#f7f7f7' },
    { id: 'chatkri-green', name: 'Oneki Green', scheme: 'light', accent: '#2e8b57', shellDeep: '#174d36', shellText: '#f3fff7', pageBg: '#f4fff7', pageText: '#183126' },
    { id: 'full-gold', name: 'Full Gold', scheme: 'light', accent: '#c18a12', shellDeep: '#73500a', shellText: '#fff8e2', pageBg: '#fff9e9', pageText: '#2d2410' },
    { id: 'full-yellow', name: 'Full Yellow', scheme: 'light', accent: '#ffeb00', shellDeep: '#f5e900', shellText: '#000000', pageBg: '#fffde7', pageText: '#292600' },
    { id: 'pure-white', name: 'Pure White', scheme: 'light', accent: '#64748b', shellDeep: '#34445a', shellText: '#f8fafc', pageBg: '#ffffff', pageText: '#172033' },
    { id: 'theme2', name: 'Theme 2', scheme: 'light', accent: '#168a82', shellDeep: '#124b49', shellText: '#effffb', pageBg: '#f2fffc', pageText: '#142d2a' },
    { id: 'dark-blue', name: 'Dark Blue', scheme: 'dark', accent: '#60a5fa', shellDeep: '#0b1b35', shellText: '#f2f7ff', pageBg: '#0b1424', pageText: '#ecf3ff' },
  ].map(preset => ({
    ...preset,
    swatch: preset.accent,
    page: preset.pageBg,
    surface: preset.scheme === 'light' ? '#ffffff' : preset.shellDeep,
    surfaceAlt: preset.pageBg,
    text: preset.pageText,
    onAccent: getContrastingTextColor(preset.accent),
    shellBorder: preset.accent + '66',
    shellHover: preset.accent + '26',
    pageMuted: preset.scheme === 'light' ? '#5d6672' : '#a9b5c5'
  }));

  const byId = new Map(palettes.map(preset => [preset.id, preset]));
  const aliases = {
    'betki-green': 'chatki-green',
    'light-theme': 'light',
    'white': 'pure-white',
    'shamo': 'carnival',
    'shamo-carnival': 'carnival',
    'carnival-red': 'carnival',
    'safari-orange': 'safari',
    'tiktok-black': 'tiktok'
  };

  function getThemeScopeForPath(pathname, search) {
    const path = String(pathname || '/').toLowerCase();
    const query = new URLSearchParams(search || '');
    if (path.startsWith('/root/portal/')) {
      return query.get('embedded') === '1' ? 'staff-portal' : 'root-portal';
    }
    const portalMatch = path.match(/^\/(staff|agent|cashier|admin|superroot)(?:\/|$)/);
    return portalMatch ? `${portalMatch[1]}-portal` : 'player-site';
  }

  const themeScope = getThemeScopeForPath(window.location.pathname, window.location.search);
  const themeStorageKey = `gobezTheme:${themeScope}`;
  const schemeStorageKey = `gobezColorScheme:${themeScope}`;

  function getSavedTheme() {
    try {
      const savedTheme = localStorage.getItem(themeStorageKey);
      if (savedTheme) return savedTheme;
      const savedScheme = localStorage.getItem(schemeStorageKey);
      if (savedScheme) return savedScheme === 'light' ? 'light' : 'dark-blue';
      return localStorage.getItem('websiteTheme') ||
        (localStorage.getItem('kasaGamesTheme') === 'light' ? 'light' : 'chatki-green');
    } catch (error) {
      console.warn('Could not read the saved theme preference:', error);
      return 'chatki-green';
    }
  }

  function saveTheme(value) {
    const preset = resolve(value);
    localStorage.setItem(themeStorageKey, preset.id);
    localStorage.setItem(schemeStorageKey, preset.scheme);
    return preset;
  }

  function isThemeStorageEvent(event) {
    return Boolean(event && (event.key === themeStorageKey || event.key === schemeStorageKey));
  }

  function getContrastingTextColor(hexColor) {
    const channels = hexColor.match(/[a-f\d]{2}/gi).map(channel => parseInt(channel, 16) / 255);
    const luminance = channels
      .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
    return luminance > 0.179 ? '#172033' : '#ffffff';
  }

  function darken(hexColor, amount) {
    return `#${hexColor.slice(1).match(/.{2}/g)
      .map(channel => Math.round(parseInt(channel, 16) * (1 - amount)).toString(16).padStart(2, '0'))
      .join('')}`;
  }

  function resolve(value) {
    const id = String(value || '').trim().toLowerCase();
    return byId.get(aliases[id] || id) || byId.get('chatki-green');
  }

  function apply(value) {
    const preset = resolve(value);
    const root = document.documentElement;
    root.dataset.themePalette = preset.id;
    root.dataset.theme = preset.scheme;
    if (preset.siteTheme) root.dataset.siteTheme = preset.siteTheme;
    else root.removeAttribute('data-site-theme');
    root.style.colorScheme = preset.scheme;
    root.style.setProperty('--site-shell-deep', preset.shellDeep);
    root.style.setProperty('--site-shell-accent', preset.accent);
    root.style.setProperty('--site-shell-accent-hover', darken(preset.accent, 0.12));
    root.style.setProperty('--site-shell-text', preset.shellText);
    root.style.setProperty('--site-shell-border', preset.shellBorder);
    root.style.setProperty('--site-shell-hover', preset.shellHover);
    root.style.setProperty('--site-shell-muted', preset.pageMuted);
    root.style.setProperty('--shell-bg', preset.shellDeep);
    root.style.setProperty('--shell-border', preset.shellBorder);
    root.style.setProperty('--shell-text', preset.shellText);
    root.style.setProperty('--shell-text-muted', preset.pageMuted);
    root.style.setProperty('--shell-accent', preset.accent);
    root.style.setProperty('--shell-accent-hover', darken(preset.accent, 0.12));
    root.style.setProperty('--shell-accent-soft', preset.shellHover);
    root.style.setProperty('--shell-accent-border', preset.shellBorder);
    root.style.setProperty('--shell-card', preset.shellDeep);
    root.style.setProperty('--shell-on-accent', getContrastingTextColor(preset.accent));
    root.style.setProperty('--theme-page', preset.pageBg);
    root.style.setProperty('--theme-surface', preset.scheme === 'light' ? '#ffffff' : preset.shellDeep);
    root.style.setProperty('--theme-surface-alt', preset.pageBg);
    root.style.setProperty('--theme-secondary', preset.pageBg);
    root.style.setProperty('--theme-card', preset.scheme === 'light' ? '#ffffff' : preset.shellDeep);
    root.style.setProperty('--theme-text', preset.pageText);
    root.style.setProperty('--theme-muted', preset.pageMuted);
    root.style.setProperty('--theme-accent', preset.accent);
    root.style.setProperty('--theme-accent-hover', darken(preset.accent, 0.12));
    root.style.setProperty('--theme-secondary-accent', darken(preset.accent, 0.12));
    root.style.setProperty('--theme-border', preset.shellBorder);
    root.style.setProperty('--theme-on-accent', getContrastingTextColor(preset.accent));
    root.style.setProperty('--bg-primary', preset.pageBg);
    root.style.setProperty('--bg-section', preset.pageBg);
    root.style.setProperty('--bg-nav', preset.shellDeep);
    root.style.setProperty('--bg-announcement', preset.shellDeep);
    root.style.setProperty('--bg-time', preset.shellDeep);
    root.style.setProperty('--bg-card', preset.scheme === 'light' ? '#ffffff' : preset.pageBg);
    root.style.setProperty('--bg-hover', preset.shellHover);
    root.style.setProperty('--text-primary', preset.pageText);
    root.style.setProperty('--text-secondary', preset.pageMuted);
    root.style.setProperty('--text-accent', preset.accent);
    root.style.setProperty('--text-muted', preset.pageMuted);
    root.style.setProperty('--accent-primary', preset.accent);
    root.style.setProperty('--accent-secondary', darken(preset.accent, 0.12));
    root.style.setProperty('--accent-hover', darken(preset.accent, 0.12));
    root.style.setProperty('--border-primary', preset.shellBorder);
    root.style.setProperty('--border-secondary', preset.shellBorder);
    root.style.setProperty('--border-accent', preset.shellBorder);
    const roomStatusColors = preset.scheme === 'light'
      ? {
          waiting: ['#fde8e7', '#a61b1b', '#e7a5a2'],
          playing: ['#fff3d6', '#805400', '#e7c77d'],
          live: ['#e1f5e9', '#176b3a', '#9acdad']
        }
      : {
          waiting: ['#3b2022', '#ffaaa7', '#91474a'],
          playing: ['#3b301c', '#ffe09a', '#8d753c'],
          live: ['#17372a', '#8ce0ae', '#397958']
        };
    for (const [status, [background, text, border]] of Object.entries(roomStatusColors)) {
      root.style.setProperty(`--room-status-${status}-bg`, background);
      root.style.setProperty(`--room-status-${status}-text`, text);
      root.style.setProperty(`--room-status-${status}-border`, border);
    }
    return preset;
  }

  function iconMarkup(value) {
    const preset = resolve(value);
    return `<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="${preset.accent}"/><circle cx="12" cy="12" r="4" fill="${preset.shellDeep}"/></svg>`;
  }

  window.siteThemePresets = {
    all: palettes,
    resolve,
    apply,
    iconMarkup,
    getThemeScope: () => themeScope,
    getThemeStorageKey: () => themeStorageKey,
    getSchemeStorageKey: () => schemeStorageKey,
    getSavedTheme,
    saveTheme,
    isThemeStorageEvent
  };

  window.addEventListener('message', function(event) {
    if (event.origin !== window.location.origin ||
        event.source !== window.parent ||
        !event.data ||
        event.data.type !== 'site-theme-change' ||
        typeof event.data.palette !== 'string') {
      return;
    }
    try {
        const parentScope = getThemeScopeForPath(window.parent.location.pathname, window.parent.location.search);
        if (parentScope !== themeScope) return;
    } catch (error) {
        return;
    }

    const paletteId = event.data.palette.trim().toLowerCase();
    if (byId.has(aliases[paletteId] || paletteId)) apply(paletteId);
  });

  apply(getSavedTheme());
  window.addEventListener('storage', function(event) {
    if (!isThemeStorageEvent(event)) return;
    apply(getSavedTheme());
  });
  window.dispatchEvent(new CustomEvent('themePresetsReady'));
})();
