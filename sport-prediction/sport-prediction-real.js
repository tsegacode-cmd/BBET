// Sport Prediction - Real API Integration
// This file patches sport-prediction.js to use real backend data
(function () {
    'use strict';

    var API_BASE = '/api/sport-prediction';
    var socket = null;
    var realMatches = [];
    var isStarted = false;

    function apiFetch(endpoint, options) {
        options = options || {};
        var token = '';
        try {
            token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        } catch (error) {
            console.warn('[SPORT] Could not read player session:', error);
        }
        options.headers = Object.assign({}, options.headers || {});
        if (token) options.headers.Authorization = 'Bearer ' + token;
        return fetch(API_BASE + endpoint, options)
            .then(function (res) {
                return res.text().then(function (text) {
                    var json;
                    try {
                        json = JSON.parse(text);
                    } catch (error) {
                        throw new Error('The server returned an invalid response (' + res.status + ').');
                    }
                    if (!res.ok) {
                        throw new Error(json.message || 'Request failed (' + res.status + ').');
                    }
                    return json;
                });
            });
    }

    function refreshMatches() {
        return loadRealMatches().catch(function (error) {
            console.error('[SPORT] Could not refresh published matches:', error);
            if (window.sportPredictionApp) {
                window.sportPredictionApp.setStatus('Could not load matches: ' + error.message);
            }
        });
    }

    function refreshOpenBetCashout() {
        if (!window.sportPredictionApp) return;
        window.sportPredictionApp.refreshBets();
        window.sportPredictionApp.refreshCashoutPreview();
    }

    function initSocket() {
        if (typeof io === 'undefined') {
            console.warn('Socket.IO not available');
            return;
        }

        socket = io();

        socket.on('connect', function () {
            console.log('⚽ [SPORT] Connected to live updates');
        });

        socket.on('sport_match_published', function (data) {
            console.log('[SPORT] Match published:', data.match.id);
            refreshMatches();
        });

        socket.on('sport_match_unpublished', function (data) {
            console.log('[SPORT] Match unpublished:', data.match.id);
            refreshMatches();
        });

        socket.on('sport_match_started', function (data) {
            console.log('[SPORT] Match started:', data.match.id);
            refreshMatches();
            refreshOpenBetCashout();
        });

        socket.on('sport_match_ended', function (data) {
            console.log('[SPORT] Match ended:', data.match.id);
            refreshMatches();
            refreshOpenBetCashout();
        });

        socket.on('sport_match_updated', function (data) {
            console.log('[SPORT] Match live status changed:', data.match.id);
            refreshMatches();
            refreshOpenBetCashout();
        });

        socket.on('sport_match_settled', function (data) {
            console.log('[SPORT] Match settled:', data.match.id);
            if (window.sportPredictionApp) {
                refreshMatches();
                refreshOpenBetCashout();
            }
        });

        socket.on('sport_live_event', function (data) {
            console.log('📡 [SPORT] Live event:', data.event);
            updateMatchLiveData(data.match_id, data.event);
            if (window.sportPredictionApp) window.sportPredictionApp.refreshCashoutPreview();
        });

        socket.on('sport_bet_placed', function (data) {
            console.log('💰 [SPORT] New bet placed:', data.bet.id);
            if (window.sportPredictionApp) window.sportPredictionApp.refreshBets();
        });

        socket.on('sport_odds_changed', function () {
            refreshMatches();
            if (window.sportPredictionApp) window.sportPredictionApp.refreshCashoutPreview();
        });
    }

    function loadRealMatches() {
        return apiFetch('/matches?limit=100&status=scheduled,live')
            .then(function (json) {
                if (!json.success || !Array.isArray(json.data)) {
                    throw new Error(json.message || 'The match service returned no match list.');
                }
                realMatches = json.data.filter(function (match) {
                    return Number(match.is_published) === 1 &&
                        ['scheduled', 'published', 'live'].indexOf(match.status) >= 0;
                });
                console.log('[SPORT] Loaded', realMatches.length, 'published matches');
                if (window.sportPredictionApp) {
                    window.sportPredictionApp.setPublishedMatches(realMatches.map(convertRealMatchToInternal));
                    window.sportPredictionApp.setStatus(realMatches.length ?
                        'Published matches — ' + realMatches.length + ' fixtures' : 'No published matches');
                }
                return realMatches;
            });
    }

    function convertRealMatchToInternal(match) {
        var homeCode = match.home_team_code || 'HOME';
        var awayCode = match.away_team_code || 'AWAY';
        var homeName = match.home_team_name || 'Home';
        var awayName = match.away_team_name || 'Away';

        return {
            id: match.id,
            externalId: match.external_id,
            sport: match.sport || 'football',
            leagueCode: match.league_code,
            leagueName: match.league_name,
            home: {
                code: homeCode,
                name: homeName,
                logoUrl: match.home_team_logo_url || '',
                rating: match.home_team_rating || 70,
                colors: ['#334155', '#94a3b8', 'solid']
            },
            away: {
                code: awayCode,
                name: awayName,
                logoUrl: match.away_team_logo_url || '',
                rating: match.away_team_rating || 70,
                colors: ['#334155', '#94a3b8', 'solid']
            },
            kickoff: match.kickoff,
            phase: match.phase || 'pre',
            status: match.status || 'scheduled',
            liveBettingEnabled: Number(match.live_betting_enabled) === 1,
            marketSuspended: Number(match.market_suspended) === 1,
            liveMinute: match.live_minute,
            homeScore: match.home_score || 0,
            awayScore: match.away_score || 0,
            winner: match.winner,
            isPublished: Number(match.is_published) === 1,
            publishedAt: match.published_at,
            settledAt: match.settled_at,
            odds: (match.odds || []).map(function (odd) {
                return {
                    market_key: odd.market_key,
                    pick_key: odd.pick_key,
                    pick_label: odd.pick_label,
                    odds_value: odd.odds_value,
                    is_active: odd.is_active,
                    previous_odds_value: odd.previous_odds_value,
                    updated_at: odd.updated_at,
                    is_auto_adjusted: odd.is_auto_adjusted
                };
            }),
            stats: {}
        };
    }

    function updateMatchLiveData(matchId, event) {
        var match = realMatches.find(function (m) { return m.id === matchId; });
        if (!match) return;

        if (event.event_type === 'goal') {
            if (event.team === 'home') match.home_score = (match.home_score || 0) + 1;
            else if (event.team === 'away') match.away_score = (match.away_score || 0) + 1;
            match.status = 'live';
        }

        if (!match.live_events) match.live_events = [];
        match.live_events = match.live_events || [];
        match.live_events.push(event);
    }

    function start() {
        if (isStarted || (document.body.getAttribute('data-page') !== 'sport-prediction' &&
            !document.getElementById('page-sport-prediction'))) return;
        if (!window.sportPredictionApp) return;
        isStarted = true;
        initSocket();
        refreshMatches();
    }

    window.addEventListener('pageLoaded', function (event) {
        if (event.detail && event.detail.page === 'sport-prediction') start();
    });
    if (document.body.getAttribute('data-page') === 'sport-prediction') start();

    // Expose for debugging
    window.sportPredictionReal = {
        loadRealMatches: loadRealMatches,
        convertRealMatchToInternal: convertRealMatchToInternal,
        getRealMatches: function () { return realMatches; },
        refreshMatches: refreshMatches
    };

    console.log('[SPORT] Published-match integration loaded');
})();