(function () {
    'use strict';

    const authCheckingStyle = document.createElement('style');
    authCheckingStyle.id = 'game-auth-checking-style';
    authCheckingStyle.textContent = 'html.game-auth-checking body { visibility: hidden !important; }';
    document.head.appendChild(authCheckingStyle);

    const storageKeys = [
        'isLoggedIn', 'currentUser', 'kasaGamesUser', 'appSessionToken',
        'fundCachedCredentials'
    ];

    function getToken() {
        try {
            return sessionStorage.getItem('appSessionToken') ||
                localStorage.getItem('appSessionToken') || '';
        } catch (error) {
            return '';
        }
    }

    function isLoggedIn() {
        try {
            return (sessionStorage.getItem('isLoggedIn') === 'true' ||
                localStorage.getItem('isLoggedIn') === 'true') && Boolean(getToken());
        } catch (error) {
            return false;
        }
    }

    function clearExpiredSession() {
        storageKeys.forEach(key => {
            try {
                sessionStorage.removeItem(key);
                localStorage.removeItem(key);
            } catch (error) {
                console.warn(`Could not clear expired login state "${key}".`, error);
            }
        });
    }

    function signInForCurrentGame() {
        clearExpiredSession();
        const returnUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const loginUrl = `/auth.html?mode=login&return=${encodeURIComponent(returnUrl)}`;
        window.location.replace(loginUrl);
    }

    async function verifyGameSession() {
        const token = getToken();
        if (!isLoggedIn() || !token) {
            signInForCurrentGame();
            return false;
        }

        try {
            const response = await fetch('/api/activity/ping', {
                method: 'POST',
                credentials: 'include',
                cache: 'no-store',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ game: document.title || 'Player game room' })
            });
            if (response.status === 401 || response.status === 403) {
                signInForCurrentGame();
                return false;
            }
            if (!response.ok) return true;
            const result = await response.json().catch(() => null);
            if (result && result.success === false) {
                signInForCurrentGame();
                return false;
            }
            return true;
        } catch (error) {
            console.warn('Could not verify the player game session:', error);
            return true;
        }
    }

    document.documentElement.classList.add('game-auth-checking');
    window.requireValidGameSession = verifyGameSession;

    verifyGameSession().then(valid => {
        if (valid) document.documentElement.classList.remove('game-auth-checking');
    });

    window.addEventListener('storage', event => {
        if (event.key === 'isLoggedIn' || event.key === 'appSessionToken' ||
            event.key === 'currentUser' || event.key === 'kasaGamesUser') {
            if (!isLoggedIn()) signInForCurrentGame();
        }
    });

    window.addEventListener('authStateChanged', event => {
        if (event.detail && event.detail.isLoggedIn === false) signInForCurrentGame();
    });

    window.setInterval(() => {
        if (!isLoggedIn()) signInForCurrentGame();
    }, 60000);
})();
