// Universal Bet Tracking System
// Automatically saves all bets to database for bet history

(function() {
    'use strict';
    
    console.log('🎲 Bet Tracker initialized');
    
    // Create bet in database
    async function saveBetToDatabase(betData) {
        try {
            const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
            
            if (!currentUser.id) {
                console.warn('⚠️ [BET TRACKER] No user logged in, bet not saved');
                return { success: false, message: 'User not logged in' };
            }
            
            console.log('💾 [BET TRACKER] Saving bet to database:', betData);
            
            const response = await fetch('http://localhost:3000/api/bets/create', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    userId: currentUser.id,
                    gameType: betData.gameType,
                    gameName: betData.gameName || betData.gameType,
                    roomId: betData.roomId || null,
                    stakeAmount: betData.stakeAmount,
                    potentialWin: betData.potentialWin || (betData.stakeAmount * 2),
                    details: betData.details || {}
                })
            });
            
            const result = await response.json();
            
            if (result.success) {
                console.log('✅ [BET TRACKER] Bet saved to database, ID:', result.betId);
                return { success: true, betId: result.betId };
            } else {
                console.error('❌ [BET TRACKER] Failed to save bet:', result.message);
                return { success: false, message: result.message };
            }
            
        } catch (error) {
            console.error('❌ [BET TRACKER] Error saving bet:', error);
            
            // Fallback: Save to localStorage
            const localBets = JSON.parse(localStorage.getItem('pendingBets') || '[]');
            const localBet = {
                ...betData,
                userId: JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}').id,
                timestamp: new Date().toISOString(),
                synced: false
            };
            localBets.push(localBet);
            localStorage.setItem('pendingBets', JSON.stringify(localBets));
            
            console.log('💾 [BET TRACKER] Bet saved locally (will sync when server available)');
            return { success: true, local: true };
        }
    }
    
    // Update bet status (when game finishes)
    async function updateBetStatus(betId, status, actualWin = 0) {
        try {
            console.log(`🔄 [BET TRACKER] Updating bet ${betId}: status=${status}, win=${actualWin}`);
            
            const response = await fetch(`http://localhost:3000/api/bets/${betId}/update`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    status: status,
                    actualWin: actualWin,
                    settledAt: new Date().toISOString()
                })
            });
            
            const result = await response.json();
            
            if (result.success) {
                console.log('✅ [BET TRACKER] Bet status updated');
                return { success: true };
            } else {
                console.error('❌ [BET TRACKER] Failed to update bet:', result.message);
                return { success: false, message: result.message };
            }
            
        } catch (error) {
            console.error('❌ [BET TRACKER] Error updating bet:', error);
            return { success: false, error: error.message };
        }
    }
    
    // Track bet for any game
    window.trackBet = async function(gameType, betAmount, betDetails = {}) {
        const betData = {
            gameType: gameType,
            gameName: betDetails.gameName || gameType,
            roomId: betDetails.roomId || null,
            stakeAmount: betAmount,
            potentialWin: betDetails.potentialWin || (betAmount * betDetails.multiplier) || (betAmount * 2),
            details: betDetails
        };
        
        const result = await saveBetToDatabase(betData);
        return result;
    };
    
    // Update bet result
    window.updateBetResult = async function(betId, won, winAmount = 0) {
        const status = won ? 'settled' : 'settled';
        const actualWin = won ? winAmount : 0;
        
        const result = await updateBetStatus(betId, status, actualWin);
        return result;
    };
    
    // Convenience functions for each game type
    window.trackBingoBet = async function(roomId, cardCount, totalAmount, roomName) {
        return await window.trackBet('Bingo', totalAmount, {
            gameName: roomName || 'Bingo',
            roomId: roomId,
            cardCount: cardCount,
            multiplier: 10
        });
    };
    
    window.trackSpeedBingoBet = async function(roomId, cardCount, totalAmount, roomName) {
        return await window.trackBet('Speed Bingo', totalAmount, {
            gameName: roomName || 'Speed Bingo',
            roomId: roomId,
            cardCount: cardCount,
            multiplier: 8
        });
    };
    
    window.trackKeshKeshBet = async function(roomId, betAmount, roomName) {
        return await window.trackBet('Kesh Kesh', betAmount, {
            gameName: roomName || 'Kesh Kesh',
            roomId: roomId,
            multiplier: 5
        });
    };
    
    window.trackSpinWinBet = async function(betAmount, selectedNumber) {
        return await window.trackBet('Spin & Win', betAmount, {
            gameName: 'Spin & Win',
            selectedNumber: selectedNumber,
            multiplier: 36
        });
    };
    
    window.trackLotteryBet = async function(ticketType, ticketCount, totalAmount) {
        return await window.trackBet('Lottery', totalAmount, {
            gameName: 'Lottery',
            ticketType: ticketType,
            ticketCount: ticketCount,
            multiplier: 100
        });
    };
    
    window.trackLuckyDrawBet = async function(drawType, betAmount) {
        return await window.trackBet('Lucky Draw', betAmount, {
            gameName: `Lucky Draw - ${drawType}`,
            drawType: drawType,
            multiplier: 50
        });
    };
    
    console.log('✅ [BET TRACKER] All tracking functions ready');
    
})();
