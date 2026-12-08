// Socket.IO Client Integration for Bingo Game
// Handles real-time cross-device synchronization

// The shared room store lives in the play page and the room list. The select
// page loads this client without either of them and keeps its own state, so
// these two calls used to throw a ReferenceError on every single room update
// and take the rest of each handler down with it. Fall back to a store that
// simply discards the update, which is all the select page needs.
//
// Declared before the real page scripts so a later `function` declaration from
// the play page replaces these rather than the other way round.
if (typeof window.getSharedRoomState !== 'function') {
    window.getSharedRoomState = function () { return null; };
}
if (typeof window.updateSharedRoomState !== 'function') {
    window.updateSharedRoomState = function () { };
}

// Socket.IO connection
let socket = null;
let isConnected = false;
let reconnectAttempts = 0;

// CRITICAL: Auto-detect server URL for cross-device/network support
// This allows the game to work across all browsers, devices, tabs, and networks
function getSocketServerURL() {
    // Option 1: Use environment variable or config (for production)
    if (window.BINGO_SERVER_URL) {
        return window.BINGO_SERVER_URL;
    }
    
    // Option 2: Use the port this page was served from.
    // Every other game (spinwin, speed-bingo, levelbingo) uses 3000, which is
    // where the game server actually runs. This file alone asked for 9527,
    // where nothing listens, so the socket never connected: no
    // booking_confirmed ever arrived, and the player's stake was never taken
    // while the fund still credited its share of it.
    // Same-origin also keeps this correct over the LAN and on any other port.
    return window.location.origin;
}

const SOCKET_SERVER_URL = getSocketServerURL();
console.log('🌐 Socket Server URL:', SOCKET_SERVER_URL);

// Get room stake based on room ID
function getRoomStake(roomId) {
    const stakes = {
        1: 10, 2: 20, 3: 50, 4: 100,
        5: 200, 6: 500, 7: 1000, 8: 1500, 9: 2000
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
        statusIndicator.textContent = '🟢 Connected';
        statusIndicator.style.background = '#28a745';
        statusIndicator.style.color = '#fff';
        reconnectAttempts = 0;
    } else {
        statusIndicator.textContent = '🔴 Disconnected';
        statusIndicator.style.background = '#dc3545';
        statusIndicator.style.color = '#fff';
    }
}

// Initialize Socket.IO connection
function initializeSocket() {
    if (socket) return socket;
    console.log('🔌 Initializing Socket.IO connection...');
    
    try {
        socket = io(SOCKET_SERVER_URL, {
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            reconnectionAttempts: Infinity,
            transports: ['polling', 'websocket'],
            timeout: 10000
        });
        
        // CRITICAL: Expose socket globally for select page and other pages
        window.bingoSocket = socket;
        console.log('✅ Socket exposed as window.bingoSocket');
        
        // Connection established
        socket.on('connect', () => {
            console.log(`[SOCKET][bingo] connected to ${SOCKET_SERVER_URL}:`, socket.id);
            updateConnectionStatus(true);
            
            // CRITICAL: Request fresh game state from server for multiplayer sync
            // Server is single source of truth across all devices/networks
            console.log('📡 Requesting fresh game state from server for multiplayer sync...');
            socket.emit('request_game_state', { gameType: 'bingo' });
        });
        
        // Receive initial state from server
        socket.on('initial_state', (data) => {
            console.log('📥 [MULTIPLAYER SYNC] Received initial state from server - SERVER IS SOURCE OF TRUTH');
            if (data.gameTypes && data.gameTypes.bingo) {
                syncServerStateToLocal(data.gameTypes.bingo);
                return;
            }
            
            // CRITICAL FIX: Server is ALWAYS the source of truth for multiplayer
            // Always sync from server to ensure all devices see the same data
            console.log('📊 [MULTIPLAYER SYNC] Syncing from server (authoritative source)');
            
            // Log each room's state for debugging
            for (let roomId in data.rooms) {
                const room = data.rooms[roomId];
                console.log(`   Room ${roomId}: ${room.players} players, ${room.bookedCards.length} cards, ${room.prizePool} ETB, Round ${room.roundNumber}, Timer ${room.timer}s, Status: ${room.status}`);
            }
            
            syncServerStateToLocal(data.rooms);
            
            // Update room list display with server data
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
                console.log('✅ [MULTIPLAYER SYNC] Room list synced from server');
            }
        });
        
        // Receive timer updates - CRITICAL: Updates ALL room displays in real-time
        socket.on('timer_update', (data) => {
            console.log('⏱️ [REAL-TIME] Timer update received from server:', data);
            if (data.gameType && data.gameType !== 'bingo') return;
            updateTimersFromServer(data.rooms, data.serverTime);
            
            // CRITICAL: Force update room list display immediately
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
            }
        });
        
        // Receive full state sync (periodic) - forces all devices to sync
        socket.on('full_state_sync', (data) => {
            console.log('📡 [FULL SYNC] Full state sync received from server:', data);
            if (data.rooms) {
                updateTimersFromServer(data.rooms, data.serverTime);
                // Also sync all room states
                for (let roomId in data.rooms) {
                    syncRoomStateFromServer(parseInt(roomId), data.rooms[roomId]);
                }
            }
            
            // CRITICAL: Force update room list display immediately
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
            }
        });
        
        // Receive game state updates - CRITICAL: Updates when ANY player books a card
        socket.on('game_state_update', (data) => {
            console.log('📥 [REAL-TIME] Game state update from server:', data);
            if (data.gameType && data.gameType !== 'bingo') return;
            syncRoomStateFromServer(data.roomId, data.state);
            
            // CRITICAL: Force update room list display immediately
            if (typeof updateRoomListData === 'function') {
                updateRoomListData();
            }
        });
        
        // Receive room-specific state (when joining a room)
        socket.on('room_state', (data) => {
            console.log('📥 Room state received:', data);
            if (data.roomId && data.state) {
                syncRoomStateFromServer(data.roomId, data.state);
            }
        });
        
        // Receive round reset notifications
        socket.on('round_reset', (data) => {
            console.log('🔄 Round reset:', data);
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
            console.error('❌ Server error:', data);
            handleServerError(data);
        });
        
        // Connection lost
        socket.on('disconnect', (reason) => {
            console.warn(`[SOCKET][bingo] disconnected from ${SOCKET_SERVER_URL}:`, reason);
            updateConnectionStatus(false);
            
            // Fall back to localStorage
            console.log('⚠️ Falling back to localStorage mode');
        });
        
        // Reconnection attempt
        socket.on('reconnect_attempt', (attemptNumber) => {
            console.log(`🔄 Reconnection attempt ${attemptNumber}...`);
            reconnectAttempts = attemptNumber;
        });
        
        // Reconnection successful
        socket.on('reconnect', (attemptNumber) => {
            console.log(`✅ Reconnected after ${attemptNumber} attempts`);
            updateConnectionStatus(true);
            
            // Request fresh game state after reconnection for multiplayer sync
            console.log('📡 Requesting fresh game state after reconnection...');
            socket.emit('request_game_state', { gameType: 'bingo' });
        });
        
        // Reconnection failed
        socket.on('reconnect_failed', () => {
            console.error('❌ Reconnection failed after maximum attempts');
            updateConnectionStatus(false);
            console.log('⚠️ Using offline mode with default state');
        });
        
        // Connection timeout - fall back to default state
        socket.on('connect_error', (error) => {
            console.error(`[SOCKET][bingo] connect_error from ${SOCKET_SERVER_URL}:`, error.message);
            updateConnectionStatus(false);
            
            // If this is the first connection attempt and it fails, initialize with default state
            if (reconnectAttempts === 0) {
                console.log('⚠️ Server not available - initializing with default state');
                // The default state is already initialized in bingo.js
            }
        });
        
    } catch (error) {
        console.error('❌ Error initializing socket:', error);
        updateConnectionStatus(false);
        console.log('⚠️ Using offline mode with default state');
    }
}

window.waitForBingoSocket = function(timeout = 10000) {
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
    console.log('🔄 [SERVER SYNC] Received server state - SERVER IS AUTHORITATIVE');
    
    // Show refresh indicator
    showDataRefreshIndicator();
    
    // CRITICAL FIX: Server is ALWAYS the source of truth for multiplayer
    // Always sync from server to ensure all devices see the same data
    console.log('📊 [MULTIPLAYER SYNC] Syncing from server (authoritative source)');
    
    // Log each room's state for debugging
    for (let roomId in rooms) {
        const room = rooms[roomId];
        console.log(`   Room ${roomId}: ${room.players} players, ${room.bookedCards.length} cards, ${room.prizePool} ETB, Round ${room.roundNumber}, Timer ${room.timer}s, Status: ${room.status}`);
    }
    
    const sharedState = {};
    
    for (let roomId in rooms) {
        const serverRoom = rooms[roomId];
        
        // CRITICAL: Server is authoritative - always use server data
        // This ensures all devices see the same state
        sharedState[`room${roomId}`] = {
            timer: serverRoom.timer,
            timerStartTime: serverRoom.timerStartTime,
            timerEndTime: serverRoom.timerEndTime,
            players: serverRoom.players,
            playerNames: serverRoom.playerNames || [],
            bookedCards: serverRoom.bookedCards,
            status: serverRoom.status,
            prizePool: serverRoom.prizePool,
            roundNumber: serverRoom.roundNumber,
            lastUpdate: Date.now()
        };
        
        console.log(`📦 [SERVER SYNC] Room ${roomId} synced from server:`, {
            timer: serverRoom.timer,
            players: serverRoom.players,
            status: serverRoom.status,
            prizePool: serverRoom.prizePool,
            roundNumber: serverRoom.roundNumber,
            bookedCards: serverRoom.bookedCards.length,
            source: 'server'
        });
    }
    
    // Save server state to localStorage (overwrite local)
    localStorage.setItem('sharedBingoRooms', JSON.stringify(sharedState));
    console.log('💾 [SERVER SYNC] Server state saved to localStorage (authoritative)');
    
    // Update room list display with server data
    if (typeof updateRoomListData === 'function') {
        updateRoomListData();
        console.log('✅ [SERVER SYNC] Room list display updated with server data');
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
    
    indicator.textContent = '🔄 Refreshing data...';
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
function updateTimersFromServer(rooms, serverTime) {
    // Use serverTime if provided, otherwise use local time
    const now = serverTime || Date.now();
    
    for (let roomId in rooms) {
        const serverRoom = rooms[roomId];
        
        // CRITICAL FIX: Server is authoritative - always use server data
        // This ensures all devices see the same timer and state
        const finalPlayers = serverRoom.players;
        const finalBookedCards = serverRoom.bookedCards;
        const finalStatus = serverRoom.status;
        const finalPrizePool = serverRoom.prizePool;
        
        // Calculate timer locally using server's timerStartTime and serverTime
        // This compensates for network latency and keeps all devices perfectly in sync
        let calculatedTimer = serverRoom.timer;
        if (serverRoom.timerStartTime && serverRoom.timerEndTime) {
            const elapsed = Math.floor((now - serverRoom.timerStartTime) / 1000);
            calculatedTimer = Math.max(0, 300 - elapsed);
            // Also check against timerEndTime for safety
            if (now >= serverRoom.timerEndTime) {
                calculatedTimer = 0;
            }
        }
        
        console.log(`⏱️ [TIMER UPDATE] Room ${roomId}: Server timer=${serverRoom.timer}s, Calculated=${calculatedTimer}s, Players=${finalPlayers}, Cards=${finalBookedCards.length}, Prize=${finalPrizePool}, Round=${serverRoom.roundNumber}`);
        
        // Update shared state with server data + calculated timer
        updateSharedRoomState(parseInt(roomId), {
            timer: calculatedTimer,
            timerStartTime: serverRoom.timerStartTime,
            timerEndTime: serverRoom.timerEndTime,
            players: finalPlayers,
            playerNames: serverRoom.playerNames || [],
            bookedCards: finalBookedCards,
            status: finalStatus,
            prizePool: finalPrizePool,
            roundNumber: serverRoom.roundNumber
        });
        
        // Update room list timer display with calculated timer
        const timerElement = document.getElementById(`room${roomId}Timer`);
        if (timerElement) {
            const minutes = Math.floor(calculatedTimer / 60);
            const seconds = calculatedTimer % 60;
            timerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        }
        
        // Update prize pool display with server data
        const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
        if (prizePoolElement) {
            prizePoolElement.textContent = `${finalPrizePool} ETB`;
        }
        
        // Update status display with server data
        const statusElement = document.getElementById(`room${roomId}Status`);
        if (statusElement) {
            statusElement.textContent = finalStatus;
            statusElement.style.color = finalStatus === 'LIVE' ? '#00ff88' : '#ff6666';
        }
        
        // Update players count with server data
        const playersElement = document.getElementById(`room${roomId}Players`);
        if (playersElement) {
            playersElement.textContent = finalPlayers;
        }
        
        // Update card selection timer if in this room
        if (window.currentBingoRoom === parseInt(roomId)) {
            const cardTimerElement = document.getElementById('cardCountdown');
            if (cardTimerElement) {
                const minutes = Math.floor(calculatedTimer / 60);
                const seconds = calculatedTimer % 60;
                cardTimerElement.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
                
                // Update color based on time
                if (calculatedTimer <= 10) {
                    cardTimerElement.style.color = '#ff4444';
                } else if (calculatedTimer <= 30) {
                    cardTimerElement.style.color = '#FFA500';
                } else {
                    cardTimerElement.style.color = '#FFD700';
                }
            }
            
            // Update game status
            if (typeof updateGameStatus === 'function') {
                updateGameStatus();
            }
        }
    }
}

// Sync room state from server
function syncRoomStateFromServer(roomId, state) {
    console.log(`🔄 [SERVER SYNC] Received room ${roomId} state from server - SERVER IS AUTHORITATIVE`);
    
    // CRITICAL FIX: Server is authoritative - always use server data
    // This ensures all devices see the same state
    const finalPlayers = state.players;
    const finalBookedCards = state.bookedCards;
    const finalStatus = state.status;
    const finalPrizePool = state.prizePool;
    
    console.log(`✅ [SERVER SYNC] Room ${roomId}: Using server data (players: ${finalPlayers}, cards: ${finalBookedCards.length}, prize: ${finalPrizePool})`);
    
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
    
    console.log(`📦 [SERVER SYNC] Room ${roomId} synced from server:`, {
        timer: state.timer,
        players: finalPlayers,
        status: finalStatus,
        prizePool: finalPrizePool,
        roundNumber: state.roundNumber,
        bookedCards: finalBookedCards.length,
        source: 'server'
    });
    
    // Update shared state with server data
    updateSharedRoomState(roomId, mergedState);
    
    // Update room list display with server data
    const statusElement = document.getElementById(`room${roomId}Status`);
    if (statusElement) {
        statusElement.textContent = finalStatus;
        statusElement.style.color = finalStatus === 'LIVE' ? '#00ff88' : '#ff6666';
    }
    
    const prizePoolElement = document.getElementById(`room${roomId}PrizePool`);
    if (prizePoolElement) {
        prizePoolElement.textContent = `${finalPrizePool} ETB`;
    }
    
    // If user is in this room, update their view with server data
    if (window.currentBingoRoom === roomId) {
        // Update local variables with server data
        registeredPlayers = finalPlayers;
        takenCards = finalBookedCards;
        currentRoundNumber = state.roundNumber;
        
        // Sync with shared state
        syncWithSharedState(mergedState);
        
        // Mark newly taken cards
        finalBookedCards.forEach(cardNum => {
            if (!selectedCards.includes(cardNum)) {
                const cardElement = document.querySelector(`.bingo-card-item-ptop[data-card-number="${cardNum}"]`);
                if (cardElement && !cardElement.classList.contains('taken')) {
                    cardElement.classList.add('taken');
                    cardElement.style.pointerEvents = 'none';
                    console.log(`🔒 Card ${cardNum} marked as taken (server sync)`);
                }
            }
        });
        
        // Update game status
        if (typeof updateGameStatus === 'function') {
            updateGameStatus();
        }
    }
    
    console.log(`✅ [SERVER SYNC] Room ${roomId} state updated from server (authoritative)`);
}

// Handle round reset from server
function handleRoundResetFromServer(roomId, state) {
    console.log(`🔄 Round reset for room ${roomId}:`, state);
    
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
    if (window.currentBingoRoom === roomId) {
        console.log('🔄 User is in reset room, updating view');
        
        // CRITICAL: Clear ALL bookings for new round (even if user had booked)
        selectedCards = [];
        takenCards = [];
        registeredPlayers = state.players || 0;
        prizePool = state.prizePool || 0;
        hasBookedCard = false;
        
        // Update round number
        currentRoundNumber = state.roundNumber;
        const roundNumberElement = document.getElementById('cardRoundNumber');
        if (roundNumberElement) {
            roundNumberElement.textContent = `Round ${currentRoundNumber}`;
        }
        
        // Update round info on select page
        const roundInfoElement = document.getElementById('roundInfo');
        if (roundInfoElement) {
            roundInfoElement.textContent = `Round ${currentRoundNumber}`;
        }
        
        // Update players and prize pool displays
        const roomPlayersElement = document.getElementById('roomPlayers');
        if (roomPlayersElement) {
            roomPlayersElement.textContent = registeredPlayers;
        }
        const prizePoolElement = document.getElementById('prizePool');
        if (prizePoolElement) {
            prizePoolElement.textContent = `${prizePool} ETB`;
        }
        
        // Regenerate cards for new round
        if (typeof generateBingoCards === 'function') {
            generateBingoCards();
        }
        if (typeof updateCardSelectionSidebar === 'function') {
            updateCardSelectionSidebar(roomId);
        }
        if (typeof updateConfirmButton === 'function') {
            updateConfirmButton();
        }
        if (typeof updateCardsAvailable === 'function') {
            updateCardsAvailable();
        }
        
        // Update status: WAITING if 0 booked, LIVE if at least 1 booked
        const cardGameStatus = document.getElementById('cardGameStatus');
        if (cardGameStatus) {
            if (registeredPlayers > 0) {
                cardGameStatus.textContent = `Round ${currentRoundNumber} - ${registeredPlayers} Player${registeredPlayers > 1 ? 's' : ''} Active`;
                cardGameStatus.style.color = '#00ff88';
            } else {
                cardGameStatus.textContent = `Round ${currentRoundNumber} - Select Your Cards!`;
                cardGameStatus.style.color = '#FFD700';
            }
        }
        
        // Update game status function if available
        if (typeof updateGameStatus === 'function') {
            updateGameStatus();
        }
        
        showNotification('New round started! Select your cards.', 'info');
    }
    
    // Update room list display. The select page has no room list, and the other
    // call sites in this file already guard against that; this one threw a
    // ReferenceError on every booking it was handed.
    if (typeof updateRoomListData === 'function') {
        updateRoomListData();
    }
}

// Handle booking confirmation
function handleBookingConfirmed(data) {
    console.log('✅ [SERVER BOOKING] Booking confirmed by server:', data);
    
    // Update local state with server confirmation
    if (data.state) {
        // Sync the room state from server
        syncRoomStateFromServer(data.roomId, data.state);
        
        // The select page is NOT handled here. It runs its own
        // `booking_confirmed` handler in select.js, which is the only one that
        // actually charges the player: it calls walletSync.deduct, so the stake
        // is taken in the database and the ledger, it matches the confirmation
        // against the account id the server echoed back, and it ignores the
        // second copy of the event.
        //
        // The block that used to sit here "deducted" by rewriting a DOM text
        // node and a localStorage key, without ever touching the database, and
        // it ran for every confirmation in the room. So a player's own booking
        // was charged twice in total - once for real by select.js and once on
        // screen by this - while another player's booking and every bot booking
        // silently reduced the displayed balance as well, overwriting the
        // database-backed figure with an invented one.
        if (!window.location.pathname.includes('/select/')) {
            console.log('📋 [ROOM LIST] Booking confirmation reflected in room state');
        }
    }
    
    console.log('✅ [SERVER BOOKING] Booking process complete');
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
        if (window.currentBingoRoom) {
            const sharedState = getSharedRoomState(window.currentBingoRoom);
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
        console.warn('⚠️ Not connected to server, using localStorage fallback');
        return false;
    }
    
    console.log(`📤 Sending booking to server: Room ${roomId}, Cards ${cardNumbers}`);
    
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
// This file is also loaded by the select page, which does not include bingo.js
// (the play page script that defines confirmCardBooking). Reading the bare name
// there threw a ReferenceError at the top level, which aborted the rest of this
// file - including the DOMContentLoaded handler at the bottom that opens the
// socket. That is why the socket never connected on the select page and the
// player's stake was never charged. `typeof` is safe on an undeclared name.
const originalConfirmCardBooking = window.confirmCardBooking
    || (typeof confirmCardBooking === 'function' ? confirmCardBooking : null);

window.confirmCardBooking = function() {
    console.log('🔥 [BOOKING] CONFIRM CARD BOOKING CALLED (Socket.IO version)');
    
    if (selectedCards.length === 0) {
        alert('Please select at least one card!');
        return;
    }
    
    // If connected to server, use server-based booking
    if (isConnected && socket) {
        const success = bookCardOnServer(window.currentBingoRoom, selectedCards);
        
        if (success) {
            // Optimistically update UI while waiting for server confirmation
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
                window.showInsufficientBalancePopup(
                    `You need ${totalCost.toLocaleString()} ETB, but your available balance is ${currentBalance.toLocaleString()} ETB.`
                );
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
            });
            
            // Enable PLAY button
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
            
            showBookingNotification(totalCost, newBalance);
            
            console.log(`✅ [BOOKING] Cards ${selectedCards.join(', ')} booking sent to server`);
            return;
        }
    }
    
    // Fallback to localStorage-based booking
    console.log('⚠️ Using localStorage fallback for booking');
    if (typeof originalConfirmCardBooking === 'function') {
        originalConfirmCardBooking();
    }
};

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
    if (event.detail && ['bingo', 'bingo-select'].includes(event.detail.page)) {
        initializeSocketWhenReady();
    }
});

// Disable card booking when disconnected
// Same hazard as confirmCardBooking above: the select page does not load
// bingo.js, so the bare name threw and took the rest of this file with it.
const originalSelectBingoCard = window.selectBingoCard
    || (typeof selectBingoCard === 'function' ? selectBingoCard : null);

window.selectBingoCard = function(cardNumber, cardElement) {
    // Check if card booking is disabled due to disconnection
    if (!isConnected && socket) {
        // Show warning but still allow selection (will use localStorage fallback)
        console.warn('⚠️ Not connected to server, selections will use localStorage');
    }
    
    // Call original function. There is nothing to fall back to when this page
    // never loaded the script that defines it, so warn rather than throw.
    if (typeof originalSelectBingoCard === 'function') {
        originalSelectBingoCard(cardNumber, cardElement);
    } else {
        console.warn('⚠️ selectBingoCard is not available on this page');
    }
};

console.log('✅ Socket.IO client module loaded');

function syncServerStateToLocal(rooms) {
    const shared = {};
    for (const [roomId, state] of Object.entries(rooms || {})) {
        shared[`room${roomId}`] = { ...state, lastUpdate: Date.now() };
    }
    localStorage.setItem('sharedBingoRooms', JSON.stringify(shared));
    if (typeof updateRoomListData === 'function') updateRoomListData();
}

function updateTimersFromServer(rooms, serverTime) {
    const shared = JSON.parse(localStorage.getItem('sharedBingoRooms') || '{}');
    for (const [roomId, state] of Object.entries(rooms || {})) {
        shared[`room${roomId}`] = { ...(shared[`room${roomId}`] || {}), ...state, serverTime: serverTime || state.serverTime, lastUpdate: Date.now() };
    }
    localStorage.setItem('sharedBingoRooms', JSON.stringify(shared));
    if (typeof updateRoomListData === 'function') updateRoomListData();
}

function syncRoomStateFromServer(roomId, state) {
    if (!state) return;
    const shared = JSON.parse(localStorage.getItem('sharedBingoRooms') || '{}');
    shared[`room${roomId}`] = { ...(shared[`room${roomId}`] || {}), ...state, lastUpdate: Date.now() };
    localStorage.setItem('sharedBingoRooms', JSON.stringify(shared));
    if (typeof updateRoomListData === 'function') updateRoomListData();
}
