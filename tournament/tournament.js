// Tournament Page Logic
let tournamentsData = [];
let myTournamentStats = {
    joined: 0,
    wins: 0,
    best_rank: '-',
    total_prize: 0
};
let tournamentFilter = 'all';
let liveTournament = null;
let selectedTournament = null;
let leaderboardInterval = null;

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('page-tournament')) {
        initTournamentPage();
    }
});

window.addEventListener('pageLoaded', (e) => {
    if (e.detail.page === 'tournament') {
        initTournamentPage();
    }
});

function initTournamentPage() {
    console.log('🏆 Initializing Tournament page');
    generateTournaments();
    updateStats();
    renderTournaments();
    checkLiveStatus();
    startLiveTimer();
}

function generateTournaments() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
    const in2Days = new Date(today.getTime() + 2 * 24 * 60 * 60 * 1000);
    const in3Days = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000);
    const in5Days = new Date(today.getTime() + 5 * 24 * 60 * 60 * 1000);
    const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
    const in6Hours = new Date(now.getTime() + 6 * 60 * 60 * 1000);

    tournamentsData = [
        {
            id: 1,
            title: 'Daily Bingo Clash',
            description: 'Compete in our daily Bingo tournament! First to Full House wins. Prize pool grows every hour.',
            game: 'bingo',
            game_icon: '🎱',
            reward_amount: 5000,
            reward_type: 'ETB',
            min_players: 10,
            max_players: 100,
            current_players: 78,
            status: 'active',
            start_at: in6Hours.toISOString(),
            end_at: new Date(today.getTime() + 4 * 60 * 60 * 1000).toISOString(),
            is_live: true
        },
        {
            id: 2,
            title: 'Speed Bingo Rush',
            description: 'Fast-paced Speed Bingo tournament. 3 rounds of 5-minute games. Quick wins, quick rewards!',
            game: 'speed-bingo',
            game_icon: '⚡',
            reward_amount: 3500,
            reward_type: 'ETB',
            min_players: 20,
            max_players: 200,
            current_players: 156,
            status: 'active',
            start_at: in2Days.toISOString(),
            end_at: in3Days.toISOString(),
            is_live: false
        },
        {
            id: 3,
            title: 'Level Bingo Championship',
            description: 'Prove your skill in Level Bingo! Monthly championship with tiered rewards.',
            game: 'level-bingo',
            game_icon: '🏆',
            reward_amount: 15000,
            reward_type: 'ETB',
            min_players: 50,
            max_players: 500,
            current_players: 342,
            status: 'upcoming',
            start_at: in5Days.toISOString(),
            end_at: new Date(in5Days.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
            is_live: false
        },
        {
            id: 4,
            title: 'Weekly Spin Win Cup',
            description: 'Spin your way to victory! Complete challenges in Spin & Win for points.',
            game: 'spin-win',
            game_icon: '🎰',
            reward_amount: 8000,
            reward_type: 'ETB',
            min_players: 30,
            max_players: 300,
            current_players: 89,
            status: 'active',
            start_at: tomorrow.toISOString(),
            end_at: in3Days.toISOString(),
            is_live: false
        },
        {
            id: 5,
            title: 'Lucky Draw Grand',
            description: 'Mega lucky draw with a massive jackpot! Entry is free.',
            game: 'lucky',
            game_icon: '🍀',
            reward_amount: 50000,
            reward_type: 'ETB',
            min_players: 100,
            max_players: 1000,
            current_players: 567,
            status: 'upcoming',
            start_at: in2Days.toISOString(),
            end_at: in5Days.toISOString(),
            is_live: false
        },
        {
            id: 6,
            title: 'Kesh Kesh Battle',
            description: 'Test your pattern skills in Kesh Kesh tournaments.',
            game: 'kesh-kesh',
            game_icon: '🔢',
            reward_amount: 2500,
            reward_type: 'ETB',
            min_players: 10,
            max_players: 150,
            current_players: 43,
            status: 'ended',
            start_at: yesterday.toISOString(),
            end_at: today.toISOString(),
            is_live: false
        },
        {
            id: 7,
            title: 'Plinko Drop Challenge',
            description: 'Drop your way to the top of the Plinko leaderboard!',
            game: 'plinko',
            game_icon: '🔔',
            reward_amount: 4500,
            reward_type: 'ETB',
            min_players: 15,
            max_players: 200,
            current_players: 123,
            status: 'active',
            start_at: in3Days.toISOString(),
            end_at: in5Days.toISOString(),
            is_live: false
        }
    ];
}

function setTournamentFilter(filter) {
    tournamentFilter = filter;
    renderTournaments();
    
    // Update filter tab styles
    document.querySelectorAll('.tournament-filter-btn').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = '';
        btn.style.borderColor = '';
        btn.style.color = '';
    });
    
    const filterMap = {
        'all': 'tr-filter-all',
        'active': 'tr-filter-active',
        'upcoming': 'tr-filter-upcoming',
        'ended': 'tr-filter-ended'
    };
    
    const activeBtn = document.getElementById(filterMap[filter]);
    if (activeBtn) {
        activeBtn.classList.add('active');
        activeBtn.style.background = 'rgba(255, 215, 0, 0.3)';
        activeBtn.style.borderColor = '#FFD700';
        activeBtn.style.color = '#FFD700';
    }
}

function renderTournaments() {
    const container = document.getElementById('tournamentCardsContainer');
    if (!container) return;

    let filtered = tournamentsData;
    if (tournamentFilter !== 'all') {
        filtered = tournamentsData.filter(t => t.status === tournamentFilter);
    }

    if (filtered.length === 0) {
        const emptyMessages = {
            'active': 'No active tournaments at the moment',
            'upcoming': 'No upcoming tournaments scheduled',
            'ended': 'No ended tournaments'
        };
        container.innerHTML = `<div class="tournament-empty"><div style="font-size: 3rem; margin-bottom: 12px;">🏆</div><p>${emptyMessages[tournamentFilter] || 'No tournaments found'}</p></div>`;
        return;
    }

    container.innerHTML = filtered.map(t => {
        const isLive = t.is_live && t.status === 'active';
        const isEndingSoon = t.status === 'active' && !t.is_live;
        const participantsPct = Math.min(100, (t.current_players / t.max_players) * 100);
        
        let statusText = t.status.toUpperCase();
        let statusClass = t.status;
        
        if (isLive) {
            statusText = 'LIVE';
            statusClass = 'live';
        } else if (t.status === 'upcoming') {
            statusText = 'UPCOMING';
            statusClass = 'upcoming';
        } else if (t.status === 'ended') {
            statusText = 'ENDED';
            statusClass = 'ended';
        }

        return `
            <div class="tournament-card ${t.status} ${isLive ? 'active' : ''}" onclick="openTournamentDetail(${t.id})">
                <div class="tournament-card-header">
                    <span class="tournament-card-game">${t.game_icon} ${t.game.toUpperCase()}</span>
                    <span class="tournament-card-status ${statusClass}">${statusText}</span>
                </div>
                <div class="tournament-card-body">
                    <div class="tournament-card-title">${escapeHtml(t.title)}</div>
                    <div class="tournament-card-desc">${escapeHtml(t.description)}</div>
                    <div class="tournament-card-reward">
                        <div class="tournament-reward-amount">${formatNumber(t.reward_amount)}</div>
                        <div class="tournament-reward-label">${t.reward_type} Prize Pool</div>
                    </div>
                    <div class="tournament-card-meta">
                        <div class="tournament-card-meta-item">👥 ${t.current_players}/${t.max_players}</div>
                        <div class="tournament-card-meta-item">⏰ ${formatTime(t.end_at)}</div>
                    </div>
                </div>
                <div class="tournament-card-footer">
                    ${t.status === 'ended' 
                        ? `<button class="tournament-join-btn ended" disabled>ENDED</button>`
                        : `<button class="tournament-join-btn" onclick="event.stopPropagation(); joinTournament(${t.id})">${isLive ? 'JOIN LIVE' : 'JOIN'}</button>`
                    }
                </div>
            </div>
        `;
    }).join('');
}

function openTournamentDetail(tournamentId) {
    const tournament = tournamentsData.find(t => t.id === tournamentId);
    if (!tournament) return;
    
    selectedTournament = tournament;

    const contentEl = document.getElementById('tournamentDetailContent');
    if (!contentEl) return;

    contentEl.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: center; gap: 16px; margin-bottom: 24px;">
            <span style="font-size: 4rem;">${tournament.game_icon}</span>
            <div style="text-align: left;">
                <h2 style="color: #FFD700; font-size: 1.5rem; font-weight: 700; margin: 0;">${escapeHtml(tournament.title)}</h2>
                <div style="color: rgba(255, 255, 255, 0.6); font-size: 0.8rem; text-transform: uppercase;">${tournament.game.replace('-', ' ')}</div>
            </div>
        </div>
        
        <p style="color: rgba(255, 255, 255, 0.8); font-size: 0.9rem; line-height: 1.5; margin: 0 0 20px 0; text-align: left;">
            ${escapeHtml(tournament.description)}
        </p>
        
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; text-align: left;">
            <div style="background: rgba(0, 0, 0, 0.3); border-radius: 8px; padding: 12px; text-align: center;">
                <div style="color: #FFD700; font-size: 1.4rem; font-weight: 700;">${formatNumber(tournament.reward_amount)}</div>
                <div style="color: rgba(255, 255, 255, 0.6); font-size: 0.65rem;">Prize Pool (${tournament.reward_type})</div>
            </div>
            <div style="background: rgba(0, 0, 0, 0.3); border-radius: 8px; padding: 12px; text-align: center;">
                <div style="color: #00FF88; font-size: 1.4rem; font-weight: 700;">${tournament.current_players}/${tournament.max_players}</div>
                <div style="color: rgba(255, 255, 255, 0.6); font-size: 0.65rem;">Players Joined</div>
            </div>
        </div>
        
        <div style="display: flex; gap: 12px; justify-content: center; margin-top: 20px;">
            ${tournament.status !== 'ended' ? `
                <button onclick="viewLeaderboard(${tournament.id})" style="padding: 10px 20px; background: rgba(255, 215, 0, 0.1); border: 1px solid rgba(255, 215, 0, 0.3); border-radius: 10px; color: #FFD700; font-weight: 600; font-size: 0.8rem; cursor: pointer; transition: all 0.3s ease;">📊 View Standings</button>
            ` : ''}
            <button onclick="shareTournament(${tournament.id})" style="padding: 10px 20px; background: rgba(0, 229, 255, 0.1); border: 1px solid rgba(0, 229, 255, 0.3); border-radius: 10px; color: #00E5FF; font-weight: 600; font-size: 0.8rem; cursor: pointer; transition: all 0.3s ease;">📤 Share</button>
        </div>
    `;

    const popup = document.getElementById('tournamentDetailPopup');
    if (popup) popup.style.display = 'flex';
}

function closeTournamentDetailPopup() {
    const popup = document.getElementById('tournamentDetailPopup');
    if (popup) popup.style.display = 'none';
    selectedTournament = null;
}

function joinTournament(tournamentId) {
    const tournament = tournamentsData.find(t => t.id === tournamentId);
    if (!tournament) return;

    if (tournament.status === 'ended') {
        showToast('This tournament has ended', 'error');
        return;
    }

    myTournamentStats.joined += 1;
    const statEl = document.getElementById('statJoinedTournaments');
    if (statEl) statEl.textContent = myTournamentStats.joined;

    tournament.current_players += 1;
    renderTournaments();

    showToast(`Joined ${tournament.title}! Good luck!`, 'success');
    closeTournamentDetailPopup();
}

function joinLiveTournament() {
    if (!liveTournament) return;
    
    myTournamentStats.joined += 1;
    const statEl = document.getElementById('statJoinedTournaments');
    if (statEl) statEl.textContent = myTournamentStats.joined;
    
    showToast(`Joined ${liveTournament.title}! Let's go!`, 'success');
}

function joinTournamentFromDetail() {
    if (!selectedTournament) return;
    joinTournament(selectedTournament.id);
}

function checkLiveStatus() {
    const liveT = tournamentsData.find(t => t.is_live && t.status === 'active');
    
    const banner = document.getElementById('liveBanner');
    const title = document.getElementById('liveTournamentTitle');
    const timeEl = document.getElementById('liveTournamentTime');
    
    if (liveT) {
        liveTournament = liveT;
        if (banner) banner.style.display = 'flex';
        if (title) title.textContent = liveT.title;
        if (timeEl) timeEl.textContent = `Ends in: ${formatCountdown(liveT.end_at)}`;
    } else {
        liveTournament = null;
        if (banner) banner.style.display = 'none';
    }
}

function startLiveTimer() {
    if (leaderboardInterval) clearInterval(leaderboardInterval);
    
    leaderboardInterval = setInterval(() => {
        const timeEl = document.getElementById('liveTournamentTime');
        if (timeEl && liveTournament) {
            timeEl.textContent = `Ends in: ${formatCountdown(liveTournament.end_at)}`;
        }
        checkLiveStatus();
    }, 1000);
}

function formatCountdown(isoString) {
    if (!isoString) return '';
    const target = new Date(isoString);
    const now = new Date();
    const diff = target - now;
    
    if (diff <= 0) return 'ENDED';
    
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);
    
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatTime(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function formatDate(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatNumber(num) {
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return num.toString();
}

function viewLeaderboard(tournamentId) {
    const popup = document.getElementById('tournamentLeaderboardPopup');
    const title = document.getElementById('leaderboardTitle');
    const content = document.getElementById('leaderboardContent');
    
    if (!popup || !title || !content) return;
    
    const tournament = tournamentsData.find(t => t.id === tournamentId);
    if (tournament) {
        title.textContent = `🏆 ${tournament.title} - Standings`;
    }
    
    // Generate mock leaderboard
    const players = [
        { id: 1, name: 'ChampionPlayer', score: 9850, avatar: '🧑' },
        { id: 2, name: 'LuckyWinner', score: 8720, avatar: '🧑' },
        { id: 3, name: 'ProGamer', score: 7650, avatar: '🧑' },
        { id: 4, name: 'BingoMaster', score: 6500, avatar: '🧑' },
        { id: 5, name: 'SpeedDemon', score: 5400, avatar: '🧑' },
        { id: 6, name: 'CardShark', score: 4300, avatar: '🧑' },
        { id: 7, name: 'SpinDoctor', score: 3200, avatar: '🧑' },
        { id: 8, name: 'LuckyStar', score: 2100, avatar: '🧑' }
    ];
    
    content.innerHTML = players.map((p, i) => {
        const rankClass = i < 3 ? ['gold', 'silver', 'bronze'][i] : 'default';
        const rankIcon = ['🥇', '🥈', '🥉'][i] || `#${i + 1}`;
        
        return `
            <div class="leaderboard-row">
                <div class="leaderboard-rank ${rankClass}">${rankIcon}</div>
                <div class="leaderboard-player">
                    <div class="leaderboard-avatar">${p.avatar}</div>
                    <div class="leaderboard-name">${escapeHtml(p.name)}</div>
                </div>
                <div class="leaderboard-score">${formatNumber(p.score)} pts</div>
            </div>
        `;
    }).join('');
    
    popup.style.display = 'flex';
}

function closeTournamentLeaderboardPopup() {
    const popup = document.getElementById('tournamentLeaderboardPopup');
    if (popup) popup.style.display = 'none';
}

function shareTournament(tournamentId) {
    const tournament = tournamentsData.find(t => t.id === tournamentId);
    if (!tournament) return;
    const siteName = document.documentElement.dataset.siteBrandName || 'our website';
    
    if (navigator.share) {
        navigator.share({
            title: tournament.title,
            text: `Join me in the ${tournament.title} tournament on ${siteName}! Prize pool: ${formatNumber(tournament.reward_amount)} ${tournament.reward_type}`,
            url: window.location.origin + '/#/tournament'
        }).catch(console.error);
    } else {
        const url = window.location.origin + '/#/tournament';
        navigator.clipboard.writeText(`${tournament.title} on ${siteName} - ${formatNumber(tournament.reward_amount)} ${tournament.reward_type} prize pool. ${url}`);
        showToast('Link copied to clipboard!', 'info');
    }
}

function updateStats() {
    const joinedEl = document.getElementById('statJoinedTournaments');
    const winsEl = document.getElementById('statTournamentWins');
    const rankEl = document.getElementById('statBestRank');
    const prizeEl = document.getElementById('statTotalPrize');
    
    if (joinedEl) joinedEl.textContent = myTournamentStats.joined;
    if (winsEl) winsEl.textContent = myTournamentStats.wins;
    if (rankEl) rankEl.textContent = myTournamentStats.best_rank;
    if (prizeEl) prizeEl.textContent = formatNumber(myTournamentStats.total_prize);
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function showToast(message, type = 'info') {
    if (window.showToast) {
        window.showToast(message, type);
        return;
    }
    const toast = document.createElement('div');
    toast.style.cssText = `
        position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%);
        padding: 12px 24px; border-radius: 8px; font-weight: 600; font-size: 0.85rem;
        z-index: 99999; animation: slideUp 0.3s ease;
        ${type === 'success' ? 'background: linear-gradient(135deg, #00FF88, #00CC6A); color: #003311;' : ''}
        ${type === 'error' ? 'background: linear-gradient(135deg, #FF4444, #CC0000); color: white;' : ''}
        ${type === 'info' ? 'background: linear-gradient(135deg, #00E5FF, #0099CC); color: white;' : ''}
    `;
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'slideUp 0.3s ease reverse';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// Page cleanup
window.addEventListener('pageUnload', (e) => {
    if (e.detail.page === 'tournament') {
        if (leaderboardInterval) clearInterval(leaderboardInterval);
    }
});