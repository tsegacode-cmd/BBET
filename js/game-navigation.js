(function () {
    const route = window.location.pathname.toLowerCase();
    const games = [
        { name: 'Bingo', path: '/bingo', accent: '#FFD700', match: /\/bingo\// },
        { name: 'Speed Bingo', path: '/speed-bingo', accent: '#FF1493', match: /\/speed-bingo\// },
        { name: 'Spin & Win', path: '/spinwin', accent: '#FFD700', match: /\/spinwin\// }
    ];
    const currentGame = games.find(game => game.match.test(route));
    if (!currentGame || document.body.classList.contains('game-route-without-shell')) return;
    const gameId = currentGame.path.slice(1);
    const isPlayPage = /\/play(?:\/index\.html)?\/?$/.test(route);
    document.body.classList.add('direct-game-page', `direct-game-${gameId}`);
    if (isPlayPage) document.body.classList.add('direct-game-play-page');
    document.body.style.setProperty('--direct-game-accent', currentGame.accent);

    const style = document.createElement('style');
    style.textContent = `
        body.direct-game-page { height: 100dvh; overflow: hidden; padding: 0 !important; --direct-game-accent: ${currentGame.accent}; }
        body.direct-game-select-page { padding-top: 48px !important; padding-bottom: 54px !important; }
        body.direct-game-select-page .select-card-container {
            max-height: calc(100dvh - 108px); overflow-y: auto; overscroll-behavior: contain;
        }
        body.direct-game-page .game-header {
            position: fixed; z-index: 11000; inset: 0 0 auto; height: 46px; min-height: 46px;
            padding: 3px 7px; box-sizing: border-box; border-bottom-width: 1px;
        }
        body.direct-game-play-page .game-header .header-left-section > div:has(.theme-switch),
        body.direct-game-play-page .back-to-home { display: none !important; }
        html[data-theme-palette] body.direct-game-page .game-header,
        html[data-theme-palette] body.direct-game-page .container-header,
        html[data-theme-palette] body.direct-game-page .main-container {
            background: var(--theme-surface) !important;
            background-image: none !important;
            border-color: var(--theme-border) !important;
            color: var(--theme-text) !important;
        }
        html[data-theme-palette] body.direct-game-page .game-header h2,
        html[data-theme-palette] body.direct-game-page .header-info-item,
        html[data-theme-palette] body.direct-game-page .header-info-item :is(span, strong) {
            color: var(--theme-text) !important;
        }
        html[data-theme-palette] body.direct-game-page .direct-game-top-links a,
        html[data-theme-palette] body.direct-game-page .direct-game-theme-button {
            border-color: var(--theme-border) !important;
            background: var(--theme-surface-alt) !important;
            color: var(--theme-text) !important;
        }
        html[data-theme-palette] body.direct-game-page .direct-game-footer {
            border-top-color: var(--theme-border) !important;
            background: var(--theme-page) !important;
            color: var(--theme-text) !important;
        }
        html[data-theme-palette] body.direct-game-page .direct-game-footer a,
        html[data-theme-palette] body.direct-game-page .direct-game-footer button {
            color: var(--theme-text) !important;
        }
        html[data-theme-palette] body.direct-game-page .direct-game-footer a:hover,
        html[data-theme-palette] body.direct-game-page .direct-game-footer button:hover {
            background: var(--theme-accent) !important;
            color: var(--theme-on-accent) !important;
        }
        .direct-game-theme-picker { position: relative; }
        .direct-game-theme-menu {
            position: fixed; z-index: 12030; top: max(52px, calc(env(safe-area-inset-top) + 52px)); right: 8px; bottom: auto;
            display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px;
            box-sizing: border-box; width: min(320px, calc(100vw - 16px));
            max-height: min(calc(100vh - 68px), 440px); max-height: min(calc(100dvh - 68px), 440px);
            overflow-y: auto; padding: 9px; border: 1px solid var(--theme-border);
            border-radius: 9px; background: var(--theme-surface); color: var(--theme-text);
            box-shadow: 0 12px 32px rgba(0,0,0,.38);
        }
        .direct-game-theme-menu[hidden] { display: none !important; }
        body.direct-game-page .header-left-section { min-width: 0; gap: 7px; }
        body.direct-game-page .website-logo { gap: 3px; }
        body.direct-game-page .website-logo img { height: 26px !important; max-width: 48px; }
        body.direct-game-page .logo-icon { font-size: 1rem; }
        body.direct-game-page .logo-text { font-size: .65rem; letter-spacing: 0; }
        body.direct-game-page .header-divider { display: none; }
        body.direct-game-page .game-header h2 { font-size: .88rem; letter-spacing: 0; white-space: nowrap; color: var(--direct-game-accent) !important; }
        body.direct-game-page .header-right-section { display: none; }
        body.direct-game-page .game-header .direct-game-top-links { gap: 3px; margin-left: auto; }
        body.direct-game-page .game-header .direct-game-top-links a {
            min-height: 28px; padding: 3px 5px; font-size: .58rem;
        }
        body.direct-game-page .main-container {
            position: fixed; inset: 46px 0 50px; width: 100%; height: auto !important;
            max-height: none !important; min-height: 0; overflow: hidden !important;
            padding: 0 !important; box-sizing: border-box; border-width: 1px;
        }
        body.direct-game-page .back-to-home {
            display: block !important; flex: 0 0 auto; padding: 2px 5px !important; text-align: left;
        }
        body.direct-game-page .back-to-home .btn-back-home {
            min-height: 26px; padding: 3px 8px !important; border-width: 1px !important;
            border-radius: 5px !important; font-size: .62rem !important; box-shadow: none !important;
        }
        body.direct-game-page .back-to-home .btn-back-home span { font-size: .7rem !important; }
        body.direct-game-page .container-header {
            flex: 0 0 auto; min-height: 0; max-height: 66px; gap: 3px;
            flex-wrap: wrap; overflow: hidden; padding: 3px 4px;
        }
        body.direct-game-page .header-info-item {
            gap: 2px; padding: 2px 4px; border-width: 1px; border-radius: 4px;
        }
        body.direct-game-page .player-count-info { display: none !important; }
        body.direct-game-page .info-label { font-size: .55rem; }
        body.direct-game-page .info-value { font-size: .62rem; }
        body.direct-game-page .ball-display-header { width: 28px; height: 28px; font-size: .75rem; }
        body.direct-game-page .mute-button { font-size: .9rem; padding: 2px 4px; }
        body.direct-game-page .mark-mode-button { padding: 3px 6px; border-width: 1px; }
        body.direct-game-page .mark-mode-text { font-size: .58rem; }
        body.direct-game-page .content-area {
            min-height: 0; overflow: hidden; gap: 4px; padding: 4px;
        }
        body.direct-game-page .header-left { min-height: 0; max-height: none; overflow-y: auto; }
        body.direct-game-page .header-center { min-width: 0; min-height: 0; overflow: hidden; padding: 4px; }
        body.direct-game-page .header-right { min-width: 0; min-height: 0; overflow: auto; }
        body.direct-game-page .bingo-card-grid,
        body.direct-game-page .speed-bingo-card-grid { gap: 2px; }
        body.direct-game-page .bingo-card-cell,
        body.direct-game-page .speed-bingo-card-cell { min-height: 26px; font-size: .7rem; }
        body.direct-game-page .bingo-number,
        body.direct-game-page .speed-bingo-number { width: 20px; height: 20px; font-size: .52rem; }
        body.direct-game-page .column-header { width: 22px; height: 22px; font-size: .7rem; }
        body.direct-game-page .bingo-board-container,
        body.direct-game-page .speed-bingo-board-container { padding: 2px; gap: 2px; overflow: hidden; }
        body.direct-game-page .bingo-column,
        body.direct-game-page .speed-bingo-column { gap: 1px; }
        body.direct-game-page .spin-wheel-container { gap: 5px; }
        body.direct-game-page #spinWheel {
            width: min(74vh, 94vw, 560px) !important; height: min(74vh, 94vw, 560px) !important;
            max-width: 100%; max-height: 100%;
        }
        body.direct-game-page .spin-button { padding: 6px 16px; font-size: .85rem; }
        body.direct-game-page .site-shell,
        body.direct-game-page .site-bottom-nav,
        body.direct-game-page .site-primary-nav,
        body.direct-game-page .universal-nav,
        body.direct-game-page #site-shell-container { display: none !important; }
        body.direct-game-speed-bingo .container-header {
            background: linear-gradient(120deg, #3a0926, #a30f5e) !important;
            border-bottom: 2px solid #ff5caa;
            box-shadow: 0 4px 18px #ff149344;
        }
        body.direct-game-speed-bingo .container-header .info-label,
        body.direct-game-speed-bingo .container-header .info-value { color: #fff !important; }
        body.direct-game-spinwin .container-header {
            background: linear-gradient(120deg, #241a05, #80620a) !important;
            border-bottom: 2px solid #ffd700;
            box-shadow: 0 4px 18px #ffd70044;
        }
        body.direct-game-spinwin .container-header .info-label,
        body.direct-game-spinwin .container-header .info-value { color: #fff !important; }
        body.direct-game-page .direct-game-top-links a {
            border: 1px solid var(--direct-game-accent); border-radius: 6px;
            background: color-mix(in srgb, var(--direct-game-accent) 16%, #10172a);
            color: var(--direct-game-accent); font-weight: 800; text-decoration: none;
            transition: background .15s ease, transform .15s ease;
        }
        body.direct-game-page .direct-game-top-links a:hover {
            background: color-mix(in srgb, var(--direct-game-accent) 28%, #10172a);
            transform: translateY(-1px);
        }
        body.direct-game-page .direct-game-footer { border-top-color: var(--direct-game-accent); }
        body.direct-game-page .direct-game-footer a,
        body.direct-game-page .direct-game-footer button { border: 1px solid transparent; }
        body.direct-game-page .direct-game-footer a:hover,
        body.direct-game-page .direct-game-footer button:hover {
            border-color: var(--direct-game-accent); background: #ffffff12;
            color: var(--direct-game-accent);
        }
        body.direct-game-bingo.direct-game-play-page .wallet-display,
        body.direct-game-bingo.direct-game-play-page .direct-game-top-links a[data-action="wallet-profile"] {
            display: none !important;
        }
        .select-card-container,.main-container {
            max-height: calc(100dvh - 104px); overflow-y: auto; overscroll-behavior: contain;
            scrollbar-width: thin; box-sizing: border-box;
        }
        .direct-game-footer {
            position: fixed; z-index: 12000; inset: auto 0 0; min-height: 50px;
            display: flex; align-items: center; justify-content: space-around; gap: 4px;
            padding: 4px max(6px, env(safe-area-inset-right)) calc(4px + env(safe-area-inset-bottom)) max(6px, env(safe-area-inset-left));
            box-sizing: border-box; border-top: 1px solid #60a5fa;
            background: rgba(11,16,32,.98); color: #fff; font: 700 12px Poppins,sans-serif;
        }
        .direct-game-footer a,.direct-game-footer button {
            display: inline-flex; min-height: 36px; align-items: center; justify-content: center;
            gap: 5px; padding: 4px 9px; border: 0; border-radius: 6px;
            background: transparent; color: #e0e0e0; font: inherit; text-decoration: none; cursor: pointer;
        }
        .direct-game-footer a:hover,.direct-game-footer button:hover { background: #1d3558; color: #60a5fa; }
        .direct-game-footer img { height: 28px; width: auto; max-width: 75px; object-fit: contain; }
        .direct-game-header {
            position: fixed; z-index: 12000; inset: 0 0 auto; min-height: 44px;
            display: flex; align-items: center; gap: 8px; padding: 4px 8px;
            box-sizing: border-box; border-bottom: 1px solid #60a5fa;
            background: rgba(11,16,32,.98); color: #fff; font: 700 12px Poppins,sans-serif;
        }
        html[data-theme-palette] body.direct-game-page .direct-game-header {
            border-bottom-color: var(--theme-border);
            background: var(--theme-page);
            color: var(--theme-text);
        }
        .direct-game-header > img { height: 28px; width: auto; max-width: 54px; object-fit: contain; }
        .direct-game-header .direct-game-title { margin-right: auto; white-space: nowrap; }
        .direct-game-header a,.direct-game-header button {
            display: inline-flex; min-height: 32px; align-items: center; justify-content: center;
            padding: 4px 8px; border: 1px solid #30445f; border-radius: 6px;
            background: #14213a; color: #fff; font: inherit; text-decoration: none; cursor: pointer;
        }
        html[data-theme-palette] body.direct-game-page .direct-game-header a,
        html[data-theme-palette] body.direct-game-page .direct-game-header button {
            border-color: var(--theme-border);
            background: var(--theme-surface);
            color: var(--theme-text);
        }
        .direct-game-header .direct-game-menu { position: relative; }
        .direct-game-header .direct-game-dropdown {
            position: absolute; right: 0; top: calc(100% + 6px); min-width: 150px;
            padding: 5px; border: 1px solid #60a5fa; border-radius: 7px;
            background: #0b1020; box-shadow: 0 8px 24px #0009;
        }
        .direct-game-header .direct-game-dropdown[hidden] { display: none; }
        .direct-game-header .direct-game-dropdown a { display: block; padding: 8px; white-space: nowrap; }
        .direct-game-menu { position: relative; }
        .direct-game-dropdown {
            position: absolute; left: 50%; bottom: calc(100% + 6px); transform: translateX(-50%);
            min-width: 150px; padding: 5px; border: 1px solid #60a5fa; border-radius: 7px;
            background: #0b1020; box-shadow: 0 8px 24px #0009;
        }
        .direct-game-dropdown[hidden] { display: none; }
        .direct-game-dropdown a { display: block; padding: 8px; white-space: nowrap; }
        @media (max-width: 768px) {
            .game-header .direct-game-top-links { display: flex; gap: 4px; margin-left: auto; }
            .game-header .direct-game-top-links a,.game-header .direct-game-top-links button {
                min-height: 30px; padding: 4px 7px; border: 1px solid #60a5fa; border-radius: 5px;
                background: #14213a; color: #fff; font: 700 .62rem Poppins,sans-serif; text-decoration: none;
            }
            body.direct-game-page .container-header { justify-content: flex-start; }
            body.direct-game-page .header-info-item:nth-of-type(n+6) { display: none; }
        }
        @media (max-width: 390px) {
            body.direct-game-page .website-logo { display: none; }
            body.direct-game-page .header-left-section > div:nth-of-type(3) { display: none; }
            body.direct-game-page .game-header h2 { font-size: .78rem; }
            body.direct-game-page .game-header .direct-game-top-links a { padding-inline: 4px; font-size: .54rem; }
        }
    `;
    document.body.appendChild(style);
    if (/\/select(?:\/index\.html)?\/?$/.test(route) && !document.querySelector('.game-header')) {
        const header = document.createElement('header');
        header.className = 'direct-game-header';
        header.innerHTML = `
            <img src="/media/logo22.png" alt="Gobez Games">
            <span class="direct-game-title">${currentGame.name}</span>
            <a href="${currentGame.path}" aria-label="Back to rooms">Back</a>
            <a href="/" aria-label="Home">Home</a>
            <a href="#" data-action="wallet-profile" aria-label="Wallet">Wallet</a>
            <div class="direct-game-menu">
                <button type="button" aria-expanded="false">☷ Menu</button>
                <div class="direct-game-dropdown" hidden>
                    <a href="/bingo">🎱 Bingo</a>
                    <a href="/speed-bingo">⚡ Speed Bingo</a>
                    <a href="/spinwin">🎰 Spin &amp; Win</a>
                </div>
            </div>
            <div class="direct-game-theme-picker">
                <button type="button" class="direct-game-theme-button" aria-haspopup="dialog" aria-expanded="false">🎨</button>
                <div class="direct-game-theme-menu" role="dialog" aria-label="Choose a color theme" hidden></div>
            </div>
        `;
        document.body.classList.add('direct-game-select-page');
        document.body.prepend(header);
        const menuButton = header.querySelector('button');
        const dropdown = header.querySelector('.direct-game-dropdown');
        menuButton.addEventListener('click', event => {
            event.stopPropagation();
            const open = menuButton.getAttribute('aria-expanded') === 'true';
            menuButton.setAttribute('aria-expanded', String(!open));
            dropdown.hidden = open;
        });
        document.addEventListener('click', event => {
            if (!header.contains(event.target)) {
                menuButton.setAttribute('aria-expanded', 'false');
                dropdown.hidden = true;
            }
        });
    }

    const nav = document.createElement('nav');
    nav.className = 'direct-game-footer';
    nav.setAttribute('aria-label', 'Game navigation');
    nav.innerHTML = `
        <a href="/" aria-label="Gobez Games home"><img src="/media/logo22.png" alt="Gobez Games"></a>
        <a href="/">⌂ <span>Home</span></a>
        <div class="direct-game-menu">
            <button type="button" aria-expanded="false">☷ <span>Games</span></button>
            <div class="direct-game-dropdown" hidden>
                <a href="/bingo">🎱 Bingo</a>
                <a href="/speed-bingo">⚡ Speed Bingo</a>
                <a href="/spinwin">🎰 Spin &amp; Win</a>
            </div>
        </div>
        <a href="#" data-action="wallet-profile" aria-label="Wallet">◉ <span>Wallet</span></a>
        ${isPlayPage ? `
            <div class="direct-game-theme-picker">
                <button type="button" class="direct-game-theme-button" aria-haspopup="dialog" aria-expanded="false">🎨 <span>Theme</span></button>
                <div class="direct-game-theme-menu" role="dialog" aria-label="Choose a color theme" hidden></div>
            </div>
        ` : ''}
    `;
    document.body.appendChild(nav);

    const menuButton = nav.querySelector('button');
    const dropdown = nav.querySelector('.direct-game-dropdown');
    menuButton.addEventListener('click', event => {
        event.stopPropagation();
        const open = menuButton.getAttribute('aria-expanded') === 'true';
        menuButton.setAttribute('aria-expanded', String(!open));
        dropdown.hidden = open;
    });
    document.addEventListener('click', event => {
        if (!nav.contains(event.target)) {
            menuButton.setAttribute('aria-expanded', 'false');
            dropdown.hidden = true;
        }
    });

    const gameHeader = document.querySelector('.game-header .header-left-section');
    if (gameHeader) {
        const actions = document.createElement('div');
        actions.className = 'direct-game-top-links';
        actions.innerHTML = `
            ${isPlayPage ? '' : `<a href="${currentGame.path}">Rooms</a>`}
            <a href="/">Home</a>
            <a href="#" data-action="wallet-profile">Wallet</a>
            <div class="direct-game-theme-picker">
                <button type="button" class="direct-game-theme-button" aria-haspopup="dialog" aria-expanded="false">🎨 Theme</button>
                <div class="direct-game-theme-menu" role="dialog" aria-label="Choose a color theme" hidden></div>
            </div>
        `;
        gameHeader.appendChild(actions);
    }

    function renderThemeMenus() {
        if (!window.siteThemePresets) return;
        const selected = document.documentElement.dataset.themePalette || 'default';
        document.querySelectorAll('.direct-game-theme-menu').forEach(menu => {
            menu.innerHTML = window.siteThemePresets.all.map(preset => `
                <button type="button" class="site-theme-option" data-theme-palette="${preset.id}" aria-pressed="${preset.id === selected}">
                    <span class="site-theme-icon" style="--theme-icon-accent:${preset.accent}" aria-hidden="true">${window.siteThemePresets.iconMarkup(preset.id)}</span>
                    <span class="site-theme-option-name">${preset.name}</span>
                    <span class="site-theme-check" aria-hidden="true">${preset.id === selected ? '✓' : ''}</span>
                </button>
            `).join('');
            menu.querySelectorAll('[data-theme-palette]').forEach(option => {
                option.addEventListener('click', function() {
                    const preset = window.siteThemePresets.saveTheme(this.dataset.themePalette);
                    window.siteThemePresets.apply(preset.id);
                    window.dispatchEvent(new CustomEvent('themeChanged', {
                        detail: { theme: preset.id, palette: preset.id }
                    }));
                    menu.hidden = true;
                    menu.parentElement.querySelector('.direct-game-theme-button').setAttribute('aria-expanded', 'false');
                    renderThemeMenus();
                });
            });
        });
    }

    document.querySelectorAll('.direct-game-theme-button').forEach(button => {
        button.addEventListener('click', event => {
            event.stopPropagation();
            const menu = button.nextElementSibling;
            renderThemeMenus();
            menu.hidden = !menu.hidden;
            button.setAttribute('aria-expanded', String(!menu.hidden));
        });
    });
    document.addEventListener('click', event => {
        document.querySelectorAll('.direct-game-theme-menu:not([hidden])').forEach(menu => {
            if (menu.contains(event.target) || menu.previousElementSibling.contains(event.target)) return;
            menu.hidden = true;
            menu.previousElementSibling.setAttribute('aria-expanded', 'false');
        });
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        document.querySelectorAll('.direct-game-theme-menu:not([hidden])').forEach(menu => {
            menu.hidden = true;
            menu.previousElementSibling.setAttribute('aria-expanded', 'false');
        });
    });
    window.addEventListener('themeChanged', renderThemeMenus);
    window.addEventListener('themePresetsReady', renderThemeMenus);
    renderThemeMenus();
})();
