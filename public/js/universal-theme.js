(function () {
  'use strict';

  const root = document.documentElement;

  function getSavedTheme() {
    return window.siteThemePresets && window.siteThemePresets.getSavedTheme
      ? window.siteThemePresets.getSavedTheme()
      : 'chatki-green';
  }

  function resolvePreset(value) {
    if (!window.siteThemePresets) return null;
    const palette = value === 'dark' ? 'dark-blue' : value;
    return window.siteThemePresets.resolve(palette);
  }

  function applyUniversalTheme(value) {
    const theme = value || getSavedTheme();
    const preset = resolvePreset(theme);
    if (preset) return window.siteThemePresets.apply(preset.id);

    const scheme = theme === 'light' ? 'light' : 'dark';
    root.dataset.theme = scheme;
    root.style.colorScheme = scheme;
    return { id: scheme, scheme };
  }

  function setTheme(value) {
    const preset = applyUniversalTheme(value);
    if (window.siteThemePresets && window.siteThemePresets.saveTheme) {
      window.siteThemePresets.saveTheme(preset.id);
    }
    window.dispatchEvent(new CustomEvent('themeChanged', {
      detail: { theme: preset.id, palette: preset.id }
    }));
    return preset;
  }

  function getCurrentTheme() {
    return root.dataset.themePalette || getSavedTheme();
  }

  function toggleTheme() {
    const presets = window.siteThemePresets;
    if (!presets) return setTheme(root.dataset.theme === 'light' ? 'dark' : 'light');

    const current = resolvePreset(getCurrentTheme());
    const next = presets.all.find(preset => preset.scheme !== current.scheme) || current;
    return setTheme(next.id);
  }

  window.applyUniversalTheme = applyUniversalTheme;
  window.themeSystem = Object.assign(window.themeSystem || {}, {
    applyTheme: applyUniversalTheme,
    setTheme,
    getCurrentTheme,
    toggleTheme
  });

  applyUniversalTheme(getSavedTheme());

  window.addEventListener('themeChanged', function (event) {
    const theme = event.detail && (event.detail.palette || event.detail.theme);
    if (theme) applyUniversalTheme(theme);
  });
  window.addEventListener('themePresetsReady', function () {
    applyUniversalTheme(getSavedTheme());
  });
  window.addEventListener('storage', function (event) {
    if (window.siteThemePresets && window.siteThemePresets.isThemeStorageEvent(event)) {
      applyUniversalTheme(getSavedTheme());
    }
  });
})();
