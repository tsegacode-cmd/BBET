// Bingo Games JavaScript
console.log('🎱 Bingo Games page loaded');

// Global variables
let selectedCards = [];
const MAX_CARDS = 1;
let hasBookedCard = false;
let takenCards = [];
let currentRoundNumber = 1;
let lastResetDate = null;
let currentSpeedBingoRoundNumber = 1;
let speedBingoLastResetDate = null;
let registeredPlayers = 0;
let sharedGamePayoutRate = 77;
let roomCountdownSeconds = 120;

window.getConfiguredGameTimerSeconds('bingo', 120).then(seconds => {
    roomCountdownSeconds = seconds;
    window.applyConfiguredGameTimerToWaitingRooms('sharedBingoRooms', seconds);
});

fetch('/api/game-rtp/bingo', { cache: 'no-store' })
    .then(response => {
        if (!response.ok) throw new Error(`RTP settings request failed (${response.status})`);
        return response.json();
    })
    .then(data => {
        const rate = Number(data.settings && data.settings.rtp);
        if (!data.success || !Number.isFinite(rate) || rate < 0 || rate > 99) {
            throw new Error(data.message || 'Bingo payout setting was invalid');
        }
        sharedGamePayoutRate = rate;
    })
    .catch(error => console.warn('Could not load Bingo prize payout setting:', error));

// Timer variables
let gameTimerInterval = null;
let isTimerRunning = false;
let isGamePlaying = false;

// Speed Bingo timer variables
let speedBingoTimerInterval = null;
let isSpeedBingoTimerRunning = false;
let isSpeedBingoGamePlaying = false;

// Room list timer intervals - track intervals for each room
let roomTimerIntervals = {};

// Background timer intervals - track background timers for all rooms
let backgroundTimerIntervals = {};

// Shared state synchronization
let sharedStateSyncInterval = null;
let lastKnownSharedStateTimestamp = 0;

// State persistence functions - SHARED STATE VERSION
// Initialize shared state structure for all rooms
function initializeSharedState() {
    const sharedState = localStorage.getItem('sharedBingoRooms');
    if (!sharedState) {
        const initialState = {};
        for (let i = 1; i <= 9; i++) {
            initialState[`room${i}`] = {
                timer: roomCountdownSeconds,
                timerStartTime: null,
                timerEndTime: null,
                players: 0,
                bookedCards: [],
                status: 'WAITING',
                prizePool: 0,
                roundNumber: 1,
                lastUpdate: Date.now()
            };
        }

        localStorage.setItem('sharedBingoRooms', JSON.stringify(initialState));
        console.log('🌐 Initialized shared state for all rooms');
        return initialState;
    }
    return JSON.parse(sharedState);
}

// Get shared state for a specific room
function getSharedRoomState(roomId) {
    const sharedState = initializeSharedState();
    return sharedState[`room${roomId}`] || null;
}

// Start background timer for a specific room - runs continuously
function startBackgroundRoomTimer(roomId) {
    // Clear any existing background timer for this room
    if (backgroundTimerIntervals[roomId]) {
        clearInterval(backgroundTimerIntervals[roomId]);
        console.log(`🔄 Cleared existing background timer for room ${roomId}`);
    }
    
    const roomState = getSharedRoomState(roomId);
    if (!roomState) {
        console.error(`❌ No room state found for room ${roomId}`);
        return;
    }
    

    
    let timerEndTime;
    let currentTimerSeconds;
    
    // CRITICAL FIX: Check if timer is already running (has timerEndTime)
    if (roomState.timerEndTime) {
        timerEndTime = roomState.timerEndTime;
        const now = Date.now();
        currentTimerSeconds = Math.max(0, Math.floor((timerEndTime - now) / 1000));
        console.log(`⏱️ Room ${roomId}: Continuing existing timer with ${currentTimerSeconds}s remaining (from timerEndTime)`);
        console.log(`📊 Room ${roomId}: Existing data - Prize: ${roomState.prizePool} ETB, Status: ${roomState.status}, Players: ${roomState.players}`);
        
        // If timer already expired, start new round immediately
        if (currentTimerSeconds === 0) {
            console.log(`🔄 Room ${roomId}: Timer expired, starting new round`);
            startNewBackgroundRound(roomId);
            return;
        }
        
        // DON'T call updateSharedRoomState here - preserve existing data as-is
    } else if (roomState.timer !== undefined && roomState.lastUpdate) {
        // CRITICAL FIX: If no timerEndTime but we have timer and lastUpdate, calculate remaining time
        const elapsedSeconds = Math.floor((Date.now() - roomState.lastUpdate) / 1000);
        currentTimerSeconds = Math.max(0, roomState.timer - elapsedSeconds);
        
        if (currentTimerSeconds === 0) {
            console.log(`🔄 Room ${roomId}: Timer expired during reload, starting new round`);
            startNewBackgroundRound(roomId);
            return;
        }
        
        // Create timerEndTime from remaining time
        const timerStartTime = Date.now();
        timerEndTime = timerStartTime + (currentTimerSeconds * 1000);
        
        console.log(`⏱️ Room ${roomId}: Continuing timer with ${currentTimerSeconds}s remaining (calculated from lastUpdate)`);
        console.log(`📊 Room ${roomId}: Preserving data - Prize: ${roomState.prizePool} ETB, Status: ${roomState.status}, Players: ${roomState.players}`);
        
        // CRITICAL FIX: Only update timer fields, preserve ALL other fields exactly as they are
        updateSharedRoomState(roomId, {
            timerStartTime: timerStartTime,
            timerEndTime: timerEndTime,
            timer: currentTimerSeconds,
            // Preserve booking data EXACTLY from existing state
            prizePool: roomState.prizePool,
            status: roomState.status,
            players: roomState.players,
            bookedCards: roomState.bookedCards,
            roundNumber: roomState.roundNumber
        });
    } else {
        // Start new timer from 120 seconds
        const timerStartTime = Date.now();
        timerEndTime = timerStartTime + (120 * 1000);
        currentTimerSeconds = 120;
        
        console.log(`⏱️ Room ${roomId}: Started new background timer at 120s`);
        console.log(`📊 Room ${roomId}: Preserving data - Prize: ${roomState.prizePool} ETB, Status: ${roomState.status}, Players: ${roomState.players}`);
        
        // CRITICAL FIX: Only update timer fields, preserve ALL other fields exactly as they are
        updateSharedRoomState(roomId, {
            timerStartTime: timerStartTime,
            timerEndTime: timerEndTime,
            timer: 120,
            // Preserve booking data EXACTLY from existing state
            prizePool: roomState.prizePool,
            status: roomState.status,
            players: roomState.players,
            bookedCards: roomState.bookedCards,
            roundNumber: roomState.roundNumber
        });
    }
    
    // Refresh room status and timer every 500 milliseconds
    const timerInterval = setInterval(() => {
        const now = Date.now();
        const remainingSeconds = Math.max(0, Math.floor((timerEndTime - now) / 1000));
        
        // Get fresh room state to display current values (READ ONLY)
        const currentRoomState = getSharedRoomState(roomId);
        
        // Update timer display
        const timerElement = document.getElementById(`room${roomId}Timer`);
        if (timerElement) {
            const minutes = Math.floor(remainingSeconds / 60);
            const seconds = remainingSeconds % 60;
            timerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        }
        
        // Update prize pool display from shared state (READ ONLY)
        const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
        if (prizePoolElement && currentRoomState) {
            prizePoolElement.textContent = `${currentRoomState.prizePool || 0} ETB`;
        }
        
        // Update status display from shared state (READ ONLY)
        const statusElement = document.getElementById(`room${roomId}Status`);
        if (statusElement && currentRoomState) {
            const newStatus = currentRoomState.status || 'WAITING';
            const newColor = newStatus === 'LIVE' ? '#00ff88' : '#ff6666';
            statusElement.textContent = newStatus;
            statusElement.style.color = newColor;
        }
        
        // When timer reaches 0, start new round
        if (remainingSeconds <= 0) {
            clearInterval(timerInterval);
            delete backgroundTimerIntervals[roomId];
            console.log(`⏰ Room ${roomId}: Timer reached 0, starting new round`);
            startNewBackgroundRound(roomId);
        }
    }, 500);
    
    // Store the interval ID
    backgroundTimerIntervals[roomId] = timerInterval;
    console.log(`✅ Background timer started for room ${roomId}`);
}

// Start new round for a room in the background
function startNewBackgroundRound(roomId) {
    const roomState = getSharedRoomState(roomId);
    const newRoundNumber = (roomState?.roundNumber || 1) + 1;
    
    console.log(`🔄 Room ${roomId}: Starting Round ${newRoundNumber}`);
    
    // Reset room state for new round
    const timerStartTime = Date.now();
    const timerEndTime = timerStartTime + (120 * 1000);
    
    updateSharedRoomState(roomId, {
        timer: 120,
        timerStartTime: timerStartTime,
        timerEndTime: timerEndTime,
        players: 0,
        bookedCards: [],
        status: 'WAITING',
        prizePool: 0,
        roundNumber: newRoundNumber
    });
    
    // Update room list display
    const statusElement = document.getElementById(`room${roomId}Status`);
    if (statusElement) {
        statusElement.textContent = 'WAITING';
        statusElement.style.color = '#ff6666';
    }
    
    const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
    if (prizePoolElement) {
        prizePoolElement.textContent = '0 ETB';
    }
    
    const timerElement = document.getElementById(`room${roomId}Timer`);
    if (timerElement) {
        timerElement.textContent = '02:00';
    }
    
    // If user is currently in this room, update their view
    if (window.currentBingoRoom === roomId) {
        console.log(`🔄 User is in room ${roomId}, updating their view for new round`);
        currentRoundNumber = newRoundNumber;
        
        // Update round display
        const roundNumberElement = document.getElementById('cardRoundNumber');
        if (roundNumberElement) {
            roundNumberElement.textContent = `Round ${newRoundNumber}`;
        }
        
        // Update status
        const cardGameStatus = document.getElementById('cardGameStatus');
        if (cardGameStatus) {
            cardGameStatus.textContent = `Round ${newRoundNumber} - Select Your Cards!`;
            cardGameStatus.style.color = '#FFD700';
        }
        
        // Reset selections if they haven't booked
        if (!hasBookedCard) {
            selectedCards = [];
            takenCards = [];
            registeredPlayers = 0;
            generateBingoCards();
            updateCardSelectionSidebar(roomId);
            updateConfirmButton();
        }
    }
    
    // Start the background timer for the new round
    startBackgroundRoomTimer(roomId);
    
    console.log(`✅ Room ${roomId}: Round ${newRoundNumber} started in background`);
}

// Update shared state for a specific room
function updateSharedRoomState(roomId, updates) {
    const sharedState = initializeSharedState();
    const roomKey = `room${roomId}`;
    
    if (!sharedState[roomKey]) {
        sharedState[roomKey] = {
            timer: 120,
            timerStartTime: null,
            timerEndTime: null,
            players: 0,
            bookedCards: [],
            status: 'WAITING',
            prizePool: 0,
            roundNumber: 1,
            lastUpdate: Date.now()
        };
    }
    
    // CRITICAL: Auto-set status based on booked cards count
    // If 0 booked cards → WAITING, if at least 1 booked → LIVE
    const bookedCards = updates.bookedCards !== undefined ? updates.bookedCards : sharedState[roomKey].bookedCards;
    const autoStatus = bookedCards.length === 0 ? 'WAITING' : 'LIVE';
    
    // Merge updates, but auto-calculate status
    const mergedUpdates = {
        ...updates,
        status: updates.status !== undefined ? updates.status : autoStatus,
        lastUpdate: Date.now()
    };
    
    sharedState[roomKey] = {
        ...sharedState[roomKey],
        ...mergedUpdates
    };
    
    localStorage.setItem('sharedBingoRooms', JSON.stringify(sharedState));
    
    // Enhanced logging for sync events
    const updateKeys = Object.keys(updates);
    console.log(`🌐 [SYNC] Updated shared state for room ${roomId}:`, {
        updatedFields: updateKeys,
        timer: sharedState[roomKey].timer,
        players: sharedState[roomKey].players,
        bookedCards: sharedState[roomKey].bookedCards.length,
        status: sharedState[roomKey].status,
        prizePool: sharedState[roomKey].prizePool,
        roundNumber: sharedState[roomKey].roundNumber
    });
    
    // Trigger storage event for other tabs by setting a temporary flag
    // This ensures immediate synchronization across tabs
    localStorage.setItem('bingoStateUpdateFlag', Date.now().toString());
    localStorage.removeItem('bingoStateUpdateFlag');
    console.log(`📡 [SYNC] Storage event triggered for cross-tab synchronization`);
    
    return sharedState[roomKey];
}

// Save current room state to shared storage
function saveCurrentRoomState() {
    if (!window.currentBingoRoom) return;
    
    // Get current timer value from shared state if available
    const sharedState = getSharedRoomState(window.currentBingoRoom);
    let timerSeconds = 120;
    let timerStartTime = null;
    let timerEndTime = null;
    
    // Use shared state timer values if available for consistency
    if (sharedState && sharedState.timerEndTime) {
        const now = Date.now();
        timerSeconds = Math.max(0, Math.floor((sharedState.timerEndTime - now) / 1000));
        timerStartTime = sharedState.timerStartTime;
        timerEndTime = sharedState.timerEndTime;
    } else {
        // Fallback to reading from DOM
        const timerElement = document.getElementById('cardCountdown');
        if (timerElement) {
            const timerText = timerElement.textContent;
            const [minutes, seconds] = timerText.split(':').map(num => parseInt(num) || 0);
            timerSeconds = (minutes * 60) + seconds;
        }
    }
    
    // Calculate prize pool
    const stake = getRoomStake(window.currentBingoRoom);
    const totalStake = stake * takenCards.length;
    const playerPrizePool = Math.floor(totalStake * sharedGamePayoutRate / 100);
    
    // Update shared state with timer timestamps for perfect sync
    updateSharedRoomState(window.currentBingoRoom, {
        timer: timerSeconds,
        timerStartTime: timerStartTime,
        timerEndTime: timerEndTime,
        players: registeredPlayers,
        bookedCards: takenCards,
        status: registeredPlayers > 0 ? 'LIVE' : 'WAITING',
        prizePool: playerPrizePool,
        roundNumber: currentRoundNumber
    });
    
    // Also save user-specific data (wallet balance, selected cards)
    const walletBalanceElement = document.getElementById('cardWalletBalance');
    const walletBalance = typeof window.getBingoWalletBalance === 'function'
        ? window.getBingoWalletBalance()
        : walletBalanceElement ? parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 25000 : 25000;
    
    const userState = {
        roomId: window.currentBingoRoom,
        selectedCards: selectedCards,
        hasBookedCard: hasBookedCard,
        walletBalance: walletBalance,
        timestamp: Date.now()
    };
    
    localStorage.setItem(`userBingoState_${window.currentBingoRoom}`, JSON.stringify(userState));
    console.log('💾 User state saved:', userState);
}

function restoreRoomState(roomId) {
    // First, restore shared state
    const sharedState = getSharedRoomState(roomId);
    
    if (!sharedState) {
        console.log('📭 No shared state found for room', roomId);
        return false;
    }
    
    // Check if state is too old (more than 10 minutes)
    const stateAge = Date.now() - sharedState.lastUpdate;
    if (stateAge > 10 * 60 * 1000) {
        console.log('⏰ Shared state is too old, resetting');
        updateSharedRoomState(roomId, {
            timer: 120,
            players: 0,
            bookedCards: [],
            status: 'WAITING',
            prizePool: 0,
            roundNumber: sharedState.roundNumber || 1
        });
        return false;
    }
    
    // Restore shared state variables
    registeredPlayers = sharedState.players || 0;
    takenCards = sharedState.bookedCards || [];
    currentRoundNumber = sharedState.roundNumber || 1;
    
    console.log('✅ Shared state restored:', sharedState);
    
    // Restore user-specific state
    const userStateKey = `userBingoState_${roomId}`;
    const savedUserState = localStorage.getItem(userStateKey);
    
    if (savedUserState) {
        try {
            const userState = JSON.parse(savedUserState);
            selectedCards = userState.selectedCards || [];
            hasBookedCard = userState.hasBookedCard || false;
            
            // Restore wallet balance
            if (userState.walletBalance && typeof window.setBingoWalletBalance === 'function') {
                window.setBingoWalletBalance(userState.walletBalance);
                console.log('💰 Wallet balance restored:', userState.walletBalance);
            }
        } catch (e) {
            console.error('❌ Error restoring user state:', e);
        }
    }
    
    // Update round number display
    const roundNumberElement = document.getElementById('cardRoundNumber');
    if (roundNumberElement) {
        roundNumberElement.textContent = `Round ${currentRoundNumber}`;
    }
    
    // Update status display with correct round
    const cardGameStatus = document.getElementById('cardGameStatus');
    if (cardGameStatus) {
        cardGameStatus.textContent = `Round ${currentRoundNumber} - Select Your Cards!`;
        cardGameStatus.style.color = '#FFD700';
    }
    
    // Regenerate cards with preserved selection state
    generateBingoCards(true);
    
    // Restore visual state for all cards
    selectedCards.forEach(cardNum => {
        const cardElement = document.querySelector(`.bingo-card-item-ptop[data-card-number="${cardNum}"]`);
        if (cardElement) {
            if (hasBookedCard) {
                cardElement.classList.add('booked');
                console.log(`🔵 Card ${cardNum} restored as booked (blue)`);
            } else {
                cardElement.classList.add('selected');
                console.log(`� Card ${cardNum} restored as selected (yellow)`);
            }
        }
    });
    
    // Mark taken cards (by all users)
    takenCards.forEach(cardNum => {
        if (!selectedCards.includes(cardNum)) {
            const cardElement = document.querySelector(`.bingo-card-item-ptop[data-card-number="${cardNum}"]`);
            if (cardElement && !cardElement.classList.contains('taken')) {
                cardElement.classList.add('taken');
                cardElement.style.pointerEvents = 'none';
                console.log(`🔵 Card ${cardNum} restored as taken (by others)`);
            }
        }
    });
    
    // Update sidebar
    updateCardSelectionSidebar(roomId);
    
    // Update selected cards display
    updateSelectedCardsDisplay();
    
    // Update button states
    if (hasBookedCard) {
        const confirmBtn = document.getElementById('cardConfirmBtn');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.style.background = '#28a745';
            confirmBtn.style.color = '#fff';
            confirmBtn.textContent = `✓ ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''} BOOKED`;
            confirmBtn.style.cursor = 'not-allowed';
        }
        
        const playBtn = document.getElementById('cardPlayBtn');
        if (playBtn) {
            playBtn.disabled = false;
            playBtn.style.background = 'linear-gradient(135deg, #00ff88, #00cc66)';
            playBtn.style.cursor = 'pointer';
            playBtn.onclick = function() {
                saveGameDataToLocalStorage();
                window.navigateGameRoute('/bingo/play');
            };
        }
    } else {
        updateConfirmButton();
    }
    
    // Restore and restart timer - use timerEndTime for perfect sync
    if (sharedState.timer > 0 && !isTimerRunning) {
        let currentTimerSeconds;
        
        // Use timerEndTime if available for perfect synchronization
        if (sharedState.timerEndTime) {
            const now = Date.now();
            currentTimerSeconds = Math.max(0, Math.floor((sharedState.timerEndTime - now) / 1000));
            console.log(`⏱️ Restoring timer using timerEndTime: current=${currentTimerSeconds}s`);
        } else {
            // Fallback to elapsed time calculation
            const elapsedSeconds = Math.floor((Date.now() - sharedState.lastUpdate) / 1000);
            currentTimerSeconds = Math.max(0, sharedState.timer - elapsedSeconds);
            console.log(`⏱️ Restoring timer: saved=${sharedState.timer}s, elapsed=${elapsedSeconds}s, current=${currentTimerSeconds}s`);
        }
        
        if (currentTimerSeconds > 0) {
            startGameCountdownFromTime(currentTimerSeconds, sharedState.timerStartTime, sharedState.timerEndTime);
        } else {
            console.log('⏰ Timer expired during reload');
            startNewRound();
        }
    }
    
    // Start syncing with shared state
    startSharedStateSync();
    
    return true;
}

function clearRoomState(roomId) {
    if (!roomId) roomId = window.currentBingoRoom;
    if (!roomId) return;
    
    // Clear user-specific state
    const userStateKey = `userBingoState_${roomId}`;
    localStorage.removeItem(userStateKey);
    
    // Reset shared state for this room
    updateSharedRoomState(roomId, {
        timer: 120,
        timerStartTime: null,
        timerEndTime: null,
        players: 0,
        bookedCards: [],
        status: 'WAITING',
        prizePool: 0,
        roundNumber: currentRoundNumber
    });
    
    console.log('🗑️ Room state cleared for room', roomId);
}

// Synchronization function - polls shared state for changes
function startSharedStateSync() {
    // Clear any existing sync interval
    if (sharedStateSyncInterval) {
        clearInterval(sharedStateSyncInterval);
    }
    
    // Initialize last known timestamp
    const currentState = getSharedRoomState(window.currentBingoRoom);
    if (currentState) {
        lastKnownSharedStateTimestamp = currentState.lastUpdate;
    }
    
    console.log('🔄 [SYNC] Started shared state synchronization (500ms polling)');
    
    // Poll every 500ms for faster synchronization (was 1000ms)
    sharedStateSyncInterval = setInterval(() => {
        if (!window.currentBingoRoom) return;
        
        const sharedState = getSharedRoomState(window.currentBingoRoom);
        if (!sharedState) return;
        
        // Always sync to ensure consistency, even if timestamp hasn't changed
        // This handles timer updates and ensures all tabs stay in sync
        syncWithSharedState(sharedState);
        
        // Check if state has been updated by another user
        if (sharedState.lastUpdate > lastKnownSharedStateTimestamp) {
            console.log('🔄 [SYNC] Detected shared state update from another tab/user');
            lastKnownSharedStateTimestamp = sharedState.lastUpdate;
        }
    }, 500); // Reduced from 1000ms to 500ms for faster sync
}

// Stop shared state synchronization
function stopSharedStateSync() {
    if (sharedStateSyncInterval) {
        clearInterval(sharedStateSyncInterval);
        sharedStateSyncInterval = null;
        console.log('⏹️ Stopped shared state synchronization');
    }
}

// Sync local state with shared state
function syncWithSharedState(sharedState) {
    if (!sharedState) return;
    
    // Update player count
    const oldPlayers = registeredPlayers;
    registeredPlayers = sharedState.players || 0;
    
    // Update taken cards
    const oldTakenCards = [...takenCards];
    takenCards = sharedState.bookedCards || [];
    
    // Update round number
    const oldRound = currentRoundNumber;
    currentRoundNumber = sharedState.roundNumber || 1;
    
    // Log synchronization details
    const changes = [];
    if (oldPlayers !== registeredPlayers) changes.push(`players: ${oldPlayers}→${registeredPlayers}`);
    if (oldRound !== currentRoundNumber) changes.push(`round: ${oldRound}→${currentRoundNumber}`);
    if (oldTakenCards.length !== takenCards.length) changes.push(`cards: ${oldTakenCards.length}→${takenCards.length}`);
    
    if (changes.length > 0) {
        console.log(`🔄 [SYNC] State synchronized:`, changes.join(', '));
    }
    
    // Check for new cards booked by other users
    const newlyTakenCards = takenCards.filter(card => !oldTakenCards.includes(card) && !selectedCards.includes(card));
    
    if (newlyTakenCards.length > 0) {
        console.log(`🆕 [SYNC] New cards booked by other users:`, newlyTakenCards);
        
        // Mark newly taken cards as unavailable
        newlyTakenCards.forEach(cardNum => {
            const cardElement = document.querySelector(`.bingo-card-item-ptop[data-card-number="${cardNum}"]`);
            if (cardElement && !cardElement.classList.contains('taken') && !cardElement.classList.contains('booked')) {
                cardElement.classList.add('taken');
                cardElement.style.pointerEvents = 'none';
                console.log(`🔒 [SYNC] Card ${cardNum} marked as taken (cross-tab sync)`);
            }
        });
    }
    
    // Always update displays to ensure consistency
    updateCardSelectionSidebar(window.currentBingoRoom);
    
    // Update round number display
    const roundNumberElement = document.getElementById('cardRoundNumber');
    if (roundNumberElement) {
        roundNumberElement.textContent = `Round ${currentRoundNumber}`;
    }
    
    // Update game status display
    const cardGameStatus = document.getElementById('cardGameStatus');
    if (cardGameStatus && sharedState.status) {
        if (sharedState.status === 'LIVE' && registeredPlayers > 0) {
            cardGameStatus.textContent = `Round ${currentRoundNumber} - ${registeredPlayers} Player${registeredPlayers > 1 ? 's' : ''} Active`;
            cardGameStatus.style.color = '#00ff88';
        } else {
            cardGameStatus.textContent = `Round ${currentRoundNumber} - Select Your Cards!`;
            cardGameStatus.style.color = '#FFD700';
        }
    }
    
    // Sync timer display - use timerEndTime for perfect synchronization
    const timerElement = document.getElementById('cardCountdown');
    if (timerElement && sharedState.timer !== undefined) {
        const currentTimerText = timerElement.textContent;
        const [currentMinutes, currentSeconds] = currentTimerText.split(':').map(num => parseInt(num) || 0);
        const currentTimerSeconds = (currentMinutes * 60) + currentSeconds;
        
        let adjustedTimerSeconds;
        
        // Use timerEndTime if available for perfect synchronization
        if (sharedState.timerEndTime) {
            const now = Date.now();
            adjustedTimerSeconds = Math.max(0, Math.floor((sharedState.timerEndTime - now) / 1000));
        } else {
            // Fallback to elapsed time calculation
            const elapsedSeconds = Math.floor((Date.now() - sharedState.lastUpdate) / 1000);
            adjustedTimerSeconds = Math.max(0, sharedState.timer - elapsedSeconds);
        }
        
        const timeDiff = Math.abs(currentTimerSeconds - adjustedTimerSeconds);
        if (timeDiff > 1) {
            console.log(`⏱️ [SYNC] Timer synchronized: local=${currentTimerSeconds}s, shared=${adjustedTimerSeconds}s (diff=${timeDiff}s)`);
            const minutes = Math.floor(adjustedTimerSeconds / 60);
            const seconds = adjustedTimerSeconds % 60;
            timerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
            
            // Update timer color based on time remaining
            if (adjustedTimerSeconds <= 10) {
                timerElement.style.color = '#ff4444';
            } else if (adjustedTimerSeconds <= 30) {
                timerElement.style.color = '#FFA500';
            } else {
                timerElement.style.color = '#FFD700';
            }
        }
    }
    
    // Sync status display
    if (sharedState.status) {
        const roomListStatus = document.getElementById(`room${window.currentBingoRoom}Status`);
        if (roomListStatus) {
            roomListStatus.textContent = sharedState.status;
            roomListStatus.style.color = sharedState.status === 'LIVE' ? '#00ff88' : '#ff6666';
        }
    }
    
    // Sync prize pool display in room list
    if (sharedState.prizePool !== undefined) {
        const roomListPrizePool = document.getElementById(`room${window.currentBingoRoom}PrizePool`);
        if (roomListPrizePool) {
            roomListPrizePool.textContent = `${sharedState.prizePool} ETB`;
        }
    }
}

// Show bingo welcome content
window.showBingoWelcomeContent = function() {
    document.getElementById('bingoDefaultView').style.display = 'block';
    document.getElementById('bingoRoomsContent').style.display = 'none';
    document.getElementById('bingoCardSelectionContent').style.display = 'none';
    console.log('? Bingo welcome content shown');
};

function getClassicRoomDefinitions() {
    return {
        1: { stake: 10, maxPlayers: 75, name: 'Room 1' },
        2: { stake: 20, maxPlayers: 75, name: 'Room 2' },
        3: { stake: 50, maxPlayers: 75, name: 'Room 3' },
        4: { stake: 100, maxPlayers: 75, name: 'Room 4' },
        5: { stake: 200, maxPlayers: 75, name: 'Room 5' },
        6: { stake: 500, maxPlayers: 75, name: 'Room 6' },
        7: { stake: 1000, maxPlayers: 75, name: 'Room 7' },
        8: { stake: 1500, maxPlayers: 75, name: 'Room 8' },
        9: { stake: 2000, maxPlayers: 75, name: 'Room 9' }
    };
}

function getSpeedRoomDefinitions() {
    return {
        1: { stake: 15, maxPlayers: 50, name: 'Speed Room 1' },
        2: { stake: 30, maxPlayers: 50, name: 'Speed Room 2' },
        3: { stake: 75, maxPlayers: 50, name: 'Speed Room 3' },
        4: { stake: 150, maxPlayers: 50, name: 'Speed Room 4' },
        5: { stake: 300, maxPlayers: 50, name: 'Speed Room 5' },
        6: { stake: 750, maxPlayers: 50, name: 'Speed Room 6' },
        7: { stake: 1500, maxPlayers: 50, name: 'Speed Room 7' },
        8: { stake: 2250, maxPlayers: 50, name: 'Speed Room 8' },
        9: { stake: 3000, maxPlayers: 50, name: 'Speed Room 9' }
    };
}

function getRoomSnapshot(roomType, roomId) {
    const storageKey = roomType === 'speed' ? 'sharedSpeedBingoRooms' : 'sharedBingoRooms';
    const sharedState = JSON.parse(localStorage.getItem(storageKey) || '{}');
    const roomState = sharedState[`room${roomId}`] || {};
    const bookedCards = Array.isArray(roomState.bookedCards) ? roomState.bookedCards : [];
    const timerEnd = Number(roomState.timerEndTime) || 0;
    const remainingSeconds = timerEnd ? Math.max(0, Math.floor((timerEnd - Date.now()) / 1000)) : 0;
    const timerText = timerEnd ? `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}` : '--:--';
    const roomSet = roomType === 'speed' ? getSpeedRoomDefinitions() : getClassicRoomDefinitions();
    return {
        roomId,
        status: roomState.status || 'WAITING',
        players: Number(roomState.players) || 0,
        bookedCards,
        bookedCount: bookedCards.length,
        prizePool: Number(roomState.prizePool) || 0,
        timerEnd,
        timerText,
        stake: roomSet[roomId].stake
    };
}

function renderMainRoomList(roomType = 'classic') {
    const container = document.getElementById('bingoRoomListContainer');
    if (!container) return;

    const roomDefinitions = roomType === 'speed' ? getSpeedRoomDefinitions() : getClassicRoomDefinitions();
    const roomCount = Object.keys(roomDefinitions).length;
    const configLabel = roomType === 'speed' ? 'Speed Bingo' : 'Classic Bingo';

    let html = `
        <div class="bingo-room-header-row">
            <div class="bingo-room-header-cell col-stake">Stake</div>
            <div class="bingo-room-header-cell col-status">Status</div>
            <div class="bingo-room-header-cell col-prize">Prize Pool</div>
            <div class="bingo-room-header-cell col-timer">Timer</div>
            <div class="bingo-room-header-cell col-join">Action</div>
        </div>
    `;

    for (let i = 1; i <= roomCount; i++) {
        const room = roomDefinitions[i];
        const roomSnapshot = getRoomSnapshot(roomType, i);
        const roomStatus = roomSnapshot.status || 'WAITING';
        const prizePool = Number(roomSnapshot.prizePool) || 0;
        const timerText = roomSnapshot.timerText || '00:00';
        const roomJoinCall = roomType === 'speed' ? `joinSpeedBingoRoom(${i})` : `joinBingoRoom(${i})`;
        html += `
            <div class="bingo-room-item-compact room-${i}" data-room-type="${roomType}" data-room-id="${i}" data-game-type="${roomType === 'speed' ? 'speedBingo' : 'bingo'}" data-stake="${room.stake}" onclick="${roomJoinCall}">
                <div class="bingo-room-stake col-stake">${room.stake.toLocaleString()} ETB</div>
                <span class="bingo-room-status col-status ${roomStatus.toLowerCase()}">${roomStatus}</span>
                <div class="bingo-room-prize col-prize gold">${prizePool.toLocaleString()} ETB</div>
                <div class="bingo-room-timer col-timer red" id="${roomType === 'speed' ? 'speedMainRoom' : 'mainRoom'}${i}Timer">${timerText}</div>
                <button class="bingo-room-join-btn col-join" type="button" onclick="event.stopPropagation(); ${roomJoinCall}">JOIN <span class="arrow-right">▶</span></button>
            </div>
        `;
    }

    container.innerHTML = html;
    if (typeof window.refreshLeaderboardRoomBadges === 'function') {
        window.refreshLeaderboardRoomBadges();
    }
    const title = document.getElementById('bingoRoomListTitle');
    if (title) title.textContent = `${configLabel} rooms`;
    const tabButtons = document.querySelectorAll('.bingo-room-type-tab');
    tabButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.gameType === roomType);
    });
    container.setAttribute('data-room-type', roomType);
    container.setAttribute('data-label', configLabel);
}

function refreshMainRoomList() {
    const container = document.getElementById('bingoRoomListContainer');
    if (!container || !container.children.length) return;

    const roomType = container.dataset.roomType === 'speed' ? 'speed' : 'classic';
    container.querySelectorAll('.bingo-room-item-compact[data-room-id]').forEach((row) => {
        const roomId = Number(row.dataset.roomId);
        if (!Number.isInteger(roomId)) return;
        const snapshot = getRoomSnapshot(roomType, roomId);
        const status = row.querySelector('.bingo-room-status');
        const prize = row.querySelector('.bingo-room-prize');
        const timer = row.querySelector('.bingo-room-timer');
        if (status) {
            status.textContent = snapshot.status;
            status.className = `bingo-room-status col-status ${snapshot.status.toLowerCase()}`;
        }
        if (prize) prize.textContent = `${snapshot.prizePool.toLocaleString()} ETB`;
        if (timer) timer.textContent = snapshot.timerText;
    });
}

setInterval(refreshMainRoomList, 500);

window.showClassicBingoRooms = function() {
    renderMainRoomList('classic');
};

window.showSpeedBingoRooms = function() {
    renderMainRoomList('speed');
};

window.showBingoRoomsInMain = function() {
    if (window.currentBingoRoom) {
        saveCurrentRoomState();
        stopSharedStateSync();
    }

    document.getElementById('bingoDefaultView').style.display = 'none';
    document.getElementById('bingoRoomsContent').style.display = 'block';
    document.getElementById('bingoCardSelectionContent').style.display = 'none';
    renderMainRoomList('classic');
    console.log('? Bingo rooms shown');
};

window.showSpeedBingoRoomsInMain = function() {
    document.getElementById('bingoDefaultView').style.display = 'none';
    document.getElementById('bingoRoomsContent').style.display = 'block';
    document.getElementById('bingoCardSelectionContent').style.display = 'none';
    renderMainRoomList('speed');
    console.log('? Speed Bingo rooms shown');
};

window.joinBingoRoom = function(roomId) {
    console.log(`?? Joining Bingo Room ${roomId}`);
    sessionStorage.setItem('selectedBingoRoom', roomId);
    sessionStorage.setItem('selectedBingoGameType', 'bingo');
    window.navigateGameRoute(`/bingo/select?room=${encodeURIComponent(roomId)}&gameType=bingo`);
};

window.joinSpeedBingoRoom = function(roomId) {
    console.log(`? Joining Speed Bingo Room ${roomId}`);
    sessionStorage.setItem('selectedBingoRoom', roomId);
    sessionStorage.setItem('selectedBingoGameType', 'speedBingo');
    window.navigateGameRoute(`/speed-bingo/select?room=${encodeURIComponent(roomId)}`);
};

window.openBingoRoomsModal = function() {
    renderMainRoomList('classic');
    const modal = document.getElementById('bingoRoomsModal');
    if (modal) modal.style.display = 'none';
};

window.closeBingoRoomsModal = function() {
    const modal = document.getElementById('bingoRoomsModal');
    if (modal) modal.style.display = 'none';
};

window.openSpeedBingoRoomsModal = function() {
    renderMainRoomList('speed');
    const modal = document.getElementById('speedBingoRoomsModal');
    if (modal) modal.style.display = 'none';
};

window.closeSpeedBingoRoomsModal = function() {
    const modal = document.getElementById('speedBingoRoomsModal');
    if (modal) modal.style.display = 'none';
};

function startModalTimerUpdate(type) {
    stopModalTimerUpdate();
    modalTimerInterval = setInterval(() => {
        updateModalTimers(type);
    }, 500);
}

function stopModalTimerUpdate() {
    if (modalTimerInterval) {
        clearInterval(modalTimerInterval);
        modalTimerInterval = null;
    }
}

function updateModalTimers(type) {
    const sharedState = JSON.parse(localStorage.getItem('sharedBingoRooms') || '{}');
    const rooms = type === 'bingo' ? 10 : 8;
    const prefix = type === 'bingo' ? 'mainRoom' : 'speedMainRoom';

    for (let i = 1; i <= rooms; i++) {
        const roomState = sharedState[`room${i}`] || {};
        const timerElement = document.getElementById(`${prefix}${i}Timer`);
        if (timerElement && roomState.timerEndTime) {
            const remaining = Math.max(0, Math.floor((roomState.timerEndTime - Date.now()) / 1000));
            const mins = Math.floor(remaining / 60);
            const secs = remaining % 60;
            timerElement.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

            const prizeElement = timerElement.parentElement.querySelector('.bingo-room-prize');
            if (prizeElement && roomState.prizePool !== undefined) {
                prizeElement.textContent = `${Number(roomState.prizePool || 0).toLocaleString()} ETB`;
            }

            const statusElement = timerElement.parentElement.querySelector('.bingo-room-status');
            if (statusElement && roomState.status) {
                statusElement.textContent = roomState.status;
                statusElement.className = `bingo-room-status ${roomState.status.toLowerCase()}`;
            }
        }
    }
}

// Close modals on Escape key
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        closeBingoRoomsModal();
        closeSpeedBingoRoomsModal();
    }
});

// Close modal when clicking backdrop
document.addEventListener('click', function(e) {
    if (e.target.classList.contains('bingo-rooms-modal-backdrop')) {
        closeBingoRoomsModal();
        closeSpeedBingoRoomsModal();
    }
});

// Start background timers for all rooms
function startAllBackgroundTimers() {
    console.log('🕐 Starting background timers for all Bingo rooms...');
    console.log('🔍 Checking if function is defined:', typeof startBackgroundRoomTimer);
    
    for (let roomId = 1; roomId <= 9; roomId++) {
        console.log(`🚀 Starting timer for room ${roomId}...`);
        startBackgroundRoomTimer(roomId);
    }
    
    console.log('✅ All background timers started!');
}

// Initialize round number with 2-week reset
function initializeRoundNumber() {
    const now = new Date();
    const storedResetDate = localStorage.getItem('bingoLastResetDate');
    const storedRound = localStorage.getItem('bingoCurrentRound');
    
    let shouldReset = false;
    
    if (storedResetDate) {
        const lastResetDate = new Date(storedResetDate);
        const daysSinceReset = Math.floor((now - lastResetDate) / (1000 * 60 * 60 * 24));
        
        // Reset after 14 days (2 weeks)
        if (daysSinceReset >= 14) {
            shouldReset = true;
            console.log(`🔄 2-week reset: ${daysSinceReset} days since last reset`);
        }
    } else {
        shouldReset = true;
        console.log('� First time initialization');
    }
    
    if (shouldReset) {
        currentRoundNumber = 1;
        lastResetDate = now.toISOString();
        localStorage.setItem('bingoLastResetDate', lastResetDate);
        localStorage.setItem('bingoCurrentRound', '1');
        console.log('🔄 Round counter reset to 1 (2-week period)');
    } else {
        currentRoundNumber = parseInt(storedRound) || 1;
        lastResetDate = storedResetDate;
        console.log(`📅 Continuing from Round ${currentRoundNumber}`);
    }
}

// Save round number to localStorage
function saveRoundNumber() {
    localStorage.setItem('bingoCurrentRound', currentRoundNumber.toString());
    console.log(`💾 Round ${currentRoundNumber} saved to localStorage`);
}

// Join bingo room - Route to select folder
window.joinBingoRoom = function(roomId) {
    console.log(`🎱 Joining Bingo Room ${roomId}`);
    console.log('Current location:', window.location.href);
    console.log('Event object:', event);
    
    // Add visual feedback to show the click was registered
    const roomElement = event?.target?.closest('[onclick*="joinBingoRoom"]');
    if (roomElement) {
        console.log('✅ Room element found:', roomElement);
        roomElement.style.transform = 'scale(0.95)';
        roomElement.style.opacity = '0.7';
        setTimeout(() => {
            roomElement.style.transform = '';
            roomElement.style.opacity = '';
        }, 200);
    } else {
        console.log('⚠️ Room element not found');
    }
    
    // Show immediate feedback to user
    const notification = document.createElement('div');
    notification.textContent = `Joining Room ${roomId}...`;
    notification.style.cssText = `
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        background: rgba(0, 0, 0, 0.9);
        color: #FFD700;
        padding: 15px 25px;
        border-radius: 8px;
        border: 2px solid #FFD700;
        font-weight: bold;
        z-index: 10000;
        font-size: 1.2rem;
    `;
    document.body.appendChild(notification);
    
    try {
        // Store room ID for the select page
        sessionStorage.setItem('selectedBingoRoom', roomId);
        
        // Navigate to select page using absolute path
        setTimeout(() => {
            if (document.body.contains(notification)) {
                document.body.removeChild(notification);
            }
            window.navigateGameRoute(`/bingo/select?room=${encodeURIComponent(roomId)}&gameType=bingo`);
        }, 500);
        
    } catch (error) {
        console.error('❌ Error in joinBingoRoom:', error);
        
        // Remove notification on error
        if (document.body.contains(notification)) {
            document.body.removeChild(notification);
        }
        
        window.alertAction(`Unable to join Room ${roomId}. Please try refreshing the page.`, { title: 'Unable to join room' });
    }
};

// Generate bingo cards
window.generateBingoCards = function(preserveSelection = false) {
    const cardsGrid = document.getElementById('cardsGrid');
    if (!cardsGrid) {
        console.error('❌ ERROR: cardsGrid element not found!');
        return;
    }
    
    console.log('🎴 Starting card generation...');
    console.log('📊 cardsGrid element:', cardsGrid);
    console.log('📊 cardsGrid display:', window.getComputedStyle(cardsGrid).display);
    console.log('📊 cardsGrid visibility:', window.getComputedStyle(cardsGrid).visibility);
    
    cardsGrid.innerHTML = '';
    
    // Only clear selection state if not preserving
    if (!preserveSelection) {
        selectedCards = [];
        hasBookedCard = false;
    }
    
    // Force the grid to be visible with !important
    cardsGrid.style.setProperty('display', 'grid', 'important');
    cardsGrid.style.visibility = 'visible';
    cardsGrid.style.opacity = '1';
    
    // Ensure parent container is visible
    const scrollableParent = cardsGrid.parentElement;
    if (scrollableParent) {
        scrollableParent.style.display = 'block';
        scrollableParent.style.visibility = 'visible';
        scrollableParent.style.opacity = '1';
    }
    
    for (let i = 1; i <= 200; i++) {
        const cardDiv = document.createElement('div');
        cardDiv.className = 'bingo-card-item-ptop';
        cardDiv.dataset.cardNumber = i;
        
        if (takenCards.includes(i)) {
            cardDiv.classList.add('taken');
            cardDiv.innerHTML = `
                <div style="position: relative;">
                    <div style="font-size: 11px; font-weight: 700;">${i}</div>
                </div>
            `;
            cardDiv.style.pointerEvents = 'none';
        } else {
            cardDiv.innerHTML = i;
            cardDiv.addEventListener('click', function() {
                selectBingoCard(i, cardDiv);
            });
        }
        
        cardsGrid.appendChild(cardDiv);
    }
    
    console.log('✅ Generated 200 bingo cards' + (preserveSelection ? ' (preserving selection)' : ''));
    console.log('📊 Total cards in grid:', cardsGrid.children.length);
    console.log('� First card:', cardsGrid.children[0]);
    console.log('📊 Last card:', cardsGrid.children[199]);
    
    // Verify first card is visible
    if (cardsGrid.children.length > 0) {
        const firstCard = cardsGrid.children[0];
        const firstCardStyle = window.getComputedStyle(firstCard);
    }
    
    // Final verification after a short delay
    setTimeout(() => {
    }, 100);
};

// Select a bingo card
function selectBingoCard(cardNumber, cardElement) {
    // Prevent selecting/deselecting booked cards
    if (cardElement.classList.contains('booked')) {
        console.log(`Card ${cardNumber} is booked and cannot be changed`);
        return;
    }
    
    const isAlreadySelected = selectedCards.includes(cardNumber);
    
    if (isAlreadySelected) {
        cardElement.classList.remove('selected');
        selectedCards = selectedCards.filter(num => num !== cardNumber);
        console.log(`Card ${cardNumber} deselected`);
    } else {
        if (selectedCards.length >= MAX_CARDS) {
            window.alertAction(`Maximum ${MAX_CARDS} cards allowed per player!`, { title: 'Card limit reached' });
            return;
        }
        
        cardElement.classList.add('selected');
        selectedCards.push(cardNumber);
        console.log(`Card ${cardNumber} selected`);
    }
    
    updateSelectedCardsDisplay();
    updateConfirmButton();
    
    // Save state after card selection changes
    saveCurrentRoomState();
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
            confirmBtn.style.color = '#999';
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
    console.log('🔥 [BOOKING] CONFIRM CARD BOOKING CALLED');
    
    if (selectedCards.length === 0) {
        window.alertAction('Please select at least one card!', { title: 'No card selected' });
        return;
    }
    
    // Check if any selected cards are already taken in shared state
    const sharedState = getSharedRoomState(window.currentBingoRoom);
    if (sharedState && sharedState.bookedCards) {
        const alreadyTaken = selectedCards.filter(card => sharedState.bookedCards.includes(card));
        if (alreadyTaken.length > 0) {
            console.log(`⚠️ [BOOKING] Cards already taken by another user:`, alreadyTaken);
            window.alertAction(`Card(s) ${alreadyTaken.join(', ')} already booked by another user. Please select different cards.`, { title: 'Cards unavailable' });
            // Refresh the display
            syncWithSharedState(sharedState);
            return;
        }
    }
    
    const stake = getRoomStake(window.currentBingoRoom);
    const totalCost = stake * selectedCards.length;
    
    const walletBalanceElement = document.getElementById('cardWalletBalance');
    let currentBalance = 0;
    if (walletBalanceElement) {
        currentBalance = typeof window.getBingoWalletBalance === 'function'
            ? window.getBingoWalletBalance()
            : parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 0;
    }
    
    if (currentBalance < totalCost) {
        window.alertAction(`Insufficient balance! You need ${totalCost} ETB but only have ${currentBalance} ETB.`, { title: 'Insufficient balance' });
        return;
    }
    
    const newBalance = currentBalance - totalCost;
    if (typeof window.setBingoWalletBalance === 'function') {
        window.setBingoWalletBalance(newBalance);
    } else if (walletBalanceElement) {
        walletBalanceElement.textContent = newBalance.toLocaleString();
    }
    
    console.log(`💰 [BOOKING] Wallet Update: ${currentBalance} ETB - ${totalCost} ETB = ${newBalance} ETB`);
    
    const confirmBtn = document.getElementById('cardConfirmBtn');
    if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.style.background = '#28a745';
        confirmBtn.style.color = '#fff';
        confirmBtn.textContent = `✓ ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''} BOOKED`;
        confirmBtn.style.cursor = 'not-allowed';
    }
    
    hasBookedCard = true;
    
    // Lock the selected cards with blue color
    selectedCards.forEach(cardNum => {
        const cardElement = document.querySelector(`.bingo-card-item-ptop[data-card-number="${cardNum}"]`);
        if (cardElement) {
            cardElement.classList.remove('selected');
            cardElement.classList.add('booked');
            console.log(`🔒 [BOOKING] Card ${cardNum} locked with blue color`);
        }
        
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
            // Save game data before navigating
            saveGameDataToLocalStorage();
            window.navigateGameRoute('/bingo/play');
        };
    }
    
    showBookingNotification(totalCost, newBalance);
    
    // Increment registered players count
    registeredPlayers++;
    
    // Update sidebar with new player count
    updateCardSelectionSidebar(window.currentBingoRoom);
    
    // Save state to shared storage - THIS IS CRITICAL FOR MULTI-USER SYNC
    console.log(`📤 [BOOKING] Saving booking to shared state for cross-tab sync`);
    saveCurrentRoomState();
    
    // Immediately update room list display if visible
    const roomListVisible = document.getElementById('bingoRoomsContent');
    if (roomListVisible && roomListVisible.style.display === 'block') {
        updateRoomListData();
        console.log('📊 [BOOKING] Room list updated immediately after booking');
    }
    
    console.log(`✅ [BOOKING] Cards ${selectedCards.join(', ')} booked successfully and synced to localStorage`);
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
    // Get shared state for this room to ensure consistency
    const sharedState = getSharedRoomState(roomId);
    
    const stake = getRoomStake(roomId);
    const bookedCardsCount = takenCards.length;
    const currentPlayers = registeredPlayers;
    const maxPlayers = 75;
    const cardsAvailable = maxPlayers - bookedCardsCount;
    
    // Use prize pool from shared state if available, otherwise calculate
    let playerPrizePool;
    if (sharedState && sharedState.prizePool !== undefined) {
        playerPrizePool = sharedState.prizePool;
        console.log(`💰 [SYNC] Using prize pool from shared state: ${playerPrizePool} ETB`);
    } else {
        const totalStake = stake * bookedCardsCount;
        playerPrizePool = Math.floor(totalStake * sharedGamePayoutRate / 100);
        console.log(`💰 [CALC] Calculated prize pool locally: ${playerPrizePool} ETB`);
    }
    
    const totalStake = stake * bookedCardsCount;
    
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
    
    // Update room name
    const cardRoomName = document.getElementById('cardRoomName');
    if (cardRoomName) {
        cardRoomName.textContent = `Room ${roomId}`;
    }
    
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
    
    const cardStakeAmount = document.getElementById('cardStakeAmount');
    if (cardStakeAmount) {
        cardStakeAmount.textContent = `${stake} ETB`;
    }
    
    const cardCardsAvailable = document.getElementById('cardCardsAvailable');
    if (cardCardsAvailable) {
        cardCardsAvailable.textContent = cardsAvailable;
    }
    
    console.log(`✅ Sidebar updated for Room ${roomId} - ${currentPlayers} players`);
}

// Timer functions - Changed to 2 minutes (120 seconds)
function startGameCountdownFromTime(initialTime, existingStartTime = null, existingEndTime = null) {
    // Clear any existing timer first
    if (gameTimerInterval) {
        clearInterval(gameTimerInterval);
        gameTimerInterval = null;
    }
    
    if (isTimerRunning) {
        console.log('⚠️ Timer already running, skipping...');
        return;
    }
    
    isTimerRunning = true;
    let timeLeft = initialTime;
    
    // Use existing timestamps if provided, otherwise create new ones
    let timerStartTime, timerEndTime;
    if (existingStartTime && existingEndTime) {
        timerStartTime = existingStartTime;
        timerEndTime = existingEndTime;
        console.log('⏱️ Using existing timer timestamps for synchronization');
    } else {
        timerStartTime = Date.now();
        timerEndTime = timerStartTime + (initialTime * 1000);
        console.log('⏱️ Created new timer timestamps');
        
        // Save the new timestamps to shared state immediately
        updateSharedRoomState(window.currentBingoRoom, {
            timerStartTime: timerStartTime,
            timerEndTime: timerEndTime,
            timer: initialTime
        });
    }
    
    const timerElement = document.getElementById('cardCountdown');
    
    // Display initial time immediately
    const initialMinutes = Math.floor(timeLeft / 60);
    const initialSeconds = timeLeft % 60;
    const initialTimeString = `${initialMinutes.toString().padStart(2, '0')}:${initialSeconds.toString().padStart(2, '0')}`;
    if (timerElement) {
        timerElement.textContent = initialTimeString;
    }
    
    gameTimerInterval = setInterval(() => {
        // Calculate time left based on actual elapsed time to prevent drift
        const now = Date.now();
        const elapsedMs = now - timerStartTime;
        timeLeft = Math.max(0, Math.floor((timerEndTime - now) / 1000));
        
        // Calculate display time
        const minutes = Math.floor(timeLeft / 60);
        const seconds = timeLeft % 60;
        const timeString = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        
        // Update card selection timer display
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
        
        // Update room list timer in real-time
        const roomListTimer = document.getElementById(`room${window.currentBingoRoom}Timer`);
        if (roomListTimer) {
            roomListTimer.textContent = timeString;
        }
        
        // Update room list status in real-time
        const roomListStatus = document.getElementById(`room${window.currentBingoRoom}Status`);
        if (roomListStatus) {
            if (registeredPlayers > 0) {
                roomListStatus.textContent = 'LIVE';
                roomListStatus.style.color = '#00ff88';
            } else {
                roomListStatus.textContent = 'WAITING';
                roomListStatus.style.color = '#ff6666';
            }
        }
        
        // Update room list prize pool in real-time - read from shared state for consistency
        const roomListPrizePool = document.getElementById(`room${window.currentBingoRoom}PrizePool`);
        if (roomListPrizePool) {
            const sharedState = getSharedRoomState(window.currentBingoRoom);
            if (sharedState && sharedState.prizePool !== undefined) {
                roomListPrizePool.textContent = `${sharedState.prizePool} ETB`;
            } else {
                // Fallback calculation if shared state not available
                const stake = getRoomStake(window.currentBingoRoom);
                const totalStake = stake * takenCards.length;
                const playerPrizePool = Math.floor(totalStake * sharedGamePayoutRate / 100);
                roomListPrizePool.textContent = `${playerPrizePool} ETB`;
            }
        }
        
        // Save state every second as timer updates
        saveCurrentRoomState();
        
        if (timeLeft <= 0) {
            clearInterval(gameTimerInterval);
            gameTimerInterval = null;
            isTimerRunning = false;
            
            // Clear state when timer reaches 0 and game starts
            clearRoomState(window.currentBingoRoom);
            
            // Auto-play when timer finishes - trigger PLAY button click
            console.log('⏰ Timer finished! Auto-triggering PLAY button...');
            
            if (hasBookedCard) {
                // Auto-click PLAY button
                autoTriggerPlayButton();
            } else {
                // Start new round immediately without delay
                console.log('🔄 User has not booked card - starting new round immediately');
                startNewRound();
            }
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

// Auto-trigger PLAY button when timer finishes
function autoTriggerPlayButton() {
    console.log('🎮 Auto-triggering PLAY button...');
    
    // Save game data to localStorage before navigating
    saveGameDataToLocalStorage();
    
    // Navigate to play page
    window.navigateGameRoute('/bingo/play');
}

// Start new round
function startNewRound() {
    console.log('🔄 Starting new round...');
    
    // Clear saved state for this room
    clearRoomState(window.currentBingoRoom);
    
    // Increment round number
    currentRoundNumber++;
    saveRoundNumber();
    
    // Reset all selections and bookings
    selectedCards = [];
    hasBookedCard = false;
    takenCards = [];
    registeredPlayers = 0;
    
    // Update round display
    const roundNumberElement = document.getElementById('cardRoundNumber');
    if (roundNumberElement) {
        roundNumberElement.textContent = `Round ${currentRoundNumber}`;
    }
    
    // Reset prize pool and player count
    updateCardSelectionSidebar(window.currentBingoRoom);
    
    // Regenerate cards
    generateBingoCards();
    
    // Update button states
    updateConfirmButton();
    
    // Update status
    const cardGameStatus = document.getElementById('cardGameStatus');
    if (cardGameStatus) {
        cardGameStatus.textContent = `Round ${currentRoundNumber} - Select Your Cards!`;
        cardGameStatus.style.color = '#FFD700';
    }
    
    // Apply the configured duration to the next round.
    const timerElement = document.getElementById('cardCountdown');
    if (timerElement) {
        timerElement.textContent = `${String(Math.floor(roomCountdownSeconds / 60)).padStart(2, '0')}:${String(roomCountdownSeconds % 60).padStart(2, '0')}`;
        timerElement.style.color = '#FFD700';
    }
    
    // Restore wallet balance from localStorage if returning from play page
    const savedGameData = localStorage.getItem('bingoGameData');
    if (savedGameData) {
        const gameData = JSON.parse(savedGameData);
        const walletBalanceElement = document.getElementById('cardWalletBalance');
        if (gameData.walletBalance && typeof window.setBingoWalletBalance === 'function') {
            window.setBingoWalletBalance(gameData.walletBalance);
        }
    }
    
    startGameCountdownFromTime(roomCountdownSeconds);
    
    console.log(`✅ Round ${currentRoundNumber} started!`);
}

// Save game data to localStorage for play page
function saveGameDataToLocalStorage() {
    const stake = getRoomStake(window.currentBingoRoom);
    const walletBalanceElement = document.getElementById('cardWalletBalance');
    const currentBalance = typeof window.getBingoWalletBalance === 'function'
        ? window.getBingoWalletBalance()
        : walletBalanceElement ? parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 25000 : 25000;
    
    // Get current countdown timer value
    const timerElement = document.getElementById('cardCountdown');
    let countdownSecondsRemaining = roomCountdownSeconds;
    if (timerElement) {
        const timerText = timerElement.textContent;
        const [minutes, seconds] = timerText.split(':').map(num => parseInt(num) || 0);
        countdownSecondsRemaining = (minutes * 60) + seconds;
    }
    
    const gameData = {
        roomId: window.currentBingoRoom,
        roomName: `Room ${window.currentBingoRoom}`,
        roundNumber: currentRoundNumber,
        selectedCards: selectedCards,
        prizePool: window.currentRoomData ? window.currentRoomData.playerPrizePool : 0,
        stake: stake,
        playersCount: window.currentRoomData ? window.currentRoomData.currentPlayers : 1,
        totalCards: selectedCards.length,
        walletBalance: currentBalance,
        countdownSecondsRemaining: countdownSecondsRemaining,
        timestamp: Date.now()
    };
    
    localStorage.setItem('bingoGameData', JSON.stringify(gameData));
    console.log('💾 Game data saved to localStorage:', gameData);
}

// Open bingo game popup
window.openBingoGamePopup = function() {
    console.log('🎮 Opening Bingo Game Popup');
    
    const popup = document.getElementById('bingoGamePopup');
    const iframe = document.getElementById('bingoPopupContent');
    
    if (!popup || !iframe) {
        console.error('❌ Popup or iframe element not found');
        window.alertAction('Error: Popup element not found. Please refresh the page.', { title: 'Display error' });
        return;
    }
    
    // Get current wallet balance
    const walletBalanceElement = document.getElementById('cardWalletBalance');
    const currentBalance = typeof window.getBingoWalletBalance === 'function'
        ? window.getBingoWalletBalance()
        : walletBalanceElement ? parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 25000 : 25000;
    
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

// Clear all stale data on page load
function clearStaleDataOnLoad() {
    console.log('🧹 Clearing stale data on page load...');
    
    // DON'T clear user-specific room states - they contain round-based bookings
    // DON'T clear shared bingo rooms state - it contains timer data that should persist
    
    // Only clear game data (play page data)
    localStorage.removeItem('bingoGameData');
    
    console.log('✅ Stale data check complete - preserving timer and booking data');
}

// Request fresh data from server
function requestFreshDataFromServer() {
    console.log('📡 Requesting fresh data from server...');
    
    // If socket is connected, request initial state
    if (socket && isConnected) {
        console.log('✅ Socket connected - server will send initial state');
        // Server automatically sends initial_state on connection
    } else {
        console.log('⚠️ Socket not connected - will initialize with default state');
        // Initialize with default state if server is not available
        initializeSharedState();
    }
}

// Initialize page
document.addEventListener('DOMContentLoaded', function() {
    console.log('🎱 Bingo page initialized');
    
    // STEP 1: Clear all stale data first
    clearStaleDataOnLoad();
    
    // STEP 2: Check if shared state exists, only initialize if it doesn't
    const existingState = localStorage.getItem('sharedBingoRooms');
    if (!existingState) {
        console.log('🆕 No existing shared state - initializing with defaults');
        initializeSharedState();
    } else {
        console.log('✅ Existing shared state found - preserving data (no reset)');
    }
    
    // STEP 3: Request fresh data from server to sync prize pool and status
    // Server is the single source of truth for multiplayer
    requestFreshDataFromServer();
    console.log('📡 Requesting fresh data from server for multiplayer sync');
    
    // STEP 4: Update room list data IMMEDIATELY before starting timers
    console.log('📊 Updating room list data immediately on page load...');
    updateRoomListData();
    
    // STEP 5: Start background timers for all 9 rooms
    console.log('⏱️ Starting background timers for all rooms on page load...');
    for (let roomId = 1; roomId <= 9; roomId++) {
        startBackgroundRoomTimer(roomId);
    }
    
    // Add storage event listener for cross-tab synchronization
    window.addEventListener('storage', function(e) {
        // Only respond to changes in shared bingo rooms state
        if (e.key === 'sharedBingoRooms' && window.currentBingoRoom) {
            console.log('🔔 [CROSS-TAB] Storage event detected - another tab updated shared state');
            const sharedState = getSharedRoomState(window.currentBingoRoom);
            if (sharedState) {
                console.log('📥 [CROSS-TAB] Receiving state update from another tab');
                syncWithSharedState(sharedState);
                lastKnownSharedStateTimestamp = sharedState.lastUpdate;
            }
        }
    });
    
    // STEP 6: Update room list data again after timers start
    setTimeout(() => {
        updateRoomListData();
        console.log('📊 Room list data refreshed after background timer initialization');
    }, 500); // Reduced from 1500ms to 500ms for faster display
    
    // STEP 7: Periodic refresh every 500 milliseconds to keep data fresh
    setInterval(() => {
        const roomListVisible = document.getElementById('bingoRoomsContent').style.display === 'block';
        if (roomListVisible) {
            updateRoomListData();
            console.log('🔄 Room list data auto-refreshed');
        }
    }, 500);
    
    // Always show rooms list on page load (respecting HTML default state)
    // The HTML already has bingoRoomsContent with display: block
    // Just ensure other views are hidden
    document.getElementById('bingoDefaultView').style.display = 'none';
    document.getElementById('bingoRoomsContent').style.display = 'block';
    document.getElementById('bingoCardSelectionContent').style.display = 'none';
    
    console.log('✅ Rooms list view shown on page load (default state)');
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

// Bingo TV Display Animation
let currentSlide = 0;
const slides = document.querySelectorAll('.tv-slide');
const totalSlides = slides.length;

function animateBingoTV() {
    if (totalSlides === 0) return;
    
    const currentSlideElement = slides[currentSlide];
    const nextSlide = (currentSlide + 1) % totalSlides;
    const nextSlideElement = slides[nextSlide];
    
    // Animate current slide out
    currentSlideElement.style.transition = 'all 0.8s ease-in-out';
    currentSlideElement.style.opacity = '0';
    currentSlideElement.style.transform = 'translateX(-100%) scale(0.8)';
    
    // Animate next slide in
    nextSlideElement.style.transition = 'all 0.8s ease-in-out';
    nextSlideElement.style.opacity = '1';
    nextSlideElement.style.transform = 'translateX(0) scale(1)';
    
    currentSlide = nextSlide;
}

// Start TV animation if slides exist
if (totalSlides > 1) {
    setInterval(animateBingoTV, 4000); // Change slide every 4 seconds
}


// Update room list with real-time data from shared state
function updateRoomListData() {
    console.log('🔍 [DEBUG] updateRoomListData() called');
    
    // CRITICAL FIX: Initialize shared state if it doesn't exist
    let sharedStateRaw = localStorage.getItem('sharedBingoRooms');
    
    if (!sharedStateRaw) {
        console.log('⚠️ No shared state found - initializing default room state...');
        
        // Create default room state
        const defaultState = {};
        for (let i = 1; i <= 9; i++) {
            defaultState[`room${i}`] = {
                status: 'WAITING',
                players: 0,
                prizePool: 0,
                timer: 120,
                timerEndTime: Date.now() + 120000,
                roundNumber: 1,
                bookedCards: [],
                lastUpdate: Date.now()
            };
        }
        
        localStorage.setItem('sharedBingoRooms', JSON.stringify(defaultState));
        sharedStateRaw = JSON.stringify(defaultState);
        console.log('✅ Default room state initialized');
    }
    
    let sharedState;
    try {
        sharedState = JSON.parse(sharedStateRaw);
        console.log('📦 [DEBUG] Shared state parsed successfully:', Object.keys(sharedState));
    } catch (e) {
        console.error('❌ Error parsing shared state:', e);
        return;
    }

    console.log('📊 Updating room list data from shared state (READ-ONLY)...');

    for (let roomId = 1; roomId <= 9; roomId++) {
        const roomKey = `room${roomId}`;
        const roomState = sharedState[roomKey];

        if (roomState) {
            console.log(`🔍 [DEBUG] Processing room ${roomId}:`, roomState);
            
            // Update STATUS - Show player names when PLAYING
            const statusElement = document.getElementById(`room${roomId}Status`);
            if (statusElement) {
                // CRITICAL: Set status based on booked cards count
                // If 0 booked cards → WAITING, if at least 1 booked → LIVE
                const bookedCards = roomState.bookedCards || [];
                const newStatus = bookedCards.length === 0 ? 'WAITING' : 'LIVE';
                let displayText = newStatus;
                let newColor = '#ff6666'; // Default WAITING color
                
                // Color based on status
                if (newStatus === 'LIVE') {
                    newColor = '#00ff88';
                } else if (newStatus === 'PLAYING') {
                    newColor = '#FFA500';
                }
                
                statusElement.textContent = displayText;
                statusElement.style.color = newColor;
                console.log(`📊 Room ${roomId} status updated: ${newStatus} (element found: YES)`);
            } else {
                console.error(`❌ Room ${roomId} status element NOT FOUND`);
            }
            
            // Update PLAYER NAMES display - Show when players are in the room
            const playerNamesRow = document.getElementById(`room${roomId}Players`);
            const playerNamesSpan = document.getElementById(`room${roomId}PlayerNames`);
            if (playerNamesRow && playerNamesSpan) {
                if (roomState.playerNames && roomState.playerNames.length > 0) {
                    playerNamesSpan.textContent = roomState.playerNames.join(', ');
                    playerNamesRow.style.display = 'block';
                    console.log(`👤 Room ${roomId} players: ${roomState.playerNames.join(', ')}`);
                } else {
                    playerNamesRow.style.display = 'none';
                }
            }

            // Update PRIZE POOL from shared state (preserve exact value, don't default to 0)
            const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
            if (prizePoolElement) {
                const prizePool = roomState.prizePool ?? 0;
                prizePoolElement.textContent = `${prizePool} ETB`;
                console.log(`💰 Room ${roomId} prize pool updated: ${prizePool} ETB (element found: YES)`);
            } else {
                console.error(`❌ Room ${roomId} prize pool element NOT FOUND`);
            }

            // Update TIMER - use timerEndTime for perfect sync with background timer
            const timerElement = document.getElementById(`room${roomId}Timer`);
            if (timerElement) {
                let currentTimerSeconds;

                // Use timerEndTime if available for perfect synchronization
                if (roomState.timerEndTime) {
                    const now = Date.now();
                    currentTimerSeconds = Math.max(0, Math.floor((roomState.timerEndTime - now) / 1000));
                } else {
                    // Fallback to stored timer value
                    currentTimerSeconds = roomState.timer || 120;
                }

                const minutes = Math.floor(currentTimerSeconds / 60);
                const seconds = currentTimerSeconds % 60;
                timerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
                console.log(`⏱️ Room ${roomId} timer updated: ${minutes}:${String(seconds).padStart(2, '0')} (element found: YES)`);
            } else {
                console.error(`❌ Room ${roomId} timer element NOT FOUND`);
            }
        } else {
            console.error(`❌ Room ${roomId} state NOT FOUND in shared state`);
        }
    }

    console.log('✅ Room list data update complete (READ-ONLY mode)');
}


// Call updateRoomListData when showing room list
const originalShowBingoRoomsInMain = window.showBingoRoomsInMain;
window.showBingoRoomsInMain = function() {
    originalShowBingoRoomsInMain();
    updateRoomListData();
    console.log('📊 Room list data updated');
    
    // Ensure room list is properly visible and clickable
    const roomsContent = document.getElementById('bingoRoomsContent');
    if (roomsContent) {
        roomsContent.style.display = 'block';
        roomsContent.style.visibility = 'visible';
        roomsContent.style.pointerEvents = 'auto';
        console.log('✅ Room list visibility ensured');
    }
};

// Continue timer countdown for all active rooms after reload
function continueRoomTimers() {
    console.log('🔄 Starting background timers for all 9 rooms...');
    
    // Start background timers for all 9 rooms
    for (let roomId = 1; roomId <= 9; roomId++) {
        startBackgroundRoomTimer(roomId);
    }
    
    console.log('✅ All background timers started');
}

// Update a single room list item with current status
function updateRoomListItemStatus(roomId, roomState, timerSeconds) {
    // Update STATUS
    const statusElement = document.getElementById(`room${roomId}Status`);
    if (statusElement) {
        statusElement.textContent = roomState.status;
        statusElement.style.color = roomState.status === 'LIVE' ? '#00ff88' : '#ff6666';
    }
    
    // Update PRIZE POOL from shared state
    const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
    if (prizePoolElement) {
        prizePoolElement.textContent = `${roomState.prizePool} ETB`;
    }
    
    // Update TIMER
    const timerElement = document.getElementById(`room${roomId}Timer`);
    if (timerElement) {
        const minutes = Math.floor(timerSeconds / 60);
        const seconds = timerSeconds % 60;
        timerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
}

// Start timer countdown for a specific room in the room list
function startRoomTimerCountdown(roomId, startSeconds, roomState) {
    // This function is deprecated - background timers handle all room timers now
    // Kept for backwards compatibility but does nothing
    console.log(`⚠️ startRoomTimerCountdown called for room ${roomId} - using background timer instead`);
}

// DEBUG FUNCTION - Verify data synchronization across all views
window.verifyBingoDataSync = function(roomId) {
    console.log('🔍 ========== BINGO DATA SYNCHRONIZATION VERIFICATION ==========');
    
    if (!roomId) {
        roomId = window.currentBingoRoom || 1;
    }
    
    // Get shared state
    const sharedState = getSharedRoomState(roomId);
    console.log(`📦 Shared State for Room ${roomId}:`, sharedState);
    
    // Get Room List display values
    const roomListTimer = document.getElementById(`room${roomId}Timer`);
    const roomListStatus = document.getElementById(`room${roomId}Status`);
    const roomListPrizePool = document.getElementById(`room${roomId}PrizePool`);
    
    console.log(`📋 Room List Display for Room ${roomId}:`, {
        timer: roomListTimer ? roomListTimer.textContent : 'N/A',
        status: roomListStatus ? roomListStatus.textContent : 'N/A',
        prizePool: roomListPrizePool ? roomListPrizePool.textContent : 'N/A'
    });
    
    // Get Card Selection display values (if in that view)
    if (window.currentBingoRoom === roomId) {
        const cardTimer = document.getElementById('cardCountdown');
        const cardPlayers = document.getElementById('cardCurrentPlayers');
        const cardPrizePool = document.getElementById('cardPrizePool');
        const cardRoundNumber = document.getElementById('cardRoundNumber');
        
        console.log(`🎴 Card Selection Display for Room ${roomId}:`, {
            timer: cardTimer ? cardTimer.textContent : 'N/A',
            players: cardPlayers ? cardPlayers.textContent : 'N/A',
            prizePool: cardPrizePool ? cardPrizePool.textContent : 'N/A',
            roundNumber: cardRoundNumber ? cardRoundNumber.textContent : 'N/A',
            localRegisteredPlayers: registeredPlayers,
            localTakenCards: takenCards.length,
            localRoundNumber: currentRoundNumber
        });
    }
    
    // Verify consistency
    console.log('✅ VERIFICATION COMPLETE - Check if all values match!');
    console.log('🔍 ==========================================================');
    
    return {
        sharedState: sharedState,
        roomListVisible: roomListTimer !== null,
        cardSelectionVisible: window.currentBingoRoom === roomId
    };
};



// Initialize page on load
document.addEventListener('DOMContentLoaded', function() {
    console.log('🎱 Bingo page loaded');
    
    // Initialize shared state
    initializeSharedState();
    renderMainRoomList('classic');
    
    // ALWAYS start background timers when page loads
    console.log('🚀 Starting background timers for all rooms...');
    startAllBackgroundTimers();
    
    // Ensure room list is visible and clickable
    const roomsContent = document.getElementById('bingoRoomsContent');
    if (roomsContent) {
        roomsContent.style.display = 'block';
        roomsContent.style.visibility = 'visible';
        roomsContent.style.pointerEvents = 'auto';
        console.log('✅ Room list initialized on page load');
    } else {
        console.error('❌ Room list element NOT found!');
    }
});

// Bingo Rooms Modal Functions
let modalTimerInterval = null;

window.openBingoRoomsModal = function() {
    window.showBingoRoomsInMain();
};

window.closeBingoRoomsModal = function() {
    const modal = document.getElementById('bingoRoomsModal');
    if (modal) {
        modal.style.display = 'none';
        document.body.style.overflow = '';
        stopModalTimerUpdate();
    }
};

window.openSpeedBingoRoomsModal = function() {
    window.showSpeedBingoRoomsInMain();
};

window.closeSpeedBingoRoomsModal = function() {
    const modal = document.getElementById('speedBingoRoomsModal');
    if (modal) {
        modal.style.display = 'none';
        document.body.style.overflow = '';
        stopModalTimerUpdate();
    }
};

function startModalTimerUpdate(type) {
    stopModalTimerUpdate();
    modalTimerInterval = setInterval(() => {
        updateModalTimers(type);
    }, 1000);
}

function stopModalTimerUpdate() {
    if (modalTimerInterval) {
        clearInterval(modalTimerInterval);
        modalTimerInterval = null;
    }
}

function updateModalTimers(type) {
    const storageKey = type === 'speed' ? 'sharedSpeedBingoRooms' : 'sharedBingoRooms';
    const sharedState = JSON.parse(localStorage.getItem(storageKey) || '{}');
    const rooms = type === 'bingo' ? 10 : 8;
    const prefix = type === 'bingo' ? 'modalRoom' : 'speedModalRoom';
    
    for (let i = 1; i <= rooms; i++) {
        const roomState = sharedState[`room${i}`] || {};
        const timerElement = document.getElementById(`${prefix}${i}Timer`);
        const row = timerElement && timerElement.parentElement;
        const statusElement = row && row.querySelector('.bingo-room-status');
        const prizeElement = row && row.querySelector('.bingo-room-prize');
        if (!row) continue;

        const remaining = roomState.timerEndTime
            ? Math.max(0, Math.floor((roomState.timerEndTime - Date.now()) / 1000))
            : 0;
        if (timerElement) {
            timerElement.textContent = roomState.timerEndTime
                ? `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`
                : '--:--';
        }
        if (prizeElement) {
            prizeElement.textContent = `${Number(roomState.prizePool) || 0} ETB`;
        }
        if (statusElement) {
            const status = roomState.status || 'WAITING';
            statusElement.textContent = status;
            statusElement.className = `bingo-room-status ${status.toLowerCase()}`;
        }
    }
}

window.refreshBingoRoomsModal = function() {
    console.log('🔄 Refreshing Bingo Rooms Modal...');
    generateBingoRoomsModalList();
};

window.refreshSpeedBingoRoomsModal = function() {
    console.log('🔄 Refreshing Speed Bingo Rooms Modal...');
    generateSpeedBingoRoomsModalList();
};

function generateBingoRoomsModalList() {
    const container = document.getElementById('bingoRoomsModalList');
    if (!container) return;
    
    const rooms = window.bingoRoomsData ? window.bingoRoomsData.rooms : {
        1: { stake: 10, maxPlayers: 75, name: 'Room 1', address: 'ሆቴል 1' },
        2: { stake: 20, maxPlayers: 75, name: 'Room 2', address: 'ሆቴል 2' },
        3: { stake: 50, maxPlayers: 75, name: 'Room 3', address: 'ሆቴል 3' },
        4: { stake: 100, maxPlayers: 75, name: 'Room 4', address: 'ሆቴል 4' },
        5: { stake: 200, maxPlayers: 75, name: 'Room 5', address: 'ሆቴል 5' },
        6: { stake: 500, maxPlayers: 75, name: 'Room 6', address: 'ሆቴል 6' },
        7: { stake: 1000, maxPlayers: 75, name: 'Room 7', address: 'ሆቴል 7' },
        8: { stake: 1500, maxPlayers: 75, name: 'Room 8', address: 'ሆቴል 8' },
        9: { stake: 2000, maxPlayers: 75, name: 'Room 9', address: 'ሆቴል 9' }
    };
    
    // Load live data from shared state (server sync)
    const sharedState = JSON.parse(localStorage.getItem('sharedBingoRooms') || '{}');
    console.log('🔍 [BINGO MODAL] Shared state:', JSON.stringify(sharedState, null, 2));
    
    let html = `
        <div class="bingo-room-header-row">
            <div class="bingo-room-header-cell col-stake">Stake</div>
            <div class="bingo-room-header-cell col-status">Status</div>
            <div class="bingo-room-header-cell col-prize">Prize Pool</div>
            <div class="bingo-room-header-cell col-timer">Timer</div>
            <div class="bingo-room-header-cell col-join">Action</div>
        </div>
    `;
    for (let i = 1; i <= 9; i++) {
        const room = rooms[i];
        const stake = room.stake;
        
        // Get live data from shared state
        const roomState = sharedState[`room${i}`] || {};
        const status = roomState.status || 'WAITING';
        const statusClass = status.toLowerCase();
        const prizePool = Number(roomState.prizePool) || 0;
        
        // Calculate timer from server timerEndTime
        let timer = '--:--';
        if (roomState.timerEndTime) {
            const remaining = Math.max(0, Math.floor((roomState.timerEndTime - Date.now()) / 1000));
            const mins = Math.floor(remaining / 60);
            const secs = remaining % 60;
            timer = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        }
        
        html += `
            <div class="bingo-room-item-compact room-${i}" data-game-type="bingo" data-stake="${stake}" onclick="closeBingoRoomsModal(); joinBingoRoom(${i})">
                <div class="bingo-room-stake col-stake" style="color: #FFD700; font-weight: 700; font-size: 0.9rem;">${stake.toLocaleString()} ETB</div>
                <span class="bingo-room-status col-status ${statusClass}">${status}</span>
                <div class="bingo-room-prize col-prize gold">${prizePool.toLocaleString()} ETB <span class="arrow-up">▲</span></div>
                <div class="bingo-room-timer col-timer red" id="modalRoom${i}Timer">${timer}</div>
                <button class="bingo-room-join-btn col-join" onclick="event.stopPropagation(); closeBingoRoomsModal(); joinBingoRoom(${i})">JOIN <span class="arrow-right">▶</span></button>
            </div>
        `;
    }
    container.innerHTML = html;
    if (typeof window.refreshLeaderboardRoomBadges === 'function') {
        window.refreshLeaderboardRoomBadges();
    }
}

function generateSpeedBingoRoomsModalList() {
    const container = document.getElementById('speedBingoRoomsModalList');
    if (!container) return;
    
    const speedRooms = {
        1: { stake: 15, maxPlayers: 50, name: 'Speed Room 1', address: 'ሆቴል 1' },
        2: { stake: 30, maxPlayers: 50, name: 'Speed Room 2', address: 'ሆቴል 2' },
        3: { stake: 75, maxPlayers: 50, name: 'Speed Room 3', address: 'ሆቴል 3' },
        4: { stake: 150, maxPlayers: 50, name: 'Speed Room 4', address: 'ሆቴል 4' },
        5: { stake: 300, maxPlayers: 50, name: 'Speed Room 5', address: 'ሆቴል 5' },
        6: { stake: 750, maxPlayers: 50, name: 'Speed Room 6', address: 'ሆቴል 6' },
        7: { stake: 1500, maxPlayers: 50, name: 'Speed Room 7', address: 'ሆቴል 7' },
        8: { stake: 2250, maxPlayers: 50, name: 'Speed Room 8', address: 'ሆቴል 8' },
        9: { stake: 3000, maxPlayers: 50, name: 'Speed Room 9', address: 'ሆቴል 9' }
    };
    
    // Load live data from shared state (server sync)
    const sharedState = JSON.parse(localStorage.getItem('sharedSpeedBingoRooms') || '{}');
    console.log('🔍 [SPEED BINGO MODAL] Shared state:', JSON.stringify(sharedState, null, 2));
    
    let html = `
        <div class="bingo-room-header-row">
            <div class="bingo-room-header-cell col-stake">Stake</div>
            <div class="bingo-room-header-cell col-status">Status</div>
            <div class="bingo-room-header-cell col-prize">Prize Pool</div>
            <div class="bingo-room-header-cell col-timer">Timer</div>
            <div class="bingo-room-header-cell col-join">Action</div>
        </div>
    `;
    for (let i = 1; i <= 9; i++) {
        const room = speedRooms[i];
        const stake = room.stake;
        
        // Get live data from shared state (use speed room keys)
        const roomState = sharedState[`room${i}`] || {};
        const status = roomState.status || 'WAITING';
        const statusClass = status.toLowerCase();
        const prizePool = Number(roomState.prizePool) || 0;
        
        // Calculate timer from server timerEndTime
        let timer = '--:--';
        if (roomState.timerEndTime) {
            const remaining = Math.max(0, Math.floor((roomState.timerEndTime - Date.now()) / 1000));
            const mins = Math.floor(remaining / 60);
            const secs = remaining % 60;
            timer = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        }
        
        html += `
            <div class="bingo-room-item-compact room-${i}" data-game-type="speedBingo" data-stake="${stake}" onclick="closeSpeedBingoRoomsModal(); joinSpeedBingoRoom(${i})">
                <div class="bingo-room-stake col-stake" style="color: #FFD700; font-weight: 700; font-size: 0.9rem;">${stake.toLocaleString()} ETB</div>
                <span class="bingo-room-status col-status ${statusClass}">${status}</span>
                <div class="bingo-room-prize col-prize gold">${prizePool.toLocaleString()} ETB</div>
                <div class="bingo-room-timer col-timer red" id="speedModalRoom${i}Timer">${timer}</div>
                <button class="bingo-room-join-btn col-join" onclick="event.stopPropagation(); closeSpeedBingoRoomsModal(); joinSpeedBingoRoom(${i})">JOIN <span class="arrow-right">▶</span></button>
            </div>
        `;
    }
    container.innerHTML = html;
    if (typeof window.refreshLeaderboardRoomBadges === 'function') {
        window.refreshLeaderboardRoomBadges();
    }
}

// Close modals on Escape key
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        closeBingoRoomsModal();
        closeSpeedBingoRoomsModal();
    }
});

// Close modal when clicking backdrop
document.addEventListener('click', function(e) {
    if (e.target.classList.contains('bingo-rooms-modal-backdrop')) {
        closeBingoRoomsModal();
        closeSpeedBingoRoomsModal();
    }
});

console.log('✅ Bingo JavaScript loaded successfully');

startBackgroundRoomTimer = function () {};
startAllBackgroundTimers = function () {};
// Auth watcher: reloads the page when the signed-in account changes so the
// previous player's state can't leak through. Pages that use GameSession handle
// this themselves; this block is the fallback for pages that don't.
if (typeof SessionAuth !== 'undefined' && SessionAuth.onChange) {
    SessionAuth.onChange(function (leaving, entering) {
        if (leaving === entering) return;
        window.location.reload();
    });
}
