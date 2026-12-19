const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(
    path.join(__dirname, '..', 'manualpay', 'index.html'),
    'utf8'
);
const script = fs.readFileSync(
    path.join(__dirname, '..', 'manualpay', 'manualpay.js'),
    'utf8'
);

test('Manual Pay assistant has an accessible toggle, panel, and step controls', () => {
    assert.match(page, /id="manualAssistantToggle"[^>]*aria-controls="manualAssistantPanel"/);
    assert.match(page, /id="manualAssistantPanel"[^>]*hidden/);
    assert.match(page, /id="manualAssistantContent"/);
    assert.match(page, /id="manualAssistantNext"/);
    assert.match(script, /manualAssistantToggle\.addEventListener\('click'/);
    assert.match(script, /manualAssistantNext'\)\.addEventListener\('click'/);
});

test('Manual Pay guidance reflects provider, payment account, amount limits, and review status', () => {
    assert.match(script, /function getManualAssistantPaymentAccount\(\)/);
    assert.match(script, /function getManualAssistantSteps\(\)/);
    assert.match(script, /Selected bank\/wallet: \$\{providerName\}\. Payment account:/);
    assert.match(script, /In the Transaction ID\/reference field, enter the genuine full transaction\/reference ID or original receipt link/);
    assert.match(script, /Never invent, alter, or copy another person’s payment details/);
    assert.match(script, /stays pending for review; it is not automatically rejected/);
    assert.match(script, /amountInput\.min/);
    assert.match(script, /amountInput\.max/);
});

test('Manual Pay assistant supports bank and wallet guidance in English and Amharic', () => {
    assert.match(script, /CBE bank transfer: Enter the FT/);
    assert.match(script, /Telebirr: Enter the transaction\/reference ID/);
    assert.match(script, /CBE Birr: Enter the transaction\/reference ID/);
    assert.match(script, /KAAFIEBIRR: Enter the transaction\/reference ID/);
    assert.match(script, /Bank transfer \(\$\{providerName\}\)/);
    assert.match(script, /manualLanguage === 'am'[\s\S]*translateManualText\(steps\[manualAssistantStep\]\)/);
    assert.match(script, /updateManualAssistant\(\);/);
});
