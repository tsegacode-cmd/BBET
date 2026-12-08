// Tab switching
let authOptions = {
    smsSignupAvailable: false,
    smsResetAvailable: false,
    smsProviders: { ethiopia: false, international: false },
    telegramEnabled: false,
    loginFormVisible: true,
    signupFormVisible: true,
    telegramButtonVisible: true,
    telegramButtonText: 'Sign up or continue with Telegram',
    telegramQrButtonVisible: false,
    telegramAccountSwitchButtonVisible: false,
    telegramOtpReceiver: '',
    telegramSupportUrl: '',
    supportTelegramContacts: [],
    telegramMiniAppEnabled: false,
    authFormMode: 'both',
    noticeEnabled: false,
    authPageTitle: 'BETKI BET',
    authPageSubtitle: 'Sign in or create your account to continue'
};
let authPhoneCountryReady = false;
let telegramMiniAppContactRequestId = '';
let telegramMiniAppContactShared = false;
let telegramQrLoginState = null;
let telegramQrOperation = 0;
let pendingFirstLogin = null;

function isTelegramMiniApp() {
    const webApp = window.Telegram && window.Telegram.WebApp;
    return Boolean(webApp && webApp.initData);
}

function waitForTelegramMiniAppInitData(timeoutMs = 1800) {
    return new Promise(resolve => {
        const startedAt = Date.now();
        let readyCalled = false;
        const check = () => {
            const webApp = window.Telegram && window.Telegram.WebApp;
            if (webApp && !readyCalled) {
                readyCalled = true;
                try {
                    if (typeof webApp.ready === 'function') webApp.ready();
                    if (typeof webApp.expand === 'function') webApp.expand();
                } catch (error) {
                    console.warn('Could not initialize the Telegram WebApp bridge:', error);
                }
            }
            if (webApp && typeof webApp.initData === 'string' && webApp.initData) {
                resolve({ webApp, initData: webApp.initData });
                return;
            }
            if (Date.now() - startedAt >= timeoutMs) {
                resolve(null);
                return;
            }
            window.setTimeout(check, 100);
        };
        check();
    });
}

function getTelegramQrStartParam() {
    const webApp = window.Telegram && window.Telegram.WebApp;
    if (!webApp) return '';
    const initData = webApp.initData || '';
    const params = new URLSearchParams(initData);
    const unsafeParam = webApp.initDataUnsafe && webApp.initDataUnsafe.start_param;
    return params.get('start_param') ||
        params.get('startapp') ||
        params.get('tgWebAppStartParam') ||
        unsafeParam ||
        '';
}

function renderAuthPhoneCountry(select, countryIso) {
    const country = window.CountryPhone.countries.find(item => item.iso === countryIso);
    if (!select || !country) return;

    let display = select.nextElementSibling;
    if (!display || !display.classList.contains('auth-phone-country')) {
        display = document.createElement('div');
        display.className = 'auth-phone-country';
        select.insertAdjacentElement('afterend', display);
    }

    const image = document.createElement('img');
    image.src = window.CountryPhone.flagImageUrl(country.iso);
    image.alt = `${country.name} flag`;
    image.width = 24;
    image.height = 18;
    const fallback = document.createElement('span');
    fallback.className = 'auth-phone-country-fallback';
    fallback.textContent = window.CountryPhone.flag(country.iso);
    fallback.hidden = true;
    image.addEventListener('error', () => {
        image.hidden = true;
        fallback.hidden = false;
    }, { once: true });

    const label = document.createElement('span');
    label.textContent = `+${country.dialCode}`;
    display.replaceChildren(image, fallback, label);
    display.setAttribute('aria-label', `${country.name}, calling code +${country.dialCode}`);

    select.hidden = true;
    select.disabled = true;
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;
}

function requireAuthPhoneCountry() {
    if (authPhoneCountryReady) return true;
    showError('Could not load the website phone country. Refresh the page and try again.');
    return false;
}

function switchTab(tab) {
    document.querySelectorAll('.tab').forEach(button => {
        const isActive = button.getAttribute('onclick') === `switchTab('${tab}')`;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-selected', String(isActive));
    });

    // Update forms
    document.querySelectorAll('.form-container').forEach(f => f.classList.remove('active'));

    if (tab === 'login') {
        document.getElementById('loginForm').classList.add('active');
    } else if (tab === 'signup') {
        document.getElementById('signupForm').classList.add('active');
    } else if (tab === 'forgot') {
        document.getElementById('forgotForm').classList.add('active');
    }

    // Clear messages
    hideMessages();
    updateForgotResetAvailability();
    updateTelegramActions();
}

function openForgotPassword() {
    switchTab('forgot');
    return false;
}

let passwordResetLinkToken = '';
let passwordResetLinkValid = false;

function openTelegramSupport() {
    if (authOptions.telegramSupportUrl) {
        window.open(authOptions.telegramSupportUrl, '_blank', 'noopener,noreferrer');
    }
}

function applyAuthOptions(options) {
    authOptions = { ...authOptions, ...(options || {}) };
    const announcement = document.getElementById('authAnnouncement');
    if (announcement) {
        announcement.hidden = !authOptions.noticeEnabled || !authOptions.noticeText;
        announcement.textContent = authOptions.noticeText || '';
        announcement.className = `auth-announcement ${authOptions.noticeColor === 'red' ? 'red' : 'orange'}`;
    }

    const brand = document.querySelector('.auth-container [data-site-brand-name]');
    if (brand) brand.textContent = authOptions.authPageTitle || 'BETKI BET';
    const subtitle = document.querySelector('.subtitle');
    if (subtitle) subtitle.textContent = authOptions.authPageSubtitle || 'Sign in or create your account to continue';

    const telegramOnly = authOptions.authFormMode === 'telegram-only' && authOptions.telegramEnabled;
    const showLoginForm = !telegramOnly && authOptions.loginFormVisible !== false;
    const showSignupForm = !telegramOnly && authOptions.signupFormVisible !== false;
    const tabs = document.querySelector('.tabs');
    const loginTab = document.querySelector('.tabs .tab[onclick="switchTab(\'login\')"]');
    const signupTab = document.querySelector('.tabs .tab[onclick="switchTab(\'signup\')"]');
    const loginForm = document.getElementById('loginForm');
    const signupForm = document.getElementById('signupForm');
    if (loginTab) loginTab.hidden = !showLoginForm;
    if (signupTab) signupTab.hidden = !showSignupForm;
    if (loginForm) loginForm.hidden = !showLoginForm;
    if (signupForm) signupForm.hidden = !showSignupForm;
    if (tabs) tabs.hidden = telegramOnly || Boolean(passwordResetLinkToken) || (!showLoginForm && !showSignupForm);
    const activeForm = document.querySelector('.form-container.active');
    if (!passwordResetLinkToken &&
        ((!showLoginForm && activeForm && activeForm.id === 'loginForm') ||
            (!showSignupForm && activeForm && activeForm.id === 'signupForm'))) {
        switchTab(showLoginForm ? 'login' : 'signup');
    }

    const methodRow = document.getElementById('signupMethodRow');
    const methodSelect = document.getElementById('signupMethod');
    if (methodRow) methodRow.hidden = !authOptions.smsSignupAvailable;
    if (methodSelect && !authOptions.smsSignupAvailable) methodSelect.value = 'password';
    updateSignupMethod();

    const forgotLink = document.querySelector('.forgot-link');
    if (forgotLink) forgotLink.hidden = !showLoginForm;
    const telegramActions = document.getElementById('telegramActions');
    const showTelegramButton = Boolean(authOptions.telegramEnabled && authOptions.telegramButtonVisible !== false);
    if (telegramActions) telegramActions.hidden = !showTelegramButton;
    const miniAppButton = document.getElementById('telegramMiniAppButton');
    const contactPanel = document.getElementById('telegramMiniAppContactPanel');
    const qrButton = document.getElementById('telegramQrButton');
    const divider = document.querySelector('#telegramActions .auth-divider');
    const buttonText = authOptions.telegramButtonText || 'Sign up or continue with Telegram';
    if (divider) divider.textContent = buttonText;
    if (miniAppButton) {
        miniAppButton.textContent = buttonText;
        miniAppButton.hidden = !showTelegramButton || !authOptions.telegramMiniAppEnabled || isTelegramMiniApp();
    }
    if (contactPanel) contactPanel.hidden = true;
    if (qrButton) qrButton.hidden = !showTelegramButton || !authOptions.telegramQrButtonVisible ||
        !authOptions.telegramMiniAppEnabled || isTelegramMiniApp();
    const contactButton = document.getElementById('telegramMiniAppContactButton');
    if (contactButton) contactButton.disabled = !authOptions.telegramContactWebhookConfigured;
    const telegramWidget = document.getElementById('telegramLoginWidget');
    if (telegramWidget) telegramWidget.hidden = isTelegramMiniApp();
    const accountResetButton = document.getElementById('telegramAccountResetButton');
    if (accountResetButton) accountResetButton.hidden = !showTelegramButton ||
        !authOptions.telegramAccountSwitchButtonVisible || isTelegramMiniApp();
    if (authOptions.telegramEnabled) {
        installTelegramLoginWidget();
    }
    updateForgotResetAvailability();
    if (passwordResetLinkToken) {
        const phone = document.getElementById('passwordResetLinkPhone').dataset.phone || '';
        renderTelegramSupportButtons(
            document.getElementById('resetLinkSupportButtons'),
            getTelegramSupportContacts(),
            phone
        );
    }
    updateTelegramActions();
}

function getPhoneAuthRegion(phone) {
    const normalized = String(phone || '').replace(/[\s()-]/g, '');
    return /^(?:09|2519|\+2519)/.test(normalized) ? 'ethiopia' : 'international';
}

function updateSignupMethod() {
    const method = document.getElementById('signupMethod');
    const phoneInput = document.getElementById('signupPhone');
    if (!phoneInput) return false;
    const phone = getPhoneValue('signupPhone');
    const region = getPhoneAuthRegion(phone);
    const smsOption = method && method.querySelector('option[value="sms"]');
    const regionConfigured = !phone
        ? authOptions.smsSignupAvailable
        : Boolean(authOptions.smsProviders && authOptions.smsProviders[region]);
    if (smsOption) smsOption.disabled = !regionConfigured;
    if (method && method.value === 'sms' && !regionConfigured) {
        method.value = 'password';
        showError(`SMS verification is not configured for ${region === 'ethiopia' ? 'Ethiopia' : 'international'} numbers. Password sign-up remains available.`);
    }
    const useSms = Boolean(authOptions.smsSignupAvailable && method && method.value === 'sms');
    const otpFields = document.getElementById('signupOtpFields');
    const otpInput = document.getElementById('signupOTP');
    if (otpFields) otpFields.hidden = !useSms;
    if (otpInput) otpInput.required = useSms;
    return useSms;
}

function getPhoneValue(inputId) {
    const input = document.getElementById(inputId);
    const countrySelect = document.getElementById(inputId === 'signupPhone' ? 'signupPhoneCountry' : 'forgotPhoneCountry');
    return window.CountryPhone
        ? window.CountryPhone.compose(countrySelect, input, true)
        : input ? input.value.trim() : '';
}

function updateForgotResetAvailability() {
    const phone = document.getElementById('forgotPhone');
    const supportLink = document.getElementById('forgotSupportLink');
    const supportButtons = document.getElementById('forgotSupportButtons');
    const message = document.getElementById('forgotAvailabilityMessage');
    const resetFields = document.getElementById('forgotResetFields');
    if (!phone || !supportLink || !supportButtons || !message || !resetFields) return;

    const value = getPhoneValue('forgotPhone');
    const available = value
        ? Boolean(authOptions.smsProviders && authOptions.smsProviders[getPhoneAuthRegion(value)])
        : authOptions.smsResetAvailable;
    const contacts = getTelegramSupportContacts();
    renderTelegramSupportButtons(supportButtons, contacts, value);
    const supportUrl = contacts.length ? '' : authOptions.telegramSupportUrl || '';
    const otpReceiver = (authOptions.telegramOtpReceiver || '').trim();
    resetFields.hidden = !available;
    supportLink.hidden = available || (!supportUrl && !otpReceiver);
    if (supportUrl) {
        supportLink.href = supportUrl || '#';
        supportLink.textContent = 'Contact support on Telegram';
    } else if (otpReceiver) {
        supportLink.href = `https://t.me/${otpReceiver.replace(/^@/, '')}`;
        supportLink.textContent = `Receive OTP via Telegram: @${otpReceiver.replace(/^@/, '')}`;
    }
    message.hidden = available;
    message.textContent = supportUrl || otpReceiver || contacts.length
        ? 'SMS password reset is not configured for this phone region. Contact support on Telegram.'
        : 'SMS password reset is not configured for this phone region. Please contact the website administrator.';
}

function getTelegramSupportContacts() {
    const configured = Array.isArray(authOptions.supportTelegramContacts)
        ? authOptions.supportTelegramContacts.filter(contact => typeof contact === 'string' && contact.trim())
        : [];
    if (configured.length) return configured.slice(0, 6);
    return authOptions.telegramSupportUrl ? [authOptions.telegramSupportUrl] : [];
}

function renderTelegramSupportButtons(container, contacts, phone) {
    container.replaceChildren();
    contacts.forEach((contact, index) => {
        let link;
        try {
            link = new URL(contact);
        } catch (error) {
            return;
        }
        link.searchParams.set('text', `Please send me my password reset link. My account phone number is ${phone || 'not provided'}.`);
        const button = document.createElement('a');
        button.href = link.toString();
        button.target = '_blank';
        button.rel = 'noopener noreferrer';
        button.textContent = `Telegram Support ${index + 1}`;
        button.addEventListener('click', event => {
            if (phone || container.id !== 'forgotSupportButtons') return;
            event.preventDefault();
            const phoneInput = document.getElementById('forgotPhone');
            const availabilityMessage = document.getElementById('forgotAvailabilityMessage');
            availabilityMessage.hidden = false;
            availabilityMessage.textContent = 'Enter your account phone number before contacting support.';
            phoneInput.focus();
        });
        container.appendChild(button);
    });
    container.hidden = !container.childElementCount;
}

function updateTelegramActions() {
    const actions = document.getElementById('telegramActions');
    const showTelegramButton = Boolean(authOptions.telegramEnabled && authOptions.telegramButtonVisible !== false);
    if (!actions || !showTelegramButton) return;
    const currentForm = document.querySelector('.form-container.active');
    actions.hidden = !currentForm || currentForm.id === 'forgotForm';
}

async function loadAuthOptions() {
    const telegramLaunchPromise = waitForTelegramMiniAppInitData();
    telegramLaunchPromise.then(launch => {
        if (launch && !getTelegramQrStartParam().startsWith('qr_')) {
            signInWithTelegramMiniApp();
        }
    });

    try {
        const response = await fetch('/api/auth/options', { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || `Request failed (${response.status})`);
        applyAuthOptions(data.options);
        const launch = await telegramLaunchPromise;
        if (launch && authOptions.telegramMiniAppEnabled && getTelegramQrStartParam().startsWith('qr_')) {
            showTelegramQrApproval('Confirm the sign-in request to finish signing in to this browser.', true);
        }
    } catch (error) {
        console.error('Could not load auth options:', error);
        showError('Additional sign-in options could not be loaded. Password sign-in is still available.');
    }
}

function installTelegramLoginWidget() {
    const container = document.getElementById('telegramLoginWidget');
    if (!container || !authOptions.telegramBotUsername || container.dataset.widgetReady === 'true') return;
    container.replaceChildren();
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.setAttribute('data-telegram-login', authOptions.telegramBotUsername.replace(/^@/, ''));
    script.setAttribute('data-size', 'large');
    script.setAttribute('data-userpic', 'false');
    script.setAttribute('data-request-access', 'write');
    script.setAttribute('data-onauth', 'onTelegramAuth(user)');
    container.appendChild(script);
    container.dataset.widgetReady = 'true';
}

function clearStoredTelegramWidgetState() {
    ['localStorage', 'sessionStorage'].forEach(storageName => {
        try {
            const storage = window[storageName];
            for (let index = storage.length - 1; index >= 0; index -= 1) {
                const key = storage.key(index);
                if (key && /telegram|^tg(?:[_-]|$)/i.test(key)) {
                    storage.removeItem(key);
                }
            }
        } catch (error) {
            console.error(`Could not clear ${storageName} Telegram widget state:`, error);
        }
    });
}

function getTelegramWidgetBotId(container) {
    const configuredBotId = String(authOptions.telegramBotId || '');
    if (/^\d+$/.test(configuredBotId)) return configuredBotId;
    const cachedBotId = container.dataset.botId || '';
    if (/^\d+$/.test(cachedBotId)) return cachedBotId;

    for (const frame of container.querySelectorAll('iframe')) {
        try {
            const frameUrl = new URL(frame.src, window.location.href);
            const queryBotId = frameUrl.searchParams.get('bot_id');
            if (queryBotId && /^\d+$/.test(queryBotId)) {
                container.dataset.botId = queryBotId;
                return queryBotId;
            }
            const pathBotId = frameUrl.pathname.match(/(?:^|\/)(\d+)(?:\/|$)/);
            if (pathBotId) {
                container.dataset.botId = pathBotId[1];
                return pathBotId[1];
            }
        } catch (error) {
            console.warn('Could not read the Telegram widget URL:', error);
        }
    }
    return '';
}

function resetTelegramAccountSelection() {
    const container = document.getElementById('telegramLoginWidget');
    const reloadButton = document.getElementById('telegramAccountReloadButton');
    const botId = container ? getTelegramWidgetBotId(container) : '';
    clearStoredTelegramWidgetState();

    if (container) {
        container.replaceChildren();
        container.dataset.widgetReady = 'false';
        container.hidden = true;
    }
    if (reloadButton) reloadButton.hidden = isTelegramMiniApp();

    if (!botId) {
        showError('Could not open Telegram account selection. Reload the default Telegram button to continue.');
        return;
    }

    const oauthUrl = new URL('https://oauth.telegram.org/auth');
    oauthUrl.searchParams.set('bot_id', botId);
    oauthUrl.searchParams.set('origin', window.location.origin);
    oauthUrl.searchParams.set('request_access', 'write');

    const popup = window.open(oauthUrl.toString(), '_blank');
    if (popup) {
        hideMessages();
        showSuccess('Telegram account selection opened. Use Log out there to choose a different account.');
    } else {
        showError('Telegram account selection was blocked. Allow pop-ups and click Use another Telegram account again.');
    }
}

function reloadDefaultTelegramButton() {
    const container = document.getElementById('telegramLoginWidget');
    const reloadButton = document.getElementById('telegramAccountReloadButton');
    if (!container) return;

    container.hidden = isTelegramMiniApp();
    container.dataset.widgetReady = 'false';
    installTelegramLoginWidget();
    if (reloadButton) reloadButton.hidden = true;
}

function showTelegramOtpReceiver() {
    const receiver = (authOptions.telegramOtpReceiver || '').trim();
    if (!receiver) return;
    const supportLink = document.getElementById('forgotSupportLink');
    if (supportLink) {
        supportLink.hidden = false;
        supportLink.href = `https://t.me/${receiver.replace(/^@/, '')}`;
        supportLink.textContent = `Receive OTP via Telegram: @${receiver.replace(/^@/, '')}`;
    }
}

function saveAuthSession(data) {
    const user = data.user;
    const userData = {
        id: user.id,
        username: user.username,
        fullname: user.fullname,
        phone: user.phone || '',
        email: user.email || '',
        balance: Number(user.balance) || 0,
        bonus_balance: Number(user.bonus_balance) || 0,
        mustChangePassword: user.mustChangePassword === true,
        isGuest: false
    };
    if (userData.mustChangePassword) {
        pendingFirstLogin = { session: data.session, temporaryPassword: '', user: userData };
        const modal = document.getElementById('firstLoginPasswordModal');
        const title = document.getElementById('firstLoginPasswordTitle');
        const description = document.getElementById('firstLoginPasswordDescription');
        const profile = document.getElementById('telegramPasswordSetupProfile');
        const submit = document.getElementById('firstLoginPasswordSubmit');
        if (title) title.textContent = 'Create your password';
        if (description) description.textContent = 'Secure your Telegram-linked account by creating a password. You can use your username or phone number to sign in next time.';
        if (submit) submit.textContent = 'Create password and continue';
        if (profile) {
            profile.textContent = `Username: ${userData.username} | Phone: ${userData.phone || 'Not shared'}`;
            profile.hidden = false;
        }
        if (modal) modal.hidden = false;
        document.getElementById('firstLoginNewPassword').focus();
        return;
    }
    sessionStorage.setItem('isLoggedIn', 'true');
    sessionStorage.setItem('currentUser', JSON.stringify(userData));
    localStorage.setItem('isLoggedIn', 'true');
    localStorage.setItem('currentUser', JSON.stringify(userData));
    cacheSessionToken(data.session);
    if (data.user.username && document.getElementById('loginPassword')) {
        cacheFundCredentials(data.user.username, document.getElementById('loginPassword').value);
    }
    showSuccess('Sign-in successful! Redirecting...');
    setTimeout(() => window.location.replace('/'), 700);
}

async function onTelegramAuth(user) {
    hideMessages();
    try {
        const response = await fetch('/api/auth/telegram', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user })
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            const backendError = typeof data.message === 'string' && data.message
                ? data.message
                : typeof data.error === 'string' && data.error
                    ? data.error
                    : 'Telegram sign-in failed.';
            throw new Error(backendError);
        }
        saveAuthSession(data);
    } catch (error) {
        showError(error.message || 'Telegram sign-in failed. Please try again.');
    }
}

function showTelegramQrApproval(message, showOptionalPhone = false) {
    const panel = document.getElementById('telegramQrApprovalPanel');
    const status = document.getElementById('telegramQrApprovalStatus');
    const button = document.getElementById('telegramQrApprovalButton');
    const contactPanel = document.getElementById('telegramMiniAppContactPanel');
    const contactStatus = document.getElementById('telegramMiniAppContactStatus');
    if (panel) panel.hidden = false;
    if (status && message) status.textContent = message;
    if (contactPanel) contactPanel.hidden = !showOptionalPhone || !authOptions.telegramContactWebhookConfigured;
    if (contactStatus && showOptionalPhone) {
        contactStatus.textContent = 'Phone sharing is optional. Share it to link it to your account.';
    }
    if (button) {
        button.hidden = false;
        button.disabled = false;
    }
}

async function signInWithTelegramMiniApp(confirmQr) {
    const initData = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData;
    if (!initData) {
        showError('Open this page from the Telegram Mini App to continue.');
        return;
    }
    try {
        const response = await fetch('/api/auth/telegram/miniapp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initData, confirmQr: Boolean(confirmQr) })
        });
        const data = await response.json();
        if (response.status === 503) return;
        if (!response.ok || !data.success) {
            if (response.status === 428 && data.code === 'CONTACT_REQUIRED') {
                const panel = document.getElementById('telegramMiniAppContactPanel');
                const status = document.getElementById('telegramMiniAppContactStatus');
                const qrPanel = document.getElementById('telegramQrApprovalPanel');
                const qrStatus = document.getElementById('telegramQrApprovalStatus');
                const qrButton = document.getElementById('telegramQrApprovalButton');
                if (panel) panel.hidden = false;
                if (qrPanel) qrPanel.hidden = true;
                if (status) status.textContent = data.message || 'Share your own Telegram phone number to continue.';
                if (qrStatus) qrStatus.textContent = 'Share your own Telegram phone number before approving this browser sign-in.';
                if (qrButton) qrButton.disabled = true;
                return;
            }
            throw new Error(data.message || 'Telegram Mini App sign-in failed.');
        }
        if (data.approved) {
            const status = document.getElementById('telegramQrApprovalStatus');
            const button = document.getElementById('telegramQrApprovalButton');
            if (status) status.textContent = data.message || 'Browser sign-in approved. Return to the browser.';
            if (button) button.hidden = true;
            return;
        }
        saveAuthSession(data);
    } catch (error) {
        showError(error.message || 'Telegram Mini App sign-in failed.');
    }
}

function waitForTelegramContactApproval(webApp) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timeout = window.setTimeout(() => finish(false, new Error('Telegram did not confirm the phone-share request. Try again.')), 60000);
        const finish = (accepted, error) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timeout);
            if (error) reject(error);
            else if (accepted) resolve();
            else reject(new Error('Phone sharing was cancelled. Tap the button to try again.'));
        };
        try {
            const result = webApp.requestContact(accepted => finish(Boolean(accepted)));
            if (result && typeof result.then === 'function') {
                result.then(accepted => finish(Boolean(accepted))).catch(error => finish(false, error));
            }
        } catch (error) {
            finish(false, error);
        }
    });
}

function delay(milliseconds) {
    return new Promise(resolve => window.setTimeout(resolve, milliseconds));
}

async function pollTelegramContactSignIn(initData) {
    const requestId = telegramMiniAppContactRequestId;
    const status = document.getElementById('telegramMiniAppContactStatus');
    const deadline = Date.now() + 4 * 60 * 1000;
    while (telegramMiniAppContactRequestId === requestId && Date.now() < deadline) {
        if (status) status.textContent = 'Contact received. Preparing your account and sending your sign-in details in Telegram…';
        const response = await fetch('/api/auth/telegram/miniapp/contact/complete', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ initData, requestId })
        });
        const data = await response.json();
        if (response.ok && data.success && data.pending) {
            if (status) status.textContent = 'Waiting for Telegram to deliver the shared contact…';
            await delay(1500);
            continue;
        }
        if (!response.ok || !data.success) {
            if (response.status === 400 || response.status === 410) {
                telegramMiniAppContactRequestId = '';
                telegramMiniAppContactShared = false;
            }
            throw new Error(data.message || 'Could not finish Telegram sign-in.');
        }
        if (data.qrApprovalRequired) {
            telegramMiniAppContactRequestId = '';
            telegramMiniAppContactShared = false;
            const contactPanel = document.getElementById('telegramMiniAppContactPanel');
            if (contactPanel) contactPanel.hidden = true;
            showTelegramQrApproval(data.message || 'Your account details were sent to Telegram. Confirm sign-in to this browser.');
            return;
        }
        telegramMiniAppContactRequestId = '';
        telegramMiniAppContactShared = false;
        saveAuthSession(data);
        return;
    }
    telegramMiniAppContactRequestId = '';
    telegramMiniAppContactShared = false;
    throw new Error('The Telegram contact request expired. Start again and share your phone number.');
}

async function startTelegramMiniAppContactSignIn() {
    const webApp = window.Telegram && window.Telegram.WebApp;
    const initData = webApp && webApp.initData;
    const button = document.getElementById('telegramMiniAppContactButton');
    const status = document.getElementById('telegramMiniAppContactStatus');
    if (!initData || !webApp || typeof webApp.requestContact !== 'function') {
        if (status) status.textContent = 'This Telegram app does not support secure phone sharing. Update Telegram and try again.';
        return;
    }
    button.disabled = true;
    try {
        if (telegramMiniAppContactShared && telegramMiniAppContactRequestId) {
            await pollTelegramContactSignIn(initData);
            return;
        }
        if (!telegramMiniAppContactRequestId) {
            const startResponse = await fetch('/api/auth/telegram/miniapp/contact/start', {
                method: 'POST',
                cache: 'no-store',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ initData })
            });
            const startData = await startResponse.json();
            if (!startResponse.ok || !startData.success) {
                throw new Error(startData.message || 'Could not start Telegram phone sharing.');
            }
            telegramMiniAppContactRequestId = startData.requestId;
        }
        if (status) status.textContent = 'Confirm the phone-number sharing request in Telegram.';
        await waitForTelegramContactApproval(webApp);
        telegramMiniAppContactShared = true;
        await pollTelegramContactSignIn(initData);
    } catch (error) {
        if (error.message && /Phone sharing was cancelled|did not confirm/.test(error.message)) {
            telegramMiniAppContactRequestId = '';
            telegramMiniAppContactShared = false;
        }
        if (status) status.textContent = error.message || 'Could not finish Telegram sign-in. Try again.';
    } finally {
        button.disabled = false;
        button.textContent = telegramMiniAppContactShared ? 'Continue sign-in' : 'Share phone number';
    }
}

function cancelTelegramQrLogin(message) {
    telegramQrOperation += 1;
    if (telegramQrLoginState) {
        telegramQrLoginState.cancelled = true;
        window.clearTimeout(telegramQrLoginState.timer);
        telegramQrLoginState = null;
    }
    const panel = document.getElementById('telegramQrPanel');
    const status = document.getElementById('telegramQrStatus');
    const qrButton = document.getElementById('telegramQrButton');
    const image = document.getElementById('telegramQrImage');
    const link = document.getElementById('telegramQrOpenLink');
    const cancelButton = document.getElementById('telegramQrCancelButton');
    if (panel) panel.hidden = !message;
    if (status && message) status.textContent = message;
    if (message) {
        if (image) image.hidden = true;
        if (link) link.hidden = true;
    }
    if (cancelButton) cancelButton.hidden = Boolean(message);
    if (qrButton) qrButton.disabled = false;
}

function finishTelegramQrLogin(message) {
    if (telegramQrLoginState) {
        telegramQrLoginState.cancelled = true;
        window.clearTimeout(telegramQrLoginState.timer);
        telegramQrLoginState = null;
    }
    const status = document.getElementById('telegramQrStatus');
    const image = document.getElementById('telegramQrImage');
    const link = document.getElementById('telegramQrOpenLink');
    const cancelButton = document.getElementById('telegramQrCancelButton');
    if (status) status.textContent = message;
    if (image) image.hidden = true;
    if (link) link.hidden = true;
    if (cancelButton) cancelButton.hidden = true;
}

async function pollTelegramQrLogin(state) {
    if (state.cancelled || telegramQrLoginState !== state) return;
    if (Date.now() >= state.expiresAt) {
        finishTelegramQrLogin('This QR code expired. Start a new sign-in.');
        return;
    }
    try {
        const response = await fetch('/api/auth/telegram/qr/status', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ challengeId: state.challengeId, pollSecret: state.pollSecret })
        });
        const data = await response.json();
        if (state.cancelled || telegramQrLoginState !== state) return;
        if (!response.ok || !data.success) {
            finishTelegramQrLogin(data.message || 'This QR sign-in is no longer available.');
            return;
        }
        if (data.pending) {
            const status = document.getElementById('telegramQrStatus');
            if (status) status.textContent = 'Waiting for approval in Telegram on your phone…';
            state.timer = window.setTimeout(() => pollTelegramQrLogin(state), 1800);
            return;
        }
        telegramQrLoginState = null;
        const panel = document.getElementById('telegramQrPanel');
        if (panel) panel.hidden = true;
        saveAuthSession(data);
    } catch (error) {
        if (state.cancelled || telegramQrLoginState !== state) return;
        const status = document.getElementById('telegramQrStatus');
        if (status) status.textContent = 'Connection interrupted. Retrying secure sign-in…';
        state.timer = window.setTimeout(() => pollTelegramQrLogin(state), 2500);
    }
}

async function startTelegramQrLogin() {
    cancelTelegramQrLogin();
    const operation = telegramQrOperation;
    const panel = document.getElementById('telegramQrPanel');
    const image = document.getElementById('telegramQrImage');
    const link = document.getElementById('telegramQrOpenLink');
    const status = document.getElementById('telegramQrStatus');
    if (panel) panel.hidden = false;
    if (image) image.hidden = true;
    if (link) link.hidden = true;
    const cancelButton = document.getElementById('telegramQrCancelButton');
    if (cancelButton) cancelButton.hidden = false;
    if (status) status.textContent = 'Preparing a secure sign-in code…';
    const button = document.getElementById('telegramQrButton');
    if (button) button.disabled = true;
    try {
        const response = await fetch('/api/auth/telegram/qr/start', {
            method: 'POST',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        const data = await response.json();
        if (operation !== telegramQrOperation) return;
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Could not create a Telegram QR sign-in.');
        }
        image.src = data.qrCode;
        image.hidden = false;
        link.href = data.deepLink;
        link.hidden = false;
        if (status) status.textContent = 'Scan with Telegram on your phone and confirm sign-in.';
        const state = {
            challengeId: data.challengeId,
            pollSecret: data.pollSecret,
            expiresAt: Date.now() + 5 * 60 * 1000,
            cancelled: false,
            timer: null
        };
        telegramQrLoginState = state;
        state.timer = window.setTimeout(() => pollTelegramQrLogin(state), 1200);
    } catch (error) {
        if (operation !== telegramQrOperation) return;
        if (status) status.textContent = error.message || 'Could not start Telegram QR sign-in.';
    } finally {
        if (button && operation === telegramQrOperation) button.disabled = false;
    }
}

// Message handlers
function showError(message) {
    const errorDiv = document.getElementById('errorMessage');
    const successDiv = document.getElementById('successMessage');
    if (!errorDiv) {
        console.error(message);
        return;
    }
    errorDiv.textContent = message;
    errorDiv.style.display = 'block';
    if (successDiv) successDiv.style.display = 'none';
}

function showSuccess(message) {
    const successDiv = document.getElementById('successMessage');
    const errorDiv = document.getElementById('errorMessage');
    if (!successDiv) {
        console.info(message);
        return;
    }
    successDiv.textContent = message;
    successDiv.style.display = 'block';
    if (errorDiv) errorDiv.style.display = 'none';
}

function hideMessages() {
    const errorDiv = document.getElementById('errorMessage');
    const successDiv = document.getElementById('successMessage');
    if (errorDiv) errorDiv.style.display = 'none';
    if (successDiv) successDiv.style.display = 'none';
}

// The Fund donation and auto-funding popups ask for username + password
// again. Caching them here lets those popups prefill both fields instead of
// making the player retype the password. sessionStorage is tab-scoped and is
// cleared on logout and when the tab closes.
function cacheFundCredentials(username, password) {
    if (!username || !password) return;
    try {
        sessionStorage.setItem('fundCachedCredentials', JSON.stringify({
            username: String(username),
            password: String(password),
            at: Date.now()
        }));
    } catch (e) { /* storage unavailable - the popups will ask for it */ }
}

// The server issues a signed session at sign-in. Pages that act on this user's
// behalf (Fund chat, receipts) use it instead of asking for the password, so
// chat keeps working even when no password is cached in this tab.
function cacheSessionToken(token) {
    if (!token) return;
    try {
        sessionStorage.setItem('appSessionToken', token);
        localStorage.setItem('appSessionToken', token);
    } catch (e) { /* storage unavailable */ }
}

async function handleFirstLoginPasswordChange(event) {
    event.preventDefault();
    const status = document.getElementById('firstLoginPasswordStatus');
    const submit = document.getElementById('firstLoginPasswordSubmit');
    const newPassword = document.getElementById('firstLoginNewPassword').value;
    const confirmPassword = document.getElementById('firstLoginConfirmPassword').value;
    if (!pendingFirstLogin || !pendingFirstLogin.session) {
        status.textContent = 'Your sign-in session expired. Sign in again to continue.';
        return;
    }
    if (newPassword.length < 6 || newPassword.length > 256) {
        status.textContent = 'Choose a password between 6 and 256 characters.';
        return;
    }
    if (newPassword !== confirmPassword) {
        status.textContent = 'The new password and confirmation do not match.';
        return;
    }
    if (pendingFirstLogin.temporaryPassword && newPassword === pendingFirstLogin.temporaryPassword) {
        status.textContent = 'Choose a new password different from your temporary password.';
        return;
    }

    submit.disabled = true;
    status.textContent = 'Changing your password…';
    try {
        const response = await fetch('/api/auth/change-password', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${pendingFirstLogin.session}`
            },
            body: JSON.stringify({
                currentPassword: pendingFirstLogin.temporaryPassword || '',
                newPassword,
                confirmPassword
            })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || `Password change failed (${response.status})`);
        }

        const userData = { ...pendingFirstLogin.user, mustChangePassword: false };
        sessionStorage.setItem('isLoggedIn', 'true');
        sessionStorage.setItem('currentUser', JSON.stringify(userData));
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('currentUser', JSON.stringify(userData));
        cacheSessionToken(pendingFirstLogin.session);
        cacheFundCredentials(userData.username, newPassword);
        pendingFirstLogin = null;
        document.getElementById('firstLoginPasswordModal').hidden = true;
        const telegramProfile = document.getElementById('telegramPasswordSetupProfile');
        if (telegramProfile) telegramProfile.hidden = true;
        const telegramTitle = document.getElementById('firstLoginPasswordTitle');
        const telegramDescription = document.getElementById('firstLoginPasswordDescription');
        const telegramSubmit = document.getElementById('firstLoginPasswordSubmit');
        if (telegramTitle) telegramTitle.textContent = 'Set a new password';
        if (telegramSubmit) telegramSubmit.textContent = 'Change password and continue';
        if (telegramDescription) {
            telegramDescription.textContent = 'Your temporary password was used to sign in. Choose a new password to continue to the website.';
        }
        document.getElementById('loginPassword').value = '';
        showSuccess('Password changed successfully. Opening the website…');
        window.setTimeout(() => window.location.replace('/'), 700);
    } catch (error) {
        console.error('Could not change temporary player password:', error);
        status.textContent = `Could not change password: ${error.message}`;
    } finally {
        submit.disabled = false;
    }
}

// Login handler
async function handleLogin(event) {
    event.preventDefault();
    hideMessages();
    
    const loginInput = document.getElementById('loginUsername');
    const loginValue = loginInput.value.trim();
    const isPhoneLogin = /^[+\d\s().-]+$/.test(loginValue) && /\d/.test(loginValue);
    if (isPhoneLogin && !requireAuthPhoneCountry()) return;
    const username = isPhoneLogin
        ? window.CountryPhone.compose(document.getElementById('loginPhoneCountry'), loginInput, true)
        : loginValue;
    if (isPhoneLogin && !username) {
        showError('Enter the phone number using the country selected by the website administrator.');
        return;
    }
    const password = document.getElementById('loginPassword').value;
    
    if (!username || !password) {
        showError('Please fill in all fields');
        return;
    }
    
    console.log('🔐 Attempting login...');
    
    try {
        // Try to login via database API
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                username: username,
                password: password
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            // User logged in - use balance from database
            const userData = {
                id: data.user.id,
                username: data.user.username,
                fullname: data.user.fullname,
                phone: data.user.phone,
                email: data.user.email || '',
                balance: data.user.balance || 0,
                mustChangePassword: data.user.mustChangePassword === true,
                isGuest: false
            };
            
            if (userData.mustChangePassword) {
                pendingFirstLogin = {
                    session: data.session,
                    temporaryPassword: password,
                    user: userData
                };
                const modal = document.getElementById('firstLoginPasswordModal');
                modal.hidden = false;
                document.getElementById('firstLoginNewPassword').focus();
                return;
            }
            
            sessionStorage.setItem('isLoggedIn', 'true');
            sessionStorage.setItem('currentUser', JSON.stringify(userData));
            localStorage.setItem('isLoggedIn', 'true');
            localStorage.setItem('currentUser', JSON.stringify(userData));
            cacheSessionToken(data.session);
            console.log('✅ User logged in with balance:', userData.balance);
            cacheFundCredentials(data.user.username, password);
            showSuccess('Login successful! Redirecting...');
            
            setTimeout(() => {
                window.location.replace('/');
            }, 1000);
        } else {
            showError(data.message || 'Invalid username or password');
        }
    } catch (error) {
        console.error('Login error:', error);
        showError('Server not reachable. Please try again.');
    }
}

// Signup handler
async function handleSignup(event) {
    event.preventDefault();
    hideMessages();
    if (!requireAuthPhoneCountry()) return;
    
    const fullname = document.getElementById('signupFullname').value.trim();
    const username = document.getElementById('signupUsername').value.trim();
    const phone = getPhoneValue('signupPhone');
    const otp = document.getElementById('signupOTP').value.trim();
    const signupMethod = updateSignupMethod() ? 'sms' : 'password';
    const password = document.getElementById('signupPassword').value;
    const confirm = document.getElementById('signupConfirm').value;
    const referralCode = document.getElementById('signupReferralCode').value.trim();
    
    // Validation
    if (!fullname || !username || !phone || !password || !confirm) {
        showError('Please fill in all fields');
        return;
    }
    
    if (username.length < 3) {
        showError('Username must be at least 3 characters');
        return;
    }
    
    if (password.length < 6) {
        showError('Password must be at least 6 characters');
        return;
    }
    
    if (password !== confirm) {
        showError('Passwords do not match');
        return;
    }

    if (signupMethod === 'sms' && !otp) {
        showError('Please enter the OTP code');
        return;
    }

    const submitBtn = event.target.querySelector('button[type="submit"]');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Verifying...'; }

    console.log('📝 Creating account...');
    
    try {
        // Try to save to database via API
        const response = await fetch('/api/auth/signup', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fullname: fullname,
                username: username,
                phone: phone,
                password: password,
                otp: signupMethod === 'sms' ? otp : undefined,
                signup_method: signupMethod,
                referral_code: referralCode
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            // User created in database - use data from server with 0 balance
            const userData = {
                id: data.user.id,
                username: data.user.username,
                fullname: data.user.fullname,
                phone: data.user.phone,
                email: data.user.email || '',
                balance: Number(data.user.balance) || 0,
                bonus_balance: Number(data.user.bonus_balance) || 0,
                isGuest: false
            };
            
            sessionStorage.setItem('isLoggedIn', 'true');
            sessionStorage.setItem('currentUser', JSON.stringify(userData));
            if (!referralCode) {
                localStorage.setItem('isLoggedIn', 'true');
                localStorage.setItem('currentUser', JSON.stringify(userData));
            }
            if (password) cacheFundCredentials(data.user.username, password);
            if (referralCode) {
                if (data.session) sessionStorage.setItem('appSessionToken', data.session);
            } else {
                cacheSessionToken(data.session);
            }
            if (referralCode) {
                sessionStorage.setItem('familyEarnSignupCompleted', 'true');
                try {
                    localStorage.setItem('familyEarnChildCreatedAt', `${Date.now()}-${Math.random().toString(36).slice(2)}`);
                } catch (error) {
                    console.warn('Could not notify the parent tab about the new Family Earn child account:', error);
                }
            }

            console.log('✅ Account created in database with balance:', userData.balance);
            
            showSuccess('Account created! Redirecting...');
            
            setTimeout(() => {
                window.location.replace(referralCode ? '/index.html#/family-earn' : '/');
            }, 1000);
        } else {
            showError(data.message || 'Signup failed');
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Create Account';
            }
        }
    } catch (error) {
        console.error('Signup error:', error);
        showError('Server not reachable. Please try again.');
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Create Account';
        }
    }
}

function validateEthiopianPhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15;
}

async function sendSignupOTP() {
    if (!requireAuthPhoneCountry()) return;
    const phone = getPhoneValue('signupPhone');
    if (!phone) { showError('Please enter phone number first'); return; }
    if (!validateEthiopianPhone(phone)) {
        showError('Enter a valid phone number with country code when outside Ethiopia.');
        return;
    }

    const fullname = (document.getElementById('signupFullname') && document.getElementById('signupFullname').value.trim()) || '';
    const username = (document.getElementById('signupUsername') && document.getElementById('signupUsername').value.trim()) || '';

    if (!fullname || !username) {
        showError('Please fill in fullname and username first');
        return;
    }

    const btn = document.querySelector('#signupForm .otp-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }

    try {
        const response = await fetch('/api/otp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, fullname, username, purpose: 'signup' })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Could not send code.');
        const display = document.getElementById('otpDisplayMsg');
        if (display) {
            display.textContent = data.message;
            display.style.display = 'block';
        }
        showSuccess(data.message);
        startOtpCooldown(btn);
    } catch (error) {
        showError(error.message || 'Could not send a verification code.');
        if (btn) { btn.disabled = false; btn.textContent = 'Send OTP'; }
    }
}

async function sendForgotOTPCode() {
    if (!requireAuthPhoneCountry()) return;
    const phone = getPhoneValue('forgotPhone');
    if (!phone) { showError('Please enter phone number first'); return; }
    if (!validateEthiopianPhone(phone)) {
        showError('Enter a valid phone number with country code when outside Ethiopia.');
        return;
    }
    if (!authOptions.smsProviders[getPhoneAuthRegion(phone)]) {
        updateForgotResetAvailability();
        showError('SMS password reset is unavailable for this phone region.');
        openTelegramSupport();
        return;
    }

    const btn = document.querySelector('#forgotForm .otp-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    try {
        const response = await fetch('/api/otp/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, purpose: 'reset' })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Could not send code.');
        showSuccess(data.message || 'If this number is registered, a code has been sent.');
        startOtpCooldown(btn);
    } catch (error) {
        showError(error.message || 'Could not send a verification code.');
        if (btn) { btn.disabled = false; btn.textContent = 'Send OTP'; }
    }
}

function startOtpCooldown(button) {
    if (!button) return;
    let seconds = 60;
    button.disabled = true;
    button.textContent = `Resend (${seconds}s)`;
    const timer = setInterval(() => {
        seconds -= 1;
        if (seconds <= 0) {
            clearInterval(timer);
            button.disabled = false;
            button.textContent = 'Send OTP';
        } else {
            button.textContent = `Resend (${seconds}s)`;
        }
    }, 1000);
}

function sendOTP() { sendSignupOTP(); }
function sendForgotOTP() { sendForgotOTPCode(); }

// Forgot password handler
async function handleForgotPassword(event) {
    event.preventDefault();
    hideMessages();
    if (!requireAuthPhoneCountry()) return;
    
    const phone = getPhoneValue('forgotPhone');
    const otp = document.getElementById('forgotOTP').value.trim();
    const newPassword = document.getElementById('forgotNewPassword').value;
    
    if (!phone || !otp || !newPassword) {
        showError('Please fill in all fields');
        return;
    }
    if (!authOptions.smsProviders[getPhoneAuthRegion(phone)]) {
        updateForgotResetAvailability();
        showError('SMS password reset is unavailable for this phone region.');
        openTelegramSupport();
        return;
    }
    
    if (newPassword.length < 6) {
        showError('Password must be at least 6 characters');
        return;
    }

    const button = event.target.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Resetting...'; }
    try {
        const response = await fetch('/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, otp, newPassword })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Password reset failed.');
        showSuccess(data.message || 'Password reset successfully. Please sign in.');
        setTimeout(() => switchTab('login'), 1500);
    } catch (error) {
        showError(error.message || 'Could not reset your password.');
    } finally {
        if (button) { button.disabled = false; button.textContent = 'Reset Password'; }
    }
}

async function initializePasswordResetLink() {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('reset');
    if (!token) return;
    passwordResetLinkToken = token;
    const tabs = document.querySelector('.tabs');
    const view = document.getElementById('passwordResetLinkView');
    const subtitle = document.querySelector('.subtitle');
    ['loginForm', 'signupForm', 'forgotForm'].forEach(id => {
        const form = document.getElementById(id);
        form.classList.remove('active');
        form.hidden = true;
    });
    if (tabs) tabs.hidden = true;
    document.getElementById('telegramActions').hidden = true;
    view.hidden = false;
    subtitle.textContent = 'Choose a new password for your account';
    const phoneLabel = document.getElementById('passwordResetLinkPhone');
    const submit = document.getElementById('passwordResetLinkSubmit');
    phoneLabel.textContent = 'Checking reset link…';
    try {
        const response = await fetch('/api/auth/password-reset-link/validate', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ token })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'This password reset link is invalid or expired.');
        passwordResetLinkValid = true;
        phoneLabel.textContent = `Account phone: ${data.phone}`;
        phoneLabel.dataset.phone = data.phone || '';
        renderTelegramSupportButtons(
            document.getElementById('resetLinkSupportButtons'),
            getTelegramSupportContacts(),
            data.phone
        );
        submit.disabled = false;
    } catch (error) {
        phoneLabel.textContent = error.message || 'This password reset link is invalid or expired.';
        document.getElementById('passwordResetLinkMessage').textContent = 'Request a new link from support if you still need help.';
        renderTelegramSupportButtons(
            document.getElementById('resetLinkSupportButtons'),
            getTelegramSupportContacts(),
            getPhoneValue('forgotPhone')
        );
    }
}

async function handlePasswordResetLink(event) {
    event.preventDefault();
    const newPassword = document.getElementById('passwordResetLinkNew').value;
    const confirmPassword = document.getElementById('passwordResetLinkConfirm').value;
    const message = document.getElementById('passwordResetLinkMessage');
    const submit = document.getElementById('passwordResetLinkSubmit');
    if (!passwordResetLinkValid || !passwordResetLinkToken) {
        message.textContent = 'This password reset link is invalid or expired.';
        return;
    }
    if (newPassword.length < 6 || newPassword.length > 256) {
        message.textContent = 'Password must be 6–256 characters.';
        return;
    }
    if (newPassword !== confirmPassword) {
        message.textContent = 'The new password and confirmation do not match.';
        return;
    }
    submit.disabled = true;
    message.textContent = 'Updating password…';
    try {
        const response = await fetch('/api/auth/password-reset-link/complete', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ token: passwordResetLinkToken, newPassword, confirmPassword })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Could not reset the password.');
        passwordResetLinkValid = false;
        passwordResetLinkToken = '';
        document.getElementById('passwordResetLinkForm').reset();
        message.textContent = data.message || 'Password reset successfully. You can now sign in.';
        history.replaceState(null, '', `${location.pathname}${location.search}`);
        window.setTimeout(() => {
            document.getElementById('passwordResetLinkView').hidden = true;
            document.querySelector('.tabs').hidden = authOptions.authFormMode === 'telegram-only';
            document.getElementById('loginForm').hidden = authOptions.authFormMode === 'telegram-only';
            document.querySelector('.subtitle').textContent =
                authOptions.authPageSubtitle || 'Sign in or create your account to continue';
            switchTab('login');
        }, 1500);
    } catch (error) {
        message.textContent = error.message || 'Could not reset the password.';
        submit.disabled = false;
    }
}

const telegramMiniAppButton = document.getElementById('telegramMiniAppButton');
if (telegramMiniAppButton) {
    telegramMiniAppButton.addEventListener('click', () => {
        if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) {
            signInWithTelegramMiniApp();
            return;
        }
        if (!authOptions.telegramBotUsername) {
            showError('Telegram sign-in is not configured.');
            return;
        }
        window.location.href = `https://t.me/${encodeURIComponent(authOptions.telegramBotUsername)}?startapp=auth`;
    });
}
const telegramMiniAppContactButton = document.getElementById('telegramMiniAppContactButton');
if (telegramMiniAppContactButton) {
    telegramMiniAppContactButton.addEventListener('click', startTelegramMiniAppContactSignIn);
}
const telegramQrApprovalButton = document.getElementById('telegramQrApprovalButton');
if (telegramQrApprovalButton) {
    telegramQrApprovalButton.addEventListener('click', () => signInWithTelegramMiniApp(true));
}
const telegramQrButton = document.getElementById('telegramQrButton');
if (telegramQrButton) telegramQrButton.addEventListener('click', startTelegramQrLogin);
const telegramQrCancelButton = document.getElementById('telegramQrCancelButton');
if (telegramQrCancelButton) telegramQrCancelButton.addEventListener('click', () => cancelTelegramQrLogin('QR sign-in cancelled.'));
const telegramAccountResetButton = document.getElementById('telegramAccountResetButton');
if (telegramAccountResetButton) telegramAccountResetButton.addEventListener('click', resetTelegramAccountSelection);
const telegramAccountReloadButton = document.getElementById('telegramAccountReloadButton');
if (telegramAccountReloadButton) telegramAccountReloadButton.addEventListener('click', reloadDefaultTelegramButton);

const signupMethodSelect = document.getElementById('signupMethod');
if (signupMethodSelect) signupMethodSelect.addEventListener('change', updateSignupMethod);
const signupPhoneInput = document.getElementById('signupPhone');
if (signupPhoneInput) signupPhoneInput.addEventListener('input', updateSignupMethod);
if (window.CountryPhone) {
    [
        document.getElementById('loginPhoneCountry'),
        document.getElementById('signupPhoneCountry'),
        document.getElementById('forgotPhoneCountry')
    ].forEach(select => {
        window.CountryPhone.populateSelect(select, 'ET', true);
        renderAuthPhoneCountry(select, 'ET');
    });
}
const signupPhoneCountry = document.getElementById('signupPhoneCountry');
if (signupPhoneCountry) signupPhoneCountry.addEventListener('change', updateSignupMethod);
const forgotPhoneInput = document.getElementById('forgotPhone');
if (forgotPhoneInput) forgotPhoneInput.addEventListener('input', updateForgotResetAvailability);
const forgotPhoneCountry = document.getElementById('forgotPhoneCountry');
if (forgotPhoneCountry) forgotPhoneCountry.addEventListener('change', updateForgotResetAvailability);

async function loadAuthPhoneCountry() {
    const response = await fetch('/api/site-settings', { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok || !result.success || !result.data) {
        throw new Error(result.message || `Could not load the website phone country (HTTP ${response.status}).`);
    }
    const countryIso = String(result.data.countryIso || 'ET').toUpperCase();
    if (!window.CountryPhone.countries.some(country => country.iso === countryIso)) {
        throw new Error('The website phone country is not configured correctly.');
    }
    const countrySelects = [
        document.getElementById('loginPhoneCountry'),
        document.getElementById('signupPhoneCountry'),
        document.getElementById('forgotPhoneCountry')
    ];
    countrySelects.forEach(select => {
        window.CountryPhone.populateSelect(select, countryIso, true);
        if (select) {
            select.title = 'Phone country is set by the website administrator.';
            renderAuthPhoneCountry(select, countryIso);
        }
    });
    authPhoneCountryReady = true;
    updateSignupMethod();
    updateForgotResetAvailability();
}

updateForgotResetAvailability();
loadAuthPhoneCountry().catch(error => {
    console.error('Could not load the Root-selected phone country:', error);
    showError(error.message || 'Could not load the website phone country.');
});
loadAuthOptions();
initializePasswordResetLink();

const authQuery = new URLSearchParams(window.location.search);
const referralCode = authQuery.get('ref');
if (referralCode) {
    const referralInput = document.getElementById('signupReferralCode');
    if (referralInput) referralInput.value = referralCode.trim().toUpperCase();
    switchTab('signup');
} else if (authQuery.get('mode') === 'signup') {
    switchTab('signup');
}
