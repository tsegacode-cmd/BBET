(function () {
    'use strict';

    const timerCache = new Map();
    const timerUpdateVersions = new Map();

    window.getConfiguredGameTimerSeconds = function (gameName, fallbackSeconds) {
        const key = String(gameName || '').trim().toLowerCase();
        const fallback = Number.isInteger(fallbackSeconds) && fallbackSeconds >= 5
            ? fallbackSeconds
            : 60;
        if (!key) return Promise.resolve(fallback);
        if (timerCache.has(key)) return Promise.resolve(timerCache.get(key));

        const requestVersion = timerUpdateVersions.get(key) || 0;
        return fetch(`/api/game-control/settings/${encodeURIComponent(key)}`, {
            cache: 'no-store',
            credentials: 'same-origin'
        })
            .then(async response => {
                const data = await response.json();
                if (!response.ok || !data.success || !data.settings) {
                    throw new Error(data.message || `Game timer request failed (${response.status})`);
                }
                const seconds = Number(data.settings.timer_duration_seconds);
                if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) {
                    throw new Error(`The configured ${key} timer is invalid`);
                }
                if ((timerUpdateVersions.get(key) || 0) > requestVersion) {
                    return timerCache.get(key);
                }
                timerCache.set(key, seconds);
                return seconds;
            })
            .catch(error => {
                console.error(`Could not load the ${key} game timer; using its built-in default:`, error);
                return fallback;
            });
    };

    window.applyConfiguredGameTimerToWaitingRooms = function (storageKey, seconds) {
        const serialized = localStorage.getItem(storageKey);
        if (!serialized) return;
        try {
            const rooms = JSON.parse(serialized);
            let changed = false;
            Object.values(rooms).forEach(room => {
                if (!room || room.timerStartTime || room.timerEndTime ||
                    room.status !== 'WAITING' || (room.bookedCards || []).length > 0) return;
                room.timer = seconds;
                changed = true;
            });
            if (changed) localStorage.setItem(storageKey, JSON.stringify(rooms));
        } catch (error) {
            console.error(`Could not apply the configured timer to ${storageKey}:`, error);
        }
    };

    window.addEventListener('gameTimerSettingUpdated', event => {
        const detail = event.detail || {};
        const gameName = String(detail.gameName || '').trim().toLowerCase();
        const seconds = Number(detail.duration);
        if (!gameName || !Number.isInteger(seconds) || seconds < 5 || seconds > 3600) return;

        timerUpdateVersions.set(gameName, Date.now());
        timerCache.set(gameName, seconds);
        window.dispatchEvent(new CustomEvent('configuredGameTimerChanged', {
            detail: { gameName, seconds }
        }));
    });
})();
