(function () {
    'use strict';

    var webApp = window.Telegram && window.Telegram.WebApp;
    var initData = webApp && webApp.initData;
    if (!initData) return;

    if (typeof webApp.ready === 'function') webApp.ready();
    if (typeof webApp.expand === 'function') webApp.expand();

    var startParam = webApp.initDataUnsafe && webApp.initDataUnsafe.start_param;
    if (!startParam) startParam = new URLSearchParams(initData).get('start_param') || '';
    if (/^qr_/i.test(startParam)) {
        window.location.replace('/auth.html');
        return;
    }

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

    fetch('/api/auth/telegram/miniapp', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ initData: initData })
    }).then(function (response) {
        return response.json().then(function (data) {
            return { response: response, data: data };
        });
    }).then(function (result) {
        if (result.response.ok && result.data.success) {
            saveSession(result.data);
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
})();
