// SELECT PAGE SOCKET SYNCHRONIZATION - AGGRESSIVE FIX
// This ensures ALL devices see the SAME data in real-time

console.log('🚀 [SELECT SYNC] Loading aggressive socket sync...');

// Wait for socket to be ready
function waitForSocket(callback) {
    let attempts = 0;
    const maxAttempts = 20;
    
    const checkSocket = setInterval(() => {
        attempts++;
        
        if (window.bingoSocket && window.bingoSocket.connected) {
            clearInterval(checkSocket);
            console.log('✅ [SELECT SYNC] Socket ready!');
            callback(window.bingoSocket);
        } else if (attempts >= maxAttempts) {
            clearInterval(checkSocket);
            console.error('❌ [SELECT SYNC] Socket not available after 10 seconds');
        }
    }, 500);
}

// Initialize sync when page loads
document.addEventListener('DOMContentLoaded', function() {
    console.log('📡 [SELECT SYNC] Initializing select page sync...');
    
    // Wait for socket to be ready
    waitForSocket((socket) => {
        console.log('🔌 [SELECT SYNC] Socket connected, setting up listeners...');
        
        // Get current room ID from URL
        const urlParams = window.getSPARouteSearchParams
            ? window.getSPARouteSearchParams()
            : new URLSearchParams(window.location.search);
        const roomId = parseInt(urlParams.get('room'));
        
        if (!roomId) {
            console.error('❌ [SELECT SYNC] No room ID in URL');
            return;
        }
        
        console.log(`📍 [SELECT SYNC] Current room: ${roomId}`);
        
        // REQUEST INITIAL STATE FROM SERVER
        console.log('📤 [SELECT SYNC] Requesting initial room state...');
        socket.emit('get_room_state', { 
            roomId: roomId,
            gameType: 'bingo'
        });
        
        // LISTEN FOR TIMER UPDATES (Every 1 second)
        socket.on('timer_update', (data) => {
            if (!data.rooms || !data.rooms[roomId]) return;
            
            const room = data.rooms[roomId];
            console.log(`⏱️ [SELECT SYNC] Timer update: ${room.timer}s, Status: ${room.status}, Players: ${room.players}, Prize: ${room.prizePool} ETB, Round: ${room.roundNumber}`);
            
            // Update timer
            const timerEl = document.getElementById('cardCountdown');
            if (timerEl) {
                const min = Math.floor(room.timer / 60);
                const sec = room.timer % 60;
                timerEl.textContent = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
                
                if (room.timer <= 10) timerEl.style.color = '#ff4444';
                else if (room.timer <= 30) timerEl.style.color = '#FFA500';
                else timerEl.style.color = '#FFD700';
            }
            
            // Update status
            const statusEl = document.getElementById('roomStatus');
            if (statusEl) {
                statusEl.textContent = room.status;
                if (room.status === 'LIVE') statusEl.style.color = '#00ff88';
                else if (room.status === 'PLAYING') statusEl.style.color = '#FFA500';
                else if (room.status === 'WAITING') statusEl.style.color = '#ff6666';
            }
            
            // Update players
            const playersEl = document.getElementById('roomPlayers');
            if (playersEl) {
                playersEl.textContent = room.players;
            }
            
            // Update prize pool
            const prizeEl = document.getElementById('prizePool');
            if (prizeEl) {
                prizeEl.textContent = `${room.prizePool.toLocaleString()} ETB`;
            }
            
            // Update round number
            const roundEl = document.getElementById('roundInfo');
            if (roundEl) {
                roundEl.textContent = `Round ${room.roundNumber}`;
            }
            
            // Update booked cards - SERVER IS AUTHORITATIVE
            if (room.bookedCards && Array.isArray(room.bookedCards)) {
                const currentTaken = window.takenCards || [];
                const newTaken = room.bookedCards;
                
                // Check if booked cards changed
                if (JSON.stringify(currentTaken.sort()) !== JSON.stringify(newTaken.sort())) {
                    console.log(`🎴 [SELECT SYNC] Booked cards changed: ${currentTaken.length} → ${newTaken.length}`);
                    window.takenCards = newTaken;
                    
                    // Regenerate all cards
                    if (typeof window.generateBingoCards === 'function') {
                        window.generateBingoCards();
                        console.log('✅ [SELECT SYNC] Cards regenerated from server state');
                    }
                }
            }
            
            // Update cards available
            const availableEl = document.getElementById('cardsAvailable');
            if (availableEl) {
                availableEl.textContent = 600 - (room.bookedCards?.length || 0);
            }
        });
        
// LISTEN FOR BOOKING CONFIRMATIONS
        socket.on('booking_confirmed', (data) => {
            if (data.roomId !== roomId) return;
            
            console.log(`✅ [SELECT SYNC] Booking confirmed: Cards ${data.cardNumbers}, Player: ${data.playerName}`);
            
            // Update state from server - SERVER IS AUTHORITATIVE
            if (data.state) {
                window.takenCards = data.state.bookedCards || [];
                window.registeredPlayers = data.state.players || 0;
                window.prizePool = data.state.prizePool || 0;
                
                console.log(`📊 [SELECT SYNC] State updated from server: ${window.takenCards.length} cards, ${window.registeredPlayers} players, ${window.prizePool} ETB, Round ${data.state.roundNumber}`);
                
                // Update displays
                const playersEl = document.getElementById('roomPlayers');
                if (playersEl) playersEl.textContent = window.registeredPlayers;
                
                const prizeEl = document.getElementById('prizePool');
                if (prizeEl) prizeEl.textContent = `${window.prizePool.toLocaleString()} ETB`;
                
                const statusEl = document.getElementById('roomStatus');
                if (statusEl) {
                    statusEl.textContent = data.state.status || 'LIVE';
                    statusEl.style.color = '#FFA500';
                }
                
                const roundEl = document.getElementById('roundInfo');
                if (roundEl) roundEl.textContent = `Round ${data.state.roundNumber}`;
                
                // CRITICAL: Regenerate all cards to show booked state
                if (typeof window.generateBingoCards === 'function') {
                    window.generateBingoCards();
                    console.log('✅ [SELECT SYNC] Cards regenerated after booking');
                }
                
                // Update cards available
                const availableEl = document.getElementById('cardsAvailable');
                if (availableEl) {
                    availableEl.textContent = 600 - window.takenCards.length;
                }
            }
        });
        
        // LISTEN FOR ROOM STATE UPDATES
        socket.on('room_state_update', (data) => {
            if (data.roomId !== roomId) return;
            
            console.log(`📡 [SELECT SYNC] Room state update received from server:`, data);
            
            // Update all state from server - SERVER IS AUTHORITATIVE
            if (data.bookedCards) window.takenCards = data.bookedCards;
            if (data.players !== undefined) window.registeredPlayers = data.players;
            if (data.prizePool !== undefined) window.prizePool = data.prizePool;
            if (data.roundNumber !== undefined) window.currentRoundNumber = data.roundNumber;
            
            // Update displays
            const playersEl = document.getElementById('roomPlayers');
            if (playersEl) playersEl.textContent = window.registeredPlayers;
            
            const prizeEl = document.getElementById('prizePool');
            if (prizeEl) prizeEl.textContent = `${window.prizePool.toLocaleString()} ETB`;
            
            const statusEl = document.getElementById('roomStatus');
            if (statusEl && data.status) {
                statusEl.textContent = data.status;
                if (data.status === 'LIVE') statusEl.style.color = '#00ff88';
                else if (data.status === 'PLAYING') statusEl.style.color = '#FFA500';
                else if (data.status === 'WAITING') statusEl.style.color = '#ff6666';
            }
            
            const roundEl = document.getElementById('roundInfo');
            if (roundEl) roundEl.textContent = `Round ${window.currentRoundNumber}`;
            
            const availableEl = document.getElementById('cardsAvailable');
            if (availableEl) availableEl.textContent = 600 - window.takenCards.length;
            
            // CRITICAL: Regenerate cards
            if (typeof window.generateBingoCards === 'function') {
                window.generateBingoCards();
                console.log('✅ [SELECT SYNC] Cards regenerated from server room state');
            }
        });
        
        // LISTEN FOR GAME STATE UPDATES
        socket.on('game_state_update', (data) => {
            if (data.roomId !== roomId) return;
            
            console.log(`🎮 [SELECT SYNC] Game state update from server:`, data);
            
            if (data.state) {
                if (data.state.bookedCards) window.takenCards = data.state.bookedCards;
                if (data.state.players !== undefined) window.registeredPlayers = data.state.players;
                if (data.state.prizePool !== undefined) window.prizePool = data.state.prizePool;
                
                // Update displays
                const playersEl = document.getElementById('roomPlayers');
                if (playersEl) playersEl.textContent = window.registeredPlayers;
                
                const prizeEl = document.getElementById('prizePool');
                if (prizeEl) prizeEl.textContent = `${window.prizePool.toLocaleString()} ETB`;
                
                const statusEl = document.getElementById('roomStatus');
                if (statusEl && data.state.status) {
                    statusEl.textContent = data.state.status;
                    if (data.state.status === 'LIVE') statusEl.style.color = '#00ff88';
                    else if (data.state.status === 'PLAYING') statusEl.style.color = '#FFA500';
                    else if (data.state.status === 'WAITING') statusEl.style.color = '#ff6666';
                }
                
                const roundEl = document.getElementById('roundInfo');
                if (roundEl && data.state.roundNumber) {
                    roundEl.textContent = `Round ${data.state.roundNumber}`;
                    window.currentRoundNumber = data.state.roundNumber;
                }
                
                // CRITICAL: Regenerate cards
                if (typeof window.generateBingoCards === 'function') {
                    window.generateBingoCards();
                    console.log('✅ [SELECT SYNC] Cards regenerated from server game state');
                }
            }
        });
        
        console.log('✅ [SELECT SYNC] All listeners registered');
    });
});

console.log('✅ [SELECT SYNC] Module loaded');

// Handle full state sync (periodic broadcast from server)
if (typeof window.bingoSocket !== 'undefined' && window.bingoSocket) {
    window.bingoSocket.on('full_state_sync', (data) => {
        console.log('📡 [SELECT SYNC] Full state sync received:', data);
        if (data.rooms) {
            const routeParams = window.getSPARouteSearchParams
                ? window.getSPARouteSearchParams()
                : new URLSearchParams(window.location.search);
            const roomId = routeParams.get('room');
            if (roomId && data.rooms[roomId]) {
                const room = data.rooms[roomId];
                console.log(`⏱️ [SELECT SYNC] Full sync: Round ${room.roundNumber}, Timer ${room.timer}s, Players ${room.players}, Cards ${room.bookedCards?.length || 0}`);
                
                // Update all displays with server data
                window.takenCards = room.bookedCards || [];
                window.registeredPlayers = room.players || 0;
                window.prizePool = room.prizePool || 0;
                window.currentRoundNumber = room.roundNumber || 1;
                
                // Update timer display with server timestamp for accuracy
                const timerEl = document.getElementById('cardCountdown');
                if (timerEl && room.timerStartTime && room.timerEndTime && data.serverTime) {
                    const now = data.serverTime;
                    const elapsed = Math.floor((now - room.timerStartTime) / 1000);
                    const calculatedTimer = Math.max(0, 300 - elapsed);
                    const min = Math.floor(calculatedTimer / 60);
                    const sec = calculatedTimer % 60;
                    timerEl.textContent = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
                }
                
                // Update status
                const statusEl = document.getElementById('roomStatus');
                if (statusEl) {
                    statusEl.textContent = room.status;
                    if (room.status === 'LIVE') statusEl.style.color = '#00ff88';
                    else if (room.status === 'PLAYING') statusEl.style.color = '#FFA500';
                    else if (room.status === 'WAITING') statusEl.style.color = '#ff6666';
                }
                
                // Update players
                const playersEl = document.getElementById('roomPlayers');
                if (playersEl) playersEl.textContent = window.registeredPlayers;
                
                // Update prize pool
                const prizeEl = document.getElementById('prizePool');
                if (prizeEl) prizeEl.textContent = `${window.prizePool.toLocaleString()} ETB`;
                
                // Update round number
                const roundEl = document.getElementById('roundInfo');
                if (roundEl) roundEl.textContent = `Round ${window.currentRoundNumber}`;
                
                // Update cards available
                const availableEl = document.getElementById('cardsAvailable');
                if (availableEl) availableEl.textContent = 600 - window.takenCards.length;
                
                // Regenerate cards
                if (typeof window.generateBingoCards === 'function') {
                    window.generateBingoCards();
                    console.log('✅ [SELECT SYNC] Cards regenerated from full state sync');
                }
            }
        }
    });
}
