(() => {
    const palette = ['#d62828', '#1d6f42', '#2541b2', '#a3298b', '#d47700', '#187c92', '#8e3b18', '#5456a8',
        '#a7194b', '#287a58', '#904baf', '#a46c14', '#236c9a', '#8c2930', '#447b24', '#59418c'];
    const rewardUnits = {
        balance: 'ETB',
        cash: 'ETB',
        money: 'ETB',
        etb: 'ETB',
        bonus: 'ETB bonus',
        coins: 'coins',
        try_again: 'Try again'
    };
    let gameState = null;
    let spinning = false;
    let wheelRotation = 0;

    function sessionToken() {
        return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    }

    function escapeHTML(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function formatAmount(value, type) {
        const amount = Number(value) || 0;
        return amount.toLocaleString(undefined, {
            minimumFractionDigits: ['balance', 'cash', 'money', 'etb', 'bonus'].includes(type) ? 2 : 0,
            maximumFractionDigits: 2
        });
    }

    function rewardSummary(rewards) {
        return (rewards || []).map(reward => {
            const type = String(reward.type || '').toLowerCase();
            return type === 'try_again'
                ? 'Try again'
                : `${formatAmount(reward.amount, type)} ${rewardUnits[type] || reward.type}`;
        }).join(' + ');
    }

    function polarPoint(angle, radius) {
        const radians = (angle - 90) * Math.PI / 180;
        return { x: 200 + radius * Math.cos(radians), y: 200 + radius * Math.sin(radians) };
    }

    function drawWheel(segments) {
        const wheel = document.getElementById('free-spin-wheel');
        if (!wheel) return;
        const safeSegments = Array.isArray(segments) ? segments : [];
        const totalWeight = safeSegments.reduce((sum, segment) => sum + Number(segment.weight || 0), 0);
        if (!safeSegments.length || totalWeight <= 0) {
            wheel.innerHTML = '';
            return;
        }
        let currentAngle = 0;
        const content = safeSegments.map((segment, index) => {
            const slice = Number(segment.weight) / totalWeight * 360;
            const start = polarPoint(currentAngle, 184);
            const end = polarPoint(currentAngle + slice, 184);
            const largeArc = slice > 180 ? 1 : 0;
            const path = `<path d="M 200 200 L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A 184 184 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z" fill="${palette[index % palette.length]}"></path>`;
            const midpoint = currentAngle + slice / 2;
            const labelPoint = polarPoint(midpoint, 128);
            const label = escapeHTML(segment.label).slice(0, 24);
            const text = `<text x="${labelPoint.x.toFixed(2)}" y="${labelPoint.y.toFixed(2)}" transform="rotate(${midpoint}, ${labelPoint.x.toFixed(2)}, ${labelPoint.y.toFixed(2)})" fill="${readThemeColor('--theme-text', '#fff')}">${label}</text>`;
            currentAngle += slice;
            return path + text;
        }).join('');
        wheel.innerHTML = `${content}<circle class="free-spin-wheel-center" cx="200" cy="200" r="31"></circle><text class="free-spin-wheel-center-label" x="200" y="200">SPIN</text>`;
    }

    function renderRules(rules, enabled) {
        const container = document.getElementById('free-spin-rules');
        if (!container) return;
        const available = (rules || []).filter(rule => rule.enabled);
        if (!enabled) {
            container.innerHTML = '<div class="free-spin-disabled">Free Spin is not active right now. Check back later!</div>';
            return;
        }
        if (!available.length) {
            container.innerHTML = '<div class="free-spin-disabled">There are no active earning requirements right now.</div>';
            return;
        }
        container.innerHTML = available.map(rule => {
            const threshold = Number(rule.threshold) || 0;
            const progress = Number(rule.progress) || 0;
            const left = Math.max(0, Number(rule.remaining) || 0);
            const unit = rule.key === 'gift' ? 'gift claim(s)' : 'ETB';
            const currentProgress = Math.min(progress, threshold);
            return `<div class="free-spin-rule-card">
                <span>${escapeHTML(rule.label)}<small>Every ${formatAmount(threshold, rule.key === 'gift' ? 'count' : 'balance')} ${unit} awards ${Number(rule.spins)} spin(s)</small></span>
                <span class="free-spin-rule-progress">${formatAmount(currentProgress, rule.key === 'gift' ? 'count' : 'balance')} / ${formatAmount(threshold, rule.key === 'gift' ? 'count' : 'balance')}<small>${formatAmount(left, rule.key === 'gift' ? 'count' : 'balance')} to go</small></span>
            </div>`;
        }).join('');
    }

    function renderPrizes(segments) {
        const container = document.getElementById('free-spin-prizes');
        if (!container) return;
        container.innerHTML = (segments || []).map(segment =>
            `<div class="free-spin-prize"><span>${escapeHTML(segment.label)}<small>${escapeHTML(rewardSummary(segment.rewards))}</small></span><strong>${Number(segment.weight)}%</strong></div>`
        ).join('') || '<p>No wheel prizes are currently configured.</p>';
        const total = (segments || []).reduce((sum, segment) => sum + Number(segment.weight || 0), 0);
        container.querySelectorAll('.free-spin-prize strong').forEach((item, index) => {
            const weight = Number((segments || [])[index].weight) || 0;
            item.textContent = `${(weight / total * 100).toFixed(1)}%`;
        });
    }

    function renderState(state, preserveMessage = false) {
        gameState = state;
        const spins = document.getElementById('free-spin-count');
        const button = document.getElementById('free-spin-button');
        const wheelWrap = document.getElementById('free-spin-wheel-wrap');
        const slots = document.getElementById('free-spin-slots');
        const useWheel = state.gameType === 'wheel';
        if (wheelWrap) wheelWrap.hidden = !useWheel;
        if (slots) slots.hidden = useWheel;
        if (spins) spins.textContent = Number(state.spinsAvailable) || 0;
        if (button && !spinning) {
            button.disabled = !state.enabled || Number(state.spinsAvailable) < 1;
            button.textContent = Number(state.spinsAvailable) > 0 ? 'SPIN NOW' : 'EARN A FREE SPIN';
        }
        drawWheel(state.segments);
        renderRules(state.rules, state.enabled);
        renderPrizes(state.segments);
        if (!preserveMessage) {
            if (!state.enabled) setMessage('Free Spin is currently unavailable.', 'info');
            else if (Number(state.spinsAvailable) < 1) setMessage('Complete an activity requirement to earn a spin.', 'info');
        }
    }

    function setMessage(message, kind = 'info') {
        const node = document.getElementById('free-spin-message');
        if (!node) return;
        node.textContent = message;
        node.dataset.kind = kind;
    }

    function readThemeColor(property, fallback) {
        return getComputedStyle(document.documentElement).getPropertyValue(property).trim() || fallback;
    }

    async function loadState() {
        const token = sessionToken();
        if (!token) {
            const button = document.getElementById('free-spin-button');
            if (button) {
                button.disabled = true;
                button.textContent = 'Sign in to play';
            }
            setMessage('Sign in to view your Free Spin balance and activity.', 'warning');
            return;
        }
        try {
            const response = await fetch('/api/free-spins/state', {
                cache: 'no-store',
                headers: { Authorization: `Bearer ${token}` }
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
            renderState(result);
        } catch (error) {
            console.error('Could not load Free Spin state:', error);
            setMessage(error.message || 'Could not load Free Spin status.', 'error');
        }
    }

    async function spin() {
        if (spinning || !gameState || !gameState.enabled || Number(gameState.spinsAvailable) < 1) return;
        const token = sessionToken();
        if (!token) return setMessage('Sign in to play Free Spin.', 'warning');
        const button = document.getElementById('free-spin-button');
        const wheel = document.getElementById('free-spin-wheel');
        const slots = document.getElementById('free-spin-slots');
        const slotSymbols = [0, 1, 2].map(index => document.getElementById(`free-spin-symbol-${index}`));
        const slotResult = document.getElementById('free-spin-slot-result');
        const requestKey = window.crypto && typeof window.crypto.randomUUID === 'function'
            ? window.crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
        spinning = true;
        if (button) {
            button.disabled = true;
            button.textContent = 'SPINNING…';
        }
        if (slots && gameState.gameType !== 'wheel') slots.classList.add('is-spinning');
        if (slotResult && gameState.gameType !== 'wheel') slotResult.textContent = 'The reels are rolling…';
        setMessage('Good luck! Your spin is being settled securely.', 'info');
        try {
            const response = await fetch('/api/free-spins/spin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ requestKey })
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);

            if (Array.isArray(result.segments) && result.gameType) {
                renderState({ ...gameState, gameType: result.gameType, segments: result.segments }, true);
            }
            const segment = gameState.segments[result.segmentIndex];
            if (!segment) throw new Error('The server returned an invalid Free Spin result.');
            if (gameState.gameType === 'wheel') {
                if (!wheel) throw new Error('The prize wheel is unavailable.');
                const totalWeight = gameState.segments.reduce((sum, item) => sum + Number(item.weight), 0);
                let angle = 0;
                for (let index = 0; index < result.segmentIndex; index += 1) {
                    angle += Number(gameState.segments[index].weight) / totalWeight * 360;
                }
                const slice = Number(segment.weight) / totalWeight * 360;
                const target = (360 - (angle + slice / 2) % 360) % 360;
                const adjustment = (target - wheelRotation % 360 + 360) % 360;
                wheelRotation += 5 * 360 + adjustment;
                wheel.style.transition = 'transform 5s cubic-bezier(.12,.72,.15,1)';
                wheel.style.transform = `rotate(${wheelRotation}deg)`;
                await new Promise(resolve => window.setTimeout(resolve, 5200));
            } else {
                const symbolMap = { balance: 'ETB', cash: 'ETB', money: 'ETB', etb: 'ETB', bonus: '🎁', coins: '🪙', try_again: '🔄' };
                const rewardType = String(segment.rewards[0] && segment.rewards[0].type || '').toLowerCase();
                const rewardSymbol = symbolMap[rewardType] || '🎉';
                await new Promise(resolve => window.setTimeout(resolve, 1600));
                if (slots) slots.classList.remove('is-spinning');
                slotSymbols.forEach(symbol => {
                    if (!symbol) return;
                    symbol.textContent = rewardSymbol;
                    symbol.classList.toggle('is-currency', rewardSymbol === 'ETB');
                });
                if (slotResult) slotResult.textContent = `${segment.label} — ${rewardSummary(segment.rewards)}`;
            }
            const awarded = rewardSummary(result.segment.rewards);
            setMessage(result.segment.rewards.every(reward => reward.type === 'try_again')
                ? 'Try again next time!'
                : `You won ${awarded}!`, 'success');
            renderState({
                ...gameState,
                spinsAvailable: result.spinsAvailable
            }, true);
            syncWalletBalances(result.balances);
            window.dispatchEvent(new Event('walletUpdated'));
        } catch (error) {
            console.error('Free Spin failed:', error);
            setMessage(error.message || 'Could not complete the spin. Please try again.', 'error');
            await loadState();
        } finally {
            spinning = false;
            if (slots) slots.classList.remove('is-spinning');
            if (button && button.isConnected) {
                button.disabled = !gameState || !gameState.enabled || Number(gameState.spinsAvailable) < 1;
                button.textContent = Number(gameState && gameState.spinsAvailable) > 0 ? 'SPIN NOW' : 'EARN A FREE SPIN';
            }
        }
    }

    function syncWalletBalances(balances) {
        if (!balances) return;
        for (const storage of [sessionStorage, localStorage]) {
            for (const key of ['currentUser', 'kasaGamesUser']) {
                try {
                    const user = JSON.parse(storage.getItem(key) || 'null');
                    if (!user) continue;
                    Object.assign(user, balances);
                    storage.setItem(key, JSON.stringify(user));
                } catch (error) {
                    console.warn(`Could not sync ${key} after Free Spin:`, error);
                }
            }
        }
        if (balances.balance !== undefined) {
            window.actualBalance = Number(balances.balance) || 0;
            if (window.universalWallet) window.universalWallet.setBalance(window.actualBalance);
        }
    }

    function initialize() {
        if (!document.getElementById('free-spin-page')) return;
        const button = document.getElementById('free-spin-button');
        if (button && button.dataset.bound !== 'true') {
            button.dataset.bound = 'true';
            button.addEventListener('click', spin);
        }
        loadState();
    }

    document.addEventListener('DOMContentLoaded', initialize);
    window.addEventListener('pageLoaded', event => {
        if (event.detail && event.detail.page === 'free-spin') initialize();
    });
})();
