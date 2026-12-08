// Socket.IO Client Integration for Speed Bingo Game
// Handles real-time cross-device synchronization

// Socket.IO connection
let socket = null;
let isConnected = false;
let reconnectAttempts = 0;

// CRITICAL: Auto-detect server URL for cross-device/network support
// This allows the game to work across all browsers, devices, tabs, and networks
function getSocketServerURL() {
    // Option 1: Use environment variable or config (for production)
    if (window.SPEED_BINGO_SERVER_URL) {
        return window.SPEED_BINGO_SERVER_URL;
    }
    
    return window.location.origin;
}

const SOCKET_SERVER_URL = getSocketServerURL();
console.log('ðŸŒ Socket Server URL:', SOCKET_SERVER_URL);

// Get room stake based on room ID
function getRoomStake(roomId) {
    const stakes = {
        1: 15, 2: 30, 3: 75, 4: 150,
        5: 300, 6: 750, 7: 1500, 8: 2250, 9: 3000
    };
    return stakes[roomId] || 10;
}

// Connection status indicator
function updateConnectionStatus(connected) {
    isConnected = connected;
    
    // Update UI indicator
    let statusIndicator = document.getElementById('connectionStatus');
    if (!statusIndicator) {
        // Create status indicator if it doesn't exist
        statusIndicator = document.createElement('div');
        statusIndicator.id = 'connectionStatus';
        statusIndicator.style.cssText = `
            position: fixed;
            top: 70px;
            right: 10px;
            padding: 5px 10px;
            border-radius: 5px;
            font-size: 0.8rem;
            font-weight: bold;
            z-index: 10000;
            transition: all 0.3s ease;
        `;
        document.body.appendChild(statusIndicator);
    }
    
    if (connected) {
        statusIndicator.textContent = 'ðŸŸ¢ Connected';
        statusIndicator.style.background = '#28a745';
        statusIndicator.style.color = '#fff';
        reconnectAttempts = 0;
    } else {
        statusIndicator.textContent = 'ðŸ”´ Disconnected';
        statusIndicator.style.background = '#dc3545';
        statusIndicator.style.color = '#fff';
    }
}

// Initialize Socket.IO connection
function initializeSocket() {
    if (socket) return socket;
    console.log('ðŸ”Œ Initializing Socket.IO connection...');
    
    try {
        socket = io(SOCKET_SERVER_URL, {
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            reconnectionAttempts: Infinity,
            transports: ['polling', 'websocket'],
            timeout: 10000
        });
        window.speedBingoSocket = socket;
        
        // Connection established
        socket.on('connect', () => {
            console.log(`[SOCKET][speedBingo] connected to ${SOCKET_SERVER_URL}:`, socket.id);
            updateConnectionStatus(true);
            
            // CRITICAL: Request fresh game state from server for multiplayer sync
            // Server is single source of truth across all devices/networks
            console.log('ðŸ“¡ Requesting fresh game state from server for multiplayer sync...');
            socket.emit('request_game_state', { gameType: 'speedBingo' });
        });
        
        // Receive initial state from server
        socket.on('initial_state', (data) => {
            console.log('ðŸ“¥ [MULTIPLAYER SYNC] Received initial state from server - SERVER IS SOURCE OF TRUTH');
            
            // CRITICAL FIX: Server is ALWAYS the source of truth for multiplayer
            // Always sync from server to ensure all devices see the same data
            console.log('ðŸ“Š [MULTIPLAYER SYNC] Syncing from server (authoritative source)');
            
            // Log each room's state for debugging
            for (let roomId in data.rooms) {
                const room = data.rooms[roomId];
                console.log(`   Room ${roomId}: ${room.players} players, ${room.bookedCards.length} cards, ${room.prizePool} ETB, Round ${room.roundNumber}, Timer ${room.timer}s, Status: ${room.status}`);
            }
            
            syncServerStateToLocal(data.rooms);
            
            // Update room list display with server data
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
                console.log('âœ… [MULTIPLAYER SYNC] Room list synced from server');
            }
        });
        
        // Receive timer updates - CRITICAL: Updates ALL room displays in real-time
        socket.on('timer_update', (data) => {
            console.log('⏱️ [REAL-TIME] Timer update received from server:', data);
            updateTimersFromServer(data.rooms);
            
            // CRITICAL: Force update room list display immediately
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
            }
        });
        
        // Receive game state updates
        socket.on('game_state_update', (data) => {
            console.log('ðŸ“¥ Game state update:', data);
            syncRoomStateFromServer(data.roomId, data.state);
        });
        
        // Receive room-specific state (when joining a room)
        socket.on('room_state', (data) => {
            console.log('ðŸ“¥ Room state received:', data);
            if (data.roomId && data.state) {
                syncRoomStateFromServer(data.roomId, data.state);
            }
        });
        
        // Receive round reset notifications
        socket.on('round_reset', (data) => {
            console.log('ðŸ”„ Round reset:', data);
            handleRoundResetFromServer(data.roomId, data.state);
        });
        
        // Receive booking confirmation - CRITICAL: ALL devices see when ANY player books
        socket.on('booking_confirmed', (data) => {
            console.log('✅ [REAL-TIME] Booking confirmed from server:', data);
            handleBookingConfirmed(data);
            
            // CRITICAL: Force update room list display immediately on ALL devices
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
                console.log('📊 [REAL-TIME] Room list updated after booking confirmation');
            }
        });
        
        // Receive errors
        socket.on('error', (data) => {
            console.error('âŒ Server error:', data);
            handleServerError(data);
        });
        
        // Connection lost
        socket.on('disconnect', (reason) => {
            console.warn(`[SOCKET][speedBingo] disconnected from ${SOCKET_SERVER_URL}:`, reason);
            updateConnectionStatus(false);
            
            // Fall back to localStorage
            console.log('âš ï¸ Falling back to localStorage mode');
        });
        
        // Reconnection attempt
        socket.on('reconnect_attempt', (attemptNumber) => {
            console.log(`ðŸ”„ Reconnection attempt ${attemptNumber}...`);
            reconnectAttempts = attemptNumber;
        });
        
        // Reconnection successful
        socket.on('reconnect', (attemptNumber) => {
            console.log(`âœ… Reconnected after ${attemptNumber} attempts`);
            updateConnectionStatus(true);
            
            // Request fresh game state after reconnection for multiplayer sync
            console.log('ðŸ“¡ Requesting fresh game state after reconnection...');
            socket.emit('request_game_state', { gameType: 'speedBingo' });
        });
        
        // Reconnection failed
        socket.on('reconnect_failed', () => {
            console.error('âŒ Reconnection failed after maximum attempts');
            updateConnectionStatus(false);
            console.log('âš ï¸ Using offline mode with default state');
        });
        
        // Connection timeout - fall back to default state
        socket.on('connect_error', (error) => {
            console.error(`[SOCKET][speedBingo] connect_error from ${SOCKET_SERVER_URL}:`, error.message);
            updateConnectionStatus(false);
            
            // If this is the first connection attempt and it fails, initialize with default state
            if (reconnectAttempts === 0) {
                console.log('âš ï¸ Server not available - initializing with default state');
                // The default state is already initialized in bingo.js
            }
        });
        
    } catch (error) {
        console.error('âŒ Error initializing socket:', error);
        updateConnectionStatus(false);
        console.log('âš ï¸ Using offline mode with default state');
    }
}

window.waitForSpeedBingoSocket = function(timeout = 10000) {
    const activeSocket = socket || initializeSocket();
    if (!activeSocket) return Promise.resolve(null);
    if (activeSocket.connected) return Promise.resolve(activeSocket);

    return new Promise(resolve => {
        const onConnect = () => {
            clearTimeout(timer);
            resolve(activeSocket);
        };
        const timer = setTimeout(() => {
            activeSocket.off('connect', onConnect);
            resolve(null);
        }, timeout);
        activeSocket.once('connect', onConnect);
        if (activeSocket.connected) onConnect();
    });
};

// Sync server state to local storage
function syncServerStateToLocal(rooms) {
    console.log('ðŸ”„ [SERVER SYNC] Received server state - SMART MERGE MODE');
    
    // Show refresh indicator
    showDataRefreshIndicator();
    
    // CRITICAL FIX: Smart merge - preserve local bookings if server has empty data
    // This prevents prize pool and status from resetting after page reload
    const existingStateRaw = localStorage.getItem('sharedSpeedBingoRooms');
    let existingState = {};
    
    if (existingStateRaw) {
        try {
            existingState = JSON.parse(existingStateRaw);
            console.log('ðŸ“¦ [SERVER SYNC] Found existing local state - will merge intelligently');
        } catch (e) {
            console.error('âŒ Error parsing existing state:', e);
        }
    }
    
    const sharedState = {};
    
    for (let roomId in rooms) {
        const serverRoom = rooms[roomId];
        const localRoom = existingState[`room${roomId}`];
        
        // CRITICAL FIX: Smart merge logic - ALWAYS preserve local bookings if they exist
        // This prevents prize pool and status from resetting after page reload
        
        let finalPlayers = serverRoom.players;
        let finalBookedCards = serverRoom.bookedCards;
        let finalStatus = serverRoom.status;
        let finalPrizePool = serverRoom.prizePool;
        
        // CRITICAL: If local has ANY bookings, preserve them (don't trust empty server data)
        if (localRoom && localRoom.players > 0) {
            // Check if server data is empty or has fewer players
            if (serverRoom.players === 0 || serverRoom.players < localRoom.players) {
                console.log(`ðŸ›¡ï¸ [SERVER SYNC] Room ${roomId}: Preserving local bookings (local: ${localRoom.players} players, server: ${serverRoom.players} players)`);
                finalPlayers = localRoom.players;
                finalBookedCards = localRoom.bookedCards;
                finalStatus = localRoom.status;
                finalPrizePool = localRoom.prizePool;
            } else {
                // Server has equal or more players - use server data (more recent)
                console.log(`âœ… [SERVER SYNC] Room ${roomId}: Using server data (server has ${serverRoom.players} players)`);
            }
        } else {
            // No local bookings, use server data
            console.log(`âœ… [SERVER SYNC] Room ${roomId}: Using server data (no local bookings)`);
        }
        
        sharedState[`room${roomId}`] = {
            timer: serverRoom.timer,
            timerStartTime: serverRoom.timerStartTime,
            timerEndTime: serverRoom.timerEndTime,
            players: finalPlayers,
            bookedCards: finalBookedCards,
            status: finalStatus,
            prizePool: finalPrizePool,
            roundNumber: serverRoom.roundNumber,
            lastUpdate: Date.now()
        };
        
        console.log(`ðŸ“¦ [SERVER SYNC] Room ${roomId} merged state:`, {
            timer: serverRoom.timer,
            players: finalPlayers,
            status: finalStatus,
            prizePool: finalPrizePool,
            roundNumber: serverRoom.roundNumber,
            bookedCards: finalBookedCards.length,
            source: finalPlayers === serverRoom.players ? 'server' : 'local'
        });
    }
    
    // Save merged state to localStorage
    localStorage.setItem('sharedSpeedBingoRooms', JSON.stringify(sharedState));
    console.log('ðŸ’¾ [SERVER SYNC] Merged state saved to localStorage');
    console.log('âœ… [SERVER SYNC] Prize pool and status preserved after reload');
    
    // Update room list display with merged data
    if (typeof updateRoomListData === 'function') {
        updateRoomListData();
        console.log('âœ… [SERVER SYNC] Room list display updated with merged data');
    }
    
    // Hide refresh indicator after a short delay
    setTimeout(() => {
        hideDataRefreshIndicator();
    }, 1000);
}

// Show data refresh indicator
function showDataRefreshIndicator() {
    let indicator = document.getElementById('dataRefreshIndicator');
    if (!indicator) {
        indicator = document.createElement('div');
        indicator.id = 'dataRefreshIndicator';
        indicator.style.cssText = `
            position: fixed;
            top: 120px;
            right: 10px;
            padding: 8px 15px;
            border-radius: 5px;
            font-size: 0.85rem;
            font-weight: bold;
            z-index: 10000;
            background: #17a2b8;
            color: #fff;
            box-shadow: 0 2px 10px rgba(0,0,0,0.2);
            transition: all 0.3s ease;
        `;
        document.body.appendChild(indicator);
    }
    
    indicator.textContent = 'ðŸ”„ Refreshing data...';
    indicator.style.display = 'block';
}

// Hide data refresh indicator
function hideDataRefreshIndicator() {
    const indicator = document.getElementById('dataRefreshIndicator');
    if (indicator) {
        indicator.style.display = 'none';
    }
}

// Update timers from server
function updateTimersFromServer(rooms) {
    for (let roomId in rooms) {
        const serverRoom = rooms[roomId];
        
        // CRITICAL FIX: Smart merge - ALWAYS preserve local bookings if they exist
        const localRoom = getSharedRoomState(parseInt(roomId));
        
        let finalPlayers = serverRoom.players;
        let finalBookedCards = serverRoom.bookedCards;
        let finalStatus = serverRoom.status;
        let finalPrizePool = serverRoom.prizePool;
        
        // CRITICAL: If local has ANY bookings, preserve them (don't trust empty server data)
        if (localRoom && localRoom.players > 0) {
            // Check if server data is empty or has fewer players
            if (serverRoom.players === 0 || serverRoom.players < localRoom.players) {
                console.log(`ðŸ›¡ï¸ [TIMER UPDATE] Room ${roomId}: Preserving local bookings (local: ${localRoom.players}, server: ${serverRoom.players})`);
                finalPlayers = localRoom.players;
                finalBookedCards = localRoom.bookedCards;
                finalStatus = localRoom.status;
                finalPrizePool = localRoom.prizePool;
            }
        }
        
        // Update shared state with merged data
        updateSharedRoomState(parseInt(roomId), {
            timer: serverRoom.timer,
            timerStartTime: serverRoom.timerStartTime,
            timerEndTime: serverRoom.timerEndTime,
            players: finalPlayers,
            bookedCards: finalBookedCards,
            status: finalStatus,
            prizePool: finalPrizePool,
            roundNumber: serverRoom.roundNumber
        });
        
        // Update room list timer display
        const timerElement = document.getElementById(`room${roomId}Timer`);
        if (timerElement) {
            const minutes = Math.floor(serverRoom.timer / 60);
            const seconds = serverRoom.timer % 60;
            timerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        }
        
        // Update prize pool display with merged data
        const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
        if (prizePoolElement) {
            prizePoolElement.textContent = `${finalPrizePool} ETB`;
        }
        
        // Update status display with merged data
        const statusElement = document.getElementById(`room${roomId}Status`);
        if (statusElement) {
            statusElement.textContent = finalStatus;
            statusElement.style.color = finalStatus === 'LIVE' ? '#00ff88' : '#ff6666';
        }
        
        // Update players count with merged data
        const playersElement = document.getElementById(`room${roomId}Players`);
        if (playersElement) {
            playersElement.textContent = finalPlayers;
        }
        
        // Update card selection timer if in this room
        if (window.currentSpeedBingoRoom === parseInt(roomId)) {
            const cardTimerElement = document.getElementById('cardCountdown');
            if (cardTimerElement) {
                const minutes = Math.floor(serverRoom.timer / 60);
                const seconds = serverRoom.timer % 60;
                cardTimerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
                
                // Update color based on time
                if (serverRoom.timer <= 10) {
                    cardTimerElement.style.color = '#ff4444';
                } else if (serverRoom.timer <= 30) {
                    cardTimerElement.style.color = '#FFA500';
                } else {
                    cardTimerElement.style.color = '#FFD700';
                }
            }
        }
    }
}

// Sync room state from server
function syncRoomStateFromServer(roomId, state) {
    console.log(`ðŸ”„ [SERVER SYNC] Received room ${roomId} state from server - SMART MERGE MODE`);
    
    // CRITICAL FIX: Smart merge - ALWAYS preserve local bookings if they exist
    const localRoom = getSharedRoomState(roomId);
    
    let finalPlayers = state.players;
    let finalBookedCards = state.bookedCards;
    let finalStatus = state.status;
    let finalPrizePool = state.prizePool;
    
    // CRITICAL: If local has ANY bookings, preserve them (don't trust empty server data)
    if (localRoom && localRoom.players > 0) {
        // Check if server data is empty or has fewer players
        if (state.players === 0 || state.players < localRoom.players) {
            console.log(`ðŸ›¡ï¸ [SERVER SYNC] Room ${roomId}: Preserving local bookings (local: ${localRoom.players}, server: ${state.players})`);
            finalPlayers = localRoom.players;
            finalBookedCards = localRoom.bookedCards;
            finalStatus = localRoom.status;
            finalPrizePool = localRoom.prizePool;
        } else {
            console.log(`âœ… [SERVER SYNC] Room ${roomId}: Using server data (server has ${state.players} players)`);
        }
    }
    
    const mergedState = {
        timer: state.timer,
        timerStartTime: state.timerStartTime,
        timerEndTime: state.timerEndTime,
        players: finalPlayers,
        bookedCards: finalBookedCards,
        status: finalStatus,
        prizePool: finalPrizePool,
        roundNumber: state.roundNumber
    };
    
    console.log(`ðŸ“¦ [SERVER SYNC] Room ${roomId} merged state:`, {
        timer: state.timer,
        players: finalPlayers,
        status: finalStatus,
        prizePool: finalPrizePool,
        roundNumber: state.roundNumber,
        bookedCards: finalBookedCards.length,
        source: finalPlayers === state.players ? 'server' : 'local'
    });
    
    // Update shared state with merged data
    updateSharedRoomState(roomId, mergedState);
    
    // Update room list display with merged data
    const statusElement = document.getElementById(`room${roomId}Status`);
    if (statusElement) {
        statusElement.textContent = finalStatus;
        statusElement.style.color = finalStatus === 'LIVE' ? '#00ff88' : '#ff6666';
    }
    
    const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
    if (prizePoolElement) {
        prizePoolElement.textContent = `${finalPrizePool} ETB`;
    }
    
    // If user is in this room, update their view with merged data
    if (window.currentSpeedBingoRoom === roomId) {
        // Update local variables with merged data
        registeredPlayers = finalPlayers;
        takenCards = finalBookedCards;
        currentRoundNumber = state.roundNumber;
        
        // Sync with shared state
        syncWithSharedState(mergedState);
        
        // Mark newly taken cards
        finalBookedCards.forEach(cardNum => {
            if (!selectedCards.includes(cardNum)) {
                const cardElement = document.querySelector(`.speed-bingo-card-item-ptop[data-card-number="${cardNum}"]`);
                if (cardElement && !cardElement.classList.contains('taken')) {
                    cardElement.classList.add('taken');
                    cardElement.style.pointerEvents = 'none';
                    console.log(`ðŸ”’ Card ${cardNum} marked as taken (server sync)`);
                }
            }
        });
    }
    
    console.log(`âœ… [SERVER SYNC] Room ${roomId} state updated with smart merge`);
}

// Handle round reset from server
function handleRoundResetFromServer(roomId, state) {
    console.log(`ðŸ”„ Round reset for room ${roomId}:`, state);
    
    // Update shared state
    updateSharedRoomState(roomId, {
        timer: state.timer,
        timerStartTime: state.timerStartTime,
        timerEndTime: state.timerEndTime,
        players: state.players,
        bookedCards: state.bookedCards,
        status: state.status,
        prizePool: state.prizePool,
        roundNumber: state.roundNumber
    });
    
    // If user is in this room, reset their view
    if (window.currentSpeedBingoRoom === roomId) {
        console.log('ðŸ”„ User is in reset room, updating view');
        
        // Update round number
        currentRoundNumber = state.roundNumber;
        const roundNumberElement = document.getElementById('cardRoundNumber');
        if (roundNumberElement) {
            roundNumberElement.textContent = `Round ${currentRoundNumber}`;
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
        
        // Update status
        const cardGameStatus = document.getElementById('cardGameStatus');
        if (cardGameStatus) {
            cardGameStatus.textContent = `Round ${currentRoundNumber} - Select Your Cards!`;
            cardGameStatus.style.color = '#FFD700';
        }
    }
    
    // Update room list display
    updateRoomListData();
}

// Handle booking confirmation
function handleBookingConfirmed(data) {
    console.log('âœ… [SERVER BOOKING] Booking confirmed by server:', data);
    
    // Update local state with server confirmation
    if (data.state) {
        // Sync the room state from server
        syncRoomStateFromServer(data.roomId, data.state);
        // select.js handles account-specific booking state and server balance.
        if (window.location.pathname.includes('/select/')) return;
        
        // If we're on the select page for this room, update the UI
        if (window.location.pathname.includes('/select/') && currentRoomId === data.roomId) {
            console.log('ðŸ“± [SELECT PAGE] Updating UI after server booking confirmation');
            
            // CRITICAL: Deduct wallet balance for the booking
            const stake = getRoomStake(data.roomId);
            const totalCost = stake * data.cardNumbers.length;
            const walletBalanceElement = document.getElementById('walletBalance');
            if (walletBalanceElement) {
                const currentBalance = parseInt(walletBalanceElement.textContent.replace(/,/g, '')) || 0;
                const newBalance = currentBalance - totalCost;
                walletBalanceElement.textContent = newBalance.toLocaleString();
                localStorage.setItem('speedBingoWalletBalance', newBalance.toString());
                console.log(`ðŸ’° [SERVER BOOKING] Wallet deducted: ${currentBalance} - ${totalCost} = ${newBalance} ETB`);
            }
            
            // Update local variables from server state
            takenCards = data.state.bookedCards || [];
            registeredPlayers = data.state.players || 0;
            prizePool = data.state.prizePool || 0;
            hasBookedCard = true;
            
            // Save user state with round number
            const userState = {
                roomId: data.roomId,
                selectedCards: data.cardNumbers,
                hasBookedCard: true,
                walletBalance: parseInt(walletBalanceElement?.textContent.replace(/,/g, '')) || 0,
                roundNumber: data.state.roundNumber,
                timestamp: Date.now()
            };
            localStorage.setItem(`userBingoState_${data.roomId}`, JSON.stringify(userState));
            console.log('ðŸ’¾ [SERVER BOOKING] User state saved:', userState);
            
            // Update displays
            document.getElementById('roomPlayers').textContent = registeredPlayers;
            document.getElementById('cardsAvailable').textContent = 600 - takenCards.length;
            document.getElementById('prizePool').textContent = `${prizePool.toLocaleString()} ETB`;
            
            // Update game status
            if (typeof updateGameStatus === 'function') {
                updateGameStatus();
            }
            
            // Regenerate cards to show booked state
            if (typeof generateBingoCards === 'function') {
                generateBingoCards();
            }
            
            // Update confirm button
            if (typeof updateConfirmButton === 'function') {
                updateConfirmButton();
            }
            
            // Show success notification
            if (typeof showNotification === 'function') {
                showNotification(`Card${data.cardNumbers.length > 1 ? 's' : ''} ${data.cardNumbers.join(', ')} booked successfully! Cost: ${totalCost} ETB`, 'success');
            }
            
            console.log('âœ… [SELECT PAGE] UI updated with server data');
        }
    }
    
    console.log('âœ… [SERVER BOOKING] Booking process complete');
}

// Handle server errors
function handleServerError(data) {
    if (!data || typeof data !== 'object') {
        data = { message: String(data || 'Unknown server error.') };
    }
    console.error('[SHARED GAME] Booking response error:', {
        code: data.code,
        errorCode: data.errorCode,
        message: data.message,
        reason: data.reason,
        detail: data.detail,
        details: data.details,
        stack: data.stack
    });
    if (data && data.code === 'AUTH_REQUIRED') {
        if (typeof window.requireValidGameSession === 'function') {
            window.requireValidGameSession();
        } else {
            window.location.replace('/auth.html?mode=login');
        }
        return;
    }
    
    if (data.code === 'CARDS_TAKEN') {
        const cards = Array.isArray(data.cards) ? data.cards : [];
        alert(cards.length
            ? `Cards ${cards.join(', ')} are already booked by another player. Please select different cards.`
            : data.message || 'One or more selected cards are already booked. Please select different cards.');
        
        // Refresh the display
        if (window.currentSpeedBingoRoom) {
            const sharedState = getSharedRoomState(window.currentSpeedBingoRoom);
            if (sharedState) {
                syncWithSharedState(sharedState);
            }
        }
    } else if (data.code === 'MAX_CARDS_EXCEEDED') {
        alert('Maximum 1 card per player allowed!');
    } else if (data.code === 'INSUFFICIENT_BALANCE'
        || data.errorCode === 'INSUFFICIENT_BALANCE'
        || /insufficient balance/i.test(data.message || '')) {
        window.showInsufficientBalancePopup(data.message);
    } else {
        alert(`Error: ${data.message || 'The booking failed. Please try again.'}`);
    }
}

// Send card booking to server
function bookCardOnServer(roomId, cardNumbers) {
    if (!socket || !isConnected) {
        console.warn('âš ï¸ Not connected to server, using localStorage fallback');
        return false;
    }
    
    console.log(`ðŸ“¤ Sending booking to server: Room ${roomId}, Cards ${cardNumbers}`);
    
    // Generate a simple player ID (in production, use proper authentication)
    const playerId = localStorage.getItem('playerId') || `player_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    localStorage.setItem('playerId', playerId);
    
    socket.emit('book_card', {
        roomId: roomId,
        cardNumbers: cardNumbers,
        playerId: playerId,
        playerName: `Player ${playerId.substr(-4)}`
    });
    
    return true;
}

// Override the original confirmCardBooking function
const originalConfirmCardBooking = window.confirmCardBooking
    || (typeof confirmCardBooking === 'function' ? confirmCardBooking : null);

window.confirmCardBooking = function() {
    console.log('ðŸ”¥ [BOOKING] CONFIRM CARD BOOKING CALLED (Socket.IO version)');
    
    if (selectedCards.length === 0) {
        alert('Please select at least one card!');
        return;
    }
    
    // If connected to server, use server-based booking
    if (isConnected && socket) {
        const success = bookCardOnServer(window.currentSpeedBingoRoom, selectedCards);
        
        if (success) {
            // Optimistically update UI while waiting for server confirmation
            const stake = getRoomStake(window.currentSpeedBingoRoom);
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
            
            console.log(`ðŸ’° [BOOKING] Wallet Update: ${currentBalance} ETB - ${totalCost} ETB = ${newBalance} ETB`);
            
            const confirmBtn = document.getElementById('cardConfirmBtn');
            if (confirmBtn) {
                confirmBtn.disabled = true;
                confirmBtn.style.background = '#28a745';
                confirmBtn.style.color = '#fff';
                confirmBtn.textContent = `âœ“ ${selectedCards.length} CARD${selectedCards.length > 1 ? 'S' : ''} BOOKED`;
                confirmBtn.style.cursor = 'not-allowed';
            }
            
            hasBookedCard = true;
            
            // Lock the selected cards with blue color
            selectedCards.forEach(cardNum => {
                const cardElement = document.querySelector(`.speed-bingo-card-item-ptop[data-card-number="${cardNum}"]`);
                if (cardElement) {
                    cardElement.classList.remove('selected');
                    cardElement.classList.add('booked');
                    console.log(`ðŸ”’ [BOOKING] Card ${cardNum} locked with blue color`);
                }
            });
            
            disableManualPlayButton();
            
            showBookingNotification(totalCost, newBalance);
            
            console.log(`âœ… [BOOKING] Cards ${selectedCards.join(', ')} booking sent to server`);
            return;
        }
    }
    
    // Fallback to localStorage-based booking
    console.log('âš ï¸ Using localStorage fallback for booking');
    if (typeof originalConfirmCardBooking === 'function') {
        originalConfirmCardBooking();
    }
};

// Initialize socket connection when page loads
function initializeSocketWhenReady() {
    if (socket || typeof io !== 'function') return;
    setTimeout(initializeSocket, 100);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeSocketWhenReady, { once: true });
} else {
    initializeSocketWhenReady();
}

window.addEventListener('pageLoaded', event => {
    if (event.detail && ['speed-bingo', 'speed-bingo-select'].includes(event.detail.page)) {
        initializeSocketWhenReady();
    }
});

// Disable card booking when disconnected
const originalSelectBingoCard = window.selectBingoCard
    || (typeof selectBingoCard === 'function' ? selectBingoCard : null);

window.selectBingoCard = function(cardNumber, cardElement) {
    // Check if card booking is disabled due to disconnection
    if (!isConnected && socket) {
        // Show warning but still allow selection (will use localStorage fallback)
        console.warn('âš ï¸ Not connected to server, selections will use localStorage');
    }
    
    // Call original function
    if (typeof originalSelectBingoCard === 'function') {
        originalSelectBingoCard(cardNumber, cardElement);
    } else {
        console.warn('selectBingoCard is not available on this page');
    }
};

console.log('âœ… Socket.IO client module loaded');

function syncServerStateToLocal(rooms) {
    const shared = {};
    for (const [roomId, state] of Object.entries(rooms || {})) {
        shared[`room${roomId}`] = { ...state, lastUpdate: Date.now() };
    }
    localStorage.setItem('sharedSpeedBingoRooms', JSON.stringify(shared));
    if (typeof updateRoomListData === 'function') updateRoomListData();
}

function updateTimersFromServer(rooms) {
    const shared = JSON.parse(localStorage.getItem('sharedSpeedBingoRooms') || '{}');
    for (const [roomId, state] of Object.entries(rooms || {})) {
        shared[`room${roomId}`] = { ...(shared[`room${roomId}`] || {}), ...state, lastUpdate: Date.now() };
    }
    localStorage.setItem('sharedSpeedBingoRooms', JSON.stringify(shared));
    if (typeof updateRoomListData === 'function') updateRoomListData();
}

function syncRoomStateFromServer(roomId, state) {
    if (!state) return;
    const shared = JSON.parse(localStorage.getItem('sharedSpeedBingoRooms') || '{}');
    shared[`room${roomId}`] = { ...(shared[`room${roomId}`] || {}), ...state, lastUpdate: Date.now() };
    localStorage.setItem('sharedSpeedBingoRooms', JSON.stringify(shared));
    if (typeof updateRoomListData === 'function') updateRoomListData();
}
