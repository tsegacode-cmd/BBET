// Game Winner Wallet System - records wins AND losses to database
window.walletSystemLoaded = true;
var WALLET_API = 'http://localhost:3000';

function _currentUser() {
    return JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
}
function _isWalletMasked(element) {
    return /[•*]/.test(element.textContent);
}
function _saveUser(u) {
    sessionStorage.setItem('currentUser', JSON.stringify(u));
    localStorage.setItem('currentUser', JSON.stringify(u));
}
async function _updateBalance(userId, bal) {
    try {
        await fetch(WALLET_API + '/api/users/' + userId + '/balance', {
            method: 'PUT', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({balance: bal})
        });
    } catch(e) {}
}
async function _saveBet(userId, username, gameType, gameName, stake, actualWin, status, betDetails) {
    try {
        var r = await fetch(WALLET_API + '/api/bets/create', {
            method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({
                userId: userId,
                username: username,
                gameType: gameType,
                gameName: gameName,
                stakeAmount: stake,
                winAmount: actualWin,
                details: betDetails && typeof betDetails === 'object' ? betDetails : {}
            })
        });
        var d = await r.json();
        if (d.success && d.betId) {
            await fetch(WALLET_API + '/api/bets/' + d.betId + '/update', {
                method: 'PUT', headers: {'Content-Type':'application/json'},
                body: JSON.stringify({actualWin:actualWin, status:status})
            });
        }
    } catch(e) {}
}
async function _saveTx(userId, type, amount, desc, before, after) {
    try {
        await fetch(WALLET_API + '/api/transactions/create', {
            method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({userId:userId, type:type, amount:amount, description:desc, balanceBefore:before, balanceAfter:after})
        });
    } catch(e) {}
}
function updateBalanceDisplay(bal) {
    var nav = document.getElementById('navBalanceAmount');
    if (nav && !_isWalletMasked(nav)) nav.textContent = bal.toLocaleString() + ' ETB';
    document.querySelectorAll('.balance-amount,.user-balance,.wallet-balance').forEach(function(el) {
        if (!_isWalletMasked(el)) el.textContent = bal.toLocaleString() + ' ETB';
    });
}

// Auto-funding: hand the win and the stake to the fund so the server can take
// the player's share back out and credit the causer. Every game reaches this
// through awardPrizeToWinner, which is why it is hooked here rather than in
// each game. Auto-funding is opt-in per player, so the server answers
// {skipped:true} for anyone who has not opted in and nothing changes.
async function _routeFundWin(userId, winAmount, stake) {
    if (!(winAmount > 0) && !(stake > 0)) return null;
    try {
        var token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!token) {
            console.warn('[FUND] auto-funding skipped: sign-in session is unavailable');
            return null;
        }
        // Same-origin rather than WALLET_API: the games are also opened over the
        // LAN address, where a hardcoded localhost would point at the phone
        // instead of the server and the donation would be silently lost.
        var r = await fetch('/api/fund/route-win', {
            method: 'POST', headers: {'Content-Type':'application/json', 'Authorization':'Bearer ' + token},
            body: JSON.stringify({user_id: userId, win_amount: winAmount, stake_amount: stake})
        });
        var d = await r.json();
        if (d && d.success && !d.skipped && (d.splits || []).length) return d;
    } catch(e) { console.warn('[FUND] auto-fund routing failed:', e && e.message); }
    return null;
}
function _announceFund(fund) {
    var names = (fund.splits || []).map(function(s){ return s.cause_name; }).join(', ');
    var msg = fund.total_to_cause.toLocaleString() + ' ETB auto-donated to ' + names + '.';
    if (typeof window.showFundToast === 'function') { window.showFundToast(msg); return; }
    console.log('[FUND] ' + msg);
}

// WIN - award prize and record win bet
async function awardPrizeToWinner(userId, winAmount, gameType, gameName, betDetails) {
    betDetails = betDetails || {};
    try {
        var user = _currentUser();
        if (!user.id || user.id != userId) return {success:false, message:'User not logged in'};
        var oldBal = parseFloat(user.balance) || 0;
        var newBal = Math.round((oldBal + winAmount) * 100) / 100;
        await _updateBalance(userId, newBal);
        // The select pages store the stake as `stake`; older callers send
        // `stakeAmount`. Accept both so the fund share is never silently zero.
        var stake = parseFloat(betDetails.stakeAmount != null ? betDetails.stakeAmount : betDetails.stake) || 0;
        // Run before the display is refreshed so the player sees the balance
        // they actually keep, not the pre-donation figure.
        var fund = await _routeFundWin(userId, winAmount, stake);
        var finalBal = (fund && typeof fund.new_balance === 'number') ? fund.new_balance : newBal;
        user.balance = finalBal; _saveUser(user); updateBalanceDisplay(finalBal);
        await _saveBet(userId, user.username || '', gameType, gameName, stake, winAmount, 'settled', betDetails);
        await _saveTx(userId, 'GAME_WIN', winAmount, 'Won ' + gameName + (stake ? ' (stake: ' + stake + ' ETB)' : ''), oldBal, newBal);
        if (fund) {
            // The fund debit is a second movement on the wallet, so it gets its
            // own ledger line; stake contributions do not create a second debit.
            if (Number(fund.wallet_debited) > 0) {
                await _saveTx(userId, 'FUND_AUTO', -fund.wallet_debited,
                    'Auto-fund: ' + fund.total_to_cause.toLocaleString() + ' ETB to ' + (fund.splits[0] ? fund.splits[0].cause_name : 'cause'),
                    newBal, finalBal);
            }
            _announceFund(fund);
        }
        console.log('[WIN] ' + oldBal + ' -> ' + newBal + ' ETB' + (fund ? ' -> ' + finalBal + ' ETB after auto-fund' : ''));
        return {success:true, newBalance:finalBal, winAmount:winAmount, fund:fund};
    } catch(e) { return {success:false, message:e.message}; }
}

// LOSS - deduct stake and record loss bet
async function deductStakeFromWallet(userId, stakeAmount, gameType, gameName) {
    try {
        var user = _currentUser();
        if (!user.id || user.id != userId) return {success:false, message:'User not logged in'};
        var oldBal = parseFloat(user.balance) || 0;
        if (oldBal < stakeAmount) return {success:false, message:'Insufficient balance'};
        var newBal = Math.round((oldBal - stakeAmount) * 100) / 100;
        await _updateBalance(userId, newBal);
        user.balance = newBal; _saveUser(user); updateBalanceDisplay(newBal);
        await _saveBet(userId, user.username || '', gameType, gameName, stakeAmount, 0, 'settled');
        await _saveTx(userId, 'GAME_LOSS', stakeAmount, 'Lost ' + gameName + ' - stake: ' + stakeAmount + ' ETB', oldBal, newBal);
        console.log('[LOSS] ' + oldBal + ' -> ' + newBal + ' ETB');
        return {success:true, newBalance:newBal, stakeAmount:stakeAmount};
    } catch(e) { return {success:false, message:e.message}; }
}

window.awardPrizeToWinner    = awardPrizeToWinner;
window.deductStakeFromWallet = deductStakeFromWallet;
window.updateBalanceDisplay  = updateBalanceDisplay;
console.log('Game Winner Wallet System ready');
