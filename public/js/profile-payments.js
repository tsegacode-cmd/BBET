(function() {
    if (window.profilePaymentsInitialized) return;
    window.profilePaymentsInitialized = true;

    const hiddenClass = 'profile-payment-hidden';

    function setHidden(element, hidden) {
        if (!element) return;
        element.hidden = hidden;
        element.classList.toggle(hiddenClass, hidden);
    }

    function setMode(flow, mode, skipProviderLoad) {
        const switcher = document.querySelector(`[data-payment-mode-switcher="${flow}"]`);
        const flowContainer = document.querySelector(`[data-payment-flow="${flow}"]`);
        if (!switcher || !flowContainer) return;

        const tab = switcher.querySelector(`[data-payment-mode="${mode}"]`);
        if (!tab || tab.hidden) return;

        switcher.querySelectorAll('[data-payment-mode]').forEach(button => {
            const active = button === tab;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', String(active));
        });
        flowContainer.querySelectorAll('[data-payment-mode-panel]').forEach(panel => {
            setHidden(panel, panel.dataset.paymentModePanel !== mode);
        });

        if (mode === 'automatic' && !skipProviderLoad) loadAutomaticProviders(flow);
    }

    function setModeAvailability(flow, settings) {
        const switcher = document.querySelector(`[data-payment-mode-switcher="${flow}"]`);
        if (!switcher) return;
        const corepayEnabled = (settings.corepay_enabled === undefined
            ? settings.corpay_enabled
            : settings.corepay_enabled) === 'true';
        const modes = {
            manual: settings.manual_payments_enabled !== 'false',
            automatic: settings.automatic_payments_enabled !== 'false',
            corpay: corepayEnabled
        };
        const flowContainer = document.querySelector(`[data-payment-flow="${flow}"]`);
        if (!flowContainer) return;
        ['manual', 'automatic'].forEach(mode => {
            const setting = mode === 'manual' ? 'corepay_manual_enabled' : 'corepay_automatic_enabled';
            flowContainer?.querySelectorAll(`[data-profile-corepay-card-mode="${mode}"]`)
                .forEach(card => setHidden(card, !corepayEnabled || settings[setting] !== 'true'));
        });
        Object.entries(modes).forEach(([mode, available]) => {
            const button = switcher.querySelector(`[data-payment-mode="${mode}"]`);
            if (button) button.hidden = !available;
        });
        const availableTabs = Array.from(switcher.querySelectorAll('[data-payment-mode]'))
            .filter(button => !button.hidden);
        const emptyMessage = flowContainer.querySelector('.profile-payment-no-methods');
        if (!availableTabs.length) {
            switcher.hidden = true;
            flowContainer.querySelectorAll('[data-payment-mode-panel]').forEach(panel => setHidden(panel, true));
            if (!emptyMessage) {
                const message = document.createElement('p');
                message.className = 'profile-payment-no-methods';
                message.textContent = 'No payment methods are currently available.';
                flowContainer.appendChild(message);
            }
            return;
        }
        switcher.hidden = false;
        if (emptyMessage) emptyMessage.remove();
        const current = switcher.querySelector('[data-payment-mode].active');
        if (!current || current.hidden) setMode(flow, availableTabs[0].dataset.paymentMode, true);
    }

    function configureDynamicManualProviders(settings) {
        let providers = [];
        try {
            providers = JSON.parse(settings.manual_payment_providers || '[]');
        } catch (error) {
            console.error('Could not parse configured manual payment providers:', error);
            return;
        }
        if (!Array.isArray(providers)) return;
        const depositGrid = document.querySelector(
            '[data-payment-flow="deposit"] [data-payment-mode-panel="manual"] .profile-manual-provider-grid'
        );
        const withdrawalSelect = document.getElementById('withdrawMethod');
        document.querySelectorAll('[data-dynamic-manual-provider]').forEach(element => element.remove());
        providers.forEach(provider => {
            if (!provider || !/^[a-z0-9-]{1,48}$/.test(provider.id) ||
                !['wallet', 'bank'].includes(provider.type) || !provider.name) return;
            const depositKey = `manual_provider_${provider.id}_deposit_enabled`;
            const withdrawalKey = `manual_provider_${provider.id}_withdraw_enabled`;
            settings[depositKey] = provider.depositEnabled === true ? 'true' : 'false';
            settings[withdrawalKey] = provider.withdrawEnabled === true ? 'true' : 'false';
            if (depositGrid) {
                const link = document.createElement('a');
                link.className = 'profile-manual-provider';
                link.href = `/manualpay/?provider=custom-${encodeURIComponent(provider.id)}&flow=deposit`;
                link.dataset.manualMethod = depositKey;
                link.dataset.dynamicManualProvider = 'true';
                const image = document.createElement('img');
                if (provider.logo) image.src = provider.logo;
                image.alt = '';
                image.hidden = !provider.logo;
                image.onerror = () => {
                    image.hidden = true;
                    fallback.hidden = false;
                };
                const fallback = document.createElement('span');
                fallback.className = 'profile-payment-logo-text';
                fallback.textContent = String(provider.name).slice(0, 3).toUpperCase();
                fallback.hidden = Boolean(provider.logo);
                const name = document.createElement('strong');
                name.textContent = provider.name;
                const methodLabel = document.createElement('span');
                methodLabel.textContent = 'Manual deposit';
                link.append(image, fallback, name, methodLabel);
                depositGrid.appendChild(link);
            }
            if (withdrawalSelect) {
                const option = document.createElement('option');
                option.value = `custom-${provider.id}`;
                option.textContent = provider.name;
                option.dataset.manualMethod = withdrawalKey;
                option.dataset.dynamicManualProvider = 'true';
                withdrawalSelect.appendChild(option);
            }
        });
    }

    function applyManualSettings(settings) {
        configureDynamicManualProviders(settings);
        document.querySelectorAll('[data-manual-method]').forEach(element => {
            const setting = element.dataset.manualMethod;
            setHidden(element, settings[setting] === 'false');
        });

        document.querySelectorAll('[data-manual-method-group="deposit"]').forEach(element => {
            const methods = [
                'manual_deposit_telebirr_enabled',
                'manual_deposit_ebirr_enabled',
                'manual_deposit_cbe_enabled',
                'manual_deposit_bank_enabled',
                'manual_deposit_crypto_enabled'
            ];
            setHidden(element, !methods.some(key => settings[key] !== 'false'));
        });

        ['deposit', 'withdraw'].forEach(flow => {
            const controls = document.querySelectorAll(
                `[data-payment-flow="${flow}"] [data-payment-mode-panel="manual"] [data-manual-method], ` +
                `[data-payment-flow="${flow}"] [data-payment-mode-panel="manual"] [data-manual-method-group]`
            );
            const enabled = Array.from(controls).filter(element => !element.hidden);
            const empty = document.querySelector(`[data-manual-empty="${flow}"]`);
            if (empty) empty.hidden = enabled.length > 0;
            if (flow === 'withdraw') {
                const select = document.getElementById('withdrawMethod');
                const submit = document.getElementById('submitWithdrawRequest');
                if (select) {
                    select.disabled = enabled.length === 0;
                    if (select.selectedOptions[0] && select.selectedOptions[0].hidden) {
                        const nextOption = Array.from(select.options).find(option => !option.hidden);
                        if (nextOption) select.value = nextOption.value;
                    }
                }
                if (submit) submit.disabled = enabled.length === 0;
            }
        });
    }

    function reportSettingsError(error) {
        console.error('Could not load profile payment visibility settings:', error);
        document.querySelectorAll('[data-payment-flow]').forEach(flow => {
            let status = flow.querySelector('.profile-payment-settings-status');
            if (!status) {
                status = document.createElement('p');
                status.className = 'profile-payment-settings-status';
                status.setAttribute('role', 'status');
                flow.prepend(status);
            }
            status.textContent = 'Could not load payment availability settings. Please refresh and try again.';
        });
    }

    async function loadPaymentSettings() {
        const response = await fetch('/api/deposit-settings', {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.settings) {
            throw new Error(result.message || `Payment settings request failed (${response.status})`);
        }
        applyManualSettings(result.settings);
        ['deposit', 'withdraw'].forEach(flow => setModeAvailability(flow, result.settings));
        const activeProviders = await Promise.all(['deposit', 'withdraw'].map(loadAutomaticProviders));
        ['deposit', 'withdraw'].forEach((flow, index) => {
            const automaticTab = document.querySelector(
                `[data-payment-mode-switcher="${flow}"] [data-payment-mode="automatic"]`
            );
            if (activeProviders[index].length && automaticTab && !automaticTab.hidden) {
                setMode(flow, 'automatic', true);
            }
        });
    }

    function createElement(tag, text, className) {
        const element = document.createElement(tag);
        if (text) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function renderProviderCard(provider, flow) {
        const card = createElement('article', null, 'profile-automatic-provider');
        card.appendChild(createElement('h4', provider.name));
        card.appendChild(createElement(
            'p',
            `${provider.minimumAmount}–${provider.maximumAmount} ${provider.currency || 'ETB'} · ${provider.mode === 'live' ? 'Live checkout' : 'Test checkout'}`
        ));
        if (flow === 'deposit') {
            const button = createElement('button', `Deposit with ${provider.name}`, 'submit-btn');
            button.type = 'button';
            button.addEventListener('click', () => openCheckout(provider));
            card.appendChild(button);
        } else {
            card.appendChild(createElement('p', 'Automatic withdrawals are not available for this provider.'));
        }
        return card;
    }

    async function loadAutomaticProviders(flow) {
        const target = document.getElementById(flow === 'deposit'
            ? 'profileAutomaticDepositProviders'
            : 'profileAutomaticWithdrawProviders');
        if (!target) return [];
        target.textContent = 'Loading automatic payment providers…';
        try {
            const response = await fetch('/api/payment-gateways/providers', {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            const result = await response.json();
            if (!response.ok || !result.success || !Array.isArray(result.providers)) {
                throw new Error(result.message || `Provider request failed (${response.status})`);
            }
            if (!result.automaticPaymentsEnabled) {
                target.textContent = 'Automatic payments are currently disabled.';
                return [];
            }
            const providers = result.providers.filter(provider =>
                provider.active && (flow === 'deposit' ? provider.depositsEnabled : provider.withdrawalsEnabled)
            );
            target.replaceChildren();
            if (!providers.length) {
                target.textContent = flow === 'deposit'
                    ? 'No automatic deposit providers are currently available.'
                    : 'Automatic withdrawals are not currently available.';
                return [];
            }
            providers.forEach(provider => target.appendChild(renderProviderCard(provider, flow)));
            return providers;
        } catch (error) {
            console.error(`Could not load automatic ${flow} providers:`, error);
            target.textContent = 'Could not load automatic payment providers. Please refresh and try again.';
            return [];
        }
    }

    function openCheckout(provider) {
        const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
        if (!token) {
            window.alert('Please sign in again before making a payment.');
            return;
        }
        const existing = document.getElementById('profileGatewayCheckout');
        if (existing) existing.remove();

        const overlay = createElement('div', null, 'profile-gateway-checkout');
        overlay.id = 'profileGatewayCheckout';
        const dialog = createElement('section', null, 'profile-gateway-checkout-dialog');
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'profileGatewayCheckoutTitle');
        const close = createElement('button', '×', 'profile-gateway-checkout-close');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close');
        close.addEventListener('click', () => overlay.remove());
        dialog.appendChild(close);
        dialog.appendChild(createElement('h3', `Deposit with ${provider.name}`));

        const form = document.createElement('form');
        const label = createElement('label', `Amount (${provider.currency || 'ETB'})`);
        label.htmlFor = 'profileGatewayCheckoutAmount';
        const amount = document.createElement('input');
        amount.id = 'profileGatewayCheckoutAmount';
        amount.name = 'amount';
        amount.type = 'number';
        amount.min = String(provider.minimumAmount);
        amount.max = String(provider.maximumAmount);
        amount.step = '0.01';
        amount.required = true;
        const status = createElement('p', '', 'profile-gateway-checkout-status');
        status.setAttribute('role', 'status');
        const submit = createElement('button', 'Continue to payment', 'submit-btn');
        submit.type = 'submit';
        form.append(label, amount, status, submit);
        dialog.appendChild(form);
        overlay.appendChild(dialog);
        overlay.addEventListener('click', event => {
            if (event.target === overlay) overlay.remove();
        });
        document.body.appendChild(overlay);

        form.addEventListener('submit', async event => {
            event.preventDefault();
            const value = Number(amount.value);
            if (!Number.isFinite(value) || value < provider.minimumAmount || value > provider.maximumAmount) {
                status.textContent = `Enter an amount between ${provider.minimumAmount} and ${provider.maximumAmount} ${provider.currency || 'ETB'}.`;
                return;
            }
            submit.disabled = true;
            status.textContent = 'Connecting to the payment provider…';
            try {
                const response = await fetch(`/api/payment-gateways/${encodeURIComponent(provider.id)}/checkout`, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'Content-Type': 'application/json',
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({ amount: value })
                });
                const result = await response.json();
                if (!response.ok || !result.success || !result.checkoutUrl) {
                    throw new Error(result.message || `Checkout request failed (${response.status})`);
                }
                const checkoutUrl = new URL(result.checkoutUrl);
                const valid = checkoutUrl.protocol === 'https:' &&
                    (provider.id === 'chapa'
                        ? checkoutUrl.hostname === 'checkout.chapa.co'
                        : provider.id === 'lakipay' && Boolean(checkoutUrl.hostname) &&
                            !checkoutUrl.username && !checkoutUrl.password);
                if (!valid) throw new Error('The server returned an invalid provider checkout URL.');
                window.location.assign(checkoutUrl.href);
            } catch (error) {
                console.error('Could not start automatic deposit checkout:', error);
                status.textContent = error.message || 'Could not start checkout.';
                submit.disabled = false;
            }
        });
    }

    function refreshPaymentSettings() {
        return loadPaymentSettings().catch(reportSettingsError);
    }

    function initialize() {
        document.addEventListener('click', event => {
            const button = event.target.closest('[data-payment-mode]');
            const switcher = button && button.closest('[data-payment-mode-switcher]');
            if (switcher) setMode(switcher.dataset.paymentModeSwitcher, button.dataset.paymentMode);

            const corepayButton = event.target.closest('[data-corepay-flow]');
            if (corepayButton) {
                window.location.assign(`/corepay/?flow=${encodeURIComponent(corepayButton.dataset.corepayFlow)}`);
            }
        });
        window.refreshProfilePaymentSettings = refreshPaymentSettings;
        const originalOpenProfilePopup = window.openProfilePopup;
        if (typeof originalOpenProfilePopup === 'function' &&
            !originalOpenProfilePopup.profilePaymentRefreshWrapped) {
            const openProfilePopupWithPaymentRefresh = function(...args) {
                const result = originalOpenProfilePopup.apply(this, args);
                Promise.resolve(result).then(refreshPaymentSettings, refreshPaymentSettings);
                return result;
            };
            openProfilePopupWithPaymentRefresh.profilePaymentRefreshWrapped = true;
            window.openProfilePopup = openProfilePopupWithPaymentRefresh;
        }
        refreshPaymentSettings();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialize, { once: true });
    } else {
        initialize();
    }
})();
