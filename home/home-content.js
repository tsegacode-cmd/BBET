(function () {
    const existing = window.homeContentController;
    if (existing && typeof existing.destroy === 'function') existing.destroy();

    const ticker = document.getElementById('homePromotionTicker');
    const tickerTrack = document.getElementById('homePromotionTrack');
    const slider = document.getElementById('homeHeroSlider');
    const slidesContainer = document.getElementById('homeHeroSlides');
    const dotsContainer = document.getElementById('homeHeroDots');
    const slotMachineCard = document.querySelector('.home-game-card-slot-machine');
    const plinkoCard = document.querySelector('.home-game-card-plinko');
    let slotMachineSettingVisible = true;
    let plinkoSettingVisible = true;
    if (slotMachineCard) {
        fetch('/api/game-control/settings/slot-machine-casino', { cache: 'no-store' })
            .then(response => {
                if (!response.ok) throw new Error(`Game visibility request failed (${response.status})`);
                return response.json();
            })
            .then(data => {
                if (!data.success || !data.settings) throw new Error('Game visibility response was invalid.');
                slotMachineSettingVisible = data.settings.visible !== false;
                applySlotMachineCardVisibility();
            })
            .catch(error => console.warn('Could not load Slot Machine Casino visibility:', error));
    }
    if (plinkoCard) {
        fetch('/api/game-control/settings/plinko', { cache: 'no-store' })
            .then(response => {
                if (!response.ok) throw new Error(`Plinko visibility request failed (${response.status})`);
                return response.json();
            })
            .then(data => {
                if (!data.success || !data.settings) throw new Error('Plinko visibility response was invalid.');
                plinkoSettingVisible = data.settings.visible !== false;
                applyPlinkoCardVisibility();
            })
            .catch(error => console.warn('Could not load Plinko visibility:', error));
    }
    if (!ticker || !tickerTrack || !slider || !slidesContainer || !dotsContainer) return;

    let activeSlide = 0;
    let slideTimer = null;
    let controlsHideTimer = null;
    let slideElements = [];
    let dotButtons = [];
    let destroyed = false;

    function readLocalStorage(key) {
        try {
            return localStorage.getItem(key);
        } catch (error) {
            console.warn(`Could not read homepage setting "${key}":`, error);
            return null;
        }
    }

    function readVisibility() {
        const saved = readLocalStorage('cardVisibility');
        if (!saved) return {};
        try {
            const parsed = JSON.parse(saved);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (error) {
            console.warn('Could not parse homepage visibility settings:', error);
            return {};
        }
    }

    function applySlotMachineCardVisibility() {
        if (!slotMachineCard) return;
        const hidden = !slotMachineSettingVisible || readVisibility()['slot-machine-casino-card'] === false;
        slotMachineCard.hidden = hidden;
        slotMachineCard.style.display = hidden ? 'none' : '';
    }

    function applyPlinkoCardVisibility() {
        if (!plinkoCard) return;
        const hidden = !plinkoSettingVisible || readVisibility()['plinko-card'] === false;
        plinkoCard.hidden = hidden;
        plinkoCard.style.display = hidden ? 'none' : '';
    }

    function refreshVisibility() {
        const visibility = readVisibility();
        applySlotMachineCardVisibility();
        applyPlinkoCardVisibility();
        const showTicker = visibility['announcement-bar'] !== false;
        const showSlider = visibility['hero-banner'] !== false &&
            readLocalStorage('sliderEnabled') !== 'false' &&
            slideElements.length > 0;
        ticker.hidden = !showTicker || !tickerTrack.childElementCount;
        slider.hidden = !showSlider;
        slideElements.forEach((element, index) => {
            const video = element.querySelector('video');
            if (!video) return;
            if (showSlider && index === activeSlide) {
                const playAttempt = video.play();
                if (playAttempt && typeof playAttempt.catch === 'function') {
                    playAttempt.catch(error => {
                        if (error.name !== 'NotAllowedError') {
                            console.warn('Could not play homepage banner video:', error);
                        }
                    });
                }
            } else {
                video.pause();
            }
        });
    }

    function safeMediaUrl(value, allowImageData) {
        if (typeof value !== 'string' || !value.trim()) return '';
        const source = value.trim();
        if (allowImageData && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(source)) {
            return source;
        }
        try {
            const url = new URL(source, window.location.origin);
            return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
        } catch (error) {
            return '';
        }
    }

    function safeLink(value) {
        if (typeof value !== 'string' || !value.trim()) return '';
        const link = value.trim();
        if (link.startsWith('/') && !link.startsWith('//')) return link;
        if (link.startsWith('#')) return link;
        try {
            const url = new URL(link, window.location.origin);
            return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
        } catch (error) {
            return '';
        }
    }

    function slideAdjustment(value, min, max, fallback) {
        const number = Number(value);
        return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
    }

    function createSlide(slide, index, total) {
        const element = document.createElement('article');
        element.className = 'home-hero-slide';
        element.setAttribute('role', 'group');
        element.setAttribute('aria-label', `Banner ${index + 1} of ${total}`);
        element.setAttribute('aria-hidden', 'true');

        const videoUrl = safeMediaUrl(slide.video, false);
        const imageUrl = safeMediaUrl(slide.image, true);
        if (videoUrl) {
            const video = document.createElement('video');
            video.className = 'home-hero-media';
            video.src = videoUrl;
            video.muted = true;
            video.loop = true;
            video.autoplay = true;
            video.playsInline = true;
            video.preload = 'metadata';
            element.appendChild(video);
        } else if (imageUrl) {
            const backdrop = document.createElement('img');
            backdrop.className = 'home-hero-backdrop';
            backdrop.src = imageUrl;
            backdrop.alt = '';
            backdrop.setAttribute('aria-hidden', 'true');
            backdrop.loading = index === 0 ? 'eager' : 'lazy';
            element.appendChild(backdrop);

            const image = document.createElement('img');
            image.className = 'home-hero-media';
            image.src = imageUrl;
            image.alt = '';
            image.loading = index === 0 ? 'eager' : 'lazy';
            const scale = slideAdjustment(slide.image_scale, 100, 250, 100);
            const positionX = slideAdjustment(slide.image_position_x, 0, 100, 50);
            const positionY = slideAdjustment(slide.image_position_y, 0, 100, 50);
            const brightness = slideAdjustment(slide.image_brightness, 50, 150, 110);
            const contrast = slideAdjustment(slide.image_contrast, 50, 150, 110);
            const saturation = slideAdjustment(slide.image_saturation, 0, 200, 115);
            image.style.objectPosition = `${positionX}% ${positionY}%`;
            image.style.transform = `scale(${scale / 100})`;
            image.style.transformOrigin = 'center';
            image.style.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`;
            element.appendChild(image);
        }

        const copy = document.createElement('div');
        copy.className = 'home-hero-copy';
        if (slide.title) {
            const title = document.createElement('h2');
            title.textContent = String(slide.title);
            copy.appendChild(title);
        }
        if (slide.description) {
            const description = document.createElement('p');
            description.textContent = String(slide.description);
            copy.appendChild(description);
        }

        const href = safeLink(slide.button_link);
        if (href && slide.button_text && slide.button_link !== '#') {
            const link = document.createElement('a');
            link.className = 'home-hero-link';
            link.href = href;
            link.textContent = String(slide.button_text);
            if (/^https?:\/\//i.test(href) && new URL(href, window.location.origin).origin !== window.location.origin) {
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
            }
            copy.appendChild(link);
        }
        element.appendChild(copy);
        return element;
    }

    function showSlide(index) {
        if (!slideElements.length) return;
        activeSlide = (index + slideElements.length) % slideElements.length;
        slideElements.forEach((element, slideIndex) => {
            const isActive = slideIndex === activeSlide;
            element.classList.toggle('is-active', isActive);
            element.setAttribute('aria-hidden', String(!isActive));
            element.querySelectorAll('a').forEach(link => {
                link.tabIndex = isActive ? 0 : -1;
            });
            const video = element.querySelector('video');
            if (video) {
                if (isActive) {
                    const playAttempt = video.play();
                    if (playAttempt && typeof playAttempt.catch === 'function') {
                        playAttempt.catch(() => {});
                    }
                } else {
                    video.pause();
                }
            }
        });
        dotButtons.forEach((button, dotIndex) => {
            button.setAttribute('aria-current', String(dotIndex === activeSlide));
        });
    }

    function hideManualControls() {
        slider.classList.remove('controls-visible');
        if (controlsHideTimer) {
            window.clearTimeout(controlsHideTimer);
            controlsHideTimer = null;
        }
    }

    function showManualControls() {
        slider.classList.add('controls-visible');
        if (controlsHideTimer) window.clearTimeout(controlsHideTimer);
        controlsHideTimer = window.setTimeout(() => {
            controlsHideTimer = null;
            const activeElement = document.activeElement;
            const manualControlFocused = activeElement !== slider &&
                slider.contains(activeElement) &&
                activeElement.matches('.home-hero-control, .home-hero-dot');
            if (!manualControlFocused) {
                slider.classList.remove('controls-visible');
            }
        }, 4000);
    }

    function onSliderFocusOut(event) {
        if (!slider.contains(event.relatedTarget)) hideManualControls();
    }

    function renderSlides(slides) {
        slidesContainer.replaceChildren();
        dotsContainer.replaceChildren();
        hideManualControls();
        const orderedSlides = slides
            .filter(slide => slide && slide.status === 'active')
            .sort((left, right) => (Number(left.slide_order) || 0) - (Number(right.slide_order) || 0));
        slideElements = orderedSlides.map((slide, index) => createSlide(slide, index, orderedSlides.length));
        slideElements.forEach(element => slidesContainer.appendChild(element));

        dotButtons = orderedSlides.map((slide, index) => {
            const button = document.createElement('button');
            button.className = 'home-hero-dot';
            button.type = 'button';
            button.setAttribute('aria-label', `Show banner ${index + 1}`);
            button.addEventListener('click', () => showSlide(index));
            dotsContainer.appendChild(button);
            return button;
        });

        const multipleSlides = orderedSlides.length > 1;
        slider.querySelectorAll('.home-hero-control').forEach(button => {
            button.hidden = !multipleSlides;
        });
        dotsContainer.hidden = !multipleSlides;
        activeSlide = 0;
        refreshVisibility();
        if (orderedSlides.length) showSlide(0);
        if (multipleSlides) {
            slideTimer = window.setInterval(() => showSlide(activeSlide + 1), 7000);
        }
    }

    function renderTicker(promotions, leaderboardUpdates, homeSettings) {
        tickerTrack.replaceChildren();
        const configuredDuration = Number(homeSettings && homeSettings.homeTickerDurationSeconds);
        const durationSeconds = Number.isFinite(configuredDuration)
            ? Math.min(90, Math.max(8, configuredDuration))
            : 28;
        ticker.style.setProperty('--home-promotion-scroll-duration', `${durationSeconds}s`);
        const scrollingPromotions = promotions.filter(promotion =>
            promotion && (promotion.type === 'scrolling' || promotion.type === 'both')
        );
        const messages = scrollingPromotions.map(promotion => ({
            title: String(promotion.title || '').trim(),
            message: String(promotion.message || '').split('{{link}}')
                .join(String(promotion.message_link_text || '')).trim(),
            href: safeLink(promotion.button_link) || '/index.html#/promotions',
            background: promotion.scrolling_background_color,
            color: promotion.scrolling_text_color
        }));
        (leaderboardUpdates || []).forEach(update => messages.push(update));
        if (!messages.length) {
            refreshVisibility();
            return;
        }

        const loop = document.createElement('div');
        loop.className = 'home-promotion-loop';
        messages.forEach(item => {
            const message = document.createElement('a');
            message.className = 'home-promotion-message';
            message.href = item.href;
            message.textContent = [item.title, item.message].filter(Boolean).join(' — ');
            if (/^#[0-9a-f]{6}$/i.test(item.background || '')) {
                message.style.setProperty('--promotion-ticker-bg', item.background);
            }
            if (/^#[0-9a-f]{6}$/i.test(item.color || '')) {
                message.style.setProperty('--promotion-ticker-color', item.color);
            }
            loop.appendChild(message);
        });
        tickerTrack.append(loop, loop.cloneNode(true));
        tickerTrack.lastElementChild.setAttribute('aria-hidden', 'true');
        tickerTrack.lastElementChild.querySelectorAll('a').forEach(link => { link.tabIndex = -1; });
        refreshVisibility();
    }

    async function loadPromotions() {
        try {
            const promotionsResponse = await fetch('/api/promotions', { cache: 'no-store' });
            const promotionsResult = await promotionsResponse.json();
            if (!promotionsResponse.ok || !promotionsResult.success || !Array.isArray(promotionsResult.data)) {
                throw new Error(promotionsResult.error || `Promotion request failed (HTTP ${promotionsResponse.status}).`);
            }
            const loadLeaderboardData = async url => {
                try {
                    const response = await fetch(url, { cache: 'no-store' });
                    const result = await response.json();
                    if (!response.ok || !result.success) {
                        throw new Error(result.error || `Request failed (HTTP ${response.status}).`);
                    }
                    return result.data;
                } catch (error) {
                    console.error(`Unable to load ${url} for the homepage ticker:`, error);
                    return null;
                }
            };
            const [homeSettings, settings, announcementData, winnerData] = await Promise.all([
                loadLeaderboardData('/api/site-settings'),
                loadLeaderboardData('/api/leaderboard/settings'),
                loadLeaderboardData('/api/leaderboard/announcements'),
                loadLeaderboardData('/api/leaderboard/winners')
            ]);
            const leaderboardUpdates = [];
            const showLeaderboardTicker = Boolean(homeSettings && homeSettings.homeShowLeaderboardTicker === true);
            const showPrizePool = showLeaderboardTicker && homeSettings.homeShowLeaderboardPrizePool !== false;
            const showLeaderboardStats = showLeaderboardTicker && homeSettings.homeShowLeaderboardStats !== false;
            if (settings && showPrizePool) {
                const enabled = Number(settings.leaderboard_enabled) === 1 || settings.leaderboard_enabled === true;
                const pool = (Array.isArray(settings.stakes) ? settings.stakes : [])
                    .filter(stake => stake.enabled)
                    .reduce((sum, stake) => sum + (Number(stake.current_prize_pool ?? stake.prize_pool) || 0), 0);
                leaderboardUpdates.push({
                    title: `🏆 Leaderboard ${enabled ? 'LIVE' : 'OFF'}`,
                    message: enabled ? `Current prize pool: ${pool.toLocaleString()} ETB` : 'Leaderboard is currently paused.',
                    href: '/index.html#/leaderboard'
                });
            }

            const announcements = Array.isArray(announcementData)
                ? announcementData
                : [];
            const winners = Array.isArray(winnerData)
                ? winnerData
                : [];
            const recentAward = announcements
                .flatMap(announcement => announcement.winners || [])
                .sort((left, right) => (Number(right.amount) || 0) - (Number(left.amount) || 0))[0];
            const settledAward = winners
                .flatMap(settlement => settlement.winners || [])
                .sort((left, right) => (Number(right.amount) || 0) - (Number(left.amount) || 0))[0];
            const highestAward = [recentAward, settledAward]
                .filter(Boolean)
                .sort((left, right) => (Number(right.amount) || 0) - (Number(left.amount) || 0))[0];
            if (showLeaderboardStats && announcements.length) {
                const latest = announcements[0];
                leaderboardUpdates.push({
                    title: '🎉 Latest leaderboard win',
                    message: `${latest.message}${highestAward ? ` · Biggest recent prize: ${highestAward.amount.toLocaleString()} ETB${highestAward.username ? ` to ${highestAward.username}` : ''}` : ''}`,
                    href: '/index.html#/leaderboard'
                });
            } else if (showLeaderboardStats && highestAward) {
                leaderboardUpdates.push({
                    title: '🎉 Biggest recent leaderboard prize',
                    message: `${Number(highestAward.amount).toLocaleString()} ETB${highestAward.username ? ` won by ${highestAward.username}` : ''}`,
                    href: '/index.html#/leaderboard'
                });
            }
            renderTicker(promotionsResult.data, leaderboardUpdates, homeSettings);
        } catch (error) {
            console.error('Unable to load homepage scrolling promotions:', error);
        }
    }

    async function loadSlides() {
        try {
            const response = await fetch('/api/slides', { cache: 'no-store' });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.data)) {
                throw new Error(result.error || `Banner request failed (HTTP ${response.status}).`);
            }
            renderSlides(result.data);
        } catch (error) {
            console.error('Unable to load homepage banner slides:', error);
        }
    }

    function destroy() {
        if (destroyed) return;
        destroyed = true;
        if (slideTimer) window.clearInterval(slideTimer);
        if (controlsHideTimer) window.clearTimeout(controlsHideTimer);
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('cardVisibilityChanged', refreshVisibility);
        window.removeEventListener('pageUnload', onPageUnload);
        window.removeEventListener('promotionPublished', onPromotionPublished);
        slider.removeEventListener('click', showManualControls);
        slider.removeEventListener('focusin', showManualControls);
        slider.removeEventListener('focusout', onSliderFocusOut);
        slider.removeEventListener('keydown', showManualControls);
    }

    function onStorage(event) {
        if (event.key === 'sliderEnabled' || event.key === 'cardVisibility') refreshVisibility();
        if (event.key === 'promotionPublishedAt' || event.key === 'siteBrandSettingsPublishedAt') loadPromotions();
    }

    function onPromotionPublished() {
        loadPromotions();
    }

    function onPageUnload() {
        destroy();
    }

    slider.querySelector('.home-hero-previous').addEventListener('click', () => showSlide(activeSlide - 1));
    slider.querySelector('.home-hero-next').addEventListener('click', () => showSlide(activeSlide + 1));
    slider.addEventListener('click', showManualControls);
    slider.addEventListener('focusin', showManualControls);
    slider.addEventListener('focusout', onSliderFocusOut);
    slider.addEventListener('keydown', showManualControls);
    window.addEventListener('storage', onStorage);
    window.addEventListener('cardVisibilityChanged', refreshVisibility);
    window.addEventListener('promotionPublished', onPromotionPublished);
    window.addEventListener('pageUnload', onPageUnload, { once: true });
    const tickerRefreshTimer = window.setInterval(loadPromotions, 60000);

    window.homeContentController = {
        destroy: function() {
            window.clearInterval(tickerRefreshTimer);
            destroy();
        }
    };
    refreshVisibility();
    loadPromotions();
    loadSlides();
})();
