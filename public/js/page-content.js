(function () {
    'use strict';

    const pageMap = {
        '/': 'home',
        '/home': 'home',
        '/bingo': 'bingo',
        '/speed-bingo': 'speed-bingo',
        '/spinwin': 'spinwin',
        '/spin-win': 'spinwin',
        '/spin-win-vr': 'spin-win-vr',
        '/boom-mines': 'boom-mines',
        '/slot-machine-casino': 'slot-machine-casino',
        '/keshkesh': 'keshkesh',
        '/plinko': 'plinko',
        '/plinko-cup': 'plinko-cup',
        '/ptop-game': 'ptop-game',
        '/fast-keno': 'fast-keno',
        '/red-keno': 'red-keno',
        '/redkeno': 'red-keno',
        '/virtual-football': 'virtual-football',
        '/sport-prediction': 'sport-prediction',
        '/sportbet': 'sportbet',
        '/virtual-casino': 'virtual-casino',
        '/virtual-sports': 'virtual-sports',
        '/virtuals': 'virtuals',
        '/fund': 'fund',
        '/corepay': 'corepay',
        '/manual-pay': 'manual-pay',
        '/manualpay': 'manual-pay',
        '/lucky': 'lucky',
        '/support-lucky': 'support-lucky',
        '/minesweeper': 'minesweeper',
        '/how-to-play': 'how-to-play',
        '/leaderboard': 'leaderboard',
        '/levelbingo': 'level-bingo',
        '/bingo-tournament': 'level-bingo',
        '/campaigns': 'campaigns',
        '/promotions': 'promotions',
        '/banner-slider': 'banner-slider',
        '/bonus': 'bonus',
        '/free-gift': 'free-gift',
        '/daily-gift': 'daily-gift',
        '/bingo-bonus': 'bingo-bonus',
        '/cashback-bonus': 'cashback-bonus',
        '/free-spin': 'free-spin',
        '/promo-code': 'promo-code',
        '/referral': 'referral',
        '/referral-income': 'referral',
        '/tournament': 'tournament'
    };

    const animations = new Set(['none', 'fade', 'slide', 'pulse', 'glow']);
    let activePage = '';
    let entriesByPage = {};
    const defaultLuckyBalanceLabel = 'Bag and Drinking Money · የመጠጥ ቦርሳ እና ገንዘብ';
    let pageLabels = { lucky_balance_label: defaultLuckyBalanceLabel };

    function currentPage() {
        const path = window.location.pathname.replace(/\/+$/, '') || '/';
        const hashPath = window.location.hash.replace(/^#/, '').split('?')[0];
        const route = hashPath || path;
        if (route === '/home/index.html' || route === '/home/index') return 'home';
        if (route === '/levelbingo/index.html' || route === '/levelbingo') return 'level-bingo';
        if (route === '/leaderboard/index.html' || route === '/leaderboard') return 'leaderboard';
        if (route === '/index.html' || route === '/') return 'home';
        const baseRoute = route.split('/').filter(Boolean).slice(0, 1)[0];
        return pageMap[route] || pageMap[path] || pageMap[`/${baseRoute}`] || '';
    }

    function addStyles() {
        if (document.querySelector('link[data-page-content-styles]')) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '/public/css/page-content.css?v=20261112095600';
        link.dataset.pageContentStyles = 'true';
        document.head.appendChild(link);
    }

    function textNode(tag, text, entry, extraClass) {
        if (!text) return null;
        const element = document.createElement(tag);
        element.className = extraClass;
        element.textContent = text;
        element.style.color = /^#[0-9a-f]{6}$/i.test(entry.text_color) ? entry.text_color : '';
        element.style.fontFamily = ['inherit', 'Arial', 'Georgia', 'Tahoma', 'Trebuchet MS', 'Verdana', 'system-ui'].includes(entry.font_family)
            ? entry.font_family : 'inherit';
        element.style.fontSize = `${Math.max(10, Math.min(72, Number(entry.font_size) || 18))}px`;
        element.style.fontWeight = Number(entry.bold) ? '700' : '400';
        element.style.fontStyle = Number(entry.italic) ? 'italic' : 'normal';
        element.classList.add(`page-content-animation-${animations.has(entry.animation) ? entry.animation : 'none'}`);
        if (Number(entry.three_d)) element.classList.add('page-content-3d');
        return element;
    }

    function safeButtonUrl(value) {
        const url = String(value || '').trim();
        return /^(?:\/(?!\/)|#|https:\/\/)/i.test(url) ? url : '';
    }

    function applyPageLabels() {
        document.querySelectorAll('[data-page-content-label="lucky-balance"]').forEach(element => {
            if (element.textContent !== pageLabels.lucky_balance_label) {
                element.textContent = pageLabels.lucky_balance_label;
            }
        });
    }

    async function loadPageLabels() {
        try {
            const response = await fetch('/api/page-content/settings', { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.message || 'Could not load page labels.');
            }
            pageLabels = {
                lucky_balance_label: [
                    'Drink Balance',
                    'Drink Wallet and Money · የመጠጥ ቦርሳ እና ገንዘብ'
                ].includes(result.data.lucky_balance_label)
                    ? defaultLuckyBalanceLabel
                    : result.data.lucky_balance_label || defaultLuckyBalanceLabel
            };
            applyPageLabels();
        } catch (error) {
            console.error('[PAGE CONTENT] Could not load page labels:', error);
            applyPageLabels();
        }
    }

    function render(force) {
        applyPageLabels();
        const page = currentPage();
        const existingPageContent = Array.from(document.querySelectorAll('[data-page-content-rendered]'))
            .some(node => node.dataset.pageContentRendered === page && node.isConnected);
        if (!force && page === activePage && existingPageContent) return;
        activePage = page;
        document.querySelectorAll('[data-page-content-rendered]').forEach(node => {
            const renderedPage = node.dataset.pageContentRendered;
            node.remove();
            if (renderedPage === 'home') {
                const homeContent = document.getElementById('homePageContent');
                if (homeContent) homeContent.hidden = true;
            }
        });
        if (!page) return;
        const entries = (entriesByPage[page] || []).slice();
        if (page === 'home') {
            entries.push(...(entriesByPage.campaigns || []), ...(entriesByPage.promotions || []), ...(entriesByPage['banner-slider'] || []));
        }
        if (!entries.length) return;

        const homeContent = page === 'home' ? document.getElementById('homePageContent') : null;
        const host = homeContent || (page === 'leaderboard'
            ? document.querySelector('.hero .container')
            : page === 'level-bingo'
                ? document.querySelector('.lb-wrap')
                : document.querySelector('.home-container, main, #app, .page-container, .game-container'));
        const container = document.createElement('section');
        container.className = 'page-content-custom';
        container.dataset.pageContentRendered = page;
        container.setAttribute('aria-label', 'Additional page information');

        entries.forEach(entry => {
            const card = document.createElement('article');
            card.className = 'page-content-custom-entry';
            const heading = textNode(entry.content_type === 'title' ? 'h2' : 'h3', entry.title, entry, 'page-content-custom-title');
            const subtitle = textNode('p', entry.subtitle, entry, 'page-content-custom-subtitle');
            const body = textNode('p', entry.body, entry, 'page-content-custom-body');
            if (heading) card.appendChild(heading);
            if (subtitle) card.appendChild(subtitle);
            if (body) card.appendChild(body);
            if (entry.content_type === 'button') {
                const url = safeButtonUrl(entry.button_url);
                const button = textNode('a', entry.button_text, entry, 'page-content-custom-button');
                if (url && button) {
                    button.href = url;
                    card.appendChild(button);
                }
            }
            container.appendChild(card);
        });

        if (page === 'home' && homeContent) {
            host.appendChild(container);
            homeContent.hidden = false;
        } else if (host) host.prepend(container);
        else document.body.appendChild(container);
        applyPageLabels();
    }

    async function load() {
        try {
            const response = await fetch('/api/page-content', { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.data)) {
                throw new Error(result.message || 'Could not load additional page content.');
            }
            entriesByPage = result.data.reduce((pages, entry) => {
                if (!pages[entry.page_key]) pages[entry.page_key] = [];
                pages[entry.page_key].push(entry);
                return pages;
            }, {});
            render(true);
        } catch (error) {
            console.error('[PAGE CONTENT] Could not load page content:', error);
        }
    }

    addStyles();
    let renderQueued = false;
    function scheduleRender() {
        if (renderQueued) return;
        renderQueued = true;
        window.requestAnimationFrame(() => {
            renderQueued = false;
            render(false);
        });
    }

    window.addEventListener('hashchange', scheduleRender);
    window.addEventListener('popstate', scheduleRender);
    const appContent = document.getElementById('app-content');
    if (appContent) {
        new MutationObserver(scheduleRender).observe(appContent, { childList: true });
    }
    window.addEventListener('pageContentPublished', () => {
        load();
        loadPageLabels();
    });
    window.addEventListener('storage', event => {
        if (event.key === 'pageContentPublishedAt') {
            load();
            loadPageLabels();
        }
    });
    load();
    loadPageLabels();
})();
