const test = require('node:test');
const assert = require('node:assert/strict');
const {
    parseReceiptTextByBank,
    parseSmsTextByBank,
    scanReceiptImageByBank
} = require('../public/js/receiptParser');

test('bank receipt parsing extracts references and only labeled account details', () => {
    const cbe = parseReceiptTextByBank(
        'Commercial Bank of Ethiopia',
        'FT24123456789 Receiver Account (last 8 digits): 12345678'
    );
    assert.equal(cbe.fields.reference, 'FT24123456789');
    assert.equal(cbe.fields.receiverAccount, '12345678');

    const boa = parseReceiptTextByBank(
        'BOA',
        'ReferenceNumber: AB1234567 Sender Account (last 5 digits): 54321'
    );
    assert.equal(boa.fields.referenceNumber, 'AB1234567');
    assert.equal(boa.fields.senderAccount, '54321');

    const telebirr = parseReceiptTextByBank('Telebirr', 'Transaction Number: CI98K7L6M5');
    assert.equal(telebirr.fields.transactionNumber, 'CI98K7L6M5');

    const mpesa = parseReceiptTextByBank('MPESA', 'Payment completed; confirmation pending');
    assert.equal(mpesa.fields.smsText, 'Payment completed; confirmation pending');

    const cbebirr = parseReceiptTextByBank(
        'CBE Birr',
        'Receipt Number: 987654321; Phone: 0911223344'
    );
    assert.equal(cbebirr.fields.receiptNumber, '987654321');
    assert.equal(cbebirr.fields.phone, '0911223344');
});

test('receipt URLs, KAAFIEBIRR phone, COOPAYEBIRR SMS warning, and Zemen manual-only behavior', () => {
    const cbeUrl = parseReceiptTextByBank('CBE', 'mbreciept.cbe.com.et/receipt/abc123');
    assert.equal(cbeUrl.fields.receiptUrl, 'mbreciept.cbe.com.et/receipt/abc123');

    const kaafiebirr = parseReceiptTextByBank('e-birr', 'Reference: KAF123456 Phone: 0911223344');
    assert.equal(kaafiebirr.fields.referenceNumber, 'KAF123456');
    assert.equal(kaafiebirr.fields.phone, '0911223344');

    const coopayLink = parseReceiptTextByBank(
        'COOPAYEBIRR',
        'https://receipt.ebirr.com/coopay/AbCdEf12'
    );
    assert.equal(coopayLink.fields.receiptUrl, 'https://receipt.ebirr.com/coopay/AbCdEf12');

    const coopayRef = parseSmsTextByBank('COOPAYEBIRR', 'Ref: 987654321');
    assert.equal(coopayRef.fields.reference, undefined);
    assert.match(coopayRef.warning, /standalone Ref number is not enough/);

    const coopaySmsText = 'COOPAY payment complete. Ref: 987654321. Thank you.';
    const coopaySms = parseSmsTextByBank('COOPAYEBIRR', coopaySmsText);
    assert.equal(coopaySms.fields.smsText, coopaySmsText);
    assert.equal(coopaySms.fields.reference, coopaySmsText);

    const zemen = parseReceiptTextByBank('Zemen Bank', 'Reference: ZM123456');
    assert.deepEqual(zemen.fields, {});
    assert.match(zemen.warning, /manual check/);
});

test('receipt image scanning uses Tesseract locally and reports confidence', async () => {
    const originalTesseract = global.Tesseract;
    let recognizedConfidence = 92;
    global.Tesseract = {
        async createWorker(language, oem) {
            assert.equal(language, 'eng');
            assert.equal(oem, 1);
            return {
                async recognize() {
                    return {
                        data: {
                            text: 'Transaction Number: CI98K7L6M5',
                            confidence: recognizedConfidence
                        }
                    };
                }
            };
        }
    };

    try {
        const result = await scanReceiptImageByBank('Telebirr', { type: 'image/png' });
        assert.equal(result.fields.reference, 'CI98K7L6M5');
        assert.equal(result.ocrConfidence, 0.92);
        assert.equal(result.lowConfidence, false);

        recognizedConfidence = 20;
        const lowConfidence = await scanReceiptImageByBank('Telebirr', { type: 'image/png' });
        assert.equal(lowConfidence.lowConfidence, true);
    } finally {
        if (originalTesseract === undefined) delete global.Tesseract;
        else global.Tesseract = originalTesseract;
    }
});
