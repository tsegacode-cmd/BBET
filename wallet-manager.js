// Wallet Manager - Updated to use Universal Wallet System
console.log('💳 Wallet Manager loaded');

// Wallet management functions - now uses universalWallet
window.walletManager = {
    getBalance: function() {
        if (window.universalWallet) {
            return window.universalWallet.getBalance();
        }
        // Fallback to localStorage if universal wallet not loaded
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        return parseFloat(currentUser.balance) || 0;
    },
    
    setBalance: function(amount) {
        if (window.universalWallet) {
            window.universalWallet.setBalance(amount);
        } else {
            // Fallback to localStorage
            const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
            currentUser.balance = parseFloat(amount) || 0;
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
        }
        this.updateDisplay();
    },
    
    deduct: function(amount) {
        if (window.universalWallet) {
            const success = window.universalWallet.deduct(amount);
            return success ? window.universalWallet.getBalance() : false;
        }
        // Fallback
        const current = this.getBalance();
        if (current >= amount) {
            const newBalance = current - amount;
            this.setBalance(newBalance);
            return newBalance;
        }
        return false;
    },
    
    add: function(amount) {
        if (window.universalWallet) {
            window.universalWallet.add(amount);
            return window.universalWallet.getBalance();
        }
        // Fallback
        const current = this.getBalance();
        const newBalance = current + amount;
        this.setBalance(newBalance);
        return newBalance;
    },
    
    updateDisplay: function() {
        if (window.universalWallet) {
            window.universalWallet.updateAllDisplays();
        }
        
        // Also update any legacy wallet elements
        const walletElement = document.getElementById('walletBalance');
        if (walletElement) {
            const balance = this.getBalance();
            if (window.universalWallet) {
                walletElement.textContent = window.universalWallet.formatBalance(balance, window.universalWallet.visible).replace(/^ETB\s+/, '');
            } else {
                const formatted = balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                const digitsToMask = Math.ceil((formatted.match(/\d/g) || []).length / 2);
                let masked = 0;
                walletElement.textContent = window.navBalanceVisible
                    ? formatted
                    : formatted.replace(/\d/g, digit => masked++ < digitsToMask ? '•' : digit);
            }
        }
    }
};

console.log('✅ Wallet Manager ready (using Universal Wallet System)');
