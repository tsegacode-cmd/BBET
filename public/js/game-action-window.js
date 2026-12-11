(function () {
    'use strict';

    if (typeof window.disposeConfiguredGameActionWindow === 'function') {
        window.disposeConfiguredGameActionWindow();
    }

    var windows = new Map();
    var banner = null;
    var pageLoadedHandler;
    var gamePages = {
        keno: 'fast-keno',
        'boom-mines': 'boom-mines',
        'spinwin-virtual': 'spinwin-vr',
        'virtual-football': 'virtual-football',
        lucky: 'lucky',
        'sport-prediction': 'sport-prediction'
    };

    pageLoadedHandler = function (event) {
        var page = event.detail && event.detail.page;
        windows.forEach(function (state, key) {
            if (state.pageName === page) return;
            if (state.interval) window.clearInterval(state.interval);
            windows.delete(key);
        });
        if (!windows.size && banner && banner.isConnected) banner.remove();
        if (!windows.size) banner = null;
    };
    window.addEventListener('pageLoaded', pageLoadedHandler);

    window.disposeConfiguredGameActionWindow = function () {
        windows.forEach(function (state) {
            if (state.interval) window.clearInterval(state.interval);
        });
        windows.clear();
        window.removeEventListener('pageLoaded', pageLoadedHandler);
        if (banner && banner.isConnected) banner.remove();
        banner = null;
    };

    function currentUserKey() {
        var stores;
        try {
            stores = [sessionStorage, localStorage];
        } catch (error) {
            console.warn('Could not access player storage for the game timer:', error);
            return 'guest';
        }
        for (var storage of stores) {
            for (var key of ['currentUser', 'kasaGamesUser']) {
                try {
                    var user = JSON.parse(storage.getItem(key) || 'null');
                    var id = user && (user.id || user.user_id);
                    if (id != null) return String(id);
                } catch (error) {
                    console.warn('Could not read the player identity for the game timer:', error);
                }
            }
        }
        return 'guest';
    }

    function getBanner() {
        if (banner && banner.isConnected) return banner;
        var page = document.querySelector('.page-content') || document.body;
        banner = document.createElement('div');
        banner.id = 'configured-game-action-window';
        banner.setAttribute('role', 'status');
        banner.setAttribute('aria-live', 'polite');
        banner.style.cssText = [
            'display:block',
            'position:sticky',
            'top:0',
            'z-index:1000',
            'padding:8px 12px',
            'margin:0 0 8px',
            'border:1px solid var(--theme-border, rgba(255,255,255,.2))',
            'border-radius:8px',
            'background:var(--theme-surface, #18212b)',
            'color:var(--theme-text, #fff)',
            'font:600 .85rem/1.35 system-ui, sans-serif',
            'text-align:center'
        ].join(';');
        page.insertBefore(banner, page.firstChild);
        return banner;
    }

    function showStatus(state, message) {
        getBanner().textContent = message;
    }

    function persistWindow(state) {
        try {
            sessionStorage.setItem(state.storageKey, JSON.stringify({
                deadline: state.deadline,
                seconds: state.seconds
            }));
        } catch (error) {
            console.warn('Could not persist the game action timer for this tab:', error);
        }
    }

    function updateCountdown(state) {
        if (!state.started || state.expired) return;
        var secondsLeft = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
        if (!secondsLeft) {
            state.expired = true;
            if (state.interval) window.clearInterval(state.interval);
            state.interval = null;
            showStatus(state, 'timer expired. Finish your current play; new wagers are disabled.');
            return;
        }
        var minutes = Math.floor(secondsLeft / 60);
        var seconds = String(secondsLeft % 60).padStart(2, '0');
        showStatus(state, 'New wagers close in ' + minutes + ':' + seconds + '.');
    }

    window.initializeConfiguredGameActionWindow = function (gameName) {
        var key = String(gameName || '').trim().toLowerCase();
        if (!key) return Promise.reject(new Error('A game name is required for its action timer'));
        if (windows.has(key)) return windows.get(key).loading;

        var state = {
            gameName: key,
            pageName: gamePages[key] || key,
            seconds: 60,
            ready: false,
            started: false,
            expired: false,
            deadline: 0,
            interval: null,
            storageKey: 'configuredGameActionWindow:' + key + ':' + currentUserKey()
        };
        windows.set(key, state);

        state.loading = fetch('/api/game-control/settings/' + encodeURIComponent(key), {
            cache: 'no-store',
            credentials: 'same-origin'
        }).then(function (response) {
            return response.json().then(function (data) {
                if (!response.ok || !data.success || !data.settings) {
                    throw new Error(data.message || 'Timer settings request failed (' + response.status + ')');
                }
                var seconds = Number(data.settings.timer_duration_seconds);
                if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) {
                    throw new Error('The configured ' + key + ' timer is invalid');
                }
                state.seconds = seconds;
                state.ready = true;
                try {
                    var saved = JSON.parse(sessionStorage.getItem(state.storageKey) || 'null');
                    if (saved && Number.isFinite(saved.deadline) && Number.isInteger(saved.seconds)) {
                        state.deadline = saved.deadline;
                        state.seconds = saved.seconds;
                        state.started = true;
                        state.expired = state.deadline <= Date.now();
                    }
                } catch (error) {
                    console.warn('Could not restore the game action timer for this tab:', error);
                }
                if (state.started) {
                    updateCountdown(state);
                    state.interval = window.setInterval(function () {
                        updateCountdown(state);
                    }, 1000);
                }
                return seconds;
            });
        }).catch(function (error) {
            state.error = error;
            showStatus(state, 'could not load timer settings. New wagers are paused.');
            console.error('Could not load ' + key + ' action timer settings:', error);
            return false;
        });

        return state.loading;
    };

    window.canStartConfiguredGameAction = function (gameName) {
        var key = String(gameName || '').trim().toLowerCase();
        var state = windows.get(key);
        if (!state) {
            console.error('The configured action timer was not initialized for ' + key);
            return false;
        }
        if (!state.ready) {
            showStatus(state, state.error
                ? 'could not load timer settings. New wagers are paused.'
                : 'loading timer settings…');
            return false;
        }
        if (!state.started) {
            state.deadline = Date.now() + state.seconds * 1000;
            state.started = true;
            persistWindow(state);
            state.interval = window.setInterval(function () {
                updateCountdown(state);
            }, 1000);
        }
        if (state.deadline <= Date.now()) state.expired = true;
        if (state.expired) {
            if (state.interval) window.clearInterval(state.interval);
            state.interval = null;
            showStatus(state, 'timer expired. Finish your current play; new wagers are disabled.');
            return false;
        }
        updateCountdown(state);
        return true;
    };
})();
