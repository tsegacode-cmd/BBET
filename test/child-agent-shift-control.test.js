const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'child-agent-shift-control.js'),
    'utf8'
);

test('child shift remains disabled when COREPAY account setup is incomplete', async () => {
    const elements = new Map();
    const requests = [];
    for (const id of [
        'childAgentShiftPanel',
        'childAgentShiftToggle',
        'childAgentShiftToggleLabel',
        'childAgentShiftSchedule',
        'childAgentShiftStatus'
    ]) {
        elements.set(id, {
            disabled: true,
            hidden: false,
            textContent: '',
            addEventListener() {},
            setAttribute() {}
        });
    }

    const window = {
        setInterval() {},
        ChildAgentShiftTimeFormat: require('../public/js/child-agent-shift-time-format')
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById: id => elements.get(id) },
        fetch: async (url, options) => {
            requests.push({ url, options });
            return {
                ok: true,
                json: async () => ({
                    success: true,
                    shift: {
                        corepay_account_ready: false,
                        shift_account_eligible: false,
                        shift_enabled_today: false,
                        shift_window_open: true,
                        shift_start: '08:00',
                        shift_end: '12:00',
                        shift_duration_hours: 4
                    }
                })
            };
        },
        console: { error() {} }
    });

    window.ChildAgentShiftControl.init('agent');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(elements.get('childAgentShiftToggle').disabled, true);
    assert.match(elements.get('childAgentShiftStatus').textContent, /Add your COREPAY bank or wallet account/);
    assert.equal(requests[0].options.headers['X-Agent-Portal'], 'admin');
});

test('out-of-window shift activation stays off and displays the server error', async () => {
    const elements = new Map();
    const alerts = [];
    const listeners = {};
    for (const id of [
        'childAgentShiftPanel',
        'childAgentShiftToggle',
        'childAgentShiftToggleLabel',
        'childAgentShiftSchedule',
        'childAgentShiftStatus'
    ]) {
        elements.set(id, {
            disabled: true,
            hidden: false,
            textContent: '',
            addEventListener(type, handler) {
                listeners[`${id}:${type}`] = handler;
            },
            setAttribute() {}
        });
    }

    const window = {
        setInterval() {},
        alert: message => alerts.push(message),
        ChildAgentShiftTimeFormat: require('../public/js/child-agent-shift-time-format')
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById: id => elements.get(id) },
        fetch: async (url, options) => {
            if (options && options.method === 'POST') {
                return {
                    ok: false,
                    status: 409,
                    json: async () => ({
                        success: false,
                        message: 'Your scheduled shift is 8:00 AM–12:00 PM Ethiopia time.'
                    })
                };
            }
            return {
                ok: true,
                json: async () => ({
                    success: true,
                    shift: {
                        corepay_account_ready: true,
                        shift_enabled_today: false,
                        shift_window_open: false,
                        shift_start: '08:00',
                        shift_end: '12:00',
                        shift_duration_hours: 4
                    }
                })
            };
        },
        console: { error() {} }
    });

    window.ChildAgentShiftControl.init('agent');
    await new Promise(resolve => setImmediate(resolve));

    await listeners['childAgentShiftToggle:click']();

    assert.equal(elements.get('childAgentShiftToggleLabel').textContent, 'OFF');
    assert.deepEqual(alerts, ['Your scheduled shift is 8:00 AM–12:00 PM Ethiopia time.']);
    assert.match(elements.get('childAgentShiftStatus').textContent, /Your scheduled shift is/);
});

test('Master Agents can manually turn COREPAY availability on', async () => {
    const elements = new Map();
    const listeners = {};
    const requests = [];
    const notifications = [];
    let intervalHandler;
    let resolveHeartbeat;
    const heartbeatRequest = new Promise(resolve => {
        resolveHeartbeat = resolve;
    });
    let availability = {
        manual_enabled: false,
        corepay_account_ready: true,
        presence_online: false
    };
    for (const id of [
        'childAgentShiftPanel',
        'childAgentShiftTitle',
        'childAgentShiftToggle',
        'childAgentShiftToggleLabel',
        'childAgentShiftSchedule',
        'childAgentShiftStatus'
    ]) {
        elements.set(id, {
            disabled: true,
            hidden: false,
            textContent: '',
            addEventListener(type, handler) {
                listeners[`${id}:${type}`] = handler;
            },
            setAttribute() {}
        });
    }

    const window = {
        setInterval(handler) {
            intervalHandler = handler;
        },
        ChildAgentShiftTimeFormat: require('../public/js/child-agent-shift-time-format'),
        showNotification: (message, type) => notifications.push({ message, type })
    };
    vm.runInNewContext(source, {
        window,
        document: { getElementById: id => elements.get(id) },
        fetch: async (url, options) => {
            requests.push({ url, options });
            const isPost = options && options.method === 'POST';
            const body = isPost ? JSON.parse(options.body) : null;
            if (body && body.heartbeat) {
                availability = { ...availability, presence_online: true };
                resolveHeartbeat();
            } else if (body && body.online === true) {
                availability = {
                    manual_enabled: true,
                    corepay_account_ready: true,
                    presence_online: true
                };
            }
            return {
                ok: true,
                json: async () => isPost
                    ? {
                        success: true,
                        availability,
                        message: 'COREPAY availability is on and visible to players.'
                    }
                    : {
                        success: true,
                        availability
                    }
            };
        },
        console: { error() {} }
    });

    window.ChildAgentShiftControl.init('master_agent');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(elements.get('childAgentShiftPanel').hidden, false);
    assert.equal(elements.get('childAgentShiftTitle').textContent, 'COREPAY availability');
    assert.match(elements.get('childAgentShiftSchedule').textContent, /Manual COREPAY availability/);
    assert.equal(elements.get('childAgentShiftToggle').disabled, false);

    await listeners['childAgentShiftToggle:click']();

    assert.equal(requests[0].url, '/api/agent-portal/corepay/presence');
    assert.equal(requests[0].options.headers['X-Agent-Portal'], undefined);
    assert.deepEqual(JSON.parse(requests[1].options.body), { online: true });
    assert.equal(elements.get('childAgentShiftToggleLabel').textContent, 'ON');
    assert.deepEqual(notifications, [{
        message: 'COREPAY availability is on and visible to players.',
        type: 'success'
    }]);

    await intervalHandler();
    await heartbeatRequest;
    assert.deepEqual(JSON.parse(requests[3].options.body), { online: true, heartbeat: true });
});
