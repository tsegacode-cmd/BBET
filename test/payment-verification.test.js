const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const databasePath = require.resolve('../database/db');
const mockPool = {
    query: async () => ({ rows: [], rowCount: 0 })
};
require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
        pool: mockPool
    }
};
const paymentVerification = require('../api-modules/payment-verification');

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

test('Manual and COREPAY operator approvals bypass verification gate but reject duplicate receipts', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const corepay = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    const manualApproval = server.slice(
        server.indexOf("// POST /api/requests/:id/approve"),
        server.indexOf("// POST /api/requests/:id/reject")
    );
    const corepayReview = corepay.slice(
        corepay.indexOf('async function reviewRequest('),
        corepay.indexOf('async function reviewAgentWalletRequest(')
    );
    const agentWalletReview = corepay.slice(
        corepay.indexOf('async function reviewAgentWalletRequest('),
        corepay.indexOf('ready.then(async () =>')
    );

    assert.doesNotMatch(manualApproval, /requireVerifiedDeposit/);
    assert.match(manualApproval, /rejectDuplicateReceiptBeforeManualApproval/);
    assert.doesNotMatch(corepayReview, /requireVerifiedDeposit/);
    assert.match(corepayReview, /rejectDuplicateReceiptBeforeManualApproval/);
    assert.match(corepayReview, /lockVerifyEtReceipt\(client, initialRequest\.transaction_id\)[\s\S]*SELECT \* FROM corepay_requests WHERE id = \$1 FOR UPDATE/);
    assert.doesNotMatch(agentWalletReview, /requireVerifiedDeposit/);
    assert.match(agentWalletReview, /rejectDuplicateReceiptBeforeManualApproval/);
    assert.match(corepay, /requireVerifiedDeposit\(\s*'merchant'/);
});

test('Manual approval duplicate receipt guard rejects without approving', async () => {
    const calls = [];
    const transaction = {
        query: async (sql, params = []) => {
            calls.push({ sql, params });
            if (sql.includes('SELECT EXISTS')) {
                return { rows: [{ already_approved: true }] };
            }
            return { rows: [], rowCount: 1 };
        }
    };

    const rejected = await paymentVerification.rejectDuplicateReceiptBeforeManualApproval(
        transaction,
        'manual',
        42,
        'Ref: FT123456789',
        'root-admin'
    );

    assert.equal(rejected, true);
    assert.ok(calls.some(call => call.sql.includes('pg_advisory_xact_lock')));
    const rejectUpdate = calls.find(call => call.sql.includes('UPDATE requests'));
    assert.ok(rejectUpdate);
    assert.match(rejectUpdate.sql, /status = 'rejected'/);
    assert.match(rejectUpdate.sql, /duplicate_receipt_repeated/);
});

test('Manual approval stores sender hints under a unique transaction reference', async () => {
    const calls = [];
    const transaction = {
        query: async (sql, params = []) => {
            calls.push({ sql, params });
            if (sql.includes('SELECT EXISTS')) {
                return { rows: [{ already_approved: false }] };
            }
            if (sql.includes('INSERT INTO payment_verification_events')) {
                return { rows: [{ id: 8 }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
        }
    };
    const hints = paymentVerification.extractVerifyEtSenderHints({
        sms: 'From: 0912345678 Sender Name: Abebe Bekele Account: 123456789012'
    });

    assert.deepEqual(hints, {
        phone: '0912345678',
        account: '123456789012',
        name: 'Abebe Bekele'
    });
    assert.equal(await paymentVerification.recordManualDepositApproval(
        transaction,
        'manual',
        {
            id: 18,
            amount: 25,
            transaction_id: 'FT123456789',
            message: 'Sender Name: Abebe Bekele'
        },
        'root-admin'
    ), true);
    const eventInsert = calls.find(call =>
        call.sql.includes('INSERT INTO payment_verification_events')
    );
    assert.ok(eventInsert);
    assert.match(eventInsert.sql, /ON CONFLICT \(transaction_id\) DO UPDATE/);
    assert.equal(eventInsert.params[0], 'FT123456789');
    assert.equal(eventInsert.params[4].includes('Abebe Bekele'), true);
});

test('Manual Pay creation and review keep status and balance changes atomic', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const dashboard = fs.readFileSync(
        path.join(__dirname, '..', 'root', 'portal', 'dashboard', 'dashboard.js'),
        'utf8'
    );
    const creation = server.slice(
        server.indexOf("app.post('/api/requests/create'"),
        server.indexOf("// GET /api/requests — all requests")
    );
    const approval = server.slice(
        server.indexOf("app.post('/api/requests/:id/approve'"),
        server.indexOf("// POST /api/requests/:id/reject")
    );
    const rejection = server.slice(
        server.indexOf("app.post('/api/requests/:id/reject'"),
        server.indexOf("app.post('/api/requests/:id/pending'")
    );
    const pending = server.slice(
        server.indexOf("app.post('/api/requests/:id/pending'"),
        server.indexOf('// DEPOSIT SETTINGS API')
    );
    const approveUi = dashboard.slice(
        dashboard.indexOf('async function approveBalanceRequest('),
        dashboard.indexOf('async function rejectBalanceRequest(')
    );
    const rejectUi = dashboard.slice(
        dashboard.indexOf('async function rejectBalanceRequest('),
        dashboard.indexOf('async function exportBalanceRequestsReport(')
    );

    assert.match(creation, /VALUES[\s\S]*'pending'/);
    assert.match(creation, /status: 'pending'/);
    assert.match(approval, /dbTransaction\(async tx/);
    assert.match(approval, /lockVerifyEtReceipt\(tx, initialReceipt\)[\s\S]*SELECT \* FROM requests WHERE id = \$1 FOR UPDATE/);
    assert.match(approval, /SELECT \* FROM requests WHERE id = \$1 FOR UPDATE/);
    assert.match(approval, /allowedStatuses\.includes\(String\(request\.status/);
    assert.match(approval, /WHERE id = \$2 AND \$\{approveStatusGuard\}/);
    assert.match(approval, /status IN \('pending', 'manual_review'\)/);
    assert.match(approval, /UPDATE users SET balance/);
    assert.match(approval, /status: 'approved'/);
    assert.match(approval, /getManualRequestReviewState\(tx, id\)/);
    assert.match(approval, /request: updatedRequest/);
    assert.match(rejection, /status IN \('pending', 'manual_review'\)/);
    assert.match(rejection, /getManualRequestReviewState\(tx, id\)/);
    assert.match(rejection, /status: request\.status/);
    assert.doesNotMatch(rejection, /UPDATE users SET balance/);
    assert.match(pending, /SET status = 'pending'/);
    assert.match(pending, /status IN \('pending', 'manual_review'\)/);
    assert.match(pending, /getManualRequestReviewState\(tx, id\)/);
    assert.match(approveUi, /balanceRequestActionsInFlight/);
    assert.match(approveUi, /catch \(e\)[\s\S]*loadBalanceRequests\(\)/);
    assert.match(rejectUi, /catch \(e\)[\s\S]*loadBalanceRequests\(\)/);
    assert.match(dashboard, /returnBalanceRequestToPending/);
    assert.match(dashboard, /req\.status === 'manual_review' && dep/);
    assert.match(dashboard, /data-balance-request-action="pending"/);
});

test('Verify.ET polling, sport timeout throttling, and single-credit guards are isolated', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );
    const corepay = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(corepay, /getCorepayReviewRecord/);
    assert.match(verification, /method: 'GET'/);
    assert.match(verification, /lower\(status\) IN \('pending', 'verifying', 'submitted', 'unknown', 'not_verified'\)/);
    assert.match(verification, /WHERE id = \$4::bigint\s+AND status IN \('pending', 'manual_review'\)/);
    assert.match(verification, /approvedUpdate\.rowCount !== 1/);
    assert.match(verification, /normalized\.status === 'not_found'/);
    assert.match(corepay, /const requestCounts = await client\.query[\s\S]*const reservationCounts = await client\.query[\s\S]*const parentResult = await client\.query/);
    assert.match(server, /SPORT_FREE_RESULT_HINT_TIMEOUT_LOG_INTERVAL_MS/);
    assert.match(server, /lookup timed out/);
});

test('Verify.ET status normalization uses toLowerCase and not_found stays terminal', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );
    assert.doesNotMatch(verification, /\.trim\([^;\n]*\)\.toLower\b/);
    assert.doesNotMatch(verification, /\.toLower\b/);
    assert.match(verification, /terminalStatus\.includes\(status\)/);
    assert.match(verification, /retryable = \['not found'/);
    assert.match(verification, /terminal = \['not_found'/);

    const notFound = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.completed',
        status: 'not_found',
        verified: false,
        transactionNumber: '802926616982'
    });
    assert.equal(notFound.status, 'not_found');
    assert.equal(notFound.verified, false);
    assert.equal(notFound.isFailure, true);
    const duplicate = paymentVerification.normalizeVerifyEtPayload({
        status: 'duplicate',
        verified: true,
        transactionNumber: 'FT123456789',
        amount: 25,
        currency: 'ETB'
    });
    assert.equal(duplicate.isFailure, false);
    assert.equal(duplicate.verified, true);

    assert.match(verification, /rejectVerifyEtDepositByPolicy/);
    assert.match(verification, /explicitPolicyRejection = \['manual', 'corepay'\]\.includes\(mapping\.source_type\)/);
    assert.match(verification, /deposit_status: request\?\.status === 'accepted'/);
    assert.match(verification, /outcome: request\?\.status === 'rejected'/);
});

test('Verify.ET explicit negative outcomes reject while submitted and pending outcomes remain active', () => {
    for (const status of ['failed', 'not_found', 'invalid', 'amount_mismatch', 'receiver_mismatch', 'receiver_account_mismatch', 'candidate_account_mismatch']) {
        const reason = paymentVerification.getExplicitVerifyEtDepositFailure({
            status,
            verified: false
        });
        assert.equal(typeof reason, 'string');
        assert.match(reason, /deposit was rejected/i);
    }
    assert.match(
        paymentVerification.getExplicitVerifyEtDepositFailure({
            status: 'verified',
            verified: false
        }),
        /no verified payment match/i
    );
    assert.equal(paymentVerification.getExplicitVerifyEtDepositFailure({
        status: 'submitted',
        verified: false
    }), null);
    assert.equal(paymentVerification.getExplicitVerifyEtDepositFailure({
        status: 'pending',
        verified: false
    }), null);
});

test('Agent portal availability and Verify.ET not_found avoid duplicate responses and re-submission', () => {
    const agentPortal = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'agent-portal-api.js'),
        'utf8'
    );
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );
    const presenceRoute = agentPortal.slice(
        agentPortal.indexOf("router.post('/corepay/presence'"),
        agentPortal.indexOf("router.get('/merchant/requests'")
    );
    assert.match(presenceRoute, /if \(res\.headersSent\) return;/);
    assert.match(presenceRoute, /return res\.json\(\{ success: true \}\)/);
    assert.match(presenceRoute, /catch \(error\)[\s\S]*if \(res\.headersSent\) return;/);
    assert.match(verification, /normalized\.status === 'not_found' && normalized\.verified === false/);
    assert.match(verification, /status = 'not_found'/);
    assert.match(verification, /no re-POST loop/);
    assert.match(verification, /lower\(status\) IN \('pending', 'verifying', 'submitted', 'unknown', 'not_verified'\)/);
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
    assert.match(verification, /cleanVerifyEtTransactionNumber/);
    assert.match(verification, /transactionNumber/);
    assert.match(verification, /verification\.completed/);
    assert.match(verification, /raw_transaction_id=/);
    assert.match(verification, /AUTO-APPROVED/);
    assert.match(verification, /transactionNumber:\s*matchedTransactionId/);
    assert.match(verification, /const matchedTransactionId = mapping\.match_method === 'amount_reference_fallback'\s+\? mapping\.transaction_id/);
    assert.doesNotMatch(verification, /if \(testEvent\) return res\.sendStatus\(204\)/);
    assert.match(verification, /429/);
    assert.match(verification, /402/);
    assert.match(verification, /duplicate/);
});

test('Verify.ET submitted request IDs stay verifying and poll through the status GET endpoint', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );
    assert.match(verification, /GET status request_id=/);
    assert.match(verification, /https:\/\/verify\.et\/api\/verify\/\$\{encodeURIComponent\(mapping\.verify_request_id\)\}/);
    assert.match(verification, /method: 'GET'/);
    assert.match(verification, /keepVerifying/);
    assert.match(verification, /status = 'verifying'/);
    assert.match(verification, /verify_request_id = \$2::text/);
    assert.match(verification, /top_keys=/);
    assert.match(verification, /VERIFY_ET_KAAFIEBIRR_SUBMITTED_RECHECK_DELAY_SECONDS = \[10, 20, 30\]/);
    assert.match(verification, /awaiting_verification_result/);
});

test('Kaafiebirr submitted outcomes are detected even when verification_status says success', () => {
    assert.equal(
        paymentVerification.hasVerifyEtSubmittedStatus({
            verification_status: 'success',
            outcome: 'submitted',
            request_id: 'verify-request-456'
        }),
        true
    );
    assert.equal(
        paymentVerification.hasVerifyEtSubmittedStatus({
            data: [{ verification: { processingStatus: 'submitted' } }]
        }),
        true
    );
    assert.equal(
        paymentVerification.hasVerifyEtSubmittedStatus({
            verification_status: 'success',
            outcome: 'verified'
        }),
        false
    );
});

test('Kaafiebirr response inspection logs field names and statuses without secret values', () => {
    const response = {
        api_key: 'do-not-log-this',
        verification_status: 'success',
        outcome: 'submitted',
        data: { receiver_destination: '0912345678' }
    };
    const keyPaths = paymentVerification.getVerifyEtResponseKeyPaths(response);
    const statusFields = paymentVerification.getVerifyEtResponseStatusFields(response);

    assert.ok(keyPaths.includes('[redacted-key]'));
    assert.ok(keyPaths.includes('data.receiver_destination'));
    assert.doesNotMatch(JSON.stringify(keyPaths), /do-not-log-this|0912345678/);
    assert.deepEqual(statusFields, [
        { field: 'verification_status', value: 'success' },
        { field: 'outcome', value: 'submitted' }
    ]);
});

test('Verify.ET extracts submit and nested status request IDs', () => {
    assert.equal(
        paymentVerification.extractVerifyEtRequestId({
            requestId: 'verify-request-123'
        }),
        'verify-request-123'
    );
    assert.equal(
        paymentVerification.extractVerifyEtRequestId({
            verification: { requestId: 'verify-request-456', status: 'pending' }
        }),
        'verify-request-456'
    );
    assert.equal(
        paymentVerification.mergeVerifyEtStatusPayload({
            requestId: 'verify-request-789',
            verification: { status: 'submitted', processingStatus: 'running', verified: false }
        }).status,
        'submitted'
    );
});

test('Verify.ET deposits are durably queued for automatic verification', async () => {
    const calls = [];
    mockPool.query = async (sql, params = []) => {
        calls.push({ sql, params });
        return { rows: [], rowCount: 0 };
    };

    await paymentVerification.queueVerifyEtVerification({
        sourceType: 'manual',
        sourceRequestId: 314,
        transactionId: 'FT123456789',
        provider: 'telebirr',
        amount: 25
    });

    const enqueue = calls.find(call =>
        call.sql.includes('INSERT INTO payment_verification_verify_et_jobs')
    );
    assert.ok(enqueue);
    assert.deepEqual(JSON.parse(enqueue.params[2]), {
        sourceType: 'manual',
        sourceRequestId: 314,
        transactionId: 'FT123456789',
        provider: 'telebirr',
        amount: 25,
        senderMetadata: {}
    });
    await assert.rejects(
        paymentVerification.queueVerifyEtVerification({
            sourceType: 'withdrawal',
            sourceRequestId: 315
        }),
        /supported deposit source/
    );
});

test('Verify.ET extracts clean references and normalizes provider names', () => {
    assert.equal(
        paymentVerification.cleanVerifyEtTransactionNumber(
            'EBIRR-KAAFI-> Id: 802926616982 transfer complete'
        ),
        '802926616982'
    );
    assert.equal(
        paymentVerification.cleanVerifyEtTransactionNumber(
            'SMS payment reference: AB-123-XY9 received'
        ),
        'AB123XY9'
    );
    assert.equal(
        paymentVerification.cleanVerifyEtTransactionNumber('AB123XYZ'),
        'AB123XYZ'
    );
    assert.equal(paymentVerification.verifyEtBankFromProvider('EBIRR-KAAFI'), 'kaafiebirr');
    assert.equal(paymentVerification.verifyEtBankFromProvider('CBE Birr'), 'cbebirr');
    assert.equal(paymentVerification.verifyEtBankFromProvider('Telebirr'), 'telebirr');
    const longReference = `AB${'1234567890'.repeat(30)}`;
    assert.equal(
        paymentVerification.cleanVerifyEtTransactionNumber(
            `Payment reference: ${longReference}`
        ),
        longReference
    );
});

test('Verify.ET extracts nested KAAFIEBIRR receiver fields and redacts full payloads', () => {
    const nestedReceiver = paymentVerification.extractVerifyEtReceiverAccount({
        verification_status: 'success',
        data: {
            receipt: {
                receiver: {
                    accountNumber: '0911223344'
                },
                payee: {
                    destination: '+251911223344'
                }
            }
        }
    }, {});
    assert.equal(nestedReceiver, '0911223344');

    const redacted = paymentVerification.redactVerifyEtPayload({
        api_key: 'do-not-log',
        verification_status: 'success',
        data: {
            receiver_account: '0911223344',
            transactionNumber: '802926616982',
            merchant_phone: '+251911223344',
            status: 'submitted'
        }
    });
    assert.equal(redacted.api_key, '[redacted]');
    assert.equal(redacted.data.receiver_account, '***3344');
    assert.equal(redacted.data.merchant_phone, '***3344');
    assert.equal(redacted.data.transactionNumber, '***6982');
    assert.equal(redacted.data.status, 'submitted');
});

test('Verify.ET normalizes Ethiopian phones and extracts sender and receiver numbers', () => {
    assert.equal(paymentVerification.normalizeVerifyEtPhone('+251 911 223 344'), '0911223344');
    assert.equal(paymentVerification.normalizeVerifyEtPhone('911223344'), '0911223344');
    assert.equal(
        paymentVerification.extractVerifyEtPhone(
            'EBIRR SMS: You sent ETB10 from +251 911 223 344. Receipt FT123456789.'
        ),
        '0911223344'
    );
    assert.equal(
        paymentVerification.extractVerifyEtPhone('Payment sent to wallet 0911333555'),
        ''
    );
    assert.equal(
        paymentVerification.extractVerifyEtReceiverAccount(
            {},
            {},
            ['Payment of ETB10 sent to wallet 0911333555']
        ),
        '0911333555'
    );
    assert.equal(
        paymentVerification.normalizeVerifyEtPayload({
            account_number: '0911223344',
            transactionNumber: 'FT123456789',
            amount_cents: 1000
        }).receiverAccount,
        ''
    );
    assert.equal(
        paymentVerification.normalizeVerifyEtPayload({
            data: { to_account: '0911333555' }
        }).receiverAccount,
        '0911333555'
    );
    assert.equal(
        paymentVerification.normalizeVerifyEtPayload({
            data: { to_account: '1**1361' }
        }).receiverAccount,
        '1**1361'
    );
    assert.equal(
        paymentVerification.normalizeVerifyEtPayload({
            data: { from_account: '1**1361' }
        }).receiverAccount,
        ''
    );
});

test('Verify.ET builds strict provider-specific direct verification payloads', () => {
    const extracted = paymentVerification.extractVerifyEtReference(
        'EBIRR-KAAFI-> Id: 802926616982, You sent ETB10, from 0911223344'
    );
    assert.equal(extracted.reference, '802926616982');
    assert.equal(extracted.phone, '0911223344');
    assert.deepEqual(
        paymentVerification.buildVerifyEtPayload(
            { transactionId: 'FT123456789', settlementAccount: '1000123456789012' },
            'FT123456789',
            'cbe'
        ),
        {
            bank: 'cbe',
            referenceNumber: 'FT123456789',
            reference: 'FT123456789',
            accountSuffix: '56789012'
        }
    );
    assert.deepEqual(
        paymentVerification.buildVerifyEtPayload(
            { transactionId: 'AB123XYZ', settlementAccount: '123456789012' },
            'AB123XYZ',
            'boa'
        ),
        { bank: 'boa', referenceNumber: 'AB123XYZ', reference: 'AB123XYZ', accountNumber: '123456789012' }
    );
    assert.deepEqual(
        paymentVerification.buildVerifyEtPayload(
            { transactionId: '802926616982', sms: 'Transaction 802926616982 complete' },
            '802926616982',
            'cbebirr'
        ),
        {
            bank: 'cbebirr',
            receiptNumber: '802926616982',
            reference: '802926616982',
        }
    );
    assert.deepEqual(
        paymentVerification.buildVerifyEtPayload(
            { transactionId: '802926616982', sms: 'receipt.ebirr.com/coopay/CoopAyToken123', phone: '+251911223344' },
            '802926616982',
            'coopayebirr'
        ),
        {
            bank: 'coopayebirr',
            referenceNumber: '802926616982',
            reference: '802926616982',
            receiptUrl: 'https://receipt.ebirr.com/coopay/CoopAyToken123',
            phone: '251911223344'
        }
    );
    assert.equal(paymentVerification.verifyEtBankFromProvider('Zemen Bank'), 'zemen');
});

test('COREPAY Verify.ET extraction prefers direct references, then SMS, then receipt QR', async () => {
    const direct = paymentVerification.extractVerifyEtDepositInput({
        transactionId: 'FT123456789',
        sms_text: 'Transaction reference: AB987654321'
    }, 'cbe');
    assert.equal(direct.transactionId, 'FT123456789');
    assert.equal(direct.source, 'direct_reference');

    const sms = paymentVerification.extractVerifyEtDepositInput({
        sms_text: 'Telebirr transaction ID: TXN987654321 paid'
    }, 'telebirr');
    assert.equal(sms.transactionId, 'TXN987654321');
    assert.equal(sms.source, 'sms');

    const cbeReceiptUrl = 'https://apps.cbe.com.et/receipt/FT26352L40SV';
    const cbeReceipt = paymentVerification.extractVerifyEtDepositInput({
        sourceType: 'corepay',
        transactionId: cbeReceiptUrl
    }, 'cbe');
    assert.equal(cbeReceipt.transactionId, cbeReceiptUrl);
    assert.equal(cbeReceipt.receiptUrl, cbeReceiptUrl);
    const cbeSmsReceipt = paymentVerification.extractVerifyEtDepositInput({
        sourceType: 'corepay',
        sms_text: `Payment completed. Receipt: ${cbeReceiptUrl}`
    }, 'cbe');
    assert.equal(cbeSmsReceipt.transactionId, cbeReceiptUrl);
    assert.equal(cbeSmsReceipt.receiptUrl, cbeReceiptUrl);
    const mbrecieptUrl = 'https://mbreciept.cbe.com.et/receipt/opaque-token-42';
    const cbeUrlFallback = paymentVerification.extractVerifyEtDepositInput({
        sourceType: 'corepay',
        sms_text: `Receipt reference AB123456 was sent: ${mbrecieptUrl}`
    }, 'cbe');
    assert.equal(cbeUrlFallback.transactionId, mbrecieptUrl);
    assert.equal(cbeUrlFallback.receiptUrl, mbrecieptUrl);
    const cbeExplicitUrl = paymentVerification.extractVerifyEtDepositInput({
        sourceType: 'corepay',
        sms_text: 'Payment completed successfully',
        receipt_url: mbrecieptUrl
    }, 'cbe');
    assert.equal(cbeExplicitUrl.transactionId, mbrecieptUrl);
    assert.equal(cbeExplicitUrl.source, 'receipt_url');
    assert.equal(
        paymentVerification.buildVerifyEtPayload({
            sourceType: 'corepay',
            reference: cbeUrlFallback.reference
        }, cbeUrlFallback.transactionId, 'cbe').referenceNumber,
        mbrecieptUrl
    );
    const cbeFtStillWins = paymentVerification.extractVerifyEtDepositInput({
        sourceType: 'corepay',
        sms_text: `Transaction ID FT123456789 receipt: ${mbrecieptUrl}`
    }, 'cbe');
    assert.equal(cbeFtStillWins.transactionId, 'FT123456789');

    const qrPng = await require('qrcode').toBuffer(
        'https://receipt.ebirr.com/coopay/CoopAyToken123'
    );
    const qrText = paymentVerification.decodeVerifyEtReceiptQr({
        receiptMime: 'image/png',
        receiptData: qrPng
    });
    const fromPng = paymentVerification.extractVerifyEtDepositInput({}, 'coopayebirr', qrText);
    assert.equal(fromPng.source, 'receipt_qr');
    assert.equal(fromPng.receiptUrl, 'https://receipt.ebirr.com/coopay/CoopAyToken123');

    const png = require('pngjs').PNG.sync.read(qrPng);
    const jpeg = require('jpeg-js').encode({
        data: png.data,
        width: png.width,
        height: png.height
    }, 85).data;
    const jpegText = paymentVerification.decodeVerifyEtReceiptQr({
        receiptMime: 'image/jpeg',
        receiptData: jpeg
    });
    assert.equal(jpegText, qrText);

    assert.equal(paymentVerification.verifyEtBankForInput({
        sourceType: 'corepay',
        provider: 'ebirr'
    }, 'ebirr'), 'kaafiebirr');
    assert.equal(paymentVerification.verifyEtBankForInput({
        sourceType: 'corepay',
        bankName: 'Commercial Bank of Ethiopia',
        provider: 'bank'
    }, 'bank'), 'cbe');
    assert.equal(
        paymentVerification.extractVerifyEtDepositInput({}, 'boa').source,
        'missing'
    );

    const mappedBanks = [
        ['cbe', 'referenceNumber'],
        ['boa', 'referenceNumber'],
        ['telebirr', 'transactionNumber'],
        ['mpesa', 'transactionNumber'],
        ['cbebirr', 'receiptNumber'],
        ['dashen', 'referenceNumber'],
        ['awash', 'referenceNumber'],
        ['siinqee', 'referenceNumber'],
        ['kaafiebirr', 'referenceNumber'],
        ['coopayebirr', 'referenceNumber']
    ];
    for (const [bank, referenceField] of mappedBanks) {
        const payload = paymentVerification.buildVerifyEtPayload({
            sourceType: 'corepay',
            reference: 'TX123456789',
            receiptUrl: 'https://receipts.example/verify/tx123456789',
            phone: '0911223344',
            senderAccount: '123456789012'
        }, 'TX123456789', bank);
        assert.equal(payload.bank, bank);
        assert.equal(payload[referenceField], 'TX123456789');
        if (['awash', 'siinqee', 'kaafiebirr', 'coopayebirr'].includes(bank)) {
            assert.equal(payload.receiptUrl, 'https://receipts.example/verify/tx123456789');
        }
    }

    const corepayApi = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-api.js'),
        'utf8'
    );
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );
    const corepayStore = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'corepay-store.js'),
        'utf8'
    );
    assert.match(corepayApi, /body\.transaction_id[\s\S]*body\.referenceNumber[\s\S]*sms_text/);
    assert.match(verification, /r\.receipt_data IS NOT NULL/);
    assert.match(verification, /receipt_image_identity/);
    assert.match(verification, /receiptImageVerified: mapping\.receipt_image_identity === true/);
    assert.match(corepayStore, /cbeReceiptIdentity[\s\S]*verifyEtBankFromProvider\(proof\.provider\) === 'cbe'[\s\S]*FT\[A-Z0-9\]/);
    assert.match(corepayStore, /imageBackedIdentity[\s\S]*request\.receipt_data[\s\S]*proof\.receiptImageVerified/);
    assert.match(verification, /VERIFY_ET_FINAL_REQUEST_STATUSES/);
    assert.match(verification, /lower\(status\) = 'processing'/);
    assert.match(verification, /function verifyEtCorepayProviderMatches[\s\S]*commercialbankofethiopia/);
    assert.match(verification, /agent_corepay_payment_accounts/);
    assert.match(verification, /'missing_reference_or_receipt'/);
    assert.match(verification, /terminal: true/);
});

test('Verify.ET only treats successful verified events as valid ETB evidence', () => {
    const nested = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.succeeded',
        data: {
            transactionNumber: '802926616982',
            amount_cents: 12550,
            verificationStatus: 'verified'
        }
    });
    assert.equal(nested.transactionId, '802926616982');
    assert.equal(nested.amountCents, 12550);
    assert.equal(nested.verified, true);

    const receiptReference = paymentVerification.normalizeVerifyEtPayload({
        status: 'verified',
        referenceNumber: 'EBIRR-KAAFI-> Id: 802926616982',
        amount_cents: 12550
    });
    assert.equal(receiptReference.transactionId, '802926616982');

    const receiptField = paymentVerification.normalizeVerifyEtPayload({
        data: {
            receipt: 'Receipt Ref: FT123456789',
            amount_cents: 12550
        },
        status: 'verified'
    });
    assert.equal(receiptField.transactionId, 'FT123456789');

    const completed = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.completed',
        status: 'verified',
        transactionNumber: '802926616982',
        amount: 125.5,
        currency: 'ETB'
    });
    assert.equal(completed.verified, true);
    assert.equal(completed.amountCents, 12550);

    const notFound = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.succeeded',
        status: 'not_found',
        transactionNumber: '802926616982',
        amount: 125.5
    });
    assert.equal(notFound.isFailure, true);
    assert.equal(notFound.verified, false);

    const pending = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.completed',
        status: 'pending',
        transactionNumber: '802926616982',
        amount: 125.5
    });
    assert.equal(pending.verified, false);

    const successOnly = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.completed',
        status: 'success',
        transactionNumber: '802926616982',
        amount: 125.5
    });
    assert.equal(successOnly.verified, true);

    const succeededEvent = paymentVerification.normalizeVerifyEtPayload({
        event: 'verification.succeeded',
        transactionNumber: '802926616982',
        amount: 125.5
    });
    assert.equal(succeededEvent.verified, true);

    const unrelated = paymentVerification.normalizeVerifyEtPayload({
        type: 'account.updated',
        status: 'verified',
        verified: true,
        transactionNumber: '802926616982',
        amount: 125.5
    });
    assert.equal(unrelated.verified, false);

    const fractionalCent = paymentVerification.normalizeVerifyEtPayload({
        type: 'verification.completed',
        status: 'verified',
        transactionNumber: '802926616982',
        amount: 1.005
    });
    assert.equal(fractionalCent.amountCents, 0);
});

test('Webhook matching checks pending Manual Pay and COREPAY requests by reference and exact cents', async () => {
    const calls = [];
    mockPool.query = async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes('FROM requests r')) {
            return { rows: [{ id: 1, amount: 125, status: 'pending', type: 'Deposit', transaction_id: 'EBIRR-> Id: 802926616982' }] };
        }
        if (sql.includes('FROM corepay_requests')) {
            return { rows: [{ id: 2, amount: 125, status: 'pending', type: 'deposit', transaction_id: '802926616982' }] };
        }
        if (sql.includes('FROM agent_wallet_requests')) {
            return { rows: [{ id: 3, amount: 125, status: 'pending', type: 'deposit', transaction_id: 'SMS: 802926616982' }] };
        }
        return { rows: [], rowCount: 0 };
    };

    const matched = await paymentVerification.findPendingRequest({
        transactionId: '802926616982',
        amountCents: 12500,
        unlimited: true,
        sourceTypes: ['manual', 'corepay', 'agent_wallet']
    });
    assert.deepEqual(
        matched.candidates.map(candidate => candidate.table),
        ['manual', 'corepay', 'agent_wallet']
    );
    assert.ok(calls.every(call => !/LIMIT 20/i.test(call.sql)));
    assert.ok(calls.every(call => call.sql.includes(' ~* $2::text')));
    assert.ok(calls
        .filter(call => call.sql.includes('FROM agent_wallet_requests'))
        .every(call => !/account_number/i.test(call.sql)));
    assert.ok(calls.every(call =>
        call.params[1].startsWith('(^|[^A-Z0-9])8[^A-Z0-9]*0')
    ));

    const mismatch = await paymentVerification.findPendingRequest({
        transactionId: '802926616982',
        amountCents: 12501,
        unlimited: true,
        sourceTypes: ['manual', 'corepay']
    });
    assert.equal(mismatch.candidates.length, 0);
    assert.equal(mismatch.referenceCandidates.length, 2);
    assert.equal(mismatch.accountCandidates.length, 2);

    calls.length = 0;
    await paymentVerification.findPendingRequest({
        requestId: 3,
        amountCents: 12500,
        sourceTypes: ['agent_wallet']
    });
    const walletByIdLookup = calls.find(call =>
        call.sql.includes('FROM agent_wallet_requests')
    );
    assert.ok(walletByIdLookup);
    assert.doesNotMatch(walletByIdLookup.sql, /account_number/i);
});

test('Webhook duplicate blocking and user ownership use receipt/request identity, not amount', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );

    assert.match(verification, /regexp_replace\(upper\(COALESCE\(transaction_id, ''\)\), '\[\^A-Z0-9\]', '', 'g'\) = \$1::text/);
    assert.match(verification, /lower\(status\) IN \('approved', 'accepted'\)/);
    assert.match(verification, /FROM corepay_requests\s+WHERE lower\(type\) = 'deposit'/);
    assert.match(verification, /details = \$1::text/);
    assert.match(verification, /if \(eventId && outcome\.processed && !duplicateEvent\)/);
    assert.match(verification, /candidate\.table === 'corepay' \? row\.user_id \|\| row\.agent_id : row\.user_id/);
    assert.match(verification, /const requestOwnerId = mapping\.source_type === 'agent_wallet'\s+\? pendingRequest\.agent_id\s+: pendingRequest\.user_id/);
    assert.match(verification, /webhookUserId !== String\(requestOwnerId\)/);
    assert.match(verification, /pending request\(s\), but none belong to webhook user/);
    assert.doesNotMatch(verification, /webhook amount-only match selected newest/);
});

test('Repeated Verify.ET receipts reject only a pending duplicate request', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );

    assert.match(verification, /async function rejectVerifyEtPendingDuplicate/);
    assert.match(verification, /UPDATE requests\s+SET status = 'rejected'/);
    assert.match(verification, /UPDATE corepay_requests\s+SET status = 'rejected'/);
    assert.match(verification, /Verify\.ET rejected: '\s*\|\| \$2::text/);
    assert.match(verification, /lower\(status\) IN \('pending', 'manual_review'\)\s+RETURNING id/);
    assert.match(verification, /result\.isVerifyEtWebhook !== true/);
    assert.match(verification, /await isVerifyEtReceiptAlreadyApproved\(mapping\.transaction_id\)/);
    assert.match(verification, /async function getVerifyEtPreviouslyApprovedReceipts/);
    assert.match(verification, /getVerifyEtPreviouslyApprovedReceipts\([\s\S]{0,100}receiptValues/);
    assert.match(verification, /normalized\.verified && !normalized\.isFailure &&\s+normalized\.currency === 'ETB'/);
    assert.match(verification, /Math\.round\(Number\(request\.amount\) \* 100\) !== Number\(mapping\.amount_cents\)/);
});

test('Webhook fallback correlates stored keys and selects newest distinguishable candidate', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );

    assert.match(verification, /Verify\.ET webhook request ID \$\{verifyRequestId\} was not found/);
    assert.match(verification, /lower\(idempotency_key\) = lower\(\$1::text\)/);
    assert.match(verification, /verifyEtReceiptAliasesMatch\(\s+webhookReceiptValues,\s+\[row\.receipt_url, row\.transaction_id\]/);
    assert.match(verification, /canonical_transaction_id/);
    assert.match(verification, /findVerifyEtSourceCorrelation\(\s+'verify_request_id'/);
    assert.match(verification, /findVerifyEtSourceCorrelation\(\s+'verify_idempotency_key'/);
    assert.match(verification, /allowFallbackMatch = true/);
    assert.match(verification, /normalized\.verified && !normalized\.isFailure[\s\S]{0,100}normalized\.amountCents > 0/);
    assert.match(verification, /FROM requests r[\s\S]{0,1000}\(\$1::text = '' OR r\.user_id::text = \$1::text\)[\s\S]{0,100}ROUND\(r\.amount::numeric \* 100\)::integer = \$2::integer/);
    assert.match(verification, /FROM corepay_requests r[\s\S]{0,1000}\(\$1::text = '' OR r\.user_id::text = \$1::text\)[\s\S]{0,100}ROUND\(r\.amount::numeric \* 100\)::integer = \$2::integer/);
    assert.match(verification, /!mapping && !duplicateReceiptBlocked && allowFallbackMatch &&\s+!exactReferenceCandidatesFound/);
    assert.match(verification, /match_method: 'amount_reference_fallback'/);
    assert.match(verification, /const eligibleFallbackCount = fallbackCandidates\.length/);
    assert.match(verification, /fallbackSelection\.selected/);
    assert.match(verification, /fallbackSelection\.ambiguous/);
    assert.match(verification, /return recognizedProviders\.some\(value =>/);
    assert.match(verification, /lower\(r\.status\) IN \('pending', 'manual_review'\)/);
    assert.match(verification, /verify_request_id=\$\{verifyRequestId \|\| 'none'\} candidate_count=\$\{candidateCount\}/);
    assert.match(verification, /VERIFY_ET_FALLBACK_AMBIGUITY_WINDOW_MS = 10_000/);
    assert.match(verification, /verify_idempotency_key TEXT NOT NULL DEFAULT ''/);
    assert.match(verification, /SET verify_idempotency_key = \$2::text/);
    assert.match(verification, /verify_idempotency_key = \$3::text/);
    assert.match(verification, /await isVerifyEtReceiptAlreadyApproved\(normalized\.transactionId\)/);
    assert.match(verification, /verifyEtReference: normalized\.transactionId \|\| matchedTransactionId/);
    assert.match(verification, /COALESCE\(raw_message, ''\) ~\* \$2::text/);
    assert.match(verification, /unlimited: true/);
    assert.match(verification, /const resultLimit = unlimited \? '' : ' LIMIT 20'/);
    assert.match(verification, /match_method: 'receipt_reference'/);
    assert.match(verification, /userMatchedCandidates = resolveVerifyEtFallbackCandidates/);
    assert.match(verification, /fallbackCandidates = resolveVerifyEtFallbackCandidates/);
    assert.match(verification, /manualReceiverAccounts\.includes\(receiverAccount\)/);
    assert.match(verification, /verifyEtProviderMatchesConfigured\(normalized\.provider, value\)/);
    assert.doesNotMatch(verification, /if \(!senderPhone \|\| !requestedPhone/);
    assert.doesNotMatch(verification, /webhook has no exact user identifier/);
    assert.match(verification, /previously credited event_id=\$\{eventId\}/);
});

test('Webhook fallback globally sorts, matches sender evidence, and holds close identical candidates', () => {
    const candidate = (id, createdAt, phone, account, name, table = 'manual') => ({
        table,
        row: {
            id,
            created_at: createdAt,
            sender_metadata: { phone, account, name }
        }
    });
    const olderMatching = candidate(
        1, '2025-01-01T10:00:00.000Z', '0911222333', '12345678', 'Sender A'
    );
    const newerDifferent = candidate(
        2, '2025-01-01T10:00:05.000Z', '0911999888', '87654321', 'Sender B',
        'corepay'
    );
    assert.equal(
        paymentVerification.resolveVerifyEtFallbackCandidates(
            [olderMatching, newerDifferent],
            { phone: '0911222333', account: '12345678', name: 'Sender A' }
        ).selected,
        olderMatching
    );
    assert.equal(
        paymentVerification.resolveVerifyEtFallbackCandidates(
            [olderMatching, newerDifferent]
        ).selected,
        newerDifferent
    );

    const indistinguishableRecent = candidate(
        3, '2025-01-01T10:00:08.000Z', '0911222333', '12345678', 'Sender A',
        'corepay'
    );
    const recentPair = paymentVerification.resolveVerifyEtFallbackCandidates(
        [olderMatching, indistinguishableRecent]
    );
    assert.equal(recentPair.ambiguous, true);
    assert.equal(recentPair.selected, null);

    const separated = candidate(
        4, '2025-01-01T10:00:11.000Z', '0911222333', '12345678', 'Sender A'
    );
    assert.equal(
        paymentVerification.resolveVerifyEtFallbackCandidates(
            [olderMatching, separated]
        ).selected,
        separated
    );
});

test('Webhook requires matching requester phone and configured receiver before approval', () => {
    const verification = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'payment-verification.js'),
        'utf8'
    );

    assert.match(verification, /senderPhone !== requestedPhone/);
    assert.match(verification, /FROM agent_corepay_payment_accounts/);
    assert.match(verification, /FROM deposit_settings/);
    assert.match(verification, /if \(pendingRequest\.agent_id\) return agentAccountMatch/);
    assert.match(verification, /if \(depositSettingsMatch \|\| envReceiverMatch\) return true/);
    assert.match(verification, /receiverMatches/);
    assert.match(verification, /receiver_account_mismatch/);
    assert.doesNotMatch(verification, /VERIFY_ET_ALLOW_MISSING_RECEIVER_ON_VERIFIED_WEBHOOK/);
    assert.doesNotMatch(verification, /VERIFY_ET_RECEIVER_OPTIONAL/);
    assert.match(verification, /The payment sender phone does not match the requesting user phone/);
    assert.match(verification, /This receipt was sent to a different account and cannot be accepted\./);
    assert.match(verification, /getConfiguredCorepayDepositReceivers/);
    assert.doesNotMatch(verification, /pendingRequest\.payment_message \|\| ''/);
    assert.match(verification, /getVerifyEtEnvironmentReceiverAccounts\(provider\)/);
    assert.match(verification, /isVerifyEtReceiptAlreadyApproved/);
});

test('COREPAY receiver must come from Verify.ET and match a configured account', async () => {
    const originalQuery = mockPool.query;
    const environmentKeys = [
        'VERIFY_ET_RECEIVER_CBE',
        'DEPOSIT_RECEIVER_CBE',
        'MANUAL_PAYMENT_RECEIVER_CBE',
        'VERIFY_ET_RECEIVER_OPTIONAL_CBE',
        'VERIFY_ET_ALLOW_MISSING_RECEIVER_ON_VERIFIED_WEBHOOK'
    ];
    const originalEnvironment = Object.fromEntries(
        environmentKeys.map(key => [key, process.env[key]])
    );
    let receiverSettings = [{ key: 'cbe_phone', value: '0912345678' }];
    mockPool.query = async sql => {
        if (sql.includes('SELECT key, value') && sql.includes('deposit_settings')) {
            return { rows: receiverSettings, rowCount: receiverSettings.length };
        }
        return { rows: [], rowCount: 0 };
    };
    environmentKeys.forEach(key => { delete process.env[key]; });

    try {
        const mapping = { source_type: 'corepay', bank: 'cbe', amount_cents: 1000 };
        const request = {
            id: 71,
            amount: 10,
            account_number: '',
            recipient_account: '',
            payment_message: 'Payment of ETB10 sent to wallet 0912345678'
        };
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(mapping, request, ''),
            null,
            'a receiver mentioned only in the submitted SMS is not trusted'
        );
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(
                mapping,
                request,
                '0912345678'
            ),
            true
        );
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(
                mapping,
                request,
                '0911999888'
            ),
            false
        );

        receiverSettings = [];
        process.env.VERIFY_ET_RECEIVER_OPTIONAL_CBE = 'true';
        process.env.VERIFY_ET_ALLOW_MISSING_RECEIVER_ON_VERIFIED_WEBHOOK = 'true';
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(
                mapping,
                { ...request, payment_message: '' },
                '',
                {
                    isVerifyEtWebhook: true,
                    verified: true,
                    amount_cents: 1000,
                    currency: 'ETB'
                }
            ),
            null,
            'the legacy missing-receiver bypass must not enable auto-approval'
        );
    } finally {
        mockPool.query = originalQuery;
        environmentKeys.forEach(key => {
            if (originalEnvironment[key] == null) delete process.env[key];
            else process.env[key] = originalEnvironment[key];
        });
    }
});

test('COREPAY agent account or reservation match satisfies a verified webhook receiver gate', async () => {
    const originalQuery = mockPool.query;
    const request = {
        id: 74,
        agent_id: 7,
        amount: 10,
        account_number: '0912345678',
        recipient_account: '',
        payment_message: ''
    };
    const matchingAccount = {
        account_number: '0912345678',
        provider: 'cbe',
        bank_name: 'CBE'
    };
    const mapping = {
        source_type: 'corepay',
        bank: 'cbe',
        amount_cents: 1000
    };
    const webhook = {
        isVerifyEtWebhook: true,
        verified: true,
        amount_cents: 1000,
        currency: 'ETB'
    };

    try {
        for (const matchedSource of ['agent_account', 'reservation']) {
            mockPool.query = async sql => {
                if (sql.includes('SELECT key, value') && sql.includes('deposit_settings')) {
                    return {
                        rows: [{ key: 'cbe_phone', value: '0999999999' }],
                        rowCount: 1
                    };
                }
                if (sql.includes('SELECT account_number, provider, bank_name')) {
                    return {
                        rows: matchedSource === 'agent_account' ? [matchingAccount] : [],
                        rowCount: matchedSource === 'agent_account' ? 1 : 0
                    };
                }
                if (sql.includes('SELECT payment_accounts_snapshot')) {
                    const rows = matchedSource === 'reservation'
                        ? [{ payment_accounts_snapshot: [matchingAccount] }]
                        : [];
                    return { rows, rowCount: rows.length };
                }
                return { rows: [], rowCount: 0 };
            };

            assert.equal(
                await paymentVerification.verifyEtReceiverMatches(
                    mapping,
                    request,
                    '',
                    webhook
                ),
                null,
                `${matchedSource} cannot substitute for a missing Verify.ET receiver`
            );
            assert.equal(
                await paymentVerification.verifyEtReceiverMatches(
                    mapping,
                    request,
                    '0999999999',
                    webhook
                ),
                false,
                'a different Verify.ET receiver must not be overridden by an assigned account'
            );
            assert.equal(
                await paymentVerification.verifyEtReceiverMatches(
                    mapping,
                    request,
                    '0912345678',
                    webhook
                ),
                true,
                `${matchedSource} should accept its exact configured receiver`
            );
        }
    } finally {
        mockPool.query = originalQuery;
    }
});

test('COREPAY masked receiver data requires manual review', async () => {
    const originalQuery = mockPool.query;
    const matchingAccount = {
        account_number: '10000000001361',
        provider: 'cbe',
        bank_name: 'Commercial Bank of Ethiopia'
    };
    mockPool.query = async sql => {
        if (sql.includes('SELECT account_number, provider, bank_name')) {
            return { rows: [matchingAccount], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
    };

    try {
        const mapping = { source_type: 'corepay', bank: 'cbe', amount_cents: 1000 };
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(
                mapping,
                { id: 77, agent_id: 7, amount: 10, payment_message: '' },
                '1**1361'
            ),
            null
        );
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(
                mapping,
                { id: 77, amount: 10, payment_message: '' },
                '1**1361'
            ),
            null,
            'a masked account cannot be compared exactly with the selected receiver'
        );
        assert.equal(
            await paymentVerification.verifyEtReceiverMatches(
                mapping,
                { id: 77, agent_id: 7, amount: 10, payment_message: '' },
                '',
                { from_account: '1**1361' }
            ),
            null,
            'sender/from accounts must not satisfy the receiver check'
        );
    } finally {
        mockPool.query = originalQuery;
    }
});

test('COREPAY and Manual Pay reference fields preserve long transaction and SMS text', () => {
    const root = path.join(__dirname, '..');
    const corepayHtml = fs.readFileSync(path.join(root, 'corepay', 'index.html'), 'utf8');
    const manualpayHtml = fs.readFileSync(path.join(root, 'manualpay', 'index.html'), 'utf8');
    const corepayApi = fs.readFileSync(path.join(root, 'api-modules', 'corepay-api.js'), 'utf8');
    const manualpayApi = fs.readFileSync(
        path.join(root, 'api-modules', 'textbee-payment-api.js'),
        'utf8'
    );

    assert.doesNotMatch(corepayHtml, /id="transactionId"[^>]*maxlength/i);
    assert.doesNotMatch(manualpayHtml, /id="manualReference"[^>]*maxlength/i);
    assert.doesNotMatch(manualpayHtml, /id="manualReceiptText"[^>]*maxlength/i);
    assert.doesNotMatch(corepayApi, /transactionReference\.trim\(\)\.slice/);
    assert.doesNotMatch(corepayApi, /smsText\.trim\(\)\.slice/);
    assert.doesNotMatch(corepayApi, /receiptUrl\)\.trim\(\)\.slice/);
    assert.match(
        corepayApi,
        /recipientAccount: type === 'deposit'\s*\? String\(paymentAccount\.account_number \|\| paymentAccount\.phone \|\| ''\)/
    );
    assert.doesNotMatch(manualpayApi, /reference\.length > 120|receiptText\.length > 2000/);
    assert.match(manualpayApi, /const text = String\(message \|\| ''\);/);
});

test('COREPAY Verify.ET compares against the exact payment account selected for the request', async () => {
    const mapping = { source_type: 'corepay', bank: 'cbe', amount_cents: 1000 };
    const request = {
        id: 79,
        agent_id: 7,
        amount: 10,
        recipient_account: '0977666666'
    };

    assert.equal(
        await paymentVerification.verifyEtReceiverMatches(
            mapping,
            request,
            '0944555555'
        ),
        false
    );
    assert.equal(
        await paymentVerification.verifyEtReceiverMatches(
            mapping,
            request,
            '0977666666'
        ),
        true
    );
});

test('Single verified amount fallback tolerates generic channel labels but rejects known bank mismatches', () => {
    const candidate = (table, method, bankName) => ({
        table,
        row: {
            method,
            bank_name: bankName,
            payment_provider: method
        }
    });

    assert.equal(
        paymentVerification.verifyEtFallbackCandidateMatchesProvider(
            candidate('corepay', 'corepay', ''),
            'cbe',
            true
        ),
        true
    );
    assert.equal(
        paymentVerification.verifyEtFallbackCandidateMatchesProvider(
            candidate('manual', 'manual pay', ''),
            'cbe',
            true
        ),
        true
    );
    assert.equal(
        paymentVerification.verifyEtFallbackCandidateMatchesProvider(
            candidate('corepay', 'boa', ''),
            'cbe',
            true
        ),
        false
    );
    assert.equal(
        paymentVerification.verifyEtFallbackCandidateMatchesProvider(
            candidate('corepay', 'corepay', ''),
            'cbe',
            false
        ),
        false
    );
});

test('COREPAY receiver aliases resolve settings and environment variables for supported providers', () => {
    const environmentKeys = [
        'VERIFY_ET_RECEIVER_EBIRR',
        'DEPOSIT_RECEIVER_BOA',
        'MANUAL_PAYMENT_RECEIVER_NEWBANK'
    ];
    const originalEnvironment = Object.fromEntries(
        environmentKeys.map(key => [key, process.env[key]])
    );
    try {
        environmentKeys.forEach(key => { delete process.env[key]; });
        process.env.VERIFY_ET_RECEIVER_EBIRR = '0912345678';
        process.env.DEPOSIT_RECEIVER_BOA = '12345678';
        process.env.MANUAL_PAYMENT_RECEIVER_NEWBANK = '99887766';

        assert.equal(
            paymentVerification.normalizeVerifyEtReceiverProvider('ebirr'),
            'kaafiebirr'
        );
        assert.equal(
            paymentVerification.normalizeVerifyEtReceiverProvider('abyssinia'),
            'boa'
        );
        assert.deepEqual(
            paymentVerification.getVerifyEtEnvironmentReceiverAccounts('kaafiebirr'),
            ['0912345678']
        );
        assert.deepEqual(
            paymentVerification.getVerifyEtEnvironmentReceiverAccounts('abyssinia'),
            ['12345678']
        );
        assert.deepEqual(
            paymentVerification.getVerifyEtEnvironmentReceiverAccounts('New Bank'),
            ['99887766']
        );
    } finally {
        environmentKeys.forEach(key => {
            if (originalEnvironment[key] == null) delete process.env[key];
            else process.env[key] = originalEnvironment[key];
        });
    }
});

test('Verify.ET not_found re-check scheduling is bounded to 15s, 45s, and 2m', async () => {
    const originalQuery = mockPool.query;
    const updates = [];
    let mappingStatus = 'not_found';
    mockPool.query = async (sql, params = []) => {
        if (sql.includes('SELECT 1 FROM corepay_requests')) {
            return { rows: [{ eligible: 1 }], rowCount: 1 };
        }
        if (sql.includes('FROM payment_verification_verify_et_requests')) {
            return {
                rows: [{
                    id: 2,
                    verify_request_id: 'verify-request-71',
                    idempotency_key: 'idem-71',
                    transaction_id: 'FT26352W7576',
                    receipt_url: '',
                    amount_cents: 1000,
                    status: mappingStatus
                }],
                rowCount: 1
            };
        }
        if (sql.includes('UPDATE payment_verification_verify_et_jobs')) {
            updates.push({ sql, params });
            return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
    };

    try {
        const job = {
            id: 99,
            source_type: 'corepay',
            source_request_id: 71,
            payload: { sourceType: 'corepay', sourceRequestId: 71 }
        };
        const delays = [15, 45, 120];
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            const result = await paymentVerification.scheduleVerifyEtApiRecheck(
                job,
                { reason: 'not_found' },
                attempt > 1,
                attempt - 1
            );
            assert.equal(result.scheduled, true);
            const update = updates[updates.length - 1];
            assert.equal(update.params[2], delays[attempt - 1]);
            assert.equal(
                JSON.parse(update.params[1]).verifyEtApiRecheckAttempt,
                attempt
            );
            job.payload = JSON.parse(update.params[1]);
        }
        assert.deepEqual(
            await paymentVerification.scheduleVerifyEtApiRecheck(
                job,
                { reason: 'failed' },
                true,
                3
            ),
            { exhausted: true }
        );
        assert.equal(updates.length, 3);
        mappingStatus = 'matched';
        assert.deepEqual(
            await paymentVerification.scheduleVerifyEtApiRecheck(
                job,
                { queued: true, retryable: true },
                true,
                1
            ),
            { stopped: true }
        );
        assert.equal(updates.length, 3);
    } finally {
        mockPool.query = originalQuery;
    }
});
