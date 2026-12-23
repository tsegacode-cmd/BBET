// SPA Router for Kasa Games
// Handles folder-based routing for pages

class SPARouter {
    constructor() {
        this.routes = {};
        this.currentRoute = null;
        this.currentPage = null;
        this.cache = {}; // Cache loaded pages
        this.init();
    }

    init() {
        console.log('🚀 Router initialized');
        
        // Define routes
        this.defineRoutes();
        
        // Handle hash changes
        window.addEventListener('hashchange', () => {
            const route = window.location.hash.slice(1) || '/';
            if (route === this.currentRoute || route === this.navigatingRoute) return;
            this.navigate(route, false);
        });
        
        // Handle browser back/forward
        window.addEventListener('popstate', (e) => {
            const route = window.location.hash.slice(1) || '/';
            if (route === this.currentRoute || route === this.navigatingRoute) return;
            this.navigate(route, false);
        });

        // Load initial route
        const hashRoute = window.location.hash.slice(1);
        const pathRoute = window.location.pathname
            .replace(/\/index\.html$/i, '')
            .replace(/\/+$/, '') || '/';
        const initialRoute = hashRoute || (this.matchRoute(pathRoute) ? `${pathRoute}${window.location.search}` : '/');
        this.navigate(initialRoute, false);
    }

    defineRoutes() {
        this.routes = {
            '/': {
                page: 'home',
                template: 'home/index.html?v=20261121174600',
                style: 'home/home.css?v=20261112180000',
                script: ['/socket.io/socket.io.js', 'home/sport-highlights.js?v=20261105210000', 'home/home-content.js?v=20261121174600'],
                title: 'Kasa Games - Play Smart. Win Big.'
            },
            '/home': {
                page: 'home',
                template: 'home/index.html?v=20261121174600',
                style: 'home/home.css?v=20261112180000',
                script: ['/socket.io/socket.io.js', 'home/sport-highlights.js?v=20261105210000', 'home/home-content.js?v=20261121174600'],
                title: 'Kasa Games - Play Smart. Win Big.'
            },

            '/bingo': {
                page: 'bingo',
                iframe: '/bingo/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-room-route',
                title: 'Bingo - Kasa Games'
            },
            '/bingo/select': {
                page: 'bingo-select',
                iframe: '/bingo/select/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Bingo - Select Room - Kasa Games'
            },
            '/bingo/play-game': {
                page: 'play-game',
                template: 'bingo/play-game/index.html',
                title: 'Bingo Game - Kasa Games'
            },
            '/bingo/play': {
                page: 'bingo-play',
                iframe: '/bingo/play/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Play Bingo - Kasa Games'
            },
            '/fast-keno': {
                page: 'fast-keno',
                template: 'fast-keno/index.html?v=20261115172100',
                style: 'fast-keno/fast-keno.css?v=20261115172100',
                script: [
                    '/components/universal-wallet.js',
                    '/components/wallet-sync.js?v=20261112182029',
                    '/public/js/session-auth.js',
                    '/public/js/game-session.js',
                    'fast-keno/fast-keno.js?v=20261115172100'
                ],
                title: 'Fast Keno - Kasa Games'
            },
            '/boom-mines': {
                page: 'boom-mines',
                template: 'Boomb Mines/index.html',
                // Explicit paths: the folder name contains a space, so the
                // derived template.replace('index.html', page + '.css') form
                // would be the only thing guessing the file names.
                style: 'Boomb Mines/boom-mines.css?v=20261115172100',
                script: ['Boomb Mines/boom-mines.js'],
                title: 'Boom Mines - Kasa Games'
            },
            '/slot-machine-casino': {
                page: 'slot-machine-casino',
                template: 'Slot Machine Casino/index.html?v=20261120193000',
                style: 'Slot Machine Casino/slot-machine-casino.css?v=20261120193000',
                script: [
                    '/public/js/session-auth.js',
                    'Slot Machine Casino/slot-machine-casino.js?v=20261120193000'
                ],
                title: 'Slot Machine Casino - BETKI BET'
            },
            '/plinko': {
                page: 'plinko',
                template: 'Plinko/index.html?v=20261121174600',
                style: 'Plinko/plinko.css?v=20261121174600',
                script: [
                    '/public/js/session-auth.js',
                    'Plinko/plinko.js?v=20261121174600'
                ],
                title: 'Plinko - BETKI BET'
            },
            '/spin-win': {
                page: 'spinwin',
                iframe: '/spinwin/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-room-route',
                title: 'Spin & Win - Kasa Games'
            },
            '/spin-win-vr': {
                page: 'spinwin-vr',
                template: 'Spinwin virtual/index.html',
                style: 'Spinwin virtual/spinwin-vr.css?v=20261115181500',
                script: ['Spinwin virtual/spinwin-vr.js?v=7'],
                title: 'Spin Win VR - Kasa Games'
            },
            '/spin-win/select': {
                page: 'spinwin-select',
                iframe: '/spinwin/select/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Spin & Win - Select Room - Kasa Games'
            },
            '/spinwin': {
                page: 'spinwin',
                iframe: '/spinwin/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-room-route',
                title: 'Spin & Win - Kasa Games'
            },
            '/spinwin/select': {
                page: 'spinwin-select',
                iframe: '/spinwin/select/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Spin & Win - Select Room - Kasa Games'
            },
            '/spinwin/play': {
                page: 'spinwin-play',
                iframe: '/spinwin/play/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Play Spin Win - Kasa Games'
            },
            '/keshkesh': {
                page: 'kesh-kesh',
                template: 'kesh-kesh/index.html',
                title: 'Keshkesh - Kasa Games'
            },
            '/keshkesh/select': {
                page: 'keshkesh-select',
                template: 'kesh-kesh/select/index.html',
                title: 'Keshkesh - Select Room - Kasa Games'
            },
            '/plinko-cup': {
                page: 'plinko-cup',
                template: 'plinko-cup/index.html',
                title: 'Plinko Cup - Kasa Games'
            },
            '/virtual-sports': {
                page: 'virtual-sports',
                template: 'virtual-sports/index.html',
                title: 'Virtual Sports - Kasa Games'
            },
            '/sport-prediction': {
                page: 'sport-prediction',
                template: 'sport-prediction/index.html',
                style: 'sport-prediction/sport-prediction.css?v=20261204-ethiopian-kickoff-1',
                script: [
                    'sport-prediction/sport-prediction.js?v=20261204-ethiopian-kickoff-2',
                    'sport-prediction/sport-prediction-real.js?v=20261109122500'
                ],
                title: 'Sport Prediction - Kasa Games'
            },
            '/sportbet': {
                page: 'sportbet',
                template: 'sportbet/index.html',
                style: 'sportbet/sportbet.css?v=20261115193200',
                script: 'sportbet/sportbet.js?v=20261115193200',
                title: 'Sportbet - Kasa Games'
            },
            '/virtual-casino': {
                page: 'virtual-casino',
                template: 'virtual-casino/index.html',
                style: 'virtual-casino/virtual-casino.css?v=20261113222500',
                script: 'virtual-casino/virtual-casino.js?v=20261113214149',
                title: 'Virtual Casino - Kasa Games'
            },
            '/virtual-football': {
                page: 'virtual-football',
                template: 'virtual football/index.html',
                // Explicit paths: the folder name contains a space, so the
                // derived template.replace('index.html', page + '.css') form
                // would be the only thing guessing the file names.
                style: 'virtual football/virtual-football.css?v=20261115193200',
                script: ['virtual football/virtual-football.js?v=20261114011754'],
                title: 'Virtual Football - Kasa Games'
            },
            '/ptop-game': {
                page: 'ptop-game',
                template: 'ptop-game/index.html',
                title: 'PTOP Game - Kasa Games'
            },
            '/speed-bingo': {
                page: 'speed-bingo',
                iframe: '/speed-bingo/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-room-route',
                title: 'Speed Bingo - Kasa Games'
            },
            '/speed-bingo/select': {
                page: 'speed-bingo-select',
                iframe: '/speed-bingo/select/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Speed Bingo - Select Room - Kasa Games'
            },
            '/speed-bingo/play': {
                page: 'speed-bingo-play',
                iframe: '/speed-bingo/play/index.html?embedded=1',
                style: [],
                script: [],
                bodyClass: 'embedded-game-route',
                title: 'Play Speed Bingo - Kasa Games'
            },
            '/levelbingo': {
                page: 'levelbingo',
                redirect: '/levelbingo/index.html?__spaTemplate=1',
                title: '🏆 የBingo ጥሎ ማለፍ (Knockout) ውድድር - Kasa Games'
            },
            '/bingo-tournament': {
                page: 'levelbingo',
                redirect: '/levelbingo/index.html?__spaTemplate=1',
                title: '🏆 የBingo ጥሎ ማለፍ (Knockout) ውድድር - Kasa Games'
            },
            '/levelbingo/select': {
                page: 'levelbingo-select',
                template: 'levelbingo/select/index.html',
                style: 'levelbingo/css/levelbingo-select.css',
                script: [
                    'levelbingo/levelbingo-socket-client.js',
                    'levelbingo/js/levelbingo-tournament.js',
                    'levelbingo/select/select.js',
                    'levelbingo/select/select-socket-sync.js'
                ],
                title: 'Level Bingo - Select Level - Kasa Games'
            },
            '/levelbingo/play': {
                page: 'levelbingo-play',
                template: 'levelbingo/play/index.html',
                style: 'levelbingo/css/levelbingo-play.css',
                script: [
                    'levelbingo/levelbingo-socket-client.js',
                    'levelbingo/js/levelbingo-tournament.js',
                    'levelbingo/play/play.js'
                ],
                title: 'Level Bingo - Play - Kasa Games'
            },
            '/virtuals': {
                page: 'virtuals',
                template: 'virtuals/index.html',
                title: 'Virtuals - Kasa Games'
            },



            '/lucky': {
                page: 'lucky',
                template: 'lucky/index.html?v=20261206-verified-badges-1',
                script: ['lucky/lucky.js?v=20261206-verified-badges-1'],
                title: 'Lucky Games - Kasa Games'
            },
            '/family-earn': {
                page: 'family-earn',
                template: 'family-earn/index.html',
                style: 'family-earn/family-earn.css?v=20261121190000-family-earn',
                script: 'family-earn/family-earn.js?v=20261121190000-family-earn',
                title: 'Family Earn - Kasa Games'
            },

            '/support-lucky': {
                page: 'support-lucky',
                template: 'support-lucky/index.html',
                title: 'Support Lucky - Kasa Games'
            },

            '/fund': {
                page: 'fund',
                template: 'fund/index.html?v=20261206-verified-badges-1',
                title: 'Fund Games - Kasa Games'
            },
            '/fund/:campaign': {
                page: 'fund',
                template: 'fund/campaigns/:campaign.html',
                title: 'Fund Campaign - Kasa Games'
            },

            '/leaderboard': {
                page: 'leaderboard',
                template: 'leaderboard/index.html',
                script: 'leaderboard/leaderboard.js?v=20261112150600',
                title: 'Leaderboard - Kasa Games'
            },

            '/minesweeper': {
                page: 'minesweeper',
                template: 'minesweeper/index.html',
                title: 'Minesweeper - Kasa Games'
            },
            '/red-keno': {
                page: 'red-keno',
                template: 'red-keno/index.html?v=20261116-standard-hit-rtp-levels-1',
                style: 'red-keno/red-keno.css?v=20261116-standard-hit-rtp-levels-1',
                script: [
                    '/components/universal-wallet.js',
                    '/components/wallet-sync.js?v=20261112182029',
                    '/public/js/session-auth.js',
                    '/public/js/game-session.js',
                    'red-keno/red-keno.js?v=20261116-standard-hit-rtp-levels-1'
                ],
                title: 'Red Keno - Kasa Games'
            },
            '/redkeno': {
                page: 'red-keno',
                template: 'red-keno/index.html?v=20261116-standard-hit-rtp-levels-1',
                style: 'red-keno/red-keno.css?v=20261116-standard-hit-rtp-levels-1',
                script: [
                    '/components/universal-wallet.js',
                    '/components/wallet-sync.js?v=20261112182029',
                    '/public/js/session-auth.js',
                    '/public/js/game-session.js',
                    'red-keno/red-keno.js?v=20261116-standard-hit-rtp-levels-1'
                ],
                title: 'Red Keno - Kasa Games'
            },
            '/admin': {
                page: 'admin-dashboard',
                template: 'admin/dashboard.html',
                style: 'admin/dashboard.css',
                script: 'admin/dashboard.js',
                title: 'Admin Dashboard - Kasa Games'
            },
            '/sportownmanage': {
                page: 'sport-owner-manager',
                template: 'onsportownmanage/index.html',
                style: 'onsportownmanage/onsportownmanage.css?v=20261105183000',
                script: 'onsportownmanage/onsportownmanage.js?v=20261105183000',
                title: 'Sport Ownership Manager - Kasa Games'
            },
            '/free-gift': {
                page: 'free-gift',
                template: 'free-gift/index.html',
                style: 'free-gift/free-gift.css',
                script: 'free-gift/free-gift.js?v=20261112195500',
                title: 'Free Gift - Kasa Games'
            },
            '/free-spin': {
                page: 'free-spin',
                template: 'free-spin/index.html',
                style: 'free-spin/free-spin.css?v=20261112170000',
                script: 'free-spin/free-spin.js?v=20261112195500',
                title: 'Free Spin - Kasa Games'
            },
            '/daily-gift': {
                page: 'daily-gift',
                template: 'daily-gift/index.html',
                style: 'daily-gift/daily-gift.css',
                script: 'daily-gift/daily-gift.js?v=20261112195500',
                title: 'Daily Gift - Kasa Games'
            },
            '/bingo-bonus': {
                page: 'bingo-bonus',
                template: 'bingo-bonus/index.html',
                style: 'bingo-bonus/bingo-bonus.css',
                script: 'bingo-bonus/bingo-bonus.js?v=20261112195500',
                title: 'Bingo Bonus - Kasa Games'
            },
            '/promo-code': {
                page: 'promo-code',
                template: 'promo-code/index.html',
                style: 'promo-code/promo-code.css',
                script: 'promo-code/promo-code.js?v=20261112195500',
                title: 'Promo Code - Kasa Games'
            },
            '/cashback-bonus': {
                page: 'cashback-bonus',
                template: 'cashback-bonus/index.html',
                style: 'cashback-bonus/cashback-bonus.css',
                script: 'cashback-bonus/cashback-bonus.js?v=1',
                title: 'Cashback Bonus - Kasa Games'
            },
            '/quiz': {
                page: 'quiz',
                template: 'quiz/index.html',
                style: null,
                script: 'quiz/quiz.js?v=20261116100000',
                title: 'Quiz Bonus - Kasa Games'
            },
            '/tournament': {
                page: 'tournament',
                template: 'tournament/index.html',
                style: 'tournament/tournament.css',
                script: 'tournament/tournament.js',
                title: 'Tournaments - Kasa Games'
            },
            '/promotions': {
                page: 'promotions',
                template: 'promotions/index.html',
                style: 'promotions/promotions.css',
                script: 'promotions/promotions.js',
                title: 'Promotions - Kasa Games'
            },
            '/how-to-play': {
                page: 'how-to-play',
                template: 'how-to-play/index.html',
                style: 'how-to-play/how-to-play.css',
                script: 'how-to-play/how-to-play.js?v=20261115114800',
                title: 'How to Play - Gobez Games'
            }
        };
    }

    async navigate(route, pushState = true) {
        console.log('📍 Navigating to:', route);
        if (route === this.navigatingRoute) return;

        const routePath = route.split('?')[0].replace(/\/+$/, '') || '/';
        const publicRoutes = ['/', '/home', '/how-to-play', '/promotions', '/leaderboard', '/quiz'];
        if (!publicRoutes.includes(routePath) &&
            typeof window.requireSignIn === 'function' &&
            !window.requireSignIn()) {
            if (window.location.hash.slice(1) === route) {
                window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
            }
            return;
        }
        if (!publicRoutes.includes(routePath) &&
            typeof window.validateSignInSession === 'function' &&
            !(await window.validateSignInSession())) {
            if (window.location.hash.slice(1) === route) {
                window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
            }
            return;
        }

        if (route === '/referral-income') {
            window.location.replace('/user-profile.html?tab=referral&v=20261114223800');
            return;
        }
        
        // Find matching route
        const routeConfig = this.matchRoute(route);
        
        if (!routeConfig) {
            console.error('❌ Route not found:', route);
            this.show404();
            return;
        }

        if (routeConfig.page === 'leaderboard') {
            // Use the standalone document to keep the leaderboard independent of SPA script lifecycle.
            window.location.assign('/leaderboard/');
            return;
        }

        if (routeConfig.redirect) {
            window.location.assign(routeConfig.redirect);
            return;
        }

        this.navigatingRoute = route;
        
        // Update browser history
        if (pushState) {
            window.location.hash = route;
        }
        
        // Update page title
        document.title = routeConfig.title;
        
        // Update active nav link
        this.updateActiveNav(route);
        
        // Trigger page unload event for cleanup
        if (this.currentPage) {
            this.triggerPageUnload(this.currentPage);
        }
        
        // Load page
        await this.loadPage(routeConfig);
        
        // Store current route
        this.currentRoute = route;
        this.currentPage = routeConfig.page;
        this.navigatingRoute = null;
        
        // Trigger page initialization
        this.initializePage(routeConfig);
    }

    updateActiveNav(route) {
        // Remove active class from all nav links - let CSS handle styling
        document.querySelectorAll('.nav-link').forEach(link => {
            link.classList.remove('active');
        });
        
        // Add active class to current route - let CSS handle styling
        const activeLink = document.querySelector(`.nav-link[data-route="${route}"]`);
        if (activeLink) {
            activeLink.classList.add('active');
        }
        
        // Update mobile bottom navigation
        this.updateMobileBottomNav(route);
    }
    
    updateMobileBottomNav(route) {
        // Remove active class from all bottom nav items
        document.querySelectorAll('.bottom-nav-item').forEach(item => {
            item.classList.remove('active');
        });
        
        // Add active class to current route in bottom nav
        const activeBottomNavItem = document.querySelector(`.bottom-nav-item[data-route="${route}"]`);
        if (activeBottomNavItem) {
            activeBottomNavItem.classList.add('active');
        } else {
            // Handle special cases for bottom nav
            if (route === '/' || route === '/home') {
                const homeItem = document.querySelector('.bottom-nav-item[data-route="/"]');
                if (homeItem) homeItem.classList.add('active');
            } else if (route.includes('bingo') || route.includes('plinko') || route.includes('spin') || route.includes('lucky') || route.includes('ptop')) {
                // Games category
                const gamesItem = document.querySelector('.bottom-nav-item[data-route="/ptop-game"]');
                if (gamesItem) gamesItem.classList.add('active');
            } else if (route.includes('virtual') || route.includes('keno')) {
                // Virtuals category
                const virtualsItem = document.querySelector('.bottom-nav-item[data-route="/virtuals"]');
                if (virtualsItem) virtualsItem.classList.add('active');
            }
        }
    }

    triggerPageUnload(page) {
        const event = new CustomEvent('pageUnload', {
            detail: { page }
        });
        window.dispatchEvent(event);
    }

    show404() {
        const container = document.getElementById('app-content');
        if (container) {
            container.innerHTML = `
                <div style="text-align: center; padding: 100px 20px;">
                    <h1 style="font-size: 4rem; color: #FFD700;">404</h1>
                    <h2 style="color: white; margin: 20px 0;">Page Not Found</h2>
                    <p style="color: #b0b0b0; margin-bottom: 30px;">The page you're looking for doesn't exist.</p>
                    <button onclick="router.navigate('/')" style="padding: 15px 30px; background: linear-gradient(135deg, #FFD700, #FFA500); border: none; border-radius: 50px; font-weight: 700; cursor: pointer; color: #0B1020;">
                        Go Home
                    </button>
                </div>
            `;
        }
    }

    matchRoute(route) {
        const [routePath, queryString = ''] = route.split('?', 2);
        const queryParams = Object.fromEntries(new URLSearchParams(queryString));

        // Exact match
        if (this.routes[routePath]) {
            return { ...this.routes[routePath], params: queryParams };
        }
        
        // Dynamic route matching
        for (const [pattern, config] of Object.entries(this.routes)) {
            const regex = new RegExp('^' + pattern.replace(/:\w+/g, '([^/]+)') + '$');
            const match = routePath.match(regex);
            
            if (match) {
                const params = { ...queryParams };
                const paramNames = pattern.match(/:\w+/g) || [];
                paramNames.forEach((name, index) => {
                    params[name.slice(1)] = match[index + 1];
                });
                
                let template = config.template;
                for (const [key, value] of Object.entries(params)) {
                    template = template.replace(`:${key}`, value);
                }
                
                return { ...config, template, params };
            }
        }
        
        return null;
    }

    resolveAppPath(path) {
        return path.startsWith('/') ? path : `/${path}`;
    }

    async loadPage(routeConfig) {
        try {
            // Get content container
            const container = document.getElementById('app-content');
            
            if (!container) {
                console.error('❌ App content container not found');
                return;
            }
            
            document.body.classList.remove(
                'bingo-play-page',
                'speed-bingo-play-page',
                'spinwin-play-page',
                'embedded-game-play-route',
                'embedded-game-route',
                'embedded-game-room-route'
            );
            if (routeConfig.bodyClass) {
                document.body.classList.add(routeConfig.bodyClass);
            }

            // Set data-page attribute on body for page-specific styling
            document.body.setAttribute('data-page', routeConfig.page);
            console.log('📄 Page attribute set to:', routeConfig.page);
            
            // Check cache
            let html;
            if (routeConfig.iframe) {
                html = '';
            } else if (this.cache[routeConfig.template]) {
                console.log('📦 Loading from cache');
                html = this.cache[routeConfig.template];
            } else {
                // Fetch page template
                console.log('🌐 Fetching:', routeConfig.template);
                const templateUrl = new URL(this.resolveAppPath(routeConfig.template), window.location.origin);
                templateUrl.searchParams.set('__spaTemplate', '1');
                const response = await fetch(templateUrl.href);
                
                if (!response.ok) {
                    throw new Error(`Failed to load: ${response.status}`);
                }
                
                html = await response.text();
                this.cache[routeConfig.template] = html;
            }
            
            if (routeConfig.iframe) {
                const frameUrl = new URL(routeConfig.iframe, window.location.origin);
                for (const [key, value] of Object.entries(routeConfig.params || {})) {
                    frameUrl.searchParams.set(key, value);
                }
                const frame = document.createElement('iframe');
                frame.className = 'spa-game-play-frame';
                frame.title = routeConfig.title;
                frame.src = frameUrl.href;
                container.replaceChildren(frame);
            } else {
                container.innerHTML = html;
            }
            
            // Load page CSS
            await this.loadPageStyles(routeConfig);
            
            // Load page JS
            await this.loadPageScripts(routeConfig);
            
            console.log('✅ Page loaded successfully');
            
        } catch (error) {
            console.error('❌ Error loading page:', error);
            const container = document.getElementById('app-content');
            if (container) {
                container.innerHTML = `
                    <div style="text-align: center; padding: 50px; color: white;">
                        <h2>⚠️ Error Loading Page</h2>
                        <p>${error.message}</p>
                        <p style="font-size: 0.9rem; color: #999;">Check console for details</p>
                        <button onclick="location.reload()" style="padding: 10px 20px; margin-top: 20px; cursor: pointer; background: #FFD700; border: none; border-radius: 5px; font-weight: 600;">
                            Reload Page
                        </button>
                    </div>
                `;
            }
        }
    }

    async loadPageStyles(routeConfig) {
        // Remove previous page styles
        document.querySelectorAll('link[data-page-style], style[data-page-style]').forEach(style => style.remove());
        
        // Add new page styles
        // Prefer an explicit `style` path on the route, otherwise derive it
        // from the template name (e.g. speed-bingo/index.html -> speed-bingo/speed-bingo.css)
        const cssPaths = routeConfig.style
            ? (Array.isArray(routeConfig.style) ? routeConfig.style : [routeConfig.style])
            : [routeConfig.template.replace('index.html', `${routeConfig.page}.css`)];

        await Promise.all(cssPaths.map(cssPath => new Promise(resolve => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            const stylesheetUrl = new URL(this.resolveAppPath(cssPath), window.location.origin);
            if (!stylesheetUrl.searchParams.has('v')) {
                stylesheetUrl.searchParams.set('routerVersion', Date.now().toString());
            }
            link.href = stylesheetUrl.href;
            link.setAttribute('data-page-style', 'true');
            link.onload = () => {
                console.log('✅ CSS loaded:', cssPath);
                resolve();
            };
            link.onerror = () => {
                console.warn('⚠️ CSS not found:', cssPath);
                resolve();
            };
            document.head.appendChild(link);
        })));
    }

    async loadPageScripts(routeConfig) {
        if (routeConfig.page === 'leaderboard' &&
            window.leaderboardPageInitialized &&
            typeof window.initializeLeaderboardPage === 'function') {
            window.initializeLeaderboardPage();
            return;
        }

        if (routeConfig.page === 'lucky' && window.luckyPageScriptLoaded) {
            return;
        }

        // Remove previous page scripts
        document.querySelectorAll('script[data-page-script]').forEach(script => script.remove());
        
        // Add new page scripts
        // Prefer explicit `script` path(s) on the route, otherwise derive from
        // the template name (e.g. speed-bingo/select/index.html -> speed-bingo/select/speed-bingo-select.js)
        const derived = routeConfig.template
            ? routeConfig.template.replace('index.html', `${routeConfig.page}.js`)
            : null;
        const paths = routeConfig.script
            ? (Array.isArray(routeConfig.script) ? routeConfig.script : [routeConfig.script])
            : (derived ? [derived] : []);
        
        for (const jsPath of paths) {
            await new Promise((resolve) => {
                const script = document.createElement('script');
                script.src = this.resolveAppPath(jsPath);
                script.setAttribute('data-page-script', 'true');
                script.onload = () => {
                    console.log('✅ JS loaded:', jsPath);
                    if (jsPath.split('?')[0] === 'lucky/lucky.js') {
                        window.luckyPageScriptLoaded = true;
                    }
                    resolve();
                };
                script.onerror = () => {
                    console.warn('⚠️ JS not found:', jsPath);
                    resolve();
                };
                document.body.appendChild(script);
            });
        }
    }

        initializePage(routeConfig) {
            const shellFreeGamePages = [
                'bingo', 'bingo-select',
                'speed-bingo', 'speed-bingo-select',
                'spinwin', 'spinwin-select'
            ];
            document.body.classList.toggle(
                'game-route-without-shell',
                !routeConfig.iframe && shellFreeGamePages.includes(routeConfig.page)
            );
            const gameRoomPages = ['bingo', 'speed-bingo', 'spinwin'];
            document.body.classList.toggle('game-room-list-page', gameRoomPages.includes(routeConfig.page));
            document.body.classList.toggle('bingo-select-theme', routeConfig.page === 'bingo-select');
            document.body.classList.toggle('speed-bingo-select-theme', routeConfig.page === 'speed-bingo-select');
            document.body.classList.toggle('spinwin-select-theme', routeConfig.page === 'spinwin-select');
            document.body.classList.toggle(
                'theme-palette-exempt',
                ['fast-keno', 'red-keno', 'boom-mines'].includes(routeConfig.page)
            );
            document.body.classList.toggle(
                'embedded-game-room-route',
                Boolean(routeConfig.iframe) && ['bingo', 'speed-bingo', 'spinwin'].includes(routeConfig.page)
            );
            if (routeConfig.iframe) {
                document.getElementById('gameQuickHeader')?.remove();
                document.getElementById('gameQuickFooter')?.remove();
            } else {
                this.updateGameQuickHeader(routeConfig.page);
            }

            // Add game-page class for game pages
            const appContent = document.getElementById('app-content');
            const gamePages = ['plinko', 'spin-win', 'spinwin-vr', 'virtual-football', 'sport-prediction'];
            if (appContent) {
                if (gamePages.includes(routeConfig.page)) {
                    appContent.classList.add('game-page');
                } else {
                    appContent.classList.remove('game-page');
                }
                
                // Special styling for virtual-sports page
                if (routeConfig.page === 'virtual-sports') {
                    appContent.style.background = '#1a1a2e';
                    appContent.style.color = 'white';
                    appContent.style.maxWidth = '100%';
                    appContent.style.padding = '0';
                } else if (routeConfig.page === 'sportbet' || routeConfig.page === 'virtual-casino') {
                    // Full width pages: stretch corner to corner, no side padding
                    appContent.style.background = '';
                    appContent.style.color = '';
                    appContent.style.maxWidth = '100%';
                    appContent.style.padding = '0';
                    appContent.style.margin = '0';
                } else {
                    appContent.style.background = '';
                    appContent.style.color = '';
                    appContent.style.maxWidth = '';
                    appContent.style.padding = '';
                    appContent.style.margin = '';
                }
            }

            // Game scripts are injected after DOMContentLoaded, so their legacy
            // DOMContentLoaded initializers do not run on these SPA routes.
            if (routeConfig.page === 'bingo' && typeof window.showBingoRoomsInMain === 'function') {
                window.showBingoRoomsInMain();
            } else if (routeConfig.page === 'speed-bingo' && typeof window.showBingoRoomsInMain === 'function') {
                window.showBingoRoomsInMain();
                if (typeof window.generateSpeedBingoRoomsModalList === 'function') {
                    window.generateSpeedBingoRoomsModalList();
                }
            } else if (routeConfig.page === 'spinwin' && typeof window.showspinwinRoomsInMain === 'function') {
                window.showspinwinRoomsInMain();
            }
        
            // Trigger page-specific initialization
        const event = new CustomEvent('pageLoaded', {
            detail: {
                page: routeConfig.page,
                params: routeConfig.params,
                route: this.currentRoute
            }
        });
        window.dispatchEvent(event);
        if (routeConfig.page === 'leaderboard' &&
            typeof window.initializeLeaderboardPage === 'function') {
            window.initializeLeaderboardPage();
        }
    }

    updateGameQuickHeader(page) {
        const headerId = 'gameQuickHeader';
        const footerId = 'gameQuickFooter';
        const existingHeader = document.getElementById(headerId);
        const existingFooter = document.getElementById(footerId);
        const gamePages = {
            bingo: { label: 'Bingo', path: '/bingo' },
            'bingo-select': { label: 'Bingo', path: '/bingo' },
            'speed-bingo': { label: 'Speed Bingo', path: '/speed-bingo' },
            'speed-bingo-select': { label: 'Speed Bingo', path: '/speed-bingo' },
            spinwin: { label: 'Spin & Win', path: '/spinwin' },
            'spinwin-select': { label: 'Spin & Win', path: '/spinwin' },
        };
        const currentGame = gamePages[page];

        if (!currentGame) {
            if (existingHeader) existingHeader.remove();
            if (existingFooter) existingFooter.remove();
            return;
        }

        const appContent = document.getElementById('app-content');
        if (!appContent) return;

        const header = existingHeader || document.createElement('header');
        header.id = headerId;
        header.className = 'game-quick-header';
        header.innerHTML = `
            <a class="game-quick-brand" href="/" aria-label="Gobez Games home">
                <img src="/media/logo22.png" alt="Gobez Games" data-site-brand-logo>
                <span class="game-quick-brand-name" data-site-brand-name>Gobez Games</span>
            </a>
            <div class="game-quick-header-actions">
                <button class="game-quick-header-button" type="button" data-game-back aria-label="Go back">← Back</button>
                <a class="game-quick-header-button" href="/" aria-label="Home">⌂ Home</a>
                <div class="game-quick-menu">
                    <button class="game-quick-header-button" type="button" data-game-menu aria-expanded="false">Games ▾</button>
                    <div class="game-quick-menu-dropdown" data-game-menu-dropdown hidden>
                        <a href="/bingo">🎱 Bingo</a>
                        <a href="/speed-bingo">⚡ Speed Bingo</a>
                        <a href="/spinwin">🎰 Spin &amp; Win</a>
                    </div>
                </div>
                <div class="game-quick-wallet" aria-label="Wallet balance">
                    <span>WALLET</span>
                    <strong data-game-wallet-balance data-wallet-display>0.00 ETB</strong>
                    <button class="game-quick-wallet-toggle" type="button" data-wallet-visibility aria-label="Show balance" aria-pressed="false" title="Show balance">👁</button>
                    <a href="#" data-action="wallet-profile" aria-label="Open profile and wallet">Deposit +</a>
                </div>
            </div>
        `;

        if (!existingHeader) appContent.prepend(header);
        let footer = existingFooter || document.createElement('nav');
        footer.id = footerId;
        footer.className = 'game-quick-footer';
        footer.setAttribute('aria-label', 'Game navigation');
        footer.innerHTML = `
            <a class="game-quick-footer-brand" href="/" aria-label="Gobez Games home">
                <img src="/media/logo22.png" alt="Gobez Games" data-site-brand-logo>
                <span class="game-quick-brand-name" data-site-brand-name>Gobez Games</span>
            </a>
            <a href="/" aria-label="Home">⌂ <span>Home</span></a>
            <div class="game-quick-menu">
                <button type="button" data-footer-games aria-expanded="false">☷ <span>Games</span></button>
                <div class="game-quick-menu-dropdown" data-footer-games-dropdown hidden>
                    <a href="/bingo">🎱 Bingo</a>
                    <a href="/speed-bingo">⚡ Speed Bingo</a>
                    <a href="/spinwin">🎰 Spin &amp; Win</a>
                </div>
            </div>
            <a href="#" data-action="wallet-profile" aria-label="Wallet">◉ <span>Wallet</span></a>
        `;
        if (!existingFooter) appContent.append(footer);

        const backButton = header.querySelector('[data-game-back]');
        backButton.onclick = () => {
            if (document.referrer && new URL(document.referrer).origin === window.location.origin &&
                window.history.length > 1) {
                window.history.back();
            } else {
                window.location.assign('/');
            }
        };

        const walletToggle = header.querySelector('[data-wallet-visibility]');
        if (walletToggle) {
            walletToggle.onclick = event => {
                event.preventDefault();
                event.stopPropagation();
                window.navBalanceVisible = !window.navBalanceVisible;
                if (window.universalWallet) window.universalWallet.visible = window.navBalanceVisible;
                walletToggle.setAttribute('aria-pressed', String(window.navBalanceVisible));
                walletToggle.setAttribute('aria-label', window.navBalanceVisible ? 'Hide balance' : 'Show balance');
                walletToggle.title = window.navBalanceVisible ? 'Hide balance' : 'Show balance';
                walletToggle.textContent = window.navBalanceVisible ? '🙈' : '👁';
                window.dispatchEvent(new CustomEvent('wallet-visibility-changed', {
                    detail: { visible: window.navBalanceVisible }
                }));
                window.dispatchEvent(new Event('walletUpdated'));
            };
        }

        const menuButton = header.querySelector('[data-game-menu]');
        const menuDropdown = header.querySelector('[data-game-menu-dropdown]');
        menuButton.onclick = event => {
            event.stopPropagation();
            const isExpanded = menuButton.getAttribute('aria-expanded') === 'true';
            menuButton.setAttribute('aria-expanded', String(!isExpanded));
            menuDropdown.hidden = isExpanded;
        };
        const footerMenuButton = footer.querySelector('[data-footer-games]');
        const footerMenuDropdown = footer.querySelector('[data-footer-games-dropdown]');
        footerMenuButton.onclick = event => {
            event.stopPropagation();
            const isExpanded = footerMenuButton.getAttribute('aria-expanded') === 'true';
            footerMenuButton.setAttribute('aria-expanded', String(!isExpanded));
            footerMenuDropdown.hidden = isExpanded;
        };

        const updateBalance = () => {
            const balanceElement = header.querySelector('[data-game-wallet-balance]');
            if (!balanceElement) return;

            let balance = 0;
            if (window.universalWallet && typeof window.universalWallet.getBalance === 'function') {
                balance = window.universalWallet.getBalance();
            } else {
                const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
                balance = Number(currentUser.balance) || 0;
            }
            balanceElement.textContent = window.formatWalletBalance
                ? window.formatWalletBalance(balance, Boolean(window.navBalanceVisible))
                : `${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
        };

        updateBalance();
        if (!header.dataset.walletListenerAttached) {
            window.addEventListener('walletUpdated', updateBalance);
            window.addEventListener('wallet-visibility-changed', updateBalance);
            window.addEventListener('storage', event => {
                if (event.key === 'currentUser' || event.key === 'websiteTheme') updateBalance();
            });
            header.dataset.walletListenerAttached = 'true';
        }
    }

    clearCache() {
        this.cache = {};
        console.log('🗑️ Cache cleared');
    }
}

// Initialize router
let router;
window.navigateGameRoute = function(route) {
    if (window.router && typeof window.router.navigate === 'function') {
        return window.router.navigate(route);
    }
    window.location.assign(`/index.html#${route}`);
};
window.getSPARouteSearchParams = function() {
    const hashRoute = window.location.hash.slice(1);
    const queryIndex = hashRoute.indexOf('?');
    const query = hashRoute
        ? (queryIndex >= 0 ? hashRoute.slice(queryIndex + 1) : '')
        : window.location.search.slice(1);
    return new URLSearchParams(query);
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        router = new SPARouter();
        window.router = router;
        console.log('✅ Router ready (DOMContentLoaded)');
    });
} else {
    router = new SPARouter();
    window.router = router;
    console.log('✅ Router ready (immediate)');
}
