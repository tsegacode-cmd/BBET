(function () {
    const token = () => sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    const authHeaders = () => token() ? { Authorization: `Bearer ${token()}` } : {};
    const state = {
        event: null, attempt: null, currentQuestion: null, selectedAnswer: '',
        clock: null, refresh: null, answerClock: null, answerDeadline: 0,
        timeoutInFlight: false, language: 'en', lastAnswerResult: null, quizResult: null
    };
    const $ = id => document.getElementById(id);
    const strings = {
        en: {
            displayLanguage: 'Display language',
            eyebrow: 'QUIZ BONUS',
            instructionsTitle: 'How to play',
            prizeLabel: 'Full prize',
            prizeNote: 'Paid to your Bonus balance · prorated by correct answers',
            rulesTitle: 'How rewards work',
            rulesText: nonStop => `Answer every question. Your prize is split evenly across the quiz: each correct answer earns its share, and wrong answers earn nothing. For example, 1 correct answer out of 2 earns half the prize. ${nonStop ? 'You can play again while the non-stop event is open.' : 'One attempt is allowed per scheduled event.'}`,
            instructionText: nonStop => `Answer each question before its timer runs out. Correct answers earn an equal share of the prize; wrong or timed-out answers earn nothing. ${nonStop ? 'You may play again while the non-stop event is open.' : 'You get one attempt per event.'} Your current quiz is saved if you leave.`,
            startQuiz: 'Start quiz',
            unavailableBadge: 'UNAVAILABLE',
            checkBackSoon: 'Check back soon.',
            eventError: 'Could not load the quiz schedule. Please try again later.',
            startError: 'Could not start the quiz. Please try again.',
            nextQuestionError: 'Could not load the next question. Please try again.',
            submitError: 'Could not submit your answer. Please try again.',
            eventLoading: 'Checking event…',
            eventTitle: 'Quiz event',
            eventMessageLoading: 'Loading the current schedule…',
            playBarTitle: 'Quiz Bonus · የጥያቄ ሽልማት',
            playBarStatusLoading: 'Checking availability…',
            signInTitle: 'Sign in to continue',
            signInMessage: 'Please log in or create an account to play the quiz.',
            signInButton: 'Sign in',
            createAccount: 'Create account',
            cancelButton: 'Not now',
            yourAnswer: 'Your answer',
            questionRegion: 'Quiz event play controls',
            answerPlaceholder: 'Type your answer',
            difficulty: value => ({ easy: 'Easy', medium: 'Medium', hard: 'Hard', mixed: 'Mixed' }[value] || value),
            available: 'LIVE NOW', upcoming: 'UPCOMING', ended: 'EVENT ENDED', disabled: 'NOT AVAILABLE',
            openQuestion: 'Your quiz is ready', nextEvent: 'Next quiz event',
            activeMessage: count => `Answer ${count} question${count === 1 ? '' : 's'} before the timer ends. Earn up to ${money(state.event.prize_amount)}.`,
            upcomingMessage: 'The next quiz event is scheduled to open at the time shown.',
            endedMessage: 'This quiz event has expired. Check back when a new event is scheduled.',
            disabledMessage: 'There is no active quiz event right now. Please check back later.',
            starts: value => `Starts in ${value}`, closes: value => `Closes in ${value}`,
            daysShort: 'd', hoursShort: 'h', secondsShort: 's',
            nonStopOpen: 'Open until stopped',
            questions: count => `${count} questions`, play: 'Play quiz', continue: 'Continue quiz',
            unavailable: 'Quiz unavailable', loading: 'Opening…', inProgress: 'Quiz in progress',
            round: value => `Round ${value}`, question: (number, total) => `Question ${number} of ${total}`,
            correctCount: value => `${value} correct`, submit: 'Submit answer', next: 'Next question',
            enter: 'Your answer', correct: 'Correct!', wrong: answer => `Not quite. Correct answer: ${answer}.`,
            timedOut: answer => `Time expired. Correct answer: ${answer}.`,
            mustAnswer: 'Please choose or enter an answer.', completed: (correct, total) => `Completed · ${correct}/${total} correct`,
            already: 'Already played', unavailableError: 'Could not load event schedule.',
            resultWon: 'You earned a reward!', resultLost: 'Quiz complete',
            result: (correct, total, amount) => `${correct} of ${total} correct. ${amount > 0 ? `${money(amount)} was added to your Bonus balance.` : 'No correct answers, so no reward this time. Try again at the next event.'}`,
            continueButton: 'Continue', signIn: 'Sign in to play', tryAgain: 'Try again',
            meta: category => category === 'ethiopia' ? 'Ethiopia · Amharic' : 'World · English',
            roundInstructions: value => `You are starting Round ${value}. Questions will not repeat for you this year until the question bank is exhausted.`
        },
        am: {
            displayLanguage: 'የማሳያ ቋንቋ',
            eyebrow: 'የጥያቄ ሽልማት',
            instructionsTitle: 'እንዴት መጫወት እንደሚቻል',
            prizeLabel: 'ሙሉ ሽልማት',
            prizeNote: 'ወደ ቦነስ ቀሪ ሂሳብዎ ይገባል · በትክክለኛ መልሶች ይሰላል',
            rulesTitle: 'የሽልማት አሰጣጥ',
            rulesText: nonStop => `ሁሉንም ጥያቄዎች ይመልሱ። ሽልማቱ በጥያቄዎቹ መካከል በእኩል ይከፈላል፤ እያንዳንዱ ትክክለኛ መልስ ድርሻውን ያስገኛል፣ የተሳሳተ መልስ ሽልማት አያስገኝም። ከ2 ጥያቄዎች 1 ትክክል ከሆነ ግማሹን ያገኛሉ። ${nonStop ? 'ያልተቋረጠው ዝግጅት ክፍት እስከሆነ ድረስ ደግመው መጫወት ይችላሉ።' : 'በእያንዳንዱ የታቀደ ዝግጅት አንድ ጊዜ ብቻ ይጫወታሉ።'}`,
            instructionText: nonStop => `የጥያቄው ጊዜ ከማለቁ በፊት መልስ ይስጡ። እያንዳንዱ ትክክለኛ መልስ ከሽልማቱ እኩል ድርሻ ያስገኛል፤ የተሳሳተ ወይም የዘገየ መልስ ሽልማት አያስገኝም። ${nonStop ? 'ያልተቋረጠው ዝግጅት ክፍት እስከሆነ ድረስ እንደገና መጫወት ይችላሉ።' : 'በእያንዳንዱ ዝግጅት አንድ ጊዜ ብቻ መጫወት ይችላሉ።'} ከወጡ የጀመሩት ጨዋታ ይቀመጣል።`,
            startQuiz: 'ጥያቄውን ይጀምሩ',
            unavailableBadge: 'አይገኝም',
            checkBackSoon: 'እባክዎ ቆይተው ይመለሱ።',
            eventError: 'የጥያቄ ዝግጅቱን መጫን አልተቻለም። እባክዎ ቆይተው ይሞክሩ።',
            startError: 'ጥያቄውን መጀመር አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
            nextQuestionError: 'ቀጣዩን ጥያቄ መጫን አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
            submitError: 'መልስዎን መላክ አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
            eventLoading: 'ዝግጅቱን በመፈተሽ ላይ…',
            eventTitle: 'የጥያቄ ዝግጅት',
            eventMessageLoading: 'የአሁኑን የጊዜ ሰሌዳ በመጫን ላይ…',
            playBarTitle: 'Quiz Bonus · የጥያቄ ሽልማት',
            playBarStatusLoading: 'መጫወት ይቻላል ወይ በመፈተሽ ላይ…',
            signInTitle: 'ለመቀጠል ይግቡ',
            signInMessage: 'ጥያቄውን ለመጫወት ይግቡ ወይም አዲስ መለያ ይፍጠሩ።',
            signInButton: 'ግባ',
            createAccount: 'መለያ ይፍጠሩ',
            cancelButton: 'አሁን አይደለም',
            yourAnswer: 'መልስዎ',
            questionRegion: 'የጥያቄ ዝግጅት መጫወቻ መቆጣጠሪያዎች',
            answerPlaceholder: 'መልስዎን ይጻፉ',
            difficulty: value => ({ easy: 'ቀላል', medium: 'መካከለኛ', hard: 'ከባድ', mixed: 'የተቀላቀለ' }[value] || value),
            available: 'አሁን ክፍት ነው', upcoming: 'በቅርቡ', ended: 'ዝግጅቱ አልቋል', disabled: 'አሁን አይገኝም',
            openQuestion: 'ጥያቄዎ ዝግጁ ነው', nextEvent: 'የሚቀጥለው የጥያቄ ዝግጅት',
            activeMessage: count => `ጊዜው ከማለቁ በፊት ${count} ጥያቄዎችን ይመልሱ። እስከ ${money(state.event.prize_amount)} ሊያሸንፉ ይችላሉ።`,
            upcomingMessage: 'ቀጣዩ የጥያቄ ዝግጅት በታየው ሰዓት ይከፈታል።',
            endedMessage: 'ይህ የጥያቄ ዝግጅት አልቋል። አዲስ ዝግጅት ሲጀምር ይመለሱ።',
            disabledMessage: 'አሁን ንቁ የጥያቄ ዝግጅት የለም። እባክዎ ቆይተው ይመለሱ።',
            starts: value => `ይከፈታል በ ${value}`, closes: value => `ይዘጋል በ ${value}`,
            daysShort: 'ቀን', hoursShort: 'ሰ', secondsShort: 'ሰ',
            nonStopOpen: 'አስተዳዳሪው እስኪያቆመው ድረስ ክፍት ነው',
            questions: count => `${count} ጥያቄዎች`, play: 'ጥያቄውን ይጫወቱ', continue: 'ጨዋታውን ይቀጥሉ',
            unavailable: 'ጥያቄው አይገኝም', loading: 'በመክፈት ላይ…', inProgress: 'ጨዋታው ቀጥሏል',
            round: value => `ዙር ${value}`, question: (number, total) => `ጥያቄ ${number} ከ ${total}`,
            correctCount: value => `${value} ትክክል`, submit: 'መልስ ይላኩ', next: 'ቀጣዩ ጥያቄ',
            enter: 'መልስዎ', correct: 'ትክክል!', wrong: answer => `ትክክል አይደለም። ትክክለኛው መልስ፦ ${answer}.`,
            timedOut: answer => `ጊዜው አልቋል። ትክክለኛው መልስ፦ ${answer}.`,
            mustAnswer: 'እባክዎ መልስ ይምረጡ ወይም ይጻፉ።', completed: (correct, total) => `ተጠናቋል · ${correct}/${total} ትክክል`,
            already: 'ተጫውተዋል', unavailableError: 'የዝግጅቱን ሰዓት ማሳየት አልተቻለም።',
            resultWon: 'ሽልማት አሸንፈዋል!', resultLost: 'ጥያቄው ተጠናቋል',
            result: (correct, total, amount) => `${correct} ከ ${total} ትክክል። ${amount > 0 ? `${money(amount)} ወደ ቦነስ ቀሪ ሂሳብዎ ገብቷል።` : 'ትክክለኛ መልስ ስላልነበረ ሽልማት አልተሰጠም። በሚቀጥለው ዝግጅት እንደገና ይሞክሩ።'}`,
            continueButton: 'ይቀጥሉ', signIn: 'ለመጫወት ይግቡ', tryAgain: 'እንደገና ይሞክሩ',
            meta: category => category === 'ethiopia' ? 'ኢትዮጵያ · አማርኛ' : 'ዓለም · እንግሊዝኛ',
            roundInstructions: value => `ዙር ${value} ሊጀምሩ ነው። የጥያቄ ስብስቡ እስኪያልቅ ድረስ ጥያቄዎች አይደገሙም።`
        }
    };
    const t = key => strings[state.language][key];

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function money(value) {
        return `${(Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
    }

    async function request(url, options = {}) {
        const response = await fetch(url, {
            cache: 'no-store',
            ...options,
            headers: { ...authHeaders(), ...(options.headers || {}) }
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status})`);
        return result;
    }

    function setEventMessage(status, nextAt) {
        const badge = $('quizEventBadge');
        badge.dataset.state = status;
        const labels = { active: t('available'), upcoming: t('upcoming'), ended: t('ended'), disabled: t('disabled') };
        badge.textContent = labels[status] || t('eventLoading');
        $('quizEventCountdown').textContent = status === 'active' && state.event.closes_at
            ? t('closes')(countdown(state.event.closes_at))
            : nextAt ? t('starts')(countdown(nextAt)) : '';
        const message = {
            active: t('activeMessage')(state.event.question_count),
            upcoming: t('upcomingMessage'),
            ended: t('endedMessage'),
            disabled: t('disabledMessage')
        };
        $('quizEventTitle').textContent = status === 'active' ? t('openQuestion') : t('nextEvent');
        $('quizEventMessage').textContent = message[status] || t('checkBackSoon');
        $('quizPlayBarStatus').textContent = status === 'active'
            ? `${t('questions')(state.event.question_count)} · ${state.event.non_stop_enabled ? t('nonStopOpen') : t('closes')(countdown(state.event.closes_at))}`
            : nextAt ? t('starts')(countdown(nextAt)) : message[status] || t('checkBackSoon');
    }

    function updatePlayControls() {
        const button = $('quizPlayButton');
        if (state.currentQuestion && !$('quizQuestionPanel').hidden) {
            button.disabled = true;
            button.textContent = t('inProgress');
            $('quizPlayBarStatus').textContent = state.lastAnswerResult && !state.lastAnswerResult.completed
                ? t('question')(state.lastAnswerResult.current_index, state.lastAnswerResult.question_count)
                : t('question')(state.currentQuestion.number, state.currentQuestion.total);
            return;
        }
        if (state.attempt && state.attempt.status === 'in_progress') {
            button.disabled = false;
            button.textContent = t('continue');
            $('quizPlayBarStatus').textContent = t('question')(
                Number(state.attempt.current_index) + 1,
                state.attempt.question_count
            );
            return;
        }
        if (state.attempt && state.attempt.status === 'completed') {
            button.disabled = true;
            button.textContent = t('already');
            $('quizPlayBarStatus').textContent = t('completed')(state.attempt.correct_count, state.attempt.question_count);
            return;
        }
        const active = state.event && state.event.status === 'active';
        button.disabled = !active;
        button.textContent = active ? (token() ? t('play') : t('signIn')) : t('unavailable');
    }

    function countdown(target) {
        const remaining = Math.max(0, new Date(target).getTime() - Date.now());
        const seconds = Math.floor(remaining / 1000);
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const rest = seconds % 60;
        return days
            ? `${days} ${t('daysShort')} ${hours} ${t('hoursShort')}`
            : `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
    }

    function updateClock() {
        if (!state.event) return;
        const nextAt = state.event.next_at;
        if (state.event.status === 'active' && state.event.closes_at) {
            const closesIn = t('closes')(countdown(state.event.closes_at));
            $('quizEventCountdown').textContent = closesIn;
            if (!state.attempt) {
                $('quizPlayBarStatus').textContent =
                    `${t('questions')(state.event.question_count)} · ${closesIn}`;
            }
            if (new Date(state.event.closes_at).getTime() <= Date.now()) loadEvent();
        } else if (state.event.status === 'active' && state.event.non_stop_enabled) {
            $('quizEventCountdown').textContent = t('nonStopOpen');
            if (!state.attempt) {
                $('quizPlayBarStatus').textContent =
                    `${t('questions')(state.event.question_count)} · ${t('nonStopOpen')}`;
            }
        } else {
            $('quizEventCountdown').textContent = nextAt ? t('starts')(countdown(nextAt)) : '';
        }
        if (state.event.status === 'upcoming' && nextAt) {
            $('quizPlayBarStatus').textContent = t('starts')(countdown(nextAt));
        }
    }

    async function loadEvent() {
        try {
            const result = await request('/api/quiz-bonus/event');
            state.event = result.event;
            state.attempt = result.attempt || null;
            const nonStop = Boolean(result.event.non_stop_enabled);
            $('quizRulesText').textContent = t('rulesText')(nonStop);
            $('quizInstructionsText').textContent = t('instructionText')(nonStop);
            $('quizInstructionsText').setAttribute('lang', state.language);
            $('quizPrizeAmount').textContent = money(result.event.prize_amount);
            if (result.eligibility && !result.eligibility.can_play && token()) {
                const reason = result.eligibility.reasons && result.eligibility.reasons[0]
                    ? result.eligibility.reasons[0]
                    : (state.language === 'am' ? 'የጨዋታ መግቢያ መስፈርቶች አልተሟሉም።' : 'You do not meet the Quiz Bonus entry requirements.');
                $('quizEventBadge').dataset.state = 'disabled';
                $('quizEventBadge').textContent = t('disabled');
                $('quizEventMessage').textContent = reason;
                $('quizPlayBarStatus').textContent = reason;
                $('quizPlayButton').disabled = true;
                $('quizPlayButton').textContent = t('unavailable');
                return result;
            }
            setEventMessage(result.event.status, result.event.next_at);
            if (result.attempt) {
                $('quizRoundTag').hidden = false;
                $('quizRoundTag').textContent = t('round')(result.attempt.round_no);
            }
            updatePlayControls();
            return result;
        } catch (error) {
            console.error('Could not load Quiz Bonus event:', error);
            $('quizEventBadge').dataset.state = 'disabled';
            $('quizEventBadge').textContent = t('unavailableBadge');
            $('quizEventMessage').textContent = t('eventError');
            $('quizPlayBarStatus').textContent = t('unavailableError');
            $('quizPlayButton').disabled = true;
            $('quizPlayButton').textContent = t('unavailable');
            return null;
        }
    }

    function renderQuestion(question, correctCount) {
        if (!question) return;
        state.currentQuestion = question;
        state.selectedAnswer = '';
        state.lastAnswerResult = null;
        $('quizQuestionPanel').hidden = false;
        $('quizProgress').hidden = false;
        $('quizQuestionMeta').textContent = `${t('meta')(question.category)} · ${t('difficulty')(question.difficulty)}`;
        $('quizQuestionNumber').textContent = t('question')(question.number, question.total);
        $('quizQuestionPrompt').textContent = question.prompt;
        $('quizProgressText').textContent = t('question')(question.number, question.total);
        $('quizScoreText').textContent = t('correctCount')(correctCount || 0);
        $('quizProgressFill').style.width = `${Math.max(0, ((question.number - 1) / question.total) * 100)}%`;
        $('quizAnswerFeedback').textContent = '';
        $('quizAnswerFeedback').className = 'quiz-answer-feedback';
        $('quizSubmitAnswer').hidden = false;
        $('quizSubmitAnswer').disabled = false;
        $('quizNextQuestion').hidden = true;
        $('quizAnswerText').value = '';
        $('quizAnswerTextWrap').querySelector('label').textContent = t('enter');
        $('quizAnswerText').placeholder = t('answerPlaceholder');
        $('quizAnswerTextWrap').hidden = Boolean(question.choices && question.choices.length);
        $('quizAnswerChoices').innerHTML = (question.choices || []).map((choice, index) =>
            `<button type="button" class="quiz-answer-choice" data-quiz-choice="${escapeHtml(choice)}">${String.fromCharCode(65 + index)}. ${escapeHtml(choice)}</button>`
        ).join('');
        $('quizSubmitAnswer').textContent = t('submit');
        $('quizNextQuestion').textContent = t('next');
        $('quizPlayButton').textContent = t('inProgress');
        $('quizPlayButton').disabled = true;
        $('quizPlayBarStatus').textContent = t('question')(question.number, question.total);
        $('quizRoundTag').hidden = false;
        $('quizRoundTag').textContent = t('round')(state.attempt.round_no);
        startAnswerClock(question.remaining_seconds, question.timer_seconds);
    }

    function openInstructions() {
        if (!token()) {
            if (document.getElementById('authOverlay') &&
                window.authSystem && typeof window.authSystem.showLoginPopup === 'function') {
                window.authSystem.showLoginPopup();
            } else if (typeof window.requireSignIn === 'function') {
                const signInPromptShown = !window.requireSignIn();
                if (!signInPromptShown) window.location.assign('/auth.html?mode=login');
                const signInDialog = $('signInRequiredDialog');
                if (signInDialog) {
                    signInDialog.querySelector('#signInRequiredTitle').textContent = t('signInTitle');
                    signInDialog.querySelector('p').textContent = t('signInMessage');
                    const buttons = signInDialog.querySelectorAll('.sign-in-required-actions button');
                    if (buttons[0]) buttons[0].textContent = t('signInButton');
                    if (buttons[1]) buttons[1].textContent = t('createAccount');
                    if (buttons[2]) buttons[2].textContent = t('cancelButton');
                }
            } else {
                window.location.assign('/auth.html?mode=login');
            }
            return;
        }
        if (state.attempt && state.attempt.status === 'completed') return;
        const roundNumber = state.attempt ? state.attempt.round_no : 1;
        $('quizInstructionsRound').textContent = t('roundInstructions')(roundNumber);
        $('quizStartButton').textContent = state.attempt ? t('continue') : t('startQuiz');
        $('quizInstructionsDialog').showModal();
    }

    async function startOrResume() {
        $('quizInstructionsDialog').close();
        $('quizPlayButton').disabled = true;
        $('quizPlayButton').textContent = t('loading');
        try {
            const result = await request('/api/quiz-bonus/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({})
            });
            state.attempt = result.attempt;
            if (result.attempt.status === 'completed') {
                updatePlayControls();
                return;
            }
            renderQuestion(result.attempt.question, result.attempt.correct_count);
            $('quizQuestionPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (error) {
            console.error('Could not start Quiz Bonus:', error);
            const message = error && error.message ? error.message : t('startError');
            $('quizEventMessage').textContent = message;
            $('quizPlayBarStatus').textContent = message;
            $('quizPlayButton').textContent = state.event && state.event.status === 'active' ? t('tryAgain') : t('unavailable');
            $('quizPlayButton').disabled = !(state.event && state.event.status === 'active');
        }
    }

    async function loadNextQuestion() {
        if (!state.attempt) return;
        $('quizNextQuestion').disabled = true;
        try {
            const result = await request(`/api/quiz-bonus/attempt/${encodeURIComponent(state.attempt.id)}/current`);
            state.attempt = result.attempt;
            renderQuestion(result.attempt.question, result.attempt.correct_count);
        } catch (error) {
            console.error('Could not load the next Quiz Bonus question:', error);
            $('quizAnswerFeedback').textContent = t('nextQuestionError');
            $('quizNextQuestion').disabled = false;
        }
    }

    function syncBonusBalance(balance) {
        if (balance == null) return;
        const bonusBalance = Number(balance) || 0;
        for (const storage of [sessionStorage, localStorage]) {
            for (const key of ['currentUser', 'kasaGamesUser']) {
                try {
                    const user = JSON.parse(storage.getItem(key) || 'null');
                    if (user) {
                        user.bonus_balance = bonusBalance;
                        storage.setItem(key, JSON.stringify(user));
                    }
                } catch (error) {
                    console.warn(`Could not sync ${key} after Quiz Bonus payout:`, error);
                }
            }
        }
        window.dispatchEvent(new CustomEvent('bonusWalletUpdated', { detail: { bonusBalance } }));
    }

    function renderAnswerFeedback(result) {
        const feedback = $('quizAnswerFeedback');
        feedback.className = `quiz-answer-feedback ${result.correct ? 'is-correct' : 'is-wrong'}`;
        feedback.textContent = `${result.timed_out
            ? t('timedOut')(result.correct_answer)
            : result.correct ? t('correct') : t('wrong')(result.correct_answer)}${result.explanation ? ` ${result.explanation}` : ''}`;
    }

    function renderQuizResult(result) {
        const won = Number(result.payout) > 0;
        $('quizResultIcon').textContent = won ? '🏆' : '🧠';
        $('quizResultTitle').textContent = won ? t('resultWon') : t('resultLost');
        $('quizResultMessage').textContent = t('result')(result.correct_count, result.question_count, Number(result.payout));
        $('quizResultClose').textContent = t('continueButton');
    }

    function showResult(result) {
        state.quizResult = result;
        state.attempt.status = 'completed';
        state.attempt.correct_count = result.correct_count;
        $('quizQuestionPanel').hidden = true;
        $('quizProgressFill').style.width = '100%';
        stopAnswerClock();
        updatePlayControls();
        renderQuizResult(result);
        if (result.bonus_wallet_balance != null) syncBonusBalance(result.bonus_wallet_balance);
        const dialog = $('quizResultDialog');
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        loadEvent();
    }

    async function submitAnswer(event, timedOut = false) {
        if (event) event.preventDefault();
        if (!state.attempt || !state.attempt.id) return;
        const answer = timedOut ? '' : state.selectedAnswer || $('quizAnswerText').value.trim();
        if (!answer && !timedOut) {
            $('quizAnswerFeedback').textContent = t('mustAnswer');
            return;
        }
        stopAnswerClock();
        $('quizSubmitAnswer').disabled = true;
        try {
            const result = await request(`/api/quiz-bonus/attempt/${encodeURIComponent(state.attempt.id)}/answer`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answer, question_id: state.currentQuestion.id })
            });
            state.lastAnswerResult = result;
            $('quizSubmitAnswer').hidden = true;
            $('quizAnswerChoices').querySelectorAll('button').forEach(button => { button.disabled = true; });
            renderAnswerFeedback(result);
            $('quizProgressText').textContent = result.completed ? t('resultLost') : t('question')(result.current_index, result.question_count);
            $('quizScoreText').textContent = t('correctCount')(result.correct_count);
            $('quizProgressFill').style.width = `${(result.current_index / result.question_count) * 100}%`;
            if (result.completed) {
                showResult(result);
            } else {
                $('quizNextQuestion').hidden = false;
                $('quizNextQuestion').disabled = false;
                $('quizPlayBarStatus').textContent = t('question')(result.current_index, result.question_count);
                if (result.timed_out) window.setTimeout(loadNextQuestion, 1600);
            }
        } catch (error) {
            console.error('Could not submit Quiz Bonus answer:', error);
            $('quizAnswerFeedback').textContent = t('submitError');
            if (timedOut) {
                try {
                    const current = await request(`/api/quiz-bonus/attempt/${encodeURIComponent(state.attempt.id)}/current`);
                    state.attempt = current.attempt;
                    renderQuestion(current.attempt.question, current.attempt.correct_count);
                } catch (reloadError) {
                    $('quizSubmitAnswer').disabled = false;
                }
            } else {
                $('quizSubmitAnswer').disabled = false;
                if (state.currentQuestion) startAnswerClock(1, state.currentQuestion.timer_seconds);
            }
        }
    }

    function startAnswerClock(remainingSeconds, totalSeconds) {
        stopAnswerClock();
        state.answerDeadline = Date.now() + Math.max(0, Number(remainingSeconds)) * 1000;
        const tick = () => {
            const seconds = Math.max(0, Math.ceil((state.answerDeadline - Date.now()) / 1000));
            $('quizAnswerTimer').textContent = `${seconds} ${t('secondsShort')}`;
            $('quizAnswerTimer').classList.toggle('is-low', seconds <= Math.min(5, Number(totalSeconds)));
            if (seconds <= 0) {
                stopAnswerClock();
                if (!state.timeoutInFlight) {
                    state.timeoutInFlight = true;
                    submitAnswer(null, true).finally(() => { state.timeoutInFlight = false; });
                }
            }
        };
        tick();
        state.answerClock = setInterval(tick, 200);
    }

    function stopAnswerClock() {
        if (state.answerClock) clearInterval(state.answerClock);
        state.answerClock = null;
    }

    function handleChoice(event) {
        const button = event.target.closest('[data-quiz-choice]');
        if (!button) return;
        $('quizAnswerChoices').querySelectorAll('.quiz-answer-choice').forEach(choice => choice.classList.remove('is-selected'));
        button.classList.add('is-selected');
        state.selectedAnswer = button.dataset.quizChoice;
    }

    function applyLanguage(language) {
        if (!$('quizPage')) return;
        state.language = language === 'am' ? 'am' : 'en';
        $('quizLanguageSelect').value = state.language;
        $('quizSubmitAnswer').textContent = t('submit');
        $('quizNextQuestion').textContent = t('next');
        $('quizResultClose').textContent = t('continueButton');
        $('quizInstructionsCancel').textContent = t('cancelButton');
        $('quizStartButton').textContent = state.attempt ? t('continue') : t('startQuiz');
        $('quizAnswerTextWrap').querySelector('label').textContent = t('enter');
        const fixed = state.language === 'am' ? {
            heroTitle: 'ይጫወቱ። ይመልሱ። ያሸንፉ።',
            heroDescription: 'ዕለታዊ የኢትዮጵያ ጥያቄዎች በአማርኛ፣ እንዲሁም የዓለም ጥያቄዎች በእንግሊዝኛ። ለእያንዳንዱ ትክክለኛ መልስ የሽልማቱን ድርሻ ያግኙ።'
        } : {
            heroTitle: 'Play. Answer. Earn.',
            heroDescription: 'Daily Ethiopian knowledge in Amharic, plus world questions in English. Earn a share of the prize for every correct answer.'
        };
        $('quizEyebrow').textContent = t('eyebrow');
        $('quizLanguageSelect').setAttribute('aria-label', t('displayLanguage'));
        $('quizHeroTitle').textContent = fixed.heroTitle;
        $('quizHeroDescription').textContent = fixed.heroDescription;
        $('quizPrizeLabel').textContent = t('prizeLabel');
        $('quizPrizeNote').textContent = t('prizeNote');
        $('quizRulesTitle').textContent = t('rulesTitle');
        const nonStop = Boolean(state.event && state.event.non_stop_enabled);
        $('quizRulesText').textContent = t('rulesText')(nonStop);
        $('quizInstructionsText').textContent = t('instructionText')(nonStop);
        $('quizInstructionsText').setAttribute('lang', state.language);
        $('quizPlayBarTitle').textContent = t('playBarTitle');
        $('quizEventBadge').textContent = t('eventLoading');
        $('quizEventTitle').textContent = t('eventTitle');
        $('quizEventMessage').textContent = t('eventMessageLoading');
        $('quizPlayBarStatus').textContent = t('playBarStatusLoading');
        document.querySelector('.quiz-language-control > span').textContent = t('displayLanguage');
        document.querySelector('.quiz-play-bar').setAttribute('aria-label', t('questionRegion'));
        $('quizAnswerTextWrap').querySelector('label').textContent = t('yourAnswer');
        $('quizAnswerText').placeholder = t('answerPlaceholder');
        $('quizInstructionsTitle').textContent = t('instructionsTitle');
        document.documentElement.lang = state.language;
        const titleSuffix = document.title.includes(' - ')
            ? document.title.slice(document.title.indexOf(' - ') + 3)
            : '';
        document.title = titleSuffix ? `${t('playBarTitle')} - ${titleSuffix}` : t('playBarTitle');
        if (state.event) setEventMessage(state.event.status, state.event.next_at);
        updatePlayControls();
        if (state.attempt && state.attempt.round_no) {
            $('quizRoundTag').textContent = t('round')(state.attempt.round_no);
            $('quizInstructionsRound').textContent = t('roundInstructions')(state.attempt.round_no);
        }
        if (state.currentQuestion && !$('quizQuestionPanel').hidden) {
            $('quizQuestionMeta').textContent = `${t('meta')(state.currentQuestion.category)} · ${t('difficulty')(state.currentQuestion.difficulty)}`;
            $('quizQuestionNumber').textContent = t('question')(state.currentQuestion.number, state.currentQuestion.total);
            $('quizProgressText').textContent = t('question')(state.currentQuestion.number, state.currentQuestion.total);
            $('quizScoreText').textContent = t('correctCount')(state.attempt.correct_count || 0);
            if (state.lastAnswerResult) renderAnswerFeedback(state.lastAnswerResult);
        }
        if ($('quizInstructionsDialog').open) {
            $('quizInstructionsText').textContent = t('instructionText')(nonStop);
            $('quizInstructionsText').setAttribute('lang', state.language);
            $('quizInstructionsRound').textContent = t('roundInstructions')(
                state.attempt ? state.attempt.round_no : 1
            );
        }
        if (state.quizResult && $('quizResultDialog').open) {
            renderQuizResult(state.quizResult);
        }
    }

    function cleanup() {
        if (state.clock) clearInterval(state.clock);
        if (state.refresh) clearInterval(state.refresh);
        stopAnswerClock();
        window.removeEventListener('languageChanged', onLanguageChanged);
        window.removeEventListener('pageUnload', onPageUnload);
    }

    function onLanguageChanged(event) {
        applyLanguage(event.detail && event.detail.language);
    }

    function onPageUnload(event) {
        if (event.detail && event.detail.page === 'quiz') cleanup();
    }

    function init() {
        if (!$('quizPage')) return;
        $('quizPlayButton').addEventListener('click', openInstructions);
        $('quizStartButton').addEventListener('click', startOrResume);
        $('quizInstructionsCancel').addEventListener('click', () => $('quizInstructionsDialog').close());
        $('quizAnswerForm').addEventListener('submit', submitAnswer);
        $('quizAnswerChoices').addEventListener('click', handleChoice);
        $('quizNextQuestion').addEventListener('click', loadNextQuestion);
        $('quizResultClose').addEventListener('click', () => $('quizResultDialog').close());
        $('quizResultDialog').addEventListener('click', event => {
            if (event.target === $('quizResultDialog')) $('quizResultDialog').close();
        });
        $('quizInstructionsDialog').addEventListener('click', event => {
            if (event.target === $('quizInstructionsDialog')) $('quizInstructionsDialog').close();
        });
        const language = localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage') || 'en';
        $('quizLanguageSelect').value = language;
        $('quizLanguageSelect').addEventListener('change', event => {
            const selected = event.target.value === 'am' ? 'am' : 'en';
            if (typeof window.changeLanguage === 'function') window.changeLanguage(selected);
            else applyLanguage(selected);
        });
        window.addEventListener('languageChanged', onLanguageChanged);
        window.addEventListener('pageUnload', onPageUnload);
        applyLanguage(language);
        const playRequested = sessionStorage.getItem('quizBonusPlayRequested') === '1';
        if (playRequested) sessionStorage.removeItem('quizBonusPlayRequested');
        const initialLoad = loadEvent();
        if (playRequested) {
            initialLoad.then(() => {
                if (state.event && state.event.status === 'active' &&
                    !(state.attempt && state.attempt.status === 'completed')) {
                    openInstructions();
                }
            });
        }
        state.clock = setInterval(updateClock, 1000);
        state.refresh = setInterval(loadEvent, 30000);
    }

    init();
})();
