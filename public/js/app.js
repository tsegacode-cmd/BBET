// Main Application JavaScript

// Theme Changer System
class ThemeChanger {
    constructor() {
        this.currentTheme = 'chatki-green';
        this.init();
    }

    getSavedTheme() {
        const storedTheme = window.siteThemePresets && window.siteThemePresets.getSavedTheme
            ? window.siteThemePresets.getSavedTheme()
            : 'chatki-green';
        return window.siteThemePresets
            ? window.siteThemePresets.resolve(storedTheme).id
            : storedTheme;
    }

    getNextTheme() {
        const themes = window.siteThemePresets ? window.siteThemePresets.all : [];
        if (!themes.length) return 'chatki-green';
        const currentIndex = themes.findIndex(theme => theme.id === this.currentTheme);
        return themes[(currentIndex + 1 + themes.length) % themes.length].id;
    }

    init() {
        this.currentTheme = this.getSavedTheme();
        this.applyTheme(this.currentTheme);
        this.updateThemeButton();

        window.addEventListener('themeChanged', (e) => {
            const requestedTheme = e.detail && (e.detail.palette || e.detail.theme);
            if (requestedTheme) {
                this.currentTheme = window.siteThemePresets
                    ? window.siteThemePresets.resolve(requestedTheme).id
                    : requestedTheme;
                this.applyTheme(this.currentTheme);
                this.updateThemeButton();
                this.saveTheme();
            }
        });

        window.addEventListener('storage', (e) => {
            if (window.siteThemePresets && window.siteThemePresets.isThemeStorageEvent(e)) {
                this.currentTheme = this.getSavedTheme();
                this.applyTheme(this.currentTheme);
                this.updateThemeButton();
            }
        });

        window.addEventListener('themePresetsReady', () => {
            this.currentTheme = this.getSavedTheme();
            this.applyTheme(this.currentTheme);
            this.updateThemeButton();
        });
    }

    toggleTheme() {
        this.setTheme(this.getNextTheme());
    }

    setTheme(theme) {
        this.applyTheme(theme);
        this.updateThemeButton();
        this.saveTheme();
        window.dispatchEvent(new CustomEvent('themeChanged', {
            detail: { theme: this.currentTheme, palette: this.currentTheme }
        }));

        if (window.authSystem && window.authSystem.getCurrentUser()) {
            window.authSystem.updateUIForLoggedInUser();
        }
    }

    applyTheme(theme) {
        const preset = window.siteThemePresets
            ? window.siteThemePresets.apply(theme)
            : null;
        this.currentTheme = preset ? preset.id : theme;
    }

    updateThemeButton() {
        const themeIcon = document.getElementById('themeIcon');
        const currentPreset = window.siteThemePresets
            ? window.siteThemePresets.resolve(this.currentTheme)
            : null;
        if (themeIcon) {
            themeIcon.innerHTML = currentPreset && window.siteThemePresets
                ? window.siteThemePresets.iconMarkup(currentPreset.id)
                : '🎨';
            themeIcon.style.setProperty('--theme-icon-accent', currentPreset ? currentPreset.accent : '');
        }
        const themeName = document.getElementById('themeName');
        if (themeName) themeName.textContent = currentPreset ? currentPreset.name : 'Themes';
        const themeButton = document.getElementById('themeBtn');
        if (themeButton) {
            themeButton.setAttribute('aria-label', 'Choose color theme');
            themeButton.setAttribute('title', `Current theme: ${currentPreset ? currentPreset.name : this.currentTheme}`);
        }
        const nextTheme = window.siteThemePresets
            ? window.siteThemePresets.resolve(this.getNextTheme())
            : null;
        document.querySelectorAll('#themeToggle, #gameThemeBtn').forEach(themeToggle => {
            const nextName = nextTheme ? nextTheme.name : 'next';
            themeToggle.setAttribute('aria-label', `Switch to ${nextName} theme`);
            themeToggle.setAttribute('title', `Switch to ${nextName} theme`);
        });
        const gameThemeIcon = document.getElementById('gameThemeIcon');
        if (gameThemeIcon) {
            gameThemeIcon.textContent = '●';
            gameThemeIcon.style.color = currentPreset ? currentPreset.swatch : '';
        }
    }

    saveTheme() {
        const preset = window.siteThemePresets
            ? window.siteThemePresets.resolve(this.currentTheme)
            : null;
        if (!preset) return;
        window.siteThemePresets.saveTheme(preset.id);
    }

    getCurrentTheme() {
        return this.currentTheme;
    }
}

// Initialize theme changer
const themeChanger = new ThemeChanger();
window.themeChanger = themeChanger;

// Update time display
function updateTime() {
    const timeElement = document.getElementById('current-time');
    if (timeElement) {
        const now = new Date();
        const timeString = now.toLocaleTimeString('en-US', { 
            hour: '2-digit', 
            minute: '2-digit',
            second: '2-digit'
        });
        const dateString = now.toLocaleDateString('en-US', {
            weekday: 'short',
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
        timeElement.textContent = `${dateString} | ${timeString}`;
    }
}

// Initialize app
document.addEventListener('DOMContentLoaded', () => {
    console.log('🎮 Website app initialized');
    
    // Update time every second
    updateTime();
    setInterval(updateTime, 1000);
    
    // Check login status and update UI
    setTimeout(() => {
        const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        
        console.log('Login check:', { isLoggedIn, currentUser });
        
        if (isLoggedIn && currentUser.username) {
            console.log('User is logged in, updating UI');
            if (window.authSystem && typeof window.authSystem.updateUIForLoggedInUser === 'function') {
                window.authSystem.updateUIForLoggedInUser();
            }
        }
    }, 100);
    
    // Setup navigation click handlers
    setupNavigation();
    
    // Initialize banner slider with a small delay to ensure DOM is ready
    setTimeout(() => {
        initBannerSlider();
    }, 100);
});

// Banner slider variables
//
// Scoped in an IIFE on purpose. index.html runs its own inline banner slider
// that declares a top-level "let currentSlideIndex"; two classic scripts
// declaring the same global lexical name is a SyntaxError, which killed this
// whole file. Nothing outside this block calls these, so keep them local.
(function () {
let currentSlideIndex = 0;
let slideInterval = null;
const slideDelay = 3000; // 3 seconds

// Initialize banner slider
function initBannerSlider() {
    console.log('🎠 Initializing banner slider...');
    
    const slides = document.querySelectorAll('.banner-slide');
    const dots = document.querySelectorAll('.banner-dots .dot');
    
    console.log('Found slides:', slides.length);
    console.log('Found dots:', dots.length);
    
    if (slides.length === 0) {
        console.warn('⚠️ No banner slides found!');
        return;
    }
    
    // Ensure first slide is active
    slides[0].classList.add('active');
    if (dots.length > 0) {
        dots[0].classList.add('active');
    }
    
    // Start auto-slide
    startAutoSlide();
    
    // Add click handlers to CTA buttons
    const ctaButtons = document.querySelectorAll('.banner-cta');
    ctaButtons.forEach((button, index) => {
        button.addEventListener('click', () => {
            handleBannerCTA(index);
        });
    });
    
    // Pause slider on hover
    const sliderContainer = document.querySelector('.banner-slider-container');
    if (sliderContainer) {
        sliderContainer.addEventListener('mouseenter', stopAutoSlide);
        sliderContainer.addEventListener('mouseleave', startAutoSlide);
    }
    
    console.log('✅ Banner slider initialized with', slides.length, 'slides');
}

// Start automatic sliding
function startAutoSlide() {
    slideInterval = setInterval(() => {
        nextSlide();
    }, slideDelay);
}

// Stop automatic sliding
function stopAutoSlide() {
    if (slideInterval) {
        clearInterval(slideInterval);
        slideInterval = null;
    }
}

// Go to next slide
function nextSlide() {
    const slides = document.querySelectorAll('.banner-slide');
    const dots = document.querySelectorAll('.banner-dots .dot');
    
    if (slides.length === 0) {
        console.warn('⚠️ No slides found in nextSlide()');
        return;
    }
    
    // Remove active class from current slide and dot
    slides[currentSlideIndex].classList.remove('active');
    if (dots.length > 0) {
        dots[currentSlideIndex].classList.remove('active');
    }
    
    // Move to next slide
    currentSlideIndex = (currentSlideIndex + 1) % slides.length;
    
    console.log('📸 Switching to slide', currentSlideIndex + 1);
    
    // Add active class to new slide and dot
    slides[currentSlideIndex].classList.add('active');
    if (dots.length > 0) {
        dots[currentSlideIndex].classList.add('active');
    }
}

// Go to specific slide
function currentBannerSlide(slideNumber) {
    const slides = document.querySelectorAll('.banner-slide');
    const dots = document.querySelectorAll('.banner-dots .dot');
    
    if (slides.length === 0 || slideNumber < 1 || slideNumber > slides.length) return;
    
    // Stop auto-slide temporarily
    stopAutoSlide();
    
    // Remove active class from current slide and dot
    slides[currentSlideIndex].classList.remove('active');
    if (dots.length > 0) {
        dots[currentSlideIndex].classList.remove('active');
    }
    
    // Set new slide index
    currentSlideIndex = slideNumber - 1;
    
    // Add active class to new slide and dot
    slides[currentSlideIndex].classList.add('active');
    if (dots.length > 0) {
        dots[currentSlideIndex].classList.add('active');
    }
    
    // Restart auto-slide after 2 seconds
    setTimeout(() => {
        startAutoSlide();
    }, 2000);
}

// Expose the slider API. These are attached to window (not declared at top
// level) so they do not create global lexical bindings that would collide with
// the inline banner slider in index.html.
window.initBannerSlider = initBannerSlider;
window.currentBannerSlide = currentBannerSlide;
window.nextSlide = nextSlide;
window.startAutoSlide = startAutoSlide;
window.stopAutoSlide = stopAutoSlide;
})();

// Handle banner CTA clicks
function handleBannerCTA(slideIndex) {
    console.log(`🎯 Banner CTA clicked for slide ${slideIndex + 1}`);
    if (typeof window.requireSignIn === 'function' && !window.requireSignIn()) return;
    
    switch(slideIndex) {
        case 0: // 50% Bonus
            toast.show('🎰 50% FIRST DEPOSIT BONUS! Get 50% extra credits on your first deposit! Minimum: 100 ETB, Bonus up to: 5,000 ETB', 'success', 6000);
            break;
            
        case 1: // 30% Off Bingo
            toast.show('🎱 30% OFF BINGO CARDS! Save 30% on all bingo room entries this weekend!', 'success', 5000);
            if (typeof router !== 'undefined') {
                setTimeout(() => router.navigate('/bingo'), 1000);
            }
            break;
            
        case 2: // 25% Cashback Keno
            toast.show('🎯 25% KENO CASHBACK! Play Fast Keno and get 25% of your losses back as bonus credits!', 'success', 5000);
            if (typeof router !== 'undefined') {
                setTimeout(() => router.navigate('/fast-keno'), 1000);
            }
            break;
            
        case 3: // Free Spins
            toast.show('🎲 100% FREE SPINS BONUS! Double your spins on Plinko and Spin & Win games - Today only!', 'success', 5000);
            if (typeof router !== 'undefined') {
                setTimeout(() => router.navigate('/spin-win'), 1000);
            }
            break;
            
        default:
            toast.show('🎮 Welcome! Explore our exciting promotions and win big prizes!', 'info');
    }
}

// currentBannerSlide is exposed from the slider block above, for onclick handlers
// in index.html.

function setupNavigation() {
    document.querySelectorAll('.nav-link').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const route = link.getAttribute('data-route');
            if (route && window.router) {
                window.router.navigate(route);
            }
        });
    });
}

// Global error handler
window.addEventListener('error', (e) => {
    console.error('Global error:', e.error);
});

// Export global functions
window.app = {
    updateTime,
    setupNavigation
};

window.requireSignIn = function() {
    let signedIn = false;
    let token = '';
    try {
        token = sessionStorage.getItem('appSessionToken') ||
            localStorage.getItem('appSessionToken') || '';
        signedIn = localStorage.getItem('isLoggedIn') === 'true' ||
            sessionStorage.getItem('isLoggedIn') === 'true';
    } catch (error) {
        console.warn('Could not read the sign-in state:', error);
    }
    if (signedIn && token) return true;

    if (document.getElementById('signInRequiredDialog')) return false;

    const styles = document.createElement('style');
    styles.id = 'signInRequiredStyles';
    styles.textContent = `
        #signInRequiredDialog {
            position: fixed; inset: 0; z-index: 110000; display: grid; place-items: center;
            padding: 20px; background: rgba(3, 7, 14, .78); backdrop-filter: blur(8px);
        }
        #signInRequiredDialog .sign-in-required-card {
            width: min(100%, 390px); padding: 28px; border: 1px solid rgba(255, 215, 0, .35);
            border-radius: 20px; background: #111827; color: #f8fafc; text-align: center;
            box-shadow: 0 24px 80px rgba(0, 0, 0, .5); font-family: "Segoe UI", Arial, sans-serif;
        }
        #signInRequiredDialog h2 { margin: 0 0 10px; color: #ffd700; font-size: 1.45rem; }
        #signInRequiredDialog p { margin: 0 0 22px; color: #b8c2d0; line-height: 1.5; }
        #signInRequiredDialog .sign-in-required-actions { display: grid; gap: 10px; }
        #signInRequiredDialog button {
            min-height: 46px; border: 1px solid #ffffff30; border-radius: 10px;
            background: #202938; color: #f8fafc; font: inherit; font-weight: 700; cursor: pointer;
        }
        #signInRequiredDialog .sign-in-required-primary { border-color: #ffd700; background: #ffd700; color: #171717; }
    `;
    document.head.appendChild(styles);

    const overlay = document.createElement('div');
    overlay.id = 'signInRequiredDialog';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'signInRequiredTitle');

    const card = document.createElement('section');
    card.className = 'sign-in-required-card';
    const title = document.createElement('h2');
    title.id = 'signInRequiredTitle';
    title.textContent = 'Sign in to continue';
    const message = document.createElement('p');
    message.textContent = 'Please log in or create an account to play games and use this feature.';
    const actions = document.createElement('div');
    actions.className = 'sign-in-required-actions';
    const signIn = document.createElement('button');
    signIn.className = 'sign-in-required-primary';
    signIn.type = 'button';
    signIn.textContent = 'Sign in';
    const createAccount = document.createElement('button');
    createAccount.type = 'button';
    createAccount.textContent = 'Create account';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Not now';

    const close = function() {
        overlay.remove();
        styles.remove();
        document.removeEventListener('keydown', onKeyDown);
    };
    const onKeyDown = function(event) {
        if (event.key === 'Escape') close();
    };
    signIn.addEventListener('click', function() {
        window.location.assign('/auth.html?mode=login');
    });
    createAccount.addEventListener('click', function() {
        window.location.assign('/auth.html?mode=signup');
    });
    cancel.addEventListener('click', close);
    overlay.addEventListener('click', function(event) {
        if (event.target === overlay) close();
    });

    actions.append(signIn, createAccount, cancel);
    card.append(title, message, actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKeyDown);
    signIn.focus();
    return false;
};

window.validateSignInSession = async function() {
    const token = sessionStorage.getItem('appSessionToken') ||
        localStorage.getItem('appSessionToken') || '';
    if (!window.requireSignIn()) return false;
    if (!token) return false;
    try {
        const response = await fetch('/api/activity/ping', {
            method: 'POST',
            credentials: 'include',
            cache: 'no-store',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ game: 'Website navigation' })
        });
        if (response.status !== 401 && response.status !== 403) return true;
    } catch (error) {
        console.warn('Could not verify the website session:', error);
        return true;
    }

    ['isLoggedIn', 'currentUser', 'kasaGamesUser', 'appSessionToken',
        'fundCachedCredentials'].forEach(key => {
        try {
            localStorage.removeItem(key);
            sessionStorage.removeItem(key);
        } catch (error) {
            console.warn(`Could not clear expired login state "${key}".`, error);
        }
    });
    window.requireSignIn();
    return false;
};

// Toast Notification System
class ToastNotification {
    constructor() {
        this.container = null;
        this.init();
    }

    init() {
        // Create toast container
        this.container = document.createElement('div');
        this.container.id = 'toastContainer';
        this.container.style.cssText = `
            position: fixed;
            top: 74px;
            right: 16px;
            z-index: 10001;
            display: flex;
            flex-direction: column;
            gap: 7px;
            width: min(340px, calc(100vw - 32px));
            pointer-events: none;
        `;
        document.body.appendChild(this.container);
    }

    show(message, type = 'info', duration = 4000) {
        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        
        // Icon based on type
        const icons = {
            success: '✅',
            error: '❌',
            warning: '⚠️',
            info: 'ℹ️'
        };
        
        // Colors based on type
        const colors = {
            success: { bg: 'linear-gradient(135deg, #28a745 0%, #20c997 100%)', border: '#28a745' },
            error: { bg: 'linear-gradient(135deg, #dc3545 0%, #ff6b6b 100%)', border: '#dc3545' },
            warning: { bg: 'linear-gradient(135deg, #ffc107 0%, #ffb300 100%)', border: '#ffc107' },
            info: { bg: 'linear-gradient(135deg, #17a2b8 0%, #20c997 100%)', border: '#17a2b8' }
        };
        
        const color = colors[type] || colors.info;
        const icon = icons[type] || icons.info;
        
        toast.style.cssText = `
            background: ${color.bg};
            color: white;
            box-sizing: border-box;
            width: 100%;
            padding: 9px 12px;
            border-radius: 10px;
            box-shadow: 0 8px 22px rgba(0, 0, 0, 0.32);
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
            max-width: 340px;
            font-size: 12px;
            font-weight: 500;
            border: 1px solid rgba(255, 255, 255, 0.18);
            border-left: 3px solid ${color.border};
            pointer-events: auto;
            animation: slideInRight 0.3s ease;
            cursor: pointer;
        `;
        
        toast.innerHTML = `
            <span style="font-size: 16px;">${icon}</span>
            <span style="flex: 1; line-height: 1.35;">${message}</span>
            <span style="font-size: 16px; opacity: 0.8;">×</span>
        `;
        
        // Click to dismiss
        toast.addEventListener('click', () => {
            this.dismiss(toast);
        });
        
        this.container.appendChild(toast);
        
        // Auto dismiss
        setTimeout(() => {
            this.dismiss(toast);
        }, duration);
    }

    dismiss(toast) {
        toast.style.animation = 'slideOutRight 0.3s ease';
        setTimeout(() => {
            if (toast.parentNode) {
                toast.parentNode.removeChild(toast);
            }
        }, 300);
    }
}

// Initialize toast system
const toast = new ToastNotification();
window.toast = toast;

// Authentication System
// Authentication System with localStorage
class AuthSystem {
    constructor() {
        this.currentForm = 'login';
        this.isVisible = false;
        this.overlay = null;
        this.currentUser = null;
        this.init();
    }

    init() {
        // Check if user is already logged in (check both storage keys)
        const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
        const currentUser = localStorage.getItem('currentUser');
        const savedUser = localStorage.getItem('kasaGamesUser');
        
        if (isLoggedIn && currentUser) {
            this.currentUser = JSON.parse(currentUser);
            this.updateUIForLoggedInUser();
            console.log('✅ User auto-logged in:', this.currentUser.username);
        } else if (savedUser) {
            this.currentUser = JSON.parse(savedUser);
            this.updateUIForLoggedInUser();
            console.log('✅ User auto-logged in:', this.currentUser.username);
        }
        
        // Setup keyboard listeners after DOM is ready
        setTimeout(() => this.setupKeyboardListeners(), 500);
    }

    // Get all users from localStorage
    getAllUsers() {
        const users = localStorage.getItem('kasaGamesUsers');
        return users ? JSON.parse(users) : [];
    }

    // Save users to localStorage
    saveUsers(users) {
        localStorage.setItem('kasaGamesUsers', JSON.stringify(users));
    }

    // Find user by username or email
    findUser(usernameOrEmail) {
        const users = this.getAllUsers();
        return users.find(u => 
            u.username.toLowerCase() === usernameOrEmail.toLowerCase() || 
            u.email.toLowerCase() === usernameOrEmail.toLowerCase()
        );
    }

    // Validate email format
    isValidEmail(email) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return emailRegex.test(email);
    }

    // Hash password (simple encoding for demo - use proper hashing in production)
    hashPassword(password) {
        return btoa(password); // Base64 encoding
    }

    // Verify password
    verifyPassword(password, hashedPassword) {
        return this.hashPassword(password) === hashedPassword;
    }

    handleLogin() {
        const usernameOrEmail = document.getElementById('loginUsername').value.trim();
        const password = document.getElementById('loginPassword').value;
        
        if (!usernameOrEmail || !password) {
            toast.show('Please fill in all fields', 'warning');
            return;
        }
        
        // Find user
        const user = this.findUser(usernameOrEmail);
        
        if (!user) {
            toast.show('User not found. Please check your username/email or create an account.', 'error');
            return;
        }
        
        // Verify password
        if (!this.verifyPassword(password, user.password)) {
            toast.show('Incorrect password. Please try again.', 'error');
            return;
        }
        
        // Login successful
        this.currentUser = {
            username: user.username,
            email: user.email,
            wallet: user.wallet || 1000, // Default wallet balance
            createdAt: user.createdAt
        };
        
        // Save current user to localStorage
        localStorage.setItem('kasaGamesUser', JSON.stringify(this.currentUser));
        
        // Update UI
        this.updateUIForLoggedInUser();
        this.hidePopup();
        
        // Dispatch auth state change event
        window.dispatchEvent(new CustomEvent('authStateChanged', { 
            detail: { isLoggedIn: true, user: this.currentUser } 
        }));
        
        toast.show(`Welcome back, ${this.currentUser.username}! Your wallet balance: ${this.currentUser.wallet} ETB`, 'success', 5000);
        console.log('✅ Login successful:', this.currentUser.username);
        
        // Clean up URL - remove index.html from address bar
        setTimeout(() => {
            const cleanUrl = window.location.origin + '/';
            window.history.replaceState({}, '', cleanUrl);
            console.log('✅ URL cleaned to:', cleanUrl);
        }, 500);
    }

    handleSignup() {
        const username = document.getElementById('signupUsername').value.trim();
        const email = document.getElementById('signupEmail').value.trim();
        const password = document.getElementById('signupPassword').value;
        const confirm = document.getElementById('signupConfirm').value;
        
        // Validation
        if (!username || !email || !password || !confirm) {
            toast.show('Please fill in all fields', 'warning');
            return;
        }
        
        if (username.length < 3) {
            toast.show('Username must be at least 3 characters long', 'warning');
            return;
        }
        
        if (!this.isValidEmail(email)) {
            toast.show('Please enter a valid email address', 'warning');
            return;
        }
        
        if (password.length < 6) {
            toast.show('Password must be at least 6 characters long', 'warning');
            return;
        }
        
        if (password !== confirm) {
            toast.show('Passwords do not match', 'error');
            return;
        }
        
        // Check if user already exists
        const existingUser = this.findUser(username) || this.findUser(email);
        if (existingUser) {
            toast.show('Username or email already exists. Please use a different one or login.', 'error');
            return;
        }
        
        // Create new user
        const newUser = {
            username: username,
            email: email,
            password: this.hashPassword(password),
            wallet: 1000, // Starting balance
            createdAt: new Date().toISOString()
        };
        
        // Save to users list
        const users = this.getAllUsers();
        users.push(newUser);
        this.saveUsers(users);
        
        // Auto-login after signup
        this.currentUser = {
            username: newUser.username,
            email: newUser.email,
            wallet: newUser.wallet,
            createdAt: newUser.createdAt
        };
        
        localStorage.setItem('kasaGamesUser', JSON.stringify(this.currentUser));
        
        // Update UI
        this.updateUIForLoggedInUser();
        this.hidePopup();
        
        // Dispatch auth state change event
        window.dispatchEvent(new CustomEvent('authStateChanged', { 
            detail: { isLoggedIn: true, user: this.currentUser } 
        }));
        
        toast.show(`Account created successfully! Welcome, ${this.currentUser.username}! Starting balance: ${this.currentUser.wallet} ETB`, 'success', 5000);
        console.log('✅ Signup successful:', this.currentUser.username);
    }

    logout() {
        if (!this.currentUser) {
            toast.show('You are not logged in', 'warning');
            return;
        }
        
        const username = this.currentUser.username;
        const appToken = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (appToken) {
            fetch('/api/activity/logout', {
                method: 'POST',
                keepalive: true,
                headers: { Authorization: 'Bearer ' + appToken }
            }).catch(error => console.error('Could not close the player activity session:', error));
        }
        
        // Clear current user from both localStorage and sessionStorage
        this.currentUser = null;
        localStorage.removeItem('kasaGamesUser');
        localStorage.removeItem('currentUser');
        localStorage.removeItem('isLoggedIn');
        localStorage.removeItem('appSessionToken');
        sessionStorage.removeItem('currentUser');
        sessionStorage.removeItem('isLoggedIn');
        sessionStorage.removeItem('appSessionToken');
        // Drop the cached login password used by the Fund popups
        sessionStorage.removeItem('fundCachedCredentials');
        
        // Update UI
        this.updateUIForLoggedOutUser();
        
        // Hide profile popup if open
        this.hideProfilePopup();
        
        // Dispatch auth state change event
        window.dispatchEvent(new CustomEvent('authStateChanged', { 
            detail: { isLoggedIn: false, user: null } 
        }));
        
        toast.show(`Logged out successfully! Goodbye, ${username}!`, 'info');
        console.log('✅ Logout successful');
        
        // Redirect to auth page after a short delay
        setTimeout(() => {
            window.location.href = 'auth.html';
        }, 1000);
    }

    // Show profile popup
    showProfilePopup() {
        if (!this.currentUser) {
            toast.show('Please login first', 'warning');
            return;
        }
        
        const overlay = document.getElementById('profileOverlay');
        if (overlay) {
            // Update profile data in left sidebar
            const avatarLetter = this.currentUser.username.charAt(0).toUpperCase();
            document.getElementById('profileAvatarLetter').textContent = avatarLetter;
            document.getElementById('profileUsername').textContent = this.currentUser.username;
            document.getElementById('profileEmail').textContent = this.currentUser.email;
            document.getElementById('profileBalance').textContent = `${this.currentUser.wallet} ETB`;
            
            // Update profile info tab
            document.getElementById('profileInfoUsername').textContent = this.currentUser.username;
            document.getElementById('profileInfoEmail').textContent = this.currentUser.email;
            
            // Format created date
            const createdDate = new Date(this.currentUser.createdAt);
            const formattedDate = createdDate.toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            });
            document.getElementById('profileInfoCreated').textContent = formattedDate;
            
            overlay.style.display = 'flex';
            
            // Setup tab switching
            this.setupProfileTabs();
            
            console.log('✅ Profile popup shown');
        }
    }

    // Setup profile tab switching
    setupProfileTabs() {
        const tabs = document.querySelectorAll('.profile-tab');
        const contents = document.querySelectorAll('.profile-tab-content');
        
        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const tabName = tab.dataset.tab;
                
                // Remove active class from all tabs and contents
                tabs.forEach(t => t.classList.remove('active'));
                contents.forEach(c => c.classList.remove('active'));
                
                // Add active class to clicked tab and corresponding content
                tab.classList.add('active');
                const content = document.querySelector(`[data-content="${tabName}"]`);
                if (content) {
                    content.classList.add('active');
                }
                
                // Load bet history when bets tab is clicked
                if (tabName === 'bets') {
                    betHistoryManager.loadBetHistory();
                }
            });
        });
        
        // Setup sub-tabs for deposit/withdraw and bet history
        const subTabs = document.querySelectorAll('.sub-tab');
        const subContents = document.querySelectorAll('.sub-tab-content');
        
        subTabs.forEach(subTab => {
            subTab.addEventListener('click', () => {
                const subTabName = subTab.dataset.subtab;
                
                // Remove active class from all sub-tabs and sub-contents
                subTabs.forEach(st => st.classList.remove('active'));
                subContents.forEach(sc => sc.classList.remove('active'));
                
                // Add active class to clicked sub-tab and corresponding content
                subTab.classList.add('active');
                const subContent = document.querySelector(`[data-subcontent="${subTabName}"]`);
                if (subContent) {
                    subContent.classList.add('active');
                }
                
                // Load specific bet history type
                if (['won', 'lose', 'open'].includes(subTabName)) {
                    betHistoryManager.loadBetsByType(subTabName);
                }
            });
        });
    }

    // Open deposit tab
    openDepositTab() {
        // Switch to deposit-withdraw main tab
        const tabs = document.querySelectorAll('.profile-tab');
        const contents = document.querySelectorAll('.profile-tab-content');
        
        tabs.forEach(t => t.classList.remove('active'));
        contents.forEach(c => c.classList.remove('active'));
        
        const dwTab = document.querySelector('[data-tab="deposit-withdraw"]');
        const dwContent = document.querySelector('[data-content="deposit-withdraw"]');
        
        if (dwTab && dwContent) {
            dwTab.classList.add('active');
            dwContent.classList.add('active');
            
            // Switch to deposit sub-tab
            setTimeout(() => {
                const subTabs = document.querySelectorAll('.sub-tab');
                const subContents = document.querySelectorAll('.sub-tab-content');
                
                subTabs.forEach(st => st.classList.remove('active'));
                subContents.forEach(sc => sc.classList.remove('active'));
                
                const depositSubTab = document.querySelector('[data-subtab="deposit"]');
                const depositSubContent = document.querySelector('[data-subcontent="deposit"]');
                
                if (depositSubTab && depositSubContent) {
                    depositSubTab.classList.add('active');
                    depositSubContent.classList.add('active');
                }
            }, 100);
        }
    }

    // Open withdraw tab
    openWithdrawTab() {
        // Switch to deposit-withdraw main tab
        const tabs = document.querySelectorAll('.profile-tab');
        const contents = document.querySelectorAll('.profile-tab-content');
        
        tabs.forEach(t => t.classList.remove('active'));
        contents.forEach(c => c.classList.remove('active'));
        
        const dwTab = document.querySelector('[data-tab="deposit-withdraw"]');
        const dwContent = document.querySelector('[data-content="deposit-withdraw"]');
        
        if (dwTab && dwContent) {
            dwTab.classList.add('active');
            dwContent.classList.add('active');
            
            // Switch to withdraw sub-tab
            setTimeout(() => {
                const subTabs = document.querySelectorAll('.sub-tab');
                const subContents = document.querySelectorAll('.sub-tab-content');
                
                subTabs.forEach(st => st.classList.remove('active'));
                subContents.forEach(sc => sc.classList.remove('active'));
                
                const withdrawSubTab = document.querySelector('[data-subtab="withdraw"]');
                const withdrawSubContent = document.querySelector('[data-subcontent="withdraw"]');
                
                if (withdrawSubTab && withdrawSubContent) {
                    withdrawSubTab.classList.add('active');
                    withdrawSubContent.classList.add('active');
                }
            }, 100);
        }
    }

    // Hide profile popup
    hideProfilePopup() {
        const overlay = document.getElementById('profileOverlay');
        if (overlay) {
            overlay.style.display = 'none';
            console.log('✅ Profile popup hidden');
        }
    }

    // Show confirmation dialog
    showConfirmDialog(title, message, onConfirm) {
        let overlay = document.getElementById('confirmOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'confirmOverlay';
            overlay.className = 'confirm-overlay';
            overlay.style.display = 'none';
            overlay.innerHTML = `
                <section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmMessage">
                    <div class="confirm-icon logout-confirm-icon" aria-hidden="true"><span>↪</span></div>
                    <h3 id="confirmTitle"></h3>
                    <p id="confirmMessage"></p>
                    <div class="confirm-buttons">
                        <button type="button" class="confirm-btn cancel" id="cancelConfirmationBtn">Cancel</button>
                        <button type="button" class="confirm-btn confirm" id="confirmActionBtn">Confirm</button>
                    </div>
                </section>
            `;
            overlay.addEventListener('click', event => {
                if (event.target === overlay) this.hideConfirmDialog();
            });
            document.body.appendChild(overlay);
        }

        const titleElement = overlay.querySelector('#confirmTitle');
        const messageElement = overlay.querySelector('#confirmMessage');
        const confirmBtn = overlay.querySelector('#confirmActionBtn');
        const cancelBtn = overlay.querySelector('#cancelConfirmationBtn');
        if (!titleElement || !messageElement || !confirmBtn || !cancelBtn) {
            throw new Error('Confirmation dialog is missing required elements.');
        }

        titleElement.textContent = title;
        messageElement.textContent = message;
        confirmBtn.textContent = /logout/i.test(title) ? 'Log out' : 'Confirm';

        const newConfirmBtn = confirmBtn.cloneNode(true);
        confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
        const newCancelBtn = cancelBtn.cloneNode(true);
        cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);

        this.confirmDialogPreviousFocus = document.activeElement;
        this.confirmDialogKeyHandler = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                this.hideConfirmDialog();
            }
        };
        document.addEventListener('keydown', this.confirmDialogKeyHandler, true);

        newCancelBtn.addEventListener('click', () => this.hideConfirmDialog());
        newConfirmBtn.addEventListener('click', () => {
            this.hideConfirmDialog();
            if (onConfirm) onConfirm();
        });

        overlay.style.display = 'flex';
        newCancelBtn.focus();
        console.log('✅ Confirmation dialog shown');
    }

    // Hide confirmation dialog
    hideConfirmDialog() {
        const overlay = document.getElementById('confirmOverlay');
        if (overlay) {
            overlay.style.display = 'none';
            if (this.confirmDialogKeyHandler) {
                document.removeEventListener('keydown', this.confirmDialogKeyHandler, true);
                this.confirmDialogKeyHandler = null;
            }
            if (this.confirmDialogPreviousFocus && this.confirmDialogPreviousFocus.isConnected) {
                this.confirmDialogPreviousFocus.focus();
            }
            this.confirmDialogPreviousFocus = null;
            console.log('✅ Confirmation dialog hidden');
        }
    }

    // Confirm logout
    confirmLogout() {
        this.showConfirmDialog(
            'Logout Confirmation',
            'Are you sure you want to logout?',
            () => this.logout()
        );
    }

    updateUIForLoggedInUser() {
        // Update announcement bar buttons
        const announcementBar = document.querySelector('.announcement-bar');
        if (announcementBar) {
            const buttonsContainer = announcementBar.querySelector('div:last-child');
            if (buttonsContainer) {
                // Get current user from localStorage
                const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
                const username = currentUser.username || 'User';
                const balance = currentUser.balance || 0;
                
                // Get first letter of username for avatar
                const avatarLetter = username.charAt(0).toUpperCase();
                
                // Get current theme
                const currentTheme = themeChanger.getCurrentTheme();
                
                const currentPreset = window.siteThemePresets.resolve(currentTheme);
                const avatarBg = `linear-gradient(135deg, ${currentPreset.accent} 0%, ${currentPreset.accentHover} 100%)`;
                const avatarColor = currentPreset.onAccent;
                const avatarShadow = `0 2px 8px ${currentPreset.border}`;
                const usernameBg = currentPreset.surfaceAlt;
                const usernameBorder = currentPreset.border;
                const usernameColor = currentPreset.accent;
                const walletColor = currentPreset.accent;
                
                buttonsContainer.innerHTML = `
                    <button onclick="openWalletPopup()" style="padding: 6px 10px; border-radius: 3px; font-size: 0.75rem; font-weight: 600; border: 1px solid ${usernameBorder}; background: ${usernameBg}; color: ${walletColor}; cursor: pointer; display: flex; align-items: center; gap: 4px;">
                        ${balance.toFixed(2)} ETB
                    </button>
                    <button onclick="openProfilePopup()" style="padding: 6px 10px; border-radius: 3px; font-size: 0.75rem; font-weight: 600; border: 1px solid ${usernameBorder}; background: ${usernameBg}; color: ${usernameColor}; cursor: pointer; display: flex; align-items: center; gap: 4px;">
                        <div style="width: 20px; height: 20px; border-radius: 50%; background: ${avatarBg}; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 11px; color: ${avatarColor}; box-shadow: ${avatarShadow};">
                            ${avatarLetter}
                        </div>
                        <span>${username}</span>
                    </button>
                `;
                
                // Re-initialize theme button state
                themeChanger.updateThemeButton();
            }
        }
    }

    updateUIForLoggedOutUser() {
        // Restore original buttons
        const announcementBar = document.querySelector('.announcement-bar');
        if (announcementBar) {
            const buttonsContainer = announcementBar.querySelector('div:last-child');
            if (buttonsContainer) {
                buttonsContainer.innerHTML = `
                    <button onclick="authSystem.showCreateAccountPopup()" style="padding: 6px 10px; border-radius: 3px; font-size: 0.75rem; font-weight: 600; border: 1px solid #FFD700; background: #FFD700; color: #0B1020; cursor: pointer;">Create Account</button>
                    <button onclick="authSystem.showLoginPopup()" style="padding: 6px 10px; border-radius: 3px; font-size: 0.75rem; font-weight: 600; border: 1px solid rgba(255, 255, 255, 0.3); background: rgba(255, 255, 255, 0.1); color: white; cursor: pointer;">Login</button>
                `;
            }
        }
    }

    // Get current user
    getCurrentUser() {
        return this.currentUser;
    }

    // Update wallet balance
    updateWallet(amount) {
        if (!this.currentUser) {
            console.warn('⚠️ No user logged in');
            return false;
        }
        
        this.currentUser.wallet += amount;
        
        // Update in localStorage
        localStorage.setItem('kasaGamesUser', JSON.stringify(this.currentUser));
        
        // Update all users list
        const users = this.getAllUsers();
        const userIndex = users.findIndex(u => u.username === this.currentUser.username);
        if (userIndex !== -1) {
            users[userIndex].wallet = this.currentUser.wallet;
            this.saveUsers(users);
        }
        
        // Update UI
        this.updateUIForLoggedInUser();
        
        return true;
    }

    // Show authentication popup
    showPopup() {
        this.overlay = document.getElementById('authOverlay');
        if (this.overlay) {
            this.overlay.style.display = 'flex';
            this.isVisible = true;
            console.log('✅ Auth popup shown');
        }
    }

    // Hide authentication popup
    hidePopup() {
        if (this.overlay) {
            this.overlay.style.display = 'none';
            this.isVisible = false;
            
            // Clear form inputs
            const inputs = this.overlay.querySelectorAll('input');
            inputs.forEach(input => input.value = '');
            
            console.log('✅ Auth popup hidden');
        }
    }

    // Switch between login and signup tabs
    switchToTab(tabName) {
        // Update tab buttons
        const tabs = document.querySelectorAll('.auth-tab');
        tabs.forEach(tab => {
            if (tab.dataset.tab === tabName) {
                tab.classList.add('active');
            } else {
                tab.classList.remove('active');
            }
        });
        
        // Update forms
        const loginForm = document.getElementById('loginForm');
        const signupForm = document.getElementById('signupForm');
        
        if (tabName === 'login') {
            loginForm.classList.add('active');
            signupForm.classList.remove('active');
        } else {
            signupForm.classList.add('active');
            loginForm.classList.remove('active');
        }
        
        this.currentForm = tabName;
        console.log('✅ Switched to', tabName, 'form');
    }

    // Show create account popup
    showCreateAccountPopup() {
        console.log('🆕 Create Account button clicked');
        this.showPopup();
        setTimeout(() => this.switchToTab('signup'), 100);
    }

    // Show login popup
    showLoginPopup() {
        console.log('🔑 Login button clicked');
        this.showPopup();
        setTimeout(() => this.switchToTab('login'), 100);
    }

    // Setup keyboard event listeners
    setupKeyboardListeners() {
        // Login form - Enter key
        const loginInputs = ['loginUsername', 'loginPassword'];
        loginInputs.forEach(id => {
            const input = document.getElementById(id);
            if (input) {
                input.addEventListener('keypress', (e) => {
                    if (e.key === 'Enter') {
                        this.handleLogin();
                    }
                });
            }
        });

        // Signup form - Enter key
        const signupInputs = ['signupUsername', 'signupEmail', 'signupPassword', 'signupConfirm'];
        signupInputs.forEach(id => {
            const input = document.getElementById(id);
            if (input) {
                input.addEventListener('keypress', (e) => {
                    if (e.key === 'Enter') {
                        this.handleSignup();
                    }
                });
            }
        });

        // Escape key to close popup
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isVisible) {
                this.hidePopup();
            }
        });
    }
}

// Initialize auth system
const authSystem = new AuthSystem();
window.authSystem = authSystem;

console.log('✅ Auth system initialized');

// Bet History Manager - Integrated with Real Data
class BetHistoryManager {
    constructor() {
        this.bets = [];
        this.currentFilter = { game: 'all', period: '7days' };
        this.sportsServer = null;
        this.initializeServerConnection();
    }

    // Initialize connection to sports server
    initializeServerConnection() {
        // Check if sports server is available
        if (typeof SportsServer !== 'undefined') {
            this.sportsServer = new SportsServer();
            console.log('✅ Connected to Sports Server for bet history');
        }
    }

    // Load bet history from multiple sources
    async loadBetHistory() {
        try {
            console.log('🔄 Loading bet history from all sources...');
            
            // Clear any existing demo data
            this.clearDemoData();
            
            // Get current user
            const currentUser = window.authSystem?.getCurrentUser();
            if (!currentUser) {
                console.log('❌ No user logged in');
                this.bets = [];
                this.loadBetsByType('won');
                return;
            }

            // Collect bets from all sources
            let allBets = [];

            // 1. Sports bets from betslip and sports server
            const sportsBets = this.getSportsBets(currentUser.id);
            allBets = allBets.concat(sportsBets);

            // 2. Virtual sports bets
            const virtualBets = this.getVirtualSportsBets(currentUser.id);
            allBets = allBets.concat(virtualBets);

            // 3. Bingo bets
            const bingoBets = this.getBingoBets(currentUser.id);
            allBets = allBets.concat(bingoBets);

            // 4. Casino game bets (Plinko, Spin Win, etc.)
            const casinoBets = this.getCasinoBets(currentUser.id);
            allBets = allBets.concat(casinoBets);

            // Sort by date (newest first)
            allBets.sort((a, b) => new Date(b.date) - new Date(a.date));

            this.bets = allBets;
            console.log(`✅ Loaded ${allBets.length} total bets from all sources`);
            
            this.loadBetsByType('won'); // Load won bets by default
        } catch (error) {
            console.error('Error loading bet history:', error);
            this.bets = [];
        }
    }

    // Clear demo/simulated data from localStorage
    clearDemoData() {
        try {
            const gameTypes = ['sports', 'virtual', 'bingo', 'casino', 'plinko', 'spinwin'];
            
            gameTypes.forEach(gameType => {
                const storageKey = `${gameType}BetHistory`;
                const stored = localStorage.getItem(storageKey);
                
                if (stored) {
                    const bets = JSON.parse(stored);
                    const realBets = bets.filter(bet => 
                        bet.source !== 'demo' && 
                        bet.source !== 'simulated' && 
                        !bet.id.startsWith('DEMO') &&
                        !bet.id.startsWith('SAMPLE')
                    );
                    
                    if (realBets.length !== bets.length) {
                        localStorage.setItem(storageKey, JSON.stringify(realBets));
                        console.log(`🧹 Cleaned demo data from ${storageKey}`);
                    }
                }
            });
        } catch (error) {
            console.error('Error clearing demo data:', error);
        }
    }

    // Get sports bets from betslip and server
    getSportsBets(userId) {
        const sportsBets = [];

        try {
            // Get from current betslip (open bets)
            if (typeof betslip !== 'undefined' && betslip.length > 0) {
                betslip.forEach(bet => {
                    sportsBets.push({
                        id: bet.id,
                        gameType: 'sports',
                        gameName: bet.matchInfo?.league || 'Sports',
                        match: bet.matchInfo?.match || `${bet.teamName} bet`,
                        betType: 'Match Result',
                        selection: bet.teamName,
                        amount: bet.stake || 0,
                        odds: parseFloat(bet.odds),
                        potentialWin: bet.potentialWin || (bet.stake * parseFloat(bet.odds)),
                        status: 'open',
                        winnings: 0,
                        date: new Date(),
                        icon: 'fas fa-futbol',
                        source: 'betslip'
                    });
                });
            }

            // Get from sports server if available
            if (this.sportsServer) {
                const serverBets = this.sportsServer.getUserBets(userId);
                if (serverBets.success && serverBets.bets) {
                    serverBets.bets.forEach(bet => {
                        // Skip if already in betslip
                        if (!sportsBets.find(b => b.id === bet.betId)) {
                            sportsBets.push({
                                id: bet.betId,
                                gameType: 'sports',
                                gameName: bet.selections?.[0]?.league || 'Sports',
                                match: bet.selections?.[0]?.match || 'Sports Match',
                                betType: 'Match Result',
                                selection: bet.selections?.[0]?.teamName || 'Selection',
                                amount: bet.stake || 0,
                                odds: bet.totalOdds || 1,
                                potentialWin: bet.potentialWin || 0,
                                status: bet.status?.toLowerCase() || 'open',
                                winnings: bet.winnings || 0,
                                date: new Date(bet.timestamp),
                                icon: 'fas fa-futbol',
                                source: 'server'
                            });
                        }
                    });
                }
            }

            // Get from localStorage backup
            const storedSportsBets = localStorage.getItem('sportsBetHistory');
            if (storedSportsBets) {
                try {
                    const parsed = JSON.parse(storedSportsBets);
                    if (Array.isArray(parsed)) {
                        parsed.forEach(bet => {
                            if (!sportsBets.find(b => b.id === bet.id)) {
                                sportsBets.push({
                                    ...bet,
                                    date: new Date(bet.date),
                                    source: 'localStorage'
                                });
                            }
                        });
                    }
                } catch (e) {
                    console.warn('Failed to parse stored sports bets:', e);
                }
            }

        } catch (error) {
            console.error('Error getting sports bets:', error);
        }

        console.log(`📊 Found ${sportsBets.length} sports bets`);
        return sportsBets;
    }

    // Get virtual sports bets
    getVirtualSportsBets(userId) {
        const virtualBets = [];
        
        try {
            const storedVirtualBets = localStorage.getItem('virtualSportsBetHistory');
            if (storedVirtualBets) {
                const parsed = JSON.parse(storedVirtualBets);
                if (Array.isArray(parsed)) {
                    parsed.forEach(bet => {
                        virtualBets.push({
                            id: bet.id || `virtual_${Date.now()}_${Math.random()}`,
                            gameType: 'virtual',
                            gameName: 'Virtual Sports',
                            match: bet.match || 'Virtual Match',
                            betType: bet.betType || 'Match Result',
                            selection: bet.selection || 'Selection',
                            amount: bet.amount || 0,
                            odds: bet.odds || 1,
                            potentialWin: bet.potentialWin || 0,
                            status: bet.status || 'open',
                            winnings: bet.winnings || 0,
                            date: new Date(bet.date || Date.now()),
                            icon: 'fas fa-desktop',
                            source: 'virtual'
                        });
                    });
                }
            }
        } catch (error) {
            console.error('Error getting virtual sports bets:', error);
        }

        console.log(`📊 Found ${virtualBets.length} virtual sports bets`);
        return virtualBets;
    }

    // Get bingo bets
    getBingoBets(userId) {
        const bingoBets = [];
        
        try {
            const storedBingoBets = localStorage.getItem('bingoBetHistory');
            if (storedBingoBets) {
                const parsed = JSON.parse(storedBingoBets);
                if (Array.isArray(parsed)) {
                    parsed.forEach(bet => {
                        bingoBets.push({
                            id: bet.id || `bingo_${Date.now()}_${Math.random()}`,
                            gameType: 'bingo',
                            gameName: bet.gameType || 'Bingo',
                            match: bet.roomName || 'Bingo Room',
                            betType: bet.betType || 'Card Purchase',
                            selection: bet.cardNumber || 'Card',
                            amount: bet.amount || 0,
                            odds: bet.odds || 1,
                            potentialWin: bet.potentialWin || 0,
                            status: bet.status || 'open',
                            winnings: bet.winnings || 0,
                            date: new Date(bet.date || Date.now()),
                            icon: 'fas fa-th',
                            source: 'bingo'
                        });
                    });
                }
            }
        } catch (error) {
            console.error('Error getting bingo bets:', error);
        }

        console.log(`📊 Found ${bingoBets.length} bingo bets`);
        return bingoBets;
    }

    // Get casino game bets (Plinko, Spin Win, etc.)
    getCasinoBets(userId) {
        const casinoBets = [];
        
        try {
            // Plinko bets
            const storedPlinkoBets = localStorage.getItem('plinkoBetHistory');
            if (storedPlinkoBets) {
                const parsed = JSON.parse(storedPlinkoBets);
                if (Array.isArray(parsed)) {
                    parsed.forEach(bet => {
                        casinoBets.push({
                            id: bet.id || `plinko_${Date.now()}_${Math.random()}`,
                            gameType: 'casino',
                            gameName: 'Plinko',
                            match: `Round #${bet.round || Math.floor(Math.random() * 1000)}`,
                            betType: bet.riskLevel || 'Medium Risk',
                            selection: bet.dropPosition || 'Center Drop',
                            amount: bet.amount || 0,
                            odds: bet.multiplier || 1,
                            potentialWin: bet.potentialWin || 0,
                            status: bet.status || 'completed',
                            winnings: bet.winnings || 0,
                            date: new Date(bet.date || Date.now()),
                            icon: 'fas fa-coins',
                            source: 'plinko'
                        });
                    });
                }
            }

            // Spin Win bets
            const storedSpinBets = localStorage.getItem('spinWinBetHistory');
            if (storedSpinBets) {
                const parsed = JSON.parse(storedSpinBets);
                if (Array.isArray(parsed)) {
                    parsed.forEach(bet => {
                        casinoBets.push({
                            id: bet.id || `spin_${Date.now()}_${Math.random()}`,
                            gameType: 'casino',
                            gameName: 'Spin Win',
                            match: `Spin #${bet.spinNumber || Math.floor(Math.random() * 1000)}`,
                            betType: 'Wheel Spin',
                            selection: bet.selectedNumber || 'Random',
                            amount: bet.amount || 0,
                            odds: bet.multiplier || 1,
                            potentialWin: bet.potentialWin || 0,
                            status: bet.status || 'completed',
                            winnings: bet.winnings || 0,
                            date: new Date(bet.date || Date.now()),
                            icon: 'fas fa-circle-notch',
                            source: 'spinwin'
                        });
                    });
                }
            }

        } catch (error) {
            console.error('Error getting casino bets:', error);
        }

        console.log(`📊 Found ${casinoBets.length} casino bets`);
        return casinoBets;
    }

    // Save bet to appropriate storage
    saveBet(bet) {
        try {
            const storageKey = `${bet.gameType}BetHistory`;
            let existingBets = [];
            
            const stored = localStorage.getItem(storageKey);
            if (stored) {
                existingBets = JSON.parse(stored);
            }
            
            existingBets.push({
                ...bet,
                date: bet.date.toISOString()
            });
            
            // Keep only last 100 bets per game type
            if (existingBets.length > 100) {
                existingBets = existingBets.slice(-100);
            }
            
            localStorage.setItem(storageKey, JSON.stringify(existingBets));
            console.log(`✅ Bet saved to ${storageKey}`);
        } catch (error) {
            console.error('Error saving bet:', error);
        }
    }

    // Add method to save sports bet when placed
    onSportsBetPlaced(betData) {
        const bet = {
            id: betData.id,
            gameType: 'sports',
            gameName: betData.matchInfo?.league || 'Sports',
            match: betData.matchInfo?.match || betData.teamName,
            betType: 'Match Result',
            selection: betData.teamName,
            amount: betData.stake,
            odds: parseFloat(betData.odds),
            potentialWin: betData.potentialWin,
            status: 'open',
            winnings: 0,
            date: new Date(),
            icon: 'fas fa-futbol',
            source: 'live'
        };
        
        this.saveBet(bet);
        
        // Add to current bets array if bet history is loaded
        if (this.bets) {
            this.bets.unshift(bet);
            // Refresh current view
            const activeSubTab = document.querySelector('.sub-tab.active');
            if (activeSubTab) {
                this.loadBetsByType(activeSubTab.dataset.subtab);
            }
        }
    }

    // Load bets by type (won, lose, open)
    loadBetsByType(type) {
        let filteredBets = this.bets.filter(bet => {
            // Filter by status
            if (type === 'lose') return bet.status === 'lost';
            if (type === 'won') return bet.status === 'won';
            if (type === 'open') return bet.status === 'open';
            return false;
        });

        // Remove simulated/demo data from won and lose tabs
        if (type === 'won' || type === 'lose') {
            filteredBets = filteredBets.filter(bet => 
                bet.source !== 'demo' && 
                bet.source !== 'simulated' && 
                !bet.id.startsWith('DEMO') &&
                !bet.id.startsWith('SAMPLE')
            );
        }

        // Apply additional filters
        if (this.currentFilter.game !== 'all') {
            filteredBets = filteredBets.filter(bet => bet.gameType === this.currentFilter.game);
        }

        if (this.currentFilter.period !== 'all') {
            const now = new Date();
            const periodDays = {
                '7days': 7,
                '30days': 30,
                '90days': 90
            };
            
            if (periodDays[this.currentFilter.period]) {
                const cutoffDate = new Date(now.getTime() - (periodDays[this.currentFilter.period] * 24 * 60 * 60 * 1000));
                filteredBets = filteredBets.filter(bet => new Date(bet.date) >= cutoffDate);
            }
        }

        // Sort by date (newest first)
        filteredBets.sort((a, b) => new Date(b.date) - new Date(a.date));

        this.displayBets(filteredBets, type);
    }

    // Display bets in the UI
    displayBets(bets, type) {
        const listId = type === 'lose' ? 'loseBetsList' : `${type}BetsList`;
        const betsList = document.getElementById(listId);
        
        if (!betsList) return;

        // Update summary statistics
        this.updateSummaryStats(bets, type);

        if (bets.length === 0) {
            const emptyStateMessages = {
                won: { icon: 'fas fa-trophy', title: 'No winning bets yet', subtitle: 'Your winning bets will appear here' },
                lose: { icon: 'fas fa-times-circle', title: 'No losing bets yet', subtitle: 'Your losing bets will appear here' },
                open: { icon: 'fas fa-clock', title: 'No open bets', subtitle: 'Your pending bets will appear here' }
            };

            const message = emptyStateMessages[type];
            betsList.innerHTML = `
                <div class="empty-state">
                    <i class="${message.icon}"></i>
                    <p>${message.title}</p>
                    <small>${message.subtitle}</small>
                </div>
            `;
            return;
        }

        const betsHTML = bets.map(bet => this.createBetItemHTML(bet)).join('');
        betsList.innerHTML = betsHTML;
    }

    // Update summary statistics
    updateSummaryStats(bets, type) {
        if (type === 'won') {
            const totalWinnings = bets.reduce((sum, bet) => sum + bet.winnings, 0);
            const totalStaked = bets.reduce((sum, bet) => sum + bet.amount, 0);
            const totalProfit = totalWinnings - totalStaked;

            document.getElementById('wonBetsCount').textContent = bets.length;
            document.getElementById('totalWinnings').textContent = `${totalWinnings} ETB`;
            document.getElementById('totalProfit').textContent = `${totalProfit >= 0 ? '+' : ''}${totalProfit} ETB`;
            
            // Color code profit/loss
            const profitElement = document.getElementById('totalProfit');
            profitElement.style.color = totalProfit >= 0 ? '#28a745' : '#dc3545';
        } else if (type === 'lose') {
            const totalLosses = bets.reduce((sum, bet) => sum + bet.amount, 0);
            const avgLoss = bets.length > 0 ? (totalLosses / bets.length).toFixed(2) : 0;

            document.getElementById('loseBetsCount').textContent = bets.length;
            document.getElementById('totalLosses').textContent = `${totalLosses} ETB`;
            document.getElementById('avgLossAmount').textContent = `${avgLoss} ETB`;
        } else if (type === 'open') {
            const totalStaked = bets.reduce((sum, bet) => sum + bet.amount, 0);
            const potentialWinnings = bets.reduce((sum, bet) => sum + bet.potentialWin, 0);

            document.getElementById('openBetsCount').textContent = bets.length;
            document.getElementById('totalStaked').textContent = `${totalStaked} ETB`;
            document.getElementById('potentialWinnings').textContent = `${potentialWinnings} ETB`;
        }
    }

    // Create HTML for a single bet item
    createBetItemHTML(bet) {
        const statusClass = bet.status === 'lost' ? 'lost' : bet.status;
        const formattedDate = bet.date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });

        // Generate ticket ID if not exists
        const ticketId = bet.ticketId || `TKT${bet.id.slice(-6)}`;
        
        // Calculate profit/loss for display
        let resultText = '';
        let resultClass = '';
        if (bet.status === 'won') {
            const profit = bet.winnings - bet.amount;
            resultText = `+${profit} ETB`;
            resultClass = 'bet-winnings';
        } else if (bet.status === 'lost') {
            resultText = `-${bet.amount} ETB`;
            resultClass = 'bet-loss';
        } else {
            resultText = `${bet.potentialWin} ETB`;
            resultClass = '';
        }

        return `
            <div class="bet-item" data-bet-id="${bet.id}" onclick="betHistoryManager.showBetDetails('${bet.id}')">
                <div class="bet-item-header">
                    <div class="bet-game-type">
                        <i class="${bet.icon}"></i>
                        <span>${bet.gameName}</span>
                    </div>
                    <div class="bet-status ${statusClass}">${bet.status}</div>
                </div>
                
                <!-- Bet IDs Section -->
                <div class="bet-ids-section">
                    <div class="bet-id-item">
                        <span class="id-label">Bet ID:</span>
                        <span class="id-value">${bet.id}</span>
                    </div>
                    <div class="bet-id-item">
                        <span class="id-label">Ticket ID:</span>
                        <span class="id-value">${ticketId}</span>
                    </div>
                </div>
                
                <!-- Event Information -->
                <div class="bet-event-info">
                    <div class="event-title">
                        <i class="fas fa-calendar-alt"></i>
                        <strong>Event: ${bet.match}</strong>
                    </div>
                    <div class="event-details">
                        ${bet.betType}: <span class="selection-highlight">${bet.selection}</span>
                    </div>
                </div>
                
                <div class="bet-details">
                    <div class="bet-detail">
                        <span class="bet-detail-label">Stake</span>
                        <span class="bet-detail-value bet-amount">${bet.amount} ETB</span>
                    </div>
                    <div class="bet-detail">
                        <span class="bet-detail-label">Odds</span>
                        <span class="bet-detail-value">${bet.odds}</span>
                    </div>
                    <div class="bet-detail">
                        <span class="bet-detail-label">${bet.status === 'open' ? 'Potential Win' : (bet.status === 'won' ? 'Profit' : 'Loss')}</span>
                        <span class="bet-detail-value ${resultClass}">${resultText}</span>
                    </div>
                </div>
                
                <div class="bet-date">
                    <i class="fas fa-clock"></i> ${formattedDate}
                    ${bet.status === 'open' ? '<span style="color: var(--accent-primary); margin-left: 8px;"><i class="fas fa-circle" style="font-size: 6px;"></i> Live</span>' : ''}
                    <span class="bet-detail-link" style="color: var(--accent-primary); margin-left: 8px; cursor: pointer;">
                        <i class="fas fa-info-circle"></i> Details
                    </span>
                </div>
            </div>
        `;
    }

    // Show bet details modal
    showBetDetails(betId) {
        const bet = this.bets.find(b => b.id === betId);
        if (!bet) return;

        // Generate ticket ID if not exists
        const ticketId = bet.ticketId || `TKT${bet.id.slice(-6)}`;

        const modal = document.createElement('div');
        modal.className = 'bet-detail-modal compact-modal';
        modal.innerHTML = `
            <div class="bet-detail-overlay" onclick="this.parentElement.remove()"></div>
            <div class="bet-detail-content compact-content">
                <div class="bet-detail-header compact-header">
                    <h3><i class="${bet.icon}"></i> Ticket Details</h3>
                    <button class="close-btn" onclick="betHistoryManager.closeBetDetails()">✕</button>
                </div>
                
                <div class="bet-detail-body compact-body">
                    <!-- Ticket Information -->
                    <div class="ticket-info-section">
                        <div class="ticket-ids">
                            <div class="ticket-id-item">
                                <span class="id-label">Bet ID:</span>
                                <span class="id-value">${bet.id}</span>
                            </div>
                            <div class="ticket-id-item">
                                <span class="id-label">Ticket ID:</span>
                                <span class="id-value">${ticketId}</span>
                            </div>
                        </div>
                    </div>
                
                    <!-- Event Summary -->
                    <div class="event-summary">
                        <div class="event-title">${bet.match}</div>
                        <div class="event-details">
                            <span class="game-type">${bet.gameName}</span>
                            <span class="bet-type">${bet.betType}</span>
                        </div>
                        ${bet.selections && bet.selections.length > 1 ? `
                            <!-- Multiple Selections -->
                            <div class="multiple-selections">
                                <div class="selections-header">
                                    <span class="selections-label">Selections (${bet.selections.length}):</span>
                                </div>
                                <div class="selections-list">
                                    ${bet.selections.map((selection, index) => `
                                        <div class="selection-item">
                                            <div class="selection-match">${selection.match}</div>
                                            <div class="selection-details">
                                                <span class="selection-choice">${selection.selection}</span>
                                                <span class="selection-odds">@ ${selection.odds}</span>
                                            </div>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
                        ` : `
                            <!-- Single Selection -->
                            <div class="selection-info">
                                <span class="selection-label">Selection:</span>
                                <span class="selection-value">${bet.selection}</span>
                            </div>
                        `}
                    </div>
                    
                    <!-- Bet Summary -->
                    <div class="bet-summary-compact">
                        <div class="summary-row">
                            <div class="summary-item">
                                <span class="summary-label">Stake</span>
                                <span class="summary-value">${bet.amount} ETB</span>
                            </div>
                            <div class="summary-item">
                                <span class="summary-label">Total Odds</span>
                                <span class="summary-value">${bet.odds}</span>
                            </div>
                        </div>
                        <div class="summary-row">
                            <div class="summary-item">
                                <span class="summary-label">Status</span>
                                <span class="summary-value bet-status ${bet.status === 'lost' ? 'lost' : bet.status}">${bet.status.toUpperCase()}</span>
                            </div>
                            <div class="summary-item">
                                <span class="summary-label">${bet.status === 'won' ? 'Winnings' : (bet.status === 'lost' ? 'Loss' : 'Potential')}</span>
                                <span class="summary-value ${bet.status === 'won' ? 'win-amount' : (bet.status === 'lost' ? 'loss-amount' : 'potential-amount')}">${bet.status === 'won' ? bet.winnings : (bet.status === 'lost' ? bet.amount : bet.potentialWin)} ETB</span>
                            </div>
                        </div>
                    </div>
                    
                    <!-- Date and Time -->
                    <div class="bet-timestamp">
                        <i class="fas fa-clock"></i>
                        <span>${bet.date.toLocaleString()}</span>
                    </div>
                </div>
                
                <div class="bet-detail-footer compact-footer">
                    ${bet.status === 'open' ? '<button class="btn-track" onclick="betHistoryManager.trackBet(\'' + bet.id + '\')"><i class="fas fa-eye"></i> Track</button>' : ''}
                    <button class="btn-close" onclick="betHistoryManager.closeBetDetails()">Close</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        
        // Add click outside to close
        modal.querySelector('.bet-detail-overlay').addEventListener('click', () => {
            this.closeBetDetails();
        });
        
        // Add escape key to close
        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                this.closeBetDetails();
                document.removeEventListener('keydown', handleEscape);
            }
        };
        document.addEventListener('keydown', handleEscape);
    }

    // Close bet details modal with animation
    closeBetDetails() {
        const modal = document.querySelector('.bet-detail-modal');
        if (modal) {
            modal.classList.add('closing');
            setTimeout(() => {
                modal.remove();
            }, 200);
        }
    }

    // Track bet (for open bets)
    trackBet(betId) {
        const bet = this.bets.find(b => b.id === betId);
        if (!bet) return;

        // Navigate to appropriate game page based on bet type
        if (bet.gameType === 'sports') {
            window.location.hash = '#/sports';
        } else if (bet.gameType === 'virtual') {
            window.location.hash = '#/virtual-sports';
        } else if (bet.gameType === 'bingo') {
            window.location.hash = '#/ptop-game';
        } else if (bet.gameType === 'casino') {
            if (bet.gameName.toLowerCase().includes('plinko')) {
                window.location.hash = '#/plinko';
            } else if (bet.gameName.toLowerCase().includes('spin')) {
                window.location.hash = '#/spin-win';
            }
        }

        // Close modal
        document.querySelector('.bet-detail-modal')?.remove();
        
        // Show notification
        if (typeof showNotification === 'function') {
            showNotification('🎯 Tracking Bet', `Navigated to ${bet.gameName} to track your bet`, 'info');
        }
    }

    // Refresh open bets
    refreshOpenBets() {
        console.log('Refreshing open bets...');
        // In a real app, this would fetch fresh data from the server
        this.loadBetsByType('open');
        
        // Show refresh animation
        const refreshBtn = document.querySelector('.refresh-btn i');
        if (refreshBtn) {
            refreshBtn.style.animation = 'spin 1s linear';
            setTimeout(() => {
                refreshBtn.style.animation = '';
            }, 1000);
        }
    }

    // Apply filters
    applyFilters(gameFilter, periodFilter) {
        this.currentFilter = { game: gameFilter, period: periodFilter };
        // Re-load current tab with filters
        const activeSubTab = document.querySelector('.sub-tab.active');
        if (activeSubTab) {
            const type = activeSubTab.dataset.subtab;
            this.loadBetsByType(type);
        }
    }
}

// Initialize bet history manager
const betHistoryManager = new BetHistoryManager();
window.betHistoryManager = betHistoryManager;

// Setup filter event listeners when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    // Add event listeners for filter dropdowns
    setTimeout(() => {
        const filterSelects = document.querySelectorAll('.bet-filters .filter-select');
        filterSelects.forEach(select => {
            select.addEventListener('change', () => {
                const gameFilter = document.querySelector('.bet-filters .filter-select:first-child')?.value || 'all';
                const periodFilter = document.querySelector('.bet-filters .filter-select:last-child')?.value || '7days';
                betHistoryManager.applyFilters(gameFilter, periodFilter);
            });
        });
    }, 1000); // Delay to ensure DOM is fully loaded
});

// Add CSS animation for refresh button
const style = document.createElement('style');
style.textContent = `
    @keyframes spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
    }
`;
document.head.appendChild(style);

console.log('✅ Bet History Manager initialized');