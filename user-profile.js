// Mobile Menu Functionality
if (new URLSearchParams(window.location.search).get('popup') === '1') {
    document.body.classList.add('profile-popup-view');
}

function applyProfileTheme(value) {
    if (!window.siteThemePresets || !value) return;
    window.siteThemePresets.apply(value);
}

window.addEventListener('themeChanged', event => {
    applyProfileTheme(event.detail && (event.detail.palette || event.detail.theme));
});

window.addEventListener('storage', event => {
    if (window.siteThemePresets && window.siteThemePresets.isThemeStorageEvent(event)) {
        applyProfileTheme(window.siteThemePresets.getSavedTheme());
    }
});

window.addEventListener('message', event => {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    if (event.data && event.data.type === 'site-theme-change') {
        applyProfileTheme(event.data.palette);
    }
});

document.addEventListener('DOMContentLoaded', function() {
    // Wait for universal navigation to load first
    setTimeout(initializeUserProfile, 100);
});

function initializeUserProfile() {
    const mobileMenuToggle = document.getElementById('mobileMenuToggle');
    const sidebar = document.getElementById('sidebar');
    const closeSidebar = document.getElementById('closeSidebar');
    const mobileOverlay = document.getElementById('mobileOverlay');
    const responsibleToggle = document.getElementById('responsibleToggle');
    const responsibleContent = document.getElementById('responsibleContent');

    // Check if user is logged in
    const isLoggedIn = checkUserLoginStatus();
    
    if (isLoggedIn) {
        // Show user profile elements in universal navigation
        showUserProfileElements();
        
        // Load and update wallet balance from localStorage - update local balance display (hidden by default)
        let currentUser = {};
        try {
            currentUser = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
        } catch (error) {
            console.error('Could not read the signed-in player profile:', error);
        }
        const userBalance = parseFloat(currentUser.balance) || 0;
        const profileName = document.getElementById('profileDisplayName');
        const profileUsername = document.getElementById('profileUsername');
        const profilePhone = document.getElementById('profilePhone');
        const profileUserId = document.getElementById('profileUserId');
        const balanceAmountEl = document.getElementById('balanceAmount');
        const balanceToggleBtn = document.getElementById('balanceToggle');
        const displayName = currentUser.fullname || currentUser.fullName || currentUser.name || currentUser.username || 'Player';
        if (profileName) profileName.textContent = displayName;
        if (profileUsername) profileUsername.textContent = currentUser.username ? `@${currentUser.username}` : 'Username unavailable';
        if (profilePhone) profilePhone.textContent = currentUser.phone || currentUser.phoneNumber || currentUser.mobile || 'Phone number unavailable';
        if (profileUserId) profileUserId.textContent = `ID: ${currentUser.id || '—'}`;
        if (balanceAmountEl) {
            balanceAmountEl.innerHTML = `${userBalance.toFixed(2)} <span>ETB</span>`;
        }
        if (balanceToggleBtn) {
            balanceToggleBtn.innerHTML = '<i class="fas fa-eye-slash"></i> Hide';
        }
    }

    // Mobile menu toggle
    function toggleMobileMenu() {
        const isOpen = sidebar.classList.toggle('active');
        mobileOverlay.classList.toggle('active', isOpen);
        document.body.classList.toggle('profile-sidebar-open', isOpen);
        document.body.style.overflow = isOpen ? 'hidden' : '';
        if (mobileMenuToggle) {
            mobileMenuToggle.setAttribute('aria-expanded', String(isOpen));
            mobileMenuToggle.setAttribute('aria-label', isOpen ? 'Close profile menu' : 'Open profile menu');
        }
        if (isOpen) sidebar.scrollTop = 0;
    }

    function closeMobileMenu() {
        sidebar.classList.remove('active');
        mobileOverlay.classList.remove('active');
        document.body.classList.remove('profile-sidebar-open');
        document.body.style.overflow = '';
        if (mobileMenuToggle) {
            mobileMenuToggle.setAttribute('aria-expanded', 'false');
            mobileMenuToggle.setAttribute('aria-label', 'Open profile menu');
        }
    }

    // Event listeners for mobile menu
    if (mobileMenuToggle) {
        mobileMenuToggle.addEventListener('click', toggleMobileMenu);
    }

    if (closeSidebar) {
        closeSidebar.addEventListener('click', closeMobileMenu);
    }

    if (mobileOverlay) {
        mobileOverlay.addEventListener('click', closeMobileMenu);
    }

    const scrollTopButton = document.getElementById('profileScrollTop');
    const profileContent = document.querySelector('.content');
    const updateScrollTopVisibility = function() {
        const scrollPosition = Math.max(
            window.scrollY,
            document.documentElement.scrollTop,
            profileContent ? profileContent.scrollTop : 0
        );
        if (scrollTopButton) scrollTopButton.hidden = scrollPosition < 240;
    };

    window.addEventListener('scroll', updateScrollTopVisibility, { passive: true });
    if (profileContent) profileContent.addEventListener('scroll', updateScrollTopVisibility, { passive: true });
    updateScrollTopVisibility();

    if (scrollTopButton) {
        scrollTopButton.addEventListener('click', function() {
            if (document.body.classList.contains('profile-popup-view') && profileContent) {
                profileContent.scrollTo({
                    top: 0,
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
                });
            } else {
                window.scrollTo({
                    top: 0,
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
                });
            }
        });
    }

    // Close mobile menu when clicking on nav items
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', function(e) {
            // Remove active class from all nav items
            navItems.forEach(nav => nav.classList.remove('active'));
            // Add active class to clicked item
            this.classList.add('active');
            
            // Handle tab navigation
            const href = this.getAttribute('href');
            if (href && href.includes('?tab=')) {
                const tab = new URL(href, window.location.origin).searchParams.get('tab');
                if (tab) {
                    handleTabNavigation(tab);
                    // Update URL without page reload
                    const newUrl = new URL(window.location);
                    newUrl.searchParams.set('tab', tab);
                    window.history.pushState({}, '', newUrl);
                    e.preventDefault();
                }
            }
            
            // Close mobile menu on mobile
            if (window.innerWidth <= 768) {
                closeMobileMenu();
            }
        });
    });

    // Handle tab navigation based on URL parameter
    function handleTabNavigation(tab) {
        const contentHeader = document.querySelector('.content-header h1');
        const contentSubtitle = document.querySelector('.content-header .subtitle');
        const breadcrumbCurrent = document.querySelector('.breadcrumb-current');
        const contentArea = document.getElementById('tab-content-container');
        if (contentArea) {
            contentArea.dataset.activeTab = tab;
            contentArea.dataset.loadVersion = String((Number(contentArea.dataset.loadVersion) || 0) + 1);
        }
        
        // Update header and breadcrumb based on tab
        switch(tab) {
            case 'deposit':
                if (contentHeader) contentHeader.textContent = 'Deposit';
                if (contentSubtitle) contentSubtitle.textContent = 'Choose your preferred deposit method';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-arrow-down"></i> Deposit';
                showDepositContent();
                break;
            case 'withdraw':
                if (contentHeader) contentHeader.textContent = 'Withdraw';
                if (contentSubtitle) contentSubtitle.textContent = 'Withdraw funds to your account';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-arrow-up"></i> Withdraw';
                showWithdrawContent();
                break;
            case 'transactions':
                if (contentHeader) contentHeader.textContent = 'Transaction History';
                if (contentSubtitle) contentSubtitle.textContent = 'View all your transactions';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-history"></i> Transactions';
                showTransactionHistory();
                break;
            case 'bonus-earnings':
                if (contentHeader) contentHeader.textContent = 'Bonus Earnings';
                if (contentSubtitle) contentSubtitle.textContent = 'View your bonus and reward earnings';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-gift"></i> Bonus Earnings';
                showBonusEarnings();
                break;
            case 'bet-history':
                if (contentHeader) contentHeader.textContent = 'Bet History';
                if (contentSubtitle) contentSubtitle.textContent = 'View your betting history';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-dice"></i> Bet History';
                showBetHistory();
                break;
            case 'casino-history':
                if (contentHeader) contentHeader.textContent = 'Casino History';
                if (contentSubtitle) contentSubtitle.textContent = 'View your casino game history';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-coins"></i> Casino History';
                showCasinoHistory();
                break;
            case 'cancel-withdraw':
                if (contentHeader) contentHeader.textContent = 'Cancel Withdraw';
                if (contentSubtitle) contentSubtitle.textContent = 'Cancel pending withdrawals';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-ban"></i> Cancel Withdraw';
                showCancelWithdraw();
                break;
            case 'fund':
                if (contentHeader) contentHeader.textContent = 'Fund';
                if (contentSubtitle) contentSubtitle.textContent = 'Browse causes, donate, and track completed funds';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-heart"></i> Fund';
                showFundContent();
                break;
            case 'profile':
                if (contentHeader) contentHeader.textContent = 'Profile Information';
                if (contentSubtitle) contentSubtitle.textContent = 'Account details';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-user"></i> Profile';
                showProfileSettings();
                break;
            case 'my-cause':
                if (contentHeader) contentHeader.textContent = 'My Cause';
                if (contentSubtitle) contentSubtitle.textContent = 'Track your cause requests and posted fund causes';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-heart"></i> My Cause';
                showMyCauseContent();
                break;
            case 'wallet':
                if (contentHeader) contentHeader.textContent = 'Wallet';
                if (contentSubtitle) contentSubtitle.textContent = 'Manage your wallet and balance';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-wallet"></i> Wallet';
                showWalletContent();
                break;
            case 'referral':
                if (contentHeader) contentHeader.textContent = 'Referral Program';
                if (contentSubtitle) contentSubtitle.textContent = 'Invite friends and earn rewards';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-users"></i> Referral';
                showReferralContent();
                break;
            case 'cause-request':
                if (contentHeader) contentHeader.textContent = 'Cause Request';
                if (contentSubtitle) contentSubtitle.textContent = 'View and manage your fund cause requests';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-file-alt"></i> Cause Request';
                showCauseRequestContent();
                break;
            case 'own-post-fund':
                if (contentHeader) contentHeader.textContent = 'Own Post Fund';
                if (contentSubtitle) contentSubtitle.textContent = 'View your posted funds and track their progress';
                if (breadcrumbCurrent) breadcrumbCurrent.innerHTML = '<i class="fas fa-coins"></i> Own Post Fund';
                showOwnPostFundContent();
                break;
            default:
                showDepositContent();
        }
    }

    // Initialize tab based on URL parameter
    function initializeTab() {
        const urlParams = new URLSearchParams(window.location.search);
        const tab = urlParams.get('tab') || 'deposit';
        
        // Set active nav item
        navItems.forEach(item => {
            item.classList.remove('active');
            const itemHref = item.getAttribute('href');
            if (itemHref && itemHref.includes(`tab=${tab}`)) {
                item.classList.add('active');
            }
        });
        
        // Handle tab content
        handleTabNavigation(tab);
    }

    // Content display functions
    const PAYMENT_PROVIDER_ICONS = {
        santimpay: 'fas fa-wallet',
        chapa: 'fas fa-credit-card',
        lakipay: 'fas fa-mobile-alt',
        kachapay: 'fas fa-money-bill-wave',
        'cbe-birr': 'fas fa-university',
        telebirr: 'fas fa-mobile-alt'
    };

    async function getPaymentProviders(flow) {
        const response = await fetch('/api/payment-gateways/providers', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.providers)) {
            throw new Error(result.message || `Payment provider request failed (${response.status})`);
        }
        return result.providers.filter(provider =>
            provider.active && (flow === 'deposit' ? provider.depositsEnabled : provider.withdrawalsEnabled)
        );
    }

    function renderPaymentProviderCards(providers, flow) {
        return providers.map(provider => {
            const minimum = flow === 'deposit'
                ? provider.minimumAmount
                : provider.withdrawalMinimumAmount;
            const maximum = flow === 'deposit'
                ? provider.maximumAmount
                : provider.withdrawalMaximumAmount;
            return `
            <div class="card payment-provider-card" data-provider-id="${provider.id}" data-provider-kind="${flow}">
                <div class="card-icon">
                    <i class="${PAYMENT_PROVIDER_ICONS[provider.id] || 'fas fa-wallet'}"></i>
                </div>
                <h3>${provider.name}</h3>
                <p>${provider.mode === 'live' ? 'Live payment gateway' : 'Sandbox payment gateway'}</p>
                <div class="features">
                    <span class="feature">${minimum}–${maximum} ${provider.currency}</span>
                    <span class="feature">${flow === 'deposit' ? 'Deposit' : 'Withdrawal'}</span>
                </div>
                <button class="btn primary" type="button">
                    <i class="fas fa-arrow-right"></i>
                    ${provider.name} ${flow === 'deposit' ? 'Deposit' : 'Withdraw'}
                </button>
            </div>
        `;
        }).join('');
    }

    function createPaymentText(tagName, text, className) {
        const element = document.createElement(tagName);
        element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function openPaymentMethodDetails({
        title,
        eyebrow = 'PAYMENT METHOD',
        summary,
        details = [],
        instructionText,
        form,
        onClose = null
    }) {
        const existing = document.getElementById('profilePaymentMethodDetails');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'profilePaymentMethodDetails';
        overlay.className = 'profile-payment-method-overlay';
        overlay.setAttribute('role', 'presentation');

        const dialog = document.createElement('section');
        dialog.className = 'profile-payment-method-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'profilePaymentMethodTitle');

        const header = document.createElement('div');
        header.className = 'profile-payment-method-header';

        const headingWrap = document.createElement('div');
        headingWrap.className = 'profile-payment-method-heading';
        const eyebrowEl = createPaymentText('span', eyebrow, 'profile-payment-method-eyebrow');
        const titleEl = createPaymentText('h3', title, 'profile-payment-method-title');
        titleEl.id = 'profilePaymentMethodTitle';
        headingWrap.append(eyebrowEl, titleEl);

        const close = createPaymentText('button', '×', 'profile-payment-method-close');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close payment method details');
        const closeDialog = () => {
            overlay.remove();
            if (typeof onClose === 'function') onClose();
        };
        close.addEventListener('click', closeDialog);
        header.append(headingWrap, close);
        dialog.appendChild(header);

        if (summary) {
            const summaryEl = createPaymentText('p', summary, 'profile-payment-method-summary');
            dialog.appendChild(summaryEl);
        }

        if (details.length) {
            const detailList = document.createElement('dl');
            detailList.className = 'profile-payment-method-details';
            details.forEach(([label, value]) => {
                if (!value && value !== 0) return;
                const row = document.createElement('div');
                const term = createPaymentText('dt', label);
                const description = document.createElement('dd');
                if (typeof value === 'string' && (label.toLowerCase().includes('phone') || label.toLowerCase().includes('number') || label.toLowerCase().includes('ussd'))) {
                    const link = document.createElement('a');
                    link.href = label.toLowerCase().includes('phone') ? `tel:${String(value).replace(/[^\d+]/g, '')}` : `tel:${String(value).replace(/\s/g, '')}`;
                    link.textContent = value;
                    link.className = 'profile-payment-detail-link';
                    description.appendChild(link);
                } else {
                    description.textContent = value;
                }
                row.append(term, description);
                detailList.appendChild(row);
            });
            dialog.appendChild(detailList);
        }

        if (instructionText) {
            const instructions = createPaymentText('p', instructionText, 'profile-payment-method-instructions');
            dialog.appendChild(instructions);
        }

        if (form && typeof form === 'function') {
            const formWrap = form();
            if (formWrap) dialog.appendChild(formWrap);
        }

        overlay.appendChild(dialog);
        overlay.addEventListener('click', event => {
            if (event.target === overlay) closeDialog();
        });
        overlay.addEventListener('keydown', event => {
            if (event.key === 'Escape') closeDialog();
        });
        document.body.appendChild(overlay);
        close.focus();
    }

    async function getDepositSettings() {
        const response = await fetch('/api/deposit-settings', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.settings) {
            throw new Error(result.message || `Payment settings request failed (${response.status})`);
        }
        return result.settings;
    }

    function createPaymentLimitNotice(settings, flow) {
        const deposit = flow === 'deposit';
        const minimum = Number(settings[`wallet_${deposit ? 'deposit' : 'withdraw'}_min_amount`]) || 10;
        const maximum = Number(settings[`wallet_${deposit ? 'deposit' : 'withdraw'}_max_amount`]) || 1000000;
        return createPaymentText(
            'p',
            `${deposit ? 'Deposit' : 'Withdrawal'} limits: ${minimum.toLocaleString()}–${maximum.toLocaleString()} ETB.`,
            'wallet-limit-notice'
        );
    }

    function createPaymentModes(flow, settings) {
        const corepayEnabled = (settings.corepay_enabled === undefined
            ? settings.corpay_enabled
            : settings.corepay_enabled) === 'true';
        const corepayManualEnabled = settings.corepay_manual_enabled === 'true';
        const modes = [
            ...(settings.manual_payments_enabled !== 'false'
                ? [{ id: 'manual', label: 'Manual' }]
                : []),
            ...(settings.automatic_payments_enabled !== 'false'
                ? [{ id: 'automatic', label: 'Automatic' }]
                : []),
            ...(corepayEnabled && corepayManualEnabled ? [{ id: 'corepay', label: 'COREPAY' }] : [])
        ];
        const tabs = document.createElement('div');
        tabs.className = 'profile-payment-mode-tabs';
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', `${flow} payment method type`);
        const panels = document.createElement('div');
        panels.className = 'profile-payment-panels';

        modes.forEach((mode, index) => {
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.className = `profile-payment-mode-tab${index === 0 ? ' active' : ''}`;
            tab.dataset.userPaymentMode = mode.id;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', String(index === 0));
            tab.textContent = mode.label;
            tabs.appendChild(tab);

            const panel = document.createElement('section');
            panel.className = 'profile-payment-mode-panel';
            panel.dataset.userPaymentModePanel = mode.id;
            panel.hidden = index !== 0;
            panels.appendChild(panel);
        });
        if (!modes.length) {
            tabs.hidden = true;
            panels.appendChild(createPaymentText('p', 'No payment methods are currently available.', 'empty-state'));
        }

        tabs.addEventListener('click', event => {
            const tab = event.target.closest('[data-user-payment-mode]');
            if (!tab) return;
            tabs.querySelectorAll('[data-user-payment-mode]').forEach(item => {
                const active = item === tab;
                item.classList.toggle('active', active);
                item.setAttribute('aria-selected', String(active));
            });
            panels.querySelectorAll('[data-user-payment-mode-panel]').forEach(panel => {
                panel.hidden = panel.dataset.userPaymentModePanel !== tab.dataset.userPaymentMode;
            });
        });

        const container = document.createElement('section');
        container.className = 'profile-payment-flow';
        container.append(tabs, panels);
        return { container, panels };
    }

    function openManualPaymentPage(providerName, flow) {
        const providerSlug = {
            telebirr: 'telebirr',
            'e-birr': 'ebirr',
            'e birr': 'ebirr',
            'cbe birr': 'cbe',
            'cbe-birr': 'cbe',
            'bank transfer': 'bank-transfer',
            'cbe bank': 'cbe-bank',
            'awash bank': 'awash-bank',
            'dashen bank': 'dashen-bank',
            'abyssinia bank': 'abyssinia-bank'
        }[String(providerName || '').trim().toLowerCase()] || String(providerName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        if (new URLSearchParams(window.location.search).get('popup') === '1' && window.parent !== window) {
            window.parent.postMessage({
                type: 'profile-navigate-manual',
                provider: providerSlug,
                flow
            }, window.location.origin);
            return;
        }
        window.location.assign(`/manualpay/?provider=${encodeURIComponent(providerSlug)}&flow=${encodeURIComponent(flow)}`);
    }

    function renderCorepayPanel(panel, flow) {
        panel.appendChild(createPaymentText('h3', 'COREPAY'));
        panel.appendChild(createPaymentText(
            'p',
            'Agent-assisted deposits and withdrawals with available COREPAY recipients.'
        ));
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'profile-corepay-card';
        button.setAttribute('aria-label', `Open COREPAY ${flow} service`);
        const image = document.createElement('img');
        image.src = '/media/COREPAY1.jfif';
        image.alt = 'COREPAY';
        const label = createPaymentText('span', flow === 'deposit' ? 'Deposit with COREPAY' : 'Withdraw with COREPAY');
        button.append(image, label);
        button.addEventListener('click', () => {
            if (new URLSearchParams(window.location.search).get('popup') === '1' && window.parent !== window) {
                window.parent.postMessage({ type: 'profile-navigate-corepay', flow }, window.location.origin);
                return;
            }
            window.location.assign(`/corepay/?flow=${encodeURIComponent(flow)}`);
        });
        panel.appendChild(button);
    }

    function addManualDepositPanel(panel, settings) {
        const methods = [
            {
                name: 'Telebirr',
                key: 'manual_deposit_telebirr_enabled',
                image: settings.logo_telebirr || '/media/Telebirrlogo.png',
                details: [
                    ['Phone number', settings.telebirr_phone],
                    ['Account holder', settings.telebirr_holder],
                    ['Minimum deposit', settings.telebirr_min && `${settings.telebirr_min} ETB`]
                ]
            },
            {
                name: 'E-BIRR',
                key: 'manual_deposit_ebirr_enabled',
                image: settings.logo_ebirr || '/media/EBIRR.png',
                details: [
                    ['Phone number', settings.ebirr_phone],
                    ['Account holder', settings.ebirr_holder],
                    ['USSD', settings.ebirr_ussd],
                    ['Minimum deposit', settings.ebirr_min && `${settings.ebirr_min} ETB`]
                ]
            },
            {
                name: 'CBE BIRR',
                key: 'manual_deposit_cbe_enabled',
                image: settings.logo_cbe_birr || '/media/cbebirr.png',
                details: [
                    ['Phone number', settings.cbe_phone],
                    ['Account holder', settings.cbe_holder],
                    ['USSD', settings.cbe_ussd],
                    ['Minimum deposit', settings.cbe_min && `${settings.cbe_min} ETB`]
                ]
            },
            {
                name: 'Bank transfer',
                key: 'manual_deposit_bank_enabled',
                images: [
                    ['CBE Bank', settings.logo_cbe_bank || '/media/cbebirr.png'],
                    ['Awash Bank', settings.logo_awash_bank],
                    ['Dashen Bank', settings.logo_dashen_bank],
                    ['Abyssinia Bank', settings.logo_abyssinia_bank]
                ],
                icon: 'fa-university',
                details: [
                    ['Bank', settings.bank_name],
                    ['Account number', settings.bank_number],
                    ['Account holder', settings.bank_holder],
                    ['Minimum deposit', settings.bank_min && `${settings.bank_min} ETB`]
                ]
            }
        ].filter(method => settings[method.key] !== 'false');
        try {
            const providers = JSON.parse(settings.manual_payment_providers || '[]');
            if (Array.isArray(providers)) {
                providers.filter(provider => provider && provider.depositEnabled === true).forEach(provider => {
                    methods.push({
                        name: provider.name,
                        provider: `custom-${provider.id}`,
                        key: `manual_provider_${provider.id}_deposit_enabled`,
                        image: provider.logo || '',
                        logoText: provider.name.slice(0, 3).toUpperCase(),
                        details: provider.type === 'wallet'
                            ? [
                                ['Phone number', provider.phone],
                                ['Account holder', provider.accountHolder],
                                ['USSD', provider.ussd],
                                ['Minimum deposit', provider.minimum && `${provider.minimum} ETB`]
                            ]
                            : [
                                ['Account number', provider.accountNumber],
                                ['Account holder', provider.accountHolder],
                                ['Minimum deposit', provider.minimum && `${provider.minimum} ETB`]
                            ]
                    });
                });
            }
        } catch (error) {
            console.error('Could not parse configured manual deposit providers:', error);
        }
        panel.appendChild(createPaymentText('h3', 'Manual deposit'));
        if (!methods.length) {
            panel.appendChild(createPaymentText('p', 'No manual deposit methods are currently available.', 'empty-state'));
            return;
        }
        const grid = document.createElement('div');
        grid.className = 'profile-manual-payment-grid';
        methods.forEach(method => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'profile-manual-payment-card';
            card.addEventListener('click', () => openManualPaymentPage(method.provider || method.name, 'deposit'));
            if (method.images) {
                const logoList = document.createElement('span');
                logoList.className = 'profile-payment-logo-list';
                method.images.filter(([, imageUrl]) => imageUrl).forEach(([name, imageUrl]) => {
                    const image = document.createElement('img');
                    image.src = imageUrl;
                    image.alt = `${name} logo`;
                    image.loading = 'lazy';
                    logoList.appendChild(image);
                });
                if (logoList.childElementCount) card.appendChild(logoList);
                else {
                    const icon = document.createElement('i');
                    icon.className = `fas ${method.icon}`;
                    icon.setAttribute('aria-hidden', 'true');
                    card.appendChild(icon);
                }
            } else if (method.image) {
                const image = document.createElement('img');
                image.src = method.image;
                image.alt = `${method.name} logo`;
                image.loading = 'lazy';
                card.appendChild(image);
            } else if (method.logoText) {
                card.appendChild(createPaymentText('span', method.logoText, 'profile-payment-logo-text'));
            } else {
                const icon = document.createElement('i');
                icon.className = `fas ${method.icon}`;
                icon.setAttribute('aria-hidden', 'true');
                card.appendChild(icon);
            }
            card.appendChild(createPaymentText('span', method.name));
            grid.appendChild(card);
        });
        panel.appendChild(grid);
    }

    function showManualDepositDetails(method) {
        openManualPaymentPage(method.name, 'deposit');
        return;
    }

    function showManualDepositDetailsLegacy(method) {
        const detailRows = method.details.filter(([, value]) => value).map(([label, value]) => [label, value]);
        const minimumDeposit = Number(String(method.details.find(([label]) => label === 'Minimum deposit')?.[1] || '10').replace(/[^\d.]/g, '')) || 10;

        openPaymentMethodDetails({
            title: `${method.name} deposit`,
            eyebrow: 'MANUAL DEPOSIT',
            summary: method.name === 'Bank transfer'
                ? 'Transfer the exact amount and upload the reference so the team can verify your deposit.'
                : `Send the exact amount through ${method.name} and submit the transfer reference for review.`,
            details: detailRows,
            instructionText: method.name === 'Bank transfer'
                ? 'Transfer the exact amount to the bank account above. Use your username as the transfer description, then submit your request with the bank reference.'
                : `Dial the ${method.name} number or USSD code above to send the exact amount. Enter the transaction reference below after completing the transfer.`,
            form: () => {
                const form = document.createElement('form');
                form.className = 'profile-manual-deposit-form';

                const amountLabel = createPaymentText('label', 'Amount (ETB)');
                const amount = document.createElement('input');
                amount.name = 'amount';
                amount.type = 'number';
                amount.min = String(minimumDeposit);
                amount.max = '1000000';
                amount.step = '0.01';
                amount.required = true;
                amountLabel.appendChild(amount);

                const referenceLabel = createPaymentText('label', 'Transaction reference (optional)');
                const reference = document.createElement('input');
                reference.name = 'reference';
                reference.type = 'text';
                reference.maxLength = 120;
                reference.autocomplete = 'off';
                referenceLabel.appendChild(reference);

                const receiptLabel = createPaymentText('label', 'Payment receipt (optional, JPG/PNG up to 1.5 MB)');
                const receipt = document.createElement('input');
                receipt.name = 'receipt';
                receipt.type = 'file';
                receipt.accept = 'image/jpeg,image/png,.jpg,.jpeg,.png';
                receiptLabel.appendChild(receipt);

                const status = createPaymentText('p', '', 'profile-manual-deposit-status');
                status.setAttribute('role', 'status');
                const submit = createPaymentText('button', 'Submit Deposit Request', 'btn primary');
                submit.type = 'submit';

                form.append(amountLabel, referenceLabel, receiptLabel, submit, status);
                form.addEventListener('submit', async event => {
                    event.preventDefault();
                    let currentUser = {};
                    try {
                        currentUser = JSON.parse(
                            sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}'
                        );
                    } catch (error) {
                        console.error('Could not read the signed-in player:', error);
                        status.textContent = 'Could not read your account. Please sign in again.';
                        return;
                    }
                    const value = Number(amount.value);
                    if (!currentUser.id || !Number.isFinite(value) || value < minimumDeposit) {
                        status.textContent = 'Sign in and enter a valid deposit amount.';
                        return;
                    }
                    if (receipt.files[0] && (receipt.files[0].size > 1.5 * 1024 * 1024 ||
                        !['image/jpeg', 'image/png'].includes(receipt.files[0].type))) {
                        status.textContent = 'Choose a JPG or PNG receipt no larger than 1.5 MB.';
                        return;
                    }

                    submit.disabled = true;
                    status.textContent = 'Submitting deposit request…';
                    try {
                        const receiptImage = receipt.files[0]
                            ? await new Promise((resolve, reject) => {
                                const reader = new FileReader();
                                reader.onload = () => resolve(reader.result);
                                reader.onerror = () => reject(new Error('Could not read the selected receipt.'));
                                reader.readAsDataURL(receipt.files[0]);
                            })
                            : null;

                        const response = await fetch('/api/requests/create', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: {
                                'Content-Type': 'application/json',
                                Accept: 'application/json',
                                Authorization: `Bearer ${getProfileAppToken()}`
                            },
                            body: JSON.stringify({
                                userId: currentUser.id,
                                username: currentUser.username || currentUser.name || '',
                                type: 'Deposit',
                                amount: value,
                                description: method.name,
                                message: reference.value.trim(),
                                receipt_image: receiptImage
                            })
                        });
                        const result = await response.json();
                        if (!response.ok || !result.success) {
                            throw new Error(result.message || `Request failed (${response.status})`);
                        }
                        form.replaceChildren(createPaymentText(
                            'p',
                            `Deposit request #${result.requestId} submitted. Your wallet will be credited after review.`
                        ));
                    } catch (error) {
                        console.error('Could not submit the manual deposit request:', error);
                        status.textContent = error.message || 'Could not submit your deposit request.';
                        submit.disabled = false;
                    }
                });
                return form;
            }
        });
    }

    function addManualWithdrawPanel(panel, settings) {
        const methods = [
            ['Telebirr', 'telebirr', 'manual_withdraw_telebirr_enabled'],
            ['E-BIRR', 'ebirr', 'manual_withdraw_ebirr_enabled'],
            ['CBE BIRR', 'cbe', 'manual_withdraw_cbe_enabled'],
            ['CBE Bank', 'cbe-bank', 'manual_withdraw_cbe_bank_enabled'],
            ['Awash Bank', 'awash-bank', 'manual_withdraw_awash_bank_enabled'],
            ['Dashen Bank', 'dashen-bank', 'manual_withdraw_dashen_bank_enabled'],
            ['Abyssinia Bank', 'abyssinia-bank', 'manual_withdraw_abyssinia_bank_enabled']
        ].filter(([, , key]) => settings[key] !== 'false');
        try {
            const providers = JSON.parse(settings.manual_payment_providers || '[]');
            if (Array.isArray(providers)) {
                providers.filter(provider => provider && provider.withdrawEnabled === true).forEach(provider => {
                    methods.push([
                        provider.name,
                        `custom-${provider.id}`,
                        `manual_provider_${provider.id}_withdraw_enabled`,
                        provider.logo || '',
                        provider.name.slice(0, 3).toUpperCase()
                    ]);
                });
            }
        } catch (error) {
            console.error('Could not parse configured manual withdrawal providers:', error);
        }
        panel.appendChild(createPaymentText('h3', 'Manual withdrawal'));
        if (!methods.length) {
            panel.appendChild(createPaymentText('p', 'No manual withdrawal methods are currently available.', 'empty-state'));
            return;
        }

        const grid = document.createElement('div');
        grid.className = 'profile-manual-payment-grid';
        methods.forEach(([label, value, , logo, logoText]) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'profile-manual-payment-card';
            card.setAttribute('aria-label', `Open ${label} withdrawal flow`);
            card.addEventListener('click', () => openManualPaymentPage(value, 'withdraw'));
            if (logo) {
                const image = document.createElement('img');
                image.src = logo;
                image.alt = `${label} logo`;
                image.loading = 'lazy';
                card.append(image);
            } else if (logoText) {
                card.appendChild(createPaymentText('span', logoText, 'profile-payment-logo-text'));
            } else {
                const icon = document.createElement('i');
                icon.className = 'fas fa-wallet';
                icon.setAttribute('aria-hidden', 'true');
                card.appendChild(icon);
            }
            card.appendChild(createPaymentText('span', label));
            grid.appendChild(card);
        });
        panel.appendChild(grid);
    }

    function showDepositContent() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        contentArea.replaceChildren(createPaymentText('p', 'Loading payment methods…', 'empty-state'));
        Promise.all([getDepositSettings(), getPaymentProviders('deposit')]).then(([settings, providers]) => {
            if (!contentArea.isConnected) return;
            const { container, panels } = createPaymentModes('deposit', settings);
            const manualPanel = panels.querySelector('[data-user-payment-mode-panel="manual"]');
            const automaticPanel = panels.querySelector('[data-user-payment-mode-panel="automatic"]');
            const corepayPanel = panels.querySelector('[data-user-payment-mode-panel="corepay"]');
            if (manualPanel) addManualDepositPanel(manualPanel, settings);
            if (automaticPanel) {
                automaticPanel.innerHTML = providers.length
                    ? `<div class="deposit-methods">${renderPaymentProviderCards(providers, 'deposit')}</div>`
                    : '<p class="empty-state">No automatic deposit providers are currently available.</p>';
                automaticPanel.prepend(createPaymentLimitNotice(settings, 'deposit'));
                automaticPanel.querySelectorAll('.payment-provider-card').forEach(card => {
                    card.addEventListener('click', () => {
                        const provider = providers.find(item => item.id === card.dataset.providerId);
                        if (provider) startProviderCheckout(provider, 'deposit');
                    });
                });
            }
            if (manualPanel) manualPanel.prepend(createPaymentLimitNotice(settings, 'deposit'));
            if (corepayPanel && settings.corepay_manual_enabled === 'true') {
                corepayPanel.prepend(createPaymentLimitNotice(settings, 'deposit'));
                renderCorepayPanel(corepayPanel, 'deposit');
            }
            contentArea.replaceChildren(container);
        }).catch(error => {
            console.error('Could not load deposit methods:', error);
            contentArea.replaceChildren(createPaymentText(
                'p',
                'Could not load payment methods. Please refresh and try again.',
                'empty-state'
            ));
        });
    }

    function showWithdrawContent() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        contentArea.replaceChildren(createPaymentText('p', 'Loading withdrawal methods…', 'empty-state'));
        Promise.all([getDepositSettings(), getPaymentProviders('withdraw')]).then(([settings, providers]) => {
            if (!contentArea.isConnected) return;
            const { container, panels } = createPaymentModes('withdraw', settings);
            const manualPanel = panels.querySelector('[data-user-payment-mode-panel="manual"]');
            const automaticPanel = panels.querySelector('[data-user-payment-mode-panel="automatic"]');
            const corepayPanel = panels.querySelector('[data-user-payment-mode-panel="corepay"]');
            if (manualPanel) addManualWithdrawPanel(manualPanel, settings);
            if (automaticPanel) {
                automaticPanel.innerHTML = providers.length
                    ? `<div class="withdraw-methods">${renderPaymentProviderCards(providers, 'withdraw')}</div>`
                    : '<p class="empty-state">No automatic withdrawal providers are currently available.</p>';
                automaticPanel.prepend(createPaymentLimitNotice(settings, 'withdraw'));
                automaticPanel.querySelectorAll('.payment-provider-card').forEach(card => {
                    card.addEventListener('click', () => {
                        const provider = providers.find(item => item.id === card.dataset.providerId);
                        if (provider) startProviderCheckout(provider, 'withdraw');
                    });
                });
            }
            if (manualPanel) manualPanel.prepend(createPaymentLimitNotice(settings, 'withdraw'));
            if (corepayPanel && settings.corepay_manual_enabled === 'true') {
                corepayPanel.prepend(createPaymentLimitNotice(settings, 'withdraw'));
                renderCorepayPanel(corepayPanel, 'withdraw');
            }
            contentArea.replaceChildren(container);
        }).catch(error => {
            console.error('Could not load withdrawal methods:', error);
            contentArea.replaceChildren(createPaymentText(
                'p',
                'Could not load withdrawal methods. Please refresh and try again.',
                'empty-state'
            ));
        });
    }

    function openProviderMethodDetails(provider, flow) {
        const actionLabel = flow === 'deposit' ? 'Deposit' : 'Withdrawal';
        const minimumAmount = flow === 'deposit'
            ? Number(provider.minimumAmount)
            : Number(provider.withdrawalMinimumAmount);
        const maximumAmount = flow === 'deposit'
            ? Number(provider.maximumAmount)
            : Number(provider.withdrawalMaximumAmount);
        openPaymentMethodDetails({
            title: `${provider.name} ${actionLabel}`,
            eyebrow: flow === 'deposit' ? 'AUTOMATIC DEPOSIT' : 'AUTOMATIC WITHDRAWAL',
            summary: `Continue with ${provider.name} to ${flow === 'deposit' ? 'complete a secure wallet deposit' : 'request a verified withdrawal'} in a dedicated checkout flow.`,
            details: [
                ['Provider', provider.name],
                ['Mode', provider.mode === 'live' ? 'Live' : 'Sandbox'],
                ['Currency', provider.currency || 'ETB'],
                ['Limits', `${minimumAmount}–${maximumAmount} ${provider.currency || 'ETB'}`],
                ['Fee', `${provider.depositFeePercent || 0}%`]
            ],
            instructionText: `Proceed to the secure ${provider.name} checkout to complete this ${actionLabel.toLowerCase()}. The platform verifies the status before crediting your wallet or processing the withdrawal request.`,
            form: () => {
                const form = document.createElement('form');
                form.className = 'profile-payment-provider-form';

                const amountLabel = createPaymentText('label', `Amount (${provider.currency || 'ETB'})`);
                const amount = document.createElement('input');
                amount.type = 'number';
                amount.min = String(minimumAmount || 10);
                amount.max = String(maximumAmount || 1000000);
                amount.step = '0.01';
                amount.required = true;
                amount.value = String(minimumAmount || 10);
                amountLabel.appendChild(amount);

                const limitNotice = createPaymentText(
                    'p',
                    `Allowed amount: ${minimumAmount}–${maximumAmount} ${provider.currency || 'ETB'}.`,
                    'wallet-limit-notice'
                );
                limitNotice.setAttribute('role', 'status');
                limitNotice.setAttribute('aria-live', 'polite');
                const status = createPaymentText('p', '', 'profile-payment-provider-status');
                status.setAttribute('role', 'status');
                const submit = createPaymentText('button', `Continue to ${provider.name}`, 'btn primary');
                submit.type = 'submit';

                amount.addEventListener('input', () => {
                    const entered = Number(amount.value);
                    if (!amount.value || entered >= minimumAmount && entered <= maximumAmount) {
                        limitNotice.textContent = `Allowed amount: ${minimumAmount}–${maximumAmount} ${provider.currency || 'ETB'}.`;
                        limitNotice.dataset.limitState = 'valid';
                    } else if (entered < minimumAmount) {
                        limitNotice.textContent = `The minimum amount is ${minimumAmount} ${provider.currency || 'ETB'}.`;
                        limitNotice.dataset.limitState = 'invalid';
                    } else {
                        limitNotice.textContent = `The maximum amount is ${maximumAmount} ${provider.currency || 'ETB'}.`;
                        limitNotice.dataset.limitState = 'invalid';
                    }
                });
                form.append(amountLabel, limitNotice, submit, status);
                form.addEventListener('submit', async event => {
                    event.preventDefault();
                    const safeAmount = Number(amount.value);
                    if (!Number.isFinite(safeAmount) || safeAmount < minimumAmount || safeAmount > maximumAmount) {
                        status.textContent = `Enter an amount between ${minimumAmount} and ${maximumAmount} ${provider.currency || 'ETB'}.`;
                        return;
                    }
                    submit.disabled = true;
                    status.textContent = 'Connecting to the payment provider…';
                    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
                    if (!token) {
                        status.textContent = 'Please sign in again before making a payment.';
                        submit.disabled = false;
                        return;
                    }
                    try {
                        const response = await fetch(`/api/payment-gateways/${encodeURIComponent(provider.id)}/checkout`, {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: {
                                Authorization: `Bearer ${token}`,
                                'Content-Type': 'application/json',
                                Accept: 'application/json'
                            },
                            body: JSON.stringify({ amount: safeAmount })
                        });
                        const result = await response.json();
                        if (!response.ok || !result.success || !result.checkoutUrl) {
                            throw new Error(result.message || `Checkout request failed (${response.status})`);
                        }
                        const checkoutUrl = new URL(result.checkoutUrl);
                        const validCheckout = checkoutUrl.protocol === 'https:' &&
                            (provider.id === 'chapa'
                                ? checkoutUrl.hostname === 'checkout.chapa.co'
                                : provider.id === 'lakipay' && Boolean(checkoutUrl.hostname) && !checkoutUrl.username && !checkoutUrl.password);
                        if (!validCheckout) {
                            throw new Error('The server returned an invalid provider checkout URL.');
                        }
                        window.location.assign(checkoutUrl.href);
                    } catch (error) {
                        console.error('Could not start payment checkout:', error);
                        status.textContent = error.message || 'Could not start checkout.';
                        submit.disabled = false;
                    }
                });
                return form;
            }
        });
    }

    function startProviderCheckout(provider, flow = 'deposit') {
        openProviderMethodDetails(provider, flow);
    }

    async function verifyPaymentReturn() {
        const url = new URL(window.location.href);
        const txRef = url.searchParams.get('tx_ref');
        if (!txRef) return;
        const providerId = url.searchParams.get('provider') || 'chapa';
        const providerName = providerId === 'lakipay' ? 'LakiPay' : 'Chapa';
        if (!['chapa', 'lakipay'].includes(providerId)) return;

        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!token) return;
        const message = url.searchParams.get('status') === 'success'
            ? `Verifying your deposit with ${providerName}…`
            : `Checking your payment status with ${providerName}…`;
        const contentArea = document.getElementById('tab-content-container');
        let progressLabel = null;
        if (contentArea) {
            progressLabel = document.createElement('p');
            progressLabel.setAttribute('role', 'status');
            progressLabel.textContent = message;
            contentArea.prepend(progressLabel);
        }

        let verified = false;
        try {
            let result;
            for (let attempt = 0; attempt < 4; attempt += 1) {
                const response = await fetch(`/api/payment-gateways/transactions/${encodeURIComponent(providerId)}/verify`, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'Content-Type': 'application/json',
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({ tx_ref: txRef })
                });
                result = await response.json();
                if (response.status === 202 && result.status === 'pending') {
                    if (progressLabel) progressLabel.textContent = `Payment is still processing with ${providerName}…`;
                    if (attempt < 3) {
                        await new Promise(resolve => setTimeout(resolve, 2000));
                        continue;
                    }
                    alert(result.message || 'Payment is still processing. Refresh this page to check again.');
                    return;
                }
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `${providerName} has not confirmed the payment yet.`);
                }
                break;
            }

            verified = true;
            if (progressLabel) progressLabel.remove();
            if (result.status === 'sandbox_completed') {
                alert(`${providerName} sandbox test succeeded for ${Number(result.amount).toFixed(2)} ETB. Sandbox payments do not change your wallet balance.`);
            } else {
                const storage = sessionStorage.getItem('currentUser')
                    ? sessionStorage
                    : localStorage;
                const currentUser = JSON.parse(storage.getItem('currentUser') || '{}');
                currentUser.balance = result.balance;
                storage.setItem('currentUser', JSON.stringify(currentUser));
                const balance = document.getElementById('balanceAmount');
                if (balance) balance.innerHTML = `**** <span>ETB</span>`;
                alert(`${providerName} deposit confirmed: ${Number(result.amount).toFixed(2)} ETB.`);
            }
        } catch (error) {
            console.error(`Could not verify returned ${providerName} payment:`, error);
            if (progressLabel) progressLabel.textContent = error.message || 'Payment is not confirmed yet.';
            alert(error.message || 'Payment is not confirmed yet. You can refresh your transaction history later.');
        } finally {
            if (verified) {
                url.searchParams.delete('tx_ref');
                url.searchParams.delete('status');
                url.searchParams.delete('provider');
                window.history.replaceState({}, '', url);
            }
        }
    }

    function formatProfileHistoryDate(value) {
        const date = value ? new Date(value) : null;
        return date && !Number.isNaN(date.getTime())
            ? date.toLocaleString()
            : 'Date unavailable';
    }

    function formatProfileHistoryAmount(value) {
        const amount = Number(value);
        return Number.isFinite(amount)
            ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : '0.00';
    }

    function showProfileHistoryMessage(container, message) {
        container.replaceChildren();
        const empty = document.createElement('p');
        empty.className = 'empty-state';
        empty.textContent = message;
        container.appendChild(empty);
    }

    async function loadProfileBets(userId) {
        const response = await fetch(`/api/bets/${encodeURIComponent(userId)}`, {
            credentials: 'same-origin',
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.bets)) {
            throw new Error(result.message || `Could not load game history (HTTP ${response.status}).`);
        }
        return result.bets;
    }

    function createHistoryEntry(title, details, amount, amountClass, status) {
        const item = document.createElement('article');
        item.className = 'transaction-item history-entry';

        const text = document.createElement('div');
        text.className = 'transaction-details';
        const heading = document.createElement('h4');
        heading.textContent = title;
        const description = document.createElement('p');
        description.textContent = details;
        text.append(heading, description);
        item.appendChild(text);

        const result = document.createElement('div');
        result.className = `transaction-amount ${amountClass || ''}`.trim();
        result.textContent = amount;
        if (status) {
            const badge = document.createElement('span');
            badge.className = 'history-status';
            badge.textContent = status;
            result.appendChild(badge);
        }
        item.appendChild(result);
        return item;
    }

    function showTransactionHistory() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        const loadVersion = contentArea.dataset.loadVersion;
        contentArea.innerHTML = `
            <section class="transaction-history">
                <div class="transaction-filters">
                    <select class="filter-select" aria-label="Filter transaction type">
                        <option value="all">All transactions</option>
                        <option value="deposit">Deposits</option>
                        <option value="withdraw">Withdrawals</option>
                        <option value="bet">Bets</option>
                        <option value="win">Winnings</option>
                        <option value="lucky">Lucky Games</option>
                        <option value="fund">Cause funding</option>
                    </select>
                    <input type="date" class="date-filter" aria-label="From date">
                    <input type="date" class="date-filter" aria-label="To date">
                </div>
                <div class="transaction-list" aria-live="polite">
                    <p class="empty-state">Loading your transactions…</p>
                </div>
            </section>`;

        const user = getCurrentUser();
        const list = contentArea.querySelector('.transaction-list');
        const filters = contentArea.querySelectorAll('.transaction-filters > *');
        const token = getProfileAppToken();
        if (!user || user.id == null || !token) {
            showProfileHistoryMessage(list, 'Sign in to view your transaction history.');
            return;
        }

        const classify = transaction => {
            if (String(transaction.source || '').toLowerCase() === 'lucky') return 'lucky';
            const type = String(transaction.type || transaction.transaction_type || '').toLowerCase();
            if (type.includes('fund_donation') || type.includes('cause_funding')) return 'fund';
            if (type.includes('deposit') || type === 'charge') return 'deposit';
            if (type.includes('withdraw') || type === 'deduct') return 'withdraw';
            if (type.includes('bet') || type.includes('stake')) return 'bet';
            if (type.includes('win') || type.includes('payout') || type.includes('cashback')) return 'win';
            return 'other';
        };

        let optionalFailures = [];
        const render = transactions => {
            if (contentArea.dataset.activeTab !== 'transactions' ||
                contentArea.dataset.loadVersion !== loadVersion) return;
            const [typeFilter, fromDate, toDate] = filters;
            const shown = transactions.filter(transaction => {
                const category = classify(transaction);
                const day = String(transaction.created_at || '').slice(0, 10);
                return (typeFilter.value === 'all' || typeFilter.value === category) &&
                    (!fromDate.value || day >= fromDate.value) &&
                    (!toDate.value || day <= toDate.value);
            });
            list.replaceChildren();
            if (optionalFailures.length) {
                const warning = document.createElement('p');
                warning.className = 'history-warning';
                warning.setAttribute('role', 'status');
                warning.textContent = `Some history could not be loaded (${optionalFailures.join(', ')}). Showing available transactions.`;
                list.appendChild(warning);
            }
            if (!shown.length) {
                const empty = document.createElement('p');
                empty.className = 'empty-state';
                empty.textContent = transactions.length
                    ? 'No transactions match these filters.'
                    : 'No transactions have been recorded for this account yet.';
                list.appendChild(empty);
                return;
            }
            shown.forEach(transaction => {
                const category = classify(transaction);
                const rawAmount = Number(transaction.amount);
                const amount = Math.abs(Number.isFinite(rawAmount) ? rawAmount : 0);
                const transactionType = String(transaction.type || transaction.transaction_type || '').toLowerCase();
                const negative = rawAmount < 0 || category === 'withdraw' ||
                    category === 'bet' || category === 'fund' ||
                    (category === 'lucky' && /bet|stake|charge|deduct|spend|donat/.test(transactionType));
                const title = transaction.description || String(transaction.type || transaction.transaction_type || 'Account activity').replace(/[_-]+/g, ' ');
                const status = transaction.status ? String(transaction.status).replace(/[_-]+/g, ' ') : '';
                const source = {
                    automatic: 'Automatic payment',
                    manual: 'Manual request',
                    corepay: 'COREPAY',
                    fund: 'Cause funding',
                    lucky: 'Lucky Game'
                }[String(transaction.source || '').toLowerCase()];
                const details = [
                    source,
                    formatProfileHistoryDate(transaction.created_at),
                    `#${transaction.id}`
                ].filter(Boolean).join(' · ');
                list.appendChild(createHistoryEntry(
                    title,
                    details,
                    `${negative ? '−' : '+'}${formatProfileHistoryAmount(amount)} ETB`,
                    negative ? 'negative' : 'positive',
                    status
                ));
            });
        };

        filters.forEach(filter => filter.addEventListener('input', () => render(records)));
        let records = [];
        const fetchOptionalTransactions = async (url, key, label) => {
            try {
                const response = await fetch(url, {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
                });
                const result = await response.json();
                if (!response.ok || !result.success || !Array.isArray(result[key])) {
                    throw new Error(result.message || `Could not load ${label} (HTTP ${response.status}).`);
                }
                return result[key];
            } catch (error) {
                console.warn(`Could not load profile ${label}:`, error);
                optionalFailures.push(label);
                return [];
            }
        };
        fetch(`/api/game/transactions/${encodeURIComponent(user.id)}?limit=100`, {
            credentials: 'same-origin',
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
        }).then(async response => {
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.transactions)) {
                throw new Error(result.message || `Could not load transactions (HTTP ${response.status}).`);
            }
            records = result.transactions;
            render(records);
            const optionalRecords = await Promise.all([
                fetchOptionalTransactions(
                    `/api/fund/donations/${encodeURIComponent(user.id)}`,
                    'data',
                    'Cause Funding'
                ),
                fetchOptionalTransactions(
                    `/api/lucky/my-transactions/${encodeURIComponent(user.id)}`,
                    'transactions',
                    'Lucky Games'
                )
            ]);
            if (contentArea.dataset.activeTab !== 'transactions' ||
                contentArea.dataset.loadVersion !== loadVersion) return;
            const causeTransactions = optionalRecords[0].map(donation => ({
                id: `fund-${donation.id}`,
                type: 'fund_donation',
                amount: donation.amount,
                description: `Cause funding · ${donation.cause_name || 'Fund cause'}${donation.note ? ` · ${donation.note}` : ''}`,
                source: 'fund',
                created_at: donation.created_at,
                status: 'Completed'
            }));
            records = [...records, ...causeTransactions, ...optionalRecords[1]];
            render(records);
        }).catch(error => {
            console.error('Could not load profile transactions:', error);
            if (contentArea.dataset.activeTab === 'transactions' &&
                contentArea.dataset.loadVersion === loadVersion) {
                showProfileHistoryMessage(list, error.message || 'Transaction history is unavailable right now.');
            }
        });
    }

    function showBonusEarnings() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        const loadVersion = contentArea.dataset.loadVersion;
        contentArea.innerHTML = `
            <section class="bonus-earnings">
                <div class="history-summary bonus-earnings-summary" aria-live="polite"></div>
                <div class="bonus-earnings-list" aria-live="polite"><p class="empty-state">Loading bonus earnings…</p></div>
                <div class="history-pagination bonus-earnings-pagination">
                    <button class="btn outline bonus-earnings-previous" type="button">Previous</button>
                    <span class="bonus-earnings-page" aria-live="polite"></span>
                    <button class="btn outline bonus-earnings-next" type="button">Next</button>
                </div>
            </section>`;

        const list = contentArea.querySelector('.bonus-earnings-list');
        const summary = contentArea.querySelector('.bonus-earnings-summary');
        const pageLabel = contentArea.querySelector('.bonus-earnings-page');
        const previousButton = contentArea.querySelector('.bonus-earnings-previous');
        const nextButton = contentArea.querySelector('.bonus-earnings-next');
        const token = getProfileAppToken();
        if (!getCurrentUser() || !token) {
            showProfileHistoryMessage(list, 'Sign in to view bonus earnings.');
            summary.textContent = '';
            pageLabel.textContent = '';
            previousButton.disabled = true;
            nextButton.disabled = true;
            return;
        }

        let currentPage = 1;
        const loadPage = async page => {
            list.innerHTML = '<p class="empty-state">Loading bonus earnings…</p>';
            previousButton.disabled = true;
            nextButton.disabled = true;
            try {
                const response = await fetch(`/api/bonus-earnings?page=${page}&limit=10`, {
                    credentials: 'same-origin',
                    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
                });
                const result = await response.json();
                if (!response.ok || !result.success || !Array.isArray(result.transactions)) {
                    throw new Error(result.message || `Could not load bonus earnings (HTTP ${response.status}).`);
                }
                if (contentArea.dataset.activeTab !== 'bonus-earnings' ||
                    contentArea.dataset.loadVersion !== loadVersion) return;
                const pagination = result.pagination || {};
                currentPage = Number(pagination.page) || 1;
                const totalPages = Number(pagination.totalPages) || 0;
                summary.textContent = `${Number(pagination.total) || 0} bonus earnings · ${formatProfileHistoryAmount(
                    result.transactions.reduce((total, transaction) => total + (Number(transaction.amount) || 0), 0)
                )} ETB on this page`;
                pageLabel.textContent = totalPages
                    ? `Page ${currentPage} of ${totalPages}`
                    : 'No pages';
                previousButton.disabled = currentPage <= 1;
                nextButton.disabled = !totalPages || currentPage >= totalPages;
                list.replaceChildren();
                if (!result.transactions.length) {
                    showProfileHistoryMessage(list, 'No bonus earnings have been recorded for this account yet.');
                    return;
                }
                result.transactions.forEach(transaction => {
                    const wallet = transaction.wallet_type === 'bonus_balance' ? 'Bonus wallet' : 'Main wallet';
                    list.appendChild(createHistoryEntry(
                        transaction.source || 'Bonus reward',
                        `${formatProfileHistoryDate(transaction.created_at)} · ${wallet}`,
                        `+${formatProfileHistoryAmount(transaction.amount)} ETB`,
                        'positive',
                        'Earned'
                    ));
                });
            } catch (error) {
                console.error('Could not load bonus earnings:', error);
                if (contentArea.dataset.activeTab === 'bonus-earnings' &&
                    contentArea.dataset.loadVersion === loadVersion) {
                    showProfileHistoryMessage(list, error.message || 'Bonus earnings are unavailable right now.');
                    summary.textContent = '';
                    pageLabel.textContent = '';
                }
            }
        };
        previousButton.addEventListener('click', () => {
            if (currentPage > 1) loadPage(currentPage - 1);
        });
        nextButton.addEventListener('click', () => loadPage(currentPage + 1));
        loadPage(currentPage);
    }

    function showBetHistory() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        const loadVersion = contentArea.dataset.loadVersion;
        contentArea.innerHTML = `
            <section class="bet-history">
                <div class="bet-filters"><select class="filter-select" aria-label="Filter by game"><option value="all">All games</option></select></div>
                <div class="bet-summary history-summary"></div>
                <div class="bet-list" aria-live="polite"><p class="empty-state">Loading your bets…</p></div>
            </section>`;

        const user = getCurrentUser();
        const list = contentArea.querySelector('.bet-list');
        const gameFilter = contentArea.querySelector('.bet-filters select');
        if (!user || user.id == null) {
            showProfileHistoryMessage(list, 'Sign in to view your bet history.');
            return;
        }

        loadProfileBets(user.id).then(bets => {
            if (contentArea.dataset.activeTab !== 'bet-history' ||
                contentArea.dataset.loadVersion !== loadVersion) return;
            const gameLabels = {
                'sport-prediction': 'Sport Prediction',
                sportbet: 'Sport Bet',
                'virtual-casino': 'Virtual Casino',
                lucky: 'Lucky Game'
            };
            const gameTypes = [...new Set([...Object.keys(gameLabels),
                ...bets.map(bet => String(bet.game_type || '').trim()).filter(Boolean)
            ])].sort();
            gameTypes.forEach(gameType => {
                const option = document.createElement('option');
                option.value = gameType;
                option.textContent = gameLabels[gameType] || String(gameType).replace(/[_-]+/g, ' ');
                gameFilter.appendChild(option);
            });
            const render = () => {
                const selectedGame = gameFilter.value;
                const isSportFilter = selectedGame === 'sport-prediction' || selectedGame === 'sportbet';
                const shown = bets.filter(bet => selectedGame === 'all' ||
                    (isSportFilter
                        ? bet.game_type === 'sport-prediction' || bet.game_type === 'sportbet'
                        : bet.game_type === selectedGame));
                const totalStake = shown.reduce((total, bet) => total + (Number(bet.stake_amount) || 0), 0);
                const totalWins = shown.reduce((total, bet) => total + (Number(bet.actual_win) || 0), 0);
                contentArea.querySelector('.bet-summary').textContent =
                    `${shown.length} bets · ${formatProfileHistoryAmount(totalStake)} ETB staked · ${formatProfileHistoryAmount(totalWins)} ETB won`;
                list.replaceChildren();
                if (!shown.length) {
                    showProfileHistoryMessage(list, bets.length
                        ? 'No bets match this game.'
                        : 'No bets have been recorded for this account yet.');
                    return;
                }
                shown.forEach(bet => {
                    const stake = Number(bet.stake_amount) || 0;
                    const win = Number(bet.actual_win) || 0;
                    const status = String(bet.status || 'pending').toLowerCase();
                    const result = status === 'open' || status === 'pending'
                        ? 'Pending'
                        : win > 0 ? `Won ${formatProfileHistoryAmount(win)} ETB` : status === 'won' ? 'Won' : 'Lost';
                    list.appendChild(createHistoryEntry(
                        bet.game_name || bet.game_type || 'Game',
                        `${formatProfileHistoryDate(bet.created_at)}${bet.ticket_number ? ` · Ticket ${bet.ticket_number}` : ''} · #${bet.id}`,
                        `Bet ${formatProfileHistoryAmount(stake)} ETB`,
                        'negative',
                        result
                    ));
                });
            };
            gameFilter.addEventListener('change', render);
            render();
        }).catch(error => {
            console.error('Could not load profile bet history:', error);
            if (contentArea.dataset.activeTab === 'bet-history' &&
                contentArea.dataset.loadVersion === loadVersion) {
                showProfileHistoryMessage(list, error.message || 'Bet history is unavailable right now.');
            }
        });
    }

    function showCasinoHistory() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        const loadVersion = contentArea.dataset.loadVersion;
        contentArea.innerHTML = `
            <section class="casino-history">
                <div class="casino-stats history-summary" aria-live="polite"></div>
                <div class="casino-list" aria-live="polite"><p class="empty-state">Loading your casino history…</p></div>
            </section>`;

        const user = getCurrentUser();
        const list = contentArea.querySelector('.casino-list');
        if (!user || user.id == null) {
            showProfileHistoryMessage(list, 'Sign in to view your casino history.');
            return;
        }

        loadProfileBets(user.id).then(allBets => {
            if (contentArea.dataset.activeTab !== 'casino-history' ||
                contentArea.dataset.loadVersion !== loadVersion) return;
            const casinoBets = allBets.filter(bet =>
                /casino|slot|plinko|boom.?mines|minesweeper|spin.?win.?vr|spinwin.?virtual|roulette|crash|aviator|keno/i
                    .test(`${bet.game_type || ''} ${bet.game_name || ''}`)
            );
            const totalStake = casinoBets.reduce((total, bet) => total + (Number(bet.stake_amount) || 0), 0);
            const totalWins = casinoBets.reduce((total, bet) => total + (Number(bet.actual_win) || 0), 0);
            contentArea.querySelector('.casino-stats').textContent =
                `${casinoBets.length} rounds · ${formatProfileHistoryAmount(totalStake)} ETB played · ${formatProfileHistoryAmount(totalWins)} ETB won`;
            list.replaceChildren();
            if (!casinoBets.length) {
                showProfileHistoryMessage(list, 'No casino rounds have been recorded for this account yet.');
                return;
            }
            casinoBets.forEach(bet => {
                const win = Number(bet.actual_win) || 0;
                const status = String(bet.status || 'pending').toLowerCase();
                list.appendChild(createHistoryEntry(
                    bet.game_name || bet.game_type || 'Casino game',
                    `${formatProfileHistoryDate(bet.created_at)} · #${bet.id}`,
                    `Bet ${formatProfileHistoryAmount(bet.stake_amount)} ETB`,
                    'negative',
                    status === 'open' || status === 'pending'
                        ? 'Pending'
                        : win > 0 ? `Won ${formatProfileHistoryAmount(win)} ETB` : status === 'won' ? 'Won' : 'Lost'
                ));
            });
        }).catch(error => {
            console.error('Could not load casino history:', error);
            if (contentArea.dataset.activeTab === 'casino-history' &&
                contentArea.dataset.loadVersion === loadVersion) {
                showProfileHistoryMessage(list, error.message || 'Casino history is unavailable right now.');
            }
        });
    }

    function showCancelWithdraw() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        const loadVersion = contentArea.dataset.loadVersion;
        contentArea.innerHTML = `
            <section class="cancel-withdraw">
                <h2>Withdrawal Requests</h2>
                <p>Cancel pending requests. Completed, rejected, and cancelled requests remain in your history.</p>
                <p class="withdrawal-history-status" role="status" aria-live="polite"></p>
                <div class="pending-withdrawals" aria-live="polite"><p class="empty-state">Loading withdrawal requests…</p></div>
            </section>`;

        const user = getCurrentUser();
        const list = contentArea.querySelector('.pending-withdrawals');
        const status = contentArea.querySelector('.withdrawal-history-status');
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        if (!user || user.id == null) {
            showProfileHistoryMessage(list, 'Sign in to view withdrawal requests.');
            return;
        }
        if (!token) {
            showProfileHistoryMessage(list, 'Sign in to view withdrawal requests.');
            return;
        }

        const loadRequests = async () => {
            const response = await fetch('/api/requests/me', {
                credentials: 'same-origin',
                headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
            });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.requests)) {
                throw new Error(result.message || `Could not load withdrawal requests (HTTP ${response.status}).`);
            }
            if (contentArea.dataset.activeTab !== 'cancel-withdraw' ||
                contentArea.dataset.loadVersion !== loadVersion) return;
            const entries = result.requests;
            list.replaceChildren();
            if (!entries.length) {
                showProfileHistoryMessage(list, 'No withdrawal requests have been recorded for this account.');
                return;
            }
            entries.forEach(entry => {
                const requestStatus = String(entry.status || 'pending').toLowerCase();
                const item = createHistoryEntry(
                    entry.description || entry.type || 'Withdrawal request',
                    `${formatProfileHistoryDate(entry.created_at)} · Request #${entry.id}`,
                    `${formatProfileHistoryAmount(entry.amount)} ETB`,
                    'negative',
                    requestStatus.charAt(0).toUpperCase() + requestStatus.slice(1)
                );
                if (requestStatus === 'pending') {
                    const cancelButton = document.createElement('button');
                    cancelButton.type = 'button';
                    cancelButton.className = 'btn outline cancel-withdraw-request';
                    cancelButton.textContent = 'Cancel request';
                    cancelButton.addEventListener('click', async () => {
                        cancelButton.disabled = true;
                        cancelButton.textContent = 'Cancelling…';
                        if (status) status.textContent = '';
                        try {
                            const cancelResponse = await fetch(`/api/requests/${encodeURIComponent(entry.id)}/cancel`, {
                                method: 'POST',
                                credentials: 'same-origin',
                                headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
                            });
                            const cancelResult = await cancelResponse.json();
                            if (!cancelResponse.ok || !cancelResult.success) {
                                throw new Error(cancelResult.message || `Could not cancel withdrawal (HTTP ${cancelResponse.status}).`);
                            }
                            if (status) status.textContent = cancelResult.message || 'Withdrawal request cancelled.';
                            await loadRequests();
                        } catch (error) {
                            if (status) status.textContent = error.message || 'Could not cancel this withdrawal request.';
                            cancelButton.disabled = false;
                            cancelButton.textContent = 'Cancel request';
                        }
                    });
                    item.appendChild(cancelButton);
                }
                list.appendChild(item);
            });
        };
        loadRequests().catch(error => {
            console.error('Could not load withdrawal history:', error);
            if (contentArea.dataset.activeTab === 'cancel-withdraw' &&
                contentArea.dataset.loadVersion === loadVersion) {
                showProfileHistoryMessage(list, error.message || 'Withdrawal history is unavailable right now.');
            }
        });
    }

    // Fund Tab Content - Causes, Request Cause, Completed Funds
    function showFundContent() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;

        contentArea.innerHTML = `
            <div class="fund-tab-content">
                <!-- Fund Main Tabs -->
                <div class="fund-main-tabs">
                    <button class="fund-main-tab-btn active" data-fund-tab="cause-cards" onclick="switchFundMainTab('cause-cards')">
                        <i class="fas fa-heart"></i> Cause Fund Cards
                    </button>
                    <button class="fund-main-tab-btn" data-fund-tab="my-donations" onclick="switchFundMainTab('my-donations')">
                        <i class="fas fa-list"></i> My Donations
                    </button>
                    <button class="fund-main-tab-btn" data-fund-tab="request-cause" onclick="switchFundMainTab('request-cause')">
                        <i class="fas fa-clipboard"></i> Request Cause
                    </button>
                    <button class="fund-main-tab-btn" data-fund-tab="completed-funds" onclick="switchFundMainTab('completed-funds')">
                        <i class="fas fa-check-circle"></i> Completed Funds
                    </button>
                </div>

                <!-- Tab: Cause Fund Cards -->
                <div id="fundTabPanel-cause-cards" class="fund-main-tab-panel active">
                    <div class="fund-filter-tabs">
                        <span class="fund-filter-label">Filter:</span>
                        <button class="fund-filter-btn active" data-fund-filter="all" onclick="switchFundFilter('all')">🏠 All Causes</button>
                        <button class="fund-filter-btn" data-fund-filter="healthy" onclick="switchFundFilter('healthy')">🏥 Fund by Healthy</button>
                        <button class="fund-filter-btn" data-fund-filter="economy" onclick="switchFundFilter('economy')">📉 Fund by Economical Shortage</button>
                        <button class="fund-filter-btn" data-fund-filter="education" onclick="switchFundFilter('education')">🎓 Fund to Education</button>
                        <button class="fund-filter-btn" data-fund-filter="work" onclick="switchFundFilter('work')">🛠️ Fund to Work Support</button>
                        <button class="fund-filter-btn" data-fund-filter="religion" onclick="switchFundFilter('religion')">🕌 Fund to Religion</button>
                    </div>
                    
                    <div class="fund-section-header">
                        <h2 id="fundSectionTitle">All Causes</h2>
                        <span id="fundCardsCount" class="fund-cards-count">0 causes</span>
                    </div>
                    
                    <div class="fund-cards-grid" id="fundCardsContainer">
                        <div class="fund-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                            <p>Loading causes...</p>
                        </div>
                    </div>
                    
                    <div class="fund-quick-stats">
                        <div class="fund-stat-card">
                            <div class="fund-stat-label">Active Causes</div>
                            <div id="statCauseCount" class="fund-stat-value">0</div>
                        </div>
                        <div class="fund-stat-card">
                            <div class="fund-stat-label">Total Raised</div>
                            <div id="statTotalRaised" class="fund-stat-value">0 ETB</div>
                        </div>
                    </div>
                </div>

                <!-- Tab: This signed-in user's own donations -->
                <div id="fundTabPanel-my-donations" class="fund-main-tab-panel" style="display: none;">
                    <div class="fund-completed-header">
                        <h3><i class="fas fa-heart"></i> My Donations</h3>
                        <button class="btn outline small" onclick="loadMyFundDonations()">
                            <i class="fas fa-sync"></i> Refresh
                        </button>
                    </div>
                    <p class="fund-completed-desc">Your direct donations and donations made automatically while you play.</p>
                    <div id="myFundDonationSummary" class="fund-quick-stats"></div>
                    <div class="fund-my-donations-grid">
                        <section>
                            <h4>Direct Donations</h4>
                            <div id="myFundDirectDonations" class="fund-completed-list">
                                <div class="fund-loading"><i class="fas fa-spinner fa-spin"></i><p>Open this tab to load your donations.</p></div>
                            </div>
                        </section>
                        <section>
                            <h4>Automatic Donations While Playing</h4>
                            <div id="myFundAutoDonations" class="fund-completed-list">
                                <div class="fund-loading"><i class="fas fa-spinner fa-spin"></i><p>Open this tab to load your donations.</p></div>
                            </div>
                        </section>
                    </div>
                </div>

                <!-- Tab: Request Cause -->
                <div id="fundTabPanel-request-cause" class="fund-main-tab-panel" style="display: none;">
                    <div class="fund-request-content">
                        <h3>Request a New Cause</h3>
                        <p class="fund-request-subtitle">Fill out the form below to request a cause to be posted. Admin will review and approve.</p>
                        <button class="btn primary" onclick="openFundRequestFromProfile()">
                            <i class="fas fa-plus"></i> Submit New Cause Request
                        </button>
                    </div>
                </div>

                <!-- Tab: Completed Funds -->
                <div id="fundTabPanel-completed-funds" class="fund-main-tab-panel" style="display: none;">
                    <div class="fund-completed-header">
                        <h3>✅ Completed Funds</h3>
                        <button class="btn outline small" onclick="loadCompletedFunds()">
                            <i class="fas fa-sync"></i> Refresh
                        </button>
                    </div>
                    <p class="fund-completed-desc">Funds that have reached their goal. Platform fees have been deducted based on settings.</p>
                    <div id="completedFundsList" class="fund-completed-list">
                        <div class="fund-loading">
                            <i class="fas fa-spinner fa-spin"></i>
                            <p>Click Refresh to load completed funds</p>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Initialize fund tab functionality
        initFundTab();
    }

    // Initialize tab on page load
    initializeTab();
    verifyPaymentReturn();

    // ===== FUND TAB FUNCTIONALITY =====
    let currentFundFilter = 'all';
    let fundCauseCache = [];

    function initFundTab() {
        // Load causes from localStorage/server
        loadFundCauses();
    }

    function loadFundCauses() {
        // Load from localStorage (published posts from dashboard)
        try {
            const raw = localStorage.getItem('fundPublishedPosts');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    fundCauseCache = parsed;
                }
            }
        } catch (e) {
            fundCauseCache = [];
        }

        // Render initial data from localStorage
        renderFundCauseCards();

        // Also try to fetch from server
        fetch('/api/fund/posts?status=active')
            .then(res => res.json())
            .then(data => {
                if (data.success && Array.isArray(data.posts)) {
                    const mapped = data.posts.map(p => {
                        const categoryMap = {
                            health: 'healthy',
                            economy: 'economy',
                            education: 'education',
                            emergency: 'healthy',
                            community: 'work',
                            work: 'work',
                            religion: 'religion',
                            animals: 'religion',
                            other: 'economy'
                        };
                        return {
                            id: p.id,
                            category: categoryMap[p.category] || 'healthy',
                            icon: p.icon || '💝',
                            name: p.title,
                            description: p.description || '',
                            goal: p.goal || 0,
                            raised: p.raised || 0,
                            raised_direct: p.raised_direct || 0,
                            raised_gaming: p.raised_gaming || 0,
                            donors: p.donors || 0,
                            method: p.method || 'both',
                            image: p.image || null,
                            win_rate: p.win_rate !== undefined && p.win_rate !== null && Number.isFinite(Number(p.win_rate)) ? Number(p.win_rate) : 0.5,
                            stake_rate: p.stake_rate !== undefined && p.stake_rate !== null && Number.isFinite(Number(p.stake_rate)) ? Number(p.stake_rate) : 0.1,
                            platform_fee_percent: p.platform_fee_percent || 2,
                            platform_fee_target: p.platform_fee_target || 'completed',
                            status: p.status || 'active',
                            causer: p.causer || null,
                            created_at: p.created_at
                        };
                    });
                    fundCauseCache = mapped;
                    try { localStorage.setItem('fundPublishedPosts', JSON.stringify(mapped)); } catch (e) {}
                }
                renderFundCauseCards();
            })
            .catch(() => {
                renderFundCauseCards();
            });
    }

    function getFundCauses() { return fundCauseCache; }

    function getFundPercent(cause) {
        const goal = Number(cause.goal) || 0;
        if (goal <= 0) return 0;
        return Math.min(100, Math.round(((Number(cause.raised) || 0) / goal) * 100));
    }

    function formatFundAmount(value) {
        const n = Number(value) || 0;
        if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1) + 'M';
        if (n >= 1000) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'K';
        return n.toLocaleString();
    }

    function formatFundMoney(value) {
        return (Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function escapeFundText(value) {
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, '&')
            .replace(/</g, '<')
            .replace(/>/g, '>')
            .replace(/"/g, '"')
            .replace(/'/g, '&#039;');
    }

    const FUND_CATEGORIES = {
        healthy:   { id: 'healthy',   label: 'Fund by Healthy',              short: 'HEALTHY',   icon: '🏥', color: '#00E5FF', fill: 'linear-gradient(90deg, #00E5FF, #FFD700)' },
        economy:   { id: 'economy',   label: 'Fund by Economical Shortage', short: 'ECONOMY',   icon: '📉', color: '#FF9800', fill: 'linear-gradient(90deg, #FF9800, #FFD700)' },
        education: { id: 'education', label: 'Fund to Education',            short: 'EDUCATION', icon: '🎓', color: '#4CAF50', fill: 'linear-gradient(90deg, #4CAF50, #FFD700)' },
        work:      { id: 'work',      label: 'Fund to Work Support',         short: 'WORK',      icon: '🛠️', color: '#2196F3', fill: 'linear-gradient(90deg, #2196F3, #FFD700)' },
        religion:  { id: 'religion',  label: 'Fund to Religion',            short: 'RELIGION',  icon: '🕌', color: '#CE93D8', fill: 'linear-gradient(90deg, #CE93D8, #FFD700)' }
    };

    const FUND_FILTER_LABELS = Object.assign(
        { all: 'All Causes' },
        Object.keys(FUND_CATEGORIES).reduce((acc, key) => {
            acc[key] = FUND_CATEGORIES[key].label;
            return acc;
        }, {})
    );

    function renderFundCauseCards() {
        const container = document.getElementById('fundCardsContainer');
        if (!container) return;

        const all = getFundCauses();
        const activePosts = all.filter(c => c.status === 'active' || !c.status);
        const cards = currentFundFilter === 'all'
            ? activePosts
            : activePosts.filter(c => c.category === currentFundFilter);

        const statCount = document.getElementById('statCauseCount');
        if (statCount) statCount.textContent = activePosts.length;
        const statRaised = document.getElementById('statTotalRaised');
        if (statRaised) {
            const total = activePosts.reduce((sum, c) => sum + (Number(c.raised) || 0), 0);
            statRaised.textContent = formatFundAmount(total) + ' ETB';
        }

        const countEl = document.getElementById('fundCardsCount');
        if (countEl) countEl.textContent = cards.length === 1 ? '1 cause' : cards.length + ' causes';

        if (cards.length === 0) {
            container.innerHTML =
                '<div class="fund-empty-state"><div class="icon">💝</div>' +
                '<p>No active causes in this category</p>' +
                '<p style="font-size: 0.75rem; margin-top: 6px; color: rgba(255,255,255,0.3);">Check back later!</p></div>';
            return;
        }

        container.innerHTML = cards.map(createFundCauseCard).join('');
    }

    function createFundCauseCard(cause) {
        const meta = FUND_CATEGORIES[cause.category] || FUND_CATEGORIES.healthy;
        const percent = getFundPercent(cause);
        const goal = Number(cause.goal) || 0;
        const direct = Number(cause.raised_direct) || 0;
        const gaming = Number(cause.raised_gaming) || 0;
        const raised = Number(cause.raised) || 0;
        const completed = goal > 0 && raised >= goal;
        const remaining = Math.max(0, Math.round((goal - raised) * 100) / 100);
        const icon = cause.icon || meta.icon;

        const method = cause.method || 'both';
        const allowDirect = method === 'direct' || method === 'both';
        const allowGaming = method === 'gaming' || method === 'both';
        const methodLabels = { direct: 'Direct', gaming: 'Gaming Auto', both: 'Both' };
        const methodIcons = { direct: '💝', gaming: '🎮', both: '💞' };

        let mediaHTML;
        const hasImage = cause.image && cause.image.length > 30 &&
                         (cause.image.startsWith('data:image') || cause.image.startsWith('http'));
        if (hasImage) {
            mediaHTML = '<img src="' + cause.image + '" alt="' + escapeFundText(cause.name) + '" class="fund-cause-image" onerror="this.style.display=\'none\'; this.nextElementSibling.style.display=\'flex\'">' +
                        '<div class="fund-cause-icon" style="display: none;">' + icon + '</div>';
        } else {
            mediaHTML = '<div class="fund-cause-icon">' + icon + '</div>';
        }

        const cardOnClick = 'openFundCauseDetail(\'' + cause.id + '\')';
        const cardTitle = 'Click to view cause details';

        const autoRowHTML = (function() {
            if (allowGaming) {
                const winRatePct = Math.round((cause.win_rate !== undefined && cause.win_rate !== null ? Number(cause.win_rate) : 0.5) * 100);
                const stakeRatePct = Math.round((cause.stake_rate !== undefined && cause.stake_rate !== null ? Number(cause.stake_rate) : 0.1) * 100);
                return '<div class="fund-auto-row">' +
                    '<span class="fund-auto-label">Auto Fund' +
                        '<span class="fund-auto-rate">' + winRatePct + '% win &middot; ' + stakeRatePct + '% stake</span>' +
                    '</span>' +
                    '<label class="fund-switch" title="Send ' + winRatePct + '% of each win and ' + stakeRatePct + '% of each stake here">' +
                        '<input type="checkbox" ' +
                            ' onchange="requestFundAutoToggle(\'' + cause.id + '\', this.checked)"' +
                            ' aria-label="Auto fund ' + escapeFundText(cause.name) + '">' +
                        '<span class="fund-slider"></span>' +
                    '</label>' +
                '</div>';
            } else {
                return '<div class="fund-auto-row">' +
                '<span class="fund-auto-label">Auto Fund' +
                    '<span class="fund-auto-rate">Direct donations only</span>' +
                '</span>' +
            '</div>';
            }
        })();

        let donateBtnHTML;
        if (completed) {
            donateBtnHTML = '<button class="fund-cause-btn" onclick="event.stopPropagation(); openFundCauseDetail(\'' + cause.id + '\');">' +
                '🏆 VIEW RECEIPTS' +
                '</button>';
        } else if (allowDirect) {
            donateBtnHTML = '<button class="fund-cause-btn" onclick="event.stopPropagation(); openFundCauseDetail(\'' + cause.id + '\');">' +
                '💝 DONATE NOW' +
                '</button>';
        } else {
            donateBtnHTML = '<button class="fund-cause-btn" onclick="event.stopPropagation(); showFundToast(\'This cause only accepts gaming auto-funding. Turn on auto-fund to contribute while you play.\');" style="background: linear-gradient(135deg, #667eea, #764ba2);">' +
                '⚡ Auto-Fund Only' +
                '</button>';
        }

        return '' +
            '<div class="fund-cause-card ' + meta.id + (completed ? ' goal-done' : '') + '" onclick="' + cardOnClick + '" title="' + cardTitle + '">' +
                '<div class="fund-cause-tag">' + meta.short + '</div>' +
                '<div class="fund-cause-method-badge" title="Funding: ' + methodLabels[method] + '">' + (methodIcons[method] || '💞') + ' ' + methodLabels[method] + '</div>' +
                (completed ? '<div class="fund-goal-done-flag">✓ GOAL COMPLETE</div>' : '') +
                mediaHTML +
                '<h3 class="fund-cause-title">' + escapeFundText(cause.name) + '</h3>' +
                '<p class="fund-cause-desc">' + escapeFundText(cause.description || '') + '</p>' +
                autoRowHTML +
                '<div class="fund-cause-progress">' +
                    '<div class="fund-cause-progress-row">' +
                        '<span class="fund-cause-progress-label">Funded</span>' +
                        '<span class="fund-cause-progress-value">' + percent + '%</span>' +
                    '</div>' +
                    '<div class="fund-cause-progress-bar">' +
                        '<div class="fund-cause-progress-fill" style="width: ' + percent + '%;"></div>' +
                    '</div>' +
                '</div>' +
                '<div class="fund-cause-stats">' +
                    '<div class="fund-cause-stats-label">' + (completed ? 'Completed' : 'Raised') + '</div>' +
                    '<div class="fund-cause-stats-value">' + formatFundAmount(raised) + ' ETB</div>' +
                    '<div class="fund-cause-goal">' + (completed
                        ? 'Goal ' + formatFundAmount(goal) + ' &middot; reached'
                        : 'Goal ' + formatFundAmount(goal) + ' &middot; ' + formatFundAmount(remaining) + ' to go') + '</div>' +
                    '<div class="fund-cause-split">' +
                        '<span title="Donated directly">💝 Direct ' + formatFundAmount(direct) + '</span>' +
                        '<span title="Donated while playing">🎮 Gaming ' + formatFundAmount(gaming) + '</span>' +
                    '</div>' +
                '</div>' +
                donateBtnHTML +
            '</div>';
    }

    // Switch fund main tabs
    window.switchFundMainTab = function(tab) {
        document.querySelectorAll('.fund-main-tab-btn').forEach(btn => btn.classList.remove('active'));
        document.querySelectorAll('.fund-main-tab-panel').forEach(panel => panel.style.display = 'none');
        
        const btn = document.querySelector('.fund-main-tab-btn[data-fund-tab="' + tab + '"]');
        const panel = document.getElementById('fundTabPanel-' + tab);
        
        if (btn) btn.classList.add('active');
        if (panel) panel.style.display = 'block';

        if (tab === 'my-donations') {
            loadMyFundDonations();
        }
        if (tab === 'completed-funds') {
            loadCompletedFunds();
        }
    };

    window.loadMyFundDonations = async function() {
        const directList = document.getElementById('myFundDirectDonations');
        const autoList = document.getElementById('myFundAutoDonations');
        const summary = document.getElementById('myFundDonationSummary');
        if (!directList || !autoList || !summary) return;

        const loading = '<div class="fund-loading"><i class="fas fa-spinner fa-spin"></i><p>Loading your donations...</p></div>';
        directList.innerHTML = loading;
        autoList.innerHTML = loading;
        summary.textContent = '';

        let user;
        try {
            user = JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || 'null');
        } catch (error) {
            user = null;
        }

        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!user || !user.id || !token) {
            directList.innerHTML = '<div class="fund-empty-state"><p>Sign in to see your donations.</p></div>';
            autoList.innerHTML = '<div class="fund-empty-state"><p>Sign in to see your donations.</p></div>';
            return;
        }

        const requestDonations = async source => {
            const response = await fetch('/api/fund/donations/' + encodeURIComponent(user.id) + '?source=' + source, {
                headers: { Authorization: 'Bearer ' + token }
            });
            const data = await response.json();
            if (!response.ok || !data || !data.success) {
                throw new Error(data && data.message || 'Could not load donation history.');
            }
            return Array.isArray(data.data) ? data.data : [];
        };

        try {
            const results = await Promise.all([requestDonations('manual'), requestDonations('auto')]);
            const direct = results[0];
            const automatic = results[1];
            const formatTotal = rows => rows.reduce((total, donation) => total + (Number(donation.amount) || 0), 0);
            const directTotal = formatTotal(direct);
            const autoTotal = formatTotal(automatic);
            summary.innerHTML =
                '<div class="fund-stat-card"><div class="fund-stat-label">Direct Donated</div><div class="fund-stat-value">' +
                    formatFundMoney(directTotal) + ' ETB</div></div>' +
                '<div class="fund-stat-card"><div class="fund-stat-label">Donated While Playing</div><div class="fund-stat-value">' +
                    formatFundMoney(autoTotal) + ' ETB</div></div>';
            renderMyFundDonationRows(directList, direct, 'Direct');
            renderMyFundDonationRows(autoList, automatic, 'Automatic');
        } catch (error) {
            console.error('Failed to load the signed-in user donation history:', error);
            [directList, autoList].forEach(container => {
                const state = document.createElement('div');
                state.className = 'fund-empty-state';
                const message = document.createElement('p');
                message.textContent = error.message || 'Could not load your donations.';
                state.appendChild(message);
                container.replaceChildren(state);
            });
        }
    };

    function renderMyFundDonationRows(container, donations, type) {
        if (!donations.length) {
            container.innerHTML = '<div class="fund-empty-state"><p>No ' + type.toLowerCase() + ' donations yet.</p></div>';
            return;
        }

        container.replaceChildren();
        donations.forEach(donation => {
            const category = FUND_CATEGORIES[donation.category] || FUND_CATEGORIES.healthy;
            const row = document.createElement('div');
            row.className = 'fund-completed-card';
            const header = document.createElement('div');
            header.className = 'fund-completed-card-header';
            const cause = document.createElement('h4');
            cause.textContent = donation.cause_name || 'Fund cause';
            const label = document.createElement('span');
            label.className = 'fund-completed-category';
            label.textContent = category.label + ' · ' + type;
            const amount = document.createElement('span');
            amount.className = 'fund-completed-status';
            amount.textContent = formatFundMoney(donation.amount) + ' ETB';
            const date = document.createElement('div');
            date.className = 'fund-donation-date';
            date.textContent = donation.created_at ? new Date(donation.created_at).toLocaleString() : '';

            header.appendChild(cause);
            header.appendChild(amount);
            row.appendChild(header);
            row.appendChild(label);
            row.appendChild(date);
            if (type === 'Automatic' && (Number(donation.win_share) || Number(donation.stake_share))) {
                const breakdown = document.createElement('div');
                breakdown.className = 'fund-donation-date';
                breakdown.textContent = 'Win: ' + formatFundMoney(donation.win_share) +
                    ' ETB · Stake: ' + formatFundMoney(donation.stake_share) + ' ETB';
                row.appendChild(breakdown);
            }
            container.appendChild(row);
        });
    }

    // Switch fund filter
    window.switchFundFilter = function(filter) {
        currentFundFilter = filter;
        document.querySelectorAll('.fund-filter-btn').forEach(btn => btn.classList.remove('active'));
        const activeBtn = document.querySelector('.fund-filter-btn[data-fund-filter="' + filter + '"]');
        if (activeBtn) activeBtn.classList.add('active');
        
        const titleEl = document.getElementById('fundSectionTitle');
        if (titleEl) titleEl.textContent = FUND_FILTER_LABELS[filter] || 'All Causes';
        
        renderFundCauseCards();
    };

    // Open cause detail (redirect to fund page or show modal)
    window.openFundCauseDetail = function(causeId) {
        window.location.href = '../../fund/index.html?cause=' + causeId;
    };

    // Request auto-fund toggle
    window.requestFundAutoToggle = function(causeId, wantOn) {
        // Redirect to fund page for auto-funding
        window.location.href = '../../fund/index.html?cause=' + causeId + '&autofund=' + (wantOn ? 'on' : 'off');
    };

    // Load completed funds
    window.loadCompletedFunds = async function() {
        const container = document.getElementById('completedFundsList');
        if (!container) return;
        
        container.innerHTML = '<div class="fund-loading"><i class="fas fa-spinner fa-spin"></i><p>Loading completed funds...</p></div>';
        
        try {
            const res = await fetch('/api/fund/completed');
            const data = await res.json();
            
            if (data.success && data.funds && data.funds.length) {
                container.innerHTML = data.funds.map(fund => {
                    const goal = Number(fund.goal) || 0;
                    const raised = Number(fund.raised) || 0;
                    const fee = Number(fund.platform_fee) || 0;
                    const net = raised - fee;
                    const createdDate = fund.completed_at ? new Date(fund.completed_at).toLocaleDateString() : 
                                      (fund.created_at ? new Date(fund.created_at).toLocaleDateString() : 'Unknown');
                    
                    return `
                        <div class="fund-completed-card">
                            <div class="fund-completed-card-header">
                                <div>
                                    <h4>${fund.name || fund.title || 'Unknown Cause'}</h4>
                                    <span class="fund-completed-category">${fund.category || 'Unknown'}</span>
                                </div>
                                <div class="fund-completed-status">
                                    <i class="fas fa-check-circle"></i> Completed
                                </div>
                            </div>
                            <div class="fund-completed-details">
                                <div class="detail-row">
                                    <span class="detail-label">Goal:</span>
                                    <span class="detail-value">${formatFundMoney(goal)} ETB</span>
                                </div>
                                <div class="detail-row">
                                    <span class="detail-label">Raised:</span>
                                    <span class="detail-value">${formatFundMoney(raised)} ETB</span>
                                </div>
                                <div class="detail-row">
                                    <span class="detail-label">Platform Fee:</span>
                                    <span class="detail-value">${formatFundMoney(fee)} ETB</span>
                                </div>
                                <div class="detail-row highlight">
                                    <span class="detail-label">Net to Cause:</span>
                                    <span class="detail-value approved-amount">${formatFundMoney(net)} ETB</span>
                                </div>
                                <div class="detail-row">
                                    <span class="detail-label">Completed:</span>
                                    <span class="detail-value">${createdDate}</span>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');
            } else {
                container.innerHTML = '<div class="fund-empty-state"><div class="icon">✅</div><p>No completed funds yet</p></div>';
            }
        } catch (err) {
            console.error('Failed to load completed funds:', err);
            container.innerHTML = '<div class="fund-empty-state"><div class="icon">⚠️</div><p>Failed to load completed funds</p></div>';
        }
    };

    // Show toast
    function showFundToast(message) {
        const toast = document.createElement('div');
        toast.className = 'fund-toast';
        toast.textContent = message;
        document.body.appendChild(toast);
        setTimeout(() => toast.classList.add('show'), 10);
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    // Responsible betting toggle
    if (responsibleToggle && responsibleContent) {
        responsibleToggle.addEventListener('click', function() {
            this.classList.toggle('active');
            responsibleContent.classList.toggle('active');
        });
    }

    // Support button functionality
    const whatsappBtn = document.querySelector('.support-btn.whatsapp');
    const telegramBtn = document.querySelector('.support-btn.telegram');

    async function getReferralShareLink() {
        const existingLink = document.getElementById('referralLinkInput');
        if (existingLink && existingLink.value) return existingLink.value;

        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!token) throw new Error('Sign in to share your referral link.');

        const response = await fetch('/api/referrals/me', {
            headers: { Authorization: 'Bearer ' + token }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.code) {
            throw new Error(result.message || 'Could not load your referral link.');
        }

        const link = new URL('/auth.html', window.location.origin);
        link.searchParams.set('ref', result.code);
        return link.toString();
    }

    function shareReferralLink(platform) {
        const shareWindow = window.open('about:blank', '_blank');
        if (shareWindow) shareWindow.opener = null;

        getReferralShareLink().then(link => {
            const message = 'Join me on Gobez Games!';
            let shareUrl;
            if (platform === 'whatsapp') {
                shareUrl = new URL('https://wa.me/');
                shareUrl.searchParams.set('text', message + ' ' + link);
            } else {
                shareUrl = new URL('https://t.me/share/url');
                shareUrl.searchParams.set('url', link);
                shareUrl.searchParams.set('text', message);
            }

            if (shareWindow) {
                shareWindow.location.replace(shareUrl.toString());
            } else {
                window.location.assign(shareUrl.toString());
            }
        }).catch(error => {
            if (shareWindow && !shareWindow.closed) shareWindow.close();
            window.alert(error.message || 'Could not prepare your referral link to share.');
        });
    }

    if (whatsappBtn) {
        whatsappBtn.addEventListener('click', function() {
            shareReferralLink('whatsapp');
        });
    }

    if (telegramBtn) {
        telegramBtn.addEventListener('click', function() {
            shareReferralLink('telegram');
        });
    }

    // Balance animation
    function animateBalance() {
        const balanceElement = document.querySelector('.balance-amount');
        if (balanceElement) {
            const currentBalance = parseFloat(balanceElement.textContent);
            let counter = 0;
            const increment = currentBalance / 50;
            
            const timer = setInterval(() => {
                counter += increment;
                if (counter >= currentBalance) {
                    counter = currentBalance;
                    clearInterval(timer);
                }
                balanceElement.innerHTML = `${counter.toFixed(2)} <span>ETB</span>`;
            }, 20);
        }
    }

    // Handle window resize
    window.addEventListener('resize', function() {
        if (window.innerWidth > 768) {
            closeMobileMenu();
        }
    });

    // Smooth scrolling for internal links
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            e.preventDefault();
            const target = document.querySelector(this.getAttribute('href'));
            if (target) {
                target.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start'
                });
            }
        });
    });

    // Remove generic loading handler - it breaks buttons with actual onclick handlers
    // (The previous handler was intercepting all .btn clicks and showing "Loading...")

    // Balance toggle - standalone implementation (not dependent on universalWallet)
    const balanceToggleBtn = document.getElementById('balanceToggle');
    const balanceAmountEl = document.getElementById('balanceAmount');
    console.log('🔍 Balance elements:', { balanceToggleBtn, balanceAmountEl });
    if (balanceToggleBtn && balanceAmountEl) {
        // Initialize from current user data
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser') || '{}');
        const actualBalance = parseFloat(currentUser.balance) || 0;
        let balanceVisible = true;
        
        balanceAmountEl.innerHTML = `${actualBalance.toFixed(2)} <span>ETB</span>`;
        balanceToggleBtn.innerHTML = '<i class="fas fa-eye-slash"></i> Hide';
        
        balanceToggleBtn.addEventListener('click', function() {
            console.log('🔘 Balance toggle clicked');
            balanceVisible = !balanceVisible;
            if (balanceVisible) {
                balanceAmountEl.innerHTML = `${actualBalance.toFixed(2)} <span>ETB</span>`;
                this.innerHTML = '<i class="fas fa-eye-slash"></i> Hide';
            } else {
                balanceAmountEl.innerHTML = `**** <span>ETB</span>`;
                this.innerHTML = '<i class="fas fa-eye"></i> Show';
            }
        });
    } else {
        console.error('❌ Balance toggle elements not found');
    }

    // Deposit button - directly call handleTabNavigation (more reliable than clicking nav item)
    const depositBtn = document.getElementById('profileDepositBtn');
    console.log('🔍 Deposit button:', depositBtn);
    if (depositBtn) {
        depositBtn.addEventListener('click', function(e) {
            console.log('🔘 Deposit button clicked');
            e.stopPropagation();
            handleTabNavigation('deposit');
            // Update URL without page reload
            const newUrl = new URL(window.location);
            newUrl.searchParams.set('tab', 'deposit');
            window.history.pushState({}, '', newUrl);
            // Update active nav item
            navItems.forEach(item => {
                item.classList.remove('active');
                const itemHref = item.getAttribute('href');
                if (itemHref && itemHref.includes('tab=deposit')) {
                    item.classList.add('active');
                }
            });
        });
    } else {
        console.error('❌ Deposit button not found');
    }

    // Withdraw button - directly call handleTabNavigation
    const withdrawBtn = document.getElementById('withdrawBtn');
    console.log('🔍 Withdraw button:', withdrawBtn);
    if (withdrawBtn) {
        withdrawBtn.addEventListener('click', function(e) {
            console.log('🔘 Withdraw button clicked');
            e.stopPropagation();
            handleTabNavigation('withdraw');
            // Update URL without page reload
            const newUrl = new URL(window.location);
            newUrl.searchParams.set('tab', 'withdraw');
            window.history.pushState({}, '', newUrl);
            // Update active nav item
            navItems.forEach(item => {
                item.classList.remove('active');
                const itemHref = item.getAttribute('href');
                if (itemHref && itemHref.includes('tab=withdraw')) {
                    item.classList.add('active');
                }
            });
        });
    } else {
        console.error('❌ Withdraw button not found');
    }

    const depositHistoryBtn = document.getElementById('depositHistoryBtn');
    if (depositHistoryBtn) {
        depositHistoryBtn.addEventListener('click', function() {
            handleTabNavigation('transactions');
            const newUrl = new URL(window.location);
            newUrl.searchParams.set('tab', 'transactions');
            window.history.pushState({}, '', newUrl);
            navItems.forEach(item => {
                item.classList.toggle('active', item.getAttribute('href') === 'user-profile.html?tab=transactions');
            });
        });
    }

    // Logout button - with server confirmation
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            logoutWithConfirmation();
        });
    }

    function showLogoutConfirmation(message, onConfirm, isPending = false) {
        const existing = document.getElementById('profileLogoutConfirmOverlay');
        if (existing) return null;

        const overlay = document.createElement('div');
        overlay.id = 'profileLogoutConfirmOverlay';
        overlay.className = 'profile-logout-confirm-overlay';
        overlay.innerHTML = `
            <section class="profile-logout-confirm" role="alertdialog" aria-modal="true"
                aria-labelledby="profileLogoutConfirmTitle" aria-describedby="profileLogoutConfirmMessage">
                <div class="profile-logout-confirm-icon" aria-hidden="true">↪</div>
                <div class="profile-logout-confirm-content">
                    <h2 id="profileLogoutConfirmTitle">Log out?</h2>
                    <p id="profileLogoutConfirmMessage"></p>
                </div>
                <div class="profile-logout-confirm-actions">
                    <button type="button" class="profile-logout-confirm-cancel">Stay signed in</button>
                    <button type="button" class="profile-logout-confirm-submit">Log out</button>
                </div>
            </section>
        `;
        overlay.querySelector('#profileLogoutConfirmMessage').textContent = String(message || 'Are you sure you want to log out?');

        const cancelButton = overlay.querySelector('.profile-logout-confirm-cancel');
        const submitButton = overlay.querySelector('.profile-logout-confirm-submit');
        submitButton.disabled = isPending;
        submitButton.textContent = isPending ? 'Checking…' : 'Log out';
        const previousFocus = document.activeElement;
        const close = () => {
            overlay.remove();
            document.removeEventListener('keydown', onKeyDown, true);
            if (previousFocus && previousFocus.isConnected) previousFocus.focus();
        };
        const onKeyDown = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
            }
        };

        cancelButton.addEventListener('click', close);
        submitButton.addEventListener('click', () => {
            if (submitButton.disabled) return;
            close();
            onConfirm();
        });
        overlay.addEventListener('click', event => {
            if (event.target === overlay) close();
        });
        document.addEventListener('keydown', onKeyDown, true);
        document.body.appendChild(overlay);
        cancelButton.focus();

        return {
            setMessage(text) {
                if (overlay.isConnected) {
                    overlay.querySelector('#profileLogoutConfirmMessage').textContent = text;
                }
            },
            setPending(pending) {
                if (!overlay.isConnected) return;
                submitButton.disabled = pending;
                submitButton.textContent = pending ? 'Checking…' : 'Log out';
            }
        };
    }

    // Logout with server confirmation
    function logoutWithConfirmation() {
        console.log('🔘 logoutWithConfirmation called');
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser') || '{}');
        
        if (currentUser.id) {
            const confirmation = showLogoutConfirmation(
                'Checking server status before signing out…',
                performLogout,
                true
            );
            if (!confirmation) return;
            
            // Use the Node.js server port 3000
            fetch('/api/auth/logout-confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: currentUser.id })
            })
            .then(res => res.json())
            .then(data => {
                console.log('📥 Logout confirm response:', data);
                if (data.success) {
                    // Show server warnings if any
                    let confirmMessage = 'Are you sure you want to logout?';
                    
                    if (data.warnings && data.warnings.length > 0) {
                        confirmMessage = 'Server warnings:\n\n' + data.warnings.join('\n\n') + '\n\nAre you sure you want to logout anyway?';
                    }
                    
                    confirmation.setMessage(confirmMessage);
                } else {
                    // Server error - fall back to local confirmation
                    console.log('❌ Server error, falling back to local confirm');
                    confirmation.setMessage('Unable to verify server status. Are you sure you want to log out?');
                }
                confirmation.setPending(false);
            })
            .catch(err => {
                console.error('❌ Logout confirm error:', err);
                // Network error - fall back to local confirmation
                confirmation.setMessage('Unable to verify server status. Are you sure you want to log out?');
                confirmation.setPending(false);
            });
        } else {
            // No user ID - fall back to local confirmation
            console.log('⚠️ No user ID, falling back to local confirm');
            showLogoutConfirmation('Are you sure you want to log out?', performLogout);
        }
    }

    // Actual logout logic
    function performLogout() {
        console.log('🚪 Logging out user...');
        const appToken = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (appToken) {
            fetch('/api/activity/logout', {
                method: 'POST',
                keepalive: true,
                headers: { Authorization: 'Bearer ' + appToken }
            }).catch(error => console.error('Could not close the player activity session:', error));
        }
        
        // Clear all login-related data
        localStorage.removeItem('isLoggedIn');
        localStorage.removeItem('currentUser');
        localStorage.removeItem('kasaGamesUser');
        localStorage.removeItem('appSessionToken');
        sessionStorage.removeItem('isLoggedIn');
        sessionStorage.removeItem('currentUser');
        sessionStorage.removeItem('appSessionToken');
        
        // Clear any game-related session data
        localStorage.removeItem('bingoGameData');
        localStorage.removeItem('speedBingoGameData');
        localStorage.removeItem('spinwinGameData');
        
        if (window.parent !== window) {
            window.parent.postMessage({ type: 'profile-logout-complete' }, window.location.origin);
            return;
        }
        window.location.replace('/');
    }

    // Hover effects for transaction items
    const transactionItems = document.querySelectorAll('.transaction-item');
    transactionItems.forEach(item => {
        item.addEventListener('mouseenter', function() {
            this.style.backgroundColor = 'rgba(31, 191, 117, 0.05)';
        });
        
        item.addEventListener('mouseleave', function() {
            this.style.backgroundColor = 'transparent';
        });
    });

    // Initialize tooltips (if needed)
    function initTooltips() {
        const tooltipElements = document.querySelectorAll('[data-tooltip]');
        tooltipElements.forEach(element => {
            element.addEventListener('mouseenter', function() {
                const tooltip = document.createElement('div');
                tooltip.className = 'tooltip';
                tooltip.textContent = this.getAttribute('data-tooltip');
                document.body.appendChild(tooltip);
                
                const rect = this.getBoundingClientRect();
                tooltip.style.left = rect.left + (rect.width / 2) - (tooltip.offsetWidth / 2) + 'px';
                tooltip.style.top = rect.top - tooltip.offsetHeight - 10 + 'px';
            });
            
            element.addEventListener('mouseleave', function() {
                const tooltip = document.querySelector('.tooltip');
                if (tooltip) {
                    tooltip.remove();
                }
            });
        });
    }

    // Initialize all features
    initTooltips();
    
    console.log('User Profile Dashboard Initialized');
    if (!window.profileWalletRefreshTimer) {
        window.profileWalletRefreshTimer = window.setInterval(() => {
            const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
            if (token && !document.hidden && document.getElementById('walletRealBalance') &&
                typeof window.refreshProfileWallet === 'function') {
                window.refreshProfileWallet();
            }
        }, 15000);
    }
    window.addEventListener('focus', () => {
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (token && document.getElementById('walletRealBalance') &&
            typeof window.refreshProfileWallet === 'function') {
            window.refreshProfileWallet();
        }
    });
}

// User authentication status check
function checkUserLoginStatus() {
    return localStorage.getItem('isLoggedIn') === 'true' || 
           sessionStorage.getItem('isLoggedIn') === 'true';
}

// Show user profile elements in universal navigation
function showUserProfileElements() {
    const walletDisplay = document.getElementById('walletBalanceDisplay');
    const profileDropdown = document.getElementById('profileDropdown');
    const authButtons = document.getElementById('authButtons');
    
    if (walletDisplay) {
        walletDisplay.style.display = 'flex';
    }
    
    if (profileDropdown) {
        profileDropdown.style.display = 'flex';
    }
    
    if (authButtons) {
        authButtons.style.display = 'none';
    }
}

// Update wallet balance in universal navigation
function updateUniversalWalletBalance(balance) {
    const walletBalanceElement = document.getElementById('walletBalance');
    if (walletBalanceElement) {
        walletBalanceElement.textContent = balance.toFixed(2);
    }
}

// Make function available globally for universal navigation
window.updateUniversalWalletBalance = updateUniversalWalletBalance;

// CSS for loading button state
const style = document.createElement('style');
style.textContent = `
    .btn.loading {
        opacity: 0.7;
        pointer-events: none;
    }

    .saved-payout-accounts { margin-top: 20px; }
    .saved-payout-account-form { margin-bottom: 12px; }
    .saved-payout-account-list { display: grid; gap: 8px; }
    .saved-payout-account-list .profile-account-card {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 6px 12px;
    }
    .saved-payout-account-list .profile-account-card span { color: var(--shell-text-muted); }
    .saved-payout-account-list .profile-account-card button { grid-column: 2; grid-row: 1 / span 2; }
    @media (max-width: 560px) {
        .saved-payout-account-list .profile-account-card { grid-template-columns: 1fr; }
        .saved-payout-account-list .profile-account-card button { grid-column: 1; grid-row: auto; justify-self: start; }
    }
    
    .tooltip {
        position: absolute;
        background: #1e1e1e;
        color: white;
        padding: 8px 12px;
        border-radius: 6px;
        font-size: 12px;
        z-index: 1000;
        border: 1px solid #2a2a2a;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    }
    
    .tooltip::after {
        content: '';
        position: absolute;
        top: 100%;
        left: 50%;
        transform: translateX(-50%);
        border: 5px solid transparent;
        border-top-color: #1e1e1e;
    }
`;
document.head.appendChild(style);
    function showProfileSettings() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        let currentUser = {};
        try {
            currentUser = JSON.parse(
                sessionStorage.getItem('currentUser') ||
                localStorage.getItem('currentUser') ||
                localStorage.getItem('kasaGamesUser') ||
                '{}'
            );
        } catch (error) {
            console.error('Could not load profile information from browser storage:', error);
        }

        contentArea.innerHTML = `
            <section class="profile-settings" aria-labelledby="profileAccountHeading">
                <h2 id="profileAccountHeading" class="profile-account-heading">Account Details</h2>
                <div class="profile-account-grid">
                    <div class="profile-account-card">
                        <span>Username</span>
                        <strong data-profile-username></strong>
                    </div>
                    <div class="profile-account-card">
                        <span>Email</span>
                        <strong data-profile-email></strong>
                    </div>
                    <div class="profile-account-card">
                        <span>Account Created</span>
                        <strong data-profile-created></strong>
                    </div>
                    <div class="profile-account-card">
                        <span>Account Status</span>
                        <strong><span class="profile-status-badge"></span></strong>
                    </div>
                </div>
                <form class="profile-form profile-information-form">
                    <div class="form-section">
                        <h3>Additional Information <span class="profile-optional-label">Optional</span></h3>
                        <div class="form-grid">
                            <div class="form-group">
                                <label for="profileEmail">Email address</label>
                                <input id="profileEmail" name="email" type="email" maxlength="254" autocomplete="email" class="form-input" placeholder="Add your email address (optional)">
                            </div>
                            <div class="form-group">
                                <label for="profileAccountPhone">Phone number</label>
                                <div class="phone-input-row">
                                    <select id="profilePhoneCountry" name="phoneCountry" aria-label="Phone country"></select>
                                    <input id="profileAccountPhone" name="phone" type="tel" autocomplete="tel-national" inputmode="tel" class="form-input" placeholder="Add your phone number">
                                </div>
                            </div>
                            <div class="form-group">
                                <label for="profileCity">City</label>
                                <input id="profileCity" name="city" type="text" class="form-input" placeholder="Enter your city">
                            </div>
                            <div class="form-group">
                                <label for="profileAddress">Address</label>
                                <input id="profileAddress" name="address" type="text" class="form-input" placeholder="Enter your address">
                            </div>
                            <div class="form-group">
                                <label for="profileBankAccount">Bank Account Number</label>
                                <input id="profileBankAccount" name="bank_account" type="text" autocomplete="off" class="form-input" placeholder="Enter bank account (optional)">
                            </div>
                            <div class="form-group">
                                <label for="profileWalletAccount">Mobile Wallet Number</label>
                                <input id="profileWalletAccount" name="wallet_account" type="text" autocomplete="off" class="form-input" placeholder="Enter wallet number (optional)">
                            </div>
                        </div>
                    </div>
                    <div class="form-actions">
                        <p class="profile-save-status" role="status" aria-live="polite"></p>
                        <button class="btn primary profile-save-button" type="submit">
                            <i class="fas fa-save" aria-hidden="true"></i>
                            Save Profile Information
                        </button>
                    </div>
                </form>
                <form class="profile-form profile-password-form" autocomplete="off">
                    <div class="form-section">
                        <h3>Change Password</h3>
                        <div class="form-grid">
                            <div class="form-group">
                                <label for="profileCurrentPassword">Current password</label>
                                <input id="profileCurrentPassword" name="currentPassword" type="password" class="form-input" autocomplete="current-password" required>
                            </div>
                            <div class="form-group">
                                <label for="profileNewPassword">New password</label>
                                <input id="profileNewPassword" name="newPassword" type="password" class="form-input" autocomplete="new-password" minlength="6" maxlength="256" required>
                            </div>
                            <div class="form-group">
                                <label for="profileConfirmPassword">Confirm new password</label>
                                <input id="profileConfirmPassword" name="confirmPassword" type="password" class="form-input" autocomplete="new-password" minlength="6" maxlength="256" required>
                            </div>
                        </div>
                    </div>
                    <div class="form-actions">
                        <p class="profile-password-status" role="status" aria-live="polite"></p>
                        <button class="btn primary profile-password-button" type="submit">Change Password</button>
                    </div>
                </form>
                <section id="miniAppPasswordResetSection" class="form-section" hidden>
                    <h3>Forgot your current password?</h3>
                    <button id="miniAppPasswordResetToggle" class="btn primary" type="button" aria-expanded="false">
                        Reset Password via Telegram
                    </button>
                    <form id="miniAppPasswordResetForm" class="profile-form" autocomplete="off" hidden>
                        <div class="form-grid">
                            <div class="form-group">
                                <label for="miniAppResetNewPassword">New password</label>
                                <input id="miniAppResetNewPassword" name="newPassword" type="password" class="form-input" autocomplete="new-password" minlength="6" maxlength="256" required>
                            </div>
                            <div class="form-group">
                                <label for="miniAppResetConfirmPassword">Confirm new password</label>
                                <input id="miniAppResetConfirmPassword" name="confirmPassword" type="password" class="form-input" autocomplete="new-password" minlength="6" maxlength="256" required>
                            </div>
                        </div>
                        <div class="form-actions">
                            <p id="miniAppPasswordResetStatus" role="status" aria-live="polite"></p>
                            <button class="btn primary miniapp-password-reset-submit" type="submit">Save new password</button>
                        </div>
                    </form>
                </section>
                <section class="form-section saved-payout-accounts" aria-labelledby="savedPayoutAccountsHeading">
                    <h3 id="savedPayoutAccountsHeading">Saved bank and wallet accounts</h3>
                    <p>Add one or more accounts. You can select a saved account when requesting a withdrawal.</p>
                    <form class="profile-form saved-payout-account-form">
                        <div class="form-grid">
                            <div class="form-group">
                                <label for="payoutAccountType">Account type</label>
                                <select id="payoutAccountType" name="accountType" class="form-input" required>
                                    <option value="bank">Bank</option>
                                    <option value="wallet">Mobile wallet</option>
                                </select>
                            </div>
                            <div class="form-group">
                                <label for="payoutProviderName">Bank or wallet provider</label>
                                <input id="payoutProviderName" name="providerName" type="text" maxlength="80" class="form-input" required>
                            </div>
                            <div class="form-group">
                                <label for="payoutHolderName">Account holder name</label>
                                <input id="payoutHolderName" name="holderName" type="text" maxlength="100" class="form-input" autocomplete="name" required>
                            </div>
                            <div class="form-group">
                                <label for="payoutAccountNumber">Account or wallet number</label>
                                <input id="payoutAccountNumber" name="accountNumber" type="text" maxlength="80" class="form-input" autocomplete="off" required>
                            </div>
                        </div>
                        <div class="form-actions">
                            <p class="saved-payout-status" role="status" aria-live="polite"></p>
                            <button class="btn primary" type="submit">Add payout account</button>
                        </div>
                    </form>
                    <div class="saved-payout-account-list" aria-live="polite"><p class="empty-state">Loading saved accounts…</p></div>
                </section>
            </section>
        `;

        contentArea.querySelector('[data-profile-username]').textContent = currentUser.username || 'Unavailable';
        contentArea.querySelector('[data-profile-email]').textContent = currentUser.email || 'Not provided';
        contentArea.querySelector('#profileEmail').value = currentUser.email || '';
        const accountCreated = currentUser.created_at || currentUser.createdAt;
        const createdDate = accountCreated ? new Date(accountCreated) : null;
        contentArea.querySelector('[data-profile-created]').textContent =
            createdDate && !Number.isNaN(createdDate.getTime())
                ? createdDate.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
                : 'Unavailable';
        contentArea.querySelector('.profile-status-badge').textContent = String(currentUser.status || 'Active');
        const accountPhone = contentArea.querySelector('#profileAccountPhone');
        const phoneCountry = contentArea.querySelector('#profilePhoneCountry');
        if (window.CountryPhone) {
            const parsedPhone = window.CountryPhone.parse(currentUser.phone || '');
            window.CountryPhone.populateSelect(phoneCountry, parsedPhone.countryIso);
            accountPhone.value = parsedPhone.nationalNumber;
        } else {
            accountPhone.value = currentUser.phone || '';
        }
        contentArea.querySelector('#profileCity').value = currentUser.city || '';
        contentArea.querySelector('#profileAddress').value = currentUser.address || '';
        contentArea.querySelector('#profileBankAccount').value = currentUser.bank_account || '';
        contentArea.querySelector('#profileWalletAccount').value = currentUser.wallet_account || '';

        const form = contentArea.querySelector('.profile-information-form');
        const passwordForm = contentArea.querySelector('.profile-password-form');
        const miniAppPasswordResetSection = contentArea.querySelector('#miniAppPasswordResetSection');
        const miniAppPasswordResetToggle = contentArea.querySelector('#miniAppPasswordResetToggle');
        const miniAppPasswordResetForm = contentArea.querySelector('#miniAppPasswordResetForm');
        const getTelegramMiniAppInitData = () => {
            const webApp = window.Telegram && window.Telegram.WebApp;
            if (webApp && webApp.initData) return webApp.initData;
            if (window.parent !== window) {
                const parentWebApp = window.parent.Telegram && window.parent.Telegram.WebApp;
                if (parentWebApp && parentWebApp.initData) return parentWebApp.initData;
            }
            return '';
        };
        if (miniAppPasswordResetSection) {
            miniAppPasswordResetSection.hidden = !getTelegramMiniAppInitData();
        }
        const loadVersion = contentArea.dataset.loadVersion;
        const payoutForm = contentArea.querySelector('.saved-payout-account-form');
        const payoutStatus = payoutForm.querySelector('.saved-payout-status');
        const payoutList = contentArea.querySelector('.saved-payout-account-list');
        const getPayoutToken = () =>
            sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        const loadPayoutAccounts = async () => {
            const token = getPayoutToken();
            if (!token) throw new Error('Sign in again to manage saved payout accounts.');
            const response = await fetch('/api/player/payout-accounts', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
            });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.accounts)) {
                throw new Error(result.message || `Could not load saved accounts (HTTP ${response.status}).`);
            }
            if (contentArea.dataset.activeTab !== 'profile' ||
                contentArea.dataset.loadVersion !== loadVersion) return;
            payoutList.replaceChildren();
            if (!result.accounts.length) {
                payoutList.appendChild(Object.assign(document.createElement('p'), {
                    className: 'empty-state',
                    textContent: 'No payout accounts saved yet.'
                }));
                return;
            }
            result.accounts.forEach(account => {
                const row = document.createElement('div');
                row.className = 'profile-account-card';
                const details = document.createElement('strong');
                details.textContent = `${account.provider_name} · ${account.holder_name} · ${account.account_number}`;
                const type = document.createElement('span');
                type.textContent = account.account_type === 'wallet' ? 'Mobile wallet' : 'Bank';
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'btn outline';
                remove.textContent = 'Remove';
                remove.addEventListener('click', async () => {
                    remove.disabled = true;
                    try {
                        const token = getPayoutToken();
                        const response = await fetch(`/api/player/payout-accounts/${encodeURIComponent(account.id)}`, {
                            method: 'DELETE',
                            credentials: 'same-origin',
                            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
                        });
                        const result = await response.json();
                        if (!response.ok || !result.success) {
                            throw new Error(result.message || `Could not remove account (HTTP ${response.status}).`);
                        }
                        payoutStatus.textContent = result.message || 'Payout account removed.';
                        await loadPayoutAccounts();
                    } catch (error) {
                        console.error('Could not remove saved payout account:', error);
                        payoutStatus.textContent = error.message || 'Could not remove this account.';
                        remove.disabled = false;
                    }
                });
                row.append(type, details, remove);
                payoutList.appendChild(row);
            });
        };
        payoutForm.addEventListener('submit', async event => {
            event.preventDefault();
            const submit = payoutForm.querySelector('button[type="submit"]');
            submit.disabled = true;
            payoutStatus.textContent = 'Saving payout account…';
            try {
                const token = getPayoutToken();
                if (!token) throw new Error('Sign in again to save a payout account.');
                const response = await fetch('/api/player/payout-accounts', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({
                        accountType: payoutForm.elements.accountType.value,
                        providerName: payoutForm.elements.providerName.value.trim(),
                        holderName: payoutForm.elements.holderName.value.trim(),
                        accountNumber: payoutForm.elements.accountNumber.value.trim()
                    })
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `Could not save account (HTTP ${response.status}).`);
                }
                payoutForm.reset();
                payoutStatus.textContent = result.message || 'Payout account saved.';
                await loadPayoutAccounts();
            } catch (error) {
                console.error('Could not save payout account:', error);
                payoutStatus.textContent = error.message || 'Could not save this account.';
            } finally {
                submit.disabled = false;
            }
        });
        if (currentUser.id != null) {
            loadPayoutAccounts().catch(error => {
                console.error('Could not load saved payout accounts:', error);
                payoutList.textContent = error.message || 'Could not load saved payout accounts.';
            });
        } else {
            payoutList.textContent = 'Sign in to manage saved payout accounts.';
        }
        form.addEventListener('input', () => {
            form.dataset.dirty = 'true';
        }, { once: true });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const status = form.querySelector('.profile-save-status');
            const saveButton = form.querySelector('.profile-save-button');
            if (currentUser.id == null) {
                status.textContent = 'Please sign in again before saving profile information.';
                return;
            }

            saveButton.disabled = true;
            status.textContent = 'Saving profile information…';
            try {
                const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
                if (!token) {
                    throw new Error('Your sign-in session is missing. Please sign out and sign in again before saving.');
                }
                const response = await fetch('/api/auth/update-profile', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        Authorization: `Bearer ${token}`
                    },
                    body: JSON.stringify({
                        userId: currentUser.id,
                        email: form.elements.email.value.trim(),
                        phone: window.CountryPhone
                            ? window.CountryPhone.compose(phoneCountry, accountPhone)
                            : accountPhone.value.trim(),
                        city: form.elements.city.value.trim(),
                        address: form.elements.address.value.trim(),
                        bank_account: form.elements.bank_account.value.trim(),
                        wallet_account: form.elements.wallet_account.value.trim()
                    })
                });
                if (!(response.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
                    throw new Error(`Profile save failed (HTTP ${response.status}): the server returned a non-JSON response.`);
                }
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `Profile update failed (HTTP ${response.status}).`);
                }

                Object.assign(currentUser, result.user || {
                    phone: window.CountryPhone
                        ? window.CountryPhone.compose(phoneCountry, accountPhone)
                        : accountPhone.value.trim(),
                    email: form.elements.email.value.trim(),
                    city: form.elements.city.value.trim(),
                    address: form.elements.address.value.trim(),
                    bank_account: form.elements.bank_account.value.trim(),
                    wallet_account: form.elements.wallet_account.value.trim()
                });
                localStorage.setItem('currentUser', JSON.stringify(currentUser));
                if (sessionStorage.getItem('currentUser')) {
                    sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                }
                contentArea.querySelector('[data-profile-email]').textContent = currentUser.email || 'Not provided';
                const profilePhone = document.getElementById('profilePhone');
                if (profilePhone) profilePhone.textContent = currentUser.phone || 'Phone number unavailable';
                status.textContent = 'Profile information saved.';
            } catch (error) {
                console.error('Could not save profile information:', error);
                status.textContent = error.message || 'Could not save profile information. Please try again.';
            } finally {
                saveButton.disabled = false;
            }
        });

        passwordForm.addEventListener('submit', async event => {
            event.preventDefault();
            const status = passwordForm.querySelector('.profile-password-status');
            const submit = passwordForm.querySelector('.profile-password-button');
            const newPassword = passwordForm.elements.newPassword.value;
            if (newPassword !== passwordForm.elements.confirmPassword.value) {
                status.textContent = 'The new password and confirmation do not match.';
                return;
            }
            const token = getPayoutToken();
            if (!token) {
                status.textContent = 'Please sign in again before changing your password.';
                return;
            }
            submit.disabled = true;
            status.textContent = 'Changing password…';
            try {
                const response = await fetch('/api/auth/change-password', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({
                        currentPassword: passwordForm.elements.currentPassword.value,
                        newPassword,
                        confirmPassword: passwordForm.elements.confirmPassword.value
                    })
                });
                if (!(response.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
                    throw new Error(`Password change failed (HTTP ${response.status}): the server returned a non-JSON response.`);
                }
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `Password change failed (HTTP ${response.status}).`);
                }
                passwordForm.reset();
                status.textContent = result.message || 'Password changed successfully.';
            } catch (error) {
                console.error('Could not change player password:', error);
                status.textContent = error.message || 'Could not change your password. Please try again.';
            } finally {
                submit.disabled = false;
            }
        });

        miniAppPasswordResetToggle.addEventListener('click', () => {
            miniAppPasswordResetForm.hidden = !miniAppPasswordResetForm.hidden;
            miniAppPasswordResetToggle.setAttribute('aria-expanded', String(!miniAppPasswordResetForm.hidden));
            if (!miniAppPasswordResetForm.hidden) {
                contentArea.querySelector('#miniAppPasswordResetStatus').textContent = '';
                contentArea.querySelector('#miniAppResetNewPassword').focus();
            }
        });

        miniAppPasswordResetForm.addEventListener('submit', async event => {
            event.preventDefault();
            const status = contentArea.querySelector('#miniAppPasswordResetStatus');
            const submit = miniAppPasswordResetForm.querySelector('.miniapp-password-reset-submit');
            const newPassword = miniAppPasswordResetForm.elements.newPassword.value;
            const confirmPassword = miniAppPasswordResetForm.elements.confirmPassword.value;
            const initData = getTelegramMiniAppInitData();
            if (newPassword.length < 6 || newPassword.length > 256) {
                status.textContent = 'Password must be between 6 and 256 characters.';
                return;
            }
            if (newPassword !== confirmPassword) {
                status.textContent = 'The new password and confirmation do not match.';
                return;
            }
            if (!initData) {
                status.textContent = 'Open this page inside the Telegram Mini App to reset your password.';
                return;
            }

            submit.disabled = true;
            status.textContent = 'Verifying Telegram and saving your password…';
            try {
                const response = await fetch('/api/auth/telegram/miniapp-reset-password', {
                    method: 'POST',
                    cache: 'no-store',
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({ initData, newPassword })
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || `Password reset failed (HTTP ${response.status}).`);
                }
                miniAppPasswordResetForm.reset();
                status.textContent = result.message || 'Password reset successfully.';
            } catch (error) {
                console.error('Could not reset password with Telegram:', error);
                status.textContent = error.message || 'Could not reset your password. Please try again.';
            } finally {
                submit.disabled = false;
            }
        });

        if (currentUser.id != null) {
            fetch('/api/profile/me', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    Authorization: `Bearer ${getProfileAppToken()}`,
                    Accept: 'application/json'
                }
            }).then(async response => {
                const result = await response.json();
                if (!response.ok || !result.success || !result.user) {
                    throw new Error(result.message || `Could not refresh account details (HTTP ${response.status}).`);
                }
                if (contentArea.dataset.activeTab !== 'profile' ||
                    contentArea.dataset.loadVersion !== loadVersion) return;

                Object.assign(currentUser, result.user);
                localStorage.setItem('currentUser', JSON.stringify(currentUser));
                if (sessionStorage.getItem('currentUser')) {
                    sessionStorage.setItem('currentUser', JSON.stringify(currentUser));
                }
                contentArea.querySelector('[data-profile-username]').textContent = currentUser.username || 'Unavailable';
                contentArea.querySelector('[data-profile-email]').textContent = currentUser.email || 'Not provided';
                contentArea.querySelector('.profile-status-badge').textContent = String(currentUser.status || 'Active');
                const serverCreated = currentUser.created_at ? new Date(currentUser.created_at) : null;
                contentArea.querySelector('[data-profile-created]').textContent =
                    serverCreated && !Number.isNaN(serverCreated.getTime())
                        ? serverCreated.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
                        : 'Unavailable';
                if (form.dataset.dirty !== 'true') {
                    form.elements.email.value = currentUser.email || '';
                    form.elements.city.value = currentUser.city || '';
                    form.elements.address.value = currentUser.address || '';
                    form.elements.bank_account.value = currentUser.bank_account || '';
                    form.elements.wallet_account.value = currentUser.wallet_account || '';
                    const latestPhone = window.CountryPhone.parse(currentUser.phone || '');
                    window.CountryPhone.populateSelect(phoneCountry, latestPhone.countryIso);
                    accountPhone.value = latestPhone.nationalNumber;
                }
                const displayName = currentUser.fullname || currentUser.full_name || currentUser.name || currentUser.username || 'Player';
                const profileName = document.getElementById('profileDisplayName');
                const profileUsername = document.getElementById('profileUsername');
                const profilePhone = document.getElementById('profilePhone');
                if (profileName) profileName.textContent = displayName;
                if (profileUsername) profileUsername.textContent = currentUser.username ? `@${currentUser.username}` : 'Username unavailable';
                if (profilePhone) profilePhone.textContent = currentUser.phone || 'Phone number unavailable';
            }).catch(error => {
                console.error('Could not refresh profile information from the database:', error);
                if (contentArea.dataset.activeTab === 'profile' &&
                    contentArea.dataset.loadVersion === loadVersion) {
                    form.querySelector('.profile-save-status').textContent =
                        'Could not load the latest profile details from PostgreSQL.';
                }
            });
        }
    }

    function showWalletContent() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        contentArea.innerHTML = `
                <div class="wallet-content">
                    <div class="wallet-overview wallet-currency-cards">
                        <div class="wallet-card main-balance">
                            <div class="wallet-card-header">
                                <h3>Real Balance</h3>
                                <i class="fas fa-wallet"></i>
                            </div>
                            <div class="wallet-amount">
                                <span class="amount" id="walletRealBalance">Loading…</span>
                                <span class="currency">ETB</span>
                            </div>
                        </div>
                        <div class="wallet-card bonus-balance">
                            <div class="wallet-card-header">
                                <h3>Bonus Balance</h3>
                                <i class="fas fa-gift"></i>
                            </div>
                            <div class="wallet-amount">
                                <span class="amount" id="walletBonusBalance">Loading…</span>
                                <span class="currency">ETB</span>
                            </div>
                            <div class="wallet-info">
                                <small>Separate bonus wallet</small>
                            </div>
                        </div>
                        <div class="wallet-card coin-balance">
                            <div class="wallet-card-header">
                                <h3>Coin Balance</h3>
                                <i class="fas fa-coins"></i>
                            </div>
                            <div class="wallet-amount">
                                <span class="amount" id="walletCoinBalance">Loading…</span>
                                <span class="currency">coins</span>
                            </div>
                        </div>
                        <div class="wallet-card ticket-balance">
                            <div class="wallet-card-header">
                                <h3>Ticket Balance</h3>
                                <i class="fas fa-ticket-alt"></i>
                            </div>
                            <div class="wallet-amount">
                                <span class="amount" id="walletTicketBalance">Loading…</span>
                                <span class="currency">tickets</span>
                            </div>
                        </div>
                        <div class="wallet-card spin-balance">
                            <div class="wallet-card-header">
                                <h3>Spin Balance</h3>
                                <i class="fas fa-sync-alt"></i>
                            </div>
                            <div class="wallet-amount">
                                <span class="amount" id="walletSpinBalance">Loading…</span>
                                <span class="currency">spins</span>
                            </div>
                        </div>
                    </div>
                    <section class="wallet-exchange-panel">
                        <h3>Wallet Exchange</h3>
                        <p id="walletExchangeRate" role="status">Loading exchange rate…</p>
                        <p>Bonus ETB cannot be withdrawn directly. Exchange it to your real ETB balance first; the configured bonus exchange fee applies.</p>
                        <form id="walletExchangeForm">
                            <label for="walletExchangeDirection">Exchange direction</label>
                            <select id="walletExchangeDirection" required>
                                <option value="coins_to_balance">Coins to real ETB</option>
                                <option value="bonus_to_balance">Bonus ETB to real ETB</option>
                                <option value="balance_to_coins">Real ETB to coins</option>
                                <option value="coins_to_bonus">Coins to bonus ETB</option>
                                <option value="bonus_to_coins">Bonus ETB to coins</option>
                            </select>
                            <label for="walletExchangeAmount">Amount</label>
                            <input id="walletExchangeAmount" type="number" min="0.01" step="0.01" required placeholder="Enter amount">
                            <p id="walletExchangePreview" role="status" aria-live="polite">Enter an amount to calculate.</p>
                            <button type="submit" class="btn primary">Exchange</button>
                        </form>
                        <p id="walletExchangeStatus" role="status" aria-live="polite"></p>
                    </section>
                </div>
            `;
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
            let walletBalances = null;
            let exchangeSettings = null;
            const direction = document.getElementById('walletExchangeDirection');
            const amountInput = document.getElementById('walletExchangeAmount');
            const preview = document.getElementById('walletExchangePreview');
            const updateExchangePreview = () => {
                const value = Number(amountInput && amountInput.value);
                if (!preview || !direction || !Number.isFinite(value) || value <= 0 ||
                    !exchangeSettings || !walletBalances) {
                    if (preview) preview.textContent = 'Enter an amount to calculate.';
                    return;
                }
                const kind = direction.value;
                const coinSource = kind.startsWith('coins_to_');
                const coinDestination = kind.endsWith('_to_coins');
                const sourceAmount = coinSource ? value / Number(exchangeSettings.coins_per_etb) : value;
                const feePercent = kind.startsWith('bonus_to_')
                    ? Number(exchangeSettings.bonus_exchange_fee_percent) || 0
                    : Number(exchangeSettings.fee_percent) || 0;
                const feeEtb = Math.round((sourceAmount * feePercent / 100 + Number.EPSILON) * 100) / 100;
                const creditedEtb = Math.max(0, sourceAmount - feeEtb);
                const credited = coinDestination
                    ? Math.round(creditedEtb * Number(exchangeSettings.coins_per_etb) * 100) / 100
                    : Math.round(creditedEtb * 100) / 100;
                const outputUnit = coinDestination ? 'coins' : 'ETB';
                const feeText = feeEtb ? ` · Fee ${feeEtb.toFixed(2)} ETB (${feePercent}%)` : '';
                preview.textContent = `You receive ${credited.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${outputUnit}${feeText}.`;
            };
        const syncWallet = balances => {
                walletBalances = balances;
            const storageKeys = ['currentUser', 'kasaGamesUser'];
            for (const storage of [sessionStorage, localStorage]) {
                for (const key of storageKeys) {
                    try {
                        const user = JSON.parse(storage.getItem(key) || 'null');
                        if (!user) continue;
                        Object.assign(user, balances);
                        storage.setItem(key, JSON.stringify(user));
                    } catch (error) {
                        console.warn(`Could not update ${key} after wallet exchange:`, error);
                    }
                }
            }
            if (window.universalWallet && balances.balance !== undefined) {
                window.universalWallet.setBalance(Number(balances.balance) || 0);
            }
            window.dispatchEvent(new Event('walletUpdated'));
            const displayValues = {
                walletRealBalance: [balances.balance, 2],
                walletBonusBalance: [balances.bonus_balance, 2],
                walletCoinBalance: [balances.coins, 0],
                walletTicketBalance: [balances.tickets, 0],
                walletSpinBalance: [balances.spins, 0]
            };
            Object.entries(displayValues).forEach(([id, [value, decimals]]) => {
                const element = document.getElementById(id);
                if (element && value !== undefined) {
                    element.textContent = Number(value || 0).toLocaleString(undefined, {
                        minimumFractionDigits: decimals,
                        maximumFractionDigits: 2
                    });
                }
            });
            updateExchangePreview();
        };
        const loadWallet = async () => {
            const status = document.getElementById('walletExchangeStatus');
            if (!token) {
                if (status) status.textContent = 'Sign in to view and exchange wallet balances.';
                return;
            }
            try {
                const response = await fetch('/api/wallet', {
                    credentials: 'same-origin',
                    headers: { Authorization: `Bearer ${token}` }
                });
                const result = await response.json();
                if (!response.ok || !result.success) throw new Error(result.message || `Wallet request failed (${response.status})`);
                exchangeSettings = result.exchange;
                syncWallet(result.balances);
                const rate = document.getElementById('walletExchangeRate');
                if (rate) rate.textContent = `${Number(result.exchange.coins_per_etb).toLocaleString()} coins = 1 ETB · Coin fee ${Number(result.exchange.fee_percent)}% · Bonus exchange fee ${Number(result.exchange.bonus_exchange_fee_percent) || 0}%`;
            } catch (error) {
                if (status) status.textContent = error.message;
                console.error('Could not load player wallet:', error);
            }
        };
        window.refreshProfileWallet = loadWallet;
        const form = document.getElementById('walletExchangeForm');
        if (direction) direction.addEventListener('change', updateExchangePreview);
        if (amountInput) amountInput.addEventListener('input', updateExchangePreview);
        if (form) form.addEventListener('submit', async event => {
            event.preventDefault();
            const status = document.getElementById('walletExchangeStatus');
            const button = form.querySelector('button[type="submit"]');
            if (!token) {
                if (status) status.textContent = 'Sign in again to exchange wallet funds.';
                return;
            }
            const requestKey = window.crypto && typeof window.crypto.randomUUID === 'function'
                ? window.crypto.randomUUID()
                : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(18, '0')}`;
            if (button) button.disabled = true;
            if (status) status.textContent = 'Processing exchange…';
            try {
                const response = await fetch('/api/wallet/exchange', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify({
                        direction: document.getElementById('walletExchangeDirection').value,
                        amount: Number(document.getElementById('walletExchangeAmount').value),
                        request_key: requestKey
                    })
                });
                const result = await response.json();
                if (!response.ok || !result.success) throw new Error(result.message || `Exchange failed (${response.status})`);
                syncWallet(result.balances);
                if (status) status.textContent = `Exchanged ${Number(result.exchanged.source_amount).toLocaleString()} for ${Number(result.exchanged.credited_amount).toLocaleString()}. Fee: ${Number(result.exchanged.fee_etb).toFixed(2)} ETB.`;
                document.getElementById('walletExchangeAmount').value = '';
                updateExchangePreview();
            } catch (error) {
                if (status) status.textContent = error.message;
                console.error('Wallet exchange failed:', error);
            } finally {
                if (button) button.disabled = false;
            }
        });
        loadWallet();
    }

    function showReferralContent() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;
        contentArea.innerHTML = `
                <div class="referral-content">
                    <div class="referral-overview">
                        <div class="referral-stats" id="referralStats" aria-live="polite">
                            <div class="stat-item"><div class="stat-number">—</div><div class="stat-label">Friends Referred</div></div>
                            <div class="stat-item"><div class="stat-number">—</div><div class="stat-label">Total Earned</div></div>
                            <div class="stat-item"><div class="stat-number">—</div><div class="stat-label">Reward per Referral</div></div>
                        </div>
                    </div>
                    <div class="referral-link-section">
                        <h3>Your Referral Code</h3>
                        <div class="referral-link-container">
                            <input type="text" class="referral-link-input" id="referralCodeInput" value="" readonly aria-label="Your referral code">
                            <button type="button" class="btn outline" id="copyReferralCode" disabled>Copy code</button>
                        </div>
                        <h3>Your Referral Link</h3>
                        <div class="referral-link-container">
                            <input type="text" class="referral-link-input" id="referralLinkInput" value="" readonly aria-label="Your referral link">
                            <button type="button" class="btn primary copy-link-btn" id="copyReferralLink" disabled>
                                <i class="fas fa-copy"></i>
                                Copy
                            </button>
                        </div>
                        <p class="referral-info" id="referralInfo" role="status">Loading your referral information…</p>
                    </div>
                    <div class="referral-history">
                        <h3>Referral History</h3>
                        <div class="referral-list" id="referralHistory" aria-live="polite">
                            <p class="referral-info">Loading referral history…</p>
                        </div>
                    </div>
                </div>
            `;

        const info = document.getElementById('referralInfo');
        const history = document.getElementById('referralHistory');
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!token) {
            if (info) info.textContent = 'Sign in with an online account to get your referral link.';
            if (history) history.innerHTML = '<p class="referral-info">Sign in to view your referral history.</p>';
            return;
        }

        const escapeReferralText = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);

        fetch('/api/referrals/me', {
            headers: { Authorization: 'Bearer ' + token }
        }).then(async response => {
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Could not load referral information.');
            }
            const settings = result.settings || {};
            const link = new URL('/auth.html', window.location.origin);
            link.searchParams.set('ref', result.code);
            const linkInput = document.getElementById('referralLinkInput');
            const codeInput = document.getElementById('referralCodeInput');
            const copyCodeButton = document.getElementById('copyReferralCode');
            const copyButton = document.getElementById('copyReferralLink');
            const stats = document.getElementById('referralStats');
            if (linkInput) linkInput.value = link.toString();
            if (codeInput) codeInput.value = result.code || '';
            if (copyCodeButton) {
                copyCodeButton.disabled = !result.code;
                copyCodeButton.addEventListener('click', async () => {
                    try {
                        await navigator.clipboard.writeText(String(result.code));
                    } catch (error) {
                        if (!codeInput) return;
                        codeInput.focus();
                        codeInput.select();
                        if (!document.execCommand('copy')) {
                            if (info) info.textContent = 'Could not copy the code. Select and copy it manually.';
                            return;
                        }
                    }
                    copyCodeButton.textContent = 'Copied';
                    window.setTimeout(() => { copyCodeButton.textContent = 'Copy code'; }, 1800);
                });
            }
            if (copyButton) {
                copyButton.disabled = false;
                copyButton.addEventListener('click', async () => {
                    try {
                        await navigator.clipboard.writeText(link.toString());
                    } catch (error) {
                        linkInput.focus();
                        linkInput.select();
                        document.execCommand('copy');
                    }
                    copyButton.innerHTML = '<i class="fas fa-check"></i> Copied';
                    window.setTimeout(() => {
                        copyButton.innerHTML = '<i class="fas fa-copy"></i> Copy';
                    }, 1800);
                });
            }
            if (stats) {
                const rewardLabel = settings.reward_wallet === 'bonus_balance' ? 'Bonus ETB' : 'ETB';
                stats.innerHTML = `
                    <div class="stat-item"><div class="stat-number">${Number(result.summary && result.summary.invited || 0).toLocaleString()}</div><div class="stat-label">Friends Referred</div></div>
                    <div class="stat-item"><div class="stat-number">${formatMoney(result.summary && result.summary.earned || 0)} ${rewardLabel}</div><div class="stat-label">Total Earned</div></div>
                    <div class="stat-item"><div class="stat-number">${settings.enabled ? formatMoney(settings.referrer_reward) + ' ' + rewardLabel : 'Off'}</div><div class="stat-label">Reward per Referral</div></div>
                `;
            }
            if (info) {
                const rewardWalletLabel = settings.reward_wallet === 'bonus_balance' ? 'bonus ETB' : 'ETB';
                info.textContent = settings.enabled
                    ? `Invite a friend. You earn ${formatMoney(settings.referrer_reward)} ${rewardWalletLabel} automatically when they sign up${settings.referee_reward > 0 ? `, and they receive ${formatMoney(settings.referee_reward)} ${rewardWalletLabel}` : ''}.`
                    : 'The referral program is temporarily disabled. Your link will work again when the program is enabled.';
            }
            if (history) {
                const referrals = Array.isArray(result.referrals) ? result.referrals : [];
                history.innerHTML = referrals.length ? referrals.map(referral => `
                    <div class="referral-item">
                        <div class="referral-details">
                            <h4>${escapeReferralText(referral.username)}</h4>
                            <p>Joined: ${escapeReferralText(new Date(referral.created_at).toLocaleDateString())}</p>
                        </div>
                        <div class="referral-reward">
                            <span class="reward-amount">${referral.status === 'rewarded' ? '+' + formatMoney(referral.referrer_reward) + (referral.reward_wallet === 'bonus_balance' ? ' Bonus ETB' : ' ETB') : '—'}</span>
                            <span class="reward-status ${referral.status === 'rewarded' ? 'claimed' : 'pending'}">${referral.status === 'rewarded' ? 'Rewarded' : 'Program disabled'}</span>
                        </div>
                    </div>
                `).join('') : '<p class="referral-info">No friends have joined with your link yet.</p>';
            }
        }).catch(error => {
            console.error('Failed to load referrals:', error);
            if (info) info.textContent = error.message || 'Could not load referral information. Please try again.';
            if (history) history.innerHTML = '<p class="referral-info">Referral history is unavailable right now.</p>';
        });
    }

    // Cause Request Content
    function showMyCauseContent() {
        const contentArea = document.getElementById('tab-content-container');
        if (!contentArea) return;

        contentArea.innerHTML = `
            <div class="fund-tab-content" id="myCauseContent">
                <div class="fund-main-tabs" role="tablist" aria-label="My cause sections">
                    <button class="fund-main-tab-btn active" type="button" role="tab"
                        aria-selected="true" data-my-cause-tab="requests" onclick="switchMyCauseTab('requests')">
                        <i class="fas fa-file-alt"></i> My Requests
                    </button>
                    <button class="fund-main-tab-btn" type="button" role="tab"
                        aria-selected="false" data-my-cause-tab="posted" onclick="switchMyCauseTab('posted')">
                        <i class="fas fa-hand-holding-heart"></i> My Posted Causes
                    </button>
                </div>
                <section class="fund-main-tab-panel" role="tabpanel" data-my-cause-panel="requests"></section>
                <section class="fund-main-tab-panel" role="tabpanel" data-my-cause-panel="posted" style="display:none"></section>
            </div>
        `;

        showCauseRequestContent(contentArea.querySelector('[data-my-cause-panel="requests"]'));
        showOwnPostFundContent(contentArea.querySelector('[data-my-cause-panel="posted"]'));
    }

    window.switchMyCauseTab = function(tab) {
        const root = document.getElementById('myCauseContent');
        if (!root || !['requests', 'posted'].includes(tab)) return;
        root.querySelectorAll('[data-my-cause-tab]').forEach(button => {
            const active = button.dataset.myCauseTab === tab;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', String(active));
        });
        root.querySelectorAll('[data-my-cause-panel]').forEach(panel => {
            panel.style.display = panel.dataset.myCausePanel === tab ? 'block' : 'none';
        });
    };

    function showCauseRequestContent(target) {
        const contentArea = target || document.getElementById('tab-content-container');
        if (!contentArea) return;

        const user = getCurrentUser();
        const balance = user ? user.balance : 0;

        contentArea.innerHTML = `
            <div class="cause-request-content">
                <!-- Balance Overview -->
                <div class="cause-request-balance">
                    <div class="balance-card">
                        <div class="balance-icon">
                            <i class="fas fa-wallet"></i>
                        </div>
                        <div class="balance-info">
                            <h3>Wallet Balance</h3>
                            <div class="balance-amount">${formatMoney(balance)} ETB</div>
                        </div>
                        <a href="user-profile.html?tab=wallet" class="btn primary small">
                            <i class="fas fa-plus"></i>
                            Add Funds
                        </a>
                    </div>
                </div>

                <!-- Tab Navigation for Requests -->
                <div class="cause-request-tabs">
                    <button class="cause-tab-btn active" data-tab="pending" onclick="switchCauseRequestTab('pending')">
                        <i class="fas fa-clock"></i> Pending Approval
                        <span id="pendingCount" class="tab-badge">0</span>
                    </button>
                    <button class="cause-tab-btn" data-tab="approved" onclick="switchCauseRequestTab('approved')">
                        <i class="fas fa-check-circle"></i> Approved
                        <span id="approvedCount" class="tab-badge">0</span>
                    </button>
                    <button class="cause-tab-btn" data-tab="rejected" onclick="switchCauseRequestTab('rejected')">
                        <i class="fas fa-times-circle"></i> Rejected
                        <span id="rejectedCount" class="tab-badge">0</span>
                    </button>
                    <button class="cause-tab-btn" data-tab="completed" onclick="switchCauseRequestTab('completed')">
                        <i class="fas fa-flag-checkered"></i> Completed
                        <span id="completedCount" class="tab-badge">0</span>
                    </button>
                </div>

                <!-- Pending Requests Tab -->
                <div id="causeTab-pending" class="cause-tab-panel" style="display: block;">
                    <div id="pendingRequestsList" class="requests-list">
                        <div class="loading-state">Loading pending requests...</div>
                    </div>
                </div>

                <!-- Approved Requests Tab -->
                <div id="causeTab-approved" class="cause-tab-panel" style="display: none;">
                    <div id="approvedRequestsList" class="requests-list">
                        <div class="loading-state">Loading approved requests...</div>
                    </div>
                </div>

                <!-- Rejected Requests Tab -->
                <div id="causeTab-rejected" class="cause-tab-panel" style="display: none;">
                    <div id="rejectedRequestsList" class="requests-list">
                        <div class="loading-state">Loading rejected requests...</div>
                    </div>
                </div>

                <!-- Completed/History Tab -->
                <div id="causeTab-completed" class="cause-tab-panel" style="display: none;">
                    <div id="completedRequestsList" class="requests-list">
                        <div class="loading-state">Loading completed requests...</div>
                    </div>
                </div>

                <!-- Create New Request Button -->
                <div class="cause-request-actions">
                    <button class="btn primary" onclick="openFundRequestFromProfile()">
                        <i class="fas fa-plus"></i>
                        Submit New Cause Request
                    </button>
                    <button class="btn outline" onclick="openAdminTelegramFromProfile()">
                        <i class="fab fa-telegram"></i>
                        Contact Admin on Telegram
                    </button>
                </div>
            </div>
        `;

        // Load user's fund requests
        if (getProfileAppToken()) {
            loadUserCauseRequests(contentArea);
        } else {
            contentArea.querySelectorAll('.requests-list').forEach(list => {
                list.textContent = 'Sign in to view your cause requests.';
            });
        }
    }

    // Get current user from storage
    function getCurrentUser() {
        try {
            const raw = sessionStorage.getItem('currentUser') ||
                localStorage.getItem('currentUser') ||
                localStorage.getItem('kasaGamesUser');
            if (!raw) return null;
            return JSON.parse(raw);
        } catch (e) {
            return null;
        }
    }

    function getProfileAppToken() {
        return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
    }

    // Format money
    function formatMoney(value) {
        return (Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    // Load user's cause requests from server
    async function loadUserCauseRequests(root = document) {
        try {
            const res = await fetch('/api/fund/my-requests', {
                headers: { Authorization: `Bearer ${getProfileAppToken()}`, Accept: 'application/json' }
            });
            if (!(res.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
                throw new Error(`Your cause requests could not be loaded (HTTP ${res.status}). Restart the app server and try again.`);
            }
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.message || `Cause requests failed (${res.status})`);
            renderCauseRequests(data.requests || [], root);
        } catch (err) {
            console.error('Failed to load cause requests:', err);
            const list = root.querySelector('.requests-list');
            if (list) list.textContent = err.message || 'Could not load your cause requests.';
        }
    }

    // Render cause requests in tabs
    function renderCauseRequests(requests, root = document) {
        const pending = requests.filter(r => r.status === 'pending');
        const approved = requests.filter(r => r.status === 'approved');
        const rejected = requests.filter(r => r.status === 'rejected');
        const completed = requests.filter(r => r.status === 'completed');

        // Update tab badges
        ['pending', 'approved', 'rejected', 'completed'].forEach(tab => {
            const count = root.querySelector(`#${tab}Count`);
            if (count) count.textContent = requests.filter(request => request.status === tab).length;
        });

        renderRequestList('pending', pending, root);
        renderRequestList('approved', approved, root);
        renderRequestList('rejected', rejected, root);
        renderRequestList('completed', completed, root);
    }

    function renderRequestList(tab, requests, root = document) {
        const container = root.querySelector('#' + tab + 'RequestsList');
        if (!container) return;

        if (!requests.length) {
            showEmptyState(tab, root);
            return;
        }

        container.innerHTML = requests.map(req => {
            const categoryLabels = {
                'healthy': '🏥 Fund by Healthy',
                'economy': '📉 Fund by Economical Shortage',
                'education': '🎓 Fund to Education',
                'work': '🛠️ Fund to Work Support',
                'religion': '🕌 Fund to Religion'
            };
            
            const statusClass = req.status;
            const statusIcons = {
                'pending': '<i class="fas fa-clock"></i>',
                'approved': '<i class="fas fa-check-circle"></i>',
                'rejected': '<i class="fas fa-times-circle"></i>',
                'completed': '<i class="fas fa-flag-checkered"></i>'
            };
            
            const statusColors = {
                'pending': '#FFD700',
                'approved': '#00FF88',
                'rejected': '#FF6B6B',
                'completed': '#00E5FF'
            };

            const color = statusColors[req.status] || '#888';
            const createdDate = new Date(req.created_at).toLocaleDateString();
            const updatedDate = req.updated_at ? new Date(req.updated_at).toLocaleDateString() : createdDate;

            return `
                <div class="request-card ${statusClass}">
                    <div class="request-header">
                        <div class="request-title">
                            <h4>${req.firstName} ${req.lastName}'s Cause</h4>
                            <span class="request-category">${categoryLabels[req.category] || req.category}</span>
                        </div>
                        <div class="request-status" style="color: ${color};">
                            ${statusIcons[req.status]} ${req.status.toUpperCase()}
                        </div>
                    </div>
                    
                    <div class="request-details">
                        <div class="detail-row">
                            <span class="detail-label">Age:</span>
                            <span class="detail-value">${req.age} • ${req.sex} • ${req.city}, ${req.nationality}</span>
                        </div>
                        <div class="detail-row">
                            <span class="detail-label">National ID:</span>
                            <span class="detail-value">${req.nationalId}</span>
                        </div>
                        <div class="detail-row">
                            <span class="detail-label">Reason:</span>
                            <span class="detail-value">${req.reason}</span>
                        </div>
                        ${req.approvedAmount ? `
                        <div class="detail-row highlight">
                            <span class="detail-label">Approved Amount:</span>
                            <span class="detail-value approved-amount">${formatMoney(req.approvedAmount)} ETB</span>
                        </div>
                        ` : ''}
                        ${req.adminNote ? `
                        <div class="detail-row admin-note">
                            <span class="detail-label">Admin Note:</span>
                            <span class="detail-value">${req.adminNote}</span>
                        </div>
                        ` : ''}
                    </div>
                    
                    <div class="request-dates">
                        <span>Submitted: ${createdDate}</span>
                        <span>Updated: ${updatedDate}</span>
                    </div>
                    
                    ${req.status === 'approved' && req.causeId ? `
                    <div class="request-actions">
                        <button class="btn primary small" onclick="viewCause(${req.causeId})">
                            <i class="fas fa-eye"></i> View Cause
                        </button>
                    </div>
                    ` : ''}
                    
                    ${req.status === 'pending' ? `
                    <div class="request-actions">
                        <button class="btn outline small" onclick="contactAdminForRequest(${req.id})">
                            <i class="fab fa-telegram"></i> Contact Admin
                        </button>
                    </div>
                    ` : ''}
                </div>
            `;
        }).join('');
    }

    function showEmptyState(tab, root = document) {
        const container = root.querySelector('#' + tab + 'RequestsList');
        if (!container) return;
        
        const messages = {
            'pending': 'No pending requests. Submit a new cause request to get started.',
            'approved': 'No approved requests yet. Approved requests will appear here.',
            'rejected': 'No rejected requests.',
            'completed': 'No completed requests yet.'
        };
        
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-inbox"></i>
                <p>${messages[tab]}</p>
            </div>
        `;
    }

    // Switch cause request tabs
    window.switchCauseRequestTab = function(tab) {
        const root = document.querySelector('.cause-request-content');
        if (!root) return;
        root.querySelectorAll('.cause-tab-btn').forEach(btn => btn.classList.remove('active'));
        root.querySelectorAll('.cause-tab-panel').forEach(panel => panel.style.display = 'none');
        
        const btn = root.querySelector('.cause-tab-btn[data-tab="' + tab + '"]');
        const panel = root.querySelector('#causeTab-' + tab);
        
        if (btn) btn.classList.add('active');
        if (panel) panel.style.display = 'block';
    };

    // Open fund request popup from profile
    window.openFundRequestFromProfile = function() {
        if (window.openFundRequestPopup) {
            window.openFundRequestPopup();
        } else {
            // Navigate to fund page and open request popup
            window.location.href = '../../fund/index.html';
            setTimeout(() => {
                if (window.openFundRequestPopup) window.openFundRequestPopup();
            }, 500);
        }
    };

    // Open admin telegram from profile
    window.openAdminTelegramFromProfile = function() {
        const adminTelegramUsername = 'selamgames_admin';
        window.open('https://t.me/' + adminTelegramUsername, '_blank');
    };

    // Contact admin for specific request
    window.contactAdminForRequest = function(requestId) {
        const adminTelegramUsername = 'selamgames_admin';
        window.open('https://t.me/' + adminTelegramUsername + '?text=Inquiry%20about%20cause%20request%20%23' + requestId, '_blank');
    };

    // View cause on fund page
    window.viewCause = function(causeId) {
        window.location.href = '../../fund/index.html?cause=' + causeId;
    };

    // Own Post Fund Content
    function showOwnPostFundContent(target) {
        const contentArea = target || document.getElementById('tab-content-container');
        if (!contentArea) return;

        const token = getProfileAppToken();

        contentArea.innerHTML = `
            <div class="own-post-fund-content">
                <div class="own-post-fund-header">
                    <h3>My Posted Funds</h3>
                    <p>View all funds you have posted and track their progress. Donations to your cause help reach the goal.</p>
                </div>
                
                <div id="ownPostFundList" class="requests-list">
                    <div class="loading-state">
                        <i class="fas fa-spinner fa-spin"></i>
                        <p>Loading your posted funds...</p>
                    </div>
                </div>
                
                <div class="own-post-fund-actions">
                    <button class="btn outline" onclick="openFundRequestFromProfile()">
                        <i class="fas fa-plus"></i>
                        Request Another Fund
                    </button>
                    <button class="btn primary" onclick="openAdminTelegramFromProfile()">
                        <i class="fab fa-telegram"></i>
                        Contact Admin
                    </button>
                </div>
            </div>
        `;

        if (token) {
            loadOwnPostFunds();
        } else {
            const list = contentArea.querySelector('#ownPostFundList');
            if (list) list.textContent = 'Sign in to view your posted causes.';
        }
    }

    // Load user's own posted funds from server
    async function loadOwnPostFunds() {
        try {
            const res = await fetch('/api/fund/my-causes', {
                headers: { Authorization: `Bearer ${getProfileAppToken()}`, Accept: 'application/json' }
            });
            if (!(res.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
                throw new Error(`Your causes could not be loaded (HTTP ${res.status}). Restart the app server and try again.`);
            }
            const data = await res.json();
            
            const container = document.getElementById('ownPostFundList');
            if (!container) return;

            if (!res.ok || !data.success) {
                throw new Error(data.message || `Your causes could not be loaded (${res.status})`);
            }
            if (Array.isArray(data.causes) && data.causes.length) {
                container.innerHTML = data.causes.map(cause => {
                    const categoryLabels = {
                        'healthy': '🏥 Fund by Healthy',
                        'economy': '📉 Fund by Economical Shortage',
                        'education': '🎓 Fund to Education',
                        'work': '🛠️ Fund to Work Support',
                        'religion': '🕌 Fund to Religion'
                    };
                    
                    const category = categoryLabels[cause.category] || cause.category;
                    const goal = Number(cause.goal) || 0;
                    const raised = Number(cause.raised) || 0;
                    const percent = goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0;
                    const remaining = Math.max(0, goal - raised);
                    const completed = goal > 0 && raised >= goal;
                    const createdDate = cause.created_at ? new Date(cause.created_at).toLocaleDateString() : 'Unknown';
                    
                    return `
                        <div class="own-post-fund-card ${completed ? 'completed' : ''}">
                            <div class="own-post-fund-header">
                                <div class="own-post-fund-title">
                                    <h4>${cause.name}</h4>
                                    <span class="own-post-fund-category">${category}</span>
                                </div>
                                <div class="own-post-fund-status ${completed ? 'completed' : 'active'}">
                                    ${completed ? '<i class="fas fa-check-circle"></i> Completed' : '<i class="fas fa-spinner"></i> Active'}
                                </div>
                            </div>
                            
                            <div class="own-post-fund-progress">
                                <div class="progress-bar">
                                    <div class="progress-fill" style="width: ${percent}%;"></div>
                                </div>
                                <div class="progress-labels">
                                    <span>${percent}% Funded</span>
                                    <span>${formatMoney(raised)} / ${formatMoney(goal)} ETB</span>
                                </div>
                            </div>
                            
                            <div class="own-post-fund-details">
                                <div class="detail-row">
                                    <span class="detail-label">Description:</span>
                                    <span class="detail-value">${cause.description || 'No description provided'}</span>
                                </div>
                                <div class="detail-row">
                                    <span class="detail-label">Donors:</span>
                                    <span class="detail-value">${cause.donors || 0} donors</span>
                                </div>
                                <div class="detail-row">
                                    <span class="detail-label">Remaining:</span>
                                    <span class="detail-value">${formatMoney(remaining)} ETB</span>
                                </div>
                                <div class="detail-row">
                                    <span class="detail-label">Posted:</span>
                                    <span class="detail-value">${createdDate}</span>
                                </div>
                            </div>
                            
                            <div class="own-post-fund-actions">
                                <button class="btn primary small" onclick="viewFundCause(${cause.id})">
                                    <i class="fas fa-eye"></i> View on Fund Page
                                </button>
                                ${completed ? `
                                    <button class="btn outline small" onclick="contactAdminForCause(${cause.id})">
                                        <i class="fab fa-telegram"></i> Contact Admin
                                    </button>
                                ` : ''}
                            </div>
                        </div>
                    `;
                }).join('');
            } else {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-inbox"></i>
                        <p>No posted funds yet.</p>
                        <p style="font-size: 0.9rem; margin-top: 10px; color: rgba(255,255,255,0.5);">Request a new fund from the Cause Request tab.</p>
                    </div>
                `;
            }
        } catch (err) {
            console.error('Failed to load own post funds:', err);
            const container = document.getElementById('ownPostFundList');
            if (container) {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-exclamation-triangle"></i>
                        <p>Failed to load your posted funds.</p>
                        <p style="font-size: 0.9rem; margin-top: 10px; color: rgba(255,255,255,0.5);">Please try again later.</p>
                    </div>
                `;
            }
        }
    }

    // View fund cause on fund page
    window.viewFundCause = function(causeId) {
        window.location.href = '../../fund/index.html?cause=' + causeId;
    };

    // Contact admin for specific cause
    window.contactAdminForCause = function(causeId) {
        const adminTelegramUsername = 'selamgames_admin';
        window.open('https://t.me/' + adminTelegramUsername + '?text=Inquiry%20about%20cause%20%23' + causeId, '_blank');
    };