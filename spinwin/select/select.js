// Select Card Page JavaScript
console.log('🎴 Spin Win Select Card page loaded');

// Global variables
let selectedCards = [];
const MAX_CARDS = 36;
const MAX_ROOM_CARDS = 108;
let takenCards = [];
let bookedCardOwners = {};
let currentRoomId = 1;
let currentStake = 10;
let currentRoundNumber = 1;
let walletBalance = 0; // Will be loaded from universal wallet
let hasBookedCard = false;
let bookingRequestPending = false;
let bookingRequestTimeout = null;
let bookingChargeInFlight = false;
let registeredPlayers = 0;
let prizePool = 0;
let sharedGamePayoutRate = 77;
let timerInterval = null;
let timerEndTime = null;
let autoStartTriggered = false;
let othersSelectedCards = [];

function clearBookingRequestTimeout() {
    if (bookingRequestTimeout) {
        clearTimeout(bookingRequestTimeout);
        bookingRequestTimeout = null;
    }
}

fetch('/api/game-rtp/spin-win', { cache: 'no-store' })
    .then(response => {
        if (!response.ok) throw new Error(`RTP settings request failed (${response.status})`);
        return response.json();
    })
    .then(data => {
        const rate = Number(data.settings && data.settings.rtp);
        if (!data.success || !Number.isFinite(rate) || rate < 0 || rate > 99) {
            throw new Error(data.message || 'Spin Win payout setting was invalid');
        }
        sharedGamePayoutRate = rate;
    })
    .catch(error => console.warn('Could not load Spin Win prize payout setting:', error));

// Card Preview Modal variables
let previewCardNumber = null;
let previewTimerInterval = null;

// Beautiful notification system
function showNotification(message, type = 'info') {
    // Remove any existing notification
    const existingNotification = document.querySelector('.custom-notification');
    if (existingNotification) {
        existingNotification.remove();
    }
    
    // Create notification element
    const notification = document.createElement('div');
    notification.className = `custom-notification ${type}`;
    
    // Icon based on type
    const icons = {
        success: '✅',
        error: '❌',
        warning: '⚠️',
        info: 'ℹ️'
    };
    
    notification.innerHTML = `
        <div class="notification-content">
            <div class="notification-icon">${icons[type] || icons.info}</div>
            <div class="notification-message">${message}</div>
        </div>
    `;
    
    document.body.appendChild(notification);
    
    // Trigger animation
    setTimeout(() => notification.classList.add('show'), 10);
    
    // Auto remove after 3 seconds
    setTimeout(() => {
        notification.classList.remove('show');
        setTimeout(() => notification.remove(), 300);
    }, 3000);
}

// Generate deterministic 5x5 bingo card numbers based on card ID
function generateCardPreviewNumbers(cardId) {
    let seed = cardId * 1234567 + 891011;
    function nextRandom() {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed;
    }
    
    const ranges = [
        [1, 15],   // B
        [16, 30],  // I
        [31, 45],  // N
        [46, 60],  // G
        [61, 75]   // O
    ];
    
    const cardNumbers = [];
    for (let col = 0; col < 5; col++) {
        const [min, max] = ranges[col];
        const used = new Set();
        const colNumbers = [];
        while (colNumbers.length < 5) {
            const rand = nextRandom();
            const num = min + (rand % (max - min + 1));
            if (!used.has(num)) {
                used.add(num);
                colNumbers.push(num);
            }
        }
        cardNumbers.push(colNumbers);
    }
    return cardNumbers;
}

// Render the 5x5 card preview in the modal
function renderCardPreview(cardId) {
    const container = document.getElementById('previewCardGrid');
    if (!container) return;
    
    const numbers = generateCardPreviewNumbers(cardId);
    const letters = ['B', 'I', 'N', 'G', 'O'];
    const letterClasses = ['letter-b', 'letter-i', 'letter-n', 'letter-g', 'letter-o'];
    const columnClasses = ['col-b', 'col-i', 'col-n', 'col-g', 'col-o'];
    
    container.innerHTML = '';
    
    // Header row
    for (let col = 0; col < 5; col++) {
        const header = document.createElement('div');
        header.className = `preview-card-letter ${letterClasses[col]}`;
        header.textContent = letters[col];
        container.appendChild(header);
    }
    
    // Number rows (5 rows)
    for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 5; col++) {
            const cell = document.createElement('div');
            cell.className = `preview-card-cell ${columnClasses[col]}`;
            
            if (row === 2 && col === 2) {
                cell.textContent = 'FREE';
                cell.classList.add('free-space');
            } else {
                cell.textContent = numbers[col][row];
            }
            container.appendChild(cell);
        }
    }
}

// Open card preview modal - REMOVED (cards now select directly on click)
function openCardPreview(cardNumber, cardElement) {
    // No-op: preview modal removed, cards select directly
}

// Close card preview modal - REMOVED
function closeCardPreview() {
    // No-op: preview modal removed
}

// Confirm card from preview modal - REMOVED
async function confirmCardFromPreview() {
    // No-op: preview modal removed, use confirmSelection() directly
}

// Update preview status with booked message and timer
function updatePreviewStatus() {
    const statusDiv = document.getElementById('previewStatus');
    if (!statusDiv || !timerEndTime) return;
    
    const remaining = Math.max(0, Math.floor((timerEndTime - Date.now()) / 1000));
    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    const timeStr = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    
    statusDiv.innerHTML = `
        <div class="status-booked">✓ THIS CARD BOOKED BY YOU</div>
        <div class="status-timer">${timeStr}</div>
    `;
}

// Start timer updates in preview modal
function startPreviewTimer() {
    if (previewTimerInterval) {
        clearInterval(previewTimerInterval);
    }
    
    previewTimerInterval = setInterval(() => {
        if (!hasBookedCard || !selectedCards.includes(previewCardNumber)) {
            clearInterval(previewTimerInterval);
            previewTimerInterval = null;
            return;
        }
        updatePreviewStatus();
        
        const remaining = Math.max(0, Math.floor((timerEndTime - Date.now()) / 1000));
        if (remaining <= 0) {
            clearInterval(previewTimerInterval);
            previewTimerInterval = null;
        }
    }, 500);
}

// Get room data from URL parameters or localStorage
function initializeRoomData() {
    const urlParams = window.getSPARouteSearchParams
        ? window.getSPARouteSearchParams()
        : new URLSearchParams(window.location.search);
    currentRoomId = parseInt(urlParams.get('room')) || 1;
    
    // Room stakes
    const roomStakes = {
        1: 10, 2: 20, 3: 50, 4: 100,
        5: 200, 6: 500, 7: 1000, 8: 1500, 9: 2000
    };
    currentStake = roomStakes[currentRoomId] || 10;
    
    // Update header info
    const roomNameElement = document.getElementById('roomName');
    if (roomNameElement) roomNameElement.textContent = `Room ${currentRoomId}`;
    const roomStakeElement = document.getElementById('roomStake');
    if (roomStakeElement) roomStakeElement.textContent = `${currentStake} ETB`;
    
    // Load wallet balance from logged-in user or universal wallet
    if (window.universalWallet && window.universalWallet.initialized) {
        walletBalance = window.universalWallet.getBalance();
        console.log('💰 Loaded balance from universal wallet:', walletBalance, 'ETB');
    } else {
        // Fallback to currentUser
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        walletBalance = parseFloat(currentUser.balance) || 0;
        console.log('💰 Loaded balance from currentUser:', walletBalance, 'ETB');
    }
    const walletBalanceElement = document.getElementById('walletBalance');
    if (walletBalanceElement) walletBalanceElement.textContent = walletBalance.toLocaleString();
    
    let roomTimerEndTime = null;

    // Load taken cards from localStorage if available
    const sharedState = localStorage.getItem('sharedspinwinRooms');
    if (sharedState) {
        try {
            const state = JSON.parse(sharedState);
            const roomState = state[`room${currentRoomId}`];
            if (roomState) {
                // CRITICAL: Get the saved round number first
                const savedRoundNumber = roomState.roundNumber || 1;
                currentRoundNumber = savedRoundNumber;
                
                // CRITICAL: Always restore bookings, players, and prize pool from shared state
                // These represent the current round's data
                takenCards = roomState.bookedCards || [];
                bookedCardOwners = roomState.bookedCardOwners || {};
                registeredPlayers = roomState.players || 0;
                prizePool = roomState.prizePool || 0;
                roomTimerEndTime = Number(roomState.timerEndTime) || null;
                
                console.log(`📥 Restored room state for Round ${currentRoundNumber}: ${registeredPlayers} players, ${takenCards.length} cards booked, ${prizePool} ETB prize pool`);
                
                const roomPlayersElement = document.getElementById('roomPlayers');
                if (roomPlayersElement) roomPlayersElement.textContent = registeredPlayers;
                updateCardsAvailable();
                const prizePoolElement = document.getElementById('prizePool');
                if (prizePoolElement) prizePoolElement.textContent = `${prizePool.toLocaleString()} ETB`;
                const roundInfoElement = document.getElementById('roundInfo');
                if (roundInfoElement) roundInfoElement.textContent = `Round ${currentRoundNumber}`;
                
                // Update game status
                updateGameStatus();
                
            } else {
                // No room state, initialize with round 1; the timer begins with the first booking.
                currentRoundNumber = 1;
                const roundInfoElement = document.getElementById('roundInfo');
                if (roundInfoElement) roundInfoElement.textContent = `Round ${currentRoundNumber}`;
            }
        } catch (e) {
            console.error('Error loading room state:', e);
            // Fall back to round 1 without starting a timer before the first booking.
            currentRoundNumber = 1;
            const roundInfoElement = document.getElementById('roundInfo');
            if (roundInfoElement) roundInfoElement.textContent = `Round ${currentRoundNumber}`;
        }
    } else {
        // No shared state, initialize with round 1; the timer begins with the first booking.
        currentRoundNumber = 1;
        const roundInfoElement = document.getElementById('roundInfo');
        if (roundInfoElement) roundInfoElement.textContent = `Round ${currentRoundNumber}`;
    }
    
    // Check if user has already booked a card FOR THIS ROUND
    const userStateKey = `userspinwinState_${currentRoomId}`;
    const savedUserState = localStorage.getItem(userStateKey);
    if (savedUserState) {
        try {
            const userState = JSON.parse(savedUserState);
            // CRITICAL: Only restore booking if it's for the CURRENT round
            if (userState.hasBookedCard && userState.selectedCards && userState.roundNumber === currentRoundNumber) {
                // Booking is for current round, restore it
                hasBookedCard = true;
                selectedCards = userState.selectedCards;
                console.log(`✅ Restored user booking for Round ${currentRoundNumber}:`, selectedCards);
            } else if (userState.roundNumber !== currentRoundNumber) {
                // Booking is from a different round, clear it
                console.log(`🔄 Clearing old booking from Round ${userState.roundNumber || 'unknown'} (current: ${currentRoundNumber})`);
                localStorage.removeItem(userStateKey);
                hasBookedCard = false;
                selectedCards = [];
                
                // CRITICAL: If my booking is invalid, the shared state is also stale - clear it
                if (takenCards.length > 0) {
                    console.log(`🧹 Clearing stale shared state (${takenCards.length} cards, ${registeredPlayers} players, ${prizePool} ETB)`);
                    takenCards = [];
                    registeredPlayers = 0;
                    prizePool = 0;
                    
                    // Update displays to show cleared state
                    document.getElementById('roomPlayers').textContent = '0';
                    document.getElementById('prizePool').textContent = '0 ETB';
                    updateCardsAvailable();
                    
                    // Update shared state in localStorage
                    const sharedState = JSON.parse(localStorage.getItem('sharedspinwinRooms') || '{}');
                    if (sharedState[`room${currentRoomId}`]) {
                        sharedState[`room${currentRoomId}`].bookedCards = [];
                        sharedState[`room${currentRoomId}`].players = 0;
                        sharedState[`room${currentRoomId}`].prizePool = 0;
                        sharedState[`room${currentRoomId}`].lastUpdate = Date.now();
                        localStorage.setItem('sharedspinwinRooms', JSON.stringify(sharedState));
                        console.log('✅ Shared state cleared and persisted');
                    }
                }

            }
        } catch (e) {
            console.error('Error loading user state:', e);
            // Clear corrupted state
            localStorage.removeItem(userStateKey);
        }
    }

    if (roomTimerEndTime) {
        startTimerSync(roomTimerEndTime);
    }
}

// Update game status
function updateGameStatus() {
    const statusElement = document.getElementById('gameStatus');
    const roomStatusElement = document.getElementById('roomStatus');

    if (takenCards.length >= MAX_ROOM_CARDS) {
        statusElement.textContent = `Round ${currentRoundNumber} - Room full (${MAX_ROOM_CARDS}/${MAX_ROOM_CARDS} cards)`;
        statusElement.style.color = '#ff6666';
        if (roomStatusElement) {
            roomStatusElement.textContent = 'FULL';
            roomStatusElement.style.color = '#ff6666';
        }
        return;
    }
    
    if (registeredPlayers > 0) {
        statusElement.textContent = `Round ${currentRoundNumber} - ${registeredPlayers} Player${registeredPlayers > 1 ? 's' : ''} Active`;
        statusElement.style.color = '#00ff88';
        
        // Update room status to LIVE (green)
        if (roomStatusElement) {
            roomStatusElement.textContent = 'LIVE';
            roomStatusElement.style.color = '#00ff88';
        }
    } else {
        statusElement.textContent = `Round ${currentRoundNumber} - Select Your Cards!`;
        statusElement.style.color = '#FFD700';
        
        // Update room status to WAITING (red)
        if (roomStatusElement) {
            roomStatusElement.textContent = 'WAITING';
            roomStatusElement.style.color = '#ff6666';
        }
    }
}

function autoStartBookedGame() {
    if (!hasBookedCard || autoStartTriggered) return;
    autoStartTriggered = true;
    setTimeout(() => {
        if (hasBookedCard) playGame();
        else autoStartTriggered = false;
    }, 500);
}

// Start timer synchronization
function startTimerSync(existingTimerEndTime, serverTime) {
    if (!document.getElementById('roomTimer')) return;
    if (!existingTimerEndTime) {
        if (timerInterval) clearInterval(timerInterval);
        timerInterval = null;
        timerEndTime = null;
        document.getElementById('roomTimer').textContent = '--:--';
        return;
    }

    const serverOffset = Number.isFinite(Number(serverTime)) ? Date.now() - Number(serverTime) : 0;
    // Clear any existing timer
    if (timerInterval) {
        clearInterval(timerInterval);
    }
    
    // Use existing timer end time or create new one
    if (existingTimerEndTime) {
        timerEndTime = existingTimerEndTime;
        console.log('⏱️ Continuing existing timer from saved state');
        // Save to ensure timer is persisted even when continuing
    } else {
        const now = Date.now();
        timerEndTime = now + (50 * 1000); // 50 seconds
        console.log('⏱️ Starting new 50-second countdown timer');
        
        // Save the new timer end time to shared state immediately
        saveTimerToSharedState();
    }
    
    function updateTimer() {
        const now = Date.now();
        const remainingSeconds = Math.max(0, Math.floor((timerEndTime - (now - serverOffset)) / 1000));
        
        const minutes = Math.floor(remainingSeconds / 60);
        const seconds = remainingSeconds % 60;
        const timerDisplay = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        const timerElement = document.getElementById('roomTimer');
        if (!timerElement) return;
        timerElement.textContent = timerDisplay;
        if (remainingSeconds <= 10) {
            timerElement.style.color = '#ff4444';
        } else if (remainingSeconds <= 30) {
            timerElement.style.color = '#FFA500';
        } else {
            timerElement.style.color = '#00ff88';
        }
        
        // CRITICAL: Save timer to shared state every second for continuous sync
        
        // When timer reaches 0
        if (remainingSeconds <= 0) {
            clearInterval(timerInterval);
            timerInterval = null;
            console.log('⏰ Timer finished!');
            timerElement.textContent = '00:00';
            
            // If user has booked card, auto-redirect to play page
            if (hasBookedCard) {
                console.log('🎮 Timer expired - user has booked, redirecting to play page...');
                // Save game data before redirecting
                if (typeof storeSelectedSpinwinData === 'function') {
                    storeSelectedSpinwinData();
                }
                autoStartBookedGame();
            } else {
                // No booking, start new round
                console.log('🔄 Timer expired - user did NOT book, starting new round...');
                startNewRound();
            }
        }
    }
    
    // Update immediately
    updateTimer();
    
    // Update every second
    timerInterval = setInterval(updateTimer, 500);
}

// Save timer to shared state
function saveTimerToSharedState() {
    const sharedState = JSON.parse(localStorage.getItem('sharedspinwinRooms') || '{}');
    if (!sharedState[`room${currentRoomId}`]) {
        sharedState[`room${currentRoomId}`] = {};
    }
    
    // CRITICAL: Set status based on booked cards count
    // If 0 booked cards → WAITING, if at least 1 booked → LIVE
    const roomStatus = takenCards.length === 0 ? 'WAITING' : 'LIVE';
    
    // CRITICAL: Save all room data for continuous sync
    sharedState[`room${currentRoomId}`].timerEndTime = timerEndTime;
    sharedState[`room${currentRoomId}`].timer = Math.max(0, Math.floor((timerEndTime - Date.now()) / 1000));
    sharedState[`room${currentRoomId}`].players = registeredPlayers;
    sharedState[`room${currentRoomId}`].bookedCards = takenCards;
    sharedState[`room${currentRoomId}`].prizePool = prizePool;
    sharedState[`room${currentRoomId}`].status = roomStatus;
    sharedState[`room${currentRoomId}`].roundNumber = currentRoundNumber;
    sharedState[`room${currentRoomId}`].lastUpdate = Date.now();
    
    localStorage.setItem('sharedspinwinRooms', JSON.stringify(sharedState));
    
    // Log every 10 seconds to avoid console spam
    const currentSeconds = Math.floor((timerEndTime - Date.now()) / 1000);
    if (currentSeconds % 10 === 0) {
        console.log(`💾 [SELECT] Timer & room data synced: ${currentSeconds}s, ${registeredPlayers} players, ${prizePool} ETB prize, status: ${roomStatus}`);
    }
}

// Start new round - reset everything EXCEPT wallet balance
function startNewRound() {
    console.log('🔄 Starting new round...');
    autoStartTriggered = false;
    
    try {
        // CRITICAL: Preserve wallet balance from logged-in user
        if (window.universalWallet && window.universalWallet.initialized) {
            walletBalance = window.universalWallet.getBalance();
            console.log(`💰 Wallet balance from universal wallet: ${walletBalance} ETB`);
        } else {
            const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
            walletBalance = parseFloat(currentUser.balance) || 0;
            console.log(`💰 Wallet balance from currentUser: ${walletBalance} ETB`);
        }
    } catch (e) {
        console.warn('⚠️ Wallet balance load failed:', e);
        walletBalance = 0;
    }

    try {
        // Increment round number
        currentRoundNumber++;

        // Reset round data ONLY (NOT wallet balance)
        selectedCards = [];
        hasBookedCard = false;
        takenCards = [];
        registeredPlayers = 0;
        prizePool = 0;

        // Update displays (wallet balance should remain unchanged)
        document.getElementById('roundInfo').textContent = `Round ${currentRoundNumber}`;
        document.getElementById('roomPlayers').textContent = '0';
        document.getElementById('prizePool').textContent = '0 ETB';
        updateCardsAvailable();
        document.getElementById('walletBalance').textContent = walletBalance.toLocaleString();
        
        updateGameStatus();
        updateSelectionDisplay();
        updateConfirmButton();

        // Regenerate cards
        generatespinwinCards();
    } catch (e) {
        console.error('❌ Error updating UI in startNewRound:', e);
    }

    try {
        // CRITICAL: Update shared state with new round number and reset values
        const sharedState = JSON.parse(localStorage.getItem('sharedspinwinRooms') || '{}');
        if (!sharedState[`room${currentRoomId}`]) {
            sharedState[`room${currentRoomId}`] = {};
        }
        sharedState[`room${currentRoomId}`].roundNumber = currentRoundNumber;
        sharedState[`room${currentRoomId}`].bookedCards = [];
        sharedState[`room${currentRoomId}`].players = 0;
        sharedState[`room${currentRoomId}`].prizePool = 0;
        sharedState[`room${currentRoomId}`].status = 'WAITING';
        sharedState[`room${currentRoomId}`].timerEndTime = null; // Clear old timer
        sharedState[`room${currentRoomId}`].timer = 0;
        sharedState[`room${currentRoomId}`].lastUpdate = Date.now();
        localStorage.setItem('sharedspinwinRooms', JSON.stringify(sharedState));

        // CRITICAL: Clear user state for this room to remove old bookings
        localStorage.removeItem(`userspinwinState_${currentRoomId}`);
    } catch (e) {
        console.error('❌ Error updating shared state in startNewRound:', e);
    }

    try {
        // CRITICAL: Start new timer for the new round
        console.log(`⏱️ Starting new timer for Round ${currentRoundNumber}...`);
        startTimerSync();
        console.log(`✅ Round ${currentRoundNumber} started! All data cleared. Wallet balance: ${walletBalance} ETB`);
    } catch (e) {
        console.error('❌ CRITICAL: Failed to start new timer:', e);
        // Force restart timer as last resort
        try { startTimerSync(); } catch (e2) { console.error('❌ Timer restart failed:', e2); }
    }
}

// Generate all 600 spinwin cards
function generatespinwinCards() {
    const cardsGrid = document.getElementById('cardsGrid');
    if (!cardsGrid) {
        console.error('❌ cardsGrid element not found!');
        return;
    }
    
    cardsGrid.innerHTML = '';
    
    console.log('🎴 Generating 600 spinwin cards...');
    const roomIsFull = takenCards.length >= MAX_ROOM_CARDS;
    
    for (let i = 1; i <= 600; i++) {
        const cardDiv = document.createElement('div');
        cardDiv.className = 'spinwin-card-item-ptop';
        cardDiv.dataset.cardNumber = i;
        
        if (hasBookedCard && selectedCards.includes(i)) {
            cardDiv.classList.add('booked');
            cardDiv.innerHTML = i;
            cardDiv.style.pointerEvents = 'none';
        } else if (takenCards.includes(i)) {
            // Card is already taken by another player
            cardDiv.classList.add('taken');
            cardDiv.innerHTML = `
                <div style="position: relative;">
                    <div style="font-size: 11px; font-weight: 700;">${i}</div>
                </div>
            `;
            cardDiv.style.pointerEvents = 'none';
        } else if (selectedCards.includes(i)) {
            // Card is selected but not booked yet
            cardDiv.classList.add('selected');
            cardDiv.innerHTML = i;
            cardDiv.addEventListener('click', function() {
                selectCard(i, cardDiv);
            });
        } else {
            // Card is available - click to select directly
            cardDiv.innerHTML = i;
            if (roomIsFull) {
                cardDiv.classList.add('room-full');
            } else {
                cardDiv.addEventListener('click', function() {
                    selectCard(i, cardDiv);
                });
            }
        }
        
        cardsGrid.appendChild(cardDiv);
        updateBookedCardOwnerBadge(cardDiv, i);
    }
    
    console.log(`✅ Generated 600 card options; ${Math.max(0, MAX_ROOM_CARDS - takenCards.length)} room booking spaces remain`);
}

// Select a card
function selectCard(cardNumber, cardElement) {
    // Prevent selecting if already booked
    if (hasBookedCard) {
        showNotification('Cards already booked, cannot change selection', 'warning');
        console.log('Cards already booked, cannot change selection');
        return;
    }
    
    // Prevent selecting taken cards
    if (cardElement.classList.contains('taken')) {
        showNotification(`Card ${cardNumber} is already taken`, 'error');
        console.log(`Card ${cardNumber} is already taken`);
        return;
    }
    
    const isAlreadySelected = selectedCards.includes(cardNumber);
    
    if (isAlreadySelected) {
        // Deselect card
        cardElement.classList.remove('selected');
        selectedCards = selectedCards.filter(num => num !== cardNumber);
        console.log(`Card ${cardNumber} deselected`);
    } else {
        if (takenCards.length >= MAX_ROOM_CARDS) {
            showNotification('This room is full. No more cards can be booked this round.', 'warning');
            return;
        }
        // Check max cards limit
        const remainingRoomCards = Math.max(0, MAX_ROOM_CARDS - takenCards.length);
        const playerCardLimit = Math.min(MAX_CARDS, remainingRoomCards);
        if (selectedCards.length >= playerCardLimit) {
            if (remainingRoomCards <= selectedCards.length) {
                showNotification('There are no more cards available in this room.', 'warning');
                return;
            }
            showNotification(`Maximum ${MAX_CARDS} cards allowed per player!`, 'warning');
            return;
        }
        
        // Select card
        cardElement.classList.add('selected');
        selectedCards.push(cardNumber);
        console.log(`Card ${cardNumber} selected`);
    }
    
    updateSelectionDisplay();
    updateConfirmButton();
    
    // Broadcast card selection to other users
    if (window.spinwinSocket && window.spinwinSocket.connected) {
        window.spinwinSocket.emit('card_selected', {
            roomId: currentRoomId,
            cardNumbers: selectedCards,
            playerId: window.spinwinSocket.id
        });
        console.log('📤 Broadcasted card selection to other users');
    }
}

// Update selection display
function updateSelectionDisplay() {
    const selectedCardDisplay = document.getElementById('selectedCard');
    const selectedCardDisplay2 = document.getElementById('selectedCard2');
    
    let displayText = '#000';
    if (selectedCards.length === 1) {
        displayText = `#${String(selectedCards[0]).padStart(3, '0')}`;
    } else if (selectedCards.length > 1) {
        displayText = `${selectedCards.length} cards selected`;
    }
    
    selectedCardDisplay.textContent = displayText;
    if (selectedCardDisplay2) {
        selectedCardDisplay2.textContent = displayText;
    }
    
    const totalCost = currentStake * selectedCards.length;
    const costText = `${totalCost} ETB`;
    
    document.getElementById('totalCost').textContent = costText;
    const totalCost2 = document.getElementById('totalCost2');
    if (totalCost2) {
        totalCost2.textContent = costText;
    }
}

// Update cards available display (both mobile and desktop)
function updateCardsAvailable() {
    const available = Math.max(0, MAX_ROOM_CARDS - takenCards.length);
    const cardsAvailable = document.getElementById('cardsAvailable');
    if (cardsAvailable) cardsAvailable.textContent = available;
    const cardsAvailable2 = document.getElementById('cardsAvailable2');
    if (cardsAvailable2) {
        cardsAvailable2.textContent = available;
    }
}

// Update confirm button
function updateConfirmButton() {
    const confirmBtn = document.getElementById('confirmBtn');
    const playBtn = document.getElementById('playBtn');
    const confirmBtn2 = document.getElementById('confirmBtn2');
    const playBtn2 = document.getElementById('playBtn2');
    
    if (!confirmBtn || !playBtn) {
        console.error('❌ Button elements not found!');
        return;
    }

    if (bookingRequestPending) {
        [confirmBtn, confirmBtn2].filter(Boolean).forEach(button => {
            button.disabled = true;
            button.textContent = 'BOOKING...';
        });
        [playBtn, playBtn2].filter(Boolean).forEach(button => {
            button.disabled = true;
            button.onclick = null;
        });
        return;
    }
    
    if (hasBookedCard) {
        // Cards start automatically when the shared room timer expires.
        const bookedText = `✓ ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''} BOOKED`;
        
        confirmBtn.disabled = true;
        confirmBtn.classList.add('booked');
        confirmBtn.textContent = bookedText;
        
        if (confirmBtn2) {
            confirmBtn2.disabled = true;
            confirmBtn2.classList.add('booked');
            confirmBtn2.textContent = bookedText;
        }
        
        console.log('🔒 Manual PLAY remains disabled; room timer starts the game');
    } else if (selectedCards.length > 0) {
        // Cards selected but NOT booked - DISABLE play button
        const confirmText = `CONFIRM ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''}`;
        
        confirmBtn.disabled = false;
        confirmBtn.classList.remove('booked');
        confirmBtn.textContent = confirmText;
        confirmBtn.onclick = confirmSelection;
        
        if (confirmBtn2) {
            confirmBtn2.disabled = false;
            confirmBtn2.classList.remove('booked');
            confirmBtn2.textContent = confirmText;
            confirmBtn2.onclick = confirmSelection;
        }
        
        // Disable play button until booking is confirmed
        playBtn.disabled = true;
        playBtn.onclick = null;
        
        if (playBtn2) {
            playBtn2.disabled = true;
            playBtn2.onclick = null;
        }
        
        console.log('🔒 PLAY button disabled (card selected but not booked)');
    } else {
        // No cards selected - DISABLE play button
        confirmBtn.disabled = true;
        confirmBtn.classList.remove('booked');
        confirmBtn.textContent = 'SELECT CARD';
        
        if (confirmBtn2) {
            confirmBtn2.disabled = true;
            confirmBtn2.classList.remove('booked');
            confirmBtn2.textContent = 'SELECT CARD';
        }
        
        // Disable play button when no cards selected
        playBtn.disabled = true;
        playBtn.onclick = null;
        
        if (playBtn2) {
            playBtn2.disabled = true;
            playBtn2.onclick = null;
        }
        
        console.log('🔒 PLAY button disabled (no cards selected)');
    }

    [playBtn, playBtn2].filter(Boolean).forEach(button => {
        button.disabled = true;
        button.onclick = null;
        button.textContent = '▶ AUTO START';
        button.title = 'The game starts automatically when the room timer reaches 00:00';
        button.setAttribute('aria-label', 'Game starts automatically when the room timer reaches zero');
    });
}

// Confirm selection
async function confirmSelection() {
    if (bookingRequestPending || hasBookedCard) return;
    if (selectedCards.length === 0) {
        showNotification('Please select at least one card!', 'warning');
        return;
    }
    if (takenCards.length + selectedCards.length > MAX_ROOM_CARDS) {
        showNotification('The room does not have enough card spaces left. Please update your selection.', 'warning');
        return;
    }
    const totalCost = currentStake * selectedCards.length;
    
    // CRITICAL: Send booking to server FIRST (server is source of truth)
    const bookingToken = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    if (!bookingToken) {
        showNotification('Please sign in again before booking a card.', 'error');
        return;
    }
    bookingRequestPending = true;
    updateConfirmButton();
    const bookingSocket = await window.waitForSpinwinSocket();
    if (bookingSocket) {
        console.log('📤 [SERVER BOOKING] Sending booking to server...');
        const bookingCardData = selectedCards.map(cardId => ({
            cardId: Number(cardId),
            columnNumbers: generateCardPreviewNumbers(Number(cardId))
        }));
        try {
            clearBookingRequestTimeout();
            bookingRequestTimeout = setTimeout(() => {
                if (!bookingRequestPending) return;
                bookingRequestTimeout = null;
                bookingRequestPending = false;
                updateConfirmButton();
                const previewConfirmBtn = document.getElementById('previewConfirmBtn');
                if (previewConfirmBtn && previewCardNumber) {
                    previewConfirmBtn.disabled = false;
                    previewConfirmBtn.textContent = 'CONFIRM CARD';
                }
                showNotification('Booking confirmation timed out. Room state has been requested; check your cards before retrying.', 'error');
                try {
                    window.spinwinSocket.emit('get_room_state', { roomId: currentRoomId, gameType: 'spinwin' });
                } catch (error) {
                    console.warn('Could not refresh Spin Win room state after booking timeout:', error);
                }
            }, 15000);
            bookingSocket.emit('book_card', {
                roomId: currentRoomId,
                cardNumbers: selectedCards,
                playerName: 'Player',
                gameType: 'spinwin',
                token: bookingToken,
                cardData: bookingCardData
            });
        } catch (error) {
            clearBookingRequestTimeout();
            bookingRequestPending = false;
            updateConfirmButton();
            console.error('❌ Could not send Spin Win booking request:', error);
            showNotification('Could not send your booking. Please try again.', 'error');
            return;
        }
        
        // Wait for server confirmation before updating local state
        // The server will broadcast the update to all clients
        console.log('⏳ [SERVER BOOKING] Waiting for server confirmation...');
        showNotification('Booking card... Please wait', 'info');
        return; // Exit here, server will handle the rest via socket events
    } else {
        bookingRequestPending = false;
        updateConfirmButton();
        showNotification('The game server is reconnecting. Please try booking again in a moment.', 'error');
        return;
    }
    
    // LOCAL MODE (fallback when server not connected)
    // Deduct from database and update balance
    const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || '{}');
    if (currentUser.id) {
        try {
            const response = await fetch(`/api/auth/user/${currentUser.id}/balance`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ balance: walletBalance - totalCost })
            });
            const data = await response.json();
            if (data.success) {
                walletBalance = walletBalance - totalCost;
                currentUser.balance = walletBalance;
                sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                localStorage.setItem('currentUser', JSON.stringify(currentUser));
                console.log('💰 Balance deducted from database:', totalCost, 'ETB');
            } else {
                showNotification('Failed to deduct balance!', 'error');
                return;
            }
        } catch (error) {
            console.error('❌ Error deducting balance:', error);
            showNotification('Connection error!', 'error');
            return;
        }
    } else {
        walletBalance -= totalCost;
        currentUser.balance = walletBalance;
        localStorage.setItem('currentUser', JSON.stringify(currentUser));
        sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
    }
    document.getElementById('walletBalance').textContent = walletBalance.toLocaleString();
    
    // Mark as booked
    hasBookedCard = true;
    
    // Update taken cards and players
    takenCards = [...takenCards, ...selectedCards];
    registeredPlayers++;
    
    // Calculate prize pool (show total stakes, platform profit hidden)
    const totalStake = currentStake * takenCards.length;
    prizePool = Math.floor(totalStake * sharedGamePayoutRate / 100);
    
    // Update displays
    document.getElementById('roomPlayers').textContent = registeredPlayers;
    updateCardsAvailable();
    document.getElementById('prizePool').textContent = `${prizePool.toLocaleString()} ETB`;
    updateGameStatus();
    
    // Save to localStorage WITH ROUND NUMBER
    const userState = {
        roomId: currentRoomId,
        selectedCards: selectedCards,
        hasBookedCard: true,
        walletBalance: walletBalance,
        roundNumber: currentRoundNumber, // CRITICAL: Save round number
        timestamp: Date.now()
    };
    localStorage.setItem(`userspinwinState_${currentRoomId}`, JSON.stringify(userState));
    
    // CRITICAL: Update shared state immediately for cross-tab sync
    const sharedState = JSON.parse(localStorage.getItem('sharedspinwinRooms') || '{}');
    if (!sharedState[`room${currentRoomId}`]) {
        sharedState[`room${currentRoomId}`] = {};
    }
    sharedState[`room${currentRoomId}`].bookedCards = takenCards;
    sharedState[`room${currentRoomId}`].players = registeredPlayers;
    sharedState[`room${currentRoomId}`].prizePool = prizePool;
    sharedState[`room${currentRoomId}`].status = 'LIVE';
    sharedState[`room${currentRoomId}`].timerEndTime = timerEndTime;
    sharedState[`room${currentRoomId}`].roundNumber = currentRoundNumber;
    sharedState[`room${currentRoomId}`].lastUpdate = Date.now();
    localStorage.setItem('sharedspinwinRooms', JSON.stringify(sharedState));
    
    console.log('✅ Card booking confirmed and synced to shared state:', userState);
    console.log('📤 Shared state updated:', sharedState[`room${currentRoomId}`]);
    
    // Regenerate cards to show booked state
    generatespinwinCards();
    updateConfirmButton();
    
    // REMOVED: Auto-simulation disabled - only REAL players now
    console.log('✅ Card booking complete - waiting for real players');
    
    // Show beautiful success notification
    const displayedBalance = window.formatWalletBalance
        ? window.formatWalletBalance(walletBalance)
        : '**** ETB';
    showNotification(`Card${selectedCards.length > 1 ? 's' : ''} ${selectedCards.join(', ')} booked! Total: ${totalCost} ETB | New Balance: ${displayedBalance}`, 'success');
}

// Play game
function playGame() {
    if (!hasBookedCard || selectedCards.length === 0) {
        showNotification('Please book a card first!', 'warning');
        return;
    }
    
    // Determine status based on players
    const gameStatus = registeredPlayers > 0 ? 'LIVE' : 'WAITING';
    
    // Get or generate username
    let username = localStorage.getItem('spinwinUsername');
    if (!username) {
        // Generate a random username like "Player123"
        username = 'Player' + Math.floor(Math.random() * 10000);
        localStorage.setItem('spinwinUsername', username);
        console.log('🎮 Generated new username:', username);
    }
    
    // Save game data for play page
    const gameData = {
        roomId: currentRoomId,
        roomName: `Room ${currentRoomId}`,
        roundNumber: currentRoundNumber,
        selectedCards: selectedCards,
        prizePool: prizePool,
        stake: currentStake,
        playersCount: registeredPlayers,
        totalCards: selectedCards.length,
        walletBalance: walletBalance,
        username: username, // Use actual username
        status: gameStatus, // CRITICAL: Send status to play page
        countdownSecondsRemaining: Math.max(0, Math.floor(((Number(timerEndTime) || 0) - Date.now()) / 1000)),
        timerEndTime: Number(timerEndTime) || Date.now(),
        timestamp: Date.now()
    };
    
    localStorage.setItem('spinwinGameData', JSON.stringify(gameData));
    
    console.log('🎮 Starting game with complete data:');
    console.log('   Room ID:', gameData.roomId);
    console.log('   Room Name:', gameData.roomName);
    console.log('   Round Number:', gameData.roundNumber);
    console.log('   Selected Cards:', gameData.selectedCards);
    console.log('   Prize Pool:', gameData.prizePool, 'ETB');
    console.log('   Stake:', gameData.stake, 'ETB');
    console.log('   Players Count:', gameData.playersCount);
    console.log('   Wallet Balance:', gameData.walletBalance, 'ETB');
    console.log('   Username:', gameData.username);
    console.log('   Status:', gameData.status);
    console.log('   Full Data:', gameData);
    
    // Redirect to play page in play folder
    window.navigateGameRoute('/spinwin/play');
}

// Go back to rooms list
function goBack() {
    window.navigateGameRoute('/spinwin');
}

function initializeSpinwinSelectPage() {
    if (document.body.dataset.spinwinSelectInitialized === 'true') return;
    document.body.dataset.spinwinSelectInitialized = 'true';
    console.log('🎰 Spinwin Select Card page loaded');
    console.log('Current URL:', window.location.href);
    console.log('URL parameters:', window.location.search);
    
    initializeRoomData();
    generatespinwinCards();
    updateSelectionDisplay();
    updateConfirmButton();
    
    // Modal close handlers
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') {
            closeCardPreview();
        }
    });

    const modal = document.getElementById('cardPreviewModal');
    if (modal) {
        modal.addEventListener('click', function(e) {
            if (e.target === modal || e.target.classList.contains('card-preview-backdrop')) {
                closeCardPreview();
            }
        });
    }

    console.log('✅ Spinwin Select Card page initialization complete');
    console.log('📊 Room:', currentRoomId);
    console.log('📊 Round:', currentRoundNumber);
    console.log('📊 Wallet:', walletBalance);
    console.log('📊 Has Booked:', hasBookedCard);
    console.log('📊 Selected Cards:', selectedCards);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeSpinwinSelectPage, { once: true });
} else {
    initializeSpinwinSelectPage();
}
window.addEventListener('pageLoaded', event => {
    if (event.detail && event.detail.page === 'spinwin-select') initializeSpinwinSelectPage();
});


// Socket.IO Real-Time Synchronization
if (typeof io !== 'undefined') {
    console.log('🔌 Initializing socket connection for select page...');
    
    // Track cards selected by other players (not yet booked)
    othersSelectedCards = [];
    
    // Wait for socket to be initialized by spinwin-socket-client.js
    (function attachSpinWinSelectSocket(attempt) {
        if (window.spinwinSocket) {
            const socket = window.spinwinSocket;
            socket.on('error', () => {
                if (!bookingRequestPending) return;
                clearBookingRequestTimeout();
                bookingRequestPending = false;
                updateConfirmButton();
            });
            console.log('✅ Socket connected for select page');
            
            // Emit card selection to other users
            function broadcastCardSelection() {
                if (selectedCards.length > 0 && !hasBookedCard) {
                    socket.emit('card_selected', {
                        roomId: currentRoomId,
                        cardNumbers: selectedCards,
                        playerId: socket.id
                    });
                    console.log('📤 Broadcasted card selection:', selectedCards);
                }
            }

            socket.on('room_game_started', data => {
                if (data.gameType === 'spinwin' && Number(data.roomId) === currentRoomId) {
                    autoStartBookedGame();
                }
            });

            socket.on('timer_update', data => {
                if (data.gameType && data.gameType !== 'spinwin') return;
                const timerRoom = data.rooms && data.rooms[currentRoomId];
                const timerRound = Number(data.roundNumber || (timerRoom && timerRoom.roundNumber));
                if (Number.isFinite(timerRound) && timerRound < currentRoundNumber) return;
                if (Number.isFinite(timerRound) && timerRound > currentRoundNumber) {
                    currentRoundNumber = timerRound;
                    document.getElementById('roundInfo').textContent = `Round ${currentRoundNumber}`;
                }
                const roomData = data.rooms && data.rooms[currentRoomId];
                if (!roomData) return;
                if (Number(roomData.timer) <= 0 ||
                    roomData.phase === 'playing' ||
                    roomData.status === 'PLAYING') {
                    autoStartBookedGame();
                }
            });
            
            // Listen for other players' card selections
            socket.on('card_selected_by_other', (data) => {
                console.log('👥 Other player selected cards:', data);
                
                if (data.roomId === currentRoomId && data.playerId !== socket.id) {
                    // Update others' selected cards
                    othersSelectedCards = data.cardNumbers || [];
                    
                    // Update visual display
                    updateCardVisuals();
                }
            });
            
            // Listen for room state updates from server
            socket.on('room_state_update', (data) => {
                console.log('📡 Received room state update:', data);
                
                if (data.roomId === currentRoomId) {
                    const stateRound = Number(data.roundNumber);
                    if (Number.isFinite(stateRound) && stateRound < currentRoundNumber) return;
                    if (Number.isFinite(stateRound)) currentRoundNumber = stateRound;
                    if (data.bookedCardOwners && typeof data.bookedCardOwners === 'object') {
                        bookedCardOwners = data.bookedCardOwners;
                        updateCardVisuals();
                    }
                    // Update taken cards (booked cards)
                    if (data.bookedCards && Array.isArray(data.bookedCards)) {
                        takenCards = data.bookedCards;
                        console.log(`🔄 Updated taken cards: ${takenCards.length} cards booked`);
                        
                        // Update visual display of all cards
                        updateCardVisuals();
                    }
                    
                    // Update players count
                    if (typeof data.players !== 'undefined') {
                        registeredPlayers = data.players;
                        const roomPlayersElement = document.getElementById('roomPlayers');
                        if (roomPlayersElement) roomPlayersElement.textContent = registeredPlayers;
                    }
                    
                    // Update prize pool
                    if (typeof data.prizePool !== 'undefined') {
                        prizePool = data.prizePool;
                        const prizePoolElement = document.getElementById('prizePool');
                        if (prizePoolElement) prizePoolElement.textContent = `${prizePool.toLocaleString()} ETB`;
                    }
                    
                    // Update cards available
                    updateCardsAvailable();
                    
                    // Update round number
                    if (typeof data.roundNumber !== 'undefined') {
                        currentRoundNumber = data.roundNumber;
                        const roundInfoElement = document.getElementById('roundInfo');
                        if (roundInfoElement) roundInfoElement.textContent = `Round ${currentRoundNumber}`;
                    }
                    
                    // Update timer
                    if (data.timerEndTime) {
                        timerEndTime = data.timerEndTime;
                        startTimerSync(data.timerEndTime, data.serverTime);
                    }
                    
                    // Update game status
                    if (data.status) {
                        updateGameStatus();
                    }
                    if (data.phase === 'playing' || data.status === 'PLAYING' || Number(data.timer) <= 0) {
                        autoStartBookedGame();
                    }
                }
            });
            
            // Listen for booking confirmations
            socket.on('booking_confirmed', async (data) => {
                console.log('✅ Booking confirmed:', data);
                
                if (data.roomId === currentRoomId) {
                    const bookingRound = Number(data.roundNumber || (data.state && data.state.roundNumber));
                    if (Number.isFinite(bookingRound) && bookingRound < currentRoundNumber) return;
                    if (Array.isArray(data.cardNumbers) && data.playerName) {
                        data.cardNumbers.forEach(cardNumber => {
                            bookedCardOwners[Number(cardNumber)] = String(data.playerName);
                        });
                    }
                    // Check if this is OUR booking
                    const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
                    const isOurBooking = data.userId != null
                        ? Number(data.userId) === Number(currentUser.id)
                        : data.cardNumbers && data.cardNumbers.some(card => selectedCards.includes(card));
                    
                    if (isOurBooking) {
                        clearBookingRequestTimeout();
                        bookingRequestPending = false;
                        if (!hasBookedCard && !bookingChargeInFlight) {
                            bookingChargeInFlight = true;
                            try {
                                console.log('✅ Our booking and stake were confirmed by the server');
                                const charged = Number(data.totalStakes) || currentStake * selectedCards.length;
                                const serverBalance = Number(data.balance);
                                if (Number.isFinite(serverBalance)) {
                                    walletBalance = serverBalance;
                                    currentUser.balance = walletBalance;
                                    sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                                    localStorage.setItem('currentUser', JSON.stringify(currentUser));
                                    if (window.universalWallet) window.universalWallet.setBalance(walletBalance);

                                    if (window.walletSync && typeof window.walletSync.routeStake === 'function') {
                                        const fundResult = await window.walletSync.routeStake(charged, walletBalance);
                                        if (fundResult.success) walletBalance = fundResult.newBalance;
                                        else {
                                            console.error('❌ Could not route optional Spin Win stake contribution:', fundResult.message);
                                            showNotification('Card booked; your optional fund contribution could not be processed.', 'warning');
                                        }
                                    }
                                } else if (window.walletSync) {
                                    const syncResult = await window.walletSync.syncFromServer();
                                    if (syncResult.success) walletBalance = syncResult.balance;
                                    else console.error('❌ Could not refresh the confirmed Spin Win wallet balance:', syncResult.message);
                                }
                                document.getElementById('walletBalance').textContent = walletBalance.toLocaleString();

                                hasBookedCard = true;
                                const userState = {
                                    roomId: currentRoomId,
                                    selectedCards: selectedCards,
                                    hasBookedCard: true,
                                    walletBalance: walletBalance,
                                    roundNumber: currentRoundNumber,
                                    timestamp: Date.now()
                                };
                                localStorage.setItem(`userspinwinState_${currentRoomId}`, JSON.stringify(userState));
                                updateConfirmButton();
                                showNotification(`Card${selectedCards.length > 1 ? 's' : ''} booked successfully!`, 'success');
                            } catch (bookingError) {
                                console.error('❌ Could not refresh the confirmed Spin Win booking:', bookingError);
                                hasBookedCard = true;
                                showNotification('Card booked by the server; wallet display could not be refreshed.', 'warning');
                            } finally {
                                bookingChargeInFlight = false;
                            }
        }
                        
                    }
                    
                    // Add the booked cards to taken cards if not already there
                    if (data.cardNumbers && Array.isArray(data.cardNumbers)) {
                        data.cardNumbers.forEach(cardNum => {
                            if (!takenCards.includes(cardNum)) {
                                takenCards.push(cardNum);
                            }
                        });
                        console.log(`➕ Updated taken cards: ${takenCards.length} total`);
                        
                        // Update visual display
                        updateCardVisuals();
                    }
                    
                    // Update counts
                    if (typeof data.players !== 'undefined') {
                        registeredPlayers = data.players;
                        document.getElementById('roomPlayers').textContent = registeredPlayers;
                    }
                    
                    if (typeof data.prizePool !== 'undefined') {
                        prizePool = data.prizePool;
                        document.getElementById('prizePool').textContent = `${prizePool.toLocaleString()} ETB`;
                    }
                    
                    updateCardsAvailable();
                    updateGameStatus();
                }
            });
            
            // Listen for round reset
            socket.on('round_reset', (data) => {
                console.log('🔄 Round reset received:', data);
                
                if (data.roomId === currentRoomId) {
                    const resetRound = Number((data.state && data.state.roundNumber) || data.roundNumber);
                    if (Number.isFinite(resetRound) && resetRound < currentRoundNumber) return;
                    // Clear all bookings
                    takenCards = [];
                    selectedCards = [];
                    hasBookedCard = false;
                    clearBookingRequestTimeout();
                    bookingRequestPending = false;
                    registeredPlayers = 0;
                    prizePool = 0;
                    const resetState = data.state || {};
                    currentRoundNumber = Number(resetState.roundNumber || data.roundNumber) || currentRoundNumber + 1;
                    
                    // Update displays
                    document.getElementById('roomPlayers').textContent = '0';
                    document.getElementById('prizePool').textContent = '0 ETB';
                    updateCardsAvailable();
                    document.getElementById('roundInfo').textContent = `Round ${currentRoundNumber}`;
                    
                    // Reset all cards visually
                    updateCardVisuals();
                    updateSelectionDisplay();
                    updateConfirmButton();
                    if (resetState.timerEndTime) {
                        startTimerSync(resetState.timerEndTime, resetState.serverTime);
                    }
                    
                    showNotification('New round started! Select your cards.', 'info');
                }
            });
            
            // Request initial room state
            socket.emit('get_room_state', { roomId: currentRoomId, gameType: 'spinwin' });
            console.log(`📤 Requested initial state for room ${currentRoomId}`);
            
        } else {
            if (attempt === 0) console.warn('⚠️ Socket not available yet; waiting to attach select-page listeners.');
            if (attempt < 120) {
                setTimeout(() => attachSpinWinSelectSocket(attempt + 1), 500);
            } else {
                console.error('❌ Could not attach Spin Win select-page socket listeners after 60 seconds.');
            }
        }
    })(0);
} else {
    console.warn('⚠️ Socket.IO not loaded, real-time sync disabled');
}

// Function to update card visuals based on taken cards
function updateCardVisuals() {
    const allCards = document.querySelectorAll('.spinwin-card-item-ptop');
    const roomIsFull = takenCards.length >= MAX_ROOM_CARDS;
    
    allCards.forEach(card => {
        const cardNumber = Number(card.getAttribute('data-card-number'));
        if (!Number.isFinite(cardNumber)) return;
        const isTaken = takenCards.some(number => Number(number) === cardNumber);
        const isSelectedByUs = selectedCards.some(number => Number(number) === cardNumber);
        const isSelectedByOther = othersSelectedCards.some(number => Number(number) === cardNumber);
        
        // Remove all state classes first
        card.classList.remove('selected', 'booked', 'taken', 'selected-by-other', 'room-full');
        card.style.pointerEvents = '';
        card.style.cursor = '';
        
        if (isTaken) {
            // Booked cards remain distinct from a temporary selection by another player.
            if (isSelectedByUs && hasBookedCard) {
                // This is OUR booked card.
                card.classList.add('booked');
            } else {
                // This card is booked by someone else.
                card.classList.add('taken');
                card.style.pointerEvents = 'none';
                card.style.cursor = 'not-allowed';
            }
        } else if (isSelectedByUs) {
            // Card is selected by us but not booked yet.
            card.classList.add('selected');
        } else if (isSelectedByOther) {
            // Card is selected by another player but not booked yet.
            card.classList.add('selected-by-other');
            card.style.pointerEvents = 'none';
            card.style.cursor = 'not-allowed';
        } else if (roomIsFull) {
            card.classList.add('room-full');
            card.style.pointerEvents = 'none';
            card.style.cursor = 'not-allowed';
        }
        updateBookedCardOwnerBadge(card, cardNumber);
    });
    
    console.log(`🎨 Updated card visuals: ${takenCards.length} booked, ${selectedCards.length} selected by us, ${othersSelectedCards.length} selected by others`);
}

function updateBookedCardOwnerBadge(card, cardNumber) {
    const oldBadge = card.querySelector('.booked-card-owner');
    if (oldBadge) oldBadge.remove();
    let ownerName = bookedCardOwners[cardNumber];
    if (!ownerName && hasBookedCard && selectedCards.includes(cardNumber)) {
        const currentUser = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
        ownerName = currentUser.username;
    }
    if (!takenCards.some(number => Number(number) === Number(cardNumber)) || !ownerName) return;
    const badge = document.createElement('span');
    badge.className = 'booked-card-owner';
    badge.textContent = `👤 ${ownerName}`;
    badge.title = `Booked by ${ownerName}`;
    card.appendChild(badge);
}

function refreshSpinWinRoomFromStorage() {
    try {
        const sharedRooms = JSON.parse(localStorage.getItem('sharedspinwinRooms') || '{}');
        const roomState = sharedRooms[`room${currentRoomId}`];
        if (!roomState) return;

        const nextCards = Array.isArray(roomState.bookedCards)
            ? roomState.bookedCards.map(Number).filter(Number.isInteger)
            : [];
        const cardsChanged = JSON.stringify([...takenCards].sort((a, b) => a - b))
            !== JSON.stringify([...nextCards].sort((a, b) => a - b));
        takenCards = nextCards;
        const oldOwners = JSON.stringify(bookedCardOwners);
        bookedCardOwners = roomState.bookedCardOwners || bookedCardOwners;
        registeredPlayers = Number(roomState.players) || 0;
        prizePool = Number(roomState.prizePool) || 0;
        currentRoundNumber = Number(roomState.roundNumber) || currentRoundNumber;
        timerEndTime = Number(roomState.timerEndTime) || null;

        const playersElement = document.getElementById('roomPlayers');
        if (playersElement) playersElement.textContent = String(registeredPlayers);
        const prizeElement = document.getElementById('prizePool');
        if (prizeElement) prizeElement.textContent = `${prizePool.toLocaleString()} ETB`;
        const roundElement = document.getElementById('roundInfo');
        if (roundElement) roundElement.textContent = `Round ${currentRoundNumber}`;
        const timerElement = document.getElementById('roomTimer');
        if (timerElement) {
            const remaining = timerEndTime ? Math.max(0, Math.floor((timerEndTime - Date.now()) / 1000)) : 0;
            timerElement.textContent = timerEndTime
                ? `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`
                : '--:--';
        }

        updateCardsAvailable();
        if (cardsChanged) {
            updateCardsAvailable();
            generatespinwinCards();
        } else if (oldOwners !== JSON.stringify(bookedCardOwners)) {
            updateCardVisuals();
        }
        updateGameStatus();
    } catch (error) {
        console.error('Could not refresh Spin Win room status from shared storage:', error);
    }
}

setInterval(refreshSpinWinRoomFromStorage, 500);

// ---- GameSession: server-backed per-player session ----

function gsGetState() {
    return {
        selectedCards: selectedCards,
        hasBookedCard: hasBookedCard,
        currentRoomId: currentRoomId,
        currentStake: currentStake,
        currentRoundNumber: currentRoundNumber,
        walletBalance: walletBalance
    };
}

function gsApplyState(data) {
    if (!data) return;
    if (Array.isArray(data.selectedCards)) selectedCards = data.selectedCards;
    if (typeof data.hasBookedCard === 'boolean') hasBookedCard = data.hasBookedCard;
    if (typeof data.currentRoomId === 'number') currentRoomId = data.currentRoomId;
    if (typeof data.currentRoundNumber === 'number') currentRoundNumber = data.currentRoundNumber;
    if (typeof data.currentStake === 'number') currentStake = data.currentStake;
    if (typeof data.walletBalance === 'number') walletBalance = data.walletBalance;

    if (typeof updateCardVisuals === 'function') updateCardVisuals();
    if (typeof generateBingoCards === 'function')     generatespinwinCards();
    if (typeof updateCardsAvailable === 'function') updateCardsAvailable();
}

function gsNewRound() {
    selectedCards = [];
    hasBookedCard = false;
    currentRoundNumber = 1;
    currentStake = (function () {
        var stakes = { 1: 10, 2: 20, 3: 50, 4: 100, 5: 200, 6: 500, 7: 1000, 8: 1500, 9: 2000 };
        return stakes[currentRoomId] || 10;
    })();
}

function gsResetLocal() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (previewTimerInterval) { clearInterval(previewTimerInterval); previewTimerInterval = null; }
}

if (typeof GameSession !== 'undefined' && GameSession.boot) {
    GameSession.boot({
        game: 'spinwin-select',
        getState: gsGetState,
        applyState: gsApplyState,
        newRound: gsNewRound,
        resetLocal: gsResetLocal
    });
}
