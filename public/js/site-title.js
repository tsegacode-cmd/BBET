(function () {
    'use strict';

    if (window.siteTitleBrandingInitialized) return;
    window.siteTitleBrandingInitialized = true;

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
    const legacyTaglines = ['Play Smart. Win Big.'];
    let settings = {
        siteName: '',
        siteTagline: '',
        logoPath: '/media/logo22.png',
        faviconPath: ''
    };
    let previousSiteName = '';
    let previousTagline = '';
    let lastAppliedTitle = '';
    let lastAppliedSiteName = '';
    const brandingCacheKey = 'siteBrandingSettingsCache';

    function readCachedBranding() {
        try {
            const cached = JSON.parse(localStorage.getItem(brandingCacheKey) || 'null');
            if (!cached || typeof cached !== 'object') return {};
            return {
                siteTagline: typeof cached.siteTagline === 'string' ? cached.siteTagline : settings.siteTagline,
                logoPath: typeof cached.logoPath === 'string' ? cached.logoPath : settings.logoPath,
                faviconPath: typeof cached.faviconPath === 'string' ? cached.faviconPath : settings.faviconPath
            };
        } catch (error) {
            console.warn('Could not read cached website branding:', error);
            return {};
        }
    }

    function cacheBranding() {
        try {
            localStorage.setItem(brandingCacheKey, JSON.stringify({
                siteName: settings.siteName,
                siteTagline: settings.siteTagline,
                logoPath: settings.logoPath,
                faviconPath: settings.faviconPath
            }));
        } catch (error) {
            console.warn('Could not cache website branding:', error);
        }
    }

    settings = { ...settings, ...readCachedBranding() };

    function settingsApiUrl(path) {
        if (typeof window.rootAdminAPIPath === 'function') return window.rootAdminAPIPath(path);
        if (window.location.port === '3100') {
            return `${window.location.protocol}//${window.location.hostname}:3000${path}`;
        }
        return path;
    }

    function escapeRegExp(value) {
        return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function replaceLegacyBranding() {
        if (!document.body) return;
        const names = [...new Set([...legacyBrandNames, previousSiteName]
            .filter(name => name && name.toLowerCase() !== settings.siteName.toLowerCase()))]
            .sort((left, right) => right.length - left.length);
        const pattern = new RegExp(`\\b(?:${names.map(escapeRegExp).join('|')})\\b`, 'gi');
        const replace = value => settings.siteName
            ? value
                .split(new RegExp(escapeRegExp(settings.siteName), 'gi'))
                .map(part => part.replace(pattern, settings.siteName))
                .join(settings.siteName)
            : value.replace(pattern, '');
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
        document.querySelectorAll('[data-site-brand-name]').forEach(element => {
            if (element === document.documentElement) return;
            if (element.textContent !== settings.siteName) element.textContent = settings.siteName;
        });
        const brandLabel = settings.siteName ? `${settings.siteName} home` : 'Home';
        document.querySelectorAll('a.site-brand, a.game-quick-brand, a.game-quick-footer-brand')
            .forEach(link => {
                if (link.getAttribute('aria-label') !== brandLabel) link.setAttribute('aria-label', brandLabel);
            });
        if (settings.logoPath) {
            document.querySelectorAll('img[data-site-brand-logo], img[src*="logo22.png"], img[src*="logo33.png"]')
                .forEach(image => {
                    if (image.id === 'siteSettingsFaviconPreview') return;
                    if (image.getAttribute('src') !== settings.logoPath) image.setAttribute('src', settings.logoPath);
                });
        }
    }

    function applyBranding() {
        const siteName = settings.siteName;
        if (!document.head) return;

        replaceLegacyBranding();
        const faviconPath = settings.faviconPath;
        if (faviconPath) {
            let favicons = Array.from(document.querySelectorAll('link[rel~="icon"]'));
            if (!favicons.length) {
                const favicon = document.createElement('link');
                favicon.rel = 'icon';
                document.head.appendChild(favicon);
                favicons = [favicon];
            }
            const type = /\.ico(?:$|[?#])/i.test(faviconPath) ? 'image/x-icon' : 'image/png';
            favicons.forEach(favicon => {
                if (favicon.getAttribute('href') !== faviconPath) favicon.href = faviconPath;
                if (favicon.type !== type) favicon.type = type;
                if (siteName) favicon.title = siteName;
                else favicon.removeAttribute('title');
            });
        }

        const title = document.title.trim();
        if (title === lastAppliedTitle && siteName === lastAppliedSiteName) return;

        const brandNames = [...new Set([
            ...legacyBrandNames,
            previousSiteName,
            siteName
        ].filter(Boolean))].sort((left, right) => right.length - left.length);
        const brandPattern = brandNames.map(escapeRegExp).join('|');
        let baseTitle = title;
        let previousTitle;
        do {
            previousTitle = baseTitle;
            baseTitle = baseTitle
                .replace(new RegExp(`\\s+[-–|·]\\s+(?:${brandPattern})$`, 'i'), '')
                .replace(new RegExp(`^(?:${brandPattern})\\s+[-–|·]\\s+`, 'i'), '')
                .trim();
        } while (baseTitle !== previousTitle);

        if (brandNames.some(name => title.toLowerCase() === name.toLowerCase())) {
            baseTitle = '';
        }
        const taglines = [...new Set([previousTagline, settings.siteTagline, ...legacyTaglines].filter(Boolean))];
        taglines.forEach(tagline => {
            baseTitle = baseTitle
                .replace(new RegExp(`(?:\\s+[-–|·]\\s+)?${escapeRegExp(tagline)}$`, 'i'), '')
                .trim();
        });

        const nextTitle = baseTitle ? siteName ? `${baseTitle} - ${siteName}` : baseTitle : siteName;
        lastAppliedTitle = nextTitle;
        lastAppliedSiteName = siteName;
        if (document.title !== nextTitle) document.title = nextTitle;
    }

    async function refreshBranding() {
        const response = await fetch(settingsApiUrl('/api/site-settings'), {
            credentials: 'include',
            cache: 'no-store'
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.data) {
            throw new Error(result.message || 'Could not load website title settings.');
        }
        if (settings.siteName) previousSiteName = settings.siteName;
        if (settings.siteTagline) previousTagline = settings.siteTagline;
        settings = { ...settings, ...result.data };
        settings.siteName = settings.siteName.trim().replace(/\s+/g, ' ');
        cacheBranding();
        applyBranding();
    }

    function initialize() {
        if (document.body) {
            new MutationObserver(replaceLegacyBranding).observe(document.body, {
                childList: true,
                characterData: true,
                subtree: true
            });
        }
        const titleElement = document.querySelector('title');
        if (titleElement) {
            new MutationObserver(applyBranding).observe(titleElement, {
                childList: true,
                characterData: true,
                subtree: true
            });
        }
        applyBranding();
        window.addEventListener('site-branding-updated', event => {
            const nextSettings = event.detail;
            if (!nextSettings || typeof nextSettings.siteName !== 'string') return;
            if (settings.siteName) previousSiteName = settings.siteName;
            if (settings.siteTagline) previousTagline = settings.siteTagline;
            settings = { ...settings, ...nextSettings };
            settings.siteName = settings.siteName.trim().replace(/\s+/g, ' ');
            cacheBranding();
            applyBranding();
        });
        window.addEventListener('storage', event => {
            if (event.key === 'siteBrandSettingsPublishedAt') {
                refreshBranding().catch(error => console.error('Could not refresh website title settings:', error));
            }
        });
        refreshBranding().catch(error => console.error('Could not load website title settings:', error));
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    } else {
        initialize();
    }
})();
