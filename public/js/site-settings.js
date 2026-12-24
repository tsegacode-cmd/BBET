(function () {
    'use strict';

    if (window.siteSettingsInitialized) return;
    window.siteSettingsInitialized = true;

    const API = '/api/site-settings';
    function apiUrl(path) {
        if (typeof window.rootAdminAPIPath === 'function') return window.rootAdminAPIPath(path);
        if (window.location.port === '3100') {
            return `${window.location.protocol}//${window.location.hostname}:3000${path}`;
        }
        return path;
    }

    const defaults = {
        siteName: '',
        siteTagline: 'Play Smart. Win Big.',
        logoPath: '/media/logo22.png',
        countryIso: 'ET',
        showCountryFlag: true,
        faviconPath: '/media/logo22.png',
        poweredByName: '',
        responsiblePlayText: 'Adults 21+ only. Play responsibly and within your limits.',
        footerLegalText: '',
        responsiblePlayAge: 21,
        copyrightYear: 2024,
        webAppVersion: '1.0.0',
        showWebAppVersion: true,
        homeTickerDurationSeconds: 28,
        homeShowLeaderboardTicker: false,
        homeShowLeaderboardPrizePool: true,
        homeShowLeaderboardStats: true,
        supportTelegram: '',
        supportWhatsApp: '',
        supportLinkedIn: '',
        supportEmail: ''
    };
    const legacyBrandNames = [
        'Gobes Games',
        'Gobes',
        'Gobez Games',
        'Gobez',
        'Kasa Games',
        'Kasa',
        'Kassa Games',
        'Kassa',
        'Selam Games',
        'BETKI BET ETHIOPIA'
    ];
    const knownBrandNames = new Set(legacyBrandNames);
    let lastAppliedTitle = '';
    let lastAppliedSiteName = '';
    let settings = { ...defaults };
    knownBrandNames.add(settings.siteName);
    let settingsSaveInProgress = false;
    const defaultNavigationLabels = {
        home: 'Home',
        bingo: 'Bingo',
        'speed-bingo': 'Speed Bingo',
        'spin-win': 'Spin & Win',
        'spin-win-vr': 'Spin Win Roulette',
        leaderboard: 'Leaderboard',
        'sport-prediction': 'Sport Prediction',
        sportbet: 'Sport Bet',
        'virtual-casino': 'Virtual Casino',
        lucky: 'Drink',
        fund: 'ETB Fund',
        keshkesh: 'Keshkesh',
        'fast-keno': 'Fast Keno',
        'red-keno': 'Red Keno',
        'boom-mines': 'Boom Mines',
        'slot-machine-casino': 'Slot Machine Casino',
        'virtual-football': 'Virtual Football',
        'virtual-sports': 'Virtual Sports',
        virtuals: 'Virtuals',
        plinko: 'Plinko',
        'plinko-cup': 'Plinko Cup',
        'ptop-game': 'PTOP Game',
        minesweeper: 'Minesweeper',
        referral: 'Referral',
        'how-to-play': 'How to Play',
        promotions: 'Promotions',
        'free-gift': 'Free Gift',
        'free-spin': 'Free Spin',
        'bingo-bonus': 'Bingo Bonus',
        'daily-gift': 'Daily Streak',
        'cashback-bonus': 'Cashback Bonus',
        'promo-code': 'Promo Code',
        'level-bingo': 'Level Bingo',
        'games-menu': 'Games',
        'bonus-menu': 'Bonus',
        profile: 'Profile',
        refresh: 'Refresh',
        back: 'Back to Home'
    };
    let navigationLabels = { ...defaultNavigationLabels };
    const navigationRouteKeys = {
        '/': 'home',
        '/bingo': 'bingo',
        '/speed-bingo': 'speed-bingo',
        '/spinwin': 'spin-win',
        '/spin-win': 'spin-win',
        '/spin-win-vr': 'spin-win-vr',
        '/leaderboard': 'leaderboard',
        '/sport-prediction': 'sport-prediction',
        '/sportbet': 'sportbet',
        '/virtual-casino': 'virtual-casino',
        '/lucky': 'lucky',
        '/fund': 'fund',
        '/keshkesh': 'keshkesh',
        '/fast-keno': 'fast-keno',
        '/red-keno': 'red-keno',
        '/boom-mines': 'boom-mines',
        '/slot-machine-casino': 'slot-machine-casino',
        '/virtual-football': 'virtual-football',
        '/virtual-sports': 'virtual-sports',
        '/virtuals': 'virtuals',
        '/plinko': 'plinko',
        '/plinko-cup': 'plinko-cup',
        '/ptop-game': 'ptop-game',
        '/minesweeper': 'minesweeper',
        '/referral-income': 'referral',
        '/referral': 'referral',
        '/how-to-play': 'how-to-play',
        '/free-gift': 'free-gift',
        '/free-spin': 'free-spin',
        '/bingo-bonus': 'bingo-bonus',
        '/daily-gift': 'daily-gift',
        '/cashback-bonus': 'cashback-bonus',
        '/promo-code': 'promo-code',
        '/levelbingo': 'level-bingo',
        '/level-bingo': 'level-bingo'
    };

    function setStatus(message, isError) {
        const status = document.getElementById('siteSettingsStatus');
        if (!status) return;
        status.textContent = message || '';
        status.classList.toggle('is-error', Boolean(isError));
    }

    function escapeRegExp(value) {
        return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function replaceLegacyBrandNames() {
        if (!document.body) return;
        const replacementNames = [...knownBrandNames]
            .filter(Boolean)
            .sort((left, right) => right.length - left.length);
        const legacyNames = new RegExp(
            `\\b(?:${replacementNames.map(escapeRegExp).join('|')})\\b`,
            'gi'
        );
        const replace = value => settings.siteName
            ? value
                .split(new RegExp(escapeRegExp(settings.siteName), 'gi'))
                .map(part => part.replace(legacyNames, settings.siteName))
                .join(settings.siteName)
            : value.replace(legacyNames, '');
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const parent = node.parentElement;
            if (!parent || parent.closest('script, style, noscript')) continue;
            const nextText = replace(node.nodeValue || '');
            if (nextText !== node.nodeValue) node.nodeValue = nextText;
        }
        document.querySelectorAll('[alt], [title], [aria-label], [placeholder]').forEach(element => {
            ['alt', 'title', 'aria-label', 'placeholder'].forEach(attribute => {
                const currentValue = element.getAttribute(attribute);
                if (!currentValue) return;
                const nextValue = replace(currentValue);
                if (nextValue !== currentValue) element.setAttribute(attribute, nextValue);
            });
        });
    }

    function ensureBrandingStylesheet() {
        if (!document.head) return;
        if (document.querySelector('link[data-site-branding-styles]')) return;
        const stylesheet = document.createElement('link');
        stylesheet.rel = 'stylesheet';
        stylesheet.href = '/public/css/site-branding.css?v=20261120172503';
        stylesheet.dataset.siteBrandingStyles = 'true';
        document.head.appendChild(stylesheet);
    }

    function applyFavicon() {
        if (!document.head) return;
        const faviconLinks = Array.from(document.querySelectorAll('link[rel~="icon"]'));
        if (!faviconLinks.length) {
            const link = document.createElement('link');
            link.rel = 'icon';
            document.head.appendChild(link);
            faviconLinks.push(link);
        }
        const faviconPath = settings.faviconPath || settings.logoPath;
        const type = /\.ico(?:$|[?#])/i.test(faviconPath) ? 'image/x-icon' : 'image/png';
        faviconLinks.forEach(link => {
            link.dataset.siteBrandFavicon = 'true';
            if (link.href !== new URL(faviconPath, window.location.href).href) link.href = faviconPath;
            if (link.type !== type) link.type = type;
            if (settings.siteName) link.title = settings.siteName;
            else link.removeAttribute('title');
        });
    }

    function applyNavigationLabels() {
        const links = document.querySelectorAll(
            '.site-primary-nav a[data-route], .site-secondary-bar a[data-route], ' +
            '.site-mobile-menu-panel a[data-route], .site-bottom-nav a[data-route], ' +
            '.site-games-dropdown a[data-route], .site-bonus-dropdown a[data-route], ' +
            '.site-nav-link[data-direct-path], .mobile-bottom-nav-item[data-route], ' +
            '.nav-link[data-route]'
        );
        links.forEach(link => {
            const routeMatch = String(link.getAttribute('data-direct-path') || '').match(/#(\/[^?]*)/);
            const route = link.getAttribute('data-route') || (routeMatch && routeMatch[1]) || '';
            const key = link.classList.contains('site-back-link') || link.dataset.translate === 'back'
                ? 'back'
                : navigationRouteKeys[route];
            const label = key && navigationLabels[key];
            if (!label || link.classList.contains('site-brand')) return;

            const target = link.hasAttribute('data-translate')
                ? null
                : link.querySelector('[data-translate], [data-page-content-label]');
            if (target) {
                if (target.textContent !== label) target.textContent = label;
            } else {
                const textNode = Array.from(link.childNodes).find(node =>
                    node.nodeType === Node.TEXT_NODE && node.nodeValue.trim()
                );
                if (textNode && textNode.nodeValue.trim() !== label) textNode.nodeValue = ` ${label} `;
            }
        });

        document.querySelectorAll('.site-games-btn .games-text, .site-mobile-menu-group[data-nav-group="games"] > h2')
            .forEach(element => {
                if (element.textContent !== navigationLabels['games-menu']) element.textContent = navigationLabels['games-menu'];
            });
        document.querySelectorAll('.site-bonus-btn .bonus-text, .site-mobile-menu-group[data-nav-group="bonus"] > h2')
            .forEach(element => {
                if (element.textContent !== navigationLabels['bonus-menu']) element.textContent = navigationLabels['bonus-menu'];
            });
        document.querySelectorAll('#profileBtn [data-translate="profile"], button[data-action="profile"] [data-translate="profile"]')
            .forEach(element => {
                if (element.textContent !== navigationLabels.profile) element.textContent = navigationLabels.profile;
            });
        document.querySelectorAll('button[data-action="promotions"] [data-translate="promotions"]')
            .forEach(element => {
                if (element.textContent !== navigationLabels.promotions) element.textContent = navigationLabels.promotions;
            });
        document.querySelectorAll('button[data-mobile-action="refresh"][data-translate]')
            .forEach(element => {
                if (element.textContent !== navigationLabels.refresh) element.textContent = navigationLabels.refresh;
            });
        const accessibleLabels = [
            ['.site-games-btn', navigationLabels['games-menu']],
            ['.site-bonus-btn', navigationLabels['bonus-menu']],
            ['#profileBtn', navigationLabels.profile],
            ['#helpBtn', navigationLabels['how-to-play']]
        ];
        accessibleLabels.forEach(([selector, label]) => {
            const element = document.querySelector(selector);
            if (!element || !label) return;
            if (element.getAttribute('aria-label') !== label) element.setAttribute('aria-label', label);
            if (element.getAttribute('title') !== label) element.setAttribute('title', label);
        });
        document.querySelectorAll('button[data-action="promotions"]').forEach(element => {
            if (element.getAttribute('aria-label') !== navigationLabels.promotions) {
                element.setAttribute('aria-label', navigationLabels.promotions);
            }
            if (element.getAttribute('title') !== navigationLabels.promotions) {
                element.setAttribute('title', navigationLabels.promotions);
            }
        });
        document.querySelectorAll('button[data-mobile-action="refresh"]').forEach(element => {
            if (element.getAttribute('aria-label') !== navigationLabels.refresh) {
                element.setAttribute('aria-label', navigationLabels.refresh);
            }
            if (element.getAttribute('title') !== navigationLabels.refresh) {
                element.setAttribute('title', navigationLabels.refresh);
            }
        });
    }

    async function loadNavigationLabels() {
        try {
            const response = await fetch(apiUrl(`${API}/navigation-labels`), {
                credentials: 'include',
                cache: 'no-store'
            });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.message || 'Could not load navigation names.');
            }
            navigationLabels = { ...defaultNavigationLabels, ...result.data };
            applyNavigationLabels();
        } catch (error) {
            console.error('Could not load navigation names:', error);
            applyNavigationLabels();
        }
    }

    function setSettings(nextSettings) {
        if (settings.siteName) knownBrandNames.add(settings.siteName);
        settings = { ...defaults, ...nextSettings };
        settings.siteName = settings.siteName.trim().replace(/\s+/g, ' ');
        settings.countryIso = /^[A-Z]{2}$/.test(settings.countryIso) ? settings.countryIso : 'ET';
        settings.showCountryFlag = settings.showCountryFlag !== false;
        settings.poweredByName = settings.poweredByName.trim().replace(/\s+/g, ' ') || settings.siteName;
        if (settings.siteName) knownBrandNames.add(settings.siteName);
        applySupportOptions();
    }

    function loadCountryPhoneData() {
        if (window.CountryPhone) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/public/js/country-phone.js?v=20261204-country-phone-2';
            script.onload = () => window.CountryPhone
                ? resolve()
                : reject(new Error('Country and flag data did not initialize.'));
            script.onerror = () => reject(new Error('Could not load country and flag data.'));
            document.head.appendChild(script);
        });
    }

    function applySupportOptions() {
        const configuredOptions = [
            { key: 'supportTelegram', label: 'Telegram', icon: '✈', type: 'url' },
            { key: 'supportWhatsApp', label: 'WhatsApp', icon: '◉', type: 'url' },
            { key: 'supportLinkedIn', label: 'LinkedIn', icon: 'in', type: 'url' },
            { key: 'supportEmail', label: 'Email', icon: '✉', type: 'email' }
        ];
        document.querySelectorAll('[data-support-options]').forEach(container => {
            container.replaceChildren();
            configuredOptions.forEach(option => {
                const value = String(settings[option.key] || '').trim();
                if (!value) return;
                let href;
                if (option.type === 'email') {
                    if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return;
                    href = `mailto:${value}`;
                } else {
                    try {
                        const url = new URL(value);
                        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return;
                        href = url.href;
                    } catch (error) {
                        return;
                    }
                }
                const link = document.createElement('a');
                link.className = 'site-support-link';
                link.href = href;
                link.setAttribute('role', 'menuitem');
                link.textContent = `${option.icon} ${option.label}`;
                if (option.type === 'url') {
                    link.target = '_blank';
                    link.rel = 'noopener noreferrer';
                }
                container.appendChild(link);
            });
        });
    }

    function applyDocumentTitle() {
        const title = document.title.trim();
        if (title === lastAppliedTitle && settings.siteName === lastAppliedSiteName) return;
        const knownNames = Array.from(knownBrandNames);
        if (!title) {
            lastAppliedTitle = settings.siteName;
            lastAppliedSiteName = settings.siteName;
            if (document.title !== settings.siteName) document.title = settings.siteName;
            return;
        }
        if (knownNames.some(name => title.toLowerCase() === name.toLowerCase())) {
            lastAppliedTitle = settings.siteName;
            lastAppliedSiteName = settings.siteName;
            if (document.title !== settings.siteName) document.title = settings.siteName;
            return;
        }
        const titleNamePattern = knownNames
            .sort((left, right) => right.length - left.length)
            .map(escapeRegExp)
            .join('|');
        const brandSuffix = new RegExp(`\\s+[-–|]\\s+(?:${titleNamePattern})$`, 'i');
        const brandPrefix = new RegExp(`^(?:${titleNamePattern})\\s+[-–|]\\s+`, 'i');
        let baseTitle = title;
        let previousTitle;
        do {
            previousTitle = baseTitle;
            baseTitle = baseTitle.replace(brandSuffix, '').replace(brandPrefix, '').trim();
        } while (baseTitle !== previousTitle);
        if (settings.siteTagline) {
            const tagline = new RegExp(`(?:\\s+[-–|]\\s+)?${escapeRegExp(settings.siteTagline)}$`, 'i');
            baseTitle = baseTitle.replace(tagline, '').trim();
        }
        const nextTitle = baseTitle
            ? settings.siteName ? `${baseTitle} - ${settings.siteName}` : baseTitle
            : settings.siteName;
        lastAppliedTitle = nextTitle;
        lastAppliedSiteName = settings.siteName;
        if (document.title !== nextTitle) document.title = nextTitle;
    }

    function ensureResponsibleFooter() {
        if (!document.body) return null;
        const kenoGamePage = document.getElementById('page-red-keno') ||
            document.getElementById('page-fast-keno') ||
            /(?:^|[=/_-])(red-keno|fast-keno)(?:$|[?/#])/.test(location.pathname + location.hash);
        if (kenoGamePage) {
            document.getElementById('siteResponsiblePlayFooter')?.remove();
            return null;
        }
        if (document.body.classList.contains('game-room-list-page')) {
            document.getElementById('siteResponsiblePlayFooter')?.remove();
            return null;
        }
        const footerHost = document.querySelector('#app-content #free-spin-page') ||
            document.querySelector('[data-site-responsible-footer-host]') ||
            document.body;
        let footer = document.getElementById('siteResponsiblePlayFooter');
        if (!footer) {
            footer = document.createElement('footer');
            footer.id = 'siteResponsiblePlayFooter';
            footer.className = 'site-responsible-footer';
            footer.setAttribute('aria-label', 'Responsible play information');
            footer.innerHTML = `
                <span class="site-responsible-age" data-site-responsible-age aria-label="Minimum age 21 years">21+</span>
                <div class="site-responsible-copy">
                    <strong>PLAY RESPONSIBLY</strong>
                    <span data-site-responsible-copy></span>
                </div>
                <small class="site-footer-legal" data-site-footer-legal hidden></small>
                <small class="site-powered-by" data-site-powered-by hidden></small>
                <small class="site-app-version" data-site-app-version></small>
                <small class="site-copyright" data-site-copyright></small>
            `;
        }
        if (footer.parentElement !== footerHost) footerHost.appendChild(footer);
        return footer;
    }

    function renderCountryFlag(container, country) {
        if (!container || !country) return;
        if (container.dataset.countryIso === country.iso && container.querySelector('img')) return;
        const image = document.createElement('img');
        image.className = 'country-flag-image';
        image.src = window.CountryPhone.flagImageUrl(country.iso);
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        const fallback = document.createElement('span');
        fallback.className = 'country-flag-fallback';
        fallback.textContent = window.CountryPhone.flag(country.iso);
        fallback.hidden = true;
        image.addEventListener('load', () => {
            fallback.hidden = true;
        }, { once: true });
        image.addEventListener('error', () => {
            image.hidden = true;
            fallback.hidden = false;
        }, { once: true });
        container.replaceChildren(image, fallback);
        container.dataset.countryIso = country.iso;
    }

    function initializeCountryPicker(select) {
        if (!select || !window.CountryPhone) return;
        let picker = document.getElementById('siteSettingsCountryPicker');
        if (!picker) {
            picker = document.createElement('div');
            picker.id = 'siteSettingsCountryPicker';
            picker.className = 'site-country-picker';

            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'site-country-picker-trigger';
            trigger.setAttribute('aria-haspopup', 'listbox');
            trigger.setAttribute('aria-expanded', 'false');
            trigger.setAttribute('aria-labelledby', 'siteSettingsCountryLabel');

            const menu = document.createElement('div');
            menu.className = 'site-country-picker-menu';
            menu.hidden = true;
            menu.setAttribute('role', 'listbox');
            menu.setAttribute('aria-label', 'Select website country');

            const search = document.createElement('input');
            search.type = 'search';
            search.className = 'site-country-picker-search';
            search.placeholder = 'Search countries';
            search.setAttribute('aria-label', 'Search countries');

            const options = document.createElement('div');
            options.className = 'site-country-picker-options';
            menu.append(search, options);
            picker.append(trigger, menu);
            select.insertAdjacentElement('afterend', picker);

            const setOpen = isOpen => {
                menu.hidden = !isOpen;
                trigger.setAttribute('aria-expanded', String(isOpen));
                if (isOpen) {
                    search.value = '';
                    search.dispatchEvent(new Event('input'));
                    search.focus();
                }
            };
            trigger.addEventListener('click', () => setOpen(menu.hidden));
            menu.addEventListener('click', event => {
                const option = event.target.closest('[data-country-iso]');
                if (!option) return;
                select.value = option.dataset.countryIso;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                setOpen(false);
                trigger.focus();
            });
            search.addEventListener('input', () => {
                const query = search.value.trim().toLocaleLowerCase();
                options.querySelectorAll('[data-country-iso]').forEach(option => {
                    option.hidden = !option.dataset.searchText.includes(query);
                });
            });
            picker.addEventListener('keydown', event => {
                if (event.key === 'Escape' && !menu.hidden) {
                    setOpen(false);
                    trigger.focus();
                }
            });
            document.addEventListener('click', event => {
                if (!picker.contains(event.target)) setOpen(false);
            });

            const fragment = document.createDocumentFragment();
            window.CountryPhone.countries.forEach(country => {
                const option = document.createElement('button');
                option.type = 'button';
                option.className = 'site-country-picker-option';
                option.dataset.countryIso = country.iso;
                option.dataset.searchText = `${country.name} ${country.iso} ${country.dialCode}`.toLocaleLowerCase();
                option.setAttribute('role', 'option');
                const flag = document.createElement('span');
                flag.className = 'site-country-picker-flag';
                renderCountryFlag(flag, country);
                const name = document.createElement('span');
                name.className = 'site-country-picker-name';
                name.textContent = country.name;
                const dialCode = document.createElement('span');
                dialCode.className = 'site-country-picker-code';
                dialCode.textContent = `+${country.dialCode}`;
                option.append(flag, name, dialCode);
                fragment.appendChild(option);
            });
            options.appendChild(fragment);
            picker.dataset.bound = 'true';
        }

        if (select.dataset.countryPickerBound !== 'true') {
            select.dataset.countryPickerBound = 'true';
            select.addEventListener('change', () => initializeCountryPicker(select));
        }
        select.hidden = true;
        select.setAttribute('aria-hidden', 'true');
        select.tabIndex = -1;
        select.removeAttribute('required');
        const country = window.CountryPhone.countries.find(item => item.iso === select.value) ||
            window.CountryPhone.countries.find(item => item.iso === 'ET');
        const trigger = picker.querySelector('.site-country-picker-trigger');
        trigger.replaceChildren();
        const flag = document.createElement('span');
        flag.className = 'site-country-picker-flag';
        renderCountryFlag(flag, country);
        const description = document.createElement('span');
        description.textContent = `${country.name} (+${country.dialCode})`;
        const caret = document.createElement('span');
        caret.className = 'site-country-picker-caret';
        caret.setAttribute('aria-hidden', 'true');
        caret.textContent = '▾';
        trigger.append(flag, description, caret);
        picker.querySelectorAll('[data-country-iso]').forEach(option => {
            const selected = option.dataset.countryIso === country.iso;
            option.setAttribute('aria-selected', String(selected));
            option.classList.toggle('is-selected', selected);
        });
    }

    function syncSettingsEditor() {
        const countrySelect = document.getElementById('siteSettingsCountry');
        if (countrySelect && window.CountryPhone) {
            if (!countrySelect.options.length) window.CountryPhone.populateSelect(countrySelect, settings.countryIso);
            else countrySelect.value = settings.countryIso;
            initializeCountryPicker(countrySelect);
        }
        const values = {
            siteSettingsName: settings.siteName,
            siteSettingsTagline: settings.siteTagline,
            siteSettingsPoweredByName: settings.poweredByName,
            siteSettingsResponsibleText: settings.responsiblePlayText,
            siteSettingsFooterLegalText: settings.footerLegalText,
            siteSettingsResponsibleAge: String(settings.responsiblePlayAge),
            siteSettingsCopyrightYear: String(settings.copyrightYear),
            siteSettingsAppVersion: settings.webAppVersion,
            siteSettingsShowAppVersion: settings.showWebAppVersion,
            siteSettingsShowCountryFlag: settings.showCountryFlag,
            homeTickerDurationSeconds: String(settings.homeTickerDurationSeconds),
            siteSupportTelegram: settings.supportTelegram,
            siteSupportWhatsApp: settings.supportWhatsApp,
            siteSupportLinkedIn: settings.supportLinkedIn,
            siteSupportEmail: settings.supportEmail
        };
        Object.entries(values).forEach(([id, value]) => {
            const input = document.getElementById(id);
            if (input && document.activeElement !== input && input.value !== value) {
                input.value = value;
            }
        });

        const logoPreview = document.getElementById('siteSettingsLogoPreview');
        if (logoPreview && logoPreview.getAttribute('src') !== settings.logoPath) {
            logoPreview.src = settings.logoPath;
        }
        const faviconPreview = document.getElementById('siteSettingsFaviconPreview');
        if (faviconPreview && faviconPreview.getAttribute('src') !== settings.faviconPath) {
            faviconPreview.src = settings.faviconPath;
        }
        const agePreview = document.getElementById('siteSettingsAgePreview');
        const agePreviewText = `${settings.responsiblePlayAge}+`;
        if (agePreview && agePreview.textContent !== agePreviewText) {
            agePreview.textContent = agePreviewText;
        }
        const tickerDurationLabel = document.getElementById('homeTickerDurationLabel');
        const tickerDuration = document.getElementById('homeTickerDurationSeconds');
        if (tickerDurationLabel && document.activeElement !== tickerDuration) {
            tickerDurationLabel.textContent = `${settings.homeTickerDurationSeconds} seconds per loop`;
        }
        const showLeaderboardPrizePool = document.getElementById('homeShowLeaderboardPrizePool');
        const showLeaderboardTicker = document.getElementById('homeShowLeaderboardTicker');
        if (showLeaderboardTicker && document.activeElement !== showLeaderboardTicker) {
            showLeaderboardTicker.checked = settings.homeShowLeaderboardTicker === true;
        }
        if (showLeaderboardPrizePool && document.activeElement !== showLeaderboardPrizePool) {
            showLeaderboardPrizePool.checked = settings.homeShowLeaderboardPrizePool !== false;
        }
        const showLeaderboardStats = document.getElementById('homeShowLeaderboardStats');
        if (showLeaderboardStats && document.activeElement !== showLeaderboardStats) {
            showLeaderboardStats.checked = settings.homeShowLeaderboardStats !== false;
        }
        const showAppVersion = document.getElementById('siteSettingsShowAppVersion');
        if (showAppVersion && document.activeElement !== showAppVersion) {
            showAppVersion.checked = settings.showWebAppVersion !== false;
        }
        const showCountryFlag = document.getElementById('siteSettingsShowCountryFlag');
        if (showCountryFlag && document.activeElement !== showCountryFlag) {
            showCountryFlag.checked = settings.showCountryFlag !== false;
        }
    }

    function applyBranding() {
        applyNavigationLabels();
        applyFavicon();
        document.documentElement.dataset.siteBrandName = settings.siteName;
        document.documentElement.dataset.siteBrandLogo = settings.logoPath;
        document.documentElement.dataset.sitePoweredByName = settings.poweredByName;
        document.querySelectorAll(
            'img[data-site-brand-logo], img[src*="logo22.png"]:not(#siteSettingsFaviconPreview)'
        ).forEach(image => {
            if (image.getAttribute('src') !== settings.logoPath) image.setAttribute('src', settings.logoPath);
            if (image.alt !== settings.siteName) image.alt = settings.siteName;
            const brandLink = image.closest('.site-brand, .game-quick-brand, .game-quick-footer-brand');
            const brandLabel = settings.siteName ? `${settings.siteName} home` : 'Home';
            if (brandLink && brandLink.getAttribute('aria-label') !== brandLabel) {
                brandLink.setAttribute('aria-label', brandLabel);
            }
        });
        document.querySelectorAll('[data-site-brand-name]').forEach(element => {
            if (element === document.documentElement) return;
            if (element.textContent !== settings.siteName) element.textContent = settings.siteName;
        });
        document.querySelectorAll('[data-site-brand-tagline]').forEach(element => {
            if (element.textContent !== settings.siteTagline) element.textContent = settings.siteTagline;
            element.hidden = !settings.siteTagline;
        });
        const country = window.CountryPhone &&
            window.CountryPhone.countries.find(item => item.iso === settings.countryIso);
        document.querySelectorAll('[data-site-country-flag]').forEach(element => {
            element.hidden = !settings.showCountryFlag || !country;
            element.setAttribute('aria-label', country ? `${country.name} flag` : 'Website country flag');
            element.title = country ? country.name : '';
            if (country) renderCountryFlag(element, country);
            else element.replaceChildren();
        });
        replaceLegacyBrandNames();
        applyDocumentTitle();
        const footer = ensureResponsibleFooter();
        const copy = footer && footer.querySelector('[data-site-responsible-copy]');
        if (copy && copy.textContent !== settings.responsiblePlayText) {
            copy.textContent = settings.responsiblePlayText;
        }
        const legal = footer && footer.querySelector('[data-site-footer-legal]');
        if (legal) {
            if (legal.textContent !== settings.footerLegalText) legal.textContent = settings.footerLegalText;
            legal.hidden = !settings.footerLegalText;
        }
        const poweredBy = footer && footer.querySelector('[data-site-powered-by]');
        if (poweredBy) {
            const poweredByText = settings.poweredByName ? `Powered by ${settings.poweredByName}` : '';
            if (poweredBy.dataset.poweredByName !== (settings.poweredByName || '')) {
                poweredBy.replaceChildren();
                if (settings.poweredByName) {
                    poweredBy.appendChild(document.createTextNode(`${poweredByText} `));
                    const verifiedBadge = document.createElement('span');
                    verifiedBadge.className = 'verified-check-badge';
                    verifiedBadge.setAttribute('role', 'img');
                    verifiedBadge.setAttribute('aria-label', 'Verified website brand');
                    verifiedBadge.title = 'Verified website brand';
                    verifiedBadge.textContent = '✓';
                    poweredBy.appendChild(verifiedBadge);
                }
                poweredBy.dataset.poweredByName = settings.poweredByName || '';
            }
            poweredBy.hidden = !settings.poweredByName;
        }
        const ageBadge = footer && footer.querySelector('[data-site-responsible-age]');
        if (ageBadge) {
            const badgeText = `${settings.responsiblePlayAge}+`;
            if (ageBadge.textContent !== badgeText) ageBadge.textContent = badgeText;
            const ageLabel = `Minimum age ${settings.responsiblePlayAge} years`;
            if (ageBadge.getAttribute('aria-label') !== ageLabel) ageBadge.setAttribute('aria-label', ageLabel);
        }
        const copyright = footer && footer.querySelector('[data-site-copyright]');
        const copyrightText = settings.siteName
            ? `© ${settings.copyrightYear} ${settings.siteName}. All rights reserved.`
            : `© ${settings.copyrightYear} All rights reserved.`;
        if (copyright && copyright.textContent !== copyrightText) copyright.textContent = copyrightText;
        const appVersion = footer && footer.querySelector('[data-site-app-version]');
        const appVersionText = `WEB APP VERSION · ${settings.webAppVersion}`;
        if (appVersion && appVersion.textContent !== appVersionText) appVersion.textContent = appVersionText;
        if (appVersion) appVersion.hidden = settings.showWebAppVersion === false;
    }

    async function readSettings() {
        const response = await fetch(apiUrl(API), { credentials: 'include', cache: 'no-store' });
        const result = await response.json();
        if (!response.ok || !result.success || !result.data) {
            throw new Error(result.message || 'Could not load global website settings.');
        }
        setSettings(result.data);
        syncSettingsEditor();
        applyBranding();
        return settings;
    }

    function readImageFile(file, kind) {
        return new Promise((resolve, reject) => {
            if (!file) return resolve('');
            const extension = file.name.split('.').pop().toLowerCase();
            const acceptedTypes = kind === 'favicon'
                ? { png: 'image/png', ico: 'image/x-icon' }
                : { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
            const declaredType = file.type.toLowerCase();
            const mime = Object.values(acceptedTypes).includes(declaredType)
                ? declaredType
                : acceptedTypes[extension];
            if (!mime) {
                return reject(new Error(kind === 'favicon'
                    ? 'Choose a PNG or ICO favicon.'
                    : 'Choose a PNG, JPG, or WebP logo.'));
            }
            if (file.size > 2_000_000) {
                return reject(new Error(kind === 'favicon'
                    ? 'Choose a favicon smaller than 2 MB.'
                    : 'Choose a logo smaller than 2 MB.'));
            }
            const reader = new FileReader();
            reader.onload = () => {
                const dataUrl = String(reader.result || '').replace(/^data:[^;]+;/i, `data:${mime};`);
                resolve(dataUrl);
            };
            reader.onerror = () => reject(new Error(`Could not read the selected ${kind} image.`));
            reader.readAsDataURL(file);
        });
    }

    async function saveSettings(options) {
        const form = document.getElementById('siteSettingsForm');
        const name = document.getElementById('siteSettingsName');
        const tagline = document.getElementById('siteSettingsTagline');
        const poweredByName = document.getElementById('siteSettingsPoweredByName');
        const responsibleText = document.getElementById('siteSettingsResponsibleText');
        const footerLegalText = document.getElementById('siteSettingsFooterLegalText');
        const responsibleAge = document.getElementById('siteSettingsResponsibleAge');
        const copyrightYear = document.getElementById('siteSettingsCopyrightYear');
        const appVersion = document.getElementById('siteSettingsAppVersion');
        const showAppVersion = document.getElementById('siteSettingsShowAppVersion');
        const countrySelect = document.getElementById('siteSettingsCountry');
        const showCountryFlag = document.getElementById('siteSettingsShowCountryFlag');
        const fileInput = document.getElementById('siteSettingsLogoFile');
        const faviconInput = document.getElementById('siteSettingsFaviconFile');
        const saveButtons = Array.from(document.querySelectorAll(
            '#siteSettingsForm button[type="submit"], button[form="siteSettingsForm"]'
        ));
        if (!form || !name || !tagline || !poweredByName || !responsibleText || !footerLegalText || !responsibleAge ||
            !copyrightYear || !appVersion || !showAppVersion || !countrySelect || !showCountryFlag ||
            !fileInput || !faviconInput) return;
        if (settingsSaveInProgress) return;
        if (!form.reportValidity()) return;

        settingsSaveInProgress = true;
        saveButtons.forEach(button => {
            button.disabled = true;
        });
        setStatus('Saving global website settings…');
        let requestTimeout;
        try {
            const payload = {
                siteName: name.value.trim().replace(/\s+/g, ' '),
                siteTagline: tagline.value.trim(),
                poweredByName: poweredByName.value.trim().replace(/\s+/g, ' '),
                responsiblePlayText: responsibleText.value.trim(),
                footerLegalText: footerLegalText.value.trim(),
                responsiblePlayAge: Number(responsibleAge.value),
                copyrightYear: Number(copyrightYear.value),
                webAppVersion: appVersion.value.trim(),
                showWebAppVersion: showAppVersion.checked,
                countryIso: countrySelect.value,
                showCountryFlag: showCountryFlag.checked
            };
            if (options && options.resetLogo) payload.resetLogo = true;
            else if (fileInput.files[0]) {
                payload.logoDataUrl = await readImageFile(fileInput.files[0], 'logo');
            }
            if (options && options.resetFavicon) payload.resetFavicon = true;
            else if (faviconInput.files[0]) {
                payload.faviconDataUrl = await readImageFile(faviconInput.files[0], 'favicon');
            }

            const controller = new AbortController();
            requestTimeout = window.setTimeout(() => controller.abort(), 20_000);
            let response;
            try {
                response = await fetch(apiUrl(API), {
                    method: 'PUT',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    signal: controller.signal
                });
            } catch (error) {
                if (error.name === 'AbortError') {
                    throw new Error('Saving timed out. The server may be busy; please try again.');
                }
                throw error;
            }
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.message || 'Could not save global website settings.');
            }
            setSettings(result.data);
            window.dispatchEvent(new CustomEvent('site-branding-updated', { detail: result.data }));
            ensureBrandingStylesheet();
            syncSettingsEditor();
            applyBranding();
            if (fileInput) fileInput.value = '';
            if (faviconInput) faviconInput.value = '';
            try {
                localStorage.setItem('siteBrandSettingsPublishedAt', String(Date.now()));
            } catch (error) {
                console.warn('Could not notify other tabs that site branding changed:', error);
            }
            setStatus('Global website settings saved.');
        } catch (error) {
            console.error('Could not save global website settings:', error);
            setStatus(error.message, true);
        } finally {
            if (requestTimeout) window.clearTimeout(requestTimeout);
            settingsSaveInProgress = false;
            saveButtons.forEach(button => {
                button.disabled = false;
            });
        }
    }

    async function saveHomepageDisplaySettings() {
        const form = document.getElementById('homeDisplaySettingsForm');
        const duration = document.getElementById('homeTickerDurationSeconds');
        const showTicker = document.getElementById('homeShowLeaderboardTicker');
        const showPrizePool = document.getElementById('homeShowLeaderboardPrizePool');
        const showStats = document.getElementById('homeShowLeaderboardStats');
        const saveButton = document.getElementById('homeDisplaySettingsSave');
        const status = document.getElementById('homeDisplaySettingsStatus');
        if (!form || !duration || !showTicker || !showPrizePool || !showStats) return;
        if (!form.reportValidity()) return;

        if (saveButton) saveButton.disabled = true;
        if (status) {
            status.textContent = 'Saving homepage display settings…';
            status.classList.remove('is-error');
        }
        try {
            const response = await fetch(apiUrl(API), {
                method: 'PUT',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    homeTickerDurationSeconds: Number(duration.value),
                    homeShowLeaderboardTicker: showTicker.checked,
                    homeShowLeaderboardPrizePool: showPrizePool.checked,
                    homeShowLeaderboardStats: showStats.checked
                })
            });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.message || 'Could not save homepage display settings.');
            }
            setSettings(result.data);
            syncSettingsEditor();
            applyBranding();
            try {
                localStorage.setItem('siteBrandSettingsPublishedAt', String(Date.now()));
            } catch (error) {
                console.warn('Could not notify other tabs that homepage display settings changed:', error);
            }
            if (status) status.textContent = 'Homepage display settings saved.';
        } catch (error) {
            console.error('Could not save homepage display settings:', error);
            if (status) {
                status.textContent = error.message;
                status.classList.add('is-error');
            }
        } finally {
            if (saveButton) saveButton.disabled = false;
        }
    }

    async function saveSupportSettings() {
        const form = document.getElementById('siteSupportSettingsForm');
        const saveButton = document.getElementById('siteSupportSettingsSave');
        const status = document.getElementById('siteSupportSettingsStatus');
        const telegram = document.getElementById('siteSupportTelegram');
        const whatsapp = document.getElementById('siteSupportWhatsApp');
        const linkedIn = document.getElementById('siteSupportLinkedIn');
        const email = document.getElementById('siteSupportEmail');
        if (!form || !telegram || !whatsapp || !linkedIn || !email || !form.reportValidity()) return;

        if (saveButton) saveButton.disabled = true;
        if (status) {
            status.textContent = 'Saving support contacts…';
            status.classList.remove('is-error');
        }
        try {
            const response = await fetch(apiUrl(API), {
                method: 'PUT',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    supportTelegram: telegram.value.trim(),
                    supportWhatsApp: whatsapp.value.trim(),
                    supportLinkedIn: linkedIn.value.trim(),
                    supportEmail: email.value.trim()
                })
            });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.message || 'Could not save support contacts.');
            }
            setSettings(result.data);
            syncSettingsEditor();
            applyBranding();
            try {
                localStorage.setItem('siteBrandSettingsPublishedAt', String(Date.now()));
            } catch (error) {
                console.warn('Could not notify other tabs that support contacts changed:', error);
            }
            if (status) status.textContent = 'Support contacts saved.';
        } catch (error) {
            console.error('Could not save support contacts:', error);
            if (status) {
                status.textContent = error.message;
                status.classList.add('is-error');
            }
        } finally {
            if (saveButton) saveButton.disabled = false;
        }
    }

    function initializeEditor() {
        const form = document.getElementById('siteSettingsForm');
        const homeDisplayForm = document.getElementById('homeDisplaySettingsForm');
        const supportSettingsForm = document.getElementById('siteSupportSettingsForm');
        const fileInput = document.getElementById('siteSettingsLogoFile');
        const faviconInput = document.getElementById('siteSettingsFaviconFile');
        const resetLogo = document.getElementById('siteSettingsResetLogo');
        const resetFavicon = document.getElementById('siteSettingsResetFavicon');
        const preview = document.getElementById('siteSettingsLogoPreview');
        const faviconPreview = document.getElementById('siteSettingsFaviconPreview');
        const ageInput = document.getElementById('siteSettingsResponsibleAge');
        const agePreview = document.getElementById('siteSettingsAgePreview');
        if (form && form.dataset.bound !== 'true') {
            form.dataset.bound = 'true';
            form.addEventListener('submit', event => {
                event.preventDefault();
                saveSettings();
            });
        }
        if (homeDisplayForm && homeDisplayForm.dataset.bound !== 'true') {
            homeDisplayForm.dataset.bound = 'true';
            homeDisplayForm.addEventListener('submit', event => {
                event.preventDefault();
                saveHomepageDisplaySettings();
            });
        }
        if (supportSettingsForm && supportSettingsForm.dataset.bound !== 'true') {
            supportSettingsForm.dataset.bound = 'true';
            supportSettingsForm.addEventListener('submit', event => {
                event.preventDefault();
                saveSupportSettings();
            });
        }
        if (fileInput && fileInput.dataset.bound !== 'true') {
            fileInput.dataset.bound = 'true';
            fileInput.addEventListener('change', async () => {
                if (!fileInput.files || !fileInput.files[0] || !preview) return;
                try {
                    preview.src = await readImageFile(fileInput.files[0], 'logo');
                    setStatus('');
                } catch (error) {
                    fileInput.value = '';
                    setStatus(error.message, true);
                }
            });
        }
        if (faviconInput && faviconInput.dataset.bound !== 'true') {
            faviconInput.dataset.bound = 'true';
            faviconInput.addEventListener('change', async () => {
                if (!faviconInput.files || !faviconInput.files[0] || !faviconPreview) return;
                try {
                    faviconPreview.src = await readImageFile(faviconInput.files[0], 'favicon');
                    setStatus('');
                } catch (error) {
                    faviconInput.value = '';
                    setStatus(error.message, true);
                }
            });
        }
        if (resetLogo && resetLogo.dataset.bound !== 'true') {
            resetLogo.dataset.bound = 'true';
            resetLogo.addEventListener('click', () => saveSettings({ resetLogo: true }));
        }
        if (resetFavicon && resetFavicon.dataset.bound !== 'true') {
            resetFavicon.dataset.bound = 'true';
            resetFavicon.addEventListener('click', () => saveSettings({ resetFavicon: true }));
        }
        if (ageInput && agePreview && ageInput.dataset.previewBound !== 'true') {
            ageInput.dataset.previewBound = 'true';
            ageInput.addEventListener('input', () => {
                if (ageInput.value) agePreview.textContent = `${ageInput.value}+`;
            });
        }
        const tickerDuration = document.getElementById('homeTickerDurationSeconds');
        const tickerDurationLabel = document.getElementById('homeTickerDurationLabel');
        if (tickerDuration && tickerDurationLabel && tickerDuration.dataset.previewBound !== 'true') {
            tickerDuration.dataset.previewBound = 'true';
            tickerDuration.addEventListener('input', () => {
                tickerDurationLabel.textContent = `${tickerDuration.value} seconds per loop`;
            });
        }
    }

    let brandingRefreshScheduled = false;
    function scheduleBrandingRefresh() {
        if (brandingRefreshScheduled) return;
        brandingRefreshScheduled = true;
        window.setTimeout(() => {
            brandingRefreshScheduled = false;
            initializeEditor();
            applyBranding();
        }, 80);
    }

    function initializeSiteSettings() {
        ensureBrandingStylesheet();
        applyBranding();
        initializeEditor();
        loadCountryPhoneData().then(readSettings).catch(error => {
            console.error('Could not load global website settings:', error);
            setStatus(error.message, true);
        });

        window.addEventListener('storage', event => {
            if (event.key === 'siteBrandSettingsPublishedAt') {
                readSettings().catch(error => console.error('Could not refresh global website settings:', error));
            }
            if (event.key === 'siteNavigationLabelsPublishedAt') loadNavigationLabels();
        });
        loadNavigationLabels();
        const pageTitle = document.querySelector('title');
        if (pageTitle) {
            new MutationObserver(applyDocumentTitle).observe(pageTitle, {
                childList: true,
                characterData: true,
                subtree: true
            });
        }
        const brandingSelectors = [
            '[data-site-brand-name]',
            '[data-site-brand-logo]',
            '[data-site-brand-tagline]',
            'img[src*="logo22.png"]',
            '.site-primary-nav',
            '.site-secondary-bar',
            '.site-mobile-menu-panel',
            '.site-bottom-nav',
            '.site-games-dropdown',
            '.site-bonus-dropdown',
            '.site-nav-link',
            '.mobile-bottom-nav-item',
            '.nav-link[data-route]',
            '#app-content #free-spin-page'
        ].join(', ');
        new MutationObserver(records => {
            const hasBrandingContent = records.some(record =>
                Array.from(record.addedNodes).some(node => {
                    if (node.nodeType !== Node.ELEMENT_NODE) return false;
                    return node.matches(brandingSelectors) || Boolean(node.querySelector(brandingSelectors));
                })
            );
            if (hasBrandingContent) scheduleBrandingRefresh();
        }).observe(document.body, {
            childList: true,
            subtree: true
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeSiteSettings, { once: true });
    } else {
        initializeSiteSettings();
    }
})();
