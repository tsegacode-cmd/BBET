(function() {
    'use strict';

    function init() {
        const trigger = document.getElementById('authThemeTrigger');
        const menu = document.getElementById('authThemeMenu');
        const currentIcon = document.getElementById('authThemeCurrentIcon');
        const currentName = document.getElementById('authThemeCurrentName');
        if (!trigger || !menu || !window.siteThemePresets) {
            console.error('Auth theme picker could not initialize: required elements or theme presets are missing.');
            return;
        }

        function selectedId() {
            return document.documentElement.dataset.themePalette ||
                window.siteThemePresets.resolve(window.siteThemePresets.getSavedTheme()).id;
        }

        function render() {
            const selected = selectedId();
            const activePreset = window.siteThemePresets.resolve(selected);
            currentIcon.innerHTML = window.siteThemePresets.iconMarkup(activePreset.id);
            currentIcon.style.setProperty('--theme-icon-accent', activePreset.accent);
            currentName.textContent = activePreset.name;
            trigger.title = 'Current theme: ' + activePreset.name;
            menu.innerHTML =
                '<h2 class="auth-theme-heading">Choose your theme</h2>' +
                '<p class="auth-theme-subheading">Personalize the look of Gobez Games.</p>' +
                '<div class="auth-theme-options" role="group" aria-label="Available themes">' +
                window.siteThemePresets.all.map(function(preset) {
                    return '<button type="button" class="auth-theme-option" data-theme-palette="' + preset.id +
                        '" aria-pressed="' + (preset.id === selected) + '">' +
                        '<span class="auth-theme-option-icon" style="--theme-icon-accent:' + preset.accent + '" aria-hidden="true">' +
                        window.siteThemePresets.iconMarkup(preset.id) + '</span>' +
                        '<span class="auth-theme-option-name">' + preset.name + '</span>' +
                        '<span class="auth-theme-check" aria-hidden="true">' + (preset.id === selected ? '✓' : '') + '</span>' +
                        '</button>';
                }).join('') +
                '</div>';
        }

        trigger.addEventListener('click', function() {
            render();
            menu.hidden = !menu.hidden;
            trigger.setAttribute('aria-expanded', String(!menu.hidden));
        });

        menu.addEventListener('click', function(event) {
            const option = event.target.closest('[data-theme-palette]');
            if (!option) return;
            const preset = window.siteThemePresets.saveTheme(option.dataset.themePalette);
            window.siteThemePresets.apply(preset.id);
            window.dispatchEvent(new CustomEvent('themeChanged', {
                detail: { theme: preset.id, palette: preset.id }
            }));
            render();
            menu.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
            trigger.focus();
        });

        document.addEventListener('click', function(event) {
            if (menu.hidden || menu.contains(event.target) || trigger.contains(event.target)) return;
            menu.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
        });

        document.addEventListener('keydown', function(event) {
            if (event.key !== 'Escape' || menu.hidden) return;
            menu.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
            trigger.focus();
        });

        window.addEventListener('themeChanged', render);
        window.addEventListener('storage', function(event) {
            if (window.siteThemePresets.isThemeStorageEvent(event)) render();
        });

        document.body.classList.add('auth-theme-page');
        render();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
