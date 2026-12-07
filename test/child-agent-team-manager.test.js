const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'child-agent-team-manager.js'),
    'utf8'
);

function createElement() {
    return {
        children: [],
        rows: [],
        listeners: {},
        disabled: false,
        hidden: false,
        textContent: '',
        value: '',
        addEventListener(type, handler) {
            this.listeners[type] = handler;
        },
        appendChild(child) {
            this.children.push(child);
        },
        append(...children) {
            this.children.push(...children);
        },
        replaceChildren(...children) {
            this.children = children;
            this.rows = [];
        },
        setAttribute() {},
        insertRow() {
            const row = {
                cells: [],
                insertCell() {
                    const cell = createElement();
                    this.cells.push(cell);
                    return cell;
                }
            };
            this.rows.push(row);
            return row;
        },
        contains() {
            return false;
        }
    };
}

test('Child Agents without COREPAY accounts remain listed with disabled shift controls', async () => {
    const ids = [
        'child-agent-list',
        'child-agent-pagination',
        'child-agent-list-status',
        'balance-child-agent-shifts',
        'refresh-child-agent-teams'
    ];
    const elements = new Map(ids.map(id => [id, createElement()]));
    const window = {
        setInterval() {},
        ChildAgentShiftTimeFormat: {
            formatShiftTime: value => value,
            formatShiftWindow: value => value
        }
    };
    vm.runInNewContext(source, {
        window,
        EthiopianPaymentProviders: window.EthiopianPaymentProviders,
        document: {
            activeElement: null,
            getElementById: id => elements.get(id),
            createElement
        },
        fetch: async () => ({
            ok: true,
            json: async () => ({
                success: true,
                agents: [{
                    id: 12,
                    fullname: 'Child Agent',
                    username: 'child',
                    status: 'active',
                    corepay_account: null,
                    corepay_account_ready: false,
                    shift_account_eligible: false,
                    shift: null
                }]
            })
        }),
        console: { error() {} }
    });

    await window.ChildAgentTeamManager.load();

    const row = elements.get('child-agent-list').rows[0];
    assert.equal(row.cells.length, 13);
    assert.equal(row.cells[1].children[0].disabled, true);
    assert.equal(row.cells[5].textContent, 'Not eligible · add a COREPAY bank or wallet');
    assert.equal(row.cells[6].children[0].disabled, true);
    assert.equal(row.cells[7].children[0].disabled, true);
    assert.match(row.cells[8].children[0].textContent, /DISABLED/);
    assert.equal(row.cells[12].children[0].disabled, true);
    assert.match(elements.get('child-agent-list-status').textContent, /0 eligible for shift balancing/);
});

test('A returned COREPAY account overrides a stale false readiness flag', async () => {
    const ids = [
        'child-agent-list',
        'child-agent-pagination',
        'child-agent-list-status',
        'balance-child-agent-shifts',
        'refresh-child-agent-teams'
    ];
    const elements = new Map(ids.map(id => [id, createElement()]));
    const window = {
        setInterval() {},
        ChildAgentShiftTimeFormat: {
            formatShiftTime: value => value,
            formatShiftWindow: value => value
        },
        EthiopianPaymentProviders: { renderBrand() {} }
    };
    vm.runInNewContext(source, {
        window,
        EthiopianPaymentProviders: window.EthiopianPaymentProviders,
        document: {
            activeElement: null,
            getElementById: id => elements.get(id),
            createElement
        },
        fetch: async () => ({
            ok: true,
            json: async () => ({
                success: true,
                agents: [{
                    id: 13,
                    fullname: 'Child Agent',
                    username: 'child',
                    status: 'active',
                    corepay_account: {
                        id: 3,
                        provider: 'bank',
                        bank_name: 'Example Bank',
                        account_holder: 'Child Agent',
                        account_number: '12345'
                    },
                    corepay_account_ready: false,
                    shift_account_eligible: false,
                    shift: null
                }]
            })
        }),
        console: { error() {} }
    });

    await window.ChildAgentTeamManager.load();

    const row = elements.get('child-agent-list').rows[0];
    assert.equal(row.cells[1].children[0].disabled, false);
    assert.equal(row.cells[6].children[0].disabled, false);
    assert.equal(row.cells[7].children[0].disabled, false);
    assert.equal(row.cells[12].children[0].disabled, false);
    assert.match(row.cells[8].children[0].textContent, /Needs shift balance/);
    assert.match(elements.get('child-agent-list-status').textContent, /1 eligible for shift balancing/);
});

test('payment accounts are grouped by category and shown as separate cards', async () => {
    const ids = [
        'child-agent-list',
        'child-agent-pagination',
        'child-agent-list-status',
        'balance-child-agent-shifts',
        'refresh-child-agent-teams',
        'child-agent-account-category'
    ];
    const elements = new Map(ids.map(id => [id, createElement()]));
    const window = {
        setInterval() {},
        ChildAgentShiftTimeFormat: {
            formatShiftTime: value => value,
            formatShiftWindow: value => value
        },
        EthiopianPaymentProviders: { renderBrand() {} }
    };
    vm.runInNewContext(source, {
        window,
        EthiopianPaymentProviders: window.EthiopianPaymentProviders,
        document: {
            activeElement: null,
            getElementById: id => elements.get(id),
            createElement
        },
        fetch: async () => ({
            ok: true,
            json: async () => ({
                success: true,
                agents: [{
                    id: 14,
                    fullname: 'Child Agent',
                    username: 'child',
                    status: 'active',
                    corepay_account_ready: true,
                    corepay_accounts: [
                        {
                            id: 4,
                            provider: 'telebirr',
                            bank_name: 'Telebirr',
                            account_holder: 'Child Agent',
                            account_number: '10001'
                        },
                        {
                            id: 5,
                            provider: 'bank',
                            bank_name: 'Dashen Bank',
                            account_holder: 'Child Agent',
                            account_number: '10002'
                        }
                    ],
                    shift_account_eligible: true,
                    shift_group_number: 2,
                    shift: null
                }]
            })
        }),
        console: { error() {} }
    });

    await window.ChildAgentTeamManager.load();

    const category = elements.get('child-agent-account-category');
    assert.deepEqual(category.children.map(option => option.value), [
        'all',
        'bank:dashen bank',
        'wallet:telebirr'
    ]);
    let row = elements.get('child-agent-list').rows[0];
    assert.equal(row.cells[5].children[0].children.length, 2);
    assert.equal(row.cells[1].children[1].textContent, '24-hour Shift Group 2');

    category.value = 'wallet:telebirr';
    category.listeners.change();
    row = elements.get('child-agent-list').rows[0];
    assert.equal(row.cells[5].children[0].children.length, 1);
    assert.equal(row.cells[5].children[0].children[0].children[1].textContent,
        'Child Agent · 10001');
});
