const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createFundPostgresFixture } = require('./helpers/fund-postgres-fixture');

test('fund post owner completion gates payout and root approval transfers pool funds once', async t => {
    const fixture = await createFundPostgresFixture();
    const secret = 'fund-owner-payout-test-secret-' + Date.now();
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    process.env.FUND_TOKEN_SECRET = secret;

    let server;
    t.after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        await fixture.close();
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
    });

    const fundApi = require('../api-modules/fund-api');
    const app = express();
    app.use('/api/fund', fundApi);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/fund`;
    const ownerToken = jwt.sign({ uid: 7, scope: 'app' }, secret, { expiresIn: '10m' });
    const initialized = await fetch(baseUrl + '/my-cause-donations', {
        headers: { Authorization: `Bearer ${ownerToken}` }
    });
    assert.equal(initialized.status, 200);

    await fixture.pool.query(`
        INSERT INTO users (id, username, fullname, phone, balance) VALUES
            (7, 'cause-owner', 'Cause Owner', '700000007', 5),
            (8, 'other-user', 'Other User', '800000008', 0)
    `);
    await fixture.pool.query(`
        INSERT INTO fund_posts
            (id, title, category, causer, goal, status, owner_user_id, owner_username)
        VALUES (1, 'Education cause', 'education', 'cause-owner', 100, 'active', 7, 'cause-owner')
    `);
    await fixture.pool.query(`
        INSERT INTO fund_donations
            (user_id, user_name, cause_id, cause_name, category, amount, source, platform_fee, causer_amount)
        VALUES (8, 'Other User', 1, 'Education cause', 'education', 100, 'manual', 0, 100)
    `);
    await fixture.pool.query(`
        INSERT INTO fund_posts
            (id, title, category, causer, goal, status, owner_user_id, owner_username)
        VALUES (2, 'Community cause', 'community', 'cause-owner', 30, 'active', 7, 'cause-owner')
    `);
    await fixture.pool.query(`
        INSERT INTO fund_donations
            (user_id, user_name, cause_id, cause_name, category, amount, source, platform_fee, causer_amount)
        VALUES (8, 'Other User', 2, 'Community cause', 'community', 30, 'manual', 0, 30)
    `);
    await fixture.pool.query('UPDATE fund_pool SET balance = 100 WHERE id = 1');

    const otherToken = jwt.sign({ uid: 8, scope: 'app' }, secret, { expiresIn: '10m' });
    const rootToken = jwt.sign({ uid: 1, scope: 'root-admin', role: 'finisher' }, secret, { expiresIn: '10m' });
    const postJson = (url, token, body, root = false) => fetch(baseUrl + url, {
        method: 'POST',
        headers: Object.assign(
            { 'Content-Type': 'application/json' },
            root ? { Cookie: `root_admin_session=${encodeURIComponent(token)}` } : { Authorization: `Bearer ${token}` }
        ),
        body: JSON.stringify(body || {})
    });

    const uncompletedClaim = await postJson('/posts/1/request-amount', ownerToken, { requestedAmount: 80 });
    assert.equal(uncompletedClaim.status, 409);

    const wrongOwner = await postJson('/posts/1/complete', otherToken, {});
    assert.equal(wrongOwner.status, 403);

    const completion = await postJson('/posts/1/complete', ownerToken, {});
    assert.equal(completion.status, 200);
    assert.equal((await completion.json()).success, true);
    const duplicateCompletion = await postJson('/posts/1/complete', ownerToken, {});
    assert.equal(duplicateCompletion.status, 409);

    const claimResponse = await postJson('/posts/1/request-amount', ownerToken, { requestedAmount: 80 });
    assert.equal(claimResponse.status, 200);
    const claim = await claimResponse.json();
    assert.equal(claim.requested_amount, 80);

    const deniedList = await fetch(baseUrl + '/payout-requests?status=all');
    assert.equal(deniedList.status, 401);
    const deniedApproval = await postJson(`/payout-requests/${claim.requestId}/approve`, ownerToken, { approvedAmount: 80 });
    assert.equal(deniedApproval.status, 401);

    const approval = await postJson(`/payout-requests/${claim.requestId}/approve`, rootToken, { approvedAmount: 80 }, true);
    assert.equal(approval.status, 200);
    const approved = await approval.json();
    assert.equal(approved.approved_amount, 80);
    assert.equal(approved.newBalance, 85);
    assert.equal(approved.pool_balance, 20);

    const duplicateApproval = await postJson(`/payout-requests/${claim.requestId}/approve`, rootToken, { approvedAmount: 80 }, true);
    assert.equal(duplicateApproval.status, 409);

    const finalDb = new Database(databasePath);
    assert.equal(finalDb.prepare('SELECT balance FROM users WHERE id = 7').get().balance, 85);
    assert.equal(finalDb.prepare('SELECT balance FROM fund_pool WHERE id = 1').get().balance, 20);
    assert.equal(finalDb.prepare('SELECT status FROM fund_posts WHERE id = 1').get().status, 'completed');
    assert.equal(finalDb.prepare('SELECT status FROM fund_payout_requests WHERE id = ?').get(claim.requestId).status, 'approved');
    assert.equal(finalDb.prepare("SELECT amount FROM fund_ledger WHERE kind = 'payout'").get().amount, -80);
    assert.equal(finalDb.prepare("SELECT COUNT(*) AS count FROM transactions WHERE method = 'fund_payout_approved'").get().count, 1);
    finalDb.prepare('UPDATE fund_pool SET balance = 20 WHERE id = 1').run();
    finalDb.close();

    const secondCompletion = await postJson('/posts/2/complete', ownerToken, {});
    assert.equal(secondCompletion.status, 200);
    const secondClaimResponse = await postJson('/posts/2/request-amount', ownerToken, { requestedAmount: 30 });
    assert.equal(secondClaimResponse.status, 200);
    const secondClaim = await secondClaimResponse.json();
    const insufficientPool = await postJson(`/payout-requests/${secondClaim.requestId}/approve`, rootToken, { approvedAmount: 30 }, true);
    assert.equal(insufficientPool.status, 409);

    const afterRejectedTransfer = new Database(databasePath);
    assert.equal(afterRejectedTransfer.prepare('SELECT balance FROM users WHERE id = 7').get().balance, 85);
    assert.equal(afterRejectedTransfer.prepare('SELECT balance FROM fund_pool WHERE id = 1').get().balance, 20);
    assert.equal(afterRejectedTransfer.prepare('SELECT status FROM fund_payout_requests WHERE id = ?').get(secondClaim.requestId).status, 'pending');
    afterRejectedTransfer.close();
});
