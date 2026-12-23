(function () {
    const statusBar = document.createElement('section');
    statusBar.className = 'lucky-global-tv';
    statusBar.hidden = true;
    statusBar.setAttribute('role', 'button');
    statusBar.setAttribute('aria-live', 'polite');
    statusBar.setAttribute('tabindex', '0');
    statusBar.setAttribute('aria-haspopup', 'dialog');
    statusBar.setAttribute('aria-label', 'Tap to open the live Lucky draw and winner TV');
    statusBar.innerHTML = `
        <img class="lucky-global-tv__logo" src="/media/logo22.png" alt="">
        <span class="lucky-global-tv__indicator"><i aria-hidden="true"></i><b></b></span>
        <div class="lucky-global-tv__copy">
            <span class="lucky-global-tv__eyebrow"></span>
            <strong class="lucky-global-tv__message"></strong>
        </div>
        <span class="lucky-global-tv__ticket" hidden></span>
        <span class="lucky-global-tv__tap-cue" aria-hidden="true">👆</span>
    `;
    document.body.prepend(statusBar);

    const liveDialog = document.createElement('dialog');
    liveDialog.className = 'lucky-global-tv-dialog';
    liveDialog.setAttribute('aria-labelledby', 'luckyGlobalDialogTitle');
    liveDialog.innerHTML = `
        <div class="lucky-global-tv-dialog__header">
            <span class="lucky-global-tv-dialog__badge"><i aria-hidden="true"></i> LIVE LUCKY TV</span>
            <button class="lucky-global-tv-dialog__close" type="button" aria-label="Close live Lucky TV">&times;</button>
        </div>
        <div class="lucky-global-tv-dialog__content" aria-live="polite">
            <span class="lucky-global-tv-dialog__eyebrow"></span>
            <h2 id="luckyGlobalDialogTitle">Lucky draw broadcast</h2>
            <strong class="lucky-global-tv-dialog__winner"></strong>
            <span class="lucky-global-tv-dialog__ticket" hidden></span>
            <p class="lucky-global-tv-dialog__detail"></p>
        </div>
        <button class="lucky-global-tv-dialog__action" type="button">More / Book a ticket · ተጨማሪ / ትኬት ይግዙ</button>
    `;
    document.body.appendChild(liveDialog);

    const indicatorText = statusBar.querySelector('.lucky-global-tv__indicator b');
    const eyebrow = statusBar.querySelector('.lucky-global-tv__eyebrow');
    const message = statusBar.querySelector('.lucky-global-tv__message');
    const ticket = statusBar.querySelector('.lucky-global-tv__ticket');
    const dialogEyebrow = liveDialog.querySelector('.lucky-global-tv-dialog__eyebrow');
    const dialogTitle = liveDialog.querySelector('#luckyGlobalDialogTitle');
    const dialogWinner = liveDialog.querySelector('.lucky-global-tv-dialog__winner');
    const dialogTicket = liveDialog.querySelector('.lucky-global-tv-dialog__ticket');
    const dialogDetail = liveDialog.querySelector('.lucky-global-tv-dialog__detail');
    const dialogClose = liveDialog.querySelector('.lucky-global-tv-dialog__close');
    const dialogAction = liveDialog.querySelector('.lucky-global-tv-dialog__action');
    let currentDrawKey = '';
    let ticketNumbers = [];
    let ticketIndex = 0;
    let ticketTimer = null;
    let statusTimer = null;
    let eventSlides = [];
    let eventSlideIndex = 0;
    let eventSlideTimer = null;
    let eventSlideKey = '';

    function formatDrawName(draw) {
        return draw && draw.item_name ? draw.item_name : 'Lucky game';
    }

    function formatWinnerDetail(result) {
        if (result.item_type !== 'prize') return formatDrawName(result);
        const amount = Number(result.payout_amount) > 0
            ? Number(result.payout_amount)
            : Number(result.item_value);
        return Number.isFinite(amount) && amount > 0
            ? `${amount.toLocaleString()} ETB`
            : 'Cash prize';
    }

    function formatTicketNumber(number) {
        return String(number).padStart(8, '0');
    }

    function openLiveDialog() {
        if (!liveDialog.open) liveDialog.showModal();
        renderDialogSlide();
    }

    function renderDialogSlide() {
        const slide = eventSlides[eventSlideIndex];
        if (!slide) return;
        dialogEyebrow.textContent = slide.eyebrow;

        if (slide.type === 'draw') {
            const draw = slide.data;
            const drawing = draw.phase === 'drawing';
            const seconds = drawing
                ? Number(draw.auto_draw) === 1
                    ? Math.max(0, Math.ceil((Number(draw.drawing_started_at) + 30000 - Date.now()) / 1000))
                    : 0
                : Math.max(0, Math.ceil((Number(draw.countdown_ends_at) - Date.now()) / 1000));
            dialogTitle.textContent = drawing ? 'LIVE Lucky drawing' : 'Lucky draw countdown';
            dialogWinner.textContent = formatDrawName(draw);
            dialogTicket.hidden = !drawing || !ticketNumbers.length;
            dialogTicket.textContent = drawing && ticketNumbers.length
                ? formatTicketNumber(ticketNumbers[ticketIndex % ticketNumbers.length])
                : '';
            dialogDetail.textContent = drawing
                ? seconds > 0
                    ? `Root drawing machine is live. Automatic winner selection in ${seconds} seconds.`
                    : 'Root drawing machine is live. Watch the ticket numbers while the winner is selected.'
                : seconds > 0
                    ? `Draw starts in ${seconds} seconds.`
                    : Number(draw.auto_draw) === 1
                        ? 'The scheduled draw is starting now.'
                        : 'Countdown complete. Waiting for Root to start the draw.';
            return;
        }

        const result = slide.data;
        dialogTitle.textContent = 'Lucky winner';
        dialogWinner.textContent = `${result.winner_name || 'Lucky winner'} · Ticket #${formatTicketNumber(result.ticket_number || '')}`;
        dialogTicket.hidden = true;
        dialogTicket.textContent = '';
        dialogDetail.textContent = result.item_type === 'prize'
            ? `Winning amount: ${formatWinnerDetail(result)}`
            : `Physical prize: ${formatWinnerDetail(result)}`;
    }

    statusBar.addEventListener('click', openLiveDialog);
    statusBar.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openLiveDialog();
        }
    });
    dialogClose.addEventListener('click', () => liveDialog.close());
    dialogAction.addEventListener('click', event => {
        event.preventDefault();
        liveDialog.close();
        if (window.router && typeof window.router.navigate === 'function') {
            window.router.navigate('/lucky');
        } else {
            window.location.hash = '/lucky';
        }
    });
    liveDialog.addEventListener('click', event => {
        if (event.target === liveDialog) liveDialog.close();
    });

    function setEventSlides(slides) {
        const key = slides.map(slide => slide.key).join('|');
        const changed = eventSlideKey !== key;
        eventSlides = slides;
        if (changed) {
            eventSlideKey = key;
            eventSlideIndex = 0;
            if (eventSlideTimer) window.clearInterval(eventSlideTimer);
            eventSlideTimer = null;
        }
        if (eventSlideIndex >= eventSlides.length) eventSlideIndex = 0;

        renderCurrentSlide(changed);
        if (changed && eventSlides.length > 1) {
            eventSlideTimer = window.setInterval(() => {
                eventSlideIndex = (eventSlideIndex + 1) % eventSlides.length;
                renderCurrentSlide(true);
            }, 5000);
        }
        renderDialogSlide();
    }

    function renderCurrentSlide(animate) {
        const slide = eventSlides[eventSlideIndex];
        if (!slide) return;

        if (animate) {
            eyebrow.classList.remove('is-sliding');
            void eyebrow.offsetWidth;
            eyebrow.classList.add('is-sliding');
        }
        eyebrow.textContent = slide.eyebrow;

        if (slide.type === 'draw') {
            const draw = slide.data;
            const phase = draw.phase === 'drawing' ? 'drawing' : 'countdown';
            statusBar.classList.toggle('is-drawing', phase === 'drawing');
            statusBar.classList.remove('is-winner', 'is-winner-highlight', 'is-promotion');
            indicatorText.textContent = phase === 'drawing' ? 'LIVE DRAW' : 'DRAW COUNTDOWN';

            if (currentDrawKey !== slide.key) {
                stopTicketTicker();
                currentDrawKey = slide.key;
                if (phase === 'drawing') startTicketTicker(draw, slide.key);
            }

            if (phase === 'drawing') {
                const remaining = Number(draw.auto_draw) === 1
                    ? Math.max(0, Math.ceil((Number(draw.drawing_started_at) + 30000 - Date.now()) / 1000))
                    : 0;
                message.textContent = remaining > 0
                    ? `DRAW LIVE · Winner selection in ${remaining}s`
                    : 'DRAW LIVE · Watch the Lucky drawing machine';
            } else {
                const seconds = Math.max(0, Math.ceil((Number(draw.countdown_ends_at) - Date.now()) / 1000));
                message.textContent = seconds > 0
                    ? `LEFT TO DRAW · ${seconds} seconds`
                    : Number(draw.auto_draw) === 1
                        ? 'SCHEDULED DRAW · Starting now'
                        : 'PREPARED TO DRAW · Waiting for Root to start';
            }
            renderDialogSlide();
            return;
        }

        const result = slide.data;
        stopTicketTicker();
        currentDrawKey = slide.key;
        statusBar.classList.remove('is-drawing');
        statusBar.classList.add('is-winner');
        statusBar.classList.toggle('is-winner-highlight', Number(result.popup_expires_at) > Date.now());
        statusBar.classList.toggle('is-promotion', Number(result.popup_expires_at) <= Date.now());
        indicatorText.textContent = 'WINNER TV';
        message.textContent = `${result.winner_name || 'Lucky winner'} · Ticket #${formatTicketNumber(result.ticket_number || '')}`;
        ticket.hidden = true;
        ticket.textContent = '';
        renderDialogSlide();
    }

    function stopTicketTicker() {
        if (ticketTimer) {
            window.clearInterval(ticketTimer);
            ticketTimer = null;
        }
        ticketNumbers = [];
        ticket.hidden = true;
        ticket.textContent = '';
    }

    async function startTicketTicker(draw, drawKey) {
        stopTicketTicker();
        try {
            const response = await fetch(
                `/api/lucky/booked-tickets/${encodeURIComponent(draw.item_type)}/${encodeURIComponent(draw.item_id)}`,
                { cache: 'no-store' }
            );
            const data = await response.json();
            if (!response.ok || !data.success || !Array.isArray(data.data) || currentDrawKey !== drawKey) return;
            ticketNumbers = data.data.filter(number => Number.isFinite(Number(number))).map(Number);
            if (!ticketNumbers.length) return;

            ticket.hidden = false;
            ticketIndex = 0;
            const showNextTicket = () => {
                if (!ticketNumbers.length) return;
                ticket.textContent = formatTicketNumber(ticketNumbers[ticketIndex]);
                ticketIndex = (ticketIndex + 1) % ticketNumbers.length;
                renderDialogSlide();
            };
            showNextTicket();
            ticketTimer = window.setInterval(showNextTicket, 280);
        } catch (error) {
            console.warn('Could not load live Lucky draw tickets:', error);
        }
    }

    function setVisible(visible) {
        statusBar.hidden = !visible;
        document.body.classList.toggle('has-lucky-global-tv', visible);
    }

    let luckyBannerTitle = 'BAG AND DRINKING MONEY · የመጠጥ ቦርሳ እና ገንዘብ';

    async function loadLuckyBannerTitle() {
        try {
            const response = await fetch('/api/page-content/settings', { cache: 'no-store' });
            const data = await response.json();
            if (response.ok && data.success && data.data?.lucky_balance_label) {
                luckyBannerTitle = String(data.data.lucky_balance_label).trim();
            }
        } catch (error) {
            console.warn('[LUCKY TV] Could not load banner title:', error);
        }
    }

    function renderStatus(data) {
        const activeDraws = data && Array.isArray(data.activeDraws)
            ? data.activeDraws
            : data && data.activeDraw ? [data.activeDraw] : [];
        const latestResults = data && Array.isArray(data.latestResults)
            ? data.latestResults
            : data && data.latestResult ? [data.latestResult] : [];
        const slides = activeDraws.map(draw => {
            const phase = draw.phase === 'drawing' ? 'drawing' : 'countdown';
            return {
                key: `draw:${draw.item_type}:${draw.item_id}:${phase}`,
                type: 'draw',
                data: draw,
                eyebrow: `${luckyBannerTitle || 'BAG AND DRINKING MONEY'} · ${formatDrawName(draw)}`
            };
        }).concat(latestResults.map(result => {
            const detail = formatWinnerDetail(result);
            return {
                key: `winner:${result.completed_at || ''}:${result.item_type}:${result.item_id}:${result.ticket_number || ''}`,
                type: 'winner',
                data: result,
                eyebrow: `WINNER TV · ${detail} · የእድለኛ አሸናፊ ቲቪ`
            };
        }));

        if (slides.length) {
            setVisible(true);
            setEventSlides(slides);
        } else {
            stopTicketTicker();
            currentDrawKey = '';
            eventSlideKey = '';
            eventSlides = [];
            eventSlideIndex = 0;
            if (eventSlideTimer) {
                window.clearInterval(eventSlideTimer);
                eventSlideTimer = null;
            }
            setVisible(false);
            statusBar.classList.remove('is-drawing', 'is-winner', 'is-winner-highlight', 'is-promotion');
        }

        window.luckyDrawStatus = data || null;
        window.dispatchEvent(new CustomEvent('luckyDrawStatus', { detail: data || null }));
    }

    async function refreshStatus() {
        try {
            const response = await fetch('/api/lucky/draw-status', { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.message || `Lucky draw status request failed (HTTP ${response.status})`);
            }
            renderStatus(data.data);
        } catch (error) {
            console.warn('Could not refresh the Lucky draw status:', error);
        }
    }

    loadLuckyBannerTitle().finally(refreshStatus);
    statusTimer = window.setInterval(refreshStatus, 1000);
    window.setInterval(loadLuckyBannerTitle, 10000);
    window.addEventListener('pagehide', () => {
        stopTicketTicker();
        if (statusTimer) window.clearInterval(statusTimer);
        if (eventSlideTimer) window.clearInterval(eventSlideTimer);
    }, { once: true });
})();
