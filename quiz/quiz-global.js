(function () {
    const button = document.getElementById('quizPlayButton');
    const status = document.getElementById('quizPlayBarStatus');
    const title = document.getElementById('quizPlayBarTitle');
    const barContent = document.getElementById('quizBonusBarContent');
    const betslipButton = document.getElementById('quizBetslipButton');
    const betslipLabel = document.getElementById('quizBetslipLabel');
    const betslipCount = document.getElementById('quizBetslipCount');
    if (!button || !status || !title) return;

    let eventState = null;
    let attempt = null;
    let loading = false;
    let language = localStorage.getItem('selectedLanguage') ||
        localStorage.getItem('siteLanguage') || 'en';

    const strings = {
        en: {
            title: 'Quiz Bonus · የጥያቄ ሽልማት',
            loading: 'Checking availability…',
            active: 'LIVE NOW',
            openUntilStopped: 'Open until stopped · unlimited plays',
            upcoming: 'UPCOMING',
            ended: 'EVENT ENDED',
            disabled: 'NOT AVAILABLE',
            starts: value => `Starts in ${value}`,
            closes: value => `Closes in ${value}`,
            daysShort: 'd',
            hoursShort: 'h',
            questions: count => `${count} questions`,
            question: (number, count) => `Question ${number} of ${count}`,
            play: 'Play quiz',
            continue: 'Continue quiz',
            signIn: 'Sign in to play',
            already: 'Already played',
            unavailable: 'Quiz unavailable',
            error: 'Quiz availability could not be loaded.',
            betslip: 'Betslip',
            barLabel: 'Quiz event play controls'
        },
        am: {
            title: 'Quiz Bonus · የጥያቄ ሽልማት',
            loading: 'መጫወት ይቻላል ወይ በመፈተሽ ላይ…',
            active: 'አሁን ክፍት ነው',
            openUntilStopped: 'አስተዳዳሪው እስኪያቆመው ድረስ ክፍት ነው · ያልተገደበ ጨዋታ',
            upcoming: 'በቅርቡ',
            ended: 'ዝግጅቱ አልቋል',
            disabled: 'አሁን አይገኝም',
            starts: value => `ይከፈታል በ ${value}`,
            closes: value => `ይዘጋል በ ${value}`,
            daysShort: 'ቀን',
            hoursShort: 'ሰ',
            questions: count => `${count} ጥያቄዎች`,
            question: (number, count) => `ጥያቄ ${number} ከ ${count}`,
            play: 'ጥያቄውን ይጫወቱ',
            continue: 'ጨዋታውን ይቀጥሉ',
            signIn: 'ለመጫወት ይግቡ',
            already: 'ተጫውተዋል',
            unavailable: 'ጥያቄው አይገኝም',
            error: 'የጥያቄ መጫወት ሁኔታን መጫን አልተቻለም።',
            betslip: 'የውርርድ ዝርዝር',
            barLabel: 'የጥያቄ ዝግጅት መጫወቻ ቁጥጥሮች'
        }
    };

    function text(key) {
        return strings[language][key];
    }

    function token() {
        return sessionStorage.getItem('appSessionToken') ||
            localStorage.getItem('appSessionToken') || '';
    }

    function routePath() {
        return (window.location.hash.slice(1).split('?')[0].replace(/\/+$/, '') || '/');
    }

    function openCurrentGameBetslip() {
        const path = routePath();
        if (path === '/sport-prediction') {
            if (window.sportPredictionApp && typeof window.sportPredictionApp.openSlip === 'function') {
                window.sportPredictionApp.openSlip('open');
            } else {
                console.error('The Sport Prediction betslip could not be opened.');
            }
            return true;
        }

        if (path === '/sportbet') {
            const rightbar = document.querySelector('.sb-rightbar');
            if (!rightbar) {
                console.error('The Sport Bet betslip could not be found.');
                return true;
            }
            if (window.matchMedia('(max-width: 768px)').matches &&
                !rightbar.classList.contains('is-mobile-open')) {
                const toggle = document.getElementById('sbSlipToggle');
                if (!toggle) {
                    console.error('The Sport Bet betslip control could not be found.');
                    return true;
                }
                toggle.click();
            }
            rightbar.scrollIntoView({ block: 'nearest' });
            return true;
        }

        const gameSlipButtons = {
            '/virtual-football': ['vfSlipCircle', 'vfBetOverlay'],
            '/spin-win-vr': ['svSlipCircle', 'svBetOverlay']
        };
        const gameSlip = gameSlipButtons[path];
        if (!gameSlip) return false;

        const [buttonId, overlayId] = gameSlip;
        const slipButton = document.getElementById(buttonId);
        const overlay = document.getElementById(overlayId);
        if (!slipButton || !overlay) {
            console.error(`The ${path} betslip could not be found.`);
            return true;
        }
        if (overlay.hidden) slipButton.click();
        return true;
    }

    function currentBetslipCount() {
        const path = routePath();
        const countIds = {
            '/sport-prediction': 'spCircleBadge',
            '/sportbet': 'sbBetCount',
            '/virtual-football': 'vfCircleBadge',
            '/spin-win-vr': 'svCircleBadge'
        };
        const countElement = document.getElementById(countIds[path]);
        if (!countElement) return 0;
        const count = Number.parseInt(countElement.textContent, 10);
        return Number.isFinite(count) ? count : 0;
    }

    function updateBetslipCount() {
        const count = currentBetslipCount();
        [betslipCount, document.getElementById('siteMobileBetSlipCount')].forEach(element => {
            if (!element) return;
            element.textContent = String(count);
            element.hidden = count === 0;
        });
        if (betslipButton) {
            const label = text('betslip');
            betslipButton.setAttribute('aria-label', `${label}, ${count}`);
            betslipButton.title = `${label}, ${count}`;
        }
    }

    function onQuizPage() {
        return routePath() === '/quiz';
    }

    function countdown(target) {
        const remaining = Math.max(0, new Date(target).getTime() - Date.now());
        const seconds = Math.floor(remaining / 1000);
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const rest = seconds % 60;
        return days
            ? `${days} ${text('daysShort')} ${hours} ${text('hoursShort')}`
            : `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
    }

    function render() {
        if (betslipButton) {
            if (betslipLabel) betslipLabel.textContent = text('betslip');
        }
        updateBetslipCount();
        const playBar = document.querySelector('.quiz-play-bar');
        if (playBar) playBar.setAttribute('aria-label', text('barLabel'));
        const showQuizControls = !eventState || eventState.show_play_bar !== false || onQuizPage();
        if (barContent) barContent.hidden = !showQuizControls;
        button.hidden = !showQuizControls;
        if (playBar) playBar.classList.toggle('quiz-bonus-controls-hidden', !showQuizControls);
        if (onQuizPage()) return;
        title.textContent = text('title');
        button.disabled = true;
        button.textContent = text('unavailable');

        if (!eventState) {
            status.textContent = text('loading');
            return;
        }

        const activeAttempt = attempt && attempt.status === 'in_progress';
        const alreadyPlayed = attempt && attempt.status === 'completed';
        if (activeAttempt) {
            status.textContent = text('question')(
                Number(attempt.current_index) + 1,
                attempt.question_count
            );
            button.disabled = false;
            button.textContent = text('continue');
            return;
        }
        if (alreadyPlayed) {
            status.textContent = text('already');
            button.textContent = text('already');
            return;
        }
        if (eventState.status === 'active') {
            button.disabled = false;
            button.textContent = token() ? text('play') : text('signIn');
            if (eventState.non_stop_enabled) {
                status.textContent = text('openUntilStopped');
            } else if (eventState.closes_at) {
                status.textContent = `${text('questions')(eventState.question_count)} · ${text('closes')(countdown(eventState.closes_at))}`;
            } else {
                status.textContent = text('active');
            }
            return;
        }
        if (eventState.status === 'upcoming' && eventState.next_at) {
            status.textContent = text('starts')(countdown(eventState.next_at));
            button.textContent = text('unavailable');
            return;
        }
        status.textContent = eventState.status === 'ended' ? text('ended') : text('disabled');
    }

    async function loadEvent() {
        if (loading || onQuizPage()) return;
        loading = true;
        try {
            const headers = {};
            if (token()) headers.Authorization = `Bearer ${token()}`;
            const response = await fetch('/api/quiz-bonus/event', {
                cache: 'no-store',
                headers
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || `Request failed (${response.status})`);
            }
            if (onQuizPage()) return;
            eventState = result.event;
            attempt = result.attempt || null;
            render();
        } catch (error) {
            console.error('Could not load global Quiz Bonus status:', error);
            if (!onQuizPage()) {
                eventState = null;
                attempt = null;
                status.textContent = text('error');
                button.disabled = true;
                button.textContent = text('unavailable');
            }
        } finally {
            loading = false;
        }
    }

    function navigateToQuiz() {
        if (onQuizPage()) return;
        sessionStorage.setItem('quizBonusPlayRequested', '1');
        if (window.router && typeof window.router.navigate === 'function') {
            window.router.navigate('/quiz');
        } else {
            window.location.hash = '/quiz';
        }
    }

    function refreshLanguage(event) {
        const requested = event && event.detail && event.detail.language;
        language = requested === 'am' ? 'am' : requested === 'en' ? 'en' :
            (localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage')) === 'am' ? 'am' : 'en';
        render();
    }

    function routeChanged() {
        render();
        if (!onQuizPage()) loadEvent();
    }

    button.addEventListener('click', navigateToQuiz);
    if (betslipButton) {
        betslipButton.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (openCurrentGameBetslip()) return;
            const shellBetslipButton = document.getElementById('siteMobileBetSlipBtn');
            if (!shellBetslipButton) {
                console.error('The Sport Prediction betslip action is unavailable.');
                return;
            }
            shellBetslipButton.click();
        });
    }
    window.addEventListener('languageChanged', refreshLanguage);
    window.addEventListener('hashchange', routeChanged);
    window.addEventListener('pageLoaded', routeChanged);
    window.setInterval(() => {
        render();
    }, 1000);
    window.setInterval(loadEvent, 30000);
    render();
    loadEvent();
})();
