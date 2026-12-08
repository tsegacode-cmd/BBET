(function (global) {
    'use strict';

    function normalize(value) {
        return String(value || '').trim().toLowerCase();
    }

    function key(option) {
        const provider = normalize(option && option.provider);
        const bankName = provider === 'bank' ? normalize(option.bank_name) : '';
        return `${provider}:${bankName}`;
    }

    function selectionKey(option) {
        return option && option.ownShopId != null
            ? `${key(option)}:own-shop:${option.ownShopId}`
            : key(option);
    }

    function matches(account, option) {
        return !option || key(account) === key(option);
    }

    function uniqueOptions(recipients) {
        const options = new Map();
        const hasOnlineAgent = recipients.some(recipient =>
            recipient.role !== 'own_shop' && recipient.is_online === true
        );
        recipients
            .filter(recipient =>
                (recipient.is_online === true ||
                    (recipient.role === 'own_shop' && !hasOnlineAgent)) &&
                Array.isArray(recipient.paymentAccounts)
            )
            .forEach(recipient => recipient.paymentAccounts.forEach(account => {
                const provider = normalize(account.provider);
                const bankName = provider === 'bank' ? String(account.bank_name || '').trim() : '';
                if (!['telebirr', 'cbe', 'ebirr', 'bank'].includes(provider) ||
                    (provider === 'bank' && !bankName)) {
                    return;
                }
                const ownShopIsolated = !hasOnlineAgent && recipient.role === 'own_shop';
                const normalizedOption = {
                    provider,
                    bank_name: bankName,
                    ...(ownShopIsolated && recipient.id != null
                        ? {
                            ownShopId: String(recipient.id),
                            ownShopName: recipient.fullname || recipient.username || 'Own Shop'
                        }
                        : {})
                };
                const optionKey = selectionKey(normalizedOption);
                const option = options.get(optionKey) || {
                    ...normalizedOption,
                    onlineAvailable: false,
                    offlineOwnShopAvailable: false
                };
                option.onlineAvailable = option.onlineAvailable || recipient.is_online === true;
                option.offlineOwnShopAvailable = option.offlineOwnShopAvailable ||
                    (recipient.role === 'own_shop' && recipient.is_online !== true);
                options.set(optionKey, option);
            }));
        return [...options.values()];
    }

    function filterRecipientsByOption(recipients, option) {
        return recipients
            .map(recipient => ({
                ...recipient,
                paymentAccounts: (Array.isArray(recipient.paymentAccounts)
                    ? recipient.paymentAccounts
                    : []).filter(account => matches(account, option))
            }))
            .filter(recipient => recipient.paymentAccounts.length > 0);
    }

    const api = { key, selectionKey, matches, uniqueOptions, filterRecipientsByOption };
    global.CorepayPaymentOptions = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window === 'undefined' ? globalThis : window);
