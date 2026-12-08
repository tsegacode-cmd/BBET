// Universal Wallet Sync - DATABASE ONLY (No localStorage)
console.log('💰 Wallet Sync System loading - DATABASE ONLY MODE');

// Same origin as the page, so the wallet also works when the site is opened over
// the LAN address or on any other port. Pointing this at localhost:3000 made every
// stake fail with "Database server not running" for anyone not on that exact host.
const WALLET_API_URL = window.location.protocol === 'file:' ? 'http://localhost:3000' : window.location.origin;

// Turns a failed wallet call into something the player can act on. "Database
// server not running" was printed for every kind of failure, so a wrong port, a
// missing route and a stopped server all looked like the same instruction.
function connectionFailure(url, error) {
    console.error('❌ Wallet request failed:', url, error);
    return {
        success: false,
        message: 'Cannot reach the server at ' + WALLET_API_URL + ' - is it running?'
    };
}

// Reads a wallet response, naming an HTML error page or a missing route instead of
// letting response.json() throw a generic parse error.
async function readWalletResponse(response, url) {
    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch (parseError) {
        console.error('❌ Non-JSON reply from', url, response.status);
        return {
            success: false,
            message: 'Unexpected reply (HTTP ' + response.status + ') from ' +
                url.replace(WALLET_API_URL, '') + ' - that route is missing on this server.'
        };
    }
}

// Auto-funding for staked games.
//
// Bingo takes its stake through this component, so without this call the stake
// was collected from the wallet and credited to the prize pool but never handed
// to the fund: only awardPrizeToWinner routed anything, and that only runs when
// a player actually wins. A player who books cards and loses therefore paid the
// full stake while the cause got none of its configured share.
//
// The request is sent with no win amount, so the server applies only the
// configured stake rate. Auto-funding is opt-in per player, so the server
// answers {skipped:true} for anyone who has not opted in and nothing changes.
async function routeFundStake(userId, stakeAmount) {
    if (!(stakeAmount > 0)) return null;
    try {
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!token) {
            return { success: false, message: 'Sign in again to use auto-funding.' };
        }
        const r = await fetch('/api/fund/route-win', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ user_id: userId, win_amount: 0, stake_amount: stakeAmount })
        });
        const d = await readWalletResponse(r, '/api/fund/route-win');
        if (!r.ok || !d || !d.success) {
            return { success: false, message: d && d.message || `Fund routing failed (HTTP ${r.status}).` };
        }
        if (d.skipped || !(d.splits || []).length) return { success: true, skipped: true };
        return d;
    } catch (e) {
        console.error('[FUND] stake auto-fund routing failed:', e && e.message);
        return { success: false, message: 'Could not contact the fund service.' };
    }
}

// The fund debit is a separate movement on the wallet, so it is written as its
// own transaction line. Without it the balance history would show the stake and
// never the donation that was taken out on top of it.
async function recordFundDebit(userId, fund, balanceBefore, balanceAfter) {
    if (!(Number(fund && fund.wallet_debited) > 0)) return;
    try {
        const first = fund.splits && fund.splits[0];
        await fetch(`${WALLET_API_URL}/api/transactions/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId: userId,
                type: 'FUND_AUTO',
                amount: -Math.abs(fund.wallet_debited || 0),
                description: 'Auto-fund: ' + fund.total_to_cause.toLocaleString() +
                    ' ETB to ' + (first ? first.cause_name : 'cause'),
                balanceBefore: balanceBefore,
                balanceAfter: balanceAfter
            })
        });
    } catch (e) {
        console.warn('[FUND] could not record the fund debit:', e && e.message);
    }
}

function announceFundDebit(fund) {
    const names = (fund.splits || []).map(s => s.cause_name).join(', ');
    const msg = fund.total_to_cause.toLocaleString() + ' ETB auto-donated to ' + names + '.';
    if (typeof window.showFundToast === 'function') { window.showFundToast(msg); return; }
    console.log('[FUND] ' + msg);
}

function showInsufficientBalanceDialog(required, available) {
    let overlay = document.getElementById('walletInsufficientBalanceDialog');
    if (overlay) {
        overlay.querySelector('[data-wallet-required]').textContent = formatWalletAmount(required);
        overlay.querySelector('[data-wallet-available]').textContent = formatWalletAmount(available);
        return;
    }

    overlay = document.createElement('div');
    overlay.id = 'walletInsufficientBalanceDialog';
    overlay.setAttribute('role', 'presentation');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:200000;display:grid;place-items:center;padding:20px;background:rgba(4,8,18,.78);';

    const dialog = document.createElement('section');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'walletInsufficientBalanceTitle');
    dialog.style.cssText = 'width:min(100%,420px);box-sizing:border-box;padding:24px;border:1px solid rgba(255,215,0,.4);border-radius:16px;background:#111827;color:#fff;box-shadow:0 20px 60px rgba(0,0,0,.5);font:500 15px/1.5 system-ui,sans-serif;';

    const title = document.createElement('h2');
    title.id = 'walletInsufficientBalanceTitle';
    title.textContent = 'Insufficient balance';
    title.style.cssText = 'margin:0 0 10px;color:#ffd700;font-size:1.35rem;';

    const message = document.createElement('p');
    message.textContent = 'You do not have enough funds to complete this action.';
    message.style.cssText = 'margin:0 0 16px;color:#e5e7eb;';

    const amounts = document.createElement('p');
    amounts.style.cssText = 'margin:0 0 22px;color:#cbd5e1;';
    amounts.append('Required: ');
    const requiredValue = document.createElement('strong');
    requiredValue.dataset.walletRequired = '';
    requiredValue.textContent = formatWalletAmount(required);
    amounts.append(requiredValue, document.createElement('br'), 'Available: ');
    const availableValue = document.createElement('strong');
    availableValue.dataset.walletAvailable = '';
    availableValue.textContent = formatWalletAmount(available);
    amounts.append(availableValue);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;';

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.textContent = 'Close';
    closeButton.style.cssText = 'padding:10px 16px;border:1px solid #64748b;border-radius:9px;background:transparent;color:#fff;font:inherit;cursor:pointer;';

    const depositLink = document.createElement('a');
    depositLink.href = '/user-profile.html?tab=deposit';
    depositLink.textContent = 'Add funds';
    depositLink.style.cssText = 'padding:10px 16px;border:1px solid #ffd700;border-radius:9px;background:#ffd700;color:#111827;font-weight:700;text-decoration:none;';

    actions.append(closeButton, depositLink);
    dialog.append(title, message, amounts, actions);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const close = function () {
        overlay.remove();
        document.removeEventListener('keydown', onKeyDown);
    };
    const onKeyDown = function (event) {
        if (event.key === 'Escape') close();
    };
    closeButton.addEventListener('click', close);
    overlay.addEventListener('click', function (event) {
        if (event.target === overlay) close();
    });
    document.addEventListener('keydown', onKeyDown);
    closeButton.focus();
}

function formatWalletAmount(amount) {
    const value = Number(amount);
    return (Number.isFinite(value) ? value : 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }) + ' ETB';
}

// Sync wallet balance - DATABASE ONLY
window.walletSync = {
    // Route the optional stake contribution after the game server has charged
    // the authoritative stake. This must not deduct the stake a second time.
    async routeStake(amount, balanceAfterStake) {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
        const stake = Number(amount) || 0;
        const startingBalance = Number(balanceAfterStake);

        if (!currentUser.id || !(stake > 0) || !Number.isFinite(startingBalance)) {
            return { success: false, message: 'Could not route the game stake.' };
        }

        const fund = await routeFundStake(currentUser.id, stake);
        if (!fund) {
            return { success: true, skipped: true, newBalance: startingBalance };
        }
        if (!fund.success) return fund;
        if (fund.skipped) return { success: true, skipped: true, newBalance: startingBalance };

        const newBalance = Number(fund.new_balance);
        if (!Number.isFinite(newBalance)) {
            console.error('[FUND] Stake routing returned an invalid balance:', fund);
            return { success: false, message: 'The optional fund contribution returned an invalid balance.' };
        }

        currentUser.balance = newBalance;
        sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
        if (window.universalWallet) {
            window.universalWallet.setBalance(newBalance);
        }
        window.dispatchEvent(new Event('walletUpdated'));
        await recordFundDebit(currentUser.id, fund, startingBalance, newBalance);
        announceFundDebit(fund);
        return { success: true, newBalance, fund };
    },

    // Deduct balance (for bets/purchases) - DATABASE ONLY
    async deduct(amount, description, gameType) {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
        
        if (!currentUser.id) {
            console.error('❌ No user logged in');
            return { success: false, message: 'No user logged in' };
        }
        
        console.log(`💸 Deducting ${amount} ETB from database...`);
        
        const balanceUrl = `${WALLET_API_URL}/api/game/update-balance`;
        
        // Save to database ONLY
        try {
            const response = await fetch(balanceUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    userId: currentUser.id,
                    amount: amount,
                    type: 'DEDUCT',
                    description: description || 'Game bet',
                    gameType: gameType || 'Game'
                })
            });
            
            const data = await readWalletResponse(response, balanceUrl);
            
            if (data.success) {
                console.log('✅ Balance saved to DATABASE:', data.newBalance, 'ETB');
                
                // Hand the stake to the fund before anything is displayed, so
                // the player sees the balance they actually keep rather than the
                // figure that still contains their donation.
                const fund = await routeFundStake(currentUser.id, Number(amount) || 0);
                const routedFund = fund && fund.success && !fund.skipped ? fund : null;
                if (fund && !fund.success) {
                    console.error('[FUND] Could not route the optional stake contribution:', fund.message);
                }
                const finalBalance = routedFund && typeof routedFund.new_balance === 'number'
                    ? routedFund.new_balance
                    : data.newBalance;
                
                // Update session only (not localStorage)
                currentUser.balance = finalBalance;
                sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                
                // Update display
                if (window.universalWallet) {
                    window.universalWallet.setBalance(finalBalance);
                }
                
                window.dispatchEvent(new Event('walletUpdated'));
                
                if (routedFund) {
                    // The fund debit is a second movement on the wallet, so it
                    // gets its own ledger line; otherwise the history would not
                    // add up against the balance.
                    await recordFundDebit(currentUser.id, routedFund, data.newBalance, finalBalance);
                    announceFundDebit(routedFund);
                }
                
                return { 
                    success: true, 
                    oldBalance: data.oldBalance,
                    newBalance: finalBalance,
                    amount: amount,
                    fund: routedFund,
                    fundError: fund && !fund.success ? fund.message : undefined
                };
            } else {
                console.error('❌ Database update failed:', data.message);
                if (data.code === 'INSUFFICIENT_BALANCE' || /insufficient balance/i.test(data.message || '')) {
                    const availableBalance = Number.isFinite(Number(data.oldBalance))
                        ? Number(data.oldBalance)
                        : Number(currentUser.balance) || 0;
                    currentUser.balance = availableBalance;
                    sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                    if (window.universalWallet) {
                        window.universalWallet.setBalance(availableBalance);
                    }
                    window.dispatchEvent(new Event('walletUpdated'));

                    // Fast and Red Keno already show game-specific dialogs with the same amounts.
                    if (!/^(fast|red) keno$/i.test(String(gameType || ''))) {
                        showInsufficientBalanceDialog(Math.abs(Number(amount) || 0), availableBalance);
                    }
                }
                return { success: false, message: data.message };
            }
        } catch (error) {
            return connectionFailure(balanceUrl, error);
        }
    },
    
    // Add balance (for wins/rewards) - DATABASE ONLY
    async add(amount, description, gameType) {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
        
        if (!currentUser.id) {
            console.error('❌ No user logged in');
            return { success: false, message: 'No user logged in' };
        }
        
        console.log(`💰 Adding ${amount} ETB to database...`);
        
        const balanceUrl = `${WALLET_API_URL}/api/game/update-balance`;
        
        // Save to database ONLY
        try {
            const response = await fetch(balanceUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    userId: currentUser.id,
                    amount: amount,
                    type: 'ADD',
                    description: description || 'Game win',
                    gameType: gameType || 'Game'
                })
            });
            
            const data = await readWalletResponse(response, balanceUrl);
            
            if (data.success) {
                console.log('✅ Balance saved to DATABASE:', data.newBalance, 'ETB');
                
                // Update session only (not localStorage)
                currentUser.balance = data.newBalance;
                sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                
                // Update display
                if (window.universalWallet) {
                    window.universalWallet.setBalance(data.newBalance);
                }
                
                window.dispatchEvent(new Event('walletUpdated'));
                
                return { 
                    success: true, 
                    oldBalance: data.oldBalance,
                    newBalance: data.newBalance,
                    amount: amount
                };
            } else {
                console.error('❌ Database update failed:', data.message);
                return { success: false, message: data.message };
            }
        } catch (error) {
            return connectionFailure(balanceUrl, error);
        }
    },
    
    // Get current balance from database ONLY
    async getBalance() {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
        
        if (!currentUser.id) {
            return 0;
        }
        
        const result = await this.syncFromServer();
        return result.success ? result.balance : 0;
    },
    
    // Sync balance from database
    async syncFromServer() {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
        
        if (!currentUser.id) {
            return { success: false, message: 'No user logged in' };
        }
        
        const balanceUrl = `${WALLET_API_URL}/api/game/balance/${currentUser.id}`;
        
        try {
            const response = await fetch(balanceUrl);
            const data = await readWalletResponse(response, balanceUrl);
            
            if (data.success) {
                // Update session only (not localStorage)
                currentUser.balance = data.balance;
                sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                
                if (window.universalWallet) {
                    window.universalWallet.setBalance(data.balance);
                }
                
                console.log('✅ Balance loaded from DATABASE:', data.balance, 'ETB');
                return { success: true, balance: data.balance };
            }
            
            return { success: false, message: data.message };
        } catch (error) {
            console.error('❌ Could not load balance from database:', error);
            return connectionFailure(balanceUrl, error);
        }
    }
};

console.log('✅ Wallet Sync System ready - DATABASE ONLY MODE');

// Auto-sync balance from database on page load
document.addEventListener('DOMContentLoaded', async function() {
    const isLoggedIn = sessionStorage.getItem('isLoggedIn') === 'true';
    const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
    
    if (isLoggedIn && currentUser.id) {
        console.log('🔄 Loading balance from DATABASE...');
        const result = await window.walletSync.syncFromServer();
        
        if (result.success) {
            console.log('✅ Balance loaded from DATABASE:', result.balance, 'ETB');
            window.dispatchEvent(new Event('walletUpdated'));
        } else {
            console.error('❌ Could not load balance from database');
        }
    }
});
