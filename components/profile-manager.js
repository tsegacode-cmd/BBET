// Profile Data Manager - Load and save profile data from database
console.log('👤 Profile Manager loading...');

// Same origin as the page, so the profile also loads over the LAN address instead
// of failing whenever the site is not reached through localhost:3000.
const PROFILE_API_URL = window.location.protocol === 'file:' ? 'http://localhost:3000' : window.location.origin;

window.profileManager = {
    // Show profile popup - uses the static overlay from index.html
    showProfilePopup() {
        // Try global openProfilePopup first (uses static overlay in index.html)
        if (window.openProfilePopup) {
            window.openProfilePopup();
            return;
        }

        // Fallback: wait for static overlay to be available
        let attempts = 0;
        const maxAttempts = 50; // 5 seconds max wait
        const checkOverlay = setInterval(() => {
            attempts++;
            const profileOverlay = document.getElementById('profileOverlay');
            if (profileOverlay && window.openProfilePopup) {
                clearInterval(checkOverlay);
                window.openProfilePopup();
            } else if (attempts >= maxAttempts) {
                clearInterval(checkOverlay);
                console.error('❌ Profile overlay not found after waiting');
            }
        }, 100);
    },
    
    // Load user profile from database
    async loadProfile(userId) {
        try {
            const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
            if (!token) throw new Error('Sign in to load your profile.');
            const response = await fetch(`${PROFILE_API_URL}/api/profile/me`, {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
            });
            const data = await response.json();
            
            if (response.ok && data.success && data.user && Number(data.user.id) === Number(userId)) {
                console.log('✅ Profile loaded from database:', data.user);
                
                const currentUser = JSON.parse(
                    sessionStorage.getItem('currentUser') ||
                    localStorage.getItem('currentUser') ||
                    '{}'
                );
                Object.assign(currentUser, data.user);
                localStorage.setItem('currentUser', JSON.stringify(currentUser));
                if (sessionStorage.getItem('currentUser')) {
                    sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                }
                
                return { success: true, user: data.user };
            } else {
                throw new Error(data.message || `Could not load profile (HTTP ${response.status}).`);
            }
        } catch (error) {
            console.error('Could not load profile from PostgreSQL:', error);
            return { success: false, message: error.message };
        }
    },
    
    // Load transaction history from database
    async loadTransactions(userId, limit = 50) {
        try {
            const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
            const response = await fetch(`${PROFILE_API_URL}/api/game/transactions/${userId}?limit=${limit}`, {
                credentials: 'same-origin',
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            const data = await response.json();
            
            if (response.ok && data.success && Array.isArray(data.transactions)) {
                console.log(`✅ Loaded ${data.transactions.length} transactions from database`);
                return { success: true, transactions: data.transactions };
            } else {
                return {
                    success: false,
                    transactions: [],
                    message: data.message || `Could not load transactions (HTTP ${response.status}).`
                };
            }
        } catch (error) {
            console.error('Could not load transactions from server:', error);
            return { success: false, transactions: [], message: error.message, offline: true };
        }
    },
    
    // Update profile information
    async updateProfile(userId, profileData) {
        console.log('📤 [PROFILE MANAGER] Updating profile for user:', userId);
        console.log('📤 [PROFILE MANAGER] Data:', profileData);
        
        try {
            const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
            if (!token) throw new Error('Sign in to update profile information.');
            const response = await fetch(`${PROFILE_API_URL}/api/auth/update-profile`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    userId: userId,
                    ...profileData
                })
            });
            
            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.message || `Could not update profile (HTTP ${response.status}).`);
            }
            
            console.log('📥 [PROFILE MANAGER] Server response:', data);
            
            console.log('✅ [PROFILE MANAGER] Profile updated in PostgreSQL');
            const currentUser = JSON.parse(
                sessionStorage.getItem('currentUser') ||
                localStorage.getItem('currentUser') ||
                '{}'
            );
            if (data.user) Object.assign(currentUser, data.user);
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
            if (sessionStorage.getItem('currentUser')) {
                sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
            }
            return { success: true, user: data.user };
        } catch (error) {
            console.error('Could not save profile information to PostgreSQL:', error);
            return { success: false, message: error.message };
        }
    },
    
    // Populate profile popup with data
    async populateProfilePopup() {
        let currentUser = {};
        try {
            currentUser = JSON.parse(localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser') || '{}');
        } catch (error) {
            console.error('Could not read the signed-in player profile:', error);
        }
        
        if (!currentUser.id) {
            console.error('❌ No user logged in');
            return;
        }
        
        // Load fresh data from server
        const profileResult = await this.loadProfile(currentUser.id);
        if (!profileResult.success || !profileResult.user) {
            const username = document.getElementById('profileUsername');
            const email = document.getElementById('profileEmail');
            const balance = document.getElementById('profileBalance');
            const mobileBalance = document.getElementById('mobileProfileBalance');
            if (username) username.textContent = 'Unavailable';
            if (email) email.textContent = profileResult.message || 'Could not load profile from PostgreSQL.';
            if (balance) balance.textContent = 'Unavailable';
            if (mobileBalance) mobileBalance.textContent = 'Unavailable';
            return;
        }
        const userData = profileResult.user;
        
        // Update profile header
        const avatarLetter = document.getElementById('profileAvatarLetter');
        const username = document.getElementById('profileUsername');
        const email = document.getElementById('profileEmail');
        
        if (avatarLetter) avatarLetter.textContent = userData.username.charAt(0).toUpperCase();
        if (username) username.textContent = userData.username;
        if (email) email.textContent = userData.email || 'No email';
        const depositCurrentPhone = document.getElementById('depositCurrentPhone');
        if (depositCurrentPhone) {
            depositCurrentPhone.textContent = userData.phone || userData.phoneNumber ||
                userData.mobile || userData.mobile_number || userData.phone_number ||
                'Phone number unavailable';
        }
        
        // Update profile info section
        const infoUsername = document.getElementById('profileInfoUsername');
        const infoEmail = document.getElementById('profileInfoEmail');
        const infoCreated = document.getElementById('profileInfoCreated');
        
        if (infoUsername) infoUsername.textContent = userData.username;
        if (infoEmail) infoEmail.textContent = userData.email || 'No email';
        if (infoCreated) {
            const createdDate = userData.created_at || userData.createdAt || new Date().toISOString();
            const date = new Date(createdDate);
            infoCreated.textContent = date.toLocaleDateString('en-US', { 
                year: 'numeric', 
                month: 'long', 
                day: 'numeric' 
            });
        }
        
        // Load optional profile fields
        const cityInput = document.getElementById('profileCity');
        const addressInput = document.getElementById('profileAddress');
        const bankInput = document.getElementById('profileBankAccount');
        const walletInput = document.getElementById('profileWalletAccount');
        
        if (cityInput) cityInput.value = userData.city || '';
        if (addressInput) addressInput.value = userData.address || '';
        if (bankInput) bankInput.value = userData.bank_account || '';
        if (walletInput) walletInput.value = userData.wallet_account || '';
        
        // Keep account balances masked until the player explicitly reveals them.
        window.actualBalance = userData.balance || 0;
        if (typeof window.balanceVisible !== 'boolean') {
            try {
                const savedVisibility = sessionStorage.getItem('walletBalanceVisible') || localStorage.getItem('walletBalanceVisible');
                window.balanceVisible = savedVisibility === 'true';
            } catch (error) { window.balanceVisible = false; }
        }
        const balanceElement = document.getElementById('profileBalance');
        const mobileBalanceElement = document.getElementById('mobileProfileBalance');
        const toggleBtn = document.getElementById('balanceToggleBtn');
        const mobileToggleBtn = document.getElementById('mobileBalanceToggleBtn');
        const maskedBalance = window.universalWallet
            ? window.universalWallet.formatBalance(window.actualBalance, false)
            : '••••• ETB';
        if (balanceElement) {
            balanceElement.textContent = window.balanceVisible ? Number(window.actualBalance).toFixed(2) + ' ETB' : maskedBalance;
        }
        if (mobileBalanceElement) {
            mobileBalanceElement.textContent = window.balanceVisible ? Number(window.actualBalance).toFixed(2) + ' ETB' : maskedBalance;
        }
        const visibilityLabel = window.balanceVisible ? '👁️‍🗨️ Hide' : '👁️ Show';
        if (toggleBtn) toggleBtn.innerHTML = visibilityLabel;
        if (mobileToggleBtn) mobileToggleBtn.innerHTML = visibilityLabel;
        const visibleMain = window.balanceVisible ? Number(window.actualBalance).toFixed(2) + ' ETB' : maskedBalance;
        const bonusBalance = Number(userData.bonus_balance) || 0;
        const maskedBonus = window.universalWallet
            ? window.universalWallet.formatBalance(bonusBalance, false)
            : '••••• ETB';
        const walletValuesVisible = Boolean(window.universalWallet && window.universalWallet.visible);
        const formatWalletCounter = value => {
            const formatted = Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
            if (walletValuesVisible) return formatted;
            let hiddenDigits = 0;
            const maskCount = Math.ceil((formatted.match(/\d/g) || []).length / 2);
            return formatted.replace(/\d/g, digit => hiddenDigits++ < maskCount ? '•' : digit);
        };
        const walletBreakdown = {
            profileBonusBalance: walletValuesVisible ? `${bonusBalance.toFixed(2)} ETB` : maskedBonus,
            profileCoinBalance: formatWalletCounter(userData.coins),
            profileTicketBalance: formatWalletCounter(userData.tickets),
            profileSpinBalance: formatWalletCounter(userData.spins)
        };
        Object.entries(walletBreakdown).forEach(([id, value]) => {
            const element = document.getElementById(id);
            if (element) element.textContent = value;
        });
        this.attachWalletExchangeForm();
        ['depositMainBalance', 'withdrawMainBalance', 'withdrawAvailableBalance'].forEach(id => {
            const element = document.getElementById(id);
            if (element) element.textContent = visibleMain;
        });
        ['depositBonusBalance', 'withdrawBonusBalance'].forEach(id => {
            const element = document.getElementById(id);
            element.textContent = window.balanceVisible ? `${bonusBalance.toFixed(2)} ETB` : maskedBonus;
        });
        await Promise.all([
            this.loadWalletBalances(),
            this.loadAndDisplayTransactions(userData.id)
        ]);
        
        console.log('✅ Profile popup populated with database data');
    },

    formatPopupWalletValue(value, decimals = 0) {
        const formatted = Number(value || 0).toLocaleString(undefined, {
            minimumFractionDigits: decimals,
            maximumFractionDigits: 2
        });
        if (window.universalWallet && window.universalWallet.visible) return formatted;
        let hiddenDigits = 0;
        const maskCount = Math.ceil((formatted.match(/\d/g) || []).length / 2);
        return formatted.replace(/\d/g, digit => hiddenDigits++ < maskCount ? '•' : digit);
    },

    renderPopupWalletBalances(balances) {
        const format = (value, decimals) => `${this.formatPopupWalletValue(value, decimals)}${decimals ? ' ETB' : ''}`;
        const values = {
            profileBalance: format(balances.balance, 2),
            mobileProfileBalance: format(balances.balance, 2),
            profileBonusBalance: format(balances.bonus_balance, 2),
            profileCoinBalance: this.formatPopupWalletValue(balances.coins),
            profileTicketBalance: this.formatPopupWalletValue(balances.tickets),
            profileSpinBalance: this.formatPopupWalletValue(balances.spins),
            depositMainBalance: format(balances.balance, 2),
            withdrawMainBalance: format(balances.balance, 2),
            withdrawAvailableBalance: format(balances.balance, 2),
            depositBonusBalance: format(balances.bonus_balance, 2),
            withdrawBonusBalance: format(balances.bonus_balance, 2)
        };
        Object.entries(values).forEach(([id, value]) => {
            const element = document.getElementById(id);
            if (element) element.textContent = value;
        });
        window.actualBalance = Number(balances.balance) || 0;
        for (const storage of [sessionStorage, localStorage]) {
            for (const key of ['currentUser', 'kasaGamesUser']) {
                try {
                    const user = JSON.parse(storage.getItem(key) || 'null');
                    if (!user) continue;
                    Object.assign(user, balances);
                    storage.setItem(key, JSON.stringify(user));
                } catch (error) {
                    console.warn(`Could not synchronize ${key} from the server wallet:`, error);
                }
            }
        }
        if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
        window.dispatchEvent(new Event('walletUpdated'));
    },

    async loadWalletBalances() {
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        const rateElement = document.getElementById('profileExchangeRate');
        if (!token) {
            if (rateElement) rateElement.textContent = 'Sign in to load wallet balances and exchange rates.';
            return;
        }
        try {
            const response = await fetch(`${PROFILE_API_URL}/api/wallet`, {
                credentials: 'same-origin',
                headers: { Authorization: `Bearer ${token}` }
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || `Wallet request failed (HTTP ${response.status})`);
            }
            this.renderPopupWalletBalances(result.balances);
            if (rateElement) {
                rateElement.textContent = `${Number(result.exchange.coins_per_etb).toLocaleString()} coins = 1 ETB · Fee ${Number(result.exchange.fee_percent)}%`;
            }
        } catch (error) {
            console.error('Could not load wallet balances in profile popup:', error);
            if (rateElement) rateElement.textContent = `Could not load wallet: ${error.message}`;
        }
    },

    attachWalletExchangeForm() {
        const form = document.getElementById('profileWalletExchangeForm');
        if (!form) return;
        const direction = document.getElementById('profileExchangeDirection');
        const amount = document.getElementById('profileExchangeAmount');
        const preview = document.getElementById('profileExchangePreview');
        const updatePreview = () => {
            if (!preview) return;
            const value = Number(amount && amount.value);
            const rateElement = document.getElementById('profileExchangeRate');
            const rateMatch = rateElement && String(rateElement.textContent || '').match(/([0-9,.]+)\s*coins\s*=\s*1\s*ETB/i);
            const coinsPerEtb = rateMatch ? Number(rateMatch[1].replace(/,/g, '')) : 1000;
            const feeMatch = rateElement && String(rateElement.textContent || '').match(/Fee\s*([0-9,.]+)%/i);
            const feePercent = feeMatch ? Number(feeMatch[1].replace(/,/g, '')) : 0;
            if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(coinsPerEtb) || coinsPerEtb <= 0) {
                preview.textContent = 'Enter an amount to calculate.';
                return;
            }
            const coinSource = direction && String(direction.value).startsWith('coins_to_');
            const grossEtb = coinSource ? value / coinsPerEtb : value;
            const feeEtb = Math.round(grossEtb * feePercent / 100 * 100) / 100;
            const credited = coinSource
                ? Math.round(Math.max(0, grossEtb - feeEtb) * 100) / 100
                : Math.round(Math.max(0, grossEtb - feeEtb) * coinsPerEtb * 100) / 100;
            preview.textContent = coinSource
                ? `You receive: ${credited.toLocaleString(undefined, { maximumFractionDigits: 2 })} ETB${feeEtb ? ` · Fee ${feeEtb.toFixed(2)} ETB` : ''}`
                : `You receive: ${credited.toLocaleString(undefined, { maximumFractionDigits: 2 })} coins${feeEtb ? ` · Fee ${feeEtb.toFixed(2)} ETB` : ''}`;
        };
        if (direction) direction.addEventListener('change', updatePreview);
        if (amount) amount.addEventListener('input', updatePreview);
        updatePreview();
        if (form.dataset.handlerAttached === 'true') return;
        form.dataset.handlerAttached = 'true';
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
            const status = document.getElementById('profileExchangeStatus');
            const button = document.getElementById('profileExchangeSubmit');
            if (!token) {
                if (status) status.textContent = 'Sign in again to exchange wallet funds.';
                return;
            }
            const requestKey = window.crypto && typeof window.crypto.randomUUID === 'function'
                ? window.crypto.randomUUID()
                : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(18, '0')}`;
            if (button) button.disabled = true;
            if (status) status.textContent = 'Processing exchange…';
            try {
                const response = await fetch(`${PROFILE_API_URL}/api/wallet/exchange`, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify({
                        direction: document.getElementById('profileExchangeDirection').value,
                        amount: Number(document.getElementById('profileExchangeAmount').value),
                        request_key: requestKey
                    })
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `Exchange failed (HTTP ${response.status})`);
                }
                this.renderPopupWalletBalances(result.balances);
                if (status) {
                    status.textContent =
                        `Exchanged ${Number(result.exchanged.source_amount).toLocaleString()} for ${Number(result.exchanged.credited_amount).toLocaleString()}. Fee: ${Number(result.exchanged.fee_etb).toFixed(2)} ETB.`;
                }
                document.getElementById('profileExchangeAmount').value = '';
                const preview = document.getElementById('profileExchangePreview');
                if (preview) preview.textContent = 'Enter an amount to calculate.';
            } catch (error) {
                console.error('Profile wallet exchange failed:', error);
                if (status) status.textContent = error.message;
            } finally {
                if (button) button.disabled = false;
            }
        });
    },
    
    // Load and display transactions in the popup
    async loadAndDisplayTransactions(userId) {
        const container = document.querySelector('#profileOverlay [data-content="transactions"] .profile-transactions-list');
        if (!container) return;

        const showMessage = message => {
            const status = document.createElement('p');
            status.className = 'profile-transactions-message';
            status.setAttribute('role', 'status');
            status.textContent = message;
            container.replaceChildren(status);
        };

        if (!userId) {
            showMessage('Sign in to view your transactions.');
            return;
        }

        showMessage('Loading your transactions…');
        const transactionsResult = await this.loadTransactions(userId, 50);
        if (!transactionsResult.success) {
            console.error('Could not load profile transactions:', transactionsResult.message);
            showMessage(`Could not load your transactions. ${transactionsResult.message || 'Please try again later.'}`);
            return;
        }

        if (transactionsResult.transactions.length === 0) {
            showMessage('No transactions have been recorded for this account yet.');
            return;
        }

        const list = document.createDocumentFragment();
        transactionsResult.transactions.forEach(transaction => {
            const item = document.createElement('article');
            item.className = 'profile-transaction-item';

            const details = document.createElement('div');
            details.className = 'profile-transaction-details';
            const title = document.createElement('strong');
            title.textContent = transaction.description ||
                String(transaction.type || transaction.transaction_type || 'Account activity').replace(/[_-]+/g, ' ');
            const date = document.createElement('span');
            const createdAt = new Date(transaction.created_at);
            date.textContent = Number.isNaN(createdAt.getTime()) ? 'Date unavailable' : createdAt.toLocaleString();
            details.append(title, date);

            const amount = document.createElement('strong');
            amount.className = 'profile-transaction-amount';
            const numericAmount = Number(transaction.amount);
            const type = String(transaction.type || transaction.transaction_type || '').toLowerCase();
            const isDebit = numericAmount < 0 || /withdraw|bet|stake|deduct|spend|donat/.test(type);
            const formattedAmount = (Number.isFinite(numericAmount) ? Math.abs(numericAmount) : 0)
                .toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            amount.dataset.direction = isDebit ? 'debit' : 'credit';
            amount.textContent = `${isDebit ? '−' : '+'}${formattedAmount} ETB`;

            const status = document.createElement('span');
            status.className = 'profile-transaction-status';
            status.textContent = transaction.status
                ? String(transaction.status).replace(/[_-]+/g, ' ')
                : type.replace(/[_-]+/g, ' ') || 'Transaction';

            const summary = document.createElement('div');
            summary.className = 'profile-transaction-summary';
            summary.append(amount, status);
            item.append(details, summary);
            list.appendChild(item);
        });

        container.replaceChildren(list);
        console.log(`✅ Displayed ${transactionsResult.transactions.length} transactions`);
    }
};

window.addEventListener('wallet-visibility-changed', event => {
    const visible = Boolean(event.detail && event.detail.visible);
    let user;
    try {
        user = JSON.parse(localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser') || 'null');
    } catch (error) {
        console.warn('Could not update profile wallet visibility:', error);
        return;
    }
    if (!user) return;
    const format = (value, decimals = 0) => {
        const formatted = Number(value || 0).toLocaleString(undefined, {
            minimumFractionDigits: decimals,
            maximumFractionDigits: 2
        });
        if (visible) return formatted;
        let hiddenDigits = 0;
        const maskCount = Math.ceil((formatted.match(/\d/g) || []).length / 2);
        return formatted.replace(/\d/g, digit => hiddenDigits++ < maskCount ? '•' : digit);
    };
    const values = {
        profileBonusBalance: `${format(user.bonus_balance, 2)} ETB`,
        profileCoinBalance: format(user.coins),
        profileTicketBalance: format(user.tickets),
        profileSpinBalance: format(user.spins)
    };
    Object.entries(values).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    });
});

console.log('✅ Profile Manager ready');
