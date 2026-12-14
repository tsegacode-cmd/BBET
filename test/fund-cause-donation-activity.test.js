const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync: Database } = require('node:sqlite');
const express = require('express');
const jwt = require('jsonwebtoken');

test('cause donation activity includes donors to the signed-in user causes only', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fund-cause-activity-'));
    const databasePath = path.join(directory, 'fund.sqlite');
    const secret = crypto.randomBytes(32).toString('hex');
    const previousDbPath = process.env.FUND_DB_PATH;
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    process.env.FUND_DB_PATH = databasePath;
    process.env.FUND_TOKEN_SECRET = secret;

    const db = new Database(databasePath);
    db.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, fullname TEXT);
        CREATE TABLE fund_posts (
            id INTEGER PRIMARY KEY, title TEXT, category TEXT, causer TEXT, status TEXT,
            owner_user_id INTEGER, owner_username TEXT
        );
        CREATE TABLE fund_causes (
            id INTEGER PRIMARY KEY, category TEXT, name TEXT, status TEXT,
            user_id INTEGER, request_user_id INTEGER
        );
        CREATE TABLE fund_donations (
            id INTEGER PRIMARY KEY, user_id INTEGER, user_name TEXT, cause_id INTEGER,
            cause_name TEXT, category TEXT, amount REAL, source TEXT, note TEXT,
            win_amount REAL, win_share REAL, stake_amount REAL, stake_share REAL, created_at TEXT
        );
        INSERT INTO users (id, username, fullname) VALUES
            (7, 'cause-owner', 'Cause Owner'),
            (8, 'other-owner', 'Other Owner'),
            (9, 'direct-donor', 'Direct Donor'),
            (10, 'game-donor', 'Game Donor');
        INSERT INTO fund_posts (id, title, category, causer, owner_user_id, owner_username) VALUES
            (1, 'My post', 'community', 'cause-owner', 7, 'cause-owner'),
            (2, 'Other post', 'community', 'other-owner', 8, 'other-owner');
        INSERT INTO fund_causes (id, category, name, user_id, request_user_id) VALUES
            (3, 'community', 'My cause', 7, 7),
            (4, 'community', 'Other cause', 8, 8);
        INSERT INTO fund_donations
            (id, user_id, user_name, cause_id, cause_name, category, amount, source, note, created_at)
        VALUES
            (1, 9, 'Direct Donor', 1, 'My post', 'community', 25, 'manual', '', '2026-01-01 10:00:00'),
            (2, 10, 'Game Donor', 3, 'My cause', 'community', 15, 'auto', 'Auto-funding', '2026-01-02 10:00:00'),
            (3, 8, 'Other Owner', 2, 'Other post', 'community', 40, 'manual', '', '2026-01-03 10:00:00'),
            (4, 8, 'Other Owner', 4, 'Other cause', 'community', 50, 'auto', '', '2026-01-04 10:00:00');
    `);
    db.close();

    let server;
    t.after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        if (previousDbPath === undefined) delete process.env.FUND_DB_PATH;
        else process.env.FUND_DB_PATH = previousDbPath;
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
        await new Promise(resolve => setTimeout(resolve, 300));
        fs.rmSync(directory, { recursive: true, force: true });
    });

    const fundApi = require('../api-modules/fund-api');
    const app = express();
    app.use('/api/fund', fundApi);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/fund/my-cause-donations`;
    const token = jwt.sign({ uid: 7, scope: 'app' }, secret, { expiresIn: '10m' });
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(result.donations.map(item => item.id), [2, 1]);
    assert.equal(result.donations[0].donor_username, 'game-donor');
    assert.equal(result.donations[0].source, 'auto');

    const unauthorized = await fetch(url);
    assert.equal(unauthorized.status, 401);
});
