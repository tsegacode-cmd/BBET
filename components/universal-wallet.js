// Universal Wallet System - Real User Balance Across All Pages
console.log('💰 Universal Wallet System loading...');

// Global wallet state
window.universalWallet = {
    balance: 0,
    visible: (() => {
        try {
            const storageValue = sessionStorage.getItem('walletBalanceVisible');
            if (storageValue === 'true' || storageValue === 'false') return storageValue === 'true';
        } catch (error) {}
        try {
            const storageValue = localStorage.getItem('walletBalanceVisible');
            if (storageValue === 'true' || storageValue === 'false') return storageValue === 'true';
        } catch (error) {}
        return true;
    })(),
    initialized: false,
    
    // Initialize wallet from logged-in user
    init: function() {
        if (this.initialized) return;
        
        const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        
        if (isLoggedIn && currentUser.username) {
            // Use real user balance from database
            this.balance = parseFloat(currentUser.balance) || 0;
            console.log('✅ Wallet initialized with user balance:', this.balance, 'ETB');
        } else {
            // User not logged in
            this.balance = 0;
            console.log('⚠️ User not logged in - wallet balance set to 0');
        }
        
        this.initialized = true;
        this.updateAllDisplays();
    },
    
    // Get current balance
    getBalance: function() {
        if (!this.initialized) this.init();
        return this.balance;
    },

    formatBalance: function(balance, visible) {
        const formatted = Number(balance).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
        const visibleValue = visible ? formatted : formatted.replace(/\d/g, '•');
        return 'ETB ' + visibleValue;
    },
    
    // Update balance (and sync to localStorage)
    setBalance: function(newBalance) {
        this.balance = parseFloat(newBalance) || 0;
        
        // Update currentUser in localStorage
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        if (currentUser.username) {
            currentUser.balance = this.balance;
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
        }
        
        this.updateAllDisplays();
        console.log('💰 Balance updated:', this.balance, 'ETB');
    },
    
    // Deduct amount from balance
    deduct: function(amount) {
        const deductAmount = parseFloat(amount) || 0;
        if (deductAmount <= 0) return false;
        
        if (this.balance >= deductAmount) {
            this.setBalance(this.balance - deductAmount);
            return true;
        }
        return false;
    },
    
    // Add amount to balance
    add: function(amount) {
        const addAmount = parseFloat(amount) || 0;
        if (addAmount <= 0) return false;
        
        this.setBalance(this.balance + addAmount);
        return true;
    },
    
    // Update all wallet displays on the page
    updateAllDisplays: function() {
        // Update navigation wallet
        const navBalanceElement = document.getElementById('navBalanceAmount');
        if (navBalanceElement) {
            navBalanceElement.textContent = this.formatBalance(this.balance, this.visible);
        }
        
        // Update any other wallet displays (for game pages)
        const walletElements = document.querySelectorAll('[data-wallet-display], #universalWalletDisplay, .user-balance');
        walletElements.forEach(element => {
            element.textContent = this.formatBalance(this.balance, this.visible);
        });

        const walletAmountElement = document.getElementById('walletAmount');
        if (walletAmountElement) {
            walletAmountElement.textContent = this.visible
                ? Number(this.balance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : this.formatBalance(this.balance, false).replace(/^ETB\s+/, '');
        }

        const legacyWalletElement = document.getElementById('walletBalance');
        if (legacyWalletElement) {
            legacyWalletElement.textContent = this.formatBalance(this.balance, this.visible).replace(/^ETB\s+/, '');
        }

        // Update balance displays with class 'balance-amount'
        const balanceElements = document.querySelectorAll('.balance-amount');
        balanceElements.forEach(element => {
            element.textContent = this.formatBalance(this.balance, this.visible);
        });
    },
    
    // Toggle visibility
    toggleVisibility: function() {
        if (typeof window.setWalletVisibility === 'function') {
            return window.setWalletVisibility(!this.visible);
        }

        this.visible = !this.visible;
        try { sessionStorage.setItem('walletBalanceVisible', String(this.visible)); } catch (error) {}
        try { localStorage.setItem('walletBalanceVisible', String(this.visible)); } catch (error) {}
        this.updateAllDisplays();
        window.navBalanceVisible = this.visible;
        window.balanceVisible = this.visible;
        
        const toggleBtn = document.getElementById('navBalanceToggle');
        if (toggleBtn) {
            if (this.visible) {
                toggleBtn.innerHTML = '🙈';
                toggleBtn.style.background = 'rgba(255, 99, 71, 0.2)';
                toggleBtn.style.borderColor = 'rgba(255, 99, 71, 0.3)';
                toggleBtn.style.color = '#FF6347';
            } else {
                toggleBtn.innerHTML = '👁';
                toggleBtn.style.background = 'rgba(255, 215, 0, 0.2)';
                toggleBtn.style.borderColor = 'rgba(255, 215, 0, 0.3)';
                toggleBtn.style.color = '#FFD700';
            }
        }
    },
    
    // Refresh balance from server (for future API integration)
    refresh: async function() {
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        if (!currentUser.id) return;
        
        try {
            const response = await fetch('/api/auth.php?action=getProfile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: currentUser.id })
            });
            
            const data = await response.json();
            if (data.success && data.user) {
                this.setBalance(data.user.balance);
                console.log('🔄 Balance refreshed from server:', this.balance, 'ETB');
            }
        } catch (error) {
            console.error('❌ Error refreshing balance:', error);
        }
    }
};

window.formatWalletBalance = function(balance, visible) {
    const shouldShow = typeof visible === 'boolean' ? visible : Boolean(window.navBalanceVisible);
    return window.universalWallet.formatBalance(balance, shouldShow);
};

// Global toggle function for navigation
window.toggleNavBalance = function() {
    window.universalWallet.toggleVisibility();
};

// Initialize on page load
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
        window.universalWallet.init();
    });
} else {
    window.universalWallet.init();
}

// Listen for login/logout events
window.addEventListener('storage', function(e) {
    if (e.key === 'currentUser' || e.key === 'isLoggedIn') {
        window.universalWallet.initialized = false;
        window.universalWallet.init();
    }
});

console.log('✅ Universal Wallet System ready');
