// Wallet Balance Loader - Updated to use Universal Wallet System
console.log('💰 Wallet Balance Loader loaded');

function formatWalletBalance(balance, visible) {
    const formatted = Number(balance).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    if (visible) return formatted;
    const digitsToMask = Math.ceil((formatted.match(/\d/g) || []).length / 2);
    let masked = 0;
    return formatted.replace(/\d/g, digit => masked++ < digitsToMask ? '•' : digit);
}

// Initialize wallet balance
function initializeWalletBalance() {
    if (window.universalWallet) {
        window.universalWallet.init();
        window.universalWallet.updateAllDisplays();
    } else {
        // Fallback for pages without universal wallet
        const walletElement = document.getElementById('walletBalance');
        if (walletElement) {
            const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
            const balance = parseFloat(currentUser.balance) || 0;
            walletElement.textContent = formatWalletBalance(balance, Boolean(window.navBalanceVisible));
        }
    }
}

// Update wallet balance
function updateWalletBalance(newBalance) {
    if (window.universalWallet) {
        window.universalWallet.setBalance(newBalance);
    } else {
        // Fallback
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        currentUser.balance = parseFloat(newBalance) || 0;
        localStorage.setItem('currentUser', JSON.stringify(currentUser));
        
        const walletElement = document.getElementById('walletBalance');
        if (walletElement) {
            walletElement.textContent = formatWalletBalance(newBalance, Boolean(window.navBalanceVisible));
        }
    }
}

// Load wallet balance on page load
document.addEventListener('DOMContentLoaded', initializeWalletBalance);

console.log('✅ Wallet Balance Loader ready (using Universal Wallet System)');
