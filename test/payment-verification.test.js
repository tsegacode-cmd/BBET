const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('Payment verification tab and listener endpoint are wired', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const html = fs.readFileSync(
        path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'),
        'utf8'
    );
    const dashboard = fs.readFileSync(
        path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'),
        'utf8'
    );
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );

    assert.match(server, /app\.use\('\/api\/payments', paymentVerificationAPI\.router\)/);
    assert.match(html, /Payment Verify/);
    assert.match(html, /\/api\/payments\/verify/);
    assert.match(dashboard, /savePaymentVerificationSettings/);
    assert.match(verification, /x-payment-signature/);
    assert.match(verification, /ON CONFLICT \(transaction_id\) DO NOTHING/);
    assert.match(verification, /outcome: 'manual_review'|manual_review/);
});

test('Manual and COREPAY deposit approvals enforce the optional verification gate', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const corepay = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );

    assert.match(server, /requireVerifiedDeposit\(\s*'manual'/);
    assert.match(corepay, /requireVerifiedDeposit\(\s*'corepay'/);
    assert.match(corepay, /requireVerifiedDeposit\(\s*'agent_wallet'/);
});

test('Verify.ET hosted provider settings and webhook are wired', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );
    const html = fs.readFileSync(
        path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'index.html'),
        'utf8'
    );

    assert.match(server, /\/api\/payments\/verify-et\/webhook/);
    assert.match(verification, /https:\/\/verify\.et\/api\/verify/);
    assert.match(verification, /X-Webhook-Secret|X-Webhook|whsec_|verify_et_webhook/);
    assert.match(verification, /Idempotency-Key/);
    assert.match(verification, /amount_mismatch/);
    assert.match(html, /Verify\.ET API key/);
    assert.match(html, /Verify\.ET webhook secret/);
    assert.match(verification, /Enter and save both the Verify\.ET API key/);
});
