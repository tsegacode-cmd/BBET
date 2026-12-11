const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const browserContext = { window: {} };
vm.runInNewContext(
    fs.readFileSync(path.join(root, 'public', 'js', 'ethiopian-payment-providers.js'), 'utf8'),
    browserContext
);
const providers = browserContext.window.EthiopianPaymentProviders;

function readNames(apiSource, setName) {
    const match = apiSource.match(new RegExp(`const ${setName} = new Set\\(\\[([\\s\\S]*?)\\]\\);`));
    assert.ok(match, `${setName} is defined in the API`);
    return [...match[1].matchAll(/'([^']+)'/g)].map(entry => entry[1]);
}

test('all named Ethiopian banks and wallets are accepted by the COREPAY account API', () => {
    const namedProviders = providers.providers.filter(provider => provider.provider === 'bank');
    assert.equal(new Set(providers.providers.map(provider => provider.id)).size, providers.providers.length);
    const apiFiles = [
        path.join(root, 'api-modules', 'agent-portal-api.js'),
        path.join(root, 'ready', 'backend', 'api-modules', 'agent-portal-api.js')
    ];
    for (const apiFile of apiFiles) {
        const apiSource = fs.readFileSync(apiFile, 'utf8');
        const allowedNames = new Set([
            ...readNames(apiSource, 'ETHIOPIAN_BANK_NAMES'),
            ...readNames(apiSource, 'ETHIOPIAN_WALLET_NAMES')
        ]);
        for (const provider of namedProviders) {
            assert.ok(allowedNames.has(provider.name), `${provider.name} is accepted by ${path.relative(root, apiFile)}`);
            assert.equal(providers.find(provider.name).id, provider.id);
        }
    }
});

test('saved COREPAY account records resolve both legacy wallets and named bank accounts', () => {
    assert.equal(
        providers.findForAccount({ provider: 'telebirr', bank_name: '' }).id,
        'telebirr'
    );
    assert.equal(providers.find('ebirr').name, 'KAAFIEBIRR');
    for (const name of ['KAAFIEBIRR', 'COOPAYEBIRR', 'MPESA', 'BOA', 'ZEMEN', 'SIINQEE']) {
        assert.ok(providers.find(name), `${name} is available in payment provider selectors`);
    }
    assert.equal(
        providers.findForAccount({ provider: 'bank', bank_name: 'Bank of Abyssinia' }).id,
        'bank-bank-of-abyssinia'
    );
});

test('provider logo settings resolve matching bank and wallet brands', () => {
    assert.equal(
        providers.getLogo('Bank of Abyssinia', { logo_manual_abyssinia: '/uploads/abyssinia.png' }),
        '/uploads/abyssinia.png'
    );
    assert.equal(
        providers.getLogo('Coopay (Cooperative Bank of Oromia)', { logo_manual_coopay: '/uploads/coopay.webp' }),
        '/uploads/coopay.webp'
    );
    assert.equal(
        providers.getLogo('CBE Birr', { logo_cbe_birr: '/uploads/cbe.png' }),
        '/uploads/cbe.png'
    );
});

test('uploaded COREPAY bank logos resolve for legacy settings and custom bank-name slugs', () => {
    assert.equal(
        providers.getLogo(
            { provider: 'bank', bank_name: 'Commercial Bank of Ethiopia (CBE)' },
            { logo_cbe_bank: '/uploads/cbe-bank.png' }
        ),
        '/uploads/cbe-bank.png'
    );
    assert.equal(
        providers.getLogo(
            { provider: 'bank', bank_name: 'Example Bank' },
            { 'logo_manual_example-bank': '/uploads/example-bank.png' }
        ),
        '/uploads/example-bank.png'
    );
});
