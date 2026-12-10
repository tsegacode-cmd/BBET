const loginForm = document.getElementById('login-form');
const errorBox = document.getElementById('login-error');
const submitButton = document.getElementById('submit-button');
const buttonLabel = submitButton.querySelector('.button-label');
const buttonSpinner = submitButton.querySelector('.button-spinner');
const adminPortal = window.location.pathname.startsWith('/admin/');

function getDashboardPath() {
    return adminPortal
        ? '/admin/dashboard.html'
        : '/agent/dashboard/';
}

function setLoading(loading) {
    submitButton.disabled = loading;
    buttonLabel.textContent = loading ? 'Signing in…' : 'Sign in';
    buttonSpinner.hidden = !loading;
}

async function checkSession() {
    const response = await fetch(
        `/api/agent-portal/session${adminPortal ? '?portal=admin' : ''}`,
        { credentials: 'same-origin' }
    );
    if (response.ok) window.location.replace(getDashboardPath());
    else if (adminPortal && response.status === 403) {
        const result = await response.json();
        errorBox.textContent = result.message || 'This portal is for Agent-role accounts only.';
        errorBox.hidden = false;
    }
}

document.getElementById('toggle-password').addEventListener('click', event => {
    const password = document.getElementById('password');
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    event.currentTarget.textContent = visible ? 'Hide' : 'Show';
    event.currentTarget.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
});

loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    errorBox.hidden = true;
    setLoading(true);

    try {
        const response = await fetch('/api/agent-portal/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
                username: document.getElementById('username').value,
                password: document.getElementById('password').value,
                ...(adminPortal ? { portal: 'admin' } : {})
            })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || 'Unable to sign in');
        }
        window.location.replace(getDashboardPath());
    } catch (error) {
        errorBox.textContent = error.message || 'Could not connect to the agent login service.';
        errorBox.hidden = false;
        setLoading(false);
    }
});

checkSession().catch(error => {
    console.error('Could not check the agent portal session:', error);
});
