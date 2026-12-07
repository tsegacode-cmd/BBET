(function () {
    'use strict';

    const status = document.getElementById('providerLaunchStatus');
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code') || '';
    window.history.replaceState(null, '', '/provider/launch');

    if (!/^[a-f0-9]{64}$/i.test(code)) {
        status.textContent = 'This launch link is invalid. Ask your platform to create a new one.';
        return;
    }

    fetch('/api/provider/v1/launches/exchange', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ code })
    }).then(async response => {
        const result = await response.json();
        if (!response.ok || !result.success || !result.session || !result.route) {
            throw new Error(result.message || 'Could not verify this launch link.');
        }
        sessionStorage.setItem('appSessionToken', result.session);
        localStorage.setItem('appSessionToken', result.session);
        window.location.replace(`/index.html#${result.route}`);
    }).catch(error => {
        console.error('Provider hosted launch failed:', error);
        status.textContent = error.message || 'Could not open this game. Ask your platform to create a new launch link.';
    });
})();
