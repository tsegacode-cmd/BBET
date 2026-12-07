// Authentication check - runs on every page load
(function() {
    // Check if user is logged in
    function isLoggedIn() {
        return localStorage.getItem('isLoggedIn') === 'true';
    }

    function currentPage() {
        return window.location.pathname;
    }

    function isMaintenanceOn() {
        if (window.maintenanceGate && typeof window.maintenanceGate.isOn === 'function') {
            try { return window.maintenanceGate.isOn(); } catch (e) { return false; }
        }
        return false;
    }

    function doRedirect() {
        if (isMaintenanceOn()) {
            console.log('Website is in maintenance mode - holding this visitor.');
            return;
        }

        const onAuthPage = currentPage().includes('auth.html');
        const loggedIn = isLoggedIn();

        console.log('🔐 Auth check:', { loggedIn, onAuthPage, pathname: currentPage() });

        if (!loggedIn && !onAuthPage) {
            console.log('🔐 User not logged in, redirecting to auth.html');
            window.location.href = 'auth.html';
            return;
        }

        if (loggedIn && onAuthPage) {
            console.log('🔐 User already logged in, redirecting to index.html');
            window.location.href = 'index.html';
            return;
        }

        console.log('🔐 Authentication check passed - staying on page');
    }

    // Run immediately on DOMContentLoaded
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', doRedirect);
    } else {
        doRedirect();
    }
})();
