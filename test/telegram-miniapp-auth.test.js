const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'js', 'telegram-miniapp-auth.js'),
    'utf8'
);

test('Telegram Mini App auto-login initializes the bridge and returns secondary routes home', async () => {
    let readyCalls = 0;
    let expandCalls = 0;
    let replacedPath = '';
    let requestBody;
    const storage = { setItem() {} };
    const webApp = {
        initData: 'signed-init-data',
        initDataUnsafe: { start_param: '' },
        ready() { readyCalls += 1; },
        expand() { expandCalls += 1; }
    };
    const context = {
        window: {
            Telegram: { WebApp: webApp },
            location: {
                pathname: '/index.html',
                hash: '#/bingo',
                replace(destination) { replacedPath = destination; }
            },
            setTimeout,
            dispatchEvent() {}
        },
        navigator: { userAgent: 'Telegram' },
        URLSearchParams,
        CustomEvent: function CustomEvent() {},
        localStorage: storage,
        sessionStorage: storage,
        fetch: async (url, options) => {
            assert.equal(url, '/api/auth/telegram/miniapp');
            requestBody = JSON.parse(options.body);
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    success: true,
                    session: 'session-token',
                    user: { id: 1, username: 'test-user', fullname: 'Test User' }
                })
            };
        },
        console
    };

    vm.runInNewContext(script, context);
    await new Promise(resolve => setTimeout(resolve, 25));

    assert.equal(readyCalls, 1);
    assert.equal(expandCalls, 1);
    assert.deepEqual(requestBody, { initData: 'signed-init-data' });
    assert.equal(replacedPath, '/');
});
