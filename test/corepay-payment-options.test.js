const test = require('node:test');
const assert = require('node:assert/strict');
const {
    filterRecipientsByOption,
    matches,
    selectionKey,
    uniqueOptions
} = require('../public/js/corepay-payment-options');
const {
    prioritizeAvailableCorepayRecipients
} = require('../api-modules/corepay-recipient-priority');

test('payment options show each online bank or wallet brand only once', () => {
    const options = uniqueOptions([
        {
            is_online: true,
            paymentAccounts: [
                { provider: 'bank', bank_name: 'Addis International Bank' },
                { provider: 'telebirr' }
            ]
        },
        {
            is_online: true,
            paymentAccounts: [
                { provider: 'bank', bank_name: 'addis international bank' },
                { provider: 'cbe' },
                { provider: 'bank', bank_name: '' },
                { provider: 'unknown', bank_name: 'Unknown' }
            ]
        },
        {
            is_online: false,
            paymentAccounts: [{ provider: 'ebirr' }]
        }
    ]);

    assert.deepEqual(options, [
        {
            provider: 'bank',
            bank_name: 'Addis International Bank',
            onlineAvailable: true,
            offlineOwnShopAvailable: false
        },
        {
            provider: 'telebirr',
            bank_name: '',
            onlineAvailable: true,
            offlineOwnShopAvailable: false
        },
        {
            provider: 'cbe',
            bank_name: '',
            onlineAvailable: true,
            offlineOwnShopAvailable: false
        }
    ]);
});

test('offline Own Shop payment methods remain visible and report availability separately', () => {
    const options = uniqueOptions([
        {
            role: 'own_shop',
            id: 8,
            fullname: 'Offline Shop',
            is_online: false,
            paymentAccounts: [
                { provider: 'bank', bank_name: 'Commercial Bank of Ethiopia' },
                { provider: 'telebirr' }
            ]
        },
        {
            role: 'agent',
            is_online: false,
            paymentAccounts: [{ provider: 'ebirr' }]
        },
        {
            role: 'master_agent',
            is_online: false,
            paymentAccounts: [{ provider: 'cbe' }]
        }
    ]);

    assert.deepEqual(options, [
        {
            provider: 'bank',
            bank_name: 'Commercial Bank of Ethiopia',
            ownShopId: '8',
            ownShopName: 'Offline Shop',
            onlineAvailable: false,
            offlineOwnShopAvailable: true
        },
        {
            provider: 'telebirr',
            bank_name: '',
            ownShopId: '8',
            ownShopName: 'Offline Shop',
            onlineAvailable: false,
            offlineOwnShopAvailable: true
        }
    ]);
});

test('Own Shops are separate selectable options when no Master Agent or Child Agent is online', () => {
    const options = uniqueOptions([
        {
            id: 12,
            role: 'own_shop',
            fullname: 'Shop One',
            is_online: false,
            paymentAccounts: [{ provider: 'telebirr' }]
        },
        {
            id: 13,
            role: 'own_shop',
            fullname: 'Shop Two',
            is_online: false,
            paymentAccounts: [{ provider: 'telebirr' }]
        },
        {
            id: 22,
            role: 'agent',
            is_online: false,
            paymentAccounts: [{ provider: 'cbe' }]
        },
        {
            id: 30,
            role: 'master_agent',
            is_online: false,
            paymentAccounts: [{ provider: 'ebirr' }]
        }
    ]);

    assert.equal(options.length, 2);
    assert.deepEqual(options.map(option => option.ownShopId), ['12', '13']);
    assert.deepEqual(options.map(option => option.ownShopName), ['Shop One', 'Shop Two']);
    assert.notEqual(selectionKey(options[0]), selectionKey(options[1]));
});

test('Own Shops are hidden whenever a Master Agent or Child Agent is online', () => {
    const options = uniqueOptions([
        {
            role: 'own_shop',
            id: 8,
            is_online: false,
            paymentAccounts: [{ provider: 'cbe' }]
        },
        {
            role: 'own_shop',
            id: 9,
            is_online: false,
            paymentAccounts: [{ provider: 'ebirr' }]
        },
        {
            role: 'agent',
            is_online: true,
            paymentAccounts: [{ provider: 'cbe' }]
        },
        {
            role: 'master_agent',
            is_online: true,
            paymentAccounts: [{ provider: 'telebirr' }]
        }
    ]);

    assert.deepEqual(options, [
        {
            provider: 'cbe',
            bank_name: '',
            onlineAvailable: true,
            offlineOwnShopAvailable: false
        },
        {
            provider: 'telebirr',
            bank_name: '',
            onlineAvailable: true,
            offlineOwnShopAvailable: false
        }
    ]);
});

test('payment option matching distinguishes banks but ignores bank names for wallets', () => {
    assert.equal(matches(
        { provider: 'bank', bank_name: 'Addis International Bank' },
        { provider: 'bank', bank_name: 'addis international bank' }
    ), true);
    assert.equal(matches(
        { provider: 'bank', bank_name: 'Addis International Bank' },
        { provider: 'bank', bank_name: 'Commercial Bank of Ethiopia' }
    ), false);
    assert.equal(matches(
        { provider: 'telebirr', bank_name: '' },
        { provider: 'telebirr', bank_name: '' }
    ), true);
});

test('selected brand only assigns recipients who own that account', () => {
    const recipients = [
        {
            id: 1,
            role: 'agent',
            paymentAccounts: [{ provider: 'telebirr', bank_name: '' }]
        },
        {
            id: 2,
            role: 'master_agent',
            paymentAccounts: [{ provider: 'bank', bank_name: 'Addis International Bank' }]
        },
        {
            id: 3,
            role: 'own_shop',
            paymentAccounts: [{ provider: 'bank', bank_name: 'Addis International Bank' }]
        }
    ];
    const matchingRecipients = filterRecipientsByOption(recipients, {
        provider: 'bank',
        bank_name: 'Addis International Bank'
    });

    assert.deepEqual(
        prioritizeAvailableCorepayRecipients(matchingRecipients, 'all').map(recipient => recipient.id),
        [2, 3]
    );
    assert.deepEqual(matchingRecipients[0].paymentAccounts, [
        { provider: 'bank', bank_name: 'Addis International Bank' }
    ]);
    assert.deepEqual(
        prioritizeAvailableCorepayRecipients(filterRecipientsByOption([
            {
                id: 4,
                role: 'agent',
                paymentAccounts: [{ provider: 'bank', bank_name: 'Addis International Bank' }]
            },
            ...matchingRecipients
        ], {
            provider: 'bank',
            bank_name: 'Addis International Bank'
        }), 'all').map(recipient => recipient.id),
        [4, 2, 3]
    );
});
