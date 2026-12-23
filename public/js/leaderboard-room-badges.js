(function() {
    let qualificationStakes = new Set();
    let allowedGameTypes = null;
    let leaderboardEnabled = true;
    let settingsRequestInProgress = false;

    function normalizeGameType(gameType) {
        return String(gameType || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    }

    function readQualificationSettings(settings) {
        if (!settings || !Array.isArray(settings.stakes)) return null;
        const stakes = new Set(settings.stakes
            .filter(stake => stake.enabled === true || Number(stake.enabled) === 1)
            .map(stake => Number(stake.stake_amount))
            .filter(stake => Number.isInteger(stake) && stake > 0));
        const games = Array.isArray(settings.games)
            ? new Set(settings.games
                .filter(game => game.enabled === true || Number(game.enabled) === 1)
                .map(game => normalizeGameType(game.game_type))
                .filter(Boolean))
            : null;
        const enabled = settings.leaderboard_enabled == null ||
            settings.leaderboard_enabled === true ||
            Number(settings.leaderboard_enabled) === 1;
        return { stakes, games, enabled };
    }

    function loadCachedQualificationStakes() {
        try {
            const cached = JSON.parse(localStorage.getItem('leaderboardSettings') || 'null');
            const settings = readQualificationSettings(cached);
            if (settings) {
                qualificationStakes = settings.stakes;
                allowedGameTypes = settings.games;
                leaderboardEnabled = settings.enabled;
            }
        } catch (error) {
            console.warn('Could not read cached leaderboard qualification stakes:', error);
        }
    }

    function applyRoomBadges() {
        document.querySelectorAll('.bingo-room-item-compact[data-stake]').forEach(row => {
            const stake = Number(row.dataset.stake);
            const gameType = normalizeGameType(row.dataset.gameType);
            const gameIsAllowed = !gameType || !allowedGameTypes || allowedGameTypes.has(gameType);
            const isQualified = leaderboardEnabled && qualificationStakes.has(stake) && gameIsAllowed;
            let badge = Array.from(row.children).find(child =>
                child.classList.contains('room-bonus-badge'));

            row.classList.toggle('has-leaderboard-bonus', isQualified);
            if (isQualified && !badge) {
                badge = document.createElement('span');
                badge.className = 'room-bonus-badge';
                badge.textContent = 'BONUS';
                badge.setAttribute('aria-label', 'Leaderboard bonus eligible stake');
                badge.title = 'Leaderboard bonus eligible stake';
                row.prepend(badge);
            } else if (!isQualified && badge) {
                badge.remove();
            }
        });
    }

    async function loadQualificationStakes() {
        if (settingsRequestInProgress) return;
        settingsRequestInProgress = true;
        try {
            const response = await fetch('/api/leaderboard/settings', { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.error || 'Unable to load leaderboard qualification stakes.');
            }
            const settings = readQualificationSettings(result.data);
            if (!settings) throw new Error('Leaderboard settings did not include stake settings.');
            qualificationStakes = settings.stakes;
            allowedGameTypes = settings.games;
            leaderboardEnabled = settings.enabled;
            applyRoomBadges();
        } catch (error) {
            console.error('Could not load leaderboard qualification stakes for room badges:', error);
        } finally {
            settingsRequestInProgress = false;
        }
    }

    const observer = new MutationObserver(applyRoomBadges);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.refreshLeaderboardRoomBadges = applyRoomBadges;
    window.addEventListener('storage', event => {
        if (event.key === 'leaderboardSettings') loadQualificationStakes();
    });
    window.addEventListener('leaderboardSettingsChanged', loadQualificationStakes);
    loadCachedQualificationStakes();
    applyRoomBadges();
    loadQualificationStakes();
    window.setInterval(loadQualificationStakes, 60 * 1000);
})();
