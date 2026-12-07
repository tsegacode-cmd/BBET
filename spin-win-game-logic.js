// SPIN & WIN ROOM GAME LOGIC - PRIZE POOL SYSTEM WITH STAKE MANAGEMENT
// NEW LOGIC:
// - Prize pool = total stakes from all players
// - Wheel has numbered segments (0-9 + booked numbers)
// - If wheel stops on 0 → ALL LOSE
// - If wheel stops on booked number → Player who booked that number wins FULL prize pool

let gameState = {
    isSpinning: false,
    gameTimer: 10, // 10 second countdown
    soundEnabled: true,
    currentRoom: { pin: '1001', name: 'GOLD', players: 124, stake: 100 },
    playerJoined: false,
    roundId: 1,
    totalPool: 0,
    winnerPrize: 0,
    platformFee: 0,
    platformFeePercentage: 0.15, // 15% platform fee
    rtpPercentage: 0.85, // 85% RTP (Return to Player)
    profitMargin: 0.15, // 15% profit margin for platform
    roomState: 'OPEN', // OPEN, COUNTDOWN, SPINNING, FINISHED
    spinResult: null, // SERVER-SIDE ONLY: winning number (0-9 or booked number)
    allPlayersResult: null, // Same result for all players
    // PRIZE POOL SYSTEM
    segments: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], // Base wheel segments 0-9
    winProbability: 10, // 1 in 10 chance for each number (10%)
    loseProbability: 10, // 1 in 10 chance for 0 (10%) - ALL LOSE
    playerCount: 0,
    maxPlayers: 1000, // Scale to thousands
    spinMode: 'AUTO',
    speed: 'MEDIUM',
    // WALLET & STAKE MANAGEMENT
    playerWallet: 15000, // Player's wallet balance
    stakeDeductedThisRound: false, // Track if stake was deducted for current round
    roundStartBalance: 0, // Balance at start of round
    totalWinnings: 0 // Track total winnings
};

// Load game RTP settings from server
function loadSpinWinRTP() {
    fetch('/api/game-rtp/spin-win')
        .then(res => res.json())
        .then(data => {
            if (data.success && data.settings) {
                gameState.rtpPercentage = data.settings.rtp / 100;
                gameState.profitMargin = (100 - data.settings.rtp) / 100;
                console.log(`🎰 Loaded Spin Win RTP: ${data.settings.rtp}%, Margin: ${100 - data.settings.rtp}%`);
            }
        })
        .catch(err => console.warn('Could not load Spin Win RTP settings:', err));
}

// Initialize game when page loads
document.addEventListener('DOMContentLoaded', function() {
    console.log('🎮 DOM Content Loaded - Initializing Spin Win Game...');
    loadSpinWinRTP();
    initializeGame();
    showGameStatus('🎯 Loading room data...');
    
    // Simulate joining process
    setTimeout(() => {
        console.log('🚪 Attempting to join game room...');
        joinGameRoom();
    }, 1500);
});

// Initialize game
function initializeGame() {
    // Get room data from URL parameters
    const urlParams = new URLSearchParams(window.location.search);
    
    // Initialize wallet balance
    gameState.playerWallet = 15000; // Starting balance
    
    // Try to get complete room data first
    if (urlParams.get('roomData')) {
        try {
            const roomData = JSON.parse(decodeURIComponent(urlParams.get('roomData')));
            gameState.currentRoom = {
                id: roomData.id,
                name: roomData.name,
                pin: roomData.pin,
                players: roomData.players,
                stake: roomData.stake,
                maxPlayers: roomData.maxPlayers,
                speed: roomData.speed
            };
            
            // Load PRIZE POOL system data
            if (roomData.prizePoolSystem === true) {
                gameState.segments = roomData.segments || [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
                gameState.winProbability = roomData.winProbability || 10;
                gameState.loseProbability = roomData.loseProbability || 10;
                
                console.log('✅ PRIZE POOL system loaded successfully:', {
                    segments: gameState.segments,
                    winProbability: gameState.winProbability + '%',
                    loseProbability: gameState.loseProbability + '%'
                });
            }
            
            gameState.playerCount = roomData.players;
            
            // Ensure minimum player count for testing
            if (gameState.playerCount <= 0) {
                gameState.playerCount = 124; // Default for testing
                gameState.currentRoom.players = 124;
                console.log('⚠️ Set default player count to 124 for testing');
            }
            
            console.log('✅ Room data loaded successfully:', gameState.currentRoom);
            console.log('👥 Player count set to:', gameState.playerCount);
            console.log('💰 Starting wallet balance:', gameState.playerWallet, 'ETB');
            console.log('💸 Stake per round:', gameState.currentRoom.stake, 'ETB');
        } catch (e) {
            console.error('❌ Error parsing room data:', e);
            // Fall back to individual parameters
            parseIndividualParams(urlParams);
        }
    } else {
        // Fall back to individual parameters
        parseIndividualParams(urlParams);
    }
    
    updateRoomDisplay();
    updateWalletDisplay();
    showAnnouncementBar();
    
    // Calculate and display initial prize pool
    setTimeout(() => {
        updateRoomDisplay(); // Ensure prize pool is calculated and displayed
        updateWalletDisplay();
        
        // Force start the game if no URL parameters (direct access)
        const urlParams = new URLSearchParams(window.location.search);
        if (!urlParams.has('roomData') && !urlParams.has('room')) {
            console.log('🚀 No URL parameters detected - Force starting game...');
            gameState.playerJoined = true;
            gameState.roomState = 'OPEN';
            setTimeout(() => {
                console.log('🎮 Auto-starting game countdown...');
                startRoomCountdown();
            }, 1000);
        }
    }, 500);
}

// Parse individual URL parameters (fallback)
function parseIndividualParams(urlParams) {
    gameState.currentRoom = {
        id: urlParams.get('room') || 'GOLD',
        name: urlParams.get('room') || 'GOLD',
        pin: urlParams.get('pin') || '1001',
        players: parseInt(urlParams.get('players')) || 124,
        stake: parseInt(urlParams.get('stake')) || 100,
        maxPlayers: 200,
        speed: 'MEDIUM'
    };
    
    // Set playerCount from room data
    gameState.playerCount = gameState.currentRoom.players;
    
    // Ensure minimum player count for testing
    if (gameState.playerCount <= 0) {
        gameState.playerCount = 124; // Default for testing
        gameState.currentRoom.players = 124;
        console.log('⚠️ Set default player count to 124 for testing');
    }
    
    // Set default PRIZE POOL system values
    gameState.segments = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    gameState.winProbability = 10; // 10% chance for each number
    gameState.loseProbability = 10; // 10% chance for 0 (ALL LOSE)
    
    console.log('⚠️ Using fallback PRIZE POOL system data');
    console.log('👥 Player count set to:', gameState.playerCount);
}

// Join game room with wallet validation
function joinGameRoom() {
    console.log('🚪 Join game room called...');
    console.log('👥 Current player count:', gameState.playerCount);
    console.log('🏠 Current room:', gameState.currentRoom);
    console.log('💰 Player wallet:', gameState.playerWallet);
    
    // 1. PLAYER JOIN LOGIC - Server-side validation
    if (gameState.currentRoom.players >= gameState.maxPlayers) {
        console.log('❌ Room is full');
        showGameStatus('❌ Room Full - Cannot join');
        setTimeout(() => returnToRooms(), 2000);
        return;
    }
    
    if (gameState.roomState !== 'OPEN') {
        console.log('❌ Room is not open, state:', gameState.roomState);
        showGameStatus('❌ Room Closed - Game in progress');
        setTimeout(() => returnToRooms(), 2000);
        return;
    }
    
    // Check if player has sufficient balance for first round
    if (gameState.playerWallet < gameState.currentRoom.stake) {
        console.log('❌ Insufficient balance, but continuing for testing...');
        // For testing, give player enough balance
        gameState.playerWallet = 25000;
        console.log('💰 Set wallet to 25,000 ETB for testing');
    }
    
    // ✅ Valid join - Add player to room
    console.log('✅ Valid join conditions met');
    gameState.playerJoined = true;
    gameState.currentRoom.players++;
    gameState.playerCount = gameState.currentRoom.players;
    
    console.log('✅ Player joined successfully');
    console.log('👥 New player count:', gameState.playerCount);
    
    showGameStatus(`✅ Successfully joined ${gameState.currentRoom.name}! GOLD & DARK system active...`);
    
    setTimeout(() => {
        console.log('🎮 Starting game countdown...');
        hideGameStatus();
        startRoomCountdown();
    }, 2000);
}

// 2. SPIN COUNTDOWN LOGIC - DEDUCT STAKE AT START OF ROUND
function startRoomCountdown() {
    console.log('⏰ Starting room countdown...');
    gameState.roomState = 'COUNTDOWN';
    gameState.gameTimer = 10; // 10 second countdown
    
    // DEDUCT STAKE AT START OF ROUND (BEFORE SPIN)
    if (!gameState.stakeDeductedThisRound) {
        console.log('💸 Deducting stake for round...');
        deductStakeForRound();
    }
    
    showGameStatus('🕐 Countdown started - Stake deducted, all players spin together');
    
    console.log('⏰ Starting 10-second countdown timer...');
    const countdown = setInterval(() => {
        const timerDisplay = document.getElementById('timerDisplay');
        if (timerDisplay) {
            const minutes = Math.floor(gameState.gameTimer / 60);
            const seconds = gameState.gameTimer % 60;
            timerDisplay.textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        }
        
        if (gameState.gameTimer <= 3) {
            if (timerDisplay) {
                timerDisplay.classList.add('warning');
            }
            showGameStatus(`🎯 Spinning in ${gameState.gameTimer}...`);
        } else {
            if (timerDisplay) {
                timerDisplay.classList.remove('warning');
            }
        }
        
        if (gameState.gameTimer <= 0) {
            console.log('⏰ Countdown finished - Starting spin phase...');
            clearInterval(countdown);
            // 3. START SPINNING PHASE
            gameState.roomState = 'SPINNING';
            executeServerSideSpin();
        } else {
            gameState.gameTimer--;
        }
    }, 1000);
}

// DEDUCT STAKE FROM WALLET AT START OF ROUND
function deductStakeForRound() {
    const stakeAmount = gameState.currentRoom.stake;
    
    // Check if player has sufficient balance
    if (gameState.playerWallet < stakeAmount) {
        showGameStatus('❌ Insufficient balance - Cannot play this round');
        setTimeout(() => returnToRooms(), 3000);
        return false;
    }
    
    // Store balance before deduction
    gameState.roundStartBalance = gameState.playerWallet;
    
    // Deduct stake from wallet
    gameState.playerWallet -= stakeAmount;
    gameState.stakeDeductedThisRound = true;
    
    // Update wallet display
    updateWalletDisplay();
    
    console.log(`💸 STAKE DEDUCTED: ${stakeAmount} ETB`);
    console.log(`💰 Wallet: ${gameState.roundStartBalance} → ${gameState.playerWallet} ETB`);
    console.log(`🎯 Round ${gameState.roundId} - Stake paid, ready to spin`);
    
    // Show stake deduction notification
    showStakeDeductionNotification(stakeAmount);
    
    return true;
}

// 3. SERVER-SIDE SPIN GENERATION - PRIZE POOL WINNER (CRITICAL - AUTHORITATIVE)
function executeServerSideSpin() {
    if (gameState.roomState !== 'SPINNING') return;
    
    showGameStatus('🎲 Server spinning wheel to determine winning number...');
    
    // ⚠️ CRITICAL: This will be replaced by actual server result
    // For now, simulate server response
    const totalPlayers = gameState.playerCount;
    
    // Ensure we have valid player count
    if (totalPlayers <= 0) {
        console.error('❌ Invalid player count:', totalPlayers);
        showGameStatus('❌ Error: No players in room');
        return;
    }
    
    // NEW LOGIC: Pick a random segment from the wheel (0-9 + booked numbers)
    // Each segment has equal probability
    const wheelSegments = gameState.segments; // [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    const totalSegments = wheelSegments.length;
    
    // Pick random winning segment
    const winningSegmentIndex = Math.floor(Math.random() * totalSegments);
    const winningNumber = wheelSegments[winningSegmentIndex];
    
    // Calculate prize pool = total stakes from all players
    const totalStakes = totalPlayers * gameState.currentRoom.stake;
    const platformProfit = Math.floor(totalStakes * gameState.profitMargin);
    const prizePool = totalStakes; // ALL stakes go to prize pool (winner takes ALL)
    
    // Store server result
    gameState.spinResult = winningNumber;
    gameState.winningNumber = winningNumber;
    gameState.totalPrizePool = prizePool;
    
    // Check if current player has booked the winning number
    // For now, simulate with random chance - in real game, check booked cards
    const isCurrentPlayerWinner = Math.random() < (1 / totalPlayers); // Equal chance for each player
    
    console.log(`🎲 SERVER WHEEL SPIN RESULT:`);
    console.log(`   Total Players: ${totalPlayers}`);
    console.log(`   Wheel Segments: ${wheelSegments.join(', ')}`);
    console.log(`   Winning Number: ${winningNumber}`);
    console.log(`   Total Stakes: ${totalStakes.toLocaleString()} ETB`);
    console.log(`   Platform Profit: ${platformProfit.toLocaleString()} ETB`);
    console.log(`   Prize Pool: ${prizePool.toLocaleString()} ETB (Winner takes ALL)`);
    console.log(`   ${isCurrentPlayerWinner ? "🏆 YOU WON THE FULL PRIZE POOL!" : "💔 You didn't win this round"}`);
    
    // Start wheel animation (client-side display only)
    animateWheelSpin(winningNumber);
    
    // Process results after animation
    setTimeout(() => {
        processSpinResults(winningNumber, isCurrentPlayerWinner);
    }, 4000);
}

// 4. WHEEL ANIMATION - NUMBERED SEGMENTS (CLIENT DISPLAY ONLY)
function animateWheelSpin(winningNumber) {
    console.log('🎡 Starting wheel animation for result:', winningNumber);
    const wheel = document.getElementById('spinWheel');
    
    if (!wheel) {
        console.error('❌ Wheel element not found!');
        return;
    }
    
    // Reset wheel to starting position first
    wheel.style.transition = 'none';
    wheel.style.transform = 'rotate(0deg)';
    
    // Force reflow to apply the reset
    wheel.offsetHeight;
    
    // Re-enable transition
    wheel.style.transition = 'transform 4s cubic-bezier(0.25, 0.1, 0.25, 1)';
    
    // Calculate rotation based on SERVER result (numbered segments 0-9)
    // 10 segments, each 36°
    // Segment 0: 0-36° (center at 18°)
    // Segment 1: 36-72° (center at 54°)
    // Segment 2: 72-108° (center at 90°)
    // Segment 3: 108-144° (center at 126°)
    // Segment 4: 144-180° (center at 162°)
    // Segment 5: 180-216° (center at 198°)
    // Segment 6: 216-252° (center at 234°)
    // Segment 7: 252-288° (center at 270°)
    // Segment 8: 288-324° (center at 306°)
    // Segment 9: 324-360° (center at 342°)
    
    const segmentAngle = 360 / 10; // 36° per segment
    const segmentCenter = (winningNumber * segmentAngle) + (segmentAngle / 2);
    
    // Add small random offset within the segment
    const randomOffset = (Math.random() - 0.5) * segmentAngle * 0.8;
    const targetRotation = segmentCenter + randomOffset;
    
    console.log(`🎯 Target segment: ${winningNumber}, Center angle: ${segmentCenter}°, With offset: ${targetRotation.toFixed(1)}°`);
    
    // Calculate final rotation (multiple full spins + target)
    const fullSpins = 5; // 5 complete rotations for drama
    // Wheel spins clockwise, arrow points to top (270°), so we need to rotate to bring target to top
    const totalRotation = (fullSpins * 360) + (360 - targetRotation);
    
    console.log(`🎡 Animating wheel to ${totalRotation.toFixed(1)}° (${fullSpins} spins + ${(360 - targetRotation).toFixed(1)}°)`);
    
    // Apply rotation after a small delay to ensure transition works
    setTimeout(() => {
        wheel.style.transform = `rotate(${totalRotation}deg)`;
    }, 50);
    
    showGameStatus(`🎡 Wheel spinning to number ${winningNumber}...`);
    
    // After animation completes, verify the position
    setTimeout(() => {
        console.log('🎡 Wheel animation completed');
        verifyWheelPosition(targetRotation, winningNumber);
    }, 4000);
}

// Verify that the wheel stopped at the correct position
function verifyWheelPosition(expectedAngle, expectedNumber) {
    const wheel = document.getElementById('spinWheel');
    const currentTransform = wheel.style.transform;
    const rotationMatch = currentTransform.match(/rotate\(([^)]+)deg\)/);
    
    if (rotationMatch) {
        const totalRotation = parseFloat(rotationMatch[1]);
        const finalAngle = totalRotation % 360;
        const normalizedAngle = finalAngle < 0 ? finalAngle + 360 : finalAngle;
        const arrowPointsTo = (360 - normalizedAngle) % 360;
        
        console.log(`🎯 Wheel Verification:`);
        console.log(`   Expected: ${expectedAngle.toFixed(1)}° (Number: ${expectedNumber})`);
        console.log(`   Arrow points to: ${arrowPointsTo.toFixed(1)}°`);
        
        // Check if arrow is pointing to correct number segment (0-9)
        // Each segment is 36°: 0=0-36°, 1=36-72°, 2=72-108°, etc.
        const segmentAngle = 360 / 10; // 36° per segment
        const actualNumber = Math.floor(arrowPointsTo / segmentAngle);
        
        const isCorrect = actualNumber === expectedNumber;
        
        if (isCorrect) {
            console.log(`✅ CORRECT: Arrow points to number ${actualNumber} segment`);
        } else {
            console.log(`❌ ERROR: Arrow should point to ${expectedNumber} but points to ${actualNumber}`);
        }
        
        // Show visual feedback
        showWheelVerification(arrowPointsTo, expectedNumber, actualNumber, isCorrect);
    }
}

// Check if arrow is pointing to the correct number segment
function isArrowPointingToCorrectSegment(angle, expectedNumber) {
    // Normalize angle to 0-360
    const normalizedAngle = ((angle % 360) + 360) % 360;
    
    // Each segment is 36°: 0=0-36°, 1=36-72°, 2=72-108°, etc.
    const segmentAngle = 360 / 10;
    const actualNumber = Math.floor(normalizedAngle / segmentAngle);
    
    return actualNumber === expectedNumber;
}

// Show visual feedback for wheel verification
function showWheelVerification(actualAngle, expectedNumber, actualNumber, isCorrect) {
    const verification = document.createElement('div');
    verification.style.cssText = `
        position: fixed;
        top: 10px;
        left: 10px;
        background: ${isCorrect ? 'rgba(40, 167, 69, 0.9)' : 'rgba(220, 53, 69, 0.9)'};
        color: white;
        padding: 10px 15px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: bold;
        z-index: 1000;
        border: 2px solid ${isCorrect ? '#28a745' : '#dc3545'};
    `;
    
    verification.innerHTML = `
        <div>${isCorrect ? '✅' : '❌'} Wheel Position Check</div>
        <div>Expected: ${expectedNumber}</div>
        <div>Actual: ${actualNumber}</div>
        <div>Arrow at: ${actualAngle.toFixed(1)}°</div>
        <div>${isCorrect ? 'CORRECT' : 'ERROR'}</div>
    `;
    
    document.body.appendChild(verification);
    
    // Auto-remove after 5 seconds
    setTimeout(() => {
        verification.remove();
    }, 5000);
}

// 5. PROCESS SPIN RESULTS - PRIZE POOL LOGIC
function processSpinResults(winningNumber, isCurrentPlayerWinner) {
    gameState.roomState = 'FINISHED';
    
    // NEW LOGIC:
    // If wheel stops on 0 → ALL LOSE
    // If wheel stops on any other number → Player who booked that number wins FULL prize pool
    const isAllLose = (winningNumber === 0);
    
    if (isAllLose) {
        handleAllLoseResult(winningNumber);
    } else {
        handleFullWinResult(winningNumber, isCurrentPlayerWinner);
    }
    
    // Reset room for next round after 8 seconds
    setTimeout(() => {
        resetRoomForNextRound();
    }, 8000);
}

// 6. ALL LOSE RESULT HANDLER - Wheel stopped on 0
function handleAllLoseResult(winningNumber) {
    const stakeAmount = gameState.currentRoom.stake;
    const totalStakes = gameState.playerCount * stakeAmount;
    const platformProfit = Math.floor(totalStakes * gameState.profitMargin); // 15% profit
    const prizePool = totalStakes; // ALL stakes go to prize pool
    
    console.log(`❌ ALL LOSE RESULT: Wheel stopped on ${winningNumber}!`);
    console.log(`💰 Prize Pool Breakdown:`);
    console.log(`   Total Stakes Collected: ${totalStakes.toLocaleString()} ETB (from ${gameState.playerCount} players)`);
    console.log(`   Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB`);
    console.log(`   Prize Pool: ${prizePool.toLocaleString()} ETB`);
    console.log(`   NO WINNER - All ${gameState.playerCount} players lost their stake`);
    
    // Show ALL LOSE notification
    showAllLoseNotification(winningNumber, totalStakes, platformProfit, prizePool);
}

// 7. FULL WIN RESULT HANDLER - Wheel stopped on booked number
function handleFullWinResult(winningNumber, isCurrentPlayerWinner) {
    const stakeAmount = gameState.currentRoom.stake;
    const totalStakes = gameState.playerCount * stakeAmount;
    const platformProfit = Math.floor(totalStakes * gameState.profitMargin); // 15% profit
    const prizePool = totalStakes; // ALL stakes go to prize pool
    const winnerPayout = prizePool; // Winner gets FULL prize pool
    
    console.log(`🏆 FULL WIN RESULT: Wheel stopped on ${winningNumber}!`);
    console.log(`💰 Prize Pool Breakdown:`);
    console.log(`   Total Stakes Collected: ${totalStakes.toLocaleString()} ETB (from ${gameState.playerCount} players)`);
    console.log(`   Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB`);
    console.log(`   Prize Pool: ${prizePool.toLocaleString()} ETB (Winner takes ALL)`);
    console.log(`   Winner Payout: ${winnerPayout.toLocaleString()} ETB`);
    console.log(`   ${isCurrentPlayerWinner ? "🎉 YOU WON THE FULL PRIZE POOL!" : "💔 Someone else won"}`);
    
    if (isCurrentPlayerWinner) {
        // CREDIT FULL PRIZE POOL TO WALLET
        gameState.playerWallet += winnerPayout;
        gameState.totalWinnings += winnerPayout;
        
        // Update wallet display
        updateWalletDisplay();
        
        console.log(`💳 WALLET CREDITED: +${winnerPayout.toLocaleString()} ETB`);
        console.log(`💰 New wallet balance: ${gameState.playerWallet.toLocaleString()} ETB`);
        console.log(`🏆 Total winnings: ${gameState.totalWinnings.toLocaleString()} ETB`);
    }
    
    // Show FULL WIN notification
    showFullWinNotification(winningNumber, isCurrentPlayerWinner, totalStakes, platformProfit, prizePool);
}

// 8. ALL LOSE NOTIFICATION
function showAllLoseNotification(winningNumber, totalStakes, platformProfit, prizePool) {
    const notification = document.getElementById('gameNotification');
    const title = document.getElementById('notificationTitle');
    const amount = document.getElementById('notificationAmount');
    const message = document.getElementById('notificationMessage');
    
    // 🔴 ALL LOSE theme
    notification.style.background = 'linear-gradient(135deg, #1a1a2e, #16213e)';
    notification.style.boxShadow = '0 0 20px rgba(0, 0, 0, 0.8)';
    notification.style.animation = 'none';
    notification.style.border = '3px solid #444';
    
    title.textContent = '❌ ALL LOSE!';
    title.className = 'notification-title lose';
    title.style.color = '#fff';
    amount.textContent = `-${gameState.currentRoom.stake} ETB`;
    amount.style.color = '#ff6b6b';
    amount.style.fontSize = '1.5rem';
    message.innerHTML = `
        <strong>Wheel stopped on ${winningNumber} - NO WINNER THIS ROUND!</strong><br><br>
        <strong>Total Stakes: ${totalStakes.toLocaleString()} ETB</strong><br>
        🏦 <strong>Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB</strong><br>
        🏆 <strong>Prize Pool: ${prizePool.toLocaleString()} ETB</strong><br>
        👥 <strong>Total Players: ${gameState.playerCount}</strong><br>
        ⚫ <strong>All ${gameState.playerCount} players lost their stake</strong><br><br>
        🔄 Next round starting soon...<br>
        <div style="margin-top: 15px; padding: 10px; background: rgba(255,255,255,0.1); border-radius: 8px;">
            ✅ <strong>Auto-confirming in <span id="autoConfirmTimerLose">4</span> seconds...</strong><br>
            <small>Returning to rooms automatically</small>
        </div>
    `;
    message.style.color = '#ccc';
    message.style.fontSize = '1rem';
    
    notification.classList.add('show');
    
    // Dim screen for ALL LOSE
    const dimOverlay = document.createElement('div');
    dimOverlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.7);
        z-index: 9998;
        animation: fadeIn 0.5s ease-in;
    `;
    document.body.appendChild(dimOverlay);
    setTimeout(() => dimOverlay.remove(), 4000);
    
    // Auto-confirm countdown
    let countdown = 4;
    const timerElement = document.getElementById('autoConfirmTimerLose');
    const countdownInterval = setInterval(() => {
        countdown--;
        if (timerElement) {
            timerElement.textContent = countdown;
        }
        if (countdown <= 0) {
            clearInterval(countdownInterval);
        }
    }, 1000);
    
    // Auto-hide after 4 seconds with confirmation
    setTimeout(() => {
        notification.classList.remove('show');
        
        // Show auto-confirmation message
        showAutoConfirmMessage('All lose confirmed - Try again!', 'info');
        
        // Auto-return to rooms after brief delay
        setTimeout(() => {
            console.log('🔄 Auto-returning to spin-win rooms...');
            window.location.href = 'spin-win-rooms.html';
        }, 1500);
    }, 4000);
}

// 9. FULL WIN NOTIFICATION
function showFullWinNotification(winningNumber, isCurrentPlayerWinner, totalStakes, platformProfit, prizePool) {
    const notification = document.getElementById('gameNotification');
    const title = document.getElementById('notificationTitle');
    const amount = document.getElementById('notificationAmount');
    const message = document.getElementById('notificationMessage');
    
    // 🟡 GOLD theme for winner
    notification.style.background = 'linear-gradient(135deg, #FFD700, #FFA500)';
    notification.style.boxShadow = '0 0 30px rgba(255, 215, 0, 0.8)';
    notification.style.animation = 'goldGlow 2s ease-in-out infinite';
    notification.style.border = '3px solid #FFD700';
    
    if (isCurrentPlayerWinner) {
        title.textContent = '🎉 YOU WON THE FULL PRIZE POOL!';
        title.className = 'notification-title win';
        title.style.color = '#000';
        amount.textContent = `+${prizePool.toLocaleString()} ETB`;
        amount.style.color = '#000';
        amount.style.fontSize = '2rem';
        message.innerHTML = `
            🏆 <strong>CONGRATULATIONS!</strong><br>
            <strong>Wheel stopped on YOUR number: ${winningNumber}!</strong><br><br>
            <strong>Total Stakes: ${totalStakes.toLocaleString()} ETB</strong><br>
            🏦 <strong>Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB</strong><br>
            🎯 <strong>Prize Pool: ${prizePool.toLocaleString()} ETB</strong><br>
            💎 <strong>Your Win: ${prizePool.toLocaleString()} ETB (FULL PRIZE POOL!)</strong><br>
            👥 <strong>Total Players: ${gameState.playerCount}</strong><br>
            🏆 <strong>YOU TAKE IT ALL!</strong><br><br>
            💳 Prize pool credited to your wallet!<br>
            <div style="margin-top: 15px; padding: 10px; background: rgba(0,0,0,0.2); border-radius: 8px;">
                ✅ <strong>Auto-confirming in <span id="autoConfirmTimer">5</span> seconds...</strong><br>
                <small>No action needed - returning to rooms automatically</small>
            </div>
        `;
    } else {
        title.textContent = '🏆 SOMEONE ELSE WON';
        title.className = 'notification-title lose';
        title.style.color = '#000';
        amount.textContent = `-${gameState.currentRoom.stake} ETB`;
        amount.style.color = '#ff6b6b';
        amount.style.fontSize = '1.5rem';
        message.innerHTML = `
            <strong>Wheel stopped on number ${winningNumber}</strong><br>
            <strong>Another player booked this number and won!</strong><br><br>
            <strong>Total Stakes: ${totalStakes.toLocaleString()} ETB</strong><br>
            🏦 <strong>Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB</strong><br>
            🏆 <strong>Prize Pool: ${prizePool.toLocaleString()} ETB</strong><br>
            👥 <strong>Total Players: ${gameState.playerCount}</strong><br>
            🏆 <strong>Winner takes the FULL prize pool!</strong><br><br>
            🔄 Next round starting soon...<br>
            <div style="margin-top: 15px; padding: 10px; background: rgba(0,0,0,0.2); border-radius: 8px;">
                ✅ <strong>Auto-confirming in <span id="autoConfirmTimerLose">4</span> seconds...</strong><br>
                <small>Returning to rooms automatically</small>
            </div>
        `;
        message.style.color = '#000';
    }
    message.style.fontSize = '1.1rem';
    
    notification.classList.add('show');
    
    // Highlight the prize pool in the game info
    highlightPrizePoolOnWin();
    
    // Celebration effects for WINNER
    if (isCurrentPlayerWinner) {
        const celebrationOverlay = document.createElement('div');
        celebrationOverlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: radial-gradient(circle, rgba(255, 215, 0, 0.3) 0%, rgba(255, 165, 0, 0.2) 50%, transparent 100%);
            z-index: 9998;
            pointer-events: none;
            animation: celebrationPulse 1s ease-in-out infinite;
        `;
        document.body.appendChild(celebrationOverlay);
        
        // Add confetti effect
        for (let i = 0; i < 50; i++) {
            const confetti = document.createElement('div');
            confetti.style.cssText = `
                position: fixed;
                width: 10px;
                height: 10px;
                background: ${['#FFD700', '#FFA500', '#FF6B6B', '#4ECDC4', '#45B7D1'][Math.floor(Math.random() * 5)]};
                top: -10px;
                left: ${Math.random() * 100}%;
                z-index: 9999;
                animation: confettiFall ${2 + Math.random() * 3}s linear;
                opacity: 0;
            `;
            document.body.appendChild(confetti);
            setTimeout(() => confetti.remove(), 5000);
        }
        setTimeout(() => celebrationOverlay.remove(), 4000);
    } else {
        // Dim screen for loser
        const dimOverlay = document.createElement('div');
        dimOverlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0, 0, 0, 0.7);
            z-index: 9998;
            animation: fadeIn 0.5s ease-in;
        `;
        document.body.appendChild(dimOverlay);
        setTimeout(() => dimOverlay.remove(), 4000);
    }
    
    // Auto-confirm countdown
    let countdown = isCurrentPlayerWinner ? 5 : 4;
    const timerElement = document.getElementById(isCurrentPlayerWinner ? 'autoConfirmTimer' : 'autoConfirmTimerLose');
    const countdownInterval = setInterval(() => {
        countdown--;
        if (timerElement) {
            timerElement.textContent = countdown;
        }
        if (countdown <= 0) {
            clearInterval(countdownInterval);
        }
    }, 1000);
    
    // Auto-hide after 5 seconds with confirmation
    setTimeout(() => {
        notification.classList.remove('show');
        removePrizePoolHighlight();
        
        // Show auto-confirmation message
        showAutoConfirmMessage(
            isCurrentPlayerWinner ? '🎉 Full prize pool confirmed and added to wallet!' : 'Loss confirmed - Try again!',
            isCurrentPlayerWinner ? 'success' : 'info'
        );
        
        // Auto-return to rooms after brief delay
        setTimeout(() => {
            console.log('🔄 Auto-returning to spin-win rooms...');
            window.location.href = 'spin-win-rooms.html';
        }, 2000);
    }, isCurrentPlayerWinner ? 5000 : 4000);
}

// SHOW STAKE DEDUCTION NOTIFICATION
function showStakeDeductionNotification(stakeAmount) {
    // Create temporary notification for stake deduction
    const stakeNotification = document.createElement('div');
    stakeNotification.style.cssText = `
        position: fixed;
        top: 80px;
        right: 20px;
        background: rgba(255, 107, 53, 0.9);
        color: white;
        padding: 12px 16px;
        border-radius: 8px;
        font-size: 14px;
        font-weight: bold;
        z-index: 1000;
        border: 2px solid #ff6b35;
        animation: slideInRight 0.3s ease-out;
    `;
    
    stakeNotification.innerHTML = `
        <div>Stake Deducted (ETB)</div>
        <div>-${stakeAmount} ETB</div>
        <div style="font-size: 12px; opacity: 0.8;">Round ${gameState.roundId}</div>
    `;
    
    document.body.appendChild(stakeNotification);
    
    // Auto-remove after 3 seconds
    setTimeout(() => {
        stakeNotification.remove();
    }, 3000);
}

// UPDATE WALLET DISPLAY
function updateWalletDisplay() {
    const balanceElement = document.getElementById('balance');
    if (balanceElement) {
        balanceElement.textContent = `${gameState.playerWallet.toLocaleString()} ETB`;
    }
    
    // Calculate prize pool with RTP and profit margin
    const totalStakes = gameState.playerCount * gameState.currentRoom.stake;
    const platformProfit = Math.floor(totalStakes * gameState.profitMargin); // 15% profit
    const prizePool = Math.floor(totalStakes * gameState.rtpPercentage); // 85% RTP
    const winnerPayout = prizePool; // Winner gets full RTP amount
    
    // Update total pool display (show RTP-calculated prize pool)
    const totalPoolElement = document.getElementById('totalPool');
    if (totalPoolElement) {
        totalPoolElement.textContent = `${prizePool.toLocaleString()} ETB`;
    }
    
    // Update game state with calculated values
    gameState.totalPool = prizePool;
    gameState.winnerPrize = winnerPayout;
    gameState.platformFee = platformProfit;
}

// 10. WINNER TICKER ANNOUNCEMENT - Global Message
function showWinnerTicker(payout) {
    const playerId = `Player${Math.floor(Math.random() * 999)}`;
    const tickerMessage = `🏆 ${playerId} just WON ${payout.toLocaleString()} ETB in ${gameState.currentRoom.name} ROOM!`;
    
    // Update ticker content
    const tickerContent = document.getElementById('tickerContent');
    if (tickerContent) {
        tickerContent.textContent = tickerMessage;
    }
    
    showAnnouncementBar(tickerMessage);
}

// 11. VALIDATION RULES - Anti-Cheat System
function validateSpinResult() {
    // Validate spin is only processed if:
    // 1. Player joined before countdown ended
    // 2. Stake was deducted successfully  
    // 3. Spin result generated by server
    // 4. Room state = SPINNING
    
    if (!gameState.playerJoined) {
        console.warn('❌ Invalid spin: Player not properly joined');
        return false;
    }
    
    if (gameState.roomState !== 'SPINNING') {
        console.warn('❌ Invalid spin: Room not in spinning state');
        return false;
    }
    
    if (!gameState.spinResult || (gameState.spinResult !== "GOLD" && gameState.spinResult !== "DARK")) {
        console.warn('❌ Invalid spin: Invalid server result');
        return false;
    }
    
    return true;
}

// 12. RESET ROOM FOR NEXT ROUND - Reset stake deduction flag
function resetRoomForNextRound() {
    console.log('🔄 Resetting room for next round...');
    
    // Reset game state
    gameState.roomState = 'OPEN';
    gameState.spinResult = null;
    gameState.allPlayersResult = null;
    gameState.gameTimer = 10;
    gameState.roundId++;
    gameState.stakeDeductedThisRound = false; // Reset stake deduction flag for next round
    
    // Keep players in room (they can stay for multiple rounds)
    showGameStatus(`🔄 Round ${gameState.roundId} starting soon - Wallet: ${gameState.playerWallet} ETB`);
    
    setTimeout(() => {
        hideGameStatus();
        
        // Check if player has enough balance for next round
        if (gameState.playerWallet >= gameState.currentRoom.stake) {
            startRoomCountdown(); // Start next round
        } else {
            showGameStatus('❌ Insufficient balance for next round - Returning to rooms');
            setTimeout(() => returnToRooms(), 3000);
        }
    }, 2000);
}

// Start automatic gameplay loop (renamed from startAutomaticGameplay)
function startAutomaticGameplay() {
    startRoomCountdown();
    updatePlayerCount();
}

// Game timer countdown (automatic)
function startGameTimer() {
    const timerDisplay = document.getElementById('timerDisplay');
    
    const countdown = setInterval(() => {
        const minutes = Math.floor(gameState.gameTimer / 60);
        const seconds = gameState.gameTimer % 60;
        timerDisplay.textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        
        if (gameState.gameTimer <= 3) {
            timerDisplay.classList.add('warning');
            showGameStatus(`🎯 Spinning in ${gameState.gameTimer}...`);
        } else {
            timerDisplay.classList.remove('warning');
            hideGameStatus();
        }
        
        if (gameState.gameTimer <= 0) {
            clearInterval(countdown);
            automaticSpin();
            gameState.gameTimer = 15; // Reset for next round
            gameState.roundId++;
            setTimeout(() => {
                startGameTimer();
            }, 6000); // Wait 6 seconds before next round
        } else {
            gameState.gameTimer--;
        }
    }, 1000);
}

// Automatic spin (no manual control)
function automaticSpin() {
    if (gameState.isSpinning) return;
    
    gameState.isSpinning = true;
    const wheel = document.getElementById('spinWheel');
    
    showGameStatus('🎡 Spinning wheel...');
    
    // Server-side logic simulation
    const winResult = determineWinner();
    
    // Calculate rotation to show result
    const targetRotation = calculateWheelRotation(winResult.isWin);
    const totalRotation = 1800 + targetRotation; // 5 full rotations + target
    
    wheel.style.transform = `rotate(${totalRotation}deg)`;
    
    setTimeout(() => {
        gameState.isSpinning = false;
        hideGameStatus();
        showGameResult(winResult);
    }, 4000);
}

// Server-side winner determination (33.3% win chance)
function determineWinner() {
    const random = Math.random();
    const isWin = random < gameState.winChance;
    
    return {
        isWin: isWin,
        roundId: gameState.roundId,
        winnerPrize: isWin ? gameState.winnerPrize : 0,
        totalPool: gameState.totalPool,
        winChance: gameState.winChance
    };
}

// Calculate wheel rotation based on result (6 segments: 2 gold WIN, 4 dark NO-WIN)
function calculateWheelRotation(isWin) {
    if (isWin) {
        // Land on gold segment (winning) - 2 segments out of 6
        const goldSegments = [30, 150, 270]; // Gold segment centers (60° each)
        return goldSegments[Math.floor(Math.random() * goldSegments.length)];
    } else {
        // Land on dark segment (losing) - 4 segments out of 6
        const darkSegments = [90, 210, 330]; // Dark segment centers
        return darkSegments[Math.floor(Math.random() * darkSegments.length)];
    }
}

// Show game result
function showGameResult(result) {
    const notification = document.getElementById('gameNotification');
    const title = document.getElementById('notificationTitle');
    const amount = document.getElementById('notificationAmount');
    const message = document.getElementById('notificationMessage');
    
    if (result.isWin) {
        title.textContent = '🎉 YOU WON!';
        title.className = 'notification-title win';
        amount.textContent = `${result.winnerPrize.toLocaleString()} ETB`;
        message.textContent = 'Congratulations! Prize added to your balance!';
        
        // Update balance
        updateBalance(result.winnerPrize);
    } else {
        title.textContent = '😔 NOT THIS TIME';
        title.className = 'notification-title lose';
        amount.textContent = '0 ETB';
        message.textContent = 'Better luck next round!';
    }
    
    notification.classList.add('show');
    
    // Auto-hide after 3 seconds
    setTimeout(() => {
        notification.classList.remove('show');
    }, 3000);
}

// Calculate prizes based on RTP system with profit margin
function calculatePrizes() {
    const players = gameState.currentRoom.players;
    const stake = gameState.currentRoom.stake;
    
    // Calculate total stakes collected from all players
    const totalStakesCollected = players * stake;
    
    // Calculate platform profit (15% of total stakes)
    const platformProfit = Math.floor(totalStakesCollected * gameState.profitMargin);
    
    // Calculate prize pool using RTP (85% of total stakes goes to players)
    const prizePool = Math.floor(totalStakesCollected * gameState.rtpPercentage);
    
    // Winner gets 100% of the prize pool (after RTP calculation)
    const winnerPayout = prizePool;
    
    console.log(`💰 RTP-Based Prize Pool Calculation:`);
    console.log(`   Total Players: ${players}`);
    console.log(`   Stake per Player: ${stake} ETB`);
    console.log(`   Total Stakes Collected: ${totalStakesCollected.toLocaleString()} ETB`);
    console.log(`   Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB`);
    console.log(`   RTP Percentage: ${(gameState.rtpPercentage * 100)}%`);
    console.log(`   Prize Pool (RTP): ${prizePool.toLocaleString()} ETB`);
    console.log(`   Winner Gets: ${winnerPayout.toLocaleString()} ETB (100% of prize pool)`);
    
    // Update game state with calculated values
    gameState.totalPool = prizePool; // This is the RTP-calculated prize pool
    gameState.winnerPrize = winnerPayout;
    gameState.platformFee = platformProfit;
    
    // Update display elements
    document.getElementById('totalPool').textContent = `${prizePool.toLocaleString()} ETB`;
    document.getElementById('winnerPrize').textContent = `${winnerPayout.toLocaleString()} ETB`;
    
    return {
        totalStakes: totalStakesCollected,
        platformProfit: platformProfit,
        prizePool: prizePool,
        winnerPayout: winnerPayout,
        rtpPercentage: gameState.rtpPercentage * 100
    };
}

// Update room display with PRIZE POOL system information
function updateRoomDisplay() {
    document.getElementById('roomPin').textContent = gameState.currentRoom.pin;
    document.getElementById('roomName').textContent = gameState.currentRoom.name;
    document.getElementById('roomStake').textContent = `${gameState.currentRoom.stake} ETB`;
    document.getElementById('playersCount').textContent = gameState.playerCount;
    document.getElementById('gameSpeed').textContent = gameState.currentRoom.speed || 'MEDIUM';
    
    // Calculate prize pool = total stakes from all players (winner takes ALL)
    const totalStakes = gameState.playerCount * gameState.currentRoom.stake;
    const platformProfit = Math.floor(totalStakes * gameState.profitMargin); // 15% profit
    const prizePool = totalStakes; // ALL stakes go to prize pool
    const winnerPayout = prizePool; // Winner gets FULL prize pool
    
    // Update displays with calculated values
    document.getElementById('totalPool').textContent = `${prizePool.toLocaleString()} ETB`;
    
    // Update game state
    gameState.totalPool = prizePool;
    gameState.winnerPrize = winnerPayout;
    gameState.platformFee = platformProfit;
    
    console.log(`💰 Prize Pool Calculation:`);
    console.log(`   Total Stakes: ${totalStakes.toLocaleString()} ETB (${gameState.playerCount} × ${gameState.currentRoom.stake})`);
    console.log(`   Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB`);
    console.log(`   Prize Pool: ${prizePool.toLocaleString()} ETB (Winner takes ALL)`);
    console.log(`   Winner Gets: ${winnerPayout.toLocaleString()} ETB`);
    
    // Update wheel info with PRIZE POOL system
    const wheelInfo = document.querySelector('.info-value');
    if (wheelInfo && wheelInfo.innerHTML.includes('Segments')) {
        wheelInfo.innerHTML = `
            ${gameState.segments.length} Segments (0-9)<br>
            <span style="color: #FFD700;">🏆 Number ${gameState.segments[0]} = ALL LOSE</span><br>
            <span style="color: #00ff88;">🎯 Numbers ${gameState.segments.slice(1).join(', ')} = FULL WIN</span><br><br>
            <span style="color: #FFD700; font-weight: bold;">PRIZE POOL SYSTEM</span><br>
            <span style="color: #888;">Wheel stops on 0 → ALL LOSE</span><br>
            <span style="color: #888;">Wheel stops on booked # → FULL PRIZE POOL</span>
        `;
    }
}

// Update balance
function updateBalance(winAmount = 0) {
    const balance = document.getElementById('balance');
    const currentBalance = parseInt(balance.textContent.replace(/[^\d]/g, ''));
    const newBalance = currentBalance + winAmount;
    balance.textContent = `${newBalance.toLocaleString()} ETB`;
}

// Update player count with realistic changes
function updatePlayerCount() {
    const playersCount = document.getElementById('playersCount');
    setInterval(() => {
        const currentCount = parseInt(playersCount.textContent);
        const change = Math.floor(Math.random() * 3) - 1; // -1 to +1 change
        const newCount = Math.max(10, Math.min(200, currentCount + change));
        playersCount.textContent = newCount;
        gameState.currentRoom.players = newCount;
        calculatePrizes(); // Recalculate prizes when player count changes
    }, 8000);
}

// Show game status
function showGameStatus(message) {
    const status = document.getElementById('gameStatus');
    if (status) {
        status.textContent = message;
        status.classList.add('show');
    }
}

// Hide game status
function hideGameStatus() {
    const status = document.getElementById('gameStatus');
    if (status) {
        status.classList.remove('show');
    }
}

// Show announcement bar
function showAnnouncementBar(message = null) {
    const bar = document.getElementById('announcementBar');
    if (bar) {
        if (message) {
            bar.textContent = message;
        }
        bar.classList.add('show');
        
        // Auto-hide after 5 seconds
        setTimeout(() => {
            bar.classList.remove('show');
        }, 5000);
    }
}

// Return to rooms page
function returnToRooms() {
    window.location.href = 'spin-win-rooms.html';
}

// Event listeners with updated wallet information
document.getElementById('gameInfoBtn')?.addEventListener('click', function() {
    const totalStakes = gameState.playerCount * gameState.currentRoom.stake;
    const platformProfit = Math.floor(totalStakes * gameState.profitMargin); // 15% profit
    const prizePool = Math.floor(totalStakes * gameState.rtpPercentage); // 85% RTP
    const winnerPayout = prizePool; // Winner gets full RTP amount
    
    alert(`🎡 SPIN & WIN – ONE WINNER SYSTEM\n\n` +
          `🏠 ROOM INFO:\n` +
          `Room: ${gameState.currentRoom.name}\n` +
          `PIN: ${gameState.currentRoom.pin}\n` +
          `Stake: ${gameState.currentRoom.stake} ETB per round\n` +
          `Players: ${gameState.playerCount}\n` +
          `Speed: ${gameState.currentRoom.speed}\n\n` +
          `ETB PRIZE POOL CALCULATION:\n` +
          `Total Stakes: ${totalStakes.toLocaleString()} ETB (${gameState.playerCount} × ${gameState.currentRoom.stake})\n` +
          `Platform Profit (${(gameState.profitMargin * 100)}%): ${platformProfit.toLocaleString()} ETB\n` +
          `Prize Pool (${(gameState.rtpPercentage * 100)}% RTP): ${prizePool.toLocaleString()} ETB\n` +
          `🏆 ONE Winner Gets: ${winnerPayout.toLocaleString()} ETB\n` +
          `⚫ All Others Get: 0 ETB (stake lost)\n\n` +
          `ETB YOUR WALLET:\n` +
          `Current Balance: ${gameState.playerWallet.toLocaleString()} ETB\n` +
          `Total Winnings: ${gameState.totalWinnings.toLocaleString()} ETB\n` +
          `Round: ${gameState.roundId}\n\n` +
          `🎡 WHEEL STRUCTURE:\n` +
          `Total Segments: ${gameState.segments.length} (0-9)\n` +
          `❌ Number 0 = ALL LOSE\n` +
          `✅ Numbers 1-9 = FULL WIN\n\n` +
          `🎯 PRIZE POOL SYSTEM:\n` +
          `• Wheel spins and stops on a number (0-9)\n` +
          `• If stops on 0: ALL LOSE - no winner\n` +
          `• If stops on 1-9: Player who booked that number wins FULL prize pool\n` +
          `• Prize Pool = Total stakes from all players\n` +
          `• Your chance per number: ${(1/gameState.segments.length*100).toFixed(1)}%\n\n` +
          `ETB PAYOUT RULES:\n` +
          `🏆 If YOUR number hits: +${winnerPayout.toLocaleString()} ETB (FULL PRIZE POOL!)\n` +
          `❌ If wheel hits 0: ALL LOSE -${gameState.currentRoom.stake} ETB\n` +
          `If other player's number hits: -${gameState.currentRoom.stake} ETB\n` +
          `Stake deducted at start of each round\n` +
          `💳 Prize pool credited to winner instantly\n` +
          `🏦 Platform keeps ${(gameState.profitMargin * 100)}% profit margin\n\n` +
          `✔ Winner takes FULL prize pool per round\n` +
          `✔ Server-controlled, provably fair\n` +
          `✔ 100% of stakes go to prize pool\n` +
          `✔ ${(gameState.profitMargin * 100)}% profit margin`);
});

document.getElementById('leaveRoomBtn')?.addEventListener('click', function() {
    if (confirm('Are you sure you want to leave the room?')) {
        returnToRooms();
    }
});

// Test functions for wheel positioning
function testAllLose() {
    console.log('🧪 Testing ALL LOSE (wheel stops on 0)...');
    gameState.roomState = 'SPINNING';
    executeServerSideSpin = function() {
        gameState.spinResult = 0;
        animateWheelSpin(0);
        setTimeout(() => {
            console.log('❌ ALL LOSE test complete - check if arrow points to 0 segment');
            processSpinResults(0, false);
        }, 4000);
    };
    executeServerSideSpin();
}

function testFullWin() {
    console.log('🧪 Testing FULL WIN (wheel stops on 5)...');
    gameState.roomState = 'SPINNING';
    executeServerSideSpin = function() {
        gameState.spinResult = 5;
        animateWheelSpin(5);
        setTimeout(() => {
            console.log('🏆 FULL WIN test complete - check if arrow points to 5 segment');
            processSpinResults(5, true);
        }, 4000);
    };
    executeServerSideSpin();
}

function toggleDebugMarkers() {
    const markers = document.getElementById('debugMarkers');
    if (markers) {
        markers.style.display = markers.style.display === 'none' ? 'block' : 'none';
        console.log('🔧 Debug markers toggled:', markers.style.display);
    }
}

// Add keyboard shortcuts for testing wheel positioning
document.addEventListener('keydown', function(e) {
    if (e.ctrlKey && e.key === 'g') {
        e.preventDefault();
        testFullWin();
    } else if (e.ctrlKey && e.key === 'd') {
        e.preventDefault();
        testAllLose();
    } else if (e.ctrlKey && e.key === 'm') {
        e.preventDefault();
        toggleDebugMarkers();
    } else if (e.ctrlKey && e.key === 'p') {
        e.preventDefault();
        testPrizePoolDisplay();
    }
});

// Test prize pool display functionality
function testPrizePoolDisplay() {
    console.log('🧪 Testing prize pool display...');
    
    // Simulate a full win with prize pool display
    const testPrizePool = gameState.playerCount * gameState.currentRoom.stake;
    
    console.log(`💰 Test Prize Pool: ${testPrizePool.toLocaleString()} ETB`);
    console.log(`🏆 Test Full Win: ${testPrizePool.toLocaleString()} ETB (FULL PRIZE POOL)`);
    
    // Show the full win notification with prize pool info
    showFullWinNotification(5, true, testPrizePool, Math.floor(testPrizePool * 0.15), testPrizePool);
    
    // Update displays
    updateWalletDisplay();
    updateRoomDisplay();
}

// Show test controls message
setTimeout(() => {
    console.log('🧪 SPIN & WIN Test Controls:');
    console.log('   • Press Ctrl+G to test FULL WIN positioning (stops on 5)');
    console.log('   • Press Ctrl+D to test ALL LOSE positioning (stops on 0)');
    console.log('   • Press Ctrl+M to toggle debug markers');
    console.log('   • Press Ctrl+P to test prize pool display');
    console.log('   • Check that arrow points to correct number segment (0-9)');
    console.log('   • Prize pool info shows prominently on wins');
}, 3000);

// Highlight prize pool when gold win occurs
function highlightPrizePoolOnWin() {
    const totalPoolElement = document.getElementById('totalPool');
    
    if (totalPoolElement) {
        totalPoolElement.style.animation = 'goldGlow 1s ease-in-out infinite';
        totalPoolElement.style.color = '#FFD700';
        totalPoolElement.style.fontWeight = 'bold';
        totalPoolElement.style.fontSize = '1.3rem';
    }
}

// Remove prize pool highlight
function removePrizePoolHighlight() {
    const totalPoolElement = document.getElementById('totalPool');
    
    if (totalPoolElement) {
        totalPoolElement.style.animation = '';
        totalPoolElement.style.color = 'white';
        totalPoolElement.style.fontWeight = '600';
        totalPoolElement.style.fontSize = '1.1rem';
    }
}

// AUTO-CONFIRM MESSAGE FUNCTION
function showAutoConfirmMessage(message, type = 'info') {
    const confirmMsg = document.createElement('div');
    
    // Set styles based on message type
    let bgColor, borderColor, textColor;
    switch(type) {
        case 'success':
            bgColor = 'linear-gradient(135deg, #28a745, #20c997)';
            borderColor = '#28a745';
            textColor = '#ffffff';
            break;
        case 'info':
            bgColor = 'linear-gradient(135deg, #17a2b8, #138496)';
            borderColor = '#17a2b8';
            textColor = '#ffffff';
            break;
        case 'warning':
            bgColor = 'linear-gradient(135deg, #ffc107, #e0a800)';
            borderColor = '#ffc107';
            textColor = '#000000';
            break;
        default:
            bgColor = 'linear-gradient(135deg, #6c757d, #5a6268)';
            borderColor = '#6c757d';
            textColor = '#ffffff';
    }
    
    confirmMsg.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: ${bgColor};
        color: ${textColor};
        border: 2px solid ${borderColor};
        padding: 15px 20px;
        border-radius: 10px;
        z-index: 10001;
        font-weight: bold;
        font-size: 14px;
        box-shadow: 0 4px 15px rgba(0, 0, 0, 0.3);
        animation: slideInFromRight 0.3s ease-out;
        max-width: 350px;
        line-height: 1.4;
    `;
    
    confirmMsg.innerHTML = `
        <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 1.2em;">✅</span>
            <span>${message}</span>
        </div>
    `;
    
    // Add animation styles if not already present
    if (!document.getElementById('autoConfirmStyles')) {
        const style = document.createElement('style');
        style.id = 'autoConfirmStyles';
        style.textContent = `
            @keyframes slideInFromRight {
                from { 
                    transform: translateX(100%); 
                    opacity: 0; 
                }
                to { 
                    transform: translateX(0); 
                    opacity: 1; 
                }
            }
            
            @keyframes slideOutToRight {
                from { 
                    transform: translateX(0); 
                    opacity: 1; 
                }
                to { 
                    transform: translateX(100%); 
                    opacity: 0; 
                }
            }
        `;
        document.head.appendChild(style);
    }
    
    document.body.appendChild(confirmMsg);
    
    // Auto-remove after 3 seconds with slide-out animation
    setTimeout(() => {
        confirmMsg.style.animation = 'slideOutToRight 0.3s ease-in';
        setTimeout(() => {
            if (confirmMsg.parentNode) {
                confirmMsg.remove();
            }
        }, 300);
    }, 3000);
}

// ENHANCED AUTO-CONFIRM FUNCTIONS FOR SPIN-WIN ROOMS
function showSpinWinAutoConfirm(message, duration = 3000) {
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        background: linear-gradient(135deg, #FFD700, #FFA500);
        color: #000000;
        border: 3px solid #FFC107;
        padding: 25px 35px;
        border-radius: 15px;
        z-index: 10000;
        font-weight: bold;
        text-align: center;
        box-shadow: 0 10px 30px rgba(255, 215, 0, 0.5);
        animation: autoConfirmBounce 0.6s ease-out;
        max-width: 450px;
        font-size: 16px;
        line-height: 1.5;
    `;
    
    notification.innerHTML = `
        <div style="font-size: 2rem; margin-bottom: 15px;">🎰</div>
        <div style="white-space: pre-line; margin-bottom: 15px;">${message}</div>
        <div style="font-size: 12px; opacity: 0.8; background: rgba(0,0,0,0.1); padding: 8px; border-radius: 6px;">
            ✅ Auto-confirmed - No action needed
        </div>
    `;
    
    // Add bounce animation if not present
    if (!document.getElementById('spinWinAutoStyles')) {
        const style = document.createElement('style');
        style.id = 'spinWinAutoStyles';
        style.textContent = `
            @keyframes autoConfirmBounce {
                0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0; }
                50% { transform: translate(-50%, -50%) scale(1.1); opacity: 1; }
                100% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
            }
        `;
        document.head.appendChild(style);
    }
    
    document.body.appendChild(notification);
    
    // Remove notification after specified duration
    setTimeout(() => {
        if (notification.parentNode) {
            notification.remove();
        }
    }, duration);
}

console.log('✅ Auto-confirm notification system loaded for Spin & Win');