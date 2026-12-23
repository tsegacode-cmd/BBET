const METHOD_CONFIG = {
    telebirr: {
        label: 'Telebirr',
        logo: '/media/Telebirrlogo.png',
        logoSetting: 'logo_telebirr',
        flow: {
            deposit: { keys: ['telebirr_phone', 'telebirr_holder', 'telebirr_min'], summary: 'Pay the exact amount using the displayed Telebirr details.' },
            withdraw: { keys: ['telebirr_phone', 'telebirr_holder', 'telebirr_min'], summary: 'Request a Telebirr withdrawal using the account and amount details shown below.' }
        }
    },
    ebirr: {
        label: 'KAAFIEBIRR',
        logo: '/media/EBIRR.png',
        logoSetting: 'logo_ebirr',
        flow: {
            deposit: { keys: ['ebirr_phone', 'ebirr_holder', 'ebirr_ussd', 'ebirr_min'], summary: 'Pay the exact amount using the displayed KAAFIEBIRR details.' },
            withdraw: { keys: ['ebirr_phone', 'ebirr_holder', 'ebirr_ussd'], summary: 'Submit your KAAFIEBIRR withdrawal details and the amount you want to withdraw.' }
        }
    },
    cbe: {
        label: 'CBE BIRR',
        logo: '/media/cbebirr.png',
        logoSetting: 'logo_cbe_birr',
        flow: {
            deposit: { keys: ['cbe_phone', 'cbe_holder', 'cbe_ussd', 'cbe_min'], summary: 'Pay the exact amount using the displayed CBE BIRR details.' },
            withdraw: { keys: ['cbe_phone', 'cbe_holder', 'cbe_ussd'], summary: 'Enter the CBE BIRR withdrawal account details and request amount.' }
        }
    },
    'bank-transfer': {
        label: 'Bank transfer',
        logoText: 'BANK',
        flow: {
            deposit: { keys: ['bank_name', 'bank_number', 'bank_holder', 'bank_min'], summary: 'Transfer the exact amount to the displayed bank account details.' },
            withdraw: { keys: ['bank_name', 'bank_number', 'bank_holder'], summary: 'Submit your bank withdrawal details and the amount you want to withdraw.' }
        }
    },
    'cbe-bank': {
        label: 'CBE Bank',
        logoText: 'CBE',
        flow: {
            deposit: { keys: ['bank_name', 'bank_number', 'bank_holder', 'bank_min'], summary: 'Transfer the exact amount to the displayed CBE account.' },
            withdraw: { keys: ['bank_number', 'bank_holder'], summary: 'Submit your CBE Bank account details and requested withdrawal amount.' }
        }
    },
    'awash-bank': {
        label: 'Awash Bank',
        logoText: 'AWASH',
        flow: {
            withdraw: { keys: ['awash_number', 'awash_holder'], summary: 'Submit your Awash Bank account details and requested withdrawal amount.' }
        }
    },
    'dashen-bank': {
        label: 'Dashen Bank',
        logoText: 'DASHEN',
        flow: {
            withdraw: { keys: ['dashen_number', 'dashen_holder'], summary: 'Submit your Dashen Bank account details and requested withdrawal amount.' }
        }
    },
    'abyssinia-bank': {
        label: 'Abyssinia Bank',
        logoText: 'ABYSSINIA',
        flow: {
            withdraw: { keys: ['abyssinia_number', 'abyssinia_holder'], summary: 'Submit your Abyssinia Bank account details and requested withdrawal amount.' }
        }
    }
};

const query = new URLSearchParams(window.location.search);
const requestedProvider = (query.get('provider') || 'telebirr').toLowerCase();
const requestedFlow = (query.get('flow') || 'deposit').toLowerCase();

const flowTabs = document.querySelectorAll('.flow-tab');
const providerTitle = document.getElementById('providerPageTitle');
const providerSummary = document.getElementById('providerPageSummary');
const providerNameEl = document.getElementById('manualProviderName');
const providerPhoneEl = document.getElementById('manualProviderPhone');
const providerMethodEl = document.getElementById('manualProviderMethod');
const providerLogoButton = document.getElementById('manualProviderLogoButton');
const providerLogo = document.getElementById('manualProviderLogo');
const providerLogoName = document.getElementById('manualProviderLogoName');
const providerLogoHint = document.getElementById('manualProviderLogoHint');
const websiteAccountPhone = document.getElementById('websiteAccountPhone');
const providerCard = document.getElementById('manualProviderCard');
const providerSteps = document.getElementById('manualProviderSteps');
const form = document.getElementById('manualPaymentForm');
const formTitle = document.getElementById('manualFormTitle');
const formDescription = document.getElementById('manualFormDescription');
const requestTypeInput = document.getElementById('manualRequestType');
const amountInput = document.getElementById('manualAmount');
const amountLimitsNote = document.getElementById('manualAmountLimits');
const accountInput = document.getElementById('manualAccountNumber');
const referenceInput = document.getElementById('manualReference');
const depositBankInstruction = document.getElementById('manualDepositBankInstruction');
const withdrawalBankInstruction = document.getElementById('manualWithdrawalBankInstruction');
const receiptTextInput = document.getElementById('manualReceiptText');
const receiptInput = document.getElementById('manualReceipt');
const scanReceiptButton = document.getElementById('manualScanReceiptButton');
const receiptParserStatus = document.getElementById('manualReceiptParserStatus');
const depositFlow = document.getElementById('manualDepositFlow');
const withdrawalFlow = document.getElementById('manualWithdrawalFlow');
const depositProof = document.getElementById('manualDepositProof');
const payNowButton = document.getElementById('manualPayNow');
const payStatus = document.getElementById('manualPayStatus');
const payoutProvider = document.getElementById('manualPayoutProvider');
const accountHolderInput = document.getElementById('manualAccountHolder');
const formStatus = document.getElementById('manualFormStatus');
const submitButton = document.getElementById('manualSubmitRequest');
const checkPaymentButton = document.getElementById('manualCheckPayment');
const verificationStatus = document.getElementById('manualVerificationStatus');
const withdrawalSubmitButton = document.getElementById('manualWithdrawSubmit');
const backLink = document.getElementById('manualPayBackLink');
const bankAccountPickerWrap = document.getElementById('manualBankAccountPickerWrap');
const bankAccountPicker = document.getElementById('manualBankAccountPicker');
const savedPayoutAccount = document.getElementById('manualSavedPayoutAccount');
const dialFormatDisplay = document.getElementById('manualDialFormat');
const dialFormatCode = document.getElementById('manualDialCode');
const countdown = document.getElementById('manualPaymentCountdown');
const countdownLabel = document.getElementById('manualPaymentCountdownLabel');
const countdownValue = document.getElementById('manualPaymentCountdownValue');
let paymentDeadline = Date.now() + 10 * 60 * 1000;
let paymentCountdownTimer;
let activeProviderKey = requestedProvider;
let activeFlow = requestedFlow === 'withdraw' ? 'withdraw' : 'deposit';
let paymentSettings = {};
let configuredBankAccounts = [];
let receiptScanInProgress = false;
let savedPayoutAccounts = [];
let selectedBankAccountIndex = 0;
let manualLanguage = (localStorage.getItem('selectedLanguage') || localStorage.getItem('siteLanguage')) === 'am' ? 'am' : 'en';
let paymentWaitTimer = null;
let paymentWaitDeadline = 0;
let paymentStarted = false;
let createdDepositRequestId = null;
let depositRequestFinalized = false;
let manualAssistantStep = 0;

function updatePaymentCountdown() {
    const remaining = Math.max(0, Math.ceil((paymentDeadline - Date.now()) / 1000));
    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    countdownValue.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    countdown.classList.toggle('urgent', remaining <= 60);

    if (remaining === 0) {
        window.clearInterval(paymentCountdownTimer);
        window.location.replace('/index.html');
    }
}

function startPaymentCountdown(minutes) {
    const duration = Math.max(60, Math.min(120 * 60, Number(minutes) * 60)) || 600;
    paymentDeadline = Date.now() + duration * 1000;
    updatePaymentCountdown();
}

function parseConfiguredBankAccounts(settings) {
    let accounts = [];
    try {
        accounts = JSON.parse(settings.bank_accounts || '[]');
    } catch (error) {
        accounts = String(settings.bank_accounts || '').split(/\r?\n/).map(line => {
            const [bank_name, account_number, holder_name] = line.split('|').map(value => value.trim());
            return { bank_name, account_number, holder_name };
        });
    }
    if (!Array.isArray(accounts)) accounts = [];
    if (!accounts.length && (settings.bank_name || settings.bank_number || settings.bank_holder)) {
        accounts.push({
            bank_name: settings.bank_name,
            account_number: settings.bank_number,
            holder_name: settings.bank_holder
        });
    }
    return accounts.filter(account => account && account.bank_name && account.account_number && account.holder_name);
}

function renderBankAccountPicker(flow) {
    const showPicker = ['bank-transfer', 'cbe-bank'].includes(activeProviderKey) &&
        flow === 'deposit' &&
        configuredBankAccounts.length > 0;
    bankAccountPickerWrap.hidden = !showPicker;
    if (!showPicker) return;
    bankAccountPicker.replaceChildren();
    configuredBankAccounts.forEach((account, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = `${account.bank_name} · ${account.holder_name} · ${account.account_number}`;
        bankAccountPicker.appendChild(option);
    });
    selectedBankAccountIndex = Math.min(selectedBankAccountIndex, configuredBankAccounts.length - 1);
    bankAccountPicker.value = String(selectedBankAccountIndex);
}

async function loadSavedPayoutAccounts() {
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    if (!token) return;
    const response = await fetch('/api/player/payout-accounts', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }
    });
    const result = await response.json();
    if (!response.ok || !result.success || !Array.isArray(result.accounts)) {
        throw new Error(result.message || `Could not load saved accounts (${response.status}).`);
    }
    savedPayoutAccounts = result.accounts;
    savedPayoutAccount.replaceChildren(new Option('Enter account details below', ''));
    savedPayoutAccounts.forEach((account, index) => {
        const option = new Option(
            `${account.provider_name} · ${account.holder_name} · ${account.account_number}`,
            String(index)
        );
        savedPayoutAccount.appendChild(option);
    });
}

function normalizeKey(name) {
    return String(name || '').toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

function getSetting(settings, key) {
    if (!settings || !key) return '';
    const value = settings[key];
    return value == null ? '' : String(value).trim();
}

function getManualProvider(settings, providerKey) {
    const id = /^custom-([a-z0-9-]{1,48})$/.exec(providerKey || '');
    if (!id) return null;
    try {
        const providers = JSON.parse(settings.manual_payment_providers || '[]');
        return Array.isArray(providers)
            ? providers.find(provider => provider && provider.id === id[1]) || null
            : null;
    } catch (error) {
        console.error('Could not parse configured manual providers:', error);
        return null;
    }
}

function getMethodConfig(settings, providerKey) {
    const customProvider = getManualProvider(settings, providerKey);
    if (!customProvider) return METHOD_CONFIG[providerKey] || { label: providerKey };
    const flow = {
        deposit: {
            summary: customProvider.type === 'wallet'
                ? `Send the exact amount to the configured ${customProvider.name} wallet.`
                : `Transfer the exact amount to the configured ${customProvider.name} account.`
        },
        withdraw: {
            summary: `Submit your ${customProvider.name} account details and requested withdrawal amount.`
        }
    };
    return {
        label: customProvider.name,
        logo: customProvider.logo || '',
        logoText: customProvider.name.slice(0, 3).toUpperCase(),
        type: customProvider.type,
        flow
    };
}

function updateManualBankInstructions(flow, settings = paymentSettings, providerKey = activeProviderKey) {
    const config = getMethodConfig(settings, providerKey);
    const configuredBank = ['bank-transfer', 'cbe-bank'].includes(providerKey)
        ? settings.bank_name
        : config.label || providerKey;
    const selectedPayoutBank = flow === 'withdraw' && payoutProvider.value
        ? payoutProvider.value
        : configuredBank;
    BankSelectionInstructions.render(depositBankInstruction, configuredBank, 'deposit');
    BankSelectionInstructions.render(withdrawalBankInstruction, selectedPayoutBank, 'withdraw');
}

function getManualReceiptParserBank() {
    if (['bank-transfer', 'cbe-bank'].includes(activeProviderKey) && configuredBankAccounts.length) {
        return configuredBankAccounts[
            Math.min(selectedBankAccountIndex, configuredBankAccounts.length - 1)
        ].bank_name;
    }
    const customProvider = getManualProvider(paymentSettings, activeProviderKey);
    if (customProvider) return customProvider.name;
    return getMethodConfig(paymentSettings, activeProviderKey).label || activeProviderKey;
}

function showManualReceiptParserStatus(message) {
    receiptParserStatus.textContent = message || '';
}

function applyManualParsedReference(result, source, allowReplace = false) {
    const reference = result && result.fields && result.fields.reference;
    if (!reference || result.lowConfidence) {
        showManualReceiptParserStatus(result && result.warning
            ? result.warning
            : 'Could not confidently identify a reference. Enter it manually.');
        return false;
    }
    if (document.getElementById('manualReferenceField').hidden) {
        showManualReceiptParserStatus('A reference was detected, but the transaction reference field is hidden. Enter it manually if available.');
        return false;
    }
    if (referenceInput.maxLength > 0 && reference.length > referenceInput.maxLength) {
        showManualReceiptParserStatus('The detected text is too long for the reference field. Enter the reference manually.');
        return false;
    }
    if (referenceInput.value.trim() && !allowReplace) {
        showManualReceiptParserStatus('The reference field already contains text. Check it manually before changing it.');
        return false;
    }

    referenceInput.value = reference;
    const note = source === 'sms'
        ? 'Extracted from SMS — please verify before submitting.'
        : 'Detected from receipt — please verify before submitting.';
    const details = [];
    if (result.fields.receiverAccount) details.push(`Receiver account detected: ${result.fields.receiverAccount}.`);
    if (result.fields.senderAccount) details.push(`Sender account detected: ${result.fields.senderAccount}.`);
    if (result.fields.phone) details.push(`Phone detected: ${result.fields.phone}.`);
    if (result.warning) details.push(result.warning);
    showManualReceiptParserStatus([note, ...details].join(' '));
    return true;
}

async function scanManualDepositReceipt() {
    if (receiptScanInProgress || activeFlow !== 'deposit') return;
    const file = receiptInput.files && receiptInput.files[0];
    if (!file) {
        showManualReceiptParserStatus('Choose a receipt image before scanning.');
        return;
    }

    receiptScanInProgress = true;
    scanReceiptButton.disabled = true;
    showManualReceiptParserStatus('Scanning receipt on this device…');
    try {
        const result = await scanReceiptImageByBank(getManualReceiptParserBank(), file);
        applyManualParsedReference(result, 'receipt');
    } catch (error) {
        console.warn('Could not scan the selected Manual Pay receipt:', error);
        showManualReceiptParserStatus(error.message || 'Receipt scan failed. Enter the details manually.');
    } finally {
        receiptScanInProgress = false;
        scanReceiptButton.disabled = false;
    }
}

function row(label, value, href) {
    const item = document.createElement('div');
    item.className = 'manual-provider-row';
    const title = document.createElement('label');
    title.textContent = label;
    const output = document.createElement(href ? 'a' : 'span');
    output.textContent = value || '—';
    if (href) output.href = href;
    item.append(title, output);
    return item;
}

function updatePayControls() {
    const amount = Number(amountInput.value);
    const minimum = Number(amountInput.min);
    const maximum = Number(amountInput.max || 1000000);
    const isValid = Number.isFinite(amount) && amount >= Number(amountInput.min) &&
        amount <= maximum;
    if (amountLimitsNote) {
        const flowLabel = activeFlow === 'withdraw' ? 'Withdrawal' : 'Deposit';
        const range = `${minimum.toLocaleString()}–${maximum.toLocaleString()} ETB`;
        amountLimitsNote.textContent = !amountInput.value
            ? `${flowLabel} limits: ${range}.`
            : amount < minimum
                ? `The minimum ${flowLabel.toLowerCase()} is ${minimum.toLocaleString()} ETB.`
                : amount > maximum
                    ? `The maximum ${flowLabel.toLowerCase()} is ${maximum.toLocaleString()} ETB.`
                    : `${flowLabel} limits: ${range}.`;
        amountLimitsNote.style.color = amountInput.value && !isValid ? '#ff8078' : '#aaa';
    }
    const enabled = activeFlow === 'deposit' && isValid && !paymentStarted;
    payNowButton.disabled = !enabled;
    providerLogoButton.disabled = !enabled;
    providerLogoButton.classList.toggle('can-pay', enabled);
    if (paymentStarted) {
        const formattedAmount = amount.toLocaleString(undefined, { maximumFractionDigits: 2 });
        payNowButton.textContent = `Payment started · ${formattedAmount} ETB`;
        setProviderLogoHint('Complete payment in the phone dialer; request fields will appear shortly.');
    } else if (enabled) {
        const formattedAmount = amount.toLocaleString(undefined, { maximumFractionDigits: 2 });
        payNowButton.textContent = `Pay ${formattedAmount} ETB`;
        setProviderLogoHint(`Tap the provider logo or Pay button to continue with ${providerTitle.textContent}.`, true);
        providerLogoButton.setAttribute('aria-label', `Pay ${formattedAmount} ETB with ${providerTitle.textContent}`);
    } else if (activeFlow === 'deposit') {
        payNowButton.textContent = 'Pay now';
        setProviderLogoHint('Enter a valid amount to enable payment');
        providerLogoButton.setAttribute('aria-label', 'Pay with selected provider');
    }
}

function setProviderLogoHint(message, animateHand) {
    providerLogoHint.replaceChildren();
    if (animateHand) {
        const hand = document.createElement('span');
        hand.className = 'payment-hand';
        hand.setAttribute('aria-hidden', 'true');
        hand.textContent = '👆';
        providerLogoHint.append(hand, document.createTextNode(' '));
    }
    providerLogoHint.appendChild(document.createTextNode(message));
}

function resetPaymentWait() {
    if (paymentWaitTimer) {
        window.clearInterval(paymentWaitTimer);
        paymentWaitTimer = null;
    }
    paymentWaitDeadline = 0;
    paymentStarted = false;
    amountInput.disabled = false;
    depositProof.hidden = true;
}

function setActiveFlow(flow) {
    const previousFlow = activeFlow;
    activeFlow = flow === 'withdraw' ? 'withdraw' : 'deposit';
    if (previousFlow !== activeFlow) manualAssistantStep = 0;
    flowTabs.forEach(tab => {
        const active = tab.dataset.flow === activeFlow;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
    });
    const isWithdraw = activeFlow === 'withdraw';
    const transactionVisible = !isWithdraw && String(paymentSettings.manual_deposit_transaction_visible) !== 'false';
    const transactionRequired = !isWithdraw && String(paymentSettings.manual_deposit_transaction_required) === 'true';
    const smsVisible = !isWithdraw && String(paymentSettings.manual_deposit_sms_visible) !== 'false';
    const smsRequired = !isWithdraw && String(paymentSettings.manual_deposit_sms_required) === 'true';
    const receiptVisible = !isWithdraw && String(paymentSettings.manual_deposit_receipt_visible) !== 'false';
    const receiptRequired = !isWithdraw && String(paymentSettings.manual_deposit_receipt_required) === 'true';
    document.getElementById('manualReferenceField').hidden = !transactionVisible;
    document.getElementById('manualSmsField').hidden = !smsVisible;
    document.getElementById('manualReceiptField').hidden = !receiptVisible;
    referenceInput.required = transactionRequired;
    receiptTextInput.required = smsRequired;
    receiptInput.required = receiptRequired;
    requestTypeInput.value = isWithdraw ? 'Withdrawal' : 'Deposit';
    countdownLabel.textContent = `${isWithdraw ? 'Withdrawal' : 'Deposit'} session ends in`;
    formTitle.textContent = isWithdraw ? 'Submit a withdrawal request' : 'Submit a deposit request';
    formDescription.textContent = isWithdraw
        ? 'Choose your bank or wallet and enter its account holder and account number.'
        : 'Confirm the amount, pay with the selected provider, then submit your request.';
    formStatus.textContent = '';
    depositFlow.hidden = isWithdraw;
    withdrawalFlow.hidden = !isWithdraw;
    referenceInput.required = false;
    receiptTextInput.required = false;
    receiptInput.required = false;
    payoutProvider.required = isWithdraw;
    accountHolderInput.required = isWithdraw;
    accountInput.required = isWithdraw;
    resetPaymentWait();
    if (!isWithdraw && createdDepositRequestId) {
        paymentStarted = true;
        amountInput.disabled = true;
        depositProof.hidden = false;
        verificationStatus.hidden = false;
    }
    checkPaymentButton.hidden = isWithdraw || !createdDepositRequestId || depositRequestFinalized;
    submitButton.disabled = !isWithdraw && depositRequestFinalized;
    if (isWithdraw) verificationStatus.hidden = true;
    payStatus.textContent = isWithdraw ? '' : 'Enter an amount to continue.';
    updatePayControls();
    updateManualAssistant();
    updateManualBankInstructions(activeFlow);
}

updatePaymentCountdown();
paymentCountdownTimer = window.setInterval(updatePaymentCountdown, 1000);
amountInput.addEventListener('input', () => {
    updatePayControls();
    updateDialFormat();
    updateManualAssistant();
});

async function loadSettings() {
    const response = await fetch('/api/deposit-settings', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (!response.ok || !result.success || !result.settings) {
        throw new Error(result.message || `Settings request failed (${response.status})`);
    }
    return result.settings;
}

function getProviderKey(name) {
    const key = normalizeKey(name || '');
    if (/^custom-[a-z0-9-]{1,48}$/.test(key)) return key;
    const normalizedLabelMap = {
        'bank-transfer': ['bank-transfer', 'bank transfer'],
        'cbe-bank': ['cbe-bank', 'cbe bank'],
        'awash-bank': ['awash-bank', 'awash bank'],
        'dashen-bank': ['dashen-bank', 'dashen bank'],
        'abyssinia-bank': ['abyssinia-bank', 'abyssinia bank'],
        telebirr: ['telebirr'],
        ebirr: ['ebirr', 'e-birr'],
        cbe: ['cbe', 'cbe-birr', 'cbe birr']
    };

    const directKey = Object.keys(METHOD_CONFIG).find(item => item === key || normalizedLabelMap[item] && normalizedLabelMap[item].includes(key) || METHOD_CONFIG[item].label.toLowerCase() === key.replace(/-/g, ' '));
    if (directKey) return directKey;

    const fuzzyMatch = Object.keys(METHOD_CONFIG).find(item => {
        const label = METHOD_CONFIG[item].label.toLowerCase();
        return label.includes(key.replace(/-/g, ' ')) || key.includes(label.replace(/\s+/g, '-')) || label.includes(key.replace(/-/g, ' '));
    });

    return fuzzyMatch || Object.keys(METHOD_CONFIG)[0];
}

function getCurrentUser() {
    try {
        return JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}');
    } catch (error) {
        console.error('Could not read the signed-in player profile:', error);
        return {};
    }
}

function getDialUri(settings, providerKey, amount) {
    const customProvider = getManualProvider(settings, providerKey);
    const phoneKey = providerKey === 'telebirr'
        ? 'telebirr_phone'
        : providerKey === 'ebirr'
            ? 'ebirr_phone'
            : providerKey === 'cbe'
                ? 'cbe_phone'
                : '';
    const ussdKey = providerKey === 'telebirr'
        ? 'telebirr_ussd'
        : providerKey === 'ebirr'
            ? 'ebirr_ussd'
            : providerKey === 'cbe'
                ? 'cbe_ussd'
                : '';
    const phone = customProvider ? customProvider.phone || '' : getSetting(settings, phoneKey);
    const phoneDigits = phone.replace(/\D/g, '');
    const prefix = customProvider ? customProvider.ussd || '' : getSetting(settings, ussdKey);

    if (prefix && phoneDigits) {
        let code = prefix;
        const hasPhoneToken = /\{phone\}/i.test(code);
        const hasAmountToken = /\{amount\}/i.test(code);
        code = code.replace(/\{phone\}/ig, phoneDigits).replace(/\{amount\}/ig, String(amount));
        if (!hasPhoneToken) {
            code = `${code.replace(/[#\s]+$/g, '').replace(/\*+$/g, '')}*${phoneDigits}`;
        }
        if (!hasAmountToken) {
            code = `${code.replace(/[#\s]+$/g, '').replace(/\*+$/g, '')}*${amount}#`;
        }
        const safeCode = code.replace(/[^0-9*#+]/g, '');
        if (safeCode) return `tel:${safeCode.replace(/#/g, '%23')}`;
    }

    return phoneDigits ? `tel:${phoneDigits}` : '';
}

function renderProviderLogo(config) {
    providerLogo.replaceChildren();
    if (config.logo) {
        const image = document.createElement('img');
        image.src = config.logo;
        image.alt = '';
        image.onerror = () => {
            providerLogo.textContent = config.logoText || config.label.slice(0, 3).toUpperCase();
        };
        providerLogo.appendChild(image);
    } else {
        providerLogo.textContent = config.logoText || config.label.slice(0, 3).toUpperCase();
    }
    providerLogoName.textContent = config.label;
}

function buildDetails(settings, providerKey, flow) {
    const config = getMethodConfig(settings, providerKey);
    const customProvider = getManualProvider(settings, providerKey);
    if (customProvider) {
        const details = customProvider.type === 'wallet'
            ? [
                ['Phone number', customProvider.phone],
                ['Account holder', customProvider.accountHolder],
                ['USSD code', customProvider.ussd],
                ['Minimum amount', customProvider.minimum && `${customProvider.minimum} ETB`]
            ]
            : [
                ['Account number', customProvider.accountNumber],
                ['Account holder', customProvider.accountHolder],
                ['Minimum amount', customProvider.minimum && `${customProvider.minimum} ETB`]
            ];
        return { config, details: details.filter(([, value]) => value) };
    }
    const flowConfig = config.flow[flow] || config.flow.deposit || config.flow.withdraw || { keys: [] };
    const details = [];
    const seen = new Set();

    for (const key of flowConfig.keys || []) {
        if (key.endsWith('_min')) continue;
        const value = getSetting(settings, key);
        if (!value) continue;
        let label = key;
        if (key.includes('phone')) label = 'Phone number';
        else if (key.includes('holder')) label = 'Account holder';
        else if (key.includes('number')) label = 'Account number';
        else if (key.includes('ussd')) label = 'USSD code';
        else if (key.includes('bank_name')) label = 'Bank';
        else if (key.includes('min')) label = 'Minimum amount';
        else if (key.includes('name')) label = 'Bank';
        if (!seen.has(label)) {
            details.push([label, key.includes('min') ? `${value} ETB` : value]);
            seen.add(label);
        }
    }

    if (!details.length) {
        details.push(['Provider', config.label]);
    }

    return { config, details };
}

function renderProviderPage(settings, providerKey, flow) {
    const providerKeyName = providerKey || Object.keys(METHOD_CONFIG)[0];
    const config = getMethodConfig(settings, providerKeyName);
    const customProvider = getManualProvider(settings, providerKeyName);
    if (providerKeyName.startsWith('custom-') && !customProvider) {
        throw new Error('This manual payment provider is no longer available.');
    }
    const displayConfig = { ...config };
    activeProviderKey = providerKeyName;
    paymentSettings = settings;
    const renderSettings = Object.assign({}, settings);
    if (['bank-transfer', 'cbe-bank'].includes(providerKeyName) &&
        flow === 'deposit' && configuredBankAccounts.length) {
        const account = configuredBankAccounts[Math.min(selectedBankAccountIndex, configuredBankAccounts.length - 1)];
        renderSettings.bank_name = account.bank_name;
        renderSettings.bank_number = account.account_number;
        renderSettings.bank_holder = account.holder_name;
    }
    if (config.logoSetting) {
        displayConfig.logo = settings[config.logoSetting] || config.logo;
    } else if (['bank-transfer', 'cbe-bank'].includes(providerKeyName)) {
        const bankName = String(renderSettings.bank_name || '').toLowerCase().replace(/[^a-z]/g, '');
        const bankProvider = window.EthiopianPaymentProviders &&
            window.EthiopianPaymentProviders.find(renderSettings.bank_name);
        const providerLogo = bankProvider
            ? window.EthiopianPaymentProviders.getLogo(bankProvider, settings)
            : '';
        const logoKey = bankName.includes('awash')
            ? 'logo_awash_bank'
            : bankName.includes('dashen')
                ? 'logo_dashen_bank'
                : bankName.includes('abyssinia')
                    ? 'logo_abyssinia_bank'
                    : bankName.includes('cbe') || bankName.includes('commercialbankofethiopia')
                        ? 'logo_cbe_bank'
                        : '';
        displayConfig.logo = providerLogo ||
            (logoKey ? settings[logoKey] || (logoKey === 'logo_cbe_bank' ? '/media/cbebirr.png' : '') : '');
    }
    const { details } = buildDetails(renderSettings, providerKeyName, flow);
    renderBankAccountPicker(flow);
    updateManualBankInstructions(flow, renderSettings, providerKeyName);
    const phoneEntry = details.find(([label]) => label.toLowerCase().includes('phone'));

    providerTitle.textContent = config.label;
    providerSummary.textContent = (config.flow && (config.flow[flow] || config.flow.deposit || config.flow.withdraw || {}).summary) || 'Complete your payment using the details below.';
    providerNameEl.textContent = config.label;
    renderProviderLogo(displayConfig);
    providerMethodEl.textContent = flow === 'withdraw' ? 'Withdrawal' : 'Deposit';
    providerPhoneEl.textContent = phoneEntry ? phoneEntry[1] : '—';
    if (phoneEntry && phoneEntry[1] !== '—') {
        providerPhoneEl.href = `tel:${String(phoneEntry[1]).replace(/[^\d+]/g, '')}`;
    } else {
        providerPhoneEl.removeAttribute('href');
    }

    providerCard.replaceChildren();
    details.forEach(([label, value]) => {
        if (!value || !String(value).trim()) return;
        const targetHref = label.toLowerCase().includes('phone')
            ? `tel:${String(value).replace(/[^\d+]/g, '')}`
            : null;
        providerCard.appendChild(row(label, value, targetHref));
    });
    updateDialFormat();

    providerPhoneEl.hidden = !phoneEntry;
    document.getElementById('senderPhoneReminder').hidden = flow === 'withdraw';
    const user = getCurrentUser();
    const userPhone = user.phone || user.phoneNumber || user.mobile || '';
    websiteAccountPhone.textContent = userPhone
        ? `Your website account phone: ${userPhone}`
        : 'Check the phone number saved in your website profile.';

    const steps = [
        `Use the ${config.label} account details shown above.`,
        `Send the exact amount for this ${flow} request.`,
        flow === 'withdraw'
            ? 'Choose your bank or wallet and enter the holder name and account number below.'
            : 'Tap Pay or the provider logo to open the payment dialer. After 6 seconds, submit your request details.'
    ];
    providerSteps.replaceChildren(...steps.map(step => {
        const item = document.createElement('li');
        item.textContent = step;
        return item;
    }));

    const minimumKey = providerKeyName === 'telebirr'
        ? 'telebirr_min'
        : providerKeyName === 'ebirr'
            ? 'ebirr_min'
            : providerKeyName === 'cbe'
                ? 'cbe_min'
                : 'bank_min';
    const configuredMinimum = Number(String(
        customProvider ? customProvider.minimum : getSetting(settings, minimumKey) || '10'
    ).replace(/[^\d.]/g, '')) || 10;
    const globalMinimum = Number(settings[`wallet_${flow === 'withdraw' ? 'withdraw' : 'deposit'}_min_amount`]) || 10;
    const globalMaximum = Number(settings[`wallet_${flow === 'withdraw' ? 'withdraw' : 'deposit'}_max_amount`]) || 1000000;
    const minValue = flow === 'withdraw' ? globalMinimum : Math.max(configuredMinimum, globalMinimum);
    amountInput.min = String(minValue);
    amountInput.max = String(globalMaximum);
    amountInput.value = '';
    amountInput.placeholder = `Minimum ${minValue} ETB`;
    amountInput.required = true;

    const isWithdraw = flow === 'withdraw';
    providerLogoButton.hidden = isWithdraw;
    providerLogoHint.hidden = isWithdraw;
    referenceInput.value = '';
    receiptTextInput.value = '';
    receiptInput.value = '';
    payoutProvider.value = '';
    accountHolderInput.value = '';
    accountInput.value = '';
    setActiveFlow(flow);
    updateDialFormat();
    updatePayControls();

    if (isWithdraw) {
        payStatus.textContent = '';
    } else {
        payStatus.textContent = 'Enter an amount to continue.';
    }

    submitButton.textContent = `Submit ${config.label} deposit request`;
    withdrawalSubmitButton.textContent = 'Submit withdrawal request';
    backLink.href = '/index.html';
    translateManualPage();
}

function updateDialFormat() {
    const customProvider = getManualProvider(paymentSettings, activeProviderKey);
    const ussdKey = activeProviderKey === 'telebirr'
        ? 'telebirr_ussd'
        : activeProviderKey === 'ebirr'
            ? 'ebirr_ussd'
            : activeProviderKey === 'cbe'
                ? 'cbe_ussd'
                : '';
    const prefix = customProvider ? customProvider.ussd || '' : getSetting(paymentSettings, ussdKey);
    if (activeFlow !== 'deposit' || !prefix) {
        dialFormatDisplay.hidden = true;
        return;
    }
    const amount = Number(amountInput.value);
    const dialUri = getDialUri(paymentSettings, activeProviderKey, Number.isFinite(amount) ? amount : 0);
    const dialCode = dialUri.replace(/^tel:/i, '').replace(/%23/ig, '#');
    dialFormatCode.textContent = dialCode;
    dialFormatDisplay.hidden = !dialCode;
}

function getWebsiteName() {
    const titleParts = document.title.split(/\s+[|–—]\s+/);
    return titleParts.length > 1 ? titleParts[titleParts.length - 1].trim() : 'Gobez Games';
}

function getRequestConfirmation(requestId, verification) {
    const request = requestId ? `Request #${requestId}` : 'Your request';
    const websiteName = getWebsiteName();
    if (verification && verification.status === 'approved') {
        return `${request} was approved and the wallet was credited. Thank you for using ${websiteName}. Best regards, ${websiteName} Team.`;
    }
    if (verification && verification.status && verification.status !== 'pending') {
        return `${request} was submitted. Current status: ${verification.status}. Thank you for using ${websiteName}. Best regards, ${websiteName} Team.`;
    }
    return `${request} was submitted successfully. Please wait while it is under review. Thank you for using ${websiteName}. Best regards, ${websiteName} Team.`;
}

const manualTranslations = {
    'Back to Home': 'ወደ መነሻ ተመለስ',
    'Manual Pay AI assistant': 'የManual Pay AI አጋዥ',
    'Manual Pay assistant': 'የManual Pay አጋዥ',
    'Manual Pay guided assistant': 'የManual Pay የሚመራ አጋዥ',
    'Step-by-step guide': 'ደረጃ በደረጃ መመሪያ',
    'Next step': 'ቀጣይ ደረጃ',
    'Start again': 'እንደገና ጀምር',
    'Close assistant': 'አጋዡን ዝጋ',
    'Telebirr': 'ቴሌብር',
    'CBE BIRR': 'CBE ብር',
    'CBE Birr': 'CBE ብር',
    'CBE Bank': 'CBE ባንክ',
    'KAAFIEBIRR': 'ካፊ ኢ-ብር',
    'MANUAL PAYMENT': 'በእጅ ክፍያ',
    'PAYMENT INSTRUCTIONS': 'የክፍያ መመሪያዎች',
    'Complete your payment with the exact method selected for this request.': 'ለዚህ ጥያቄ በተመረጠው ዘዴ ትክክለኛውን ክፍያ ይፈጽሙ።',
    'Pay the exact amount using the displayed Telebirr details.': 'በታዩት የቴሌብር ዝርዝሮች ትክክለኛውን መጠን ይክፈሉ።',
    'Request a Telebirr withdrawal using the account and amount details shown below.': 'ከታች የታዩትን የመለያ እና የመጠን ዝርዝሮች በመጠቀም የቴሌብር ወጪ ጥያቄ ያቅርቡ።',
    'Pay the exact amount using the displayed KAAFIEBIRR details.': 'በታዩት የኢ-ብር ዝርዝሮች ትክክለኛውን መጠን ይክፈሉ።',
    'Submit your KAAFIEBIRR withdrawal details and the amount you want to withdraw.': 'የኢ-ብር ወጪ ዝርዝሮችን እና ማውጣት የሚፈልጉትን መጠን ያስገቡ።',
    'Pay the exact amount using the displayed CBE BIRR details.': 'በታዩት የCBE ብር ዝርዝሮች ትክክለኛውን መጠን ይክፈሉ።',
    'Enter the CBE BIRR withdrawal account details and request amount.': 'የCBE ብር ወጪ መለያ ዝርዝሮችን እና የሚጠየቀውን መጠን ያስገቡ።',
    'Transfer the exact amount to the displayed bank account details.': 'ትክክለኛውን መጠን ወደ ታየው የባንክ መለያ ያስተላልፉ።',
    'Submit your bank withdrawal details and the amount you want to withdraw.': 'የባንክ ወጪ ዝርዝሮችን እና ማውጣት የሚፈልጉትን መጠን ያስገቡ።',
    'Complete your payment using the details below.': 'ከታች ያሉትን ዝርዝሮች በመጠቀም ክፍያዎን ይፈጽሙ።',
    'In the Transaction ID/reference field, enter the genuine full transaction/reference ID or original receipt link when available. Paste the complete original confirmation SMS into Mobile receipt text when shown. Never invent, alter, or copy another person’s payment details.': 'በTransaction ID/reference መስኩ ካለ እውነተኛውን ሙሉ የግብይት/ማጣቀሻ መለያ ወይም የመጀመሪያውን የደረሰኝ ሊንክ ያስገቡ። Mobile receipt text ከታየ ሙሉውን የመጀመሪያ የማረጋገጫ SMS ይለጥፉ። የሌላ ሰውን የክፍያ ዝርዝር አይፍጠሩ፣ አይቀይሩ ወይም አይጠቀሙ።',
    'CBE bank transfer: Enter the FT... reference number, or provide the full SMS or original receipt link. Older FT references may also depend on a matching receiver account.': 'የCBE ባንክ ማስተላለፍ፦ የFT... ማጣቀሻ ቁጥሩን ወይም ሙሉ SMS/የመጀመሪያውን የደረሰኝ ሊንክ ያቅርቡ። የቆዩ FT ማጣቀሻዎች የተቀባዩ መለያ መዛመድንም ሊፈልጉ ይችላሉ።',
    'Telebirr: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.': 'Telebirr: የግብይት/ማጣቀሻ መለያውን ያስገቡ፤ ከተጠየቀም ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።',
    'CBE Birr: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.': 'CBE Birr: የግብይት/ማጣቀሻ መለያውን ያስገቡ፤ ከተጠየቀም ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።',
    'KAAFIEBIRR: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.': 'KAAFIEBIRR: የግብይት/ማጣቀሻ መለያውን ያስገቡ፤ ከተጠየቀም ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።',
    'If matching is pending or no match is found yet, your deposit stays pending for review; it is not automatically rejected. Submit only genuine payment details.': 'ክፍያው እየተዛመደ ከሆነ ወይም ግጥሚያ ገና ካልተገኘ፣ የገቢ ጥያቄዎ ለግምገማ በመጠባበቅ ላይ ይቆያል፤ በራስ-ሰር ውድቅ አይደረግም። እውነተኛ የክፍያ ዝርዝር ብቻ ያቅርቡ።',
    'Enter your destination bank/wallet, account holder name, and account number, then wait for the request to be reviewed. Never share your PIN, password, or one-time code.': 'የመድረሻ ባንክ/ኪስ ቦርሳ፣ የመለያ ባለቤት ስም እና የመለያ ቁጥር ያስገቡ፣ ከዚያ ጥያቄው እስኪገመገም ይጠብቁ። PIN፣ የይለፍ ቃል ወይም የአንድ ጊዜ ኮድዎን አያጋሩ።',
    'Deposit': 'ገቢ ማድረግ',
    'Withdraw': 'ወጪ ማድረግ',
    'Payment session time remaining': 'የክፍያ ጊዜ ቀሪ',
    'Deposit session ends in': 'የገቢ ክፍያ ጊዜ የሚያበቃው በ',
    'Withdrawal session ends in': 'የወጪ ክፍያ ጊዜ የሚያበቃው በ',
    'Provider details': 'የአቅራቢ ዝርዝሮች',
    'Selected method': 'የተመረጠው ዘዴ',
    'Enter an amount to enable payment': 'ክፍያውን ለማንቃት መጠን ያስገቡ',
    'PAYMENT': 'ክፍያ',
    'Withdrawal': 'ወጪ ማድረግ',
    'Submit a deposit request': 'የገቢ ጥያቄ ያስገቡ',
    'Submit a withdrawal request': 'የወጪ ጥያቄ ያስገቡ',
    'Amount (ETB)': 'መጠን (ETB)',
    'Pay now': 'አሁን ይክፈሉ',
    'Submit deposit request': 'የገቢ ጥያቄ ያስገቡ',
    'Submit withdrawal request': 'የወጪ ጥያቄ ያስገቡ',
    'Bank or wallet': 'ባንክ ወይም የኪስ ቦርሳ',
    'Select a bank or wallet': 'ባንክ ወይም የኪስ ቦርሳ ይምረጡ',
    'Phone number': 'ስልክ ቁጥር',
    'Account holder': 'የመለያ ባለቤት',
    'Account number': 'የመለያ ቁጥር',
    'USSD code': 'የUSSD ኮድ',
    'Bank': 'ባንክ',
    'Minimum amount': 'ዝቅተኛ መጠን',
    'Account holder name': 'የመለያ ባለቤት ስም',
    'Bank account or wallet number': 'የባንክ ወይም የኪስ ቦርሳ ቁጥር',
    'Saved payout account (optional)': 'የተቀመጠ የክፍያ መለያ (አማራጭ)',
    'Enter account details below': 'የመለያ ዝርዝሮችን ከታች ያስገቡ',
    'Choose a deposit bank account': 'የገቢ ባንክ መለያ ይምረጡ',
    'Select the right payment method and amount.': 'ትክክለኛውን የክፍያ ዘዴ እና መጠን ይምረጡ።',
    'Send the exact amount to the displayed account details.': 'ትክክለኛውን መጠን ወደ ታዩት የመለያ ዝርዝሮች ይላኩ።',
    'After paying, submit the optional transaction reference, mobile receipt text, and receipt photo.': 'ከከፈሉ በኋላ አማራጭ የግብይት ማጣቀሻ፣ የሞባይል ደረሰኝ ጽሑፍ እና የደረሰኝ ፎቶ ያስገቡ።',
    'Tap Pay or the provider logo to open the payment dialer. After 6 seconds, submit your request details.': 'የክፍያ መደወያውን ለመክፈት ክፈል ወይም የአቅራቢውን አርማ ይጫኑ። ከ6 ሰከንድ በኋላ የጥያቄዎን ዝርዝሮች ያስገቡ።',
    'Choose your bank or wallet and enter the holder name and account number below.': 'ባንክ ወይም የኪስ ቦርሳ ይምረጡ እና የባለቤቱን ስም እና የመለያ ቁጥር ከታች ያስገቡ።',
    'Your wallet is credited after review of the transaction reference and mobile receipt text. A receipt photo is optional.': 'የግብይት ማጣቀሻው እና የሞባይል ደረሰኝ ጽሑፉ ከተገመገመ በኋላ ወረትዎ ይጨምራል። የደረሰኝ ፎቶ አማራጭ ነው።',
    'Confirm the amount, pay with the selected provider, then submit your request.': 'መጠኑን ያረጋግጡ፣ በተመረጠው አቅራቢ ይክፈሉ፣ ከዚያ ጥያቄዎን ያስገቡ።',
    'Payment sent? Complete your deposit request': 'ክፍያ ልከዋል? የገቢ ጥያቄዎን ያጠናቅቁ',
    'Reference or confirmation SMS helps TextBee match the payment automatically. A screenshot is optional; unmatched requests stay pending for Root review.': 'ማጣቀሻ ወይም የማረጋገጫ SMS TextBee ክፍያውን በራስ-ሰር እንዲያዛምድ ይረዳል። የስክሪንሾት ፎቶ አማራጭ ነው፤ ያልተዛመዱ ጥያቄዎች ለRoot ግምገማ ይጠብቃሉ።',
    'Transaction ID or reference': 'የግብይት መለያ ወይም ማጣቀሻ',
    'Mobile receipt text': 'የሞባይል ደረሰኝ ጽሑፍ',
    'Receipt screenshot': 'የደረሰኝ ስክሪንሾት',
    'Enter an amount to continue.': 'ለመቀጠል መጠን ያስገቡ።',
    'Enter amount': 'መጠን ያስገቡ',
    'Enter the payment transaction ID': 'የክፍያ ግብይት መለያ ያስገቡ',
    'Paste the payment confirmation SMS': 'የክፍያ ማረጋገጫ SMS ይለጥፉ',
    'Enter account holder name': 'የመለያ ባለቤት ስም ያስገቡ',
    'Enter account or wallet number': 'የመለያ ወይም የኪስ ቦርሳ ቁጥር ያስገቡ',
    'USSD dial format:': 'የUSSD መደወያ ቅርጸት፦',
    'Your website account phone:': 'የድረ-ገጽ መለያ ስልክዎ፦',
    'Check the phone number saved in your website profile.': 'በድረ-ገጽ መገለጫዎ የተቀመጠውን ስልክ ቁጥር ያረጋግጡ።',
    'Follow the steps above and wait patiently while your request is reviewed. Thank you for using Manual Payment. Best regards.': 'ከላይ ያሉትን ደረጃዎች ይከተሉ እና ጥያቄዎ እስኪገመገም በትዕግስት ይጠብቁ። በእጅ ክፍያን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር።',
    'Never share your password, PIN, or one-time code.': 'የይለፍ ቃልዎን፣ PIN ወይም የአንድ ጊዜ ኮድዎን ፈጽሞ አያጋሩ።'
};
const manualOriginalText = new WeakMap();
function translateManualText(value) {
    if (manualTranslations[value]) return manualTranslations[value];
    let match = value.match(/^Selected bank\/wallet: (.+)\. Payment account: (.+)\.$/);
    if (match) {
        return `የተመረጠው ባንክ/ኪስ ቦርሳ፦ ${translateManualText(match[1])}። የክፍያ መለያ፦ ${match[2]}።`;
    }
    match = value.match(/^Pay exactly the Amount \(ETB\) shown above to the displayed payment account\. Keep it within deposit limits: ([\d,.]+) to ([\d,.]+) ETB\.$/);
    if (match) {
        return `ከላይ የታየውን መጠን (ETB) በትክክል ወደ ታየው የክፍያ መለያ ይክፈሉ። በገቢ ገደቦች ውስጥ ይቆዩ፦ ${match[1]} እስከ ${match[2]} ETB።`;
    }
    match = value.match(/^Bank transfer \((.+)\): Enter the transaction\/FT reference and make sure the transferred amount matches exactly\.$/);
    if (match) {
        return `የባንክ ማስተላለፍ (${translateManualText(match[1])})፦ የግብይት/FT ማጣቀሻውን ያስገቡ እና የተላከው መጠን በትክክል መዛመዱን ያረጋግጡ።`;
    }
    match = value.match(/^(.+): Enter the transaction\/reference ID and provide the full SMS or receipt details if requested\.$/);
    if (match) {
        return `${translateManualText(match[1])}፦ የግብይት/ማጣቀሻ መለያውን ያስገቡ፤ ከተጠየቀም ሙሉ SMS ወይም የደረሰኝ ዝርዝር ያቅርቡ።`;
    }
    match = value.match(/^Selected payout provider: (.+)\.$/);
    if (match) return `የተመረጠው የክፍያ አቅራቢ፦ ${translateManualText(match[1])}።`;
    match = value.match(/^Enter the withdrawal amount within the displayed limits: ([\d,.]+) to ([\d,.]+) ETB\.$/);
    if (match) return `በታዩት ገደቦች ውስጥ የወጪ መጠኑን ያስገቡ፦ ${match[1]} እስከ ${match[2]} ETB።`;
    match = value.match(/^Request #(\d+) was submitted successfully\. Please wait while it is under review\. Thank you for using (.+)\. Best regards, (.+) Team\.$/);
    if (match) return `ጥያቄ #${match[1]} በተሳካ ሁኔታ ቀርቧል። እባክዎ በግምገማ ላይ እያለ ይጠብቁ። ${match[2]}ን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር፣ የ${match[3]} ቡድን።`;
    match = value.match(/^Request #(\d+) was approved and the wallet was credited\. Thank you for using (.+)\. Best regards, (.+) Team\.$/);
    if (match) return `ጥያቄ #${match[1]} ተቀብሎ ወረትዎ ተጨምሯል። ${match[2]}ን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር፣ የ${match[3]} ቡድን።`;
    match = value.match(/^Request #(\d+) was submitted\. Current status: (.+)\. Thank you for using (.+)\. Best regards, (.+) Team\.$/);
    if (match) return `ጥያቄ #${match[1]} ቀርቧል። አሁን ያለው ሁኔታ፦ ${match[2]}። ${match[3]}ን ስለተጠቀሙ እናመሰግናለን። ከሰላምታ ጋር፣ የ${match[4]} ቡድን።`;
    if (/^Minimum \d+(?:\.\d+)? ETB$/.test(value)) {
        return value.replace('Minimum ', 'ዝቅተኛ ').replace(' ETB', ' ETB');
    }
    if (value.startsWith('Your website account phone: ')) {
        return `የድረ-ገጽ መለያ ስልክዎ፦ ${value.slice('Your website account phone: '.length)}`;
    }
    if (/^Pay [\d,.]+ ETB$/.test(value)) {
        return value.replace(/^Pay /, 'ክፈል ').replace(' ETB', ' ETB');
    }
    if (/^Payment started · [\d,.]+ ETB$/.test(value)) {
        return value.replace('Payment started', 'ክፍያ ተጀምሯል');
    }
    if (/^Use the .+ account details shown above\.$/.test(value)) {
        return value.replace(/^Use the /, 'ከላይ የታዩትን ').replace(/ account details shown above\.$/, ' የመለያ ዝርዝሮች ይጠቀሙ።');
    }
    if (/^Send the exact amount for this (deposit|withdraw) request\.$/.test(value)) {
        return value.replace('Send the exact amount for this ', 'ለዚህ ትክክለኛውን መጠን ይላኩ፦ ')
            .replace('deposit request.', 'የገቢ ጥያቄ።')
            .replace('withdraw request.', 'የወጪ ጥያቄ።');
    }
    if (/^Tap the provider logo or Pay button to continue with .+\.$/.test(value)) {
        return value.replace(/^Tap the provider logo or Pay button to continue with /, 'ለመቀጠል የአቅራቢውን አርማ ወይም ክፈልን ይጫኑ፦ ');
    }
    if (/^Submit .+ deposit request$/.test(value)) {
        return value.replace(/^Submit /, '').replace(' deposit request', ' የገቢ ጥያቄ ያስገቡ');
    }
    if (/^Tap the provider logo or Pay button/.test(value)) return 'ክፍያውን ለመጀመር የአቅራቢውን አርማ ወይም ክፈልን ይጫኑ።';
    return value;
}

function getManualAssistantProviderName() {
    const customProvider = getManualProvider(paymentSettings, activeProviderKey);
    if (customProvider) return customProvider.name;
    if (['bank-transfer', 'cbe-bank'].includes(activeProviderKey) &&
        activeFlow === 'deposit' && configuredBankAccounts.length) {
        return configuredBankAccounts[
            Math.min(selectedBankAccountIndex, configuredBankAccounts.length - 1)
        ].bank_name;
    }
    return getMethodConfig(paymentSettings, activeProviderKey).label || activeProviderKey;
}

function getManualAssistantPaymentAccount() {
    if (['bank-transfer', 'cbe-bank'].includes(activeProviderKey) &&
        activeFlow === 'deposit' && configuredBankAccounts.length) {
        const account = configuredBankAccounts[
            Math.min(selectedBankAccountIndex, configuredBankAccounts.length - 1)
        ];
        return `${account.holder_name} · ${account.account_number}`;
    }
    const details = buildDetails(paymentSettings, activeProviderKey, activeFlow).details;
    const account = details.find(([label]) =>
        /account number|phone number/i.test(label)
    );
    const holder = details.find(([label]) => /account holder/i.test(label));
    if (!account) return 'see the payment details shown above';
    return [holder && holder[1], account[1]].filter(Boolean).join(' · ');
}

function getManualAssistantProviderGuidance() {
    const customProvider = getManualProvider(paymentSettings, activeProviderKey);
    const providerName = getManualAssistantProviderName();
    const bankAccount = activeProviderKey === 'bank-transfer' &&
        configuredBankAccounts.length
        ? configuredBankAccounts[
            Math.min(selectedBankAccountIndex, configuredBankAccounts.length - 1)
        ].bank_name
        : '';
    const normalizedName = String(bankAccount || providerName).toLowerCase();
    const isCustomBank = activeProviderKey.startsWith('custom-') &&
        customProvider && customProvider.type !== 'wallet';
    const isCbeBank = activeProviderKey === 'cbe-bank' ||
        (['bank-transfer'].includes(activeProviderKey) || isCustomBank) &&
            /cbe|commercial bank of ethiopia/.test(normalizedName) &&
            !/cbe birr/.test(normalizedName);

    if (activeFlow !== 'deposit') {
        return 'Enter your destination bank/wallet, account holder name, and account number, then wait for the request to be reviewed. Never share your PIN, password, or one-time code.';
    }
    if (isCbeBank) {
        return 'CBE bank transfer: Enter the FT... reference number, or provide the full SMS or original receipt link. Older FT references may also depend on a matching receiver account.';
    }
    if (activeProviderKey === 'telebirr') {
        return 'Telebirr: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.';
    }
    if (activeProviderKey === 'cbe' ||
        /cbe birr/i.test(normalizedName)) {
        return 'CBE Birr: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.';
    }
    if (activeProviderKey === 'ebirr' ||
        /kaafiebirr|e-birr/i.test(normalizedName)) {
        return 'KAAFIEBIRR: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.';
    }
    if (customProvider && customProvider.type === 'wallet') {
        return `${providerName}: Enter the transaction/reference ID and provide the full SMS or receipt details if requested.`;
    }
    return `Bank transfer (${providerName}): Enter the transaction/FT reference and make sure the transferred amount matches exactly.`;
}

function getManualAssistantSteps() {
    const providerName = getManualAssistantProviderName();
    const minimum = Number(amountInput.min) || 10;
    const maximum = Number(amountInput.max) || 1000000;
    if (activeFlow === 'withdraw') {
        return [
            `Selected payout provider: ${providerName}.`,
            `Enter the withdrawal amount within the displayed limits: ${minimum.toLocaleString()} to ${maximum.toLocaleString()} ETB.`,
            getManualAssistantProviderGuidance()
        ];
    }
    return [
        `Selected bank/wallet: ${providerName}. Payment account: ${getManualAssistantPaymentAccount()}.`,
        `Pay exactly the Amount (ETB) shown above to the displayed payment account. Keep it within deposit limits: ${minimum.toLocaleString()} to ${maximum.toLocaleString()} ETB.`,
        'In the Transaction ID/reference field, enter the genuine full transaction/reference ID or original receipt link when available. Paste the complete original confirmation SMS into Mobile receipt text when shown. Never invent, alter, or copy another person’s payment details.',
        getManualAssistantProviderGuidance(),
        'If matching is pending or no match is found yet, your deposit stays pending for review; it is not automatically rejected. Submit only genuine payment details.'
    ];
}

function updateManualAssistant() {
    const steps = getManualAssistantSteps();
    manualAssistantStep = Math.min(manualAssistantStep, steps.length - 1);
    document.getElementById('manualAssistantContent').textContent =
        manualLanguage === 'am'
            ? translateManualText(steps[manualAssistantStep])
            : steps[manualAssistantStep];
    document.getElementById('manualAssistantNext').textContent =
        manualAssistantStep === steps.length - 1
            ? (manualLanguage === 'am' ? translateManualText('Start again') : 'Start again')
            : (manualLanguage === 'am' ? translateManualText('Next step') : 'Next step');
}

function translateManualPage() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
        if (!manualOriginalText.has(node)) manualOriginalText.set(node, node.nodeValue);
        const original = manualOriginalText.get(node).trim();
        const translated = translateManualText(original);
        if (manualLanguage === 'am' && translated) node.nodeValue = node.nodeValue.replace(original, translated);
        else if (manualLanguage === 'en') node.nodeValue = manualOriginalText.get(node);
    }
    document.querySelectorAll('[placeholder],[aria-label],optgroup[label]').forEach(item => {
        ['placeholder', 'aria-label', 'label'].forEach(attribute => {
            const value = item.getAttribute(attribute);
            if (!value) return;
            const key = `data-original-${attribute}`;
            if (!item.hasAttribute(key)) item.setAttribute(key, value);
            const original = item.getAttribute(key);
            if (manualLanguage === 'am' && translateManualText(original) !== original) item.setAttribute(attribute, translateManualText(original));
            else if (manualLanguage === 'en') item.setAttribute(attribute, original);
        });
    });
    const toggle = document.getElementById('manualPayLanguageToggle');
    const toggleLabel = manualLanguage === 'am' ? 'English' : 'አማርኛ';
    if (toggle.textContent !== toggleLabel) toggle.textContent = toggleLabel;
    document.documentElement.lang = manualLanguage;
    toggle.lang = manualLanguage === 'am' ? 'en' : 'am';
}

document.getElementById('manualPayLanguageToggle').addEventListener('click', () => {
    manualLanguage = manualLanguage === 'am' ? 'en' : 'am';
    localStorage.setItem('selectedLanguage', manualLanguage);
    localStorage.setItem('siteLanguage', manualLanguage);
    translateManualPage();
    updateManualAssistant();
});
new MutationObserver(translateManualPage).observe(document.body, { childList: true, subtree: true });

const manualAssistantPanel = document.getElementById('manualAssistantPanel');
const manualAssistantToggle = document.getElementById('manualAssistantToggle');
manualAssistantToggle.addEventListener('click', () => {
    manualAssistantPanel.hidden = !manualAssistantPanel.hidden;
    manualAssistantToggle.setAttribute('aria-expanded', String(!manualAssistantPanel.hidden));
    updateManualAssistant();
});
document.getElementById('manualAssistantClose').addEventListener('click', () => {
    manualAssistantPanel.hidden = true;
    manualAssistantToggle.setAttribute('aria-expanded', 'false');
});
document.getElementById('manualAssistantNext').addEventListener('click', () => {
    const steps = getManualAssistantSteps();
    manualAssistantStep = (manualAssistantStep + 1) % steps.length;
    updateManualAssistant();
});

bankAccountPicker.addEventListener('change', () => {
    selectedBankAccountIndex = Number(bankAccountPicker.value) || 0;
    renderProviderPage(paymentSettings, activeProviderKey, activeFlow);
});

savedPayoutAccount.addEventListener('change', () => {
    const account = savedPayoutAccounts[Number(savedPayoutAccount.value)];
    if (!account) return;
    let option = Array.from(payoutProvider.options).find(item =>
        item.value.toLowerCase() === account.provider_name.toLowerCase());
    if (!option) {
        option = new Option(account.provider_name, account.provider_name);
        payoutProvider.add(option);
    }
    payoutProvider.value = option.value;
    accountHolderInput.value = account.holder_name;
    accountInput.value = account.account_number;
    updateManualBankInstructions(activeFlow);
});
payoutProvider.addEventListener('change', () => updateManualBankInstructions(activeFlow));
referenceInput.addEventListener('paste', event => {
    if (activeFlow !== 'deposit') return;
    const smsText = event.clipboardData && event.clipboardData.getData('text');
    if (!smsText) return;

    const result = parseSmsTextByBank(getManualReceiptParserBank(), smsText);
    const reference = result.fields && result.fields.reference;
    if (!reference || result.lowConfidence) {
        if (result.warning) showManualReceiptParserStatus(result.warning);
        return;
    }

    const replacingWholeValue = referenceInput.value &&
        referenceInput.selectionStart === 0 &&
        referenceInput.selectionEnd === referenceInput.value.length;
    if (referenceInput.value.trim() && !replacingWholeValue) return;

    event.preventDefault();
    applyManualParsedReference(result, 'sms', true);
});
receiptTextInput.addEventListener('paste', event => {
    if (activeFlow !== 'deposit') return;
    const smsText = event.clipboardData && event.clipboardData.getData('text');
    if (!smsText) return;

    const result = parseSmsTextByBank(getManualReceiptParserBank(), smsText);
    if (!result.fields.reference || result.lowConfidence) {
        if (result.warning) showManualReceiptParserStatus(result.warning);
        return;
    }
    applyManualParsedReference(result, 'sms');
});
receiptInput.addEventListener('change', () => {
    if (receiptInput.files && receiptInput.files.length) scanManualDepositReceipt();
});
scanReceiptButton.addEventListener('click', scanManualDepositReceipt);

function launchPayment() {
    if (activeFlow !== 'deposit' || payNowButton.disabled || providerLogoButton.disabled) return;
    const amount = Number(amountInput.value);
    paymentStarted = true;
    amountInput.disabled = true;
    paymentWaitDeadline = Date.now() + 6000;
    updatePayControls();

    const dialUri = getDialUri(paymentSettings, activeProviderKey, amount);
    if (dialUri) {
        window.location.href = dialUri;
        payStatus.textContent = `Payment dialer opened. Complete the ${providerTitle.textContent} payment. Request fields appear in 6 seconds.`;
    } else {
        payStatus.textContent = `Pay ${amount.toLocaleString()} ETB using the account details shown above. Request fields appear in 6 seconds.`;
    }

    if (paymentWaitTimer) window.clearInterval(paymentWaitTimer);
    paymentWaitTimer = window.setInterval(() => {
        const remaining = Math.max(0, Math.ceil((paymentWaitDeadline - Date.now()) / 1000));
        if (remaining > 0) {
            payStatus.textContent = `Complete your payment. Request fields appear in ${remaining} seconds.`;
            return;
        }
        window.clearInterval(paymentWaitTimer);
        paymentWaitTimer = null;
        depositProof.hidden = false;
        payStatus.textContent = 'Payment step complete. Enter any optional details, then submit your deposit request.';
        depositProof.scrollIntoView({ behavior: 'smooth', block: 'center' });
        updatePayControls();
    }, 250);
}

payNowButton.addEventListener('click', launchPayment);
providerLogoButton.addEventListener('click', launchPayment);

flowTabs.forEach(tab => {
    tab.addEventListener('click', () => {
        const flow = tab.dataset.flow;
        setActiveFlow(flow);
        renderProviderPage(paymentSettings, activeProviderKey, flow);
        query.set('flow', flow);
        history.replaceState({}, '', `${window.location.pathname}?${query.toString()}`);
    });
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    formStatus.classList.remove('submission-confirmation');
    formStatus.textContent = 'Submitting request…';
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    if (!token) {
        formStatus.textContent = 'Please sign in again before submitting your request.';
        return;
    }

    const currentUser = getCurrentUser();
    if (!currentUser.id) {
        formStatus.textContent = 'Could not identify your account. Please sign in again.';
        return;
    }

    const amount = Number(amountInput.value);
    const isWithdraw = requestTypeInput.value === 'Withdrawal';
    const minimumAmount = Number(amountInput.min) || 1;
    if (!Number.isFinite(amount) || amount < minimumAmount || amount > Number(amountInput.max || 1000000)) {
        formStatus.textContent = `Enter an amount between ${minimumAmount} and ${Number(amountInput.max || 1000000).toLocaleString()} ETB.`;
        return;
    }
    if (isWithdraw) {
        const balance = Number(currentUser.balance);
        if (Number.isFinite(balance) && amount > balance) {
            formStatus.textContent = 'The withdrawal amount cannot exceed your wallet balance.';
            return;
        }
        if (!payoutProvider.value || !accountHolderInput.value.trim() || !accountInput.value.trim()) {
            formStatus.textContent = 'Choose a bank or wallet and enter its account holder and account number.';
            return;
        }
    } else if (!paymentStarted || depositProof.hidden) {
        formStatus.textContent = 'Enter an amount and use Pay before submitting a deposit request.';
        return;
    }

    const reference = referenceInput.value.trim();
    const receiptText = receiptTextInput.value.trim();
    const receiptFile = receiptInput.files[0];
    if (!isWithdraw && String(paymentSettings.manual_deposit_transaction_visible) !== 'false' &&
        String(paymentSettings.manual_deposit_transaction_required) === 'true' && !reference) {
        formStatus.textContent = 'Enter the transaction ID or payment reference.';
        referenceInput.focus();
        return;
    }
    if (!isWithdraw && String(paymentSettings.manual_deposit_sms_visible) !== 'false' &&
        String(paymentSettings.manual_deposit_sms_required) === 'true' && !receiptText) {
        formStatus.textContent = 'Enter the mobile receipt text or confirmation SMS.';
        receiptTextInput.focus();
        return;
    }
    if (!isWithdraw && String(paymentSettings.manual_deposit_receipt_visible) !== 'false' &&
        String(paymentSettings.manual_deposit_receipt_required) === 'true' && !receiptFile) {
        formStatus.textContent = 'Upload a JPG or PNG receipt screenshot.';
        receiptInput.focus();
        return;
    }
    if (receiptFile && (receiptFile.size > 1.5 * 1024 * 1024 ||
        !['image/jpeg', 'image/png'].includes(receiptFile.type))) {
        formStatus.textContent = 'Choose a JPG or PNG receipt no larger than 1.5 MB.';
        return;
    }

    const submitter = isWithdraw ? withdrawalSubmitButton : submitButton;
    submitter.disabled = true;
    formStatus.textContent = 'Submitting request…';
    try {
        const receiptData = receiptFile
            ? await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('Could not read the selected receipt.'));
                reader.readAsDataURL(receiptFile);
            })
            : null;

        const depositRequest = !isWithdraw;
        const endpoint = isWithdraw
            ? '/api/requests/create'
            : createdDepositRequestId
                ? `/api/textbee-payments/requests/${createdDepositRequestId}/proof`
                : '/api/textbee-payments/requests';
        const payload = isWithdraw
            ? {
                userId: currentUser.id,
                username: currentUser.username || currentUser.name || '',
                type: 'Withdrawal',
                amount,
                description: `${providerTitle.textContent.trim()} withdrawal to ${payoutProvider.value}`,
                message: [
                    `Bank or wallet: ${payoutProvider.value}`,
                    `Account holder: ${accountHolderInput.value.trim()}`,
                    `Account or wallet number: ${accountInput.value.trim()}`
                ].join('\n'),
                reference: '',
                receipt_image: null
            }
            : {
                provider: providerTitle.textContent.trim(),
                amount,
                reference,
                receiptText,
                receiptImage: receiptData
            };
        const response = await fetch(endpoint, {
            method: isWithdraw ? 'POST' : createdDepositRequestId ? 'PATCH' : 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || `Request failed (${response.status})`);
        }
        if (depositRequest) {
            if (result.requestId) createdDepositRequestId = Number(result.requestId);
            checkPaymentButton.hidden = !createdDepositRequestId || depositRequestFinalized;
            verificationStatus.hidden = !createdDepositRequestId;
            submitButton.textContent = 'Update deposit proof';
            if (result.verification) showVerificationStatus(result.verification);
            else if (createdDepositRequestId) {
                verificationStatus.textContent = `Request #${createdDepositRequestId} is pending verification.`;
            }
            formStatus.classList.add('submission-confirmation');
            formStatus.textContent = getRequestConfirmation(createdDepositRequestId || result.requestId, result.verification);
        } else {
            form.replaceChildren();
            const success = document.createElement('p');
            success.className = 'status submission-confirmation';
            success.setAttribute('role', 'status');
            success.setAttribute('aria-live', 'polite');
            success.textContent = getRequestConfirmation(result.requestId, null);
            form.appendChild(success);
            translateManualPage();
        }
    } catch (error) {
        console.error('Could not submit the manual payment request:', error);
        formStatus.textContent = error.message || 'Could not submit the request.';
    } finally {
        submitter.disabled = !isWithdraw && depositRequestFinalized;
    }
});

function showVerificationStatus(verification) {
    if (!verificationStatus || !verification) return;
    verificationStatus.hidden = false;
    depositRequestFinalized = verification.status !== 'pending';
    checkPaymentButton.hidden = depositRequestFinalized;
    submitButton.disabled = depositRequestFinalized;
    if (verification.autoMatched && verification.status === 'approved') {
        if (verification.verifiedReference) referenceInput.value = verification.verifiedReference;
        verificationStatus.textContent = `TextBee verified payment ${verification.verifiedReference || ''}. Deposit request #${verification.requestId} was approved and your wallet credited.`;
        return;
    }
    if (verification.status === 'pending') {
        verificationStatus.textContent = 'No exact TextBee match yet. Your request remains pending for Root review. Add the transaction reference or confirmation SMS and optional receipt above, then select “Update deposit proof”.';
        return;
    }
    verificationStatus.textContent = `Deposit request #${verification.requestId} is ${verification.status}.`;
}

checkPaymentButton.addEventListener('click', async () => {
    if (!createdDepositRequestId) return;
    const token = sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken');
    if (!token) {
        verificationStatus.hidden = false;
        verificationStatus.textContent = 'Please sign in again before checking this payment.';
        return;
    }
    checkPaymentButton.disabled = true;
    verificationStatus.hidden = false;
    verificationStatus.textContent = 'Checking the server and latest TextBee payment messages…';
    try {
        const response = await fetch(`/api/textbee-payments/requests/${createdDepositRequestId}/check`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.verification) {
            throw new Error(result.message || `Payment check failed (${response.status})`);
        }
        showVerificationStatus(result.verification);
    } catch (error) {
        console.error('Could not check the latest TextBee payment:', error);
        verificationStatus.textContent = `${error.message || 'Could not check TextBee.'} Your request remains pending for Root review.`;
    } finally {
        checkPaymentButton.disabled = false;
    }
});

(async function init() {
    const providerKey = getProviderKey(requestedProvider);
    const flow = ['deposit', 'withdraw'].includes(requestedFlow) ? requestedFlow : 'deposit';
    try {
        paymentSettings = await loadSettings();
        configuredBankAccounts = parseConfiguredBankAccounts(paymentSettings);
        startPaymentCountdown(Number(paymentSettings.manual_payment_timer_minutes || 10));
        renderProviderPage(paymentSettings, providerKey, flow);
        try {
            await loadSavedPayoutAccounts();
        } catch (error) {
            console.error('Could not load saved payout accounts:', error);
            formStatus.textContent = 'Saved payout accounts are unavailable. You can enter account details manually.';
        }
        translateManualPage();
    } catch (error) {
        console.error('Could not load manual payment provider settings:', error);
        setActiveFlow(flow);
        formStatus.textContent = 'Could not load payment settings. Please refresh and try again.';
        payNowButton.disabled = true;
        providerLogoButton.disabled = true;
    }
})();
