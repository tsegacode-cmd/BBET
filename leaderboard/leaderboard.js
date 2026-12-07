// Leaderboard JavaScript

console.log('🏆 Leaderboard loaded');

// Leaderboard data (will be fetched from API)
let leaderboard10ETB = [];
let leaderboard20ETB = [];
let leaderboard100ETB = [];
let leaderboardDataByStake = {};
let leaderboardSettings = {
    resetPeriod: 'daily',
    maxPlayersShown: 10,
    leaderboardEnabled: true,
    minRoundsQualify: 10,
    minWinRate: 50,
    stakes: [],
    games: [],
    prizePools: {},
    pointExchangeAmount: 1,
    pointLimitAmount: 0,
    pointLimitPeriod: 'daily'
};
let leaderboardResetStartTime = null;
let leaderboardSettingsUpdatedAt = null;
let leaderboardPeriodEndTime = null;
let leaderboardPeriodRefreshAt = 0;
let leaderboardCountdownInterval = null;
let leaderboardAutoRefreshInterval = null;
let leaderboardTimerListenersInitialized = false;
let initializedLeaderboardGrid = null;
let leaderboardExpiryRefreshFor = null;
let leaderboardServerClockOffset = 0;
let leaderboardRefreshInProgress = false;
let leaderboardRefreshQueued = false;
let lastLeaderboardRefreshAt = 0;
let leaderboardSettledWinnersByStake = {};
let leaderboardAnnouncementsByStake = {};
let leaderboardPointAccount = {
    loaded: false,
    walletBalance: 0,
    purchasedPoints: 0,
    spentThisLimitPeriod: 0,
    pointLimitAmount: 0
};
let leaderboardPointPurchaseMessage = '';
const leaderboardPreviousPrizeShares = new Map();

// API Configuration
const API_BASE_URL = '/api/leaderboard';

// Fetch leaderboard data from API
async function fetchLeaderboardData(force = false) {
    const now = Date.now();
    if (!force && leaderboardRefreshInProgress) {
        leaderboardRefreshQueued = true;
        return;
    }
    if (!force && now - lastLeaderboardRefreshAt < 2500) {
        leaderboardRefreshQueued = true;
        return;
    }
    leaderboardRefreshInProgress = true;
    lastLeaderboardRefreshAt = now;
    try {
        const settingsResponse = await fetch(`${API_BASE_URL}/settings`, { cache: 'no-store' });
        const settingsResult = await settingsResponse.json();
        if (!settingsResponse.ok || !settingsResult.success || !settingsResult.data) {
            throw new Error(settingsResult.error || 'Unable to load leaderboard settings');
        }
        const configuredStakes = Array.isArray(settingsResult.data.stakes)
            ? settingsResult.data.stakes
            : [10, 20, 100].map(stake => ({
                stake_amount: stake,
                enabled: true,
                prize_pool: settingsResult.data[`prize_pool_${stake}`] || 0,
                current_prize_pool: settingsResult.data[`current_prize_pool_${stake}`] ??
                    settingsResult.data[`prize_pool_${stake}`] ?? 0
            }));
        const normalizedStakes = configuredStakes.map(stake => ({
            stake_amount: Number(stake.stake_amount),
            enabled: stake.enabled === true || Number(stake.enabled) === 1,
            prize_pool: Number(stake.prize_pool) || 0,
            current_prize_pool: Number(stake.current_prize_pool ?? stake.prize_pool) || 0
        }));
        const fallbackStakes = [10, 20, 100].map(stake => {
            const stored = normalizedStakes.find(item => Number(item.stake_amount) === stake) || {
                stake_amount: stake,
                enabled: false,
                prize_pool: 0,
                current_prize_pool: 0
            };
            return {
                stake_amount: stake,
                enabled: true,
                prize_pool: Number(stored.prize_pool) || 0,
                current_prize_pool: Number(stored.current_prize_pool ?? stored.prize_pool) || 0
            };
        });
        const enabledStakes = normalizedStakes.filter(stake => stake.enabled);
        const publicStakes = enabledStakes.length ? enabledStakes : fallbackStakes;
        const serverTime = Date.parse(settingsResult.data.server_time);
        if (Number.isFinite(serverTime)) leaderboardServerClockOffset = serverTime - Date.now();
        leaderboardSettings = {
            resetPeriod: settingsResult.data.reset_period || 'daily',
            maxPlayersShown: Number(settingsResult.data.max_players_shown) || 10,
            leaderboardEnabled: Boolean(Number(settingsResult.data.leaderboard_enabled)),
            minRoundsQualify: Math.max(1, Number(settingsResult.data.min_rounds_qualify) || 10),
            minWinRate: Math.max(0, Math.min(100, Number(settingsResult.data.min_win_rate) || 0)),
            stakes: publicStakes,
            games: Array.isArray(settingsResult.data.games) ? settingsResult.data.games.map(game => ({
                game_type: String(game.game_type || ''),
                enabled: game.enabled === true || Number(game.enabled) === 1,
                minimum_players: Math.max(1, Math.min(600, Number(game.minimum_players) || 1))
            })) : [],
            prizePools: Object.fromEntries(publicStakes.map(stake => [
                Number(stake.stake_amount), Math.max(0, Number(stake.current_prize_pool ?? stake.prize_pool) || 0)
            ])),
            pointExchangeAmount: Number(settingsResult.data.point_exchange_amount ?? settingsResult.data.pointExchangeAmount ?? 1) || 1,
            pointLimitAmount: Number(settingsResult.data.point_limit_amount ?? settingsResult.data.pointLimitAmount ?? 0) || 0,
            pointLimitPeriod: settingsResult.data.point_limit_period || settingsResult.data.pointLimitPeriod || 'daily'
        };
        const nextPeriodEndTime = settingsResult.data.period_end || null;
        if (nextPeriodEndTime !== leaderboardPeriodEndTime) leaderboardExpiryRefreshFor = null;
        leaderboardPeriodEndTime = nextPeriodEndTime;
        if (settingsResult.data.period_start) {
            localStorage.setItem('leaderboardResetStartTime', settingsResult.data.period_start);
        }
        if (leaderboardPeriodEndTime) {
            localStorage.setItem('leaderboardResetEndTime', leaderboardPeriodEndTime);
        }
        localStorage.setItem('leaderboardSettings', JSON.stringify({
            ...settingsResult.data,
            resetPeriod: leaderboardSettings.resetPeriod
        }));

        const readPlayers = async response => {
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.data)) {
                throw new Error(result.error || 'Unable to load leaderboard players');
            }
            return result.data;
        };
        const playerResults = await Promise.all(leaderboardSettings.stakes.map(async stake => {
            const response = await fetch(`${API_BASE_URL}/${Number(stake.stake_amount)}`, { cache: 'no-store' });
            return [Number(stake.stake_amount), await readPlayers(response)];
        }));
        const winnersResponse = await fetch(`${API_BASE_URL}/winners`, { cache: 'no-store' });
        const winnersResult = await winnersResponse.json();
        if (!winnersResponse.ok || !winnersResult.success || !Array.isArray(winnersResult.data)) {
            throw new Error(winnersResult.error || 'Unable to load settled leaderboard winners.');
        }
        await loadLeaderboardAnnouncements();
        leaderboardSettledWinnersByStake = Object.fromEntries(winnersResult.data.map(settlement => [
            Number(settlement.stake), settlement
        ]));
        leaderboardDataByStake = Object.fromEntries(playerResults);
        leaderboard10ETB = leaderboardDataByStake[10] || [];
        leaderboard20ETB = leaderboardDataByStake[20] || [];
        leaderboard100ETB = leaderboardDataByStake[100] || [];

        applyLeaderboardSettings();
        renderPublicLeaderboards();
        await loadLeaderboardPointAccount();
        const updatedAt = new Date(Date.now() + leaderboardServerClockOffset).toLocaleTimeString();
        document.querySelectorAll('.leaderboard-update-status').forEach(status => {
            status.textContent = `Live ranking · updated ${updatedAt} / ቀጥታ ደረጃ ሰንጠረዥ · ዘምኗል ${updatedAt}`;
        });
        updateStats();
        window.dispatchEvent(new CustomEvent('leaderboardSettingsChanged', {
            detail: { source: 'public-leaderboard' }
        }));
        loadWinnerAwardPopup();
    } catch (error) {
        console.error('❌ Error fetching leaderboard data:', error);
        leaderboardDataByStake = {};
        leaderboard10ETB = [];
        leaderboard20ETB = [];
        leaderboard100ETB = [];
        const grid = document.querySelector('.leaderboards-grid');
        if (grid) grid.textContent = 'የደረጃ ሰንጠረዥ ጊዜያዊ አይገኝም። እባክዎ በአጭር ጊዜ ዳግም ይሞክሩ።';
        updateStats();
    } finally {
        leaderboardRefreshInProgress = false;
        if (leaderboardRefreshQueued) {
            leaderboardRefreshQueued = false;
            return fetchLeaderboardData(true);
        }
    }
}

function formatAmharicRank(rank) {
    const numeric = Number(rank) || 0;
    return `${numeric}ኛ`;
}

function getLeaderboardComingSoonMessage(stake, poolAmount) {
    const prizePool = Number(poolAmount) || 0;
    const english = `${prizePool.toLocaleString()} ETB prize pool coming soon`;
    const amharic = `${prizePool.toLocaleString()} ETB የሽልማት ፖል በመጠባበቅ ላይ`;
    return `${english} / ${amharic}`;
}

function createLeaderboardVerifiedBadge() {
    const badge = document.createElement('span');
    badge.className = 'verified-check-badge';
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', 'Verified prize pool');
    badge.title = 'Verified prize pool';
    badge.textContent = '✓';
    return badge;
}

function renderLeaderboardComingSoon(container, stake) {
    const prizePool = Number(leaderboardSettings.prizePools[stake] || 0)
        || Number(leaderboardSettings.stakes.find(item => Number(item.stake_amount) === Number(stake))?.current_prize_pool ?? 0)
        || 0;
    const panel = document.createElement('div');
    panel.className = 'leaderboard-empty-state leaderboard-coming-soon';
    panel.innerHTML = `
        <div class="leaderboard-empty-icon">⏳</div>
        <div class="leaderboard-empty-title">Coming soon / በመጠባበቅ ላይ</div>
        <div class="leaderboard-empty-copy">${getLeaderboardComingSoonMessage(stake, prizePool)}</div>
    `;
    panel.querySelector('.leaderboard-empty-copy').append(' ', createLeaderboardVerifiedBadge());
    container.replaceChildren(panel);
}

function renderLeaderboardPointSummary() {
    const container = document.querySelector('.leaderboards .container');
    if (!container) return;
    let summary = container.querySelector('.leaderboard-point-summary');
    if (!summary) {
        summary = document.createElement('div');
        summary.className = 'leaderboard-point-summary';
        container.appendChild(summary);
    }
    const exchange = Number(leaderboardSettings.pointExchangeAmount) || 1;
    const limit = Number(leaderboardSettings.pointLimitAmount) || 0;
    const periodLabel = leaderboardSettings.pointLimitPeriod === 'weekly' ? 'Weekly / ሳምንታዊ' : 'Daily / በየቀኑ';
    summary.innerHTML = `
        <div class="leaderboard-point-summary-box">
            <span class="leaderboard-point-summary-label">Points value / የነጥብ ዋጋ</span>
            <strong>1 point = ${exchange.toLocaleString()} ETB / 1 ነጥብ = ${exchange.toLocaleString()} ETB</strong>
        </div>
        <div class="leaderboard-point-summary-box">
            <span class="leaderboard-point-summary-label">Point buying limit / የነጥብ ግዢ ገደብ</span>
            <strong>${limit ? `${limit.toLocaleString()} ETB ${periodLabel}` : `No limit / ገደብ የለም`}</strong>
        </div>
    `;
}

function renderLeaderboardRequirements() {
    const container = document.querySelector('.leaderboards .container');
    if (!container) return;

    let requirements = container.querySelector('.leaderboard-requirements');
    if (!requirements) {
        requirements = document.createElement('section');
        requirements.className = 'leaderboard-requirements';
        container.prepend(requirements);
    }

    const requiredRounds = Math.max(1, Number(leaderboardSettings.minRoundsQualify) || 1);
    const requiredWinRate = Math.max(0, Math.min(100, Number(leaderboardSettings.minWinRate) || 0));
    requirements.innerHTML = `
        <div class="leaderboard-requirements-heading">
            <span class="leaderboard-requirements-icon" aria-hidden="true">ℹ️</span>
            <h2>Leaderboard requirements / የደረጃ ሰንጠረዥ መስፈርቶች</h2>
        </div>
        <div class="leaderboard-requirements-grid">
            <div class="leaderboard-requirement-item">
                <strong>1. Play &amp; qualify</strong>
                <span>Complete at least ${requiredRounds.toLocaleString()} rounds. Completed games and purchased points count toward the total requirement.</span>
                <small>1. ይጫወቱ እና ብቁ ይሁኑ — ቢያንስ ${requiredRounds.toLocaleString()} ዙሮችን ያጠናቅቁ። የተጠናቀቁ ጨዋታዎች እና የተገዙ ነጥቦች ለጠቅላላ መስፈርት ይቆጠራሉ።</small>
            </div>
            <div class="leaderboard-requirement-item">
                <strong>2. Win rate</strong>
                <span>Your win rate must be at least ${requiredWinRate.toLocaleString()}%.</span>
                <small>2. የአሸናፊነት መጠን — የእርስዎ የአሸናፊነት መጠን ቢያንስ ${requiredWinRate.toLocaleString()}% መሆን አለበት።</small>
            </div>
            <div class="leaderboard-requirement-item">
                <strong>3. Ranking points</strong>
                <span>Total points = completed games + purchased points. Higher points give a better rank.</span>
                <small>3. የደረጃ ነጥቦች — ጠቅላላ ነጥብ = የተጠናቀቁ ጨዋታዎች + የተገዙ ነጥቦች። ከፍተኛ ነጥብ የተሻለ ደረጃ ይሰጣል።</small>
            </div>
        </div>
    `;

    const gameLabels = {
        bingo: 'Classic Bingo',
        speedBingo: 'Speed Bingo',
        spinwin: 'Spin Win'
    };
    const roomMinimums = (leaderboardSettings.games || [])
        .filter(game => game.enabled && game.minimum_players > 1);
    if (roomMinimums.length) {
        const item = document.createElement('div');
        item.className = 'leaderboard-requirement-item';
        const title = document.createElement('strong');
        title.textContent = '4. Minimum players per room';
        const english = document.createElement('span');
        english.textContent = `${roomMinimums.map(game => {
            const name = gameLabels[game.game_type] || game.game_type;
            return `${name}: at least ${game.minimum_players.toLocaleString()} players`;
        }).join('; ')}. Only qualifying rooms count toward the leaderboard.`;
        const amharic = document.createElement('small');
        amharic.textContent = `4. በክፍል ውስጥ ዝቅተኛ የተጫዋቾች ብዛት፦ ${roomMinimums.map(game => {
            const name = gameLabels[game.game_type] || game.game_type;
            return `${name} ${game.minimum_players.toLocaleString()}`;
        }).join('፣ ')} ተጫዋቾች። መስፈርቱን የሚያሟሉ ክፍሎች ብቻ በደረጃ ሰንጠረዡ ይቆጠራሉ።`;
        item.append(title, english, amharic);
        requirements.appendChild(item);
    }
}

async function loadLeaderboardPointAccount() {
    const token = getPlayerAppToken();
    if (!token) {
        leaderboardPointAccount = {
            loaded: true,
            walletBalance: 0,
            purchasedPoints: 0,
            spentThisLimitPeriod: 0,
            pointLimitAmount: Number(leaderboardSettings.pointLimitAmount) || 0
        };
        renderLeaderboardPointPurchase();
        return;
    }

    try {
        const response = await fetch(`${API_BASE_URL}/my-points`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.data) {
            throw new Error(result.error || 'Unable to load your leaderboard point balance.');
        }
        leaderboardPointAccount = {
            loaded: true,
            walletBalance: Number(result.data.walletBalance) || 0,
            purchasedPoints: Number(result.data.purchasedPoints) || 0,
            spentThisLimitPeriod: Number(result.data.spentThisLimitPeriod) || 0,
            pointLimitAmount: Number(result.data.pointLimitAmount) || 0
        };
    } catch (error) {
        console.error('Could not load player leaderboard point balance:', error);
        leaderboardPointPurchaseMessage = error.message;
    }
    renderLeaderboardPointPurchase();
}

function renderLeaderboardPointPurchase() {
    const container = document.querySelector('.leaderboards .container');
    if (!container) return;

    let purchase = container.querySelector('.leaderboard-point-purchase');
    if (!purchase) {
        purchase = document.createElement('div');
        purchase.className = 'leaderboard-point-purchase';
    }

    const exchange = Number(leaderboardSettings.pointExchangeAmount) || 1;
    const token = getPlayerAppToken();
    const walletBalance = leaderboardPointAccount.walletBalance;
    const currentPoints = leaderboardPointAccount.purchasedPoints;
    const pointLimit = leaderboardPointAccount.pointLimitAmount;
    const remainingLimit = pointLimit > 0
        ? Math.max(0, pointLimit - leaderboardPointAccount.spentThisLimitPeriod)
        : Infinity;
    const limitPeriod = leaderboardSettings.pointLimitPeriod === 'weekly' ? 'week / ሳምንት' : 'day / ቀን';
    const row = document.createElement('div');
    row.className = 'leaderboard-point-purchase-row';

    row.innerHTML = `
        <div class="leaderboard-point-purchase-header">
            <div>
                <span class="leaderboard-point-summary-label">Buy leaderboard points / የሊድራብርድ ነጥብ ይግዙ</span>
                <strong>Your wallet: ${walletBalance.toLocaleString()} ETB / የእርስዎ ቦርሳ: ${walletBalance.toLocaleString()} ETB</strong>
            </div>
            <div class="leaderboard-own-points">
                <span>Purchased points this period / በዚህ ጊዜ የተገዙ ነጥቦች</span>
                <strong>${currentPoints.toLocaleString()}</strong>
            </div>
        </div>
        <div class="leaderboard-point-purchase-form">
            <label>
                <span>ETB to spend / ለመስጠት የሚያስፈልጉ ETB</span>
                <input type="number" min="0" step="0.01" value="0" aria-label="ETB amount to spend on leaderboard points" ${token ? '' : 'disabled'}>
            </label>
            <div class="leaderboard-points-preview">
                <span>Will add / ይጨምራል</span>
                <strong>0 points</strong>
            </div>
            <button type="button" ${token ? '' : 'disabled'}>Buy points / ነጥብ ይግዙ</button>
        </div>
        <p class="leaderboard-point-purchase-note">
            Points = completed games + points bought; total points determine rank while games remain separate. Example: 6 games + 10 bought points = 16 points.
            / ነጥቦች = የተጠናቀቁ ጨዋታዎች + የተገዙ ነጥቦች፤ አጠቃላይ ነጥቦች ደረጃን ይወስናሉ፣ የጨዋታዎች ብዛት በተለየ ይታያል። ምሳሌ፦ 6 ጨዋታዎች + 10 ነጥቦች = 16 ነጥቦች።
        </p>
        <div class="leaderboard-point-purchase-status" role="status" aria-live="polite"></div>
    `;

    const input = row.querySelector('input');
    const preview = row.querySelector('.leaderboard-points-preview strong');
    const button = row.querySelector('button');
    const status = row.querySelector('.leaderboard-point-purchase-status');
    status.textContent = leaderboardPointPurchaseMessage || (token
        ? pointLimit > 0
            ? `Buy limit remaining this ${limitPeriod}: ${remainingLimit.toLocaleString()} ETB`
            : 'Each completed game adds 1 point. Purchased points also count toward the minimum-games requirement.'
        : 'Sign in to buy points / ነጥብ ለመግዛት ይግቡ');
    const updatePreview = () => {
        const etbAmount = Number(input.value) || 0;
        const purchasedPoints = Math.max(0, Math.floor(etbAmount / exchange));
        preview.textContent = `${purchasedPoints.toLocaleString()} points`;
        button.disabled = !token || !Number.isFinite(etbAmount) || etbAmount <= 0 ||
            etbAmount > walletBalance || etbAmount > remainingLimit || purchasedPoints < 1;
    };

    input.addEventListener('input', updatePreview);
    button.addEventListener('click', async () => {
        const etbAmount = Number(input.value) || 0;
        if (etbAmount <= 0) return;
        button.disabled = true;
        button.textContent = 'Processing...';
        leaderboardPointPurchaseMessage = '';
        try {
            const response = await fetch(`${API_BASE_URL}/buy-points`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ amount_etb: etbAmount })
            });
            const result = await response.json();
            if (!response.ok || !result.success || !result.data) {
                throw new Error(result.error || 'Unable to buy leaderboard points.');
            }
            leaderboardPointAccount.walletBalance = Number(result.data.balance) || 0;
            leaderboardPointAccount.purchasedPoints = Number(result.data.purchasedPoints) || 0;
            leaderboardPointAccount.spentThisLimitPeriod = Number(result.data.spentThisLimitPeriod) || 0;
            syncLeaderboardWinnerBalance(result.data.balance, result.data.userId);
            leaderboardPointPurchaseMessage =
                `Added ${Number(result.data.pointsBought).toLocaleString()} points. / ${Number(result.data.pointsBought).toLocaleString()} ነጥቦች ተጨምረዋል።`;
            input.value = '0';
            renderLeaderboardPointPurchase();
            await fetchLeaderboardData(true);
        } catch (error) {
            console.error('Could not buy leaderboard points:', error);
            leaderboardPointPurchaseMessage = error.message;
            renderLeaderboardPointPurchase();
        }
    });

    purchase.replaceChildren(row);
    const leaderboardGrid = container.querySelector('.leaderboards-grid');
    if (leaderboardGrid) {
        leaderboardGrid.insertAdjacentElement('afterend', purchase);
    } else {
        container.appendChild(purchase);
    }
    updatePreview();
}

function renderPublicLeaderboards() {
    const grid = document.querySelector('.leaderboards-grid');
    if (!grid) return;
    grid.replaceChildren();
    renderLeaderboardRequirements();
    renderLeaderboardPointSummary();
    renderLeaderboardPointPurchase();
    leaderboardSettings.stakes.forEach(stakeConfig => {
        const stake = Number(stakeConfig.stake_amount);
        const column = document.createElement('div');
        column.className = 'leaderboard-column';
        const header = document.createElement('div');
        header.className = `leaderboard-header${stake >= 100 ? ' premium' : ''}`;
        const icon = document.createElement('div');
        icon.className = 'header-icon';
        icon.textContent = stake >= 100 ? '💎' : stake >= 20 ? 'ETB' : '🪙';
        const title = document.createElement('h2');
        const stakeAmount = document.createElement('span');
        stakeAmount.className = 'stake-amount';
        stakeAmount.textContent = stake.toLocaleString();
        const stakeLabel = document.createElement('span');
        stakeLabel.className = 'stake-label';
        stakeLabel.textContent = ' ETB Stake / ETB ጨዋታ';
        title.append(stakeAmount, stakeLabel);
        const caption = document.createElement('p');
        caption.textContent = `Top ${leaderboardSettings.maxPlayersShown} Players / ከፍተኛ ${leaderboardSettings.maxPlayersShown} ተጫዋቾች`;
        const pool = document.createElement('small');
        pool.className = 'leaderboard-prize-pool';
        pool.append(
            document.createTextNode(`${(leaderboardSettings.prizePools[stake] || 0).toLocaleString()} ETB prize pool this period / ${(leaderboardSettings.prizePools[stake] || 0).toLocaleString()} ETB የዚህ ጊዜ የሽልማት ፖል `),
            createLeaderboardVerifiedBadge()
        );
        const updateStatus = document.createElement('small');
        updateStatus.className = 'leaderboard-update-status';
        updateStatus.textContent = 'Live ranking · updating every minute / ቀጥታ ደረጃ ሰንጠረዥ · በእያንዳንዱ ደቂቃ በመዘመን ላይ';
        header.append(icon, title, caption, pool, updateStatus);
        const list = document.createElement('div');
        list.className = 'leaderboard-list';
        list.id = `leaderboardStake${stake}`;
        const winnersSection = document.createElement('section');
        winnersSection.className = 'leaderboard-settled-winners';
        winnersSection.setAttribute('aria-label', `${stake.toLocaleString()} ETB settled winners`);
        column.append(header, list);
        const announcements = document.createElement('section');
        announcements.className = 'leaderboard-stake-announcements';
        announcements.setAttribute('aria-label', `${stake.toLocaleString()} ETB winner announcements`);
        column.appendChild(announcements);
        column.appendChild(winnersSection);
        grid.appendChild(column);
        renderLeaderboard(list.id, leaderboardDataByStake[stake] || []);
        renderStakeAnnouncements(announcements, leaderboardAnnouncementsByStake[stake] || []);
        renderSettledWinners(winnersSection, leaderboardSettledWinnersByStake[stake], stake);
    });
}

function renderStakeAnnouncements(container, announcements) {
    container.replaceChildren();
    container.hidden = !announcements.length;
    announcements.forEach(announcement => {
        const card = document.createElement('article');
        card.className = 'leaderboard-winner-announcement';
        const title = document.createElement('h3');
        title.textContent = `🏆 ${Number(announcement.stake).toLocaleString()} ETB winners`;
        const details = document.createElement('div');
        details.className = 'leaderboard-announcement-winners';
        if (announcement.winners.length) {
            announcement.winners.forEach(winner => {
                const row = document.createElement('p');
                const rank = document.createElement('span');
                rank.className = 'announcement-winner-rank';
                rank.textContent = `#${winner.rank}`;
                const name = document.createElement('span');
                name.className = 'announcement-winner-name';
                name.textContent = winner.username;
                const prize = document.createElement('strong');
                prize.className = 'announcement-winner-prize';
                prize.textContent = `${Number(winner.amount).toLocaleString()} ETB`;
                row.append(rank, name, prize);
                details.appendChild(row);
            });
        } else {
            const message = document.createElement('p');
            message.textContent = announcement.message;
            details.appendChild(message);
        }
        const date = document.createElement('small');
        date.textContent = `Settled ${new Date(announcement.createdAt).toLocaleString()}`;
        card.append(title, details, date);
        container.appendChild(card);
    });
}

function renderSettledWinners(container, settlement, stake) {
    container.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Previous period winners / የቀዳሚ ጊዜ አሸናፊዎች';
    container.appendChild(heading);
    if (!settlement) {
        const empty = document.createElement('p');
        empty.className = 'settled-winners-empty';
        empty.textContent = 'Winners will appear here after this stake period settles. / አሸናፊዎች ይህ የጨዋታ ጊዜ ከተዘጋጀ በኋላ እዚህ ይታያሉ።';
        container.appendChild(empty);
        return;
    }

    const period = document.createElement('p');
    period.className = 'settled-winners-period';
    period.textContent = `${stake.toLocaleString()} ETB · settled ${new Date(settlement.settledAt).toLocaleString()} / ${stake.toLocaleString()} ETB · የተዘጋጀው ${new Date(settlement.settledAt).toLocaleString()}`;
    container.appendChild(period);
    if (!settlement.winners.length) {
        const empty = document.createElement('p');
        empty.className = 'settled-winners-empty';
        empty.textContent = 'No eligible winners this period; the prize pool rolled over. / በዚህ ጊዜ ምንም ብቁ አሸናፊ አልነበረም፤ የሽልማት ፖል ተዘዋዋሪ ተቀርፏል።';
        container.appendChild(empty);
        return;
    }

    const winnersList = document.createElement('ol');
    settlement.winners.forEach(winner => {
        const item = document.createElement('li');
        const rank = document.createElement('span');
        rank.className = 'settled-winner-rank';
        rank.textContent = `#${winner.rank}`;
        const name = document.createElement('span');
        name.className = 'settled-winner-name';
        name.textContent = winner.username;
        const prize = document.createElement('strong');
        prize.textContent = `${Number(winner.amount).toLocaleString()} ETB`;
        item.append(rank, name, prize);
        winnersList.appendChild(item);
    });
    container.appendChild(winnersList);
}

function applyLeaderboardSettings() {
    const hero = document.querySelector('.hero');
    const leaderboards = document.querySelector('.leaderboards');
    if (hero) hero.hidden = !leaderboardSettings.leaderboardEnabled;
    if (leaderboards) leaderboards.hidden = !leaderboardSettings.leaderboardEnabled;

    document.querySelectorAll('.leaderboard-header p').forEach(label => {
        label.textContent = `Top ${leaderboardSettings.maxPlayersShown} Players / ከፍተኛ ${leaderboardSettings.maxPlayersShown} ተጫዋቾች`;
    });
    const subtitle = document.querySelector('.hero-subtitle');
    if (subtitle) {
        const periodLabels = {
            daily: 'Daily / በየቀኑ', '2days': 'Every 2 Days / በየ 2 ቀናት', '3days': 'Every 3 Days / በየ 3 ቀናት',
            '4days': 'Every 4 Days / በየ 4 ቀናት', weekly: 'Weekly / ሳምንታዊ', monthly: 'Monthly / ወርሃዊ', never: 'All-time / ሁሌም'
        };
        const hasAnyPlayers = Object.values(leaderboardDataByStake).some(list => Array.isArray(list) && list.length > 0);
        if (!hasAnyPlayers) {
            subtitle.textContent = `Coming soon / በመጠባበቅ ላይ - ${periodLabels[leaderboardSettings.resetPeriod] || 'Daily / በየቀኑ'}`;
        } else {
            subtitle.textContent = `Top ${leaderboardSettings.maxPlayersShown} Players - ${periodLabels[leaderboardSettings.resetPeriod] || 'Daily / በየቀኑ'}`;
        }
    }
    const countdown = document.querySelector('.countdown-container');
    if (countdown) {
        const hasAnyPlayers = Object.values(leaderboardDataByStake).some(list => Array.isArray(list) && list.length > 0);
        countdown.hidden = leaderboardSettings.resetPeriod === 'never' || !hasAnyPlayers;
    }
}

// Initialize leaderboards
function initLeaderboards() {
    if (Date.now() - leaderboardPeriodRefreshAt > 15000) {
        leaderboardPeriodRefreshAt = Date.now();
        fetchLeaderboardData();
    }
    // Countdown is started separately in DOMContentLoaded
}

// Render leaderboard
function renderLeaderboard(containerId, data) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const stake = Number(containerId.replace('leaderboardStake', '')) || 0;

    if (!data || data.length === 0) {
        renderLeaderboardComingSoon(container, stake);
        renderUnrankedCurrentPlayer(container, data);
        return;
    }

    container.replaceChildren();
    const headings = document.createElement('div');
    headings.className = 'leaderboard-column-headings';
    headings.innerHTML = '<span>Rank / ደረጃ</span><span>Username / ተጫዋች</span><span>Points / ነጥቦች</span><span>Games / ጨዋታዎች</span><span>Prize / ሽልማት</span>';
    container.appendChild(headings);
    data.forEach((player, index) => {
        const rank = Number(player.rank) || index + 1;
        const row = document.createElement('div');
        row.className = `player-item rank-${rank}`;
        const rankBadge = document.createElement('div');
        rankBadge.className = 'rank-badge';
        rankBadge.textContent = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '🏅';
        rankBadge.setAttribute('aria-hidden', 'true');
        const rankCell = document.createElement('div');
        rankCell.className = 'leaderboard-rank-cell';
        const rankLabel = document.createElement('strong');
        rankLabel.className = 'leaderboard-rank-label';
        rankLabel.textContent = formatAmharicRank(rank);
        rankCell.append(rankBadge, rankLabel);

        const playerCell = document.createElement('div');
        playerCell.className = 'leaderboard-player-cell';
        const avatar = document.createElement('div');
        avatar.className = 'player-avatar';
        avatar.textContent = String(player.username || '?').charAt(0).toUpperCase();
        const info = document.createElement('div');
        info.className = 'player-info';
        const name = document.createElement('div');
        name.className = 'player-name';
        name.textContent = String(player.username || '');
        const stats = document.createElement('div');
        stats.className = 'player-stats';
        const wins = Number(player.wins) || 0;
        const points = Number(player.points ?? player.games ?? 0) || 0;
        const games = Number(player.games) || 0;
        const winRate = Number(player.win_rate ?? player.winRate) || 0;
        stats.textContent = `${games} games · ${wins} wins · ${winRate}% win rate`;
        info.append(name, stats);
        playerCell.append(avatar, info);

        const pointsCell = document.createElement('div');
        pointsCell.className = 'leaderboard-metric-cell leaderboard-points-cell';
        const pointsLabel = document.createElement('span');
        pointsLabel.className = 'leaderboard-cell-label';
        pointsLabel.textContent = 'Points';
        const pointsValue = document.createElement('strong');
        pointsValue.textContent = points.toLocaleString();
        pointsCell.append(pointsLabel, pointsValue);

        const gamesCell = document.createElement('div');
        gamesCell.className = 'leaderboard-metric-cell leaderboard-games-cell';
        const gamesLabel = document.createElement('span');
        gamesLabel.className = 'leaderboard-cell-label';
        gamesLabel.textContent = 'Games';
        const gamesValue = document.createElement('strong');
        gamesValue.textContent = games.toLocaleString();
        gamesCell.append(gamesLabel, gamesValue);

        const periodPrize = Number(player.period_prize);
        const prize = document.createElement('div');
        prize.className = 'player-prize leaderboard-prize-cell';
        const prizeLabel = document.createElement('span');
        prizeLabel.className = 'leaderboard-cell-label';
        prizeLabel.textContent = 'Prize / ሽልማት';
        const amountRow = document.createElement('div');
        amountRow.className = 'player-prize-amount-row';
        const cup = document.createElement('span');
        cup.className = 'player-prize-cup';
        cup.textContent = '🏆';
        cup.setAttribute('aria-hidden', 'true');
        const prizeAmount = document.createElement('strong');
        prizeAmount.className = 'player-prize-amount';
        prizeAmount.textContent = `${(Number.isFinite(periodPrize) ? periodPrize : 0).toLocaleString()} ETB`;
        const playerKey = player.user_id != null
            ? `user-${player.user_id}`
            : `name-${String(player.username || '').trim().toLocaleLowerCase()}`;
        const previousPrize = leaderboardPreviousPrizeShares.get(`${containerId}:${playerKey}`);
        if (previousPrize !== undefined && Number.isFinite(periodPrize) && periodPrize !== previousPrize) {
            const direction = periodPrize > previousPrize ? 'up' : 'down';
            const trend = document.createElement('span');
            trend.className = `player-prize-trend player-prize-trend-${direction}`;
            trend.textContent = direction === 'up' ? '↑' : '↓';
            trend.setAttribute('aria-label', direction === 'up' ? 'Prize share increased' : 'Prize share decreased');
            trend.title = direction === 'up' ? 'Prize share increased' : 'Prize share decreased';
            amountRow.classList.add(`player-prize-changed-${direction}`);
            amountRow.append(cup, prizeAmount, trend);
        } else {
            amountRow.append(cup, prizeAmount);
        }
        if (Number.isFinite(periodPrize)) {
            leaderboardPreviousPrizeShares.set(`${containerId}:${playerKey}`, periodPrize);
        }
        prize.append(prizeLabel, amountRow);
        row.append(rankCell, playerCell, pointsCell, gamesCell, prize);
        container.appendChild(row);
    });
    renderUnrankedCurrentPlayer(container, data);
}

function getSignedInLeaderboardUser() {
    const loggedIn = sessionStorage.getItem('isLoggedIn') === 'true' ||
        localStorage.getItem('isLoggedIn') === 'true';
    if (!loggedIn) return null;

    for (const storage of [sessionStorage, localStorage]) {
        try {
            const user = JSON.parse(storage.getItem('currentUser') || '{}');
            if (user && user.isGuest !== true &&
                typeof user.username === 'string' && user.username.trim()) return user;
        } catch (error) {
            console.warn('Could not read the signed-in leaderboard user:', error);
        }
    }
    return null;
}

function renderUnrankedCurrentPlayer(container, data) {
    const currentUser = getSignedInLeaderboardUser();
    if (!currentUser) return;

    const currentUserId = currentUser.id == null ? '' : String(currentUser.id);
    const currentUsername = currentUser.username.trim();
    const normalizedUsername = currentUsername.toLocaleLowerCase();
    const alreadyRanked = (Array.isArray(data) ? data : []).some(player => {
        const playerUserId = player.user_id == null ? '' : String(player.user_id);
        return (currentUserId && playerUserId === currentUserId) ||
            String(player.username || '').trim().toLocaleLowerCase() === normalizedUsername;
    });
    if (alreadyRanked) return;

    const row = document.createElement('div');
    row.className = 'leaderboard-current-player';
    const avatar = document.createElement('div');
    avatar.className = 'player-avatar';
    avatar.textContent = currentUsername.charAt(0).toUpperCase();
    const info = document.createElement('div');
    info.className = 'leaderboard-current-player-info';
    const name = document.createElement('strong');
    name.textContent = currentUsername;
    const message = document.createElement('span');
    message.textContent = 'Keep playing — we hope you win!';
    info.append(name, message);
    row.append(avatar, info);
    container.appendChild(row);
}

// Countdown timer - Adjusts based on reset period from settings
function startCountdown() {
    if (leaderboardCountdownInterval) return;
    console.log('⏰ Starting countdown timer...');
    
    function initializeTimer() {
        const resetPeriod = leaderboardSettings.resetPeriod;
        console.log(`⏰ Reset period from settings: ${resetPeriod}`);
        
        // Check if we have a stored reset time, if not create one
        let resetStartTime = leaderboardResetStartTime || localStorage.getItem('leaderboardResetStartTime');
        if (!resetStartTime) {
            resetStartTime = new Date().toISOString();
            localStorage.setItem('leaderboardResetStartTime', resetStartTime);
            console.log('⏰ Created new reset start time:', resetStartTime);
        }
        
        function updateTimer() {
            try {
                // Get current time
                const now = new Date(Date.now() + leaderboardServerClockOffset);
                if (leaderboardSettings.resetPeriod === 'never') {
                    ['hours', 'minutes', 'seconds'].forEach(id => {
                        const element = document.getElementById(id);
                        if (element) element.textContent = '∞';
                    });
                    return;
                }
                const savedEnd = leaderboardPeriodEndTime || localStorage.getItem('leaderboardResetEndTime');
                if (savedEnd) {
                    const remaining = new Date(savedEnd).getTime() - now.getTime();
                    if (!Number.isFinite(remaining) || remaining <= 0) {
                        ['hours', 'minutes', 'seconds'].forEach(id => {
                            const element = document.getElementById(id);
                            if (element) element.textContent = '00';
                        });
                        if (leaderboardExpiryRefreshFor !== savedEnd) {
                            leaderboardExpiryRefreshFor = savedEnd;
                            fetchLeaderboardData();
                        }
                        return;
                    }
                    const totalSeconds = Math.floor(remaining / 1000);
                    const values = [
                        String(Math.floor(totalSeconds / 3600)).padStart(2, '0'),
                        String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0'),
                        String(totalSeconds % 60).padStart(2, '0')
                    ];
                    ['hours', 'minutes', 'seconds'].forEach((id, index) => {
                        const element = document.getElementById(id);
                        if (element) element.textContent = values[index];
                    });
                    return;
                }
                const startTime = new Date(resetStartTime);
                
                // Calculate target time based on reset period
                let targetTime = new Date(startTime);
                
                switch(resetPeriod) {
                    case 'daily':
                        targetTime.setDate(startTime.getDate() + 1);
                        targetTime.setHours(0, 0, 0, 0);
                        // If we passed midnight, move to next day
                        while (targetTime <= now) {
                            targetTime.setDate(targetTime.getDate() + 1);
                        }
                        break;
                    case '2days':
                        targetTime = new Date(startTime.getTime() + (48 * 60 * 60 * 1000));
                        break;
                    case '3days':
                        targetTime = new Date(startTime.getTime() + (72 * 60 * 60 * 1000));
                        break;
                    case '4days':
                        targetTime = new Date(startTime.getTime() + (96 * 60 * 60 * 1000));
                        break;
                    case 'weekly':
                        targetTime = new Date(startTime.getTime() + (168 * 60 * 60 * 1000));
                        break;
                    case 'monthly':
                        targetTime = new Date(startTime.getTime() + (720 * 60 * 60 * 1000));
                        break;
                    case 'never':
                        // No countdown for all-time leaderboard
                        const hoursEl = document.getElementById('hours');
                        const minutesEl = document.getElementById('minutes');
                        const secondsEl = document.getElementById('seconds');
                        
                        if (hoursEl) hoursEl.textContent = '∞';
                        if (minutesEl) minutesEl.textContent = '∞';
                        if (secondsEl) secondsEl.textContent = '∞';
                        
                        console.log('⏰ All-time leaderboard - no countdown');
                        return;
                    default:
                        // Default to next midnight
                        targetTime.setDate(startTime.getDate() + 1);
                        targetTime.setHours(0, 0, 0, 0);
                        while (targetTime <= now) {
                            targetTime.setDate(targetTime.getDate() + 1);
                        }
                }
                
                // Calculate time difference
                const diff = targetTime - now;
                
                if (diff <= 0) {
                    // Time's up - reset
                    const hoursEl = document.getElementById('hours');
                    const minutesEl = document.getElementById('minutes');
                    const secondsEl = document.getElementById('seconds');
                    
                    if (hoursEl) hoursEl.textContent = '00';
                    if (minutesEl) minutesEl.textContent = '00';
                    if (secondsEl) secondsEl.textContent = '00';
                    
                    // Reset the start time
                    resetStartTime = new Date().toISOString();
                    localStorage.setItem('leaderboardResetStartTime', resetStartTime);
                    leaderboardResetStartTime = resetStartTime;
                    resetLeaderboards();
                    return;
                }
                
                // Calculate hours, minutes, seconds
                const hours = Math.floor(diff / (1000 * 60 * 60));
                const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
                const seconds = Math.floor((diff % (1000 * 60)) / 1000);
                
                // Format with leading zeros
                const hoursStr = String(hours).padStart(2, '0');
                const minutesStr = String(minutes).padStart(2, '0');
                const secondsStr = String(seconds).padStart(2, '0');
                
                // Update display - use individual elements
                const hoursEl = document.getElementById('hours');
                const minutesEl = document.getElementById('minutes');
                const secondsEl = document.getElementById('seconds');
                
                if (hoursEl) hoursEl.textContent = hoursStr;
                if (minutesEl) minutesEl.textContent = minutesStr;
                if (secondsEl) secondsEl.textContent = secondsStr;
                
                // Debug logging every 10 seconds
                if (seconds % 10 === 0) {
                    console.log(`⏰ ${hoursStr}:${minutesStr}:${secondsStr} | Period: ${resetPeriod}`);
                }
                
            } catch (error) {
                console.error('❌ Timer error:', error);
            }
        }
        
        // Update immediately
        updateTimer();
        
        // Update every second
        leaderboardCountdownInterval = setInterval(updateTimer, 1000);
        
        console.log('✅ Countdown timer started');
    }
    
    // Initialize timer
    initializeTimer();
    
    if (!leaderboardTimerListenersInitialized) {
        leaderboardTimerListenersInitialized = true;
        window.addEventListener('storage', function(e) {
            if (e.key === 'leaderboardSettings' || e.key === 'leaderboardResetStartTime') {
                console.log('⏰ Settings changed - refreshing leaderboard...');
                fetchLeaderboardData();
            }
        });
        window.addEventListener('leaderboardSettingsChanged', function(event) {
            if (event.detail && event.detail.source === 'public-leaderboard') return;
            console.log('⏰ Settings changed (same tab) - refreshing leaderboard...');
            fetchLeaderboardData();
        });
    }
}

// Refresh periodically so changes made in the root dashboard appear promptly.
function startLeaderboardAutoRefresh() {
    if (leaderboardAutoRefreshInterval) return;
    leaderboardAutoRefreshInterval = setInterval(() => {
        if (document.querySelector('.leaderboards-grid')) fetchLeaderboardData();
    }, 60 * 1000);
}

function getPlayerAppToken() {
    return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
}

async function loadLeaderboardAnnouncements() {
    try {
        const response = await fetch(`${API_BASE_URL}/announcements`, { cache: 'no-store' });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.error || 'Unable to load winner announcements.');
        }
        leaderboardAnnouncementsByStake = result.data.reduce((grouped, announcement) => {
            const stake = Number(announcement.stake);
            const existing = grouped[stake] && grouped[stake][0];
            if (!existing || Date.parse(announcement.createdAt) > Date.parse(existing.createdAt)) {
                grouped[stake] = [announcement];
            }
            return grouped;
        }, {});
    } catch (error) {
        console.error('Could not load leaderboard announcements:', error);
        leaderboardAnnouncementsByStake = {};
    }
}

async function loadWinnerAwardPopup() {
    const token = getPlayerAppToken();
    if (!token) return;
    try {
        const response = await fetch(`${API_BASE_URL}/my-awards`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        if (response.status === 401) return;
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.error || 'Unable to load your leaderboard prizes.');
        }
        syncLeaderboardWinnerBalance(result.balance, result.user_id);
        if (document.getElementById('leaderboardAwardDialog')) return;
        const award = result.data[0];
        if (!award) return;

        const overlay = document.createElement('div');
        overlay.id = 'leaderboardAwardDialog';
        overlay.className = 'leaderboard-award-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'false');
        const dialog = document.createElement('div');
        dialog.className = 'leaderboard-award-dialog';
        const title = document.createElement('h2');
        title.textContent = '🏆 Congratulations!';
        const message = document.createElement('p');
        message.textContent = `You placed #${award.rank} on the ${award.stake} ETB leaderboard and won ${Number(award.amount).toLocaleString()} ETB. Your prize has been credited to your balance.`;
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'Continue';
        close.addEventListener('click', async () => {
            try {
                const ack = await fetch(`${API_BASE_URL}/my-awards/${Number(award.id)}/seen`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${token}` }
                });
                const ackResult = await ack.json();
                if (!ack.ok || !ackResult.success) {
                    throw new Error(ackResult.error || 'Unable to mark prize notice as seen.');
                }
                overlay.remove();
            } catch (error) {
                console.error('Could not acknowledge leaderboard prize popup:', error);
                message.textContent = 'Your prize has been credited. Please try again to close this notice.';
            }
        });
        dialog.append(title, message, close);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);
    } catch (error) {
        console.error('Could not load winner congratulations popup:', error);
    }
}

function syncLeaderboardWinnerBalance(balance, userId) {
    const updatedBalance = Number(balance);
    if (!Number.isFinite(updatedBalance) || userId == null) return;
    let updatedCurrentUser = false;
    let updatedLocalUser = false;
    for (const [storage, isLocal] of [[sessionStorage, false], [localStorage, true]]) {
        try {
            const user = JSON.parse(storage.getItem('currentUser') || '{}');
            if (user && String(user.id) === String(userId)) {
                user.balance = updatedBalance;
                storage.setItem('currentUser', JSON.stringify(user));
                updatedCurrentUser = true;
                if (isLocal) updatedLocalUser = true;
            }
        } catch (error) {
            console.warn('Could not update the saved wallet balance:', error);
        }
    }
    if (!updatedCurrentUser) return;
    if (window.universalWallet) {
        window.universalWallet.balance = updatedBalance;
        window.universalWallet.initialized = true;
        if (typeof window.universalWallet.updateAllDisplays === 'function') {
            window.universalWallet.updateAllDisplays();
        }
    }
    if (updatedLocalUser) window.dispatchEvent(new Event('walletUpdated'));
}

// Reset leaderboards (called at midnight)
function resetLeaderboards() {
    console.log('🔄 Leaderboards reset!');
    fetchLeaderboardData();
    showNotification('🔄 Leaderboards have been reset for a new day!');
}

// Update statistics
function updateStats() {
    const stakeBoards = Object.entries(leaderboardDataByStake);
    const totalGames = stakeBoards.reduce((sum, [, players]) =>
        sum + players.reduce((stakeGames, player) => stakeGames + (Number(player.games) || 0), 0), 0);
    const activePlayers = stakeBoards.reduce((sum, [, players]) => sum + players.length, 0);
    const totalWinners = stakeBoards.reduce((sum, [, players]) =>
        sum + players.reduce((stakeWins, player) => stakeWins + (Number(player.wins) || 0), 0), 0);
    const totalPrizes = stakeBoards.reduce((sum, [stake, players]) =>
        sum + players.reduce((stakePrizes, player) =>
            stakePrizes + (Number(player.wins) || 0) * Number(stake), 0), 0);
    
    // Update UI
    const totalGamesEl = document.getElementById('totalGames');
    const activePlayersEl = document.getElementById('activePlayers');
    const totalWinnersEl = document.getElementById('totalWinners');
    const totalPrizesEl = document.getElementById('totalPrizes');
    
    if (totalGamesEl) totalGamesEl.textContent = totalGames.toLocaleString();
    if (activePlayersEl) activePlayersEl.textContent = activePlayers;
    if (totalWinnersEl) totalWinnersEl.textContent = totalWinners;
    if (totalPrizesEl) totalPrizesEl.textContent = totalPrizes.toLocaleString() + ' ETB';
}

// Show notification
function showNotification(message) {
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 100px;
        right: 20px;
        background: linear-gradient(135deg, #FFD700, #FFA500);
        color: #000;
        padding: 20px 30px;
        border-radius: 12px;
        font-weight: bold;
        font-size: 1rem;
        z-index: 10000;
        box-shadow: 0 10px 40px rgba(255, 215, 0, 0.5);
        animation: slideInRight 0.5s ease;
    `;
    notification.textContent = message;
    
    document.body.appendChild(notification);
    
    setTimeout(() => {
        notification.style.animation = 'slideOutRight 0.5s ease';
        setTimeout(() => {
            document.body.removeChild(notification);
        }, 500);
    }, 5000);
}

// Add animations
const style = document.createElement('style');
style.textContent = `
    @keyframes slideInRight {
        from {
            transform: translateX(400px);
            opacity: 0;
        }
        to {
            transform: translateX(0);
            opacity: 1;
        }
    }
    
    @keyframes slideOutRight {
        from {
            transform: translateX(0);
            opacity: 1;
        }
        to {
            transform: translateX(400px);
            opacity: 0;
        }
    }
`;
document.head.appendChild(style);

// Initialize on page load
function initializeLeaderboardPage() {
    const grid = document.querySelector('.leaderboards-grid');
    if (!grid || initializedLeaderboardGrid === grid) return;
    initializedLeaderboardGrid = grid;
    window.leaderboardPageInitialized = true;
    console.log('✅ Leaderboard page initialized');
    startCountdown();
    fetchLeaderboardData();
    startLeaderboardAutoRefresh();
}
window.initializeLeaderboardPage = initializeLeaderboardPage;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeLeaderboardPage, { once: true });
} else {
    initializeLeaderboardPage();
}

// API Integration Functions (for production)

// Add new win to leaderboard
function addWinToLeaderboard(username, stake) {
    const stakeValue = Number(stake);
    const leaderboard = leaderboardDataByStake[stakeValue] || [];
    const player = leaderboard.find(p => p.username === username);
    
    if (player) {
        player.wins += 1;
        player.games += 1;
        player.winRate = Math.round((player.wins / player.games) * 100);
    } else {
        // New player
        leaderboard.push({
            rank: leaderboard.length + 1,
            username: username,
            wins: 1,
            games: 1,
            winRate: 100
        });
    }
    
    // Re-sort and update ranks
    leaderboard.sort((a, b) => b.wins - a.wins);
    leaderboard.forEach((player, index) => {
        player.rank = index + 1;
    });
    
    leaderboardDataByStake[stakeValue] = leaderboard.slice(0, leaderboardSettings.maxPlayersShown);
    if (stakeValue === 10) leaderboard10ETB = leaderboardDataByStake[stakeValue];
    if (stakeValue === 20) leaderboard20ETB = leaderboardDataByStake[stakeValue];
    if (stakeValue === 100) leaderboard100ETB = leaderboardDataByStake[stakeValue];
    renderLeaderboard(`leaderboardStake${stakeValue}`, leaderboardDataByStake[stakeValue]);
    
    updateStats();
}

// Export for use in other scripts
window.leaderboardAPI = {
    addWin: addWinToLeaderboard,
    refresh: fetchLeaderboardData,
    get10ETB: () => leaderboard10ETB,
    get20ETB: () => leaderboard20ETB,
    get100ETB: () => leaderboard100ETB
};

console.log('✅ Leaderboard scripts loaded successfully');
