// Who is signed in, and when that changes.
//
// Every game on this site keeps its in-progress session in the browser: a bet slip,
// a board with tiles already turned over, a ticket waiting on the next draw. All of
// that belongs to ONE account. When the account under the page changes, the old
// session has to go with it, or the next person to sit at the machine is looking at
// the previous player's board and the previous player's stake.
//
// Three different things can change who is signed in, and no single one of them is
// enough on its own:
//
//   1. public/js/app.js dispatches `authStateChanged` on login, signup and logout.
//      This is the only one that fires while the page stays on screen, so it is the
//      one that actually needs handling.
//   2. components/site-shell.js `performLogout()` only clears storage and redirects.
//      It dispatches nothing. A game page listening for the event alone never hears
//      about it, and the redirect then takes the page with it. guardUnload() below
//      is what covers this path.
//   3. Signing in as somebody else from another tab, or a second tab touching the
//      wallet, rewrites `currentUser` in localStorage. `storage` fires in every tab
//      except the one that wrote it.
//
// The subtle one is that a `storage` event on `currentUser` does NOT mean the user
// changed. The balance writes in this project — wallet-sync, universal-wallet,
// game-winner-wallet, and every game that caches a balance — all put `currentUser`
// back into storage under the SAME account. Keying off "did currentUser change?" would
// wipe a live board every time a wallet updated. So this keys off the user ID and
// ignores every write that leaves it alone.
//
// It is one module rather than a copy per page because the bug it prevents is
// invisible until it happens, and eight hand-rolled copies of an auth listener is
// eight chances to get the "which user" detail wrong.
(function (global) {
    'use strict';

    if (global.SessionAuth) return;

    // Where a signed-in account is recorded. sessionStorage wins: the shell writes
    // both, and the session copy is the more specific one.
    var USER_KEYS = ['currentUser', 'kasaGamesUser'];
    var BOOT_USER_KEY = 'sa_boot_user_id';

    function readStoredUser() {
        for (var i = 0; i < USER_KEYS.length; i++) {
            var raw = null;
            try { raw = sessionStorage.getItem(USER_KEYS[i]) || localStorage.getItem(USER_KEYS[i]); }
            catch (e) { continue; }  // private mode, or storage disabled
            if (!raw) continue;
            try {
                var user = JSON.parse(raw);
                if (user && user.id != null) return user;
            } catch (e) { /* a half-written value, not a user */ }
        }
        return null;
    }

    // The identity that matters is the account ID, as a string. Comparing IDs rather
    // than objects means a balance refresh — which produces a brand new object with
    // the same id — is correctly recognised as "still the same person".
    function identity() {
        var user = readStoredUser();
        return user && user.id != null ? String(user.id) : '';
    }

    function user() {
        return readStoredUser();
    }

    function isLoggedIn() {
        try {
            return sessionStorage.getItem('isLoggedIn') === 'true' || localStorage.getItem('isLoggedIn') === 'true';
        } catch (e) { return false; }
    }

    var listeners = [];
    var watched = false;
    var currentId = '';

    function notify(leavingId, enteringId) {
        // A listener that throws must not stop the next one from being told, or one
        // broken game page silently disables the reset everywhere else.
        listeners.slice().forEach(function (fn) {
            try { fn(leavingId, enteringId); }
            catch (err) { console.warn('SessionAuth listener failed:', err); }
        });
    }

    // The one place a change is recognised. Both event sources funnel through here so
    // the "same account, new object" rule can only be written once.
    function evaluate() {
        var next = identity();
        if (next === currentId) return;
        var previous = currentId;
        currentId = next;
        console.log('🔐 Signed-in account changed:', previous || '(none)', '->', next || '(none)');
        notify(previous, next);
    }

    function watch() {
        if (watched) return;
        watched = true;
        currentId = identity();

        global.addEventListener('authStateChanged', function () {
            // The event carries a user, but the stored copy is what the rest of the
            // page reads, and the two can disagree for a tick around a logout. Reading
            // storage keeps this consistent with every getUser() on every page.
            evaluate();
        });

        global.addEventListener('storage', function (e) {
            // Filtered by key to avoid waking on unrelated writes, but the decision is
            // still made by identity — see the note on readStoredUser.
            if (!e.key) return;                       // storage.clear() wipes everything
            var relevant = USER_KEYS.indexOf(e.key) !== -1 || e.key === 'isLoggedIn';
            if (!relevant) return;
            evaluate();
        });
    }

    // Remembers the account this page booted under, so a logout that leaves no event
    // can still be recognised after storage has already been emptied.
    function markBootUser() {
        try { sessionStorage.setItem(BOOT_USER_KEY, identity()); } catch (e) { /* private mode */ }
    }

    function bootUserId() {
        try { return sessionStorage.getItem(BOOT_USER_KEY) || ''; } catch (e) { return ''; }
    }

    // The account a sign-out should clear state for. On a normal event the leaving ID
    // is handed to the listener. On the shell's eventless path storage is already
    // empty, so this falls back to whoever booted the page.
    function outgoingUserId(leavingId) {
        return leavingId || bootUserId() || identity();
    }

    // Covers the one logout path that announces nothing: components/site-shell.js
    // clears storage and redirects. By the time the page goes away the account is
    // already gone from storage, so the only way to know whose session to delete is
    // the ID recorded at boot. keepalive is what lets the request outlive the page.
    //
    // Only called by pages that store session state on the server; a page with nothing
    // to clear does not need it.
    function guardUnload(statePath) {
        global.addEventListener('pagehide', function () {
            if (identity()) return;                   // still signed in: nothing ended
            var leaving = bootUserId();
            if (!leaving) return;                     // was never signed in
            try {
                fetch(statePath + '?userId=' + encodeURIComponent(leaving), {
                    method: 'DELETE',
                    keepalive: true
                }).catch(function () { /* the page is going away regardless */ });
            } catch (e) { /* no fetch keepalive support */ }
        });
    }

    global.SessionAuth = {
        identity: identity,
        user: user,
        isLoggedIn: isLoggedIn,
        // onChange(handler) — handler(leavingUserId, enteringUserId), both strings,
        // '' meaning nobody. Fires only when the account itself changes.
        onChange: function (fn) {
            if (typeof fn === 'function') listeners.push(fn);
            watch();
            return fn;
        },
        markBootUser: markBootUser,
        bootUserId: bootUserId,
        outgoingUserId: outgoingUserId,
        guardUnload: guardUnload
    };

})(window);
