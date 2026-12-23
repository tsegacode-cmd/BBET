(function() {
    const embedded = new URLSearchParams(window.location.search).get('embedded') === '1';
    window.spaEmbeddedGame = embedded;

    window.navigateGameRoute = function(route) {
        if (embedded && window.parent !== window) {
            window.parent.location.hash = route;
            return;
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

    document.addEventListener('click', event => {
        const link = event.target.closest && event.target.closest('a[href]');
        if (!link) return;

        const destination = new URL(link.href, window.location.href);
        if (destination.origin !== window.location.origin) return;

        if ((destination.pathname === '/index.html' || destination.pathname === '/') && !destination.hash) {
            event.preventDefault();
            window.navigateGameRoute('/');
            return;
        }

        if (destination.hash.startsWith('#/')) {
            event.preventDefault();
            window.navigateGameRoute(`${destination.hash.slice(1)}${destination.search}`);
            return;
        }

        if (/^\/(?:bingo|speed-bingo|spinwin|spin-win)(?:\/(?:select|play)(?:\/index\.html)?|\/index\.html)?\/?$/i.test(destination.pathname)) {
            event.preventDefault();
            const route = destination.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '') || '/';
            window.navigateGameRoute(`${route}${destination.search}`);
        }
    });
})();
