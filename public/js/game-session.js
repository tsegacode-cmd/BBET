// Game-session persistence: save, restore, clear.
//
// Each game page calls GameSession.boot({...}) once at the end of its init. The
// module then:
//   - GETs /api/game-state?game=<name>&userId=<id> on load
//   - Applies the snapshot via applyState(data) if one exists, otherwise keeps
//     whatever the page just built as the fresh session
//   - Throttles POST /api/game-state writes to at most once per 1.5 seconds
//   - Clears the stored session on account change (login / logout / account switch)
//   - Beacons a DELETE on unload if the shell's eventless logout path ran
//
// It is one module because the boot/save/restore/clear shape is identical on every
// page, and eight hand-rolled copies of it is eight places to get the "which user
// just left" detail wrong.
(function (global) {
    'use strict';

    if (global.GameSession) return;

    var STORE_KEY = 'gs_last_user';
    var SAVE_EVERY = 1500;
    var instances = {};  // keyed by game name — guard against double-boot

    function getUserId() {
        try {
            var raw = sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || sessionStorage.getItem('kasaGamesUser') || localStorage.getItem('kasaGamesUser');
            if (!raw) return '';
            var u = JSON.parse(raw);
            return u && u.id != null ? String(u.id) : '';
        } catch (e) { return ''; }
    }

    function buildInstance(opts) {
        var game = String(opts.game || '').trim();
        if (!game) throw new Error('GameSession.boot needs a game name');
        if (instances[game]) return instances[game];

        var bootSeq = 0;
        var bootId = 0;
        var holdSaves = false;
        var lastSavedAt = 0;
        var lastBody = '';
        var saveInFlight = false;
        var saveQueued = false;
        var savePending = null;
        var sessionCleared = false;
        var currentUserId = getUserId();
        var timer = null;

        function baseUrl() {
            var base = opts.apiBase || '/api/game-state';
            return base + '?game=' + encodeURIComponent(game) + '&userId=';
        }

        function postUrl() {
            return opts.apiBase || '/api/game-state';
        }

        function body() {
            var st = opts.getState();
            var payload = {
                game: game,
                userId: currentUserId,
                state: st
            };
            return JSON.stringify(payload);
        }

        function writeLocalMirror(data) {
            try { localStorage.setItem('gs_' + game, JSON.stringify(data)); } catch (e) { /* private mode */ }
        }

        function readLocalMirror() {
            try {
                var raw = localStorage.getItem('gs_' + game);
                if (!raw) return null;
                var data = JSON.parse(raw);
                return data && data.state && data.userId ? data : null;
            } catch (e) { return null; }
        }

        function saveLocal(state) {
            writeLocalMirror({ userId: currentUserId, game: game, state: state, savedAt: Date.now() });
        }

        function fetchState() {
            if (!currentUserId) return Promise.resolve(null);
            return fetch(baseUrl() + encodeURIComponent(currentUserId))
                .then(function (r) {
                    if (!r.ok) throw new Error('state load ' + r.status);
                    return r.json();
                })
                .then(function (res) {
                    if (!res || !res.success) return null;
                    var data = res.state;
                    if (!data) {
                        // Server has no saved state for this user — check local mirror
                        var mirror = readLocalMirror();
                        if (mirror && mirror.userId === currentUserId) {
                            console.log(game + ' server empty — resuming from local mirror');
                            return mirror;
                        }
                        return null;
                    }
                    var mirror = readLocalMirror();
                    // Prefer the server copy, but fall back to the local mirror when
                    // the server has nothing (first boot, offline, etc.)
                    if (mirror && mirror.userId === currentUserId) {
                        return data.savedAt && data.savedAt >= (mirror.savedAt || 0) ? data : mirror;
                    }
                    return data;
                })
                .catch(function (err) {
                    console.warn(game + ' state not read from server:', err.message);
                    return readLocalMirror();
                });
        }

        function postState() {
            if (holdSaves || sessionCleared || !currentUserId) return;
            var now = Date.now();
            if (now - lastSavedAt < SAVE_EVERY) return;

            var payload = body();
            if (payload === lastBody) return;
            lastSavedAt = now;
            lastBody = payload;

            saveLocal(payload);  // local mirror immediately

            if (saveInFlight) { saveQueued = true; return; }
            saveInFlight = true;

            var req = fetch(postUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload
            });
            savePending = req;

            req.then(function (r) {
                if (!r.ok) throw new Error('state save ' + r.status);
                return r.json().catch(function () { return {}; });
            }).then(function (res) {
                saveInFlight = false;
                if (sessionCleared) return;
                lastBody = '';
                if (res && res.savedAt) {
                    saveLocal({ userId: currentUserId, game: game, state: opts.getState(), savedAt: res.savedAt });
                }
                if (saveQueued) { saveQueued = false; postState(); }
            }).catch(function (err) {
                saveInFlight = false;
                console.warn(game + ' state not saved:', err.message);
                lastBody = '';
                if (saveQueued && !sessionCleared) { saveQueued = false; postState(); }
            });
        }

        function clearServer() {
            if (!currentUserId) return;
            var pending = savePending;
            savePending = null;
            Promise.resolve(pending).catch(function () { }).then(function () {
                return fetch(baseUrl() + encodeURIComponent(currentUserId), { method: 'DELETE' });
            }).catch(function (err) {
                console.warn(game + ' state not cleared:', err.message);
            });
        }

        function clearLocal() {
            if (opts.resetLocal) opts.resetLocal();
            try { localStorage.removeItem('gs_' + game); } catch (e) { }
            lastSavedAt = 0;
            lastBody = '';
            saveInFlight = false;
            saveQueued = false;
            savePending = null;
            if (timer) { clearInterval(timer); timer = null; }
        }

        function resetSession(leavingId) {
            var me = currentUserId || leavingId || getUserId();
            if (me) clearServer();
            clearLocal();
            sessionCleared = true;
            currentUserId = getUserId();
            bootFresh();
        }

        function bootFresh() {
            sessionCleared = false;
            if (opts.newRound) opts.newRound();
            startSaving();
            markBootUser();
            if (opts.onReady) opts.onReady();
        }

        function markBootUser() {
            try { sessionStorage.setItem(STORE_KEY, currentUserId || getUserId()); } catch (e) { }
        }

        function startSaving() {
            if (timer) clearInterval(timer);
            timer = setInterval(function () {
                postState();
            }, SAVE_EVERY);
        }

        function boot() {
            clearLocal();
            holdSaves = true;
            var me = getUserId();

            if (opts.newRound) opts.newRound();

            var id = ++bootSeq;
            markBootUser();

            fetchState().then(function (resumed) {
                holdSaves = false;
                if (id !== bootSeq) return;

                if (resumed && resumed.userId && me && resumed.userId !== me) {
                    // Someone else's state came back for this account.
                    clearServer();
                    clearLocal();
                    resumed = null;
                }

                if (!resumed) {
                    // Fresh session — keep whatever newRound() built.
                    postState(true);
                    if (opts.onReady) opts.onReady();
                    return;
                }

                // Restore the saved session.
                clearLocal();
                sessionCleared = false;
                if (opts.applyState) opts.applyState(resumed.state || resumed);
                postState(true);
                if (opts.onReady) opts.onReady();
            });

            SessionAuth && SessionAuth.onChange && SessionAuth.onChange(function (leaving, entering) {
                if (leaving === entering) return;
                bootSeq++;
                resetSession(leaving);
            });
        }

        instances[game] = {
            boot: boot,
            postState: postState,
            resetSession: resetSession,
            clearLocal: clearLocal
        };

        return instances[game];
    }

    global.GameSession = {
        boot: function (opts) {
            return buildInstance(opts || {}).boot();
        },
        // post a save immediately (for events like bet placement)
        save: function (opts) {
            var inst = instances[opts && opts.game];
            return inst ? inst.postState() : null;
        },
        clearLocal: function (opts) {
            var inst = instances[opts && opts.game];
            return inst ? inst.clearLocal() : null;
        }
    };

})(window);
