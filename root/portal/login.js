// Root Portal Login JavaScript

console.log('🔐 Root Portal loaded');

// Toggle password visibility
function togglePassword() {
    const passwordInput = document.getElementById('password');
    const toggleIcon = document.getElementById('toggleIcon');
    
    if (passwordInput.type === 'password') {
        passwordInput.type = 'text';
        toggleIcon.textContent = '👁️‍🗨️';
    } else {
        passwordInput.type = 'password';
        toggleIcon.textContent = '👁️';
    }
}

// Show error message
let errorHideTimer = null;
function showError(message) {
    const errorAlert = document.getElementById('errorAlert');
    const errorMessage = document.getElementById('errorMessage');

    errorMessage.textContent = message;
    errorAlert.style.display = 'flex';

    // Hide after 5 seconds, but a second failure restarts the clock rather than
    // being cut short by the first one's timer.
    if (errorHideTimer) clearTimeout(errorHideTimer);
    errorHideTimer = setTimeout(() => {
        errorAlert.style.display = 'none';
    }, 5000);
}

// Hide error message
function hideError() {
    const errorAlert = document.getElementById('errorAlert');
    errorAlert.style.display = 'none';
}

// Handle login
async function handleLogin(e) {
    e.preventDefault();
    
    console.log('🔐 LOGIN BUTTON CLICKED');
    
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;
    const rememberMe = document.getElementById('rememberMe').checked;
    const portal = document.getElementById('loginForm').dataset.portal === 'staff' ? 'staff' : 'root';
    const sessionKey = portal === 'staff' ? 'staffSession' : 'rootSession';
    
    // Hide any existing errors
    hideError();
    
    // Show loading state
    const loginBtn = document.getElementById('loginBtn');
    const btnText = loginBtn.querySelector('.btn-text');
    const btnLoader = loginBtn.querySelector('.btn-loader');
    
    loginBtn.classList.add('loading');
    btnText.style.display = 'none';
    btnLoader.style.display = 'flex';
    
    const login = async function () {
        const response = await fetch('/api/admin/root-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ username, password, portal })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || 'Unable to sign in');
        }

        const session = {
            username: result.user.username,
            role: result.user.role,
            loginTime: result.loginTime
        };
        localStorage.removeItem(sessionKey);
        sessionStorage.removeItem(sessionKey);
        if (rememberMe) {
            localStorage.setItem(sessionKey, JSON.stringify(session));
        } else {
            sessionStorage.setItem(sessionKey, JSON.stringify(session));
        }

        const dashboardUrl = portal === 'staff'
            ? '/staff/dashboard/index.html'
            : '/root/portal/dashboard/index.html';
        showNotification('Welcome back, ' + session.username + '. Opening the dashboard…', 'success');
        btnText.textContent = 'SUCCESS ✓';
        btnText.style.display = 'block';
        btnLoader.style.display = 'none';
        loginBtn.style.background = 'linear-gradient(135deg, #00ff88, #00cc66)';
        setTimeout(() => {
            window.location.href = dashboardUrl;
        }, 1000);
    };
    
    login().catch(error => {
        console.error('Root admin login failed:', error);
        loginBtn.classList.remove('loading');
        btnText.style.display = 'block';
        btnLoader.style.display = 'none';
        showError(error.message || 'Unable to connect to the login service');
        loginBtn.style.animation = 'shake 0.5s';
        setTimeout(() => {
            loginBtn.style.animation = '';
        }, 500);
    });
}

// Wait for page to load
window.addEventListener('load', async function() {
    console.log('✅ Page loaded, attaching event listeners');
    
    // Attach form submit handler
    const loginForm = document.getElementById('loginForm');
    const portal = loginForm && loginForm.dataset.portal === 'staff' ? 'staff' : 'root';
    const sessionKey = portal === 'staff' ? 'staffSession' : 'rootSession';
    if (loginForm) {
        loginForm.addEventListener('submit', handleLogin);
        console.log('✅ Form submit handler attached');
    } else {
        console.error('❌ Login form not found!');
    }
    
    // Forgot password handler
    const forgotPassword = document.querySelector('.forgot-password');
    if (forgotPassword) {
        forgotPassword.addEventListener('click', function(e) {
            e.preventDefault();
            alertAction('Password recovery is not available here.\nPlease contact the system administrator for a reset.', {
                title: 'Password reset',
                cancelLabel: 'Understood'
            });
        });
    }
    
    // Enter key handler for username
    const usernameInput = document.getElementById('username');
    if (usernameInput) {
        usernameInput.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('password').focus();
            }
        });
        
        // Auto-focus username
        usernameInput.focus();
    }
    
    // Check if already logged in
    const session = localStorage.getItem(sessionKey) || sessionStorage.getItem(sessionKey);
    
    if (session) {
        try {
            const sessionData = JSON.parse(session);
            const sessionAge = Date.now() - sessionData.loginTime;
            
            // Session valid for 24 hours
            if (sessionAge < 24 * 60 * 60 * 1000) {
                const response = await fetch(`/api/admin/root-session?portal=${portal}`, { credentials: 'same-origin' });
                const result = await response.json();
                if (response.ok && result.success) {
                    window.location.href = portal === 'staff'
                        ? '/staff/dashboard/index.html'
                        : '/root/portal/dashboard/index.html';
                    return;
                }
                localStorage.removeItem(sessionKey);
                sessionStorage.removeItem(sessionKey);
            } else {
                localStorage.removeItem(sessionKey);
                sessionStorage.removeItem(sessionKey);
            }
        } catch (e) {
            console.error('❌ Error parsing session:', e);
        }
    }
    
    console.log('✅ Login page ready');
});

console.log('✅ Root Portal scripts loaded');
