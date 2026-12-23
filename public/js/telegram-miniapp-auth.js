(function () {
    'use strict';

    function saveSession(data) {
        var user = data.user;
        var currentUser = {
            id: user.id,
            username: user.username,
            fullname: user.fullname,
            phone: user.phone || '',
            email: user.email || '',
            balance: Number(user.balance) || 0,
            wallet: Number(user.balance) || 0,
            bonus_balance: Number(user.bonus_balance) || 0,
            mustChangePassword: user.mustChangePassword === true,
            isGuest: false
        };
        var serializedUser = JSON.stringify(currentUser);
        sessionStorage.setItem('isLoggedIn', 'true');
        sessionStorage.setItem('currentUser', serializedUser);
        sessionStorage.setItem('appSessionToken', data.session);
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('currentUser', serializedUser);
        localStorage.setItem('appSessionToken', data.session);
        if (window.authSystem) {
            window.authSystem.currentUser = currentUser;
            if (typeof window.authSystem.updateUIForLoggedInUser === 'function') {
                window.authSystem.updateUIForLoggedInUser();
            }
        }
        window.dispatchEvent(new CustomEvent('authStateChanged', {
            detail: { isLoggedIn: true, user: currentUser }
        }));
    }

    function isTelegramMiniAppContext() {
        var webApp = window.Telegram && window.Telegram.WebApp;
        var search = new URLSearchParams(window.location.search);
        var hasLaunchParams = ['tgWebAppData', 'tgWebAppVersion', 'tgWebAppPlatform', 'tgWebAppStartParam']
            .some(function (key) { return search.has(key); });
        return hasLaunchParams ||
            /Telegram/i.test(navigator.userAgent || '') ||
            Boolean(webApp && webApp.platform && webApp.platform !== 'unknown');
    }

    function waitForTelegramMiniAppInitData(timeoutMs) {
        return new Promise(function (resolve) {
            var startedAt = Date.now();
            var readyCalled = false;
            function check() {
                var webApp = window.Telegram && window.Telegram.WebApp;
                if (webApp && !readyCalled) {
                    readyCalled = true;
                    try {
                        if (typeof webApp.ready === 'function') webApp.ready();
                        if (typeof webApp.expand === 'function') webApp.expand();
                    } catch (error) {
                        console.warn('[TELEGRAM MINI APP] Could not initialize the WebApp bridge:', error);
                    }
                }
                if (webApp && typeof webApp.initData === 'string' && webApp.initData) {
                    resolve({ webApp: webApp, initData: webApp.initData });
                    return;
                }
                if (Date.now() - startedAt >= timeoutMs) {
                    resolve(null);
                    return;
                }
                window.setTimeout(check, 100);
            }
            check();
        });
    }

    function ensureTelegramHomeRoute() {
        var path = window.location.pathname.replace(/\/+$/, '') || '/';
        var route = window.location.hash.slice(1).split('?')[0];
        var onHomePage = (path === '/' || /^\/index\.html$/i.test(path)) &&
            (!route || route === '/' || route === '/home');
        if (!onHomePage) window.location.replace('/');
    }

    waitForTelegramMiniAppInitData(1800).then(function (launch) {
        if (!launch) {
            if (isTelegramMiniAppContext()) window.location.replace('/auth.html');
            return;
        }

        var webApp = launch.webApp;
        var startParam = webApp.initDataUnsafe && webApp.initDataUnsafe.start_param;
        if (!startParam) startParam = new URLSearchParams(launch.initData).get('start_param') || '';
        if (/^qr_/i.test(startParam)) {
            window.location.replace('/auth.html');
            return;
        }

        fetch('/api/auth/telegram/miniapp', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ initData: launch.initData })
        }).then(function (response) {
            return response.json().then(function (data) {
                return { response: response, data: data };
            });
        }).then(function (result) {
            if (result.response.ok && result.data.success) {
                saveSession(result.data);
                ensureTelegramHomeRoute();
                return;
            }
            if (result.response.status === 428 && result.data.code === 'CONTACT_REQUIRED') {
                window.location.replace('/auth.html');
                return;
            }
            if (result.response.status === 503) return;
            throw new Error(result.data.message || 'Telegram sign-in failed.');
        }).catch(function (error) {
            console.error('[TELEGRAM MINI APP] Automatic sign-in failed:', error);
            window.location.replace('/auth.html');
        });
    });
})();
