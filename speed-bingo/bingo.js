// Bingo Games JavaScript
console.log('🎱 Bingo Games page loaded');

// Global variables
let selectedCards = [];
const MAX_CARDS = 2;
let hasBookedCard = false;
let takenCards = [];
let sharedGamePayoutRate = 77;

fetch('/api/game-rtp/speed-bingo', { cache: 'no-store' })
    .then(response => {
        if (!response.ok) throw new Error(`RTP settings request failed (${response.status})`);
        return response.json();
    })
    .then(data => {
        const rate = Number(data.settings && data.settings.rtp);
        if (!data.success || !Number.isFinite(rate) || rate < 0 || rate > 99) {
            throw new Error(data.message || 'Speed Bingo payout setting was invalid');
        }
        sharedGamePayoutRate = rate;
    })
    .catch(error => console.warn('Could not load Speed Bingo prize payout setting:', error));
let currentRoundNumber = 1;
let lastResetDate = null;
let currentSpeedBingoRoundNumber = 1;
let speedBingoLastResetDate = null;

// Timer variables
let gameTimerInterval = null;
let isTimerRunning = false;
let isGamePlaying = false;

// Speed Bingo timer variables
let speedBingoTimerInterval = null;
let isSpeedBingoTimerRunning = false;
let isSpeedBingoGamePlaying = false;

// Show bingo welcome content
window.showBingoWelcomeContent = function() {
    document.getElementById('bingoDefaultView').style.display = 'block';
    document.getElementById('bingoRoomsContent').style.display = 'none';
    document.getElementById('bingoCardSelectionContent').style.display = 'none';
    console.log('✅ Bingo welcome content shown');
};

// Show bingo rooms in main content
window.showBingoRoomsInMain = function() {
    document.getElementById('bingoDefaultView').style.display = 'none';
    document.getElementById('bingoRoomsContent').style.display = 'block';
    document.getElementById('bingoCardSelectionContent').style.display = 'none';
    console.log('✅ Bingo rooms shown');
};

// Show speed bingo rooms (placeholder for future implementation)
window.showSpeedBingoRoomsInMain = function() {
    alert('Speed Bingo coming soon!');
    console.log('⚡ Speed Bingo rooms requested');
};

// Initialize round number with daily reset
function initializeRoundNumber() {
    const today = new Date().toDateString();
    const storedDate = localStorage.getItem('bingoLastResetDate');
    const storedRound = localStorage.getItem('bingoCurrentRound');
    
    if (storedDate !== today) {
        currentRoundNumber = 1;
        lastResetDate = today;
        localStorage.setItem('bingoLastResetDate', today);
        localStorage.setItem('bingoCurrentRound', '1');
        console.log('🔄 Daily reset: Round counter reset to 1');
    } else {
        currentRoundNumber = parseInt(storedRound) || 1;
        lastResetDate = storedDate;
        console.log(`📅 Continuing from Round ${currentRoundNumber} (same day)`);
    }
}

// Save round number to localStorage
function saveRoundNumber() {
    localStorage.setItem('bingoCurrentRound', currentRoundNumber.toString());
    console.log(`💾 Round ${currentRoundNumber} saved to localStorage`);
}

// Join bingo room - Show card selection
window.joinBingoRoom = function(roomId) {
    console.log(`🎱 Joining Bingo Room ${roomId}`);
    
    // Get elements
    const bingoDefaultView = document.getElementById('bingoDefaultView');
    const bingoRoomsContent = document.getElementById('bingoRoomsContent');
    const bingoCardSelectionContent = document.getElementById('bingoCardSelectionContent');
    
    console.log('📋 Element check:', {
        bingoDefaultView: bingoDefaultView ? 'found' : 'NOT FOUND',
        bingoRoomsContent: bingoRoomsContent ? 'found' : 'NOT FOUND',
        bingoCardSelectionContent: bingoCardSelectionContent ? 'found' : 'NOT FOUND'
    });
    
    // Hide other views
    if (bingoDefaultView) {
        bingoDefaultView.style.display = 'none';
        console.log('✅ Hidden bingoDefaultView');
    }
    if (bingoRoomsContent) {
        bingoRoomsContent.style.display = 'none';
        console.log('✅ Hidden bingoRoomsContent');
    }
    
    // Show card selection
    if (bingoCardSelectionContent) {
        bingoCardSelectionContent.style.display = 'block';
        console.log('✅ Showing bingoCardSelectionContent');
    } else {
        console.error('❌ ERROR: bingoCardSelectionContent element not found!');
    }
    
    window.currentBingoRoom = roomId;
    initializeRoundNumber();
    
    selectedCards = [];
    hasBookedCard = false;
    takenCards = [];
    isGamePlaying = false;
    
    const timerElement = document.getElementById('cardCountdown');
    if (timerElement) {
        timerElement.textContent = '01:00';
        timerElement.style.color = '#FFD700';
    }
    
    const roundNumberElement = document.getElementById('cardRoundNumber');
    if (roundNumberElement) {
        roundNumberElement.textContent = `Round ${currentRoundNumber}`;
    }
    
    generateBingoCards();
    updateCardSelectionSidebar(roomId);
    
    // Initialize button states
    updateConfirmButton();
    
    if (!isTimerRunning) {
        console.log(`⏰ Starting continuous timer for Round ${currentRoundNumber}`);
        startGameCountdownFromTime(60);
    }
    
    console.log(`✅ Card selection shown for Bingo Room ${roomId} - Round ${currentRoundNumber}`);
};

// Generate bingo cards
window.generateBingoCards = function() {
    const cardsGrid = document.getElementById('cardsGrid');
    if (!cardsGrid) return;
    
    cardsGrid.innerHTML = '';
    selectedCards = [];
    hasBookedCard = false;
    
    for (let i = 1; i <= 200; i++) {
        const cardDiv = document.createElement('div');
        cardDiv.className = 'bingo-card-item-ptop';
        cardDiv.dataset.cardNumber = i;
        
        if (takenCards.includes(i)) {
            cardDiv.classList.add('taken');
            cardDiv.innerHTML = `
                <div style="position: relative;">
                    <div style="font-size: 11px; font-weight: 700;">${i}</div>
                    <div style="position: absolute; top: -8px; right: -8px; background: #ff4444; color: #fff; font-size: 7px; padding: 2px 4px; border-radius: 3px; font-weight: bold;">TAKEN</div>
                </div>
            `;
            cardDiv.style.opacity = '0.5';
            cardDiv.style.cursor = 'not-allowed';
            cardDiv.style.pointerEvents = 'none';
            cardDiv.style.background = 'linear-gradient(135deg, #999, #666)';
        } else {
            cardDiv.innerHTML = i;
            cardDiv.addEventListener('click', function() {
                selectBingoCard(i, cardDiv);
            });
        }
        
        cardsGrid.appendChild(cardDiv);
    }
    
    console.log('✅ Generated 200 bingo cards');
};

// Select a bingo card
function selectBingoCard(cardNumber, cardElement) {
    const isAlreadySelected = selectedCards.includes(cardNumber);
    
    if (isAlreadySelected) {
        cardElement.classList.remove('selected');
        selectedCards = selectedCards.filter(num => num !== cardNumber);
        console.log(`Card ${cardNumber} deselected`);
    } else {
        if (selectedCards.length >= MAX_CARDS) {
            alert(`Maximum ${MAX_CARDS} cards allowed per player!`);
            return;
        }
        
        cardElement.classList.add('selected');
        selectedCards.push(cardNumber);
        console.log(`Card ${cardNumber} selected`);
    }
    
    updateSelectedCardsDisplay();
    updateConfirmButton();
}

// Update selected cards display
function updateSelectedCardsDisplay() {
    const selectedCardDisplay = document.getElementById('cardSelectedCard');
    if (selectedCardDisplay) {
        if (selectedCards.length === 0) {
            selectedCardDisplay.textContent = '#000';
        } else if (selectedCards.length === 1) {
            selectedCardDisplay.textContent = `#${String(selectedCards[0]).padStart(3, '0')}`;
        } else {
            selectedCardDisplay.textContent = selectedCards.map(num => `#${num}`).join(', ');
        }
    }
    
    const totalCostDisplay = document.getElementById('cardTotalCost');
    if (totalCostDisplay && window.currentBingoRoom) {
        const stake = getRoomStake(window.currentBingoRoom);
        const totalCost = stake * selectedCards.length;
        totalCostDisplay.textContent = `${totalCost} ETB`;
    }
}

// Update confirm button
function updateConfirmButton() {
    const confirmBtn = document.getElementById('cardConfirmBtn');
    const playBtn = document.getElementById('cardPlayBtn');
    
    if (confirmBtn) {
        if (selectedCards.length > 0) {
            confirmBtn.disabled = false;
            confirmBtn.style.background = 'linear-gradient(135deg, #FFD700, #FFA500)';
            confirmBtn.style.color = '#000';
            confirmBtn.textContent = `CONFIRM ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''}`;
            confirmBtn.style.cursor = 'pointer';
            confirmBtn.onclick = function() {
                confirmCardBooking();
            };
        } else {
            confirmBtn.disabled = true;
            confirmBtn.style.background = '#666';
            confirmBtn.style.color = '#fff';
            confirmBtn.textContent = 'SELECT CARD';
            confirmBtn.style.cursor = 'not-allowed';
        }
    }
    
    // PLAY button stays disabled until cards are confirmed/booked
    if (playBtn && !hasBookedCard) {
        playBtn.disabled = true;
        playBtn.style.background = '#666';
        playBtn.style.cursor = 'not-allowed';
    }
}

// Get room stake
function getRoomStake(roomId) {
    const roomStakes = {
        1: 10, 2: 20, 3: 50, 4: 100,
        5: 200, 6: 500, 7: 1000, 8: 1500, 9: 2000
    };
    return roomStakes[roomId] || 10;
}

// Confirm card booking
function confirmCardBooking() {
    console.log('🔥 CONFIRM CARD BOOKING CALLED');
    
    if (selectedCards.length === 0) {
        alert('Please select at least one card!');
        return;
    }
    
    const stake = getRoomStake(window.currentBingoRoom);
    const totalCost = stake * selectedCards.length;
    
    const walletBalanceElement = document.getElementById('cardWalletBalance');
    let currentBalance = 0;
    if (walletBalanceElement) {
        currentBalance = parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 0;
    }
    
    if (currentBalance < totalCost) {
        window.showInsufficientBalancePopup(
            `You need ${totalCost.toLocaleString()} ETB, but your available balance is ${currentBalance.toLocaleString()} ETB.`
        );
        return;
    }
    
    const newBalance = currentBalance - totalCost;
    if (walletBalanceElement) {
        walletBalanceElement.textContent = newBalance.toLocaleString();
    }
    
    console.log(`💰 Wallet Update: ${currentBalance} ETB - ${totalCost} ETB = ${newBalance} ETB`);
    
    const confirmBtn = document.getElementById('cardConfirmBtn');
    if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.style.background = '#28a745';
        confirmBtn.style.color = '#fff';
        confirmBtn.textContent = `✓ ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''} BOOKED`;
        confirmBtn.style.cursor = 'not-allowed';
    }
    
    hasBookedCard = true;
    
    selectedCards.forEach(cardNum => {
        if (!takenCards.includes(cardNum)) {
            takenCards.push(cardNum);
        }
    });
    
    // Enable PLAY button
    const playBtn = document.getElementById('cardPlayBtn');
    if (playBtn) {
        playBtn.disabled = false;
        playBtn.style.background = 'linear-gradient(135deg, #00ff88, #00cc66)';
        playBtn.style.cursor = 'pointer';
        playBtn.onclick = function() {
            window.navigateGameRoute('/bingo/play');
        };
    }
    
    showBookingNotification(totalCost, newBalance);
    
    console.log(`✅ Cards ${selectedCards.join(', ')} booked successfully`);
}

// Show booking notification
function showBookingNotification(totalCost, newBalance) {
    const notification = document.createElement('div');
    notification.style.position = 'fixed';
    notification.style.top = '50%';
    notification.style.left = '50%';
    notification.style.transform = 'translate(-50%, -50%)';
    notification.style.background = 'linear-gradient(135deg, #28a745, #20c997)';
    notification.style.color = '#fff';
    notification.style.padding = '30px 50px';
    notification.style.borderRadius = '15px';
    notification.style.fontSize = '1.5rem';
    notification.style.fontWeight = 'bold';
    notification.style.zIndex = '10000';
    notification.style.boxShadow = '0 10px 40px rgba(40, 167, 69, 0.5)';
    notification.style.textAlign = 'center';
    
    const cardsList = selectedCards.map(num => `#${num}`).join(', ');
    notification.innerHTML = `
        <div style="font-size: 3rem; margin-bottom: 10px;">✓</div>
        <div>Card${selectedCards.length > 1 ? 's' : ''} ${cardsList} Booked!</div>
        <div style="font-size: 1rem; margin-top: 10px; opacity: 0.9;">-${totalCost} ETB deducted</div>
        <div style="font-size: 0.9rem; margin-top: 5px; opacity: 0.8;">New Balance: ${window.formatWalletBalance ? window.formatWalletBalance(newBalance) : '**** ETB'}</div>
        <div style="font-size: 1rem; margin-top: 10px; opacity: 0.9;">Game starting soon...</div>
    `;
    
    document.body.appendChild(notification);
    
    setTimeout(() => {
        if (document.body.contains(notification)) {
            document.body.removeChild(notification);
        }
    }, 2000);
}

// Update card selection sidebar
function updateCardSelectionSidebar(roomId) {
    const stake = getRoomStake(roomId);
    const bookedCardsCount = takenCards.length;
    const currentPlayers = bookedCardsCount;
    const maxPlayers = 75;
    const cardsAvailable = maxPlayers - bookedCardsCount;
    const totalStake = stake * bookedCardsCount;
    const playerPrizePool = Math.floor(totalStake * sharedGamePayoutRate / 100);
    
    window.currentRoomData = {
        roomId: roomId,
        stake: stake,
        currentPlayers: currentPlayers,
        bookedCards: bookedCardsCount,
        maxPlayers: maxPlayers,
        cardsAvailable: cardsAvailable,
        totalStake: totalStake,
        playerPrizePool: playerPrizePool
    };
    
    const roomHeader = document.getElementById('roomHeader');
    if (roomHeader) {
        roomHeader.textContent = `🏨 ROOM ${roomId} - LIVE`;
    }
    
    const cardCurrentPlayers = document.getElementById('cardCurrentPlayers');
    if (cardCurrentPlayers) {
        cardCurrentPlayers.textContent = currentPlayers;
    }
    
    const cardPrizePool = document.getElementById('cardPrizePool');
    if (cardPrizePool) {
        cardPrizePool.textContent = `${playerPrizePool.toLocaleString()} ETB`;
    }
    
    console.log(`✅ Sidebar updated for Room ${roomId} - ${currentPlayers} players`);
}

// Timer functions
function startGameCountdownFromTime(initialTime) {
    if (isTimerRunning) return;
    
    isTimerRunning = true;
    let timeLeft = initialTime;
    
    const timerElement = document.getElementById('cardCountdown');
    
    gameTimerInterval = setInterval(() => {
        const minutes = Math.floor(timeLeft / 60);
        const seconds = timeLeft % 60;
        const timeString = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        
        if (timerElement) {
            timerElement.textContent = timeString;
            
            if (timeLeft <= 10) {
                timerElement.style.color = '#ff4444';
            } else if (timeLeft <= 30) {
                timerElement.style.color = '#FFA500';
            } else {
                timerElement.style.color = '#FFD700';
            }
        }
        
        if (timeLeft <= 0) {
            clearInterval(gameTimerInterval);
            isTimerRunning = false;
            
            // Auto-play when timer finishes if user has booked cards
            if (hasBookedCard) {
                openBingoGamePopup();
            } else {
                showWaitingForNextRoundMessage();
            }
            
            timeLeft = 60;
            setTimeout(() => {
                startGameCountdownFromTime(60);
            }, 2000);
        } else {
            timeLeft--;
        }
    }, 1000);
}

// Show waiting message
function showWaitingForNextRoundMessage() {
    const cardGameStatus = document.getElementById('cardGameStatus');
    if (cardGameStatus) {
        cardGameStatus.textContent = 'Round finished - Next round starting soon...';
        cardGameStatus.style.color = '#FFA500';
    }
}

// Open bingo game popup
window.openBingoGamePopup = function() {
    console.log('🎮 Opening Bingo Game Popup');
    
    const popup = document.getElementById('bingoGamePopup');
    const iframe = document.getElementById('bingoPopupContent');
    
    if (!popup || !iframe) {
        console.error('❌ Popup or iframe element not found');
        alert('Error: Popup element not found. Please refresh the page.');
        return;
    }
    
    // Get current wallet balance
    const walletBalanceElement = document.getElementById('cardWalletBalance');
    const currentBalance = walletBalanceElement ? parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 25000 : 25000;
    
    const gameData = {
        roomId: window.currentBingoRoom,
        roundNumber: currentRoundNumber,
        selectedCards: selectedCards,
        roomName: `Bingo Room ${window.currentBingoRoom}`,
        prizePool: window.currentRoomData ? window.currentRoomData.playerPrizePool : 0,
        playersCount: window.currentRoomData ? window.currentRoomData.currentPlayers : 1,
        totalCards: selectedCards.length,
        walletBalance: currentBalance
    };
    
    iframe.src = 'PLAY-GAME/index.html';
    popup.style.display = 'flex';
    
    window.currentGameType = 'bingo';
    isGamePlaying = true;
    
    console.log('✅ Popup opened successfully');
};

// Zoom functionality
let currentZoom = 100;

window.adjustZoom = function(change) {
    currentZoom += change;
    currentZoom = Math.max(50, Math.min(200, currentZoom));
    
    const cardsGrid = document.getElementById('cardsGrid');
    if (cardsGrid) {
        cardsGrid.style.transform = `scale(${currentZoom / 100})`;
        cardsGrid.style.transformOrigin = 'top left';
    }
    
    const zoomLevel = document.getElementById('zoomLevel');
    if (zoomLevel) {
        zoomLevel.textContent = `${currentZoom}%`;
    }
};

// Initialize page
document.addEventListener('DOMContentLoaded', function() {
    console.log('🎱 Bingo page initialized');
    showBingoWelcomeContent();
});

// Open Bingo Promotion Popup
window.openBingoPromotionPopup = function() {
    const popup = document.getElementById('bingoPromotionPopup');
    if (popup) {
        popup.style.display = 'flex';
    }
};

// Close Bingo Promotion Popup
window.closeBingoPromotionPopup = function() {
    const popup = document.getElementById('bingoPromotionPopup');
    if (popup) {
        popup.style.display = 'none';
    }
};
