const test = require('node:test');
const assert = require('node:assert/strict');
const {
    prioritizeAvailableCorepayRecipients: prioritize,
    selectCorepayRecipient
} = require('../api-modules/corepay-recipient-priority');

test('an online parent account takes priority while other recipient roles remain eligible', () => {
    const recipients = [
        { id: 1, role: 'master_agent', is_parent: true },
        { id: 2, role: 'own_shop' },
        { id: 3, role: 'agent' },
        { id: 4, role: 'agent' }
    ];

    assert.deepEqual(
        prioritize(recipients).map(recipient => recipient.id),
        [1, 2, 3, 4]
    );
});

test('Master Agents, Child Agents, and Own Shops remain eligible when no parent is online', () => {
    const recipients = [
        { id: 1, role: 'master_agent' },
        { id: 2, role: 'own_shop' },
        { id: 3, role: 'agent' }
    ];

    assert.deepEqual(
        prioritize(recipients).map(recipient => recipient.id),
        [1, 2, 3]
    );
});

test('Own Shop-only recipient rule remains isolated from other roles', () => {
    const recipients = [
        { id: 1, role: 'master_agent' },
        { id: 2, role: 'own_shop' },
        { id: 3, role: 'agent' }
    ];

    assert.deepEqual(
        prioritize(recipients, 'online-own-shop').map(recipient => recipient.id),
        [2]
    );
});

test('an online parent Own Shop is preferred within the Own Shop flow', () => {
    const recipients = [
        { id: 1, role: 'own_shop' },
        { id: 2, role: 'own_shop', is_parent: true },
        { id: 3, role: 'agent' }
    ];

    assert.deepEqual(
        prioritize(recipients, 'online-own-shop').map(recipient => recipient.id),
        [2, 1]
    );
});

test('the parent account is selected ahead of less-loaded recipients', () => {
    const recipients = [
        { id: 1, role: 'master_agent' },
        { id: 2, role: 'agent' }
    ];
    const requestsByAgent = new Map([['1', 20], ['2', 19]]);

    assert.equal(
        selectCorepayRecipient(recipients, requestsByAgent, new Map(), 1).id,
        1
    );
});

test('fallback assignments balance daily requests and active reservations across recipient roles', () => {
    const recipients = [
        { id: 1, role: 'master_agent' },
        { id: 2, role: 'own_shop' },
        { id: 3, role: 'agent' }
    ];
    const requestsByAgent = new Map([['1', 20], ['2', 19], ['3', 18]]);
    const reservationsByAgent = new Map([['1', 0], ['2', 0], ['3', 1]]);

    assert.equal(
        selectCorepayRecipient(recipients, requestsByAgent, reservationsByAgent, null).id,
        2
    );
});
